/**
 * Whether to explain how folder downloads work before each one.
 *
 * Shown until the user ticks "Don't show me this info again", and back again
 * from General settings. Storage that cannot be read or written (a browser
 * with site data blocked) means the notice is shown every time: telling
 * someone twice is better than not telling them at all.
 */

const FOLDER_DOWNLOAD_NOTICE_KEY = 'opndrive-folder-download-notice-dismissed';

export function shouldShowFolderDownloadNotice(): boolean {
  try {
    return localStorage.getItem(FOLDER_DOWNLOAD_NOTICE_KEY) !== 'true';
  } catch {
    return true;
  }
}

export function setFolderDownloadNoticeShown(show: boolean): void {
  try {
    if (show) localStorage.removeItem(FOLDER_DOWNLOAD_NOTICE_KEY);
    else localStorage.setItem(FOLDER_DOWNLOAD_NOTICE_KEY, 'true');
  } catch {
    // Not remembered; the notice shows again next time.
  }
}
