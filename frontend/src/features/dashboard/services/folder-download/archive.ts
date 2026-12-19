/**
 * The folder's ZIP archive as a stream, built as it is read.
 *
 * Nothing here holds the archive. Each file is read from the bucket only when
 * the archive gets to it, its bytes pass straight through to whatever saves
 * them, and the stream is pulled, so a slow disk slows the reads instead of
 * filling memory. A 500 GB folder needs no more memory than a small one.
 *
 * Files are stored, not compressed. Most of what fills a large folder (photos,
 * video, archives) is compressed already, and storing is what makes the
 * archive's exact length known before it starts: the browser can then show
 * real progress, and a download cut short is reported as failed instead of
 * being kept as a broken file.
 */

import { makeZip, predictLength } from 'client-zip';
import type { ZipFileEntry, ZipPlan } from './zip-plan';

export interface ArchiveProgress {
  /** Bytes of the archive produced so far. */
  bytesWritten: number;
  /** Files written whole into the archive. */
  filesDone: number;
}

/**
 * How far ahead of the file being written small files are fetched.
 *
 * Reading a folder of many small files one after another spends most of its
 * time waiting for each request to start, not moving bytes. Files up to
 * `maxFileBytes` are fetched ahead, a few at once, and held until their turn,
 * within a fixed memory budget. Larger files are read when they are reached,
 * straight through.
 */
export interface PrefetchLimits {
  maxFileBytes: number;
  maxBufferedBytes: number;
  maxInFlight: number;
  /** How many entries past the current one may be fetched. */
  maxAhead: number;
}

export const DEFAULT_PREFETCH: PrefetchLimits = {
  maxFileBytes: 4 * 1024 * 1024,
  maxBufferedBytes: 32 * 1024 * 1024,
  maxInFlight: 6,
  maxAhead: 256,
};

export interface ArchiveOptions {
  plan: ZipPlan;
  /** The bytes of one file, exactly `entry.size` of them. */
  read: (entry: ZipFileEntry, signal: AbortSignal) => AsyncIterable<Uint8Array>;
  signal: AbortSignal;
  onProgress?: (progress: ArchiveProgress) => void;
  prefetch?: PrefetchLimits;
  /** How often progress is reported while bytes flow, at most. */
  progressIntervalMs?: number;
}

export interface FolderArchive {
  stream: ReadableStream<Uint8Array>;
  /** The archive's exact length in bytes, known before it starts. */
  length: number;
}

/** One entry as client-zip takes it: a folder has neither size nor input. */
type ZipInput =
  | { name: string; lastModified: Date }
  | {
      name: string;
      lastModified: Date;
      size: number;
      input: Uint8Array | AsyncIterable<Uint8Array>;
    };

/** What predictLength and makeZip are each given for an entry: the same, in the same order. */
function describe(plan: ZipPlan) {
  return plan.entries.map((entry) =>
    entry.kind === 'folder' ? { name: entry.path } : { name: entry.path, size: entry.size }
  );
}

/** The exact length of the archive this plan makes. */
export function archiveLength(plan: ZipPlan): number {
  return Number(predictLength(describe(plan)));
}

function abortError(): DOMException {
  return new DOMException('The download was cancelled.', 'AbortError');
}

