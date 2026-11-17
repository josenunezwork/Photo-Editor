import { issueSubjectBackgroundCapabilityV1 } from './regions/subjectBackgroundCapability';
import { describe, expect, it } from 'vitest';
import { OP_PRESETS } from '@/engine/ops/presets';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentBriefFixtureV1, creativeAssignmentRegionFixtureV1, creativeAssignmentViewFixtureV1 } from './assignmentFixtures';
import { parseCreativeAssignmentInputV1 } from './assignmentValidation';
import type { CreativeAssignmentStageRequestV1 } from './assignmentPorts';
import type { CreativeAssignmentBriefV1, CreativeAssignmentGraphV1, CreativeAssignmentScopeV1 } from './assignmentTypes';
import {
  CREATIVE_ASSIGNMENT_STEPS_V1, creativeAssignmentFollowUpV1, interpretCreativeAssignmentLocallyV1, scaleCreativeAssignmentChangeV1,
  type CreativeAssignmentConversationV1,
} from './intentCompiler';
import { creativeAssignmentLookV1 } from './treatmentMapping';

const EMPTY: CreativeAssignmentGraphV1 = { version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), operations: [], regions: [], protection: null };
type Input = CreativeAssignmentStageRequestV1 & { text: string; conversation?: CreativeAssignmentConversationV1 | null };
function request(text: string, graph: CreativeAssignmentGraphV1 = EMPTY, brief?: CreativeAssignmentBriefV1, revision = 1, conversation?: CreativeAssignmentConversationV1 | null): Input {
  return { attempt: { ...creativeAssignmentAttemptFixtureV1(), intentRevision: revision },
    brief: brief ? { ...brief, intentRevision: revision } : { ...creativeAssignmentBriefFixtureV1(), originalText: text, clauses: [], intentRevision: revision },
    graph, currentDraft: null, scope: { kind: 'whole-photo' }, text, ...conversation === undefined ? {} : { conversation } };
}
function interpret(input: Input) {
  const result = interpretCreativeAssignmentLocallyV1(input);
  if (result.code !== 'interpreted') throw new Error(`${input.text}: ${result.reason}`);
  return result;
}
/** The operations a phrase produces from an empty graph, without ids or scopes. */
function ops(text: string, graph: CreativeAssignmentGraphV1 = EMPTY, conversation?: CreativeAssignmentConversationV1 | null) {
  return interpret(request(text, graph, undefined, 1, conversation)).graph.operations.map(({ instanceId: _id, scope: _scope, ...value }) => value);
}
function supports(text: string, conversation?: CreativeAssignmentConversationV1 | null, graph: CreativeAssignmentGraphV1 = EMPTY) {
  return interpret(request(text, graph, undefined, 1, conversation)).brief.clauses.map(clause => clause.support);
}
/** What the coordinator records after a request settles: the change it made, and that it is still unkept. */
function after(text: string, base: CreativeAssignmentGraphV1 = EMPTY, kept = false) {
  const result = interpret(request(text, base));
  const change = { before: base, after: result.graph };
  const conversation: CreativeAssignmentConversationV1 = { lastChange: { ...change, wordings: [...new Set(result.brief.clauses.map(clause => clause.wording))] },
    lastStep: kept ? null : change };
  return { result, conversation, graph: result.graph };
}
const temperature = (graph: CreativeAssignmentGraphV1, scope: CreativeAssignmentScopeV1 = { kind: 'whole-photo' }) => {
  const operation = graph.operations.find(item => item.kind === 'temperature' && item.scope.kind === scope.kind);
  return operation?.kind === 'temperature' ? operation.temperaturePermille : undefined;
};

