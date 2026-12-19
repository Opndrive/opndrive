# frontend

## 3.2.0

### Minor Changes

- 2e84a20: Add an Auto upload mode that picks the method for each file

  The upload setting had two choices, Multipart and Signed URL, and the right
  one depended on file size, so a mixed drop always used the wrong method for
  some of it. Auto, now the first option and the default for new installs, sends
  files under 100 MB as one signed upload and files of 100 MB and up as
  multipart, the size from which AWS recommends multipart. Large files can be
  paused; small ones are cancel-only, as with Signed URL. Anyone who already
  chose a mode keeps it.

  The settings also carried a second, unused "upload method" with an Auto option
  that nothing read. It is removed, and dropped from stored settings on the next
  save.

- 72e6ef8: Draft previews, instant updates on publish, and sanitized post HTML

  - **Draft previews.** WordPress's Preview button can now open a draft on the
    site itself, rendered exactly as it will be published, with a "Preview"
    banner. The link is signed and expires within the hour; the page is only
    shown to the browser that opened it, is never cached or indexed, and is not
    counted by analytics. The WordPress side is a small must-use plugin in
    `wordpress/`, which also adds a read-only "Opndrive previewer" role: it can
    read drafts through WPGraphQL and cannot edit, publish, delete or upload.
  - **Changes show at once.** A second must-use plugin tells the site when a
    post is published, updated, unpublished or deleted. The sitemap is now
    refreshed along with the post, the index and the feed, instead of up to an
    hour later. The revalidate endpoint compares its secret in constant time,
    checks the slug and tags it is given, and no longer accepts the secret in a
    URL.
  - **Post HTML is sanitized** before it reaches the page, the same origin that
    holds storage keys. Scripts, event handlers, iframes, forms, styles and
    `javascript:` links are removed; text, headings, links, tables, code,
    figures and responsive pictures are kept. If rendering fails, the fallback
    is sanitized too, never the raw HTML.
  - **A draft can never appear on a public page.** A post looked up by its
    address is shown only when WordPress says it is published, and the blog
    needs no WordPress credential: `WORDPRESS_AUTH_TOKEN` is deprecated. It is
    still sent while set, so a WordPress that refuses anonymous requests keeps
    working; once it is unset, no public request signs in. Only the preview
    signs in, as its own read-only user.

- 35da177: Blog search titles and descriptions from Yoast, author pages and
  topic hubs

  - **Whole descriptions.** A post's meta description, `og:description` and
    `twitter:description` are now its Yoast meta description in full. The blog
    used to cut every description to 152 characters and add "...". A post with
    no Yoast description falls back to its excerpt, cut at a word under 160
    characters, with nothing added.
  - **Yoast search titles.** `<title>`, `og:title` and `twitter:title` are the
    post's Yoast SEO title. For a post with no custom title, Yoast builds one
    from its template, ending with WordPress's own site name; that ending is
    dropped.
  - **The blog index describes the blog** as it is: guides to S3-compatible
    storage, CORS, presigned URL and signature errors, IAM, and self-hosting.
  - **Author pages.** Each post's byline links to the author's page at
    `/blog/author/<slug>`, with their name, bio, links and posts, all from their
    WordPress profile. Posts by the Opndrive account are by the organisation:
    the post's structured data names the same Organization as author and
    publisher, and the author page is a ProfilePage about that Organization. A
    post by a person would name them as a Person.
  - **Topic hubs.** A category with three or more published posts gets a page at
    `/blog/category/<slug>`: its description and its posts, newest first. The
    post's breadcrumb leads to it. A smaller category has no page and no link.
  - **Sitemap.** Author pages and hubs are listed, and a post marked noindex in
    Yoast is left out.

- b44a11b: Keep more than one storage connection and switch between them

  Connecting a second account meant clearing the session and typing the keys
  again. The top bar now has a connection switcher beside the bucket switcher:
  it lists every connection you have added, each with its provider's logo and
  the name you gave it, and long names are cut short with the whole of them in
  the tooltip. Picking one opens the dashboard on it, on the bucket you were
  last using there.

  Switching goes through the same checks a bucket switch does. The connection is
  proved before anything of the current one is touched, so keys that have since
  been revoked leave you where you were with the reason on screen, and uploads
  or deletes still running are only cancelled if you say so. Adding a connection
  while work is running asks the same question. The two switchers share one busy
  state, so one cannot start while the other is still checking, and signing out
  during a slow switch keeps you signed out.

  "Add connection" takes you to the connect page. Saving there adds the
  connection to the list and opens the dashboard on it. The connect form has a
  new, optional "Connection name"; left blank, the connection is named after its
  provider and bucket, and the form shows that name before you submit. Every add
  is its own entry: the same keys on another bucket, or even exactly the same
  connection again, are listed separately rather than merged.

  Each connection has a delete button, with a confirmation, that removes it and
  its keys from this browser. Your bucket and the files in it are not touched.
  The connection you are using has no delete button. "Clear Session" signs the
  browser out: it forgets every saved connection and its keys, and asks first
  when more than one is saved, so nothing is left behind on a shared machine.

  An interrupted folder delete is now remembered per account as well as per
  bucket, so it is never offered in a bucket of the same name in another
  account. Records written before this change are not offered at all.

  The list is kept in a new `s3_connections` entry in local storage, with the
  connection in use, which the privacy policy now lists; tabs open at the same
  time see each other's changes rather than overwriting them. `s3_user_session`
  is unchanged and remains the connection in use. A session you already had is
  added to the list the first time the app loads.

  On a phone the two switchers take the logo's place in the top bar, and on
  every width the names truncate instead of pushing the search and the profile
  menu off the screen. The profile menu can now be opened from the keyboard.

- 2e84a20: Say when you are offline, and read the folder again after being away

  Losing the connection used to look like nothing at all, and a laptop closed on
  the dashboard and opened an hour later showed the hour-old listing. The
  dashboard now shows a banner while the browser is offline, saying the view may
  be out of date and that interrupted uploads carry on when the connection is
  back. The folder on screen is read again, without clearing what is shown, when
  the connection returns, when the tab comes back after two minutes or more, and
  when the computer wakes from sleep.

- 452f808: Analytics only on the public pages, off by default, and nothing in
  self-hosted copies

  - **The app sends no analytics.** Vercel Web Analytics and Speed Insights ran
    on every page, the dashboard and the connect pages included. Both are gone,
    from the app and from the docs site.
  - **Self-hosted copies send nothing.** Analytics is only built in when the
    build is given `NEXT_PUBLIC_POSTHOG_KEY` and `NEXT_PUBLIC_POSTHOG_HOST`.
    Without them, which is every default build and the Docker image, the build
    contains no analytics code, key or host, and makes no analytics request. The
    old components still asked a self-hosted server for a script that was not
    there on every page load; that request is gone too. CI now checks the built
    output, and the Docker image, for any trace of analytics.
  - **What the public pages send, when analytics is configured.** The home page,
    the blog and the docs count page views and clicks on three kinds of link
    (into the app, to the GitHub repository, to the install guide). There are no
    cookies, nothing is stored in the browser, and the visit ID lives only in
    the page's memory. Addresses are sent without query strings. Do Not Track
    and Global Privacy Control turn it off completely, as does the existing
    opt-out. There is no analytics library: the few fields sent are built by our
    own code, and the privacy policy lists them from the same source.
  - **A tighter security policy on public pages.** The home page, the blog and
    the legal pages may now connect only to this site (and the analytics host,
    when configured), instead of to any https address. Links from them into the
    app load a new page, so the app keeps the policy it needs to reach your
    storage.
  - **The GitHub star count is fetched by the server**, once an hour, so
    readers' browsers no longer contact GitHub, and the app pages never show or
    fetch it.
  - **Honest wording.** The privacy policy, the privacy settings, the opt-out
    switch and the docs now say exactly this, and no longer claim there is no
    Opndrive server at all.

- Opndrive v3.2.0 Release
- b40e36d: Grid view now scrolls large folders as smoothly as list view does:
  only the rows of cards near the screen are drawn, with as many columns as the
  window has room for. Arrow keys move between cards, scrolling the next one
  into view. Shift-click selects a range even across cards that have scrolled
  away, and Ctrl/Cmd+A or the toolbar's new "Select all" selects every loaded
  item, every item once the folder has fully loaded.
- eaa05a9: Large folders scroll smoothly in list view. The list draws only the
  rows near the screen, reads the next page of S3 results as you scroll towards
  it instead of behind two buttons, and keeps your place when you come back to a
  folder. The count reads "N+ items" until the last page is in, a page that
  fails to load becomes a retry row, and a folder found on a later page joins
  the folders without moving what you are looking at.

### Patch Changes

- 4e3d88c: Stop counting a finished folder upload as one still running

  Before switching bucket or signing out, the app counts the uploads still
  running so it can say what would be cancelled. It counted each folder's own
  card as well as its files, and a folder's card is never moved on from
  "queued", since the panel works a folder's status out from its files. Every
  folder uploaded in a session left one "upload" in that count for good, so the
  warning came up, and named work that was not there, until the panel was
  cleared.

  The count now takes files only, by the same rule the "leave site?" prompt
  uses.

