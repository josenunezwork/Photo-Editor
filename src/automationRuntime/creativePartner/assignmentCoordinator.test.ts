import { COLOR_NEUTRAL } from '@/lib/automation/agent/creativePartner/colorTreatments';
import { analysePhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import { describe, expect, it, vi } from 'vitest';
import { clearDiagnostics, getDiagnostics } from '@/lib/platform/errorLog';
import { applyCreativeAssignmentContextV1 } from '@/lib/automation/agent/creativePartner/contextInfluence';
import { createCreativeAssignmentDraftV1 } from '@/lib/automation/agent/creativePartner/assignmentCanonical';
import { creativeAssignmentBriefFixtureV1, creativeAssignmentRegionFixtureV1, creativeAssignmentSourceFixtureV1, projectContextMaterialFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentInputV1 } from '@/lib/automation/agent/creativePartner/assignmentEvents';
import type {
  CreativeAssignmentControllerV1, CreativeAssignmentNativeResultV1, CreativeAssignmentStagePortsV1,
  CreativeAssignmentStageRequestV1,
} from '@/lib/automation/agent/creativePartner/assignmentPorts';
import type {
  CreativeAssignmentAllowanceV1, CreativeAssignmentDraftV1, CreativeAssignmentEvidenceV1,
  CreativeAssignmentFrameV1, CreativeAssignmentGraphV1, CreativeAssignmentPublicationOutcomeV1,
  CreativeAssignmentPublicationReviewV1,
} from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { CREATIVE_ASSIGNMENT_REPLY_COPY_V1 } from '@/lib/automation/agent/creativePartner/replyLine';
import { interpretCreativeAssignmentLocallyV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { createCreativeAssignmentCoordinatorV1, type CreativeAssignmentCoordinatorOptionsV1 } from './assignmentCoordinator';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}
function until(controller: CreativeAssignmentControllerV1, predicate: (view: CreativeAssignmentViewV1) => boolean): Promise<void> {
  if (predicate(controller.client.getView())) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => { unsubscribe(); reject(new Error(`View did not settle: ${controller.client.getView().execution}`)); }, 2000);
    const unsubscribe = controller.client.subscribe(() => {
      if (predicate(controller.client.getView())) { clearTimeout(timeout); unsubscribe(); resolve(); }
    });
  });
}
const finished = (controller: CreativeAssignmentControllerV1) => until(controller, (view) => view.currentDraft !== null && (view.execution === 'idle' || view.execution === 'awaiting-choice' && view.decision?.kind === 'partial'));

function prepared(request: CreativeAssignmentStageRequestV1 & { draft: CreativeAssignmentDraftV1 }): CreativeAssignmentNativeResultV1 {
  const frame: CreativeAssignmentFrameV1 = { frameId: `frame-${request.attempt.intentRevision}`,
    branchId: request.draft.branchId, graphDigest: request.draft.graphDigest, attempt: request.attempt,
    renderGeneration: request.attempt.source.rendererGeneration, quality: 'exact' };
  const evidence: CreativeAssignmentEvidenceV1 = { evidenceId: `proof-${request.attempt.intentRevision}`,
    binding: { attempt: request.attempt, branchId: frame.branchId, graphDigest: frame.graphDigest,
      frameId: frame.frameId, renderGeneration: frame.renderGeneration, quality: 'exact', contextManifestDigest: request.brief.context?.manifestDigest ?? null },
    clauseIds: [], channel: 'mechanical', kind: 'whole-photo-exact', status: 'proven', proofDigest: 'd'.repeat(64), reason: null };
  return { code: 'draft-ready', draft: request.draft, frame, evidence: [evidence] };
}
function fixture(unbound = false, options: Partial<CreativeAssignmentCoordinatorOptionsV1> = {}) {
  const source = creativeAssignmentSourceFixtureV1();
  const graph: CreativeAssignmentGraphV1 = { version: 'creative-assignment-graph-v1', sourceDigest: source.sourceDigest,
    operations: [], regions: [], protection: null };
  let allowance: CreativeAssignmentAllowanceV1 = { allowanceId: null, status: 'none', requestsSpent: 0, requestsLimit: 0,
    modelAttemptsSpent: 0, modelAttemptsLimit: 0, automaticRevisionsSpent: 0, automaticRevisionsLimit: 0,
    activeMillisecondsSpent: 0, activeMillisecondsLimit: 0, expiresAt: null };
  const coverage = { getSnapshot: vi.fn(() => allowance), admit: vi.fn(() => ({ code: 'admitted' as const })),
    revoke: vi.fn(() => { if (allowance.allowanceId) allowance = { ...allowance, status: 'revoked' }; }),
    continue: vi.fn(() => ({ code: 'covered' as const })) };
  const stages = {
    observe: vi.fn<CreativeAssignmentStagePortsV1['observe']>(async (request) => ({ code: 'observed', source: request.attempt.source })),
    interpret: vi.fn<CreativeAssignmentStagePortsV1['interpret']>(async (request) => ({ code: 'interpreted', brief: request.brief,
      graph: { ...request.graph, operations: [{ instanceId: 'exposure', scope: { kind: 'whole-photo' }, kind: 'exposure', exposureMilliEv: 250 }] } })),
    propose: vi.fn<CreativeAssignmentStagePortsV1['propose']>(async (request) => {
      const draft = await createCreativeAssignmentDraftV1({ assignmentId: request.attempt.assignmentId,
        branchId: `branch-${request.attempt.intentRevision}`, parentBranchId: request.attempt.parentBranchId,
        intentRevision: request.attempt.intentRevision, graph: request.graph });
      if (!draft) return { code: 'refused', reason: 'invalid-input' };
      return { code: 'proposed', drafts: [draft] };
    }),
    render: vi.fn<CreativeAssignmentStagePortsV1['render']>(async (request) => prepared(request)),
    evaluate: vi.fn<CreativeAssignmentStagePortsV1['evaluate']>(async (request) => ({ code: 'evaluated',
      evaluation: { disposition: 'present', branchId: request.draft.branchId, clauseIds: [], evidence: request.evidence } })),
    showRetained: vi.fn<NonNullable<CreativeAssignmentStagePortsV1['showRetained']>>(async (request) => prepared(request)),
    dismissPreview: vi.fn(), release: vi.fn(),
  };
  const controller = createCreativeAssignmentCoordinatorV1({ sessionId: 'session-1', assignmentId: 'assignment-1',
    source: unbound ? null : source, graph: unbound ? null : graph, stages, coverage, ...options });
  const send = (text = 'Brighter') => controller.client.dispatch({ type: 'submit', text, context: controller.client.getView().inputContext });
  const setAllowance = (next: CreativeAssignmentAllowanceV1) => { allowance = next; controller.host.notify({ type: 'coverage-changed', allowance }); };
  return { controller, stages, coverage, send, source, graph, setAllowance };
}
function prepareReview(controller: CreativeAssignmentControllerV1, proofDigests = ['d'.repeat(64)]): CreativeAssignmentPublicationReviewV1 {
  const view = controller.client.getView();
  const review: CreativeAssignmentPublicationReviewV1 = { reviewId: `review-${view.currentDraft!.branchId}`,
    branchId: view.currentDraft!.branchId, graphDigest: view.currentDraft!.graphDigest, source: view.source!,
    finalFrameId: view.displayedFrame!.frameId, proofDigests, destination: 'active-document', count: 1 };
  controller.host.notify({ type: 'publication-review-prepared', review });
  return review;
}
function beginKeep(controller: CreativeAssignmentControllerV1) {
  const review = prepareReview(controller);
  controller.host.notify({ type: 'publication-started', reviewId: review.reviewId, branchId: review.branchId });
  return review;
}
function committed(review: CreativeAssignmentPublicationReviewV1): CreativeAssignmentPublicationOutcomeV1 {
  return { code: 'committed', reviewId: review.reviewId, branchId: review.branchId,
    anchor: { currentSource: { ...review.source, revision: review.source.revision + 1,
      historyEpoch: review.source.historyEpoch + 1, sourceDigest: 'b'.repeat(64) },
    publicationId: review.reviewId, commandId: `command-${review.reviewId}`, ownedGraphDigest: review.graphDigest } };
}

/** A clause the local grammar could not serve, for attempt-level announcement cases. */
function unservedClause(wording: string, clauseId: string, support: 'unsupported' | 'guided' | 'needs-clarification' | 'needs-target') {
  return { clauseId, wording, required: true, acceptanceMethod: 'mechanical' as const, operation: null,
    scope: { kind: 'whole-photo' as const }, support, assessment: 'unserved' as const, dependsOn: [], conflictsWith: [] };
}

