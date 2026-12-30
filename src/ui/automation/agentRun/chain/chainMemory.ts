/** Jobs in steps that are under way, on this device: the words, a print of the photo and the answers so far; never a picture. */
import type { AnswerMemory } from '@/lib/automation/askChain/memory';
import type { ModelAnswer } from '@/lib/automation/askChain/types';
import { createIndexedDbEnvelope, idbRequestResult } from '@/lib/platform/indexedDb';

/** Listed in `src/lib/platform/localStores.ts`, so erasing local workspace data deletes it too. */
export const CHAIN_DB_NAME = 'gimpshop-ask-chain';
const KEPT_MS = 7 * 24 * 60 * 60 * 1000;

export interface ChainRecord {
  readonly id: string;
  /** An opened photo gets a new id after a reload, so it is found by these, and told for sure by `print`. */
  readonly photo: { readonly name: string; readonly width: number; readonly height: number };
  /** Of its pixels when the job was sent. */
  readonly print: string | null;
  /** As the person typed them. */
  readonly words: string;
  /** The words with what the person answered since. */
  readonly wish: string;
  readonly isSent: boolean;
  /** By the rounds before the last answer of the person: one limit holds for all of them. */
  readonly spent: { readonly usd: number; readonly paints: number };
  readonly at: number;
}

const db = createIndexedDbEnvelope({
  databaseName: CHAIN_DB_NAME, version: 1,
  upgrade: (made) => { made.createObjectStore('jobs', { keyPath: 'id' }); made.createObjectStore('answers'); },
  messages: { unavailable: 'No device storage.', openFailed: 'Device storage did not open.', blocked: 'Device storage is blocked.', timeout: 'Device storage did not answer.', transactionAborted: 'Not stored.', transactionFailed: 'Not stored.' },
});

let last: Promise<unknown> = Promise.resolve();
/** One after the other, so that a later word about a job is never overtaken by an earlier one. Without storage the job goes on, only not after a reload. */
function quietly<T>(work: () => Promise<T>, otherwise: T): Promise<T> {
  const mine = last.then(work).catch(() => otherwise);
  last = mine;
  return mine;
}
const answersOf = (id: string): IDBKeyRange => IDBKeyRange.bound([id], [id, []]);
function erase(tx: IDBTransaction, id: string): void { tx.objectStore('jobs').delete(id); tx.objectStore('answers').delete(answersOf(id)); }

export const saveJob = (record: ChainRecord): Promise<void> => quietly(() => db.transact('jobs', 'readwrite', async (tx) => { await idbRequestResult(tx.objectStore('jobs').put(record), 'Not stored.'); }), undefined);
export const forgetJob = (id: string): Promise<void> => quietly(() => db.transact(['jobs', 'answers'], 'readwrite', (tx) => { erase(tx, id); return Promise.resolve(); }), undefined);

/** The newest job for a photo like this one. Jobs older than seven days go. */
export const findJob = ({ height, name, width }: ChainRecord['photo'], now = Date.now()): Promise<ChainRecord | null> => quietly(() => db.transact(['jobs', 'answers'], 'readwrite', async (tx) => {
  const all = await idbRequestResult(tx.objectStore('jobs').getAll() as IDBRequest<ChainRecord[]>, 'Not read.'), isOld = ({ at }: ChainRecord): boolean => now - at > KEPT_MS;
  for (const one of all) if (isOld(one)) erase(tx, one.id);
  return all.filter((one) => !isOld(one) && one.photo.name === name && one.photo.width === width && one.photo.height === height).sort((a, b) => b.at - a.at)[0] ?? null;
}), null);

/** The answers of one job. Those of this session are held here, too, so that going on after Stop is free without storage. */
export function rememberAnswers(id: string): AnswerMemory {
  const held = new Map<string, ModelAnswer>();
  return {
    get: async (key) => held.get(key) ?? await quietly(() => db.transact('answers', 'readonly', async (tx) => (await idbRequestResult(tx.objectStore('answers').get([id, key]) as IDBRequest<ModelAnswer | undefined>, 'Not read.')) ?? null), null),
    put: (key, answer) => { held.set(key, answer); return quietly(() => db.transact('answers', 'readwrite', async (tx) => { await idbRequestResult(tx.objectStore('answers').put(answer, [id, key]), 'Not stored.'); }), undefined); },
  };
}
