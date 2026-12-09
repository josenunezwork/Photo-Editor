import { describeImageEngineFallback } from '@/lib/automation/agent/creativePartner/imageEngineFallbackCopy';
import { CREATIVE_ASSIGNMENT_REPLY_COPY_V1 } from '@/lib/automation/agent/creativePartner/replyLine';
import { describe, expect, it, vi } from 'vitest';
import { createCreativeAssignmentDraftV1 } from '@/lib/automation/agent/creativePartner/assignmentCanonical';
import { creativeAssignmentGraphFixtureV1, creativeAssignmentRegionFixtureV1, creativeAssignmentSourceFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentInputV1 } from '@/lib/automation/agent/creativePartner/assignmentEvents';
import type {
  CreativeAssignmentControllerV1, CreativeAssignmentNativeResultV1, CreativeAssignmentStagePortsV1, CreativeAssignmentStageRequestV1,
} from '@/lib/automation/agent/creativePartner/assignmentPorts';
import type { CreativeAssignmentDraftV1, CreativeAssignmentEvidenceV1, CreativeAssignmentFrameV1, CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { interpretCreativeAssignmentLocallyV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { createCreativeAssignmentCoordinatorV1, preserveScopedUndoReplyV1 } from './assignmentCoordinator';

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
    clauseIds: [], channel: 'mechanical', kind: 'whole-photo-exact', status: 'proven', proofDigest: 'd'.repeat(64), reason: null };
  // A region edit also proves the pixels outside its area unchanged, as the canvas host's render does.
  const complement = request.draft.graph.operations.some(operation => operation.scope.kind === 'region')
    ? [{ ...evidence, evidenceId: `complement-${request.attempt.attemptId}`, kind: 'preserve-complement' as const }] : [];
  return { code: 'draft-ready', draft: request.draft, frame, evidence: [evidence, ...complement] };
}

/** The canvas host's local stages, minus the GPU: the real grammar, a canonical draft, an exact frame. */
function fixture(kept: Pick<CreativeAssignmentGraphV1, 'operations' | 'regions'> = { operations: [], regions: [] }) {
  const source = creativeAssignmentSourceFixtureV1();
  const graph: CreativeAssignmentGraphV1 = { version: 'creative-assignment-graph-v1', sourceDigest: source.sourceDigest, ...kept, protection: null };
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
  /** The host's Keep review for the draft on screen, as `creativePartnerCanvasHost.prepareReview` posts it. */
  const review = () => {
    const current = view();
    const prepared = { reviewId: `review-${current.currentDraft!.branchId}`, branchId: current.currentDraft!.branchId, graphDigest: current.currentDraft!.graphDigest,
      source: current.source!, finalFrameId: current.displayedFrame!.frameId, proofDigests: ['d'.repeat(64)], destination: 'active-document' as const, count: 1 as const };
    controller.host.notify({ type: 'publication-review-prepared', review: prepared });
    return prepared;
  };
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
  return { controller, stages, view, say, strength, warmth, value, keep, gate, review };
}


/** A typed request that cannot move the draft: dispatched, then settled without rendering. */
async function sayNothing(f: ReturnType<typeof fixture>, text: string) {
  const renders = f.stages.render.mock.calls.length, proposals = f.stages.propose.mock.calls.length;
  const before = f.view();
  expect(f.controller.client.dispatch({ type: 'submit', text, context: f.view().inputContext }).code).toBe('accepted');
  await until(f.controller, view => view.execution === 'idle' && view.viewRevision > before.viewRevision && view.reply !== null);
  const after = f.view();
  // Nothing rendered, nothing proposed, no question raised; the draft and its frame are the same objects.
  expect(f.stages.render.mock.calls.length).toBe(renders);
  expect(f.stages.propose.mock.calls.length).toBe(proposals);
  expect(after.decision).toBeNull();
  expect(after.execution).toBe('idle');
  expect(after.currentDraft).toBe(before.currentDraft);
  expect(after.displayedFrame).toBe(before.displayedFrame);
  expect(after.presentation).toBe(before.presentation);
  expect(after.strength).toEqual(before.strength);
  return after;
}

