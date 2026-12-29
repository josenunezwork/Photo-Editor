import { describe, expect, it } from 'vitest';

import { exportNameKey } from '@/lib/library/batchExportNames';
import { knownOriginals } from '@/lib/library/knownOriginals';

import { createFolderDelivery } from './batchExportDelivery';
import { BATCH_EXPORT_REVIEW_COPY as COPY } from './batchExportReviewCopy';
import { findEarlierExportFilesNotWritten, findUnknownFiles, type ReplaceEvidenceSource } from './replaceOwnExports';

interface MockFolder {
  readonly directory: FileSystemDirectoryHandle;
  readonly files: Map<string, string>;
  readonly dirs: Map<string, MockFolder>;
}

function folder(initial: Record<string, string>, initialDirs: Record<string, Record<string, string>> = {}): MockFolder {
  const files = new Map(Object.entries(initial));
  const dirs = new Map<string, MockFolder>(Object.entries(initialDirs).map(([name, contents]) => [name, folder(contents)]));
  const directory = {
    async *keys() { yield* files.keys(); yield* dirs.keys(); },
    async getDirectoryHandle(name: string, options?: FileSystemGetDirectoryOptions) {
      if (files.has(name)) throw new DOMException('A file', 'TypeMismatchError');
      let sub = dirs.get(name);
      if (!sub) {
        if (!options?.create) throw new DOMException('Missing', 'NotFoundError');
        sub = folder({});
        dirs.set(name, sub);
      }
      return sub.directory;
    },
    async getFileHandle(name: string, options?: FileSystemGetFileOptions) {
      if (dirs.has(name)) throw new DOMException('Directory', 'TypeMismatchError');
      if (!files.has(name) && !options?.create) throw new DOMException('Missing', 'NotFoundError');
      if (!files.has(name)) files.set(name, '');
      return {
        name,
        getFile: async () => new File([files.get(name) ?? ''], name, { lastModified: 1 }),
        createWritable: async () => {
          let pending = '';
          return {
            write: async (file: Blob) => { pending = await file.text(); },
            close: async () => { files.set(name, pending); },
            abort: async () => {},
          };
        },
      };
    },
  } as unknown as FileSystemDirectoryHandle;
  return { directory, files, dirs };
}

const photo = (text: string) => new File([text], 'photo.jpg');

/** Receipts in memory, and the originals of these photos. */
function evidence(photos: readonly object[] = [], opened: readonly object[] = []): ReplaceEvidenceSource {
  const folders = new Map<FileSystemDirectoryHandle, Map<string, { sha256: string; planned: string }>>();
  return {
    originals: async () => knownOriginals(photos as never, opened as never),
    receipts: directory => {
      const rows = folders.get(directory) ?? new Map<string, { sha256: string; planned: string }>();
      folders.set(directory, rows);
      return {
        marks: async (name, planned) => {
          const row = rows.get(exportNameKey(name));
          return new Set(row && (name === planned || row.planned === planned) ? [row.sha256] : []);
        },
        record: async (name, planned, sha256) => { rows.set(exportNameKey(name), { sha256, planned }); },
        list: async () => new Map([...rows].map(([key, row]) => [key, new Set([row.sha256])])),
      };
    },
  };
}

/** A file handle on the person's disk: `place` says which file it is, `text` is missing when it cannot be read now. */
const diskFile = (name: string, place: string, text?: string) => ({
  kind: 'file', name, isSameEntry: async (other: { name?: string }) => other.name === place,
  queryPermission: async () => (text === undefined ? 'prompt' : 'granted'),
  ...(text === undefined ? {} : { getFile: async () => new File([text], name) }),
});
const linked = (handle: object) => ({ source: { kind: 'handle', handle } });

