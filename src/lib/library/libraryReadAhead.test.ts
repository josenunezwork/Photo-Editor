// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, expect, it, vi } from 'vitest';
import { LIBRARY_DB_VERSION } from './libraryDb';

/**
 * A year of projects takes 87 ms to fetch from the disk and 11 ms once the browser has it (measured on 29 December
 * 2026), so `public/theme.js` has it fetched while the app loads. It unpacks and keeps nothing. An older Library is about
 * to be upgraded, and an open connection would be in the way of that: it is left alone.
 *
 * The read-ahead, run on a device whose Library has this version (none: no Library yet). */
async function readAhead(version?: number) {
  const factory = new IDBFactory();
  if (version) await new Promise<void>(done => {
    const request = factory.open('gimpshop-library', version);
    request.onupgradeneeded = () => { request.result.createObjectStore('projects', { keyPath: 'id' }); };
    request.onsuccess = () => { request.result.close(); done(); };
  });
  const open = vi.spyOn(factory, 'open');
  vi.stubGlobal('indexedDB', factory);
  new Function(readFileSync(resolve(import.meta.dirname, '../../../public/theme.js'), 'utf8'))();
  await new Promise(done => setTimeout(done, 20));
  return { factory, opened: open.mock.calls.length };
}
afterEach(() => vi.unstubAllGlobals());

it('reads ahead for the version the app opens, and leaves nothing open', async () => {
  const { factory, opened } = await readAhead(LIBRARY_DB_VERSION);
  expect(opened).toBe(1);
  await new Promise<void>((done, failed) => {
    const request = factory.deleteDatabase('gimpshop-library');
    request.onsuccess = () => done();
    request.onblocked = () => failed(new Error('Still open.'));
  });
});

it('stays out of the way of an upgrade, and makes no Library where there is none', async () => {
  expect((await readAhead(LIBRARY_DB_VERSION - 1)).opened).toBe(0);
  const { factory, opened } = await readAhead();
  expect(opened).toBe(0);
  expect(await factory.databases()).toEqual([]);
});
