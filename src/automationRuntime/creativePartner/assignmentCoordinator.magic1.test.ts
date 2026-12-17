import { describe, expect, it, vi } from 'vitest';
import { CREATIVE_ASSIGNMENT_REPLY_COPY_V1 } from '@/lib/automation/agent/creativePartner/replyLine';
import { createCreativeAssignmentDraftV1 } from '@/lib/automation/agent/creativePartner/assignmentCanonical';
import { creativeAssignmentRegionFixtureV1, creativeAssignmentSourceFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentInputV1 } from '@/lib/automation/agent/creativePartner/assignmentEvents';
import type {
  CreativeAssignmentControllerV1, CreativeAssignmentNativeResultV1, CreativeAssignmentStagePortsV1, CreativeAssignmentStageRequestV1,
} from '@/lib/automation/agent/creativePartner/assignmentPorts';
import type { CreativeAssignmentDraftV1, CreativeAssignmentEvidenceV1, CreativeAssignmentFrameV1, CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { interpretCreativeAssignmentLocallyV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { parseCreativeAssignmentInputV1 } from '@/lib/automation/agent/creativePartner/assignmentValidation';
import { createCreativeAssignmentCoordinatorV1 } from './assignmentCoordinator';

function until(controller: CreativeAssignmentControllerV1, predicate: (view: CreativeAssignmentViewV1) => boolean): Promise<void> {
  if (predicate(controller.client.getView())) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => { unsubscribe(); reject(new Error(`View did not settle: ${controller.client.getView().execution}`)); }, 2000);
    const unsubscribe = controller.client.subscribe(() => {
      if (predicate(controller.client.getView())) { clearTimeout(timeout); unsubscribe(); resolve(); }
    });
  });
}
const settled = (controller: CreativeAssignmentControllerV1) => until(controller, view => view.execution === 'idle' || view.execution === 'awaiting-choice');
function prepared(request: CreativeAssignmentStageRequestV1 & { draft: CreativeAssignmentDraftV1 }): CreativeAssignmentNativeResultV1 {
  const frame: CreativeAssignmentFrameV1 = { frameId: `frame-${request.attempt.attemptId}`, branchId: request.draft.branchId, graphDigest: request.draft.graphDigest,
    attempt: request.attempt, renderGeneration: request.attempt.source.rendererGeneration, quality: 'exact' };
  const evidence: CreativeAssignmentEvidenceV1 = { evidenceId: `proof-${request.attempt.attemptId}`,
    binding: { attempt: request.attempt, branchId: frame.branchId, graphDigest: frame.graphDigest, frameId: frame.frameId,
      renderGeneration: frame.renderGeneration, quality: 'exact', contextManifestDigest: null },
    clauseIds: [], channel: 'mechanical', kind: request.attempt.origin === 'local' ? 'native-operations' : 'whole-photo-exact', status: 'proven', proofDigest: 'd'.repeat(64), reason: null };
  return { code: 'draft-ready', draft: request.draft, frame, evidence: [evidence] };
}

