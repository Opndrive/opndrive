// @vitest-environment node
/**
 * The download helper end to end: the real worker script, run against a fake
 * `self`, the real page side, and a stand-in for the browser that asks the
 * worker for the download and reads the answer the way a download manager
 * would.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { unzipSync } from 'fflate';
import {
  activeDownloadWorker,
  DOWNLOAD_PROTOCOL_VERSION,
  serviceWorkerTarget,
  type BridgeEnvironment,
  type BridgeTimings,
} from './sw-bridge';
import { SaveTargetUnavailableError } from './save-targets';
import { createArchive } from './archive';
import { planZip } from './zip-plan';

const WORKER_SOURCE = readFileSync(
  path.resolve(__dirname, '../../../../../public/download-sw.js'),
  'utf8'
);
const ORIGIN = 'https://drive.test';
const SCOPE = `${ORIGIN}/__opndrive_download/`;

type Listener = (event: unknown) => void;

/** The worker script, loaded into a `self` of its own. */
function loadWorker() {
  const listeners: Record<string, Listener> = {};
  const self = {
    addEventListener: (type: string, listener: Listener) => {
      listeners[type] = listener;
    },
    registration: { scope: SCOPE },
  };
  new Function('self', WORKER_SOURCE)(self);
  return listeners;
}

interface Browser {
  environment: BridgeEnvironment;
  /** Answers from the worker, one per navigation, in order. */
  responses: Promise<Response>[];
  frames: FakeFrame[];
  /** Asks the worker for a URL, as the browser would. */
  request: (url: string) => Promise<Response>;
  /** Messages the page sent the worker. */
  sent: { type: string }[];
}

interface FakeFrame extends EventTarget {
  src: string;
  hidden: boolean;
  tabIndex: number;
  removed: boolean;
  setAttribute: () => void;
  remove: () => void;
}

interface BrowserOptions {
  timings?: Partial<BridgeTimings>;
  /** What happens when the frame navigates; by default the worker answers it. */
  onNavigate?: (frame: FakeFrame, browser: Browser) => void;
  /** Drops messages to the worker for which this returns true. */
  drop?: (message: { type: string }) => boolean;
}

const FAST: BridgeTimings = {
  activateMs: 200,
  registeredMs: 200,
  startedMs: 300,
  pingIntervalMs: 20,
  missedPings: 3,
};

const openPorts: MessagePort[] = [];

afterEach(() => {
  for (const port of openPorts.splice(0)) port.close();
});

function makeBrowser(options: BrowserOptions = {}): Browser {
  const listeners = loadWorker();
  const sent: { type: string }[] = [];

  const worker = {
    postMessage(data: { type: string }, transfer?: Transferable[]) {
      sent.push(data);
      if (options.drop?.(data)) return;
      const ports = (transfer ?? []).filter((item): item is MessagePort => 'postMessage' in item);
      openPorts.push(...ports);
      // Delivered later, the way a real worker receives it.
      setTimeout(() => listeners.message!({ data, ports }), 0);
    },
  } as unknown as ServiceWorker;

  const request = (url: string) =>
    new Promise<Response>((resolve, reject) => {
      let answered = false;
      listeners.fetch!({
        request: new Request(url),
        respondWith: (response: Response | Promise<Response>) => {
          answered = true;
          Promise.resolve(response).then(resolve, reject);
        },
      });
      if (!answered) reject(new Error('The worker let the request through.'));
    });

  const frames: FakeFrame[] = [];
  const browser: Browser = {
    environment: {
      container: {
        register: vi.fn(async () => ({ active: worker }) as unknown as ServiceWorkerRegistration),
      },
      document: {
        createElement: () => {
          const frame = Object.assign(new EventTarget(), {
            src: '',
            hidden: false,
            tabIndex: 0,
            removed: false,
            setAttribute: () => {},
            remove: () => {
              frame.removed = true;
            },
          }) as FakeFrame;
          return frame;
        },
        body: {
          appendChild: (frame: FakeFrame) => {
            frames.push(frame);
            setTimeout(() => {
              if (options.onNavigate) options.onNavigate(frame, browser);
              else browser.responses.push(request(`${ORIGIN}${frame.src}`));
            }, 0);
          },
        },
      } as unknown as Document,
      randomId: () => `download-${Math.random().toString(36).slice(2, 12)}`,
      timings: { ...FAST, ...options.timings },
    },
    responses: [],
    frames,
    request,
    sent,
  };
  return browser;
}

