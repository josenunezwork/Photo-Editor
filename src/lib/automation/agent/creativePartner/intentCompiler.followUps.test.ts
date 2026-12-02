import { describe, expect, it } from 'vitest';
import { createCreativeAssignmentCoordinatorV1 } from '@/automationRuntime/creativePartner/assignmentCoordinator';
import { createCreativeAssignmentDraftV1 } from './assignmentCanonical';
import { readCreativeAssignmentProgramV1, updateCreativeAssignmentProgramV1, writeCreativeAssignmentGraphV1 } from './assignmentProgram';
import {
  creativeAssignmentAttemptFixtureV1, creativeAssignmentBriefFixtureV1, creativeAssignmentSourceFixtureV1,
} from './assignmentFixtures';
import type { CreativeAssignmentStageRequestV1 } from './assignmentPorts';
import type { CreativeAssignmentBriefV1, CreativeAssignmentGraphV1 } from './assignmentTypes';
import {
  chooseCreativeAssignmentExplorationDirectionV1, creativeAssignmentFieldChangesV1, interpretCreativeAssignmentLocallyV1, interpretCreativeAssignmentProgramV1,
  isCreativeAssignmentExplorationRequestV1, isCreativeAssignmentInspectionQuestionV1,
  type CreativeAssignmentConversationV1,
} from './intentCompiler';
import { CREATIVE_ASSIGNMENT_REPLY_COPY_V1, describeCreativeAssignmentHintV1, describeCreativeAssignmentInspectionV1 } from './replyLine';

const EMPTY: CreativeAssignmentGraphV1 = {
  version: 'creative-assignment-graph-v1',
  sourceDigest: 'a'.repeat(64),
  operations: [],
  regions: [],
  protection: null,
};

type Input = CreativeAssignmentStageRequestV1 & { text: string; conversation?: CreativeAssignmentConversationV1 | null; markRemovalReady?: boolean };

function request(
  text: string,
  graph: CreativeAssignmentGraphV1 = EMPTY,
  brief?: CreativeAssignmentBriefV1,
  revision = 1,
  conversation?: CreativeAssignmentConversationV1 | null,
): Input {
  return {
    attempt: { ...creativeAssignmentAttemptFixtureV1(), intentRevision: revision },
    brief: brief ? { ...brief, intentRevision: revision } : { ...creativeAssignmentBriefFixtureV1(), originalText: text, clauses: [], intentRevision: revision },
    graph,
    currentDraft: null,
    scope: { kind: 'whole-photo' },
    text,
    ...(conversation === undefined ? {} : { conversation }),
  };
}

function interpret(input: Input) {
  const result = interpretCreativeAssignmentLocallyV1(input);
  if (result.code !== 'interpreted') throw new Error(`${input.text}: ${result.reason}`);
  return result;
}

it('steers an admitted layer program by its existing layer and preserves the receipt shape', async () => {
  const baseline = readCreativeAssignmentProgramV1(EMPTY)!;
  const first = interpretCreativeAssignmentProgramV1({ ...request('make it warmer'), program: baseline, conversation: null });
  expect(first.code).toBe('interpreted');
  if (first.code !== 'interpreted') return;
  const change = { before: baseline, after: first.program };
  const more = interpretCreativeAssignmentProgramV1({
    ...request('a bit more', EMPTY, first.brief, 2), program: first.program,
    conversation: { lastChange: { ...change, wordings: ['make it warmer'] }, lastStep: change },
  });
  expect(more.code).toBe('interpreted');
  if (more.code !== 'interpreted') return;
  const temperature = more.program.pre.find(layer => layer.operation.kind === 'temperature')!;
  expect(temperature).toMatchObject({ kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'color-temperature' } });
  expect(temperature.id).toBe(first.program.pre.find(layer => layer.operation.kind === 'temperature')?.id);
  expect(creativeAssignmentFieldChangesV1(first.program, more.program)).toEqual([expect.objectContaining({ kind: 'temperature' })]);
  const graph = writeCreativeAssignmentGraphV1(more.program);
  expect(graph).not.toHaveProperty('pre');
  const draft = await createCreativeAssignmentDraftV1({ assignmentId: 'assignment', branchId: 'draft', parentBranchId: null, intentRevision: 2, graph });
  expect(draft).not.toBeNull();
  expect(readCreativeAssignmentProgramV1(draft!.graph)).toBe(more.program);
  const amended = updateCreativeAssignmentProgramV1(more.program, more.program.pre.map(layer => layer.operation));
  expect(amended?.sourceSha256).toBe(more.program.sourceSha256);
  expect(amended?.intent).toEqual(more.program.intent);
  expect(amended?.steerEpoch).toBe(2);
  expect(updateCreativeAssignmentProgramV1(more.program, [])?.intent).toEqual([]);
  const tampered = { ...more.program, pre: [] };
  expect(interpretCreativeAssignmentProgramV1({ ...request('a bit more'), program: tampered, conversation: null }))
    .toEqual({ code: 'refused', reason: 'invalid-input' });
});