/** The canvas host's local stages, minus the GPU: the real grammar, a canonical draft, an exact frame. */
function fixture() {
  const source = creativeAssignmentSourceFixtureV1();
  const graph: CreativeAssignmentGraphV1 = { version: 'creative-assignment-graph-v1', sourceDigest: source.sourceDigest, operations: [], regions: [], protection: null };
  const coverage = { getSnapshot: () => ({ allowanceId: null, status: 'none' as const, requestsSpent: 0, requestsLimit: 0, modelAttemptsSpent: 0, modelAttemptsLimit: 0,
    automaticRevisionsSpent: 0, automaticRevisionsLimit: 0, activeMillisecondsSpent: 0, activeMillisecondsLimit: 0, expiresAt: null }),
  admit: vi.fn(() => ({ code: 'admitted' as const })), revoke: vi.fn(), continue: vi.fn(() => ({ code: 'covered' as const })) };
  let branch = 0;
  const gate: { next: Promise<void> | null } = { next: null };
  const stages = {
    observe: vi.fn<CreativeAssignmentStagePortsV1['observe']>(async request => ({ code: 'observed', source: request.attempt.source })),
    interpret: vi.fn<CreativeAssignmentStagePortsV1['interpret']>(async request => interpretCreativeAssignmentLocallyV1(request)),
    propose: vi.fn<CreativeAssignmentStagePortsV1['propose']>(async request => {
      if (!request.brief.clauses.some(clause => clause.support === 'executable')) return { code: 'refused', reason: 'needs-clarification' };
      const draft = await createCreativeAssignmentDraftV1({ assignmentId: request.attempt.assignmentId, branchId: `branch-${++branch}`,
        parentBranchId: request.attempt.parentBranchId, intentRevision: request.attempt.intentRevision, graph: request.graph });
      return draft ? { code: 'proposed', drafts: [draft] } : { code: 'refused', reason: 'invalid-input' };
    }),
    render: vi.fn<CreativeAssignmentStagePortsV1['render']>(async request => {
      const wait = gate.next; gate.next = null;
      if (wait) await wait;
      return prepared(request);
    }),
    evaluate: vi.fn<CreativeAssignmentStagePortsV1['evaluate']>(async request => ({ code: 'evaluated', evaluation: {
      disposition: request.currentDraft?.graphDigest === request.draft.graphDigest ? 'no-change' : 'present',
      branchId: request.draft.branchId, clauseIds: [], evidence: request.evidence } })),
    showRetained: vi.fn<NonNullable<CreativeAssignmentStagePortsV1['showRetained']>>(async request => prepared(request)),
    dismissPreview: vi.fn(), release: vi.fn(),
  };
  const controller = createCreativeAssignmentCoordinatorV1({ sessionId: 'session-1', assignmentId: 'assignment-1', source, graph, stages, coverage });
  const view = () => controller.client.getView();
  const say = async (text: string) => {
    expect(controller.client.dispatch({ type: 'submit', text, context: view().inputContext }).code).toBe('accepted');
    await settled(controller);
  };
  const strength = (percent: number) => controller.client.dispatch({ type: 'set-strength', percent, context: view().inputContext } as CreativeAssignmentInputV1);
  const value = (kind: string, field: string) => (view().currentDraft?.graph.operations.find(operation => operation.kind === kind) as unknown as Record<string, number> | undefined)?.[field];
  const warmth = () => value('temperature', 'temperaturePermille');
  const keep = () => {
    const current = view();
    const review = { reviewId: `review-${current.currentDraft!.branchId}`, branchId: current.currentDraft!.branchId, graphDigest: current.currentDraft!.graphDigest,
      source: current.source!, finalFrameId: current.displayedFrame!.frameId, proofDigests: ['d'.repeat(64)], destination: 'active-document' as const, count: 1 as const };
    controller.host.notify({ type: 'publication-review-prepared', review });
    expect(view().actions.keep.enabled).toBe(true);
    controller.host.notify({ type: 'publication-started', reviewId: review.reviewId, branchId: review.branchId });
    controller.host.notify({ type: 'publication-settled', outcome: { code: 'committed', reviewId: review.reviewId, branchId: review.branchId,
      anchor: { currentSource: { ...review.source, revision: review.source.revision + 1, historyEpoch: review.source.historyEpoch + 1, sourceDigest: 'b'.repeat(64) },
        publicationId: review.reviewId, commandId: `command-${review.reviewId}`, ownedGraphDigest: review.graphDigest } } });
  };
  return { controller, stages, view, say, strength, warmth, value, keep, gate };
}

