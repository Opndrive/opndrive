import type { FileItem } from '@/features/dashboard/types/file';
import type { Folder } from '@/features/dashboard/types/folder';
import { BYOS3ApiProvider } from '@opndrive/s3-api';
import { clickDownloadLink, saveBlob } from './download-link';
import {
  describeFolderJobError,
  runFolderDownload,
  type FolderJobProgress,
} from './folder-download/folder-download-job';
import type { SaveTarget } from './folder-download/save-targets';
import { archiveNameFor } from './folder-download/zip-plan';
import { formatFileSize } from '@/services/file-size-limits';

export interface DownloadProgress {
  fileId: string;
  fileName: string;
  progress: number;
  status: 'queued' | 'pending' | 'downloading' | 'completed' | 'error' | 'cancelled';
  error?: string;
  queuePosition?: number;
  /** Bytes received so far. Absent until the first chunk arrives. */
  loadedBytes?: number;
  /** Total bytes expected, or 0 when the server sends no Content-Length. */
  totalBytes?: number;
  /** A file, or a folder saved as a ZIP. Absent means a file. */
  kind?: 'file' | 'folder';
  /** What a folder download is doing right now, in a few words. */
  statusNote?: string;
}

export type FolderDownloadOutcome = 'saved' | 'empty' | 'cancelled' | 'failed' | 'busy';

export interface FolderDownloadOptions {
  onProgress?: (progress: DownloadProgress) => void;
  /** Where to save if the chosen target turns out not to work; see FolderJobOptions. */
  fallbackTarget?: () => SaveTarget;
}

/** The id a folder's download is tracked under. One download per folder at a time. */
export function folderDownloadId(folder: Pick<Folder, 'Prefix' | 'id'>): string {
  return `zip:${folder.Prefix ?? folder.id}`;
}

/** A folder download's state as a row on the operations card. */
function folderProgress(progress: FolderJobProgress): Partial<DownloadProgress> {
  if (progress.phase === 'listing') {
    return {
      status: 'pending',
      progress: 0,
      statusNote:
        progress.totalFiles > 0
          ? `Finding files... ${progress.totalFiles.toLocaleString()} so far`
          : 'Finding files...',
    };
  }

  const { bytesWritten, totalBytes, filesDone, totalFiles } = progress;
  let statusNote: string;
  if (progress.retrying) statusNote = 'Connection lost. Trying again...';
  else if (progress.phase === 'finishing') statusNote = 'Finishing...';
  else
    statusNote = `${filesDone.toLocaleString()} of ${totalFiles.toLocaleString()} files, ${formatFileSize(bytesWritten)} of ${formatFileSize(totalBytes)}`;

  return {
    status: 'downloading',
    // 100 only once the file is saved, not when its last byte is made.
    progress:
      totalBytes > 0 ? Math.min(MAX_STREAMING_PROGRESS, (bytesWritten / totalBytes) * 100) : 0,
    loadedBytes: bytesWritten,
    totalBytes,
    statusNote,
  };
}

let lockCount = 0;

/**
 * Runs `task` holding a Web Lock, which tells Chrome not to freeze the tab
 * while it is in the background: a frozen tab would stop a folder download
 * halfway. Without Web Locks, it just runs.
 *
 * Locks are shared by every tab of the site, and holding one is all that is
 * wanted here, not keeping two downloads apart. So the name is this
 * download's alone, and the task never waits for it: another tab saving the
 * same folder must not hold this one up.
 */
