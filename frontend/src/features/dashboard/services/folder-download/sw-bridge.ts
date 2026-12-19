/**
 * The page's side of the download helper, public/download-sw.js.
 *
 * Firefox and Safari give a page no way to write a large file to disk. What
 * they do allow is a service worker answering a request with a stream, which
 * the browser saves as an ordinary download, writing it to disk as it comes.
 * So the archive is made here, in the page, and handed to the worker a piece
 * at a time as the browser asks for it; the worker holds only a few megabytes.
 *
 * The exchange, over a MessageChannel the page opens for each download:
 *
 *   page → worker   announce   (posted to the worker, with the channel's port)
 *   worker → page   registered
 *   page            navigates a hidden frame to the download's address
 *   worker → page   started    the browser asked for it; the archive starts
 *   worker → page   pull       the browser wants more
 *   page → worker   chunk | end | error
 *   worker → page   done       the browser has taken every byte
 *   worker → page   cancel     the user cancelled it in the browser
 *
 * A worker with nothing to do is stopped by the browser after about thirty
 * seconds, and messages on a channel do not count as something to do. So the
 * page also pings the worker directly while a download runs, which keeps it
 * alive, and the worker answers each ping on the channel, which tells the page
 * it is still there.
 */

import { SaveTargetUnavailableError, type SaveTarget } from './save-targets';

export const DOWNLOAD_WORKER_URL = '/download-sw.js';
/** Requests under this path are the worker's; nothing else is. */
export const DOWNLOAD_SCOPE = '/__opndrive_download/';
/** Must match PROTOCOL_VERSION in public/download-sw.js. */
export const DOWNLOAD_PROTOCOL_VERSION = 1;
/** Bytes sent to the worker in one message, at most a piece more. */
const BATCH_BYTES = 1024 * 1024;
/**
 * How long a message waits for more pieces once it has one. Pieces that come
 * together go together; a slow download is not held back to fill a batch.
 */
const BATCH_WAIT_MS = 25;

export interface BridgeTimings {
  /** For a new worker to install and activate. */
  activateMs: number;
  /** For the worker to accept the download. */
  registeredMs: number;
  /**
   * For the browser to ask for the download once the frame points at it.
   * Generous: Safari may first ask the user whether to allow downloads.
   */
  startedMs: number;
  pingIntervalMs: number;
  /** Pings without an answer before the worker is taken to be gone. */
  missedPings: number;
}

export const DEFAULT_TIMINGS: BridgeTimings = {
  activateMs: 15_000,
  registeredMs: 10_000,
  startedMs: 90_000,
  pingIntervalMs: 10_000,
  missedPings: 3,
};

export interface BridgeEnvironment {
  container: Pick<ServiceWorkerContainer, 'register'>;
  document: Document;
  randomId: () => string;
  timings: BridgeTimings;
}

function defaultEnvironment(): BridgeEnvironment {
  return {
    container: navigator.serviceWorker,
    document,
    randomId: () => crypto.randomUUID(),
    timings: DEFAULT_TIMINGS,
  };
}

/**
 * What `promise` settles to, if it does by `deadline` (a Date.now() time), or
 * null. A promise already settled always counts, however late it is asked.
 */
async function settledBy<T>(promise: Promise<T>, deadline: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), Math.max(0, deadline - Date.now()));
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function abortError(message = 'The download was cancelled.'): DOMException {
  return new DOMException(message, 'AbortError');
}

/**
 * Asks the server whether the worker changed since it was registered.
 * `register()` keeps a registered worker without asking. Unasked, a changed
 * worker would be found only when the download's own navigation checked, and
 * would then take over in the middle of the download, ending it.
 */
async function lookForNewVersion(
  registration: ServiceWorkerRegistration,
  timeoutMs: number
): Promise<void> {
  if (typeof registration.update !== 'function') return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      registration.update(),
      new Promise<void>((resolve) => (timer = setTimeout(resolve, timeoutMs))),
    ]);
  } catch {
    // Offline, or the server did not answer: the registered worker still works.
  } finally {
    clearTimeout(timer);
  }
}

