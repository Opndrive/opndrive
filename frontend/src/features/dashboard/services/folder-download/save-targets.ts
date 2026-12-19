/**
 * Where a folder's archive is written as it is made.
 *
 * Browsers differ in how a page may put a large file on disk, so there are
 * three ways, tried in this order:
 *
 * - The save dialog (Chrome, Edge and other Chromium browsers). The user picks
 *   a file and the archive is written into it as it is made. No size limit.
 * - The download helper (Firefox and Safari). A service worker answers a
 *   download request with the archive as a stream, and the browser's own
 *   download manager writes it to disk. No size limit. See sw-bridge.ts.
 * - In memory, when neither is available: a page served over plain http, or a
 *   window that does not allow service workers (some private windows). The
 *   whole archive is held, then saved, which works up to 2 GB.
 */

import { clickDownloadLink, OBJECT_URL_REVOKE_DELAY_MS } from '../download-link';
import { formatFileSize } from '@/services/file-size-limits';

export type SaveTargetKind = 'picker' | 'service-worker' | 'memory';

export interface SaveTarget {
  readonly kind: SaveTargetKind;
  /** The largest archive this can save, in bytes. */
  readonly maxBytes: number;
  /**
   * Writes the archive. `open` builds it, and is called only once the target
   * is ready for its first byte. Resolves when the whole archive is saved.
   *
   * @throws SaveTargetUnavailableError before calling `open`, when this way
   *   of saving turns out not to work here after all; another may.
   * @throws an AbortError when `signal` aborts or the user cancels the
   *   download in the browser; the error that stopped the archive otherwise.
   */
  write(open: () => ReadableStream<Uint8Array>, length: number, signal: AbortSignal): Promise<void>;
  /** Gives up before writing: removes anything made for the download. */
  discard(): Promise<void>;
  /** Why an archive of `length` bytes is too large for this target. */
  tooLargeMessage(length: number): string;
}

/** This way of saving does not work here. Nothing was written; another way may work. */
export class SaveTargetUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SaveTargetUnavailableError';
  }
}

/** The same limit file downloads hold to: past it, keeping the file in memory risks the tab. */
export const MEMORY_MAX_BYTES = 2 * 1024 * 1024 * 1024;

/** Chunks gathered into one blob part at a time, so the browser can move them out of the page. */
const MEMORY_PART_BYTES = 16 * 1024 * 1024;

function abortError(): DOMException {
  return new DOMException('The download was cancelled.', 'AbortError');
}

function errorName(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null
    ? (error as { name?: string }).name
    : undefined;
}

/* ------------------------------------------------------------------------ */
/* The save dialog                                                          */
/* ------------------------------------------------------------------------ */

interface SaveFilePickerOptions {
  suggestedName?: string;
  types?: { description?: string; accept: Record<string, string[]> }[];
  id?: string;
  startIn?: string;
}

type ShowSaveFilePicker = (options?: SaveFilePickerOptions) => Promise<FileSystemFileHandle>;

/** Chromium only, and not part of the DOM types. Removes the file from disk. */
type RemovableHandle = FileSystemFileHandle & { remove?: () => Promise<void> };

function savePicker(): ShowSaveFilePicker | null {
  if (typeof window === 'undefined' || !window.isSecureContext) return null;
  const picker = (window as unknown as { showSaveFilePicker?: ShowSaveFilePicker })
    .showSaveFilePicker;
  return typeof picker === 'function' ? picker.bind(window) : null;
}

/** Words for a write to the chosen file that failed, by the error the browser gave. */
export function describeWriteError(error: unknown): Error {
  switch (errorName(error)) {
    case 'QuotaExceededError':
      return new Error('There is not enough free space on the disk for this folder.');
    case 'NotAllowedError':
      return new Error('The browser did not allow Opndrive to write to the file you chose.');
    case 'NoModificationAllowedError':
      return new Error(
        'The file you chose could not be written. Another program may have it open.'
      );
    case 'InvalidStateError':
    case 'NotFoundError':
      return new Error('The file you chose was moved or deleted while the folder was being saved.');
    default:
      return error instanceof Error ? error : new Error(String(error));
  }
}

