---
'frontend': patch
---

Keep clicks, taps and keys inside a popup from acting on the page behind it

Pressing inside a dialog or a menu could act on the drive behind it:

- A double click in the folder download notice, or in the delete warning, opened
  the folder behind the dialog. On a touch screen, tapping Download in a
  folder's menu opened the folder as well.
- Clicking anywhere in a dialog that was about one selected item cleared the
  selection, and the selection bar disappeared. Closing a dialog with Escape, or
  closing a menu by clicking away from it, did the same.
- A file dropped on the download notice was uploaded into the folder it was
  about.

Popups now keep their own input. A press inside a dialog, a menu or the search
suggestions, or on a dialog's dimmed backdrop, only affects that popup. Escape
closes the popup on top and leaves the selection alone. Clicking away from an
open menu closes the menu and does nothing else. Dragging a file over a dialog
shows that it cannot be dropped there. A click on empty page space still clears
a single selection, and Escape still clears it when nothing is open.
