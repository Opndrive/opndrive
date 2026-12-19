/**
 * Overflow menu keyboard access.
 *
 * The menu advertised `role="menu"` and `role="menuitem"` while implementing no
 * arrow keys, no Home/End and no focus management, so a screen reader announced
 * a menu and told the user to press keys that did nothing. It is a Radix
 * dropdown now, and these tests pin the behaviour that buys, from the outside:
 * open it with the keyboard, walk it with the keyboard, and get focus back.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { FolderOverflowMenu } from './folder-overflow-menu';
import type { Folder } from '@/features/dashboard/types/folder';
import { useDownloadStore } from '@/features/dashboard/stores/use-download-store';

const { push, openRenameDialog, downloadFolder } = vi.hoisted(() => ({
  push: vi.fn(),
  openRenameDialog: vi.fn(),
  downloadFolder: vi.fn(),
}));

vi.mock('@/features/dashboard/hooks/use-folder-download', () => ({
  useFolderDownload: () => ({ downloadFolder }),
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

vi.mock('@/features/dashboard/hooks/use-delete-with-progress', () => ({
  useDeleteWithProgress: () => ({ deleteFolder: vi.fn(), isDeleting: () => false }),
}));

vi.mock('@/context/rename-context', () => ({
  useRename: () => ({ isRenaming: () => false, showRenameDialog: openRenameDialog }),
}));

vi.mock('@/context/data-context', () => ({
  useDriveStore: () => ({ currentPrefix: '' }),
}));

const folder = { name: 'Reports', Prefix: 'Reports/', id: 'Reports/' } as Folder;

function show() {
  return render(
    <FolderOverflowMenu
      folder={folder}
      trigger={<button aria-label="More actions for Reports">menu</button>}
    />
  );
}

const trigger = () => screen.getByRole('button', { name: 'More actions for Reports' });
const items = () => screen.getAllByRole('menuitem');

/** Opens the menu the way a keyboard user does and waits for it to settle. */
async function openWithKeyboard(key: string) {
  trigger().focus();
  fireEvent.keyDown(trigger(), { key });
  await waitFor(() => expect(screen.queryByRole('menu')).not.toBeNull());
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
});

describe('opening', () => {
  it('is closed until asked for', () => {
    show();

    expect(screen.queryByRole('menu')).toBeNull();
  });

  it.each(['Enter', ' ', 'ArrowDown'])('opens on %s', async (key) => {
    show();

    await openWithKeyboard(key);

    expect(screen.getByRole('menu')).toBeTruthy();
  });

  it('tells assistive tech the trigger opens a menu', () => {
    show();

    expect(trigger().getAttribute('aria-haspopup')).toBe('menu');
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
  });

  it('marks the trigger expanded while open', async () => {
    show();

    await openWithKeyboard('Enter');

    expect(trigger().getAttribute('aria-expanded')).toBe('true');
  });
});

describe('moving through the items', () => {
  it('focuses the first item when opened downward', async () => {
    show();

    await openWithKeyboard('ArrowDown');

    // Announcing a menu and leaving focus behind on the trigger is what made
    // the old roles actively misleading.
    await waitFor(() => expect(document.activeElement).toBe(items()[0]));
  });

  it('walks down with ArrowDown', async () => {
    show();
    await openWithKeyboard('ArrowDown');
    await waitFor(() => expect(document.activeElement).toBe(items()[0]));

    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });

    await waitFor(() => expect(document.activeElement).toBe(items()[1]));
  });

  it('walks back up with ArrowUp', async () => {
    show();
    await openWithKeyboard('ArrowDown');
    await waitFor(() => expect(document.activeElement).toBe(items()[0]));

    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    await waitFor(() => expect(document.activeElement).toBe(items()[1]));

    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });

    await waitFor(() => expect(document.activeElement).toBe(items()[0]));
  });

  it('jumps to the last item with End and back with Home', async () => {
    show();
    await openWithKeyboard('ArrowDown');
    await waitFor(() => expect(document.activeElement).toBe(items()[0]));

    fireEvent.keyDown(document.activeElement!, { key: 'End' });
    await waitFor(() => expect(document.activeElement).toBe(items()[items().length - 1]));

    fireEvent.keyDown(document.activeElement!, { key: 'Home' });
    await waitFor(() => expect(document.activeElement).toBe(items()[0]));
  });
});

