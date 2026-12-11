import { afterEach, expect, it, vi } from 'vitest';
import { sampleTestSources } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { AUTOMATION_JOB_ITEMS_STORE, AUTOMATION_JOBS_STORE, AutomationJobsDatabase, sameStoredPlanValue } from './database';
import { methodJobTestSetup } from './projectMethodTestFixtures';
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

async function setup(extra = 40) {
  const [sample] = await sampleTestSources(1);
  const extraSources = Array.from({ length: extra }, (_, index) => ({ ...sample!, identity: `photo-${index + 3}` }));
  let clock = 1_000;
  const s = await methodJobTestSetup(() => clock++, false, extraSources);
  const claim = await s.database.claim('method-job', 'tab', 3_600_000);
  if (claim.status !== 'claimed') throw new Error('Expected a claim.');
  return { ...s, fence: claim.fence };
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
    close: () => db.close(),
  };
}

type StoredPlan = { projectMethod: { targets: Array<Record<string, unknown>> } };

it('decodes the plan once per job, not once per settled photo', async () => {
  const s = await setup();
  // The first settle proves the stored plan with the full decoder; the write it validates reuses that plan.
  fullDecodes.mockClear();
  expect(await s.database.skipNextMethodItem('method-job', s.fence, 0, 'Needs a check.')).toMatchObject({ status: 'updated' });
  expect(fullDecodes).toHaveBeenCalledTimes(1);
  const perSettle: number[] = [];
  for (let ordinal = 1; ordinal < 8; ordinal += 1) {
    fullDecodes.mockClear(); provenDecodes.mockClear();
    expect(await s.database.skipNextMethodItem('method-job', s.fence, ordinal, 'Needs a check.')).toMatchObject({ status: 'updated' });
    perSettle.push(fullDecodes.mock.calls.length);
    // Read and validate-before-write still decode the rest of the record.
    expect(provenDecodes.mock.calls.length).toBe(2);
  }
  expect(perSettle).toEqual([0, 0, 0, 0, 0, 0, 0]);
  // The uncertain path takes the same settle.
  fullDecodes.mockClear();
  expect(await s.database.markItemUncertain('method-job', s.fence, 8, 'Unsure.', true)).toMatchObject({ status: 'updated' });
  expect(fullDecodes).not.toHaveBeenCalled();
});

it('writes the same rows as a settle that decodes every plan in full, and reads rows written before the change', async () => {
  const hot = await setup();
  const cold = await setup();
  for (let ordinal = 0; ordinal < 6; ordinal += 1) {
    expect(await hot.database.skipNextMethodItem('method-job', hot.fence, ordinal, 'Needs a check.')).toMatchObject({ status: 'updated' });
    // A fresh instance per settle has no proven plan: every read takes the full decoder (main's path), on a row the
    // previous instance wrote.
    const fresh = new AutomationJobsDatabase({ indexedDb: cold.indexedDb, databaseName: cold.databaseName, now: () => 1_100 + ordinal,
      readProject: async () => cold.project });
    fullDecodes.mockClear();
    expect(await fresh.skipNextMethodItem('method-job', cold.fence, ordinal, 'Needs a check.')).toMatchObject({ status: 'updated' });
    expect(fullDecodes).toHaveBeenCalled();
  }
  const hotRows = await rawStore(hot.indexedDb, hot.databaseName), coldRows = await rawStore(cold.indexedDb, cold.databaseName);
  const hotJob = await hotRows.getJob(), coldJob = await coldRows.getJob();
  expect(JSON.stringify(hotJob.plan)).toBe(JSON.stringify(coldJob.plan));
  expect(hotJob.plan).toEqual(hot.submission.plan);
  expect(hotJob.batchSummary).toEqual(coldJob.batchSummary);
  const strip = (rows: unknown[]) => JSON.stringify(rows.map(row => ({ ...(row as object), startedAt: 0, endedAt: 0 })));
  expect(strip(await hotRows.items())).toBe(strip(await coldRows.items()));
  hotRows.close(); coldRows.close();
});

