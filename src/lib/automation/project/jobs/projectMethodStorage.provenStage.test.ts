import { afterEach, expect, it, vi } from 'vitest';
import { sampleTestSources } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { AUTOMATION_JOB_ITEMS_STORE, AUTOMATION_JOBS_STORE, AUTOMATION_METHOD_CANDIDATES_STORE, AutomationJobsDatabase } from './database';
import * as candidates from './projectMethodCandidate';
import * as plans from './projectMethodPlan';
import { prepareProjectMethodItem } from './projectMethodPrepareItem';
import { methodJobTestSetup } from './projectMethodTestFixtures';
import { projectMethodSource, type ProjectMethodCandidateRecord } from './projectMethodTypes';
import * as types from './types';

// Staging (`stageMethodCandidate` and `stageNextMethodItem`), Review failure updates, and raster checks must enforce
// full decode and canonical plan equality whenever a stored row is tampered with, corrupt, or changed mid-run.
vi.mock('./types', async (original) => {
  const actual = await original<typeof import('./types')>();
  return { ...actual, decodeAutomationJobRecord: vi.fn(actual.decodeAutomationJobRecord) };
});
vi.mock('./projectMethodCandidate', async (original) => {
  const actual = await original<typeof import('./projectMethodCandidate')>();
  return { ...actual, validateMethodCandidate: vi.fn(actual.validateMethodCandidate) };
});

const fullDecodes = vi.mocked(types.decodeAutomationJobRecord);
const validations = vi.mocked(candidates.validateMethodCandidate);
afterEach(() => { fullDecodes.mockClear(); validations.mockClear(); });

type Prepared = Extract<Awaited<ReturnType<typeof prepareProjectMethodItem>>, { kind: 'passed' }>['result'];
const preparedCache = new Map<string, Prepared>();

async function setup(extra = 40) {
  const [sample] = await sampleTestSources(1);
  const extraSources = Array.from({ length: extra }, (_, index) => ({ ...sample!, identity: `photo-${index + 3}` }));
  let clock = 1_000;
  const s = await methodJobTestSetup(() => clock++, false, extraSources);
  const claim = await s.database.claim('method-job', 'tab', 3_600_000);
  if (claim.status !== 'claimed') throw new Error('Expected a claim.');
  const plan = claim.job.plan;
  return { ...s, fence: claim.fence, plan };
}
type Setup = Awaited<ReturnType<typeof setup>>;

async function candidateFor(s: Setup, ordinal: number) {
  const target = s.plan.projectMethod!.targets[ordinal]!;
  const key = s.sources[ordinal]!.identity;
  let result = preparedCache.get(key);
  if (!result) {
    const prepared = await prepareProjectMethodItem({ source: s.sources[ordinal]!, expected: projectMethodSource(target),
      definition: s.version.definition, parameters: s.proof.parameters, markSet: null, assertActive: () => undefined });
    if (prepared.kind !== 'passed') throw new Error('Expected a candidate.');
    result = prepared.result;
    preparedCache.set(key, result);
  }
  return candidates.createMethodCandidateRecord('method-job', ordinal, structuredClone(result), undefined, plans.projectMethodTargetHead(target));
}

/** Stages an item through `beginItem` + `stageMethodCandidate`. */
async function begin(s: Setup, ordinal: number, database: AutomationJobsDatabase = s.database) {
  expect(await database.beginItem('method-job', s.fence, ordinal)).toMatchObject({ status: 'updated' });
}
async function stage(s: Setup, ordinal: number, database: AutomationJobsDatabase = s.database,
  record?: ProjectMethodCandidateRecord) {
  const candidate = record ?? await candidateFor(s, ordinal);
  return database.stageMethodCandidate('method-job', s.fence, candidate);
}

async function rawStore(indexedDb: IDBFactory, name: string) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDb.open(name); open.onsuccess = () => resolve(open.result); open.onerror = () => reject(open.error);
  });
  const run = <T>(stores: string[], body: (tx: IDBTransaction) => IDBRequest<T>) => new Promise<T>((resolve, reject) => {
    const tx = db.transaction(stores, 'readwrite'); const request = body(tx);
    tx.oncomplete = () => resolve(request.result); tx.onerror = () => reject(tx.error);
  });
  return {
    getJob: () => run<Record<string, unknown>>([AUTOMATION_JOBS_STORE], tx => tx.objectStore(AUTOMATION_JOBS_STORE).get('method-job')),
    putJob: (row: unknown) => run([AUTOMATION_JOBS_STORE], tx => tx.objectStore(AUTOMATION_JOBS_STORE).put(row)),
    items: () => run<unknown[]>([AUTOMATION_JOB_ITEMS_STORE], tx => tx.objectStore(AUTOMATION_JOB_ITEMS_STORE).getAll()),
    candidateKeys: () => run<IDBValidKey[]>([AUTOMATION_METHOD_CANDIDATES_STORE], tx => tx.objectStore(AUTOMATION_METHOD_CANDIDATES_STORE).getAllKeys()),
    close: () => db.close(),
  };
}
type StoredPlan = { projectMethod: { targets: Array<Record<string, unknown>> } };
const firstOnly = ['method:method-job:0', 'method-candidate-storage-total-v1'].sort();

