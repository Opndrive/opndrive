/**
 * What goes into a folder's ZIP archive, and under which names.
 *
 * Pure: it takes the folder's objects as S3 listed them and decides every name
 * before a byte is fetched. Deciding up front is what lets the archive's exact
 * length be known before it starts, and an S3 key is not a safe path:
 *
 * - `..`, `.` and empty segments (`a//b`) are legal in a key. Written into an
 *   archive as they are, `..` climbs out of the folder it is extracted into.
 * - A backslash is an ordinary character in a key and a separator to Windows
 *   extractors, which makes it another way out.
 * - `photos` and `photos/2024.jpg` can both exist. A file and a folder cannot
 *   share a name on disk, so one of them has to give way.
 * - A key ending in `/` is a folder marker: the console and this app create one
 *   for every folder made by hand. It holds no file, only the folder.
 */

/** One object under the folder, as listed. */
export interface ListedObject {
  key: string;
  size: number;
  lastModified?: Date;
  etag?: string;
}

export interface ZipFileEntry {
  kind: 'file';
  /** The path inside the archive, under the archive's root folder. */
  path: string;
  key: string;
  size: number;
  lastModified?: Date;
  etag?: string;
}

export interface ZipFolderEntry {
  kind: 'folder';
  /** Ends in `/`. Only folders that would otherwise not appear: empty ones. */
  path: string;
  lastModified?: Date;
}

export type ZipEntry = ZipFileEntry | ZipFolderEntry;

export interface ZipPlan {
  /** The name to save the archive under, `.zip` included. */
  fileName: string;
  entries: ZipEntry[];
  fileCount: number;
  /** Bytes of file content, before any archive overhead. */
  contentBytes: number;
}

/** Characters Windows will not have in a file name, and controls. */
// eslint-disable-next-line no-control-regex
const UNSAFE_NAME_CHARACTERS = /[<>:"/\\|?*\u0000-\u001f]/g;

/** Names Windows keeps for devices, with or without an extension: `con.txt` cannot be created. */
const WINDOWS_DEVICE_NAME = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;

/**
 * A name that is safe as one path segment on any common file system: no
 * separators, no reserved characters, not `.` or `..`, and not empty.
 */
export function safeSegment(name: string, fallback = '_'): string {
  if (name === '' || name === '.' || name === '..') return fallback;

  const cleaned = name.replace(UNSAFE_NAME_CHARACTERS, '_').replace(/[. ]+$/, (tail) =>
    // Windows drops trailing dots and spaces, so "a." and "a" would collide on
    // extraction; keep them visible as underscores instead.
    '_'.repeat(tail.length)
  );

  // `con.txt` becomes `con_.txt`: still recognisably the same file.
  const device = WINDOWS_DEVICE_NAME.exec(cleaned);
  if (device) return `${device[1]}_${device[2] ?? ''}`;

  return cleaned;
}

/** The archive's file name for a folder. */
export function archiveNameFor(folderName: string): string {
  return `${safeSegment(folderName, 'folder')}.zip`;
}

/**
 * Splits the part of a key below the folder into safe segments.
 *
 * Empty and `.` segments are dropped, as a file system would read them. `..` is
 * kept as a visible `__` rather than dropped, so `a/../b` and `b` stay two
 * different files instead of quietly merging.
 */
function segmentsOf(relativeKey: string): string[] {
  return relativeKey
    .split('/')
    .filter((segment) => segment !== '' && segment !== '.')
    .map((segment) => (segment === '..' ? '__' : safeSegment(segment)));
}

/** `name (1).ext`, `name (2).ext`... the way a desktop names a second copy. */
function numbered(name: string, n: number): string {
  const dot = name.lastIndexOf('.');
  // A leading dot is a hidden file's name, not an extension.
  if (dot <= 0) return `${name} (${n})`;
  return `${name.slice(0, dot)} (${n})${name.slice(dot)}`;
}

/** Case-insensitive, because Windows and macOS extract case-insensitively. */
const fold = (path: string) => path.toLowerCase();

/**
 * Decides every entry of the archive for the folder at `prefix`.
 *
 * Files keep the listing's order, which is S3's: by key, so the archive reads
 * folder by folder. Folders appear as entries only when they are empty; the
 * rest are implied by the paths of the files in them, which is how every
 * extractor reads them.
 */
export function planZip(
  folderName: string,
  prefix: string,
  objects: Iterable<ListedObject>
): ZipPlan {
  const root = safeSegment(folderName, 'folder');
  const normalizedPrefix = prefix === '' || prefix.endsWith('/') ? prefix : `${prefix}/`;

  type PendingFile = { segments: string[]; object: ListedObject };
  const files: PendingFile[] = [];
  const markers: { segments: string[]; object: ListedObject }[] = [];

  for (const object of objects) {
    if (!object.key.startsWith(normalizedPrefix)) continue;

    const relative = object.key.slice(normalizedPrefix.length);
    const segments = segmentsOf(relative);

    if (object.key.endsWith('/')) {
      // The folder's own marker has no segments: it is the archive's root.
      if (segments.length > 0) markers.push({ segments, object });
      continue;
    }

    // A key made only of separators and dots names nothing that can be saved.
    if (segments.length === 0) continue;

    files.push({ segments, object });
  }

  // Every folder some file or empty folder sits in, so a file can be kept
  // from taking a name a folder needs. Folders win: renaming a folder would
  // move everything in it.
  const folderPaths = new Set<string>();
  for (const { segments } of [...files, ...markers]) {
    for (let depth = 1; depth < segments.length; depth++) {
      folderPaths.add(fold(segments.slice(0, depth).join('/')));
    }
  }

  const taken = new Set<string>(folderPaths);
  const entries: ZipEntry[] = [];
  let contentBytes = 0;

  for (const { segments, object } of files) {
    const parent = segments.slice(0, -1).join('/');
    const name = segments[segments.length - 1]!;
    const at = (candidate: string) => (parent ? `${parent}/${candidate}` : candidate);

    let candidate = name;
    for (let n = 1; taken.has(fold(at(candidate))); n++) candidate = numbered(name, n);

    const path = at(candidate);
    taken.add(fold(path));

    entries.push({
      kind: 'file',
      path: `${root}/${path}`,
      key: object.key,
      size: object.size,
      lastModified: object.lastModified,
      etag: object.etag,
    });
    contentBytes += object.size;
  }

  // Empty folders, which only their marker records. A marker for a folder
  // that has files adds nothing: the files' paths already make it.
  const emptyFolders = new Map<string, ZipFolderEntry>();
  for (const { segments, object } of markers) {
    const path = segments.join('/');
    const folded = fold(path);
    if (folderPaths.has(folded) || emptyFolders.has(folded)) continue;
    // A file took this name, which only happens when a marker and a file share
    // a key apart from the slash. The file is the one with content.
    if (taken.has(folded)) continue;

    emptyFolders.set(folded, {
      kind: 'folder',
      path: `${root}/${path}/`,
      lastModified: object.lastModified,
    });
  }

  // Parents of nested empty folders are implied by the deeper one's path, so
  // only the deepest of a chain needs an entry; extra entries are harmless but
  // add bytes, and keeping them out makes the archive match what a desktop zip
  // of the same tree holds.
  for (const [folded] of emptyFolders) {
    const parts = folded.split('/');
    for (let depth = 1; depth < parts.length; depth++) {
      emptyFolders.delete(parts.slice(0, depth).join('/'));
    }
  }

  entries.push(...emptyFolders.values());

  return {
    fileName: archiveNameFor(folderName),
    entries,
    fileCount: files.length,
    contentBytes,
  };
}
