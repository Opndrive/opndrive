import { describe, expect, it } from 'vitest';
import { archiveNameFor, planZip, safeSegment, type ListedObject } from './zip-plan';

const object = (key: string, size = 1, extra: Partial<ListedObject> = {}): ListedObject => ({
  key,
  size,
  ...extra,
});

const paths = (plan: ReturnType<typeof planZip>) => plan.entries.map((entry) => entry.path);

describe('the archive file name', () => {
  it('is the folder name with .zip', () => {
    expect(archiveNameFor('Reports 2026')).toBe('Reports 2026.zip');
  });

  it('cannot carry characters a file system refuses', () => {
    expect(archiveNameFor('a:b*c?')).toBe('a_b_c_.zip');
  });

  it('falls back to a plain name when nothing usable is left', () => {
    expect(archiveNameFor('..')).toBe('folder.zip');
    expect(archiveNameFor('')).toBe('folder.zip');
  });
});

describe('a safe path segment', () => {
  it('keeps an ordinary name as it is, unicode included', () => {
    expect(safeSegment('Résumé 文件 (final).pdf')).toBe('Résumé 文件 (final).pdf');
  });

  it('replaces separators and reserved characters', () => {
    expect(safeSegment('a\\b<c>d|e"f')).toBe('a_b_c_d_e_f');
  });

  it('replaces control characters', () => {
    expect(safeSegment('tab\there\u0001')).toBe('tab_here_');
  });

  it('keeps trailing dots and spaces visible instead of letting Windows drop them', () => {
    expect(safeSegment('notes. ')).toBe('notes__');
  });

  it('renames Windows device names, with or without an extension', () => {
    expect(safeSegment('CON')).toBe('CON_');
    expect(safeSegment('nul.txt')).toBe('nul_.txt');
    expect(safeSegment('lpt1.log')).toBe('lpt1_.log');
    expect(safeSegment('console.txt')).toBe('console.txt');
  });
});

describe('planning a folder archive', () => {
  it('puts every file under a root folder named after the folder', () => {
    const plan = planZip('Reports', 'team/Reports/', [
      object('team/Reports/a.txt', 3),
      object('team/Reports/2026/q1.csv', 5),
    ]);

    expect(paths(plan)).toEqual(['Reports/a.txt', 'Reports/2026/q1.csv']);
    expect(plan).toMatchObject({ fileName: 'Reports.zip', fileCount: 2, contentBytes: 8 });
  });

  it('keeps the listing order, which is what the archive will be written in', () => {
    const plan = planZip('f', 'f/', [object('f/b'), object('f/a'), object('f/c')]);

    expect(paths(plan)).toEqual(['f/b', 'f/a', 'f/c']);
  });

  it('carries each file its key, size, date and ETag', () => {
    const lastModified = new Date('2026-03-04T05:06:07Z');
    const plan = planZip('f', 'f/', [object('f/a.bin', 42, { lastModified, etag: '"x"' })]);

    expect(plan.entries[0]).toEqual({
      kind: 'file',
      path: 'f/a.bin',
      key: 'f/a.bin',
      size: 42,
      lastModified,
      etag: '"x"',
    });
  });

  it('accepts a prefix written without its trailing slash', () => {
    const plan = planZip('f', 'f', [object('f/a')]);

    expect(paths(plan)).toEqual(['f/a']);
  });

  it('ignores anything the listing returned outside the folder', () => {
    const plan = planZip('f', 'f/', [object('f/a'), object('fx/b'), object('other/c')]);

    expect(paths(plan)).toEqual(['f/a']);
  });

  it('counts a zero-byte file as a file', () => {
    const plan = planZip('f', 'f/', [object('f/empty.txt', 0)]);

    expect(plan.entries).toEqual([
      expect.objectContaining({ kind: 'file', path: 'f/empty.txt', size: 0 }),
    ]);
    expect(plan.fileCount).toBe(1);
  });
});