describe('MAGIC1 L3: visible defaults for each starting point', () => {
  it.each([
    ['Make it warmer', [{ kind: 'temperature', temperaturePermille: 480, tintPermille: 0 }]],
    ['Brighter', [{ kind: 'exposure', exposureMilliEv: 350 }]],
    ['More contrast', [{ kind: 'brightness-contrast', brightnessPermille: 0, contrastPermille: 150 }]],
    ['More Vivid', [{ kind: 'vibrance', vibrancePermille: 300, saturationPermille: 120 }]],
    ['Sharper', [{ kind: 'sharpen', stdDevMilliPixels: 1500, scalePermille: 900, thresholdPermille: 0 }]],
    // Both directions at the default step.
    ['Make it cooler', [{ kind: 'temperature', temperaturePermille: -480, tintPermille: 0 }]],
    ['Darker', [{ kind: 'exposure', exposureMilliEv: -350 }]],
    ['Reduce contrast', [{ kind: 'brightness-contrast', brightnessPermille: 0, contrastPermille: -150 }]],
    // "A bit", "slightly" and "less" keep the small step, about a third.
    ['Make it a bit warmer', [{ kind: 'temperature', temperaturePermille: 160, tintPermille: 0 }]],
    ['Slightly brighter', [{ kind: 'exposure', exposureMilliEv: 120 }]],
    ['A bit more contrast', [{ kind: 'brightness-contrast', brightnessPermille: 0, contrastPermille: 50 }]],
    ['A little more vivid', [{ kind: 'vibrance', vibrancePermille: 100, saturationPermille: 40 }]],
    ['Slightly sharper', [{ kind: 'sharpen', stdDevMilliPixels: 1500, scalePermille: 300, thresholdPermille: 0 }]],
    ['Less contrast', [{ kind: 'brightness-contrast', brightnessPermille: 0, contrastPermille: -50 }]],
  ] as const)('%s', (text, expected) => {
    expect(ops(text)).toEqual(expected);
  });
  it('keeps every small step about a third of its default step', () => {
    // An absolute spec ("black and white") sets a value; it has no step to take a third of.
    for (const spec of Object.values(CREATIVE_ASSIGNMENT_STEPS_V1).filter(item => !('absolute' in item))) {
      for (const [, , step, small] of spec.steps) {
        expect(Math.abs(small / step)).toBeGreaterThan(0.25);
        expect(Math.abs(small / step)).toBeLessThan(0.4);
      }
    }
  });
  it('holds a repeated step at the native limit instead of refusing it, but never clamps a number the person wrote', () => {
    const first = interpret(request('Make it warmer'));
    const second = interpret(request('warmer again', first.graph, first.brief, 2));
    expect(temperature(second.graph)).toBe(960);
    // ADR 0099: the native limit (temperature −1…1), not CP2's 600 ‰.
    expect(temperature(interpret(request('warmer again', second.graph, second.brief, 3)).graph)).toBe(1000);
    expect(ops('Set temperature to 70%')).toEqual([{ kind: 'temperature', temperaturePermille: 700, tintPermille: 0 }]);
    expect(supports('Set temperature to 110%')).toEqual(['needs-clarification']);
  });
});

