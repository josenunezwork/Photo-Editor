import { IDBFactory } from 'fake-indexeddb';
import { afterEach, expect, it, vi } from 'vitest';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { ASK_PHOTO_CONVERSATIONS_KEY, askPhotoConversationKey } from './askPhotoConversations';
import { PROJECT_DELIVERY_LEDGER_KEY, captureDeliveryHeads } from './projectDeliveryLedger';
import type { LibraryDocumentRef, LibraryProject } from './types';

const done = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error!);
});

/** The same Library as version 11 had it: every store, index and row but the list of pictures, which came with 12. */
async function asVersion11(): Promise<void> {
  const now = await done(indexedDB.open('gimpshop-library'));
  const names = [...now.objectStoreNames].filter(name => name !== 'projectPictures');
  const stores = await Promise.all(names.map(async name => {
    const store = now.transaction(name).objectStore(name);
    const indexes = [...store.indexNames].map(index => store.index(index)).map(({ name: index, keyPath, unique, multiEntry }) => ({ index, keyPath, unique, multiEntry }));
    const [keys, rows] = await Promise.all([done(store.getAllKeys()), done(store.getAll())]);
    return { name, keyPath: store.keyPath, indexes, keys, rows: rows as unknown[] };
  }));
  now.close();
  await done(indexedDB.deleteDatabase('gimpshop-library'));
  const old = indexedDB.open('gimpshop-library', 11);
  old.onupgradeneeded = () => {
    for (const { name, keyPath, indexes, keys, rows } of stores) {
      const store = old.result.createObjectStore(name, { keyPath });
      for (const { index, keyPath: path, unique, multiEntry } of indexes) store.createIndex(index, path, { unique, multiEntry });
      rows.forEach((row, at) => { if (keyPath === null) store.put(row, keys[at]!); else store.put(row); });
    }
  };
  (await done(old)).close();
}

afterEach(() => { vi.unstubAllGlobals(); });

it('opens a version 11 Library with nothing lost, and protects the pictures its projects share', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const kept = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, text: string) => { kept.set(key, text); },
    removeItem: (key: string) => { kept.delete(key); } });
  const save = async (shade: number) => {
    const { saveProjectDocumentSnapshotDetailed } = await import('./projectDocuments');
    const layer = createRasterLayer({ name: 'Background', width: 2, height: 2 });
    const pixels = { width: 2, height: 2, data: new Uint8Array(16).fill(shade) };
    const saved = await saveProjectDocumentSnapshotDetailed({ document: createDocument({ name: 'Photo', width: 2, height: 2, layers: [layer] }),
      composite: pixels, readLayerPixels: () => pixels, readMaskPixels: () => null });
    return saved.tileDocumentId;
  };
  const photo = (id: string, tileDocumentId: string): LibraryDocumentRef => ({ id, title: id, width: 2, height: 2, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId } });
  const [shared, own] = [await save(40), await save(90)];
  const before = await import('./libraryDb');
  const projects: LibraryProject[] = [
    { id: 'first', name: 'First', createdAt: 1, updatedAt: 1, documents: [photo('a', shared)] },
    { id: 'copy', name: 'Copy', createdAt: 2, updatedAt: 2, documents: [photo('a', shared), photo('b', own)] },
  ];
  for (const project of projects) await before.saveProject(project);
  const stored = await Promise.all(projects.map(project => before.loadProjectStrict(project.id)));
  const talk = [{ id: 'ask-message-1', role: 'user' as const, text: 'Make it warmer' }];
  localStorage.setItem(ASK_PHOTO_CONVERSATIONS_KEY, JSON.stringify([{ key: askPhotoConversationKey('first', 1, 'a'), messages: talk }]));
  const marks = { projectId: 'first', projectCreatedAt: 1, receiptId: 'r', at: 5, heads: Object.fromEntries(captureDeliveryHeads(projects[0]!.documents)) };
  localStorage.setItem(PROJECT_DELIVERY_LEDGER_KEY, JSON.stringify({ version: 1, projects: [marks] }));
  await asVersion11();

  vi.resetModules();
  const library = await import('./libraryDb');
  const { loadProjectDocumentSnapshot } = await import('./projectDocuments');
  const asks = await import('./askPhotoConversations');
  const { loadProjectDeliveryHeads } = await import('./projectDeliveryLedger');
  const shade = async (picture: string) => (await loadProjectDocumentSnapshot(picture))?.composite.data[0];
  expect(await Promise.all(projects.map(project => library.loadProjectStrict(project.id)))).toEqual(stored);
  expect((await done(indexedDB.open('gimpshop-library'))).version).toBe(12);
  expect([await shade(shared), await shade(own)]).toEqual([40, 90]);
  const key = askPhotoConversationKey('first', 1, 'a');
  expect(await asks.loadAskPhotoConversation(key)).toBe(true);
  expect(asks.readAskPhotoConversation(key)).toEqual(talk);
  expect(await loadProjectDeliveryHeads({ projectId: 'first', projectCreatedAt: 1 })).toEqual(marks);

  // Neither project has its list yet. Deleting one must leave the picture the other uses.
  await library.deleteProjectWithTileIntegrity('copy');
  expect([await shade(shared), await shade(own)]).toEqual([40, undefined]);
});