describe('MAGIC1 L2 item 2: a request Ask cannot do never costs the draft', () => {
  it('walks "make it pop" → "a bit less" → "and warmer" → "make it look like a painting" with the draft and Keep intact', async () => {
    const f = fixture();
    await f.say('make it pop');
    await f.say('a bit less');
    await f.say('and warmer');
    expect(f.warmth()).toBe(480);
    expect(f.value('vibrance', 'vibrancePermille')).toBe(208);
    f.review();
    expect(f.view().actions.keep.enabled).toBe(true);
    const shown = f.view().currentDraft;
    const after = await sayNothing(f, 'make it look like a painting');
    expect(after.reply).toEqual({ kind: 'hint', reason: 'not-understood', text: 'I can’t make that change here yet; try “Make it warmer” or “More contrast”.' });
    expect(after.refusal).toBe('unsupported');
    expect(after.currentDraft).toBe(shown);
    // The draft stays keepable: the review the host already holds for this exact frame is given back.
    expect(after.actions.keep.enabled).toBe(true);
    expect(after.publication).toBe('preparing-review');
    // …and the conversation still refers to the last real change.
    await f.say('more');
    expect(f.warmth()).toBe(720);
    f.keep();
    expect(f.view().publication).toBe('committed');
  });

  it.each([
    ['make the face brighter', 'needs-area', 'needs-target'],
    ['warmer or cooler', 'unclear', 'needs-clarification'],
    ['crop it', 'not-understood', 'unsupported'],
    ['ok', 'not-understood', 'unsupported'],
  ] as const)('answers "%s" after a draft with a %s hint and no decision', async (text, reason, refusal) => {
    const f = fixture();
    await f.say('Make it warmer');
    f.review();
    const after = await sayNothing(f, text);
    expect(after.reply).toMatchObject({ kind: 'hint', reason });
    expect(after.refusal).toBe(refusal);
    expect(after.actions.keep.enabled).toBe(true);
    expect(f.warmth()).toBe(480);
  });

  it('adds a named colour range to the existing draft without a target prompt', async () => {
    const f = fixture();
    await f.say('Make it warmer');
    await f.say('make the sky bluer');
    expect(f.warmth()).toBe(480);
    expect(f.value('color-range', 'bluesSaturationPermille')).toBe(250);
    expect(f.view().reply?.text).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.colorRange('blues', 'richer', '+25 %'));
    expect(f.view().refusal).toBeNull();
    expect(f.stages.render).toHaveBeenCalledTimes(2);
  });

  it('answers with a hint before any draft exists, and shows nothing', async () => {
    const f = fixture();
    const after = await sayNothing(f, 'make it look like a painting');
    expect(after.currentDraft).toBeNull();
    expect(after.reply).toMatchObject({ kind: 'hint', reason: 'not-understood' });
    expect(after.actions.keep.enabled).toBe(false);
  });

  it('does not give back a review when none stood before the request', async () => {
    const f = fixture();
    await f.say('Make it warmer');
    const after = await sayNothing(f, 'make it look like a painting');
    expect(after.publicationReview).toBeNull();
    expect(after.actions.keep.enabled).toBe(false);
  });

  it('applies what a partly understood request asked and names what it skipped', async () => {
    const f = fixture();
    await f.say('warmer and make it look like a painting');
    expect(f.warmth()).toBe(480);
    expect(f.view().reply).toEqual({ kind: 'draft', text: `Warmer, +48 %. ${CREATIVE_ASSIGNMENT_REPLY_COPY_V1.skipped(['make it look like a painting'])}`,
      parts: [{ quality: 'warmth', direction: 'more' }], skipped: ['make it look like a painting'] });
    // CP0's partial draft stays a reviewable result: Keep Supported Changes is allowed.
    expect(f.view().decision?.kind).toBe('partial');
    f.keep();
    expect(f.view().publication).toBe('committed');
  });

  it('names nothing skipped when everything was done', async () => {
    const f = fixture();
    await f.say('warmer and brighter');
    expect(f.view().reply).not.toHaveProperty('skipped');
  });
});