describe('MAGIC1 L4: more ways to say it, from one table', () => {
  it.each([
    ['Brighten the shadows', [{ kind: 'shadows-highlights', shadowsPermille: 350, highlightsPermille: 0 }]],
    ['Add some warmth', [{ kind: 'temperature', temperaturePermille: 480, tintPermille: 0 }]],
    ['cool it down', [{ kind: 'temperature', temperaturePermille: -480, tintPermille: 0 }]],
    ['warm it up', [{ kind: 'temperature', temperaturePermille: 480, tintPermille: 0 }]],
    ['brighten it up', [{ kind: 'exposure', exposureMilliEv: 350 }]],
    ['increase exposure', [{ kind: 'exposure', exposureMilliEv: 350 }]],
    ['turn the contrast down', [{ kind: 'brightness-contrast', brightnessPermille: 0, contrastPermille: -150 }]],
    ['crisper', [{ kind: 'sharpen', stdDevMilliPixels: 1500, scalePermille: 900, thresholdPermille: 0 }]],
    ['It is too dark', [{ kind: 'exposure', exposureMilliEv: 350 }]],
    ['not so warm', [{ kind: 'temperature', temperaturePermille: -160, tintPermille: 0 }]],
    ['punchier', [{ kind: 'brightness-contrast', brightnessPermille: 0, contrastPermille: 120 }, { kind: 'vibrance', vibrancePermille: 250, saturationPermille: 0 }]],
    ['more pop', [{ kind: 'brightness-contrast', brightnessPermille: 0, contrastPermille: 120 }, { kind: 'vibrance', vibrancePermille: 250, saturationPermille: 0 }]],
    ['Make it pop', [{ kind: 'brightness-contrast', brightnessPermille: 0, contrastPermille: 120 }, { kind: 'vibrance', vibrancePermille: 250, saturationPermille: 0 }]],
    ['softer', [{ kind: 'brightness-contrast', brightnessPermille: 0, contrastPermille: -80 }, { kind: 'clarity', amountPermille: -200, radiusPixels: 8 }]],
    ['Make it moody', [
      { kind: 'curves', blackPermille: 16, toePermille: -68, midPermille: -106, shoulderPermille: -98, whitePermille: -82 },
      { kind: 'vibrance', vibrancePermille: 70, saturationPermille: -195 },
      { kind: 'vignette', vignettePermille: -200 },
    ]],
    ['Give it a vintage look', [{ kind: 'brightness-contrast', brightnessPermille: 40, contrastPermille: -120 },
      { kind: 'temperature', temperaturePermille: 250, tintPermille: 0 }, { kind: 'vibrance', vibrancePermille: 0, saturationPermille: -150 }]],
    ['Make it cinematic', [
      { kind: 'curves', blackPermille: 24, toePermille: -96, midPermille: -34, shoulderPermille: 28, whitePermille: -72 },
      { kind: 'temperature', temperaturePermille: -85, tintPermille: 0 },
      { kind: 'vibrance', vibrancePermille: 85, saturationPermille: -175 },
      // Cinematic carries a vignette; with no measured subject it stays centred, so no placement fields.
      { kind: 'vignette', vignettePermille: -280 },
      { kind: 'split-tone', splitTonePermille: 350 },
    ]],
    ['a little less moody', [
      { kind: 'curves', blackPermille: -6, toePermille: 24, midPermille: 35, shoulderPermille: 32, whitePermille: 28 },
      { kind: 'vibrance', vibrancePermille: -25, saturationPermille: 65 },
      { kind: 'vignette', vignettePermille: 65 },
    ]],
  ] as const)('resolves %s', (text, expected) => {
    expect(ops(text)).toEqual(expected);
    expect(supports(text).every(support => support === 'executable')).toBe(true);
  });
  it('applies a shipped look the native graph can express, as the values the Looks list applies', () => {
    const matte = [{ kind: 'brightness-contrast', brightnessPermille: 50, contrastPermille: -120 },
      { kind: 'temperature', temperaturePermille: 100, tintPermille: 50 }, { kind: 'vibrance', vibrancePermille: 0, saturationPermille: -180 }];
    for (const text of ['faded', 'Make it faded', 'Matte Fade', 'Give it the matte fade look']) expect(ops(text), text).toEqual(matte);
    // A look sets its values; it does not add to what is there.
    const warm = interpret(request('Make it warmer'));
    expect(temperature(interpret(request('Matte Fade', warm.graph, warm.brief, 2)).graph)).toBe(100);
  });
  it('projects only the looks whose every node is one of the seven operations inside its admitted range', () => {
    const projectable = OP_PRESETS.filter(preset => creativeAssignmentLookV1(preset.label)?.operations).map(preset => preset.id);
    // ADR 0099: on the native ranges Bleach Bypass (saturation −55 %) and Clarity Pop (clarity 60 %) fit too.
    expect(projectable).toEqual(['vivid', 'matte-fade', 'bleach-bypass', 'clarity-pop']);
    expect(creativeAssignmentLookV1('Lomo')).toMatchObject({ id: 'lomo', label: 'Lomo', operations: null });
    expect(creativeAssignmentLookV1('B&W Film')).toMatchObject({ id: 'bw-film', operations: null });
    expect(creativeAssignmentLookV1('not a look')).toBeNull();
  });
  it.each([
    // Named looks the seven operations cannot express are refused, never approximated.
    ['Make it lomo', 'unsupported'], ['Cool Cinematic', 'unsupported'],
    // A different look than the recipe, not the recipe with a word left over.
    ['Give it a vintage film look', 'unsupported'], ['Give it a moody atmosphere', 'unsupported'],
    ['Do not make it warmer', 'needs-clarification'],
    ['Make it warmer or cooler', 'needs-clarification'], ['Make it faded lomo', 'needs-clarification'], ['A bit more Matte Fade', 'needs-clarification'],
    ['Set temperature to 40 px', 'needs-clarification'], ['Make it pop by 20%', 'needs-clarification'],
  ] as const)('keeps a near miss unserved: %s', (text, support) => {
    const result = interpret(request(text));
    expect(result.graph.operations).toEqual([]);
    expect(result.brief.clauses.map(clause => clause.support)).toEqual([support]);
    // The clause keeps the person's own words, even across a held "and".
    expect(result.brief.clauses[0]!.wording).toBe(text);
  });
  it('treats every operation of a recipe as its own clause and counts them against the submission budget', () => {
    expect(interpret(request('make it pop')).brief.clauses.map(clause => clause.wording)).toEqual(['make it pop', 'make it pop']);
    const threeRecipes = interpret(request('make it moody, vintage and cinematic'));
    expect(threeRecipes.clauseBudgetExceeded).toBe(true);
    expect(threeRecipes.appliedWordings).toEqual(['make it moody', 'vintage']);
    expect(threeRecipes.overflowWordings).toEqual(['cinematic']);
  });
});

