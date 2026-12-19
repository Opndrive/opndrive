import { useCallback } from 'react';
import { useNotification } from '@/context/notification-context';
import { useAuthGuard } from '@/hooks/use-auth-guard';
import { folderDownloadId } from '../services/download-service';
import { chooseSaveTarget, MemoryTarget } from '../services/folder-download/save-targets';
import { serviceWorkerTarget } from '../services/folder-download/sw-bridge';
import { archiveNameFor } from '../services/folder-download/zip-plan';
import { useDownloadStore } from '../stores/use-download-store';
import type { Folder } from '../types/folder';

/**
 * Starts saving a folder as a ZIP.
 *
 * Call `downloadFolder` straight from a click (the menu item, or the notice's
 * Download button), not after awaiting anything: Chrome and Edge open their
 * save dialog first thing, and only do so in answer to the user.
 *
 * Subscribes to no store state, like useDownloadActions: it lives in every
 * folder row's menu.
 */
export function useFolderDownload() {
  const { apiS3 } = useAuthGuard();
  const startFolderDownload = useDownloadStore((state) => state.startFolderDownload);
  const { info, error: showError } = useNotification();

  const downloadFolder = useCallback(
    (folder: Folder) => {
      if (!apiS3) return;

      if (!folder.Prefix) {
        showError(`"${folder.name}" could not be downloaded: its location is unknown.`);
        return;
      }
      if (useDownloadStore.getState().isDownloading(folderDownloadId(folder))) {
        info(`"${folder.name}" is already downloading.`);
        return;
      }

      const fileName = archiveNameFor(folder.name);
      // Not awaited before this point, so the save dialog still counts as an
      // answer to the click.
      const choosing = chooseSaveTarget(fileName, { serviceWorkerTarget });

      void (async () => {
        try {
          const target = await choosing;
          // The user closed the save dialog: nothing to do, nothing to say.
          if (!target) return;

          const outcome = await startFolderDownload(
            apiS3,
            folder,
            target,
            () => new MemoryTarget(fileName, 'no-service-worker')
          );
          if (outcome === 'empty') info(`"${folder.name}" has no files to download.`);
          else if (outcome === 'busy') info(`"${folder.name}" is already downloading.`);
        } catch (error) {
          // The service reports its own failures on the operations card and
          // never throws; this is something failing before it took over.
          const reason = error instanceof Error ? ` ${error.message}` : '';
          showError(`"${folder.name}" could not be downloaded.${reason}`);
        }
      })();
    },
    [apiS3, startFolderDownload, info, showError]
  );

  return { downloadFolder };
}
