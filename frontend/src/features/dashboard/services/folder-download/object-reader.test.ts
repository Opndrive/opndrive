import { describe, expect, it, vi } from 'vitest';
import { ObjectReadError, readObject, type ReadObjectOptions } from './object-reader';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

type Reply = {
  status?: number;
  chunks?: string[];
  headers?: Record<string, string>;
  /** Fail the body with this after the chunks, as a dropped connection does. */
  breakWith?: Error;
};

/** A response whose body hands over `chunks` and then ends or breaks. */
function reply({ status = 200, chunks = [], headers = {}, breakWith }: Reply): Response {
  // Pulled one chunk at a time: erroring a stream drops whatever it still has
  // queued, so a stream that queued everything and then broke would hand over
  // nothing at all.
  let next = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (next < chunks.length) controller.enqueue(encoder.encode(chunks[next++]!));
      else if (breakWith) controller.error(breakWith);
      else controller.close();
    },
  });
  return new Response(body, { status, headers });
}

/** A fake fetch answering each call in turn; a thrown Error means no answer at all. */
function fetchAnswering(...answers: (Reply | Error)[]) {
  const calls: { url: string; headers?: Record<string, string> }[] = [];
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), headers: init?.headers as Record<string, string> });
    const answer = answers[calls.length - 1];
    if (!answer) throw new Error('unexpected request');
    if (answer instanceof Error) throw answer;
    return reply(answer);
  });
  return { fetchImpl, calls };
}

function options(
  overrides: Partial<ReadObjectOptions> & { fetch: typeof fetch }
): ReadObjectOptions {
  let signed = 0;
  return {
    key: 'f/hello.txt',
    size: 5,
    signal: new AbortController().signal,
    sign: async () => `https://bucket.example/f/hello.txt?sig=${++signed}`,
    retryDelaysMs: [1, 1, 1],
    wait: async () => {},
    ...overrides,
  };
}

async function readAll(opts: ReadObjectOptions): Promise<string> {
  let text = '';
  for await (const chunk of readObject(opts)) text += decoder.decode(chunk, { stream: true });
  return text;
}

const etag = { ETag: '"v1"' };

describe('reading a file', () => {
  it('hands over its bytes in order', async () => {
    const { fetchImpl, calls } = fetchAnswering({ chunks: ['hel', 'lo'], headers: etag });

    await expect(readAll(options({ fetch: fetchImpl }))).resolves.toBe('hello');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.headers).toBeUndefined();
  });

  it('reads an empty file', async () => {
    const { fetchImpl } = fetchAnswering({ chunks: [] });

    await expect(readAll(options({ fetch: fetchImpl, size: 0 }))).resolves.toBe('');
  });

  it('asks for a fresh signed address for every attempt', async () => {
    const { fetchImpl, calls } = fetchAnswering(
      { status: 503 },
      { chunks: ['hello'], headers: etag }
    );

    await readAll(options({ fetch: fetchImpl }));

    expect(calls.map((call) => call.url)).toEqual([
      'https://bucket.example/f/hello.txt?sig=1',
      'https://bucket.example/f/hello.txt?sig=2',
    ]);
  });

  it('stops the request when the reader stops early', async () => {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('hel'));
      },
      cancel() {
        cancelled = true;
      },
    });
    const fetchImpl = vi.fn(async () => new Response(body, { status: 200 }));

    for await (const chunk of readObject(options({ fetch: fetchImpl }))) {
      expect(decoder.decode(chunk)).toBe('hel');
      break;
    }

    await vi.waitFor(() => expect(cancelled).toBe(true));
  });
});

