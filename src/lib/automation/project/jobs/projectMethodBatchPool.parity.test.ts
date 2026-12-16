import { afterEach, expect, it, vi } from 'vitest';
import { sampleTestSources } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { methodJobTestSetup } from './projectMethodTestFixtures';
import { computeProjectBatchPoolLimits, ProjectMethodBatchPool, runOrderedProjectMethodWindow } from './projectMethodBatchPool';
import { keepProjectMethodResults, undoProjectMethodResult } from './projectMethodKeep';
import { createMethodCandidateRecord, materializeProjectMethodCandidate, methodCandidatePayloadDigest, validateMethodCandidate } from './projectMethodCandidate';
import { AUTOMATION_JOB_ITEMS_STORE } from './database';
import { LOCAL_METHOD_REVIEW_EDGE } from '@/lib/automation/generalImage/methodLocalRunner';
import { projectMethodTargetHead, readProjectMethodPlan } from './projectMethodPlan';
import { prepareProjectMethodItem } from './projectMethodPrepareItem';
import { projectMethodSource } from './projectMethodTypes';
import { undoProjectMethodResults } from './projectMethodUndoAll';
import { applyProjectMethodItems } from './projectMethodApplyParallel';
import { AutomationJobCoordinator } from './coordinator';
import { ProjectMethodReviewRasters } from './projectMethodReviewRasters';
import type { ProjectMethodWorkerRequest, ProjectMethodWorkerResponse } from './projectMethodBatchProtocol';
import { DEFAULT_AUTOMATION_JOBS_POLICY, utf8AutomationBytes } from './types';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const ALL = Array.from({ length: 12 }, (_, index) => index);

