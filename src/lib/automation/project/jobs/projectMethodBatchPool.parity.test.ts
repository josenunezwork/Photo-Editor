import { afterEach, expect, it, vi } from 'vitest';
import { sampleTestSources } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { methodJobTestSetup } from './projectMethodTestFixtures';
import { computeProjectBatchPoolLimits, runOrderedProjectMethodWindow } from './projectMethodBatchPool';
import { keepProjectMethodResults, undoProjectMethodResult } from './projectMethodKeep';
import { createMethodCandidateRecord, validateMethodCandidate } from './projectMethodCandidate';
import { projectMethodTargetHead } from './projectMethodPlan';
import { prepareProjectMethodItem } from './projectMethodPrepareItem';
import { projectMethodSource } from './projectMethodTypes';
import { undoProjectMethodResults } from './projectMethodUndoAll';

afterEach(() => { vi.restoreAllMocks(); });

const ALL = Array.from({ length: 12 }, (_, index) => index);

it('settles the same source-bound candidates, journals, and restored refs in serial and with four workers', async () => {
  const extra = (await sampleTestSources(12)).slice(3);
  const serial = await methodJobTestSetup(() => 1_000, false, extra);
  const parallel = await methodJobTestSetup(() => 1_000, false, extra);
  const originalRefs = structuredClone(parallel.project.documents);
  expect(await serial.coordinator.runNext()).toMatchObject({ status: 'ran' });
  const claim = await parallel.database.claim('method-job', 'tab', 10_000);
  if (claim.status !== 'claimed') throw new Error('Expected the parallel attempt to claim the job.');

  const order: number[] = [];
  let releaseFirst!: () => void;
  const first = new Promise<void>(resolve => { releaseFirst = resolve; });
  await runOrderedProjectMethodWindow({
    from: 0, end: ALL.length, workers: 4, byteLimit: 1_000_000,
    estimateBytes: () => 100_000,
    async prepare(ordinal) {
      const target = claim.job.plan.projectMethod!.targets[ordinal]!;
      const prepared = await prepareProjectMethodItem({
        source: parallel.sources[ordinal]!, expected: projectMethodSource(target),
        definition: parallel.version.definition, parameters: parallel.proof.parameters,
        markSet: null, assertActive: () => undefined,
      });
      if (prepared.kind !== 'passed') throw new Error('Expected a candidate.');
      const candidate = await createMethodCandidateRecord(claim.job.id, ordinal, prepared.result, undefined, projectMethodTargetHead(target), true);
      expect(await validateMethodCandidate(claim.job.plan, candidate)).toBe(true);
      if (ordinal === 0) await first;
      order.push(ordinal);
      if (ordinal === 3) releaseFirst();
      return candidate;
    },
    async commit(ordinal, candidate) {
      expect((await parallel.database.load(claim.job.id)).job?.batchSummary?.nextOrdinal).toBe(ordinal);
      expect(await parallel.database.stageNextMethodItem(claim.job.id, claim.fence, candidate, claim.job.plan)).toMatchObject({ status: 'updated' });
      return true;
    },
  });
  expect(order.indexOf(3)).toBeLessThan(order.indexOf(0));
  for (const step of ['run-batch', 'record-report']) {
    expect(await parallel.database.updateStep(claim.job.id, claim.fence, step, { status: 'running' })).toMatchObject({ status: 'updated' });
    expect(await parallel.database.updateStep(claim.job.id, claim.fence, step, { status: 'succeeded' })).toMatchObject({ status: 'updated' });
  }
  expect(await parallel.database.transition(claim.job.id, claim.fence, { status: 'succeeded' })).toMatchObject({ status: 'updated' });
  expect(parallel.commands()).toBe(0);
  expect(parallel.project.documents).toEqual(originalRefs);
  expect((await parallel.database.load(claim.job.id)).job?.batchSummary).toEqual((await serial.database.load(claim.job.id)).job?.batchSummary);

  const receipts = (setup: typeof serial) => setup.database.listItems('method-job');
  for (const ordinal of ALL) {
    expect(await parallel.database.readMethodCandidate('method-job', ordinal)).toEqual(await serial.database.readMethodCandidate('method-job', ordinal));
  }
  expect(await receipts(parallel)).toEqual(await receipts(serial));

  const keep = async (setup: typeof serial) => {
    let nextOperation = 0;
    const ids = vi.spyOn(crypto, 'randomUUID').mockImplementation(() => `00000000-0000-4000-8000-${String(++nextOperation).padStart(12, '0')}`);
    try {
      expect(await keepProjectMethodResults('method-job', ALL, { database: setup.database, ...setup.publication })).toEqual(ALL.map(() => 'kept'));
    } finally { ids.mockRestore(); }
  };
  await keep(serial);
  await keep(parallel);
  expect(parallel.project.documents).toEqual(serial.project.documents);
  expect(await receipts(parallel)).toEqual(await receipts(serial));

  for (const setup of [serial, parallel]) {
    const ports = { database: setup.database, ...setup.publication };
    expect(await undoProjectMethodResult('method-job', 0, ports)).toBe('undone');
    expect(setup.project.documents[0]).toEqual(originalRefs[0]);
    const report = await undoProjectMethodResults('method-job', ALL.slice(1), ports);
    expect(report.results.map(row => row.outcome)).toEqual(ALL.slice(1).map(() => 'undone'));
    expect(setup.project.documents).toEqual(originalRefs);
  }
  expect(await receipts(parallel)).toEqual(await receipts(serial));
});

it('reserves memory for running work and stops releasing buffered outcomes on abort', async () => {
  const abort = new AbortController();
  let release!: (value: number) => void;
  const candidate = new Promise<number>(resolve => { release = resolve; });
  const started: number[] = [];
  const committed: number[] = [];
  const pending = runOrderedProjectMethodWindow({
    from: 0, end: 4, workers: 4, byteLimit: 100,
    estimateBytes: () => 60,
    async prepare(ordinal) { started.push(ordinal); return candidate; },
    commit(ordinal) { committed.push(ordinal); return true; },
    signal: abort.signal,
  });
  await Promise.resolve();
  expect(started).toEqual([0]);
  abort.abort();
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  release(0);
  expect(committed).toEqual([]);
  expect(started).toEqual([0]);
});

it('uses the CPU cap for shop photos and narrows the pool for camera files', () => {
  const sizing = { hardwareConcurrency: 18, deviceMemoryGiB: 32, jsHeapLimitBytes: null, targetCount: 42 };
  expect(computeProjectBatchPoolLimits({ ...sizing, maxTargetPixels: 1_000_000 })).toMatchObject({ applyWorkers: 6, keepWorkers: 4 });
  expect(computeProjectBatchPoolLimits({ ...sizing, maxTargetPixels: 22_118_400 })).toMatchObject({ applyWorkers: 3 });
  expect(computeProjectBatchPoolLimits({ ...sizing, maxTargetPixels: 50_000_000 })).toMatchObject({ applyWorkers: 1 });
  expect(computeProjectBatchPoolLimits({ ...sizing, deviceMemoryGiB: null, maxTargetPixels: 22_118_400 })).toMatchObject({ applyWorkers: 1 });
});