describe('a connection that drops partway', () => {
  it('carries on from the byte it stopped at, without repeating any', async () => {
    const { fetchImpl, calls } = fetchAnswering(
      { chunks: ['hel'], headers: etag, breakWith: new TypeError('network error') },
      { status: 206, chunks: ['lo'], headers: etag }
    );

    await expect(readAll(options({ fetch: fetchImpl }))).resolves.toBe('hello');
    expect(calls[1]!.headers).toEqual({ Range: 'bytes=3-' });
  });

  it('reads from the start and skips what it had when a ranged request gets no answer', async () => {
    // What a CORS policy that does not allow the Range header looks like.
    const { fetchImpl, calls } = fetchAnswering(
      { chunks: ['hel'], headers: etag, breakWith: new TypeError('network error') },
      new TypeError('Failed to fetch'),
      { chunks: ['he', 'llo'], headers: etag }
    );

    await expect(readAll(options({ fetch: fetchImpl }))).resolves.toBe('hello');
    expect(calls[1]!.headers).toEqual({ Range: 'bytes=3-' });
    expect(calls[2]!.headers).toBeUndefined();
  });

  it('asks for the range again when the connection is still down, rather than start over', async () => {
    // The ranged request and the one without the header both get no answer:
    // the network is down, not the header refused.
    const { fetchImpl, calls } = fetchAnswering(
      { chunks: ['hel'], headers: etag, breakWith: new TypeError('network error') },
      new TypeError('Failed to fetch'),
      new TypeError('Failed to fetch'),
      { status: 206, chunks: ['lo'], headers: etag }
    );

    await expect(readAll(options({ fetch: fetchImpl }))).resolves.toBe('hello');
    expect(calls.map((call) => call.headers)).toEqual([
      undefined,
      { Range: 'bytes=3-' },
      undefined,
      { Range: 'bytes=3-' },
    ]);
  });

  it('keeps asking for the range after signing fails', async () => {
    const { fetchImpl, calls } = fetchAnswering(
      { chunks: ['hel'], headers: etag, breakWith: new TypeError('network error') },
      { status: 206, chunks: ['lo'], headers: etag }
    );
    let signed = 0;
    const sign = async () => {
      signed += 1;
      if (signed === 2) throw new TypeError('Failed to fetch');
      return `https://bucket.example/f/hello.txt?sig=${signed}`;
    };

    await expect(readAll(options({ fetch: fetchImpl, sign }))).resolves.toBe('hello');
    expect(calls[1]!.headers).toEqual({ Range: 'bytes=3-' });
  });

  it('takes a failed ranged request for a drop once a range has been answered', async () => {
    const { fetchImpl, calls } = fetchAnswering(
      { chunks: ['h'], headers: etag, breakWith: new TypeError('drop') },
      { status: 206, chunks: ['e'], headers: etag, breakWith: new TypeError('drop') },
      new TypeError('Failed to fetch'),
      { status: 206, chunks: ['llo'], headers: etag }
    );

    await expect(readAll(options({ fetch: fetchImpl }))).resolves.toBe('hello');
    expect(calls.map((call) => call.headers)).toEqual([
      undefined,
      { Range: 'bytes=1-' },
      { Range: 'bytes=2-' },
      { Range: 'bytes=2-' },
    ]);
  });

  it('counts reading again what it had as progress, when each try gets further', async () => {
    // A bucket that refuses the Range header: every resume reads from the
    // start. Two retries allowed, three drops while reading again.
    const refused = new TypeError('Failed to fetch');
    const { fetchImpl } = fetchAnswering(
      { chunks: ['hel'], headers: etag, breakWith: new TypeError('drop') },
      refused,
      { chunks: ['h'], headers: etag, breakWith: new TypeError('drop') },
      refused,
      { chunks: ['h', 'e'], headers: etag, breakWith: new TypeError('drop') },
      refused,
      { chunks: ['h', 'e', 'llo'], headers: etag }
    );

    await expect(readAll(options({ fetch: fetchImpl, retryDelaysMs: [1, 1] }))).resolves.toBe(
      'hello'
    );
  });

  it('gives up on a file that keeps breaking at the same place', async () => {
    const refused = new TypeError('Failed to fetch');
    const { fetchImpl } = fetchAnswering(
      { chunks: ['hel'], headers: etag, breakWith: new TypeError('drop') },
      refused,
      { chunks: ['h', 'e'], headers: etag, breakWith: new TypeError('drop') },
      refused,
      { chunks: ['h', 'e'], headers: etag, breakWith: new TypeError('drop') },
      refused,
      { chunks: ['h', 'e'], headers: etag, breakWith: new TypeError('drop') }
    );

    await expect(
      readAll(options({ fetch: fetchImpl, retryDelaysMs: [1, 1, 1] }))
    ).rejects.toMatchObject({ failure: 'unavailable' });
  });

  it('skips what it had when the server ignores the range and sends it all', async () => {
    const { fetchImpl } = fetchAnswering(
      { chunks: ['hel'], headers: etag, breakWith: new TypeError('network error') },
      { status: 200, chunks: ['hello'], headers: etag }
    );

    await expect(readAll(options({ fetch: fetchImpl }))).resolves.toBe('hello');
  });

  it('asks again for the rest when an answer ends early without an error', async () => {
    const { fetchImpl, calls } = fetchAnswering(
      { chunks: ['hel'], headers: etag },
      { status: 206, chunks: ['lo'], headers: etag }
    );

    await expect(readAll(options({ fetch: fetchImpl }))).resolves.toBe('hello');
    expect(calls[1]!.headers).toEqual({ Range: 'bytes=3-' });
  });

  it('refuses to join two versions of the file', async () => {
    const { fetchImpl } = fetchAnswering(
      { chunks: ['hel'], headers: etag, breakWith: new TypeError('network error') },
      { status: 206, chunks: ['LO'], headers: { ETag: '"v2"' } }
    );

    const reading = readAll(options({ fetch: fetchImpl }));

    await expect(reading).rejects.toMatchObject({ name: 'ObjectReadError', failure: 'changed' });
  });

  it('refuses to resume a file whose version it could not see', async () => {
    const { fetchImpl } = fetchAnswering(
      { chunks: ['hel'], breakWith: new TypeError('network error') },
      { status: 206, chunks: ['lo'] }
    );

    await expect(readAll(options({ fetch: fetchImpl }))).rejects.toMatchObject({
      failure: 'changed',
    });
  });

  it('tells versions apart by when they were modified where the ETag is hidden', async () => {
    // A bucket whose CORS rules do not expose ETag. Last-Modified is always readable.
    const monday = { 'Last-Modified': 'Mon, 07 Dec 2026 10:00:00 GMT' };
    const resumed = fetchAnswering(
      { chunks: ['hel'], headers: monday, breakWith: new TypeError('drop') },
      { status: 206, chunks: ['lo'], headers: monday }
    );
    const replaced = fetchAnswering(
      { chunks: ['hel'], headers: monday, breakWith: new TypeError('drop') },
      {
        status: 206,
        chunks: ['LO'],
        headers: { 'Last-Modified': 'Tue, 08 Dec 2026 10:00:00 GMT' },
      }
    );

    await expect(readAll(options({ fetch: resumed.fetchImpl }))).resolves.toBe('hello');
    await expect(readAll(options({ fetch: replaced.fetchImpl }))).rejects.toMatchObject({
      failure: 'changed',
    });
  });

  it('treats quoted and weak forms of the same ETag as the same version', async () => {
    const { fetchImpl } = fetchAnswering(
      { chunks: ['hel'], headers: { ETag: '"v1"' }, breakWith: new TypeError('drop') },
      { status: 206, chunks: ['lo'], headers: { ETag: 'W/"v1"' } }
    );

    await expect(readAll(options({ fetch: fetchImpl }))).resolves.toBe('hello');
  });

  it('never fails a file for drops it recovered from', async () => {
    // Four drops against three retries: each drop came after progress.
    const { fetchImpl } = fetchAnswering(
      { chunks: ['h'], headers: etag, breakWith: new TypeError('drop') },
      { status: 206, chunks: ['e'], headers: etag, breakWith: new TypeError('drop') },
      { status: 206, chunks: ['l'], headers: etag, breakWith: new TypeError('drop') },
      { status: 206, chunks: ['l'], headers: etag, breakWith: new TypeError('drop') },
      { status: 206, chunks: ['o'], headers: etag }
    );

    await expect(readAll(options({ fetch: fetchImpl }))).resolves.toBe('hello');
  });
});