it('keeps a sized square crop when the requested widening leaves its dimensions unchanged', () => {
  const first = after('Crop square at 1200 px');
  const result = interpret(request('wider crop', first.graph, first.result.brief, 2, first.conversation));
  expect(result.graph.operations.find(operation => operation.kind === 'crop')).toEqual(first.graph.operations.find(operation => operation.kind === 'crop'));
});

function after(text: string, base: CreativeAssignmentGraphV1 = EMPTY) {
  const result = interpret(request(text, base));
  const change = { before: base, after: result.graph };
  const conversation: CreativeAssignmentConversationV1 = {
    lastChange: { ...change, wordings: [...new Set(result.brief.clauses.map(clause => clause.wording))] },
    lastStep: change,
    firstStep: change,
    baselineGraph: base,
  };
  return { result, conversation, graph: result.graph };
}

const temperature = (graph: CreativeAssignmentGraphV1) => {
  const op = graph.operations.find(item => item.kind === 'temperature');
  return op?.kind === 'temperature' ? op.temperaturePermille : 0;
};

describe('follow-up phrasing families in intentCompiler', () => {
  it('requires a local repair before drafting mark removal and restores the first amount on Undo', () => {
    const base = request('remove the logo');
    expect(interpret(base).graph.operations).toHaveLength(0);
    const first = interpret({ ...base, markRemovalReady: true });
    const mark = first.graph.operations[0]!;
    expect(mark).toMatchObject({ kind: 'mark-removal', retouchPermille: 800 });
    const firstStep = { before: base.graph, after: first.graph };
    const more = interpret(request('a bit more', first.graph, first.brief, 2, {
      lastChange: { ...firstStep, wordings: [base.text] }, lastStep: firstStep,
    }));
    expect(more.graph.operations).toEqual([{ ...mark, retouchPermille: 1000 }]);
    const step = { before: first.graph, after: more.graph };
    const undone = interpret(request('undo that', more.graph, more.brief, 3, {
      lastChange: { ...firstStep, wordings: [base.text] }, lastStep: step,
    }));
    expect(undone.graph).toEqual(first.graph);
    expect(interpret({ ...base, attempt: { ...base.attempt, origin: 'model' }, markRemovalReady: true }).graph.operations).toHaveLength(0);
  });

  it.each([
    ['a bit less', 400],
    ['more', 720],
    ['much more', 960],
    ['a lot more', 960],
    ['way more', 960],
    ['too much', 320],
    ['way too much', 192],
    ['much less', 192],
    ['half that', 240],
    ['half of that', 240],
    ['cut that in half', 240],
    ['double it', 960],
    ['dial it back', 320],
    ['dial it back a bit', 400],
    ['ease off a bit', 400],
    ['not that much', 320],
    ['not quite that much', 320],
    ['tone it down', 320],
    ['tone this down', 320],
    ['ease off', 320],
    ['ease off it', 320],
    ['less of that', 320],
    ['a bit less of that', 400],
    ['bit much', 320],
    ['a bit much', 320],
    ["it's a bit much", 320],
    ["that's too much", 320],
    ['go further', 720],
    ['go a bit further', 600],
    ['push it', 720],
    ['push that', 720],
    ['push it a bit', 600],
    ['make it way more', 960],
    ['give me a lot more', 960],
    ['push it further', 720],
    ['crank it up', 960],
    ['subtler', 320],
    ['a bit subtler', 400],
  ] as const)('magnitude and proportional family: "%s" steers warmth from 480 to %d', (phrasing, expected) => {
    const first = after('Make it warmer');
    const next = interpret(request(phrasing, first.graph, first.result.brief, 2, first.conversation));
    expect(temperature(next.graph)).toBe(expected);
    expect(next.brief.clauses.every(c => c.support === 'executable')).toBe(true);
  });

  it('property-steering family backs off gentle recipe values without crossing neutral and strips additive tails', () => {
    const vintage = after('Give it a vintage look');
    expect(temperature(vintage.graph)).toBe(250);
    const lessWarm = interpret(request('not so warm', vintage.graph, vintage.result.brief, 2, vintage.conversation));
    expect(temperature(lessWarm.graph)).toBe(125);

    const lifted = interpret(request('lift the shadows too', lessWarm.graph, lessWarm.brief, 3, vintage.conversation));
    expect(lifted.graph.operations.find(op => op.kind === 'shadows-highlights')).toMatchObject({ shadowsPermille: 350 });

    const nearZeroBright: CreativeAssignmentGraphV1 = {
      ...EMPTY,
      operations: [{ instanceId: 'exp-1', scope: { kind: 'whole-photo' }, kind: 'exposure', exposureMilliEv: 4 }],
    };
    const dimmed = interpret(request('not as bright', nearZeroBright));
    expect(dimmed.graph.operations.find(op => op.kind === 'exposure')).toMatchObject({ exposureMilliEv: -116 });
  });

  it('a strength follow-up steers the on-device Film look', () => {
    const film = after('make it look like film');
    const kinds = film.graph.operations.map(op => op.kind);
    expect(kinds).toEqual(expect.arrayContaining(['curves', 'film-grain', 'vignette']));
    const less = interpret(request('a bit less', film.graph, film.result.brief, 2, film.conversation));
    expect(less.graph.operations.map(op => op.kind)).toEqual(kinds);
    expect(less.graph.operations).not.toEqual(film.graph.operations);
  });

  it('repeated reductions stop at the pre-change baseline rather than inverting the direction', () => {
    const first = after('Make it warmer');
    let cur = first.graph;
    for (const step of ['not that much', 'tone it down', 'ease off', 'dial it back', 'too much']) {
      cur = interpret(request(step, cur, first.result.brief, 2, first.conversation)).graph;
    }
    expect(temperature(cur)).toBe(0);
  });

  it('compositional continuation family preserves the active draft without leaving unserved anaphoric clauses', () => {
    const contrast = after('Increase contrast');
    const bw = interpret(request('the same but black and white', contrast.graph, contrast.result.brief, 2, contrast.conversation));
    expect(bw.brief.clauses.every(c => c.support === 'executable')).toBe(true);
    expect(bw.graph.operations.find(op => op.kind === 'brightness-contrast')).toMatchObject({ contrastPermille: 150 });
    expect(bw.graph.operations.find(op => op.kind === 'vibrance')).toMatchObject({ saturationPermille: -1000 });

    const grained = interpret(request('keep that and add grain', bw.graph, bw.brief, 3, contrast.conversation));
    expect(grained.brief.clauses.every(c => c.support === 'executable')).toBe(true);
    expect(grained.graph.operations.find(op => op.kind === 'film-grain')).toMatchObject({ grainPermille: 200 });

    const sepia = after('Sepia');
    const monoFromSepia = interpret(request('the same but black and white', sepia.graph, sepia.result.brief, 2, sepia.conversation));
    expect(monoFromSepia.graph.operations.find(op => op.kind === 'sepia')).toBeUndefined();
    expect(monoFromSepia.graph.operations.find(op => op.kind === 'vibrance')).toMatchObject({ saturationPermille: -1000 });

    const withGrain = interpret(request('like this but with grain', contrast.graph, contrast.result.brief, 2, contrast.conversation));
    expect(withGrain.brief.clauses.every(c => c.support === 'executable')).toBe(true);
    expect(withGrain.graph.operations.find(op => op.kind === 'film-grain')).toMatchObject({ grainPermille: 200 });

    const fromEmpty = interpret(request('the same but black and white'));
    expect(fromEmpty.brief.clauses.every(c => c.support === 'executable')).toBe(true);
    expect(fromEmpty.graph.operations.find(op => op.kind === 'vibrance')).toMatchObject({ saturationPermille: -1000 });
  });

  it('stepping family returns to the previous step, the first draft, or the original photo', () => {
    const s1 = after('Make it warmer');
    const s2 = interpret(request('More contrast', s1.graph, s1.result.brief, 2, s1.conversation));
    const s3 = interpret(request('Add a vignette', s2.graph, s2.brief, 3, {
      ...s1.conversation,
      lastChange: { before: s1.graph, after: s2.graph, wordings: ['More contrast'] },
      lastStep: { before: s1.graph, after: s2.graph },
    }));
    const conv3: CreativeAssignmentConversationV1 = {
      lastChange: { before: s2.graph, after: s3.graph, wordings: ['Add a vignette'] },
      lastStep: { before: s2.graph, after: s3.graph },
      firstStep: { before: EMPTY, after: s1.graph },
      baselineGraph: EMPTY,
    };
    const backOne = interpret(request('take that back', s3.graph, s3.brief, 4, conv3));
    expect(backOne.graph.operations.find(o => o.kind === 'vignette')).toMatchObject({ vignettePermille: 0 });
    expect(backOne.graph.operations.find(o => o.kind === 'brightness-contrast')).toMatchObject({ contrastPermille: 150 });

    const backFirst = interpret(request('go back to the first one', s3.graph, s3.brief, 4, conv3));
    expect(backFirst.graph.operations.map(o => o.kind)).toEqual(['temperature']);
    expect(temperature(backFirst.graph)).toBe(480);

    const reset = interpret(request('start over', s3.graph, s3.brief, 4, conv3));
    expect(reset.graph.operations).toEqual([]);
  });

  it('sequentially pops the prior step before compiling a replacement clause in "undo that and try warmer"', () => {
    const s1 = after('brighten it');
    const s2 = interpret(request('a bit less', s1.graph, s1.result.brief, 2, s1.conversation));
    const convAfterLess: CreativeAssignmentConversationV1 = {
      lastChange: s1.conversation.lastChange,
      lastStep: { before: s1.graph, after: s2.graph },
      firstStep: s1.conversation.firstStep,
      baselineGraph: EMPTY,
    };
    const replaced = interpret(request('undo that and try warmer', s2.graph, s2.brief, 3, convAfterLess));
    expect(replaced.brief.clauses.every(c => c.support === 'executable')).toBe(true);
    expect(replaced.graph.operations.find(o => o.kind === 'exposure')).toMatchObject({ exposureMilliEv: 350 });
    expect(temperature(replaced.graph)).toBe(480);

    // Same-slot replacement after an unkept warmth step never triggers a direction conflict.
    const warm1 = after('Make it warmer');
    const swapped = interpret(request('undo that and try a bit warmer', warm1.graph, warm1.result.brief, 2, warm1.conversation));
    expect(swapped.brief.clauses.every(c => c.support === 'executable')).toBe(true);
    expect(temperature(swapped.graph)).toBe(160);

    const cooled = interpret(request('undo that and try cooler', warm1.graph, warm1.result.brief, 2, warm1.conversation));
    expect(cooled.brief.clauses.every(c => c.support === 'executable')).toBe(true);
    expect(temperature(cooled.graph)).toBe(-480);

    // Undoing a single prior step and switching to a different adjustment drops the undone operation cleanly.
    const switched = interpret(request('undo that and try warmer', s1.graph, s1.result.brief, 2, s1.conversation));
    expect(switched.brief.clauses.every(c => c.support === 'executable')).toBe(true);
    expect(switched.graph.operations.find(o => o.kind === 'exposure')).toBeUndefined();
    expect(temperature(switched.graph)).toBe(480);
  });

  it('exploration family selects distinct creative directions on consecutive requests', () => {
    expect(isCreativeAssignmentExplorationRequestV1('try something else')).toBe(true);
    expect(isCreativeAssignmentExplorationRequestV1('something different')).toBe(true);
    expect(isCreativeAssignmentExplorationRequestV1('another direction')).toBe(true);
    expect(isCreativeAssignmentExplorationRequestV1('show me a different look')).toBe(true);

    const warm = after('Make it warmer');
    const dir1 = chooseCreativeAssignmentExplorationDirectionV1(warm.graph, []);
    const alt1 = interpret(request('try something else', warm.graph, warm.result.brief, 2, warm.conversation));
    const dir2 = chooseCreativeAssignmentExplorationDirectionV1(alt1.graph, [dir1]);
    expect(dir1).not.toBe(dir2);
    expect(alt1.graph.operations.length).toBeGreaterThan(0);
    expect(temperature(alt1.graph)).not.toBe(480);
  });

  it('inspection and nearest-capability hints give one-line plain answers', () => {
    expect(isCreativeAssignmentInspectionQuestionV1('what did you change?')).toBe(true);
    expect(isCreativeAssignmentInspectionQuestionV1('what have you done so far?')).toBe(true);
    expect(describeCreativeAssignmentInspectionV1(EMPTY, EMPTY).text).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.inspectedNone);

    const warm = after('Make it warmer');
    const summary = describeCreativeAssignmentInspectionV1(EMPTY, warm.graph);
    expect(summary).toMatchObject({ kind: 'hint', reason: 'already-there' });
    expect(summary.text).toContain('warmer (+48 %)');

    expect(describeCreativeAssignmentHintV1({
      unserved: [{ wording: 'crop to square', support: 'guided' }],
      conversation: warm.conversation,
    })).toEqual({ kind: 'hint', reason: 'not-understood', text: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nearestCrop });

    expect(describeCreativeAssignmentHintV1({
      unserved: [{ wording: 'erase the wire', support: 'guided' }],
      conversation: warm.conversation,
    })).toEqual({ kind: 'hint', reason: 'not-understood', text: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nearestRetouch });
  });

  it('coordinator runs a multi-step conversation with exploration, inspection, first-draft recall, and Keep intact', async () => {
    const source = creativeAssignmentSourceFixtureV1();
    const baseGraph: CreativeAssignmentGraphV1 = { ...EMPTY, sourceDigest: source.sourceDigest };
    let seq = 0;
    const prepared = (req: CreativeAssignmentStageRequestV1 & { draft: NonNullable<CreativeAssignmentStageRequestV1['currentDraft']> }) => {
      const frame = {
        frameId: `frame-${req.attempt.attemptId}`,
        branchId: req.draft.branchId,
        graphDigest: req.draft.graphDigest,
        attempt: req.attempt,
        renderGeneration: req.attempt.source.rendererGeneration,
        quality: 'exact' as const,
      };
      const evidence = {
        evidenceId: `proof-${req.attempt.attemptId}`,
        binding: {
          attempt: req.attempt,
          branchId: frame.branchId,
          graphDigest: frame.graphDigest,
          frameId: frame.frameId,
          renderGeneration: frame.renderGeneration,
          quality: 'exact' as const,
          contextManifestDigest: null,
        },
        clauseIds: [],
        channel: 'mechanical' as const,
        kind: 'whole-photo-exact' as const,
        status: 'proven' as const,
        proofDigest: 'd'.repeat(64),
        reason: null,
      };
      return { code: 'draft-ready' as const, draft: req.draft, frame, evidence: [evidence] };
    };
    const coordinator = createCreativeAssignmentCoordinatorV1({
      sessionId: 'session-1',
      assignmentId: 'assignment-1',
      source,
      graph: baseGraph,
      coverage: {
        getSnapshot: () => ({
          allowanceId: null, status: 'none', requestsSpent: 0, requestsLimit: 0,
          modelAttemptsSpent: 0, modelAttemptsLimit: 0, automaticRevisionsSpent: 0,
          automaticRevisionsLimit: 0, activeMillisecondsSpent: 0, activeMillisecondsLimit: 0, expiresAt: null,
        }),
        admit: () => ({ code: 'admitted' }),
        revoke: () => undefined,
        continue: () => ({ code: 'covered' }),
      },
      stages: {
        observe: async req => ({ code: 'observed', source: req.attempt.source }),
        interpret: async req => interpretCreativeAssignmentLocallyV1(req),
        propose: async req => {
          const draft = await createCreativeAssignmentDraftV1({
            assignmentId: req.attempt.assignmentId,
            branchId: `branch-${++seq}`,
            parentBranchId: req.attempt.parentBranchId,
            intentRevision: req.attempt.intentRevision,
            graph: req.graph,
          });
          return draft ? { code: 'proposed', drafts: [draft] } : { code: 'refused', reason: 'invalid-input' };
        },
        render: async req => prepared(req),
        showRetained: async req => prepared(req),
        evaluate: async req => ({
          code: 'evaluated',
          evaluation: {
            disposition: req.currentDraft?.graphDigest === req.draft.graphDigest ? 'no-change' : 'present',
            branchId: req.draft.branchId,
            clauseIds: [],
            evidence: req.evidence,
          },
        }),
        release: () => undefined,
        dismissPreview: () => undefined,
      },
    });
    const settle = (afterRevision: number) => {
      const done = () => {
        const v = coordinator.client.getView();
        return v.execution === 'idle' && v.successor === null && v.viewRevision > afterRevision;
      };
      if (done()) return Promise.resolve();
      return new Promise<void>(resolve => {
        const unsub = coordinator.client.subscribe(() => {
          if (done()) { unsub(); resolve(); }
        });
      });
    };

    const say = async (text: string) => {
      const view = coordinator.client.getView();
      expect(coordinator.client.dispatch({ type: 'submit', text, context: view.inputContext })).toMatchObject({ code: 'accepted' });
      await settle(view.viewRevision);
    };

    await say('not that much');
    expect(coordinator.client.getView().reply?.text).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.noLastChange);
    expect(coordinator.client.getView().brief).toBeNull();

    await say('Make it warmer');
    expect(coordinator.client.getView().brief?.clauses.some(clause => clause.wording === 'not that much')).toBe(false);
    const beforeSteering = temperature(coordinator.client.getView().currentDraft!.graph);
    await say('warmer');
    const warmer = temperature(coordinator.client.getView().currentDraft!.graph);
    expect(warmer).toBeGreaterThan(beforeSteering);
    await say('too far, back off slightly');
    const backedOff = temperature(coordinator.client.getView().currentDraft!.graph);
    expect(backedOff).toBeGreaterThan(beforeSteering);
    expect(backedOff).toBeLessThan(warmer);
    await say('warmer');
    const warmerAgain = temperature(coordinator.client.getView().currentDraft!.graph);
    expect(warmerAgain).toBeGreaterThan(backedOff);
    expect(warmerAgain).toBeLessThan(warmer);
    for (let n = 0; n < 3; n++) await say('undo that');
    expect(temperature(coordinator.client.getView().currentDraft!.graph)).toBe(beforeSteering);
    await say('More contrast');
    const curView = coordinator.client.getView();
    coordinator.host.notify({
      type: 'publication-review-prepared',
      review: {
        reviewId: 'review-followup',
        branchId: curView.currentDraft!.branchId,
        graphDigest: curView.currentDraft!.graphDigest,
        source: curView.source!,
        finalFrameId: curView.displayedFrame!.frameId,
        proofDigests: ['d'.repeat(64)],
        destination: 'active-document',
        count: 1,
      },
    });
    expect(coordinator.client.getView().actions.keep.enabled).toBe(true);

    await say('what did you change?');
    expect(coordinator.client.getView().reply?.text).toContain('Changed so far:');
    expect(coordinator.client.getView().reply?.text).toContain('warmer (+48 %)');
    expect(coordinator.client.getView().reply?.text).toContain('more contrast (+15 %)');
    expect(coordinator.client.getView().actions.keep.enabled).toBe(true);

    await say('try something else');
    expect(coordinator.client.getView().reply?.kind).toBe('draft');
    expect(temperature(coordinator.client.getView().currentDraft!.graph)).not.toBe(480);

    await say('go back to the first one');
    expect(temperature(coordinator.client.getView().currentDraft!.graph)).toBe(480);
    expect(coordinator.client.getView().currentDraft!.graph.operations.map(o => o.kind)).toEqual(['temperature']);
  });
});