/**
 * Writes into the file the user picked.
 *
 * The browser writes to a temporary file beside it and only puts it in place
 * when the archive is complete, so a download that fails or is cancelled does
 * not leave half an archive under the chosen name. What it does leave is the
 * empty file the dialog created, which is removed here; a file that was there
 * before, picked to be replaced, is never touched.
 */
class PickerTarget implements SaveTarget {
  readonly kind = 'picker';
  readonly maxBytes = Number.POSITIVE_INFINITY;

  constructor(
    private readonly handle: RemovableHandle,
    /** Whether the picked file was empty, so ours to remove if nothing is saved. */
    private readonly removable: boolean
  ) {}

  async write(
    open: () => ReadableStream<Uint8Array>,
    _length: number,
    signal: AbortSignal
  ): Promise<void> {
    if (signal.aborted) {
      await this.discard();
      throw abortError();
    }

    let writable: FileSystemWritableFileStream;
    try {
      writable = await this.handle.createWritable();
    } catch (error) {
      await this.discard();
      throw describeWriteError(error);
    }

    try {
      // Errors either way are passed on: a failed read aborts the file, which
      // throws the temporary file away, and a failed write cancels the archive,
      // which stops the reads.
      await open().pipeTo(writable, { signal });
    } catch (error) {
      await this.discard();
      if (signal.aborted || errorName(error) === 'AbortError') throw abortError();
      // The archive's own errors (a file that could not be read) are already
      // worded for the user; the browser's are not.
      throw error instanceof DOMException ? describeWriteError(error) : error;
    }
  }

  async discard(): Promise<void> {
    if (!this.removable) return;
    try {
      await this.handle.remove?.();
    } catch {
      // Best effort: an empty file left behind is untidy, not harmful.
    }
  }

  tooLargeMessage(): string {
    return '';
  }
}

/**
 * Asks where to save the archive.
 *
 * Must be called from the click that started the download, before anything
 * else is awaited: the browser shows the dialog only in answer to the user.
 *
 * @returns the target, 'cancelled' when the user closed the dialog, or
 *   'unavailable' when it could not be shown here.
 */
async function pickFile(
  picker: ShowSaveFilePicker,
  fileName: string
): Promise<SaveTarget | 'cancelled' | 'unavailable'> {
  let handle: FileSystemFileHandle;
  try {
    handle = await picker({
      suggestedName: fileName,
      types: [{ description: 'ZIP archive', accept: { 'application/zip': ['.zip'] } }],
      // Opens where the last folder was saved, separately from other pickers.
      id: 'opndrive-folder-zip',
      startIn: 'downloads',
    });
  } catch (error) {
    if (errorName(error) === 'AbortError') return 'cancelled';
    // A SecurityError or NotAllowedError: no click to answer (it was too
    // long ago), or a frame the dialog is not allowed in.
    return 'unavailable';
  }

  let removable = false;
  try {
    removable = (await handle.getFile()).size === 0;
  } catch {
    // Unreadable: leave it alone whatever happens.
  }
  return new PickerTarget(handle, removable);
}

/* ------------------------------------------------------------------------ */
/* In memory                                                                */
/* ------------------------------------------------------------------------ */

export type MemoryLimitReason = 'insecure' | 'no-service-worker';

/**
 * Holds the whole archive, then saves it with a link, the way file downloads
 * are saved. Only when nothing better works: see the module comment.
 */
export class MemoryTarget implements SaveTarget {
  readonly kind = 'memory';
  readonly maxBytes = MEMORY_MAX_BYTES;

  constructor(
    private readonly fileName: string,
    private readonly reason: MemoryLimitReason,
    private readonly save: (blob: Blob, fileName: string) => void = saveZip
  ) {}

