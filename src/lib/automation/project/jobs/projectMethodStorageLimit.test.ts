import { afterEach, expect, it, vi } from 'vitest';
import { methodJobTestSetup } from './projectMethodTestFixtures';
import { ProjectMethodBatchPool } from './projectMethodBatchPool';
import { createMethodCandidateRecord, methodCandidateByteLength } from './projectMethodCandidate';
import { encodeStoredCandidate } from './projectMethodCandidateCodec';
import { AUTOMATION_JOB_ITEMS_STORE, AUTOMATION_JOBS_STORE, AUTOMATION_METHOD_CANDIDATES_STORE } from './database';
import { runProjectMethodJob } from './projectMethodExecutor';
import { applyProjectMethodItems } from './projectMethodApplyParallel';
import { projectMethodTargetHead, readProjectMethodPlan } from './projectMethodPlan';
import { prepareProjectMethodItem } from './projectMethodPrepareItem';
import { projectMethodSource } from './projectMethodTypes';
import { isProjectMethodStorageLimitReason, PROJECT_METHOD_COPY as COPY } from './projectMethodCopy';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const TOTAL_ID = 'method-candidate-storage-total-v1';
const LIMIT = 4 * 1024 ** 3;
type Setup = Awaited<ReturnType<typeof methodJobTestSetup>>;

function candidateStore<T>(s: Setup, mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = s.indexedDb.open(s.databaseName);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction(AUTOMATION_METHOD_CANDIDATES_STORE, mode);
      const request = run(tx.objectStore(AUTOMATION_METHOD_CANDIDATES_STORE));
      tx.oncomplete = () => { db.close(); resolve(request.result); };
      tx.onerror = () => { db.close(); reject(tx.error); };
    };
  });
}

/** Stands in for other runs of the project that already hold prepared results. */
const holdElsewhere = (s: Setup, bytes: number) => candidateStore(s, 'readwrite', store => store.put({ id: TOTAL_ID, bytes }));
const storedTotal = async (s: Setup) => (await candidateStore<{ bytes: number } | undefined>(s, 'readonly', store => store.get(TOTAL_ID)))?.bytes;

async function runSerial(s: Setup) {
  const claimed = await s.database.claim('method-job', 'tab', 100_000);
  if (claimed.status !== 'claimed') throw new Error('Missing method job');
  await runProjectMethodJob(claimed.job, claimed.fence, s.database, { readSource: s.publication.readSource },
    async () => s.project, { assertActive() {} });
  return (await s.database.listItems('method-job')).items;
}

it('pauses the no-Worker path at the first photo when other runs already fill the prepared-results limit', async () => {
  const s = await methodJobTestSetup();
  const held = LIMIT - 1;
  await holdElsewhere(s, held);
  const items = await runSerial(s);
  expect(items).toHaveLength(3);
  // Removing the other runs' results would make room, so nothing is skipped: every photo waits for Resume.
  for (const item of items) {
    expect(item).toMatchObject({ status: 'pending', skipReason: null });
    expect(item.methodResult).toBeUndefined();
  }
  const reason = COPY.storageLimit(held);
  expect(reason).toBe('Not enough room for prepared results on this device. Results from other runs are using 4.0 GB.');
  expect(reason).not.toBe(COPY.storageRefused);
  expect(isProjectMethodStorageLimitReason(reason)).toBe(true);
  expect((await s.database.listEvents('method-job')).events.map(event => event.payload)).toContainEqual({ type: 'warning', message: reason });
  expect(await storedTotal(s)).toBe(held);
  expect((await s.database.load('method-job')).job).toMatchObject({ status: 'paused',
    batchSummary: { candidateStorageBytes: 0, skipped: 0, processed: 0, nextOrdinal: 0 },
    methodHold: { kind: 'storage-full', ordinal: 0, heldByOtherJobs: held } });
});

