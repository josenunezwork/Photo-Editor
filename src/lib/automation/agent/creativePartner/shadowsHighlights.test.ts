import { describe, expect, it } from 'vitest';
import { getOpDefinition } from '@/engine/ops/registry';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentBriefFixtureV1, creativeAssignmentRegionFixtureV1 } from './assignmentFixtures';
import type { CreativeAssignmentGraphV1 } from './assignmentTypes';
import { creativeAssignmentGraphWithinCp2BoundsV1, parseCreativeAssignmentGraphV1, parseCreativeAssignmentOperationValueV1, parseCreativeAssignmentCp2OperationValueV1 } from './assignmentValidation';
import { interpretCreativeAssignmentLocallyV1, interpretCreativeAssignmentForModelV1, scaleCreativeAssignmentChangeV1 } from './intentCompiler';
import { mapCreativeAssignmentTreatmentV1 } from './treatmentMapping';
import { describeCreativeAssignmentDraftReplyV1 } from './replyLine';

const empty: CreativeAssignmentGraphV1 = { version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), operations: [], regions: [], protection: null };
const input = (text: string, graph = empty) => ({ text, graph, attempt: creativeAssignmentAttemptFixtureV1(), brief: { ...creativeAssignmentBriefFixtureV1(), clauses: [] }, currentDraft: null, scope: { kind: 'whole-photo' as const } });
function draft(text: string, graph = empty) {
  const result = interpretCreativeAssignmentLocallyV1(input(text, graph));
  if (result.code !== 'interpreted') throw new Error(result.reason);
  return result;
}
const directions = [
  ...['lift the shadows', 'brighten the shadows', 'open the shadows', 'raise the shadows', 'shadows up', 'more shadow detail'].map(text => ({ text, shadowsPermille: 350, highlightsPermille: 0 })),
  ...['deepen the shadows', 'darken the shadows', 'crush the shadows'].map(text => ({ text, shadowsPermille: -350, highlightsPermille: 0 })),
  ...['recover the highlights', 'darken the highlights', 'tame the highlights', 'pull back the highlights', 'save the highlights', 'highlights down', 'the sky is blown out', 'too bright in the highlights'].map(text => ({ text, shadowsPermille: 0, highlightsPermille: -350 })),
  { text: 'brighter highlights', shadowsPermille: 0, highlightsPermille: 350 },
  ...['more dynamic range', 'hdr', 'hdr look'].map(text => ({ text, shadowsPermille: 350, highlightsPermille: -350 })),
];

