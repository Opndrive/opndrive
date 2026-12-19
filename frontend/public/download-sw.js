/* global self, ReadableStream */
/**
 * Opndrive's download helper.
 *
 * Saving a folder makes a ZIP archive that can be far larger than the
 * computer's memory. Chrome and Edge let the page write it straight into a
 * file the user picks. Firefox and Safari do not, but they do let a service
 * worker answer a request with a stream and save that answer as a download.
 * So the page makes the archive and hands it to this worker a piece at a time,
 * as the browser's download manager asks for more, and the download manager
 * writes it to disk. Only a few megabytes are ever held here.
 *
 * This worker controls no page and caches nothing. It answers requests under
 * its own scope, /__opndrive_download/, and only for a download the page
 * announced a moment before; each is answered once.
 *
 * The page's side, and the messages between the two, are in
 * src/features/dashboard/services/folder-download/sw-bridge.ts.
 */
'use strict';

/** Must match DOWNLOAD_PROTOCOL_VERSION in sw-bridge.ts. */
const PROTOCOL_VERSION = 1;
/** Bytes the browser may have waiting to be written before the page is asked for more. */
const QUEUE_BYTES = 4 * 1024 * 1024;
/** A download announced but never asked for: the page went away before it navigated. */
const UNCLAIMED_MS = 3 * 60 * 1000;
/**
 * A download the page has stopped talking about: the tab was closed or has
 * crashed. Generous, because a hidden tab may run its timers only once a
 * minute, and a file being retried sends nothing else.
 */
const SILENT_MS = 3 * 60 * 1000;
const WATCH_INTERVAL_MS = 15 * 1000;

/** id → download, for downloads announced and not yet finished. */
const downloads = new Map();

const ID_PATTERN = /^[A-Za-z0-9-]{8,64}$/;

function forget(download) {
  downloads.delete(download.id);
  clearTimeout(download.unclaimedTimer);
  clearInterval(download.watchTimer);
  if (download.waiting) {
    download.waiting();
    download.waiting = null;
  }
  try {
    download.port.close();
  } catch {
    // Already closed.
  }
}

function fail(download, message) {
  if (download.controller) {
    try {
      download.controller.error(new Error(message));
    } catch {
      // Already closed or errored.
    }
  }
  forget(download);
}

/** Closes the download once the browser has taken every byte, and tells the page. */
function finishIfTaken(download) {
  if (!download.ended || !download.controller) return;
  // The queue is measured in bytes, so it is empty exactly when it has room
  // for all of them.
  if (download.controller.desiredSize !== QUEUE_BYTES) return;
  download.controller.close();
  download.port.postMessage({ type: 'done' });
  forget(download);
}

function receive(download, message) {
  if (!message || typeof message !== 'object') return;
  download.lastSeen = Date.now();
  switch (message.type) {
    case 'chunk': {
      if (!download.controller || download.ended) return;
      const chunk = message.chunk;
      download.controller.enqueue(chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk));
      if (download.waiting) {
        download.waiting();
        download.waiting = null;
      }
      return;
    }
    case 'end':
      download.ended = true;
      if (download.waiting) {
        download.waiting();
        download.waiting = null;
      }
      finishIfTaken(download);
      return;
    case 'error':
      fail(
        download,
        typeof message.message === 'string' ? message.message : 'The download failed.'
      );
      return;
  }
}

function announce(data, port) {
  if (!port) return;
  const valid =
    data.version === PROTOCOL_VERSION &&
    typeof data.id === 'string' &&
    ID_PATTERN.test(data.id) &&
    !downloads.has(data.id) &&
    typeof data.fileName === 'string' &&
    data.fileName.length > 0 &&
    Number.isSafeInteger(data.length) &&
    data.length >= 0;
  if (!valid) {
    port.postMessage({ type: 'rejected' });
    port.close();
    return;
  }

  const download = {
    id: data.id,
    fileName: data.fileName,
    length: data.length,
    port,
    started: false,
    ended: false,
    controller: null,
    waiting: null,
    lastSeen: Date.now(),
    unclaimedTimer: undefined,
    watchTimer: undefined,
  };
  downloads.set(download.id, download);

  port.onmessage = (event) => receive(download, event.data);
  download.unclaimedTimer = setTimeout(() => {
    if (!download.started) forget(download);
  }, UNCLAIMED_MS);
  download.watchTimer = setInterval(() => {
    if (Date.now() - download.lastSeen > SILENT_MS) {
      fail(download, 'The page saving this folder was closed.');
    }
  }, WATCH_INTERVAL_MS);

  port.postMessage({ type: 'registered' });
}

function ping(id) {
  const download = downloads.get(id);
  if (!download) return;
  download.lastSeen = Date.now();
  download.port.postMessage({ type: 'pong' });
}

/** RFC 5987, for the name as it is; plus a plain-ASCII one for anything older. */
function contentDisposition(fileName) {
  const ascii = fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  const encoded = encodeURIComponent(fileName).replace(
    /['()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`
  );
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

function body(download) {
  return new ReadableStream(
    {
      start(controller) {
        download.controller = controller;
      },
      pull() {
        if (download.ended) {
          finishIfTaken(download);
          return undefined;
        }
        return new Promise((resolve) => {
          download.waiting = resolve;
          download.port.postMessage({ type: 'pull' });
        });
      },
      cancel() {
        // The user cancelled it in the browser, or the browser could not
        // write it. Either way the page stops making the archive.
        download.port.postMessage({ type: 'cancel' });
        download.controller = null;
        forget(download);
      },
    },
    { highWaterMark: QUEUE_BYTES, size: (chunk) => chunk.byteLength }
  );
}

const PLAIN_HEADERS = {
  'Content-Type': 'text/plain; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;
  if (data.type === 'opndrive-download') announce(data, event.ports && event.ports[0]);
  else if (data.type === 'opndrive-download-ping') ping(data.id);
});

self.addEventListener('fetch', (event) => {
  const scope = self.registration.scope;
  const url = event.request.url;
  if (!url.startsWith(scope)) return;

  const id = url.slice(scope.length).split(/[/?#]/)[0];
  const download = downloads.get(id);
  if (!download || download.started || event.request.method !== 'GET') {
    event.respondWith(
      new Response('This download has finished or is no longer available.', {
        status: 404,
        headers: PLAIN_HEADERS,
      })
    );
    return;
  }

  download.started = true;
  clearTimeout(download.unclaimedTimer);
  download.port.postMessage({ type: 'started' });

  event.respondWith(
    new Response(body(download), {
      headers: {
        'Content-Type': 'application/zip',
        'Content-Length': String(download.length),
        'Content-Disposition': contentDisposition(download.fileName),
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        // Saved, never shown; and if it were shown, it could do nothing.
        'Content-Security-Policy': "default-src 'none'; sandbox",
      },
    })
  );
});