describe('Creative Partner W1 local lifecycle', () => {
  it('prepares a checked local draft and enables Keep only after the real host review', async () => {
    const f = fixture();
    expect(f.send().code).toBe('accepted');
    await finished(f.controller);
    expect(f.controller.client.getView().actions.keep.enabled).toBe(false);
    prepareReview(f.controller);
    expect(f.controller.client.getView().actions.keep.enabled).toBe(true);
    expect(f.coverage.admit).not.toHaveBeenCalled();
    expect(f.controller.client).not.toHaveProperty('keep');
    expect(f.controller.client).not.toHaveProperty('notify');
  });

  it.each([
    ['a mark removal', { kind: 'mark-removal', retouchPermille: 800 }, false],
    ['an undone blur', { kind: 'sharpen', stdDevMilliPixels: 1000, scalePermille: 900, thresholdPermille: 0, blurMilliPixels: 1500 }, true],
  ] as const)('rebases after a Keep of %s and leaves Undo to the exact History command', async (_name, operation, draftComesBack) => {
    const f = fixture();
    f.stages.interpret.mockImplementationOnce(async request => ({
      code: 'interpreted', brief: request.brief, graph: { ...request.graph, operations: [
        { instanceId: 'mark', scope: { kind: 'whole-photo' }, ...operation },
      ] },
    }));
    expect(f.send('Remove the logo').code).toBe('accepted');
    await finished(f.controller);
    const review = beginKeep(f.controller);
    f.controller.host.notify({ type: 'publication-settled', outcome: committed(review) });
    expect(f.controller.client.getView()).toMatchObject({ currentDraft: null, retainedDrafts: [], publication: 'committed',
      source: { sourceDigest: 'b'.repeat(64) } });
    expect(f.controller.host.peekRestorableKeep?.() !== null).toBe(draftComesBack);
    expect(f.controller.host.refersToKeep?.('undo that')).toBe(true);
  });

  it('rejects raw extra fields and getters before invoking any stage', () => {
    const f = fixture();
    expect(f.controller.client.dispatch({ type: 'submit', text: 'Brighter', context: null, keep: true } as unknown as CreativeAssignmentInputV1))
      .toEqual({ code: 'refused', reason: 'invalid-input' });
    const read = vi.fn(() => 'Brighter');
    expect(f.controller.client.dispatch({ type: 'submit', get text() { return read(); }, context: null })).toEqual({ code: 'refused', reason: 'invalid-input' });
    expect(read).not.toHaveBeenCalled();
    expect(f.stages.observe).not.toHaveBeenCalled();
  });

  it('does not invent a source or automatically submit after the first photo opens', () => {
    const f = fixture(true);
    expect(f.controller.client.getView().source).toBeNull();
    expect(f.send()).toEqual({ code: 'refused', reason: 'needs-source' });
    f.controller.host.notify({ type: 'source-changed', source: f.source });
    expect(f.controller.client.dispatch({ type: 'reconcile-source', source: f.source }).code).toBe('accepted');
    expect(f.stages.observe).not.toHaveBeenCalled();
    expect(f.controller.client.getView().sourceStatus).toBe('current');
  });

  it('retains only the newest successor while an obsolete render settles', async () => {
    const f = fixture();
    const old = deferred<CreativeAssignmentNativeResultV1>();
    let firstRequest: Parameters<CreativeAssignmentStagePortsV1['render']>[0] | null = null;
    f.stages.render.mockImplementationOnce(async (request) => { firstRequest = request; return old.promise; });
    f.send('First');
    await until(f.controller, (view) => view.execution === 'rendering');
    expect(f.send('Second').code).toBe('queued');
    expect(f.send('Third').code).toBe('queued');
    expect(f.controller.client.getView().successor?.text).toBe('Third');
    expect(f.stages.render).toHaveBeenCalledTimes(1);
    old.resolve(prepared(firstRequest!));
    await until(f.controller, (view) => view.execution === 'idle' && view.currentDraft?.intentRevision === 2);
    expect(f.stages.interpret.mock.calls.map(([request]) => request.text)).toEqual(['First', 'Third']);
    expect(f.stages.release).toHaveBeenCalledWith(expect.objectContaining({ attemptId: 'attempt-1' }));
    expect(f.controller.client.getView().displayedFrame?.attempt.attemptId).toBe('attempt-2');
  });

  it('keeps the settled frame while a replacement is pending and ignores a stale input context', async () => {
    const f = fixture(); f.send(); await finished(f.controller);
    const previous = f.controller.client.getView();
    const rendering = deferred<CreativeAssignmentNativeResultV1>();
    f.stages.render.mockImplementationOnce(() => rendering.promise);
    f.send('Warmer');
    await until(f.controller, (view) => view.execution === 'rendering');
    expect(f.controller.client.getView().displayedFrame).toBe(previous.displayedFrame);
    expect(f.controller.client.dispatch({ type: 'steer', text: 'Stale', context: previous.inputContext! }))
      .toEqual({ code: 'refused', reason: 'stale-attempt' });
    f.controller.client.dispatch({ type: 'stop' });
    rendering.resolve({ code: 'refused', reason: 'cancelled' });
    await until(f.controller, (view) => view.execution === 'stopped');
    expect(f.controller.client.getView().displayedFrame).toBe(previous.displayedFrame);
  });

  it.each(['render', 'delivery'] as const)('rechecks the previous draft for Keep after a failed local %s', async failure => {
    const f = fixture();
    f.stages.interpret.mockImplementation(async request => interpretCreativeAssignmentLocallyV1(request));
    f.send('brighten it');
    await finished(f.controller);
    const before = f.controller.client.getView();
    prepareReview(f.controller);
    expect(f.controller.client.getView().actions.keep.enabled).toBe(true);
    if (failure === 'render') f.stages.render.mockResolvedValueOnce({ code: 'refused', reason: 'proof-unavailable' });
    else f.stages.evaluate.mockResolvedValueOnce({ code: 'refused', reason: 'proof-unavailable' });
    expect(f.send('make it warmer').code).toBe('accepted');
    await until(f.controller, view => view.execution === 'idle' && view.refusal === 'proof-unavailable');
    const restored = f.controller.client.getView();
    expect(restored.retainedDraftAfterRefusal).toBe(true);
    expect(restored.currentDraft).toEqual(before.currentDraft);
    expect(restored.displayedFrame).toEqual(before.displayedFrame);
    expect(restored.reply).toEqual(before.reply);
    expect(restored.brief).toEqual(before.brief);
    expect(restored.retainedDrafts).toEqual([before.currentDraft]);
    expect(f.stages.dismissPreview).not.toHaveBeenCalled();
    const review = prepareReview(f.controller);
    expect(review.branchId).toBe(before.currentDraft?.branchId);
    expect(f.controller.client.getView().actions.keep.enabled).toBe(true);
  });

  it('discards the preview and its checked candidate', async () => {
    const f = fixture(); f.send(); await finished(f.controller);
    f.controller.client.dispatch({ type: 'dismiss-preview' });
    expect(f.stages.dismissPreview).toHaveBeenCalledTimes(1);
    expect(f.stages.release).toHaveBeenCalled();
    expect(f.controller.client.getView().currentDraft).toBeNull();
    expect(f.controller.client.getView().presentation).toBe('live-document');
    expect(f.controller.client.getView().execution).toBe('idle');
  });

  it('lets a started Keep settle after its preview is dismissed', async () => {
    const f = fixture(); f.send(); await finished(f.controller);
    const review = beginKeep(f.controller);
    const draft = f.controller.client.getView().currentDraft;
    f.controller.client.dispatch({ type: 'dismiss-preview' });
    expect(f.controller.client.getView().currentDraft).toBe(draft);
    f.controller.host.notify({ type: 'publication-settled', outcome: committed(review) });
    expect(f.controller.client.getView().publication).toBe('committed');
    expect(f.controller.client.getView().source?.historyEpoch).toBeGreaterThan(f.source.historyEpoch);
  });

  it('pauses after a bounded stage and resumes it without restarting interpretation', async () => {
    const f = fixture();
    const observation = deferred<Awaited<ReturnType<CreativeAssignmentStagePortsV1['observe']>>>();
    f.stages.observe.mockReturnValueOnce(observation.promise);
    f.send();
    expect(f.controller.client.dispatch({ type: 'pause' }).code).toBe('accepted');
    observation.resolve({ code: 'observed', source: f.source });
    await until(f.controller, (view) => view.execution === 'paused');
    expect(f.stages.interpret).not.toHaveBeenCalled();
    expect(f.coverage.revoke).not.toHaveBeenCalled();
    expect(f.controller.client.dispatch({ type: 'continue' }).code).toBe('accepted');
    await finished(f.controller);
    expect(f.stages.observe).toHaveBeenCalledTimes(1);
    expect(f.stages.interpret).toHaveBeenCalledTimes(1);
  });

  it('Stop wakes a paused stage and never dispatches the remaining pipeline', async () => {
    const f = fixture();
    const observation = deferred<Awaited<ReturnType<CreativeAssignmentStagePortsV1['observe']>>>();
    f.stages.observe.mockReturnValueOnce(observation.promise);
    f.send(); f.controller.client.dispatch({ type: 'pause' });
    observation.resolve({ code: 'observed', source: f.source });
    await until(f.controller, (view) => view.execution === 'paused');
    f.controller.client.dispatch({ type: 'stop' });
    await until(f.controller, (view) => view.execution === 'stopped');
    expect(f.stages.interpret).not.toHaveBeenCalled();
    expect(f.coverage.revoke).toHaveBeenCalledTimes(1);
  });

  it('invalidates drafts on manual source drift and preserves the actual human source', async () => {
    const f = fixture(); f.send(); await finished(f.controller);
    const humanSource = { ...f.source, revision: 7, historyEpoch: 3 };
    f.controller.host.notify({ type: 'source-changed', source: humanSource });
    expect(f.controller.client.getView().source).toEqual(humanSource);
    expect(f.controller.client.getView().displayedFrame).toBeNull();
    expect(f.send()).toEqual({ code: 'refused', reason: 'stale-source' });
    expect(f.controller.client.dispatch({ type: 'reconcile-source', source: f.source })).toEqual({ code: 'refused', reason: 'stale-source' });
    expect(f.controller.client.dispatch({ type: 'reconcile-source', source: humanSource }).code).toBe('accepted');
    expect(f.controller.client.getView().currentDraft).toBeNull();
    expect(f.stages.render).toHaveBeenCalledTimes(1);
  });

  it('does not obsolete a draft when the host reports the identical source', async () => {
    const f = fixture(); f.send(); await finished(f.controller);
    f.controller.host.notify({ type: 'source-changed', source: { ...f.source } });
    expect(f.controller.client.getView().sourceStatus).toBe('current');
    expect(f.controller.client.getView().displayedFrame).not.toBeNull();
  });

  it('holds the newest Keep successor until proven settlement and rebinds the live anchor', async () => {
    const f = fixture(); f.send(); await finished(f.controller);
    const review = beginKeep(f.controller);
    expect(f.controller.client.getView().publication).toBe('committing');
    f.send('Second'); f.send('Third');
    expect(f.stages.render).toHaveBeenCalledTimes(1);
    f.controller.host.notify({ type: 'publication-settled', outcome: committed(review) });
    await until(f.controller, (view) => view.execution === 'idle' && view.currentDraft?.intentRevision === 2);
    const second = f.stages.render.mock.calls[1]![0];
    expect(second.attempt.source.sourceDigest).toBe('b'.repeat(64));
    expect(second.graph.sourceDigest).toBe(f.source.sourceDigest);
    expect(second.attempt.parentBranchId).toBe(review.branchId);
  });

  it('Stop removes the Keep successor while still recording a proven late commit', async () => {
    const f = fixture(); f.send(); await finished(f.controller);
    const review = beginKeep(f.controller); f.send('Do not start');
    f.controller.client.dispatch({ type: 'stop' });
    f.controller.host.notify({ type: 'publication-settled', outcome: committed(review) });
    expect(f.controller.client.getView().publication).toBe('committed');
    expect(f.controller.client.getView().execution).toBe('idle');
    expect(f.controller.client.getView().successor).toBeNull();
    expect(f.stages.render).toHaveBeenCalledTimes(1);
  });

  it('withdraws a prepared review atomically on Stop', async () => {
    const f = fixture(); f.send(); await finished(f.controller);
    const review = prepareReview(f.controller);
    let notifications = 0;
    const unsubscribe = f.controller.client.subscribe(() => { notifications += 1; });
    expect(f.controller.client.dispatch({ type: 'stop' })).toEqual({ code: 'accepted' });
    unsubscribe();
    expect(notifications).toBe(1);
    expect(f.controller.client.getView()).toMatchObject({ execution: 'idle', publication: 'none', publicationReview: null });
    // The host must prepare a new review; a stale private review event is rejected after a newer frame.
    f.controller.host.notify({ type: 'publication-review-prepared', review: { ...review, finalFrameId: 'stale-frame' } });
    expect(f.controller.client.getView().publicationReview).toBeNull();
  });

  it.each(['refused', 'uncertain'] as const)('has nothing left to Continue after a late %s Keep settlement', async (outcomeCode) => {
    const f = fixture(); f.send(); await finished(f.controller);
    const review = beginKeep(f.controller);
    expect(f.controller.client.dispatch({ type: 'stop' })).toEqual({ code: 'accepted' });
    expect(f.controller.client.dispatch({ type: 'continue' })).toEqual({ code: 'refused', reason: 'busy' });
    if (outcomeCode === 'uncertain') {
      f.controller.host.notify({ type: 'publication-settled', outcome: { code: 'uncertain', reviewId: review.reviewId } });
      expect(f.controller.client.getView()).toMatchObject({ execution: 'idle', publication: 'uncertain', publicationReview: null });
      expect(f.controller.client.dispatch({ type: 'continue' })).toEqual({ code: 'refused', reason: 'recovery-required' });
      return;
    }
    f.controller.host.notify({ type: 'publication-settled', outcome: { code: 'refused', reviewId: review.reviewId, reason: 'cancelled' } });
    expect(f.controller.client.getView()).toMatchObject({ execution: 'idle', publication: 'none', publicationReview: null });
  });

  it('ignores a mismatched late Keep settlement until the matching review settles', async () => {
    const f = fixture(); f.send(); await finished(f.controller);
    const review = beginKeep(f.controller);
    f.controller.client.dispatch({ type: 'stop' });
    f.controller.host.notify({ type: 'publication-settled', outcome: { code: 'refused', reviewId: 'other-review', reason: 'cancelled' } });
    expect(f.controller.client.getView()).toMatchObject({ execution: 'stopping', publication: 'committing' });
    f.controller.host.notify({ type: 'publication-settled', outcome: { code: 'refused', reviewId: review.reviewId, reason: 'cancelled' } });
    expect(f.controller.client.getView()).toMatchObject({ execution: 'idle', publication: 'none', publicationReview: null });
  });

  it('uncertain Keep preserves successor words but blocks all execution', async () => {
    const f = fixture(); f.send(); await finished(f.controller);
    const review = beginKeep(f.controller); f.send('Retain these words');
    f.controller.host.notify({ type: 'publication-settled', outcome: { code: 'uncertain', reviewId: review.reviewId } });
    expect(f.controller.client.getView().successor).toMatchObject({ text: 'Retain these words', status: 'blocked' });
    expect(f.controller.client.dispatch({ type: 'continue' })).toEqual({ code: 'refused', reason: 'recovery-required' });
    expect(f.send()).toEqual({ code: 'refused', reason: 'recovery-required' });
    expect(f.stages.render).toHaveBeenCalledTimes(1);
  });

  it('distinguishes the expected Keep source event from later unrelated source drift', async () => {
    const f = fixture(); f.send(); await finished(f.controller);
    const review = beginKeep(f.controller);
    const outcome = committed(review);
    if (outcome.code !== 'committed') throw new Error('fixture');
    f.controller.host.notify({ type: 'source-changed', source: outcome.anchor.currentSource });
    f.controller.host.notify({ type: 'publication-settled', outcome });
    expect(f.controller.client.getView().sourceStatus).toBe('current');
    f.controller.host.notify({ type: 'source-changed', source: { ...outcome.anchor.currentSource, historyEpoch: 10 } });
    expect(f.controller.client.getView().sourceStatus).toBe('changed');
  });

  it('preserves spent accounting through Keep, Stop and listener remount, and restores no permission', async () => {
    const f = fixture();
    f.setAllowance({ allowanceId: 'allowance-1', status: 'current', requestsSpent: 4, requestsLimit: 6,
      modelAttemptsSpent: 2, modelAttemptsLimit: 3, automaticRevisionsSpent: 0, automaticRevisionsLimit: 1,
      activeMillisecondsSpent: 5000, activeMillisecondsLimit: 120000, expiresAt: 100000 });
    f.send(); await finished(f.controller);
    const unsubscribe = f.controller.client.subscribe(() => undefined); unsubscribe();
    const review = beginKeep(f.controller);
    f.controller.host.notify({ type: 'publication-settled', outcome: committed(review) });
    f.controller.client.dispatch({ type: 'stop' });
    expect(f.controller.client.dispatch({ type: 'continue' }).code).toBe('refused');
    expect(f.controller.client.getView().allowance).toMatchObject({ status: 'revoked', requestsSpent: 4, modelAttemptsSpent: 2, activeMillisecondsSpent: 5000 });
    expect(f.coverage.admit).not.toHaveBeenCalled();
    expect(f.coverage.continue).not.toHaveBeenCalled();
  });

  it('defaults to collaboration and changes cadence without starting work or granting coverage', () => {
    const f = fixture();
    expect(f.controller.client.getView().involvement.qualified).toEqual(['guide', 'collaborate', 'finish-draft']);
    expect(f.controller.client.getView().involvement.effective).toBe('collaborate');
    expect(f.controller.client.dispatch({ type: 'set-involvement', involvement: 'finish-draft' })).toEqual({ code: 'accepted' });
    expect(f.coverage.admit).not.toHaveBeenCalled();
    expect(f.stages.observe).not.toHaveBeenCalled();
  });

  it('leaves an asynchronous unsupported refusal visible without any fallback', async () => {
    const f = fixture();
    f.stages.interpret.mockResolvedValueOnce({ code: 'refused', reason: 'unsupported' });
    f.send('Unsupported request');
    await until(f.controller, (view) => view.refusal === 'unsupported');
    expect(f.controller.client.getView().execution).toBe('idle');
    expect(f.stages.propose).not.toHaveBeenCalled();
    expect(f.coverage.admit).not.toHaveBeenCalled();
    f.send('Supported request');
    expect(f.controller.client.getView().refusal).toBeNull();
    await finished(f.controller);
  });

  it('answers a stage that proposes no draft with an invalid plan, not a full draft', async () => {
    clearDiagnostics();
    const f = fixture();
    f.stages.propose.mockResolvedValueOnce({ code: 'proposed', drafts: [] });
    f.send('Make these white');
    await until(f.controller, (view) => view.refusal !== null);
    expect(f.controller.client.getView().refusal).toBe('invalid-plan');
    expect(getDiagnostics().map(entry => entry.detail)).toEqual(['draft-proposal:invalid-plan']);
    clearDiagnostics();
  });

  it('announces an unsupported-only request as unsupported instead of asking for an answer', async () => {
    const f = fixture();
    f.stages.interpret.mockImplementationOnce(async (request) => ({ code: 'interpreted', graph: request.graph,
      brief: { ...request.brief, clauses: [unservedClause('Give it a vintage film look', 'clause-1', 'unsupported')] } }));
    f.send('Give it a vintage film look');
    await until(f.controller, (view) => view.refusal !== null);
    // CP1 §5/§7: every clause says "not supported here yet", so the attempt may not ask a question
    // it has nothing to ask about. It states the reason it actually has and offers no draft.
    expect(f.controller.client.getView().refusal).toBe('unsupported');
    expect(f.stages.propose).not.toHaveBeenCalled();
    expect(f.controller.client.getView().currentDraft).toBeNull();
    expect(f.controller.client.getView().brief?.clauses.map((clause) => clause.support)).toEqual(['unsupported']);
  });

  it('announces a request only another editing workflow could serve as unsupported', async () => {
    const f = fixture();
    f.stages.interpret.mockImplementationOnce(async (request) => ({ code: 'interpreted', graph: request.graph,
      brief: { ...request.brief, clauses: [unservedClause('Remove the car', 'clause-1', 'guided')] } }));
    f.send('Remove the car');
    await until(f.controller, (view) => view.refusal !== null);
    expect(f.controller.client.getView().refusal).toBe('unsupported');
    expect(f.stages.propose).not.toHaveBeenCalled();
  });

  // MAGIC1 L2: on the device a request that leaves the graph as it was is answered with a reply hint and
  // never reaches propose (`assignmentCoordinator.magic1.test.ts`); model-routed work keeps its question stage.
  it('leaves a genuinely ambiguous clause to its clarification question', async () => {
    const f = fixture(false, { getOrigin: () => 'model' });
    f.stages.interpret.mockImplementationOnce(async (request) => ({ code: 'interpreted', graph: request.graph,
      brief: { ...request.brief, clauses: [unservedClause('Make it warmer or cooler', 'clause-1', 'needs-clarification')] } }));
    f.send('Make it warmer or cooler');
    await finished(f.controller);
    // Ambiguity is not unsupported meaning: this attempt still reaches the stage that owns the question.
    expect(f.stages.propose).toHaveBeenCalledTimes(1);
    expect(f.controller.client.getView().refusal).toBeNull();
  });

  it('verifies the canonical draft digest before native rendering', async () => {
    const f = fixture();
    f.stages.propose.mockImplementationOnce(async (request) => ({ code: 'proposed', drafts: [{
      assignmentId: request.attempt.assignmentId, branchId: 'branch-1', parentBranchId: null,
      intentRevision: request.attempt.intentRevision, sourceDigest: request.graph.sourceDigest,
      graphDigest: 'f'.repeat(64), graph: request.graph,
    }] }));
    f.send(); await until(f.controller, (view) => view.refusal === 'invalid-input');
    expect(f.stages.render).not.toHaveBeenCalled();
  });

  it('refuses semantic optimism presented instead of native mechanical evidence', async () => {
    const f = fixture();
    f.stages.render.mockImplementationOnce(async (request) => {
      const result = prepared(request);
      if (result.code !== 'draft-ready') return result;
      return { ...result, evidence: [{ evidenceId: 'opinion-1', binding: result.evidence[0]!.binding,
        clauseIds: [], channel: 'semantic', requestId: 'request-1', verdict: 'supports', inspectedPartIds: ['part-1'], observation: 'Looks correct' }] };
    });
    f.send(); await until(f.controller, (view) => view.refusal === 'proof-unavailable');
    expect(f.stages.evaluate).not.toHaveBeenCalled();
    expect(f.controller.client.getView().actions.keep.enabled).toBe(false);
  });

  it('binds evidence to the frame render generation rather than the source lifetime', async () => {
    const f = fixture();
    f.stages.render.mockImplementationOnce(async (request) => {
      const result = prepared(request);
      if (result.code !== 'draft-ready') return result;
      return { ...result, frame: { ...result.frame, renderGeneration: 5 },
        evidence: result.evidence.map((item) => ({ ...item, binding: { ...item.binding, renderGeneration: 5 } })) };
    });
    f.send(); await finished(f.controller);
    expect(f.controller.client.getView().displayedFrame?.renderGeneration).toBe(5);
  });

  it('keeps no-change as a decision without enabling a native Keep', async () => {
    const f = fixture();
    f.stages.evaluate.mockImplementationOnce(async (request) => ({ code: 'evaluated',
      evaluation: { disposition: 'no-change', branchId: request.draft.branchId, clauseIds: [], evidence: request.evidence } }));
    f.send(); await until(f.controller, (view) => view.decision?.kind === 'no-change');
    prepareReview(f.controller);
    expect(f.controller.client.getView().actions.keep.enabled).toBe(false);
    expect(f.controller.client.getView().actions['choose-direction'].enabled).toBe(false);
  });

  it('uses a host-bound target decision and keeps region acceptance separate from Keep', async () => {
    const f = fixture(); f.send(); await finished(f.controller);
    prepareReview(f.controller);
    const exact = f.controller.client.getView().displayedFrame!;
    f.controller.host.notify({ type: 'region-review-started', decisionId: 'area-choice', frame: exact });
    expect(f.controller.client.getView().decision?.kind).toBe('target');
    expect(f.controller.client.getView().actions.keep.enabled).toBe(false);
    const region = { ...creativeAssignmentRegionFixtureV1(), referenceBranchId: exact.branchId, referenceFrameId: exact.frameId };
    expect(f.controller.client.dispatch({ type: 'accept-region', region, context: f.controller.client.getView().inputContext! }).code).toBe('accepted');
    expect(f.controller.client.getView().scope).toEqual({ kind: 'region', regionId: region.regionId });
    expect(f.controller.client.getView().decision).toBeNull();
    expect(f.stages.render).toHaveBeenCalledTimes(1);
    f.controller.client.dispatch({ type: 'set-scope', scope: { kind: 'whole-photo' }, context: f.controller.client.getView().inputContext! });
    f.send('Brighter overall');
    await until(f.controller, (view) => view.currentDraft?.intentRevision === 2 && view.execution === 'idle');
    expect(f.stages.interpret.mock.calls[1]![0].scope).toEqual({ kind: 'whole-photo' });
    expect(f.stages.interpret.mock.calls[1]![0].graph.regions).toHaveLength(1);
  });

  it('projects newly accepted regions from the current graph as detached frozen metadata without native work', async () => {
    const f = fixture(); f.send(); await finished(f.controller);
    const previousDraft = f.controller.client.getView().currentDraft!;
    const frame = f.controller.client.getView().displayedFrame!;
    f.controller.host.notify({ type: 'region-review-started', decisionId: 'area-choice', frame });
    const region = { ...creativeAssignmentRegionFixtureV1(), referenceBranchId: frame.branchId, referenceFrameId: frame.frameId };
    expect(f.controller.client.dispatch({ type: 'accept-region', region, context: f.controller.client.getView().inputContext! }).code).toBe('accepted');
    expect(f.controller.client.getView().currentDraft).toBe(previousDraft);
    expect(previousDraft.graph.regions).toHaveLength(0);
    const snapshot = f.controller.client.getReviewedRegions()!;
    expect(snapshot.regions).toEqual([region]); expect(snapshot.regions[0]).not.toBe(region);
    expect(snapshot.regions[0].source).not.toBe(region.source);
    expect(snapshot.source).not.toBe(f.controller.client.getView().source);
    for (const value of [snapshot, snapshot.regions, snapshot.regions[0], snapshot.regions[0].source,
      snapshot.source, snapshot.context, snapshot.scope]) expect(Object.isFrozen(value)).toBe(true);
    expect(() => Reflect.set(snapshot.regions[0].source, 'sourceDigest', 'forged')).not.toThrow();
    expect(snapshot.regions[0].source.sourceDigest).toBe(region.source.sourceDigest);
    const revision = snapshot.viewRevision;
    expect(f.controller.client.dispatch({ type: 'set-scope', scope: { kind: 'whole-photo' }, context: snapshot.context! }).code).toBe('accepted');
    const next = f.controller.client.getReviewedRegions()!;
    expect(next.viewRevision).toBe(revision + 1); expect(next.scope).toEqual({ kind: 'whole-photo' });
    expect(snapshot.scope).toEqual({ kind: 'region', regionId: region.regionId }); expect(next.regions).toEqual(snapshot.regions);
    expect(f.stages.render).toHaveBeenCalledOnce(); expect(f.coverage.admit).not.toHaveBeenCalled();
    f.controller.host.dispose(); expect(f.controller.client.getReviewedRegions()).toBeNull();
  });

  it('cancels only the matching region decision and preserves the exact candidate', async () => {
    const f = fixture(); f.send(); await finished(f.controller);
    const frame = f.controller.client.getView().displayedFrame!;
    f.controller.host.notify({ type: 'region-review-started', decisionId: 'area-choice', frame });
    f.controller.host.notify({ type: 'region-review-cancelled', decisionId: 'unrelated-choice' });
    expect(f.controller.client.getView().decision?.decisionId).toBe('area-choice');
    f.controller.host.notify({ type: 'region-review-cancelled', decisionId: 'area-choice' });
    expect(f.controller.client.getView().decision).toBeNull();
    expect(f.controller.client.getView().displayedFrame).toBe(frame);
    expect(f.stages.release).not.toHaveBeenCalled();
  });

  it('refuses a stale publication review and ignores an unrelated commit settlement', async () => {
    const f = fixture(); f.send(); await finished(f.controller);
    const review = prepareReview(f.controller);
    f.controller.host.notify({ type: 'publication-review-prepared', review: { ...review, finalFrameId: 'different-frame' } });
    expect(f.controller.client.getView().publicationReview).toEqual(review);
    const before = f.controller.client.getView();
    f.controller.host.notify({ type: 'publication-settled', outcome: committed(review) });
    expect(f.controller.client.getView()).toBe(before);
  });

  it('explicit Continue retries interrupted local work with fresh attempt bindings', async () => {
    const f = fixture();
    const old = deferred<Awaited<ReturnType<CreativeAssignmentStagePortsV1['observe']>>>();
    f.stages.observe.mockReturnValueOnce(old.promise);
    f.send(); f.controller.client.dispatch({ type: 'stop' });
    old.resolve({ code: 'observed', source: f.source });
    await until(f.controller, (view) => view.execution === 'stopped');
    f.controller.client.dispatch({ type: 'continue' });
    await finished(f.controller);
    expect(f.stages.observe.mock.calls[1]![0].attempt.workEpoch).toBeGreaterThan(f.stages.observe.mock.calls[0]![0].attempt.workEpoch);
    expect(f.stages.interpret).toHaveBeenCalledTimes(1);
    expect(f.coverage.admit).not.toHaveBeenCalled();
  });

  it('retains a stable detached view and accepts no publication facts through client dispatch', () => {
    const f = fixture();
    const view = f.controller.client.getView();
    expect(f.controller.client.getView()).toBe(view);
    expect(Object.isFrozen(view.involvement.qualified)).toBe(true);
    expect(Object.isFrozen(view.source)).toBe(true);
    expect(f.controller.client.dispatch({ type: 'publication-started', reviewId: 'fake', branchId: 'fake' } as unknown as CreativeAssignmentInputV1))
      .toEqual({ code: 'refused', reason: 'invalid-input' });
  });

  it('rechecks currentness after listeners Stop at the render boundary', async () => {
    const f = fixture();
    const unsubscribe = f.controller.client.subscribe(() => {
      if (f.controller.client.getView().execution === 'rendering') f.controller.client.dispatch({ type: 'stop' });
    });
    f.send(); await until(f.controller, (view) => view.execution === 'stopped'); unsubscribe();
    expect(f.stages.render).not.toHaveBeenCalled();
    expect(f.stages.release).toHaveBeenCalledTimes(1);
  });

  it('never installs a late render over a manually changed photo', async () => {
    const f = fixture();
    const late = deferred<CreativeAssignmentNativeResultV1>();
    let request: Parameters<CreativeAssignmentStagePortsV1['render']>[0] | null = null;
    f.stages.render.mockImplementationOnce(async (input) => { request = input; return late.promise; });
    f.send(); await until(f.controller, (view) => view.execution === 'rendering');
    const human = { ...f.source, historyEpoch: 8, sourceDigest: 'c'.repeat(64) };
    f.controller.host.notify({ type: 'source-changed', source: human });
    late.resolve(prepared(request!));
    await vi.waitFor(() => expect(f.stages.release).toHaveBeenCalledTimes(1));
    expect(f.controller.client.getView().source).toEqual(human);
    expect(f.controller.client.getView().currentDraft).toBeNull();
    expect(f.stages.evaluate).not.toHaveBeenCalled();
  });

  it('dismissal during work discards the arriving draft without stopping the work', async () => {
    const f = fixture();
    const observation = deferred<Awaited<ReturnType<CreativeAssignmentStagePortsV1['observe']>>>();
    f.stages.observe.mockReturnValueOnce(observation.promise);
    f.send(); f.controller.client.dispatch({ type: 'dismiss-preview' });
    observation.resolve({ code: 'observed', source: f.source });
    await finished(f.controller);
    expect(f.controller.client.getView().presentation).toBe('live-document');
    expect(f.controller.client.getView().currentDraft).toBeNull();
    expect(f.coverage.revoke).not.toHaveBeenCalled();
    expect(f.stages.dismissPreview.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('settles a started publication truthfully even after final host disposal', async () => {
    const f = fixture(); f.send(); await finished(f.controller);
    const review = beginKeep(f.controller);
    f.controller.host.dispose();
    f.controller.host.notify({ type: 'publication-settled', outcome: committed(review) });
    expect(f.controller.client.getView().publication).toBe('committed');
    expect(f.controller.client.getView().actions.submit.enabled).toBe(false);
    expect(f.controller.client.getView().source?.revision).toBe(1);
    expect(f.stages.render).toHaveBeenCalledTimes(1);
  });

  it('retains at most three candidates and releases only the displaced attempt', async () => {
    const f = fixture();
    for (let index = 1; index <= 4; index++) {
      f.send(`Direction ${index}`);
      await until(f.controller, (view) => view.currentDraft?.intentRevision === index && view.execution === 'idle');
    }
    expect(f.controller.client.getView().retainedDrafts.map((draft) => draft.branchId)).toEqual(['branch-2', 'branch-3', 'branch-4']);
    expect(f.stages.release).toHaveBeenCalledTimes(1);
    expect(f.stages.release).toHaveBeenCalledWith(expect.objectContaining({ attemptId: 'attempt-1' }));
    expect(f.controller.client.getView().displayedFrame?.branchId).toBe('branch-4');
  });

  it('requires a fresh host admission after a source invalidation without inventing a digest', async () => {
    const f = fixture(); f.send(); await finished(f.controller);
    f.controller.host.notify({ type: 'source-invalidated', available: true });
    expect(f.controller.client.getView().sourceStatus).toBe('changed');
    expect(f.controller.client.getView().source).toEqual(f.source);
    expect(f.controller.client.getView().displayedFrame).toBeNull();
    expect(f.controller.client.dispatch({ type: 'reconcile-source', source: f.source })).toEqual({ code: 'refused', reason: 'stale-source' });
    const admitted = { ...f.source, historyEpoch: 2, revision: 2, sourceDigest: 'e'.repeat(64) };
    f.controller.host.notify({ type: 'source-changed', source: admitted });
    expect(f.controller.client.dispatch({ type: 'reconcile-source', source: admitted }).code).toBe('accepted');
    expect(f.controller.client.getView().sourceStatus).toBe('current');
    expect(f.stages.render).toHaveBeenCalledTimes(1);
  });

  it('allows a fresh identical host admission but never a copied pre-invalidation stamp alone', () => {
    const f = fixture();
    f.controller.host.notify({ type: 'source-invalidated', available: true });
    expect(f.controller.client.dispatch({ type: 'reconcile-source', source: f.source }).code).toBe('refused');
    f.controller.host.notify({ type: 'source-changed', source: { ...f.source } });
    expect(f.controller.client.dispatch({ type: 'reconcile-source', source: f.source }).code).toBe('accepted');
    expect(f.stages.observe).not.toHaveBeenCalled();
  });

  it('records a proven Keep but requires readmission after unmatched source invalidation during it', async () => {
    const f = fixture(); f.send(); await finished(f.controller);
    const review = beginKeep(f.controller); f.send('Queued direction');
    f.controller.host.notify({ type: 'source-invalidated', available: true });
    f.controller.host.notify({ type: 'publication-settled', outcome: committed(review) });
    expect(f.controller.client.getView().publication).toBe('committed');
    expect(f.controller.client.getView().sourceStatus).toBe('changed');
    expect(f.controller.client.getView().successor?.status).toBe('blocked');
    expect(f.stages.render).toHaveBeenCalledTimes(1);
  });
  it.each([
    ['guide', 'meaningful-local', true, true], ['collaborate', 'meaningful-local', true, false],
    ['collaborate', 'taste', true, true], ['finish-draft', 'taste', true, false],
    ['finish-draft', 'permission', false, true], ['finish-draft', 'taste', false, true],
  ] as const)('applies %s cadence to %s only when delegation is covered', async (mode, kind, delegated, waits) => {
    const f = fixture();
    f.controller.client.dispatch({ type: 'set-involvement', involvement: mode });
    f.stages.evaluate.mockImplementation(async (request) => ({ code: 'evaluated', evaluation: {
      disposition: 'ask', evidence: request.evidence, decision: { decisionId: 'decision-1', kind,
        attempt: request.attempt, branchIds: [request.draft.branchId], clauseIds: [], delegatedResolutionAllowed: delegated },
    } }));
    f.send();
    await until(f.controller, (view) => view.currentDraft !== null && (view.execution === 'idle' || view.execution === 'awaiting-choice'));
    expect(f.controller.client.getView().execution).toBe(waits ? 'awaiting-choice' : 'idle');
    expect(f.controller.client.getView().actions.keep.enabled).toBe(false);
  });

  it('a mode switch releases only the current submitted covered creative choice', async () => {
    const f = fixture();
    f.controller.client.dispatch({ type: 'set-involvement', involvement: 'guide' });
    f.stages.evaluate.mockImplementation(async (request) => ({ code: 'evaluated', evaluation: {
      disposition: 'ask', evidence: request.evidence, decision: { decisionId: 'decision-1', kind: 'meaningful-local',
        attempt: request.attempt, branchIds: [request.draft.branchId], clauseIds: [], delegatedResolutionAllowed: true },
    } }));
    f.send(); await until(f.controller, (view) => view.execution === 'awaiting-choice');
    f.controller.client.dispatch({ type: 'set-involvement', involvement: 'collaborate' });
    expect(f.controller.client.getView().decision).toBeNull();
    expect(f.stages.render).toHaveBeenCalledTimes(1);
    expect(f.coverage.admit).not.toHaveBeenCalled();
  });

  it('projects mechanical fulfillment and preserves an unserved clause after Keep', async () => {
    const f = fixture();
    f.stages.interpret.mockImplementation(async (request) => ({ code: 'interpreted', graph: {
      ...request.graph, operations: [{ instanceId: 'exposure', scope: { kind: 'whole-photo' }, kind: 'exposure', exposureMilliEv: 250 }],
    }, brief: { ...request.brief, clauses: [
      { ...creativeAssignmentBriefFixtureV1().clauses[0]!, operation: { kind: 'exposure', exposureMilliEv: 250 } },
      { ...creativeAssignmentBriefFixtureV1().clauses[0]!, clauseId: 'unsupported', operation: null, support: 'unsupported' },
    ] } }));
    f.send(); await finished(f.controller);
    expect(f.controller.client.getView().brief?.clauses.map((clause) => clause.assessment)).toEqual(['mechanically-verified', 'unserved']);
    expect(f.controller.client.getView().announcement?.code).toBe('partial');
    const review = beginKeep(f.controller);
    f.controller.host.notify({ type: 'publication-settled', outcome: committed(review) });
    expect(f.controller.client.getView().announcement?.code).toBe('partial');
    expect(f.controller.client.getView().brief?.clauses[1]?.assessment).toBe('unserved');
  });

  it('renders two bounded alternatives and restores the incumbent when neither dominates', async () => {
    const f = fixture();
    f.stages.propose.mockImplementation(async (request) => {
      const drafts = await Promise.all([250, 500].map((value, index) => createCreativeAssignmentDraftV1({
        assignmentId: request.attempt.assignmentId, branchId: `alternative-${index}`, parentBranchId: request.attempt.parentBranchId,
        intentRevision: request.attempt.intentRevision, graph: { ...request.graph,
          operations: [{ instanceId: 'exposure', scope: { kind: 'whole-photo' }, kind: 'exposure', exposureMilliEv: value }] },
      })));
      return { code: 'proposed', drafts: drafts as CreativeAssignmentDraftV1[] };
    });
    f.send(); await finished(f.controller);
    expect(f.stages.render).toHaveBeenCalledTimes(2);
    expect(f.stages.showRetained).toHaveBeenCalledTimes(1);
    expect(f.controller.client.getView().currentDraft?.branchId).toBe('alternative-0');
    expect(f.controller.client.getView().displayedFrame?.branchId).toBe('alternative-0');
    expect(f.controller.client.getView().retainedDrafts).toHaveLength(2);
    expect(f.stages.render.mock.calls[0]![0].attempt.attemptId).not.toBe(f.stages.render.mock.calls[1]![0].attempt.attemptId);
  });

  it('refuses duplicate proposed graphs before a second native attempt', async () => {
    const f = fixture();
    f.stages.propose.mockImplementation(async (request) => {
      const first = await createCreativeAssignmentDraftV1({ assignmentId: request.attempt.assignmentId,
        branchId: 'a', parentBranchId: null, intentRevision: request.attempt.intentRevision, graph: request.graph });
      return { code: 'proposed', drafts: [first!, { ...first!, branchId: 'b' }] };
    });
    f.send(); await until(f.controller, (view) => view.refusal !== null);
    expect(f.controller.client.getView().refusal).toBe('invalid-input');
    expect(f.stages.render).toHaveBeenCalledTimes(1);
  });

  it('captures explicit model origin and preflights without ever falling back to local work', async () => {
    const f = fixture(false, { getOrigin: () => 'model' });
    f.coverage.admit.mockReturnValueOnce({ code: 'refused', reason: 'permission-required' } as never);
    f.send(); await until(f.controller, (view) => view.refusal !== null);
    expect(f.stages.observe.mock.calls[0]![0].attempt.origin).toBe('model');
    expect(f.stages.interpret).toHaveBeenCalledTimes(1);
    expect(f.stages.propose).not.toHaveBeenCalled();
    expect(f.stages.render).not.toHaveBeenCalled();
  });

  it.each(['guide', 'collaborate', 'finish-draft', 'stop-during-admission'] as const)('bounds a justified model revision in %s mode', async (mode) => {
    const renderRevision = vi.fn<CreativeAssignmentStagePortsV1['render']>(async (request) => prepared(request));
    const admissionStarted = deferred<void>();
    const admissionGate = deferred<void>();
    const admitRevision = vi.fn<NonNullable<CreativeAssignmentCoordinatorOptionsV1['admitRevision']>>(async (request, signal) => {
      expect(request.attempt.parentBranchId).toBe(request.draft.parentBranchId);
      expect(request.currentDraft?.branchId).toBe(request.draft.parentBranchId);
      expect(signal.aborted).toBe(false);
      admissionStarted.resolve();
      if (mode === 'stop-during-admission') await admissionGate.promise;
      return { capability: 'admitted', protection: 'compatible' };
    });
    const f = fixture(false, { getOrigin: () => 'model', renderRevision, now: () => 1000, admitRevision });
    f.controller.client.dispatch({ type: 'set-involvement', involvement: mode === 'stop-during-admission' ? 'finish-draft' : mode });
    f.setAllowance({ allowanceId: 'allowance-1', status: 'current', requestsSpent: 2, requestsLimit: 6,
      modelAttemptsSpent: 1, modelAttemptsLimit: 3, automaticRevisionsSpent: 0, automaticRevisionsLimit: 1,
      activeMillisecondsSpent: 10, activeMillisecondsLimit: 120000, expiresAt: 2000 });
    f.stages.interpret.mockImplementation(async (request) => ({ code: 'interpreted', brief: { ...request.brief,
      clauses: [{ ...creativeAssignmentBriefFixtureV1().clauses[0]!, acceptanceMethod: 'semantic-advisory',
        operation: { kind: 'exposure', exposureMilliEv: 250 } }],
    }, graph: { ...request.graph, operations: [{ instanceId: 'exposure', scope: { kind: 'whole-photo' }, kind: 'exposure', exposureMilliEv: 250 }] } }));
    f.stages.evaluate.mockImplementation(async (request) => {
      const revised = request.draft.branchId.endsWith(':revision');
      const semantic: CreativeAssignmentEvidenceV1 = { evidenceId: revised ? 'semantic-final' : 'semantic-first',
        binding: { ...request.evidence[0]!.binding, attempt: { ...request.attempt, source: { ...request.attempt.source } } },
        clauseIds: ['clause-1'], channel: 'semantic', requestId: revised ? 'review-final' : 'review-first', inspectedPartIds: ['part-1'], verdict: revised ? 'supports' : 'uncertain',
        observation: 'A bounded observation' };
      const evidence = [...request.evidence, semantic];
      return { code: 'evaluated', evaluation: revised
        ? { disposition: 'present', branchId: request.draft.branchId, clauseIds: [], evidence }
        : { disposition: 'revise', branchId: request.draft.branchId, clauseIds: ['clause-1'], evidence,
          graph: { ...request.graph, operations: [{ instanceId: 'exposure', scope: { kind: 'whole-photo' }, kind: 'exposure', exposureMilliEv: 500 }] } } };
    });
    f.send();
    if (mode === 'stop-during-admission') {
      await admissionStarted.promise;
      f.controller.client.dispatch({ type: 'stop' });
      expect(admitRevision.mock.calls[0]![1].aborted).toBe(true);
      admissionGate.resolve();
      await new Promise<void>(resolve => setTimeout(resolve, 0));
      expect(renderRevision).not.toHaveBeenCalled();
      expect(f.controller.client.getView().execution).toBe('stopped');
      expect(f.controller.client.getView().currentDraft?.branchId).toBe('branch-1');
      return;
    }
    if (mode === 'guide') {
      await until(f.controller, (view) => view.execution === 'awaiting-choice');
      expect(renderRevision).not.toHaveBeenCalled();
      const view = f.controller.client.getView();
      f.controller.client.dispatch({ type: 'choose-direction', decisionId: view.decision!.decisionId,
        branchId: view.currentDraft!.branchId, context: view.inputContext! });
    }
    await until(f.controller, (view) => view.execution === 'idle' && view.currentDraft?.branchId.endsWith(':revision') === true);
    expect(f.stages.render).toHaveBeenCalledTimes(1);
    expect(renderRevision).toHaveBeenCalledTimes(1);
    expect(f.stages.evaluate).toHaveBeenCalledTimes(2);
    expect(renderRevision.mock.calls[0]![0].attempt.parentBranchId).toBe('branch-1');
    expect(renderRevision.mock.calls[0]![0].attempt).toBe(admitRevision.mock.calls[0]![0].attempt);
    expect(f.controller.client.getView().brief?.clauses[0]?.assessment).toBe('visually-supported');
    expect(f.controller.client.getView().actions.keep.enabled).toBe(false);
  });

  it('retains the exact checked candidate when review fails and reports partial truth', async () => {
    const f = fixture();
    f.stages.evaluate.mockResolvedValueOnce({ code: 'refused', reason: 'proof-unavailable' });
    f.send(); await finished(f.controller);
    expect(f.controller.client.getView().refusal).toBe('proof-unavailable');
    expect(f.controller.client.getView().announcement?.code).toBe('partial');
    expect(f.controller.client.getView().currentDraft?.branchId).toBe('branch-1');
    expect(f.stages.showRetained).toHaveBeenCalledTimes(1);
    expect(f.stages.release).not.toHaveBeenCalled();
  });

  it('new words supersede a paused turn and resume only the newest request', async () => {
    const f = fixture();
    const observation = deferred<Awaited<ReturnType<CreativeAssignmentStagePortsV1['observe']>>>();
    f.stages.observe.mockReturnValueOnce(observation.promise);
    f.send('First'); f.controller.client.dispatch({ type: 'pause' });
    observation.resolve({ code: 'observed', source: f.source });
    await until(f.controller, (view) => view.execution === 'paused');
    expect(f.send('Newest').code).toBe('queued');
    await finished(f.controller);
    expect(f.stages.interpret.mock.calls.map(([request]) => request.text)).toEqual(['Newest']);
  });

  it('fences a late retained-frame restoration after Stop', async () => {
    const f = fixture();
    const restore = deferred<CreativeAssignmentNativeResultV1>();
    f.stages.evaluate.mockResolvedValueOnce({ code: 'refused', reason: 'proof-unavailable' });
    f.stages.showRetained.mockReturnValueOnce(restore.promise);
    f.send(); await vi.waitFor(() => expect(f.stages.showRetained).toHaveBeenCalled());
    f.controller.client.dispatch({ type: 'stop' });
    restore.resolve(prepared(f.stages.showRetained.mock.calls[0]![0]));
    await until(f.controller, (view) => view.execution === 'stopped');
    expect(f.controller.client.getView().currentDraft?.branchId).toBe('branch-1');
    expect(f.controller.client.getView().actions.keep.enabled).toBe(false);
  });

  it('starts two local taste probes and Neither returns the original favorite without model spending', async () => {
    const render = vi.fn<CreativeAssignmentStagePortsV1['render']>(async (request) => prepared(request));
    const screen = vi.fn(async () => 'distinct' as const);
    const f = fixture(false, { taste: { render, screen } });
    f.send(); await finished(f.controller);
    const original = f.controller.client.getView();
    expect(f.controller.client.dispatch({ type: 'start-taste', context: original.inputContext! }).code).toBe('accepted');
    await until(f.controller, (view) => view.execution === 'awaiting-choice');
    const question = f.controller.client.getView();
    expect(render).toHaveBeenCalledTimes(2);
    expect(render.mock.calls.every(([request]) => request.attempt.origin === 'local')).toBe(true);
    expect(question.decision?.branchIds).toHaveLength(2);
    expect(question.actions.keep.enabled).toBe(false);
    expect(question.actions['answer-taste'].enabled).toBe(true);
    expect(question.actions['choose-direction'].enabled).toBe(false);
    expect(f.controller.client.dispatch({ type: 'answer-taste', decisionId: question.decision!.decisionId,
      answer: 'neither', context: question.inputContext! }).code).toBe('accepted');
    await finished(f.controller);
    expect(f.controller.client.getView().currentDraft?.branchId).toBe(original.currentDraft!.branchId);
    expect(f.coverage.admit).not.toHaveBeenCalled();
    expect(f.stages.evaluate).toHaveBeenCalledTimes(1);
  });

  it.each([{ seed: 0, chosenTemperature: 300 }, { seed: 1000, chosenTemperature: 60 }])(
    'an answered comparison refines the clause to $chosenTemperature and leaves the draft keepable', async ({ seed, chosenTemperature }) => {
    const render = vi.fn<CreativeAssignmentStagePortsV1['render']>(async (request) => prepared(request));
    const f = fixture(false, { taste: { render, screen: async () => 'distinct' } });
    f.stages.interpret.mockImplementation(async (request) => ({ code: 'interpreted', brief: { ...request.brief,
      clauses: [{ ...creativeAssignmentBriefFixtureV1().clauses[0]!,
        operation: { kind: 'temperature', temperaturePermille: 180, tintPermille: 0 } }] },
    graph: { ...request.graph, operations: [{ instanceId: 'warmth', scope: { kind: 'whole-photo' },
      kind: 'temperature', temperaturePermille: 180, tintPermille: 0 }] } }));
    f.send(); await finished(f.controller);
    const settled = f.controller.client.getView();
    expect(settled.decision).toBeNull();
    expect(settled.brief?.clauses[0]?.assessment).toBe('mechanically-verified');
    const slotSeed = vi.spyOn(crypto, 'getRandomValues').mockReturnValueOnce(Uint32Array.of(seed));
    try {
      f.controller.client.dispatch({ type: 'start-taste', context: settled.inputContext! });
      await until(f.controller, (view) => view.execution === 'awaiting-choice' && view.decision?.kind === 'taste');
    } finally {
      slotSeed.mockRestore();
    }
    const question = f.controller.client.getView();
    expect(question.actions.keep.enabled).toBe(false);
    const chosen = question.decision!.branchIds[0]!;
    expect(f.controller.client.dispatch({ type: 'answer-taste', decisionId: question.decision!.decisionId,
      answer: 'prefer-a', context: question.inputContext! }).code).toBe('accepted');
    await until(f.controller, (view) => view.execution === 'awaiting-choice' && view.decision?.decisionId.endsWith('question-1') === true);
    const second = f.controller.client.getView();
    expect(f.controller.client.dispatch({ type: 'finish-taste', decisionId: second.decision!.decisionId,
      context: second.inputContext! }).code).toBe('accepted');
    await finished(f.controller);
    const done = f.controller.client.getView();
    // The clause keeps the selected graph independently of which endpoint appeared first.
    expect(done.currentDraft?.branchId).toBe(chosen);
    expect(done.currentDraft?.graph.operations[0]).toMatchObject({ kind: 'temperature', temperaturePermille: chosenTemperature });
    expect(done.brief?.clauses[0]?.operation).toEqual({ kind: 'temperature', temperaturePermille: chosenTemperature, tintPermille: 0 });
    expect(done.brief?.clauses[0]?.wording).toBe(settled.brief?.clauses[0]?.wording);
    expect(done.brief?.clauses[0]?.assessment).toBe('mechanically-verified');
    expect(done.decision).toBeNull();
    expect(done.execution).toBe('idle');
    expect(done.announcement?.code).toBe('draft-ready');
    prepareReview(f.controller);
    expect(f.controller.client.getView().actions.keep.enabled).toBe(true);
  });

  it('a comparison nobody answered leaves the original clause value untouched', async () => {
    const render = vi.fn<CreativeAssignmentStagePortsV1['render']>(async (request) => prepared(request));
    const f = fixture(false, { taste: { render, screen: async () => 'distinct' } });
    f.stages.interpret.mockImplementation(async (request) => ({ code: 'interpreted', brief: { ...request.brief,
      clauses: [{ ...creativeAssignmentBriefFixtureV1().clauses[0]!,
        operation: { kind: 'temperature', temperaturePermille: 180, tintPermille: 0 } }] },
    graph: { ...request.graph, operations: [{ instanceId: 'warmth', scope: { kind: 'whole-photo' },
      kind: 'temperature', temperaturePermille: 180, tintPermille: 0 }] } }));
    f.send(); await finished(f.controller);
    const base = f.controller.client.getView().currentDraft!.branchId;
    f.controller.client.dispatch({ type: 'start-taste', context: f.controller.client.getView().inputContext! });
    await until(f.controller, (view) => view.execution === 'awaiting-choice' && view.decision?.kind === 'taste');
    const question = f.controller.client.getView();
    expect(f.controller.client.dispatch({ type: 'finish-taste', decisionId: question.decision!.decisionId,
      context: question.inputContext! }).code).toBe('accepted');
    await finished(f.controller);
    const done = f.controller.client.getView();
    expect(done.currentDraft?.branchId).toBe(base);
    expect(done.brief?.clauses[0]?.operation).toEqual({ kind: 'temperature', temperaturePermille: 180, tintPermille: 0 });
    expect(done.brief?.clauses[0]?.assessment).toBe('mechanically-verified');
  });

  it('taste answers are bounded to three with one widening and retain the selected endpoint', async () => {
    const render = vi.fn<CreativeAssignmentStagePortsV1['render']>(async (request) => prepared(request));
    const f = fixture(false, { taste: { render, screen: async () => 'distinct' } });
    f.send(); await finished(f.controller);
    f.controller.client.dispatch({ type: 'start-taste', context: f.controller.client.getView().inputContext! });
    let chosen = '';
    for (const [index, answer] of (['too-similar', 'prefer-b', 'prefer-a'] as const).entries()) {
      await until(f.controller, (view) => view.execution === 'awaiting-choice' && view.decision?.decisionId.endsWith(`question-${index}`) === true);
      const view = f.controller.client.getView();
      if (answer === 'prefer-a' || answer === 'prefer-b') chosen = view.decision!.branchIds[answer === 'prefer-a' ? 0 : 1]!;
      expect(f.controller.client.dispatch({ type: 'answer-taste', decisionId: view.decision!.decisionId, answer, context: view.inputContext! }).code).toBe('accepted');
    }
    await finished(f.controller);
    expect(render).toHaveBeenCalledTimes(6);
    expect(f.controller.client.getView().currentDraft?.branchId).toBe(chosen);
    expect(f.controller.client.getView().retainedDrafts.length).toBeLessThanOrEqual(3);
    expect(f.controller.client.getView().actions['answer-taste'].enabled).toBe(false);
  });

  it('never presents indistinguishable engineering probes as a human taste question', async () => {
    const render = vi.fn<CreativeAssignmentStagePortsV1['render']>(async (request) => prepared(request));
    const f = fixture(false, { taste: { render, screen: async () => 'no-difference' } });
    f.send(); await finished(f.controller);
    const original = f.controller.client.getView().currentDraft;
    f.controller.client.dispatch({ type: 'start-taste', context: f.controller.client.getView().inputContext! });
    await until(f.controller, (view) => view.decision?.kind === 'no-change');
    expect(render).toHaveBeenCalledTimes(4);
    expect(f.controller.client.getView().decision?.kind).toBe('no-change');
    expect(f.controller.client.getView().currentDraft?.branchId).toBe(original!.branchId);
  });

  it('Stop during a taste question discards its answer continuation without further rendering', async () => {
    const render = vi.fn<CreativeAssignmentStagePortsV1['render']>(async (request) => prepared(request));
    const f = fixture(false, { taste: { render, screen: async () => 'distinct' } });
    f.send(); await finished(f.controller);
    f.controller.client.dispatch({ type: 'start-taste', context: f.controller.client.getView().inputContext! });
    await until(f.controller, (view) => view.execution === 'awaiting-choice');
    const stale = f.controller.client.getView();
    f.controller.client.dispatch({ type: 'stop' });
    await until(f.controller, (view) => view.execution === 'stopped');
    expect(f.controller.client.dispatch({ type: 'answer-taste', decisionId: stale.decision!.decisionId, answer: 'prefer-b', context: stale.inputContext! }).code).toBe('refused');
    expect(render).toHaveBeenCalledTimes(2);
    expect(f.controller.client.getView().retainedDrafts).toHaveLength(3);
  });

  it('Stop while review is pending retains the exact mechanically checked preview without inventing a verdict', async () => {
    const review = deferred<Awaited<ReturnType<CreativeAssignmentStagePortsV1['evaluate']>>>();
    const f = fixture();
    f.stages.evaluate.mockReturnValueOnce(review.promise);
    f.send(); await until(f.controller, (view) => view.execution === 'evaluating');
    expect(f.controller.client.getView().currentDraft?.branchId).toBe('branch-1');
    f.controller.client.dispatch({ type: 'stop' });
    review.resolve({ code: 'refused', reason: 'cancelled' });
    await until(f.controller, (view) => view.execution === 'stopped');
    expect(f.controller.client.getView().currentDraft?.branchId).toBe('branch-1');
    expect(f.controller.client.getView().displayedFrame?.quality).toBe('exact');
    expect(f.controller.client.getView().actions.keep.enabled).toBe(false);
  });

  it('steering during a taste question inherits the displayed complete graph and cancels its answer', async () => {
    const render = vi.fn<CreativeAssignmentStagePortsV1['render']>(async (request) => prepared(request));
    const f = fixture(false, { taste: { render, screen: async () => 'distinct' } });
    f.send(); await finished(f.controller);
    f.controller.client.dispatch({ type: 'start-taste', context: f.controller.client.getView().inputContext! });
    await until(f.controller, (view) => view.execution === 'awaiting-choice');
    const shown = f.controller.client.getView().currentDraft!;
    expect(f.send('Warmer').code).toBe('queued');
    await until(f.controller, (view) => view.execution === 'idle' && view.currentDraft?.intentRevision === 2);
    const latest = f.stages.interpret.mock.calls[f.stages.interpret.mock.calls.length - 1]![0];
    expect(latest.graph).toEqual(shown.graph);
    expect(latest.currentDraft?.branchId).toBe(shown.branchId);
    expect(latest.attempt.parentBranchId).toBe(shown.branchId);
    expect(render).toHaveBeenCalledTimes(2);
  });

  it('prepares exact sharing from local interpretation and resumes only after reviewed coverage plus Continue', async () => {
    const onSharingNeeded = vi.fn();
    const f = fixture(false, { getOrigin: () => 'model', onSharingNeeded });
    f.coverage.admit.mockReturnValueOnce({ code: 'refused', reason: 'permission-required' } as never);
    f.send(); await until(f.controller, (view) => view.decision?.kind === 'permission');
    expect(f.stages.interpret).toHaveBeenCalledTimes(1);
    expect(onSharingNeeded).toHaveBeenCalledTimes(1);
    expect(onSharingNeeded.mock.calls[0]![0].attempt).toEqual(f.stages.interpret.mock.calls[0]![0].attempt);
    expect(f.stages.propose).not.toHaveBeenCalled();
    expect(f.controller.client.dispatch({ type: 'continue' })).toEqual({ code: 'refused', reason: 'permission-required' });
    f.controller.client.dispatch({ type: 'set-involvement', involvement: 'finish-draft' });
    expect(f.stages.propose).not.toHaveBeenCalled();
    f.setAllowance({ allowanceId: 'reviewed', status: 'current', requestsSpent: 0, requestsLimit: 6,
      modelAttemptsSpent: 0, modelAttemptsLimit: 3, automaticRevisionsSpent: 0, automaticRevisionsLimit: 1,
      activeMillisecondsSpent: 0, activeMillisecondsLimit: 120000, expiresAt: Date.now() + 10000 });
    expect(f.stages.propose).not.toHaveBeenCalled();
    expect(f.controller.client.dispatch({ type: 'continue' }).code).toBe('accepted');
    await finished(f.controller);
    expect(f.stages.interpret).toHaveBeenCalledTimes(1);
    expect(f.stages.propose).toHaveBeenCalledTimes(1);
    expect(f.coverage.continue).toHaveBeenCalledTimes(1);
  });

  it('Stop cancels a pending sharing continuation without dispatch', async () => {
    const f = fixture(false, { getOrigin: () => 'model', onSharingNeeded: vi.fn() });
    f.coverage.admit.mockReturnValueOnce({ code: 'refused', reason: 'permission-required' } as never);
    f.send(); await until(f.controller, (view) => view.decision?.kind === 'permission');
    f.controller.client.dispatch({ type: 'stop' });
    await until(f.controller, (view) => view.execution === 'stopped');
    expect(f.stages.propose).not.toHaveBeenCalled();
    expect(f.stages.render).not.toHaveBeenCalled();
  });

  it('reviews the actual reminted final model frame instead of retargeting earlier semantic evidence', async () => {
    const f = fixture(false, { getOrigin: () => 'model' });
    f.stages.propose.mockImplementation(async (request) => ({ code: 'proposed', drafts: (await Promise.all([250, 500].map((value, index) =>
      createCreativeAssignmentDraftV1({ assignmentId: request.attempt.assignmentId, branchId: `final-${index}`,
        parentBranchId: null, intentRevision: request.attempt.intentRevision, graph: { ...request.graph,
          operations: [{ instanceId: 'exposure', scope: { kind: 'whole-photo' }, kind: 'exposure', exposureMilliEv: value }] } })))) as CreativeAssignmentDraftV1[] }));
    f.stages.showRetained.mockImplementation(async (request) => {
      const result = prepared(request);
      if (result.code === 'refused') return result;
      const frame = { ...result.frame, frameId: 'reminted-final' };
      return { ...result, frame, evidence: result.evidence.map((row) => ({ ...row, binding: { ...row.binding, frameId: frame.frameId } })) };
    });
    f.send(); await finished(f.controller);
    expect(f.stages.evaluate).toHaveBeenCalledTimes(3);
    expect(f.stages.evaluate.mock.calls[2]![0].frame.frameId).toBe('reminted-final');
    expect(f.controller.client.getView().displayedFrame?.frameId).toBe('reminted-final');
    expect(f.controller.client.getView().currentDraft?.branchId).toBe('final-0');
  });

  it('authors one justified revision and uses its exact already-charged request without a deterministic charge', async () => {
    const renderRevision = vi.fn<CreativeAssignmentStagePortsV1['render']>(async request => prepared(request));
    const hasDispatchedRevision = vi.fn(async () => true);
    const proposeRevision = vi.fn<CreativeAssignmentStagePortsV1['propose']>(async request => {
      f.setAllowance({ ...f.controller.client.getView().allowance, requestsSpent: 3, automaticRevisionsSpent: 1 });
      const draft = await createCreativeAssignmentDraftV1({ assignmentId: request.attempt.assignmentId, branchId: 'fresh-revision',
        parentBranchId: request.attempt.parentBranchId, intentRevision: request.attempt.intentRevision, graph: { ...request.graph,
          operations: [{ instanceId: 'exposure', scope: { kind: 'whole-photo' }, kind: 'exposure', exposureMilliEv: 500 }] } });
      return { code: 'proposed', drafts: [draft!] };
    });
    const f = fixture(false, { getOrigin: () => 'model', renderRevision, proposeRevision, hasDispatchedRevision, now: () => 1000,
      admitRevision: () => ({ capability: 'admitted', protection: 'compatible' }) });
    f.setAllowance({ allowanceId: 'allowance-1', status: 'current', requestsSpent: 2, requestsLimit: 6,
      modelAttemptsSpent: 1, modelAttemptsLimit: 3, automaticRevisionsSpent: 0, automaticRevisionsLimit: 1,
      activeMillisecondsSpent: 10, activeMillisecondsLimit: 120000, expiresAt: 2000 });
    f.stages.interpret.mockImplementation(async request => ({ code: 'interpreted', brief: { ...request.brief,
      clauses: [{ ...creativeAssignmentBriefFixtureV1().clauses[0]!, acceptanceMethod: 'semantic-advisory',
        operation: { kind: 'exposure', exposureMilliEv: 250 } }],
    }, graph: { ...request.graph, operations: [{ instanceId: 'exposure', scope: { kind: 'whole-photo' }, kind: 'exposure', exposureMilliEv: 250 }] } }));
    f.stages.evaluate.mockImplementation(async request => ({ code: 'evaluated', evaluation: { disposition: 'present',
      branchId: request.draft.branchId, clauseIds: ['clause-1'], evidence: [...request.evidence, {
        evidenceId: `semantic-${request.draft.branchId}`, binding: { ...request.evidence[0]!.binding,
          attempt: { ...request.attempt, source: { ...request.attempt.source } } }, clauseIds: ['clause-1'],
        channel: 'semantic', requestId: `review-${request.draft.branchId}`, inspectedPartIds: ['part-1'],
        verdict: request.draft.branchId === 'fresh-revision' ? 'supports' : 'uncertain', observation: 'A bounded semantic observation',
      }] } }));
    f.send(); await until(f.controller, view => view.execution === 'idle' && view.currentDraft?.branchId === 'fresh-revision');
    expect(proposeRevision).toHaveBeenCalledTimes(1);
    expect(proposeRevision.mock.calls[0]![0].attempt.parentBranchId).toBe('branch-1');
    expect(hasDispatchedRevision).toHaveBeenCalledTimes(1);
    expect(f.stages.render).toHaveBeenCalledTimes(2);
    expect(renderRevision).not.toHaveBeenCalled();
    expect(f.controller.client.getView().allowance.automaticRevisionsSpent).toBe(1);
  });

  it('viewing a taste branch does not choose it and Done restores the favorite without Stop', async () => {
    const render = vi.fn<CreativeAssignmentStagePortsV1['render']>(async request => prepared(request));
    const f = fixture(false, { taste: { render, screen: async () => 'distinct' } });
    f.send(); await finished(f.controller);
    const favorite = f.controller.client.getView().currentDraft!.branchId;
    f.controller.client.dispatch({ type: 'start-taste', context: f.controller.client.getView().inputContext! });
    await until(f.controller, view => view.execution === 'awaiting-choice');
    const question = f.controller.client.getView();
    const branchId = question.decision!.branchIds[1]!;
    expect(f.controller.client.dispatch({ type: 'view-taste', branchId, decisionId: question.decision!.decisionId,
      context: question.inputContext! }).code).toBe('accepted');
    await until(f.controller, view => view.execution === 'awaiting-choice' && view.currentDraft?.branchId === branchId);
    const viewed = f.controller.client.getView();
    expect(viewed.decision?.decisionId).toBe(question.decision!.decisionId);
    expect(f.controller.client.dispatch({ type: 'finish-taste', decisionId: viewed.decision!.decisionId, context: viewed.inputContext! }).code).toBe('accepted');
    await finished(f.controller);
    expect(f.controller.client.getView().currentDraft?.branchId).toBe(favorite);
    expect(render).toHaveBeenCalledTimes(2);
    expect(f.coverage.revoke).not.toHaveBeenCalled();
    expect(f.coverage.admit).not.toHaveBeenCalled();
  });

  it('accepts a private proven demonstration as one local direct-graph turn without reinterpretation or duplicate Keep', async () => {
    let route: 'local' | 'model' = 'local';
    const f = fixture(false, { getOrigin: () => route });
    f.send(); await finished(f.controller);
    const kept = beginKeep(f.controller);
    f.controller.host.notify({ type: 'publication-settled', outcome: committed(kept) });
    const previous = f.controller.client.getView();
    f.controller.host.notify({ type: 'source-invalidated', available: true });
    route = 'model';
    const currentSource = { ...previous.source!, sourceDigest: 'c'.repeat(64), revision: 2, historyEpoch: 2 };
    const graph: CreativeAssignmentGraphV1 = { ...previous.currentDraft!.graph,
      operations: [{ instanceId: 'exposure', kind: 'exposure', exposureMilliEv: 500, scope: { kind: 'whole-photo' } }] };
    f.controller.host.notify({ type: 'demonstration-ready', demonstration: { reviewId: 'demo-1', previousSource: previous.source!,
      currentSource, graph, baseBranchId: previous.currentDraft!.branchId, commandIds: ['manual-1'], selectionId: 'selection-1' } });
    const review = f.controller.client.getView();
    expect(review.decision?.kind).toBe('demonstration');
    expect(f.stages.render).toHaveBeenCalledTimes(1);
    expect(f.controller.client.dispatch({ type: 'accept-demonstration', reviewId: 'demo-1', context: review.inputContext! }).code).toBe('accepted');
    await until(f.controller, view => view.decision?.kind === 'no-change' && view.currentDraft?.intentRevision === 2);
    const result = f.controller.client.getView();
    expect(result.source).toEqual(currentSource);
    expect(result.currentDraft?.graph).toEqual(graph);
    expect(result.currentDraft?.sourceDigest).toBe(f.source.sourceDigest);
    expect(result.currentDraft?.parentBranchId).toBe(previous.currentDraft!.branchId);
    expect(result.brief?.originalText).toBe(previous.brief!.originalText);
    expect(f.stages.interpret).toHaveBeenCalledTimes(1);
    expect(f.stages.propose).toHaveBeenCalledTimes(1);
    expect(f.stages.render).toHaveBeenCalledTimes(2);
    expect(f.stages.render.mock.calls[1]![0].attempt.origin).toBe('local');
    expect(f.coverage.admit).not.toHaveBeenCalled();
    expect(result.actions.keep.enabled).toBe(false);
    expect(f.controller.client.dispatch({ type: 'accept-demonstration', reviewId: 'demo-1', context: review.inputContext! }).code).toBe('refused');
  });

  it('Stop withdraws the registered demonstration and mode changes never accept it', async () => {
    const f = fixture(); f.send(); await finished(f.controller);
    const previous = f.controller.client.getView();
    f.controller.host.notify({ type: 'source-invalidated', available: true });
    f.controller.host.notify({ type: 'demonstration-ready', demonstration: { reviewId: 'demo-stop', previousSource: previous.source!,
      currentSource: { ...previous.source!, revision: 1, historyEpoch: 1, sourceDigest: 'c'.repeat(64) },
      graph: previous.currentDraft!.graph, baseBranchId: previous.currentDraft!.branchId, commandIds: ['manual-1'], selectionId: 'selection-1' } });
    const review = f.controller.client.getView();
    f.controller.client.dispatch({ type: 'set-involvement', involvement: 'finish-draft' });
    expect(f.controller.client.getView().decision?.kind).toBe('demonstration');
    f.controller.client.dispatch({ type: 'stop' });
    expect(f.controller.client.dispatch({ type: 'accept-demonstration', reviewId: 'demo-stop', context: review.inputContext! }).code).toBe('refused');
    expect(f.stages.render).toHaveBeenCalledTimes(1);
  });

  it('installs detached selected context without executing and snapshots it only for the explicit next intent', async () => {
    const f = fixture();
    const selected = await projectContextMaterialFixtureV1();
    f.controller.host.notify({ type: 'context-installed', ...selected });
    expect(f.stages.observe).not.toHaveBeenCalled();
    const original = selected.material.entries[0]!.temperaturePermille;
    (selected.material.entries[0] as { temperaturePermille: number }).temperaturePermille = 500;
    f.send(); await finished(f.controller);
    const request = f.stages.observe.mock.calls[0]![0];
    expect(request.contextMaterial?.entries[0]?.temperaturePermille).toBe(original);
    expect(request.brief.context?.manifestDigest).toBe(selected.manifest.manifestDigest);
    expect(Object.isFrozen(request.contextMaterial?.entries)).toBe(true);
  });

  it('rejects a forged context payload digest before any native or provider stage', async () => {
    const f = fixture(); const selected = await projectContextMaterialFixtureV1();
    const material = { ...selected.material, entries: selected.material.entries.map(entry => ({ ...entry,
      payload: { ...entry.payload, name: 'Forged direction' } })) };
    f.controller.host.notify({ type: 'context-installed', manifest: selected.manifest, material });
    f.send(); await until(f.controller, view => view.refusal === 'stale-context');
    expect(f.stages.observe).not.toHaveBeenCalled();
    expect(f.stages.render).not.toHaveBeenCalled();
  });

  it('fences stale selected context, ignores older invalidation and allows explicit clearing', async () => {
    const f = fixture(); const selected = await projectContextMaterialFixtureV1();
    f.controller.host.notify({ type: 'context-installed', ...selected });
    f.controller.host.notify({ type: 'context-invalidated', manifestDigest: 'e'.repeat(64) });
    expect(f.controller.client.getView().actions.submit.enabled).toBe(true);
    f.controller.host.notify({ type: 'context-invalidated', manifestDigest: selected.manifest.manifestDigest });
    expect(f.send().code).toBe('refused');
    expect(f.controller.client.getView().actions.submit).toEqual({ enabled: false, reason: 'stale-context' });
    f.controller.host.notify({ type: 'context-installed', manifest: null, material: null });
    f.send(); await finished(f.controller);
    expect(f.stages.observe.mock.calls[0]![0].contextMaterial).toBeNull();
  });

  it('withdraws unkept context influence and blocks queued words without restarting them', async () => {
    const f = fixture(); const selected = await projectContextMaterialFixtureV1();
    f.controller.host.notify({ type: 'context-installed', ...selected });
    f.stages.interpret.mockImplementation(async request => ({ code: 'interpreted', graph: { ...request.graph,
      operations: [{ instanceId: 'temperature', scope: { kind: 'whole-photo' }, kind: 'temperature', temperaturePermille: 180, tintPermille: 0 }] },
      brief: { ...request.brief, clauses: [{ ...creativeAssignmentBriefFixtureV1().clauses[0]!,
        contextDependencies: [{ ...selected.manifest.dependencies[0]! }] }] } }));
    const render = deferred<CreativeAssignmentNativeResultV1>();
    f.stages.render.mockImplementationOnce(() => render.promise);
    f.send('Keep my words'); await until(f.controller, view => view.execution === 'rendering');
    const oldRequest = f.stages.render.mock.calls[0]![0];
    f.send('Latest pending words');
    f.controller.host.notify({ type: 'context-installed', manifest: null, material: null });
    render.resolve(prepared(oldRequest));
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    expect(f.stages.propose).toHaveBeenCalledTimes(1);
    expect(f.controller.client.getView().successor?.text).toBe('Latest pending words');
    expect(f.controller.client.getView().successor?.status).toBe('blocked');
    expect(f.controller.client.getView().currentDraft).toBeNull();
    expect(f.controller.client.getView().brief?.originalText).toBe('Keep my words');
    expect(f.controller.client.getView().brief?.clauses).toEqual([]);
    f.stages.interpret.mockImplementation(async request => ({ code: 'interpreted', brief: request.brief, graph: request.graph }));
    f.send('Explicit new words'); await finished(f.controller);
    expect(f.stages.observe.mock.calls[1]![0].graph.operations).toEqual([]);
    expect(f.stages.observe.mock.calls[1]![0].contextMaterial).toBeNull();
  });

  it('preserves a proven late Keep and uses its graph as the new context baseline', async () => {
    const f = fixture(); f.send(); await finished(f.controller);
    const keptGraph = f.controller.client.getView().currentDraft!.graph;
    const review = beginKeep(f.controller);
    f.send('Preserve these pending words');
    const selected = await projectContextMaterialFixtureV1();
    f.controller.host.notify({ type: 'context-installed', ...selected });
    f.controller.host.notify({ type: 'publication-settled', outcome: committed(review) });
    const view = f.controller.client.getView();
    expect(view.publication).toBe('committed');
    expect(view.source?.historyEpoch).toBe(1);
    expect(view.currentDraft).toBeNull();
    expect(view.successor?.status).toBe('blocked');
    expect(view.actions.keep.enabled).toBe(false);
    f.send('Continue explicitly'); await finished(f.controller);
    expect(f.stages.observe.mock.calls[1]![0].graph).toEqual(keptGraph);
    expect(f.stages.observe.mock.calls[1]![0].attempt.source.historyEpoch).toBe(1);
    expect(f.stages.observe.mock.calls[1]![0].contextMaterial?.manifestDigest).toBe(selected.manifest.manifestDigest);
  });

  it('never resurrects an older kept graph over a freshly admitted manual photo on context change', async () => {
    const f = fixture(); f.send(); await finished(f.controller);
    const review = beginKeep(f.controller);
    f.controller.host.notify({ type: 'publication-settled', outcome: committed(review) });
    f.controller.host.notify({ type: 'source-invalidated', available: true });
    const manual = { ...f.controller.client.getView().source!, sourceDigest: 'f'.repeat(64), revision: 4, historyEpoch: 4 };
    f.controller.host.notify({ type: 'source-changed', source: manual });
    expect(f.controller.client.dispatch({ type: 'reconcile-source', source: manual }).code).toBe('accepted');
    const selected = await projectContextMaterialFixtureV1();
    f.controller.host.notify({ type: 'context-installed', ...selected });
    f.send(); await finished(f.controller);
    expect(f.stages.observe.mock.calls[1]![0].graph.sourceDigest).toBe(manual.sourceDigest);
    expect(f.stages.observe.mock.calls[1]![0].graph.operations).toEqual([]);
  });

  it('rejects an interpreter that silently drops the accepted context snapshot', async () => {
    const f = fixture(); const selected = await projectContextMaterialFixtureV1();
    f.controller.host.notify({ type: 'context-installed', ...selected });
    f.stages.interpret.mockImplementation(async request => ({ code: 'interpreted', brief: { ...request.brief, context: null }, graph: request.graph }));
    f.send(); await until(f.controller, view => view.refusal === 'invalid-input');
    expect(f.stages.propose).not.toHaveBeenCalled();
    expect(f.stages.render).not.toHaveBeenCalled();
  });

  it('asks about checked project-context conflicts before rendering or sharing in every mode', async () => {
    const selected = await projectContextMaterialFixtureV1();
    const onSharingNeeded = vi.fn();
    const f = fixture(false, { getOrigin: () => 'model', onSharingNeeded });
    f.controller.host.notify({ type: 'context-installed', ...selected });
    f.stages.interpret.mockImplementation(async request => applyCreativeAssignmentContextV1({ ...request,
      brief: { ...request.brief, clauses: [{ ...creativeAssignmentBriefFixtureV1().clauses[0]!, operation: {
        kind: 'temperature', temperaturePermille: -200, tintPermille: 0 } }] },
      graph: { ...request.graph, operations: [{ instanceId: 'temperature', scope: { kind: 'whole-photo' },
        kind: 'temperature', temperaturePermille: -200, tintPermille: 0 }] } }));
    f.send('Make it cooler'); await until(f.controller, view => view.decision?.kind === 'constraint');
    const decision = f.controller.client.getView().decision;
    expect(decision?.clauseIds).toContain('clause-1');
    for (const involvement of ['guide', 'collaborate', 'finish-draft'] as const) {
      f.controller.client.dispatch({ type: 'set-involvement', involvement });
      expect(f.controller.client.getView().decision).toBe(decision);
    }
    expect(f.stages.propose).not.toHaveBeenCalled();
    expect(f.stages.render).not.toHaveBeenCalled();
    expect(onSharingNeeded).not.toHaveBeenCalled();
    expect(f.controller.client.getView().actions.keep.enabled).toBe(false);
    expect(f.controller.client.dispatch({ type: 'dismiss-preview' }).code).toBe('accepted');
    expect(f.controller.client.getView()).toMatchObject({ execution: 'idle', decision: null, announcement: { code: 'idle' },
      inputContext: { decisionId: null } });
    expect(onSharingNeeded).not.toHaveBeenCalled();
  });

  it('acknowledges exact context installation and leaves unchanged selections stable', async () => {
    const f = fixture(); const selected = await projectContextMaterialFixtureV1();
    const install = f.controller.host.installContext!;
    expect(install({ type: 'context-installed', ...selected })).toEqual({ code: 'installed' });
    const view = f.controller.client.getView();
    expect(install({ type: 'context-installed', ...structuredClone(selected) })).toEqual({ code: 'unchanged' });
    expect(f.controller.client.getView()).toBe(view);
    expect(install({ type: 'context-installed', ...selected,
      material: { ...selected.material, manifestDigest: 'f'.repeat(64) } })).toEqual({ code: 'refused', reason: 'invalid-input' });
    expect(f.controller.client.getView()).toBe(view);
    f.controller.host.dispose();
    expect(install({ type: 'context-installed', ...selected })).toEqual({ code: 'refused', reason: 'cancelled' });
  });

  it('treats changed checked material within the same manifest as a new installation', async () => {
    const f = fixture(); const selected = await projectContextMaterialFixtureV1();
    const install = f.controller.host.installContext!;
    install({ type: 'context-installed', ...selected });
    f.send(); await finished(f.controller);
    const snapshot = f.stages.observe.mock.calls[0]![0].contextMaterial!;
    const changed = { ...selected.material, entries: selected.material.entries.map(entry => ({ ...entry, temperaturePermille: 300 })) };
    expect(install({ type: 'context-installed', manifest: selected.manifest, material: changed })).toEqual({ code: 'installed' });
    expect(f.controller.client.getView().currentDraft).toBeNull();
    expect(snapshot.entries[0]!.temperaturePermille).toBe(180);
    f.send(); await finished(f.controller);
    expect(f.stages.observe.mock.calls[1]![0].contextMaterial!.entries[0]!.temperaturePermille).toBe(300);
  });

  it('refuses synchronous context installation during Keep without deferring unseen material', async () => {
    const f = fixture(); f.send(); await finished(f.controller);
    const review = beginKeep(f.controller);
    const selected = await projectContextMaterialFixtureV1();
    expect(f.controller.host.installContext!({ type: 'context-installed', ...selected })).toEqual({ code: 'refused', reason: 'busy' });
    f.controller.host.notify({ type: 'publication-settled', outcome: committed(review) });
    expect(f.controller.client.getView().currentDraft).not.toBeNull();
    f.send(); await finished(f.controller);
    expect(f.stages.observe.mock.calls[1]![0].contextMaterial).toBeNull();
  });

  it('refuses an installation receipt superseded by a synchronous host subscriber', async () => {
    const f = fixture(); const selected = await projectContextMaterialFixtureV1();
    const install = f.controller.host.installContext!;
    const unsubscribe = f.controller.client.subscribe(() => {
      unsubscribe(); install({ type: 'context-installed', manifest: null, material: null });
    });
    expect(install({ type: 'context-installed', ...selected })).toEqual({ code: 'refused', reason: 'stale-context' });
    f.send(); await finished(f.controller);
    expect(f.stages.observe.mock.calls[0]![0].contextMaterial).toBeNull();
  });

});

/**
 * R70/R71/R83. Everything here drives the controller the way the canvas host drives it: the
 * production local grammar interprets, the native stage returns a checked frame, and the host
 * channel supplies the progressive display. No brief is hand-written to force an outcome.
 */
describe('Creative Partner carried clauses, host preview and protection proof', () => {
  /** The product's own interpreter, so a carried clause is produced the way the product makes one. */
  function local(options: Partial<CreativeAssignmentCoordinatorOptionsV1> = {}) {
    const f = fixture(false, options);
    f.stages.interpret.mockImplementation(async (request) => interpretCreativeAssignmentLocallyV1(request));
    return f;
  }
  const clausesOf = (controller: CreativeAssignmentControllerV1, wording: string) =>
    controller.client.getView().brief?.clauses.filter((clause) => clause.wording === wording) ?? [];
  const clauseOf = (controller: CreativeAssignmentControllerV1, wording: string) => clausesOf(controller, wording)[0] ?? null;

  it('leaves an unmet clause from an earlier submission listed while the next request completes', async () => {
    const f = local();
    f.send('Give it a vintage film look');
    await until(f.controller, (view) => view.refusal !== null);
    expect(f.controller.client.getView().refusal).toBe('unsupported');
    const carried = clauseOf(f.controller, 'Give it a vintage film look');
    expect(carried?.support).toBe('unsupported');

    f.send('Make it warmer');
    await finished(f.controller);
    const view = f.controller.client.getView();
    // CP1 §5: the carried clause keeps its place and its unmet state...
    expect(clauseOf(f.controller, 'Give it a vintage film look')).toEqual({ ...carried, assessment: 'unserved' });
    // ...and R70: it does not make this executable request a Partial Draft.
    expect(view.decision).toBeNull();
    expect(view.execution).toBe('idle');
    expect(view.announcement?.code).toBe('draft-ready');
    expect(clauseOf(f.controller, 'Make it warmer')?.assessment).toBe('mechanically-verified');
    prepareReview(f.controller);
    expect(f.controller.client.getView().actions.keep.enabled).toBe(true);
  });

  it('reports a Keep as committed while an earlier unmet clause is still listed', async () => {
    const f = local();
    f.send('Give it a vintage film look');
    await until(f.controller, (view) => view.refusal !== null);
    f.send('Make it warmer');
    await finished(f.controller);
    const review = beginKeep(f.controller);
    f.controller.host.notify({ type: 'publication-settled', outcome: committed(review) });
    const view = f.controller.client.getView();
    expect(view.publication).toBe('committed');
    expect(view.announcement?.code).toBe('committed');
    expect(clauseOf(f.controller, 'Give it a vintage film look')?.support).toBe('unsupported');
  });

  it('still refuses a new request that is itself unsupported after an unmet clause was carried in', async () => {
    const f = local();
    f.send('Give it a vintage film look');
    await until(f.controller, (view) => view.refusal !== null);
    f.send('Give it a painterly feel');
    await until(f.controller, (view) => view.refusal === 'unsupported' && view.brief!.clauses.length === 2);
    // Only the current submission decides — and this one asked for nothing this workflow can serve.
    expect(f.stages.propose).not.toHaveBeenCalled();
    expect(f.controller.client.getView().currentDraft).toBeNull();
  });

  it('withdraws one carried clause explicitly and leaves the rest of the brief alone', async () => {
    const f = local();
    f.send('Give it a vintage film look');
    await until(f.controller, (view) => view.refusal !== null);
    f.send('Give it a painterly feel');
    await until(f.controller, (view) => view.refusal === 'unsupported' && view.brief!.clauses.length === 2);
    const withdrawn = clauseOf(f.controller, 'Give it a vintage film look')!;
    const kept = clauseOf(f.controller, 'Give it a painterly feel')!;

    const context = f.controller.client.getView().inputContext!;
    expect(f.controller.client.dispatch({ type: 'withdraw-clause', clauseId: withdrawn.clauseId, context })).toEqual({ code: 'accepted' });
    const view = f.controller.client.getView();
    // CP1 §5: only that clause leaves. The other unmet clause keeps its wording and its state.
    expect(view.brief?.clauses).toEqual([kept]);
    expect(view.announcement?.code).toBe('clause-withdrawn');
    // The refusal that named the unmet work does not outlive the clause it named, and it does not
    // sit in the one live region this withdrawal has to speak through.
    expect(view.refusal).toBeNull();
    // Withdrawal is a correction, not work: no stage ran and no draft was proposed for it.
    expect(f.stages.propose).not.toHaveBeenCalled();
    expect(view.currentDraft).toBeNull();
    expect(view.publicationReview).toBeNull();

    // It stops being carried by being gone: the next executable request is a complete draft.
    f.send('Make it warmer');
    await finished(f.controller);
    const after = f.controller.client.getView();
    expect(after.decision).toBeNull();
    expect(after.announcement?.code).toBe('draft-ready');
    expect(after.brief?.clauses.map((clause) => clause.wording)).toEqual(['Give it a painterly feel', 'Make it warmer']);
  });

  it('refuses a withdrawal of work rather than of an unmet clause, and a stale one', async () => {
    const f = local();
    f.send('Make it warmer');
    await finished(f.controller);
    const served = clauseOf(f.controller, 'Make it warmer')!;
    expect(served.support).toBe('executable');
    const context = f.controller.client.getView().inputContext!;
    // A clause the workflow made owns a graph operation and may already be kept. Undo owns that.
    expect(f.controller.client.dispatch({ type: 'withdraw-clause', clauseId: served.clauseId, context }))
      .toEqual({ code: 'refused', reason: 'invalid-input' });
    expect(f.controller.client.dispatch({ type: 'withdraw-clause', clauseId: 'no-such-clause', context }))
      .toEqual({ code: 'refused', reason: 'invalid-input' });
    // Words written against an earlier view do not silently apply to this one.
    expect(f.controller.client.dispatch({ type: 'withdraw-clause', clauseId: served.clauseId, context: { ...context, workEpoch: context.workEpoch + 1 } }))
      .toEqual({ code: 'refused', reason: 'stale-attempt' });
    expect(f.controller.client.getView().brief?.clauses).toEqual([served]);
  });

  it('answers for its own unmet clause and only its own when the same request is repeated', async () => {
    // MAGIC1 L2: routed to a model; on the device the same request is a hinted no-op instead.
    const f = local({ getOrigin: () => 'model' });
    f.send('Brighten the sky');
    await finished(f.controller);
    const first = clauseOf(f.controller, 'Brighten the sky');
    expect(first?.support).toBe('needs-target');
    expect(f.controller.client.getView().decision?.clauseIds).toEqual([first!.clauseId]);
    // Asked again, the request still owns the area it never named — but it answers for its own
    // clause, not for the one the earlier submission left behind.
    f.send('Brighten the sky');
    await finished(f.controller);
    const view = f.controller.client.getView();
    expect(clausesOf(f.controller, 'Brighten the sky')).toHaveLength(2);
    expect(view.decision?.kind).toBe('partial');
    expect(view.decision?.clauseIds).toHaveLength(1);
    expect(view.decision?.clauseIds).not.toContain(first!.clauseId);
  });

  it('keeps a clause this submission re-addressed as its own unresolved work', async () => {
    // MAGIC1 L2: routed to a model; on the device an unmoved graph is a hinted no-op instead.
    const f = fixture(false, { getOrigin: () => 'model' });
    const unmet = unservedClause('Make it warmer or cooler', 'clause-1', 'needs-clarification');
    const exposure = { instanceId: 'exposure', scope: { kind: 'whole-photo' as const }, kind: 'exposure' as const, exposureMilliEv: 250 };
    const executable = { clauseId: 'clause-2', wording: 'Make it brighter', required: true, acceptanceMethod: 'mechanical' as const,
      operation: { kind: 'exposure' as const, exposureMilliEv: 250 }, scope: { kind: 'whole-photo' as const },
      support: 'executable' as const, assessment: 'unattempted' as const, dependsOn: [], conflictsWith: [] };
    f.stages.interpret.mockImplementationOnce(async (request) => ({ code: 'interpreted',
      graph: { ...request.graph, operations: [exposure] }, brief: { ...request.brief, clauses: [unmet] } }));
    f.send('Make it warmer or cooler');
    await finished(f.controller);
    expect(f.controller.client.getView().decision?.clauseIds).toEqual(['clause-1']);
    // A reply that re-states the same clause, alongside work this submission can do, still owns the
    // question: the interpreter replaced that clause, so it is current work and not carried.
    f.stages.interpret.mockImplementationOnce(async (request) => ({ code: 'interpreted',
      graph: { ...request.graph, operations: [exposure] },
      brief: { ...request.brief, clauses: [{ ...unmet, wording: 'Warmer or cooler, you choose' }, executable] } }));
    f.send('Warmer or cooler, you choose, and make it brighter');
    await finished(f.controller);
    const view = f.controller.client.getView();
    expect(view.decision?.kind).toBe('partial');
    expect(view.decision?.clauseIds).toEqual(['clause-1']);
    expect(view.announcement?.code).toBe('partial');
  });

  it('keeps the earlier gate when a submission produced nothing that can be told from the carry', async () => {
    // MAGIC1 L2: routed to a model; on the device an unmoved graph is a hinted no-op instead.
    const f = fixture(false, { getOrigin: () => 'model' });
    const unmet = unservedClause('Make it warmer or cooler', 'clause-1', 'needs-clarification');
    f.stages.interpret.mockImplementationOnce(async (request) => ({ code: 'interpreted', graph: request.graph,
      brief: { ...request.brief, clauses: [unmet] } }));
    f.send('Make it warmer or cooler');
    await finished(f.controller);
    expect(f.controller.client.getView().decision?.clauseIds).toEqual(['clause-1']);
    // The interpreter hands back exactly what it was given: nothing here distinguishes a repeat of
    // the same unanswered wording from a carry, so this submission may not be given a weaker gate.
    f.send('Make it warmer or cooler');
    await finished(f.controller);
    const view = f.controller.client.getView();
    expect(view.brief!.clauses).toHaveLength(1);
    expect(view.decision?.kind).toBe('partial');
    expect(view.decision?.clauseIds).toEqual(['clause-1']);
  });

  it('reports the host preview as a progressive draft and the settled frame as a checked one', async () => {
    let shown: Readonly<{ attemptId: string; branchId: string; graphDigest: string }> | null = null;
    const listeners = new Set<() => void>();
    const progressiveDisplay = { get: () => shown, subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; } };
    const display = (next: typeof shown) => { shown = next; for (const listener of [...listeners]) listener(); };
    const render = deferred<CreativeAssignmentNativeResultV1>();
    const f = fixture(false, { progressiveDisplay });
    let pending: Parameters<CreativeAssignmentStagePortsV1['render']>[0] | null = null;
    f.stages.render.mockImplementationOnce(async (request) => { pending = request; return render.promise; });
    f.send();
    await until(f.controller, (view) => view.execution === 'rendering');
    expect(f.stages.render).toHaveBeenCalledTimes(1);
    expect(f.controller.client.getView().presentation).toBe('live-document');
    const request = pending!;
    display({ attemptId: request.attempt.attemptId, branchId: request.draft.branchId, graphDigest: request.draft.graphDigest });
    // The displayed pixels are real but unchecked: the view says preview, never checked draft.
    expect(f.controller.client.getView().presentation).toBe('progressive-draft');
    render.resolve(prepared(request));
    await finished(f.controller);
    // The exact frame is the flip, and the host's record of the same draft may not undo it.
    expect(f.controller.client.getView().presentation).toBe('exact-draft');
    display({ ...shown! });
    expect(f.controller.client.getView().presentation).toBe('exact-draft');
    prepareReview(f.controller);
    expect(f.controller.client.getView().actions.keep.enabled).toBe(true);
  });

  it('restores its own presentation when the host preview clears, and stays dismissed if dismissed', async () => {
    let shown: Readonly<{ attemptId: string; branchId: string; graphDigest: string }> | null = null;
    const listeners = new Set<() => void>();
    const progressiveDisplay = { get: () => shown, subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; } };
    const display = (next: typeof shown) => { shown = next; for (const listener of [...listeners]) listener(); };
    const f = fixture(false, { progressiveDisplay });
    f.send(); await finished(f.controller);
    expect(f.controller.client.getView().presentation).toBe('exact-draft');
    display({ attemptId: 'attempt-later', branchId: 'branch-later', graphDigest: 'e'.repeat(64) });
    expect(f.controller.client.getView().presentation).toBe('progressive-draft');
    display(null);
    expect(f.controller.client.getView().presentation).toBe('exact-draft');
    expect(f.controller.client.dispatch({ type: 'dismiss-preview' }).code).toBe('accepted');
    display({ attemptId: 'attempt-later', branchId: 'branch-later', graphDigest: 'e'.repeat(64) });
    // A person who put the live document back is looking at the live document.
    expect(f.controller.client.getView().presentation).toBe('live-document');
  });

  it('does not put a preview dismissed during the host notification back on screen', async () => {
    let shown: Readonly<{ attemptId: string; branchId: string; graphDigest: string }> | null = null;
    const listeners = new Set<() => void>();
    const progressiveDisplay = { get: () => shown, subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; } };
    const display = (next: typeof shown) => { shown = next; for (const listener of [...listeners]) listener(); };
    const f = fixture(false, { progressiveDisplay });
    f.send(); await finished(f.controller);
    expect(f.controller.client.getView().presentation).toBe('exact-draft');
    const unsubscribe = f.controller.client.subscribe(() => {
      if (f.controller.client.getView().presentation !== 'progressive-draft') return;
      unsubscribe();
      f.controller.client.dispatch({ type: 'dismiss-preview' });
    });
    display({ attemptId: 'attempt-later', branchId: 'branch-later', graphDigest: 'e'.repeat(64) });
    expect(f.controller.client.getView().presentation).toBe('live-document');
    // The person put the live document back mid-notification; clearing the host's record is not
    // permission to report a checked draft again.
    display(null);
    expect(f.controller.client.getView().presentation).toBe('live-document');
    expect(f.controller.client.getView().actions.keep.enabled).toBe(false);
  });

  it('refuses a protected draft whose protected-reference proof is missing before it is shown', async () => {
    const f = fixture();
    const region = creativeAssignmentRegionFixtureV1();
    f.stages.interpret.mockImplementationOnce(async (request) => ({ code: 'interpreted', brief: request.brief,
      graph: { ...request.graph, regions: [region], protection: { regionId: region.regionId, referenceBranchId: 'branch-0',
        referenceFrameId: 'frame-0', referenceGraphDigest: 'c'.repeat(64) },
      operations: [{ instanceId: 'exposure', scope: { kind: 'whole-photo' }, kind: 'exposure', exposureMilliEv: 250 }] } }));
    const seen: (CreativeAssignmentDraftV1 | null)[] = [];
    f.controller.client.subscribe(() => { seen.push(f.controller.client.getView().currentDraft); });
    f.send();
    await until(f.controller, (view) => view.refusal !== null);
    expect(f.controller.client.getView().refusal).toBe('proof-unavailable');
    // The protected draft is never presented as the current draft, and no review is asked for it.
    expect(seen.every((draft) => draft === null)).toBe(true);
    expect(f.stages.evaluate).not.toHaveBeenCalled();
  });
});

