import { describe, expect, it, vi } from 'vitest';
import { unzipSync } from 'fflate';
import { archiveLength, createArchive, type ArchiveOptions, type PrefetchLimits } from './archive';
import { planZip, type ListedObject, type ZipFileEntry } from './zip-plan';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * Bytes as this realm's Uint8Array. jsdom's TextEncoder returns one from its
 * own realm, which client-zip does not take for bytes; a browser's fetch never
 * hands over such a thing.
 */
const bytes = (text: string) => Uint8Array.from(encoder.encode(text));

/** A folder whose objects are the given key/content pairs, listed in that order. */
function folder(files: Record<string, string>) {
  const objects: ListedObject[] = Object.entries(files).map(([key, text]) => ({
    key,
    size: encoder.encode(text).byteLength,
    lastModified: new Date('2026-05-06T07:08:09Z'),
  }));
  return { plan: planZip('f', 'f/', objects), contents: files };
}

/** Reads from the given contents, a few bytes at a time. */
function readerOf(contents: Record<string, string>) {
  return vi.fn(async function* (entry: ZipFileEntry) {
    const content = bytes(contents[entry.key]!);
    for (let i = 0; i < content.length; i += 3) yield content.subarray(i, i + 3);
  });
}

async function drain(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
  }
  const whole = new Uint8Array(chunks.reduce((n, chunk) => n + chunk.byteLength, 0));
  let offset = 0;
  for (const chunk of chunks) {
    whole.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return whole;
}

function build(overrides: Partial<ArchiveOptions> & Pick<ArchiveOptions, 'plan' | 'read'>) {
  return createArchive({ signal: new AbortController().signal, ...overrides });
}

const noPrefetch: PrefetchLimits = {
  maxFileBytes: 0,
  maxBufferedBytes: 0,
  maxInFlight: 0,
  maxAhead: 0,
};

describe('the archive', () => {
  it('holds every file with its content, under the folder name', async () => {
    const { plan, contents } = folder({
      'f/a.txt': 'hello',
      'f/sub/b.txt': 'world!',
      'f/ünï 文件.txt': 'unicode',
    });

    const archive = build({ plan, read: readerOf(contents) });
    const unzipped = unzipSync(await drain(archive.stream));

    expect(Object.keys(unzipped)).toEqual(['f/a.txt', 'f/sub/b.txt', 'f/ünï 文件.txt']);
    expect(decoder.decode(unzipped['f/sub/b.txt'])).toBe('world!');
  });

  it('is exactly as long as announced before it started', async () => {
    const { plan, contents } = folder({ 'f/a.txt': 'hello', 'f/empty.txt': '', 'f/c': 'x' });

    const archive = build({ plan, read: readerOf(contents) });
    const bytes = await drain(archive.stream);

    expect(bytes.byteLength).toBe(archive.length);
    expect(archive.length).toBe(archiveLength(plan));
  });

  it('keeps empty folders', async () => {
    const plan = planZip('f', 'f/', [
      { key: 'f/empty/', size: 0 },
      { key: 'f/a.txt', size: 1 },
    ]);

    const archive = build({ plan, read: readerOf({ 'f/a.txt': 'a' }) });
    const unzipped = unzipSync(await drain(archive.stream));

    expect(Object.keys(unzipped).sort()).toEqual(['f/a.txt', 'f/empty/']);
  });

  it('makes a valid archive of a folder with nothing in it', async () => {
    const plan = planZip('f', 'f/', []);

    const archive = build({ plan, read: readerOf({}) });
    const bytes = await drain(archive.stream);

    expect(bytes.byteLength).toBe(archive.length);
    expect(unzipSync(bytes)).toEqual({});
  });
});

describe('progress', () => {
  it('ends with every byte and every file counted', async () => {
    const { plan, contents } = folder({ 'f/a.txt': 'hello', 'f/b.txt': 'there' });
    const onProgress = vi.fn();

    const archive = build({ plan, read: readerOf(contents), onProgress, progressIntervalMs: 0 });
    await drain(archive.stream);

    expect(onProgress).toHaveBeenLastCalledWith({ bytesWritten: archive.length, filesDone: 2 });
  });

  it('counts a file once it is written whole, not when it starts', async () => {
    const { plan, contents } = folder({ 'f/a.txt': 'hello', 'f/b.txt': 'there' });
    const seen: number[] = [];

    const archive = build({
      plan,
      read: readerOf(contents),
      onProgress: ({ filesDone }) => seen.push(filesDone),
      progressIntervalMs: 0,
    });
    await drain(archive.stream);

    expect(seen[0]).toBe(0);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
  });
});

