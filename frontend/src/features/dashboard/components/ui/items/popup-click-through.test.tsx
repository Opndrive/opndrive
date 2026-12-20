/**
 * Pressing inside a popup that a row renders must not act on the row.
 *
 * A row renders its own overflow menu and the dialogs that open from it, all
 * through portals. React bubbles their events up the component tree all the
 * same, so a double click in the folder download notice opened the folder
 * behind it, and on a touch screen so did a tap anywhere in the notice.
 *
 * Each row now ignores events that did not start inside its own element. That
 * is covered on all six rows, with the shared dialog and with a bare portal,
 * since the guard is the row's and must not depend on which popup it is.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, createEvent, act } from '@testing-library/react';
import { createPortal } from 'react-dom';
import type { ReactNode } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/shared/components/ui/dialog';
import { FolderItem } from './folder-item';
import { FolderItemList } from './folder-item-list';
import { FolderItemMobile } from './folder-item-mobile';
import { FileItemGrid } from './file-item-grid';
import { FileItemList } from './file-item-list';
import { FileItemMobile } from './file-item-mobile';
import { useMultiSelectStore } from '../../../stores/use-multi-select-store';
import type { Folder } from '@/features/dashboard/types/folder';
import type { FileItem } from '@/features/dashboard/types/file';

const { openFile, popup } = vi.hoisted(() => ({
  openFile: vi.fn(),
  popup: { kind: 'dialog' as 'dialog' | 'bare portal' },
}));

/** Stands in for a row's overflow menu: its trigger, and a popup already open. */
function MenuWithOpenPopup({ trigger }: { trigger: ReactNode }) {
  return (
    <>
      {trigger}
      {popup.kind === 'dialog' ? (
        <Dialog open>
          <DialogContent>
            <DialogTitle>Download “Reports” as a ZIP</DialogTitle>
            <DialogDescription>Keep this tab open until it finishes.</DialogDescription>
            <button type="button" data-inside-popup>
              Inside the popup
            </button>
          </DialogContent>
        </Dialog>
      ) : (
        createPortal(
          <button type="button" data-inside-popup>
            Inside the popup
          </button>,
          document.body
        )
      )}
    </>
  );
}

vi.mock('../menus/folder-overflow-menu', () => ({
  FolderOverflowMenu: (props: { trigger: ReactNode }) => <MenuWithOpenPopup {...props} />,
}));
vi.mock('../menus/file-overflow-menu', () => ({
  FileOverflowMenu: (props: { trigger: ReactNode }) => <MenuWithOpenPopup {...props} />,
}));
vi.mock('./file-thumbnail-with-image', () => ({ FileThumbnailWithImage: () => null }));
vi.mock('@/hooks/use-file-preview-actions', () => ({
  useFilePreviewActions: () => ({ openFilePreview: openFile }),
}));
vi.mock('@/context/file-preview-context', () => ({
  useFilePreview: () => ({ openPreview: openFile }),
}));

const folder: Folder = {
  id: 'reports',
  name: 'Reports',
  Prefix: 'reports/',
  location: { type: 'my-drive', label: 'My Drive' },
};
const file: FileItem = {
  id: 'budget',
  name: 'budget.xlsx',
  Key: 'reports/budget.xlsx',
  extension: 'xlsx',
  size: { value: 12, unit: 'KB' },
};

const openFolder = vi.fn();

const ROWS: [string, () => ReactNode][] = [
  [
    'the folder card',
    () => <FolderItem folder={folder} allFolders={[folder]} onClick={openFolder} />,
  ],
  [
    'the folder row in the list',
    () => <FolderItemList folder={folder} allItems={[folder]} onClick={openFolder} />,
  ],
  [
    'the folder row on mobile',
    () => <FolderItemMobile folder={folder} allFolders={[folder]} onFolderClick={openFolder} />,
  ],
  ['the file card', () => <FileItemGrid file={file} allFiles={[file]} />],
  ['the file row in the list', () => <FileItemList file={file} allFiles={[file]} />],
  ['the file row on mobile', () => <FileItemMobile file={file} allFiles={[file]} />],
];