describe('MAGIC1 L1: follow-ups resolve to the last change (CP1 § 5)', () => {
  const warmer = () => after('Make it warmer');
  it.each([
    ['a bit less', 400], ['less', 320], ['too much', 320], ['not so much', 320], ['tone it down', 320], ['same but less', 320],
    ['more', 720], ['more please', 720], ['a little more', 600], ['even warmer', 960], ['warmer again', 960],
    ['less warm', 320], ['a bit less warm', 320], ['not so warm', 320], ['slightly less warmth', 320],
    ['half as much', 240], ['twice as much', 960], ['undo that', 0], ['go back', 0], ['undo', 0],
  ] as const)('after "Make it warmer", "%s" sets warmth to %d', (text, value) => {
    const { graph, conversation, result } = warmer();
    const next = interpret(request(text, graph, result.brief, 2, conversation));
    expect(temperature(next.graph)).toBe(value);
    expect(next.brief.clauses.filter(clause => clause.wording === text).map(clause => clause.support)).toEqual(['executable']);
  });
  it('scales by a fraction of the named change, so "more" after "a bit less" is more warmth again', () => {
    const { graph, conversation } = after('Make it a bit warmer');
    expect(temperature(interpret(request('more', graph, undefined, 2, conversation)).graph)).toBe(240);
    expect(temperature(interpret(request('a little more', graph, undefined, 2, conversation)).graph)).toBe(200);
    expect(temperature(interpret(request('less', graph, undefined, 2, conversation)).graph)).toBe(107);
    expect(temperature(interpret(request('a bit less', graph, undefined, 2, conversation)).graph)).toBe(133);
    // The coordinator records "a bit less" as a step whose named change is still "a bit warmer".
    const lessened = interpret(request('a bit less', graph, undefined, 2, conversation));
    const chained: CreativeAssignmentConversationV1 = { lastChange: conversation.lastChange, lastStep: { before: graph, after: lessened.graph } };
    expect(temperature(interpret(request('more', lessened.graph, undefined, 3, chained)).graph)).toBe(213);
    expect(temperature(interpret(request('undo that', lessened.graph, undefined, 3, chained)).graph)).toBe(160);
  });
  it('says nothing changed rather than guessing when there is no last change', () => {
    for (const text of ['less', 'more', 'a bit less', 'too much', 'undo that', 'go back', 'half as much', 'more please']) {
      for (const conversation of [undefined, null, { lastChange: null, lastStep: null }] as const) {
        const result = interpret(request(text, EMPTY, undefined, 1, conversation));
        expect(result.graph.operations, text).toEqual([]);
        expect(result.brief.clauses.map(clause => clause.support), text).toEqual(['unsupported']);
      }
    }
  });
  it('never undoes a kept change, but still reads "a bit less" against it as a new draft', () => {
    const { graph, conversation } = after('Make it warmer', EMPTY, true);
    const undo = interpret(request('undo that', graph, undefined, 2, conversation));
    expect(undo.graph).toEqual(graph); expect(undo.brief.clauses.map(clause => clause.support)).toEqual(['unsupported']);
    expect(temperature(interpret(request('a bit less', graph, undefined, 2, conversation)).graph)).toBe(400);
  });
  it('scales compound changes and recipes together on "more", "less", and "not that much", and serves shop clean-up on-device', () => {
    const both = after('More contrast and warmer');
    expect(supports('less', both.conversation, both.graph)).toEqual(['executable', 'executable']);
    const scaledDown = ops('less', both.graph, both.conversation);
    expect(scaledDown).toEqual([
      { kind: 'brightness-contrast', brightnessPermille: 0, contrastPermille: 100 },
      { kind: 'temperature', temperaturePermille: 320, tintPermille: 0 },
    ]);
    // "Undo that" steps the whole change back.
    expect(ops('undo that', both.graph, both.conversation)).toEqual([{ kind: 'brightness-contrast', brightnessPermille: 0, contrastPermille: 0 },
      { kind: 'temperature', temperaturePermille: 0, tintPermille: 0 }]);

    // "make it brighter and warmer" -> "more" -> "not that much" scales up then pulls back on-device.
    const initial = after('make it brighter and warmer');
    const moreRes = interpret(request('more', initial.graph, initial.result.brief, 2, initial.conversation));
    const moreConv: CreativeAssignmentConversationV1 = {
      lastChange: initial.conversation.lastChange,
      lastStep: { before: initial.graph, after: moreRes.graph },
    };
    const notThatMuchRes = interpret(request('not that much', moreRes.graph, moreRes.brief, 3, moreConv));
    expect(temperature(moreRes.graph)!).toBeGreaterThan(temperature(initial.graph)!);
    expect(temperature(notThatMuchRes.graph)!).toBeLessThan(temperature(moreRes.graph)!);
    expect(temperature(notThatMuchRes.graph)!).toBeGreaterThan(0);

    // "clean it up for my shop" maps to the same on-device clean-up as "clean it up".
    expect(ops('clean it up for my shop')).toEqual(ops('clean it up'));

    const pop = after('make it pop');
    expect(ops('less', pop.graph, pop.conversation)).toEqual([{ kind: 'brightness-contrast', brightnessPermille: 0, contrastPermille: 80 },
      { kind: 'vibrance', vibrancePermille: 167, saturationPermille: 0 }]);
  });
  it('follows the last change into its own region', () => {
    const region = creativeAssignmentRegionFixtureV1();
    const base = { ...EMPTY, regions: [region] };
    const local = interpret({ ...request('Make this area warmer', base), scope: { kind: 'region', regionId: region.regionId } });
    const conversation: CreativeAssignmentConversationV1 = { lastChange: { before: base, after: local.graph, wordings: ['Make this area warmer'] }, lastStep: { before: base, after: local.graph } };
    const next = interpret(request('a bit less', local.graph, undefined, 2, conversation));
    expect(next.graph.operations).toHaveLength(1);
    expect(next.graph.operations[0]).toMatchObject({ scope: { kind: 'region', regionId: region.regionId }, temperaturePermille: 400 });
  });
  it('never reads "yes", "ok" or "do it" as Keep or as a change (CP1 § 5)', () => {
    const { graph, conversation } = after('Make it warmer');
    for (const text of ['yes', 'ok', 'Yes please', 'do it', 'sure', 'looks good']) {
      expect(creativeAssignmentFollowUpV1(text), text).toBeNull();
      const result = interpret(request(text, graph, undefined, 2, conversation));
      expect(result.graph, text).toEqual(graph);
      expect(result.brief.clauses.map(clause => clause.support), text).toEqual(['unsupported']);
    }
    expect(supports('Keep it', conversation, graph)).toEqual(['guided']);
  });
  it('classifies the follow-up phrases and nothing else', () => {
    expect(creativeAssignmentFollowUpV1('a bit less')).toEqual({ kind: 'less', small: true });
    expect(creativeAssignmentFollowUpV1('More please!')).toEqual({ kind: 'more', small: false });
    expect(creativeAssignmentFollowUpV1('Undo that.')).toEqual({ kind: 'undo', small: false });
    expect(creativeAssignmentFollowUpV1('half as much')).toEqual({ kind: 'half', small: false });
    for (const text of ['less warm', 'more contrast', 'less by 10%', 'more or less', 'undo the sky']) expect(creativeAssignmentFollowUpV1(text), text).toBeNull();
  });
});

