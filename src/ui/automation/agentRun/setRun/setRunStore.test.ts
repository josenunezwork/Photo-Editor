import 'fake-indexeddb/auto';
import { expect, it } from 'vitest';

import type { KeptCut } from '@/lib/automation/askSet/keptCuts';

import { findSet, forgetSet, SET_RUN_DB_NAME, setRunStore } from './setRunStore';

it('keeps what an earlier version of the app was in the middle of, and gives its cuts a place that goes with the set', async () => {
  const old = await new Promise<IDBDatabase>((resolve, reject) => {
    const asked = indexedDB.open(SET_RUN_DB_NAME, 1);
    asked.onupgradeneeded = () => { asked.result.createObjectStore('sets', { keyPath: 'id' }); for (const part of ['answers', 'runs', 'pictures']) asked.result.createObjectStore(part); };
    asked.onsuccess = () => { resolve(asked.result); };
    asked.onerror = () => { reject(asked.error ?? new Error('Not opened.')); };
  });
  await new Promise<void>((resolve) => {
    const tx = old.transaction(['sets', 'answers'], 'readwrite');
    tx.objectStore('sets').put({ id: 'p', words: '[]', at: Date.now(), usd: 0.02 });
    tx.objectStore('answers').put('paid for', ['p', 'key']);
    tx.oncomplete = () => { resolve(); };
  });
  old.close();
  const store = setRunStore('p'), cut = { cover: { values: Uint8Array.of(0, 255), lengths: Uint32Array.of(3, 4) }, product: null } as unknown as KeptCut;
  expect([await findSet('p'), await store.answer('key')]).toMatchObject([{ usd: 0.02 }, 'paid for']);
  await store.putCut('5 print', cut);
  expect(await store.cut('5 print')).toEqual(cut);
  await forgetSet('p');
  expect([await store.cut('5 print'), await store.answer('key')]).toEqual([null, null]);
});
