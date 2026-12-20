import type * as React from 'react';

/**
 * Keeps what happens inside a popup from acting on the page behind it.
 *
 * A popup here is anything drawn above the page that takes input: a dialog and
 * its backdrop, a menu, a dropdown, the file preview. Input leaks out of one in
 * two ways, and each needs its own fix.
 *
 * Through the component tree. Popups render through a portal, so in the DOM
 * they sit at the end of <body>, but React still bubbles their events up the
 * tree that rendered them. A folder row renders its own menu and the dialogs
 * that menu opens, so a double click in the download notice reached the row's
 * onDoubleClick and opened the folder behind it, and on a touch screen a tap
 * on a menu item opened the folder as well. Whatever renders popups inside
 * itself wraps its handlers in `ignoringPortals`, and acts only on events that
 * started inside its own element.
 *
 * Through the document. Listeners on `document` (click outside to deselect,
 * Escape to clear the selection) see every press and every key. They ask
 * `pressBeganInPopup` or `keyBelongsToPopup`, and stand down.
 *
 * Not by stopping propagation at the popup's edge, which is the obvious fix and
 * was tried first. A stopped event never reaches the document either, and
 * Radix decides whether a press was outside a dialog or a menu from a listener
 * there: the dialog stopped closing on a click on its backdrop, and a press
 * inside one left Radix believing the next press outside was inside too. The
 * popups only carry a mark, `POPUP_LAYER_ATTRIBUTE`, for the readers below.
 */

/** On the outer element of every popup, and of a dialog's backdrop. */
export const POPUP_LAYER_ATTRIBUTE = 'data-popup-layer';

/** Spread on the outer element of a popup. */
export const popupLayer = { [POPUP_LAYER_ATTRIBUTE]: '' } as const;

const POPUP_LAYER = `[${POPUP_LAYER_ATTRIBUTE}]`;

// The roles as well, so a popup without the mark - a Radix submenu, or one a
// library draws - still counts as one.
const INSIDE_A_POPUP = [
  POPUP_LAYER,
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[role="menu"]',
  '[role="listbox"]',
  '[data-radix-popper-content-wrapper]',
].join(', ');

/**
 * Wraps a handler so it ignores events React bubbled up to it out of a portal:
 * ones whose target is not inside the element the handler is on.
 *
 * For anything that renders popups inside itself and acts on presses, taps or
 * drops: file and folder rows, the folder drop target, the listing. The same
 * test React Aria puts on its press handlers.
 */
export function ignoringPortals<E extends React.SyntheticEvent>(handler: (event: E) => void) {
  return (event: E) => {
    const { currentTarget, target } = event;
    // Only what is known to have come from outside is dropped.
    if (
      currentTarget instanceof Node &&
      target instanceof Node &&
      !currentTarget.contains(target)
    ) {
      return;
    }
    handler(event);
  };
}

/** Whether `target` is inside a popup: in it, on its backdrop, or in a submenu of it. */
export function isInPopupLayer(target: EventTarget | null): boolean {
  const element =
    target instanceof Element ? target : target instanceof Node ? target.parentElement : null;
  return element?.closest(INSIDE_A_POPUP) != null;
}

// Dialogs by role as well, which are never in the page while closed. Not
// menus or listboxes by role: some sit in the page for good.
const OPEN_POPUP = `${POPUP_LAYER}, [role="dialog"], [role="alertdialog"]`;

/** Whether any popup is open. One that is animating closed still counts. */
export function aPopupIsOpen(): boolean {
  return typeof document !== 'undefined' && document.querySelector(OPEN_POPUP) !== null;
}

/**
 * Whether a key press belongs to a popup: it was typed inside one, or a popup
 * has already acted on it. Radix calls preventDefault on the Escape that closes
 * a dialog or a menu, and does so first, from a capture listener.
 */
export function keyBelongsToPopup(event: KeyboardEvent): boolean {
  return event.defaultPrevented || isInPopupLayer(event.target);
}

/**
 * Tracks whether the current press began inside a popup or while one was open.
 *
 * A press like that belongs to the popup. Either it lands in it, or it is the
 * press that dismisses it, and a dismissing press is spent on the dismissal,
 * the way clicking away from a menu works in every desktop OS: it closes the
 * menu, and does nothing to what was under it.
 *
 * It has to be read when the press begins. Radix can dismiss a menu from its
 * own pointerdown listener, and commits that synchronously, so by the time the
 * mousedown that follows reaches a listener, a menu with no exit animation is
 * already gone from the DOM. This reads it from a capture listener, before
 * Radix's listener runs.
 *
 * For one reader: `pressBeganInPopup` answers once per press, for the
 * mousedown of that press. `dispose` removes the listener.
 */
export function trackPressesInPopups(): {
  pressBeganInPopup: (event: Event) => boolean;
  dispose: () => void;
} {
  let began = false;
  const onPointerDown = (event: PointerEvent) => {
    began = isInPopupLayer(event.target) || aPopupIsOpen();
  };
  document.addEventListener('pointerdown', onPointerDown, true);

  return {
    pressBeganInPopup: (event) => {
      const answer = began;
      // Spent, so a mousedown that no pointerdown came before - one sent by a
      // script - is judged on its own target rather than an old press.
      began = false;
      return answer || isInPopupLayer(event.target);
    },
    dispose: () => document.removeEventListener('pointerdown', onPointerDown, true),
  };
}
