import * as registry from '@/engine/ops/registry';
import { analysePhotoStatistics } from './photoStatistics';
import { describe, expect, it, vi } from 'vitest';
import { COLOR_FIELDS, COLOR_NEUTRAL, COLOR_RANGES } from './colorTreatments';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentBriefFixtureV1, creativeAssignmentRegionFixtureV1 } from './assignmentFixtures';
import type { CreativeAssignmentGraphV1 } from './assignmentTypes';
import { creativeAssignmentGraphWithinCp2BoundsV1, parseCreativeAssignmentCp2OperationValueV1, parseCreativeAssignmentGraphV1, parseCreativeAssignmentOperationValueV1 } from './assignmentValidation';
import { interpretCreativeAssignmentForModelV1, interpretCreativeAssignmentLocallyV1, scaleCreativeAssignmentChangeV1 } from './intentCompiler';
import { mapCreativeAssignmentTreatmentV1 } from './treatmentMapping';
import { CREATIVE_ASSIGNMENT_REPLY_COPY_V1, describeCreativeAssignmentHintV1, describeCreativeAssignmentUnchangedHintV1, describeCreativeAssignmentDraftReplyV1 } from './replyLine';

const empty: CreativeAssignmentGraphV1 = { version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), operations: [], regions: [], protection: null };
function input(text: string, graph = empty, origin: 'local' | 'model' = 'local') {
  return { text, graph, attempt: { ...creativeAssignmentAttemptFixtureV1(), origin }, brief: { ...creativeAssignmentBriefFixtureV1(), clauses: [] }, currentDraft: null, scope: { kind: 'whole-photo' as const } };
}
function draft(text: string, graph = empty) {
  const result = interpretCreativeAssignmentLocallyV1(input(text, graph));
  if (result.code !== 'interpreted') throw new Error(result.reason);
  return result;
}
const phrases = [
  ['make the sky bluer', 'bluesSaturationPermille', 250], ['bluer sky', 'bluesSaturationPermille', 250],
  ['deeper blues', 'bluesLightnessPermille', -80], ['richer blues', 'bluesSaturationPermille', 250],
  ['greener grass', 'greensSaturationPermille', 250], ['make the grass greener', 'greensSaturationPermille', 250],
  ['greener', 'greensSaturationPermille', 250], ['lusher greens', 'greensSaturationPermille', 250],
  ['make the reds pop', 'redsSaturationPermille', 250], ['redder', 'redsSaturationPermille', 250],
  ['less red', 'redsSaturationPermille', -250], ['tone down the greens', 'greensSaturationPermille', -250],
  ['less the oranges', 'yellowsSaturationPermille', -250], ['brighter yellows', 'yellowsLightnessPermille', 250],
  ['darker blues', 'bluesLightnessPermille', -250], ['turn the blues teal', 'bluesHuePermille', -170],
  ['bluer water', 'bluesSaturationPermille', 250], ['greener leaves', 'greensSaturationPermille', 250],
  ['greener trees', 'greensSaturationPermille', 250], ['make the trees greener', 'greensSaturationPermille', 250],
  ['make the sky more dramatic', 'bluesSaturationPermille', 280], ['dramatic sky', 'bluesSaturationPermille', 280],
  ['tone down the orange', 'yellowsSaturationPermille', -250], ['tone down the blue', 'bluesSaturationPermille', -250],
] as const;
describe('named colour treatments', () => {
  it.each(phrases)('drafts %s without claiming an object mask', (text, field, value) => {
    const result = draft(text);
    expect(result.graph.operations).toMatchObject([{ kind: 'color-range', [field]: value, scope: { kind: 'whole-photo' } }]);
    expect(result.graph.regions).toEqual([]);
    expect(parseCreativeAssignmentGraphV1(JSON.parse(JSON.stringify(result.graph)))).toEqual(result.graph);
    expect(describeCreativeAssignmentDraftReplyV1({ text, before: empty, after: result.graph })?.text).toContain(`all ${field.replace(/(?:Hue|Saturation|Lightness)Permille/u, '')} in the photo`);
    expect(interpretCreativeAssignmentForModelV1(input(text, empty, 'model'))).toMatchObject({ graph: empty, brief: { clauses: [{ operation: null, support: 'unsupported' }] } });
  });
  it.each(['her dress bluer', 'make the car redder', 'less orange skin', 'neon', 'duotone', 'cross process', 'bluer grass', 'make the sky blue', 'richer blues except the car'])('does not approximate %s', text => {
    expect(draft(text).graph).toEqual(empty);
  });
  it('preserves temperature meanings and combines colours and moods in one owned colour slot', () => {
    for (const text of ['less orange', 'less yellow', 'tone down the warmth']) expect(draft(text).graph.operations).toMatchObject([{ kind: 'temperature', temperaturePermille: -160 }]);
    const dramaticSky = draft('make the sky more dramatic').graph;
    expect(dramaticSky.operations).toMatchObject([{ kind: 'color-range', bluesSaturationPermille: 280, bluesLightnessPermille: -140 }]);
    const dramaticReply = describeCreativeAssignmentDraftReplyV1({ text: 'make the sky more dramatic', before: empty, after: dramaticSky })?.text ?? '';
    expect(dramaticReply).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.colorRange('blues', 'richer and deeper', '+28 %'));
    expect(draft('richer blues and greener grass').graph.operations).toMatchObject([{ kind: 'color-range', bluesSaturationPermille: 250, greensSaturationPermille: 250 }]);
    const combined = draft('golden hour with bluer sky').graph;
    expect(combined.operations.map(op => op.kind)).toEqual(['exposure', 'temperature', 'vibrance', 'color-range']);
    expect(describeCreativeAssignmentDraftReplyV1({ text: 'golden hour with bluer sky', before: empty, after: combined })?.text)
      .toContain(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.colorRange('blues', 'richer', '+25 %'));
    expect(draft('richer blues and tone down the blues').graph).toEqual(empty);
  });
  it('enforces native bounds, exact fields and an unchanged model carry', () => {
    for (const field of COLOR_FIELDS) {
      for (const value of [-1000, 0, 1000]) {
        const op = { kind: 'color-range' as const, ...COLOR_NEUTRAL, [field]: value };
        expect(parseCreativeAssignmentOperationValueV1(op)).toEqual(op);
        expect(parseCreativeAssignmentCp2OperationValueV1(op)).toBeNull();
        expect(mapCreativeAssignmentTreatmentV1(op, 'native')).not.toBeNull();
      }
      for (const value of [-1001, 1001, .5, NaN, Infinity]) expect(parseCreativeAssignmentOperationValueV1({ kind: 'color-range', ...COLOR_NEUTRAL, [field]: value })).toBeNull();
    }
    expect(parseCreativeAssignmentOperationValueV1({ kind: 'color-range', ...COLOR_NEUTRAL, range: 'blue' })).toBeNull();
    expect(parseCreativeAssignmentOperationValueV1({ kind: 'color-range', bluesSaturationPermille: 250 })).toBeNull();
    const graph = draft('richer blues').graph;
    expect(creativeAssignmentGraphWithinCp2BoundsV1(graph, graph)).toBe(true);
    expect(creativeAssignmentGraphWithinCp2BoundsV1(draft('richer blues', graph).graph, graph)).toBe(false);
    expect(creativeAssignmentGraphWithinCp2BoundsV1(empty, graph)).toBe(false);
    for (const [i, range] of COLOR_RANGES.entries()) {
      const node = mapCreativeAssignmentTreatmentV1({ kind: 'color-range', ...COLOR_NEUTRAL, [`${range}SaturationPermille`]: 250 }, 'native');
      expect(node?.params.saturation).toEqual(Array.from({ length: 7 }, (_, index) => index === i + 1 ? .25 : 0));
    }
  });
  it('steers, scales and undoes the same fields while retaining other ranges', () => {
    const graph = draft('deeper blues').graph;
    const conversation = { lastChange: { before: empty, after: graph, wordings: ['deeper blues'] }, lastStep: { before: empty, after: graph } };
    expect(interpretCreativeAssignmentLocallyV1({ ...input('more', graph), conversation })).toMatchObject({ graph: { operations: [{ bluesSaturationPermille: 375, bluesLightnessPermille: -120 }] } });
    expect(interpretCreativeAssignmentLocallyV1({ ...input('less', graph), conversation })).toMatchObject({ graph: { operations: [{ bluesSaturationPermille: 167, bluesLightnessPermille: -53 }] } });
    expect(interpretCreativeAssignmentLocallyV1({ ...input('undo that', graph), conversation })).toMatchObject({ graph: { operations: [{ ...COLOR_NEUTRAL }] } });
    for (const percent of [0, 50, 200]) expect(scaleCreativeAssignmentChangeV1(input('deeper blues', graph), { before: empty, reference: graph }, percent)).toMatchObject({ operations: [{ bluesSaturationPermille: 250 * percent / 100, bluesLightnessPermille: -80 * percent / 100 || 0 }] });
    expect(draft('greener grass', graph).graph.operations).toMatchObject([{ bluesSaturationPermille: 250, greensSaturationPermille: 250 }]);
    const region = creativeAssignmentRegionFixtureV1();
    expect(interpretCreativeAssignmentLocallyV1({ ...input('bluer sky', { ...empty, regions: [region] }), scope: { kind: 'region', regionId: region.regionId } })).toMatchObject({ graph: { operations: [{ kind: 'color-range', scope: { kind: 'region', regionId: region.regionId } }] } });
    expect(interpretCreativeAssignmentLocallyV1({ ...input('bluer sky'), scope: { kind: 'region', regionId: 'missing' } })).toMatchObject({ graph: { operations: [] } });
  });
});


