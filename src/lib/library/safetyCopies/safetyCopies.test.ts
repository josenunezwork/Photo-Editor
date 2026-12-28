import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { copyProject, type CopiedProject } from './copyProject';
import { openSafetyCopyFolder, readSafetyCopy, readStoredPhoto, safetyCopyIds, type SafetyCopyFolder } from './safetyCopyFolder';

/** A folder on disk: a write shows only once it is closed, as the browser does it. `room` is the space left. */
class Disk {
  readonly files = new Map<string, Uint8Array>();
  room = Infinity;
  private readonly folders = new Set<string>(['']);
  directory(path = ''): FileSystemDirectoryHandle {
    const { files } = this;
    const at = (name: string) => `${path}/${name}`;
    const missing = () => new DOMException('Not found.', 'NotFoundError');
    const file = (name: string) => ({
      kind: 'file', name,
      getFile: async () => { const bytes = this.files.get(at(name)); if (!bytes) throw missing(); return new File([bytes as Uint8Array<ArrayBuffer>], name); },
      createWritable: async () => {
        let next = new Uint8Array();
        return {
          write: async (bytes: Uint8Array<ArrayBuffer>) => { if (bytes.length > this.room) throw new DOMException('Full.', 'QuotaExceededError'); next = bytes; },
          close: async () => { this.files.set(at(name), next); },
          abort: async () => undefined,
        };
      },
    });
    return {
      kind: 'directory', name: path,
      keys: async function* () {
        for (const name of [...files.keys()]) if (name.startsWith(`${path}/`) && !name.slice(path.length + 1).includes('/')) yield name.slice(path.length + 1);
      },
      getDirectoryHandle: async (name: string, options?: { create?: boolean }) => {
        if (!this.folders.has(at(name))) { if (!options?.create) throw missing(); this.folders.add(at(name)); }
        return this.directory(at(name));
      },
      getFileHandle: async (name: string, options?: { create?: boolean }) => {
        if (!this.files.has(at(name))) { if (!options?.create) throw missing(); this.files.set(at(name), new Uint8Array()); }
        return file(name);
      },
      removeEntry: async (name: string) => { if (!this.files.delete(at(name))) throw missing(); },
    } as unknown as FileSystemDirectoryHandle;
  }
}

const photo = (id: string, tileDocumentId = `tiles-${id}`): LibraryDocumentRef => ({
  id, title: id, width: 4, height: 3, layerCount: 1, addedAt: 1, thumbnail: null, source: { kind: 'snapshot', tileDocumentId },
} as unknown as LibraryDocumentRef);
const project = (documents: LibraryDocumentRef[], updatedAt = 10): LibraryProject => ({ id: 'library-project-1', name: 'Mugs', createdAt: 1, updatedAt, documents });

describe('safety copies in a folder', () => {
  let disk: Disk;
  let folder: SafetyCopyFolder;
  let pixels: Map<string, string>;
  const read = vi.fn(async (id: string) => { const text = pixels.get(id); return text === undefined ? null : new TextEncoder().encode(text); });
  const copy = (now: LibraryProject, known: CopiedProject | null) => copyProject(folder, now, known, 'stamp', { readSnapshot: read, details: {} });
  const stored = () => [...disk.files.keys()].filter(name => name.includes('/Photos/')).length;
  const load = async (id: string) => { const found = await readSafetyCopy(folder, id); if (!found || typeof found === 'string') throw new Error(`not whole: ${String(found)}`); return found; };

  beforeEach(async () => {
    disk = new Disk();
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
    const back = await load(third.copyId);
    expect(new TextDecoder().decode((await readStoredPhoto(folder, back.photos.b!))!)).toBe('two');
  });

  it('keeps the last copy of a photo that cannot be read any more', async () => {
    const first = await copy(project([photo('a'), photo('b')]), null);
    pixels.clear();
    const second = await copy(project([photo('a', 'tiles-a2'), photo('b', 'tiles-b2')], 11), first);
    expect(second.unreadPhotos).toBe(2);
    expect((await load(second.copyId)).photos).toEqual(first.photos);
    expect(stored()).toBe(2);
  });

  it('leaves the old copy whole when the disk is full', async () => {
    const first = await copy(project([photo('a')]), null);
    disk.room = 5;
    await expect(copy(project([photo('a', 'tiles-a2')], 11), first)).rejects.toMatchObject({ name: 'QuotaExceededError' });
    expect(await load(first.copyId)).toMatchObject({ writeId: first.writeId, photos: first.photos });
    expect(await readStoredPhoto(folder, first.photos.a!)).not.toBeNull();
    // No empty file is left behind for the photo that did not fit.
    expect(stored()).toBe(1);
  });

  it('never writes over a copy that another device wrote, or a newer one it does not know', async () => {
    const mine = await copy(project([photo('a')]), null);
    const other = await copy(project([photo('a'), photo('b')], 20), mine);
    const again = await copy(project([photo('a')], 11), mine);
    expect(again.copyId).not.toBe(other.copyId);
    const forgotten = await copy(project([photo('a')], 12), null);
    expect(forgotten.copyId).not.toBe(other.copyId);
    expect((await load(other.copyId)).writeId).toBe(other.writeId);
    expect(await safetyCopyIds(folder)).toHaveLength(3);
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
});