it('moves only the selected scalar for intensity, lightness and shadow softness', () => {
  const warmth = after('Make it warmer');
  const half = interpret(request('less intense', warmth.graph, warmth.result.brief, 2, { ...warmth.conversation, steeringTrail: [] }));
  expect(temperature(half.graph)).toBeGreaterThan(0);
  expect(temperature(half.graph)).toBeLessThan(temperature(warmth.graph));

  const exposure = after('Make it brighter');
  const darker = interpret(request('darker', exposure.graph, exposure.result.brief, 2, { ...exposure.conversation, steeringTrail: [] }));
  expect(creativeAssignmentFieldChangesV1(exposure.graph, darker.graph)).toEqual([
    expect.objectContaining({ kind: 'exposure', field: 'exposureMilliEv', to: expect.any(Number) }),
  ]);
  const lightness = creativeAssignmentFieldChangesV1(exposure.graph, darker.graph)[0]!;
  expect(lightness.to).toBeLessThan(lightness.from);

  const shadow = after('ground the locker with a shadow');
  const softened = interpret(request('softer shadow', shadow.graph, shadow.result.brief, 2, { ...shadow.conversation, steeringTrail: [] }));
  expect(softened.graph.operations).toEqual([expect.objectContaining({ kind: 'floor-shadow', strengthPermille: 500, softnessPermille: 1601 })]);
  const step = { text: 'softer shadow', before: shadow.graph, after: softened.graph };
  const reverse = (text: string) => interpret(request(text, softened.graph, softened.brief, 3, {
    ...shadow.conversation, lastStep: { before: step.before, after: step.after }, steeringTrail: [step],
  }));
  expect(reverse('too far, back off').graph.operations).toEqual([expect.objectContaining({ kind: 'floor-shadow', strengthPermille: 500, softnessPermille: 1301 })]);
  expect(reverse('too far, back off slightly').graph.operations).toEqual([expect.objectContaining({ kind: 'floor-shadow', strengthPermille: 500, softnessPermille: 1451 })]);
});