it.each([
  { total: 600, stopAt: null, inside: false, kept: [0, 255, 256, 512, 599] },
  { total: 257, stopAt: 256, inside: false, kept: [0, 255] },
  { total: 260, stopAt: 257, inside: true, kept: [0, 255, 256] },
])('prepares $total ordered targets under one job with Stop at $stopAt', async ({ total, stopAt, inside, kept }) => {
  const [sample] = await sampleTestSources(1);
  const extra = Array.from({ length: total - 3 }, (_, index) => ({ ...sample!, identity: `catalogue-photo-${index + 3}` }));
  const s = await methodJobTestSetup(() => 1_000, false, extra, { targetEdge: 32, sourceScale: 1 });
  if (total === 600) expect(utf8AutomationBytes(s.submission.plan)).toBeGreaterThan(DEFAULT_AUTOMATION_JOBS_POLICY.maxPlanBytes);
  const before = structuredClone(s.project.documents);
  const claim = await s.database.claim('method-job', 'tab', 10_000);
  if (claim.status !== 'claimed') throw new Error('Expected the full selection to claim one job.');
  const parsed = await readProjectMethodPlan(claim.job.plan);
  const stop = new AbortController();
  const stopJob = async () => {
    expect(await s.database.requestControl('method-job', 'cancel', 'person')).toMatchObject({ status: 'updated' });
    if (inside) stop.abort();
  };
  vi.stubGlobal('navigator', { hardwareConcurrency: 8 });
  const preparedOrdinals: number[] = [];
  vi.spyOn(ProjectMethodBatchPool.prototype, 'prepare').mockImplementation(async ordinal => {
    preparedOrdinals.push(ordinal);
    if (ordinal === 256 || ordinal === 512) {
      expect((await s.database.load(claim.job.id)).job?.batchSummary?.nextOrdinal).toBe(ordinal);
    }
    if (inside && ordinal === stopAt) {
      // Wait for the prior photo to reach disk, then stop with work outstanding in this window.
      await new Promise<void>(resolve => stop.signal.addEventListener('abort', () => resolve(), { once: true }));
    }
    if (!kept.includes(ordinal)) return { kind: 'skip', reason: 'Needs a closer look' };
    const target = parsed.scope.targets[ordinal]!;
    const prepared = await prepareProjectMethodItem({ source: s.sources[ordinal]!, expected: projectMethodSource(target),
      definition: s.version.definition, parameters: s.proof.parameters, markSet: null, assertActive: () => undefined });
    if (prepared.kind !== 'passed') throw new Error('Expected a candidate.');
    return { kind: 'candidate', record: await createMethodCandidateRecord(claim.job.id, ordinal, prepared.result, undefined, projectMethodTargetHead(target)) };
  });
  const stage = s.database.stageNextMethodItem.bind(s.database);
  vi.spyOn(s.database, 'stageNextMethodItem').mockImplementation(async (...args) => {
    const result = await stage(...args);
    if (args[2].ordinal === (stopAt ?? 0) - 1) await stopJob();
    return result;
  });
  const run = await applyProjectMethodItems({
    parsed, job: claim.job, fence: claim.fence, database: s.database, readProject: async () => s.project,
    browserWorker: { ensureReadPermission: async () => false }, capabilitySessions: new Map(), effectiveMarkSet: null,
    photoSetDigest: '0'.repeat(64), markCheckError: null, guard: { assertActive: () => undefined }, workerSignal: stop.signal,
  });
  expect(run.stopped).toBe(stopAt !== null);
  if (stopAt === null) {
    for (const step of ['run-batch', 'record-report']) {
      expect(await s.database.updateStep(claim.job.id, claim.fence, step, { status: 'running' })).toMatchObject({ status: 'updated' });
      expect(await s.database.updateStep(claim.job.id, claim.fence, step, { status: 'succeeded' })).toMatchObject({ status: 'updated' });
    }
    expect(await s.database.transition(claim.job.id, claim.fence, { status: 'succeeded' })).toMatchObject({ status: 'updated' });
  }
  if (stopAt !== null && !inside) expect(preparedOrdinals).not.toContain(stopAt);
  if (inside) expect(preparedOrdinals).toContain(stopAt);
  const { job } = await s.database.load(claim.job.id);
  expect(job).toMatchObject({ status: stopAt === null ? 'succeeded' : 'cancelled',
    batchSummary: { total, nextOrdinal: stopAt ?? total, processed: kept.length } });
  const { items } = await s.database.listItems(claim.job.id);
  expect(items.map(item => item.documentRefId)).toEqual(before.map(ref => ref.id));
  expect(items.filter(item => item.status === 'succeeded').map(item => item.ordinal)).toEqual(kept);
  expect(items.slice(stopAt ?? total).map(item => item.status)).toEqual(Array(total - (stopAt ?? total)).fill('pending'));
  expect(s.commands()).toBe(0);
  expect(s.project.documents).toEqual(before);
  const ports = { database: s.database, ...s.publication };
  const selection = stopAt === null ? [...kept, ...Array.from({ length: 256 }, (_, i) => i + 1).filter(ordinal => !kept.includes(ordinal))] : kept;
  const keepProcessed = () => s.commands() === kept.length;
  expect(await keepProjectMethodResults(claim.job.id, selection, ports, undefined, 'ready-only', keepProcessed))
    .toEqual(kept.map(() => 'kept'));
  expect(s.commands()).toBe(kept.length);
  const undone = await undoProjectMethodResults(claim.job.id, kept, ports);
  expect(undone.results.map(row => row.outcome)).toEqual(kept.map(() => 'undone'));
  expect(s.project.documents).toEqual(before);
}, 60_000);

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