/** Registers the worker, or finds it registered, and waits until it can answer requests. */
export async function activeDownloadWorker(
  environment: Pick<BridgeEnvironment, 'container' | 'timings'>
): Promise<ServiceWorker> {
  const registration = await environment.container.register(DOWNLOAD_WORKER_URL, {
    scope: DOWNLOAD_SCOPE,
    // Always ask the server whether the worker changed, never the HTTP cache.
    updateViaCache: 'none',
  });
  if (registration.active && !registration.installing && !registration.waiting) {
    await lookForNewVersion(registration, environment.timings.registeredMs);
  }

  const candidate = registration.installing ?? registration.waiting;
  if (!candidate) {
    if (registration.active) return registration.active;
    throw new SaveTargetUnavailableError('The download helper did not install.');
  }
  // Installed but not taking over: the one running is still answering a
  // download, in another tab. It can answer this one too.
  if (candidate.state === 'installed' && registration.active) return registration.active;
  const pending: ServiceWorker = candidate;

  return new Promise<ServiceWorker>((resolve, reject) => {
    // A new version that does not take over leaves the one running in place.
    const giveUp = (message: string) => {
      if (registration.active && registration.active !== pending) resolve(registration.active);
      else reject(new SaveTargetUnavailableError(message));
    };

    const timer = setTimeout(() => {
      pending.removeEventListener('statechange', check);
      giveUp('The download helper took too long to start.');
    }, environment.timings.activateMs);

    function check() {
      if (pending.state === 'activated') {
        clearTimeout(timer);
        pending.removeEventListener('statechange', check);
        resolve(pending);
      } else if (pending.state === 'redundant') {
        clearTimeout(timer);
        pending.removeEventListener('statechange', check);
        giveUp('The download helper failed to install.');
      }
    }

    pending.addEventListener('statechange', check);
    check();
  });
}

interface StreamOptions {
  worker: ServiceWorker;
  fileName: string;
  length: number;
  open: () => ReadableStream<Uint8Array>;
  signal: AbortSignal;
  environment: BridgeEnvironment;
}