it('reports the needed bytes and the bytes held by other runs, and keeps a duplicate candidate an invalid transition', async () => {
  const s = await methodJobTestSetup();
  const claim = await s.database.claim('method-job', 'tab', 100_000);
  if (claim.status !== 'claimed') throw new Error('Missing method job');
  const scope = claim.job.plan.projectMethod!;
  const record = async (ordinal: number) => {
    const target = scope.targets[ordinal]!;
    const prepared = await prepareProjectMethodItem({ source: s.sources[ordinal]!, expected: projectMethodSource(target),
      definition: s.version.definition, parameters: s.proof.parameters, markSet: null, assertActive: () => undefined });
    if (prepared.kind !== 'passed') throw new Error('Expected a candidate.');
    return createMethodCandidateRecord(claim.job.id, ordinal, prepared.result, undefined, projectMethodTargetHead(target));
  };
  const first = await record(0);
  const stored = await s.database.stageNextMethodItem(claim.job.id, claim.fence, first, claim.job.plan);
  expect(stored).toMatchObject({ status: 'updated' });
  const ownBytes = (await s.database.load(claim.job.id)).job!.batchSummary!.candidateStorageBytes!;
  expect(await s.database.stageNextMethodItem(claim.job.id, claim.fence, first, claim.job.plan)).toEqual({ status: 'invalid-transition' });

  const heldByOtherJobs = LIMIT - ownBytes - 1;
  await holdElsewhere(s, ownBytes + heldByOtherJobs);
  const second = await record(1);
  const refused = await s.database.stageNextMethodItem(claim.job.id, claim.fence, second, claim.job.plan);
  expect(refused).toMatchObject({ status: 'storage-full', heldByOtherJobs });
  expect(refused.status === 'storage-full' && refused.neededBytes).toBeGreaterThan(1);
  expect(await storedTotal(s)).toBe(ownBytes + heldByOtherJobs);
});

it('pauses on the worker path at the storage limit and leaves the refused photo and the rest pending', async () => {
  const s = await methodJobTestSetup();
  const claim = await s.database.claim('method-job', 'tab', 100_000);
  if (claim.status !== 'claimed') throw new Error('Missing method job');
  const parsed = await readProjectMethodPlan(claim.job.plan);
  vi.stubGlobal('navigator', { hardwareConcurrency: 8 });
  vi.spyOn(ProjectMethodBatchPool.prototype, 'prepare').mockImplementation(async ordinal => {
    const target = parsed.scope.targets[ordinal]!;
    const prepared = await prepareProjectMethodItem({ source: s.sources[ordinal]!, expected: projectMethodSource(target),
      definition: s.version.definition, parameters: s.proof.parameters, markSet: null, assertActive: () => undefined });
    if (prepared.kind !== 'passed') throw new Error('Expected a candidate.');
    return { kind: 'candidate', record: await createMethodCandidateRecord(claim.job.id, ordinal, prepared.result, undefined, projectMethodTargetHead(target)) };
  });
  const stage = s.database.stageNextMethodItem.bind(s.database);
  vi.spyOn(s.database, 'stageNextMethodItem').mockImplementation(async (...args) => {
    // Photo 0 fits. Before photo 1 another run's results arrive and leave no room.
    if (args[2].ordinal === 1) await holdElsewhere(s, LIMIT - 1);
    return stage(...args);
  });
  const run = await applyProjectMethodItems({
    parsed, job: claim.job, fence: claim.fence, database: s.database, readProject: async () => s.project,
    browserWorker: { ensureReadPermission: async () => false }, capabilitySessions: new Map(), effectiveMarkSet: null,
    photoSetDigest: '0'.repeat(64), markCheckError: null, guard: { assertActive: () => undefined },
  });
  const { items } = await s.database.listItems(claim.job.id);
  expect(items.map(item => item.status)).toEqual(['succeeded', 'pending', 'pending']);
  const ownBytes = items[0]!.methodResult!.storageBytes;
  expect(run).toMatchObject({ stopped: true, hold: { kind: 'storage-full', ordinal: 1,
    reason: COPY.storageLimit(LIMIT - 1 - ownBytes), heldByOtherJobs: LIMIT - 1 - ownBytes } });
  expect(run.hold!.reason).not.toBe(COPY.storageRefused);
  expect((await s.database.load(claim.job.id)).job).toMatchObject({ status: 'paused', batchSummary: { nextOrdinal: 1, skipped: 0 } });
});

