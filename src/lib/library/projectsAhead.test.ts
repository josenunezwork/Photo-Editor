// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, expect, it, vi } from 'vitest';
import { PROJECTS_AHEAD_DB_VERSION, projectValues, takeProjectsAhead } from './projectsAhead';

const result = <T>(request: IDBRequest<T>) => new Promise<T>((done, failed) => {
  request.onsuccess = () => done(request.result);
  request.onerror = () => failed(new Error('Request failed.'));
});
const row = (id: string, storageRevision?: string, name = id) => ({ id, name, ...(storageRevision ? { storageRevision } : {}) });

/** A device whose Library has this version (none: no Library yet), and the page's first script run on it. */
async function start(version?: number, rows: readonly object[] = []) {
  const factory = new IDBFactory();
  const open = async () => {
    const request = factory.open('gimpshop-library', version);
    request.onupgradeneeded = () => {
      const projects = request.result.createObjectStore('projects', { keyPath: 'id' });
      projects.createIndex('byStorageRevision', ['id', 'storageRevision']);
      for (const value of rows) projects.put(value);
    };
    return result(request);
  };
  if (version) (await open()).close();
  vi.stubGlobal('indexedDB', factory);
  new Function(readFileSync(resolve(import.meta.dirname, '../../../public/theme.js'), 'utf8'))();
  const ahead = await takeProjectsAhead();
  return { factory, open, ahead };
}
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('hands the projects over once and leaves nothing open', async () => {
  const { factory, ahead } = await start(PROJECTS_AHEAD_DB_VERSION, [row('a', '1'), row('b', '1')]);
  expect(ahead).toEqual([row('a', '1'), row('b', '1')]);
  expect(await takeProjectsAhead()).toBeNull();
  await new Promise<void>((done, failed) => {
    const request = factory.deleteDatabase('gimpshop-library');
    request.onsuccess = () => done();
    request.onblocked = () => failed(new Error('Still open.'));
  });
});

it('reads again whatever another window wrote, added or deleted in between', async () => {
  const { open, ahead } = await start(PROJECTS_AHEAD_DB_VERSION, [row('a', '1'), row('b', '1'), row('c', '1'), row('mark')]);
  const db = await open();
  const other = db.transaction('projects', 'readwrite').objectStore('projects');
  other.put(row('b', '2', 'renamed'));
  other.delete('c');
  other.put(row('mark', undefined, 'moved on'));
  await result(other.put(row('d', '1')));
  const store = db.transaction('projects').objectStore('projects');
  const read = vi.spyOn(store, 'get');
  const values = await projectValues(store, 'byStorageRevision', ahead);
  expect(values).toEqual([row('a', '1'), row('b', '2', 'renamed'), row('d', '1'), row('mark', undefined, 'moved on')]);
  expect(values[0]).toBe(ahead![0]);
  expect(read.mock.calls.map(([key]) => key)).toEqual(['b', 'd', 'mark']);
  db.close();
});

it('reads every row in the app when one could not be read ahead', async () => {
  const get = IDBObjectStore.prototype.get;
  const broken = vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementation(function (this: IDBObjectStore, key) {
    if (key === 'b') throw new Error('Unreadable.');
    return get.call(this, key);
  });
  const { open, ahead } = await start(PROJECTS_AHEAD_DB_VERSION, [row('a', '1'), row('b', '1')]);
  expect(ahead).not.toContainEqual(row('b', '1'));
  broken.mockRestore();
  const db = await open();
  expect(await projectValues(db.transaction('projects').objectStore('projects'), 'byStorageRevision', ahead)).toEqual([row('a', '1'), row('b', '1')]);
  db.close();
});

it('stays out of the way of an upgrade', async () => {
  const { factory, ahead } = await start(PROJECTS_AHEAD_DB_VERSION - 1, [row('a', '1')]);
  expect(ahead).toBeNull();
  await new Promise<void>((done, failed) => {
    const request = factory.open('gimpshop-library', PROJECTS_AHEAD_DB_VERSION);
    request.onsuccess = () => { request.result.close(); done(); };
    request.onblocked = () => failed(new Error('Still open.'));
  });
});

it('makes no Library where there is none, and minds no browser without a database', async () => {
  const { factory, ahead } = await start();
  expect(ahead).toBeNull();
  expect(await factory.databases()).toEqual([]);
  vi.stubGlobal('indexedDB', undefined);
  new Function(readFileSync(resolve(import.meta.dirname, '../../../public/theme.js'), 'utf8'))();
  expect(await takeProjectsAhead()).toBeNull();
});
