'use client';

import { useEffect } from 'react';
import { trackPressesInPopups } from '@/shared/components/ui/popup-layer';
import { useMultiSelectStore } from '../stores/use-multi-select-store';

/** A press on one of these keeps the selection: an item, or the bar that acts on it. */
const KEEPS_SELECTION = '[data-file-item], [data-folder-item], [data-multi-select-toolbar]';

/**
 * Clears a lone selection when the user presses somewhere else on the page,
 * the way a file manager deselects on a click in empty space. Only a lone one:
 * a multi-selection took deliberate effort to build, and a stray click should
 * not throw it away.
 *
 * A press that belongs to a popup is left alone: inside a dialog or a menu, on
 * a dialog's backdrop, or the press that closes a menu. The download notice
 * and the delete confirmation act on the selection, and pressing anywhere in
 * them used to clear it, taking the selection bar with it.
 *
 * Reads the store when a press happens rather than subscribing to it, so the
 * page does not re-render on every selection change for this.
 */
export function useDeselectOnOutsidePress(): void {
  useEffect(() => {
    const presses = trackPressesInPopups();

    const onMouseDown = (event: MouseEvent) => {
      // First, so it answers for every press, including the ones let through.
      if (presses.pressBeganInPopup(event)) return;

      const { getSelectionCount, clearSelection } = useMultiSelectStore.getState();
      if (getSelectionCount() !== 1) return;
      if (event.target instanceof Element && event.target.closest(KEEPS_SELECTION)) return;

      clearSelection();
    };

    document.addEventListener('mousedown', onMouseDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      presses.dispose();
    };
  }, []);
}
