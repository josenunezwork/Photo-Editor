import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { copyProject, type CopiedProject } from './copyProject';
import { Disk } from './safetyCopyDisk.fixture';
import { copyIsWhole, findSafetyCopyFolder, openSafetyCopyFolder, readSafetyCopy, readStoredPhoto, safetyCopyIds, type SafetyCopyFolder, type SeenFiles } from './safetyCopyFolder';

const photo = (id: string, tileDocumentId = `tiles-${id}`): LibraryDocumentRef => ({
  id, title: id, width: 4, height: 3, layerCount: 1, addedAt: 1, thumbnail: null, source: { kind: 'snapshot', tileDocumentId },
} as unknown as LibraryDocumentRef);
const linked = (id: string, file: { text: string; date: number }): LibraryDocumentRef => ({
  ...photo(id), source: { kind: 'handle', handle: { kind: 'file', name: `${id}.jpg`, getFile: async () => new File([file.text], `${id}.jpg`, { lastModified: file.date }) } },
} as unknown as LibraryDocumentRef);
const project = (documents: LibraryDocumentRef[], updatedAt = 10): LibraryProject => ({ id: 'library-project-1', name: 'Mugs', createdAt: 1, updatedAt, documents });

describe('safety copies in a folder', () => {
  let disk: Disk;
  let folder: SafetyCopyFolder;
  let pixels: Map<string, string>;
  const read = vi.fn(async (id: string) => { const text = pixels.get(id); return text === undefined ? null : new TextEncoder().encode(text); });
  let seen: SeenFiles;
  const opens = async (file: File) => !(await file.text()).startsWith('broken');
  const copy = (now: LibraryProject, known: CopiedProject | null, deviceId = 'here', stamp = `stamp-${now.updatedAt.toString()}`) =>
    copyProject(folder, now, known, stamp, { readSnapshot: read, details: {}, deviceId, seen, opens, remember: async () => undefined });
  const inFolder = (part: string) => [...disk.files.keys()].filter(name => name.includes(part));
  const stored = () => [...disk.files.keys()].filter(name => name.includes('/Photos/')).length;
  const load = async (id: string) => { const found = await readSafetyCopy(folder, id); if (!found || typeof found === 'string') throw new Error(`not whole: ${String(found)}`); return found; };

  beforeEach(async () => {
    disk = new Disk();
    seen = new Map();
    folder = await openSafetyCopyFolder(disk.directory(), 'Read me');
    pixels = new Map([['tiles-a', 'one'], ['tiles-b', 'two'], ['tiles-same', 'one'], ['tiles-a2', 'one, edited']]);
    read.mockClear();
  });

  it('stores the same photo once, and reads an unchanged one no second time', async () => {
    const first = await copy(project([photo('a'), photo('b'), photo('same')]), null);
    expect(stored()).toBe(2);
    read.mockClear();
    const second = await copy(project([photo('a', 'tiles-a2'), photo('b'), photo('same')], 11), first);
    expect(read.mock.calls).toEqual([['tiles-a2']]);
    // The first state of `a` is also the photo `same`, so it stays.
    expect(stored()).toBe(3);
    const third = await copy(project([photo('a'), photo('b'), photo('same')], 12), second);
    // Now nothing names the edited state any more.
    expect(stored()).toBe(2);
    // Nothing changed on disk, so size and date are enough to know that the copy is whole.
    disk.reads = 0;
    expect(await copyIsWhole(folder, third, seen)).toBe(true);
    expect(disk.reads).toBe(0);
    const back = await load(third.copyId);
    expect(new TextDecoder().decode((await readStoredPhoto(folder, back.photos.b!))!)).toBe('two');
  });

  it('never puts an empty, unreadable or broken original in the place of a good copy', async () => {
    const file = { text: 'good photo', date: 1 };
    const first = await copy(project([linked('a', file)]), null);
    const [kept] = inFolder('/Photos/');
    let known: CopiedProject = first;
    for (const [text, why] of [['', 'empty'], ['broken half', 'damaged']] as const) {
      Object.assign(file, { text, date: file.date + 1 });
      const next = await copy(project([linked('a', file)], 10 + file.date), known);
      expect(next.uncopied).toMatchObject([{ id: 'a', why, copy: 'kept' }]);
      expect(next.photos.a?.file).toBe(first.photos.a?.file);
      expect(inFolder('/Photos/')).toEqual([kept]);
      known = next;
    }
    // Asked again with nothing changed, the project file is not written a second time.
    expect((await copy(project([linked('a', file)], 10 + file.date), known)).writeId).toBe(known.writeId);
    Object.assign(file, { text: 'a better photo', date: 9 });
    const mended = await copy(project([linked('a', file)], 10 + 3), known);
    expect(mended.uncopied).toEqual([]);
    expect(new TextDecoder().decode((await readStoredPhoto(folder, mended.photos.a!))!)).toBe('a better photo');
  });

  it('writes no file of another device, of another project or of an unknown writer', async () => {
    const mine = await copy(project([photo('a')]), null);
    const theirs = await copy(project([photo('a'), photo('b')], 20), null, 'there');
    expect(theirs.copyId).not.toBe(mine.copyId);
    // This device forgot its rows and comes back: it goes on in its own file, and only there.
    const forgotten = await copy(project([photo('a')], 11), null);
    expect(forgotten.copyId).toBe(mine.copyId);
    // The same browser profile on a second Mac wrote into this file.
    const twin = await copy(project([photo('b')], 12), forgotten);
    const again = await copy(project([photo('a')], 13), forgotten);
    expect(again).toMatchObject({ cameFrom: { copyId: mine.copyId, writeId: forgotten.writeId } });
    expect(again.copyId).not.toBe(twin.copyId);
    expect((await load(twin.copyId)).writeId).toBe(twin.writeId);
    expect((await load(theirs.copyId)).writeId).toBe(theirs.writeId);
    expect(await safetyCopyIds(folder)).toHaveLength(3);
  });

  it('works only in a folder with its own mark, and beside whatever the person has there', async () => {
    const own = new Disk();
    const theirs = { '/Projects/package.json': '{}', '/Photos/holiday.txt': 'mine', '/Project Copies/Read Me.txt': 'my notes', '/Project Copies 2': 'a file' };
    for (const [path, text] of Object.entries(theirs)) own.put(path, text);
    expect(await findSafetyCopyFolder(own.directory())).toBeNull();
    folder = await openSafetyCopyFolder(own.directory(), 'Read me');
    await copy(project([photo('a')]), null);
    const added = [...own.files.keys()].filter(path => !(path in theirs));
    expect(added.every(path => path.startsWith('/Project Copies 3/'))).toBe(true);
    for (const [path, text] of Object.entries(theirs)) expect(new TextDecoder().decode(own.files.get(path))).toBe(text);
    const count = own.files.size;
    await openSafetyCopyFolder(own.directory(), 'Read me');
    await openSafetyCopyFolder(await own.directory().getDirectoryHandle('Project Copies 3'), 'Read me');
    expect(own.files.size).toBe(count);
  });

  it('gives its own folder the mark again when that is cut or lost, and makes no second folder', async () => {
    await copy(project([photo('a')]), null);
    const mark = '/Project Copies/safety-copies.json';
    const whole = disk.files.get(mark)!;
    for (const harm of [() => disk.put(mark, '{"form'), () => disk.put(mark, ''), () => { disk.files.delete(mark); }]) {
      harm();
      expect(await safetyCopyIds((await findSafetyCopyFolder(disk.directory()))!)).toHaveLength(1);
      expect((await openSafetyCopyFolder(disk.directory(), 'Read me')).mended).toBe(true);
      expect(disk.files.get(mark)).toEqual(whole);
      expect((await openSafetyCopyFolder(disk.directory(), 'Read me')).mended).toBe(false);
    }
    expect([...disk.files.keys()].every(path => path.startsWith('/Project Copies/'))).toBe(true);
  });

  it('deletes nothing and adds no project file while another one cannot be read', async () => {
    const first = await copy(project([photo('a')]), null);
    disk.put('/Project Copies/Projects/other_device.json', 'x');
    disk.unreadable.add('/Project Copies/Projects/other_device.json');
    const second = await copy(project([photo('a', 'tiles-a2')], 11), first);
    expect(second.copyId).toBe(first.copyId);
    expect(second.replaced).toEqual([first.photos.a!.file]);
    expect(stored()).toBe(2);
    disk.files.delete('/Project Copies/Projects/other_device.json');
    expect((await copy(project([photo('a', 'tiles-a2')], 12), second)).replaced).toBeUndefined();
    expect(stored()).toBe(1);
  });

  it('deletes no photo while a sync service keeps a project file under another name', async () => {
    let known = await copy(project([photo('a')]), null);
    const old = known.photos.a!.file;
    const names = ['library-project-1_there 2.json', "library-project-1_there (Ann's conflicted copy).JSON", '.library-project-1_there.json.icloud'];
    for (const [index, name] of names.entries()) {
      disk.put(`/Project Copies/Projects/${name}`, 'names a photo');
      known = await copy(project([photo('a', 'tiles-a2')], 11 + index), known);
      expect(known.replaced, name).toEqual([old]);
      expect(stored(), name).toBe(2);
      disk.files.delete(`/Project Copies/Projects/${name}`);
    }
    // What the browser leaves of a write that was stopped is no project file.
    disk.put('/Project Copies/Projects/library-project-1_here.json.crswap', '');
    expect((await copy(project([photo('a', 'tiles-a2')], 20), known)).replaced).toBeUndefined();
    expect(stored()).toBe(1);
  });

  it('copies an original that another app changed, without a change of the project', async () => {
    const file = { text: 'good photo', date: 1 };
    const first = await copy(project([linked('a', file)]), null);
    Object.assign(file, { text: 'a better photo', date: 2 });
    const next = await copy(project([linked('a', file)]), first);
    expect(new TextDecoder().decode((await readStoredPhoto(folder, (await load(next.copyId)).photos.a!))!)).toBe('a better photo');
  });

  it('knows a damaged copy and a damaged photo', async () => {
    const { copyId, photos } = await copy(project([photo('a')]), null);
    const [photoFile] = [...disk.files.keys()].filter(name => name.includes('/Photos/'));
    disk.files.set(photoFile!, new TextEncoder().encode('0ne'));
    await expect(readStoredPhoto(folder, photos.a!)).rejects.toThrow('damaged');
    const [file, bytes] = [...disk.files].find(([name]) => name.includes('/Projects/'))!;
    disk.files.set(file, bytes.slice(0, -20));
    expect(await readSafetyCopy(folder, copyId)).toBe('damaged');
    disk.files.set(file, new Uint8Array());
    expect(await readSafetyCopy(folder, copyId)).toBeNull();
  });

  it('carries the edited flag in the manifest for photos with saved edits and omits it for untouched ones', async () => {
    const edited = { ...photo('a'), originalHandle: { kind: 'file', name: 'a.jpg' } as FileSystemFileHandle };
    const untouched = photo('b');
    const { copyId } = await copy(project([edited, untouched]), null);
    const back = await load(copyId);
    expect(back.manifest.documents.find(doc => doc.id === 'a')?.edited).toBe(true);
    expect(back.manifest.documents.find(doc => doc.id === 'b')?.edited).toBeUndefined();
  });
});
