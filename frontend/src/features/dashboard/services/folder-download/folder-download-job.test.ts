// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { unzipSync } from 'fflate';
import {
  describeFolderJobError,
  runFolderDownload,
  type FolderJobOptions,
  type FolderJobProgress,
} from './folder-download-job';
import { SaveTargetUnavailableError, type SaveTarget } from './save-targets';
import type { ListedObject } from './zip-plan';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** A bucket holding these keys, and a fetch that serves them from signed URLs. */
function bucket(files: Record<string, string>) {
  const missing = new Set<string>();
  const dropOnce = new Set<string>();
  const fetch = vi.fn(async (input: RequestInfo | URL) => {
    const key = decodeURIComponent(new URL(String(input)).pathname.slice(1));
    if (dropOnce.delete(key)) throw new TypeError('Failed to fetch');
    if (missing.has(key) || !(key in files)) return new Response('NoSuchKey', { status: 404 });
    const body = encoder.encode(files[key]!);
    return new Response(body, {
      status: 200,
      headers: { 'Content-Length': String(body.byteLength), ETag: `"${key.length}"` },
    });
  });
  const listed: ListedObject[] = Object.entries(files).map(([key, text]) => ({
    key,
    size: encoder.encode(text).byteLength,
    lastModified: new Date('2026-03-04T05:06:07Z'),
  }));
  return {
    fetch: fetch as unknown as typeof globalThis.fetch,
    fetchSpy: fetch,
    listed,
    missing,
    dropOnce,
    sign: async (key: string) => `https://bucket.test/${encodeURIComponent(key)}`,
  };
}

/** Pages of `size` objects. */
function pages(objects: ListedObject[], size = 2) {
  return async function* () {
    for (let i = 0; i < objects.length; i += size) yield objects.slice(i, i + size);
  };
}

function collectingTarget(maxBytes = Number.POSITIVE_INFINITY) {
  const result: { bytes: Uint8Array | null; discarded: boolean; length: number | null } = {
    bytes: null,
    discarded: false,
    length: null,
  };
  const target: SaveTarget = {
    kind: 'memory',
    maxBytes,
    async write(open, length) {
      result.length = length;
      result.bytes = new Uint8Array(await new Response(open()).arrayBuffer());
    },
    async discard() {
      result.discarded = true;
    },
    tooLargeMessage: (length) => `Too large at ${length} bytes.`,
  };
  return { target, result };
}

function options(
  store: ReturnType<typeof bucket>,
  target: SaveTarget,
  overrides: Partial<FolderJobOptions> = {}
): FolderJobOptions {
  return {
    folderName: 'Trip',
    prefix: 'photos/Trip/',
    listPages: pages(store.listed),
    sign: store.sign,
    fetch: store.fetch,
    target,
    signal: new AbortController().signal,
    retryDelaysMs: [0, 0],
    ...overrides,
  };
}

describe('saving a folder', () => {
  it('saves every file under the folder, named relative to it', async () => {
    const store = bucket({
      'photos/Trip/a.jpg': 'aaaa',
      'photos/Trip/day 2/b.jpg': 'bb',
      'photos/Trip/day 2/notes/c.txt': 'see',
    });
    const { target, result } = collectingTarget();

    const outcome = await runFolderDownload(options(store, target));

    expect(outcome).toEqual({ outcome: 'saved', fileCount: 3, bytes: result.length });
    const unzipped = unzipSync(result.bytes!);
    expect(Object.keys(unzipped)).toEqual([
      'Trip/a.jpg',
      'Trip/day 2/b.jpg',
      'Trip/day 2/notes/c.txt',
    ]);
    expect(decoder.decode(unzipped['Trip/day 2/notes/c.txt'])).toBe('see');
    expect(result.bytes!.byteLength).toBe(result.length);
  });

  it('asks for the stored bytes of each file, and nothing outside the folder', async () => {
    const store = bucket({ 'photos/Trip/a.jpg': 'aaaa' });
    const { target } = collectingTarget();

    await runFolderDownload(options(store, target));

    expect(store.fetchSpy).toHaveBeenCalledTimes(1);
    expect(String(store.fetchSpy.mock.calls[0]![0])).toBe(
      'https://bucket.test/photos%2FTrip%2Fa.jpg'
    );
  });

  it('reports finding files, then saving them, then finishing', async () => {
    const store = bucket({
      'photos/Trip/a': '1',
      'photos/Trip/b': '2',
      'photos/Trip/c': '3',
      'photos/Trip/empty/': '',
    });
    const { target } = collectingTarget();
    const seen: FolderJobProgress[] = [];

    await runFolderDownload(options(store, target, { onProgress: (p) => seen.push(p) }));

    const listing = seen.filter((p) => p.phase === 'listing').map((p) => p.totalFiles);
    // Two pages: the folder marker is not a file.
    expect(listing).toEqual([2, 3]);
    expect(seen.some((p) => p.phase === 'saving')).toBe(true);
    const last = seen.at(-1)!;
    expect(last.phase).toBe('finishing');
    expect(last.filesDone).toBe(3);
    expect(last.bytesWritten).toBe(last.totalBytes);
  });
});

describe('when there is nothing to save', () => {
  it('gives up the target for a folder with no files', async () => {
    const store = bucket({});
    const { target, result } = collectingTarget();

    const outcome = await runFolderDownload(options(store, target));

    expect(outcome).toEqual({ outcome: 'empty' });
    expect(result.discarded).toBe(true);
    expect(result.bytes).toBeNull();
  });

  it('gives up the target for a folder holding only empty folders', async () => {
    const store = bucket({ 'photos/Trip/': '', 'photos/Trip/later/': '' });
    const { target, result } = collectingTarget();

    await expect(runFolderDownload(options(store, target))).resolves.toEqual({
      outcome: 'empty',
    });
    expect(result.discarded).toBe(true);
  });
});