async function holdingWebLock<T>(name: string, task: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  if (!locks?.request) return task();

  const unique = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${++lockCount}`;
  let started = false;
  try {
    return await locks.request(`opndrive-download:${name}:${unique}`, { ifAvailable: true }, () => {
      started = true;
      return task();
    });
  } catch (error) {
    // Locks refused (an opaque origin, say): run without one. Never twice.
    if (started) throw error;
    return task();
  }
}

export interface DownloadOptions {
  onProgress?: (progress: DownloadProgress) => void;
  onComplete?: (fileId: string) => void;
  onError?: (fileId: string, error: string) => void;
}

const SIGNED_URL_EXPIRY_SECONDS = 900;

/**
 * Streaming a download means holding the whole file in tab memory before it is
 * handed to disk. Past this size we give up progress reporting and let the
 * browser's own download manager take the transfer instead of risking an OOM.
 */
const STREAM_MAX_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB

/**
 * Streaming progress is capped just below completion so that 100% is only ever
 * shown once the blob has actually been handed to the browser.
 */
const MAX_STREAMING_PROGRESS = 99;

/**
 * Matches on `name` rather than `instanceof Error`: the DOM spec only promises
 * an object whose `name` is 'AbortError', and DOMException does not extend
 * Error in every runtime. Getting this wrong reports a user's cancel as a
 * failed download.
 */
function isAbortError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { name?: string }).name === 'AbortError'
  );
}

class DownloadService {
  private api: BYOS3ApiProvider;

  constructor(api: BYOS3ApiProvider) {
    this.api = api;
  }

  private activeDownloads = new Map<string, AbortController>();

  /**
   * Drains the response body, reporting real byte progress as chunks arrive.
   *
   * The reader is tied to the same `AbortSignal` passed to `fetch`, so
   * cancelling tears down the live connection rather than merely hiding the UI.
   */
  private async collectWithProgress(
    response: Response,
    file: FileItem,
    onProgress: DownloadOptions['onProgress']
  ): Promise<Blob> {
    const headerLength = Number(response.headers.get('Content-Length'));
    const total = Number.isFinite(headerLength) && headerLength > 0 ? headerLength : 0;

    // A body-less response (or a runtime without streams) still yields a
    // correct file - only the progress detail is lost.
    if (!response.body) return response.blob();

    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let loaded = 0;
    let lastPercent = -1;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;

        chunks.push(value);
        loaded += value.byteLength;

        // Without Content-Length there is no honest percentage to report, so
        // hold at the starting value and let the byte counters carry the detail.
        const rawPercent = total ? (loaded / total) * 100 : 0;

        // Emit only when the whole percent advances. A 1 GB body arrives in
        // tens of thousands of chunks, and every update re-renders each
        // progress subscriber - roughly one update per percent is plenty.
        // Unknown-length responses (which S3 does not produce) fall back to
        // per-chunk emission since there is no percentage to debounce on.
        //
        // Throttling on the uncapped percent matters: capping first would pin
        // the last ~1% of chunks to the same bucket and freeze the byte
        // counter short of the true total.
        const wholePercent = Math.floor(rawPercent);
        if (total === 0 || wholePercent > lastPercent) {
          lastPercent = wholePercent;
          onProgress?.({
            fileId: file.id,
            fileName: file.name,
            progress: Math.min(MAX_STREAMING_PROGRESS, rawPercent),
            status: 'downloading',
            loadedBytes: loaded,
            totalBytes: total,
          });
        }
      }
    } finally {
      // Release the lock even when the read rejects, so an aborted stream is
      // not left holding a reader.
      reader.releaseLock();
    }

    const contentType = response.headers.get('Content-Type');
    return new Blob(chunks as BlobPart[], contentType ? { type: contentType } : undefined);
  }

  async downloadFile(file: FileItem, options: DownloadOptions = {}): Promise<void> {
    const { onProgress, onComplete, onError } = options;
    const abortController = new AbortController();
    this.activeDownloads.set(file.id, abortController);

    try {
      onProgress?.({
        fileId: file.id,
        fileName: file.name,
        progress: 0,
        status: 'pending',
      });

      const downloadUrl = await this.api.getSignedUrl({
        key: file.Key || file.name,
        expiryInSeconds: SIGNED_URL_EXPIRY_SECONDS,
        isPreview: false,
        // Cross-origin presigned URLs ignore <a download>, so the filename has
        // to travel with the response itself.
        downloadFilename: file.name,
      });

      if (!downloadUrl) {
        throw new Error('Failed to get download URL');
      }

      // Signing is not abortable, so a cancel during it only lands here. Both
      // paths below are side-effecting, and the large-file one cannot be undone
      // once the browser has the URL.
      if (abortController.signal.aborted) {
        throw new DOMException('Download cancelled', 'AbortError');
      }

      const knownSize = typeof file.Size === 'number' ? file.Size : 0;

      if (knownSize > STREAM_MAX_BYTES) {
        // Handed to the browser: it downloads straight to disk under the name
        // from Content-Disposition, but we can no longer observe or cancel it.
        clickDownloadLink(downloadUrl);
        onProgress?.({
          fileId: file.id,
          fileName: file.name,
          progress: 100,
          status: 'completed',
          totalBytes: knownSize,
        });
        onComplete?.(file.id);
        return;
      }

      onProgress?.({
        fileId: file.id,
        fileName: file.name,
        progress: 0,
        status: 'downloading',
        loadedBytes: 0,
        totalBytes: knownSize,
      });

      const response = await fetch(downloadUrl, { signal: abortController.signal });
      if (!response.ok) {
        throw new Error(`Download failed with status ${response.status}`);
      }

      const blob = await this.collectWithProgress(response, file, onProgress);

      // Cancelling between the final chunk and the save would otherwise still
      // drop a file on the user's disk.
      if (abortController.signal.aborted) {
        throw new DOMException('Download cancelled', 'AbortError');
      }

      saveBlob(blob, file.name);

      onProgress?.({
        fileId: file.id,
        fileName: file.name,
        progress: 100,
        status: 'completed',
        loadedBytes: blob.size,
        totalBytes: blob.size,
      });
      onComplete?.(file.id);
    } catch (error) {
      // A cancel is a user action, not a failure - it must not raise an error toast.
      if (isAbortError(error)) {
        onProgress?.({
          fileId: file.id,
          fileName: file.name,
          progress: 0,
          status: 'cancelled',
        });
        return;
      }

      const errorMessage = error instanceof Error ? error.message : 'Download failed';

      onProgress?.({
        fileId: file.id,
        fileName: file.name,
        progress: 0,
        status: 'error',
        error: errorMessage,
      });

      onError?.(file.id, errorMessage);
    } finally {
      this.activeDownloads.delete(file.id);
    }
  }

  /**
   * A URL for one object of a folder being saved: its stored bytes exactly,
   * never unpacked by the browser on the way. See readObject.
   */
  private async signForArchive(key: string): Promise<string> {
    const url = await this.api.getSignedUrl({
      key,
      expiryInSeconds: SIGNED_URL_EXPIRY_SECONDS,
      isPreview: false,
      responseContentEncoding: 'identity',
    });
    if (!url) throw new Error('Failed to get download URL');
    return url;
  }

  /**
   * Saves a folder as a ZIP into `target`, which the caller chose from the
   * user's click. See folder-download/ for how.
   *
   * Reports through `onProgress` and never rejects. 'empty' (no files) and
   * 'busy' (already downloading) leave no row behind them; the caller says why.
   */
  async downloadFolder(
    folder: Folder,
    target: SaveTarget,
    options: FolderDownloadOptions = {}
  ): Promise<FolderDownloadOutcome> {
    const { onProgress } = options;
    const id = folderDownloadId(folder);
    const prefix = folder.Prefix ?? '';
    const base = { fileId: id, fileName: archiveNameFor(folder.name), kind: 'folder' as const };

    if (!prefix) {
      await target.discard();
      onProgress?.({
        ...base,
        status: 'error',
        progress: 0,
        error: 'This folder could not be found.',
      });
      return 'failed';
    }
    if (this.activeDownloads.has(id)) {
      await target.discard();
      return 'busy';
    }

    const controller = new AbortController();
    this.activeDownloads.set(id, controller);
    onProgress?.({ ...base, status: 'pending', progress: 0, statusNote: 'Finding files...' });

    try {
      const result = await holdingWebLock(id, () =>
        runFolderDownload({
          folderName: folder.name,
          prefix,
          listPages: (signal) => this.api.listObjectPagesFromPrefix(prefix, { signal }),
          sign: (key) => this.signForArchive(key),
          target,
          fallbackTarget: options.fallbackTarget,
          signal: controller.signal,
          onProgress: (progress) =>
            onProgress?.({ ...base, progress: 0, status: 'pending', ...folderProgress(progress) }),
        })
      );

      if (result.outcome === 'empty') return 'empty';

      onProgress?.({
        ...base,
        status: 'completed',
        progress: 100,
        loadedBytes: result.bytes,
        totalBytes: result.bytes,
        statusNote: `${result.fileCount.toLocaleString()} ${result.fileCount === 1 ? 'file' : 'files'}, ${formatFileSize(result.bytes)}`,
      });
      return 'saved';
    } catch (error) {
      // Whatever of the job is still going is for an archive that is over:
      // files fetched ahead, a read waiting to retry. The browser may have
      // ended it, or a file, without this signal knowing.
      controller.abort();

      if (isAbortError(error)) {
        onProgress?.({ ...base, status: 'cancelled', progress: 0 });
        return 'cancelled';
      }

      onProgress?.({
        ...base,
        status: 'error',
        progress: 0,
        error: describeFolderJobError(error, prefix),
      });
      return 'failed';
    } finally {
      this.activeDownloads.delete(id);
    }
  }

  cancelDownload(fileId: string): void {
    const controller = this.activeDownloads.get(fileId);
    if (controller) {
      controller.abort();
      this.activeDownloads.delete(fileId);
    }
  }

  cancelAllDownloads(): void {
    for (const [fileId] of this.activeDownloads) {
      this.cancelDownload(fileId);
    }
  }

  isDownloadActive(fileId: string): boolean {
    return this.activeDownloads.has(fileId);
  }

  getActiveDownloads(): string[] {
    return Array.from(this.activeDownloads.keys());
  }
}

export type { DownloadService };

export const createDownloadService = (api: BYOS3ApiProvider) => {
  return new DownloadService(api);
};