async function readWhole(chunks: AsyncIterable<Uint8Array>, size: number): Promise<Uint8Array> {
  const whole = new Uint8Array(size);
  let offset = 0;
  for await (const chunk of chunks) {
    whole.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return whole;
}

/** Fetches small files ahead of the one being written. See PrefetchLimits. */
class Prefetcher {
  private readonly fetched = new Map<number, Promise<Uint8Array>>();
  private buffered = 0;
  private inFlight = 0;
  /** The next entry to consider fetching. */
  private cursor = 0;
  /** The entry being written. */
  private current = 0;

  constructor(
    private readonly plan: ZipPlan,
    private readonly read: ArchiveOptions['read'],
    private readonly signal: AbortSignal,
    private readonly limits: PrefetchLimits
  ) {}

  /** The archive has moved on to entry `index`. */
  advance(index: number): void {
    this.current = index;
    this.cursor = Math.max(this.cursor, index + 1);
    this.fill();
  }

  /** The bytes of entry `index` if it was fetched ahead, or undefined to read it now. */
  take(index: number): Promise<Uint8Array> | undefined {
    const bytes = this.fetched.get(index);
    if (!bytes) return undefined;

    this.fetched.delete(index);
    this.buffered -= (this.plan.entries[index] as ZipFileEntry).size;
    this.fill();
    return bytes;
  }

  private fill(): void {
    const { entries } = this.plan;
    const { maxFileBytes, maxBufferedBytes, maxInFlight, maxAhead } = this.limits;

    while (
      !this.signal.aborted &&
      this.cursor < entries.length &&
      this.cursor <= this.current + maxAhead &&
      this.inFlight < maxInFlight
    ) {
      const entry = entries[this.cursor]!;

      if (entry.kind === 'file' && entry.size <= maxFileBytes) {
        // Out of budget: wait for the files held to be written. Skipping past
        // this one would leave it to be read later, one at a time.
        if (this.buffered + entry.size > maxBufferedBytes) return;

        this.buffered += entry.size;
        this.inFlight += 1;

        const bytes = readWhole(this.read(entry, this.signal), entry.size);
        const settle = () => {
          this.inFlight -= 1;
          this.fill();
        };
        bytes.then(settle, settle);
        // Handled where it is taken. Marked handled here too, so a fetch that
        // fails after the archive has already stopped is not reported as an
        // unhandled rejection.
        bytes.catch(() => {});
        this.fetched.set(this.cursor, bytes);
      }

      this.cursor += 1;
    }
  }
}

/**
 * Builds the archive for `plan`. The first file is asked for as soon as it is
 * built, so build it when the archive is about to be saved; `archiveLength`
 * gives the length without starting anything.
 *
 * The stream fails with the error that stopped it: an ObjectReadError naming
 * the file that could not be read, or an AbortError when `signal` aborted.
 * Cancelling the stream stops every read in flight.
 */
export function createArchive(options: ArchiveOptions): FolderArchive {
  const { plan, read } = options;
  const limits = options.prefetch ?? DEFAULT_PREFETCH;
  const interval = options.progressIntervalMs ?? 250;
  const length = archiveLength(plan);

  // Reads stop when the caller aborts, and when the archive stops for any
  // other reason, so nothing fetched ahead outlives it.
  const reads = new AbortController();
  const stopReads = () => reads.abort();
  if (options.signal.aborted) stopReads();
  else options.signal.addEventListener('abort', stopReads, { once: true });

  const prefetcher = new Prefetcher(plan, read, reads.signal, limits);
  /** One date for entries the listing gave none, so the archive does not depend on when each was reached. */
  const fallbackDate = new Date();

  let bytesWritten = 0;
  let filesDone = 0;
  let lastReport = 0;
  const report = (force: boolean) => {
    const now = Date.now();
    if (!force && now - lastReport < interval) return;
    lastReport = now;
    options.onProgress?.({ bytesWritten, filesDone });
  };

  let next = 0;
  /** The file handed to the archive last, until the archive asks for the next entry. */
  let writing = false;

  // An iterator rather than a generator: when the archive stream is cancelled,
  // client-zip calls `throw` on it, and a generator would rethrow that as an
  // unhandled rejection. This one stops the reads and ends quietly.
  const entries: AsyncIterableIterator<ZipInput> = {
    [Symbol.asyncIterator]() {
      return this;
    },
    async next() {
      if (writing) {
        writing = false;
        filesDone += 1;
        report(true);
      }

      if (reads.signal.aborted) throw abortError();
      if (next >= plan.entries.length) return { done: true, value: undefined };

      const index = next++;
      const entry = plan.entries[index]!;
      prefetcher.advance(index);

      if (entry.kind === 'folder') {
        return {
          done: false,
          value: { name: entry.path, lastModified: entry.lastModified ?? fallbackDate },
        };
      }

      const fetched = prefetcher.take(index);
      const input = fetched ? await fetched : read(entry, reads.signal);
      writing = true;

      return {
        done: false,
        value: {
          name: entry.path,
          size: entry.size,
          lastModified: entry.lastModified ?? fallbackDate,
          input,
        },
      };
    },
    async return() {
      stopReads();
      return { done: true, value: undefined };
    },
    async throw() {
      stopReads();
      return { done: true, value: undefined };
    },
  };

  const zip = makeZip(entries);

  const counted = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      bytesWritten += chunk.byteLength;
      controller.enqueue(chunk);
      report(false);
    },
    flush(controller) {
      options.signal.removeEventListener('abort', stopReads);
      report(true);
      // Every file is held to its listed size, so this cannot happen unless
      // something here is wrong. Failing beats a "finished" archive that is
      // not the length the browser was told, which it would keep as corrupt.
      if (bytesWritten !== length) {
        controller.error(
          new Error(`The archive came out at ${bytesWritten} bytes instead of ${length}.`)
        );
      }
    },
  });

  return { stream: zip.pipeThrough(counted), length };
}