const selection = () => useMultiSelectStore.getState().selectedItems;
const opened = () => openFolder.mock.calls.length + openFile.mock.calls.length;
const insidePopup = () => document.querySelector('[data-inside-popup]') as HTMLElement;
// The element that carries the row's handlers, which is the one named after the item.
const row = () =>
  document.querySelector(
    '[aria-label="Reports, folder"], [aria-label="budget.xlsx, file"]'
  ) as HTMLElement;

/**
 * A touch with a finger in it. jsdom drops the `touches` a test passes in, and
 * the dialog's scroll lock reads them on the document.
 */
function touch(type: 'touchStart' | 'touchEnd', target: Element) {
  const event = createEvent[type](target);
  const finger = [{ clientX: 1, clientY: 1 }];
  Object.defineProperty(event, 'touches', { value: type === 'touchStart' ? finger : [] });
  Object.defineProperty(event, 'changedTouches', { value: finger });
  fireEvent(target, event);
}

function setTouch(touch: boolean) {
  Object.defineProperty(navigator, 'maxTouchPoints', { value: touch ? 5 : 0, configurable: true });
  if (touch) {
    (window as unknown as Record<string, unknown>).ontouchstart = null;
  } else {
    delete (window as unknown as Record<string, unknown>).ontouchstart;
  }
}

beforeEach(() => {
  useMultiSelectStore.getState().clearSelection();
  openFolder.mockClear();
  openFile.mockClear();
  setTouch(false);
});

afterEach(() => {
  setTouch(false);
  vi.useRealTimers();
});

describe.each(['dialog', 'bare portal'] as const)('a %s rendered by the row', (kind) => {
  beforeEach(() => {
    popup.kind = kind;
  });

  describe.each(ROWS)('in %s', (_name, renderRow) => {
    it('takes a click without selecting the row', () => {
      render(renderRow());

      fireEvent.click(insidePopup());

      expect(selection()).toHaveLength(0);
      expect(opened()).toBe(0);
    });

    it('takes a double click without opening what is behind it', () => {
      render(renderRow());

      fireEvent.click(insidePopup());
      fireEvent.click(insidePopup());
      fireEvent.doubleClick(insidePopup());

      expect(opened()).toBe(0);
    });

    it('takes a tap on a touch screen without opening what is behind it', () => {
      setTouch(true);
      render(renderRow());

      touch('touchStart', insidePopup());
      touch('touchEnd', insidePopup());
      fireEvent.click(insidePopup());

      expect(opened()).toBe(0);
      expect(selection()).toHaveLength(0);
    });

    it('takes a long press without selecting the row', () => {
      vi.useFakeTimers();
      setTouch(true);
      render(renderRow());

      touch('touchStart', insidePopup());
      act(() => vi.advanceTimersByTime(800));
      touch('touchEnd', insidePopup());

      expect(selection()).toHaveLength(0);
    });
  });
});

describe.each(ROWS)('the backdrop of a dialog rendered by %s', (_name, renderRow) => {
  beforeEach(() => {
    popup.kind = 'dialog';
  });

  it('takes presses without acting on the row', () => {
    render(renderRow());
    const backdrop = document.querySelector('[data-slot="dialog-overlay"]') as HTMLElement;

    fireEvent.click(backdrop);
    fireEvent.doubleClick(backdrop);

    expect(selection()).toHaveLength(0);
    expect(opened()).toBe(0);
  });
});

describe.each(ROWS)('%s itself', (_name, renderRow) => {
  beforeEach(() => {
    popup.kind = 'bare portal';
  });

  // The guard on each row must not cost the row its own clicks.
  it('still reacts to a click on it', () => {
    render(renderRow());

    fireEvent.click(row());

    // A plain click selects on a desktop row and opens on a mobile one.
    expect(selection().length + opened()).toBe(1);
  });
});