describe('choosing and dismissing', () => {
  it('runs the focused action on Enter', async () => {
    show();
    await openWithKeyboard('ArrowDown');
    await waitFor(() => expect(document.activeElement).toBe(items()[0]));

    fireEvent.keyDown(document.activeElement!, { key: 'Enter' });

    // First item is Open, which navigates into the folder.
    await waitFor(() => expect(push).toHaveBeenCalled());
  });

  it('closes on Escape and puts focus back on the trigger', async () => {
    show();
    await openWithKeyboard('ArrowDown');
    await waitFor(() => expect(document.activeElement).toBe(items()[0]));

    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });

    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    // Dropping focus to the body would leave a keyboard user at the top of the
    // page with no idea where they were.
    await waitFor(() => expect(document.activeElement).toBe(trigger()));
  });
});

describe('where it opens', () => {
  it('opens beside the button, never above or below it', async () => {
    show();

    await openWithKeyboard('ArrowDown');

    // Which side it lands on is up to the space available, so this pins the
    // part that matters: not above or below, because that covers the rows
    // underneath along with their own menu buttons.
    const side = screen.getByRole('menu').getAttribute('data-side');
    expect(['left', 'right']).toContain(side);
  });

  it('prefers the right, so a menu with room does not jump left', async () => {
    show();

    await openWithKeyboard('ArrowDown');

    // Radix flips this to the left on its own when the right will not fit.
    // Asking for the left outright meant it opened there even with space.
    expect(screen.getByRole('menu').getAttribute('data-side')).toBe('right');
  });

  it('lines its top up with the button', async () => {
    show();

    await openWithKeyboard('ArrowDown');

    expect(screen.getByRole('menu').getAttribute('data-align')).toBe('start');
  });
});

describe('the page underneath', () => {
  it('does not freeze page scrolling while open', async () => {
    show();

    await openWithKeyboard('ArrowDown');

    // The menu used to set document.body.style.overflow itself just to show a
    // dropdown, which is half of what made #86 possible.
    expect(document.body.style.overflow).toBe('');
  });
});

describe('downloading the folder', () => {
  async function chooseDownload() {
    fireEvent.pointerDown(trigger(), { button: 0, pointerType: 'mouse' });
    await openWithKeyboard('ArrowDown');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Download' }));
  }

  it('comes right after Open', async () => {
    show();

    await openWithKeyboard('ArrowDown');

    expect(items().map((item) => item.textContent)).toEqual([
      'Open',
      'Download',
      'Rename',
      'Delete forever',
    ]);
  });

  it('explains what to expect first, and downloads from there', async () => {
    show();

    await chooseDownload();
    const notice = await screen.findByRole('dialog');

    expect(notice.textContent).toContain('Download “Reports” as a ZIP');
    expect(notice.textContent).toContain('Keep this tab open');
    expect(downloadFolder).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Download' }));

    expect(downloadFolder).toHaveBeenCalledWith(folder);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(localStorage.getItem('opndrive-folder-download-notice-dismissed')).toBeNull();
  });

  it('downloads nothing when the explanation is cancelled', async () => {
    show();

    await chooseDownload();
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(downloadFolder).not.toHaveBeenCalled();
  });

  it('skips the explanation once asked not to show it again', async () => {
    show();

    await chooseDownload();
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Don’t show me this info again' }));
    fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    expect(localStorage.getItem('opndrive-folder-download-notice-dismissed')).toBe('true');

    downloadFolder.mockClear();
    await chooseDownload();

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(downloadFolder).toHaveBeenCalledWith(folder);
  });

  it('cannot be started again while the folder is downloading', async () => {
    useDownloadStore.setState({
      downloads: new Map([
        [
          'zip:Reports/',
          { fileId: 'zip:Reports/', fileName: 'Reports.zip', progress: 10, status: 'downloading' },
        ],
      ]),
    });
    show();

    await openWithKeyboard('ArrowDown');
    const item = screen.getByRole('menuitem', { name: 'Downloading...' });

    expect(item.getAttribute('data-disabled')).not.toBeNull();
  });
});
