import { IDBObjectStore } from 'fake-indexeddb';
import { afterEach, expect, it, vi } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import * as renderer from '@/lib/automation/generalImage/methodLocalPixels';
import { sampleTestSources } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { AUTOMATION_METHOD_CANDIDATES_STORE } from './database';
import { createMethodCandidateRecord } from './projectMethodCandidate';
import { encodeHeldPicture, encodeStoredCandidate, HELD_PICTURE_EDGE } from './projectMethodCandidateCodec';
import { keepProjectMethodResults } from './projectMethodKeep';
import { projectMethodTargetHead } from './projectMethodPlan';
import { prepareProjectMethodItem } from './projectMethodPrepareItem';
import { methodJobTestSetup } from './projectMethodTestFixtures';
import { projectMethodSource } from './projectMethodTypes';

afterEach(() => { vi.restoreAllMocks(); });

const JOB = 'method-job', TOTAL_ID = 'method-candidate-storage-total-v1', INDEX_ID = 'method-held-draft-index-v1', LIMIT = 4 * 1024 ** 3;
const HELD = '{"failures":["product-body-altered"]}';
type Setup = Awaited<ReturnType<typeof methodJobTestSetup>>;

function candidateStore<T>(s: Setup, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = s.indexedDb.open(s.databaseName);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction(AUTOMATION_METHOD_CANDIDATES_STORE, 'readwrite');
      const request = run(tx.objectStore(AUTOMATION_METHOD_CANDIDATES_STORE) as IDBObjectStore);
      tx.oncomplete = () => { open.result.close(); resolve(request.result as T); };
      tx.onerror = () => { open.result.close(); reject(tx.error); };
    };
  });
}
const storedTotal = async (s: Setup) => (await candidateStore<{ bytes: number } | undefined>(s, store => store.get(TOTAL_ID)))?.bytes;

async function claimed(s: Setup) {
  const claim = await s.database.claim(JOB, 'tab', 100_000);
  if (claim.status !== 'claimed') throw new Error('Missing method job');
  return { plan: claim.job.plan, fence: claim.fence };
}
async function prepared(s: Setup, plan: Awaited<ReturnType<typeof claimed>>['plan'], ordinal: number, reviewDraft = false) {
  const target = plan.projectMethod!.targets[ordinal]!;
  const result = await prepareProjectMethodItem({ source: s.sources[ordinal]!, expected: projectMethodSource(target), definition: s.version.definition,
    parameters: s.proof.parameters, markSet: null, assertActive: () => undefined, reviewDraft });
  if (result.kind !== 'passed') throw new Error('Expected a result.');
  return createMethodCandidateRecord(JOB, ordinal, result.result, undefined, projectMethodTargetHead(target));
}
const noise = (seed: number) => ({ width: 32, height: 32, rgba: Uint8Array.from({ length: 32 * 32 * 4 }, (_, i) => (i * 2_654_435_761 * seed) >>> 24) });

it('keeps the picture of a photo a run holds, and keeps, counts and stores only the finished photos', async () => {
  const s = await methodJobTestSetup();
  const draw = renderer.renderLocalBackground;
  let photo = 0;
  vi.spyOn(renderer, 'renderLocalBackground').mockImplementation(async options => {
    const output = await draw(options);
    return photo++ === 1 ? { ...output, bodyAltered: true } : output;
  });
  expect(await s.coordinator.runNext()).toMatchObject({ status: 'ran' });

  const { items } = await s.database.listItems(JOB);
  expect(items.map(item => item.status)).toEqual(['succeeded', 'skipped', 'succeeded']);
  const receipt = JSON.parse(items[1]!.methodFailureJson!) as { failures: string[]; outputPixelDigest: string };
  expect(receipt.failures).toEqual(['product-body-altered']);
  const held = await s.database.readHeldMethodDraft(JOB, 1);
  expect(held).toMatchObject({ state: 'held', jobId: JOB, ordinal: 1, picture: { width: 32, height: 32 } });
  expect(await sha256Bytes(held!.picture.rgba)).toBe(receipt.outputPixelDigest);
  expect(await s.database.readHeldMethodDraft(JOB, 0)).toBeNull();

  const readyBytes = items[0]!.methodResult!.storageBytes + items[2]!.methodResult!.storageBytes;
  expect((await s.database.load(JOB)).job!.batchSummary).toMatchObject({ processed: 2, skipped: 1, needsCheck: 1, candidateStorageBytes: readyBytes });
  expect(await storedTotal(s)).toBe(readyBytes);
  expect(await s.database.readMethodCandidate(JOB, 1)).toBeNull();
  expect(await keepProjectMethodResults(JOB, [0, 1, 2], { database: s.database, ...s.publication })).toEqual(['kept', 'unavailable', 'kept']);
  expect(s.publication.publish).toHaveBeenCalledTimes(2);
});