describe('fetching small files ahead', () => {
  function manySmallFiles(count: number) {
    const files: Record<string, string> = {};
    for (let i = 0; i < count; i++) files[`f/${String(i).padStart(3, '0')}.txt`] = `file ${i}`;
    return folder(files);
  }

  it('fetches several at once, within the limit, and keeps the order', async () => {
    const { plan, contents } = manySmallFiles(20);
    let inFlight = 0;
    let peak = 0;
    const read = vi.fn(async function* (entry: ZipFileEntry) {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      // Later files answer sooner, so a scheduler that wrote files in the
      // order they arrived would scramble the archive.
      await new Promise((resolve) => setTimeout(resolve, 20 - Number(entry.key.slice(2, 5))));
      inFlight -= 1;
      yield bytes(contents[entry.key]!);
    });

    const archive = build({
      plan,
      read,
      prefetch: { maxFileBytes: 1024, maxBufferedBytes: 1024 * 1024, maxInFlight: 4, maxAhead: 50 },
    });
    const unzipped = unzipSync(await drain(archive.stream));

    // Four fetched ahead, plus the file being written.
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(5);
    expect(Object.keys(unzipped)).toEqual(Object.keys(contents));
    expect(decoder.decode(unzipped['f/007.txt'])).toBe('file 7');
  });

  it('holds no more than its memory budget', async () => {
    const { plan, contents } = manySmallFiles(10);
    // Each file is 6-7 bytes; a 14-byte budget fits two.
    const started: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const read = vi.fn(async function* (entry: ZipFileEntry) {
      started.push(entry.key);
      await gate;
      yield bytes(contents[entry.key]!);
    });

    const archive = build({
      plan,
      read,
      prefetch: { maxFileBytes: 1024, maxBufferedBytes: 14, maxInFlight: 8, maxAhead: 50 },
    });
    const draining = drain(archive.stream);
    await new Promise((resolve) => setTimeout(resolve, 20));

    // The file being written, plus the two that fit the budget.
    expect(started.length).toBeLessThanOrEqual(3);

    release();
    await draining;
    expect(started).toHaveLength(10);
  });

  it('reads a large file only when it reaches it, fetching small ones past it meanwhile', async () => {
    const { plan, contents } = folder({
      'f/a.txt': 'first',
      'f/b.bin': 'x'.repeat(100),
      'f/c.txt': 'last',
    });
    const started: string[] = [];
    let firstWritten = false;
    let bigStartedEarly = false;
    const read = vi.fn(async function* (entry: ZipFileEntry) {
      started.push(entry.key);
      if (entry.key === 'f/b.bin' && !firstWritten) bigStartedEarly = true;
      yield bytes(contents[entry.key]!);
      if (entry.key === 'f/a.txt') firstWritten = true;
    });

    const archive = build({
      plan,
      read,
      prefetch: { maxFileBytes: 10, maxBufferedBytes: 1000, maxInFlight: 4, maxAhead: 10 },
    });
    const unzipped = unzipSync(await drain(archive.stream));

    expect(bigStartedEarly).toBe(false);
    expect(started.indexOf('f/c.txt')).toBeLessThan(started.indexOf('f/b.bin'));
    expect(read).toHaveBeenCalledTimes(3);
    expect(decoder.decode(unzipped['f/b.bin'])).toBe('x'.repeat(100));
  });

  it('works with prefetching turned off', async () => {
    const { plan, contents } = manySmallFiles(5);

    const archive = build({ plan, read: readerOf(contents), prefetch: noPrefetch });

    expect(Object.keys(unzipSync(await drain(archive.stream)))).toHaveLength(5);
  });
});

describe('stopping', () => {
  it('fails with the error of the file that could not be read', async () => {
    const { plan } = folder({ 'f/a.txt': 'hello', 'f/b.txt': 'there' });
    const failure = Object.assign(new Error('It is no longer in the bucket.'), { key: 'f/b.txt' });
    const read = vi.fn(async function* (entry: ZipFileEntry) {
      if (entry.key === 'f/b.txt') throw failure;
      yield bytes('hello');
    });

    const archive = build({ plan, read, prefetch: noPrefetch });

    await expect(drain(archive.stream)).rejects.toBe(failure);
  });

  it('fails a prefetched file at its turn, after the files before it', async () => {
    const { plan, contents } = folder({ 'f/a.txt': 'hello', 'f/b.txt': 'there' });
    const failure = new Error('gone');
    const written: string[] = [];
    const read = vi.fn(async function* (entry: ZipFileEntry) {
      if (entry.key === 'f/b.txt') throw failure;
      written.push(entry.key);
      yield bytes(contents[entry.key]!);
    });

    const archive = build({ plan, read });

    await expect(drain(archive.stream)).rejects.toBe(failure);
    expect(written).toEqual(['f/a.txt']);
  });

  it('stops every read when the caller aborts', async () => {
    const { plan } = folder({ 'f/a.txt': 'hello', 'f/b.txt': 'there', 'f/c.txt': 'again' });
    const controller = new AbortController();
    const signals: AbortSignal[] = [];
    const read = vi.fn(async function* (_entry: ZipFileEntry, signal: AbortSignal) {
      signals.push(signal);
      await new Promise((_, reject) =>
        signal.addEventListener('abort', () => reject(new DOMException('stop', 'AbortError')))
      );
      yield new Uint8Array();
    });

    const archive = createArchive({ plan, read, signal: controller.signal });
    const draining = drain(archive.stream);
    await vi.waitFor(() => expect(signals.length).toBeGreaterThan(0));
    controller.abort();

    await expect(draining).rejects.toMatchObject({ name: 'AbortError' });
    expect(signals.every((signal) => signal.aborted)).toBe(true);
  });

  it('stops every read when the stream is cancelled, without an unhandled error', async () => {
    const { plan } = folder({ 'f/a.txt': 'hello', 'f/b.txt': 'there' });
    const signals: AbortSignal[] = [];
    const read = vi.fn(async function* (_entry: ZipFileEntry, signal: AbortSignal) {
      signals.push(signal);
      yield bytes('hel');
      await new Promise((_, reject) =>
        signal.addEventListener('abort', () => reject(new DOMException('stop', 'AbortError')))
      );
    });
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);

    try {
      const archive = build({ plan, read });
      const reader = archive.stream.getReader();
      await reader.read();
      await reader.cancel('user cancelled');
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(signals.length).toBeGreaterThan(0);
      expect(signals.every((signal) => signal.aborted)).toBe(true);
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });

  it('starts nothing when already aborted', async () => {
    const { plan, contents } = folder({ 'f/a.txt': 'hello' });
    const controller = new AbortController();
    controller.abort();
    const read = readerOf(contents);

    const archive = createArchive({ plan, read, signal: controller.signal });

    await expect(drain(archive.stream)).rejects.toMatchObject({ name: 'AbortError' });
    expect(read).not.toHaveBeenCalled();
  });
});
