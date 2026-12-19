/**
 * Reading one object of a folder being saved, as a stream of its bytes.
 *
 * A folder can take hours to save, and over hours a connection drops. Ending
 * the whole archive because one request failed would throw away everything
 * saved before it, so a dropped read is retried from the byte where it
 * stopped, and the bytes already handed on are never sent twice.
 *
 * The archive is only valid if every file is exactly as long as the listing
 * said: its length is promised to the browser before the first byte is read.
 * So each file's bytes are counted here, and a file that turns out longer or
 * shorter than listed stops the archive with its name, rather than producing
 * a ZIP that will not open.
 */

export type ObjectReadFailure = 'missing' | 'denied' | 'changed' | 'unavailable';

/** One object could not be read. Carries its key, so the failure can name the file. */
export class ObjectReadError extends Error {
  readonly key: string;
  readonly failure: ObjectReadFailure;

  constructor(key: string, failure: ObjectReadFailure, message: string) {
    super(message);
    this.name = 'ObjectReadError';
    this.key = key;
    this.failure = failure;
  }
}

export interface ReadObjectOptions {
  key: string;
  /** The size the listing gave. The read stops with an error if the bytes disagree. */
  size: number;
  signal: AbortSignal;
  /**
   * A fresh URL to GET the object from, asked for before every attempt so a
   * retry long after the first request is never refused as expired. It must
   * serve the stored bytes as they are: see `responseContentEncoding`.
   */
  sign: (key: string) => Promise<string>;
  fetch?: typeof fetch;
  /** The pause before each retry in turn; one entry per retry allowed. */
  retryDelaysMs?: readonly number[];
  /** Waits out a pause. The default also waits for the browser to be back online. */
  wait?: (ms: number, signal: AbortSignal) => Promise<void>;
  /** Told about each retry, for showing that the download is waiting rather than stuck. */
  onRetry?: (attempt: number, error: unknown) => void;
}

/**
 * About two minutes in all. Long enough for a router restart or a Wi-Fi
 * hand-over, short enough that a bucket that has really gone away is reported.
 * An attempt that gets further into the file than the one before resets the
 * count, so a long file that drops now and then is never failed for drops it
 * recovered from.
 */
export const DEFAULT_RETRY_DELAYS_MS: readonly number[] = [
  1_000, 2_000, 4_000, 8_000, 15_000, 30_000, 30_000, 30_000,
];

/** How long to wait for an offline browser to come back before counting the attempt. */
const MAX_OFFLINE_WAIT_MS = 15 * 60_000;

/** Answers worth asking again for: timeouts, throttling and server trouble. */
const RETRYABLE_STATUSES = new Set([408, 425, 429, 500, 502, 503, 504]);

function abortError(): DOMException {
  return new DOMException('The download was cancelled.', 'AbortError');
}

function isAbort(error: unknown, signal: AbortSignal): boolean {
  return signal.aborted || (error as { name?: string } | null)?.name === 'AbortError';
}

/** `W/"abc"`, `"abc"` and `abc` are the same version as far as this is concerned. */
function normalizeEtag(value: string | null): string | null {
  if (!value) return null;
  return value.replace(/^W\//, '').replace(/"/g, '').trim() || null;
}

/**
 * Which version of the object an answer holds: its ETag, which the bucket's
 * CORS rules have to expose (the setup guide's do). Without it, when it was
 * last modified, which a browser always lets the page read. Only to the
 * second, but a file replaced within the same second by one of the same
 * length is not a case worth failing every resumed download for.
 */
function versionOf(response: Response): string | null {
  const etag = normalizeEtag(response.headers.get('ETag'));
  if (etag) return `etag:${etag}`;
  const modified = response.headers.get('Last-Modified')?.trim();
  return modified ? `modified:${modified}` : null;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(abortError());
    const timer = setTimeout(done, ms);
    function done() {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }
    function onAbort() {
      clearTimeout(timer);
      reject(abortError());
    }
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/** Waits until the browser says it is online again, or for `ms` at most. */
function untilOnline(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(abortError());
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      window.removeEventListener('online', done);
      signal.removeEventListener('abort', onAbort);
      resolve();
    }
    function onAbort() {
      done();
      reject(abortError());
    }
    window.addEventListener('online', done, { once: true });
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * The default pause: the given time, or while the browser is offline, until
 * it is back. A laptop that slept mid-download wakes offline for a moment;
 * counting that against the retries would fail downloads that only paused.
 */
export async function waitBeforeRetry(ms: number, signal: AbortSignal): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    await untilOnline(MAX_OFFLINE_WAIT_MS, signal);
  }
  await sleep(ms, signal);
}

/** Why the bytes being read can no longer be trusted to be one version of the file. */
function changed(key: string, detail: string): ObjectReadError {
  return new ObjectReadError(
    key,
    'changed',
    `${detail}. It may have been replaced while the folder was being saved.`
  );
}

/**
 * The bytes of one object, exactly `size` of them, in order.
 *
 * Stopping early (the consumer's `return`) cancels the request in flight.
 *
 * @throws ObjectReadError for a failure that retrying cannot fix, or once the
 *   retries are spent; an AbortError when `signal` aborts.
 */