/**
 * ADR 0099: on the device a person's request may set the native effect's own range; a model-backed
 * route is still held to the narrower bounds of `core/modelOperationRanges.ts` for every value it proposes.
 */
describe('ADR 0099: Ask’s numeric bounds split by origin', () => {
  const temperature = (temperaturePermille: number) => ({ instanceId: 'temperature', scope: { kind: 'whole-photo' as const }, kind: 'temperature' as const, temperaturePermille, tintPermille: 0 });
  const saturation = (saturationPermille: number) => ({ instanceId: 'colour', scope: { kind: 'whole-photo' as const }, kind: 'vibrance' as const, vibrancePermille: 0, saturationPermille });
  const interpretAs = (f: ReturnType<typeof fixture>, operations: readonly CreativeAssignmentGraphV1['operations'][number][]) =>
    f.stages.interpret.mockImplementationOnce(async (request) => ({ code: 'interpreted', brief: request.brief, graph: { ...request.graph, operations: [...operations] } }));
  const proposeAs = (f: ReturnType<typeof fixture>, operations: readonly CreativeAssignmentGraphV1['operations'][number][]) =>
    f.stages.propose.mockImplementationOnce(async (request) => {
      const draft = await createCreativeAssignmentDraftV1({ assignmentId: request.attempt.assignmentId, branchId: `branch-${request.attempt.intentRevision}`,
        parentBranchId: request.attempt.parentBranchId, intentRevision: request.attempt.intentRevision, graph: { ...request.graph, operations: [...operations] } });
      return draft ? { code: 'proposed', drafts: [draft] } : { code: 'refused', reason: 'invalid-input' };
    });

  const finishing = [
    { kind: 'color-range', ...COLOR_NEUTRAL, bluesSaturationPermille: 250 }, { kind: 'split-tone', splitTonePermille: 400 },
    { kind: 'shadows-highlights', shadowsPermille: 350, highlightsPermille: -350 },
    { kind: 'vignette', vignettePermille: -350 }, { kind: 'film-grain', grainPermille: 200 },
    { kind: 'sepia', sepiaPermille: 700 }, { kind: 'glow', glowPermille: 500 }, { kind: 'invert' },
  ] as const;
  it.each(finishing)('refuses a model-origin $kind at interpretation and proposal, while accepting local input', async value => {
    const operations = [{ ...value, instanceId: 'finishing', scope: { kind: 'whole-photo' as const } }];
    const local = fixture(); interpretAs(local, operations); local.send('finish'); await finished(local.controller);
    expect(local.controller.client.getView().refusal).toBeNull();
    const model = fixture(false, { getOrigin: () => 'model' }); interpretAs(model, operations);
    model.send('finish'); await until(model.controller, view => view.refusal !== null);
    expect(model.controller.client.getView().refusal).toBe('invalid-input'); expect(model.stages.render).not.toHaveBeenCalled();
    const proposal = fixture(false, { getOrigin: () => 'model' }); interpretAs(proposal, []); proposeAs(proposal, operations);
    proposal.send('finish'); await until(proposal.controller, view => view.refusal !== null);
    expect(proposal.controller.client.getView().refusal).toBe('invalid-input'); expect(proposal.stages.render).not.toHaveBeenCalled();
  });
  it.each([['vignette', 'remove the vignette'], ['invert', 'invert'], ['invert', 'undo that']])('keeps removal of %s complete beside retained sepia', async (first, remove) => {
    const f = fixture(); f.stages.interpret.mockImplementation(async request => interpretCreativeAssignmentLocallyV1(request));
    f.send('sepia'); await finished(f.controller);
    f.send(first); await until(f.controller, view => view.currentDraft?.intentRevision === 2 && view.execution === 'idle');
    f.send(remove); await until(f.controller, view => view.currentDraft?.intentRevision === 3 && ['idle', 'awaiting-choice'].includes(view.execution));
    const view = f.controller.client.getView();
    expect(view.decision?.kind).not.toBe('partial');
    expect(view.brief?.clauses.every(clause => clause.assessment === 'mechanically-verified')).toBe(true);
    prepareReview(f.controller); expect(f.controller.client.getView().actions.keep.enabled).toBe(true);
  });
  it('keeps invert steering amount-free and hides strength for its isolated toggle', async () => {
    const f = fixture();
    f.stages.interpret.mockImplementation(async request => interpretCreativeAssignmentLocallyV1(request));
    f.send('invert'); await finished(f.controller);
    expect(f.controller.client.getView().strength).toBeNull();
    expect(f.controller.client.getView().currentDraft?.graph.operations[0]?.kind).toBe('invert');
    f.send('more'); await finished(f.controller);
    expect(f.controller.client.getView().reply).toMatchObject({ reason: 'at-limit' });
    f.send('undo that'); await finished(f.controller);
    expect(f.controller.client.getView().currentDraft?.graph.operations.find(operation => operation.kind === 'invert')).toMatchObject({ enabled: false });
  });
  it.each([[1000], [-1000], [601]])('drafts a person’s on-device warmth of %d ‰, inside the native range', async (value) => {
    const f = fixture();
    interpretAs(f, [temperature(value)]);
    f.send('Make it warmer'); await finished(f.controller);
    expect(f.controller.client.getView().refusal).toBeNull();
    expect(f.stages.render).toHaveBeenCalledTimes(1);
    expect(f.controller.client.getView().currentDraft?.graph.operations).toEqual([temperature(value)]);
  });

  it('drafts full desaturation on the device', async () => {
    const f = fixture();
    interpretAs(f, [saturation(-1000)]);
    f.send('black and white'); await finished(f.controller);
    expect(f.controller.client.getView().currentDraft?.graph.operations).toEqual([saturation(-1000)]);
  });

  it.each([[601], [-601], [1000]])('refuses a model interpretation that moves warmth to %d ‰, past CP2 § 2', async (value) => {
    const f = fixture(false, { getOrigin: () => 'model' });
    interpretAs(f, [temperature(value)]);
    f.send('Make it warmer'); await until(f.controller, (view) => view.refusal !== null);
    expect(f.controller.client.getView().refusal).toBe('invalid-input');
    expect(f.stages.propose).not.toHaveBeenCalled();
    expect(f.stages.render).not.toHaveBeenCalled();
  });

  it('refuses a model-proposed draft past CP2 § 2 before anything renders, and admits one at its edge', async () => {
    const over = fixture(false, { getOrigin: () => 'model' });
    interpretAs(over, []); proposeAs(over, [saturation(-401)]);
    over.send('Less colour'); await until(over.controller, (view) => view.refusal !== null);
    expect(over.controller.client.getView().refusal).toBe('invalid-input');
    expect(over.stages.render).not.toHaveBeenCalled();
    const edge = fixture(false, { getOrigin: () => 'model' });
    interpretAs(edge, []); proposeAs(edge, [saturation(-400)]);
    edge.send('Less colour'); await finished(edge.controller);
    expect(edge.controller.client.getView().refusal).toBeNull();
    expect(edge.stages.render).toHaveBeenCalledTimes(1);
  });

  it('lets a model request carry a value the person set on the device unchanged, but never move it', async () => {
    let origin: 'local' | 'model' = 'local';
    const f = fixture(false, { getOrigin: () => origin });
    interpretAs(f, [saturation(-1000)]);
    f.send('black and white'); await finished(f.controller);
    expect(f.controller.client.getView().currentDraft?.graph.operations).toEqual([saturation(-1000)]);
    origin = 'model';
    const carried = [{ instanceId: 'exposure', scope: { kind: 'whole-photo' as const }, kind: 'exposure' as const, exposureMilliEv: 250 }, saturation(-1000)];
    interpretAs(f, carried); proposeAs(f, carried);
    f.send('Brighter'); await until(f.controller, (view) => view.execution === 'idle' && view.currentDraft?.graph.operations.length === 2 || view.refusal !== null);
    expect(f.controller.client.getView().refusal).toBeNull();
    interpretAs(f, [carried[0]!, saturation(-900)]);
    f.send('A bit of colour back'); await until(f.controller, (view) => view.refusal !== null);
    expect(f.controller.client.getView().refusal).toBe('invalid-input');
  });
});


