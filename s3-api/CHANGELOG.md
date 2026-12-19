# Changelog

## 3.2.0

### Minor Changes

- a707210: Keep one listing per folder, and stop reading a folder once you leave
  it

  The drive kept a folder's rows twice over (a listing, plus a sorted copy for
  the home page's suggestions) with its request status spread across several
  maps. Each folder now has one listing: its rows in S3's order, where S3
  stopped, whether the last page has arrived, the state of the first page and of
  the next one, and where it was scrolled to. The home page's suggestions are
  read from that same listing.

  Coming back to a folder shows its rows at once and re-reads the first page
  quietly. That re-read only replaces the rows it covers, so pages you had
  scrolled to stay. A failed next page keeps every row above it and can be
  retried. Leaving a folder cancels the request it still had open, and only one
  request runs per folder at a time.

  Listings are kept in memory only, for about the 20 most recently used folders
  or 200,000 entries, and are cleared on bucket switch and disconnect.

  `BYOS3ApiProvider.fetchDirectoryStructure` takes an optional `{ signal }`, an
  AbortSignal passed to the request, so a caller can cancel it.

- Opndrive v3.2.0 Release

### Patch Changes

- 4e3d88c: Upload empty files, and send small files in one request

  Every file went up as a multipart upload, and a multipart upload needs at
  least one part. An empty file has none, so S3 refused to finish it ("You must
  specify at least one part") and the upload failed. Dropping a project folder
  failed on every empty `__init__.py` and `.gitkeep` in it.

  `MultipartUploader` now sends any file that fits in a single part as one
  `PutObject`. Empty files work, and small files take one request instead of
  three. Pausing one aborts the request and starting it again sends it again,
  which for a single part is what a multipart resume did anyway.

  Separately, the "Upload files" picker skipped empty files that had no
  extension, such as `LICENSE` or `Makefile`, mistaking them for folders. It
  keeps them now.

- 4e3d88c: Stop a failed upload in its tracks, and clean up after it

  When one part of a multipart upload failed, `start()` rejected straight away
  but the other workers carried on: they sent every remaining part of an upload
  that had already been reported as failed. And nothing ever aborted it, so the
  parts it did send stayed in the bucket for good, billed and missing from every
  listing.

  `MultipartUploader` now stops the other workers on the first failure, aborts
  what they have in flight, and rejects only once nothing is still running. It
  keeps its session, so a caller can still `resume()`.

  `UploadManager` never resumes a failed upload, so it now aborts the multipart
  upload on the server before letting go of it. If that abort cannot get through
  either, it says so in the console rather than failing twice.

  A closed tab still gives the page no chance to clean up, so the setup guide on
  each connect page now points to the lifecycle rule that does it.

- 4e3d88c: Abort a resumed upload cancelled in the queue, and keep pathless
  files

  - `UploadManager.cancelUpload` aborted the multipart session only of an upload
    that was uploading or paused. A resumed upload waits for a slot as "queued"
    with its session still open, so cancelling it there left its parts in the
    bucket. It is now aborted too.
  - `addFolderUpload` skips a file with no path inside the folder only when it
    also has no type and no bytes, as before this release. Skipping every
    pathless file with no type dropped real files such as a `Makefile` without a
    word. A file with a path, however small, is always uploaded.

- 4e3d88c: Upload the empty files in a folder passed to addFolderUpload

  Both upload managers' `addFolderUpload` skipped every file of zero bytes with
  no type, taking it for a folder. A folder picker lists files only, so what it
  skipped were real files: a Python package's `__init__.py`, a `LICENSE`, a
  `.gitkeep`. The folder arrived without them, and nothing said so.

  A file with a path inside the folder is now always uploaded. A file without
  one is skipped only when it also has no type and no bytes, as before: that is
  the entry dropping a folder onto a page adds. A file with no path is keyed by
  its name, where before it was written to the base prefix itself.

- 05e2525: Stop a failed duplicate check from passing as "no duplicate"

  Dropping a file checks whether one of that name is already there, so you can
  be asked before anything is overwritten. That check could not fail. It read an
  object's metadata through `fetchMetadata`, which answers `null` for a missing
  object and for every other problem alike, so a bucket that refused the lookup,
  a throttled request and a dropped connection all came back as "nothing there".
  The upload then went ahead and replaced the file without a word.

  `@opndrive/s3-api` gains `objectExists(key)`, which treats a 404 as the only
  "no" and throws for everything else. `fetchMetadata` is unchanged, and still
  the right call for showing a file's details.

  The upload check uses it, so a file that could not be checked is uploaded with
  a notice saying so instead of silently. When that happens to a whole drop,
  which is the usual case, it is said once rather than once per file. "Keep
  both" uses it too: it used to take a failed lookup as proof that the original
  name was free, and overwrite the file it had been asked to keep.

- 4e3d88c: Upload files larger than 48.8 GiB

  Parts were always 5 MiB, and S3 allows at most 10,000 parts in one upload. A
  file over about 48.8 GiB therefore uploaded for hours and then failed at part
  10,001, leaving everything before it stored, billed and invisible.

  `MultipartUploader` now picks the part size per file: the configured size, or
  the smallest whole number of MiB that fits the file in 10,000 parts if that is
  larger. A 60 GiB file goes up in 7 MiB parts. A resume works the size out the
  same way, so its parts line up with the ones already uploaded.

  A configured part size above S3's 5 GiB maximum is clamped to it, and a file
  too large even for 10,000 parts of 5 GiB is refused before anything is sent.

- 4e3d88c: Rename and move files over 5 GB

  S3 copies at most 5 GB in one request, and renaming or moving a file is a copy
  followed by a delete. Renaming a large video or disk image failed outright,
  and so did renaming any folder that held one.

  Files over 5 GB are now copied in parts, all on S3's side, so nothing passes
  through the browser. The copy keeps the file's type and its other details,
  every part is taken from the same version of the file, and a copy that fails
  part way is cleaned up. Files up to 5 GB are copied exactly as before.

- 4e3d88c: Stop marking a stored upload failed when the reply to its completion
  is lost

  S3 can store a multipart object and the reply to `CompleteMultipartUpload`
  never arrive. The retry resumed the upload: it asked S3 for the parts of a
  session that no longer existed, got `NoSuchUpload`, and the upload was marked
  failed over a file that was stored. Retry then sent the whole file again.

  A completion that got no answer, or a 5xx, is now asked again before anything
  else. When S3 says the session is gone, the object under the key is checked:
  if its ETag is the one S3 gives an object made of exactly these parts, the
  upload is done. Otherwise it fails, saying the file was not stored, or that it
  could not be confirmed (as under SSE-KMS, where a part's ETag is not its MD5).
  Aborting a session that is already gone is no longer reported as parts left in
  the bucket.

- 96e58e2: Work in more than one bucket on the same connection

  The bucket was fixed when you connected and reaching another one meant
  clearing the session and typing the keys again. The top bar now names the
  bucket you are in and opens a list of the others: search, pick, done.

  Switching proves the new bucket before it touches anything, so a bucket that
  does not exist, sits in another region, or cannot be read by those keys leaves
  you exactly where you were, with the reason on screen. When it does succeed,
  the old bucket's listings, searches and operation history go with it rather
  than lingering under the new bucket's name, and you land at the new bucket's
  root - any prefix you had configured described the bucket you just left.

  Uploads and deletes still running are never thrown away quietly. Switching
  says how many there are and cancels them only if you say so.

  The list is asked for when you open the switcher and not before, since listing
  buckets is a billed request that browsing never needs. It also needs an
  account-level permission that the connect guides do not ask for
  (`s3:ListAllMyBuckets`), and some S3-compatible providers do not implement
  bucket listing at all - so where the list is unavailable the switcher offers a
  box to type a bucket name into, which needs nothing beyond the access you
  already have.

  `getBuckets` now asks for bucket regions as well as names. S3 reports a
  bucket's region only when the request carries at least one parameter, so an
  unfiltered listing came back without them and switching to a bucket in another
  region built a client for the region you were already on. Providers that do
  not report regions are unchanged: an unreported region stays unreported rather
  than being guessed at.

- 3ef1d98: Stop a large upload at its first part when the bucket hides the ETag
  header, and save downloads so they can never open as a page

  - **Uploads in parts.** S3 sends each part's ETag as a response header, and a
    browser hides every header the bucket's CORS rules do not expose. The
    uploader used to carry on without it, send every part of the file, and only
    then have S3 refuse to put them together. It now stops after the first part
    and says why: add `ETag` to `ExposeHeaders` in the bucket's CORS
    configuration. The error is not retried, since it would fail the same way
    until that changes.
  - **Downloads.** A downloaded file was handed to the browser with its own
    type, such as `text/html` or `image/svg+xml`, at an address on this site. It
    was only ever saved, but it is now typed as plain bytes, so it could not be
    shown as a page here even if it were opened.

- 4e3d88c: Stop a multipart upload paused and resumed mid-request from being
  sent twice

  `pause()` aborts every part in flight, but three requests cannot be aborted
  part way: opening the session, listing its parts, and completing it. A pause
  and resume while one of those was out started a second run beside the first,
  both driving the same `MultipartUploader`. Parts went up twice, a second
  session was opened and left behind, or a completed upload was resumed and
  marked failed.

  `MultipartUploader` now runs one `start()` or `resume()` at a time: the second
  waits, and the first stops as soon as its request comes back. A run paused
  before its turn sends nothing. A session that opens after the upload was
  cancelled is aborted instead of left open, and a completed upload is not
  "aborted" by a late cancel.

- 4e3d88c: Wait for the network only when a failure looks like a lost connection

  While the browser said it was offline, any upload failure without an HTTP
  status was taken for the network's, and waited on: tried again every 30
  seconds for as long as the browser stayed offline, only to fail the same way
  once it came back. That included failures of the upload's own, such as a file
  too large to upload, which are thrown before anything is sent.

  A failure now counts as the network's only when it also looks like a lost
  connection, by the same rules that decide whether a failure is worth retrying.

- 4e3d88c: Delete big folders faster, by deleting while they are still being
  listed

  Deleting a folder listed every file in it first, a thousand per request, and
  only then started deleting, one batch of a thousand at a time. A folder of
  100,000 files sat through 100 listing requests before anything went, then 100
  deletes in single file.

  Each batch of a thousand is now deleted as soon as it has been listed, with up
  to four batches at once. The folder itself still goes last, only after
  everything in it, so an interrupted delete never leaves files without a folder
  above them. Cancelling, signing out and a failed batch all stop new batches
  going out and wait for the ones already sent before reporting.

  The S3 API gains `listPagesFromPrefix`, which hands over a prefix's keys a
  page at a time as each arrives.

- 4e3d88c: Give a multipart upload its automatic retries back once it gets
  further

  `UploadManager` retries a dropped connection up to three times, but counted
  those retries over the whole upload. A big upload that met four short drops
  over a few hours failed outright, though parts went up between every two, and
  the parts it had sent were aborted with it.

  The count now starts again whenever an attempt gets further than the one
  before, so three retries in a row without progress still fail the upload.
  Signed-URL uploads are unchanged: each attempt there sends the whole file
  again, so getting further is not progress the next attempt keeps.

- 4e3d88c: Retry only what is really a lost connection

  Two kinds of failure were taken for a dropped connection, retried three times
  over about 40 seconds, and while the browser said it was offline, waited on
  for good:

  - The uploader's own refusals, such as a file too large to upload, when the
    file's name happened to contain a word like "network" or "connection". They
    are now marked as the package's own (`name: 'UploadError'`) and never
    retried.
  - Any `TypeError`, which is also what a bug in code throws. A `TypeError` now
    counts only when its message is a browser's word for a failed request:
    "Failed to fetch", "NetworkError when attempting to fetch resource", "Load
    failed", or Node's "fetch failed".

- 4e3d88c: Stop a search for something that is not there from reading the whole
  bucket

  Search reads at most 100,000 files per go before offering to continue. That
  limit was counted in matches, not files read, so a search that matched nothing
  never reached it and read the entire bucket in one go, however large. It now
  counts files read. When nothing has matched in that slice, the page says "No
  results yet" and offers **Keep searching**, rather than claiming there are no
  results in files it has not looked at.

  Matching folders are also no longer searched a second time (the search already
  reads everything inside them), and "Load more" no longer appears for a search
  that has finished. `search()` in the S3 API now also reports `scannedKeys`,
  how many objects a page listed.

- 4e3d88c: Stop a signed-URL upload that is cancelled while its URL is being
  signed

  `SignedUrlUploader.upload()` signed the URL first and only then made the abort
  controller that `cancel()` uses. A cancel that landed while the URL was being
  signed found nothing to abort, so the file was uploaded the moment the URL
  came back, although the upload had been cancelled.

  The controller is now made before signing, and an upload cancelled by then
  sends nothing. A cancelled uploader also refuses any later `upload()`.

- 4e3d88c: Stop the grid view downloading every image again, and skip huge ones

  A bucket holds only the originals, so each thumbnail in the grid view is the
  whole image. Three things made that worse than it had to be:

  - The size limit was checked against the size as displayed, 400 for "400 MB",
    so no image was ever too big for a thumbnail. The check now uses bytes, with
    a 10 MB limit for thumbnails. Larger images show their icon, and still open
    in the preview.
  - Each thumbnail signed a new link to its image every time it appeared. A new
    link is a new address to the browser, so scrolling or coming back to a
    folder downloaded every image again. The same image now gets the same link
    for as long as it lasts, and the response tells the browser it may keep the
    image for that long. `getSignedUrl` gains `responseCacheControl` for this.
  - The component's hooks ran after an early return, so their number changed
    once sign-in finished.

  Images also decode off the main thread now.

- 4e3d88c: Store uploaded files under their real content type

  Multipart uploads sent no Content-Type, so S3 stored every file uploaded in
  the default mode as `binary/octet-stream`. The app's own previews override the
  type and hid this, but anything else reading the object saw only bytes: a
  shared link to a photo downloaded it instead of showing it, and the details
  panel reported every file as binary.

  `MultipartUploader` now sets the type when it creates the upload, and on the
  single request small files use. `UploadManager.addUpload`,
  `SignedUrlUploadManager.addUpload` and `uploadMultipartParallely` take an
  optional `contentType`. Without one they use the file's own `type`, as before.

  The app passes the type the browser reports, or the one the file's extension
  implies when the browser reports none, which is common for HEIC photos and
  some video formats on Windows.

- 4e3d88c: Retry uploads that fail, by themselves and on request

  An upload got one chance. A dropped connection, a few seconds offline or a
  busy server failed it for good, and the only way to try again was to drop the
  file again.

  Both upload managers now retry a failure that may clear by itself up to three
  times, 2, 8 and 30 seconds apart, and while the browser is offline they wait
  for the connection to come back rather than spending a retry. A multipart
  upload resumes its session, so the parts already sent stay sent. Refusals that
  will only come back the same, such as a 403, are not retried. The delays can
  be set with `retryDelaysMs`.

  Signed-URL uploads also give up on a request that sends nothing for a minute.
  Before, a connection that went quiet without failing left the upload hanging
  for good.

  An upload that still fails shows a Retry button in the upload panel, backed by
  a new `retryUpload(id)` on both managers. For a folder it retries only the
  files that failed.

- 4e3d88c: Make pause, cancel and retries of a multipart upload hold up under a
  bad network

  - **A pause now aborts every request**, not only the parts. Opening the
    session, listing its parts and completing it were left running, and with one
    run at a time, a resume waited behind a request that, on a half-open
    connection, never answered. A completion aborted this way is asked about
    again on resume.
  - **A cancel that arrives while S3 is completing the upload lets it finish.**
    Cancelling then only raced the completion, and when the completion won, the
    file was stored under an upload reported as cancelled. A direct `cancel()`
    that finds the session gone after a completion was sent now says the file
    may already be stored, rather than succeeding quietly.
  - **Retries are not given back while the same part keeps failing.** Other
    parts going up is progress, but a part that fails every time is stuck
    however often they do. `MultipartUploader.failedPart` names the part that
    ended an attempt.
  - **A completion S3 has definitely answered is not asked about again.** Once
    the object has been looked at and is not this upload, the session is let go
    of, and a later `start()` begins afresh.

- 05e2525: Stop the uploader writing your file names to browser storage

  Every part of a multipart upload wrote an entry to `localStorage`, under
  `upload:<file name>:<key>`, holding the file's name, its key, its size and the
  id of the upload. It was there so an upload could resume. Nothing ever read
  it: pausing and resuming work from what the uploader already holds in memory.
  An upload that finished or was cancelled removed its entry, but one that
  failed, or was still running when the tab closed, left it there for good.

  It was also missing from the list of what we store in your browser, which the
  privacy policy is generated from. The check that keeps that list honest reads
  the app's source, and this write was in `@opndrive/s3-api`.

  The uploader no longer touches browser storage at all, and a test in the
  package now fails if anything in it does. As a side effect `MultipartUploader`
  no longer needs a `localStorage` to exist, so it can be constructed in Node or
  a worker. The app removes any entries an earlier version left behind the next
  time it loads.

## 3.1.1

### Patch Changes

- 4793a75: Add bucket create/delete and tagging APIs.

  - `createBucket(bucketName)` - creates a bucket, handling the `us-east-1`
    location-constraint quirk automatically.
  - `deleteBucket(bucketName)` - deletes a bucket. Never empties it first;
    returns `{ status: 'not-empty' }` instead of throwing if the bucket still
    has content.
  - `getBucketTags`, `setBucketTags` (full replace), `addOrUpdateBucketTags`
    (merge), `removeBucketTags` (subtract) - full CRUD for bucket tags.

## 3.1.0

- **Empty Bump:** For version sync only. No Major changes

## [3.0.0] - 2026-08-02

### Changed

- **BREAKING:** `MultipartUploadParams.partSizeMB` and
  `MultipartUploadConfig.partSizeMB` are renamed to `partSizeBytes`. The field
  was named MB but was always compared against a byte threshold, so passing `10`
  for "10 MB" silently gave 5 MiB parts instead. Renamed rather than
  reinterpreted, so anyone already passing bytes isn't silently affected.
  (`UploadManagerConfig.partSizeMB` is untouched and still means megabytes.)

## [2.8.0] - 2026-08-01

### Fixed

- Downloads: presigned GetObject URLs now set `ResponseContentDisposition` (RFC
  6266, with a UTF-8 filename fallback) so downloaded files keep their real
  filename instead of the bare S3 key basename.
- Download progress now reflects real streamed byte counts instead of a fake
  timed animation.
- Download cancellation now actually aborts the in-flight fetch instead of being
  a no-op after the browser had already taken over the transfer.
- Files over 2 GB skip in-memory streaming and hand off to the browser instead
  of risking a crashed tab from buffering into a `Blob`.
- Multi-select downloads are capped at 3 concurrent transfers instead of an
  unbounded fan-out.

## [2.7.0] - 2026-07-26

### Fixed

- `renameFolder` is now safe to retry after a partial failure. It previously
  copied and deleted one key at a time and threw on first error, which could
  leave a folder split across both prefixes with no record of where it stopped.
  It now does copy-all (concurrent, with retries) → verify → delete-all, so an
  interruption leaves the source intact and retryable.

## [2.6.0] - 2026-07-26

### Fixed

- Upload managers are now disposed on session/bucket change. `getInstance()`
  previously returned the first instance ever built and ignored later config, so
  switching buckets kept uploading to the previous bucket. Upload/delete history
  is also cleared on logout.

## [2.5.0] - 2026-07-26

### Fixed

- `deleteBatch` now reports per-object failures instead of discarding them.
  `DeleteObjects` returns 200 with a per-key `Errors` array, which was
  previously ignored, so partial deletes were reported as fully successful.
  `deleteBatch` now returns a `DeleteBatchResult` reflecting what actually
  survived.

## [2.4.0] - 2025-10-19

### Added

- Add singed url upload manager
- Supports file and folder uploads
- Uploads can be cancelled

## [2.3.1] - 2025-10-17

### Added

- Add isTruncated in the search results

## [2.3.0] - 2025-10-17

### Added

- Fixed search, now it returns files, folders and also updated search mechanism
  to match only the last term in files and folder keys

## [2.2.1] - 2025-10-5

### Added

- Fixed basePrefix logic in addFolderUpload (UploadManager)

## [2.2.0] - 2025-10-4

### Added

- UploadManager for files and folders implemented using queue

## [2.1.0] - 2025-10-3

### Added

- List all keys from a prefix and delete batch function

## [2.0.0] - 2025-09-30

### Added

- Add endpoint parameter to support other s3 compatible storage services like
  minio, cloudflare r2, etc.,

## [1.7.0] - 2025-09-30

### Fixed

- Fixed MultipartUploader class params and config

## [1.6.0] - 2025-09-30

### Fixed

- Removed auto start by multipart uploader

## [1.5.7] - 2025-09-30

### Fixed

- Removed uploadMultipart uploader function from the class

## [1.5.6] - 2025-09-15

### Fixed

- Fixed onProgress in multipart upload

## [1.5.5] - 2025-09-13

### Fixed

- Fixed upload multipart parallely to support concurrency param and partSize
  param, removed restore (used in browser crashes or unexpected events) as its
  support isn't fully decided

## [1.5.4] - 2025-09-13

### Fixed

- Fixed search results type to _Object instead of just string[] of keys

## [1.5.3] - 2025-09-13

### Fixed

- Fixed search param types

## [1.5.2] - 2025-09-13

### Fixed

- Fixed search param types

## [1.5.1] - 2025-09-13

### Fixed

- Fixed getSignedUrl function to allow browser preview

## [1.5.0] - 2025-09-11

### Added

- Search files or folders

## [1.4.0] - 2025-09-08

### Added

- File rename function
- Folder rename function

### Fixed

- tsconfig updated and resolved imports to use .js instead of .ts

## [1.3.1] - 2025-08-29

### Fixed

- Rexported the types from index.ts

## [1.3.0] - 2025-08-29

### Added

- Implemented getRegion, getPrefix and getRegion helper function to get bucket
  information.

## [1.2.0] - 2025-08-17

### Added

- Implemented deleteFile, moveFile, createFolder and deleteFile helper
  functions.

## [1.1.0] - 2025-08-17

### Added

- Support for uploading multiparts concurrently.
- MultipartUploader: support for `pause()`, `resume()`, and `cancel()` with safe
  handling.
- AbortController integration: in-flight part uploads are now aborted
  immediately when paused or cancelled.
- Resume deduplication: prevents duplicate parts and `EntityTooSmall` errors
  after resuming.
- Safety check: ensures only the last part can be <5MB.

## [1.0.1] - 2025-08-08

### Fixed

- Multipart uploads: avoid `getReader is not a function` in some
  bundlers/browsers. No API changes.

### Internal

- Prefer browser fetch path and reduce checksum wrapping for uploads.

## [1.0.0] - 2025-08-07

### Added

- Initial release.