/** A stream of the given chunks, which records whether it was cancelled. */
function chunks(parts: Uint8Array[]) {
  const state = { cancelled: false, opened: 0 };
  const open = () => {
    state.opened += 1;
    let index = 0;
    return new ReadableStream<Uint8Array>({
      pull(controller) {
        if (index < parts.length) controller.enqueue(parts[index++]!);
        else controller.close();
      },
      cancel() {
        state.cancelled = true;
      },
    });
  };
  return { open, state, length: parts.reduce((n, part) => n + part.byteLength, 0) };
}

async function readAll(response: Response): Promise<Uint8Array> {
  return new Uint8Array(await response.arrayBuffer());
}

async function firstResponse(browser: Browser): Promise<Response> {
  await vi.waitFor(() => expect(browser.responses.length).toBeGreaterThan(0));
  return browser.responses[0]!;
}

const bytes = (...values: number[]) => new Uint8Array(values);

describe('saving through the download helper', () => {
  it('hands the browser every byte, as a named ZIP of the announced length', async () => {
    const browser = makeBrowser();
    const source = chunks([bytes(1, 2, 3), bytes(4, 5), bytes(6)]);
    const target = await serviceWorkerTarget('Holiday photos.zip', browser.environment);

    const writing = target.write(source.open, source.length, new AbortController().signal);
    const response = await firstResponse(browser);

    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('application/zip');
    expect(response.headers.get('Content-Length')).toBe('6');
    expect(response.headers.get('Content-Disposition')).toBe(
      `attachment; filename="Holiday photos.zip"; filename*=UTF-8''Holiday%20photos.zip`
    );
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(Array.from(await readAll(response))).toEqual([1, 2, 3, 4, 5, 6]);
    await expect(writing).resolves.toBeUndefined();
    expect(browser.frames[0]!.removed).toBe(true);
  });

  it('names a file with any characters, and gives older browsers a plain name', async () => {
    const browser = makeBrowser();
    const source = chunks([bytes(1)]);
    const target = await serviceWorkerTarget('Fotos 2026 – ünï 文件.zip', browser.environment);

    const writing = target.write(source.open, source.length, new AbortController().signal);
    const response = await firstResponse(browser);
    await readAll(response);
    await writing;

    const disposition = response.headers.get('Content-Disposition')!;
    expect(disposition).toContain('filename="Fotos 2026 _ _n_ __.zip"');
    const encoded = /filename\*=UTF-8''(.+)$/.exec(disposition)![1]!;
    expect(decodeURIComponent(encoded)).toBe('Fotos 2026 – ünï 文件.zip');
  });

  it('carries a real archive whole', async () => {
    const browser = makeBrowser();
    const encoder = new TextEncoder();
    const plan = planZip('f', 'f/', [
      { key: 'f/a.txt', size: 5 },
      { key: 'f/sub/b.txt', size: 3 },
    ]);
    const contents: Record<string, string> = { 'f/a.txt': 'hello', 'f/sub/b.txt': 'abc' };
    const signal = new AbortController().signal;
    let length = 0;
    const open = () => {
      const archive = createArchive({
        plan,
        signal,
        read: async function* (entry) {
          yield encoder.encode(contents[entry.key]!);
        },
      });
      length = archive.length;
      return archive.stream;
    };
    const { length: expected } = createArchive({ plan, signal, read: async function* () {} });
    const target = await serviceWorkerTarget('f.zip', browser.environment);

    const writing = target.write(open, expected, signal);
    const zip = await readAll(await firstResponse(browser));
    await writing;

    expect(zip.byteLength).toBe(length);
    const unzipped = unzipSync(zip);
    expect(new TextDecoder().decode(unzipped['f/sub/b.txt'])).toBe('abc');
  });

  it('counts the download done only once the browser has taken every byte', async () => {
    const browser = makeBrowser();
    // A batch each, so they reach the browser as separate pieces.
    const MiB = 1024 * 1024;
    const source = chunks([new Uint8Array(MiB), new Uint8Array(MiB), new Uint8Array(MiB)]);
    const target = await serviceWorkerTarget('a.zip', browser.environment);
    let finished = false;

    const writing = target
      .write(source.open, source.length, new AbortController().signal)
      .then(() => (finished = true));
    const reader = (await firstResponse(browser)).body!.getReader();
    await reader.read();
    await new Promise((resolve) => setTimeout(resolve, 60));

    // Everything may be waiting in the worker, but the browser has not taken it.
    expect(finished).toBe(false);

    while (!(await reader.read()).done) {
      // Reading the rest.
    }
    await writing;
    expect(finished).toBe(true);
  });

  it('answers each download once', async () => {
    const browser = makeBrowser();
    const source = chunks([bytes(1)]);
    const target = await serviceWorkerTarget('a.zip', browser.environment);

    const writing = target.write(source.open, source.length, new AbortController().signal);
    await readAll(await firstResponse(browser));
    await writing;
    const again = await browser.request(`${ORIGIN}${browser.frames[0]!.src}`);

    expect(again.status).toBe(404);
  });

  it('answers an address it was never told about with a 404', async () => {
    const browser = makeBrowser();

    const response = await browser.request(`${SCOPE}not-a-download/x.zip`);

    expect(response.status).toBe(404);
    expect(response.headers.get('Content-Type')).toContain('text/plain');
  });
});