/** Sends one archive through the worker into the browser's downloads. */
function streamThroughWorker(options: StreamOptions): Promise<void> {
  const { worker, fileName, length, open, signal, environment } = options;
  const { timings } = environment;

  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(abortError());
      return;
    }

    const id = environment.randomId();
    const channel = new MessageChannel();
    const port = channel.port1;

    type Phase = 'announcing' | 'navigating' | 'streaming' | 'ending' | 'settled';
    let phase: Phase = 'announcing';
    let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
    // A read a batch stopped waiting for, which the next batch starts with.
    let carriedRead: Promise<ReadableStreamReadResult<Uint8Array>> | null = null;
    let frame: HTMLIFrameElement | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Set once the download is announced; settle() clears it, and may run first.
    let pinger: ReturnType<typeof setInterval> | undefined = undefined;
    let unanswered = 0;
    let lastPing = 0;

    const ping = () => {
      lastPing = Date.now();
      try {
        worker.postMessage({ type: 'opndrive-download-ping', id });
      } catch {
        // A worker that is gone cannot be pinged; the missed answers say so.
      }
    };

    function settle(error?: unknown) {
      if (phase === 'settled') return;
      const wasStreaming = phase === 'streaming' || phase === 'ending';
      phase = 'settled';

      clearTimeout(timer);
      clearInterval(pinger);
      signal.removeEventListener('abort', onAbort);
      port.onmessage = null;

      if (error !== undefined) {
        // The worker fails the browser's download with this, so it is not
        // kept as a finished file.
        const message = error instanceof Error ? error.message : 'The download failed.';
        try {
          port.postMessage({ type: 'error', message });
        } catch {
          // The worker is gone; the browser's download fails with it.
        }
        if (wasStreaming) void reader?.cancel(error).catch(() => {});
      }
      port.close();
      frame?.remove();

      if (error === undefined) resolve();
      else reject(error);
    }

    function onAbort() {
      settle(abortError());
    }

    function navigate() {
      phase = 'navigating';
      clearTimeout(timer);
      timer = setTimeout(
        () =>
          settle(new SaveTargetUnavailableError('The browser did not start the download in time.')),
        timings.startedMs
      );

      const doc = environment.document;
      frame = doc.createElement('iframe');
      frame.hidden = true;
      frame.setAttribute('aria-hidden', 'true');
      frame.tabIndex = -1;
      frame.src = `${DOWNLOAD_SCOPE}${id}/${encodeURIComponent(fileName)}`;
      doc.body.appendChild(frame);
      // A page loading in the frame means the request reached the server
      // instead of the worker, so the download will never start. Listened for
      // after the frame is in the page, past any load of its first blank page.
      frame.addEventListener('load', () => {
        if (phase === 'navigating') {
          settle(new SaveTargetUnavailableError('The download helper did not take the download.'));
        }
      });
    }

    function start() {
      phase = 'streaming';
      clearTimeout(timer);
      try {
        reader = open().getReader();
      } catch (error) {
        settle(error);
      }
    }

    async function pump() {
      if (phase !== 'streaming' || !reader) return;
      // Data flowing is reason enough to keep the worker alive, and does not
      // depend on timers, which a hidden tab may run only once a minute.
      if (Date.now() - lastPing > timings.pingIntervalMs / 2) ping();

      // Gathered into one message: a folder of small files comes out as
      // thousands of small pieces, and a message each made the worker's round
      // trips, not the network, what set the pace.
      const parts: Uint8Array[] = [];
      let size = 0;
      let done = false;
      let deadline = 0;
      try {
        while (size < BATCH_BYTES) {
          const read: Promise<ReadableStreamReadResult<Uint8Array>> = (carriedRead ??=
            reader.read());
          const result = parts.length === 0 ? await read : await settledBy(read, deadline);
          if (phase !== 'streaming') return;
          if (result === null) break;
          carriedRead = null;
          if (result.done) {
            done = true;
            break;
          }
          parts.push(result.value);
          size += result.value.byteLength;
          if (parts.length === 1) deadline = Date.now() + BATCH_WAIT_MS;
        }
      } catch (error) {
        settle(error);
        return;
      }

      if (size > 0) {
        // A buffer the page owns, handed over rather than copied again. The
        // pieces themselves may share memory with other data.
        const batch = new Uint8Array(size);
        let offset = 0;
        for (const part of parts) {
          batch.set(part, offset);
          offset += part.byteLength;
        }
        port.postMessage({ type: 'chunk', chunk: batch }, [batch.buffer]);
      }
      if (done) {
        phase = 'ending';
        port.postMessage({ type: 'end' });
      }
    }

    port.onmessage = (event: MessageEvent) => {
      const message = event.data as { type?: string } | null;
      switch (message?.type) {
        case 'registered':
          if (phase === 'announcing') navigate();
          break;
        case 'rejected':
          settle(new SaveTargetUnavailableError('The download helper is out of date.'));
          break;
        case 'started':
          if (phase === 'navigating') start();
          break;
        case 'pull':
          void pump();
          break;
        case 'done':
          if (phase === 'ending') settle();
          break;
        case 'cancel':
          settle(abortError('The download was cancelled in the browser.'));
          break;
        case 'pong':
          unanswered = 0;
          break;
      }
    };

    signal.addEventListener('abort', onAbort, { once: true });

    timer = setTimeout(
      () => settle(new SaveTargetUnavailableError('The download helper did not answer.')),
      timings.registeredMs
    );
    pinger = setInterval(() => {
      unanswered += 1;
      if (unanswered > timings.missedPings) {
        settle(
          phase === 'streaming' || phase === 'ending'
            ? new Error('The browser stopped the download. Try again, and keep this tab open.')
            : new SaveTargetUnavailableError('The download helper stopped answering.')
        );
        return;
      }
      ping();
    }, timings.pingIntervalMs);

    try {
      worker.postMessage(
        {
          type: 'opndrive-download',
          version: DOWNLOAD_PROTOCOL_VERSION,
          id,
          fileName,
          length,
        },
        [channel.port2]
      );
    } catch {
      settle(new SaveTargetUnavailableError('The download helper could not be reached.'));
    }
  });
}

/**
 * The download helper as a place to save to.
 *
 * @throws when the worker cannot be registered here: Firefox refuses in
 *   private windows, and a browser can turn service workers off.
 */
export async function serviceWorkerTarget(
  fileName: string,
  environment: BridgeEnvironment = defaultEnvironment()
): Promise<SaveTarget> {
  const worker = await activeDownloadWorker(environment);

  return {
    kind: 'service-worker',
    maxBytes: Number.POSITIVE_INFINITY,
    write: (open, length, signal) =>
      streamThroughWorker({ worker, fileName, length, open, signal, environment }),
    discard: async () => {},
    tooLargeMessage: () => '',
  };
}
