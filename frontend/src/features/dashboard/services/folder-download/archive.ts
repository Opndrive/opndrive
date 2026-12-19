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

/** The most entries the plain end record can count; at this many, the count is in a Zip64 one. */
const MAX_PLAIN_ENTRIES = 0xffff;
const MAX_32_BITS = BigInt(0xffffffff);
const END_RECORD_BYTES = 22;
/** A Zip64 end record and the locator that points to it. */
const ZIP64_END_BYTES = 76;
const nameEncoder = new TextEncoder();

/**
 * Whether the archive needs a Zip64 end record that client-zip will not write.
 *
 * From 65,535 entries the plain end record cannot hold the count, and a Zip64
 * end record has to give it. client-zip writes one only when a file, or where
 * the central directory starts, passes 4 GiB, so a folder of that many small
 * files got none: an extractor that trusts the count saw 65,535 entries at
 * most. The layout is worked out here as client-zip lays it out, and checked
 * against its own prediction. Should a version of it ever lay it out another
 * way, nothing is added, rather than something wrong.
 */
function needsOwnZip64End(plan: ZipPlan, predicted: bigint): boolean {
  if (plan.entries.length < MAX_PLAIN_ENTRIES) return false;

  // Each entry: a 30-byte local header and a 16-byte data descriptor around
  // its name and bytes, then a 46-byte central directory record with its name.
  let local = BigInt(0);
  let central = BigInt(0);
  for (const entry of plan.entries) {
    const size = entry.kind === 'file' ? BigInt(entry.size) : BigInt(0);
    // Past 4 GiB client-zip writes the Zip64 end record itself.
    if (size >= MAX_32_BITS) return false;
    const name = BigInt(nameEncoder.encode(entry.path).byteLength);
    local += BigInt(46) + name + size;
    central += BigInt(46) + name;
  }
  if (local >= MAX_32_BITS) return false;

  return predicted === local + central + BigInt(END_RECORD_BYTES);
}

/** How long client-zip's archive is, and whether the Zip64 end record is added to it. */
function layoutOf(plan: ZipPlan) {
  const predicted = predictLength(describe(plan));
  const ownZip64End = needsOwnZip64End(plan, predicted);
  const zipLength = Number(predicted);
  return { zipLength, ownZip64End, length: zipLength + (ownZip64End ? ZIP64_END_BYTES : 0) };
}

/** The exact length of the archive this plan makes. */
export function archiveLength(plan: ZipPlan): number {
  return layoutOf(plan).length;
}

/**
 * The Zip64 end record for an archive of `count` entries whose central
 * directory starts at `offset` and is `size` bytes long, with its locator.
 * Both go just before the plain end record.
 */
function zip64End(count: number, size: number, offset: number): Uint8Array {
  const bytes = new Uint8Array(ZIP64_END_BYTES);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0x06064b50, true);
  // The size of the rest of the record.
  view.setBigUint64(4, BigInt(44), true);
  // Made by, and needed to extract: version 4.5, the one with Zip64.
  view.setUint16(12, 45, true);
  view.setUint16(14, 45, true);
  // Bytes 16 to 23: this disk and the one the directory starts on, both 0.
  view.setBigUint64(24, BigInt(count), true);
  view.setBigUint64(32, BigInt(count), true);
  view.setBigUint64(40, BigInt(size), true);
  view.setBigUint64(48, BigInt(offset), true);

  view.setUint32(56, 0x07064b50, true);
  // Where the record above starts: right after the central directory.
  view.setBigUint64(64, BigInt(offset + size), true);
  view.setUint32(72, 1, true);
  return bytes;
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
  const { length, zipLength, ownZip64End } = layoutOf(plan);

  // Reads stop when the caller aborts, and when the archive stops for any
  // other reason, so nothing fetched ahead outlives it.
  const reads = new AbortController();
  const stopReads = () => reads.abort();
  if (options.signal.aborted) stopReads();
  else options.signal.addEventListener('abort', stopReads, { once: true });

  const prefetcher = new Prefetcher(plan, read, reads.signal, limits);

  /**
   * A file's bytes, stopping every other read if they fail. A failed file
   * ends the archive, and client-zip does not say so to the entries it was
   * reading: files fetched ahead would go on downloading, and retrying, for
   * an archive that is already over.
   */
  async function* failingTogether(chunks: AsyncIterable<Uint8Array>) {
    try {
      yield* chunks;
    } catch (error) {
      stopReads();
      throw error;
    }
  }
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
      let input: Uint8Array | AsyncIterable<Uint8Array>;
      try {
        input = fetched ? await fetched : failingTogether(read(entry, reads.signal));
      } catch (error) {
        stopReads();
        throw error;
      }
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

  /** Where client-zip's plain end record starts, which the Zip64 one goes before. */
  const endAt = zipLength - END_RECORD_BYTES;
  let zipBytes = 0;
  const endRecord: Uint8Array[] = [];

  const counted = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      const start = zipBytes;
      zipBytes += chunk.byteLength;

      let out = chunk;
      if (ownZip64End && zipBytes > endAt) {
        // The plain end record is held back until the archive is complete.
        out = chunk.subarray(0, Math.max(0, endAt - start));
        endRecord.push(chunk.subarray(out.byteLength));
      }
      if (out.byteLength > 0) {
        bytesWritten += out.byteLength;
        controller.enqueue(out);
      }
      report(false);
    },
    flush(controller) {
      options.signal.removeEventListener('abort', stopReads);

      if (ownZip64End) {
        const held = endRecord.reduce((total, part) => total + part.byteLength, 0);
        const record = new Uint8Array(Math.max(held, END_RECORD_BYTES));
        let offset = 0;
        for (const part of endRecord) {
          record.set(part, offset);
          offset += part.byteLength;
        }
        const view = new DataView(record.buffer);
        const directorySize = view.getUint32(12, true);
        const directoryAt = view.getUint32(16, true);
        if (
          held !== END_RECORD_BYTES ||
          view.getUint32(0, true) !== 0x06054b50 ||
          directoryAt + directorySize !== endAt
        ) {
          controller.error(new Error('The archive did not end the way it was planned to.'));
          return;
        }
        for (const bytes of [zip64End(plan.entries.length, directorySize, directoryAt), record]) {
          bytesWritten += bytes.byteLength;
          controller.enqueue(bytes);
        }
      }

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