- e243f80: Show blog covers whole, add copy buttons to code blocks, and stop
  wide tables stretching posts on phones

  Blog covers are drawn as 1200x630 cards with the title running close to both
  edges, but the featured post sat in a box of a different shape, so
  `object-cover` cropped the first letters off every line of its title. The
  cards and the post header did the same to a lesser degree. Each box now takes
  the shape of the picture it holds, so nothing is cropped and nothing is
  stretched. The hover zoom is down from 5% to 2%, which stays inside the
  covers' margin.

  Every code block in a post now has a header with its language and a copy
  button in the top right corner. The button copies the code as text, without
  the trailing newline that would run a pasted command straight away, and shows
  "Copied" for two seconds. Where the clipboard is unavailable it selects the
  code instead, so the keyboard shortcut still works.

  Posts wrap their tables in a `table-wrap` region meant to scroll sideways, but
  nothing gave it a scroll. A table with long inline code ran past the column,
  and on a phone the whole page widened to fit it: 522px on a 390px screen, with
  every line of the post zoomed out to match. The region scrolls now, and the
  page keeps the width of the screen.

- 0cbd3d5: Show blog pictures at their own size, not stretched to the column

  - **A picture keeps the size it was made for.** Every picture in a post was
    drawn as wide as the column, whatever its size: a 232px menu screenshot
    filled 652px, larger than the screen it came from and blurred past its own
    pixels. Each picture now takes the width in its width attribute (or, without
    one, its own pixel width), shrinks only to fit a narrower column, keeps its
    proportions, and still reserves its space before it loads.
  - **Small pictures are centred,** and so is a figure's caption under one. The
    button that opens a picture larger is now as wide as the picture, so its
    focus ring outlines the picture rather than the whole column.
  - **WordPress smileys stay in the sentence** at the size of the text, rather
    than each becoming a picture on its own line, and are not dimmed in the dark
    theme.

- 8c14b97: Open a blog post's pictures larger, share a post, and see when it was
  updated

  - **Pictures open larger.** Pressing a picture in a post, or pressing Enter on
    it, opens it over the page. A tall diagram keeps its size and scrolls rather
    than shrinking until its text is unreadable, and a small one is drawn up to
    twice its size. Escape or a press outside closes it, and focus goes back to
    the picture. The dialog's code loads the first time a reader opens a
    picture, not with every post. Pictures that are part of a sentence - an
    icon, a badge, an emoji - stay as they are.
  - **Pictures load as they come near.** Every picture in a post's body is now
    loaded lazily and decoded off the main thread.
  - **Share this post.** The end of each post has Copy link, X, LinkedIn, Hacker
    News and Reddit, plus the device's own share sheet where it has one. The
    share targets are plain links, so nothing from those sites loads on the
    page.
  - **Updated dates.** A post changed on a later day than it was published says
    "Updated" with that date beside the publish date.

- 52d50cb: Fix the blog index: a working call to action, honest empty states,
  real pages, and every post listed

  - **Get Started does something.** The blog index passed its call to action an
    empty server action, so the button did nothing. It is a link to /connect
    now, on the post pages too, so it works before the page hydrates and opens
    in a new tab on a middle click.
  - **No "No blog posts available yet" under a featured post.** With one post,
    the index featured it and then said there were none. The "All blog posts"
    section now appears only when there are posts for it, and an empty blog says
    so once.
  - **Pages are real pages.** `?page=1`, `?page=abc` and the like redirect to
    /blog. A page past the last answers 404 instead of an empty list. The
    featured post appears on page 1 only. Each page names itself as canonical,
    with its own title, where every page used to claim to be /blog.
  - **Every post is listed.** The index asked WordPress for the newest 50 posts,
    bodies and all, so the 51st post and every one after it had no index page.
    It now asks for summaries without the body, a page of 100 at a time, so it
    can list every post for a fraction of the transfer. The RSS feed uses the
    same summaries.
  - **/blogs redirects to /blog,** post paths and query strings included.

- 7d5a616: Fix the blog post page: visible related posts, one FAQ, lighter
  loading, calmer images in the dark theme

  - **"Relevant blog posts" is readable on the light theme.** Its heading was
    white, on a white page. "See all posts" used white text on the dark theme's
    light blue, which barely showed; it takes the theme's button text colour
    now.
  - **One FAQ per page.** A post that ends with its own FAQ no longer has the
    product FAQ stacked under it. Posts without one keep it.
  - **Related posts no longer fetch the post again.** Finding them fetched the
    current post twice more, with its whole body, before asking for the related
    ones. They now come from the post the page already has, as summaries without
    bodies, and load alongside the post's body rather than before it.
  - **Pictures are dimmed a little in the dark theme,** with the contrast lifted
    so diagrams stay crisp: a white diagram used to sit on the dark page as a
    glaring slab. Pointing at one shows it at full strength.
  - **Every table scrolls on its own.** Tables WordPress sends without the
    scrolling wrapper get one, so a wide table cannot widen the page on a phone.

- 3025f0b: Find your way around a long blog post: a table of contents, section
  links, reading progress and back to top

  - **On this page.** Beside the post on wide screens, a list of its sections
    stays in view and marks the one being read, opening that section's
    subsections under it. On narrow screens it is a closed "On this page" panel
    above the post, which closes again once a section is picked. Posts with
    fewer than three sections go without one.
  - **Every section has a link.** Each heading's text links to its own section,
    and pressing it copies the address, with a short "Link to this section
    copied" note. A link icon shows while a heading is pointed at or focused.
    Headings keep their names for screen readers, and headings without an id get
    one from their text.
  - **Reading progress.** A thin bar across the top of the window fills as the
    post is read.
  - **Back to top.** Once the reader is well into the post, a button takes them
    back to the top and moves keyboard focus to the title.

  The sidebar's call to action stays under the list, and its title is no longer
  a heading that sat between the post's title and its first section.

- 8a7780a: Give every blog post a cover and a share image, describe posts better
  to search engines, and add /llms.txt

  - **A cover for every post.** A post without a cover of its own gets one drawn
    from its title with `next/og`, in the style of the covers made by hand - the
    Opndrive mark, the category, the title in Inter Bold, the blog's address -
    at `/blog/<slug>/cover.png`. It is the post's share image and its picture on
    the blog. Posts with a cover keep theirs.
  - **Structured data, tidied.** Each post is described once, as a BlogPosting,
    where it was also described as an Article whose author linked to an /about
    page that does not exist. The author is the organisation when the post is
    published under the Opndrive account. Word counts and reading times count
    the text's words, not words run together across tags. A post's own FAQ
    section is described as an FAQPage, and the blog index lists the posts it
    shows.
  - **Follow the blog.** The index and the end of every post link to the RSS
    feed and to the Discord community. Post pages also advertise the feed in
    their head.
  - **A way back.** Posts have a Home / Blog breadcrumb above the title,
    matching the one in their structured data; a post without related posts had
    no link to the blog at all.
  - **/llms.txt.** A short Markdown map of the site for language-model tools:
    what Opndrive is, the provider guides, the docs, and every blog post,
    rebuilt hourly like the feed.

- a4c2fb7: Stop blog posts scrolling sideways on small phones, and drop the RSS
  button

  - **No sideways scroll on small phones.** On screens narrower than 375px
    (320px and 360px phones), a post was 375px wide and scrolled sideways. The
    cause was text with no spaces in it: an endpoint URL in inline code, and
    "SignatureDoesNotMatch" in headings and the title, which could not wrap and
    ran past the column. Such strings now break where they have to, and section
    headings are a size smaller on phones, so a long name like that fits on its
    own line instead of being broken.
  - **No RSS button.** The blog index and the end of each post showed an "RSS
    feed" button beside "Join our Discord". The feed stays at `/blog/rss.xml`,
    and every blog page still names it in its `<head>`, which is where feed
    readers look for it; only the button is gone. The end of a post now reads
    "Join the community".

- a15dd63: Highlight the code in blog posts, and keep its lines whole

  Code blocks in posts are now syntax highlighted, on the server, with Shiki:
  the page arrives with the colours already in it and the browser loads no
  highlighter. Each token carries the light and the dark colour, and the page's
  theme picks one, so switching theme recolours the code instantly. Languages
  Shiki has no grammar for, and plain text, keep their frame and copy button
  without colours.

  Long lines scroll sideways instead of wrapping into the next line, where the
  indentation stopped meaning anything, and a keyboard can reach each block to
  scroll it. Lines of code sit at a line height set for code rather than the
  post's 1.8, which spread them almost two lines apart.

  Underneath, a post's HTML is now parsed into a tree once and transformed
  there, instead of being edited with regular expressions, and the result is
  kept per version of the post's HTML in memory, so a post is highlighted once
  rather than on every view, and any change WordPress sends is picked up.

  None of this can cost a reader the post: without the highlighter the code is
  framed and uncoloured, a block a grammar fails on stays as written, and if the
  body cannot be rendered at all the page shows it as WordPress sent it.

- b8f3d24: Remove the unused second Notification component, and make batch
  delete refuse folders

  The notification shown on screen keeps its "Close notification" tooltip, taken
  from a second copy of the component that nothing rendered; that copy is gone.
  Deleting several files at once now refuses a folder outright instead of
  counting it in the progress card and then not deleting it. Nothing in the app
  sends it one; folders keep their own delete, with progress and recovery.