describe('MAGIC1 L1: follow-ups through the coordinator', () => {
  it('walks "Make it warmer" → "a bit less" → "more" → "undo that" on the draft, describing each', async () => {
    const f = fixture();
    await f.say('Make it warmer');
    expect(f.warmth()).toBe(480);
    expect(f.view().reply).toMatchObject({ kind: 'draft', text: 'Warmer, +48 %' });
    await f.say('a bit less');
    expect(f.warmth()).toBe(400);
    expect(f.view().reply?.text).toBe('A little less warm');
    // "More" is more of the quality the person named, not more of the correction.
    await f.say('more');
    expect(f.warmth()).toBe(640);
    expect(f.view().reply?.text).toBe('Warmer, +64 %');
    await f.say('undo that');
    expect(f.warmth()).toBe(400);
    expect(f.view().reply?.text).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.undone('the extra warming'));
    await f.say('go back');
    expect(f.warmth()).toBe(480);
    await f.say('undo that');
    expect(f.warmth()).toBe(0);
    // MAGIC1 L2 item 3: the draft is the photo again, so it says so and offers nothing to keep.
    expect(f.view().reply?.text).toBe('Back to your photo.');
    // Nothing left to step back: a one-line hint, the draft untouched, and no new render.
    const renders = f.stages.render.mock.calls.length;
    const before = f.view().currentDraft;
    f.controller.client.dispatch({ type: 'submit', text: 'undo that', context: f.view().inputContext });
    await until(f.controller, view => view.refusal !== null);
    expect(f.view().reply).toMatchObject({ kind: 'hint', reason: 'nothing-to-undo' });
    expect(f.view().currentDraft).toBe(before);
    expect(f.stages.render.mock.calls.length).toBe(renders);
  });
  it('answers a bare relative word with nothing before it with what to ask instead', async () => {
    const f = fixture();
    f.controller.client.dispatch({ type: 'submit', text: 'a bit less', context: null });
    await until(f.controller, view => view.refusal === 'unsupported');
    expect(f.view().reply).toEqual({ kind: 'hint', reason: 'no-last-change', text: 'Say what to change first, for example “Make it warmer” or “More contrast”.' });
    expect(f.stages.render).not.toHaveBeenCalled();
  });
  it('never undoes a kept change, and starts a new draft from the kept value for "a bit less"', async () => {
    const f = fixture();
    await f.say('Make it warmer');
    f.keep();
    expect(f.view().publication).toBe('committed');
    expect(f.view().strength).toBeNull();
    expect(f.view().actions['set-strength']).toEqual({ enabled: false, reason: 'needs-target' });
    const renders = f.stages.render.mock.calls.length;
    f.controller.client.dispatch({ type: 'submit', text: 'undo that', context: f.view().inputContext });
    await until(f.controller, view => view.refusal === 'unsupported');
    expect(f.view().reply).toMatchObject({ kind: 'hint', reason: 'already-kept', text: 'That change is already kept. You can undo it in History.' });
    expect(f.stages.render.mock.calls.length).toBe(renders);
    await f.say('a bit less');
    expect(f.warmth()).toBe(400);
    expect(f.view().publication).toBe('none');
    expect(f.view().strength).toEqual({ percent: 100 });
    // This new draft can be stepped back to the kept value, and no further.
    await f.say('undo that');
    expect(f.warmth()).toBe(480);
    f.controller.client.dispatch({ type: 'submit', text: 'undo that', context: f.view().inputContext });
    await until(f.controller, view => view.refusal === 'unsupported');
    expect(f.view().reply).toMatchObject({ reason: 'already-kept' });
  });
  it('discards the whole unkept draft and leaves no step to undo', async () => {
    const f = fixture();
    await f.say('warmer');
    await f.say('more');
    await f.say('add a vignette');
    expect(f.view().currentDraft!.graph.operations).toHaveLength(2);
    expect(f.controller.client.dispatch({ type: 'dismiss-preview' }).code).toBe('accepted');
    expect(f.view().currentDraft).toBeNull();
    expect(f.view().strength).toBeNull();
    expect(f.view().actions.keep.enabled).toBe(false);
    const renders = f.stages.render.mock.calls.length;
    await f.say('undo that');
    expect(f.view().reply).toMatchObject({ kind: 'hint', reason: 'nothing-to-undo' });
    expect(f.stages.render).toHaveBeenCalledTimes(renders);
    await f.say('more contrast');
    expect(f.view().currentDraft!.graph.operations).toMatchObject([{ kind: 'brightness-contrast', contrastPermille: 150 }]);
    expect(f.warmth()).toBeUndefined();
  });
  it('discards to the kept graph, while step undo only drops the last request', async () => {
    const f = fixture();
    await f.say('warmer');
    f.keep();
    await f.say('more contrast');
    await f.say('add a vignette');
    await f.say('undo that');
    expect(f.value('brightness-contrast', 'contrastPermille')).toBe(150);
    expect(f.warmth()).toBe(480);
    f.controller.client.dispatch({ type: 'dismiss-preview' });
    await f.say('brighter');
    expect(f.warmth()).toBe(480);
    expect(f.value('brightness-contrast', 'contrastPermille')).toBeUndefined();
    expect(f.value('exposure', 'exposureMilliEv')).toBe(350);
    expect(f.view().currentDraft!.graph.operations.some(operation => operation.kind === 'vignette')).toBe(false);
  });
  it('answers undo after discarding a draft over a kept result without undoing that result', async () => {
    const f = fixture();
    await f.say('warmer');
    f.keep();
    await f.say('more contrast');
    f.controller.client.dispatch({ type: 'dismiss-preview' });
    await f.say('undo that');
    expect(f.view().reply).toMatchObject({ kind: 'hint', reason: 'nothing-to-undo' });
    await f.say('brighter');
    expect(f.warmth()).toBe(480);
    expect(f.value('brightness-contrast', 'contrastPermille')).toBeUndefined();
  });
  it('starts words queued after Discard from the restored graph when old work settles', async () => {
    const f = fixture();
    let release!: () => void;
    f.gate.next = new Promise<void>(resolve => { release = resolve; });
    f.controller.client.dispatch({ type: 'submit', text: 'warmer', context: f.view().inputContext });
    await until(f.controller, view => view.execution === 'rendering');
    f.controller.client.dispatch({ type: 'dismiss-preview' });
    expect(f.controller.client.dispatch({ type: 'submit', text: 'more contrast', context: f.view().inputContext }).code).toBe('queued');
    release();
    await until(f.controller, view => view.execution === 'idle' && f.value('brightness-contrast', 'contrastPermille') === 150);
    expect(f.warmth()).toBeUndefined();
    expect(f.view().currentDraft!.graph.operations).toHaveLength(1);
  });
  it('never restores an earlier photo’s kept clauses after source reconciliation', async () => {
    const f = fixture();
    await f.say('warmer');
    f.keep();
    const source = { ...f.view().source!, revision: f.view().source!.revision + 1, sourceDigest: 'c'.repeat(64) };
    f.controller.host.notify({ type: 'source-changed', source });
    expect(f.controller.client.dispatch({ type: 'reconcile-source', source }).code).toBe('accepted');
    await f.say('brighter');
    f.controller.client.dispatch({ type: 'dismiss-preview' });
    expect(f.view().brief?.clauses).toEqual([]);
    await f.say('more contrast');
    expect(f.warmth()).toBeUndefined();
  });
  it('never treats "yes" as Keep', async () => {
    const f = fixture();
    await f.say('Make it warmer');
    f.controller.client.dispatch({ type: 'submit', text: 'yes', context: f.view().inputContext });
    await settled(f.controller);
    expect(f.view().publication).toBe('none');
    expect(f.warmth()).toBe(480);
  });
});