describe('native on-device shadows and highlights', () => {
  it.each(directions)('drafts $text without an exposure substitute or model route', ({ text, ...amounts }) => {
    const result = draft(text);
    expect(result.graph.operations).toMatchObject([{ kind: 'shadows-highlights', ...amounts }]);
    expect(result.graph.operations).toHaveLength(1);
    expect(result.brief.clauses.every(clause => clause.support === 'executable')).toBe(true);
    expect(parseCreativeAssignmentGraphV1(JSON.parse(JSON.stringify(result.graph)))).toEqual(result.graph);
    const model = interpretCreativeAssignmentForModelV1({ ...input(text), attempt: { ...input(text).attempt, origin: 'model' } });
    expect(model).toMatchObject({ graph: empty });
    expect(creativeAssignmentGraphWithinCp2BoundsV1(result.graph, empty)).toBe(false);
    expect(creativeAssignmentGraphWithinCp2BoundsV1(result.graph, result.graph)).toBe(true);
  });
  it('enforces both native ranges and automatic radius at the wire and mapper', () => {
    expect(getOpDefinition('shadows-highlights').params.slice(0, 2)).toMatchObject([{ min: -1, max: 1 }, { min: -1, max: 1 }]);
    for (const field of ['shadowsPermille', 'highlightsPermille']) {
      for (const amount of [-1000, 0, 1000]) {
        const value = { kind: 'shadows-highlights' as const, shadowsPermille: 0, highlightsPermille: 0, [field]: amount };
        expect(parseCreativeAssignmentOperationValueV1(value)).toEqual(value);
        expect(mapCreativeAssignmentTreatmentV1(value, 'native')).toMatchObject({ type: 'shadows-highlights', params: { shadows: value.shadowsPermille / 1000, highlights: value.highlightsPermille / 1000, radius: 0 } });
        expect(parseCreativeAssignmentCp2OperationValueV1(value)).toBeNull();
      }
      for (const amount of [-1001, 1001, .5, NaN, Infinity]) expect(parseCreativeAssignmentOperationValueV1({ kind: 'shadows-highlights', shadowsPermille: 0, highlightsPermille: 0, [field]: amount })).toBeNull();
    }
    expect(parseCreativeAssignmentOperationValueV1({ kind: 'shadows-highlights', shadowsPermille: 350, highlightsPermille: -350, radius: 0 })).toBeNull();
    expect(parseCreativeAssignmentOperationValueV1({ kind: 'shadows-highlights', shadowsPermille: 350 })).toBeNull();
  });
  it('steers both fields, preserves the other field, and keeps undo local to the draft', () => {
    const graph = draft('hdr').graph;
    const request = { ...input('more', graph), conversation: { lastChange: { before: empty, after: graph, wordings: ['hdr'] }, lastStep: { before: empty, after: graph } } };
    expect(interpretCreativeAssignmentLocallyV1(request)).toMatchObject({ graph: { operations: [{ shadowsPermille: 525, highlightsPermille: -525 }] } });
    expect(interpretCreativeAssignmentLocallyV1({ ...request, text: 'less' })).toMatchObject({ graph: { operations: [{ shadowsPermille: 233, highlightsPermille: -233 }] } });
    expect(interpretCreativeAssignmentLocallyV1({ ...request, text: 'undo that' })).toMatchObject({ graph: { operations: [{ shadowsPermille: 0, highlightsPermille: 0 }] } });
    for (const percent of [0, 50, 200]) expect(scaleCreativeAssignmentChangeV1(input('hdr', graph), { before: empty, reference: graph }, percent)).toMatchObject({ operations: [{ shadowsPermille: Math.round(350 * percent / 100), highlightsPermille: percent === 0 ? 0 : -Math.round(350 * percent / 100) }] });
    expect(draft('lift the shadows', graph).graph.operations).toMatchObject([{ shadowsPermille: 700, highlightsPermille: -350 }]);
    expect(draft('a little hdr').graph.operations).toMatchObject([{ shadowsPermille: 120, highlightsPermille: -120 }]);
    expect(draft('strong hdr').graph.operations).toMatchObject([{ shadowsPermille: 700, highlightsPermille: -700 }]);
    expect(draft('recover the highlights 35%').graph.operations).toMatchObject([{ highlightsPermille: -350 }]);
    expect(describeCreativeAssignmentDraftReplyV1({ text: 'lift the shadows', before: empty, after: draft('lift the shadows').graph })).toMatchObject({ parts: [{ quality: 'shadows', direction: 'more' }] });
  });
  it('combines moods and independent tone fields without changing older meanings', () => {
    expect(draft('noir with lifted shadows').graph.operations.map(op => op.kind)).toEqual(['brightness-contrast', 'vibrance', 'shadows-highlights']);
    expect(draft('lift shadows and recover highlights').graph.operations).toMatchObject([{ shadowsPermille: 350, highlightsPermille: -350 }]);
    expect(draft('deeper blacks').graph.operations).toMatchObject([{ kind: 'brightness-contrast', contrastPermille: 150 }]);
    expect(draft('less harsh').graph.operations.map(op => op.kind)).toEqual(['brightness-contrast', 'clarity']);
    for (const text of ['lift shadows and crush shadows', 'hdr 30%', 'recover unknown highlights', 'make the sky blue']) expect(draft(text).graph).toEqual(empty);
  });
  it('resolves numeric tone directions and saturated opposing requests honestly', () => {
    for (const [text, field, amount] of [
      ['highlights up 35%', 'highlightsPermille', 350], ['shadows down 35%', 'shadowsPermille', -350],
      ['raise highlights by 10%', 'highlightsPermille', 100], ['lower shadows by 10%', 'shadowsPermille', -100],
      ['recover highlights -20%', 'highlightsPermille', -200],
    ] as const) expect(draft(text).graph.operations[0]).toMatchObject({ [field]: amount });
    const cappedShadows = draft('lift shadows 100%').graph;
    expect(describeCreativeAssignmentDraftReplyV1({ text: 'hdr', before: cappedShadows, after: draft('hdr', cappedShadows).graph })).toMatchObject({ text: 'Lifted shadows and recovered highlights' });
    const upper = draft('highlights up 100%').graph, lower = draft('highlights down 100%').graph;
    expect(draft('highlights up and recover highlights', upper).graph).toEqual(upper);
    expect(draft('highlights down and recover highlights', lower).brief.clauses.every(clause => clause.support === 'executable')).toBe(true);
    const graph = draft('hdr').graph;
    const after = draft('less hdr', graph).graph;
    for (const [before, result] of [[graph, after], [empty, draft('less hdr').graph]] as const) {
      expect(describeCreativeAssignmentDraftReplyV1({ text: 'less hdr', before, after: result })).toMatchObject({ text: 'Less shadow lift and highlight recovery' });
    }
  });
  it('admits an accepted region but never invents a region identity', () => {
    const region = creativeAssignmentRegionFixtureV1();
    const graph = { ...empty, regions: [region] };
    expect(interpretCreativeAssignmentLocallyV1({ ...input('hdr', graph), scope: { kind: 'region', regionId: region.regionId } })).toMatchObject({ graph: { operations: [{ kind: 'shadows-highlights', scope: { kind: 'region', regionId: region.regionId } }] } });
    expect(interpretCreativeAssignmentLocallyV1({ ...input('hdr'), scope: { kind: 'region', regionId: 'missing' } })).toMatchObject({ graph: empty });
  });
  it('rejects model changes, deletion and movement of carried tone values', () => {
    const graph = draft('warmer and hdr').graph;
    const { operationOrder, ...canonical } = graph;
    expect(operationOrder).toBe('request');
    expect(creativeAssignmentGraphWithinCp2BoundsV1(structuredClone(graph), graph)).toBe(true);
    expect(creativeAssignmentGraphWithinCp2BoundsV1(graph, canonical)).toBe(false);
    expect(creativeAssignmentGraphWithinCp2BoundsV1(canonical, graph)).toBe(false);
    const changedWarmth = graph.operations.map(operation => operation.kind === 'temperature'
      ? { ...operation, temperaturePermille: 100 } : operation);
    expect(creativeAssignmentGraphWithinCp2BoundsV1({ ...graph, operations: changedWarmth }, graph)).toBe(false);
    expect(creativeAssignmentGraphWithinCp2BoundsV1(draft('hdr', graph).graph, graph)).toBe(false);
    expect(creativeAssignmentGraphWithinCp2BoundsV1({ ...graph, operations: graph.operations.slice(0, 1) }, graph)).toBe(false);
    expect(creativeAssignmentGraphWithinCp2BoundsV1({ ...graph, operations: [...graph.operations].reverse() }, graph)).toBe(false);
  });
});