it('writes identical job, item, and candidate rows through stageMethodCandidate and stageNextMethodItem', async () => {
  const workerRun = await setup();
  const serialRun = await setup();
  for (let ordinal = 0; ordinal < 4; ordinal += 1) {
    expect(await workerRun.database.stageNextMethodItem('method-job', workerRun.fence, await candidateFor(workerRun, ordinal), workerRun.plan))
      .toMatchObject({ status: 'updated' });
    // A fresh instance per photo, staged through `beginItem` + `stageMethodCandidate`.
    const fresh = new AutomationJobsDatabase({ indexedDb: serialRun.indexedDb, databaseName: serialRun.databaseName, now: () => 1_100 + ordinal,
      readProject: async () => serialRun.project });
    await begin(serialRun, ordinal, fresh);
    expect(await stage(serialRun, ordinal, fresh)).toMatchObject({ status: 'updated' });
  }
  // And a fresh instance staging via `stageNextMethodItem` on a row `stageMethodCandidate` wrote takes the full decoder.
  const fresh = new AutomationJobsDatabase({ indexedDb: serialRun.indexedDb, databaseName: serialRun.databaseName, now: () => 1_200,
    readProject: async () => serialRun.project });
  expect(await workerRun.database.stageNextMethodItem('method-job', workerRun.fence, await candidateFor(workerRun, 4), workerRun.plan))
    .toMatchObject({ status: 'updated' });
  fullDecodes.mockClear();
  expect(await fresh.stageNextMethodItem('method-job', serialRun.fence, await candidateFor(serialRun, 4), serialRun.plan))
    .toMatchObject({ status: 'updated' });
  expect(fullDecodes).toHaveBeenCalled();
  const workerRows = await rawStore(workerRun.indexedDb, workerRun.databaseName);
  const serialRows = await rawStore(serialRun.indexedDb, serialRun.databaseName);
  const strip = (row: Record<string, unknown>) => JSON.stringify({ ...row, updatedAt: 0, attempts: 0, lease: 0 });
  expect(strip(await workerRows.getJob())).toBe(strip(await serialRows.getJob()));
  const stripItems = (rows: unknown[]) => JSON.stringify(rows.map(row => ({ ...(row as object), startedAt: 0, endedAt: 0 })));
  expect(stripItems(await workerRows.items())).toBe(stripItems(await serialRows.items()));
  expect(await workerRows.candidateKeys()).toEqual(await serialRows.candidateKeys());
  workerRows.close(); serialRows.close();
}, 180_000);

it.each([
  ['a NaN where a number was', (target: Record<string, unknown>) => { target.revisionAtAdd = Number.NaN; }],
  ['a Date where a string was', (target: Record<string, unknown>) => { target.documentRefId = new Date(0); }],
  ['an unknown key', (target: Record<string, unknown>) => { target.unexpected = 'x'; }],
])('refuses a stored plan tampered with %s mid-run, through the full decoder', async (_label, tamper) => {
  const s = await setup();
  await begin(s, 0);
  expect(await stage(s, 0)).toMatchObject({ status: 'updated' });
  await begin(s, 1);
  const raw = await rawStore(s.indexedDb, s.databaseName);
  const original = await raw.getJob();
  const tampered = structuredClone(original);
  tamper((tampered.plan as StoredPlan).projectMethod.targets[4]!);
  expect(types.decodeAutomationJobRecord(tampered)).toBeNull();
  await raw.putJob(tampered);
  fullDecodes.mockClear();
  expect((await stage(s, 1)).status).not.toBe('updated');
  expect(fullDecodes).toHaveBeenCalled();
  expect(await raw.candidateKeys()).toEqual(firstOnly);
  expect(JSON.stringify((await raw.getJob()).batchSummary)).toBe(JSON.stringify(tampered.batchSummary));
  await raw.putJob(original);
  expect(await stage(s, 1)).toMatchObject({ status: 'updated' });
  raw.close();
}, 120_000);