describe('when it cannot be saved', () => {
  it('says why when the archive is too large for where it is going, before reading a file', async () => {
    const store = bucket({ 'photos/Trip/a': 'x'.repeat(100) });
    const { target, result } = collectingTarget(50);

    await expect(runFolderDownload(options(store, target))).rejects.toThrow(/^Too large at \d+/);
    expect(result.discarded).toBe(true);
    expect(store.fetchSpy).not.toHaveBeenCalled();
  });

  it('says so when the folder cannot be listed', async () => {
    const store = bucket({});
    const { target, result } = collectingTarget();
    const listPages = async function* (): AsyncGenerator<ListedObject[]> {
      yield [];
      throw new Error('Access Denied');
    };

    await expect(runFolderDownload(options(store, target, { listPages }))).rejects.toThrow(
      'The files in this folder could not be listed. Access Denied'
    );
    expect(result.discarded).toBe(true);
  });

  it('names the file that could not be read', async () => {
    const store = bucket({ 'photos/Trip/a': '1', 'photos/Trip/sub/b.txt': '2' });
    store.missing.add('photos/Trip/sub/b.txt');
    const { target } = collectingTarget();

    const error = await runFolderDownload(options(store, target)).catch((e: unknown) => e);

    expect(describeFolderJobError(error, 'photos/Trip/')).toBe(
      'Stopped at "sub/b.txt". It is no longer in the bucket.'
    );
  });

  it('carries on past a dropped connection, and says it is retrying meanwhile', async () => {
    const store = bucket({ 'photos/Trip/a': 'hello', 'photos/Trip/b': 'there' });
    store.dropOnce.add('photos/Trip/b');
    const { target, result } = collectingTarget();
    const seen: FolderJobProgress[] = [];

    await runFolderDownload(options(store, target, { onProgress: (p) => seen.push(p) }));

    expect(seen.some((p) => p.retrying)).toBe(true);
    expect(seen.at(-1)!.retrying).toBe(false);
    expect(decoder.decode(unzipSync(result.bytes!)['Trip/b'])).toBe('there');
  });

  it('reports nothing more once it has failed, though a file fetched ahead was retrying', async () => {
    // The row says why the download stopped; a late "retrying" would put it
    // back to running, for good.
    const store = bucket({ 'photos/Trip/a': 'hello', 'photos/Trip/b': 'there' });
    store.fetchSpy.mockImplementation(async (input: RequestInfo | URL) => {
      const key = decodeURIComponent(new URL(String(input)).pathname.slice(1));
      if (key === 'photos/Trip/a') return new Response('NoSuchKey', { status: 404 });
      throw new TypeError('Failed to fetch');
    });
    const { target } = collectingTarget();
    const progress = vi.fn();

    await expect(
      runFolderDownload(
        options(store, target, { onProgress: progress, retryDelaysMs: [10, 10, 10, 10, 10, 10] })
      )
    ).rejects.toMatchObject({ name: 'ObjectReadError' });
    const reported = progress.mock.calls.length;
    const fetched = store.fetchSpy.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(progress).toHaveBeenCalledTimes(reported);
    // And the file fetched ahead stopped trying.
    expect(store.fetchSpy).toHaveBeenCalledTimes(fetched);
  });
});

describe('stopping', () => {
  it('stops while listing, and gives up the target', async () => {
    const store = bucket({});
    const { target, result } = collectingTarget();
    const controller = new AbortController();
    const listPages = async function* (): AsyncGenerator<ListedObject[]> {
      yield [{ key: 'photos/Trip/a', size: 1 }];
      controller.abort();
      yield [{ key: 'photos/Trip/b', size: 1 }];
    };

    await expect(
      runFolderDownload(options(store, target, { listPages, signal: controller.signal }))
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(result.discarded).toBe(true);
  });

  it('stops while saving', async () => {
    const store = bucket({ 'photos/Trip/a': 'hello', 'photos/Trip/b': 'there' });
    const controller = new AbortController();
    const target: SaveTarget = {
      ...collectingTarget().target,
      async write(open) {
        const reader = open().getReader();
        await reader.read();
        controller.abort();
        while (!(await reader.read()).done) {
          // Draining until the abort lands.
        }
      },
    };

    await expect(
      runFolderDownload(options(store, target, { signal: controller.signal }))
    ).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('when the chosen way of saving does not work here', () => {
  function unavailable(): SaveTarget {
    return {
      ...collectingTarget().target,
      kind: 'service-worker',
      write: async () => {
        throw new SaveTargetUnavailableError('The download helper did not take the download.');
      },
    };
  }

  it('saves the other way instead', async () => {
    const store = bucket({ 'photos/Trip/a': 'hello' });
    const fallback = collectingTarget();

    await runFolderDownload(
      options(store, unavailable(), { fallbackTarget: () => fallback.target })
    );

    expect(decoder.decode(unzipSync(fallback.result.bytes!)['Trip/a'])).toBe('hello');
  });

  it('says why when the other way cannot hold this much', async () => {
    const store = bucket({ 'photos/Trip/a': 'x'.repeat(100) });
    const fallback = collectingTarget(10);

    await expect(
      runFolderDownload(options(store, unavailable(), { fallbackTarget: () => fallback.target }))
    ).rejects.toThrow(/^Too large at/);
  });

  it('fails as it is when there is no other way', async () => {
    const store = bucket({ 'photos/Trip/a': 'hello' });

    await expect(runFolderDownload(options(store, unavailable()))).rejects.toBeInstanceOf(
      SaveTargetUnavailableError
    );
  });
});