describe('MAGIC1 L2: the strength input', () => {
  it.each([[0, 0, 0], [50, 240, 175], [100, 480, 350], [200, 960, 700]] as const)('sets the draft to %d %% of its request and checks it before Keep', async (percent, warmth, exposure) => {
    const f = fixture();
    await f.say('Make it warmer and brighter');
    expect(f.view().strength).toEqual({ percent: 100 });
    expect(f.view().actions['set-strength'].enabled).toBe(true);
    const renders = f.stages.render.mock.calls.length;
    expect(f.strength(percent).code).toBe('accepted');
    await settled(f.controller);
    expect(f.warmth()).toBe(warmth);
    expect(f.value('exposure', 'exposureMilliEv')).toBe(exposure);
    expect(f.view().strength).toEqual({ percent });
    // The normal path: a new render with its own exact frame, no question, and Keep only after review.
    expect(f.stages.render.mock.calls.length).toBe(percent === 100 ? renders : renders + 1);
    expect(f.view().decision).toBeNull();
    expect(f.view().displayedFrame?.quality).toBe('exact');
    expect(f.view().actions.keep.enabled).toBe(false);
    expect(f.view().publication).toBe('none');
    expect(f.view().reply?.kind).toBe('draft');
    if (percent === 0) {
      // MAGIC1 L2 item 3: 0 % is the photo itself; Keep stays refused even with a prepared review.
      expect(f.view().reply?.text).toBe('Back to your photo.');
      return;
    }
    f.keep();
    expect(f.view().publication).toBe('committed');
  });
  it('never compounds: back to 100 % is the request exactly', async () => {
    const f = fixture();
    await f.say('Make it warmer');
    const original = f.view().currentDraft!.graphDigest;
    f.strength(30); await settled(f.controller);
    f.strength(170); await settled(f.controller);
    f.strength(100); await settled(f.controller);
    expect(f.view().currentDraft!.graphDigest).toBe(original);
    expect(f.view().reply?.text).toBe('Warmer, +48 %');
  });
  it('coalesces a dragged slider to the latest value instead of queuing a render for each', async () => {
    const f = fixture();
    await f.say('Make it warmer');
    const renders = f.stages.render.mock.calls.length;
    let release!: () => void;
    f.gate.next = new Promise<void>(resolve => { release = resolve; });
    const shown: number[] = [];
    f.controller.client.subscribe(() => { const view = f.view(); if (view.execution === 'idle' && view.strength) shown.push(view.strength.percent); });
    expect(f.strength(10).code).toBe('accepted');
    await until(f.controller, view => view.execution === 'rendering');
    for (const percent of [20, 30, 40, 50, 60, 70, 80, 90]) expect(f.strength(percent).code).toBe('queued');
    release();
    await until(f.controller, view => view.execution === 'idle' && view.strength?.percent === 90);
    // The superseded render, then only the newest: two, not nine.
    expect(f.stages.render.mock.calls.length).toBe(renders + 2);
    expect(f.warmth()).toBe(432);
    // The superseded strength never landed as the draft.
    expect(shown).toEqual([90]);
  });
  it('ends when the slider comes back to the strength already on the photo before the one in between was drawn', async () => {
    const f = fixture();
    await f.say('Make it warmer');
    const shown = f.view().displayedFrame;
    let release!: () => void;
    f.gate.next = new Promise<void>(resolve => { release = resolve; });
    f.strength(50);
    await until(f.controller, view => view.execution === 'rendering');
    expect(f.strength(100).code).toBe('queued');
    release();
    await settled(f.controller);
    expect(f.view()).toMatchObject({ strength: { percent: 100 }, displayedFrame: shown, presentation: 'exact-draft' });
    expect(f.warmth()).toBe(480);
    f.keep();
    expect(f.view().publication).toBe('committed');
  });
  it('lets typed words supersede a waiting strength, and waits for a typed request rather than aborting it', async () => {
    const f = fixture();
    await f.say('Make it warmer');
    let release!: () => void;
    f.gate.next = new Promise<void>(resolve => { release = resolve; });
    f.controller.client.dispatch({ type: 'submit', text: 'More contrast', context: f.view().inputContext });
    await until(f.controller, view => view.execution === 'rendering');
    expect(f.strength(50).code).toBe('queued');
    release();
    // The typed request settles first, then the strength applies to it: the newest request's change.
    await until(f.controller, view => view.execution === 'idle' && view.strength?.percent === 50);
    expect(f.value('brightness-contrast', 'contrastPermille')).toBe(75);
    expect(f.warmth()).toBe(480);
    // A typed request queued behind a strength change replaces it.
    f.gate.next = new Promise<void>(resolve => { release = resolve; });
    f.strength(20);
    await until(f.controller, view => view.execution === 'rendering');
    f.strength(40);
    f.controller.client.dispatch({ type: 'submit', text: 'Brighter', context: f.view().inputContext });
    release();
    await until(f.controller, view => view.execution === 'idle' && f.value('exposure', 'exposureMilliEv') === 350);
    expect(f.view().strength).toEqual({ percent: 100 });
  });
  it('refuses without an unkept change, on a stale context, and outside 0–200', async () => {
    const f = fixture();
    expect(f.view().actions['set-strength']).toEqual({ enabled: false, reason: 'needs-target' });
    expect(f.controller.client.dispatch({ type: 'set-strength', percent: 50, context: { sourceDigest: 'a'.repeat(64), intentRevision: 0, workEpoch: 0, parentBranchId: null, decisionId: null } }))
      .toMatchObject({ code: 'refused' });
    await f.say('Make it warmer');
    expect(f.controller.client.dispatch({ type: 'set-strength', percent: 50, context: { ...f.view().inputContext!, workEpoch: 99 } })).toEqual({ code: 'refused', reason: 'stale-attempt' });
    for (const percent of [-1, 201, 12.5]) expect(f.strength(percent)).toEqual({ code: 'refused', reason: 'invalid-input' });
    // The wire parser itself holds the 0–200 whole-percent contract, before the coordinator's own check.
    const context = f.view().inputContext!;
    for (const percent of [0, 200]) expect(parseCreativeAssignmentInputV1({ type: 'set-strength', percent, context })).not.toBeNull();
    for (const percent of [-1, 201, 12.5, '50']) expect(parseCreativeAssignmentInputV1({ type: 'set-strength', percent, context })).toBeNull();
    expect(parseCreativeAssignmentInputV1({ type: 'set-strength', percent: 50, context: null })).toBeNull();
    expect(f.controller.client.dispatch({ type: 'set-strength', percent: 50, context: f.view().inputContext, keep: true } as unknown as CreativeAssignmentInputV1))
      .toEqual({ code: 'refused', reason: 'invalid-input' });
    expect(f.warmth()).toBe(480);
  });
  it('scales the newest request, and "undo that" after a strength change steps the whole request back', async () => {
    const f = fixture();
    await f.say('Make it brighter');
    await f.say('Make it warmer');
    f.strength(50); await settled(f.controller);
    expect(f.warmth()).toBe(240);
    expect(f.value('exposure', 'exposureMilliEv')).toBe(350);
    expect(f.view().reply?.text).toBe('Warmer, +24 %');
    await f.say('undo that');
    expect(f.warmth()).toBe(0);
    expect(f.value('exposure', 'exposureMilliEv')).toBe(350);
    expect(f.view().strength).toEqual({ percent: 100 });
  });
});

