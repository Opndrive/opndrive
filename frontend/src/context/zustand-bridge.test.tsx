/**
 * The bridge is the one place the drive store gets its session from. These
 * tests hold it to that: the store follows the auth state, and a page reading
 * its folder in its very first effect finds the session there, wherever the
 * page sits next to the bridge.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createContext, useContext, useEffect, type ReactNode } from 'react';
import { act, render } from '@testing-library/react';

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

describe('a page showing a folder when the provider is replaced', () => {
  // Shaped like the dashboard pages: the folder is set from the session, and
  // read when the folder changes.
  function RoutedPage() {
    const Context = TestAuthContext.current as ReturnType<typeof createContext<TestAuth | null>>;
    const auth = useContext(Context);
    // What useAuthGuard gives the pages.
    const apiS3 = auth && !auth.isLoading && auth.userCreds ? auth.apiS3 : null;
    const currentPrefix = useDriveStore((state) => state.currentPrefix);
    const fetchData = useDriveStore((state) => state.fetchData);

    useEffect(() => {
      if (!apiS3) return;
      store().setRootPrefix('/');
      store().setCurrentPrefix('docs/');
    }, [apiS3]);

    useEffect(() => {
      if (currentPrefix) void fetchData();
    }, [currentPrefix, fetchData]);

    return null;
  }

  const page = (auth: TestAuth) =>
    withAuth(
      auth,
      <>
        <ZustandBridge />
        <RoutedPage />
      </>
    );

  it('reads the folder again with the new one', async () => {
    // Replaced without the store being cleared first, which the bridge then
    // does itself. The page puts the same folder back before React draws the
    // cleared state, so its own read never runs again.
    const view = render(page(signedIn));
    await vi.waitFor(() => expect(store().listings['docs/']?.loaded).toBe(true));

    const replacement = {
      fetchDirectoryStructure: vi.fn().mockResolvedValue({
        files: [{ Key: 'docs/new.txt', Size: 1 }],
        folders: [],
        isTruncated: false,
      }),
    };
    await act(async () => {
      view.rerender(page({ ...signedIn, apiS3: replacement }));
    });

    await vi.waitFor(() => expect(replacement.fetchDirectoryStructure).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(store().listings['docs/']?.loaded).toBe(true));
    expect(store().apiS3).toBe(replacement);
  });

  it('does not read twice when the new session shows another folder', async () => {
    const view = render(page(signedIn));
    await vi.waitFor(() => expect(store().listings['docs/']?.loaded).toBe(true));
    fetchDirectoryStructure.mockClear();

    // Signed out and in again: the auth context clears the store first, so
    // the page's own read sees the folder change and makes the read.
    await act(async () => {
      view.rerender(page({ ...signedIn, userCreds: null }));
    });
    await act(async () => {
      view.rerender(page(signedIn));
    });

    await vi.waitFor(() => expect(store().listings['docs/']?.loaded).toBe(true));
    expect(fetchDirectoryStructure).toHaveBeenCalledTimes(1);
  });
});
