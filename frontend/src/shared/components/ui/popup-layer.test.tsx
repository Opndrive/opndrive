/**
 * The popup layer: what keeps input inside a popup from acting on the page.
 *
 * The shared popups carry a mark and nothing else. Whatever renders popups
 * inside itself ignores events that did not start inside it (ignoringPortals),
 * and listeners on the document tell a press or a key meant for a popup from
 * one meant for the page (isInPopupLayer, aPopupIsOpen, keyBelongsToPopup and
 * the press tracker).
 *
 * The popups must not stop their events. That was the first attempt, and it
 * starved Radix's own listener on the document: a dialog no longer closed on a
 * click on its backdrop. The last block here holds that down.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, cleanup, render, screen, fireEvent } from '@testing-library/react';
import { createPortal } from 'react-dom';
import {
  aPopupIsOpen,
  ignoringPortals,
  isInPopupLayer,
  keyBelongsToPopup,
  trackPressesInPopups,
} from './popup-layer';
import { Dialog, DialogContent, DialogTitle } from './dialog';
import { AlertDialog, AlertDialogContent, AlertDialogTitle } from './alert-dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from './dropdown-menu';

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
});

describe('the shared popups', () => {
  it('mark a dialog and its backdrop', () => {
    render(
      <Dialog open>
        <DialogContent>
          <DialogTitle>Download as a ZIP</DialogTitle>
        </DialogContent>
      </Dialog>
    );

    expect(screen.getByRole('dialog').hasAttribute('data-popup-layer')).toBe(true);
    const backdrop = document.querySelector('[data-slot="dialog-overlay"]')!;
    expect(backdrop.hasAttribute('data-popup-layer')).toBe(true);
  });

  it('mark an alert dialog and its backdrop', () => {
    render(
      <AlertDialog open>
        <AlertDialogContent>
          <AlertDialogTitle>Delete forever?</AlertDialogTitle>
        </AlertDialogContent>
      </AlertDialog>
    );

    expect(screen.getByRole('alertdialog').hasAttribute('data-popup-layer')).toBe(true);
    const backdrop = document.querySelector('[data-slot="alert-dialog-overlay"]')!;
    expect(backdrop.hasAttribute('data-popup-layer')).toBe(true);
  });

  it('mark a menu', () => {
    render(
      <DropdownMenu open>
        <DropdownMenuTrigger>menu</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>Download</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );

    expect(screen.getByRole('menu').hasAttribute('data-popup-layer')).toBe(true);
  });
});

/**
 * Radix tells a press outside a dialog from one inside it with a listener on
 * the document, and resets what it learned there after every press. A popup
 * that stopped its events kept that listener from ever running.
 */