it.each([
  ['a NaN where a number was', (target: Record<string, unknown>) => { target.revisionAtAdd = Number.NaN; }],
  ['a Date where a string was', (target: Record<string, unknown>) => { target.documentRefId = new Date(0); }],
  ['an unknown key', (target: Record<string, unknown>) => { target.unexpected = 'x'; }],
  ['a bearer-labelled value', (target: Record<string, unknown>) => { target.documentRefId = 'Bearer sk-abcdefghijklmnopqrstuvwxyz0123456789'; }],
])('refuses a stored plan tampered with %s after the plan was proven', async (_label, tamper) => {
  const s = await setup();
  expect(await s.database.skipNextMethodItem('method-job', s.fence, 0, 'Needs a check.')).toMatchObject({ status: 'updated' });
  const raw = await rawStore(s.indexedDb, s.databaseName);
  const original = await raw.getJob();
  const tampered = structuredClone(original);
  tamper((tampered.plan as StoredPlan).projectMethod.targets[4]!);
  expect(types.decodeAutomationJobRecord(tampered)).toBeNull();
  expect(sameStoredPlanValue(tampered.plan, original.plan)).toBe(false);
  await raw.putJob(tampered);
  fullDecodes.mockClear();
  expect(await s.database.skipNextMethodItem('method-job', s.fence, 1, 'Needs a check.')).toEqual({ status: 'corrupt' });
  expect(fullDecodes).toHaveBeenCalled();
  // Nothing was written: the item is still pending and the row is still the tampered one.
  expect((await s.database.loadItemWithJob('method-job', 1)).item?.status).toBe('pending');
  await raw.putJob(original);
  expect(await s.database.skipNextMethodItem('method-job', s.fence, 1, 'Needs a check.')).toMatchObject({ status: 'updated' });
  raw.close();
});

it('fully decodes a plan that changed but is still valid, and keeps fencing and transition results', async () => {
  const s = await setup();
  expect(await s.database.skipNextMethodItem('method-job', s.fence, 0, 'Needs a check.')).toMatchObject({ status: 'updated' });
  const raw = await rawStore(s.indexedDb, s.databaseName);
  const changed = structuredClone(await raw.getJob());
  // Same content, different key order: valid, but not the proven plan.
  const target = (changed.plan as StoredPlan).projectMethod.targets[4]!;
  (changed.plan as StoredPlan).projectMethod.targets[4] = Object.fromEntries(Object.entries(target).reverse());
  expect(types.decodeAutomationJobRecord(changed)).not.toBeNull();
  await raw.putJob(changed);
  fullDecodes.mockClear();
  expect(await s.database.skipNextMethodItem('method-job', s.fence, 1, 'Needs a check.')).toMatchObject({ status: 'updated' });
  expect(fullDecodes).toHaveBeenCalled();
  raw.close();
  // Out-of-turn, stale-fence and repeated settles answer exactly as before.
  expect(await s.database.skipNextMethodItem('method-job', s.fence, 5, 'Needs a check.')).toEqual({ status: 'invalid-transition' });
  expect(await s.database.skipNextMethodItem('method-job', s.fence, 1, 'Needs a check.')).toEqual({ status: 'invalid-transition' });
  expect(await s.database.skipNextMethodItem('method-job', { ...s.fence, fencingEpoch: s.fence.fencingEpoch + 1 }, 2, 'Needs a check.'))
    .toEqual({ status: 'fenced' });
  expect(await s.database.skipNextMethodItem('missing-job', s.fence, 0, 'Needs a check.')).toEqual({ status: 'missing' });
});

it('never lets a caller change the plan the next settle writes', async () => {
  const s = await setup();
  const changed: string[] = [];
  for (let ordinal = 0; ordinal < 5; ordinal += 1) {
    const result = await s.database.skipNextMethodItem('method-job', s.fence, ordinal, 'Needs a check.');
    if (result.status !== 'updated') throw new Error('Expected an update.');
    // A decoded plan may come back frozen; a proven one is the transaction's own copy and can be written to.
    const target = result.job.plan.projectMethod!.targets[4] as { documentRefId: string };
    if (!Object.isFrozen(target)) { target.documentRefId = `changed-by-caller-${ordinal}`; changed.push(target.documentRefId); }
  }
  expect(changed.length).toBeGreaterThanOrEqual(3);
  const raw = await rawStore(s.indexedDb, s.databaseName);
  expect((await raw.getJob()).plan).toEqual(s.submission.plan);
  raw.close();
});

it('compares stored plans strictly', () => {
  const plan = { a: [1, { b: 'x', c: null }], d: -0 };
  expect(sameStoredPlanValue(plan, structuredClone(plan))).toBe(true);
  expect(sameStoredPlanValue({ ...plan, d: 0 }, plan)).toBe(false);
  expect(sameStoredPlanValue({ d: -0, a: plan.a }, plan)).toBe(false);
  expect(sameStoredPlanValue({ ...plan, a: [1, { b: 'x', c: undefined }] }, plan)).toBe(false);
  expect(sameStoredPlanValue({ ...plan, a: [1, { b: 'x' }] }, plan)).toBe(false);
  // eslint-disable-next-line no-sparse-arrays
  expect(sameStoredPlanValue({ ...plan, a: [, { b: 'x', c: null }] }, { ...plan, a: [undefined, { b: 'x', c: null }] })).toBe(false);
  expect(sameStoredPlanValue({ ...plan, a: [1, new Map()] }, { ...plan, a: [1, {}] })).toBe(false);
  expect(sameStoredPlanValue({ n: Number.NaN }, { n: null })).toBe(false);
  expect(sameStoredPlanValue(Object.assign([1], { extra: 1 }), [1])).toBe(false);
});
