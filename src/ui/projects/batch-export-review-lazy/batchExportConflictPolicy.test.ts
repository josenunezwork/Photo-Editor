import { describe, expect, it } from 'vitest';

import { createFolderDelivery } from './batchExportDelivery';
import { BATCH_EXPORT_REVIEW_COPY as COPY } from './batchExportReviewCopy';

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

  it('replaces only the exact planned name', async () => {
    const { directory, files } = folder({ 'photo.jpg': 'old', 'photo (2).jpg': 'keep' });
    const writer = await createFolderDelivery(directory, { conflictPolicy: 'replace' });
    expect(await writer.write(photo('new'), 'photo.jpg', () => true)).toBe(true);
    expect([...files]).toEqual([['photo.jpg', 'new'], ['photo (2).jpg', 'keep']]);
  });

  it('never replaces an original the project is linked to, by either kind of link', async () => {
    const { directory, files } = folder({ 'clay.jpg': 'original', 'SOFA.jpg': 'original too', 'old.jpg': 'old export' });
    const handle = {
      kind: 'file', name: 'clay.jpg', isSameEntry: async (other: { name?: string }) => other.name === 'clay.jpg',
      queryPermission: async () => 'prompt',
    };
    const elsewhere = {
      kind: 'file', name: 'old.jpg', isSameEntry: async () => false, queryPermission: async () => 'granted',
      getFile: async () => new File(['another folder'], 'old.jpg'),
    };
    const sofa = {
      kind: 'file', name: 'sofa.jpg', isSameEntry: async () => false, queryPermission: async () => 'granted',
      getFile: async () => new File(['original too'], 'sofa.jpg'),
    };
    const writer = await createFolderDelivery(directory, {
      conflictPolicy: 'replace',
      linkedPhotos: [{ source: { kind: 'handle', handle } }, { source: { kind: 'snapshot' }, originalHandle: sofa },
        { source: { kind: 'handle', handle: elsewhere } }] as never,
    });
    for (const name of ['clay.jpg', 'SOFA.jpg']) {
      await expect(writer.write(photo('small copy'), name, () => true)).rejects.toThrow(COPY.replacesOriginal(name));
    }
    expect(await writer.write(photo('new export'), 'old.jpg', () => true)).toBe(true);
    expect([...files]).toEqual([['clay.jpg', 'original'], ['SOFA.jpg', 'original too'], ['old.jpg', 'new export']]);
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
    const replaceDir = folder({}, { 'SKU-1': { 'photo.jpg': 'old-1', 'keep.txt': 'stay' } });
    const replaceWriter = await createFolderDelivery(replaceDir.directory, { conflictPolicy: 'replace' });
    expect(await replaceWriter.write(photo('new-1'), 'SKU-1/photo.jpg', () => true)).toBe(true);
    expect(await replaceWriter.write(photo('new-2'), 'SKU-2/photo.jpg', () => true)).toBe(true);
    expect([...replaceDir.dirs.get('SKU-1')!.files]).toEqual([['photo.jpg', 'new-1'], ['keep.txt', 'stay']]);
    expect(replaceDir.dirs.get('SKU-2')!.files.get('photo.jpg')).toBe('new-2');

    // keep-both: numbers inside SKU-1 without affecting SKU-2.
    const keepDir = folder({}, { 'SKU-1': { 'photo.jpg': 'old-1' } });
    const keepWriter = await createFolderDelivery(keepDir.directory, { conflictPolicy: 'keep-both' });
    expect(await keepWriter.write(photo('new-1'), 'SKU-1/photo.jpg', () => true)).toBe(true);
    expect(await keepWriter.write(photo('new-2'), 'SKU-2/photo.jpg', () => true)).toBe(true);
    expect([...keepDir.dirs.get('SKU-1')!.files]).toEqual([['photo.jpg', 'old-1'], ['photo (2).jpg', 'new-1']]);
    expect([...keepDir.dirs.get('SKU-2')!.files]).toEqual([['photo.jpg', 'new-2']]);
  });
});
