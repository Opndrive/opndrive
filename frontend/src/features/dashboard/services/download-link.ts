/**
 * Handing a download to the browser by clicking a link: a presigned URL for a
 * file too large to hold, or a blob built in memory.
 */

/**
 * Give the browser time to start reading a blob before its URL is revoked.
 * The download begins synchronously on click, so this only needs to outlast
 * that hand-off - holding longer just pins the whole file in memory.
 */
export const OBJECT_URL_REVOKE_DELAY_MS = 10_000;

/**
 * How long after a link hands a download to the browser the page may be asked
 * whether it can be left. Following that link starts a navigation, and the
 * browser asks before it learns that the answer is a file to save, not a page:
 * a "Leave site?" prompt there would only stop the download.
 */
export const HAND_OFF_WINDOW_MS = 1_000;

let handOffUntil = 0;

/** Whether a link just handed a download to the browser, so leaving is not what is happening. */
export function isHandingOffDownload(): boolean {
  return Date.now() < handOffUntil;
}

/**
 * Clicks a synthetic anchor. Used both for blob downloads and for the
 * large-file hand-off to the browser's download manager.
 *
 * `download` is only set for blob URLs: they are same-origin, so the attribute
 * is honoured. On a cross-origin presigned URL the attribute is ignored and the
 * filename comes from the `Content-Disposition` header instead.
 */
export function clickDownloadLink(url: string, fileName?: string): void {
  const link = document.createElement('a');
  link.href = url;
  if (fileName) link.download = fileName;
  // Deliberately no target="_blank" - it suppresses the download attribute.
  link.rel = 'noopener';
  link.style.display = 'none';
  // A blob saved with `download` stays on the page. Anything else navigates it.
  if (!fileName) handOffUntil = Date.now() + HAND_OFF_WINDOW_MS;
  document.body.appendChild(link);
  link.click();
  link.remove();
}

/**
 * Saves a blob under `fileName`.
 *
 * A blob: URL belongs to this site's origin, the one that holds the user's
 * keys. Typed as the file's own type (text/html, image/svg+xml), a blob
 * opened instead of saved would render here and could run script. The link
 * only ever saves it, and the neutral type makes sure it could not render
 * even if it were opened.
 */
export function saveBlob(blob: Blob, fileName: string): void {
  const objectUrl = URL.createObjectURL(new Blob([blob], { type: 'application/octet-stream' }));
  try {
    clickDownloadLink(objectUrl, fileName);
  } finally {
    // Revoking synchronously can cancel the download in some browsers before
    // it has read the blob, so release on a timer instead.
    setTimeout(() => URL.revokeObjectURL(objectUrl), OBJECT_URL_REVOKE_DELAY_MS);
  }
}