describe('native split toning', () => {
  it.each(['teal and orange', 'orange and teal', 'warm highlights and cool shadows', 'cool highlights warm shadows', 'cool highlights and warm shadows'])('drafts %s with one bounded amount', text => {
    const reverse = text.startsWith('cool');
    const graph = draft(text).graph;
    expect(graph.operations).toMatchObject([{ kind: 'split-tone', splitTonePermille: reverse ? -400 : 400 }]);
    const { instanceId: _id, scope: _scope, ...op } = graph.operations[0]!;
    expect(mapCreativeAssignmentTreatmentV1(op, 'native')).toMatchObject({ type: 'split-toning', params: { amount: .4, balance: 0, shadowColor: reverse ? '#f0a050' : '#208c99', highlightColor: reverse ? '#208c99' : '#f0a050' } });
    expect(parseCreativeAssignmentGraphV1(JSON.parse(JSON.stringify(graph)))).toEqual(graph);
    expect(interpretCreativeAssignmentForModelV1(input(text, empty, 'model'))).toMatchObject({ graph: empty, brief: { clauses: [{ operation: null, support: 'unsupported' }] } });
    expect(parseCreativeAssignmentCp2OperationValueV1(op)).toBeNull();
    expect(creativeAssignmentGraphWithinCp2BoundsV1(graph, graph)).toBe(true);
    expect(creativeAssignmentGraphWithinCp2BoundsV1(empty, graph)).toBe(false);
    expect(creativeAssignmentGraphWithinCp2BoundsV1(draft(text, graph).graph, graph)).toBe(false);
    for (const percent of [0, 50, 200]) expect(scaleCreativeAssignmentChangeV1(input(text, graph), { before: empty, reference: graph }, percent)).toMatchObject({ operations: [{ splitTonePermille: (reverse ? -4 : 4) * percent || 0 }] });
    const conversation = { lastChange: { before: empty, after: graph, wordings: [text] }, lastStep: { before: empty, after: graph } };
    expect(interpretCreativeAssignmentLocallyV1({ ...input('more', graph), conversation })).toMatchObject({ graph: { operations: [{ splitTonePermille: reverse ? -600 : 600 }] } });
    expect(interpretCreativeAssignmentLocallyV1({ ...input('less', graph), conversation })).toMatchObject({ graph: { operations: [{ splitTonePermille: reverse ? -267 : 267 }] } });
    expect(interpretCreativeAssignmentLocallyV1({ ...input('undo that', graph), conversation })).toMatchObject({ graph: { operations: [{ splitTonePermille: 0 }] } });
  });
  it('rejects invalid split amounts and fields', () => {
    for (const amount of [-1000, 0, 1000]) expect(mapCreativeAssignmentTreatmentV1({ kind: 'split-tone', splitTonePermille: amount }, 'native')).not.toBeNull();
    for (const amount of [-1001, 1001, .5, NaN, Infinity]) expect(parseCreativeAssignmentOperationValueV1({ kind: 'split-tone', splitTonePermille: amount })).toBeNull();
    expect(parseCreativeAssignmentOperationValueV1({ kind: 'split-tone', splitTonePermille: 400, balance: 1 })).toBeNull();
  });
});


