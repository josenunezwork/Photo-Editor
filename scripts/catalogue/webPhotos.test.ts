import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { photoFolder, readListedPhoto, withFolderRun } from './folderPhotoFiles';
import { hash } from './identity';
import { firstSameFile } from './nameOnDisk';
import { publishNewFile, writeWholePhoto } from './publishNewFile';
import { readWanted, webNames } from './webPhotos';

it('gives names that work in a web address, and never one twice', () => {
  expect([...webNames(['Becher Größe 1.jpg', 'becher-grosse_1.png', 'IMG_2041.JPG', '猫.png'], 'web').values()]).toEqual(['becher-grosse-1.jpg', 'becher-grosse-1-2.jpg', 'img-2041.jpg', 'photo.jpg']);
  expect([...webNames(['0004-Mug a.jpg-result.png', 'Bag.PNG', 'bag.jpg'], 'keep').values()]).toEqual(['Mug a.jpg', 'Bag.jpg', 'bag-2.jpg']);
});

it('says what is wrong with the options', () => {
  expect(() => readWanted(['--in', 'a', '--out', 'b', '--max-kb', '0'])).toThrow('--max-kb needs a whole number');
  expect(() => readWanted(['--in', 'a', '--quality', '3'])).toThrow('--quality is no option');
  expect(() => readWanted(['--in', 'a'])).toThrow('Give --in and --out');
  expect(readWanted(['--in', 'a', '--out', 'b', '--max-kb', '150'])).toMatchObject({ maxBytes: 150_000, names: 'keep' });
});

it('goes on when a photo leaves the folder, and leaves no cut-off file when the disk is full', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'photo-files-')), path = join(folder, 'mug.jpg');
  try {
    expect(await readListedPhoto(path)).toBeNull();
    // Bytes that fail halfway stand in for a full disk.
    const full = (function* () { yield new Uint8Array(9); throw new Error('ENOSPC'); })() as unknown as Uint8Array;
    await expect(writeWholePhoto(path, full)).rejects.toThrow('ENOSPC');
    expect(await readdir(folder)).toEqual([]);
    await writeWholePhoto(path, new Uint8Array(3));
    await expect(writeWholePhoto(path, new Uint8Array(5))).rejects.toThrow('EEXIST');
    expect((await readFile(path)).length).toBe(3);
  } finally { await rm(folder, { recursive: true, force: true }); }
});

it('knows which names are one file on a Mac, and never replaces a file that is there', async () => {
  expect(firstSameFile(['a.png', '\u03bf\u03c3.png', 'b.png', '\u03bf\u03c2.png'])).toEqual([1, 3]);
  // The disk keeps a Turkish \u0131 apart from i.
  expect(firstSameFile(['k\u0131l.png', 'kil.png', 'kul.png'])).toBeNull();
  const folder = await mkdtemp(join(tmpdir(), 'publish-')), at = (name: string) => join(folder, name);
  try {
    await writeFile(at('one'), 'first'); await writeFile(at('two'), 'second');
    await publishNewFile(at('one'), at('a.png'));
    await expect(publishNewFile(at('two'), at('a.png'))).rejects.toThrow('was not replaced');
    expect(await readFile(at('a.png'), 'utf8')).toBe('first');
  } finally { await rm(folder, { recursive: true, force: true }); }
});

it('goes on after a stop as if there had been none, with only the pictures in --out', async () => {
  const root = await mkdtemp(join(tmpdir(), 'photo-run-')), photos = join(root, 'in');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    await mkdir(photos);
    const put = (name: string, text: string) => writeFile(join(photos, name), text);
    const input = await photoFolder(photos);
    /** Stands in for a command: every picture is its photo in capitals, and `x` makes none. Like photos:web, a name can pass on. */
    const run = async (out: string, dieAt?: string, continuing = {}, size = 1, spelling: 'keep' | 'web' = 'web') => {
      const worked: string[] = [];
      await withFolderRun({ tool: 'test', input, out: join(root, out), settings: { '--size': size }, continuing }, async (go) => {
        const names = (await readdir(input)).sort(), files = webNames(names, spelling);
        for (const name of names) {
          const bytes = (await readListedPhoto(join(input, name)))!, file = files.get(name)!;
          const { reused } = await go.make(name, hash(bytes), { size, file }, async () => {
            if (name === dieAt) throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
            worked.push(name);
            return bytes.toString() === 'x' ? { result: 'held' } : { result: 'made', picture: { file, bytes: Buffer.from(bytes.toString().toUpperCase()) } };
          });
          go.answered(name, reused, null);
        }
      });
      return worked;
    };
    const pictures = async (out: string) => Object.fromEntries(await Promise.all((await readdir(join(root, out))).sort().map(async (name) => [name, await readFile(join(root, out, name), 'utf8')] as const)));
    // The two mugs are the same picture, so a name that passes from one to the other cannot be told by its bytes.
    await put('bag.jpg', 'bag'); await put('cap.jpg', 'cap'); await put('mug.jpeg', 'mug'); await put('mug.jpg', 'mug'); await put('pen.jpg', 'pen');
    await expect(run('web', 'pen.jpg')).rejects.toThrow('disk full');
    expect(await pictures('web')).toEqual({ 'bag.jpg': 'BAG', 'cap.jpg': 'CAP', 'mug.jpg': 'MUG', 'mug-2.jpg': 'MUG' });

    await rm(join(photos, 'bag.jpg')); await rm(join(photos, 'mug.jpeg')); await put('cap.jpg', 'x'); await put('box.jpg', 'box');
    expect(await run('web')).toEqual(['box.jpg', 'cap.jpg', 'mug.jpg', 'pen.jpg']);
    expect(await run('web')).toEqual([]);
    await run('clean');
    expect(await pictures('web')).toEqual({ 'box.jpg': 'BOX', 'mug.jpg': 'MUG', 'pen.jpg': 'PEN' });
    expect(await pictures('web')).toEqual(await pictures('clean'));
    // Nothing that was there is deleted.
    expect((await pictures('web-run/replaced'))['bag.jpg']).toBe('BAG');

    // A picture the person changed or took away is made again, and theirs is kept.
    await writeFile(join(root, 'web/pen.jpg'), 'mine'); await rm(join(root, 'web/box.jpg'));
    expect(await run('web')).toEqual(['box.jpg', 'pen.jpg']);
    expect((await pictures('web-run/replaced'))['pen.jpg']).toBe('mine');

    await expect(run('web', undefined, {}, 2)).rejects.toThrow('--size was 1, now 2');
    expect(await run('web', undefined, { resume: true }, 2)).toHaveLength(4);
    // Renamed in capitals only: a Mac's disk takes both names for one file, and the picture must not leave with the old one.
    await run('kept', undefined, {}, 1, 'keep');
    await rename(join(photos, 'pen.jpg'), join(photos, 'Pen.jpg'));
    for (let again = 0; again < 2; again += 1) {
      await run('kept', undefined, {}, 1, 'keep');
      expect(await pictures('kept')).toEqual({ 'Pen.jpg': 'PEN', 'box.jpg': 'BOX', 'mug.jpg': 'MUG' });
    }

    await mkdir(join(root, 'own')); await writeFile(join(root, 'own/letter.txt'), 'mine');
    await expect(run('own')).rejects.toThrow('is not empty');
  } finally { vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }); }
});