async function stageReviewDraft() {
  const setup = await methodJobTestSetup(() => 1_000, false, [], { targetEdge: 720, sourceScale: 13 });
  const claim = await setup.database.claim('method-job', 'tab', 10_000);
  if (claim.status !== 'claimed') throw new Error('Expected an active method job.');
  const { plan } = claim.job;
  const target = plan.projectMethod!.targets[0]!;
  const input = { source: setup.sources[0]!, expected: projectMethodSource(target), definition: setup.version.definition,
    parameters: setup.proof.parameters, markSet: null, assertActive: () => undefined };
  const prepared = await prepareProjectMethodItem({ ...input, reviewDraft: true });
  if (prepared.kind !== 'passed' || prepared.result.status !== 'review-draft') throw new Error('Expected a review-sized draft.');
  const draft = await createMethodCandidateRecord(claim.job.id, 0, prepared.result, undefined, projectMethodTargetHead(target));
  expect(await validateMethodCandidate(plan, draft)).toBe(true);
  expect(await setup.database.stageNextMethodItem(claim.job.id, claim.fence, draft, plan)).toMatchObject({ status: 'updated' });
  expect(await setup.database.requestControl(claim.job.id, 'pause', 'tab')).toMatchObject({ status: 'updated' });
  expect(await setup.database.transition(claim.job.id, claim.fence, { status: 'paused' })).toMatchObject({ status: 'updated' });
  return { setup, plan, target, input, draft };
}

it('renders the review grid first and publishes exactly the serial candidate after explicit Keep', async () => {
  const { setup, plan, target, input, draft } = await stageReviewDraft();
  expect(draft.candidate.preview).toMatchObject({ width: LOCAL_METHOD_REVIEW_EDGE, height: LOCAL_METHOD_REVIEW_EDGE });
  expect(draft.candidate.width).toBe(720);
  expect(draft.nativePixels).toBeNull();
  expect(draft.receipt.checks).toContainEqual(expect.objectContaining({ metric: 'output-size', status: 'unavailable' }));
  const original = structuredClone(setup.project.documents[0]);
  expect(setup.commands()).toBe(0);

  const tampered = structuredClone(draft);
  tampered.candidate.preview.rgba[0] = tampered.candidate.preview.rgba[0]! ^ 1;
  expect(await validateMethodCandidate(plan, tampered)).toBe(false);
  expect(await materializeProjectMethodCandidate(plan, tampered)).toEqual({ kind: 'unavailable' });

  const serial = await prepareProjectMethodItem(input);
  if (serial.kind !== 'passed' || serial.result.status !== 'checks-passed') throw new Error('Expected a full-size serial candidate.');
  const expected = await createMethodCandidateRecord(draft.jobId, draft.ordinal, serial.result, undefined, projectMethodTargetHead(target));
  const worker = vi.spyOn(ProjectMethodBatchPool.prototype, 'materialize').mockImplementation(materializeProjectMethodCandidate);
  const idle = vi.fn<(callback: IdleRequestCallback) => number>(() => 1);
  vi.stubGlobal('requestIdleCallback', idle);
  vi.stubGlobal('cancelIdleCallback', vi.fn());
  const reviewRasters = new ProjectMethodReviewRasters(plan, draft.jobId, setup.database, 720 ** 2);
  const fallback = vi.fn(materializeProjectMethodCandidate);
  const ports = { database: setup.database, ...setup.publication, reviewRasters, materializeCandidate: fallback };
  try {
    reviewRasters.updateReview([draft.ordinal], false);
    idle.mock.calls[0]![0]({ didTimeout: false, timeRemaining: () => 10 });
    expect(await reviewRasters.take(plan, draft)).toMatchObject({ kind: 'full', record: { payloadDigest: expected.payloadDigest } });
    expect(reviewRasters.matches(structuredClone(plan), draft.jobId)).toBe(true);
    reviewRasters.updateReview([draft.ordinal], true);
    expect(await reviewRasters.take(plan, { ...draft, payloadDigest: '0'.repeat(64) })).toBeUndefined();
    expect(await reviewRasters.take({ ...plan, recipeId: 'other-method' }, draft)).toBeUndefined();
    expect((await setup.database.loadItemWithJob(draft.jobId, draft.ordinal)).item?.methodKeep).toBeUndefined();
    expect(setup.project.documents[0]).toEqual(original);
    expect(setup.publication.publish).not.toHaveBeenCalled();
    expect(await keepProjectMethodResults(draft.jobId, [draft.ordinal], ports)).toEqual(['kept']);
    expect(worker).toHaveBeenCalledTimes(1);
    expect(fallback).not.toHaveBeenCalled();
  } finally { reviewRasters.dispose(); }
  const published = setup.publication.publish.mock.calls[0]?.[0].candidate;
  expect(published?.payloadDigest).toBe(expected.payloadDigest);
  expect(published?.receipt).toEqual(expected.receipt);
  expect(setup.commands()).toBe(1);
  expect((await setup.database.loadItemWithJob(draft.jobId, draft.ordinal)).item?.methodKeep)
    .toMatchObject({ state: 'kept', publication: { rasterPayloadDigest: expected.payloadDigest } });
  expect(await undoProjectMethodResult(draft.jobId, draft.ordinal, ports)).toBe('undone');
  expect(setup.project.documents[0]).toEqual(original);
}, 20_000);

