import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { discoverPhotos, globMatches, readPhotoList, withLibrary } from './library';
it('skips empty or missing libraries without starting the browser or producing output', async () => {
  const root = await mkdtemp(join(tmpdir(), 'photo-judge-test-'));
  try {
    const run = vi.fn(), log = vi.fn();
    expect(await withLibrary(root, '**/*', undefined, run, log)).toBeNull();
    expect(await withLibrary(join(root, 'missing'), '**/*', undefined, run, log)).toBeNull();
    expect(run).not.toHaveBeenCalled(); expect(log).toHaveBeenCalledWith(expect.stringContaining('skipped'));
    await mkdir(join(root, 'shop')); await writeFile(join(root, 'shop', 'one.webp'), 'fixture');
    await writeFile(join(root, 'manifest.jsonl'), '{}');
    expect(await discoverPhotos(root)).toEqual([join(root, 'shop', 'one.webp')]);
    await withLibrary(root, '**/*.webp', 1, run, log); expect(run).toHaveBeenCalledOnce();
  } finally { await rm(root, { recursive: true, force: true }); }
});
it('matches nested globs and escapes regex punctuation', () => {
  expect(globMatches('a.jpg', '**/*.jpg')).toBe(true);
  expect(globMatches('shop/a.webp', '{shop/a.webp,other/b.jpg}')).toBe(true);
  expect(globMatches('shop/c.webp', '{shop/a.webp,other/b.jpg}')).toBe(false);
  expect(globMatches('shop/a.webp', 'shop/*.webp')).toBe(true);
  expect(globMatches('other/a.webp', 'shop/*.webp')).toBe(false);
  expect(globMatches('shop/aXwebp', 'shop/*.webp')).toBe(false);
});
it('reports unsupported AVIF once instead of attempting every Ask request', async () => {
  const root = await mkdtemp(join(tmpdir(), 'photo-judge-format-'));
  try {
    const warn = vi.fn();
    await writeFile(join(root, 'unsupported.avif'), 'fixture');
    await writeFile(join(root, 'supported.JPG'), 'fixture');
    expect(await discoverPhotos(root, '**/*', warn)).toEqual([join(root, 'supported.JPG')]);
    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('unsupported.avif'));
    warn.mockClear();
    expect(await discoverPhotos(root, '*.JPG', warn)).toEqual([join(root, 'supported.JPG')]);
    expect(warn).not.toHaveBeenCalled();
  } finally { await rm(root, { recursive: true, force: true }); }
});
it('loads an ordered relative photo list, rejects path traversal, and skips missing libraries', async () => {
  const root = await mkdtemp(join(tmpdir(), 'photo-judge-list-'));
  try {
    await mkdir(join(root, 'lib', 'open', 'night'), { recursive: true });
    await mkdir(join(root, 'lib', 'stores', 'shop'), { recursive: true });
    await writeFile(join(root, 'lib', 'stores', 'shop', 'b.png'), 'fixture');
    await writeFile(join(root, 'lib', 'open', 'night', 'a.jpg'), 'fixture');
    const listFile = join(root, 'subset.txt');
    await writeFile(listFile, '# comment\nstores/shop/b.png\n\nopen/night/a.jpg\nstores/shop/b.png\n');
    expect(await readPhotoList(join(root, 'lib'), listFile)).toEqual([
      join(root, 'lib', 'stores', 'shop', 'b.png'),
      join(root, 'lib', 'open', 'night', 'a.jpg'),
    ]);
    expect(await readPhotoList(join(root, 'absent-lib'), listFile)).toEqual([]);
    const run = vi.fn(async (files: string[]) => files.length);
    expect(await withLibrary(join(root, 'lib'), '**/*', 1, run, vi.fn(), listFile)).toBe(1);
    expect(run).toHaveBeenCalledWith([join(root, 'lib', 'stores', 'shop', 'b.png')]);
    const escapeList = join(root, 'escape.txt');
    await writeFile(escapeList, '../outside.jpg\n');
    await expect(readPhotoList(join(root, 'lib'), escapeList)).rejects.toThrow(/inside the library root/);
    const missingList = join(root, 'missing.txt');
    await writeFile(missingList, 'open/night/nope.jpg\n');
    await expect(readPhotoList(join(root, 'lib'), missingList)).rejects.toThrow(/Listed photo not found/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

