import { describe, expect, it } from 'vitest';
import { getOpDefinition } from '@/engine/ops/registry';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentBriefFixtureV1, creativeAssignmentRegionFixtureV1 } from './assignmentFixtures';
import type { CreativeAssignmentGraphV1 } from './assignmentTypes';
import { creativeAssignmentGraphWithinCp2BoundsV1, parseCreativeAssignmentGraphV1, parseCreativeAssignmentOperationValueV1, parseCreativeAssignmentCp2OperationValueV1, CREATIVE_ASSIGNMENT_OPERATION_FIELD_RANGES_V1 } from './assignmentValidation';
import { interpretCreativeAssignmentLocallyV1, interpretCreativeAssignmentForModelV1, scaleCreativeAssignmentChangeV1, creativeAssignmentGraphsLookAlikeV1 } from './intentCompiler';
import { mapCreativeAssignmentTreatmentV1 } from './treatmentMapping';
import { CREATIVE_ASSIGNMENT_REPLY_COPY_V1, describeCreativeAssignmentDraftReplyV1, describeCreativeAssignmentUnchangedHintV1, describeCreativeAssignmentHintV1 } from './replyLine';

const empty: CreativeAssignmentGraphV1 = { version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), operations: [], regions: [], protection: null };
function input(text: string, graph = empty, origin: 'local' | 'model' = 'local') {
  return { text, graph, attempt: { ...creativeAssignmentAttemptFixtureV1(), intentRevision: graph.operations.length + 1, origin }, brief: { ...creativeAssignmentBriefFixtureV1(), intentRevision: graph.operations.length + 1, clauses: [] }, currentDraft: null, scope: { kind: 'whole-photo' as const } };
}
function draft(text: string, graph = empty) {
  const result = interpretCreativeAssignmentLocallyV1(input(text, graph));
  if (result.code !== 'interpreted') throw new Error(result.reason);
  return result;
}
describe('on-device finishing operations', () => {
  it('keeps numeric vignette direction consistent with dark and white wording', () => {
    expect(draft('add a vignette 35%').graph.operations[0]).toMatchObject({ vignettePermille: -350 });
    expect(draft('white vignette 35%').graph.operations[0]).toMatchObject({ vignettePermille: 350 });
    expect(draft('vignette +35%').graph.operations[0]).toMatchObject({ vignettePermille: 350 });
    const graph = draft('vignette').graph;
    expect(draft('increase vignette 10%', graph).graph.operations[0]).toMatchObject({ vignettePermille: -450 });
    expect(draft('reduce vignette 10%', graph).graph.operations[0]).toMatchObject({ vignettePermille: -250 });
    expect(parseCreativeAssignmentOperationValueV1({ kind: 'invert', enabled: 'false' })).toBeNull();
    expect(mapCreativeAssignmentTreatmentV1({ kind: 'invert', enabled: false }, 'off')).toMatchObject({ enabled: false, params: {} });
  });

  it('keeps strong limited to finishing words and explains whole-photo vignette scope', () => {
    expect(draft('strong warmer').graph.operations).toHaveLength(0);
    expect(describeCreativeAssignmentHintV1({ unserved: [{ wording: 'vignette', support: 'guided', operation: { kind: 'vignette', vignettePermille: -350 } }], conversation: null })?.text).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.vignetteWholePhoto);
  });

  it.each(['lift the shadows', 'brighten the shadows', 'open the shadows', 'deepen the shadows', 'darken the shadows', 'recover the highlights', 'darken the highlights', 'tame the highlights', 'brighter highlights'])('does not approximate unsupported tone regions: %s', text => {
    expect(draft(text).graph.operations).toHaveLength(0);
  });

  it.each(['invert', 'invert the colors', 'negative'])('toggles %s with no invented amount', text => {
    const result = draft(text);
    const { instanceId: _id, scope: _scope, ...value } = result.graph.operations[0]!;
    expect(value).toEqual({ kind: 'invert', enabled: true });
    expect(mapCreativeAssignmentTreatmentV1(value, 'native')).toMatchObject({ type: 'invert-perceptual', params: {} });
    expect(parseCreativeAssignmentGraphV1(JSON.parse(JSON.stringify(result.graph)))).toEqual(result.graph);
    expect(interpretCreativeAssignmentForModelV1(input(text, empty, 'model'))).toMatchObject({ graph: empty });
    expect(parseCreativeAssignmentCp2OperationValueV1(value)).toBeNull();
    expect(parseCreativeAssignmentOperationValueV1({ ...value, amount: 1 })).toBeNull();
    expect(creativeAssignmentGraphsLookAlikeV1(empty, result.graph)).toBe(false);
    expect(creativeAssignmentGraphsLookAlikeV1(result.graph, result.graph)).toBe(true);
    expect(draft(text, result.graph).graph.operations).toMatchObject([{ kind: 'invert', enabled: false }]);
    expect(describeCreativeAssignmentDraftReplyV1({ text, before: empty, after: result.graph })?.text).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.inverted);
  });
  it('scales an amount beside invert without inventing a toggle strength', () => {
    const graph = draft('sepia and invert').graph;
    expect(scaleCreativeAssignmentChangeV1(input('sepia and invert', graph), { before: empty, reference: graph }, 50))
      .toMatchObject({ operations: [{ kind: 'sepia', sepiaPermille: 350 }, { kind: 'invert' }] });
  });
  it('answers More/Less at the invert limit, supports undo that, and refuses a numeric strength', () => {
    const graph = draft('invert').graph;
    const conversation = { lastChange: { before: empty, after: graph, wordings: ['invert'] }, lastStep: { before: empty, after: graph } };
    for (const text of ['more', 'less']) {
      expect(interpretCreativeAssignmentLocallyV1({ ...input(text, graph), conversation })).toMatchObject({ graph });
      expect(describeCreativeAssignmentUnchangedHintV1([{ kind: 'invert' }])).toMatchObject({ reason: 'at-limit' });
    }
    expect(interpretCreativeAssignmentLocallyV1({ ...input('undo that', graph), conversation })).toMatchObject({ graph: { operations: [{ kind: 'invert', enabled: false }] } });
    expect(scaleCreativeAssignmentChangeV1(input('invert', graph), { before: empty, reference: graph }, 50)).toMatchObject({ code: 'refused' });
  });

  it.each(['grain', 'sepia', 'glow', 'invert'])('admits %s in an explicitly reviewed region', text => {
    const region = creativeAssignmentRegionFixtureV1();
    const graph = { ...empty, regions: [region] };
    const result = interpretCreativeAssignmentLocallyV1({ ...input(text, graph), scope: { kind: 'region', regionId: region.regionId } });
    expect(result).toMatchObject({ code: 'interpreted', graph: { operations: [{ scope: { kind: 'region', regionId: region.regionId } }] } });
    if (result.code === 'interpreted') expect(result.brief.clauses[0]?.support).toBe('executable');
    const refused = interpretCreativeAssignmentLocallyV1({ ...input('vignette', graph), scope: { kind: 'region', regionId: region.regionId } });
    expect(refused).toMatchObject({ code: 'interpreted', graph: { operations: [] } });
  });

  it.each(['add glow', 'glow', 'dreamy'])('drafts %s with fixed native glow shape', text => {
    const result = draft(text);
    const { instanceId: _id, scope: _scope, ...value } = result.graph.operations[0]!;
    expect(value).toEqual({ kind: 'glow', glowPermille: text === 'dreamy' ? 170 : 500 });
    expect(mapCreativeAssignmentTreatmentV1(value, 'native')).toMatchObject({ type: 'glow', params: { strength: text === 'dreamy' ? .17 : .5, radius: 8, threshold: .4 } });
    expect(parseCreativeAssignmentGraphV1(JSON.parse(JSON.stringify(result.graph)))).toEqual(result.graph);
    expect(interpretCreativeAssignmentForModelV1(input(text, empty, 'model'))).toMatchObject({ graph: empty });
    expect(parseCreativeAssignmentCp2OperationValueV1(value)).toBeNull();
    expect(creativeAssignmentGraphWithinCp2BoundsV1(result.graph, empty)).toBe(false);
    expect(creativeAssignmentGraphWithinCp2BoundsV1(result.graph, result.graph)).toBe(true);
  });
  it('uses glow’s native range and scales it without changing radius or threshold', () => {
    expect(getOpDefinition('glow').params.find(spec => spec.name === 'strength')).toMatchObject({ min: 0, max: 2 });
    expect(CREATIVE_ASSIGNMENT_OPERATION_FIELD_RANGES_V1.glow).toEqual([['glowPermille', 0, 2000]]);
    for (const amount of [0, 2000]) expect(parseCreativeAssignmentOperationValueV1({ kind: 'glow', glowPermille: amount })).not.toBeNull();
    for (const amount of [-1, 2001, .5]) expect(parseCreativeAssignmentOperationValueV1({ kind: 'glow', glowPermille: amount })).toBeNull();
    const graph = draft('glow').graph;
    expect(draft('less glow', graph).graph.operations[0]).toMatchObject({ glowPermille: 330 });
    expect(draft('strong glow').graph.operations[0]).toMatchObject({ glowPermille: 1000 });
    expect(scaleCreativeAssignmentChangeV1(input('glow', graph), { before: empty, reference: graph }, 200)).toMatchObject({ operations: [{ glowPermille: 1000 }] });
  });

  it.each(['sepia', 'sepia tone'])('drafts %s with the native amount', text => {
    const result = draft(text);
    const { instanceId: _id, scope: _scope, ...value } = result.graph.operations[0]!;
    expect(value).toEqual({ kind: 'sepia', sepiaPermille: 700 });
    expect(mapCreativeAssignmentTreatmentV1(value, 'native')).toMatchObject({ type: 'sepia', params: { amount: .7 } });
    expect(parseCreativeAssignmentGraphV1(JSON.parse(JSON.stringify(result.graph)))).toEqual(result.graph);
    expect(interpretCreativeAssignmentForModelV1(input(text, empty, 'model'))).toMatchObject({ graph: empty });
    expect(parseCreativeAssignmentCp2OperationValueV1(value)).toBeNull();
    expect(creativeAssignmentGraphWithinCp2BoundsV1(result.graph, empty)).toBe(false);
    expect(creativeAssignmentGraphWithinCp2BoundsV1(result.graph, result.graph)).toBe(true);
  });
  it('bounds sepia and supports strength in both directions', () => {
    expect(getOpDefinition('sepia').params[0]).toMatchObject({ min: 0, max: 1 });
    expect(CREATIVE_ASSIGNMENT_OPERATION_FIELD_RANGES_V1.sepia).toEqual([['sepiaPermille', 0, 1000]]);
    for (const amount of [0, 1000]) expect(parseCreativeAssignmentOperationValueV1({ kind: 'sepia', sepiaPermille: amount })).not.toBeNull();
    for (const amount of [-1, 1001, .5]) expect(parseCreativeAssignmentOperationValueV1({ kind: 'sepia', sepiaPermille: amount })).toBeNull();
    const graph = draft('sepia').graph;
    expect(draft('less sepia', graph).graph.operations[0]).toMatchObject({ sepiaPermille: 470 });
    expect(draft('a little sepia').graph.operations[0]).toMatchObject({ sepiaPermille: 230 });
    expect(draft('strong sepia').graph.operations[0]).toMatchObject({ sepiaPermille: 1000 });
    expect(scaleCreativeAssignmentChangeV1(input('sepia', graph), { before: empty, reference: graph }, 0)).toMatchObject({ operations: [{ sepiaPermille: 0 }] });
  });

  it.each(['add grain', 'film grain', 'grainy'])('drafts %s with deterministic native grain parameters', text => {
    const result = draft(text);
    const operation = result.graph.operations[0]!;
    expect(operation).toMatchObject({ kind: 'film-grain', grainPermille: 200 });
    const { instanceId: _id, scope: _scope, ...value } = operation;
    expect(mapCreativeAssignmentTreatmentV1(value, 'native')).toMatchObject({ type: 'film-grain', params: { intensity: .2, size: 1, monochrome: true } });
    expect(parseCreativeAssignmentGraphV1(JSON.parse(JSON.stringify(result.graph)))).toEqual(result.graph);
    const model = interpretCreativeAssignmentForModelV1(input(text, empty, 'model'));
    expect(model).toMatchObject({ graph: empty });
    expect(parseCreativeAssignmentCp2OperationValueV1(value)).toBeNull();
    expect(creativeAssignmentGraphWithinCp2BoundsV1(result.graph, empty)).toBe(false);
    expect(creativeAssignmentGraphWithinCp2BoundsV1(result.graph, result.graph)).toBe(true);
  });
  it('bounds grain to its native slider and steers only its amount', () => {
    expect(getOpDefinition('film-grain').params[0]).toMatchObject({ min: 0, max: 1 });
    expect(CREATIVE_ASSIGNMENT_OPERATION_FIELD_RANGES_V1['film-grain']).toEqual([['grainPermille', 0, 1000]]);
    for (const amount of [0, 1000]) expect(parseCreativeAssignmentOperationValueV1({ kind: 'film-grain', grainPermille: amount })).not.toBeNull();
    for (const amount of [-1, 1001, .5]) expect(parseCreativeAssignmentOperationValueV1({ kind: 'film-grain', grainPermille: amount })).toBeNull();
    const graph = draft('grain').graph;
    expect(draft('less grain', graph).graph.operations[0]).toMatchObject({ grainPermille: 130 });
    expect(draft('a little grain').graph.operations[0]).toMatchObject({ grainPermille: 70 });
    expect(draft('strong grain').graph.operations[0]).toMatchObject({ grainPermille: 400 });
    expect(scaleCreativeAssignmentChangeV1(input('grain', graph), { before: empty, reference: graph }, 200)).toMatchObject({ operations: [{ grainPermille: 400 }] });
  });

  it.each(['add a vignette', 'vignette', 'darken the edges', 'darken the corners'])('drafts %s as the native vignette', text => {
    const result = draft(text);
    expect(result.graph.operations).toMatchObject([{ kind: 'vignette', vignettePermille: -350 }]);
    const { instanceId: _id, scope: _scope, ...value } = result.graph.operations[0]!;
    expect(mapCreativeAssignmentTreatmentV1(value, 'native')).toMatchObject({ type: 'vignette', params: { amount: -.35, midpoint: .5, roundness: .5, feather: .4 } });
    expect(parseCreativeAssignmentGraphV1(JSON.parse(JSON.stringify(result.graph)))).toEqual(result.graph);
    expect(describeCreativeAssignmentDraftReplyV1({ text, before: empty, after: result.graph })).toMatchObject({ kind: 'draft', parts: [{ quality: 'vignette', direction: 'less' }] });
    const model = interpretCreativeAssignmentForModelV1(input(text, empty, 'model'));
    expect(model.code).toBe('interpreted');
    if (model.code === 'interpreted') { expect(model.graph.operations).toHaveLength(0); expect(model.brief.clauses[0]?.support).not.toBe('executable'); }
  });
  it('refuses area placement without silently changing the whole photo', () => {
    const result = interpretCreativeAssignmentLocallyV1({ ...input('vignette'), scope: { kind: 'region', regionId: 'absent' } });
    expect(result.code).toBe('interpreted');
    if (result.code === 'interpreted') { expect(result.graph).toEqual(empty); expect(result.brief.clauses[0]?.support).toBe('guided'); }
  });
  it('uses the native signed range and refuses extra fields, nonintegers and model proposals', () => {
    const spec = getOpDefinition('vignette').params[0]!;
    expect(spec).toMatchObject({ kind: 'slider', min: -1, max: 1 });
    expect(CREATIVE_ASSIGNMENT_OPERATION_FIELD_RANGES_V1.vignette).toEqual([['vignettePermille', -1000, 1000]]);
    for (const value of [-1000, 1000]) expect(parseCreativeAssignmentOperationValueV1({ kind: 'vignette', vignettePermille: value })).not.toBeNull();
    for (const value of [-1001, 1001, NaN, .5]) expect(parseCreativeAssignmentOperationValueV1({ kind: 'vignette', vignettePermille: value })).toBeNull();
    expect(parseCreativeAssignmentOperationValueV1({ kind: 'vignette', vignettePermille: 0, extra: true })).toBeNull();
    expect(parseCreativeAssignmentCp2OperationValueV1({ kind: 'vignette', vignettePermille: 0 })).toBeNull();
  });
  it('scales, lightens and clears only its owned vignette', () => {
    const graph = draft('vignette').graph;
    expect(draft('white vignette').graph.operations[0]).toMatchObject({ vignettePermille: 350 });
    expect(draft('strong vignette').graph.operations[0]).toMatchObject({ vignettePermille: -700 });
    expect(draft('a little vignette').graph.operations[0]).toMatchObject({ vignettePermille: -120 });
    expect(draft('remove the vignette', graph).graph.operations).toHaveLength(0);
    expect(draft('remove the vignette').graph).toEqual(empty);
    expect(draft('remove the vignette').brief.clauses[0]?.support).toBe('guided');
    const scaled = scaleCreativeAssignmentChangeV1(input('vignette', graph), { before: empty, reference: graph }, 200);
    expect(scaled).toMatchObject({ operations: [{ vignettePermille: -700 }] });
  });
  it('allows unchanged model carry but rejects adding, changing, deleting and moving a new kind', () => {
    const graph = draft('vignette').graph;
    expect(creativeAssignmentGraphWithinCp2BoundsV1(graph, graph)).toBe(true);
    expect(creativeAssignmentGraphWithinCp2BoundsV1(graph, empty)).toBe(false);
    expect(creativeAssignmentGraphWithinCp2BoundsV1(empty, graph)).toBe(false);
    expect(creativeAssignmentGraphWithinCp2BoundsV1(draft('more vignette', graph).graph, graph)).toBe(false);
    expect(creativeAssignmentGraphWithinCp2BoundsV1(draft('warmer', graph).graph, graph)).toBe(false);
  });
});