it('cancels unselected raster workers and prepares the explicitly selected photo first', async () => {
  const { plan, draft } = await stageReviewDraft();
  const pending = new Map<number, { worker: TestWorker; id: number }>();
  class TestWorker {
    onmessage?: (event: MessageEvent<ProjectMethodWorkerResponse>) => void;
    terminate = vi.fn();
    postMessage(message: ProjectMethodWorkerRequest) {
      if (message.kind === 'task' && message.task.kind === 'materialize') {
        pending.set(message.task.record.ordinal, { worker: this, id: message.id });
      }
    }
    finish(id: number) {
      this.onmessage?.({ data: { id, kind: 'result', result: { kind: 'materialized', result: { kind: 'unavailable' } } } } as MessageEvent<ProjectMethodWorkerResponse>);
    }
  }
  vi.stubGlobal('Worker', TestWorker);
  vi.stubGlobal('navigator', { hardwareConcurrency: 2 });
  const idle = vi.fn<(callback: IdleRequestCallback) => number>(() => 1);
  vi.stubGlobal('requestIdleCallback', idle);
  vi.stubGlobal('cancelIdleCallback', vi.fn());
  const readMethodCandidate = vi.fn(async (_jobId: string, ordinal: number) => ({ ...draft, ordinal }));
  const reviewRasters = new ProjectMethodReviewRasters(plan, draft.jobId, { readMethodCandidate }, 720 ** 2);
  try {
    reviewRasters.updateReview([2, 0, 1], false);
    idle.mock.calls[0]![0]({ didTimeout: false, timeRemaining: () => 10 });
    await vi.waitFor(() => expect([...pending.keys()]).toEqual([2]));
    reviewRasters.beginKeep([1, 0]);
    expect(pending.get(2)?.worker.terminate).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect([...pending.keys()]).toEqual([2, 1]));
    const selected = pending.get(1)!;
    selected.worker.finish(selected.id);
    await vi.waitFor(() => expect([...pending.keys()]).toEqual([2, 1, 0]));
    reviewRasters.dispose();
    expect(pending.get(0)?.worker.terminate).toHaveBeenCalledOnce();
    expect(await reviewRasters.take(plan, draft)).toBeUndefined();
  } finally { reviewRasters.dispose(); }
}, 20_000);

it('binds a kept logo even when its placement also supplies framing clearance', async () => {
  const { draft } = await stageReviewDraft();
  if (!draft.candidate.deferredRaster) throw new Error('Expected a deferred candidate.');
  const box = { x: 12, y: 12, width: 8, height: 6 };
  const logo = { width: box.width, height: box.height, rgba: new Uint8Array(box.width * box.height * 4), box };
  const deferredRaster = { ...draft.candidate.deferredRaster,
    framingOptions: { reservedMark: box, maxEnlargement: 1.25, whenTooSmall: 'needs-check' as const } };
  const candidate = { ...draft.candidate, logo, deferredRaster };
  const distinctBoxes = { ...candidate, logo: { ...logo, box: { ...box } } };
  expect(await methodCandidatePayloadDigest(candidate, draft.receipt, null))
    .toBe(await methodCandidatePayloadDigest(distinctBoxes, draft.receipt, null));
}, 20_000);

