---
'frontend': patch
---

Give the drive its session in one place, and read a folder once the session is
ready

The folder listing got its connection from the dashboard pages, each handing it
over in an effect of its own. Whether a folder could be read then depended on
those effects running in the order they were written, and a new page that reads
folders had to remember to do the same or it would show nothing.

The connection is now handed over once, for every page, as soon as the session
is known, and taken away when it ends. A folder asked for before the session is
ready is read as soon as it is, instead of being skipped, and the drive can tell
"waiting for the session" apart from "not read yet". Switching to a different
connection clears the folders read with the previous one, whichever way the
switch happened, and the folder on screen is read again with the new one.