describe('folder delivery conflict policy', () => {
  it('keeps both by default and when asked, adding a number', async () => {
    for (const options of [undefined, { conflictPolicy: 'keep-both' as const }]) {
      const { directory, files } = folder({ 'photo.jpg': 'old' });
      const writer = await createFolderDelivery(directory, options);
      await writer.write(photo('new'), 'photo.jpg', () => true);
      expect([...files]).toEqual([['photo.jpg', 'old'], ['photo (2).jpg', 'new']]);
    }
  });

  it('skips an existing file and reports the photo as not exported', async () => {
    const { directory, files } = folder({ 'photo.jpg': 'old' });
    const writer = await createFolderDelivery(directory, { conflictPolicy: 'skip' });
    await expect(writer.write(photo('new'), 'photo.jpg', () => true))
      .rejects.toThrow(COPY.skippedExisting('photo.jpg'));
    expect([...files]).toEqual([['photo.jpg', 'old']]);
    await writer.write(photo('fresh'), 'other.jpg', () => true);
    expect(files.get('other.jpg')).toBe('fresh');
  });

  it('replaces its own earlier export, week after week, and touches nothing else', async () => {
    const { directory, files } = folder({ 'photo (2).jpg': 'keep' });
    const known = evidence();
    for (const text of ['one', 'two', 'three']) {
      const writer = await createFolderDelivery(directory, { conflictPolicy: 'replace', evidence: known });
      expect(await writer.write(photo(text), 'photo.jpg', () => true)).toBe(true);
    }
    expect([...files]).toEqual([['photo (2).jpg', 'keep'], ['photo.jpg', 'three']]);
  });

  it('leaves a copy made with Keep both alone, and replaces its own file beside it', async () => {
    const { directory, files } = folder({ 'photo.jpg': 'original' });
    const known = evidence();
    for (const [conflictPolicy, text] of [['keep-both', 'one'], ['replace', 'two'], ['replace', 'three']] as const) {
      const writer = await createFolderDelivery(directory, { conflictPolicy, evidence: known });
      expect(await writer.write(photo(text), 'photo.jpg', () => true)).toBe(true);
    }
    expect([...files]).toEqual([['photo.jpg', 'original'], ['photo (2).jpg', 'one'], ['photo (3).jpg', 'three']]);
  });

  // Whose file it is, whether the original can be read, how its name is written; and whether the person may agree.
  const MINE = 'earlier export';
  it.each([
    ['our export, unchanged', { ours: true }, 'replaced'],
    ['our export under other capitals', { ours: true, onDisk: 'CLAY.jpg' }, 'replaced'],
    ['our export, changed since', { ours: true, now: 'retouched' }, 'may agree'],
    ['a file nobody knows', {}, 'may agree'],
    ['our export, unreadable now', { ours: true, unreadable: true }, 'stays'],
    ['a file nobody knows, unreadable', { unreadable: true }, 'stays'],
    ['an original of some project', { photos: [linked(diskFile('clay.jpg', 'clay.jpg'))] }, 'stays'],
    ['an original written in capitals', { onDisk: 'CLAY.JPG', photos: [linked(diskFile('CLAY.JPG', 'CLAY.JPG'))] }, 'stays'],
    ['our export that a project was made from', { ours: true, photos: [linked(diskFile('clay.jpg', 'clay.jpg'))] }, 'stays'],
    ['perhaps an original whose folder was renamed', { photos: [linked(diskFile('clay.jpg', 'gone'))] }, 'stays'],
    ['perhaps an original of a folder no longer open to the app', { photos: [{ source: { kind: 'folder', grantId: 'gone', path: 'clay.jpg' } }] }, 'stays'],
    ['a photo opened by hand', { opened: [diskFile('clay.jpg', 'clay.jpg')] }, 'stays'],
    ['our export, its original in another folder and not readable now', { ours: true, photos: [linked(diskFile('clay.jpg', 'elsewhere'))] }, 'replaced'],
    ['a file nobody knows, its namesake readable elsewhere', { photos: [linked(diskFile('clay.jpg', 'elsewhere', 'another photo'))] }, 'may agree'],
  ] as const)('%s', async (_whose, setup: { ours?: boolean; now?: string; onDisk?: string; unreadable?: boolean; photos?: readonly object[]; opened?: readonly object[] }, outcome) => {
    const disk = setup.onDisk ?? 'clay.jpg';
    const { directory, files } = folder({ [disk]: setup.now ?? MINE });
    // A disk that takes `clay.jpg` and `CLAY.JPG` for one file, and calls it what it was asked for.
    const open = directory.getFileHandle.bind(directory);
    directory.getFileHandle = async (name, options) => {
      const handle = await open(exportNameKey(name) === exportNameKey(disk) ? disk : name, options);
      return { ...handle, name, ...(setup.unreadable && exportNameKey(name) === 'clay.jpg' ? { getFile: async () => { throw new DOMException('No', 'NotReadableError'); } } : {}) } as never;
    };
    const known = evidence(setup.photos, setup.opened);
    if (setup.ours) {
      const { sha256Text } = await import('@/lib/automation/core/digest');
      await known.receipts(directory).record('clay.jpg', 'clay.jpg', await sha256Text(MINE));
    }
    const found = await findUnknownFiles(directory, ['clay.jpg', 'not-there.jpg'], known);
    expect([[...found.unknown.keys()], found.staying]).toEqual({ replaced: [[], []], 'may agree': [['clay.jpg'], []], stays: [[], ['clay.jpg']] }[outcome]);

    const stayed: string[] = [];
    const run = async (text: string, agreed?: ReadonlyMap<string, string>) => (await createFolderDelivery(directory, {
      conflictPolicy: 'replace', evidence: known, onFileStayed: path => stayed.push(path), ...(agreed ? { agreed } : {}),
    })).write(photo(text), 'clay.jpg', () => true);
    await run('new');
    if (outcome === 'replaced') { expect([...files]).toEqual([[disk, 'new']]); expect(stayed).toEqual([]); return; }
    // It stayed; the next export takes the place of the one beside it instead of adding a third.
    await run('newer');
    expect([...files]).toEqual([[disk, setup.now ?? MINE], ['clay (2).jpg', 'newer']]);
    expect(stayed).toEqual(['clay.jpg', 'clay.jpg']);
    // The person's yes counts only for the file they saw, and never for an original.
    const { sha256Text } = await import('@/lib/automation/core/digest');
    await run('agreed to another', new Map([['clay.jpg', await sha256Text('seen before')]]));
    expect(files.get(disk)).toBe(setup.now ?? MINE);
    await run('agreed', new Map([['clay.jpg', await sha256Text(setup.now ?? MINE)]]));
    expect(files.get(disk)).toBe(outcome === 'may agree' ? 'agreed' : setup.now ?? MINE);
  });

  it('refuses a name that is not one file name, with plain copy', async () => {
    const { directory, files } = folder({});
    const writer = await createFolderDelivery(directory, {});
    await expect(writer.write(photo('x'), '../escape.jpg', () => true))
      .rejects.toThrow(COPY.folderInvalidName('../escape.jpg'));
    expect(files.size).toBe(0);
  });

  it('under skip, leaves an existing manifest untouched during finish() without failing the export', async () => {
    const { directory, files } = folder({ 'export-list.csv': 'existing-csv' });
    const writer = await createFolderDelivery(directory, {
      conflictPolicy: 'skip',
      buildManifest: () => new File(['fresh-csv'], 'export-list.csv', { type: 'text/csv' }),
    });
    expect(await writer.write(photo('fresh'), 'fresh.jpg', () => true)).toBe(true);
    expect(await writer.finish!(() => true)).toBe(true);
    expect([...files]).toEqual([['export-list.csv', 'existing-csv'], ['fresh.jpg', 'fresh']]);
  });

  it('applies skip, replace, and keep-both independently inside each subfolder template directory', async () => {
    // skip: SKU-1/photo.jpg is skipped with subfolder path in copy, SKU-2/photo.jpg writes cleanly.
    const skipDir = folder({}, { 'SKU-1': { 'photo.jpg': 'old-1' }, 'SKU-2': {} });
    const skipWriter = await createFolderDelivery(skipDir.directory, { conflictPolicy: 'skip' });
    await expect(skipWriter.write(photo('new-1'), 'SKU-1/photo.jpg', () => true))
      .rejects.toThrow(COPY.skippedExisting('SKU-1/photo.jpg'));
    expect(await skipWriter.write(photo('new-2'), 'SKU-2/photo.jpg', () => true)).toBe(true);
    expect(skipDir.dirs.get('SKU-1')!.files.get('photo.jpg')).toBe('old-1');
    expect(skipDir.dirs.get('SKU-2')!.files.get('photo.jpg')).toBe('new-2');

    // replace: overwrites only SKU-1/photo.jpg and creates SKU-2/photo.jpg.
    const replaceDir = folder({}, { 'SKU-1': { 'keep.txt': 'stay' } });
    const known = evidence();
    const own = await createFolderDelivery(replaceDir.directory, { conflictPolicy: 'keep-both', evidence: known });
    expect(await own.write(photo('old-1'), 'SKU-1/photo.jpg', () => true)).toBe(true);
    const replaceWriter = await createFolderDelivery(replaceDir.directory, { conflictPolicy: 'replace', evidence: known });
    expect(await replaceWriter.write(photo('new-1'), 'SKU-1/photo.jpg', () => true)).toBe(true);
    expect(await replaceWriter.write(photo('new-2'), 'SKU-2/photo.jpg', () => true)).toBe(true);
    expect([...replaceDir.dirs.get('SKU-1')!.files]).toEqual([['keep.txt', 'stay'], ['photo.jpg', 'new-1']]);
    expect(replaceDir.dirs.get('SKU-2')!.files.get('photo.jpg')).toBe('new-2');

    // keep-both: numbers inside SKU-1 without affecting SKU-2.
    const keepDir = folder({}, { 'SKU-1': { 'photo.jpg': 'old-1' } });
    const keepWriter = await createFolderDelivery(keepDir.directory, { conflictPolicy: 'keep-both' });
    expect(await keepWriter.write(photo('new-1'), 'SKU-1/photo.jpg', () => true)).toBe(true);
    expect(await keepWriter.write(photo('new-2'), 'SKU-2/photo.jpg', () => true)).toBe(true);
    expect([...keepDir.dirs.get('SKU-1')!.files]).toEqual([['photo.jpg', 'old-1'], ['photo (2).jpg', 'new-1']]);
    expect([...keepDir.dirs.get('SKU-2')!.files]).toEqual([['photo.jpg', 'new-2']]);
  });

  it('names earlier app-exported files left behind after a Replace-it export without deleting them', async () => {
    const { directory, files } = folder({ 'notes.txt': 'user-file' });
    const known = evidence();
    const first = await createFolderDelivery(directory, { conflictPolicy: 'replace', evidence: known });
    expect(await first.write(photo('v1-a'), 'SH-1001.jpg', () => true)).toBe(true);
    expect(await first.write(photo('v1-b'), 'SH-1024.jpg', () => true)).toBe(true);
    expect(await first.write(photo('v1-c'), 'SH-1094.jpg', () => true)).toBe(true);

    // Second export writes only SH-1001.jpg; SH-1024 and SH-1094 stay in the folder.
    const second = await createFolderDelivery(directory, { conflictPolicy: 'replace', evidence: known });
    expect(await second.write(photo('v2-a'), 'SH-1001.jpg', () => true)).toBe(true);

    const leftover = await findEarlierExportFilesNotWritten(directory, ['SH-1001.jpg'], known);
    expect(leftover).toEqual(['SH-1024.jpg', 'SH-1094.jpg']);
    expect(COPY.earlierExportFiles(leftover)).toContain('2 files from an earlier export are still in the folder');
    // Never deleted: all files remain in the folder.
    expect([...files.keys()].sort()).toEqual(['SH-1001.jpg', 'SH-1024.jpg', 'SH-1094.jpg', 'notes.txt']);
  });
});