it('moves a full-size raster refusal to Needs a Check without an intent or publication', async () => {
  const { setup, draft } = await stageReviewDraft();
  const original = structuredClone(setup.project.documents[0]);
  const receipt = { ...draft.receipt, failures: ['adjacent-text-or-marks'] };
  const writeJournal = vi.spyOn(setup.database, 'writeMethodKeepJournal');
  expect(await keepProjectMethodResults(draft.jobId, [draft.ordinal], { database: setup.database, ...setup.publication,
    materializeCandidate: async () => ({ kind: 'needs-check', receipt }),
  })).toEqual(['full-size-check-failed']);
  expect(writeJournal).not.toHaveBeenCalled();
  expect(setup.publication.publish).not.toHaveBeenCalled();
  expect(setup.project.documents[0]).toEqual(original);
  expect(await setup.database.readMethodCandidate(draft.jobId, draft.ordinal)).toBeNull();
  const { job, item } = await setup.database.loadItemWithJob(draft.jobId, draft.ordinal);
  expect(item).toMatchObject({ status: 'skipped', needsCheck: true });
  expect(item?.methodKeep).toBeUndefined();
  expect(JSON.parse(item?.methodFailureJson ?? '')).toEqual(receipt);
  expect(job?.batchSummary).toMatchObject({ candidateStorageBytes: 0, completed: 1, processed: 0, skipped: 1, needsCheck: 1 });
}, 20_000);

it.each(['foreground', 'review'] as const)('rejects a modified %s full candidate before the journal starts', async mode => {
  const { setup, plan, draft } = await stageReviewDraft();
  const writeJournal = vi.spyOn(setup.database, 'writeMethodKeepJournal');
  const full = await materializeProjectMethodCandidate(plan, draft);
  if (full.kind !== 'full') throw new Error('Expected a full-size candidate.');
  full.record.nativePixels.foreground[0] = full.record.nativePixels.foreground[0]! ^ 1;
  const reviewRasters = mode === 'review' ? new ProjectMethodReviewRasters(plan, draft.jobId, setup.database, 720 ** 2) : undefined;
  try {
    if (reviewRasters) {
      const idle = vi.fn<(callback: IdleRequestCallback) => number>(() => 1);
      vi.stubGlobal('requestIdleCallback', idle);
      vi.stubGlobal('cancelIdleCallback', vi.fn());
      vi.spyOn(ProjectMethodBatchPool.prototype, 'materialize').mockResolvedValue(full);
      reviewRasters.updateReview([draft.ordinal], true);
      idle.mock.calls[0]![0]({ didTimeout: false, timeRemaining: () => 10 });
      expect(await reviewRasters.take(plan, draft)).toBeUndefined();
    }
    expect(await keepProjectMethodResults(draft.jobId, [draft.ordinal], { database: setup.database, ...setup.publication, reviewRasters,
      materializeCandidate: async () => full,
    })).toEqual(['storage-refused']);
    expect(writeJournal).not.toHaveBeenCalled();
    expect(setup.publication.publish).not.toHaveBeenCalled();
  } finally { reviewRasters?.dispose(); }
}, 20_000);