describe('retrying', () => {
  it('retries throttling and server errors with the given pauses', async () => {
    const wait = vi.fn(async () => {});
    const onRetry = vi.fn();
    const { fetchImpl } = fetchAnswering(
      { status: 503 },
      new TypeError('Failed to fetch'),
      { status: 429 },
      { chunks: ['hello'], headers: etag }
    );

    await expect(
      readAll(options({ fetch: fetchImpl, wait, onRetry, retryDelaysMs: [10, 20, 30] }))
    ).resolves.toBe('hello');
    expect(wait.mock.calls.map((call) => (call as unknown[])[0])).toEqual([10, 20, 30]);
    expect(onRetry).toHaveBeenCalledTimes(3);
  });

  it('gives up once the retries are spent, naming the file', async () => {
    const { fetchImpl, calls } = fetchAnswering(
      { status: 500 },
      { status: 500 },
      { status: 500 },
      { status: 500 }
    );

    const error = await readAll(options({ fetch: fetchImpl })).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ObjectReadError);
    expect(error).toMatchObject({ key: 'f/hello.txt', failure: 'unavailable' });
    expect((error as Error).message).toMatch(/after 4 attempts/);
    expect(calls).toHaveLength(4);
  });
});

describe('answers that retrying cannot fix', () => {
  it.each([
    [404, 'missing'],
    [403, 'denied'],
    [401, 'denied'],
    [412, 'changed'],
    [416, 'changed'],
    [400, 'unavailable'],
  ])('stops at once on %i', async (status, failure) => {
    const { fetchImpl, calls } = fetchAnswering({ status });

    await expect(readAll(options({ fetch: fetchImpl }))).rejects.toMatchObject({ failure });
    expect(calls).toHaveLength(1);
  });

  it('stops a file announced at a different size than listed, before reading it', async () => {
    const { fetchImpl } = fetchAnswering({
      chunks: ['hello!'],
      headers: { ...etag, 'Content-Length': '6' },
    });

    const error = await readAll(options({ fetch: fetchImpl })).catch((e: unknown) => e);

    expect(error).toMatchObject({ failure: 'changed' });
    expect((error as Error).message).toMatch(/6 bytes now, not the 5/);
  });

  it('stops a file that turns out longer than listed', async () => {
    const { fetchImpl } = fetchAnswering({ chunks: ['hello', 'world'], headers: etag });

    await expect(readAll(options({ fetch: fetchImpl }))).rejects.toMatchObject({
      failure: 'changed',
    });
  });

  it('does not count a partial answer against the length of the whole file', async () => {
    const { fetchImpl } = fetchAnswering(
      { chunks: ['hel'], headers: etag, breakWith: new TypeError('drop') },
      { status: 206, chunks: ['lo'], headers: { ...etag, 'Content-Length': '2' } }
    );

    await expect(readAll(options({ fetch: fetchImpl }))).resolves.toBe('hello');
  });
});

