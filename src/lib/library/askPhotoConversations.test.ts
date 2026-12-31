// @vitest-environment jsdom
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ASK_PHOTO_CONVERSATIONS_KEY, askPhotoConversationKey } from './askPhotoConversations';

/** A window of its own: the same stored rows, nothing in memory. */
const openWindow = async () => { vi.resetModules(); return import('./askPhotoConversations'); };
const key = (photo: string, project = 'project', createdAt = 1) => askPhotoConversationKey(project, createdAt, photo);
const message = (id: string, text = 'Make it warmer') => ({ id, role: 'user' as const, text });
const said = async (photo: string) => {
  const store = await openWindow();
  expect(await store.loadAskPhotoConversation(key(photo))).toBe(true);
  return store.readAskPhotoConversation(key(photo));
};
const putOldList = (...photos: [string, ReturnType<typeof message>[]][]) => localStorage.setItem(ASK_PHOTO_CONVERSATIONS_KEY,
  JSON.stringify(photos.map(([photo, messages]) => ({ key: key(photo), messages }))));

beforeEach(() => { localStorage.clear(); vi.stubGlobal('indexedDB', new IDBFactory()); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('keeps only words, apart by project incarnation and photo', async () => {
  const store = await openWindow();
  expect(await store.writeAskPhotoConversation(key('photo'), [{ ...message('request'), reply: 'Warmed', replyDrafted: true, pixels: [255], providerKey: 'no',
    savedPhotos: [{ projectId: 'project', photoId: 'photo-1', receipt: 'not authority' }] },
  { ...message('picked'), via: 'picked' as const, label: 'White Background' }, { ...message('typed'), via: 'typed' as const }])).toBe(true);
  expect(await said('photo')).toEqual([{ ...message('request'), reply: 'Warmed', savedPhotos: [{ projectId: 'project', photoId: 'photo-1' }] },
    { ...message('picked'), via: 'picked', label: 'White Background' }, message('typed')]);
  expect(await said('other')).toEqual([]);
  await store.loadAskPhotoConversation(key('photo', 'project', 2));
  expect(store.readAskPhotoConversation(key('photo', 'project', 2))).toEqual([]);
});

it('forgets no photo and no line of a year of talks', async () => {
  const store = await openWindow();
  const talk = (photo: number) => Array.from({ length: photo ? 8 : 260 }, (_, line) => message(`ask-message-${line}`, `photo ${photo}, line ${line} `.padEnd(400, 'x')));
  await Promise.all(Array.from({ length: 1300 }, (_, photo) => store.writeAskPhotoConversation(key(String(photo)), talk(photo))));
  const later = await openWindow();
  await Promise.all(Array.from({ length: 1300 }, (_, photo) => later.loadAskPhotoConversation(key(String(photo)))));
  expect(Array.from({ length: 1300 }, (_, photo) => later.readAskPhotoConversation(key(String(photo))).length)).toEqual([260, ...Array(1299).fill(8)]);
}, 20_000);

it('moves the old shared list over once, and an older window beside it loses nothing', async () => {
  putOldList(['a', [message('1')]], ['b', [message('1', 'Crop it')]]);
  expect(await said('a')).toEqual([message('1')]);
  expect(localStorage.getItem(ASK_PHOTO_CONVERSATIONS_KEY)).toBeNull();
  // The older window goes on with its photo and writes its list again.
  putOldList(['a', [message('1'), message('2', 'Now cooler')]]);
  expect(await said('a')).toEqual([message('1'), message('2', 'Now cooler')]);
  expect(await said('b')).toEqual([message('1', 'Crop it')]);
});

it('leaves the old list alone until its rows are stored', async () => {
  putOldList(['a', [message('1')]]);
  const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new DOMException('Full', 'QuotaExceededError'); });
  const full = await openWindow();
  await full.loadAskPhotoConversation(key('a'));
  // Not moved is not the same as never said.
  expect(full.readAskPhotoConversation(key('a'))).toEqual([message('1')]);
  expect(localStorage.getItem(ASK_PHOTO_CONVERSATIONS_KEY)).not.toBeNull();
  put.mockRestore();
  expect(await said('a')).toEqual([message('1')]);
});

it('says so when a conversation cannot be stored or read', async () => {
  const store = await openWindow();
  const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new DOMException('Full', 'QuotaExceededError'); });
  expect(await store.writeAskPhotoConversation(key('photo'), [message('r')])).toBe(false);
  put.mockRestore();
  expect(await store.writeAskPhotoConversation(key('photo'), [message('r'), message('s')])).toBe(true);
  vi.stubGlobal('indexedDB', undefined);
  expect(await (await openWindow()).loadAskPhotoConversation(key('photo'))).toBe(false);
});