it('fences the Keep intent when the staged result changes during full-size checks', async () => {
  const { setup, plan, draft } = await stageReviewDraft();
  const full = await materializeProjectMethodCandidate(plan, draft);
  if (full.kind !== 'full') throw new Error('Expected a full-size candidate.');
  const original = structuredClone(setup.project.documents[0]);
  const { item } = await setup.database.loadItemWithJob(draft.jobId, draft.ordinal);
  if (!item?.methodResult) throw new Error('Expected a stored result.');
  const replacement = { ...item, methodResult: { ...item.methodResult, payloadDigest: 'f'.repeat(64) } };
  const replaceDuringRender = () => new Promise<void>((resolve, reject) => {
    const open = setup.indexedDb.open(setup.databaseName);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const transaction = open.result.transaction(AUTOMATION_JOB_ITEMS_STORE, 'readwrite');
      transaction.objectStore(AUTOMATION_JOB_ITEMS_STORE).put(replacement);
      transaction.oncomplete = () => { open.result.close(); resolve(); };
      transaction.onerror = () => { open.result.close(); reject(transaction.error); };
    };
  });
  expect(await keepProjectMethodResults(draft.jobId, [draft.ordinal], { database: setup.database, ...setup.publication,
    materializeCandidate: async () => { await replaceDuringRender(); return full; },
  })).toEqual(['uncertain']);
  expect(setup.commands()).toBe(0);
  expect(setup.project.documents[0]).toEqual(original);
  expect((await setup.database.loadItemWithJob(draft.jobId, draft.ordinal)).item?.methodKeep).toBeUndefined();
}, 20_000);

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

it('bounds renderer memory for shop photos and always admits a single camera file', () => {
  const sizing = { hardwareConcurrency: 18, deviceMemoryGiB: 32, jsHeapLimitBytes: null, targetCount: 42 };
  expect(computeProjectBatchPoolLimits({ ...sizing, maxTargetPixels: 2_680_000 })).toMatchObject({
    applyWorkers: 6, keepWorkers: 4, maxInFlightCandidateBytes: 384 * 1024 ** 2,
  });
  expect(computeProjectBatchPoolLimits({ ...sizing, maxTargetPixels: 1_000_000 })).toMatchObject({ applyWorkers: 12, keepWorkers: 4 });
  expect(computeProjectBatchPoolLimits({ ...sizing, hardwareConcurrency: 8, maxTargetPixels: 1_000_000 })).toMatchObject({ applyWorkers: 6 });
  expect(computeProjectBatchPoolLimits({ ...sizing, maxTargetPixels: 22_118_400 })).toMatchObject({ applyWorkers: 1 });
  expect(computeProjectBatchPoolLimits({ ...sizing, maxTargetPixels: 50_000_000 })).toMatchObject({ applyWorkers: 1 });
  expect(computeProjectBatchPoolLimits({ ...sizing, deviceMemoryGiB: null, maxTargetPixels: 22_118_400 })).toMatchObject({ applyWorkers: 1 });
});

it('coalesces Apply row progress for 150 ms and delivers the terminal change immediately', async () => {
  const s = await methodJobTestSetup();
  const notifications: boolean[] = [];
  let releaseRest!: () => void;
  const rest = new Promise<void>(resolve => { releaseRest = resolve; });
  let firstCommitted!: () => void;
  const committed = new Promise<void>(resolve => { firstCommitted = resolve; });
  const skip = s.database.skipNextMethodItem.bind(s.database);
  vi.spyOn(s.database, 'skipNextMethodItem').mockImplementation(async (...args) => {
    const outcome = await skip(...args);
    if (args[2] === 0) setImmediate(firstCommitted);
    return outcome;
  });
  vi.stubGlobal('Worker', class {});
  vi.stubGlobal('OffscreenCanvas', class {});
  vi.spyOn(ProjectMethodBatchPool.prototype, 'prepare').mockImplementation(async ordinal => {
    if (ordinal > 0) await rest;
    return { kind: 'skip', reason: 'Needs a closer look' };
  });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const run = new AutomationJobCoordinator({ database: s.database, ownerId: 'tab', getRuntime: () => null,
    getProject: async () => s.project, projectMethod: { readSource: s.publication.readSource,
      browserWorker: { ensureReadPermission: async () => false } },
    onChanged: (_jobId, options) => notifications.push(options?.urgent ?? true),
  }).runNext();
  try {
    await committed;
    await vi.advanceTimersByTimeAsync(149);
    expect(notifications.filter(urgent => !urgent)).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(notifications.filter(urgent => !urgent)).toHaveLength(1);
    releaseRest();
    await expect(run).resolves.toMatchObject({ status: 'ran' });
    expect(notifications.at(-1)).toBe(true);
    await vi.advanceTimersByTimeAsync(150);
    expect(notifications.filter(urgent => !urgent)).toHaveLength(1);
  } finally {
    releaseRest();
    await run;
    vi.useRealTimers();
  }
});

