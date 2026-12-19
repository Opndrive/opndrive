/**
 * The bridge is the one place the drive store gets its session from. These
 * tests hold it to that: the store follows the auth state, and a page reading
 * its folder in its very first effect finds the session there, wherever the
 * page sits next to the bridge.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createContext, useEffect, type ReactNode } from 'react';
import { render } from '@testing-library/react';

type TestAuth = { apiS3: unknown; userCreds: unknown; isLoading: boolean };

// The real AuthContext's provider restores a session from storage. The bridge
// only reads the context, so a bare one carrying the fields it reads will do.
const TestAuthContext = vi.hoisted(() => ({ current: null as unknown }));

vi.mock('./auth-context', async () => {
  const react = await import('react');
  const context = react.createContext<TestAuth | null>(null);
  TestAuthContext.current = context;
  return { AuthContext: context };
});

vi.mock('@opndrive/s3-api', () => ({ BYOS3ApiProvider: class {} }));

vi.mock('@/features/dashboard/stores/use-search-store', () => ({
  useSearchStore: { getState: () => ({ invalidatePrefix: vi.fn(), clearCache: vi.fn() }) },
}));

vi.mock('@/features/upload/stores/use-upload-store', () => ({
  useUploadStore: (select: (state: { setUploadManager: () => void }) => unknown) =>
    select({ setUploadManager: () => {} }),
}));

vi.mock('@/features/upload/stores/use-upload-settings-store', () => ({
  useUploadSettingsStore: () => ({ uploadMode: 'auto' }),
}));

vi.mock('@/features/upload/services/auto-upload-manager', () => ({
  managerForMode: () => null,
}));

import { ZustandBridge } from './zustand-bridge';
import { useDriveStore } from './data-context';

const store = () => useDriveStore.getState();
const fetchDirectoryStructure = vi.fn();
const provider = { fetchDirectoryStructure };

function withAuth(auth: TestAuth, children: ReactNode) {
  const Context = TestAuthContext.current as ReturnType<typeof createContext<TestAuth | null>>;
  return <Context.Provider value={auth}>{children}</Context.Provider>;
}

const signedIn: TestAuth = { apiS3: provider, userCreds: { bucketName: 'b' }, isLoading: false };

beforeEach(() => {
  vi.clearAllMocks();
  fetchDirectoryStructure.mockResolvedValue({ files: [], folders: [], isTruncated: false });
  store().clearAllData();
});

describe('the session the drive store reads with', () => {
  it('is the one auth has', () => {
    render(withAuth(signedIn, <ZustandBridge />));

    expect(store().apiS3).toBe(provider);
  });

  it('is none while the stored session is still being read', () => {
    render(withAuth({ ...signedIn, isLoading: true }, <ZustandBridge />));

    expect(store().apiS3).toBeNull();
  });

  it('is none without credentials, even if a provider is still around', () => {
    render(withAuth({ ...signedIn, userCreds: null }, <ZustandBridge />));

    expect(store().apiS3).toBeNull();
  });

  it('goes, with everything read through it, when the session ends', async () => {
    const view = render(withAuth(signedIn, <ZustandBridge />));
    store().setRootPrefix('/');
    store().setCurrentPrefix('/');
    await store().fetchData();
    expect(store().listings['/']).toBeDefined();

    view.rerender(withAuth({ ...signedIn, userCreds: null }, <ZustandBridge />));

    expect(store().apiS3).toBeNull();
    expect(store().listings).toEqual({});
  });
});

describe('a page reading its folder in its first effect', () => {
  function FolderPage() {
    useEffect(() => {
      store().setRootPrefix('/');
      store().setCurrentPrefix('/');
      void store().fetchData();
    }, []);
    return null;
  }

  // Rendered ahead of the bridge, so its effects run first among the passive
  // ones. It still finds the session, because the bridge's is a layout effect.
  it('reads it once, even rendered ahead of the bridge', () => {
    render(
      withAuth(
        signedIn,
        <>
          <FolderPage />
          <ZustandBridge />
        </>
      )
    );

    expect(fetchDirectoryStructure).toHaveBeenCalledTimes(1);
  });

  it('reads it once the session arrives, when it asked before there was one', async () => {
    const view = render(
      withAuth(
        { ...signedIn, isLoading: true },
        <>
          <FolderPage />
          <ZustandBridge />
        </>
      )
    );
    expect(fetchDirectoryStructure).not.toHaveBeenCalled();

    view.rerender(
      withAuth(
        signedIn,
        <>
          <FolderPage />
          <ZustandBridge />
        </>
      )
    );

    await vi.waitFor(() => expect(fetchDirectoryStructure).toHaveBeenCalledTimes(1));
  });
});