describe('moving a selection-clipped draft into its accepted area', () => {
  function selectedFixture() {
    let selection: import('@/model/Selection').Selection | null = { id: 'area', width: 9, height: 5,
      data: new Float32Array(45).fill(1), bounds: { x: 0, y: 0, w: 4, h: 5 }, feather: 0 };
    const f = fixture(false, { selectionContext: () => selection });
    f.stages.interpret.mockImplementation(async request => interpretCreativeAssignmentLocallyV1(request));
    f.stages.render.mockImplementation(async request => {
      const result = prepared(request);
      if (result.code !== 'draft-ready' || !request.draft.graph.operations.some(operation => operation.scope.kind === 'region')) return result;
      return { ...result, evidence: [...result.evidence, { ...result.evidence[0]!, evidenceId: 'region-proof',
        channel: 'mechanical', kind: 'preserve-complement', status: 'proven', proofDigest: 'e'.repeat(64), reason: null }] };
    });
    return { ...f, getSelection: () => selection!, setSelection: (value: typeof selection) => { selection = value; } };
  }
  function accept(f: ReturnType<typeof selectedFixture>, moveWholePhotoOperations?: boolean) {
    const frame = f.controller.client.getView().displayedFrame!;
    f.controller.host.notify({ type: 'region-review-started', decisionId: 'area-choice', frame });
    const region = { ...creativeAssignmentRegionFixtureV1(), source: frame.attempt.source, referenceBranchId: frame.branchId, referenceFrameId: frame.frameId };
    const result = f.controller.client.dispatch({ type: 'accept-region', region, context: f.controller.client.getView().inputContext!,
      ...(moveWholePhotoOperations === undefined ? {} : { moveWholePhotoOperations }) });
    return { region, result };
  }
  it('explains that a vignette cannot target the reviewed area', async () => {
    const f = selectedFixture(); f.send('Make it warmer'); await finished(f.controller);
    expect(accept(f).result.code).toBe('accepted');
    await until(f.controller, view => view.currentDraft?.intentRevision === 2 && view.execution === 'idle');
    f.send('vignette');
    await until(f.controller, view => view.reply?.text === CREATIVE_ASSIGNMENT_REPLY_COPY_V1.vignetteWholePhoto);
    expect(f.controller.client.getView().currentDraft?.graph.operations.some(operation => operation.kind === 'vignette')).toBe(false);
  });
  it('moves warmth once, redraws and checks it, and leaves Keep to the person', async () => {
    const f = selectedFixture(); f.send('Make it warmer'); await finished(f.controller);
    const original = f.controller.client.getView().currentDraft!.graph.operations[0]!;
    const { region, result } = accept(f);
    expect(result.code).toBe('accepted');
    await until(f.controller, view => view.currentDraft?.intentRevision === 2 && view.execution === 'idle');
    const view = f.controller.client.getView();
    expect(view.currentDraft!.graph.operations).toEqual([{ ...original, scope: { kind: 'region', regionId: region.regionId } }]);
    expect(view.currentDraft!.graph.regions).toEqual([region]);
    expect(f.stages.render).toHaveBeenCalledTimes(2); expect(f.stages.evaluate).toHaveBeenCalledTimes(2);
    expect(view.refusal).toBeNull();
    expect(view.displayedFrame).not.toBeNull();
    expect(view.publication).toBe('none'); expect(view.actions.keep.enabled).toBe(false);
    prepareReview(f.controller, ['d'.repeat(64), 'e'.repeat(64)]); expect(f.controller.client.getView().actions.keep.enabled).toBe(true);
    expect(f.controller.client.getView().publication).not.toBe('committing');
    f.send('Make it warmer');
    await until(f.controller, view => view.currentDraft?.intentRevision === 3 && view.execution === 'idle');
    expect(f.controller.client.getView().currentDraft!.graph.operations).toHaveLength(1);
    expect(f.controller.client.getView().currentDraft!.graph.operations[0]!.scope).toEqual({ kind: 'region', regionId: region.regionId });
    f.controller.host.dispose();
  });
  it.each(['absent-at-draft', 'different-object', 'different-plane', 'different-bounds', 'opt-out'] as const)(
    'does not move whole-photo work for %s', async mode => {
      const f = selectedFixture(); const selection = f.getSelection();
      if (mode === 'absent-at-draft') f.setSelection(null);
      f.send('Make it warmer'); await finished(f.controller);
      if (mode === 'absent-at-draft') f.setSelection(selection);
      if (mode === 'different-object') f.setSelection({ ...selection });
      if (mode === 'different-plane') selection.data = selection.data.slice();
      if (mode === 'different-bounds') selection.bounds = { x: 1, y: 0, w: 3, h: 5 };
      const before = f.controller.client.getView().currentDraft;
      expect(accept(f, mode === 'opt-out' ? false : undefined).result.code).toBe('accepted');
      expect(f.controller.client.getView().execution).toBe('idle');
      expect(f.controller.client.getView().currentDraft).toBe(before);
      expect(f.controller.client.getView().currentDraft!.graph.operations[0]!.scope).toEqual({ kind: 'whole-photo' });
      expect(f.stages.render).toHaveBeenCalledTimes(1);
      f.controller.host.dispose();
    });
  it('leaves previously kept whole-photo work in place while moving the new draft work', async () => {
    const f = selectedFixture(); f.send('Make it warmer'); await finished(f.controller);
    const review = beginKeep(f.controller);
    f.controller.host.notify({ type: 'publication-settled', outcome: committed(review) });
    f.send('Increase contrast');
    await until(f.controller, view => view.currentDraft?.intentRevision === 2 && view.execution === 'idle');
    expect(accept(f).result.code).toBe('accepted');
    await until(f.controller, view => view.currentDraft?.intentRevision === 3 && view.execution === 'idle');
    const operations = f.controller.client.getView().currentDraft!.graph.operations;
    expect(operations.find(operation => operation.kind === 'temperature')!.scope).toEqual({ kind: 'whole-photo' });
    expect(operations.find(operation => operation.kind === 'brightness-contrast')!.scope.kind).toBe('region');
    f.controller.host.dispose();
  });
  it('rejects a non-boolean option without invoking its getter or changing the draft', async () => {
    const f = selectedFixture(); f.send('Make it warmer'); await finished(f.controller);
    const frame = f.controller.client.getView().displayedFrame!;
    const region = { ...creativeAssignmentRegionFixtureV1(), source: frame.attempt.source, referenceBranchId: frame.branchId, referenceFrameId: frame.frameId };
    const read = vi.fn(() => true);
    const context = f.controller.client.getView().inputContext!;
    expect(f.controller.client.dispatch({ type: 'accept-region', region, context, get moveWholePhotoOperations() { return read(); } }).code).toBe('refused');
    expect(read).not.toHaveBeenCalled();
    expect(f.controller.client.dispatch({ type: 'accept-region', region, context, moveWholePhotoOperations: 'yes' } as unknown as CreativeAssignmentInputV1).code).toBe('refused');
    expect(f.stages.render).toHaveBeenCalledTimes(1); f.controller.host.dispose();
  });
});

