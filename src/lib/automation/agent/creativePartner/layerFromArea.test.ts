import { describe, expect, it } from 'vitest';
import type { CreativeAssignmentAttemptV1, CreativeAssignmentGraphV1, CreativeAssignmentRegionV1, CreativeAssignmentScopeV1, CreativeAssignmentSourceV1 } from './assignmentTypes';
import { parseCreativeAssignmentGraphV1 } from './assignmentValidation';
import { creativeAssignmentOperationSupportV1 } from './capabilityRelease';
import { interpretCreativeAssignmentLocallyV1, readCreativeAssignmentLayerFromAreaV1 } from './intentCompiler';
import { CREATIVE_ASSIGNMENT_REPLY_COPY_V1, creativeAssignmentHistoryLabelV1, describeCreativeAssignmentDraftReplyV1, describeCreativeAssignmentFallbackHintV1, describeCreativeAssignmentHintV1 } from './replyLine';

// The real on-device interpreter, reply and capability readers on a 1500 × 1000 photo with a drawn area; nothing stubbed.
const WIDTH = 1500, HEIGHT = 1000, DIGEST = 'b'.repeat(64);
const source: CreativeAssignmentSourceV1 = { documentId: 'area-photo', revision: 0, replacementEpoch: 0, historyEpoch: 0, resourceGeneration: 1,
  rendererGeneration: 1, width: WIDTH, height: HEIGHT, sourceDigest: DIGEST, sourceDigestAlgorithm: 'sha256-native-source-v1', sourceTier: 'S0' };
const region: CreativeAssignmentRegionV1 = { regionId: 'area', acceptanceId: 'area-acceptance', source, referenceBranchId: 'branch', referenceFrameId: 'frame',
  width: WIDTH, height: HEIGHT, mapping: 'identity-v1', maskGeneration: 0, maskDigest: `a8:${WIDTH}x${HEIGHT}:${WIDTH * HEIGHT}:1:255`, provenance: 'drawn', polarity: 'edit-inside' };
const attempt: CreativeAssignmentAttemptV1 = { sessionId: 'session', assignmentId: 'assignment', intentRevision: 1, workEpoch: 1, attemptId: 'attempt',
  source, parentBranchId: null, origin: 'local' };
const inArea: CreativeAssignmentScopeV1 = { kind: 'region', regionId: region.regionId };

function interpret(text: string, area = true, operations: CreativeAssignmentGraphV1['operations'] = []) {
  const result = interpretCreativeAssignmentLocallyV1({
    attempt, currentDraft: null, scope: area ? inArea : { kind: 'whole-photo' }, text,
    brief: { version: 'creative-assignment-v1', assignmentId: 'assignment', originalText: text, intentRevision: 1, involvement: 'collaborate', context: null, clauses: [] },
    graph: { version: 'creative-assignment-graph-v1', sourceDigest: DIGEST, operations, regions: area ? [region] : [], protection: null },
    ...(area ? { hasMarkedTarget: true } : {}),
  });
  if (result.code !== 'interpreted') throw new Error(`${text}: ${result.reason}`);
  return { supports: result.brief.clauses.map(clause => clause.support), operations: result.graph.operations, clauses: result.brief.clauses };
}

