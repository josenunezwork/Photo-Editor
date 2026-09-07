import { describe, expect, it, vi } from 'vitest';
import { createCreativeAssignmentDraftV1 } from '@/lib/automation/agent/creativePartner/assignmentCanonical';
import { creativeAssignmentSourceFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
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
import { createCreativeAssignmentCoordinatorV1 } from './assignmentCoordinator';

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
const finished = (controller: CreativeAssignmentControllerV1) => until(controller, (view) => view.currentDraft !== null && view.execution === 'idle');

function prepared(request: CreativeAssignmentStageRequestV1 & { draft: CreativeAssignmentDraftV1 }): CreativeAssignmentNativeResultV1 {
  const frame: CreativeAssignmentFrameV1 = { frameId: `frame-${request.attempt.intentRevision}`,
    branchId: request.draft.branchId, graphDigest: request.draft.graphDigest, attempt: request.attempt,
    renderGeneration: request.attempt.source.rendererGeneration, quality: 'exact' };
  const evidence: CreativeAssignmentEvidenceV1 = { evidenceId: `proof-${request.attempt.intentRevision}`,
    binding: { attempt: request.attempt, branchId: frame.branchId, graphDigest: frame.graphDigest,
      frameId: frame.frameId, renderGeneration: frame.renderGeneration, quality: 'exact', contextManifestDigest: null },
    clauseIds: [], channel: 'mechanical', kind: 'whole-photo-exact', status: 'proven', proofDigest: 'd'.repeat(64), reason: null };
  return { code: 'draft-ready', draft: request.draft, frame, evidence: [evidence] };
}
function fixture(unbound = false) {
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
    dismissPreview: vi.fn(), release: vi.fn(),
  };
  const controller = createCreativeAssignmentCoordinatorV1({ sessionId: 'session-1', assignmentId: 'assignment-1',
    source: unbound ? null : source, graph: unbound ? null : graph, stages, coverage });
  const send = (text = 'Brighter') => controller.client.dispatch({ type: 'submit', text, context: controller.client.getView().inputContext });
  const setAllowance = (next: CreativeAssignmentAllowanceV1) => { allowance = next; controller.host.notify({ type: 'coverage-changed', allowance }); };
  return { controller, stages, coverage, send, source, graph, setAllowance };
}
function prepareReview(controller: CreativeAssignmentControllerV1): CreativeAssignmentPublicationReviewV1 {
  const view = controller.client.getView();
  const review: CreativeAssignmentPublicationReviewV1 = { reviewId: `review-${view.currentDraft!.branchId}`,
    branchId: view.currentDraft!.branchId, graphDigest: view.currentDraft!.graphDigest, source: view.source!,
    finalFrameId: view.displayedFrame!.frameId, proofDigests: ['d'.repeat(64)], destination: 'active-document', count: 1 };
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

  it('dismisses only the preview and retains its checked candidate', async () => {
    const f = fixture(); f.send(); await finished(f.controller);
    const draft = f.controller.client.getView().currentDraft;
    f.controller.client.dispatch({ type: 'dismiss-preview' });
    expect(f.stages.dismissPreview).toHaveBeenCalledTimes(1);
    expect(f.stages.release).not.toHaveBeenCalled();
    expect(f.controller.client.getView().currentDraft).toBe(draft);
    expect(f.controller.client.getView().presentation).toBe('live-document');
    expect(f.controller.client.getView().execution).toBe('idle');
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
    expect(f.controller.client.getView().execution).toBe('stopped');
    expect(f.controller.client.getView().successor).toBeNull();
    expect(f.stages.render).toHaveBeenCalledTimes(1);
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

  it('preserves spent accounting through Keep, Stop, Continue and listener remount', async () => {
    const f = fixture();
    f.setAllowance({ allowanceId: 'allowance-1', status: 'current', requestsSpent: 4, requestsLimit: 6,
      modelAttemptsSpent: 2, modelAttemptsLimit: 3, automaticRevisionsSpent: 0, automaticRevisionsLimit: 1,
      activeMillisecondsSpent: 5000, activeMillisecondsLimit: 120000, expiresAt: 100000 });
    f.send(); await finished(f.controller);
    const unsubscribe = f.controller.client.subscribe(() => undefined); unsubscribe();
    const review = beginKeep(f.controller);
    f.controller.host.notify({ type: 'publication-settled', outcome: committed(review) });
    f.controller.client.dispatch({ type: 'stop' });
    f.controller.client.dispatch({ type: 'continue' });
    expect(f.controller.client.getView().allowance).toMatchObject({ requestsSpent: 4, modelAttemptsSpent: 2, activeMillisecondsSpent: 5000 });
    expect(f.coverage.admit).not.toHaveBeenCalled();
    expect(f.coverage.continue).toHaveBeenCalledTimes(1);
  });

  it('keeps W3 modes visibly unqualified instead of granting autonomy from a label', () => {
    const f = fixture();
    expect(f.controller.client.getView().involvement.qualified).toEqual(['guide']);
    expect(f.controller.client.dispatch({ type: 'set-involvement', involvement: 'finish-draft' })).toEqual({ code: 'refused', reason: 'unsupported' });
    expect(f.stages.observe).not.toHaveBeenCalled();
  });
});