it('keeps the review picture when the full-size check refuses the result', async () => {
  const s = await methodJobTestSetup(() => 1_000, false, [], { targetEdge: 720, sourceScale: 13 });
  const { plan, fence } = await claimed(s);
  const draft = await prepared(s, plan, 0, true);
  expect(await s.database.stageNextMethodItem(JOB, fence, draft, plan)).toMatchObject({ status: 'updated' });
  await s.database.requestControl(JOB, 'pause', 'tab');
  await s.database.transition(JOB, fence, { status: 'paused' });
  const receipt = { ...draft.receipt, failures: ['adjacent-text-or-marks'] };
  expect(await keepProjectMethodResults(JOB, [0], { database: s.database, ...s.publication,
    materializeCandidate: async () => ({ kind: 'needs-check', receipt }) })).toEqual(['full-size-check-failed']);

  expect((await s.database.readHeldMethodDraft(JOB, 0))?.picture).toEqual(draft.candidate.preview);
  expect(await s.database.readMethodCandidate(JOB, 0)).toBeNull();
  expect(await storedTotal(s)).toBe(0);
  expect((await s.database.load(JOB)).job!.batchSummary).toMatchObject({ processed: 0, skipped: 1, candidateStorageBytes: 0 });
}, 20_000);

it('gives up held pictures before it refuses a result, on a full device and at the shared limit', async () => {
  const [sample] = await sampleTestSources(1);
  const s = await methodJobTestSetup(undefined, false, [{ ...sample!, identity: 'photo-3' }]);
  const { plan, fence } = await claimed(s);
  for (const ordinal of [0, 1]) await s.database.skipNextMethodItem(JOB, fence, ordinal, 'Check', HELD);
  const hold = (ordinal: number, failure = HELD) => s.database.storeHeldMethodDraft(JOB, ordinal, failure, noise(ordinal + 1));
  const sizes = async () => (await candidateStore<{ rows: { id: string }[] }>(s, store => store.get(INDEX_ID))).rows.map(row => row.id);

  expect(await hold(0, '{"failures":["logo-residual"]}')).toBe(false);
  expect(await hold(0)).toBe(true);
  // Deleting a project removes its rows by job and knows nothing of the index, in this build and in older ones.
  await candidateStore(s, store => store.delete(`held:${JOB}:0`));
  expect(await hold(1)).toBe(true);
  expect(await sizes()).toEqual([`held:${JOB}:1`]);

  const add = vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementationOnce(() => { throw new DOMException('Full', 'QuotaExceededError'); });
  expect(await s.database.stageNextMethodItem(JOB, fence, await prepared(s, plan, 2), plan)).toMatchObject({ status: 'updated' });
  add.mockRestore();
  expect(await sizes()).toEqual([]);
  expect(await s.database.readHeldMethodDraft(JOB, 1)).toBeNull();
  expect((await s.database.listItems(JOB)).items[1]).toMatchObject({ status: 'skipped', needsCheck: true });

  // Room for this one result and nothing else.
  expect(await hold(1)).toBe(true);
  const last = await prepared(s, plan, 3);
  await candidateStore(s, store => store.put({ id: TOTAL_ID, bytes: LIMIT }));
  expect(await hold(0)).toBe(false);
  const { storedBytes } = await encodeStoredCandidate(last);
  await candidateStore(s, store => store.put({ id: TOTAL_ID, bytes: LIMIT - storedBytes }));
  expect(await s.database.stageNextMethodItem(JOB, fence, last, plan)).toMatchObject({ status: 'updated' });
  expect(await storedTotal(s)).toBe(LIMIT);
  expect(await sizes()).toEqual([]);
});

it('leaves the photo held without a picture when the one it was given cannot be read', async () => {
  const s = await methodJobTestSetup();
  const { fence } = await claimed(s);
  await s.database.skipNextMethodItem(JOB, fence, 0, 'Check', HELD);
  const edge = HELD_PICTURE_EDGE * 2;
  const { rgba } = (await encodeHeldPicture({ width: 32, height: 32, rgba: new Uint8Array(32 * 32 * 4) }))!;

  // Already compressed and over the edge, so it has to be read again, and its bytes are for a 32 px picture.
  expect(await s.database.storeHeldMethodDraft(JOB, 0, HELD, { width: edge, height: edge, rgba })).toBe(false);
  expect(await s.database.readHeldMethodDraft(JOB, 0)).toBeNull();
  expect((await s.database.listItems(JOB)).items[0]).toMatchObject({ status: 'skipped', needsCheck: true, methodFailureJson: HELD });
});