describe('a marked area onto its own layer', () => {
  it.each([
    'lift this', 'Lift it.', 'lift this out', 'lift this to its own layer', 'lift this onto a new layer', 'put this on its own layer',
    'put it on a new layer', 'put this on a separate layer', 'move this to its own layer', 'cut this out onto a layer', 'cut this out to its own layer',
    'cut this onto a new layer', 'cut out this part onto a new layer', 'separate this onto its own layer', 'Put it on its own layer', 'lift the face', 'put the logo on its own layer',
  ])('“%s” lifts the marked area', text => {
    expect(readCreativeAssignmentLayerFromAreaV1(text)).toBe('lift');
    const read = interpret(text);
    expect(read.supports).toEqual(['executable']);
    expect(read.operations).toEqual([expect.objectContaining({ kind: 'layer-from-area', cut: 1, scope: inArea })]);
  });

  it.each([
    'duplicate this', 'Duplicate it', 'duplicate this area', 'duplicate this part', 'duplicate this onto a new layer', 'copy this to a new layer',
    'copy this onto its own layer', 'copy the selection to a new layer', 'make a copy of this', 'duplicate the plate', 'put a copy of this on a new layer',
  ])('“%s” duplicates the marked area', text => {
    expect(readCreativeAssignmentLayerFromAreaV1(text)).toBe('copy');
    const read = interpret(text);
    expect(read.supports).toEqual(['executable']);
    expect(read.operations).toEqual([expect.objectContaining({ kind: 'layer-from-area', cut: 0, scope: inArea })]);
  });

  it.each(['lift the shadows', 'lift the shadows here', 'copy the colour from here', 'duplicate the layer', 'make it lighter', 'lift the blacks', 'lift the highlights', 'lift the midtones', 'duplicate the photo', 'put the photo on a new layer'])(
    '“%s” is not a new layer', text => expect(readCreativeAssignmentLayerFromAreaV1(text)).toBeNull());

  it.each(['lift this', 'duplicate this', 'put this on its own layer'])('“%s” without a marked area asks for one', text => {
    const read = interpret(text, false);
    expect(read.supports).toEqual(['needs-target']);
    expect(read.operations).toEqual([]);
  });

  it('is never drafted with other edits, on the whole photo, or by a model', () => {
    const graph = (operations: CreativeAssignmentGraphV1['operations']) => parseCreativeAssignmentGraphV1({ version: 'creative-assignment-graph-v1', sourceDigest: DIGEST, operations, regions: [region], protection: null })!;
    const blur = { kind: 'gaussian-blur', stdDevMilliPixels: 4000, instanceId: 'blur', scope: inArea } as const;
    const op = { kind: 'layer-from-area', cut: 1 } as const;
    expect(creativeAssignmentOperationSupportV1({ operation: op, scope: inArea, graph: graph([]), source, attemptOrigin: 'local' })).toBe('executable');
    expect(creativeAssignmentOperationSupportV1({ operation: op, scope: inArea, graph: graph([blur]), source, attemptOrigin: 'local' })).toBe('guided');
    expect(creativeAssignmentOperationSupportV1({ operation: op, scope: { kind: 'whole-photo' }, graph: graph([]), source, attemptOrigin: 'local' })).toBe('guided');
    expect(creativeAssignmentOperationSupportV1({ operation: op, scope: inArea, graph: graph([]), source, attemptOrigin: 'model' })).toBe('guided');
  });

  it('the draft reply and History label say what Keep does', () => {
    const graph = (cut: 0 | 1 | null): CreativeAssignmentGraphV1 => ({ version: 'creative-assignment-graph-v1', sourceDigest: DIGEST, regions: [region], protection: null,
      operations: cut === null ? [] : [{ kind: 'layer-from-area', cut, instanceId: 'layer', scope: inArea }] });
    expect(describeCreativeAssignmentDraftReplyV1({ text: 'lift this', before: graph(null), after: graph(1) })?.text).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.liftedToLayer);
    expect(describeCreativeAssignmentDraftReplyV1({ text: 'duplicate this', before: graph(null), after: graph(0) })?.text).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.duplicatedArea);
    expect(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.liftedToLayer === 'Lifted to a new layer.').toBe(true);
    expect(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.duplicatedArea === 'Duplicated the area.').toBe(true);
    expect(creativeAssignmentHistoryLabelV1(graph(1))).toMatch(/lifted to a new layer/iu);
    expect(creativeAssignmentHistoryLabelV1(graph(0))).toMatch(/duplicated the area/iu);
  });

  it.each(['move this to the left', 'make this bigger', 'make it a bit smaller'])('“%s” says it cannot move or resize yet and how to do it by hand', text => {
    const read = interpret(text);
    const hint = describeCreativeAssignmentHintV1({ conversation: null, requestText: text,
      unserved: read.clauses.map(clause => ({ wording: clause.wording, support: clause.support, operation: clause.operation, scope: clause.scope })) });
    expect(hint?.text).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nearestMoveResize);
  });

  it('with nothing marked, “make it bigger” names Image Size instead of moving a part', () => {
    const read = interpret('make it bigger', false);
    expect(describeCreativeAssignmentFallbackHintV1(read.clauses).text).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nearestSize);
  });

  it.each(['sharpen the label', 'more contrast on the label', 'brighten the logo'])('“%s” asks for the area', text => {
    const read = interpret(text, false);
    expect(read.clauses.map(clause => clause.support)).toEqual(['needs-target']);
  });

  it.each(['remove the logo', 'add my logo in the corner'])('“%s” is not a look on a marked part', text => {
    expect(interpret(text, false).clauses.map(clause => clause.support)).not.toContain('needs-target');
  });
});