describe('measured balanced-photo requests', () => {
  it('answers without a draft, rendering, model call, or keep authority', async () => {
    const f = fixture();
    const pixels = new Uint8Array(Array.from({ length: 100 }, (_, i) => { const v = Math.round(15 + i * 220 / 99); return [v, v, v, 255]; }).flat());
    f.stages.interpret.mockImplementation(async request => interpretCreativeAssignmentLocallyV1({ ...request, photoStatistics: analysePhotoStatistics(pixels) }));
    expect(f.send('enhance').code).toBe('accepted');
    await until(f.controller, view => view.execution === 'idle');
    const view = f.controller.client.getView();
    expect(view.reply?.text).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.balancedPhoto);
    expect(view.currentDraft).toBeNull();
    expect(view.brief?.clauses.every(clause => clause.assessment !== 'unserved')).toBe(true);
    expect(view.actions.keep.enabled).toBe(false);
    expect(f.stages.propose).not.toHaveBeenCalled();
    expect(f.stages.render).not.toHaveBeenCalled();
  });
  it('drafts an unbalanced source through the ordinary checked lifecycle', async () => {
    const f = fixture();
    const pixels = new Uint8Array(Array.from({ length: 100 }, () => [50, 50, 50, 255]).flat());
    f.stages.interpret.mockImplementation(async request => interpretCreativeAssignmentLocallyV1({ ...request, photoStatistics: analysePhotoStatistics(pixels) }));
    expect(f.send('enhance').code).toBe('accepted');
    await until(f.controller, view => view.execution === 'idle');
    expect(f.controller.client.getView().currentDraft?.graph.operations).toMatchObject([{ kind: 'exposure', exposureMilliEv: 1000 }]);
    expect(f.stages.render).toHaveBeenCalledTimes(1);
    expect(f.controller.client.getView().publicationReview).toBeNull();
  });
});

