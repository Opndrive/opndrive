/**
 * A press elsewhere on the page clears a lone selection - but not a press that
 * belongs to a popup.
 *
 * Pressing anywhere in the download notice or the delete confirmation cleared
 * the selection they were acting on, and the selection bar went with it. So
 * did the press that closes a menu by clicking away from it, which in every
 * desktop OS closes the menu and does nothing else.
 *
 * Presses are sent the way a browser sends them, a pointerdown and then a
 * mousedown, because which one sees the popup matters: Radix dismisses a menu
 * on the first.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { renderHook, fireEvent } from '@testing-library/react';
import { useDeselectOnOutsidePress } from './use-deselect-on-outside-press';
import { useMultiSelectStore } from '../stores/use-multi-select-store';
import type { FileItem } from '../types/file';

function file(id: string): FileItem {
  return {
    id,
    name: `${id}.txt`,
    Key: `docs/${id}.txt`,
    extension: 'txt',
    size: { value: 1, unit: 'KB' },
  };
}

const files = [file('a'), file('b')];
const count = () => useMultiSelectStore.getState().getSelectionCount();

function press(target: Element) {
  fireEvent.pointerDown(target);
  fireEvent.mouseDown(target);
}

/** Puts `html` in the page and returns the element `selector` finds in it. */
function place(html: string, selector: string) {
  document.body.insertAdjacentHTML('beforeend', html);
  return document.body.querySelector(selector)!;
}

beforeEach(() => {
  useMultiSelectStore.getState().selectItem(files[0]!, 0, false, false, files);
});

afterEach(() => {
  useMultiSelectStore.getState().clearSelection();
  document.body.innerHTML = '';
});

describe('useDeselectOnOutsidePress', () => {
  it('clears a lone selection on a press elsewhere on the page', () => {
    renderHook(() => useDeselectOnOutsidePress());

    press(place('<main><p>empty space</p></main>', 'p'));

    expect(count()).toBe(0);
  });

  it.each([
    ['a file', '<div data-file-item><span>row</span></div>'],
    ['a folder', '<div data-folder-item><span>row</span></div>'],
    ['the selection bar', '<div data-multi-select-toolbar><span>bar</span></div>'],
  ])('keeps it on a press on %s', (_name, html) => {
    renderHook(() => useDeselectOnOutsidePress());

    press(place(html, 'span'));

    expect(count()).toBe(1);
  });

  it('keeps a selection of more than one', () => {
    useMultiSelectStore.getState().selectItem(files[1]!, 1, true, false, files);
    renderHook(() => useDeselectOnOutsidePress());

    press(place('<main><p>empty space</p></main>', 'p'));

    expect(count()).toBe(2);
  });

  it.each([
    ['a dialog', '<div role="dialog"><input type="checkbox" /></div>', 'input'],
    ['an alert dialog', '<div role="alertdialog"><button>Cancel</button></div>', 'button'],
    ['a dialog’s backdrop', '<div data-popup-layer data-slot="dialog-overlay"></div>', 'div'],
    ['a menu', '<div role="menu"><div role="menuitem">Rename</div></div>', '[role="menuitem"]'],
  ])('keeps it on a press in %s', (_name, html, selector) => {
    renderHook(() => useDeselectOnOutsidePress());

    press(place(html, selector));

    expect(count()).toBe(1);
  });

  // Radix dismisses the menu on pointerdown and takes it out of the page before
  // the mousedown, and the press lands on the page, not on the menu.
  it('keeps it on the press that closes a menu by clicking away', () => {
    const menu = place('<div data-popup-layer role="menu"></div>', 'div');
    const page = place('<main><p>empty space</p></main>', 'p');
    renderHook(() => useDeselectOnOutsidePress());

    fireEvent.pointerDown(page);
    menu.remove();
    fireEvent.mouseDown(page);

    expect(count()).toBe(1);
  });

  it('clears it again on the next press, once the popup is gone', () => {
    const menu = place('<div data-popup-layer role="menu"></div>', 'div');
    const page = place('<main><p>empty space</p></main>', 'p');
    renderHook(() => useDeselectOnOutsidePress());
    press(page);
    menu.remove();

    press(page);

    expect(count()).toBe(0);
  });

  it('stops listening once unmounted', () => {
    const { unmount } = renderHook(() => useDeselectOnOutsidePress());
    unmount();

    press(place('<main><p>empty space</p></main>', 'p'));

    expect(count()).toBe(1);
  });
});