export async function* readObject(
  options: ReadObjectOptions
): AsyncGenerator<Uint8Array, void, undefined> {
  const { key, size, signal } = options;
  const fetchImpl: typeof fetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const delays = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  const wait = options.wait ?? waitBeforeRetry;

  /** Bytes handed on so far. Never sent twice. */
  let delivered = 0;
  /** The version being read, from the first answer. A resumed read must be the same one. */
  let version: string | null = null;
  /**
   * Whether the storage has answered a Range request with the range. From
   * then on, a ranged request that fails is a dropped connection, never the
   * header being refused.
   */
  let rangeAnswered = false;
  /**
   * How far into the file the last attempt that got any bytes reached,
   * counting bytes it skipped. An attempt that gets further than that is
   * progress, even while it is only reading again what was handed on; one
   * that keeps breaking at the same place is not.
   */
  let lastReach = 0;
  /** Failed attempts since an attempt last got further than the one before. */
  let failures = 0;

  async function retryOrGiveUp(error: unknown): Promise<void> {
    if (isAbort(error, signal)) throw abortError();
    if (error instanceof ObjectReadError) throw error;

    failures += 1;
    if (failures > delays.length) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new ObjectReadError(
        key,
        'unavailable',
        `Could not be read after ${failures} attempts (${reason}).`
      );
    }

    options.onRetry?.(failures, error);
    await wait(delays[failures - 1]!, signal);
  }

  while (true) {
    if (signal.aborted) throw abortError();

    const resuming = delivered > 0;
    let ranged = resuming;

    let url: string;
    try {
      url = await options.sign(key);
    } catch (error) {
      await retryOrGiveUp(error);
      continue;
    }

    let response: Response;
    try {
      response = await fetchImpl(url, {
        signal,
        headers: ranged ? { Range: `bytes=${delivered}-` } : undefined,
      });
    } catch (error) {
      if (!ranged || rangeAnswered || isAbort(error, signal)) {
        await retryOrGiveUp(error);
        continue;
      }
      // A bucket whose CORS policy does not allow the Range header fails the
      // request without an answer, exactly as a connection that is still down
      // does. Asking again at once without the header tells the two apart.
      // An answer means the header was refused, and the rest is read from the
      // start, skipping what was handed on: slower, but it needs nothing from
      // the policy. No answer means the connection is down, and the next try
      // asks for the range again.
      try {
        response = await fetchImpl(url, { signal });
        ranged = false;
      } catch (probeError) {
        await retryOrGiveUp(probeError);
        continue;
      }
    }

    const { status } = response;

    if (status === 404) {
      throw new ObjectReadError(key, 'missing', 'It is no longer in the bucket.');
    }
    if (status === 401 || status === 403) {
      throw new ObjectReadError(key, 'denied', 'These keys are not allowed to read it.');
    }
    // A failed If-Match, or a range past the end: the file is not the one listed.
    if (status === 412 || status === 416) {
      throw changed(key, 'It changed');
    }
    if (RETRYABLE_STATUSES.has(status)) {
      void response.body?.cancel().catch(() => {});
      await retryOrGiveUp(new Error(`the storage answered ${status}`));
      continue;
    }

    // 206 for the rest of the file; 200 when the whole file came back, which
    // is also how a server that ignores Range answers a ranged request.
    const partial = status === 206;
    if (!(status === 200 || (ranged && partial))) {
      void response.body?.cancel().catch(() => {});
      throw new ObjectReadError(key, 'unavailable', `The storage answered ${status}.`);
    }

    if (partial) rangeAnswered = true;

    const answeredVersion = versionOf(response);
    if (!resuming) {
      version = answeredVersion;
    } else if (version === null || answeredVersion !== version) {
      // Without a version to compare, the bytes after the break could belong
      // to a different file than the bytes before it.
      void response.body?.cancel().catch(() => {});
      throw changed(key, 'It could not be confirmed to be unchanged after a dropped connection');
    }

    const expectedLength = partial ? size - delivered : size;
    const announced = response.headers.get('Content-Length');
    if (announced !== null && announced !== '' && Number(announced) !== expectedLength) {
      void response.body?.cancel().catch(() => {});
      throw changed(
        key,
        partial
          ? `The rest of it is ${announced} bytes, not the ${expectedLength} left to read`
          : `It is ${announced} bytes now, not the ${size} it was listed with`
      );
    }

    /** Bytes at the start of this answer that were handed on already. */
    let skip = partial ? 0 : delivered;
    /** Where in the file this answer has got to, skipped bytes included. */
    let position = partial ? delivered : 0;
    let received = false;

    if (!response.body) {
      if (expectedLength === 0 && delivered === size) return;
      await retryOrGiveUp(new Error('the answer had no body'));
      continue;
    }

    const reader = response.body.getReader();
    let finished = false;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;

        received = true;
        position += value.byteLength;
        if (position > lastReach) failures = 0;

        let chunk = value;
        if (skip > 0) {
          if (chunk.byteLength <= skip) {
            skip -= chunk.byteLength;
            continue;
          }
          chunk = chunk.subarray(skip);
          skip = 0;
        }

        if (delivered + chunk.byteLength > size) {
          throw changed(key, `It is longer than the ${size} bytes it was listed with`);
        }

        delivered += chunk.byteLength;
        yield chunk;
      }
      finished = true;
    } catch (error) {
      if (error instanceof ObjectReadError || isAbort(error, signal)) throw error;
      // The connection dropped partway: carry on from the byte it stopped at.
      await retryOrGiveUp(error);
      continue;
    } finally {
      if (received) lastReach = position;
      // Releases the connection when this ends early: an error, an abort, or
      // the consumer no longer wanting the rest.
      if (!finished) void reader.cancel().catch(() => {});
    }

    if (delivered === size && skip === 0) return;

    // The answer ended without an error but short of the file: ask again for
    // the rest. (A file that shrank is caught by its length on the next try.)
    await retryOrGiveUp(new Error(`the answer ended after ${delivered} of ${size} bytes`));
  }
}