describe('comparative steering across draft turns', () => {
  const warmth = (view: CreativeAssignmentViewV1) => {
    const op = view.currentDraft?.graph.operations.find(item => item.kind === 'temperature');
    return op?.kind === 'temperature' ? op.temperaturePermille : 0;
  };
  function steering(options: Partial<CreativeAssignmentCoordinatorOptionsV1> = {}) {
    const f = fixture(false, options);
    f.stages.interpret.mockImplementation(async request => interpretCreativeAssignmentLocallyV1(request));
    const say = async (text: string) => {
      const before = f.controller.client.getView().viewRevision;
      expect(f.send(text).code).toBe('accepted');
      await until(f.controller, view => view.viewRevision > before && view.execution === 'idle');
      return warmth(f.controller.client.getView());
    };
    return { ...f, say };
  }

  it('lets repeated "cooler" after an opening "Make it warmer" travel past the photo, as after any other opening', async () => {
    const trails: number[][] = [];
    for (const opening of ['Make it warmer', 'warm up the photo']) {
      const f = steering();
      const trail = [await f.say(opening)];
      for (let turn = 0; turn < 4; turn++) trail.push(await f.say('cooler'));
      trails.push(trail);
    }
    expect(trails[0]![0]).toBe(480);
    for (let turn = 1; turn < trails[0]!.length; turn++) expect(trails[0]![turn]).toBeLessThan(trails[0]![turn - 1]!);
    expect(trails[0]!.at(-1)).toBeLessThan(0);
    expect(trails[0]).toEqual(trails[1]);
  });

  it('reaches a cool target within an eighth of the range in three comparisons after "Make it warmer"', async () => {
    const f = steering();
    let value = await f.say('Make it warmer');
    for (let turn = 0; turn < 3; turn++) value = await f.say(value > -500 ? 'cooler' : 'warmer');
    expect(Math.abs(value - -500)).toBeLessThanOrEqual(250);
  });

  it.each(['Make it warmer', 'warm up the photo'])('"slightly cooler" after "%s" steps toward the photo without crossing it', async (opening) => {
    const f = steering();
    const warm = await f.say(opening);
    const slight = await f.say('slightly cooler');
    expect(slight).toBeLessThan(warm);
    expect(slight).toBeGreaterThanOrEqual(0);
  });

  it('serves "too far, back off slightly" after a taste pick as a partial step back toward the photo', async () => {
    const render = vi.fn<CreativeAssignmentStagePortsV1['render']>(async (request) => prepared(request));
    const f = steering({ taste: { render, screen: async () => 'distinct' } });
    expect(await f.say('Make it warmer')).toBe(480);
    const slotSeed = vi.spyOn(crypto, 'getRandomValues').mockReturnValueOnce(Uint32Array.of(0));
    try {
      f.controller.client.dispatch({ type: 'start-taste', context: f.controller.client.getView().inputContext! });
      await until(f.controller, (view) => view.execution === 'awaiting-choice' && view.decision?.kind === 'taste');
    } finally {
      slotSeed.mockRestore();
    }
    const question = f.controller.client.getView();
    f.controller.client.dispatch({ type: 'answer-taste', decisionId: question.decision!.decisionId, answer: 'prefer-a', context: question.inputContext! });
    await until(f.controller, (view) => view.execution === 'awaiting-choice' && view.decision?.decisionId.endsWith('question-1') === true);
    const second = f.controller.client.getView();
    f.controller.client.dispatch({ type: 'finish-taste', decisionId: second.decision!.decisionId, context: second.inputContext! });
    await until(f.controller, (view) => view.execution === 'idle' && view.decision === null);
    const picked = warmth(f.controller.client.getView());
    expect(picked).not.toBe(480);
    expect(picked).toBeGreaterThan(0);
    const backedOff = await f.say('too far, back off slightly');
    const clause = f.controller.client.getView().brief?.clauses.find(item => item.wording === 'too far, back off slightly');
    expect(clause?.assessment).not.toBe('unserved');
    expect(backedOff).toBeGreaterThan(0);
    expect(backedOff).toBeLessThan(picked);
  });
});

