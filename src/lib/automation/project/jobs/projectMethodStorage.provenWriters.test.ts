import { afterEach, expect, it, vi } from 'vitest';
import { sampleTestSources } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import type { LocalMethodReceipt } from '@/lib/automation/generalImage/methodLocalRunner';
import { AUTOMATION_JOB_ITEMS_STORE, AUTOMATION_JOBS_STORE, AutomationJobsDatabase } from './database';
import { createMethodCandidateRecord } from './projectMethodCandidate';
import { projectMethodTargetHead } from './projectMethodPlan';
import { prepareProjectMethodItem } from './projectMethodPrepareItem';
import { methodJobTestSetup } from './projectMethodTestFixtures';
import { projectMethodSource, type ProjectMethodKeepJournal } from './projectMethodTypes';
import * as types from './types';

// The writers other than staging (p-stagereuse) reuse a proven plan too. Every full record decode also decodes the
// plan, so counting `decodeAutomationJobRecord` counts plan decodes.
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

const JOB = 'method-job';
const STAGED = 5;
const HELD = 10;
const DIGEST = 'c'.repeat(64);
type Prepared = Extract<Awaited<ReturnType<typeof prepareProjectMethodItem>>, { kind: 'passed' }>['result'];
const preparedCache = new Map<string, Prepared>();

async function rawStore(indexedDb: IDBFactory, name: string) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDb.open(name); open.onsuccess = () => resolve(open.result); open.onerror = () => reject(open.error);
  });
  const run = <T>(store: string, body: (store: IDBObjectStore) => IDBRequest<T>) => new Promise<T>((resolve, reject) => {
    const tx = db.transaction([store], 'readwrite'); const request = body(tx.objectStore(store));
    tx.oncomplete = () => resolve(request.result); tx.onerror = () => reject(tx.error);
  });
  return {
    getJob: () => run<Record<string, unknown>>(AUTOMATION_JOBS_STORE, store => store.get(JOB)),
    putJob: (row: unknown) => run(AUTOMATION_JOBS_STORE, store => store.put(row)),
    getItem: (ordinal: number) => run<Record<string, unknown>>(AUTOMATION_JOB_ITEMS_STORE, store => store.get([JOB, ordinal])),
    putItem: (row: unknown) => run(AUTOMATION_JOB_ITEMS_STORE, store => store.put(row)),
    items: () => run<unknown[]>(AUTOMATION_JOB_ITEMS_STORE, store => store.getAll()),
    close: () => db.close(),
  };
}

/**
 * A Look run of `extra + 3` photos with photos 0..STAGED-1 staged. `stopped` recovers it to an interrupted run with
 * no lease (the state Review, Keep and raster checks write in); otherwise the run stays claimed.
 */