it.each(['pause', 'cancel'] as const)('drops outstanding preparation after durable %s without publishing a candidate', async (action) => {
  const s = await methodJobTestSetup(() => 1_000);
  const claim = await s.database.claim('method-job', 'tab', 10_000);
  if (claim.status !== 'claimed') throw new Error('Expected a claim.');
  let enterWorker!: () => void;
  const entered = new Promise<void>(resolve => { enterWorker = resolve; });
  let leaveWorker!: () => void;
  const release = new Promise<void>(resolve => { leaveWorker = resolve; });
  const prepare = vi.spyOn(ProjectMethodBatchPool.prototype, 'prepare').mockImplementation(async () => {
    enterWorker();
    await release;
    return { kind: 'skip', reason: 'Uncommitted output' };
  });
  const stop = new AbortController();
  const run = applyProjectMethodItems({
    parsed: await readProjectMethodPlan(claim.job.plan), job: claim.job, fence: claim.fence, database: s.database,
    readProject: async () => s.project, browserWorker: { ensureReadPermission: async () => false },
    capabilitySessions: new Map(), effectiveMarkSet: null, photoSetDigest: '0'.repeat(64), markCheckError: null,
    guard: { assertActive: () => undefined }, workerSignal: stop.signal,
  });
  await entered;
  expect(prepare).toHaveBeenCalled();
  expect(await s.database.requestControl('method-job', action, 'person')).toMatchObject({ status: 'updated' });
  stop.abort();
  await expect(run).resolves.toMatchObject({ stopped: true });
  leaveWorker();
  const { job } = await s.database.load('method-job');
  expect(job).toMatchObject({ status: action === 'pause' ? 'paused' : 'cancelled', batchSummary: {
    completed: 0, nextOrdinal: 0, activeOrdinal: null, candidateStorageBytes: 0, resumeSafety: 'safe',
  } });
  expect((await s.database.listItems('method-job')).items.map(item => item.status)).toEqual(['pending', 'pending', 'pending']);
  expect(s.commands()).toBe(0);
});

