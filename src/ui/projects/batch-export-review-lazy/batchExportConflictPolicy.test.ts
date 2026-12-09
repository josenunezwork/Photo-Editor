import { describe, expect, it } from 'vitest';

import { createFolderDelivery } from './batchExportDelivery';
import { BATCH_EXPORT_REVIEW_COPY as COPY } from './batchExportReviewCopy';

function folder(initial: Record<string, string>) {
  const files = new Map(Object.entries(initial));
  const directory = {
    async *keys() { yield* files.keys(); },
    async getFileHandle(name: string, options?: FileSystemGetFileOptions) {
      if (!files.has(name) && !options?.create) throw new DOMException('Missing', 'NotFoundError');
      if (!files.has(name)) files.set(name, '');
      return {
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
  return { directory, files };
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

  it('refuses a name that is not one file name, with plain copy', async () => {
    const { directory, files } = folder({});
    const writer = await createFolderDelivery(directory, {});
    await expect(writer.write(photo('x'), '../escape.jpg', () => true))
      .rejects.toThrow(COPY.folderInvalidName('../escape.jpg'));
    expect(files.size).toBe(0);
  });
});