it('stores identical candidates and totals below the limit whether or not other runs hold results', async () => {
  const plain = await methodJobTestSetup(() => 1_000);
  const shared = await methodJobTestSetup(() => 1_000);
  const held = 3 * 1024 ** 3;
  await holdElsewhere(shared, held);
  const [plainItems, sharedItems] = [await runSerial(plain), await runSerial(shared)];
  expect(plainItems.map(item => item.status)).toEqual(['succeeded', 'succeeded', 'succeeded']);
  expect(sharedItems).toEqual(plainItems);
  for (const item of plainItems) {
    const [a, b] = await Promise.all([plain, shared].map(s => s.database.readMethodCandidate('method-job', item.ordinal)));
    expect(a).not.toBeNull();
    expect(b).toEqual(a);
    expect(a!.payloadDigest).toBe(item.methodResult!.payloadDigest);
  }
  const bytes = plainItems.reduce((sum, item) => sum + item.methodResult!.storageBytes, 0);
  expect(bytes).toBeGreaterThan(0);
  expect(await storedTotal(plain)).toBe(bytes);
  expect(await storedTotal(shared)).toBe(held + bytes);
  expect((await shared.database.load('method-job')).job?.batchSummary?.candidateStorageBytes).toBe(bytes);
});

async function stagedFirst() {
  const s = await methodJobTestSetup();
  const claim = await s.database.claim('method-job', 'tab', 100_000);
  if (claim.status !== 'claimed') throw new Error('Missing method job');
  const target = claim.job.plan.projectMethod!.targets[0]!;
  const prepared = await prepareProjectMethodItem({ source: s.sources[0]!, expected: projectMethodSource(target),
    definition: s.version.definition, parameters: s.proof.parameters, markSet: null, assertActive: () => undefined });
  if (prepared.kind !== 'passed') throw new Error('Expected a candidate.');
  const record = await createMethodCandidateRecord(claim.job.id, 0, prepared.result, undefined, projectMethodTargetHead(target));
  return { s, claim, record, raw: structuredClone(record) };
}
const storedRow = (s: Setup, id: string) => candidateStore<Record<string, unknown> | undefined>(s, 'readonly', store => store.get(id));

it('stores a prepared result compressed and counts the stored bytes in the item, the job and the total', async () => {
  const { s, claim, record, raw } = await stagedFirst();
  expect(await s.database.stageNextMethodItem(claim.job.id, claim.fence, record, claim.job.plan)).toMatchObject({ status: 'updated' });
  const row = await storedRow(s, record.id);
  expect(row?.encoding).toBe('compact-v1');
  const { storedBytes } = await encodeStoredCandidate(raw);
  const item = (await s.database.listItems(claim.job.id)).items[0]!;
  expect(item.methodResult!.storageBytes).toBe(storedBytes);
  expect(storedBytes).toBeLessThan(methodCandidateByteLength(raw));
  expect(item.methodResult!.payloadDigest).toBe(raw.payloadDigest);
  expect((await s.database.load(claim.job.id)).job?.batchSummary?.candidateStorageBytes).toBe(storedBytes);
  expect(await storedTotal(s)).toBe(storedBytes);
  const read = await s.database.readMethodCandidate(claim.job.id, 0);
  expect(read).toEqual(raw);
});

