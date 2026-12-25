import { afterEach, expect, it, vi } from 'vitest';
import { sampleTestSources } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { methodJobTestSetup } from './projectMethodTestFixtures';
import { ProjectMethodBatchPool } from './projectMethodBatchPool';
import { keepProjectMethodResults, undoProjectMethodResult } from './projectMethodKeep';
import { createMethodCandidateRecord, materializeProjectMethodCandidate, validateMethodCandidate } from './projectMethodCandidate';
import { LOCAL_METHOD_REVIEW_EDGE } from '@/lib/automation/generalImage/methodLocalRunner';
import { projectMethodTargetHead, readProjectMethodPlan } from './projectMethodPlan';
import { prepareProjectMethodItem } from './projectMethodPrepareItem';
import { realPreparedOutcome } from './projectMethodBatchWorker.testFixture';
import { projectMethodSource } from './projectMethodTypes';
import { undoProjectMethodResults } from './projectMethodUndoAll';
import { applyProjectMethodItems } from './projectMethodApplyParallel';
import { ProjectMethodReviewRasters } from './projectMethodReviewRasters';
import { DEFAULT_AUTOMATION_JOBS_POLICY, utf8AutomationBytes } from './types';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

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
    return realPreparedOutcome({ jobId: claim.job.id, plan: claim.job.plan, ordinal, source: s.sources[ordinal]! });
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
}, 180_000);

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
}, 180_000);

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
}, 180_000);
