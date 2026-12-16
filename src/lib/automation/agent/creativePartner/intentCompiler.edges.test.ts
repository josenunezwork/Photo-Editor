import { describe, expect, it } from 'vitest';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentBriefFixtureV1, creativeAssignmentRegionFixtureV1 } from './assignmentFixtures';
import type { CreativeAssignmentStageRequestV1 } from './assignmentPorts';
import type { CreativeAssignmentGraphV1 } from './assignmentTypes';
import { creativeAssignmentFollowUpV1, creativeAssignmentGraphsLookAlikeV1, interpretCreativeAssignmentLocallyV1, type CreativeAssignmentConversationV1 } from './intentCompiler';

const EMPTY: CreativeAssignmentGraphV1 = { version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), operations: [], regions: [], protection: null };
type Input = CreativeAssignmentStageRequestV1 & { text: string; conversation?: CreativeAssignmentConversationV1 | null };
function request(text: string, graph: CreativeAssignmentGraphV1 = EMPTY, conversation?: CreativeAssignmentConversationV1 | null, revision = 1): Input {
  return { attempt: { ...creativeAssignmentAttemptFixtureV1(), intentRevision: revision },
    brief: { ...creativeAssignmentBriefFixtureV1(), originalText: text, clauses: [], intentRevision: revision },
    graph, currentDraft: null, scope: { kind: 'whole-photo' }, text, ...conversation === undefined ? {} : { conversation } };
}
function interpret(input: Input) {
  const result = interpretCreativeAssignmentLocallyV1(input);
  if (result.code !== 'interpreted') throw new Error(`${input.text}: ${result.reason}`);
  return result;
}
const ops = (text: string, graph: CreativeAssignmentGraphV1 = EMPTY, conversation?: CreativeAssignmentConversationV1 | null) =>
  interpret(request(text, graph, conversation)).graph.operations.map(({ instanceId: _id, scope: _scope, ...value }) => value);
const clauses = (text: string, graph: CreativeAssignmentGraphV1 = EMPTY, conversation?: CreativeAssignmentConversationV1 | null) =>
  interpret(request(text, graph, conversation)).brief.clauses.map(clause => [clause.wording, clause.support] as const);

describe('MAGIC1 L2 item 1: conversational words at a clause edge never change what it asks', () => {
  const warmth = [{ kind: 'temperature', temperaturePermille: 480, tintPermille: 0 }];
  it.each([
    'and warmer', 'And warmer.', 'also warmer', 'then warmer', 'now warmer', 'ok warmer', 'okay, warmer', 'please make it warmer',
    'can you make it warmer', 'could you make it warmer?', 'I want it warmer', 'I’d like it warmer', "let's make it warmer", 'lets make it warmer',
    'just warmer', 'try warmer', 'try making it warmer', 'and try warmer', 'warmer please', 'warmer, please', 'warmer thanks', 'warmer, thank you!', 'ok can you please make it warmer thanks',
    'so, and warmer',
  ])('"%s" reads as "warmer"', text => {
    expect(ops(text)).toEqual(warmth);
    expect(clauses(text).map(([, support]) => support)).toEqual(['executable']);
  });

  it('keeps the person’s own wording on the clause', () => {
    expect(clauses('and warmer')).toEqual([['and warmer', 'executable']]);
  });

  it('strips per clause, so a filler-only piece is not a clause of its own', () => {
    expect(clauses('ok, warmer, thanks').map(([wording]) => wording)).toEqual(['warmer']);
    expect(clauses('warmer and then brighter').map(([wording, support]) => [wording, support])).toEqual([['warmer', 'executable'], ['then brighter', 'executable']]);
    expect(clauses('ok, same but less', ...(() => {
      const first = interpret(request('Make it warmer'));
      const change = { before: EMPTY, after: first.graph };
      return [first.graph, { lastChange: { ...change, wordings: ['Make it warmer'] }, lastStep: change }] as const;
    })()).map(([, support]) => support)).toEqual(['executable']);
  });

  it('reads follow-ups through the same edges', () => {
    expect(creativeAssignmentFollowUpV1('and a bit less')).toEqual({ kind: 'less', small: true });
    expect(creativeAssignmentFollowUpV1('ok undo that please')).toEqual({ kind: 'undo', small: false });
    expect(creativeAssignmentFollowUpV1('can you go back')).toEqual({ kind: 'undo', small: false });
    expect(creativeAssignmentFollowUpV1('undo')).toEqual({ kind: 'undo', small: false });
    expect(creativeAssignmentFollowUpV1('not that')).toEqual({ kind: 'undo', small: false });
    expect(creativeAssignmentFollowUpV1('Not that.')).toEqual({ kind: 'undo', small: false });
    expect(creativeAssignmentFollowUpV1('no, not that')).toEqual({ kind: 'undo', small: false });
    expect(creativeAssignmentFollowUpV1('not that one')).toEqual({ kind: 'undo', small: false });
    expect(creativeAssignmentFollowUpV1('not that strong')).toEqual({ kind: 'less', small: false });
    expect(creativeAssignmentFollowUpV1('also more')).toEqual({ kind: 'more', small: false });
  });

  it('keeps "a bit" at the end: it asks for the small step', () => {
    expect(ops('warmer a bit')).toEqual([{ kind: 'temperature', temperaturePermille: 160, tintPermille: 0 }]);
    expect(ops('and warmer a bit please')).toEqual([{ kind: 'temperature', temperaturePermille: 160, tintPermille: 0 }]);
  });

  it('strips only whole words at the edges, never content in the middle or a word that merely starts with filler', () => {
    // "now" in the middle and at the end is content the grammar does not know: still unmet, never eaten.
    expect(clauses('make it look like now')).toEqual([['make it look like now', 'unsupported']]);
    expect(clauses('warmer now than before').map(([, support]) => support)).toEqual(['needs-clarification']);
    // Words that begin with a filler word are not that word.
    expect(clauses('andes warmer').map(([, support]) => support)).toEqual(['needs-clarification']);
    expect(clauses('justly warmer').map(([, support]) => support)).toEqual(['needs-clarification']);
    expect(clauses('warmer pleased').map(([, support]) => support)).toEqual(['needs-clarification']);
    for (const text of ['andwarmer', 'nowarmer', 'warmerplease', 'warmerthanks']) expect(clauses(text).map(([, support]) => support), text).toEqual(['unsupported']);
    // A submission that is nothing but filler stays one unmet clause, answered rather than dropped.
    expect(clauses('ok')).toEqual([['ok', 'unsupported']]);
    expect(clauses('thanks')).toEqual([['thanks', 'unsupported']]);
  });
});