it('refuses a corrupt record mid-run', async () => {
  const s = await setup();
  await begin(s, 0);
  expect(await stage(s, 0)).toMatchObject({ status: 'updated' });
  await begin(s, 1);
  const raw = await rawStore(s.indexedDb, s.databaseName);
  const original = await raw.getJob();
  const corrupt = structuredClone(original);
  (corrupt.batchSummary as Record<string, unknown>).completed = -1;
  expect(types.decodeAutomationJobRecord(corrupt)).toBeNull();
  await raw.putJob(corrupt);
  expect((await stage(s, 1)).status).not.toBe('updated');
  expect(await raw.candidateKeys()).toEqual(firstOnly);
  await raw.putJob(original);
  expect(await stage(s, 1)).toMatchObject({ status: 'updated' });
  raw.close();
}, 120_000);

it('refuses a photo when the stored plan changed mid-run to another valid plan', async () => {
  const s = await setup();
  await begin(s, 0);
  expect(await stage(s, 0)).toMatchObject({ status: 'updated' });
  const raw = await rawStore(s.indexedDb, s.databaseName);
  const original = await raw.getJob();
  const changed = structuredClone(original);
  // Another photo's recorded revision: a valid plan, but not the one this run executed.
  (changed.plan as StoredPlan).projectMethod.targets[4]!.revisionAtAdd = 7;
  expect(types.decodeAutomationJobRecord(changed)).not.toBeNull();
  await raw.putJob(changed);
  expect(await s.database.stageNextMethodItem('method-job', s.fence, await candidateFor(s, 1), s.plan)).toEqual({ status: 'invalid-transition' });
  expect(await raw.candidateKeys()).toEqual(firstOnly);
  // The same content restored (even with a different key order) stages again.
  const restored = structuredClone(original);
  const target = (restored.plan as StoredPlan).projectMethod.targets[4]!;
  (restored.plan as StoredPlan).projectMethod.targets[4] = Object.fromEntries(Object.entries(target).reverse());
  await raw.putJob(restored);
  expect(await s.database.stageNextMethodItem('method-job', s.fence, await candidateFor(s, 1), s.plan)).toMatchObject({ status: 'updated' });
  raw.close();
}, 120_000);

it('keeps the serial checks: a tampered candidate, an out-of-turn photo and a stale fence are refused', async () => {
  const s = await setup();
  await begin(s, 0);
  const tampered = await candidateFor(s, 0);
  validations.mockClear();
  expect(await stage(s, 0, s.database, { ...tampered, payloadDigest: '0'.repeat(64) })).toEqual({ status: 'invalid-transition' });
  expect(validations).toHaveBeenCalledTimes(1);
  // Photo 0 is the running item; photo 2 is not (the worker path's next-pending rule does not apply here).
  expect(await stage(s, 2)).toEqual({ status: 'invalid-transition' });
  expect(await s.database.stageMethodCandidate('method-job', { ...s.fence, fencingEpoch: s.fence.fencingEpoch + 1 },
    await candidateFor(s, 0))).toEqual({ status: 'fenced' });
  expect(await stage(s, 0)).toMatchObject({ status: 'updated' });
}, 120_000);

// p-provenstage item 2: Review's failure update and the raster check compare plans by value without serialising
// them, and Review's pre-check read reuses the proven plan.
const marginFailure = (token: string) => JSON.stringify({ failures: [token], pixelDigest: 'c'.repeat(64) });
const HELD = 10;

/** A stopped Review-draft run: photos 0..4 staged, photos HELD.. held for a margin-text check. */
async function stoppedRun() {
  const s = await setup();
  const raw = await rawStore(s.indexedDb, s.databaseName);
  const job = await raw.getJob();
  (job.plan as { projectMethod: Record<string, unknown> }).projectMethod.reviewDrafts = true;
  await raw.putJob(job);
  // Re-read the plan as stored and claimed, then stage and stop the run.
  const loaded = (await s.database.load('method-job')).job!;
  const reviewed = { ...s, plan: loaded.plan };
  const payloads: string[] = [];
  for (let ordinal = 0; ordinal < 5; ordinal += 1) {
    await begin(reviewed, ordinal);
    const result = await stage(reviewed, ordinal);
    if (result.status !== 'updated') throw new Error(`stage ${ordinal}: ${result.status}`);
    payloads.push((await candidateFor(reviewed, ordinal)).payloadDigest);
  }
  const later = new AutomationJobsDatabase({ indexedDb: s.indexedDb, databaseName: s.databaseName, now: () => 100_000_000,
    readProject: async () => s.project });
  await later.recoverStaleRunning();
  expect((await s.database.load('method-job')).job).toMatchObject({ status: 'interrupted', lease: null });
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = s.indexedDb.open(s.databaseName); open.onsuccess = () => resolve(open.result); open.onerror = () => reject(open.error);
  });
  for (let n = 0; n < 4; n += 1) {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([AUTOMATION_JOB_ITEMS_STORE], 'readwrite'); const items = tx.objectStore(AUTOMATION_JOB_ITEMS_STORE);
      const get = items.get(['method-job', HELD + n]);
      get.onsuccess = () => { items.put({ ...get.result, status: 'skipped', startedAt: 1, endedAt: 2, skipReason: 'Margin text.', needsCheck: true,
        methodFailureJson: marginFailure('margin-text') }); };
      tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error);
    });
  }
  db.close();
  return { ...reviewed, raw, payloads };
}
type Stopped = Awaited<ReturnType<typeof stoppedRun>>;
const review = (database: AutomationJobsDatabase, n: number) => database.updateReviewedMethodFailure('method-job', HELD + n,
  { kind: 'margin-text-leave-out', marginText: {} } as never, marginFailure('margin-text'), marginFailure('subject-cut'), 'Subject cut.');