  async write(
    open: () => ReadableStream<Uint8Array>,
    _length: number,
    signal: AbortSignal
  ): Promise<void> {
    if (signal.aborted) throw abortError();

    const reader = open().getReader();
    const onAbort = () => void reader.cancel(abortError()).catch(() => {});
    signal.addEventListener('abort', onAbort, { once: true });
    // Aborted while the archive was being opened: the listener came too late.
    if (signal.aborted) onAbort();

    const parts: Blob[] = [];
    let pending: Uint8Array[] = [];
    let pendingBytes = 0;
    const flush = () => {
      if (pending.length === 0) return;
      parts.push(new Blob(pending as BlobPart[]));
      pending = [];
      pendingBytes = 0;
    };

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        pending.push(value);
        pendingBytes += value.byteLength;
        if (pendingBytes >= MEMORY_PART_BYTES) flush();
      }
    } catch (error) {
      if (signal.aborted) throw abortError();
      throw error;
    } finally {
      signal.removeEventListener('abort', onAbort);
    }

    // The last chunk and a cancel can land together; the cancel wins.
    if (signal.aborted) throw abortError();
    flush();
    this.save(new Blob(parts, { type: 'application/zip' }), this.fileName);
  }

  async discard(): Promise<void> {}

  tooLargeMessage(length: number): string {
    const size = formatFileSize(length);
    const limit = formatFileSize(MEMORY_MAX_BYTES);
    return this.reason === 'insecure'
      ? `This folder comes to ${size} as a ZIP. Over http:// the browser has to hold the whole ZIP in memory before saving it, which works up to ${limit}. Open Opndrive over https:// to save folders of any size, or download the folders inside it one at a time.`
      : `This folder comes to ${size} as a ZIP. This browser window cannot stream a download to disk (private windows often cannot), so it would have to hold the whole ZIP in memory, which works up to ${limit}. Use a normal window, or download the folders inside it one at a time.`;
  }
}

/** A ZIP is not something a browser renders, so unlike file downloads it keeps its own type. */
function saveZip(blob: Blob, fileName: string): void {
  const objectUrl = URL.createObjectURL(blob);
  try {
    clickDownloadLink(objectUrl, fileName);
  } finally {
    setTimeout(() => URL.revokeObjectURL(objectUrl), OBJECT_URL_REVOKE_DELAY_MS);
  }
}

/* ------------------------------------------------------------------------ */
/* Choosing                                                                 */
/* ------------------------------------------------------------------------ */

export interface ChooseSaveTargetOptions {
  /** The download helper, when this browser can use one; see sw-bridge.ts. */
  serviceWorkerTarget?: (fileName: string) => Promise<SaveTarget>;
  /** Overrides for tests. */
  picker?: ShowSaveFilePicker | null;
  secure?: boolean;
  canUseServiceWorker?: boolean;
}

/**
 * The best way to save `fileName` here, or null when the user closed the save
 * dialog. Call it straight from the click: see pickFile.
 */
export async function chooseSaveTarget(
  fileName: string,
  options: ChooseSaveTargetOptions = {}
): Promise<SaveTarget | null> {
  const picker = options.picker !== undefined ? options.picker : savePicker();
  if (picker) {
    const picked = await pickFile(picker, fileName);
    if (picked === 'cancelled') return null;
    if (picked !== 'unavailable') return picked;
  }

  const secure =
    options.secure ?? (typeof window !== 'undefined' && window.isSecureContext === true);
  if (!secure) return new MemoryTarget(fileName, 'insecure');

  const canUseServiceWorker =
    options.canUseServiceWorker ??
    (typeof navigator !== 'undefined' && 'serviceWorker' in navigator);
  if (canUseServiceWorker && options.serviceWorkerTarget) {
    try {
      return await options.serviceWorkerTarget(fileName);
    } catch {
      // Not allowed in this window (Firefox private windows refuse to
      // register one), or blocked by the browser's settings.
    }
  }
  return new MemoryTarget(fileName, 'no-service-worker');
}