describe('Undoing a Keep from Ask puts the kept edit back as the draft', () => {
  /** What Ask's host does after its one History Undo of the Keep: the restored photo is admitted afresh. */
  const readmit = (f: ReturnType<typeof fixture>) => {
    const source = { ...f.view().source!, revision: f.view().source!.revision + 1, historyEpoch: 0, sourceDigest: 'c'.repeat(64) };
    f.controller.host.notify({ type: 'source-changed', source });
    expect(f.controller.client.dispatch({ type: 'reconcile-source', source }).code).toBe('accepted');
    expect(f.view().currentDraft).toBeNull();
  };

  it('Keep → "undo" / "undo that" → the kept draft is back, and "warmer" and "less" build on it', async () => {
    const f = fixture();
    await f.say('Make it warmer');
    expect(f.controller.host.refersToKeep?.('undo')).toBe(false);
    expect(f.controller.host.refersToKeep?.('undo that')).toBe(false);
    f.keep();
    expect(f.controller.host.refersToKeep?.('undo')).toBe(true);
    expect(f.controller.host.refersToKeep?.('undo that')).toBe(true);
    expect(f.controller.host.refersToKeep?.('not that')).toBe(true);
    expect(f.controller.host.refersToKeep?.('go back')).toBe(true);
    expect(f.controller.host.refersToKeep?.('warmer')).toBe(false);
    const snapshot = f.controller.host.peekRestorableKeep?.() ?? null;
    readmit(f);
    expect(f.controller.host.restoreUndoneKeep?.(snapshot)).toBe(true);
    await settled(f.controller);
    expect(f.view().presentation).toBe('exact-draft');
    expect(f.view().publication).toBe('none');
    expect(f.view().decision).toBeNull();
    expect(f.view().currentDraft!.graph.sourceDigest).toBe('c'.repeat(64));
    expect(f.warmth()).toBe(480);
    expect(f.view().reply).toEqual({ kind: 'draft', text: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.keptUndone, parts: [] });
    // The restored draft is the conversation's newest step again, so its strength and follow-ups work.
    expect(f.view().strength).toEqual({ percent: 100 });
    expect(f.controller.host.refersToKeep?.('undo')).toBe(false);
    await f.say('less');
    expect(f.warmth()!).toBeLessThan(480);
    expect(f.warmth()!).toBeGreaterThan(0);
    await f.say('undo that');
    expect(f.warmth()).toBe(480);
    await f.say('warmer');
    expect(f.warmth()!).toBeGreaterThan(480);
    await f.say('undo that');
    expect(f.warmth()).toBe(480);
    await f.say('undo that');
    expect(f.warmth()).toBe(0);
    await f.say('warmer');
    f.keep();
    expect(f.view().publication).toBe('committed');
    // Held once: a second restore over the restored draft changes nothing.
    const again = f.controller.host.peekRestorableKeep?.() ?? null;
    readmit(f);
    expect(f.controller.host.restoreUndoneKeep?.(again)).toBe(true);
    await settled(f.controller);
    expect(f.controller.host.restoreUndoneKeep?.(again)).toBe(false);
    expect(f.controller.host.peekRestorableKeep?.()).toBeNull();
  });

  it('offers a Keep with a marked area, and restores it only once the host has bound the area to the restored photo', async () => {
    const f = fixture();
    await f.say('warmer');
    const drafted = f.view();
    const region = { ...creativeAssignmentRegionFixtureV1(), source: drafted.source!, referenceBranchId: drafted.currentDraft!.branchId,
      referenceFrameId: drafted.displayedFrame!.frameId };
    expect(f.controller.client.dispatch({ type: 'accept-region', region, context: drafted.inputContext! }).code).toBe('accepted');
    await f.say('more contrast');
    expect(f.view().currentDraft!.graph.regions).toEqual([region]);
    f.keep();
    const snapshot = f.controller.host.peekRestorableKeep?.() ?? null;
    expect(snapshot?.graph.regions).toEqual([region]);
    readmit(f);
    const restored = f.view().source!;
    const renders = f.stages.render.mock.calls.length;
    // The kept binding names the photo as it was before the Undo: drafting it would not be the kept edit.
    expect(f.controller.host.restoreUndoneKeep?.(snapshot)).toBe(false);
    expect(f.stages.render.mock.calls.length).toBe(renders);
    expect(f.view().currentDraft).toBeNull();
    const rebound = { ...region, acceptanceId: 'acceptance-2', source: restored };
    // What the canvas host does once it has bound the same mask afresh: every reference to the old binding is swapped.
    const swap = (value: unknown): unknown => Array.isArray(value) ? value.map(swap) : value !== null && typeof value === 'object'
      ? (value as { acceptanceId?: unknown }).acceptanceId === region.acceptanceId ? rebound
        : Object.fromEntries(Object.entries(value).map(([key, item]) => [key, swap(item)])) : value;
    expect(f.controller.host.restoreUndoneKeep?.(swap(snapshot) as typeof snapshot)).toBe(true);
    await settled(f.controller);
    expect(f.view().presentation).toBe('exact-draft');
    expect(f.view().currentDraft!.graph.regions).toEqual([rebound]);
    expect(f.view().currentDraft!.graph.operations.map(op => op.instanceId)).toEqual(snapshot!.graph.operations.map(op => op.instanceId));
    expect(f.warmth()).toBe(480);
  });

  it('restores a kept crop draft when Undo returns the photo to its pre-crop dimensions', async () => {
    const f = fixture();
    const uncropped = f.view().source!;
    await f.say('crop to square');
    expect(f.view().currentDraft!.graph.operations.some(op => op.kind === 'crop')).toBe(true);
    const current = f.view();
    const review = { reviewId: `review-${current.currentDraft!.branchId}`, branchId: current.currentDraft!.branchId, graphDigest: current.currentDraft!.graphDigest,
      source: current.source!, finalFrameId: current.displayedFrame!.frameId, proofDigests: ['d'.repeat(64)], destination: 'active-document' as const, count: 1 as const };
    f.controller.host.notify({ type: 'publication-review-prepared', review });
    f.controller.host.notify({ type: 'publication-started', reviewId: review.reviewId, branchId: review.branchId });
    f.controller.host.notify({ type: 'publication-settled', outcome: { code: 'committed', reviewId: review.reviewId, branchId: review.branchId,
      anchor: { currentSource: { ...review.source, width: Math.min(uncropped.width, uncropped.height), height: Math.min(uncropped.width, uncropped.height),
        revision: review.source.revision + 1, historyEpoch: review.source.historyEpoch + 1, sourceDigest: 'b'.repeat(64) },
      publicationId: review.reviewId, commandId: `command-${review.reviewId}`, ownedGraphDigest: review.graphDigest } } });
    expect(f.controller.host.refersToKeep?.('undo that')).toBe(true);
    const snapshot = f.controller.host.peekRestorableKeep?.() ?? null;
    const restoredSource = { ...uncropped, revision: uncropped.revision + 2, historyEpoch: 0, sourceDigest: 'e'.repeat(64) };
    f.controller.host.notify({ type: 'source-changed', source: restoredSource });
    expect(f.controller.client.dispatch({ type: 'reconcile-source', source: restoredSource }).code).toBe('accepted');
    expect(f.controller.host.restoreUndoneKeep?.(snapshot)).toBe(true);
    await settled(f.controller);
    expect(f.view().presentation).toBe('exact-draft');
    expect(f.view().currentDraft!.graph.operations.some(op => op.kind === 'crop')).toBe(true);
  });

  it('restores nothing over a Keep made on top of an earlier Keep, and never after a Discard', async () => {
    const f = fixture();
    await f.say('warmer');
    f.keep();
    await f.say('more contrast');
    f.keep();
    // The second Keep was drafted over the first, so it is never offered to come back on its own.
    expect(f.controller.host.peekRestorableKeep?.()).toBeNull();
    readmit(f);
    const renders = f.stages.render.mock.calls.length;
    expect(f.controller.host.restoreUndoneKeep?.(null)).toBe(false);
    expect(f.stages.render.mock.calls.length).toBe(renders);
    expect(f.view().currentDraft).toBeNull();
    const g = fixture();
    await g.say('warmer');
    g.keep();
    await g.say('more contrast');
    g.controller.client.dispatch({ type: 'dismiss-preview' });
    // After a Discard the newest change is not the Keep, so "undo that" stays with Ask's hint.
    expect(g.controller.host.refersToKeep?.('undo that')).toBe(false);
  });

  it('offers a Keep made after a crop Keep emptied its baseline, leaving the History check to the host, and restores nothing when the host withholds it', async () => {
    const f = fixture();
    const uncropped = f.view().source!;
    await f.say('crop to square');
    const first = f.view();
    const cropReview = { reviewId: `review-${first.currentDraft!.branchId}`, branchId: first.currentDraft!.branchId, graphDigest: first.currentDraft!.graphDigest,
      source: first.source!, finalFrameId: first.displayedFrame!.frameId, proofDigests: ['d'.repeat(64)], destination: 'active-document' as const, count: 1 as const };
    f.controller.host.notify({ type: 'publication-review-prepared', review: cropReview });
    f.controller.host.notify({ type: 'publication-started', reviewId: cropReview.reviewId, branchId: cropReview.branchId });
    f.controller.host.notify({ type: 'publication-settled', outcome: { code: 'committed', reviewId: cropReview.reviewId, branchId: cropReview.branchId,
      anchor: { currentSource: { ...cropReview.source, width: Math.min(uncropped.width, uncropped.height), height: Math.min(uncropped.width, uncropped.height),
        revision: cropReview.source.revision + 1, historyEpoch: cropReview.source.historyEpoch + 1, sourceDigest: 'b'.repeat(64) },
      publicationId: cropReview.reviewId, commandId: `command-${cropReview.reviewId}`, ownedGraphDigest: cropReview.graphDigest } } });
    await f.say('warmer');
    f.keep();
    // The coordinator cannot see History; Ask's host sees the crop Keep beneath and passes null.
    expect(f.controller.host.peekRestorableKeep?.()).not.toBeNull();
    readmit(f);
    const renders = f.stages.render.mock.calls.length;
    expect(f.controller.host.restoreUndoneKeep?.(null)).toBe(false);
    expect(f.stages.render.mock.calls.length).toBe(renders);
    expect(f.view().currentDraft).toBeNull();
  });
});