describe('MAGIC1 L2: strength scales the request’s own values', () => {
  const setup = () => {
    const first = interpret(request('Make it warmer and brighter'));
    return { graph: first.graph, change: { before: EMPTY, reference: first.graph } };
  };
  it.each([[0, 0, 0], [50, 240, 175], [100, 480, 350], [150, 720, 525], [200, 960, 700]] as const)('at %d %% sets warmth %d and exposure %d', (percent, warmth, exposure) => {
    const { graph, change } = setup();
    const scaled = scaleCreativeAssignmentChangeV1(request('strength', graph), change, percent);
    if ('code' in scaled) throw new Error(scaled.reason);
    expect(temperature(scaled)).toBe(warmth);
    expect(scaled.operations.find(operation => operation.kind === 'exposure')).toMatchObject({ exposureMilliEv: exposure });
    // The slots stay the request's own: strength never adds or renames an operation.
    expect(scaled.operations.map(operation => operation.instanceId)).toEqual(graph.operations.map(operation => operation.instanceId));
  });
  it('is always computed from the 100 % graph, so changes never compound', () => {
    const { graph, change } = setup();
    const half = scaleCreativeAssignmentChangeV1(request('strength', graph), change, 50);
    if ('code' in half) throw new Error(half.reason);
    expect(scaleCreativeAssignmentChangeV1(request('strength', half), change, 100)).toEqual(graph);
  });
  it('leaves operations the change did not touch, and scales from the value before the change', () => {
    const kept = interpret(request('Make it brighter'));
    const warm = interpret(request('Make it warmer', kept.graph, kept.brief, 2));
    const scaled = scaleCreativeAssignmentChangeV1(request('strength', warm.graph), { before: kept.graph, reference: warm.graph }, 50);
    if ('code' in scaled) throw new Error(scaled.reason);
    expect(scaled.operations.find(operation => operation.kind === 'exposure')).toMatchObject({ exposureMilliEv: 350 });
    expect(temperature(scaled)).toBe(240);
  });
  it('scales a correction from the value it corrected, not from zero', () => {
    const warm = interpret(request('Make it warmer'));
    const lessened = interpret(request('a bit less warm', warm.graph, warm.brief, 2));
    expect(temperature(lessened.graph)).toBe(320);
    const scaled = scaleCreativeAssignmentChangeV1(request('strength', lessened.graph), { before: warm.graph, reference: lessened.graph }, 50);
    if ('code' in scaled) throw new Error(scaled.reason);
    expect(temperature(scaled)).toBe(400);
  });
  it.each([-1, 201, 50.5, Number.NaN])('refuses a strength outside 0–200 whole percent: %s', percent => {
    const { graph, change } = setup();
    expect(scaleCreativeAssignmentChangeV1(request('strength', graph), change, percent)).toEqual({ code: 'refused', reason: 'invalid-input' });
  });
  it('refuses a change that changed nothing', () => {
    expect(scaleCreativeAssignmentChangeV1(request('strength'), { before: EMPTY, reference: EMPTY }, 50)).toEqual({ code: 'refused', reason: 'invalid-input' });
  });
  it('admits the set-strength input only as a whole percent from 0 to 200 with a context and nothing else', () => {
    const context = creativeAssignmentViewFixtureV1().inputContext!;
    for (const percent of [0, 50, 100, 200]) expect(parseCreativeAssignmentInputV1({ type: 'set-strength', percent, context })).toEqual({ type: 'set-strength', percent, context });
    for (const percent of [-1, 201, 1000, 50.5, '50', Number.NaN]) expect(parseCreativeAssignmentInputV1({ type: 'set-strength', percent, context })).toBeNull();
    expect(parseCreativeAssignmentInputV1({ type: 'set-strength', percent: 50 })).toBeNull();
    expect(parseCreativeAssignmentInputV1({ type: 'set-strength', percent: 50, context, graph: EMPTY })).toBeNull();
  });
});