describe('MAGIC1 L2 item 3: a draft that is the photo offers nothing to keep', () => {
  it('preserves only an identified computed region undo reply at the photo', () => {
    const original = creativeAssignmentGraphFixtureV1();
    const region = { ...original.regions[0]!, provenance: 'local-match' as const };
    const before = { ...original, regions: [region], operations: original.operations.filter(operation => operation.scope.kind === 'region') };
    const after = { ...before, regions: [], operations: [] };
    expect(preserveScopedUndoReplyV1(before, after, candidate => candidate.acceptanceId === region.acceptanceId ? 'background' : null)).toBe(true);
    expect(preserveScopedUndoReplyV1(before, after, () => null)).toBe(false);
    const whole = { ...before, operations: original.operations.filter(operation => operation.scope.kind === 'whole-photo') };
    expect(preserveScopedUndoReplyV1(whole, after, () => 'background')).toBe(false);
  });

  it('refuses Keep after "undo that" back to the photo, and keeps it for the next real change', async () => {
    const f = fixture();
    await f.say('Make it warmer');
    await f.say('undo that');
    expect(f.warmth()).toBe(0);
    expect(f.view().reply).toEqual({ kind: 'draft', text: 'Back to your photo.', parts: [] });
    f.review();
    expect(f.view().actions.keep).toEqual({ enabled: false, reason: 'invalid-input' });
    expect(f.view().decision).toBeNull();
    await f.say('brighter');
    f.review();
    expect(f.view().actions.keep.enabled).toBe(true);
  });

  it('refuses Keep for a draft equal to the KEPT photo, not to the empty graph', async () => {
    const f = fixture();
    await f.say('Make it warmer');
    f.keep();
    await f.say('a bit less');
    expect(f.warmth()).toBe(400);
    await f.say('undo that');
    expect(f.warmth()).toBe(480);
    // The photo carries a Keep: the draft is back to that, not to the untouched photo.
    expect(f.view().reply?.text).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.backToKept);
    f.review();
    expect(f.view().actions.keep.enabled).toBe(false);
  });

  it('says "Back to what you kept." when "undo that" returns to a Keep, and "Back to your photo." with nothing kept', async () => {
    const kept = fixture();
    await kept.say('Make it warmer');
    kept.keep();
    await kept.say('brighter');
    await kept.say('undo that');
    expect(kept.warmth()).toBe(480);
    expect(kept.value('exposure', 'exposureMilliEv') ?? 0).toBe(0);
    expect(kept.view().reply).toEqual({ kind: 'draft', text: 'Back to what you kept.', parts: [] });
    const none = fixture();
    await none.say('Make it warmer');
    await none.say('undo that');
    expect(none.view().reply).toEqual({ kind: 'draft', text: 'Back to your photo.', parts: [] });
  });

  it('says "Back to what you kept." when "start over" after a Keep returns to it', async () => {
    const f = fixture();
    await f.say('Make it warmer');
    f.keep();
    await f.say('brighter');
    await f.say('start over');
    expect(f.warmth()).toBe(480);
    expect(f.view().reply?.text).toBe('Back to what you kept.');
  });

  it('does not refuse Keep for a draft that differs from the photo', async () => {
    const f = fixture();
    await f.say('Make it warmer');
    await f.say('a bit less');
    expect(f.view().reply?.text).not.toBe('Back to your photo.');
    f.review();
    expect(f.view().actions.keep.enabled).toBe(true);
  });
});

