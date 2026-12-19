/**
 * Shared download state.
 *
 * This lives in a store rather than in `useState` inside `useDownload` because
 * the components that *start* downloads (overflow menu, preview header/content,
 * multi-select actions) are disjoint from the ones that *display* them
 * (download progress manager, operations modal). With per-hook local state each
 * component held its own map and its own service instance, so the display
 * components rendered from a map that was never written to and their cancel
 * button addressed a service that never owned the download.
 */

import { create } from 'zustand';
import { BYOS3ApiProvider } from '@opndrive/s3-api';
import {
  createDownloadService,
  folderDownloadId,
  type DownloadProgress,
  type DownloadService,
  type FolderDownloadOutcome,
} from '../services/download-service';
import type { SaveTarget } from '../services/folder-download/save-targets';
import type { FileItem } from '../types/file';
import type { Folder } from '../types/folder';

interface DownloadState {
  downloads: Map<string, DownloadProgress>;
  /**
   * One service per API provider. Downloads track their AbortControllers inside
   * the service, so a single long-lived instance is what makes cancel reach the
   * in-flight request.
   */
  service: DownloadService | null;
  serviceApi: BYOS3ApiProvider | null;
  /**
   * Services replaced by a newer one while downloads they started were still
   * running. Those downloads carry on with the keys they started with, and a
   * folder's can run for hours, so cancelling has to reach them here too.
   */
  retiredServices: DownloadService[];

  getService: (api: BYOS3ApiProvider) => DownloadService;
  setProgress: (progress: DownloadProgress) => void;
  removeDownload: (fileId: string) => void;
  startDownload: (
    api: BYOS3ApiProvider,
    file: FileItem,
    handlers?: { onError?: (fileId: string, error: string) => void }
  ) => Promise<void>;
  /**
   * Saves a folder as a ZIP into `target`. 'empty' and 'busy' leave no row:
   * the caller tells the user why nothing happened.
   */
  startFolderDownload: (
    api: BYOS3ApiProvider,
    folder: Folder,
    target: SaveTarget,
    fallbackTarget?: () => SaveTarget
  ) => Promise<FolderDownloadOutcome>;
  cancelDownload: (fileId: string) => void;
  getAllDownloads: () => DownloadProgress[];
  isDownloading: (fileId: string) => boolean;
}

export const useDownloadStore = create<DownloadState>((set, get) => ({
  downloads: new Map(),
  service: null,
  serviceApi: null,
  retiredServices: [],

  getService: (api) => {
    const { service, serviceApi, retiredServices } = get();
    // Rebuild only when the credentials behind the provider actually change
    // (login/logout), otherwise reuse so in-flight controllers stay reachable.
    if (service && serviceApi === api) return service;

    const next = createDownloadService(api);
    const stillRunning = [...retiredServices, ...(service ? [service] : [])].filter(
      (old) => old.getActiveDownloads().length > 0
    );
    set({ service: next, serviceApi: api, retiredServices: stillRunning });
    return next;
  },

  setProgress: (progress) =>
    set((state) => {
      const downloads = new Map(state.downloads);
      downloads.set(progress.fileId, progress);
      return { downloads };
    }),

  removeDownload: (fileId) =>
    set((state) => {
      if (!state.downloads.has(fileId)) return state;
      const downloads = new Map(state.downloads);
      downloads.delete(fileId);
      return { downloads };
    }),

  /**
   * A settled row stays until someone removes it.
   *
   * Downloads used to clear themselves on a timer - three seconds for a
   * completion, two for a cancel - which read as tidy until a failure needed
   * the same treatment. A reason for the failure that takes itself off the
   * screen is no use to anyone who was not looking at that moment, and the
   * panel can be collapsed. Uploads and deletes have always waited to be
   * dismissed; downloads now do too, and every settled row has a button on it.
   */
  startDownload: async (api, file, handlers) => {
    const { getService, setProgress } = get();

    await getService(api).downloadFile(file, {
      onProgress: setProgress,
      onError: handlers?.onError,
    });
  },

  startFolderDownload: async (api, folder, target, fallbackTarget) => {
    const { getService, setProgress, removeDownload } = get();

    const outcome = await getService(api).downloadFolder(folder, target, {
      onProgress: setProgress,
      fallbackTarget,
    });
    // Its 'Finding files...' row stood for a download that is not happening.
    if (outcome === 'empty') removeDownload(folderDownloadId(folder));
    return outcome;
  },

  cancelDownload: (fileId) => {
    // The service emits the 'cancelled' progress update itself when the abort
    // unwinds, which is also what schedules the row's removal.
    const { service, retiredServices } = get();
    service?.cancelDownload(fileId);
    for (const old of retiredServices) old.cancelDownload(fileId);
  },

  getAllDownloads: () => Array.from(get().downloads.values()),

  isDownloading: (fileId) => {
    const status = get().downloads.get(fileId)?.status;
    return status === 'downloading' || status === 'pending' || status === 'queued';
  },
}));