- 39f4db6: Give every provider a CORS policy that actually lets the app connect

  The Amazon S3 and Cloudflare R2 policies on the connect pages had no
  AllowedHeaders, so the browser's preflight for the very first listing was
  refused and the app could not connect at all. The Backblaze policy had a
  trailing comma that made it invalid JSON, and had no rule for POST, which
  multipart uploads and multi-file deletes need.

  Every policy is now in the exact format its provider takes, allows the methods
  and headers the app sends, exposes ETag for multipart uploads, and is filled
  in with the address the page is open at instead of a placeholder. The setup
  guide is open by default and marked required, except on MinIO and Wasabi,
  whose defaults already allow every origin. Backblaze rules go in through its
  S3 API, where POST is allowed, with a note for buckets that still have rules
  from the old b2 tool steps, and the MinIO steps describe how MinIO Community
  Edition really handles CORS: one server-wide origin list, every origin by
  default. Copy buttons now say aloud when something has been copied.

- 96e58e2: Make and remove buckets from the bucket switcher

  The switcher could only move you between buckets that already existed. Its
  footer offered a box for typing a bucket name, which helped only if you
  already had one. That is now "New bucket", and it makes one.

  The name is checked against S3's actual rules as you type, so a name it would
  refuse is refused here first, with the rule that was broken rather than an
  `InvalidBucketName` error that names nothing. A dot is allowed but warned
  about, since it breaks HTTPS for some tools.

  You can pick the region, but only where the choice is real. On AWS the client
  is built for the region you choose, because S3 refuses a bucket whose location
  does not match the endpoint the request reached. Every other provider stores
  an endpoint of its own, and that URL decides the location - so there the
  region is named rather than offered.

  Each bucket in the list can also be deleted, except the one you are working
  in, which would leave the session pointing at nothing. Deleting asks first. S3
  only removes empty buckets, so a bucket with anything still in it is reported
  as such rather than emptied for you.

  Creating and deleting update the list in place instead of listing your buckets
  again, since listing them is a billed request and the answer is already known.

- 4e3d88c: Show that a dropped folder is being read, and read it faster

  Dropping a large folder showed nothing at all until its first upload started.
  The folder was being read from disk one file at a time, then checked against
  the bucket and planned, and for all of that the page looked as if the drop had
  been missed.

  The upload panel now opens straight away with "Reading dropped files…" and a
  count of the files found so far, then "Getting ready to upload…" while the
  drop is checked. The files of a folder are read several at a time instead of
  one after another, in the same order as before. The browser also asks before
  closing the tab while a drop is still being prepared.

- 4e3d88c: Check a big drop for duplicates with one listing instead of a request
  per file

  Before uploading loose files, each one was checked for an existing file of the
  same name with a request of its own, five at a time. Dropping 500 files meant
  500 requests and a long wait before the first byte moved.

  A drop of more than five files is now checked against a listing of the
  destination, which covers up to a thousand files per request. The listing
  reads only as many pages as the per-file checks would have taken rounds, so it
  is never the slower of the two, and whatever it could not rule out in that
  budget is still checked one by one. A name is only treated as free once it has
  really been checked, so nothing is overwritten by guesswork.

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

- 4e3d88c: Create the empty folders in a drop, and empty folders dropped on
  their own

  S3 has no folders, only file names, so a folder with nothing in it exists only
  as a marker. Dropping an empty folder did nothing at all, and the empty
  folders inside a dropped one, such as a project's `logs` or `cache`, never
  arrived.

  Both are now created, the same way "New folder" creates one. An empty folder
  whose name is already taken gets renamed like any other, and it shows in the
  upload panel and finishes like any other folder. This works for drag and drop
  only: the folder picker never tells the page about empty folders.

- c2b9aba: Stop the empty state artwork from eating a drag

  The "no files or folders" illustration was an `<img>`, so the browser treated
  it as draggable content of its own. Dropping files onto the middle of the
  empty page, which is where the artwork sits, started an image drag instead of
  an upload, and dragging the picture around the page was possible for no
  reason.

  It is a background image now, which the browser will not pick up, and the
  whole empty state block ignores pointer events so the dropzone underneath
  receives the drag wherever you aim it.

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

- 4e3d88c: Keep a dropped folder's reads within their limit of 16

  Reading a dropped folder runs at most 16 file-system reads at once. When a
  read finished, it gave up its place and woke the next read waiting, which only
  took the place a moment later. A read arriving in that moment found the place
  free as well, and both ran, so 17 could run at once. The place is now handed
  straight to the read waiting for it.

- 4e3d88c: Keep a folder showing as uploading while its files still wait their
  turn

  A folder's card showed "failed" as soon as some of its files had failed and
  none had finished, even with the rest still waiting to start. That happens
  when the first files fail together, before any other has a turn. The card then
  offered "Remove from list" instead of Cancel, and removing it took away the
  cards of the files still to upload: they went on uploading with nothing
  showing them.

  A folder with files still waiting now shows as uploading once any file before
  them has finished, whether it landed or failed, and as failed only when
  nothing is left to run.

- 05e2525: Stop a folder being renamed because of one in another bucket

  Uploading a folder reserves its name, so dropping a second one of the same
  name is told the name is taken without asking the bucket again. That
  reservation was never let go. It only records the folder's path, not which
  bucket the path was in, so after switching bucket it still answered for the
  same path there: the first "photos" dropped into a bucket that had never held
  one went up as "photos (1)", with a notice saying a folder of that name was
  already here.

  The reservations, and the notices about earlier drops, are now cleared
  whenever the session changes - connecting, switching bucket or signing out -
  along with the rest of what belonged to the bucket being left.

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

- 4e427be: Show upload time left from the real upload speed, or not at all, and
  remove the advanced search sheet

  The time left on uploads was made up. The speed it used was a random number
  between 0.5 and 2 MB/s, and since upload cards carried no sizes it fell back
  to a formula on the progress bar, so a folder at 10% said "6 min left" on any
  connection and counted down with the bar however long that took. It is now
  measured from the bytes the files have actually sent over the last 45 seconds,
  across every file still to go, and shown as "About 25 min left". Until there
  is enough to measure, and while uploads are paused or waiting for the network,
  the panel shows no time at all instead of a guess. Deletes no longer show
  "Calculating time..." that never resolved.

  Files a large upload could not read are now one notice per reason, such as
  "150 items could not be read and were not uploaded", instead of a line for
  every file. "Show files" lists them grouped by folder, and "Copy list" copies
  every path.

  The advanced search sheet, its filter bar and the dropdown it used are gone.
  None of them were shown anywhere, the Search button discarded every filter,
  and nearly all of the fields (owner, shared drives, starred, encrypted,
  approvals, shared to, words inside files) have no equivalent in S3.

- 1b36d3e: Say what Opndrive is, drop claims it cannot back up, and explain
  connection errors on every provider page

  The home page heading now says what the product is - an open-source web UI for
  S3, R2, MinIO and more - with the old slogan beneath it. The landing page no
  longer promises versioning, backups, collaboration or "complete" security, and
  the FAQ says plainly what is true: keys stay in your browser, using
  opndrive.app means trusting the code it serves, and self-hosting gives full
  control.

  Every /connect/<provider> page has an "If it fails" section quoting all five
  messages the app shows, with their fixes, the error codes the app files under
  each (read from the classifier, so the two cannot drift) and a link to the
  docs. The MinIO page says Opndrive is an object browser, not an admin console.
  DigitalOcean Spaces has its own provider entry and page, with its CORS policy
  as the XML file DigitalOcean documents for s3cmd.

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

- 4e3d88c: Load the spreadsheet parser only when a spreadsheet is opened

  The preview window is part of every dashboard page, and its spreadsheet viewer
  pulled in the spreadsheet parser, the largest library in the app, whether or
  not anyone opened a spreadsheet. It is now loaded the first time one is
  previewed. The dashboard's first load drops from 488 kB to 367 kB of
  JavaScript, and Browse and Search by the same amount.

- 4e3d88c: Never take a name for free from a listing cut short without a token

  Dropping more than five loose files checks their names against one listing of
  the destination. A listing page that said there was more to come, but gave no
  continuation token, was read as the end of the listing, so every name past
  that page looked free and its file was uploaded over the one already there. S3
  always sends the token; other S3-compatible services may not.

  That page now ends the listing early, and names it did not find are checked
  one by one. A page that says it is the last is still taken as the last.

- 6d0a722: Put every page's title, description and canonical in the head for
  Googlebot, and stop the blog answering 500

  Every page here renders per request, and Next.js was streaming each page's
  metadata into the body for any visitor not on its short list of bots -
  Googlebot included. Google only accepts a canonical in the head, so every
  canonical on the site was being ignored. Metadata is now always in the head.

  The blog: unknown posts return 404 instead of 500, /blog/rss.xml is a real
  feed, the index and posts render on the server instead of "Loading...", and an
  empty blog stays out of search and the sitemap until it has a post. A
  WordPress that cannot be reached never reads as an empty blog: pages answer an
  error a crawler retries instead of a 404, and the feed and sitemap keep their
  last good version. Post titles and excerpts are plain text (no more `&#8217;`
  on the page or in the feed), dates in metadata and structured data are exact
  UTC instants, the feed and sitemap really are rebuilt hourly, and structured
  data cannot be closed early by a title.

  Also: the hero image loads first and only the copy for the visitor's theme
  downloads, also when the page is reached by client-side navigation and without
  a hydration warning in development, the sitemap drops its build-time dates,
  the home page names the site for Google, the connect pages keep their share
  image, and the logo and divider art are a fraction of their old size.

- 96e58e2: Give dropdown menus a background again

  `DropdownMenuContent` paints itself with `bg-popover`, and `--popover` was
  never defined, so menus rendered as text floating over whatever was behind
  them. The profile menu escaped only because it passed a background of its own.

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

