# docs

## 3.2.0

### Minor Changes

- Opndrive v3.2.0 Release

### Patch Changes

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

- eedfe2a: Add CORS and connection-error guides, real screenshots and
  breadcrumbs to the docs

  A new Configure CORS guide gives every provider the same policy the app's
  setup guide shows, and a test keeps the two identical. A new Fixing Connection
  Errors page explains each message Opndrive shows and the browser console line
  that comes with it; the developer troubleshooting page is now Development
  Troubleshooting.

  Every page has its own description and a breadcrumb trail for search engines,
  and the home page names the site "Opndrive Docs". The navbar's logo and
  Discord links have names screen readers can read, the home subtitle is
  readable in dark mode, and the five screenshot placeholders are real
  screenshots taken against a local demo bucket. Mermaid diagrams load only when
  one scrolls near, so pages with a diagram ship half as much JavaScript up
  front; a diagram already scrolled past draws at once, and a printout shows a
  diagram's source rather than a gap. Fixing Connection Errors covers all five
  messages and every error code the app files under them, and a test keeps it in
  step with the app, as another does for the CORS guide; CI now runs them for
  docs-only changes too.

- 7fc1d6d: Give the docs site a robots.txt, a sitemap and canonical URLs

  docs.opndrive.app now serves a robots.txt and a sitemap.xml listing every
  page, built from the same content the site's pages are, so a new page is
  listed without anyone adding it by hand. Each page names its canonical URL and
  its own og:url, the share image resolves against the real domain instead of
  whichever host built the site, and the home page title no longer reads
  "Opndrive Documentation - Opndrive Docs".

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

- 446e26f: Update Next.js to 15.5.29

  15.5.23 is affected by several published advisories, including remote code
  execution in the image optimizer and cache poisoning on self-hosted installs.
  All of them are fixed in 15.5.28 and later. Both the app and the docs site
  move to 15.5.29.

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

- 17e06ad: Simplify the Discord invite boxes

  The Join Discord box, the landing page's Discord banner and the docs home's
  community card no longer show the rocket art, the "Every other day @ 5 PM UTC"
  badge or the calendar art and day row.

- e340b7c: Point every Discord link at the new permanent invite,
  https://discord.gg/5t5yMy5NUd.

## 3.1.1

### Patch Changes

- **Empty Bump:** For version sync only.

## 3.1.0

### Patch Changes

- d8cb534: Add the privacy architecture: policy pages, opt out, CSP and a
  storage registry

  Publishes a privacy policy and terms, adds a site footer and docs footer
  links, and offers a working analytics opt out that carries across both
  subdomains on a cookie written only when somebody actually opts out. Analytics
  now mounts through a gate that honours it. A nonce based Content Security
  Policy protects the credentials held in localStorage, and a storage key
  registry generates the policy table so a new key cannot ship undisclosed.