describe('private background blur intensity follow-ups', () => {
  it.each(['strong', 'a lot'])('doubles the named blur for %s and retains the person’s wording', text => {
    const region = creativeAssignmentRegionFixtureV1();
    const capability = issueSubjectBackgroundCapabilityV1(creativeAssignmentAttemptFixtureV1(), [region])!;
    const graph: CreativeAssignmentGraphV1 = { ...EMPTY, regions: [region], operations: [{ kind: 'gaussian-blur', stdDevMilliPixels: 8000, instanceId: 'blur', scope: { kind: 'region', regionId: region.regionId } }] };
    const conversation = { lastChange: { before: EMPTY, after: graph, wordings: ['blur the background'] }, lastStep: { before: EMPTY, after: graph } };
    const input = { ...request(text, graph, undefined, 2, conversation), subjectBackgroundCapability: capability };
    const result = interpret(input);
    expect(result.graph.operations[0]).toMatchObject({ stdDevMilliPixels: 16000 });
    expect(result.brief.clauses[0]).toMatchObject({ wording: text, support: 'executable' });
    expect(interpret({ ...input, subjectBackgroundCapability: undefined }).graph).toEqual(graph);
    expect(interpret({ ...input, attempt: { ...input.attempt, origin: 'model' } }).graph).toEqual(graph);
    expect(interpret({ ...input, conversation: { ...conversation, lastChange: { ...conversation.lastChange, wordings: ['blur the photo'] } } }).graph).toEqual(graph);
    expect(interpret({ ...input, graph: { ...graph, operations: [] } }).graph.operations).toEqual([]);
  });
});