async function setup(stopped: boolean, options: { readonly extra?: number; readonly reviewDrafts?: boolean } = {}) {
  // Runs over 256 photos are Review-draft runs (MAX_PROJECT_METHOD_TARGETS), so a large run is submitted as one.
  const large = (options.extra ?? 40) + 3 > 256;
  const [sample] = await sampleTestSources(1);
  const extraSources = Array.from({ length: options.extra ?? 40 }, (_, index) => ({ ...sample!, identity: `photo-${index + 3}` }));
  const clock = { now: 1_000 };
  const s = await methodJobTestSetup(() => clock.now++, false, extraSources, large ? { targetEdge: 32, sourceScale: 1 } : undefined);
  const raw = await rawStore(s.indexedDb, s.databaseName);
  if (options.reviewDrafts && !large) {
    const job = await raw.getJob();
    (job.plan as { projectMethod: Record<string, unknown> }).projectMethod.reviewDrafts = true;
    await raw.putJob(job);
  }
  const claim = await s.database.claim(JOB, 'tab', 3_600_000);
  if (claim.status !== 'claimed') throw new Error('Expected a claim.');
  const plan = claim.job.plan;
  for (let ordinal = 0; ordinal < STAGED; ordinal += 1) {
    const target = plan.projectMethod!.targets[ordinal]!;
    const key = s.sources[ordinal]!.identity;
    let result = preparedCache.get(key);
    if (!result) {
      const prepared = await prepareProjectMethodItem({ source: s.sources[ordinal]!, expected: projectMethodSource(target),
        definition: s.version.definition, parameters: s.proof.parameters, markSet: null, assertActive: () => undefined });
      if (prepared.kind !== 'passed') throw new Error('Expected a candidate.');
      result = prepared.result;
      preparedCache.set(key, result);
    }
    const record = await createMethodCandidateRecord(JOB, ordinal, structuredClone(result), undefined, projectMethodTargetHead(target));
    expect(await s.database.stageNextMethodItem(JOB, claim.fence, record, plan)).toMatchObject({ status: 'updated' });
  }
  if (stopped) {
    clock.now += 10_000_000;
    await s.database.recoverStaleRunning();
    expect((await s.database.load(JOB)).job).toMatchObject({ status: 'interrupted', lease: null });
  }
  /** A database instance with no proven plan: every read takes the full decoder, as main did. */
  const fresh = () => new AutomationJobsDatabase({ indexedDb: s.indexedDb, databaseName: s.databaseName, now: () => clock.now++,
    readProject: async () => s.project });
  const staged = await Promise.all(Array.from({ length: STAGED }, (_, ordinal) => raw.getItem(ordinal)));
  return { ...s, fence: claim.fence, plan, raw, clock, fresh, staged };
}
type Setup = Awaited<ReturnType<typeof setup>>;

const intent = (ordinal: number): ProjectMethodKeepJournal => ({ operationId: `op-${ordinal}`, state: 'intent', retryFrom: null } as ProjectMethodKeepJournal);
const marginFailure = (token: string) => JSON.stringify({ failures: [token], pixelDigest: DIGEST });

interface WriterCase {
  readonly name: string;
  readonly stopped: boolean;
  readonly reviewDrafts?: boolean;
  /** State the nth write needs, written raw before any write (never through the writers under test). */
  readonly prepare?: (s: Setup) => Promise<void>;
  /** The nth write of this kind (n = 0, 1, 2, ...), each on its own photo where the write is one-shot. */
  readonly write: (s: Setup, n: number, database: AutomationJobsDatabase) => Promise<{ status: string }>;
  /** Full decodes the write makes outside its transaction (Review's pre-check `load`), which this lane leaves alone. */
  readonly outsideDecodes?: number;
}

const cases: WriterCase[] = [
  {
    name: 'mark learning (ok)', stopped: false,
    write: (s, n, database) => database.recordProjectMethodMarkLearning(JOB, s.fence,
      { status: 'ok', photoSetDigest: 'a'.repeat(64), markSetDigest: n.toString(16).padStart(64, 'b') }, false),
  },
  {
    name: 'mark learning (failed)', stopped: false,
    write: (s, n, database) => database.failProjectMethodMarkLearning(JOB, s.fence, 'a'.repeat(64), `Mark scan failed ${n}`,
      'Marks could not be checked.', JSON.stringify({ failures: ['mark-check-failed'] })),
  },
  {
    name: 'Keep journal (intent)', stopped: true,
    write: (_s, n, database) => database.writeMethodKeepJournal(JOB, n, null, intent(n)),
  },
  {
    name: 'Keep intent release', stopped: true,
    prepare: async (s) => {
      for (let ordinal = 0; ordinal < STAGED; ordinal += 1) {
        const item = await s.raw.getItem(ordinal);
        await s.raw.putItem({ ...item, methodKeep: intent(ordinal) });
      }
    },
    write: (_s, n, database) => database.releaseMethodKeepIntent(JOB, n, intent(n)),
  },
  {
    name: 'raster failure', stopped: true, reviewDrafts: true,
    write: async (s, n, database) => {
      // The caller's plan and payload digest, as the raster check holds them (read before any tampering below).
      const target = s.plan.projectMethod!.targets[n]!;
      const payloadDigest = (s.staged[n]!.methodResult as { payloadDigest: string }).payloadDigest;
      const receipt = { failures: ['raster-check-failed'], pixelDigest: projectMethodSource(target).pixelDigest } as unknown as LocalMethodReceipt;
      return database.recordMethodRasterFailure(s.plan, JOB, n, payloadDigest, receipt, 'Full size check failed.');
    },
  },
  {
    name: 'Review failure update', stopped: true,
    prepare: async (s) => {
      for (let n = 0; n < STAGED; n += 1) {
        const item = await s.raw.getItem(HELD + n);
        await s.raw.putItem({ ...item, status: 'skipped', startedAt: 1, endedAt: 2, skipReason: 'Margin text.', needsCheck: true,
          methodFailureJson: marginFailure('margin-text') });
      }
    },
    outsideDecodes: 1,
    write: (_s, n, database) => database.updateReviewedMethodFailure(JOB, HELD + n,
      { kind: 'margin-text-leave-out', marginText: {} } as never, marginFailure('margin-text'), marginFailure('subject-cut'), 'Subject cut.'),
  },
];