it('reads and validates a prepared result stored in the original raw shape, keeping its recorded size', async () => {
  const { s, claim, record, raw } = await stagedFirst();
  await s.database.stageNextMethodItem(claim.job.id, claim.fence, record, claim.job.plan);
  const recorded = (await s.database.listItems(claim.job.id)).items[0]!.methodResult!.storageBytes;
  await candidateStore(s, 'readwrite', store => store.put(raw));
  expect((await storedRow(s, record.id))?.encoding).toBeUndefined();
  expect(await s.database.readMethodCandidate(claim.job.id, 0)).toEqual(raw);
  expect((await s.database.listItems(claim.job.id)).items[0]!.methodResult!.storageBytes).toBe(recorded);
});

it('treats a corrupt compressed plane as an unreadable result without throwing or deleting it', async () => {
  const { s, claim, record } = await stagedFirst();
  await s.database.stageNextMethodItem(claim.job.id, claim.fence, record, claim.job.plan);
  const row = (await storedRow(s, record.id)) as { candidate: { mask: { deflateRaw: Uint8Array; byteLength: number } } };
  row.candidate.mask.byteLength += 1;
  await candidateStore(s, 'readwrite', store => store.put(row));
  await expect(s.database.readMethodCandidate(claim.job.id, 0)).resolves.toBeNull();
  expect(await candidateStore(s, 'readonly', store => store.getKey(record.id))).toBe(record.id);
  expect((await s.database.listItems(claim.job.id)).items[0]).toMatchObject({ status: 'succeeded' });
});

it('fits a prepared result that raw-byte accounting would refuse', async () => {
  const { s, claim, record, raw } = await stagedFirst();
  const { storedBytes } = await encodeStoredCandidate(raw);
  const room = storedBytes;
  expect(methodCandidateByteLength(raw)).toBeGreaterThan(room);
  await holdElsewhere(s, LIMIT - room);
  expect(await s.database.stageNextMethodItem(claim.job.id, claim.fence, record, claim.job.plan)).toMatchObject({ status: 'updated' });
  expect(await storedTotal(s)).toBe(LIMIT);
});

it('refuses by one byte over the 4 GB limit without altering the stored total or item state', async () => {
  const { s, claim, record, raw } = await stagedFirst();
  const { storedBytes } = await encodeStoredCandidate(raw);
  const held = LIMIT - storedBytes + 1;
  await holdElsewhere(s, held);

  expect(await s.database.stageNextMethodItem(claim.job.id, claim.fence, record, claim.job.plan)).toEqual({
    status: 'storage-full',
    neededBytes: storedBytes,
    heldByOtherJobs: held,
  });
  expect(await storedTotal(s)).toBe(held);
  expect((await s.database.listItems(claim.job.id)).items[0]).toMatchObject({ status: 'pending' });
  expect((await s.database.load(claim.job.id)).job?.batchSummary?.candidateStorageBytes).toBe(0);
});

it('refuses recordProjectMethodHold after Resume or with an older attempt fence so a later manual pause is never relabelled', async () => {
  const s = await methodJobTestSetup(() => 5_000);
  const firstClaim = await s.database.claim('method-job', 'tab-1', 100_000);
  if (firstClaim.status !== 'claimed') throw new Error('Missing method job');
  expect(await s.database.requestControl('method-job', 'pause', 'prepared-results-storage')).toMatchObject({ status: 'updated' });
  expect(await s.database.transition('method-job', firstClaim.fence, { status: 'paused' })).toMatchObject({ status: 'updated' });

  // Resume and claim a second attempt, then pause manually.
  expect(await s.database.requestControl('method-job', 'resume', 'person')).toMatchObject({ status: 'updated' });
  const secondClaim = await s.database.claim('method-job', 'tab-2', 100_000);
  if (secondClaim.status !== 'claimed') throw new Error('Second claim failed');
  expect(await s.database.requestControl('method-job', 'pause', 'person')).toMatchObject({ status: 'updated' });
  expect(await s.database.transition('method-job', secondClaim.fence, { status: 'paused' })).toMatchObject({ status: 'updated' });

  // The earlier attempt's delayed hold write must be refused.
  expect(await s.database.recordProjectMethodHold('method-job', firstClaim.fence, {
    kind: 'storage-full',
    ordinal: 0,
    heldByOtherJobs: LIMIT - 1,
    neededBytes: 4_096,
  })).toEqual({ status: 'invalid-transition' });
  const loaded = (await s.database.load('method-job')).job!;
  expect(loaded.status).toBe('paused');
  expect('methodHold' in loaded).toBe(false);
});

