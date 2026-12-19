/**
 * useUnloadGuard.
 *
 * The guard has to be exactly as sticky as the work it protects: missing it
 * loses an upload or leaves a folder half deleted, and leaving it attached
 * afterwards means a spurious "leave site?" prompt on every later navigation.
 * Both directions are covered here by dispatching a real cancelable event
 * rather than by spying on addEventListener, so an implementation that
 * registers but never prevents would still fail.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type { UploadStatus } from '@opndrive/s3-api';
import { useUnloadGuard } from './use-unload-guard';
import { useUploadStore } from '../stores/use-upload-store';
import { useUploadQueueStore } from '../stores/use-upload-queue-store';
import { useDownloadStore } from '@/features/dashboard/stores/use-download-store';
import type { DownloadProgress } from '@/features/dashboard/services/download-service';
import { clickDownloadLink, HAND_OFF_WINDOW_MS } from '@/features/dashboard/services/download-link';

type DeleteStatus = 'queued' | 'deleting' | 'completed' | 'failed' | 'cancelled';

// Wrapped because subscribers re-render when these land mid-test
function seedDelete(status: DeleteStatus, id = 'op-1') {
  act(() => {
    useUploadStore.setState({
      deletes: {
        [id]: {
          id,
          name: 'docs',
          status,
          progress: 10,
          type: 'folder',
        },
      },
    });
  });
}

function seedUploads(...statuses: UploadStatus[]) {
  act(() => {
    useUploadStore.setState({
      uploads: Object.fromEntries(
        statuses.map((status, i) => [
          `u${i}`,
          { id: `u${i}`, name: `file-${i}.bin`, type: 'file' as const, status, progress: 10 },
        ])
      ),
    });
  });
}

function setPlanning(isPlanning: boolean) {
  act(() => {
    useUploadQueueStore.setState({ isPlanning });
  });
}

/** Returns true when something asked the browser to stop the unload. */
function unloadWasBlocked(): boolean {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

function seedDownload(status: DownloadProgress['status']) {
  act(() => {
    useDownloadStore.setState({
      downloads: new Map([
        [
          'zip:photos/',
          { fileId: 'zip:photos/', fileName: 'photos.zip', progress: 10, status, kind: 'folder' },
        ],
      ]),
    });
  });
}

beforeEach(() => {
  useUploadStore.setState({ uploads: {}, deletes: {} });
  useUploadQueueStore.setState({ isPlanning: false, preparingDrops: 0 });
  useDownloadStore.setState({ downloads: new Map() });
});

describe('while a download is under way', () => {
  it.each<DownloadProgress['status']>(['pending', 'downloading', 'queued'])(
    'blocks the tab from closing for a %s download',
    (status) => {
      // A folder's ZIP is made in this tab; closing it would start it over.
      seedDownload(status);
      renderHook(() => useUnloadGuard());

      expect(unloadWasBlocked()).toBe(true);
    }
  );

  it.each<DownloadProgress['status']>(['completed', 'error', 'cancelled'])(
    'does not block for a %s download',
    (status) => {
      seedDownload(status);
      renderHook(() => useUnloadGuard());

      expect(unloadWasBlocked()).toBe(false);
    }
  );
});

describe('when a link hands a download to the browser', () => {
  // The hand-off is remembered by the module, so each test starts on its own
  // clock, long past the last one's and long before real time.
  let clock = 0;
  beforeEach(() => {
    clock += 100 * HAND_OFF_WINDOW_MS;
    vi.useFakeTimers({ toFake: ['Date'], now: clock });
    // The link would navigate, which jsdom does not do.
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('does not ask, since asking would only stop the download', () => {
    // A file too large to hold is saved by following a presigned link while
    // its own row, or anything else, is still running.
    seedDownload('pending');
    renderHook(() => useUnloadGuard());

    clickDownloadLink('https://bucket.example.com/huge.iso?X-Amz-Signature=abc');

    expect(unloadWasBlocked()).toBe(false);
  });

  it('asks again once the hand-off is over', () => {
    seedDownload('downloading');
    renderHook(() => useUnloadGuard());

    clickDownloadLink('https://bucket.example.com/huge.iso?X-Amz-Signature=abc');
    vi.advanceTimersByTime(HAND_OFF_WINDOW_MS);

    expect(unloadWasBlocked()).toBe(true);
  });

  it('still asks after a blob is saved, which does not leave the page', () => {
    seedDownload('downloading');
    renderHook(() => useUnloadGuard());

    clickDownloadLink('blob:https://opndrive.app/1234', 'notes.txt');

    expect(unloadWasBlocked()).toBe(true);
  });
});

describe('while an upload is unfinished', () => {
  it.each<UploadStatus>(['queued', 'uploading', 'paused'])(
    'blocks the tab from closing for a %s upload',
    (status) => {
      seedUploads(status);
      renderHook(() => useUnloadGuard());

      expect(unloadWasBlocked()).toBe(true);
    }
  );

  it('blocks while one upload of many is still going', () => {
    // The live one last, behind everything that finished: the check has to
    // look past the finished ones, not just at the first.
    seedUploads('completed', 'failed', 'cancelled', 'completed', 'uploading');
    renderHook(() => useUnloadGuard());

    expect(unloadWasBlocked()).toBe(true);
  });

  it('starts blocking when an upload is added after mount', () => {
    const { rerender } = renderHook(() => useUnloadGuard());
    expect(unloadWasBlocked()).toBe(false);

    seedUploads('queued');
    rerender();

    expect(unloadWasBlocked()).toBe(true);
  });

  it('stops blocking once the last upload finishes', () => {
    seedUploads('completed', 'uploading');
    const { rerender } = renderHook(() => useUnloadGuard());
    expect(unloadWasBlocked()).toBe(true);

    seedUploads('completed', 'completed');
    rerender();

    expect(unloadWasBlocked()).toBe(false);
  });

  it.each<UploadStatus>(['completed', 'failed', 'cancelled'])(
    'does not block for a %s upload',
    (status) => {
      // A failed upload can still be retried from the panel, but nothing is
      // in flight to lose, and a prompt on every close until it is cleared
      // would teach people to ignore the prompt.
      seedUploads(status);
      renderHook(() => useUnloadGuard());

      expect(unloadWasBlocked()).toBe(false);
    }
  );
});

describe('for a dropped folder', () => {
  /**
   * A folder card as dispatch makes it: 'queued', for good. Nothing ever
   * moves it on, because the panel works a folder's status out from its
   * files, so its own status says nothing about whether work is left.
   */
  function seedFolder(...fileStatuses: UploadStatus[]) {
    const fileIds = fileStatuses.map((_, i) => `f${i}`);
    act(() => {
      useUploadStore.setState({
        uploads: {
          folder: {
            id: 'folder',
            name: 'photos',
            type: 'folder',
            status: 'queued',
            progress: 0,
            fileIds,
          },
          ...Object.fromEntries(
            fileStatuses.map((status, i) => [
              `f${i}`,
              {
                id: `f${i}`,
                name: `photos/${i}.jpg`,
                type: 'file' as const,
                status,
                progress: 10,
                parentFolderId: 'folder',
              },
            ])
          ),
        },
      });
    });
  }

  it('lets the tab close once every file in it has finished', () => {
    seedFolder('completed', 'completed');
    renderHook(() => useUnloadGuard());

    expect(unloadWasBlocked()).toBe(false);
  });

  it('blocks while a file in it is still going', () => {
    seedFolder('completed', 'uploading');
    const { rerender } = renderHook(() => useUnloadGuard());
    expect(unloadWasBlocked()).toBe(true);

    seedFolder('completed', 'completed');
    rerender();

    expect(unloadWasBlocked()).toBe(false);
  });

  it('blocks while files in it are still waiting their turn', () => {
    seedFolder('failed', 'queued');
    renderHook(() => useUnloadGuard());

    expect(unloadWasBlocked()).toBe(true);
  });
});

describe('while a drop is being planned', () => {
  // A large folder takes a while to read and check before its first upload
  // card exists. Closing then loses the drop just as surely.
  it('blocks the tab from closing', () => {
    setPlanning(true);
    renderHook(() => useUnloadGuard());

    expect(unloadWasBlocked()).toBe(true);
  });

  it('blocks while a dropped folder is still being read or checked', () => {
    // Before planning starts: reading the files from disk, and checking loose
    // ones against the bucket. Closing then loses the drop just the same.
    act(() => {
      useUploadQueueStore.setState({ preparingDrops: 1 });
    });
    const { rerender } = renderHook(() => useUnloadGuard());
    expect(unloadWasBlocked()).toBe(true);

    act(() => {
      useUploadQueueStore.setState({ preparingDrops: 0 });
    });
    rerender();
    expect(unloadWasBlocked()).toBe(false);
  });

  it('stops blocking when planning ends with nothing to upload', () => {
    setPlanning(true);
    const { rerender } = renderHook(() => useUnloadGuard());

    setPlanning(false);
    rerender();

    expect(unloadWasBlocked()).toBe(false);
  });
});

describe('while a delete is running', () => {
  it('blocks the tab from closing', () => {
    seedDelete('deleting');
    renderHook(() => useUnloadGuard());

    expect(unloadWasBlocked()).toBe(true);
  });

  it('starts blocking when a delete begins after mount', () => {
    const { rerender } = renderHook(() => useUnloadGuard());
    expect(unloadWasBlocked()).toBe(false);

    seedDelete('deleting');
    rerender();

    expect(unloadWasBlocked()).toBe(true);
  });

  it('keeps blocking while an upload is still going after the delete ends', () => {
    seedDelete('deleting');
    seedUploads('uploading');
    const { rerender } = renderHook(() => useUnloadGuard());

    seedDelete('completed');
    rerender();

    expect(unloadWasBlocked()).toBe(true);
  });
});

describe('when nothing is running', () => {
  it('lets the tab close', () => {
    renderHook(() => useUnloadGuard());

    expect(unloadWasBlocked()).toBe(false);
  });

  it.each<DeleteStatus>(['queued', 'completed', 'failed', 'cancelled'])(
    'does not block for a %s delete',
    (status) => {
      seedDelete(status);
      renderHook(() => useUnloadGuard());

      expect(unloadWasBlocked()).toBe(false);
    }
  );

  it('stops blocking once the delete finishes', () => {
    seedDelete('deleting');
    const { rerender } = renderHook(() => useUnloadGuard());
    expect(unloadWasBlocked()).toBe(true);

    seedDelete('completed');
    rerender();

    expect(unloadWasBlocked()).toBe(false);
  });

  it('detaches on unmount so later navigation is not prompted', () => {
    seedDelete('deleting');
    seedUploads('uploading');
    const { unmount } = renderHook(() => useUnloadGuard());

    unmount();

    expect(unloadWasBlocked()).toBe(false);
  });
});