describe('cancelling', () => {
  it('stops without retrying when cancelled mid-read', async () => {
    const controller = new AbortController();
    // As a real fetch does, aborting the request breaks its body.
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = new ReadableStream<Uint8Array>({
        start(stream) {
          stream.enqueue(encoder.encode('hel'));
          init?.signal?.addEventListener('abort', () =>
            stream.error(new DOMException('aborted', 'AbortError'))
          );
        },
      });
      return new Response(body, { status: 200 });
    });
    const reading = (async () => {
      const chunks: Uint8Array[] = [];
      for await (const chunk of readObject(
        options({ fetch: fetchImpl, signal: controller.signal })
      )) {
        chunks.push(chunk);
        controller.abort();
      }
      return chunks;
    })();

    await expect(reading).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('stops during a pause between attempts', async () => {
    const controller = new AbortController();
    const { fetchImpl } = fetchAnswering({ status: 503 }, { chunks: ['hello'] });
    const wait = vi.fn(async () => {
      controller.abort();
      throw new DOMException('cancelled', 'AbortError');
    });

    await expect(
      readAll(options({ fetch: fetchImpl, signal: controller.signal, wait }))
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('does not start when already cancelled', async () => {
    const controller = new AbortController();
    controller.abort();
    const { fetchImpl } = fetchAnswering({ chunks: ['hello'] });

    await expect(
      readAll(options({ fetch: fetchImpl, signal: controller.signal }))
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