describe('A reopened photo: the earlier Keep reaches the interpreter', () => {
  const warmKept = (onPhoto: boolean) => ({ operations: [{ kind: 'temperature' as const, temperaturePermille: 480, tintPermille: 0 }], wordings: ['Make it warmer'], onPhoto });

  it('"a bit warmer than last time" stacks a small step, and "same as before" puts the look back when the photo lost it', async () => {
    const f = fixture();
    let onPhoto = true;
    f.controller.host.rememberEarlierKeep?.(() => warmKept(onPhoto));
    await f.say('a bit warmer than last time');
    expect(f.warmth()).toBe(160);
    const g = fixture();
    onPhoto = false;
    g.controller.host.rememberEarlierKeep?.(() => warmKept(onPhoto));
    await g.say('same as before');
    expect(g.warmth()).toBe(480);
  });

  it('this visit\'s own change wins over the earlier Keep, and a reader that throws is nothing remembered', async () => {
    const f = fixture();
    const read = vi.fn(() => warmKept(true));
    f.controller.host.rememberEarlierKeep?.(read);
    await f.say('brighter');
    read.mockClear();
    await f.say('a bit more');
    expect(f.warmth()).toBeUndefined();
    expect(read).not.toHaveBeenCalled();
    const g = fixture();
    g.controller.host.rememberEarlierKeep?.(() => { throw new Error('storage unavailable'); });
    await g.say('a bit warmer than last time');
    expect(g.warmth()).toBe(160);
  });
});