describe('a new request after Stop', () => {
  type Fixture = ReturnType<typeof fixture>;
  function local(options: Partial<CreativeAssignmentCoordinatorOptionsV1> = {}) {
    const f = fixture(false, options);
    f.stages.interpret.mockImplementation(async request => interpretCreativeAssignmentLocallyV1(request));
    return f;
  }
  const viewOf = (f: Fixture) => f.controller.client.getView();
  /** The edits that change the photo; taking one back leaves its control at zero. */
  const kinds = (f: Fixture) => viewOf(f).currentDraft?.graph.operations.filter(operation => Object.values(operation)
    .some(value => typeof value === 'number' && value !== 0)).map(operation => operation.kind).sort();
  const asked = (f: Fixture) => viewOf(f).brief?.clauses.map(clause => clause.wording);
  const texts = (f: Fixture) => f.stages.interpret.mock.calls.map(([request]) => request.text);
  const stop = (f: Fixture) => f.controller.client.dispatch({ type: 'stop' });
  const resume = (f: Fixture) => f.controller.client.dispatch({ type: 'continue' });
  async function draft(f: Fixture, text: string) { f.send(text); await finished(f.controller); return viewOf(f).currentDraft!; }
  /** Stops work whose draft never reached the photo: it was still being rendered. */
  async function stopRendering(f: Fixture, begin: () => unknown) {
    const rendering = deferred<CreativeAssignmentNativeResultV1>();
    f.stages.render.mockImplementationOnce(() => rendering.promise);
    begin();
    await until(f.controller, view => view.execution === 'rendering');
    expect(stop(f)).toEqual({ code: 'accepted' });
    rendering.resolve({ code: 'refused', reason: 'cancelled' });
    await until(f.controller, view => view.execution === 'stopped');
  }
  /** Stops work whose draft is already on the photo: it was rendered and was being checked. */
  async function stopChecking(f: Fixture, begin: () => unknown) {
    const checking = deferred<Awaited<ReturnType<CreativeAssignmentStagePortsV1['evaluate']>>>();
    f.stages.evaluate.mockReturnValueOnce(checking.promise);
    begin();
    await until(f.controller, view => view.execution === 'evaluating');
    expect(stop(f)).toEqual({ code: 'accepted' });
    checking.resolve({ code: 'refused', reason: 'cancelled' });
    await until(f.controller, view => view.execution === 'stopped');
  }

  it('starts without Continue, and nothing of the stopped request goes with it', async () => {
    const f = local();
    await stopRendering(f, () => f.send('brighten it'));
    expect(f.send('make it warmer')).toEqual({ code: 'accepted' });
    expect(viewOf(f)).toMatchObject({ currentDraft: null, refusal: null });
    await finished(f.controller);
    expect(kinds(f)).toEqual(['temperature']);
    expect(asked(f)).toHaveLength(1);
    expect(viewOf(f).brief?.originalText).toBe('make it warmer');
    expect(f.coverage.continue).not.toHaveBeenCalled();
    // Continue belonged to the stopped request, and that request is gone.
    expect(viewOf(f).actions.continue.enabled).toBe(false);
  });

  it('builds on an earlier draft when the stopped request had not reached the photo', async () => {
    const f = local();
    await draft(f, 'brighten it');
    await stopRendering(f, () => f.send('add contrast'));
    await draft(f, 'make it warmer');
    expect(kinds(f)).toEqual(['exposure', 'temperature']);
    await draft(f, 'undo that');
    expect(kinds(f)).toEqual(['exposure']);
  });

  it('keeps the original starting point through Stop, Continue and Stop again', async () => {
    const f = local();
    await stopRendering(f, () => f.send('brighten it'));
    await stopRendering(f, () => resume(f));
    expect(texts(f)).toEqual(['brighten it', 'brighten it']);
    await draft(f, 'make it warmer');
    expect(asked(f)).toHaveLength(1);
    expect(viewOf(f).brief?.originalText).toBe('make it warmer');
    expect(kinds(f)).toEqual(['temperature']);
  });

  it.each([
    ['make it warmer', ['exposure', 'temperature']], ['a bit less', ['exposure']], ['undo that', []], ['what did you change?', ['exposure']],
  ])('counts a draft already on the photo as finished: "%s" works from it', async (words, after) => {
    const f = local();
    await stopChecking(f, () => f.send('brighten it'));
    const shown = viewOf(f);
    expect(shown).toMatchObject({ presentation: 'exact-draft', reply: { kind: 'draft' }, strength: { percent: 100 } });
    f.send(words);
    await finished(f.controller);
    expect(kinds(f)).toEqual(after);
    expect(f.stages.dismissPreview).not.toHaveBeenCalled();
    if (words === 'what did you change?') expect(viewOf(f).currentDraft).toBe(shown.currentDraft);
    if (words === 'a bit less') expect(viewOf(f).currentDraft?.graph.operations).not.toEqual(shown.currentDraft?.graph.operations);
    if (words === 'make it warmer') { await draft(f, 'undo that'); expect(kinds(f)).toEqual(['exposure']); }
  });

  it('gives a draft already on the photo back to Continue, and renders nothing again', async () => {
    const f = local();
    await stopChecking(f, () => f.send('brighten it'));
    const shown = viewOf(f).currentDraft;
    expect(resume(f)).toEqual({ code: 'accepted' });
    expect(viewOf(f)).toMatchObject({ execution: 'idle', refusal: null });
    expect(viewOf(f).currentDraft).toBe(shown);
    expect(f.stages.render).toHaveBeenCalledTimes(1);
    expect(viewOf(f).actions.continue.enabled).toBe(false);
  });

  it('counts a draft on the photo as finished when new words cut its check short without Stop', async () => {
    const f = local();
    const checking = deferred<Awaited<ReturnType<CreativeAssignmentStagePortsV1['evaluate']>>>();
    f.stages.evaluate.mockReturnValueOnce(checking.promise);
    f.send('brighten it');
    await until(f.controller, view => view.execution === 'evaluating');
    expect(f.send('make it warmer')).toEqual({ code: 'queued' });
    checking.resolve({ code: 'refused', reason: 'cancelled' });
    await until(f.controller, view => view.execution === 'idle' && view.currentDraft?.intentRevision === 2);
    await draft(f, 'undo that');
    expect(kinds(f)).toEqual(['exposure']);
    await draft(f, 'undo that');
    expect(kinds(f)).toEqual([]);
  });

  it('brings back the draft on the photo when the new request fails', async () => {
    const f = local();
    const earlier = await draft(f, 'brighten it');
    const { brief, reply } = viewOf(f);
    prepareReview(f.controller);
    await stopRendering(f, () => f.send('add contrast'));
    f.stages.render.mockResolvedValueOnce({ code: 'refused', reason: 'proof-unavailable' });
    f.send('make it warmer');
    await until(f.controller, view => view.execution === 'idle' && view.refusal === 'proof-unavailable');
    expect(viewOf(f)).toMatchObject({ currentDraft: earlier, brief, reply, presentation: 'exact-draft', retainedDraftAfterRefusal: true });
    stop(f);
    expect(viewOf(f)).toMatchObject({ execution: 'idle', refusal: 'proof-unavailable', retainedDraftAfterRefusal: true });
  });

  it('waits for the stopped run to settle, and nothing that run returns late is used', async () => {
    const f = local();
    const old = deferred<CreativeAssignmentNativeResultV1>();
    let first: Parameters<CreativeAssignmentStagePortsV1['render']>[0] | null = null;
    f.stages.render.mockImplementationOnce(async request => { first = request; return old.promise; });
    f.send('brighten it');
    await until(f.controller, view => view.execution === 'rendering');
    stop(f);
    expect(viewOf(f).execution).toBe('stopping');
    expect(f.send('make it warmer')).toEqual({ code: 'queued' });
    expect(viewOf(f)).toMatchObject({ execution: 'interpreting', refusal: null });
    old.resolve(prepared(first!));
    await until(f.controller, view => view.execution === 'idle' && view.currentDraft !== null);
    expect(kinds(f)).toEqual(['temperature']);
    expect(viewOf(f).displayedFrame?.attempt.attemptId).toBe('attempt-2');
  });

  it('is withdrawn by a second Stop straight away, and Continue still goes back to what was running', async () => {
    const f = local();
    const rendering = deferred<CreativeAssignmentNativeResultV1>();
    f.stages.render.mockImplementationOnce(() => rendering.promise);
    f.send('brighten it');
    await until(f.controller, view => view.execution === 'rendering');
    stop(f);
    expect(stop(f)).toEqual({ code: 'refused', reason: 'cancelled' });
    expect(f.send('make it warmer')).toEqual({ code: 'queued' });
    expect(stop(f)).toEqual({ code: 'accepted' });
    expect(viewOf(f).successor).toBeNull();
    rendering.resolve({ code: 'refused', reason: 'cancelled' });
    await until(f.controller, view => view.execution === 'stopped');
    expect(texts(f)).toEqual(['brighten it']);
    expect(resume(f)).toEqual({ code: 'accepted' });
    await finished(f.controller);
    expect(texts(f)).toEqual(['brighten it', 'brighten it']);
    expect(kinds(f)).toEqual(['exposure']);
    expect(asked(f)).toHaveLength(1);
  });

  it('still counts the draft on the photo as finished after words were typed and withdrawn', async () => {
    const f = local();
    const checking = deferred<Awaited<ReturnType<CreativeAssignmentStagePortsV1['evaluate']>>>();
    f.stages.evaluate.mockReturnValueOnce(checking.promise);
    f.send('brighten it');
    await until(f.controller, view => view.execution === 'evaluating');
    stop(f); f.send('make it warmer'); stop(f);
    checking.resolve({ code: 'refused', reason: 'cancelled' });
    await until(f.controller, view => view.execution === 'stopped');
    const shown = viewOf(f).currentDraft;
    expect(resume(f)).toEqual({ code: 'accepted' });
    expect(viewOf(f)).toMatchObject({ execution: 'idle', currentDraft: shown });
    expect(texts(f)).toEqual(['brighten it']);
  });

  it('gives no permission back for a stopped request that was made on the device', async () => {
    const f = local();
    await stopRendering(f, () => f.send('brighten it'));
    resume(f);
    await finished(f.controller);
    expect(kinds(f)).toEqual(['exposure']);
    expect(f.coverage.continue).not.toHaveBeenCalled();
  });

  it('keeps an approved review waiting when its permission no longer fits, and proposes nothing', async () => {
    const f = fixture(false, { getOrigin: () => 'model', onSharingNeeded: vi.fn() });
    f.coverage.admit.mockReturnValueOnce({ code: 'refused', reason: 'permission-required' } as never);
    f.send(); await until(f.controller, view => view.decision?.kind === 'permission');
    f.setAllowance({ ...viewOf(f).allowance, allowanceId: 'reviewed', status: 'current' });
    f.coverage.continue.mockReturnValueOnce({ code: 'refused', reason: 'permission-required' } as never);
    expect(resume(f)).toEqual({ code: 'refused', reason: 'permission-required' });
    expect(viewOf(f).decision?.kind).toBe('permission');
    expect(f.stages.propose).not.toHaveBeenCalled();
  });

  it('asks again for a paused request whose permission no longer fits', async () => {
    const f = fixture(false, { getOrigin: () => 'model', onSharingNeeded: vi.fn() });
    f.send(); await until(f.controller, view => view.execution === 'proposing');
    f.controller.client.dispatch({ type: 'pause' });
    await until(f.controller, view => view.execution === 'paused');
    f.coverage.continue.mockReturnValueOnce({ code: 'refused', reason: 'permission-required' } as never);
    f.coverage.admit.mockReturnValueOnce({ code: 'refused', reason: 'permission-required' } as never);
    resume(f);
    await until(f.controller, view => view.decision?.kind === 'permission');
    expect(f.stages.interpret).toHaveBeenCalledTimes(2);
    expect(f.stages.propose).not.toHaveBeenCalled();
    expect(f.stages.render).not.toHaveBeenCalled();
  });

  it('settles to idle when Stop had nothing to interrupt', async () => {
    const f = local();
    const settled = await draft(f, 'brighten it');
    expect(stop(f)).toEqual({ code: 'accepted' });
    expect(viewOf(f)).toMatchObject({ execution: 'idle', refusal: null, currentDraft: settled, presentation: 'exact-draft' });
    expect(viewOf(f).actions.continue.enabled).toBe(false);
    expect(f.coverage.revoke).toHaveBeenCalledTimes(1);
    await draft(f, 'make it warmer');
    expect(kinds(f)).toEqual(['exposure', 'temperature']);
  });

  it('keeps why the last request failed when Stop had nothing to interrupt, and still revokes the permission', async () => {
    const f = local();
    f.stages.render.mockResolvedValueOnce({ code: 'refused', reason: 'provider-unavailable' });
    f.send('brighten it');
    await until(f.controller, view => view.execution === 'idle' && view.refusal !== null);
    expect(stop(f)).toEqual({ code: 'accepted' });
    expect(viewOf(f)).toMatchObject({ execution: 'idle', refusal: 'provider-unavailable' });
    expect(f.coverage.revoke).toHaveBeenCalledTimes(1);
  });

  it('clears its own message when Stop finds nothing running', async () => {
    const f = local();
    f.stages.render.mockResolvedValueOnce({ code: 'refused', reason: 'cancelled' });
    f.send('brighten it');
    await until(f.controller, view => view.execution === 'idle' && view.refusal === 'cancelled');
    stop(f);
    expect(viewOf(f)).toMatchObject({ execution: 'idle', refusal: null });
  });

  it('clears its own message when the stopped run ends with nothing left to continue', async () => {
    const f = local();
    let end!: () => void;
    f.stages.render.mockImplementationOnce(() => new Promise(resolve => { end = () => resolve({ code: 'refused', reason: 'cancelled' }); }));
    f.send('brighten it');
    await until(f.controller, view => view.execution === 'rendering');
    stop(f);
    expect(viewOf(f)).toMatchObject({ execution: 'stopping', refusal: 'cancelled' });
    f.controller.client.dispatch({ type: 'dismiss-preview' });
    end();
    await until(f.controller, view => view.execution === 'idle');
    expect(viewOf(f).refusal).toBeNull();
  });

  it('leaves the strength of an earlier draft alone while stopped', async () => {
    const f = local();
    await draft(f, 'brighten it');
    await stopRendering(f, () => f.send('add contrast'));
    expect(viewOf(f).strength).toEqual({ percent: 100 });
    expect(viewOf(f).actions['set-strength']).toEqual({ enabled: false, reason: 'cancelled' });
    expect(f.controller.client.dispatch({ type: 'set-strength', percent: 50, context: viewOf(f).inputContext! })).toEqual({ code: 'refused', reason: 'cancelled' });
  });

  describe('while a Keep is being saved', () => {
    async function keeping() {
      const f = local();
      await draft(f, 'brighten it');
      return { f, review: beginKeep(f.controller) };
    }
    const refuse = (f: Fixture, reviewId: string) => f.controller.host.notify({ type: 'publication-settled',
      outcome: { code: 'refused', reason: 'cancelled', reviewId } as CreativeAssignmentPublicationOutcomeV1 });

    it('starts from the kept photo once the Keep settles', async () => {
      const { f, review } = await keeping();
      stop(f);
      expect(f.send('make it warmer')).toEqual({ code: 'queued' });
      expect(viewOf(f)).toMatchObject({ execution: 'idle', refusal: null, publication: 'committing', successor: { text: 'make it warmer', status: 'queued' } });
      expect(f.stages.render).toHaveBeenCalledTimes(1);
      f.controller.host.notify({ type: 'publication-settled', outcome: committed(review) });
      await until(f.controller, view => view.execution === 'idle' && view.currentDraft?.intentRevision === 2);
      expect(f.stages.render.mock.calls[1]![0].attempt.source.sourceDigest).toBe('b'.repeat(64));
      expect(kinds(f)).toEqual(['exposure', 'temperature']);
    });

    it('runs from the unkept draft when Stop is what ended the Keep', async () => {
      const { f, review } = await keeping();
      stop(f); f.send('make it warmer');
      refuse(f, review.reviewId);
      await until(f.controller, view => view.execution === 'idle' && view.currentDraft?.intentRevision === 2);
      expect(viewOf(f)).toMatchObject({ successor: null, refusal: null, publication: 'none' });
      expect(kinds(f)).toEqual(['exposure', 'temperature']);
    });

    it('still holds words that were waiting for a Keep which failed by itself', async () => {
      const { f, review } = await keeping();
      f.send('make it warmer');
      refuse(f, review.reviewId);
      expect(viewOf(f)).toMatchObject({ execution: 'idle', publication: 'refused', successor: { text: 'make it warmer', status: 'blocked' } });
      expect(texts(f)).toEqual(['brighten it']);
    });

    it.each(['committed', 'refused'])('leaves nothing for Continue once the Keep is %s', async outcome => {
      const { f, review } = await keeping();
      stop(f); f.send('make it warmer');
      expect(stop(f)).toEqual({ code: 'accepted' });
      expect(stop(f)).toEqual({ code: 'refused', reason: 'cancelled' });
      if (outcome === 'committed') f.controller.host.notify({ type: 'publication-settled', outcome: committed(review) });
      else refuse(f, review.reviewId);
      expect(viewOf(f)).toMatchObject({ execution: 'idle', refusal: null, successor: null, publication: outcome === 'committed' ? 'committed' : 'none' });
      expect(viewOf(f).actions.continue.enabled).toBe(false);
      expect(texts(f)).toEqual(['brighten it']);
      if (outcome === 'committed') return;
      const again = beginKeep(f.controller);
      refuse(f, again.reviewId);
      expect(viewOf(f)).toMatchObject({ publication: 'refused' });
    });

    it('is refused while a Keep is uncertain, as any request is', async () => {
      const { f, review } = await keeping();
      stop(f);
      f.controller.host.notify({ type: 'publication-settled', outcome: { code: 'uncertain', reviewId: review.reviewId } });
      expect(f.send('make it warmer')).toEqual({ code: 'refused', reason: 'recovery-required' });
    });
  });

  describe('and a crop moved by hand', () => {
    const cropOf = (f: Fixture) => viewOf(f).currentDraft!.graph.operations.find(operation => operation.kind === 'crop')!;
    const move = (f: Fixture) => {
      const { instanceId: _id, scope: _scope, ...crop } = cropOf(f);
      return f.controller.host.repositionCrop!({ ...crop, leftPixels: 0, rightPixels: 4 } as Parameters<NonNullable<Fixture['controller']['host']['repositionCrop']>>[0]);
    };
    it.each(['checking', 'rendering'])('keeps the words, reply and strength of the crop after Stop while %s', async stage => {
      const f = local();
      if (stage === 'checking') await stopChecking(f, () => f.send('crop it square'));
      else { await draft(f, 'crop it square'); await stopRendering(f, () => f.send('brighten it')); }
      expect(move(f)).toBe(true);
      await until(f.controller, view => view.execution === 'idle');
      expect(cropOf(f)).toMatchObject({ leftPixels: 0, rightPixels: 4 });
      expect(asked(f)).toEqual(['crop it square']);
      expect(viewOf(f)).toMatchObject({ brief: { originalText: 'crop it square' }, reply: { kind: 'draft' } });
      await draft(f, 'make it warmer');
      await draft(f, 'undo that');
      expect(cropOf(f)).toMatchObject({ leftPixels: 0, rightPixels: 4 });
    });
    it('keeps a moved crop where it was put when the strength of the same request is turned down and back', async () => {
      const f = local();
      await draft(f, 'crop it square and brighten it');
      move(f);
      await until(f.controller, view => view.execution === 'idle');
      for (const percent of [50, 100]) {
        expect(f.controller.client.dispatch({ type: 'set-strength', percent, context: viewOf(f).inputContext! })).toEqual({ code: 'accepted' });
        await until(f.controller, view => view.execution === 'idle');
        expect(viewOf(f).strength).toEqual({ percent });
      }
      expect(cropOf(f)).toMatchObject({ leftPixels: 0, rightPixels: 4 });
    });
    it('drops a move that was still waiting when Stop was pressed', async () => {
      const f = local();
      await draft(f, 'crop it square');
      const placed = cropOf(f);
      await stopRendering(f, () => { f.send('brighten it'); move(f); });
      await draft(f, 'make it warmer');
      await new Promise(resolve => setTimeout(resolve, 10));
      await until(f.controller, view => view.execution === 'idle');
      expect(cropOf(f)).toEqual(placed);
    });
    it('puts the crop step back when the move itself was stopped, and Continue finishes the move', async () => {
      const f = local();
      await draft(f, 'crop it square');
      const placed = cropOf(f);
      await stopRendering(f, () => move(f));
      expect(cropOf(f)).toEqual(placed);
      await draft(f, 'make it warmer');
      await draft(f, 'undo that');
      expect(cropOf(f)).toEqual(placed);
      await stopRendering(f, () => move(f));
      resume(f);
      await until(f.controller, view => view.execution === 'idle');
      expect(cropOf(f)).toMatchObject({ leftPixels: 0, rightPixels: 4 });
    });
  });

  describe('when the stopped work no longer applies', () => {
    async function stoppedOverDraft() {
      const f = local();
      await draft(f, 'brighten it');
      await stopRendering(f, () => f.send('add contrast'));
      expect(asked(f)).toEqual(['brighten it', 'add contrast']);
      return f;
    }
    const nothingWaits = (f: Fixture) => {
      expect(viewOf(f).execution).toBe('idle');
      expect(viewOf(f).actions.continue.enabled).toBe(false);
      expect(asked(f) ?? []).not.toContain('add contrast');
    };
    it('drops it on Discard, with what the discarded draft could not do', async () => {
      const f = local();
      f.send('brighten it and give it a vintage film look');
      await until(f.controller, view => view.decision?.kind === 'partial');
      await stopRendering(f, () => f.send('add contrast'));
      f.controller.client.dispatch({ type: 'dismiss-preview' });
      nothingWaits(f);
      expect(viewOf(f)).toMatchObject({ refusal: null, currentDraft: null });
      await draft(f, 'make it warmer');
      expect(asked(f)).toEqual(['make it warmer']);
    });
    it.each(['source-changed', 'source-invalidated'] as const)('drops it on %s', async type => {
      const f = await stoppedOverDraft();
      const next = { ...f.source, revision: f.source.revision + 1, sourceDigest: 'c'.repeat(64) };
      f.controller.host.notify(type === 'source-changed' ? { type, source: next } : { type, available: true });
      nothingWaits(f);
      f.controller.host.notify({ type: 'source-changed', source: next });
      f.controller.client.dispatch({ type: 'reconcile-source', source: next });
      await draft(f, 'make it warmer');
      expect(asked(f)).toEqual(['make it warmer']);
    });
    it('settles to idle when the project context changes before the stopped run has ended', async () => {
      const f = local();
      const rendering = deferred<CreativeAssignmentNativeResultV1>();
      f.stages.render.mockImplementationOnce(() => rendering.promise);
      f.send('brighten it');
      await until(f.controller, view => view.execution === 'rendering');
      stop(f);
      f.controller.host.notify({ type: 'context-installed', ...await projectContextMaterialFixtureV1() });
      expect(viewOf(f).execution).toBe('stopping');
      rendering.resolve({ code: 'refused', reason: 'cancelled' });
      await until(f.controller, view => view.execution !== 'stopping');
      nothingWaits(f);
    });
    it('still says stopped when the photo had changed, so an edit being read as an example can tell', async () => {
      const f = local();
      await draft(f, 'brighten it');
      f.controller.host.notify({ type: 'source-changed', source: { ...f.source, revision: 9, sourceDigest: 'c'.repeat(64) } });
      expect(stop(f)).toEqual({ code: 'accepted' });
      expect(viewOf(f)).toMatchObject({ execution: 'stopped', refusal: 'cancelled' });
      expect(viewOf(f).actions.continue.enabled).toBe(false);
    });
    it('drops it when the project context changes', async () => {
      const f = await stoppedOverDraft();
      const selected = await projectContextMaterialFixtureV1();
      f.controller.host.notify({ type: 'context-installed', ...selected });
      nothingWaits(f);
      expect(viewOf(f).refusal).toBe('stale-context');
      expect(asked(f)).toEqual(['brighten it']);
    });
  });

  it('sets an undone Keep aside when its return as a draft was stopped', async () => {
    const f = local();
    await draft(f, 'brighten it');
    const review = beginKeep(f.controller);
    f.controller.host.notify({ type: 'publication-settled', outcome: committed(review) });
    const held = f.controller.host.peekRestorableKeep!()!;
    const restored = { ...f.source, revision: f.source.revision + 2, sourceDigest: 'e'.repeat(64) };
    f.controller.host.notify({ type: 'source-changed', source: restored });
    f.controller.client.dispatch({ type: 'reconcile-source', source: restored });
    await stopRendering(f, () => expect(f.controller.host.restoreUndoneKeep!(held)).toBe(true));
    expect(resume(f)).toEqual({ code: 'accepted' });
    await finished(f.controller);
    expect(kinds(f)).toEqual(['exposure']);
    expect(asked(f)).toEqual(['brighten it']);
    f.controller.client.dispatch({ type: 'dismiss-preview' });
    expect(viewOf(f).currentDraft).toBeNull();
  });
  it('leaves no step behind from an undone Keep whose return was stopped', async () => {
    const f = local();
    await draft(f, 'brighten it');
    const review = beginKeep(f.controller);
    f.controller.host.notify({ type: 'publication-settled', outcome: committed(review) });
    const held = f.controller.host.peekRestorableKeep!()!;
    const restored = { ...f.source, revision: f.source.revision + 2, sourceDigest: 'e'.repeat(64) };
    f.controller.host.notify({ type: 'source-changed', source: restored });
    f.controller.client.dispatch({ type: 'reconcile-source', source: restored });
    await stopRendering(f, () => f.controller.host.restoreUndoneKeep!(held));
    await draft(f, 'make it warmer');
    expect(asked(f)).toEqual(['make it warmer']);
    await draft(f, 'undo that');
    expect(kinds(f)).toEqual([]);
  });
});