const raster = (s: Stopped, n: number, database: AutomationJobsDatabase = s.database) => {
  const receipt = { failures: ['raster-check-failed'], pixelDigest: projectMethodSource(s.plan.projectMethod!.targets[n]!).pixelDigest };
  return database.recordMethodRasterFailure(s.plan, 'method-job', n, s.payloads[n]!, receipt as never, 'Full size check failed.');
};
/** JSON.stringify calls on the plan's own target ids while `run` runs: a plan serialisation touches every one. */
async function planStringifyCalls(s: Stopped, run: () => Promise<unknown>) {
  const ids = new Set(s.plan.projectMethod!.targets.map(target => target.documentRefId));
  const spy = vi.spyOn(JSON, 'stringify');
  try { await run(); return spy.mock.calls.filter(([value]) => typeof value === 'string' && ids.has(value)).length; }
  finally { spy.mockRestore(); }
}

it('Review failure update and raster check: no plan serialisation, no full decode outside the transaction', async () => {
  const s = await stoppedRun();
  const targets = s.plan.projectMethod!.targets.length;
  expect(await review(s.database, 0)).toMatchObject({ status: 'updated' });
  expect(await raster(s, 0)).toMatchObject({ status: 'updated' });
  fullDecodes.mockClear();
  let result: unknown;
  const reviewCalls = await planStringifyCalls(s, async () => { result = await review(s.database, 1); });
  expect(result).toMatchObject({ status: 'updated' });
  const rasterCalls = await planStringifyCalls(s, async () => { result = await raster(s, 1); });
  expect(result).toMatchObject({ status: 'updated' });
  expect(fullDecodes).not.toHaveBeenCalled();
  // One serialisation would touch every target id; a few per-photo ids are stringified by code that does not walk it.
  expect(reviewCalls).toBeLessThan(targets / 4);
  expect(rasterCalls).toBeLessThan(targets / 4);
  s.raw.close();
}, 180_000);

it('Review failure update refuses a plan changed between its pre-check read and its write', async () => {
  const s = await stoppedRun();
  const original = await s.raw.getJob();
  const changed = structuredClone(original);
  (changed.plan as StoredPlan).projectMethod.targets[4]!.revisionAtAdd = 7;
  expect(types.decodeAutomationJobRecord(changed)).not.toBeNull();
  // `readProject` runs under the photo lock after the pre-check read and before the write transaction.
  let swaps = 0;
  const racing = new AutomationJobsDatabase({ indexedDb: s.indexedDb, databaseName: s.databaseName, now: () => 200_000_000,
    readProject: async () => { swaps += 1; await s.raw.putJob(changed); return s.project; } });
  expect(await review(racing, 0)).toEqual({ status: 'invalid-transition' });
  expect(swaps).toBe(1);
  // The held row still carries the failure it had: nothing was written.
  const held = (await s.raw.items()).find(row => (row as { ordinal: number }).ordinal === HELD) as { methodFailureJson?: string };
  expect(held.methodFailureJson).toBe(marginFailure('margin-text'));
  expect(JSON.stringify((await s.raw.getJob()).plan)).toBe(JSON.stringify(changed.plan));
  // The raster check refuses a stored plan that is no longer the caller's.
  expect(await raster(s, 0)).toEqual({ status: 'invalid-transition' });
  await s.raw.putJob(original);
  expect(await raster(s, 0)).toMatchObject({ status: 'updated' });
  s.raw.close();
}, 180_000);
