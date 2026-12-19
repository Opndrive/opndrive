/**
 * Saving one folder as a ZIP, from listing it to the last byte on disk.
 *
 * 1. List every object under the folder, with its size.
 * 2. Decide every name in the archive (zip-plan.ts), and from that its exact
 *    length.
 * 3. Make the archive as it is written (archive.ts), each file read from the
 *    bucket when its turn comes (object-reader.ts), into the place the user
 *    chose to save it (save-targets.ts).
 */

import { archiveLength, createArchive, type PrefetchLimits } from './archive';
import { ObjectReadError, readObject } from './object-reader';
import { SaveTargetUnavailableError, type SaveTarget } from './save-targets';
import { planZip, type ListedObject } from './zip-plan';

export type FolderJobPhase = 'listing' | 'saving' | 'finishing';

export interface FolderJobProgress {
  phase: FolderJobPhase;
  /** Files found so far while listing; files in the archive after. */
  totalFiles: number;
  filesDone: number;
  bytesWritten: number;
  /** The archive's length. 0 while listing. */
  totalBytes: number;
  /** A file is being asked for again after its connection dropped. */
  retrying: boolean;
}

export type FolderJobResult =
  | { outcome: 'saved'; fileCount: number; bytes: number }
  /** Nothing to save: the folder holds no files. The target was given up. */
  | { outcome: 'empty' };

export interface FolderJobOptions {
  /** The folder's own name, which becomes the archive's root folder. */
  folderName: string;
  /** The folder's prefix; keys are named relative to it. */
  prefix: string;
  listPages: (signal: AbortSignal) => AsyncIterable<readonly ListedObject[]>;
  /** A URL to GET one object from. See ReadObjectOptions.sign. */
  sign: (key: string) => Promise<string>;
  target: SaveTarget;
  /**
   * Where to save instead when the chosen target turns out not to work here,
   * which it can only do before the first byte.
   */
  fallbackTarget?: () => SaveTarget;
  signal: AbortSignal;
  onProgress?: (progress: FolderJobProgress) => void;
  /** For tests. */
  fetch?: typeof fetch;
  retryDelaysMs?: readonly number[];
  prefetch?: PrefetchLimits;
}

function abortError(): DOMException {
  return new DOMException('The download was cancelled.', 'AbortError');
}

export function isAbortError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { name?: string }).name === 'AbortError'
  );
}

/** A failure of the job, worded for the person who started it. */
export function describeFolderJobError(error: unknown, prefix: string): string {
  if (error instanceof ObjectReadError) {
    const path = error.key.startsWith(prefix) ? error.key.slice(prefix.length) : error.key;
    return `Stopped at "${path}". ${error.message}`;
  }
  if (error instanceof Error && error.message) return error.message;
  return 'The folder could not be downloaded.';
}

async function listFolder(
  options: FolderJobOptions,
  report: (found: number) => void
): Promise<ListedObject[]> {
  const { signal } = options;
  const objects: ListedObject[] = [];
  let files = 0;

  try {
    for await (const page of options.listPages(signal)) {
      if (signal.aborted) throw abortError();
      for (const object of page) {
        objects.push(object);
        if (!object.key.endsWith('/')) files += 1;
      }
      report(files);
    }
  } catch (error) {
    if (signal.aborted || isAbortError(error)) throw abortError();
    const reason = error instanceof Error && error.message ? ` ${error.message}` : '';
    throw new Error(`The files in this folder could not be listed.${reason}`);
  }

  if (signal.aborted) throw abortError();
  return objects;
}

/**
 * Saves the folder. Resolves once the whole archive is saved.
 *
 * The target is given up (an empty file the save dialog made is removed) when
 * the folder turns out to have no files, or to be too large for the target.
 *
 * @throws an AbortError when `signal` aborts or the user cancels the download
 *   in the browser; otherwise an error to show as is, after
 *   describeFolderJobError.
 */
export async function runFolderDownload(options: FolderJobOptions): Promise<FolderJobResult> {
  // Progress stops with the job. A read still retrying after the job has
  // failed would otherwise report the download running again, over the row
  // that says why it stopped.
  let over = false;
  const emit = (progress: FolderJobProgress) => {
    if (!over) options.onProgress?.(progress);
  };
  try {
    return await saveFolder(options, emit);
  } finally {
    over = true;
  }
}

async function saveFolder(
  options: FolderJobOptions,
  emit: (progress: FolderJobProgress) => void
): Promise<FolderJobResult> {
  const { target, signal } = options;

  let objects: ListedObject[];
  try {
    objects = await listFolder(options, (found) =>
      emit({
        phase: 'listing',
        totalFiles: found,
        filesDone: 0,
        bytesWritten: 0,
        totalBytes: 0,
        retrying: false,
      })
    );
  } catch (error) {
    await target.discard();
    throw error;
  }

  const plan = planZip(options.folderName, options.prefix, objects);
  // The plan holds what is needed from here on; the listing can go.
  objects = [];

  if (plan.fileCount === 0) {
    await target.discard();
    return { outcome: 'empty' };
  }

  const length = archiveLength(plan);
  if (length > target.maxBytes) {
    await target.discard();
    throw new Error(target.tooLargeMessage(length));
  }

  const state: FolderJobProgress = {
    phase: 'saving',
    totalFiles: plan.fileCount,
    filesDone: 0,
    bytesWritten: 0,
    totalBytes: length,
    retrying: false,
  };
  /** Bytes written when the last retry began; more than this means it recovered. */
  let bytesAtRetry = 0;
  emit({ ...state });

  const open = () => {
    // A new archive each time: a fallback target starts from the beginning.
    state.filesDone = 0;
    state.bytesWritten = 0;
    state.retrying = false;
    return createArchive({
      plan,
      signal,
      prefetch: options.prefetch,
      read: (entry, readSignal) =>
        readObject({
          key: entry.key,
          size: entry.size,
          signal: readSignal,
          sign: options.sign,
          fetch: options.fetch,
          retryDelaysMs: options.retryDelaysMs,
          onRetry: () => {
            state.retrying = true;
            bytesAtRetry = state.bytesWritten;
            emit({ ...state });
          },
        }),
      onProgress: ({ bytesWritten, filesDone }) => {
        state.bytesWritten = bytesWritten;
        state.filesDone = filesDone;
        if (state.retrying && bytesWritten > bytesAtRetry) state.retrying = false;
        // Every byte is made; what is left is the browser putting the file in
        // place, which for a large one can take a moment.
        state.phase = bytesWritten >= length ? 'finishing' : 'saving';
        emit({ ...state });
      },
    }).stream;
  };

  try {
    await target.write(open, length, signal);
  } catch (error) {
    if (!(error instanceof SaveTargetUnavailableError) || !options.fallbackTarget) throw error;

    const fallback = options.fallbackTarget();
    if (length > fallback.maxBytes) throw new Error(fallback.tooLargeMessage(length));
    await fallback.write(open, length, signal);
  }

  return { outcome: 'saved', fileCount: plan.fileCount, bytes: length };
}