it('keeps the lines of both windows when a photo is talked about in two', async () => {
  const one = await openWindow();
  const two = await openWindow();
  for (const store of [one, two]) await store.loadAskPhotoConversation(key('a'));
  await one.writeAskPhotoConversation(key('a'), [message('1', 'Warmer')]);
  await two.writeAskPhotoConversation(key('a'), [message('1', 'Cooler')]);
  await two.writeAskPhotoConversation(key('a'), [message('1', 'Cooler'), message('2', 'Lighter')]);
  expect(await said('a')).toEqual([message('1', 'Warmer'), message('1', 'Cooler'), message('2', 'Lighter')]);
});

it('deletes the photos asked for, or the whole project', async () => {
  const store = await openWindow();
  for (const photo of ['a', 'b', 'c']) await store.writeAskPhotoConversation(key(photo), [message(photo)]);
  await store.writeAskPhotoConversation(key('a', 'next'), [message('kept')]);
  await store.deleteAskPhotoConversations({ projectId: 'project', projectCreatedAt: 1 }, ['a']);
  expect([await said('a'), await said('b')]).toEqual([[], [message('b')]]);
  await store.deleteAskPhotoConversations({ projectId: 'project', projectCreatedAt: 1 });
  expect([await said('b'), await said('c')]).toEqual([[], []]);
  await store.loadAskPhotoConversation(key('a', 'next'));
  expect(store.readAskPhotoConversation(key('a', 'next'))).toEqual([message('kept')]);
});

it('leaves conversations only a newer version can read as they are stored, until their own photo is deleted', async () => {
  const store = await openWindow();
  const newer = JSON.stringify({ key: key('newer'), messages: [{ id: 'n', role: 'tool', parts: ['Kept'], at: 1.0 }] }).replace('"at":1', '"at":1.0');
  localStorage.setItem(ASK_PHOTO_CONVERSATIONS_KEY, `[${newer},${JSON.stringify({ key: key('known'), messages: [message('k')] })}]`);
  expect(await store.writeAskPhotoConversation(key('photo'), [message('m')])).toBe(true);
  expect([await said('known'), await said('photo'), await said('newer')]).toEqual([[message('k')], [message('m')], []]);
  expect(localStorage.getItem(ASK_PHOTO_CONVERSATIONS_KEY)).toBe(`[${newer}]`);
  await store.deleteAskPhotoConversations({ projectId: 'project', projectCreatedAt: 1 }, ['newer']);
  expect(localStorage.getItem(ASK_PHOTO_CONVERSATIONS_KEY)).toBeNull();

  const envelope = JSON.stringify({ version: 2, conversations: [] });
  localStorage.setItem(ASK_PHOTO_CONVERSATIONS_KEY, envelope);
  expect(await store.writeAskPhotoConversation(key('photo'), [message('m'), message('n')])).toBe(true);
  expect(localStorage.getItem(ASK_PHOTO_CONVERSATIONS_KEY)).toBe(envelope);
});

it('neither shows nor writes over a row a newer version wrote', async () => {
  let store = await openWindow();
  await store.writeAskPhotoConversation(key('photo'), [message('first')]);
  const row = { v: 2, projectId: 'project', projectCreatedAt: 1, photoId: 'photo', messages: [{ id: 'n', role: 'tool' }] };
  const rows = async (mode: IDBTransactionMode, work: (rows: IDBObjectStore) => IDBRequest) => {
    const db = await new Promise<IDBDatabase>((done, fail) => { const open = indexedDB.open('gimpshop-ask-photo-conversations'); open.onsuccess = () => done(open.result); open.onerror = () => fail(open.error!); });
    const request = work(db.transaction('conversations', mode).objectStore('conversations'));
    await new Promise<void>((done, fail) => { request.onsuccess = () => done(); request.onerror = () => fail(request.error!); });
    db.close();
    return request.result as unknown;
  };
  await rows('readwrite', at => at.put(row));
  store = await openWindow();
  expect(await store.loadAskPhotoConversation(key('photo'))).toBe(false);
  expect(await store.writeAskPhotoConversation(key('photo'), [message('mine')])).toBe(false);
  expect(await rows('readonly', at => at.get(['project', 1, 'photo']))).toEqual(row);
});

it('keeps the earlier talk when the line said before it was read is written again', async () => {
  const earlier = [message('1', 'Warmer'), message('2', 'Crop it')];
  await (await openWindow()).writeAskPhotoConversation(key('a'), earlier);
  const store = await openWindow();
  // Left the photo before its row was read: the closing write, then the return with that line alone on the screen.
  await store.writeAskPhotoConversation(key('a'), [message('3', 'Lighter')]);
  await store.writeAskPhotoConversation(key('a'), [message('3', 'Lighter'), message('4', 'Sharper')]);
  const all = [...earlier, message('3', 'Lighter'), message('4', 'Sharper')];
  expect(await said('a')).toEqual(all);
  // A screen that has been handed the whole talk says none of it twice.
  await store.writeAskPhotoConversation(key('a'), all);
  expect(await said('a')).toEqual(all);
});