type StoredPlan = { projectMethod: { targets: Array<Record<string, unknown>> } };

it.each(cases)('$name: reuses the proven plan; tampered and corrupt rows are refused, a changed plan is decoded in full', async (writer) => {
  const s = await setup(writer.stopped, writer);
  await writer.prepare?.(s);
  expect(types.utf8AutomationBytes(s.plan)).toBeGreaterThan(16 * 1024);
  // Staging already proved the stored plan in this instance; the first write of this kind reads it as proven too.
  expect(await writer.write(s, 0, s.database)).toMatchObject({ status: 'updated' });
  // The next write reads the stored plan as proven, and validates what it writes without decoding the plan again.
  fullDecodes.mockClear(); provenDecodes.mockClear();
  expect(await writer.write(s, 1, s.database)).toMatchObject({ status: 'updated' });
  const reuseFull = fullDecodes.mock.calls.length;
  expect(provenDecodes).toHaveBeenCalled();

  const original = await s.raw.getJob();
  const unchanged = JSON.stringify(original);
  // Tampered plan (a NaN the decoder refuses): the full decoder runs and nothing is written.
  const tampered = structuredClone(original);
  (tampered.plan as StoredPlan).projectMethod.targets[4]!.revisionAtAdd = Number.NaN;
  expect(types.decodeAutomationJobRecord(tampered)).toBeNull();
  await s.raw.putJob(tampered);
  fullDecodes.mockClear();
  expect((await writer.write(s, 2, s.database)).status).not.toBe('updated');
  expect(fullDecodes).toHaveBeenCalled();
  expect((await s.raw.getJob()).updatedAt).toBe(tampered.updatedAt);
  // Corrupt record around the proven plan: refused, nothing written.
  const corrupt = structuredClone(original);
  (corrupt.batchSummary as Record<string, unknown>).completed = -1;
  expect(types.decodeAutomationJobRecord(corrupt)).toBeNull();
  await s.raw.putJob(corrupt);
  expect((await writer.write(s, 2, s.database)).status).not.toBe('updated');
  expect(JSON.stringify(await s.raw.getJob())).toBe(JSON.stringify(corrupt));
  // A plan that changed but is still valid (same content, other key order) is decoded in full and written.
  await s.raw.putJob(original);
  expect(JSON.stringify(await s.raw.getJob())).toBe(unchanged);
  const changed = structuredClone(original);
  const target = (changed.plan as StoredPlan).projectMethod.targets[4]!;
  (changed.plan as StoredPlan).projectMethod.targets[4] = Object.fromEntries(Object.entries(target).reverse());
  await s.raw.putJob(changed);
  fullDecodes.mockClear();
  expect(await writer.write(s, 2, s.database)).toMatchObject({ status: 'updated' });
  expect(fullDecodes).toHaveBeenCalled();
  // The written row keeps the changed plan exactly as stored.
  expect(JSON.stringify((await s.raw.getJob()).plan)).toBe(JSON.stringify(changed.plan));
  s.raw.close();
  // Asserted last so a regression still shows the guard results above.
  expect(reuseFull).toBe(writer.outsideDecodes ?? 0);
}, 180_000);