describe('MAGIC1 L2 item 3: whether two graphs make the same photo', () => {
  const op = (value: object, instanceId = 'owned-1') => ({ ...value, instanceId, scope: { kind: 'whole-photo' as const } }) as CreativeAssignmentGraphV1['operations'][number];
  const graph = (...operations: CreativeAssignmentGraphV1['operations']) => ({ ...EMPTY, operations });
  it('reads an absent treatment as neutral and ignores shape at zero amount', () => {
    expect(creativeAssignmentGraphsLookAlikeV1(EMPTY, graph(op({ kind: 'temperature', temperaturePermille: 0, tintPermille: 0 })))).toBe(true);
    expect(creativeAssignmentGraphsLookAlikeV1(EMPTY, graph(op({ kind: 'clarity', amountPermille: 0, radiusPixels: 30 })))).toBe(true);
    expect(creativeAssignmentGraphsLookAlikeV1(graph(op({ kind: 'clarity', amountPermille: 0, radiusPixels: 3 })), graph(op({ kind: 'clarity', amountPermille: 0, radiusPixels: 30 }, 'other')))).toBe(true);
  });
  it('tells apart a different amount, and a different shape where the treatment does something', () => {
    expect(creativeAssignmentGraphsLookAlikeV1(EMPTY, graph(op({ kind: 'temperature', temperaturePermille: 1, tintPermille: 0 })))).toBe(false);
    expect(creativeAssignmentGraphsLookAlikeV1(graph(op({ kind: 'clarity', amountPermille: 150, radiusPixels: 8 })), graph(op({ kind: 'clarity', amountPermille: 150, radiusPixels: 30 })))).toBe(false);
    expect(creativeAssignmentGraphsLookAlikeV1(graph(op({ kind: 'sharpen', stdDevMilliPixels: 750, scalePermille: 900, thresholdPermille: 0 })),
      graph(op({ kind: 'sharpen', stdDevMilliPixels: 750, scalePermille: 900, thresholdPermille: 20 })))).toBe(false);
  });
});

describe('MAGIC1 L2 item 3: an area counts while something works in it', () => {
  it('tells apart a held protection and a look in an area, not an area with every look at zero', () => {
    const region = creativeAssignmentRegionFixtureV1();
    const withRegion = { ...EMPTY, regions: [region] };
    const scope = { kind: 'region' as const, regionId: region.regionId };
    const inArea = (value: object) => ({ ...withRegion, operations: [{ ...value, instanceId: 'owned-1', scope } as CreativeAssignmentGraphV1['operations'][number]] });
    expect(creativeAssignmentGraphsLookAlikeV1(EMPTY, withRegion)).toBe(true);
    expect(creativeAssignmentGraphsLookAlikeV1(EMPTY, inArea({ kind: 'exposure', exposureMilliEv: 0 }))).toBe(true);
    expect(creativeAssignmentGraphsLookAlikeV1(EMPTY, inArea({ kind: 'exposure', exposureMilliEv: 10 }))).toBe(false);
    const other = { ...inArea({ kind: 'exposure', exposureMilliEv: 10 }), regions: [{ ...region, acceptanceId: 'acceptance-other' }] };
    expect(creativeAssignmentGraphsLookAlikeV1(inArea({ kind: 'exposure', exposureMilliEv: 10 }), other)).toBe(false);
    // A new layer has no amount to be at zero, and lifting is not copying.
    expect(creativeAssignmentGraphsLookAlikeV1(EMPTY, inArea({ kind: 'layer-from-area', cut: 0 }))).toBe(false);
    expect(creativeAssignmentGraphsLookAlikeV1(inArea({ kind: 'layer-from-area', cut: 1 }), inArea({ kind: 'layer-from-area', cut: 0 }))).toBe(false);
    expect(creativeAssignmentGraphsLookAlikeV1(inArea({ kind: 'exposure', exposureMilliEv: 10 }), { ...inArea({ kind: 'exposure', exposureMilliEv: 10 }), operations: [...inArea({ kind: 'exposure', exposureMilliEv: 10 }).operations, ...inArea({ kind: 'layer-from-area', cut: 0 }).operations] })).toBe(false);
    expect(creativeAssignmentGraphsLookAlikeV1(withRegion, { ...withRegion, protection: { regionId: region.regionId, referenceBranchId: 'branch-1', referenceFrameId: 'frame-1', referenceGraphDigest: 'c'.repeat(64) } })).toBe(false);
    expect(creativeAssignmentGraphsLookAlikeV1(withRegion, { ...withRegion })).toBe(true);
  });
});