describe('folder markers', () => {
  it('leaves out the marker of the folder being downloaded', () => {
    const plan = planZip('f', 'f/', [object('f/', 0), object('f/a')]);

    expect(paths(plan)).toEqual(['f/a']);
  });

  it('leaves out markers of folders that have files, which their paths already make', () => {
    const plan = planZip('f', 'f/', [object('f/sub/', 0), object('f/sub/a')]);

    expect(paths(plan)).toEqual(['f/sub/a']);
  });

  it('keeps an empty folder as a folder entry', () => {
    const lastModified = new Date('2026-01-01T00:00:00Z');
    const plan = planZip('f', 'f/', [object('f/empty/', 0, { lastModified }), object('f/a')]);

    expect(plan.entries).toContainEqual({ kind: 'folder', path: 'f/empty/', lastModified });
    expect(plan.fileCount).toBe(1);
  });

  it('writes only the deepest of a chain of empty folders', () => {
    const plan = planZip('f', 'f/', [
      object('f/x/', 0),
      object('f/x/y/', 0),
      object('f/x/y/z/', 0),
    ]);

    expect(paths(plan)).toEqual(['f/x/y/z/']);
  });

  it('keeps an empty folder whose sibling has files', () => {
    const plan = planZip('f', 'f/', [object('f/x/a'), object('f/x/empty/', 0)]);

    expect(paths(plan)).toEqual(['f/x/a', 'f/x/empty/']);
  });

  it('never treats a marker as a file, even one with bytes in it', () => {
    const plan = planZip('f', 'f/', [object('f/odd/', 12)]);

    expect(plan.entries).toEqual([expect.objectContaining({ kind: 'folder', path: 'f/odd/' })]);
    expect(plan.contentBytes).toBe(0);
  });

  it('gives an empty archive for a folder holding only its own marker', () => {
    const plan = planZip('f', 'f/', [object('f/', 0)]);

    expect(plan).toMatchObject({ entries: [], fileCount: 0, contentBytes: 0 });
  });
});

describe('keys that are not safe paths', () => {
  it('cannot climb out of the folder with ..', () => {
    const plan = planZip('f', 'f/', [object('f/../../etc/passwd')]);

    expect(paths(plan)).toEqual(['f/__/__/etc/passwd']);
  });

  it('reads empty and . segments the way a file system would', () => {
    const plan = planZip('f', 'f/', [object('f//a/./b.txt')]);

    expect(paths(plan)).toEqual(['f/a/b.txt']);
  });

  it('does not let a backslash act as a separator', () => {
    const plan = planZip('f', 'f/', [object('f/..\\..\\evil.exe')]);

    expect(paths(plan)).toEqual(['f/.._.._evil.exe']);
  });

  it('skips a key that names nothing once its separators are read', () => {
    const plan = planZip('f', 'f/', [object('f//', 0), object('f/./', 0), object('f/.')]);

    expect(plan.entries).toEqual([]);
  });

  it('sanitises the root folder name too', () => {
    const plan = planZip('a:b', 'a:b/', [object('a:b/c')]);

    expect(paths(plan)).toEqual(['a_b/c']);
  });
});

describe('names that would collide on disk', () => {
  it('numbers a file that shares a folder name, and keeps the folder', () => {
    const plan = planZip('f', 'f/', [object('f/photos'), object('f/photos/1.jpg')]);

    expect(paths(plan)).toEqual(['f/photos (1)', 'f/photos/1.jpg']);
  });

  it('numbers files that differ only in case, as Windows and macOS see them', () => {
    const plan = planZip('f', 'f/', [object('f/A.txt'), object('f/a.txt'), object('f/a.TXT')]);

    expect(paths(plan)).toEqual(['f/A.txt', 'f/a (1).txt', 'f/a (2).TXT']);
  });

  it('numbers keys that clean up to the same name', () => {
    const plan = planZip('f', 'f/', [object('f/a:b'), object('f/a*b')]);

    expect(paths(plan)).toEqual(['f/a_b', 'f/a_b (1)']);
  });

  it('keeps a hidden file name whole when numbering it', () => {
    const plan = planZip('f', 'f/', [object('f/.env'), object('f/.ENV')]);

    expect(paths(plan)).toEqual(['f/.env', 'f/.ENV (1)']);
  });

  it('skips a number already taken', () => {
    const plan = planZip('f', 'f/', [object('f/a (1).txt'), object('f/a.txt'), object('f/A.txt')]);

    expect(paths(plan)).toEqual(['f/a (1).txt', 'f/a.txt', 'f/A (2).txt']);
  });

  it('lets a file keep its name over an empty folder marker of the same name', () => {
    const plan = planZip('f', 'f/', [object('f/x'), object('f/x/', 0)]);

    expect(paths(plan)).toEqual(['f/x']);
  });

  it('numbers a file whose name an empty folder inside needs', () => {
    // `f/a/b/` needs `a` to be a folder; with a file there too, extracting
    // fails or overwrites one with the other.
    const plan = planZip('f', 'f/', [object('f/a'), object('f/a/b/', 0)]);

    expect(paths(plan)).toEqual(['f/a (1)', 'f/a/b/']);
  });

  it('numbers a file in the way of an empty folder deeper down, whatever its case', () => {
    const plan = planZip('f', 'f/', [object('f/A'), object('f/a/b/c/', 0)]);

    expect(paths(plan)).toEqual(['f/A (1)', 'f/a/b/c/']);
  });
});