it('withdraws the settled prefix at the first mark error and skips the remaining photos in order', async () => {
  const s = await methodJobTestSetup(() => 1_000);
  const claim = await s.database.claim('method-job', 'tab', 10_000);
  if (claim.status !== 'claimed') throw new Error('Expected a claim.');
  const parsed = await readProjectMethodPlan(claim.job.plan);
  const first = parsed.scope.targets[0]!;
  const prepared = await prepareProjectMethodItem({
    source: s.sources[0]!, expected: projectMethodSource(first), definition: s.version.definition,
    parameters: s.proof.parameters, markSet: null, assertActive: () => undefined,
  });
  if (prepared.kind !== 'passed') throw new Error('Expected a passing first photo.');
  const record = await createMethodCandidateRecord(claim.job.id, 0, prepared.result, undefined, projectMethodTargetHead(first));
  let releaseFirst!: () => void;
  const delay = new Promise<void>(resolve => { releaseFirst = resolve; });
  vi.stubGlobal('navigator', { hardwareConcurrency: 8 });
  vi.spyOn(ProjectMethodBatchPool.prototype, 'prepare').mockImplementation(async ordinal => {
    if (ordinal === 0) { await delay; return { kind: 'candidate', record }; }
    if (ordinal === 1) { releaseFirst(); return { kind: 'mark-error', error: 'stale-mark-evidence' }; }
    return { kind: 'mark-error', error: 'later-error' };
  });
  const stages = vi.spyOn(s.database, 'stageNextMethodItem');
  const result = await applyProjectMethodItems({
    parsed, job: claim.job, fence: claim.fence, database: s.database,
    readProject: async () => s.project, browserWorker: { ensureReadPermission: async () => false },
    capabilitySessions: new Map(), effectiveMarkSet: null, photoSetDigest: '0'.repeat(64), markCheckError: null,
    guard: { assertActive: () => undefined },
  });
  expect(result).toEqual({ stopped: false, markCheckError: 'stale-mark-evidence' });
  expect(stages).toHaveBeenCalledExactlyOnceWith(claim.job.id, claim.fence, record, claim.job.plan);
  expect(await s.database.readMethodCandidate(claim.job.id, 0)).toBeNull();
  expect((await s.database.load(claim.job.id)).job).toMatchObject({
    methodMarkLearning: { status: 'failed', error: 'stale-mark-evidence' },
    batchSummary: { completed: 3, nextOrdinal: 3, processed: 0, skipped: 3, candidateStorageBytes: 0 },
  });
  expect((await s.database.listItems(claim.job.id)).items.map(item => item.status)).toEqual(['skipped', 'skipped', 'skipped']);
  expect(s.commands()).toBe(0);
});

it('cancels the active paired SAM request when its worker deadline ends', async () => {
  const s = await methodJobTestSetup();
  const workers: TestWorker[] = [];
  let signal!: AbortSignal;
  let requestStarted!: () => void;
  const started = new Promise<void>(resolve => { requestStarted = resolve; });
  class TestWorker {
    id = 0;
    onmessage?: (event: MessageEvent<ProjectMethodWorkerResponse>) => void;

    constructor() { workers.push(this); }

    emit(data: ProjectMethodWorkerResponse) { this.onmessage?.({ data } as MessageEvent<ProjectMethodWorkerResponse>); }

    postMessage(message: ProjectMethodWorkerRequest) {
      if (message.kind === 'task') {
        this.id = message.id;
        this.emit({ kind: 'call', id: this.id, callId: 1, call: { service: 'sam', request: {
          version: 'method-sam-v1', requestId: 'method-photo-0', mode: 'text', text: 'product',
          source: { width: 1, height: 1, rgbaBase64: 'AAAA/w==', sha256: '0'.repeat(64) },
        } } });
      } else if (message.kind === 'reply' && 'error' in message) {
        this.emit({ kind: 'result', id: this.id, result: { kind: 'skip', reason: 'Request aborted' } });
      }
    }
    terminate() {}
  }
  vi.stubGlobal('Worker', TestWorker);
  const pool = new ProjectMethodBatchPool(1);
  const paired = { segment: vi.fn((_request, requestSignal: AbortSignal): Promise<never> => {
    signal = requestSignal;
    requestStarted();
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  }) };
  try {
    pool.configure({ jobId: 'method-job', plan: s.submission.plan, markSet: null, useBrowserSubject: true, capabilitySummaries: [] }, 0);
    const pending = pool.prepare(0, { kind: 'snapshot', id: 'photo-0', tileDocumentId: 'head-0' }, paired, new Map());
    await started;
    expect(signal.aborted).toBe(false);
    const worker = workers[0]!;
    worker.emit({ kind: 'call-abort', id: worker.id, callId: 1 });
    await expect(pending).resolves.toEqual({ kind: 'skip', reason: 'Request aborted' });
    expect(signal.aborted).toBe(true);
  } finally { pool.dispose(); }
});