describe('"too far, back off" after the person moved the draft by hand', () => {
  const warmthGraph = (temperaturePermille: number, extra: CreativeAssignmentGraphV1['operations'] = []): CreativeAssignmentGraphV1 => ({
    ...EMPTY, operations: [...extra, { kind: 'temperature', instanceId: 'warmth', scope: { kind: 'whole-photo' }, temperaturePermille, tintPermille: 0 }],
  });
  const opening = { text: 'make it warmer', before: EMPTY, after: warmthGraph(120) };
  const conversationOf = (trail: readonly (typeof opening)[]): CreativeAssignmentConversationV1 => ({
    lastChange: { before: opening.before, after: opening.after, wordings: [opening.text] },
    lastStep: { before: (trail.at(-1) ?? opening).before, after: (trail.at(-1) ?? opening).after },
    steeringTrail: trail,
  });
  const say = (text: string, graph: CreativeAssignmentGraphV1, trail: readonly (typeof opening)[]) =>
    interpretCreativeAssignmentLocallyV1(request(text, graph, undefined, 2, conversationOf(trail)));
  const warmthAfter = (result: ReturnType<typeof say>) => result.code === 'interpreted' ? temperature(result.graph) : null;
  const clarifies = (result: ReturnType<typeof say>) => result.code === 'interpreted'
    && result.brief.clauses.some(clause => clause.support === 'needs-clarification')
    && result.brief.clauses.every(clause => clause.operation === null);

  it('backs off an untouched draft exactly as before', () => {
    expect(warmthAfter(say('too far, back off', warmthGraph(120), [opening]))).toBe(60);
  });

  it('backs off part of the person\'s own change, exactly as if Ask had made it', () => {
    const backedOff = warmthAfter(say('too far, back off', warmthGraph(200), [opening]));
    expect(backedOff).toBeGreaterThan(120);
    expect(backedOff).toBeLessThan(200);
    const askMadeIt = { text: 'warmer', before: warmthGraph(120), after: warmthGraph(200) };
    expect(backedOff).toBe(warmthAfter(say('too far, back off', warmthGraph(200), [opening, askMadeIt])));
  });

  it('backs off less when asked to back off slightly', () => {
    const plain = warmthAfter(say('too far, back off', warmthGraph(200), [opening]))!;
    const slight = warmthAfter(say('too far, back off slightly', warmthGraph(200), [opening]))!;
    expect(slight).toBeGreaterThan(plain);
    expect(slight).toBeLessThan(200);
  });

  it('asks rather than invents a step when there is no trail under the person\'s change', () => {
    expect(clarifies(say('too far, back off', warmthGraph(200), []))).toBe(true);
  });

  it('asks rather than invents a step when the person changed a different operation than the trail', () => {
    const exposureByHand = warmthGraph(120, after('Make it brighter').graph.operations);
    expect(exposureByHand.operations.map(operation => operation.kind)).toEqual(['exposure', 'temperature']);
    expect(clarifies(say('too far, back off', exposureByHand, [opening]))).toBe(true);
  });
});
