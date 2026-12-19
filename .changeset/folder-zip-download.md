---
'frontend': minor
'@opndrive/s3-api': minor
'docs': patch
---

Download a folder as one ZIP, whatever its size

A folder's menu has a **Download** action that saves the folder, subfolders
included, as one ZIP named after it. The ZIP is made as it downloads and written
to disk as it goes, so the tab holds a few tens of megabytes of it at most, and
a folder of any size works rather than only one that fits in memory.

- **Chrome and Edge** ask where to save the ZIP and write it there as it
  downloads. **Firefox and Safari** save it to the browser's downloads, where it
  grows as it downloads, through a service worker that answers only for these
  downloads. Over plain `http://`, or in a window that allows no service worker,
  the ZIP is held in memory and saved at the end, up to 2 GB, and a larger
  folder is refused before anything is downloaded.
- **Its exact size is known before it starts.** Files are stored as they are,
  not compressed, so progress is exact, and in Firefox and Safari the browser's
  own downloads list shows the time left. ZIP64 is used where needed, so files
  over 4 GB and folders of more than 65,535 files work.
- **A dropped connection is retried** from the byte where it stopped, and a file
  replaced or deleted while the folder downloads stops the download and is
  named, rather than leaving a ZIP that is quietly wrong.
- **Names are safe to extract** on every system: characters Windows does not
  allow become `_`, clashing names get `(1)`, and nothing can be written outside
  the folder. Empty folders are kept.
- The operations card shows files and bytes done, and cancels it. The browser
  asks before the tab closes while one runs.
- **The first time, Opndrive explains what to expect,** with a **Don't show me
  this info again** checkbox. **Settings > General > Folder downloads** turns
  the explanation back on.

`@opndrive/s3-api` adds `listObjectPagesFromPrefix`, which lists every object
under a prefix one page at a time and can be stopped with an `AbortSignal`, and
a `responseContentEncoding` option for signed GET URLs, so an object stored
gzip-encoded downloads as its stored bytes.

The downloads guide now describes folder downloads, and no longer says download
progress is simulated.
