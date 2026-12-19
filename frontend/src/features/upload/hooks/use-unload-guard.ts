'use client';

import { useEffect } from 'react';
import { isUnfinishedUpload, useUploadStore } from '../stores/use-upload-store';
import { useUploadQueueStore } from '../stores/use-upload-queue-store';
import { useDownloadStore } from '@/features/dashboard/stores/use-download-store';
import { isHandingOffDownload } from '@/features/dashboard/services/download-link';

/**
 * Warns before the tab closes while work would be lost by it.
 *
 * That is any upload not yet finished, a drop still being read and checked
 * before its uploads start, a running delete, and a download under way. An
 * upload cut off this way is gone, and a multipart one leaves its parts in
 * the bucket. A delete that stops halfway leaves objects behind. A download
 * is made in this tab, a folder's ZIP included, and would start over.
 *
 * This is prevention only: browsers allow just a generic message here, it
 * needs a prior interaction on the page to fire at all, and it does nothing
 * for a crash or a power cut. Those are what the delete recovery record and
 * the bucket's lifecycle rule are for.
 *
 * A file too large to hold is saved by following a link to it, which the
 * browser treats as leaving until the answer turns out to be a download. The
 * prompt is skipped for that moment: it would stop the download, not the tab
 * closing.
 */
export function useUnloadGuard(): void {
  // Booleans, so the many progress updates of a large drop do not re-render
  // the layout this sits in. The loop stops at the first live upload.
  //
  // Queued, uploading or paused, and files rather than folders: see
  // isUnfinishedUpload. Paused counts: nothing is moving, but the file handle
  // lives in this tab and the upload cannot be picked up again without it. An
  // upload waiting between automatic retries stays 'uploading', so it counts
  // too. A folder's card, which is never moved on from 'queued', does not:
  // counting it kept the prompt up after every folder upload.
  const hasUnfinishedUpload = useUploadStore((state) => {
    for (const id in state.uploads) {
      if (isUnfinishedUpload(state.uploads[id]!)) return true;
    }
    return false;
  });
  const hasRunningDelete = useUploadStore((state) =>
    Object.values(state.deletes).some((operation) => operation.status === 'deleting')
  );
  // Being read, checked or planned: the files are not on their way yet, and
  // closing the tab loses the drop.
  const isPreparingDrop = useUploadQueueStore(
    (state) => state.preparingDrops > 0 || state.isPlanning
  );

  const hasActiveDownload = useDownloadStore((state) => {
    for (const download of state.downloads.values()) {
      if (
        download.status === 'pending' ||
        download.status === 'downloading' ||
        download.status === 'queued'
      ) {
        return true;
      }
    }
    return false;
  });

  const shouldWarn =
    hasUnfinishedUpload || hasRunningDelete || isPreparingDrop || hasActiveDownload;

  useEffect(() => {
    if (!shouldWarn) return;

    const warn = (event: BeforeUnloadEvent) => {
      if (isHandingOffDownload()) return;
      event.preventDefault();
      // Some browsers still need returnValue set before they show the prompt
      event.returnValue = '';
    };

    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [shouldWarn]);
}
