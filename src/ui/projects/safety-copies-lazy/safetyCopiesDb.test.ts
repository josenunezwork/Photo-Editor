import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, expect, it, vi } from 'vitest';

const row = (projectId: string, more: object = {}) => ({
  projectId, copyId: `${projectId}_here`, writeId: 'w1', stamp: 's', uncopied: [], photos: { a: { file: 'a.jpg', bytes: 3, key: 'k', entry: 'originals/a.jpg' } }, ...more,
});
const folder = { pick: 'one', handle: { kind: 'directory', name: 'F' }, on: true, copiedAt: null };

/** Writes past the checks, as a fault in the browser's store would leave it. */
async function put(store: 'folder' | 'projects', value: unknown, key?: string): Promise<void> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('gimpshop-safety-copies');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error!);
  });
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error!);
  });
  db.close();
}

let db: typeof import('./safetyCopiesDb');
beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.resetModules();
  db = await import('./safetyCopiesDb');
  await db.saveRememberedFolder(folder as never);
  await db.saveCopiedProject(row('whole') as never, 'one');
});

it('sets damaged entries aside and still knows the others', async () => {
  await put('projects', { projectId: 'empty' });
  await put('projects', row('photo', { photos: { a: { file: 'a.jpg' } } }));
  await put('projects', row('list', { uncopied: null }));
  const { known, damaged } = await db.loadCopyRecords();
  expect(known).toEqual([row('whole')]);
  expect([...damaged].sort()).toEqual(['empty', 'list', 'photo']);
});

it('reads the entries one by one when the browser cannot read them all together', async () => {
  await db.saveCopiedProject(row('unread') as never, 'one');
  const probe = (await new Promise<IDBDatabase>(resolve => { const request = indexedDB.open('gimpshop-safety-copies'); request.onsuccess = () => resolve(request.result); }));
  const proto = Object.getPrototypeOf(probe.transaction('projects').objectStore('projects')) as IDBObjectStore;
  probe.close();
  const { get } = proto;
  const all = vi.spyOn(proto, 'getAll').mockImplementation(() => { throw new DOMException('Failed to read large IndexedDB value', 'DataError'); });
  const single = vi.spyOn(proto, 'get').mockImplementation(function (this: IDBObjectStore, key) {
    if (key === 'unread') throw new DOMException('Failed to read large IndexedDB value', 'DataError');
    return get.call(this, key);
  });
  try {
    const { known, damaged } = await db.loadCopyRecords();
    expect(known).toEqual([row('whole')]);
    expect([...damaged]).toEqual(['unread']);
  } finally { all.mockRestore(); single.mockRestore(); }
});

it('tells a damaged folder from none, and goes on without damaged side notes', async () => {
  expect(await db.loadRememberedFolder()).toEqual(folder);
  await put('folder', { pick: 'one', on: true }, 'folder');
  expect(await db.loadRememberedFolder()).toBe('damaged');
  await put('folder', 7, 'seen');
  await put('folder', {}, 'device');
  expect(await db.loadSeenFiles()).toEqual(new Map());
  expect(await db.loadDeviceId()).toMatch(/^[\w-]{13}$/u);
});

it('knows after a crash which projects were only begun from a copy, also with a damaged note', async () => {
  const [half, other] = [{ copyId: 'copy', photos: { a: ['here-a', 'f.gates'] as const } }, { copyId: 'another-copy', photos: {} }];
  await db.rememberStarted('half', half);
  await db.rememberStarted('other', other);
  vi.resetModules();
  db = await import('./safetyCopiesDb');
  expect(await db.loadStarted()).toEqual({ half, other });
  await db.forgetStarted('half');
  expect(await db.loadStarted()).toEqual({ other });
  await put('folder', 7, 'started');
  expect(await db.loadStarted()).toEqual({});
});