- 446e26f: Update Next.js to 15.5.29

  15.5.23 is affected by several published advisories, including remote code
  execution in the image optimizer and cache poisoning on self-hosted installs.
  All of them are fixed in 15.5.28 and later. Both the app and the docs site
  move to 15.5.29.

- 8c33f96: Fix notifications crashing in production

  The notification component used React's `useEffectEvent`, which the React
  bundled with Next.js does not have. Tests passed against the regular react
  package, and the production build only warned, so on the live site every
  notification threw the moment it appeared. It now keeps the latest close
  handler in a ref, and a lint rule rejects `useEffectEvent` and `Activity`
  imported from react, so this cannot come back.

- 446e26f: Fix PDF preview, and draw it with a patched pdf.js from the app
  itself

  PDF preview never worked in production. It put a static `/pdf-viewer.html` in
  an iframe, and that page loaded pdf.js from a CDN. Our CSP only runs scripts
  that carry the request's nonce, a static file cannot carry one, so the browser
  blocked every script on the page and each PDF sat on "Loading PDF..." for
  good.

  The pdf.js it tried to load was 3.11.174, which has a known flaw that lets a
  crafted PDF run script. With the CSP relaxed, for example in report-only mode,
  that page would have drawn any PDF named in its query string on the same
  origin that keeps your S3 secret.

  The preview now uses pdfjs-dist 6.5 from the app's own bundle, fetched only
  when a PDF is opened, with the same page and zoom controls as before. The
  static page and an unused copy of the pdf.js worker are gone, and a test now
  fails if any page in `public/` tries to run script.

  Also removed: packages nothing imports, including `react-pdf` and
  `@monaco-editor/react`, which carried advisories of their own.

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

- 4e3d88c: Let a folder's name be used again after the folder is deleted

  A folder uploaded during a session keeps its name reserved, so dropping a
  second folder of that name uploads it as "photos (1)" rather than mixing the
  two. Deleting the folder never gave the name back, so the next "photos"
  dropped after the delete was still renamed, next to nothing at all of that
  name, until the page was reloaded.

  Deleting a folder now frees the names held at and below it. A name whose
  upload is still running is kept, so files still arriving are never mixed with
  a new folder's.

- 4e3d88c: Never rename a file over another because the check for one failed

  Before renaming a file, the app checks whether something already has the new
  name. If that check failed, because of a dropped connection, a refused request
  or throttling, it was read as "the name is free", and the rename went ahead
  and replaced whatever was there. A failed check now cancels the rename and
  says so, as the check for folders already did.

  When either check failed, nothing was shown at all: pressing Rename appeared
  to do nothing. It now says it could not check the name and that the rename was
  cancelled, and leaves the dialog open to try again.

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

- 4e3d88c: List a folder once per refresh, not twice

  The folder view and the recent-items list are built from the same listing of
  the same folder, and every refresh, after an upload, a new folder or a rename,
  fetched that listing twice at the same moment. They now share one request when
  they are refreshed together. A refresh asked for after another read had
  already started still reads again, so it never shows what was there before the
  change it was asked for.

- 17e06ad: Simplify the Discord invite boxes

  The Join Discord box, the landing page's Discord banner and the docs home's
  community card no longer show the rocket art, the "Every other day @ 5 PM UTC"
  badge or the calendar art and day row.

