import { afterEach, expect, it, vi } from 'vitest';
import { sampleTestSources } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { methodJobTestSetup } from './projectMethodTestFixtures';
import { ProjectMethodBatchPool } from './projectMethodBatchPool';
import { readProjectMethodPlan } from './projectMethodPlan';
import { applyProjectMethodItems } from './projectMethodApplyParallel';
import { decodeAutomationJobPlan, decodeAutomationJobRecord } from './types';

// Counts full plan decodes: the project-method scope decoder runs once per uncached plan decode.
const scopeDecodes = vi.hoisted(() => ({ count: 0 }));
vi.mock('./projectMethodTypes', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./projectMethodTypes')>();
  return { ...actual, decodeProjectMethodScope: (value: unknown) => { scopeDecodes.count += 1; return actual.decodeProjectMethodScope(value); } };
});

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

async function setup(total: number) {
  const [sample] = await sampleTestSources(1);
  const extra = Array.from({ length: total - 3 }, (_, index) => ({ ...sample!, identity: `catalogue-photo-${index + 3}` }));
  const s = await methodJobTestSetup(() => 1_000, false, extra, { targetEdge: 32, sourceScale: 1 });
  const claim = await s.database.claim('method-job', 'tab', 10_000);
  if (claim.status !== 'claimed') throw new Error('Expected the job to claim.');
  return { s, claim };
}

async function plansDecodedDuringApply(total: number): Promise<number> {
  const { s, claim } = await setup(total);
  const parsed = await readProjectMethodPlan(claim.job.plan);
  vi.stubGlobal('navigator', { hardwareConcurrency: 8 });
  vi.spyOn(ProjectMethodBatchPool.prototype, 'prepare').mockImplementation(async () => ({ kind: 'skip', reason: 'Needs a closer look' }));
  const before = scopeDecodes.count;
  await applyProjectMethodItems({
    parsed, job: claim.job, fence: claim.fence, database: s.database, readProject: async () => s.project,
    browserWorker: { ensureReadPermission: async () => false }, capabilitySessions: new Map(), effectiveMarkSet: null,
    photoSetDigest: '0'.repeat(64), markCheckError: null, guard: { assertActive: () => undefined },
  });
  const decodes = scopeDecodes.count - before;
  const { job } = await s.database.load(claim.job.id);
  expect(job?.batchSummary).toMatchObject({ total, nextOrdinal: total, skipped: total });
  return decodes;
}

it('decodes a Saved-Look plan a fixed number of times per run, not once or twice per photo', async () => {
  const small = await plansDecodedDuringApply(40);
  const large = await plansDecodedDuringApply(120);
  // Before the memo each settlement decoded the plan twice (the read and the validated write): 80 and 240.
  expect(large).toBe(small);
  expect(large).toBeLessThanOrEqual(2);
}, 120_000);

it('reuses a decoded plan only for identical plain JSON and never shares mutable state', async () => {
  const { claim } = await setup(40);
  const raw = structuredClone(claim.job.plan) as unknown as Record<string, unknown>;
  const first = decodeAutomationJobPlan(structuredClone(raw))!;
  const before = scopeDecodes.count;
  const second = decodeAutomationJobPlan(structuredClone(raw))!;
  expect(scopeDecodes.count).toBe(before);
  expect(second).toEqual(first);
  expect(second).not.toBe(first);
  // A caller that edits its copy cannot change what the next reader gets.
  (second.projectMethod!.targets as unknown as { documentRefId: string }[])[0]!.documentRefId = 'edited';
  expect(decodeAutomationJobPlan(structuredClone(raw))!.projectMethod!.targets[0]!.documentRefId).toBe(first.projectMethod!.targets[0]!.documentRefId);

  // Inputs JSON would silently rewrite take the full decoder and stay refused.
  const withTarget = (patch: Record<string, unknown>) => {
    const copy = structuredClone(raw);
    copy.target = { ...(copy.target as Record<string, unknown>), ...patch };
    return copy;
  };
  expect(decodeAutomationJobPlan(withTarget({ stray: undefined }))).toBeNull();
  expect(decodeAutomationJobPlan(withTarget({ projectId: new Date(0) }))).toBeNull();
  const nan = structuredClone(raw) as { projectMethod: { projectCreatedAt: number } };
  nan.projectMethod.projectCreatedAt = Number.NaN;
  expect(decodeAutomationJobPlan(nan)).toBeNull();
  // A one-field change misses the memo and is checked in full.
  const tampered = structuredClone(raw) as { projectMethod: { targets: { versionCount: unknown }[] } };
  tampered.projectMethod.targets[3]!.versionCount = -1;
  const count = scopeDecodes.count;
  expect(decodeAutomationJobPlan(tampered)).toBeNull();
  expect(scopeDecodes.count).toBe(count + 1);
  // A record whose plan was reused still runs every record-level check.
  const record = structuredClone(claim.job) as unknown as Record<string, unknown>;
  expect(decodeAutomationJobRecord({ ...record, fencingEpoch: -1 })).toBeNull();
  expect(decodeAutomationJobRecord(record)).not.toBeNull();
}, 120_000);

it('takes the full decoder for in-memory values JSON cannot see: toJSON, hidden keys, symbol keys, accessors', async () => {
  const { claim } = await setup(40);
  const raw = structuredClone(claim.job.plan) as unknown as Record<string, unknown>;
  expect(decodeAutomationJobPlan(structuredClone(raw))).not.toBeNull();
  const refusedInFull = (make: () => unknown) => {
    const before = scopeDecodes.count;
    const result = decodeAutomationJobPlan(make());
    // The memo was not used: either the full decoder ran or it refused before reaching the scope.
    expect(result).toBeNull();
    return scopeDecodes.count - before;
  };
  // 1. toJSON: the text would describe the cached plan while the decoder reads something else.
  refusedInFull(() => ({ evil: 1, toJSON: () => structuredClone(raw) }));
  refusedInFull(() => ({ ...structuredClone(raw), target: { kind: 'bogus', toJSON: () => structuredClone(raw.target) } }));
  // 2. A non-enumerable own key is invisible to JSON and refused by the decoder.
  refusedInFull(() => Object.defineProperty(structuredClone(raw), 'creativeSeries', { value: {}, enumerable: false }));
  // 3. A symbol key on the method scope is refused by its exact-data reader.
  refusedInFull(() => {
    const copy = structuredClone(raw) as { projectMethod: Record<PropertyKey, unknown> };
    copy.projectMethod[Symbol('extra')] = 1;
    return copy;
  });
  // 4. An accessor that is valid on its first read and different afterwards.
  refusedInFull(() => {
    const copy = structuredClone(raw);
    const scope = copy.projectMethod;
    let reads = 0;
    Object.defineProperty(copy, 'projectMethod', { enumerable: true, get: () => (reads++ === 0 ? scope : {}) });
    return copy;
  });
  // Ordinary IndexedDB-shaped data still hits.
  const before = scopeDecodes.count;
  expect(decodeAutomationJobPlan(structuredClone(raw))).not.toBeNull();
  expect(scopeDecodes.count).toBe(before);
}, 120_000);