describe('MAGIC1 L2 item 4: "more" at the edge of a range says so instead of asking', () => {
  // ADR 0099: on the device warmth runs to the native ±1000 ‰, so "more" has three steps past the
  // default (480 → 720 → 960 → 1000) and the last lands on the limit; the fourth says so.
  it('answers a fourth "more" on warmth at the native 1000 ‰ with a hint, the draft untouched', async () => {
    const f = fixture();
    await f.say('Make it warmer');
    const steps: number[] = [];
    for (let index = 0; index < 3; index += 1) { await f.say('more'); steps.push(f.warmth()!); }
    expect(steps).toEqual([720, 960, 1000]);
    f.review();
    const after = await sayNothing(f, 'more');
    expect(after.reply).toEqual({ kind: 'hint', reason: 'at-limit', text: 'That’s as far as Ask can take warmth here.' });
    expect(after.refusal).toBeNull();
    expect(after.actions.keep.enabled).toBe(true);
    // The step it would have recorded is not recorded: "undo that" still steps back the real "more".
    await f.say('undo that');
    expect(f.warmth()).toBe(960);
  });

  it('names the quality at its lower edge too ("cooler" at −1000 ‰)', async () => {
    const f = fixture();
    await f.say('Make it cooler');
    for (let index = 0; index < 3; index += 1) await f.say('more');
    expect(f.warmth()).toBe(-1000);
    const after = await sayNothing(f, 'more');
    expect(after.reply).toMatchObject({ reason: 'at-limit', text: 'That’s as far as Ask can take warmth here.' });
  });

  it('says the draft already looks like that for a value it already has', async () => {
    const f = fixture();
    await f.say('warmer by 30%');
    const after = await sayNothing(f, 'warmer by 30%'.replace('by ', 'to '));
    expect(after.reply).toEqual({ kind: 'hint', reason: 'already-there', text: 'The draft already looks like that.' });
  });
});

it.each([
  'Replace the black background with a sunlit kitchen counter; preserve the handbag and purse',
  'Extend to square and fill naturally',
  'Extend canvas to square and fill naturally',
  'Add soft morning light from left and realistic cast shadow',
])('keeps an unsupported engine request in its reply without drafting or publishing: %s', async words => {
  const f = fixture();
  await f.say(words);
  expect(f.view().reply?.text).toBe(describeImageEngineFallback(words));
  expect(f.view().currentDraft).toBeNull();
  expect(f.stages.propose).not.toHaveBeenCalled();
  expect(f.stages.render).not.toHaveBeenCalled();
  f.controller.host.dispose();
});

describe('a session that opens on a kept transparent background', () => {
  const keptTransparent = () => {
    const region = { ...creativeAssignmentRegionFixtureV1(), provenance: 'local-match' as const };
    return fixture({ regions: [region], operations: [{ instanceId: 'background-fill', scope: { kind: 'region', regionId: region.regionId }, kind: 'color-fill',
      opacityPermille: 1000, redByte: 0, greenByte: 0, blueByte: 0, transparentPermille: 1000 } as CreativeAssignmentGraphV1['operations'][number]] });
  };

  it('drafts "crop to square" over the kept cut-out and can keep it', async () => {
    const f = keptTransparent();
    await f.say('crop to square');
    expect(f.view().refusal).toBeNull();
    expect(f.view().currentDraft?.graph.operations.map(operation => operation.kind).sort()).toEqual(['color-fill', 'crop']);
    expect(f.view().reply).toMatchObject({ kind: 'draft', text: 'Cropped to 1:1' });
    f.review();
    expect(f.view().actions.keep.enabled).toBe(true);
  });

  it('says "Back to what you kept." when "undo that" returns to the kept cut-out', async () => {
    const f = keptTransparent();
    await f.say('crop to square');
    await f.say('undo that');
    // The step back leaves a neutral crop beside the kept fill: the draft looks like the Keep again.
    expect(f.view().currentDraft?.graph.operations.some(operation => operation.instanceId === 'background-fill')).toBe(true);
    expect(f.view().reply).toEqual({ kind: 'draft', text: 'Back to what you kept.', parts: [] });
    f.review();
    expect(f.view().actions.keep.enabled).toBe(false);
  });
});

describe('REVIEW j-askundo: a Keep that rebases the photo is still a Keep', () => {
  it('says "Back to what you kept." when "undo that" returns to a kept crop', async () => {
    const f = fixture();
    await f.say('crop to square');
    f.keep();
    await f.say('brighter');
    await f.say('undo that');
    expect(f.view().reply?.text).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.backToKept);
  });
  it('says "Back to what you kept." on "start over" after keeping brighter beside an undone crop', async () => {
    const f = fixture();
    await f.say('crop to square');
    await f.say('undo that');
    await f.say('brighter');
    f.keep();
    await f.say('warmer');
    await f.say('start over');
    expect(f.view().reply?.text).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.backToKept);
  });
});