describe('photo-aware colour presence', () => {
  it('does not draft an absent range, but drafts without statistics or with a present range', () => {
    const red = analysePhotoStatistics(new Uint8Array([200, 40, 40, 255]))!;
    const blue = analysePhotoStatistics(new Uint8Array([40, 100, 200, 255]))!;
    expect(red.colorRangeFractions).toEqual([1, 0, 0, 0, 0, 0]);
    expect(blue.colorRangeFractions).toEqual([0, 0, 0, 0, 1, 0]);
    const request = input('bluer sky');
    const absent = interpretCreativeAssignmentLocallyV1({ ...request, photoStatistics: red });
    expect(absent).toMatchObject({ graph: empty, brief: { clauses: [{ support: 'unsupported', operation: { kind: 'color-range' } }] } });
    if (absent.code !== 'interpreted') throw new Error(absent.reason);
    expect(describeCreativeAssignmentHintV1({ unserved: absent.brief.clauses, conversation: null })?.text).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.absentColor('blue'));
    for (const stats of [undefined, blue, { ...red, colorRangeFractions: undefined }, { ...red, colorRangeFractions: [NaN, 0, 0, 0, 0, 0] }, { ...red, colorRangeFractions: [0, 0, 0, 0, 0] }]) {
      expect(interpretCreativeAssignmentLocallyV1({ ...request, photoStatistics: stats })).toMatchObject({ graph: { operations: [{ bluesSaturationPermille: 250 }] } });
    }
  });
  it('uses selected coverage, excludes transparent and neutral pixels, and preserves an existing draft on absence', () => {
    const pixels = new Uint8Array([200, 40, 40, 255, 40, 100, 200, 255, 40, 200, 40, 0]);
    const red = analysePhotoStatistics(pixels, new Uint8Array([255, 0, 255]))!;
    expect(red.colorRangeFractions).toEqual([1, 0, 0, 0, 0, 0]);
    expect(analysePhotoStatistics(new Uint8Array([128, 128, 128, 255]))?.colorRangeFractions).toEqual([0, 0, 0, 0, 0, 0]);
    const graph = draft('warmer').graph;
    expect(interpretCreativeAssignmentLocallyV1({ ...input('bluer sky', graph), photoStatistics: red })).toMatchObject({ graph });
    expect(interpretCreativeAssignmentLocallyV1({ ...input('teal and orange'), photoStatistics: red })).toMatchObject({ graph: { operations: [{ kind: 'split-tone' }] } });
  });
});


