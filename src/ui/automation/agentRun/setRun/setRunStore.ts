/** Sets under way, on this device: what Claude answered, how its photos were cut out and what was made, so that a stop or a closed window costs nothing twice. Gone once the set is kept or discarded, or after seven days. */
import type { KeptCut } from '@/lib/automation/askSet/keptCuts';
import type { RunOne } from '@/lib/automation/askSet/types';
import { createIndexedDbEnvelope, idbRequestResult } from '@/lib/platform/indexedDb';

/** Listed in `src/lib/platform/localStores.ts`, so erasing local workspace data deletes it too. */
export const SET_RUN_DB_NAME = 'gimpshop-ask-set';
const KEPT_MS = 7 * 24 * 60 * 60 * 1000, PARTS = ['answers', 'runs', 'pictures', 'cuts'] as const, ALL = ['sets', ...PARTS] as const;

export interface KeptPicture { readonly picture: Blob; readonly alone: Blob | null }
export interface SetRow { readonly id: string; readonly words: string; readonly at: number; /** Paid for it so far. */ readonly usd: number }

const db = createIndexedDbEnvelope({
  databaseName: SET_RUN_DB_NAME, version: 2,
  // What a set of version 1 holds stays: it only had no place for its cuts.
  upgrade: (made) => { if (!made.objectStoreNames.contains('sets')) made.createObjectStore('sets', { keyPath: 'id' }); for (const part of PARTS) if (!made.objectStoreNames.contains(part)) made.createObjectStore(part); },
  messages: { unavailable: 'No device storage.', openFailed: 'Device storage did not open.', blocked: 'Device storage is blocked.', timeout: 'Device storage did not answer.', transactionAborted: 'Not stored.', transactionFailed: 'Not stored.' },
});
const read = <T>(part: (typeof PARTS)[number], key: IDBValidKey): Promise<T | null> => db.transact(part, 'readonly', async (tx) => (await idbRequestResult(tx.objectStore(part).get(key) as IDBRequest<T | undefined>, 'Not read.')) ?? null);
const write = (part: (typeof PARTS)[number], key: IDBValidKey, value: unknown): Promise<void> => db.transact(part, 'readwrite', async (tx) => { await idbRequestResult(tx.objectStore(part).put(value, key), 'Not stored.'); });
function erase(tx: IDBTransaction, id: string): void { tx.objectStore('sets').delete(id); for (const part of PARTS) tx.objectStore(part).delete(IDBKeyRange.bound([id], [id, []])); }

/** Those past their seven days go, whoever looks. */
const liveSets = async (tx: IDBTransaction, now: number): Promise<SetRow[]> => {
  const all = await idbRequestResult(tx.objectStore('sets').getAll() as IDBRequest<SetRow[]>, 'Not read.');
  return all.filter((one) => { const isLive = now - one.at <= KEPT_MS; if (!isLive) erase(tx, one.id); return isLive; });
};
export const forgetOldSets = (now = Date.now()): Promise<void> => db.transact(ALL, 'readwrite', async (tx) => { await liveSets(tx, now); });
/** `id` is the project's. */
export const findSet = (id: string, now = Date.now()): Promise<SetRow | null> => db.transact(ALL, 'readwrite', async (tx) => {
  const mine = (await liveSets(tx, now)).find((one) => one.id === id);
  return mine ? { ...mine, usd: Number.isFinite(mine.usd) ? mine.usd : 0 } : null;
});
export const saveSet = (row: SetRow): Promise<void> => db.transact('sets', 'readwrite', async (tx) => { await idbRequestResult(tx.objectStore('sets').put(row), 'Not stored.'); });
export const forgetSet = (id: string): Promise<void> => db.transact(ALL, 'readwrite', (tx) => { erase(tx, id); return Promise.resolve(); });

export const setRunStore = (id: string) => ({
  answer: (key: string) => read<string>('answers', [id, key]), putAnswer: (key: string, text: string) => write('answers', [id, key], text),
  run: (key: string) => read<RunOne>('runs', [id, key]), putRun: (key: string, one: RunOne) => write('runs', [id, key], one),
  cut: (key: string) => read<KeptCut>('cuts', [id, key]), putCut: (key: string, one: KeptCut) => write('cuts', [id, key], one),
  picture: (kept: string) => read<KeptPicture>('pictures', [id, kept]), putPicture: (kept: string, one: KeptPicture) => write('pictures', [id, kept], one),
});
export type SetRunStore = ReturnType<typeof setRunStore>;
