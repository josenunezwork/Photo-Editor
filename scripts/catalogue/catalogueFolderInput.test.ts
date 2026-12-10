import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { folderOf, scanCatalogueFolder } from './catalogueFolderInput';

const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

async function tree(files: readonly string[]) {
  await mkdir('.tmp', { recursive: true });
  const root = resolve(await mkdtemp('.tmp/folder-input-test-')); roots.push(root);
  for (const file of files) {
    await mkdir(join(root, folderOf(file)), { recursive: true });
    if (!file.endsWith('/')) await writeFile(join(root, file), file);
  }
  return root;
}

describe('catalogue folder scan', () => {
  it('admits each extension the batch CLI decodes, in any case, and lists every other photo format as skipped', async () => {
    const root = await tree(['a.png', 'b.PNG', 'c.jpg', 'd.JPEG', 'e.jpe', 'f.webp', 'g.WEBP',
      'h.heic', 'i.HEIF', 'j.avif', 'k.tif', 'l.tiff', 'm.gif', 'n.bmp', 'o.psd', 'z-notes.txt', '.DS_Store']);
    const scan = await scanCatalogueFolder(root);
    expect(scan.images).toEqual(['a.png', 'b.PNG', 'c.jpg', 'd.JPEG', 'e.jpe', 'f.webp', 'g.WEBP', 'h.heic', 'i.HEIF']);
    expect(scan.skipped).toEqual([
      ...['j.avif', 'k.tif', 'l.tiff', 'm.gif', 'n.bmp', 'o.psd'].map(source => ({ source, reason: 'unsupported-format', photo: true })),
      { source: 'z-notes.txt', reason: 'not-an-image', photo: false },
    ]);
  });

  it('reads subfolders only when recursive, naming entries by relative path', async () => {
    const root = await tree(['a.jpg', 'sub/b.webp', 'sub/deep/c.png', 'sub/deep/d.avif', 'sub/deep/g.heic', 'only-avif/e.avif', 'empty/', '.hidden/f.jpg']);
    expect(await scanCatalogueFolder(root)).toEqual({
      images: ['a.jpg'],
      skipped: [{ source: 'empty/', reason: 'subfolder-not-read', photo: true }, { source: 'only-avif/', reason: 'subfolder-not-read', photo: true },
        { source: 'sub/', reason: 'subfolder-not-read', photo: true }],
    });
    expect(await scanCatalogueFolder(root, { recursive: true })).toEqual({
      images: ['a.jpg', 'sub/b.webp', 'sub/deep/c.png', 'sub/deep/g.heic'],
      skipped: [{ source: 'only-avif/e.avif', reason: 'unsupported-format', photo: true }, { source: 'sub/deep/d.avif', reason: 'unsupported-format', photo: true }],
    });
  });

  it('refuses held-out names, nested fixture banks and linked originals while walking', async () => {
    await expect(scanCatalogueFolder(await tree(['a.jpg', 'sub/heldout/b.jpg']), { recursive: true })).rejects.toThrow(/held-out/u);
    await expect(scanCatalogueFolder(await tree(['a.jpg', 'sub/fixtures/b.jpg']), { recursive: true })).rejects.toThrow(/fixture/u);
    const linked = await tree(['a.jpg']);
    await symlink(join(linked, 'a.jpg'), join(linked, 'b.jpg'));
    await expect(scanCatalogueFolder(linked)).rejects.toThrow(/regular files/u);
  });

  it('folderOf gives the folder part of a relative path', () => {
    expect([folderOf('a.jpg'), folderOf('sub/a.jpg'), folderOf('sub/deep/a.jpg')]).toEqual(['', 'sub', 'sub/deep']);
  });
});