describe('Undo words that name a look', () => {
  it('"undo the warm look" undoes a warm draft step and refers to a warm Keep; a named other effect does neither', async () => {
    const f = fixture();
    await f.say('Make it warmer');
    await f.say('get rid of the vignette effect');
    expect(f.warmth()).toBe(480);
    await f.say('undo the warm look');
    expect(f.warmth() ?? 0).toBe(0);
    await f.say('Make it warmer');
    f.keep();
    expect(f.controller.host.refersToKeep?.('undo the warm look')).toBe(true);
    expect(f.controller.host.refersToKeep?.('drop the grain filter')).toBe(false);
    expect(f.controller.host.refersToKeep?.('undo the bright look')).toBe(false);
  });

  it('never drafts a counter-step for an earlier visit\'s Keep: the host takes it off exactly', async () => {
    const f = fixture();
    f.controller.host.rememberEarlierKeep?.(() => ({ operations: [{ kind: 'temperature', temperaturePermille: 480, tintPermille: 0 }], wordings: ['Make it warmer'], onPhoto: true }));
    f.controller.client.dispatch({ type: 'submit', text: 'undo the warm look', context: f.view().inputContext });
    await until(f.controller, view => view.execution === 'idle' || view.execution === 'awaiting-choice' || view.refusal !== null);
    expect(f.view().currentDraft).toBeNull();
  });
});