it.each(cases)('$name: writes the same rows as main\'s full-decode path, on rows written before the change', async (writer) => {
  const hot = await setup(writer.stopped, writer);
  const cold = await setup(writer.stopped, writer);
  await writer.prepare?.(hot);
  await writer.prepare?.(cold);
  // Align the two clocks so `updatedAt` values compare.
  const start = Math.max(hot.clock.now, cold.clock.now);
  hot.clock.now = start; cold.clock.now = start;
  for (let n = 0; n < 3; n += 1) {
    expect(await writer.write(hot, n, hot.database)).toMatchObject({ status: 'updated' });
    // A fresh instance per write has no proven plan: main's path, reading the row the previous write left.
    expect(await writer.write(cold, n, cold.fresh())).toMatchObject({ status: 'updated' });
  }
  const hotJob = await hot.raw.getJob(), coldJob = await cold.raw.getJob();
  expect(JSON.stringify(hotJob.plan)).toBe(JSON.stringify(coldJob.plan));
  const strip = (job: Record<string, unknown>) => JSON.stringify({ ...job, updatedAt: 0, createdAt: 0, attempts: 0, lease: 0, fencingEpoch: 0 });
  expect(strip(hotJob)).toBe(strip(coldJob));
  const stripItems = (rows: unknown[]) => JSON.stringify(rows.map(row => ({ ...(row as object), startedAt: 0, endedAt: 0 })));
  expect(stripItems(await hot.raw.items())).toBe(stripItems(await cold.raw.items()));
  // Main's decoder reads every row the new path wrote.
  expect(types.decodeAutomationJobRecord(hotJob)).not.toBeNull();
  hot.raw.close(); cold.raw.close();
}, 240_000);

/**
 * Own work per write at 600 photos (opt-in: PROVEN_WRITERS_BENCH=1). Prints, per write kind, the median ms of a
 * write by an instance with a proven plan ('own plan') and by a fresh instance (main's path), and full decodes per write.
 */
it.runIf(process.env.PROVEN_WRITERS_BENCH === '1')('bench: own work per write kind at 600 photos', async () => {
  const rows: string[] = [];
  for (const writer of cases) {
    const s = await setup(writer.stopped, { ...writer, extra: 597 });
    await writer.prepare?.(s);
    expect(await writer.write(s, 0, s.database)).toMatchObject({ status: 'updated' });
    const time = async (n: number, database: AutomationJobsDatabase) => {
      fullDecodes.mockClear();
      const started = performance.now();
      expect(await writer.write(s, n, database)).toMatchObject({ status: 'updated' });
      return { ms: performance.now() - started, decodes: fullDecodes.mock.calls.length };
    };
    const own = [await time(1, s.database), await time(2, s.database)];
    const fresh = [];
    for (const n of [3, 4]) { const database = s.fresh(); await database.load(JOB); fresh.push(await time(n, database)); }
    const avg = (values: number[]) => (values.reduce((a, b) => a + b, 0) / values.length).toFixed(1);
    rows.push(`${writer.name.padEnd(28)} own plan ${avg(own.map(r => r.ms)).padStart(7)} ms (${own[0]!.decodes} full decodes)`
      + `  fresh ${avg(fresh.map(r => r.ms)).padStart(7)} ms (${fresh[0]!.decodes} full decodes)`);
    s.raw.close();
  }
  console.log(`targets=600\n${rows.join('\n')}`);
}, 900_000);