it('refuses colour mapping when the native array shape or range drifts', () => {
  const original = registry.getOpDefinition;
  for (const change of ['length', 'range'] as const) {
    const spy = vi.spyOn(registry, 'getOpDefinition').mockImplementation(type => {
      const definition = original(type);
      return type !== 'hue-saturation' ? definition : { ...definition, params: definition.params.map(spec => spec.name !== 'saturation' || spec.kind !== 'slider' ? spec : {
        ...spec, ...(change === 'length' ? { defaultValue: [0, 0] } : { max: 0.1 }),
      }) };
    });
    try { expect(mapCreativeAssignmentTreatmentV1({ kind: 'color-range', ...COLOR_NEUTRAL, bluesSaturationPermille: 250 }, 'native')).toBeNull(); }
    finally { spy.mockRestore(); }
  }
});


it('admits the colour-presence threshold but refuses the amount beyond each native limit', () => {
  const stats = analysePhotoStatistics(new Uint8Array([40, 100, 200, 255]))!;
  for (const fraction of [0, 0.0049, 0.005, 1]) {
    const result = interpretCreativeAssignmentLocallyV1({ ...input('bluer sky'), photoStatistics: { ...stats, colorRangeFractions: [0, 0, 0, 0, fraction, 0] } });
    expect(result).toMatchObject({ graph: { operations: fraction < 0.005 ? [] : [{ kind: 'color-range' }] } });
  }
  for (const text of ['richer blues', 'less red', 'turn the blues teal', 'brighter yellows', 'teal and orange']) {
    let graph = draft(text).graph;
    for (let n = 0; n < 15; n++) graph = draft(text, graph).graph;
    const same = draft(text, graph).graph;
    expect(same.operations).toEqual(graph.operations);
  }
});


it('describes a named colour or split-tone limit and excludes nearly neutral samples', () => {
  expect(describeCreativeAssignmentUnchangedHintV1([{ kind: 'color-range', ...COLOR_NEUTRAL, bluesSaturationPermille: 1000 }]))
    .toMatchObject({ reason: 'at-limit', text: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.atLimit(['blues']) });
  expect(describeCreativeAssignmentUnchangedHintV1([{ kind: 'split-tone', splitTonePermille: -1000 }]))
    .toMatchObject({ reason: 'at-limit', text: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.atLimit([CREATIVE_ASSIGNMENT_REPLY_COPY_V1.splitToneQuality]) });
  for (const pixel of [[240, 250, 245, 255], [20, 27, 22, 255]]) expect(analysePhotoStatistics(new Uint8Array(pixel))?.colorRangeFractions).toEqual([0, 0, 0, 0, 0, 0]);
  expect(analysePhotoStatistics(new Uint8Array([20, 50, 30, 255]))?.colorRangeFractions).toEqual([0, 0, 1, 0, 0, 0]);
});

it.each(['make the sky bluer', 'teal and orange'])('admits the local colour path on a 48 MP source: %s', text => {
  const request = input(text);
  const result = interpretCreativeAssignmentLocallyV1({ ...request,
    attempt: { ...request.attempt, source: { ...request.attempt.source, sourceTier: 'S1', width: 8064, height: 6048 } } });
  expect(result.code).toBe('interpreted');
  if (result.code !== 'interpreted') throw new Error(result.reason);
  expect(result.brief.clauses.every(clause => clause.support === 'executable')).toBe(true);
});
