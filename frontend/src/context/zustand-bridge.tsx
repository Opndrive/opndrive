'use client';

import { useContext, useEffect, useLayoutEffect } from 'react';
import { AuthContext } from './auth-context';
import { useDriveStore } from './data-context';
import { useUploadStore } from '@/features/upload/stores/use-upload-store';
import { useUploadSettingsStore } from '@/features/upload/stores/use-upload-settings-store';
import { managerForMode } from '@/features/upload/services/auto-upload-manager';

/**
 * Mirrors the session from AuthContext into the stores that need it, once, for
 * every route.
 *
 * The drive store used to get its provider from the dashboard pages, each
 * injecting it in an effect of its own. A new page that reads folders had to
 * remember to do the same, or it showed nothing and said nothing. And the
 * injection and the folder read were sibling effects, so the read found a
 * session only because the effects happened to be written in that order.
 */
export function ZustandBridge() {
  const { apiS3, userCreds, isLoading, uploadManager, signedUrlUploadManager } =
    useContext(AuthContext);
  const { uploadMode } = useUploadSettingsStore();

  const setUploadManager = useUploadStore((state) => state.setUploadManager);
  const setDriveSession = useDriveStore((state) => state.setApiS3);

  // The same value useAuthGuard hands the pages: no provider while the stored
  // session is still being read, or once it has ended.
  const session = !isLoading && userCreds ? apiS3 : null;

  // A layout effect, because React runs every layout effect of a commit before
  // any of its passive ones: the store has the session before a page's own
  // effects ask it to read a folder, wherever the page sits in the tree. The
  // store does not depend on that - a read asked for first waits for the
  // session - but it saves a render in which the folder looks unread.
  useLayoutEffect(() => {
    setDriveSession(session);
  }, [session, setDriveSession]);

  useEffect(() => {
    setUploadManager(managerForMode(uploadMode, uploadManager, signedUrlUploadManager));
  }, [uploadMode, uploadManager, signedUrlUploadManager, setUploadManager]);

  return null;
}
