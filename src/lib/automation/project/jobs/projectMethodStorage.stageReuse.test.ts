import { afterEach, expect, it, vi } from 'vitest';
import { sampleTestSources } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { AUTOMATION_JOB_ITEMS_STORE, AUTOMATION_JOBS_STORE, AUTOMATION_METHOD_CANDIDATES_STORE, AutomationJobsDatabase } from './database';
import { createMethodCandidateRecord } from './projectMethodCandidate';
import { projectMethodTargetHead } from './projectMethodPlan';
import { prepareProjectMethodItem } from './projectMethodPrepareItem';
import { methodJobTestSetup } from './projectMethodTestFixtures';
import { projectMethodSource } from './projectMethodTypes';
import * as types from './types';

// Every full record decode also decodes the plan, so counting these counts plan decodes.
vi.mock('./types', async (original) => {
  const actual = await original<typeof import('./types')>();
  return {
    ...actual,
    decodeAutomationJobRecord: vi.fn(actual.decodeAutomationJobRecord),
    decodeAutomationJobRecordWithDecodedPlan: vi.fn(actual.decodeAutomationJobRecordWithDecodedPlan),
  };
});

const fullDecodes = vi.mocked(types.decodeAutomationJobRecord);
const provenDecodes = vi.mocked(types.decodeAutomationJobRecordWithDecodedPlan);
afterEach(() => { fullDecodes.mockClear(); provenDecodes.mockClear(); });

type Setup = Awaited<ReturnType<typeof methodJobTestSetup>>;
type Prepared = Extract<Awaited<ReturnType<typeof prepareProjectMethodItem>>, { kind: 'passed' }>['result'];
const preparedCache = new Map<string, Prepared>();

async function setup(extra = 40) {
  const [sample] = await sampleTestSources(1);
  const extraSources = Array.from({ length: extra }, (_, index) => ({ ...sample!, identity: `photo-${index + 3}` }));
  let clock = 1_000;
  const s = await methodJobTestSetup(() => clock++, false, extraSources);
  const claim = await s.database.claim('method-job', 'tab', 3_600_000);
  if (claim.status !== 'claimed') throw new Error('Expected a claim.');
  return { ...s, fence: claim.fence, plan: claim.job.plan };
}

/** A fresh candidate record for `ordinal` (staging takes ownership of a record's encoded planes). */
async function candidateFor(s: Setup & { plan: types.AutomationJobPlan }, ordinal: number) {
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
  return createMethodCandidateRecord('method-job', ordinal, structuredClone(result), undefined, projectMethodTargetHead(target));
}

