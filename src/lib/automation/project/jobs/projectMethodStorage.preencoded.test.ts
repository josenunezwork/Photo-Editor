import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { methodJobTestSetup } from './projectMethodTestFixtures';
import { createMethodCandidateRecord } from './projectMethodCandidate';
import { encodeStoredCandidate, rememberEncodedCandidate, type EncodedStoredCandidate } from './projectMethodCandidateCodec';
import { AUTOMATION_METHOD_CANDIDATES_STORE } from './database';
import { projectMethodTargetHead } from './projectMethodPlan';
import { prepareProjectMethodItem } from './projectMethodPrepareItem';
import { projectMethodSource, type ProjectMethodCandidateRecord } from './projectMethodTypes';

vi.mock('./projectMethodCandidateCodec', async importOriginal => {
  const actual = await importOriginal<typeof import('./projectMethodCandidateCodec')>();
  return { ...actual, encodeStoredCandidate: vi.fn(actual.encodeStoredCandidate) };
});

const encode = vi.mocked(encodeStoredCandidate);
beforeEach(() => { encode.mockClear(); });
afterEach(() => { vi.restoreAllMocks(); });

const TOTAL_ID = 'method-candidate-storage-total-v1';
type Setup = Awaited<ReturnType<typeof methodJobTestSetup>>;

function candidateStore<T>(s: Setup, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = s.indexedDb.open(s.databaseName);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction(AUTOMATION_METHOD_CANDIDATES_STORE, 'readonly');
      const request = run(tx.objectStore(AUTOMATION_METHOD_CANDIDATES_STORE));
      tx.oncomplete = () => { db.close(); resolve(request.result); };
      tx.onerror = () => { db.close(); reject(tx.error); };
    };
  });
}

async function setupWithRecords() {
  const s = await methodJobTestSetup();
  const claim = await s.database.claim('method-job', 'tab', 100_000);
  if (claim.status !== 'claimed') throw new Error('Missing method job');
  const record = async (ordinal: number) => {
    const target = claim.job.plan.projectMethod!.targets[ordinal]!;
    const prepared = await prepareProjectMethodItem({ source: s.sources[ordinal]!, expected: projectMethodSource(target),
      definition: s.version.definition, parameters: s.proof.parameters, markSet: null, assertActive: () => undefined });
    if (prepared.kind !== 'passed') throw new Error('Expected a candidate.');
    return createMethodCandidateRecord(claim.job.id, ordinal, prepared.result, undefined, projectMethodTargetHead(target));
  };
  return { s, claim, record };
}

/** The worker's row, as it arrives through postMessage. */
const fromWorker = async (record: ProjectMethodCandidateRecord) => structuredClone(await encodeStoredCandidate(record));

async function stageWith(pre: (record: ProjectMethodCandidateRecord) => Promise<EncodedStoredCandidate>) {
  const { s, claim, record } = await setupWithRecords();
  const first = await record(0);
  const raw = structuredClone(first);
  const local = await encodeStoredCandidate(raw);
  rememberEncodedCandidate(first, await pre(raw));
  encode.mockClear();
  const result = await s.database.stageNextMethodItem(claim.job.id, claim.fence, first, claim.job.plan);
  return { s, claim, raw, local, result, record };
}

it('stores a worker-encoded row without compressing again, reading back as the raw record with wave-1 byte totals', async () => {
  const { s, claim, raw, local, result } = await stageWith(fromWorker);
  expect(result).toMatchObject({ status: 'updated' });
  expect(encode).not.toHaveBeenCalled();
  expect(await candidateStore(s, store => store.get(raw.id))).toEqual(local.row);
  expect(await s.database.readMethodCandidate(claim.job.id, 0)).toEqual(raw);
  const item = (await s.database.listItems(claim.job.id)).items[0]!;
  expect(item.methodResult).toMatchObject({ storageBytes: local.storedBytes, payloadDigest: raw.payloadDigest });
  expect((await s.database.load(claim.job.id)).job?.batchSummary?.candidateStorageBytes).toBe(local.storedBytes);
  expect((await candidateStore<{ bytes: number }>(s, store => store.get(TOTAL_ID))).bytes).toBe(local.storedBytes);
});

it('ignores a worker row made for another photo and stores the right record', async () => {
  const { s, claim, raw, local, result } = await stageWith(async raw => {
    // A real candidate for photo 1, relabelled so only the ordinal check can tell.
    const { claim: other, record } = await setupWithRecords();
    const second = await record(1);
    const encoded = await fromWorker({ ...second, id: raw.id, jobId: other.job.id, payloadDigest: raw.payloadDigest });
    return { ...encoded, row: { ...encoded.row, ordinal: 1 } };
  });
  expect(result).toMatchObject({ status: 'updated' });
  expect(encode).toHaveBeenCalledTimes(1);
  expect(await candidateStore(s, store => store.get(raw.id))).toEqual(local.row);
  expect(await s.database.readMethodCandidate(claim.job.id, 0)).toEqual(raw);
});

it('ignores a worker row with one plane length altered and stores a readable row', async () => {
  const { s, claim, raw, local, result } = await stageWith(async raw => {
    const encoded = await fromWorker(raw);
    const mask = encoded.row.candidate.mask;
    return { ...encoded, row: { ...encoded.row, candidate: { ...encoded.row.candidate, mask: { ...mask, byteLength: mask.byteLength + 1 } } } };
  });
  expect(result).toMatchObject({ status: 'updated' });
  expect(encode).toHaveBeenCalledTimes(1);
  expect(await candidateStore(s, store => store.get(raw.id))).toEqual(local.row);
  expect(await s.database.readMethodCandidate(claim.job.id, 0)).toEqual(raw);
});

it('refuses the photo, writing nothing, when compression fails while staging', async () => {
  const { s, claim, record } = await setupWithRecords();
  const first = await record(0);
  encode.mockRejectedValueOnce(new Error('Could not compress a prepared result.'));
  expect(await s.database.stageNextMethodItem(claim.job.id, claim.fence, first, claim.job.plan)).toEqual({ status: 'invalid-transition' });
  expect(encode).toHaveBeenCalledTimes(1);
  expect(await candidateStore(s, store => store.getKey(first.id))).toBeUndefined();
  expect(await candidateStore(s, store => store.get(TOTAL_ID))).toBeUndefined();
  expect((await s.database.listItems(claim.job.id)).items[0]).toMatchObject({ status: 'pending' });
  expect((await s.database.load(claim.job.id)).job?.batchSummary).toMatchObject({ candidateStorageBytes: 0, nextOrdinal: 0 });
  // The same record stages normally afterwards.
  expect(await s.database.stageNextMethodItem(claim.job.id, claim.fence, first, claim.job.plan)).toMatchObject({ status: 'updated' });
});