it.fails('does not report results > 0 with runs === 0 in releaseStoppedRunCandidates dryRun when a releasable item has zero storageBytes', async () => {
  // Defect at src/lib/automation/project/jobs/projectMethodStorage.ts:1025-1052:
  // decodeProjectMethodResult permits storageBytes === 0 (projectMethodTypes.ts:249,312).
  // In releaseStoppedRunCandidates, `released += 1` runs before `if (!removedBytes) continue;`,
  // so dryRun returns `{ runs: 0, results: 1, bytes: 0 }` (1 result across 0 runs).
  const s = await methodJobTestSetup(() => 2_000);
  // Stage item 0 on setup `s` via a normal run, then cancel and set item 0's storageBytes to 0 (valid per schema).
  const claimS = await s.database.claim('method-job', 'tab', 100_000);
  if (claimS.status !== 'claimed') throw new Error('Missing method job');
  const target = claimS.job.plan.projectMethod!.targets[0]!;
  const prepared = await prepareProjectMethodItem({
    source: s.sources[0]!,
    expected: projectMethodSource(target),
    definition: s.version.definition,
    parameters: s.proof.parameters,
    markSet: null,
    assertActive: () => undefined,
  });
  if (prepared.kind !== 'passed') throw new Error('Expected candidate');
  const rec0 = await createMethodCandidateRecord(claimS.job.id, 0, prepared.result, undefined, projectMethodTargetHead(target));
  expect(await s.database.stageNextMethodItem(claimS.job.id, claimS.fence, rec0, claimS.job.plan)).toMatchObject({ status: 'updated' });
  expect(await s.database.requestControl('method-job', 'cancel', 'person')).toMatchObject({ status: 'updated' });
  expect(await s.database.finalizeProjectBatchCancellation('method-job', claimS.fence, 'Cancelled')).toMatchObject({ status: 'updated' });

  // Rewrite item 0's valid storageBytes to 0 (allowed by decodeProjectMethodResult) and job candidateStorageBytes to 0.
  await new Promise<void>((resolve, reject) => {
    const open = s.indexedDb.open(s.databaseName);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction([AUTOMATION_JOBS_STORE, AUTOMATION_JOB_ITEMS_STORE], 'readwrite');
      const items = tx.objectStore(AUTOMATION_JOB_ITEMS_STORE);
      const jobs = tx.objectStore(AUTOMATION_JOBS_STORE);
      const rItem = items.get(['method-job', 0]);
      rItem.onsuccess = () => {
        const item = rItem.result as { methodResult: { storageBytes: number } };
        items.put({ ...item, methodResult: { ...item.methodResult, storageBytes: 0 } });
      };
      const rJob = jobs.get('method-job');
      rJob.onsuccess = () => {
        const job = rJob.result as { batchSummary: { candidateStorageBytes: number } };
        jobs.put({ ...job, batchSummary: { ...job.batchSummary, candidateStorageBytes: 0 } });
      };
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); reject(tx.error); };
    };
  });

  const dryRun = await s.database.releaseStoppedRunCandidates('project', { dryRun: true });
  // Either the zero-byte item is skipped consistently (0 runs, 0 results) or counted in both (1 run, 1 result).
  expect(dryRun.runs === 0 ? dryRun.results === 0 : dryRun.results === 1).toBe(true);
});