- dbf7a0b: Instant search result chunks, one place for S3 keys, and two small
  cleanups

  - **Search results appear at once.** The search page reveals long result lists
    a hundred at a time. Each chunk used to wait 300 ms behind a timer for
    results already in memory, and the timer was started inside a state updater,
    which React may run twice. A chunk now appears as soon as you scroll near
    the end or press the button, and a list that still fits on screen keeps
    filling. The "Loading more items..." spinner, which only ever showed that
    timer, is gone. (#79)
  - **Searching re-renders less.** The search hook subscribed to the whole
    search store, so every page a streaming search wrote re-rendered every
    component using it, even for another search. It now subscribes only to what
    it reads. (#106)
  - **One place turns a path into an S3 key.** The rename service and the unique
    name check each had their own copy of `generateS3Key`'s path handling. Both
    now use it, which also fixes renaming a folder inside a path given without
    its trailing slash: `docs` and `photos` made `docsphotos/`. (#67)
  - **Renaming a folder from search results renames it where it is.** The
    rename, and its check for a folder of the same name, took the folder being
    browsed as the parent. A search result `a/b/photos/` renamed to `pictures`
    from the bucket root was moved, whole, to `pictures/` at the root, and "Keep
    both" could pick a name already taken there and copy onto that folder. The
    rename, the check and "Keep both" now all use the folder's own place.
  - **A new search scope starts at the first chunk**, like a new query; it used
    to open already expanded.
  - **Cache keys are tested.** The drive store's cache keys come from one
    helper, now covered by tests. (#71)
  - **No placeholder handlers.** The browse page passed three empty click
    handlers down to the file list. (#72)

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

- 4e3d88c: Sign a fresh thumbnail link when the cached one has expired

  Grid thumbnails reuse one signed link per image, and load the image only once
  the tile is scrolled into view. A link handed out near the end of its hour
  could be dead by then: the tile showed its file icon instead, and every tile
  after it was handed the same dead link.

  When a thumbnail will not load, the tile now drops that link from the cache,
  signs a fresh one and tries once more, showing the icon in the meantime. An
  image that fails on the fresh link too keeps the icon. A link signed again
  within the same second is the same link, so then the tile waits a second and
  signs once more.

- 1197cee: Thumbnails load only for cards on screen, four at a time, and a card
  that scrolls away before its image arrives stops the download. Home's
  suggestions say when they come from part of a folder, for example "Recent
  among the first 1,000 items".
- e340b7c: Point every Discord link at the new permanent invite,
  https://discord.gg/5t5yMy5NUd.
- 4e3d88c: Show running uploads as uploading from the moment their cards appear

  The upload manager starts the first few files of a drop while it is still
  being handed them, before their cards exist, so the event saying so went
  nowhere. Those cards said "Queued" while their files were uploading, until the
  next event for each came along, which for a small file was "Completed".

  A card now starts from the manager's own account of where its upload is.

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

- 4e3d88c: Say why an upload failed

  A failed upload's row only ever said "Failed". The reason the upload manager
  gave was dropped twice on its way to the panel: the event handler kept just
  the status and progress, and the panel never passed a reason to an upload's
  row even when it had one. A key without permission and a dropped connection
  looked the same, though only one of them is worth retrying.

  The row now shows the reason, such as "Access Denied". A folder shows its own
  reason when it could not start at all, and otherwise the reason of the first
  of its files that failed. Retrying clears it.

- 4e3d88c: Redesign the notices in the upload panel

  A notice ("Not verified", "Renamed" and so on) put a small capitalised label
  beside its explanation, which squeezed the explanation into a narrow column
  five or six lines tall, and every kind looked the same apart from the label's
  colour.

  Each notice is now a small callout: an icon and a title on the top line with
  the dismiss button, and the explanation at full width beneath. Warnings ("Not
  verified", "Replaced") sit on an amber tint, renames on a blue one and skips
  on a neutral one. The amber is a new `--warning` theme colour that is readable
  in both themes; the old one was 2.1:1 on white. The dismiss button is bigger
  and shows focus, and the "1 notice · Clear all" row only appears for two or
  more.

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

- 4e3d88c: Use the theme's warning and error colours for an upload row's status

  An upload row said "Paused" in `#f59e0b` and "Failed" or "Upload cancelled" in
  `#ef4444`, fixed colours that read at 2.1:1 and 3.8:1 on a white panel and did
  not follow the dark theme. They now use `--warning` and `--destructive`, like
  the upload notices.

- 4e3d88c: Keep the page responsive while uploading thousands of files

  Every change to an upload card copied the whole list of cards and redrew the
  upload panel, and a drop sent several changes per file. The cost grew with the
  square of the drop: on one test machine, 4,000 files took 2.7 seconds of
  frozen page just to show their cards and 5.5 seconds for each round of
  progress.

  A drop's cards are now added in one go, and the upload manager's events reach
  the cards in batches, ten times a second. For the same 4,000 files, showing
  the cards takes under a millisecond and a round of progress costs about 1.4
  milliseconds per batch. A folder is checked for completion once per batch
  instead of once per finished file, the panel works out a folder's status in
  one pass over its files instead of up to eight, and closing the panel clears
  every card in one go. Removing a folder card now removes its file cards too,
  rather than leaving them behind to slow down every later drop.

- 4e3d88c: Ask before closing the tab while an upload is still running

  Closing or reloading the tab mid-upload ended the upload without a word, and a
  multipart one left its parts in the bucket. Only a running delete asked first.

  The browser now asks before leaving while any upload is queued, uploading or
  paused, and while a dropped folder is still being read and checked. Finished,
  failed and cancelled uploads do not hold the tab.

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

- 4e3d88c: Fix the preview viewers' crashes on sign-in, Retry that did nothing,
  and more

  The image, video, audio, code and spreadsheet viewers, and the details panel's
  file information, each waited for the session before setting themselves up.
  That changed how React saw them the moment sign-in finished, which can crash a
  preview that was already open. They now set up the same way every time.

  Along the way:

  - **Try again** after a failed preview did nothing. It cleared the error and
    showed "Loading" for good, because nothing asked for the file again. It does
    now.
  - Every image preview downloaded the image twice, once for a leftover check
    that used the result for nothing.
  - Zooming an image with the mouse wheel never worked, because the zoom was
    wired up before the image had appeared.
  - Clicking quickly from one file to another could show the first file's
    details for the second.

- 446e26f: Move the spreadsheet preview to xlsx 0.20.3

  The spreadsheet preview parsed files with `xlsx` 0.18.5, which has a prototype
  pollution bug (CVE-2023-30533) and a regular expression denial of service
  (CVE-2024-22363). Both are fixed in 0.20.3, but SheetJS stopped publishing to
  npm after 0.18.5, so the fixed release comes from their own CDN, which is the
  install SheetJS documents. The URL names the exact version.

  Dependabot cannot see a CDN dependency, so this one has to be bumped by hand.

- Updated dependencies [4e3d88c]
- Updated dependencies [4e3d88c]
- Updated dependencies [4e3d88c]
- Updated dependencies [a707210]
- Updated dependencies [4e3d88c]
- Updated dependencies [05e2525]
- Updated dependencies [4e3d88c]
- Updated dependencies [4e3d88c]
- Updated dependencies [4e3d88c]
- Updated dependencies [96e58e2]
- Updated dependencies [3ef1d98]
- Updated dependencies [4e3d88c]
- Updated dependencies [4e3d88c]
- Updated dependencies [4e3d88c]
- Updated dependencies [4e3d88c]
- Updated dependencies [4e3d88c]
- Updated dependencies [4e3d88c]
- Updated dependencies [4e3d88c]
- Updated dependencies
- Updated dependencies [4e3d88c]
- Updated dependencies [4e3d88c]
- Updated dependencies [4e3d88c]
- Updated dependencies [4e3d88c]
- Updated dependencies [05e2525]
  - @opndrive/s3-api@3.2.0

## 3.1.1

### Patch Changes

- eb3c1ce: Answer every duplicate prompt at once instead of one file at a time

  Dropping ten files onto ten that already exist asked ten identical questions,
  one after another, each needing its own click. Nothing said how many were
  left, so there was no way to tell whether answering meant one more click or
  nine.

  The dialog now offers to let the answer stand for every collision left in the
  drop, so ten files take one click. It is honoured by the loop that raises the
  prompts, in use-upload-dispatch, by not asking again. That loop awaits each
  answer before the next question exists, so there is never a queue of prompts
  to answer in bulk - which is the shape this looked like it had from the store.

  The dialog also shows how many are left, which is most of what made repeating
  the same answer feel endless.

  Cancel used to close the dialog and resolve nothing, leaving the loop awaiting
  an answer that never came: every file behind the cancelled one was never asked
  about and never uploaded, and the drop stalled there in silence. Cancel is an
  answer now. With more than one collision it reads "Skip this one", and a
  "Cancel all" beside it abandons the rest of the drop. A file left alone this
  way gets a notice saying so rather than the "could not find a free name" one,
  which was about a different thing entirely.

- 357d45f: fix provider selection layouting in connect page and icon sizes
- 5309414: Make the delete card say what it deleted, and what it could not

  Three things about that card were wrong, and the last one hid real failures.

  The icon was hardcoded. Batch deletes set `type: 'folder'` to get _an_ icon,
  so deleting a single photo drew a folder — and a selection of eight files drew
  a folder too, sitting next to a label that correctly read "Deleting 8 files".
  The icon is now read from the selection: one item gets its own name and icon,
  eight JSON files get the JSON icon, and a selection with no one answer gets a
  stacked one rather than picking a side. A folder saved as a real object — a
  zero-byte key ending in a slash — counts as a folder here, because that is
  what it is to the person looking at it.

  The shared extension has to be carried on the card rather than read back off
  its name, because a batch card is named "8 items" and there is no extension in
  that. Deriving it from the name is what left the icon as a question mark,
  which reads as an error rather than as eight files.

  The card also names them now, behind an info icon beside the count: hovering
  it lists the files one per line. "8 items" is true and useless — it does not
  tell you whether the eight you selected are the eight you meant — but the
  names inline truncate to "main - Copy - Copy (2).json, mai…", which spends a
  whole line saying less than the count already did.

  That list needed two things from the tooltip it borrows. `multiline` on its
  own gives `white-space: normal`, which wraps but folds newlines into spaces,
  so a list arrives as one run-on paragraph; there is a `pre-line` variant for
  it now. And the tooltip measured itself with a class list that left out the
  caller's own `className`, so it sized one element and rendered another —
  harmless while nothing passed one, and wrong the moment anything did.

  A finished delete was painted the same red as a cancelled or failed one, so a
  green tick sat beside red text and a genuine failure was indistinguishable
  from a success at a glance. It is muted now, like a finished upload.

  And a failed delete showed no reason at all. `failDeleteOperation` sets the
  status to `'failed'`, but the row only rendered a reason for `'error'` — a
  status deletes never use. So the summary naming the objects that could not be
  deleted was built, written to the store, and dropped at the last step. That
  summary now reaches the card, and it names up to three failed objects with the
  codes S3 gave, rather than only the first one.

  None of this costs an extra request. S3 returns per-object failures inline in
  the same `DeleteObjects` response that does the deleting; the information was
  already in hand.

- 4526d5d: Delete the selection with the Delete key

  Selecting files or folders and pressing Delete now does what the toolbar's
  delete button does, confirmation dialog and all. A key that is quick to hit is
  the last one that should skip the warning about a folder taking everything
  inside it.

  The listener is mounted by the multi-select toolbar and only while something
  is selected, rather than sitting on the window for the whole session.

  Four presses are deliberately left alone: a held key, which would otherwise
  stack a confirmation per repeat; any modifier combination, which belongs to
  the browser or the operating system; a press while typing in a field, since
  removing a character in the search box must not remove the files behind it;
  and a press while a dialog is open, which matters most for the confirmation
  this raises itself, where it would let one press start the next delete.

  Backspace is not bound. It is "go back" in too many places to take over for
  something that cannot be undone.

- 1c3fc86: Report a download in one place, and let a failed one be dismissed

  A download that hit a network error left a row nothing could remove, so the
  panel showing it stayed up until the page was reloaded. The store gave
  `completed` and `cancelled` rows a delay after which they clear themselves but
  had no case for `error`; the operations panel mapped `upload` and `delete` to
  their remove actions and never handled `download`, in both the row's remove
  and the panel's close button; and the panel only hides once its list is empty.
  So the close button did nothing, however many times it was pressed.

  A failed row also had no button on it at all. The row drew its trailing
  control for active, then completed, then cancelled operations, and anything
  that had gone wrong fell past all three to nothing - so the one row a reader
  most wants rid of was the only one with nothing to press. That was true of
  failed uploads and deletes too, and is fixed for all three.

  Settled downloads now wait to be dismissed instead of clearing themselves.
  They used to go on a timer, three seconds for a completion and two for a
  cancel, which read as tidy until a failure needed the same treatment: a reason
  for a failure that takes itself off the screen is no use to anyone who was not
  looking at that moment, and the panel can be collapsed. Uploads and deletes
  have always waited to be dismissed, and downloads now match them.

  The same download was also announcing itself three times over: a toast, a card
  of its own in the top right, and a row on the operations card in the bottom
  right. The operations card is the one that stays, since it already carried
  every status the separate card did, down to the queue position and the reason
  for a failure. The separate card is gone, along with the toasts for starting,
  cancelling and failing. One toast is left for a download that throws before
  the service can record it, which leaves no row to read. The row now shows the
  percentage while downloading, the only thing the removed card said that it did
  not.

  The three copies of "which statuses count as still running" are now one, and
  it knows about downloads. Each listed upload and delete statuses only, so a
  running download read as settled - which would have mattered the moment the
  close button learned to remove downloads, since it would have dropped the row
  of a transfer still in flight rather than offering to cancel it.

- eb3c1ce: Let the answer to "this file already exists" be decided once, in
  settings

  The prompt can now be answered in advance. General settings has a "When a file
  already exists" choice: ask, keep both, or replace. It defaults to ask, which
  is the behaviour there has always been, because deciding to overwrite by
  default is the user's call rather than something to inherit from an install.

  It is the same mechanism the prompt's own "do the same for the rest" uses. A
  policy simply seeds that standing answer before the first question is asked,
  so a drop of ten colliding files finishes without a single prompt.

  Replacing without being asked leaves a notice on the transfers card saying how
  many files were overwritten, and the setting says so beside the choice. A file
  that was there is gone, and a setting chosen weeks earlier is not something
  anyone remembers at the moment it acts. Keeping both takes nothing away and
  the new name is already on the card, so it passes without one.

- e12ffb5: Let a folder take a drop wherever the drag started

  Dropping files onto a folder row worked or did not depending on where the drag
  had entered the page. Come in over the sidebar and every folder accepted;
  start the drag over the file listing itself and no folder would take a drop
  for the rest of it, however far the pointer was moved.

  A folder row would only accept a drop if a React context already said a drag
  was in progress, and only one component ever wrote that: a detector mounted
  above the listing. `dragenter` fires innermost-first, so the row was asked
  before anything had recorded the drag - and the file table called
  `stopPropagation` on its own drag handlers, so the event never reached the
  detector to record it. The context stayed empty and every row inside stayed
  inert. Folders in grid view were unaffected, because they sit beside that
  table rather than inside it, which is why this only showed up in the list view
  the unified table introduced.

  Nothing waits on anything else now. Whether a drag carries files is read from
  the event in hand - `dataTransfer.types` says so from the first event onward -
  so the first event of a drag is enough on its own.

  Which folder is under the pointer is settled the same way, by hit-testing the
  pointer against the DOM on every `dragover`. That replaces a tally of
  `dragenter` against `dragleave` kept per element, which cannot be made to
  hold: both fire once per _descendant_, so a row of icons and labels emits them
  in bursts and one unpaired leave strands the highlight - the jiggling needed
  to get a folder to light up. `dragover` repeats while the pointer is still, so
  every reading is fresh rather than a correction of the last one.

  The drag ends when `dragover` goes quiet rather than on a `dragleave` that
  looks like it left the window. There is no dependable event for leaving:
  WebKit reports a null `relatedTarget` for every `dragleave` it fires, so
  reading that as "left the window" made the highlight strobe on Safari each
  time the pointer crossed a row. The model reruns every 350ms while the pointer
  is over the document, so silence is the one signal that means the drag is
  genuinely gone - carried out of the window, cancelled, or dropped outside it.

  A folder with no handler for its drops now steps out of the way entirely
  rather than standing a no-op in: it is unmarked, claims nothing, and stops
  nothing, so the drop falls through to the listing and uploads to the current
  prefix. The no-op version claimed the drop and then discarded it, and claiming
  also stops the listing behind from ever seeing it - so the files simply
  vanished.

  While a folder is claiming the drop, the listing no longer draws its own
  dashed outline. Both at once offered two answers to the one question of where
  the files were about to land.

  Two timers that ended live drags are gone with it: a ten-second fallback that
  cleared the drag out from under a slow one, and a "left the window" guess of
  `clientX === 0 && clientY === 0`, coordinates Chrome also reports mid-drag.
  The window's own `dragleave` reports that properly.

  Also: dropping a file anywhere in the app no longer risks the browser taking
  the drop and navigating away from the page to display it, the drop overlay is
  drawn in the theme's own colour rather than a hardcoded blue, and the
  dashboard layout no longer re-subscribes to the current prefix to pass it to a
  provider that never read it.

- 7d9772c: Clip the grid card's thumbnail to the card's rounded corners

  The card is `rounded-lg` but never clipped its children, and the thumbnail is
  a square box sitting flush in the top two corners. So the radius only ever
  applied to the background, and the thumbnail painted straight over the curve.

  It was only obvious on files with an image preview, because those fill the box
  edge to edge with an opaque photo, while a file without one gets a pale tint
  that hides the same overflow. Selecting made it worse again: a selected card
  draws a 2px outline, outlines follow `border-radius`, so a clean rounded
  corner had two square image corners crossing it.

  The grid skeleton has always drawn its placeholder with `rounded-t-lg`, so
  this is the shape the card was meant to have all along.

- b942a0c: Put the FAQ answers in the page, and stop the feature list rotating
  at readers

  The eight FAQ answers were mounted only once their question was clicked, so
  the most substantial writing on the landing page - which S3 permissions are
  needed, where the credentials are actually stored - reached a crawler as
  nothing at all. They are in the markup now, collapsed by a `0fr` grid row
  rather than dropped from the tree, and the SSR test asserts every answer is
  really there. The accordion also has `aria-expanded` and `aria-controls` it
  never had, and each question is a heading wrapping its button rather than a
  heading buried inside one, so the eight questions form an outline a reader can
  navigate.

  `/` is now a server shell around the client page, which is what lets it emit
  FAQPage structured data built from the same `faqData` the section renders -
  Google requires the markup to describe what a visitor can see, and generating
  both from one array is what keeps that true when a question is edited. The
  route was already server-rendered on demand, so the shell costs nothing new.

  `verification` no longer ships `content="your-google-verification-code"` on
  every page: a claim to own the site backed by a token that verifies nothing.
  It reads `GOOGLE_SITE_VERIFICATION` from the server environment and is left
  off when unset.

  Both feature sections rotated every six seconds for as long as the tab was
  open. Narrower than `lg` the image column beside the list is `hidden`, so the
  timer's only effect was to swap the paragraph a reader was in the middle of -
  and the pause is bound to hover, which a touch device never fires, so on a
  phone there was no way to stop it. Rotation is now gated on the viewport being
  wide enough to show the image and on the section being on screen at all. The
  500ms crossfade it promised never ran either: `key` remounts the image, and a
  brand new element has no previous opacity to transition from, so it was a hard
  cut. It fades in now.

  Three star counters mount on the landing page in the same tick, and the GitHub
  cache is only written once a response lands - so all three missed it and all
  three fetched, against a limit of sixty requests an hour for an
  unauthenticated IP. Callers now share a request that is already running.

- 5309414: Update the listing in place after a file operation, instead of
  re-reading it

  Every operation used to finish by calling `refreshCurrentData`, which re-lists
  a whole prefix twice - once for the directory and once for the recent items,
  each up to a thousand objects. It always re-read the prefix the user was
  standing in, whatever prefix the operation had actually touched, so dropping
  files into a folder from outside it re-listed the wrong folder and left the
  right one stale. Deleting several files paid for that round trip once per
  file, in series.

  The drive store now edits the rows it already knows changed. `removeFiles`,
  `addFile`, `addFolder`, `renameFile` and `renameFolder` rewrite the affected
  listing - and the recent list behind it, offsets included - and each returns
  the inverse of what it did, so an operation whose request then fails puts back
  what it took and nothing else. Uploads carry the key, size and destination
  they landed at, so a finished one adds its own row rather than asking where
  the user happens to be.

  A re-read still happens where the outcome is genuinely unknown - a partly
  failed batch delete, a folder rename that left copies behind - but silently:
  it does not announce itself as loading, and a failure no longer replaces rows
  that are still on screen with an error notice.

- b942a0c: Hand the landing page's two navbars over without the jerk

  Scrolling out of the hero made the page lurch. Three separate things fired on
  that one scroll position, and one of them moved the page: the wrapper holding
  everything below the hero carried
  `style={{ paddingTop: showMobileNav ? '3.5rem' : '0' }}`, so 56px appeared
  under the hero at the exact moment the bar faded in and everything below it
  dropped. An inline style also beats the `lg:pt-0` beside it, so desktop -
  which has no mobile bar to make room for - got the same shove. The room is
  held open permanently now.

  Held open, it is not hidden until the bar covers it, which is what this said
  first. The bar only arrives once the hero is entirely past, but the reserved
  room enters the viewport from the bottom edge a whole screen before that - and
  as padding on a transparent wrapper what showed through it was `body`, which
  is `--secondary`, a lighter band than the `--background` on either side of it.
  On a phone it read as a grey seam sliding up the page ahead of the navbar, and
  in light mode as a blue-grey one across white.

  So the room is a strip of its own now, painted `--background` like its
  neighbours and carrying the divider artwork - the filaments running into the
  mark - so that the same 56px reads as the deliberate join between hero and
  page that a reader is about to scroll through. It is exactly the height of the
  bar that lands on it, and gone at `lg`, where there is no bar to make room for
  and the hero still meets the next section directly.

  The artwork needed treating rather than dropping in. The file is not the
  transparent PNG it appears to be: every pixel is opaque and what should have
  been transparency was flattened to a flat grey at luminance 43, so as an image
  it would have replaced one wrong-coloured band with another. A `contrast()`
  lands that flat field on black and `screen` composites black as no change, so
  the page's own background is what shows between the filaments; on a light page
  the pair inverts to `contrast()` onto white and `multiply`. A genuinely
  transparent export would let both filters come off.

  The floating desktop navbar mounted on the way past, too, which built
  thirty-odd nodes, a backdrop-filter layer to rasterise and a star count that
  lands a tick later and re-centres the pill, all on the frame the browser was
  already busy scrolling - and then ran two `setTimeout`s to fade in what it had
  just built. It is now mounted with the rest of the page and revealed with a
  composited fade, the same way the mobile bar always was. It fades out to
  `invisible` rather than just transparent, so a bar nobody can see is not still
  tabbable.

  Both bars now take their cue from one `IntersectionObserver` on the hero's
  sentinel, which the page owns and passes down. That replaces two `scroll`
  listeners that each called `getBoundingClientRect()` on every event, forcing a
  synchronous layout per frame, one of them re-registering itself on every
  toggle. It also means the bars hand off at the same pixel: the floating nav
  used to appear while the hero was still most of the screen, which is what made
  the page look like it had two navbars at once.

  The blog navbar ran a third copy of that listener, tracking a sentinel into
  two state values that nothing rendered. It is gone, along with the sentinel it
  watched.

  The Discord card in the hero navbar opened off the top of the screen. That
  navbar asks for a card above it, which is right where it starts - near the
  bottom of the viewport - but it scrolls with the page, and a reader who has
  pushed it near the top has no room above it left. `placement` is a preference
  now rather than an outcome: the card is measured against the space on each
  side of its trigger when it opens, and moves to the other side when the
  requested one cannot hold it and the other is roomier.

  The connector squiggle beside that card is drawn above the chrome it comes out
  of, so it wins every overlap - and out of a navbar, where the trigger is a
  20px icon in a packed row, what it won was the theme toggle sitting next to
  it. It is measured against its neighbours now and left out where there is
  something within its reach, which leaves the card to stand on its own in both
  navbars. Out of the sidebar, where the row is full width and the arrow leaves
  into open page, it is unchanged.

  Three more things about the mobile bar, all of them visible on a phone.

  It could fail to appear at all. An IntersectionObserver only reports when its
  target's intersecting state changes, and against the bare viewport a sentinel
  below the fold and a sentinel above it are both "not intersecting" - so a jump
  straight from one to the other never reported anything and the bar stayed
  hidden on a page scrolled well past the hero. A `#faq` deep link does that, so
  does the scroll position a browser restores on a back navigation, and so does
  any hero taller than the viewport, which is every phone once the address bar
  has taken its cut. The observer's root is extended downward past any page
  length now, so the sentinel intersects from load until it leaves over the top
  edge and the one crossing that matters is a real transition.

  Every link in the menu landed its own destination underneath the bar. Both
  navbars are fixed at the top and `scrollIntoView` puts the target's top edge
  at the top of the viewport, which is exactly where they are, so "Curious about
  Opndrive?" arrived cut in half. The sections carry `scroll-mt` matching each
  navbar's height, so the browser stops short by the bar it is scrolling under.

  And the open menu could not be scrolled. Six links, three action rows and a
  button come to around 620px with no cap and no overflow, which clears a tall
  phone and does not clear a short one once the browser's chrome has taken its
  cut, leaving the "Get Started" button at the bottom off screen and
  unreachable. It is capped to what is left of the viewport below the bar, in
  `dvh` so that the address bar is counted, and scrolls past that.

  The bar's own bottom hairline is a shadow rather than `border-b`, so that it
  is exactly the `h-14 sm:h-16` it says it is - as a border it measured a pixel
  taller, and the strip reserving room for it is sized off the stated height.

- e12ffb5: Show My Drive's folders and files as one table, and stop
  over-subscribing to the drive store

  My Drive was a copy of Home. Both pages rendered the same two components, so a
  directory listing came out as a block of folder cards with its own heading
  stacked above a file table with its own heading, and both headings called a
  bucket's own contents "Suggested". Home wants that shape, because it lists
  recent activity of two different kinds. A directory does not.

  List view in My Drive is now a single table. Folders lead, sharing one header
  and one index space with the files, so a shift-select can run from a folder
  into the files below it. Grid view keeps the two sections, because folder and
  file cards are different shapes and interleaving them only makes the grid
  ragged. Home is unchanged.

  That also fixes a directory holding only folders rendering as empty: the file
  table returned its drop zone whenever there were no files, before the folder
  rows handed to it could render, which is the top of most buckets.

  Separately, thirteen call sites read the drive store as `useDriveStore()`.
  With no selector zustand subscribes the component to the whole store, so every
  listing write for any prefix re-rendered all of them. Two of those sites are
  the row overflow menus, one per row, each reading a single string, so a
  hundred-row listing meant a hundred components re-rendering on every write.
  Each site now selects the value it uses.

- 7d66889: Server-render the landing page, and stop createSession navigating

  `isLoading` starts true, so `AuthProvider` renders a `Loading...` placeholder
  for any route not on its public list, which is the whole body of the page a
  crawler sees. `/privacy`, `/terms` and `/connect` were exempt for that reason.
  The landing page was not, so the hero, the features and the FAQ were all
  invisible without JavaScript. It is on the list now.

  That also means the page renders before a session has been looked for, so the
  main call to action no longer has a loading state: it reads "Get Started" and
  goes to /connect until a session turns up, rather than server-rendering a
  disabled button labelled "Loading..." as the page's primary CTA.

  `createSession` no longer pushes to /dashboard. Its only caller is
  ConnectWizard, which lives at /connect/[provider] and navigates itself once
  the session resolves, so the branch could only have fired from `/` or
  `/login`, neither of which has a connect form, and `/login` is not a route.

  The way back into the drive, which those same public pages now have to show
  rather than redirect, is labelled "Dashboard" instead of "Go to Dashboard".
  Two words that the arrow beside them already carried, and enough width to push
  the landing page's sticky nav wider than the pill it sits in. It is a
  rounded-full pill to match that nav, and the arrow is thickened so it still
  reads as a direction next to the label rather than dissolving into it.

- 728b561: Let signed-in visitors read the public pages, and clear out five
  rough edges

  The landing page, /connect and every provider page used to bounce a visitor
  with a connected bucket straight to the dashboard. All three exist to be
  read - the connect pages carry their own metadata and canonical URLs so they
  can be found in search - which meant the page Google indexed was the one page
  a returning user could never see, and anyone with one bucket connected could
  not reach the form to add a second. They stay put now, and a "Go to Dashboard"
  control appears for whoever has a session. The landing page's main button
  carries it rather than growing a second button beside it: that button already
  sent returning visitors to their drive, it just said "Get Started" while doing
  so.

  Opening a row's overflow menu from the keyboard now selects the row, as the
  mouse already did. Radix opens the menu from its own keydown handler and calls
  preventDefault, so the click that selection hung off was never synthesised and
  the toolbar showed nothing.

  Folder navigation no longer puts a `key` parameter in the URL. It carried the
  folder's own name beside a prefix that already ended in it, and nothing read
  it for its value - duplicated data on every navigation, in an app whose
  privacy story is about keeping paths out of query strings.

  Cloudflare R2's endpoint field showed a literal `{{accountId}}`, our own
  templating syntax, as the example to type. It reads the way Cloudflare's docs
  write it now.

  `--danger` held byte-identical values to `--destructive` in every theme, three
  uses against fifty-four, and is gone. robots.txt repeated one rule three times
  where `*` already covered every bot.

- 5309414: Make the multi-select delete confirmation readable, and warn about
  folders

  Deleting a selection asked for confirmation with every name comma-joined and
  quoted into one paragraph, and with no cap at all — so eight files arrived as
  a run-on line to be parsed rather than scanned, and four hundred arrived as a
  four-hundred-name wall. The body also opened by repeating the count the title
  had just given.

  The names are now listed one per line, capped at eight with the rest counted,
  and folders keep a trailing slash — in a plain list that is the only thing
  that says a name is a folder.

  More importantly, it now says what a folder costs. The single-folder dialog
  has always warned "and everything inside it"; this one said "5 items will be
  deleted forever" and stopped, which gives no hint that one of those five might
  hold ten thousand more. A selection containing a folder now carries that
  sentence, and a selection of exactly one folder gets the same wording the
  overflow menu uses.

- 5309414: Declare the rename provider's hooks unconditionally

  `RenameProvider` returned early — once while authenticating, once when signed
  out — above every hook it declares. That makes the number of hooks depend on
  session state, which is the one thing rules-of-hooks exists to prevent:
  signing out flips `isAuthenticated` on an already-mounted provider, so the
  next render runs one hook where the previous ran twenty. React raises
  "Rendered fewer hooks than expected" and the dashboard goes down with it.

  The hooks now come first and the two returns last. `renameService` is memoised
  on `apiS3` rather than rebuilt on every render, which also settles a stale
  closure: as a bare call it was absent from every dependency array, so the
  rename callbacks captured whichever instance the first render happened to
  build and would have kept talking to the previous bucket after a switch.

  Eighteen lint warnings had been reporting this, and `--max-warnings=0` in
  lint-staged meant the file could not be committed at all.

- 93513fc: Hold a drive request's status and its failure reason as one value

  The store kept `status`, `recentStatus`, `failures` and `recentFailures` as
  four maps keyed by the same prefix, with nothing forcing any two of them to
  agree. That had already caused a bug: with one shared failures map, the
  directory listing finishing erased why the recent list had failed, and the
  recent list fell back to a generic "something went wrong". Splitting the map
  per request kind fixed that instance without fixing the shape.

  Each key now holds one `RequestState`, so a reason is only ever written with
  the status it explains, and the error path is a single write rather than two.
  No behaviour change: the `AsyncState` selectors already hid the store's shape
  from every page, so nothing outside `data-context` and its tests moved.

- 013c63d: Delete a folder and its contents, not just the marker

  S3 has no directories. A folder is either inferred from a delimiter, which
  gives it a `Prefix`, or written as a zero-byte object whose key ends in a
  slash. The second kind is shaped exactly like a file - same type, same
  fields - and the trailing slash is the only thing separating them.

  Nothing recorded which was which, so every site that needed to tell them apart
  invented its own test. Six of them, across twenty places, and they did not
  agree. Delete was one of the places they disagreed.

  The list of files to delete was built with a test that excluded markers. The
  loop that then deleted them used one that did not, eleven lines further down.
  So a folder stored as an object went to the file path: the marker was removed
  and everything beneath it stayed - still stored, still billed, and no longer
  reachable by a listing with no prefix left to find it under.

  The loop was also an `if / else if` with no `else`. An item matching neither
  arm fell through it silently, with the confirmation already accepted and the
  selection already cleared, so the interface reported a deletion that never
  happened. Anything that cannot be deleted now says so.

  One module decides instead. `isFolder`, `isFolderMarker`, `isFile` and
  `itemKey` live in `shared/utils/drive-item.ts`, and the twenty hand-rolled
  predicates are gone along with the `as FileItem` and `as Folder` casts each of
  them needed - every one a place the compiler had been told to stop checking.

  Both types now carry a `kind` tag, set by the factory that builds them, rather
  than leaving the answer to be inferred from which optional field happened to
  be populated. It is optional, so anything restored from a cache written before
  it still resolves through the structural test. The tag records the shape an
  item was built as, which is not the same question: a marker is built by the
  file factory and carries `kind: 'file'` while being a folder, so the marker
  test runs before the tag is trusted anywhere it matters.

  Selection identity is fixed with it. `itemKey` read the key, then the prefix,
  then gave up and returned the empty string - so any two items carrying neither
  collapsed into one, and selecting either showed both as selected. It reads the
  `id` first now, which the factories always populate, and falls back to a
  per-object identifier that is stable for one item and unique between two.

  Selecting an item no longer takes a type from the caller. Components passed a
  literal `'file'` or `'folder'` alongside it, and only the plain-click path
  read it, so the same folder reported one thing when clicked and another when
  ctrl-clicked. Every path derives from the item now, and the argument is gone
  from all ninety-six call sites.

  Also fixed on the way past: a folder stored as an object opened a file preview
  when tapped on mobile, where that row had no such check at all.

- 17b6a44: Size the sidebar nav icons on the icon rather than on a box around it

  The size classes sat on a wrapper `div` and the icon inside was given none.
  `react-icons` default to a width and height of `1em`, so the icon inherited
  the row's `text-sm` and drew at 14px inside a slot reserved for 20. It looked
  misaligned for the same reason: Tailwind's preflight makes an svg
  `display: block`, so those 14px sat in the top left corner of the 20px box.
  The row centred the box, and nothing centred the icon inside it.

  The size is on the icon now and the wrapper is gone. The row is already
  `flex items-center`, so a direct child is centred by the row itself and there
  is no intermediate element left to get it wrong. Icons are 20px against a 14px
  label, which is the usual pairing, and 16px for a nested item.

- a0f3896: Give the three sidebar rows one description, and fix what the copies
  hid

  Sizing the nav icon on a wrapper rather than on the icon was one description
  of a row disagreeing with another. The same shape turned out to be true one
  level up: `SidebarItem`, `SidebarDropdown` and the settings sidebar each
  carried their own copy of the row's classes, down to the active and hover
  states, and the copies had already drifted - the settings layout still claims
  its back button matches `SidebarCreateButton` while using different padding
  and a different font size. All three now share `sidebarRowClasses`, so a
  change to how a row looks reaches every row rather than two of them.

  Fixed along the way:

  - The active row reports `aria-current`, the dropdown reports `aria-expanded`
    and `aria-controls`, and decorative icons are `aria-hidden`. The dropdown's
    panel is hidden rather than unmounted so the id it points at always
    resolves, which also keeps collapsed children out of the tab order. Escape
    closes the mobile drawer.
  - A badge of `0` rendered a bare `0` beside the label, because zero is falsy
    but still a valid React child. Badges are right-aligned in both rows now
    rather than right-aligned in one and against the title in the other.
  - `disabled` was in the type and read by nothing. A disabled row renders as a
    span rather than a link, is out of the tab order, and is never treated as
    the current page.
  - Sections auto-opened for the current route only while nothing had been
    saved, so the behaviour stopped working after the first time a section was
    toggled. Open state is derived during render instead: the route opens a
    section the user has never touched, and an explicit choice wins over it.
  - The sidebar tracked the viewport with a `resize` listener that set state on
    every event fired while a window was being dragged. It uses `matchMedia`,
    which fires when the breakpoint is actually crossed.
  - Sidebar state is read once during the first render instead of by an effect
    racing two others, and its key carries a version. Expanded sections reset
    once on first load after this ships.
  - `groupSidebarItems` returned a single section with `showSeparator: false`
    whatever it was given, so the separator could never draw and the loop around
    it could only run once. The sidebar maps its items directly; grouping can
    come back described by data when something needs it.
  - Removed `formatBytes`, `calculateUsagePercentage`, `getStorageKeyForRole`
    and `SidebarStorageProps`, none of which had a caller, and the dead `group`
    class on rows that had no `group-*` variant. `SidebarItem` was declared
    twice, in the config and in the sidebar's types, and only one copy knew
    about `badge` and `disabled`; the components own it now.
  - `SidebarCreateButton` imported `CreateMenu` through a barrel that re-exports
    sixteen modules, and rows animated with `transition-all` where only colour
    changes.

- e12ffb5: Keep the layout toggle still, and show the landing page's artwork in
  the right theme

  **The list/grid toggle no longer moves when you use it.** It lived in the file
  table's heading in both layouts, and in grid view that heading sits below the
  entire folder grid - so clicking "grid" dropped the control a whole section's
  height, out from under the pointer that had just clicked it, and clicking
  "list" threw it back up. Whichever section leads the page owns it now: the
  folders heading in grid, the table in list. Both start at the same offset and
  hold the same row height, so the control stays where it was put.

  An empty directory keeps the toggle too. That branch of the table rendered no
  heading row at all, so opening an empty folder in grid view left no way back
  to list until you navigated somewhere with contents in it.

  **The landing page's screenshots follow the theme again.** A visitor in dark
  mode got the light artwork until they toggled the theme twice.

  The src was picked in JavaScript from the resolved theme. The server cannot
  know the theme, so it rendered the light one - and React keeps a
  server-rendered attribute through hydration rather than patching it. The
  client then computed the right theme, found it already matched what it was
  holding, and never re-rendered, so the light image stayed. Toggling forced a
  real render, which is why that appeared to fix it. Nothing was wrong before
  the landing page began server-rendering; it only had no server HTML to be
  stuck with.

  Both images ship now and CSS paints one, the same way every colour on the page
  is already chosen - `data-theme` is stamped on the document before first
  paint, so the right one is the only one ever drawn. Only one is fetched: the
  other is `display: none`, so lazy loading never asks for it.

  That last part costs the hero image its preload hint, since preloading ignores
  `display` and would pull both. It is in the opening viewport either way. The
  two rotating feature sections lose a `priority` they should never have
  carried - they sit below the fold and behind a `lg` breakpoint, so it was
  preloading offscreen images on every visit.

- Updated dependencies [4793a75]
  - @opndrive/s3-api@3.1.1

## 3.1.0

### Minor Changes

- 060fccc: Give each S3 provider its own page and rebuild connect as an
  onboarding flow

  /connect was blocked in robots.txt and served Loading as its entire body, so
  it could not be indexed at all. It now renders real html and every provider
  has its own route with its own title, heading, description and canonical,
  generated from a single registry that also feeds the sitemap.

  The page itself is now a focused flow: provider cards first, then one card per
  provider with the logo, a back link, a searchable region combobox that fixes
  the old height and scrolling bug, an accessible reveal toggle for the secret
  key, and a connect button that sticks to the bottom.

  Anything the list does not name is covered by a custom-endpoint provider at
  /connect/custom-endpoint. That link previously went to /connect/minio, which
  sent people on DigitalOcean Spaces or Scaleway to a page about self-hosting
  MinIO. The hub also now points anyone wanting a provider added at the issue
  tracker.

- d8cb534: Add the privacy architecture: policy pages, opt out, CSP and a
  storage registry

  Publishes a privacy policy and terms, adds a site footer and docs footer
  links, and offers a working analytics opt out that carries across both
  subdomains on a cookie written only when somebody actually opts out. Analytics
  now mounts through a gate that honours it. A nonce based Content Security
  Policy protects the credentials held in localStorage, and a storage key
  registry generates the policy table so a new key cannot ship undisclosed.

### Patch Changes

- 26be79d: Stop delete operations outliving the session. The upload store now
  owns each delete's AbortController, so ending a session aborts everything in
  flight instead of leaving a loop deleting objects under credentials the user
  has already signed out of. Cancelling from the operations modal now aborts the
  delete as well, rather than only removing its card.
- bdf0b80: Animate menus open and land the multi-select bar with them. The
  animation utilities were never imported, so every Radix transition compiled to
  nothing; menus now unfold downward and selection fires on pointer down, at the
  same moment the menu opens, instead of trailing it by the length of the press.
- 43c81b6: Put the open file preview in the URL. Opening a preview now adds a
  `preview` query parameter to the current page, so Back closes it instead of
  leaving the folder, and a preview can be linked, bookmarked and reloaded.
  Arrowing between files replaces the entry rather than pushing, so a long
  browse does not bury the folder. The separate `/dashboard/preview/[etag]` page
  is retired to a redirect and "Open in new tab" points at the modal URL, keyed
  by S3 key so a shared link survives the file being re-uploaded.
- 6b11c4d: Stop sending private data to analytics, and correct the privacy copy

  Search terms and S3 object keys moved from the query string into the URL hash,
  which a browser never transmits, and analytics now redacts whatever is left.
  The settings privacy panel no longer claims we collect nothing, and the four
  privacy toggles that no code read are gone apart from the analytics opt out.

- cd66664: Replace the native `window.confirm` used for deletes with a themed
  dialog built on the Radix alert-dialog primitive, covering the file menu, the
  folder menu and multi-select delete. Also gives the advanced search sheet a
  dialog role, a name from its heading, Escape handling from anywhere, and focus
  that moves into the panel on open and back to the trigger on close.

  Defines the `destructive` colour the shadcn primitives already referenced. It
  was never in the palette, so `bg-destructive` generated no rule at all and the
  confirm button rendered as white text on a white dialog.

  Pins the dialog border to the theme's border colour. Tailwind v4 leaves a bare
  `border` at `currentColor`, so both dialogs were outlining themselves in their
  own text colour - a hard white rectangle in dark mode.

- 55b08f1: Show what went wrong when a bucket cannot be reached, instead of a
  skeleton that never resolves.

  A failed listing set an error status that no page read, so both dashboard
  pages rendered the loading skeleton forever. The store now keeps the reason
  and hands the page one value it cannot read without deciding what a failure
  looks like, so the next view added cannot repeat the omission.

  Credentials are also proved before a session is built on them: constructing
  the client touched no network, so wrong keys only failed later on the
  dashboard, a page away from the form that could fix them. They now fail on
  /connect, naming whether the problem is the keys, the bucket, the region or a
  missing CORS rule.

- 505f32c: Add vercel speed analytics
- @opndrive/s3-api@3.1.0