describe('stopping', () => {
  it('stops making the archive when the user cancels in the browser', async () => {
    const browser = makeBrowser();
    // Endless, in pieces larger than the worker holds, so it is still being
    // made when the browser cancels.
    let cancelled = false;
    const open = () =>
      new ReadableStream<Uint8Array>({
        pull(controller) {
          controller.enqueue(new Uint8Array(1024 * 1024));
        },
        cancel() {
          cancelled = true;
        },
      });
    const target = await serviceWorkerTarget('a.zip', browser.environment);

    const writing = target.write(open, 100 * 1024 * 1024, new AbortController().signal);
    const outcome = writing.catch((error: unknown) => error);
    const reader = (await firstResponse(browser)).body!.getReader();
    await reader.read();
    await reader.cancel();

    await expect(outcome).resolves.toMatchObject({ name: 'AbortError' });
    expect(cancelled).toBe(true);
  });

  it('fails the browser download when the page cancels', async () => {
    const browser = makeBrowser();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let cancelled = false;
    let reading = false;
    const open = () =>
      new ReadableStream<Uint8Array>({
        async pull(controller) {
          reading = true;
          await gate;
          controller.enqueue(bytes(1));
        },
        cancel() {
          cancelled = true;
        },
      });
    const controller = new AbortController();
    const target = await serviceWorkerTarget('a.zip', browser.environment);

    const writing = target.write(open, 10, controller.signal);
    const response = await firstResponse(browser);
    // The archive is opened once the worker says the browser started, which
    // may come after the response does.
    await vi.waitFor(() => expect(reading).toBe(true));
    controller.abort();
    release();

    await expect(writing).rejects.toMatchObject({ name: 'AbortError' });
    await expect(readAll(response)).rejects.toThrow('The download was cancelled.');
    expect(cancelled).toBe(true);
  });

  it('fails the browser download with the reason the archive stopped', async () => {
    const browser = makeBrowser();
    const failure = new Error('"a.txt" is no longer in the bucket.');
    let sent = false;
    const open = () =>
      new ReadableStream<Uint8Array>({
        pull(controller) {
          if (!sent) {
            sent = true;
            controller.enqueue(bytes(1));
          } else {
            controller.error(failure);
          }
        },
      });
    const target = await serviceWorkerTarget('a.zip', browser.environment);

    const writing = target.write(open, 10, new AbortController().signal);
    const outcome = writing.catch((error: unknown) => error);
    const response = await firstResponse(browser);

    await expect(outcome).resolves.toBe(failure);
    await expect(readAll(response)).rejects.toThrow('"a.txt" is no longer in the bucket.');
  });

  it('notices the worker is gone when it stops answering', async () => {
    let silenced = false;
    const browser = makeBrowser({
      drop: (message) => silenced && message.type === 'opndrive-download-ping',
    });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let reading = false;
    const open = () =>
      new ReadableStream<Uint8Array>({
        async pull(controller) {
          reading = true;
          await gate;
          controller.close();
        },
      });
    const target = await serviceWorkerTarget('a.zip', browser.environment);

    const writing = target.write(open, 0, new AbortController().signal);
    await firstResponse(browser);
    // Streaming, so a silence now is the browser's download stopping.
    await vi.waitFor(() => expect(reading).toBe(true));
    silenced = true;

    await expect(writing).rejects.toThrow('The browser stopped the download');
    release();
  });

  it('is already over when the signal aborted before it began', async () => {
    const browser = makeBrowser();
    const source = chunks([bytes(1)]);
    const controller = new AbortController();
    controller.abort();
    const target = await serviceWorkerTarget('a.zip', browser.environment);

    await expect(target.write(source.open, 1, controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(source.state.opened).toBe(0);
  });
});

describe('when the helper does not work here', () => {
  it('says so, without starting the archive, when the request reaches the server instead', async () => {
    const browser = makeBrowser({
      // The frame loads a page: the worker never saw the request.
      onNavigate: (frame) => frame.dispatchEvent(new Event('load')),
    });
    const source = chunks([bytes(1)]);
    const target = await serviceWorkerTarget('a.zip', browser.environment);

    await expect(target.write(source.open, 1, new AbortController().signal)).rejects.toBeInstanceOf(
      SaveTargetUnavailableError
    );
    expect(source.state.opened).toBe(0);
    expect(browser.frames[0]!.removed).toBe(true);
  });

  it('says so when the browser never asks for the download', async () => {
    const browser = makeBrowser({ onNavigate: () => {}, timings: { startedMs: 50 } });
    const source = chunks([bytes(1)]);
    const target = await serviceWorkerTarget('a.zip', browser.environment);

    await expect(target.write(source.open, 1, new AbortController().signal)).rejects.toBeInstanceOf(
      SaveTargetUnavailableError
    );
    expect(source.state.opened).toBe(0);
  });

  it('says so when the worker does not answer', async () => {
    const browser = makeBrowser({
      drop: (message) => message.type === 'opndrive-download',
      timings: { registeredMs: 50 },
    });
    const source = chunks([bytes(1)]);
    const target = await serviceWorkerTarget('a.zip', browser.environment);

    await expect(target.write(source.open, 1, new AbortController().signal)).rejects.toBeInstanceOf(
      SaveTargetUnavailableError
    );
    expect(source.state.opened).toBe(0);
  });

  it('is turned away by a worker that speaks another version', async () => {
    const listeners = loadWorker();
    const channel = new MessageChannel();
    openPorts.push(channel.port1, channel.port2);
    const answer = new Promise((resolve) => (channel.port1.onmessage = (e) => resolve(e.data)));

    listeners.message!({
      data: {
        type: 'opndrive-download',
        version: DOWNLOAD_PROTOCOL_VERSION + 1,
        id: 'download-12345678',
        fileName: 'a.zip',
        length: 1,
      },
      ports: [channel.port2],
    });

    await expect(answer).resolves.toEqual({ type: 'rejected' });
  });
});

describe('the worker becoming ready', () => {
  function pendingWorker() {
    const worker = Object.assign(new EventTarget(), { state: 'installing' as ServiceWorkerState });
    const become = (state: ServiceWorkerState) => {
      worker.state = state;
      worker.dispatchEvent(new Event('statechange'));
    };
    return { worker: worker as unknown as ServiceWorker, become };
  }

  const environment = (registration: Partial<ServiceWorkerRegistration>) => ({
    container: { register: vi.fn(async () => registration as ServiceWorkerRegistration) },
    timings: { ...FAST, activateMs: 100 },
  });

  it('registers it for its own path only', async () => {
    const active = {} as ServiceWorker;
    const env = environment({ active });

    await expect(activeDownloadWorker(env)).resolves.toBe(active);
    expect(env.container.register).toHaveBeenCalledWith('/download-sw.js', {
      scope: '/__opndrive_download/',
      updateViaCache: 'none',
    });
  });

  it('waits for a new one to activate', async () => {
    const { worker, become } = pendingWorker();
    const ready = activeDownloadWorker(environment({ active: null, installing: worker }));

    become('installed');
    become('activating');
    become('activated');

    await expect(ready).resolves.toBe(worker);
  });

  it('gives up on one that fails to install', async () => {
    const { worker, become } = pendingWorker();
    const ready = activeDownloadWorker(environment({ active: null, installing: worker }));

    become('redundant');

    await expect(ready).rejects.toBeInstanceOf(SaveTargetUnavailableError);
  });

  it('gives up on one that never activates', async () => {
    const { worker } = pendingWorker();

    await expect(
      activeDownloadWorker(environment({ active: null, installing: worker }))
    ).rejects.toBeInstanceOf(SaveTargetUnavailableError);
  });

  it('asks whether a registered one changed, and keeps it when it did not', async () => {
    const active = { state: 'activated' } as ServiceWorker;
    const update = vi.fn(async () => {});
    const env = environment({ active, update } as unknown as Partial<ServiceWorkerRegistration>);

    await expect(activeDownloadWorker(env)).resolves.toBe(active);
    expect(update).toHaveBeenCalledOnce();
  });

  it('lets a new version take over before the download starts', async () => {
    // Found only when the download's own navigation checked, it would take
    // over in the middle of the download.
    const old = { state: 'activated' } as ServiceWorker;
    const { worker, become } = pendingWorker();
    const registration: Partial<ServiceWorkerRegistration> = { active: old, installing: null };
    registration.update = vi.fn(async () => {
      Object.assign(registration, { installing: worker });
      return registration as ServiceWorkerRegistration;
    });
    const ready = activeDownloadWorker(environment(registration));

    await vi.waitFor(() => expect(registration.update).toHaveBeenCalled());
    await Promise.resolve();
    become('installed');
    become('activating');
    Object.assign(registration, { active: worker, installing: null });
    become('activated');

    await expect(ready).resolves.toBe(worker);
  });

  it('keeps the running one when the new version fails to install', async () => {
    const old = { state: 'activated' } as ServiceWorker;
    const { worker, become } = pendingWorker();
    const registration: Partial<ServiceWorkerRegistration> = { active: old, installing: null };
    registration.update = vi.fn(async () => {
      Object.assign(registration, { installing: worker });
      return registration as ServiceWorkerRegistration;
    });
    const ready = activeDownloadWorker(environment(registration));

    await vi.waitFor(() => expect(registration.update).toHaveBeenCalled());
    await Promise.resolve();
    become('redundant');

    await expect(ready).resolves.toBe(old);
  });

  it('keeps the running one when a new version waits for another tab to finish', async () => {
    // Installed but not taking over: the running one is answering a download
    // elsewhere, and will answer this one too rather than make it wait.
    const old = { state: 'activated' } as ServiceWorker;
    const waiting = { state: 'installed' } as ServiceWorker;

    await expect(activeDownloadWorker(environment({ active: old, waiting }))).resolves.toBe(old);
  });

  it.each([
    ['fails', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['never answers', () => new Promise<never>(() => {})],
  ])('keeps the running one when the check %s', async (_, check) => {
    const active = { state: 'activated' } as ServiceWorker;
    const env = environment({
      active,
      update: vi.fn(check),
    } as unknown as Partial<ServiceWorkerRegistration>);

    await expect(activeDownloadWorker(env)).resolves.toBe(active);
  });

  it('fails when the browser will not register it', async () => {
    const env = {
      container: {
        register: vi.fn(async () => {
          throw new DOMException('The operation is insecure.', 'SecurityError');
        }),
      },
      timings: FAST,
    };

    await expect(activeDownloadWorker(env)).rejects.toMatchObject({ name: 'SecurityError' });
  });
});

describe('the worker on its own', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('forgets a download the browser never asked for', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    const listeners = loadWorker();
    const channel = new MessageChannel();
    openPorts.push(channel.port1, channel.port2);
    const registered = new Promise((resolve) => (channel.port1.onmessage = resolve));

    listeners.message!({
      data: {
        type: 'opndrive-download',
        version: DOWNLOAD_PROTOCOL_VERSION,
        id: 'download-12345678',
        fileName: 'a.zip',
        length: 1,
      },
      ports: [channel.port2],
    });
    await registered;
    vi.advanceTimersByTime(3 * 60 * 1000 + 1);

    let response!: Response;
    listeners.fetch!({
      request: new Request(`${SCOPE}download-12345678/a.zip`),
      respondWith: (answer: Response) => (response = answer),
    });
    expect(response.status).toBe(404);
  });

  it('leaves requests outside its scope to the network', () => {
    const listeners = loadWorker();
    const respondWith = vi.fn();

    listeners.fetch!({ request: new Request(`${ORIGIN}/dashboard`), respondWith });

    expect(respondWith).not.toHaveBeenCalled();
  });
});

/** Calls `onChunk` with each piece of the archive the page sends the worker. */
function watchChunks(onChunk: (chunk: Uint8Array) => void) {
  const realPost = MessagePort.prototype.postMessage as (
    this: MessagePort,
    message: unknown,
    transfer: Transferable[]
  ) => void;
  return vi.spyOn(MessagePort.prototype, 'postMessage').mockImplementation(function (
    this: MessagePort,
    message: unknown,
    transfer?: unknown
  ) {
    const data = message as { type?: string; chunk?: Uint8Array } | null;
    if (data?.type === 'chunk' && data.chunk) onChunk(data.chunk);
    realPost.call(this, message, (transfer ?? []) as Transferable[]);
  });
}

describe('sending the archive to the worker', () => {
  it('gathers small pieces into fewer, larger messages', async () => {
    const browser = makeBrowser();
    const pieces = Array.from({ length: 500 }, (_, i) => bytes(i % 256));
    const source = chunks(pieces);
    const target = await serviceWorkerTarget('a.zip', browser.environment);
    const sentToWorker: number[] = [];
    const spy = watchChunks((chunk) => sentToWorker.push(chunk.byteLength));

    try {
      const writing = target.write(source.open, source.length, new AbortController().signal);
      const received = await readAll(await firstResponse(browser));
      await writing;

      expect(Array.from(received)).toEqual(pieces.map((piece) => piece[0]));
      expect(sentToWorker).toEqual([500]);
    } finally {
      spy.mockRestore();
    }
  });

  it('sends pieces that come slowly as they come, rather than hold them for a batch', async () => {
    const browser = makeBrowser();
    const sentAt: number[] = [];
    let pieces = 0;
    const open = () =>
      new ReadableStream<Uint8Array>({
        async pull(controller) {
          // A slow connection: one piece every 100ms.
          await new Promise((resolve) => setTimeout(resolve, 100));
          if (pieces < 3) controller.enqueue(bytes(++pieces));
          else controller.close();
        },
      });
    const spy = watchChunks(() => sentAt.push(Date.now()));

    try {
      const target = await serviceWorkerTarget('a.zip', browser.environment);
      const started = Date.now();
      const writing = target.write(open, 3, new AbortController().signal);
      const received = await readAll(await firstResponse(browser));
      await writing;

      expect(Array.from(received)).toEqual([1, 2, 3]);
      // Each piece went on its own, soon after it came: not all at the end.
      expect(sentAt).toHaveLength(3);
      expect(sentAt[0]! - started).toBeLessThan(250);
    } finally {
      spy.mockRestore();
    }
  });
});
