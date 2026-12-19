---
description:
  'How downloads work: files come straight from your bucket through short-lived
  presigned URLs, and a folder downloads as one ZIP made as it downloads,
  whatever its size.'
---

# Downloading Files

Downloads go straight from your bucket to your browser through presigned URLs,
the same way uploads do (see [Uploading Files](./uploading-files.md)). No
Opndrive server ever sees what you download.

## Files

Choose **Download** on a file. Opndrive signs a URL that is good for 15 minutes
and reads the file through it, showing real progress on the operations card at
the bottom right, where you can also cancel it.

Up to 2 GB, the file is read in the tab and then saved. A larger file is handed
straight to the browser's own download manager instead, so it never has to fit
in the tab's memory; progress and cancel for it are then in the browser's
downloads list rather than on the card.

## Folders

Choose **Download** on a folder and it is saved as one ZIP file, named after the
folder, holding everything in it, subfolders included. The ZIP is made as it
downloads and written to disk as it goes, so a folder of any size works: the tab
holds a few tens of megabytes of it at most.

The first time, Opndrive explains what to expect. Tick **Don't show me this info
again** to skip that next time; you can bring it back under **Settings >
General > Folder downloads**.

### Where the ZIP goes

- **Chrome, Edge and other Chromium browsers** ask where to save the ZIP, and
  write it there as it downloads. Until it is complete, the browser keeps it in
  a temporary file beside the one you chose, so a download that fails or is
  cancelled never leaves half a ZIP under that name.
- **Firefox and Safari** save it to the browser's downloads, where it appears
  straight away and grows as it downloads. A small helper (a service worker that
  answers only for these downloads) passes the ZIP to the browser a piece at a
  time.

Opndrive served over plain `http://`, or a browser window that does not allow
the helper (some private windows), can still download folders, but the ZIP then
has to be held in memory before it is saved, which works up to 2 GB. Opndrive
says so before it starts rather than failing partway.

### What to expect

- **Keep the tab open** until it finishes. Closing or reloading it stops the
  download, and it would start again from the beginning. Opndrive asks before
  the tab closes while a download is running.
- **It takes a while for a large folder.** First every file in the folder is
  listed (the card counts them), then each is downloaded in turn. Small files
  are fetched a few at a time.
- **You need about as much free disk space as the folder takes.** Files are
  stored in the ZIP as they are, not compressed: photos, video and archives,
  which fill most large folders, are compressed already, and storing them is
  what lets the ZIP's exact size be known before it starts.
- **A dropped connection is retried** from the byte where it stopped, for about
  two minutes, and longer while the browser reports that it is offline. The card
  says when it is retrying.
- **If a file cannot be read** (it was deleted or replaced while the folder was
  downloading, or your keys may not read it), the download stops and the card
  names the file. Nothing incomplete is kept.
- **Empty folders are kept** in the ZIP. A folder with no files at all is not
  downloaded; Opndrive says so instead.
- **Names are made safe to extract** on Windows, macOS and Linux: characters
  Windows does not allow become `_`, and a file whose name clashes with a folder
  is saved as `name (1)`. Nothing can be extracted outside the folder.
- Your storage provider may charge for the data downloaded, as for any download.

### CORS

Folder downloads need nothing beyond the CORS rules in
[Configure CORS](./configure-cors.md): reading a file again from where a dropped
connection stopped uses a `Range` request where your rules allow it, and reads
the file again from the start where they do not.