describe('a dialog with the mark', () => {
  async function openDialog() {
    const onOpenChange = vi.fn();
    render(
      <Dialog open onOpenChange={onOpenChange}>
        <DialogContent>
          <DialogTitle>Download as a ZIP</DialogTitle>
          <input type="checkbox" aria-label="Don’t show me this again" />
        </DialogContent>
      </Dialog>
    );
    // Radix starts listening for outside presses a tick after it opens.
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    return onOpenChange;
  }

  function pressOn(target: Element) {
    fireEvent.pointerDown(target, { button: 0 });
    fireEvent.mouseDown(target, { button: 0 });
    fireEvent.pointerUp(target, { button: 0 });
    fireEvent.mouseUp(target, { button: 0 });
    fireEvent.click(target, { button: 0 });
  }

  it('still closes on a press on its backdrop', async () => {
    const onOpenChange = await openDialog();

    pressOn(document.querySelector('[data-slot="dialog-overlay"]')!);

    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('still closes on a press on its backdrop right after a press inside it', async () => {
    const onOpenChange = await openDialog();

    pressOn(screen.getByRole('checkbox'));
    expect(onOpenChange).not.toHaveBeenCalled();
    pressOn(document.querySelector('[data-slot="dialog-overlay"]')!);

    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe('isInPopupLayer', () => {
  function element(html: string, selector: string) {
    document.body.innerHTML = html;
    return document.querySelector(selector)!;
  }

  it.each([
    ['a marked popup', '<div data-popup-layer><b>x</b></div>'],
    ['a dialog', '<div role="dialog"><b>x</b></div>'],
    ['an alert dialog', '<div role="alertdialog"><b>x</b></div>'],
    ['a menu', '<div role="menu"><b>x</b></div>'],
    ['a listbox', '<div role="listbox"><b>x</b></div>'],
    ['a Radix popper', '<div data-radix-popper-content-wrapper><b>x</b></div>'],
  ])('is true inside %s', (_name, html) => {
    expect(isInPopupLayer(element(html, 'b'))).toBe(true);
  });

  it('is true for text inside a popup', () => {
    const text = element('<div role="dialog"><b>x</b></div>', 'b').firstChild;

    expect(isInPopupLayer(text)).toBe(true);
  });

  it('is false on the page', () => {
    expect(isInPopupLayer(element('<main><b>x</b></main>', 'b'))).toBe(false);
  });

  it('is false for no target, or one that is not a node', () => {
    expect(isInPopupLayer(null)).toBe(false);
    expect(isInPopupLayer(window)).toBe(false);
  });
});

describe('aPopupIsOpen', () => {
  it('is true while a marked popup or a dialog is in the page', () => {
    document.body.innerHTML = '<div data-popup-layer></div>';
    expect(aPopupIsOpen()).toBe(true);

    document.body.innerHTML = '<div role="alertdialog"></div>';
    expect(aPopupIsOpen()).toBe(true);
  });

  // Some menus are part of the page for good, like the breadcrumb's overflow.
  it('is false with only a menu role in the page', () => {
    document.body.innerHTML = '<div role="menu"></div>';

    expect(aPopupIsOpen()).toBe(false);
  });
});

describe('keyBelongsToPopup', () => {
  function keyDown(target: EventTarget, prevent = false) {
    let result: boolean | undefined;
    const listener = (event: KeyboardEvent) => {
      result = keyBelongsToPopup(event);
    };
    document.addEventListener('keydown', listener);
    if (prevent) {
      target.addEventListener('keydown', (event) => event.preventDefault(), { once: true });
    }
    target.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    );
    document.removeEventListener('keydown', listener);
    return result;
  }

  it('is true for a key typed inside a popup', () => {
    document.body.innerHTML = '<div role="dialog"><input /></div>';

    expect(keyDown(document.querySelector('input')!)).toBe(true);
  });

  // Radix calls preventDefault on the Escape that closes a dialog or a menu.
  it('is true for a key a popup has already acted on', () => {
    expect(keyDown(document.body, true)).toBe(true);
  });

  it('is false for a key pressed on the page', () => {
    expect(keyDown(document.body)).toBe(false);
  });
});

describe('trackPressesInPopups', () => {
  function press(target: Element, presses: ReturnType<typeof trackPressesInPopups>) {
    fireEvent.pointerDown(target);
    return presses.pressBeganInPopup(new MouseEvent('mousedown'));
  }

  it('answers for a press that began while a popup was open, even once it is gone', () => {
    document.body.innerHTML = '<main></main><div data-popup-layer></div>';
    const presses = trackPressesInPopups();

    fireEvent.pointerDown(document.querySelector('main')!);
    // What Radix does between the two: the menu is dismissed and unmounted.
    document.querySelector('[data-popup-layer]')!.remove();
    const mouseDown = new MouseEvent('mousedown');
    Object.defineProperty(mouseDown, 'target', { value: document.querySelector('main') });

    expect(presses.pressBeganInPopup(mouseDown)).toBe(true);
    presses.dispose();
  });

  it('answers once per press', () => {
    document.body.innerHTML = '<main></main><div data-popup-layer></div>';
    const presses = trackPressesInPopups();
    fireEvent.pointerDown(document.querySelector('main')!);
    presses.pressBeganInPopup(new MouseEvent('mousedown'));

    expect(presses.pressBeganInPopup(new MouseEvent('mousedown'))).toBe(false);
    presses.dispose();
  });

  it('lets a press on the page through when nothing is open', () => {
    document.body.innerHTML = '<main></main>';
    const presses = trackPressesInPopups();

    expect(press(document.querySelector('main')!, presses)).toBe(false);
    presses.dispose();
  });

  it('stops listening once disposed', () => {
    document.body.innerHTML = '<main></main><div data-popup-layer></div>';
    const presses = trackPressesInPopups();
    presses.dispose();

    fireEvent.pointerDown(document.querySelector('main')!);

    expect(presses.pressBeganInPopup(new MouseEvent('mousedown'))).toBe(false);
  });
});

describe('ignoringPortals', () => {
  it('runs for events from inside the element, and not for ones from its portals', () => {
    const handler = vi.fn();
    render(
      <div data-testid="row" onClick={ignoringPortals(handler)}>
        <span>in the row</span>
        {createPortal(<button>in a portal</button>, document.body)}
      </div>
    );

    fireEvent.click(screen.getByText('in a portal'));
    expect(handler).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText('in the row'));
    expect(handler).toHaveBeenCalledTimes(1);
  });
});
