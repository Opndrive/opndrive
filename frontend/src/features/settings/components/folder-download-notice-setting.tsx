'use client';

import { useEffect, useState } from 'react';
import { Switch } from '@/shared/components/ui/switch';
import {
  setFolderDownloadNoticeShown,
  shouldShowFolderDownloadNotice,
} from '@/features/dashboard/services/folder-download/notice-preference';

/**
 * Brings back the explanation shown before a folder download, after "Don't
 * show me this info again", or turns it off from here.
 */
export function FolderDownloadNoticeSetting() {
  // Read after mount: the server has no localStorage, and a first render that
  // disagreed with it would not hydrate.
  const [show, setShow] = useState(true);
  useEffect(() => {
    setShow(shouldShowFolderDownloadNotice());
  }, []);

  return (
    <div className="flex max-w-xl items-start justify-between gap-6">
      <div>
        <label
          htmlFor="folder-download-notice"
          className="text-sm font-medium text-foreground cursor-pointer"
        >
          Explain before downloading a folder
        </label>
        <p className="mt-1 text-sm text-muted-foreground">
          Shows what to expect before each folder download: how long it can take, keeping the tab
          open, and the disk space it needs.
        </p>
      </div>
      <Switch
        id="folder-download-notice"
        checked={show}
        onCheckedChange={(checked) => {
          setFolderDownloadNoticeShown(checked);
          setShow(checked);
        }}
      />
    </div>
  );
}