async function stage(s: Awaited<ReturnType<typeof setup>>, ordinal: number, database: AutomationJobsDatabase = s.database) {
  return database.stageNextMethodItem('method-job', s.fence, await candidateFor(s, ordinal), s.plan);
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

it('decodes the plan once per job, not once per staged photo', async () => {
  const s = await setup();
  expect(types.utf8AutomationBytes(s.plan)).toBeGreaterThan(16 * 1024);
  // The first stage proves the stored plan with the full decoder; the write it validates reuses that plan.
  fullDecodes.mockClear();
  expect(await stage(s, 0)).toMatchObject({ status: 'updated' });
  expect(fullDecodes).toHaveBeenCalledTimes(1);
  const perStage: number[] = [];
  for (let ordinal = 1; ordinal < 6; ordinal += 1) {
    const record = await candidateFor(s, ordinal);
    fullDecodes.mockClear(); provenDecodes.mockClear();
    expect(await s.database.stageNextMethodItem('method-job', s.fence, record, s.plan)).toMatchObject({ status: 'updated' });
    perStage.push(fullDecodes.mock.calls.length);
    // Read and validate-before-write still decode the rest of the record.
    expect(provenDecodes.mock.calls.length).toBe(2);
  }
  expect(perStage).toEqual([0, 0, 0, 0, 0]);
}, 120_000);

it('writes the same rows as a stage that decodes every plan in full, and stages on rows written before the change', async () => {
  const hot = await setup();
  const cold = await setup();
  for (let ordinal = 0; ordinal < 5; ordinal += 1) {
    expect(await stage(hot, ordinal)).toMatchObject({ status: 'updated' });
    // A fresh instance per stage has no proven plan: every read takes the full decoder (main's path), on a row the
    // previous instance wrote.
    const fresh = new AutomationJobsDatabase({ indexedDb: cold.indexedDb, databaseName: cold.databaseName, now: () => 1_100 + ordinal,
      readProject: async () => cold.project });
    fullDecodes.mockClear();
    expect(await stage(cold, ordinal, fresh)).toMatchObject({ status: 'updated' });
    expect(fullDecodes).toHaveBeenCalled();
  }
  const hotRows = await rawStore(hot.indexedDb, hot.databaseName), coldRows = await rawStore(cold.indexedDb, cold.databaseName);
  const hotJob = await hotRows.getJob(), coldJob = await coldRows.getJob();
  expect(JSON.stringify(hotJob.plan)).toBe(JSON.stringify(coldJob.plan));
  expect(hotJob.plan).toEqual(hot.submission.plan);
  expect(hotJob.batchSummary).toEqual(coldJob.batchSummary);
  expect(JSON.stringify(hotJob.artifacts)).toBe(JSON.stringify(coldJob.artifacts));
  const strip = (rows: unknown[]) => JSON.stringify(rows.map(row => ({ ...(row as object), startedAt: 0, endedAt: 0 })));
  expect(strip(await hotRows.items())).toBe(strip(await coldRows.items()));
  expect(await hotRows.candidateKeys()).toEqual(await coldRows.candidateKeys());
  hotRows.close(); coldRows.close();
}, 180_000);

it.each([
  ['a NaN where a number was', (target: Record<string, unknown>) => { target.revisionAtAdd = Number.NaN; }],
  ['a Date where a string was', (target: Record<string, unknown>) => { target.documentRefId = new Date(0); }],
  ['an unknown key', (target: Record<string, unknown>) => { target.unexpected = 'x'; }],
])('refuses a stored plan tampered with %s after the plan was proven', async (_label, tamper) => {
  const s = await setup();
  expect(await stage(s, 0)).toMatchObject({ status: 'updated' });
  const raw = await rawStore(s.indexedDb, s.databaseName);
  const original = await raw.getJob();
  const tampered = structuredClone(original);
  tamper((tampered.plan as StoredPlan).projectMethod.targets[4]!);
  expect(types.decodeAutomationJobRecord(tampered)).toBeNull();
  await raw.putJob(tampered);
  fullDecodes.mockClear();
  expect((await stage(s, 1)).status).not.toBe('updated');
  expect(fullDecodes).toHaveBeenCalled();
  // Nothing was written: no candidate row for photo 1 and the row is still the tampered one.
  expect(await raw.candidateKeys()).toEqual(['method:method-job:0', 'method-candidate-storage-total-v1'].sort());
  expect(JSON.stringify((await raw.getJob()).batchSummary)).toBe(JSON.stringify(tampered.batchSummary));
  await raw.putJob(original);
  expect(await stage(s, 1)).toMatchObject({ status: 'updated' });
  raw.close();
}, 120_000);

it('refuses a corrupt record around a proven plan', async () => {
  const s = await setup();
  expect(await stage(s, 0)).toMatchObject({ status: 'updated' });
  const raw = await rawStore(s.indexedDb, s.databaseName);
  const original = await raw.getJob();
  const corrupt = structuredClone(original);
  (corrupt.batchSummary as Record<string, unknown>).completed = -1;
  expect(types.decodeAutomationJobRecord(corrupt)).toBeNull();
  await raw.putJob(corrupt);
  fullDecodes.mockClear(); provenDecodes.mockClear();
  expect((await stage(s, 1)).status).not.toBe('updated');
  // The proven path was taken (no plan decode) and its non-plan checks refused the row.
  expect(fullDecodes).not.toHaveBeenCalled();
  expect(provenDecodes).toHaveBeenCalled();
  expect(await raw.candidateKeys()).toEqual(['method:method-job:0', 'method-candidate-storage-total-v1'].sort());
  await raw.putJob(original);
  expect(await stage(s, 1)).toMatchObject({ status: 'updated' });
  raw.close();
}, 120_000);

it('fully decodes a plan that changed but is still valid, and keeps fencing and transition results', async () => {
  const s = await setup();
  expect(await stage(s, 0)).toMatchObject({ status: 'updated' });
  const raw = await rawStore(s.indexedDb, s.databaseName);
  const changed = structuredClone(await raw.getJob());
  // Same content, different key order: valid, but not the proven plan.
  const target = (changed.plan as StoredPlan).projectMethod.targets[4]!;
  (changed.plan as StoredPlan).projectMethod.targets[4] = Object.fromEntries(Object.entries(target).reverse());
  expect(types.decodeAutomationJobRecord(changed)).not.toBeNull();
  await raw.putJob(changed);
  fullDecodes.mockClear();
  expect(await stage(s, 1)).toMatchObject({ status: 'updated' });
  expect(fullDecodes).toHaveBeenCalled();
  raw.close();
  // Out-of-turn, repeated and stale-fence stages answer exactly as before.
  expect(await stage(s, 4)).toEqual({ status: 'invalid-transition' });
  expect(await stage(s, 1)).toEqual({ status: 'invalid-transition' });
  expect(await s.database.stageNextMethodItem('method-job', { ...s.fence, fencingEpoch: s.fence.fencingEpoch + 1 }, await candidateFor(s, 2), s.plan))
    .toEqual({ status: 'fenced' });
}, 120_000);

it('never lets a caller change the plan the next stage writes', async () => {
  const s = await setup();
  const changed: string[] = [];
  for (let ordinal = 0; ordinal < 4; ordinal += 1) {
    const result = await stage(s, ordinal);
    if (result.status !== 'updated') throw new Error('Expected an update.');
    const target = result.job.plan.projectMethod!.targets[4] as { documentRefId: string };
    if (!Object.isFrozen(target)) { target.documentRefId = `changed-by-caller-${ordinal}`; changed.push(target.documentRefId); }
  }
  expect(changed.length).toBeGreaterThanOrEqual(2);
  const raw = await rawStore(s.indexedDb, s.databaseName);
  expect((await raw.getJob()).plan).toEqual(s.submission.plan);
  raw.close();
}, 120_000);
