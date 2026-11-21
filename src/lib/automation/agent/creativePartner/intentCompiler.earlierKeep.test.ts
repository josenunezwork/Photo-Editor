import { describe, expect, it } from 'vitest';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentBriefFixtureV1 } from './assignmentFixtures';
import type { CreativeAssignmentGraphV1 } from './assignmentTypes';
import {
  creativeAssignmentFollowUpV1, interpretCreativeAssignmentLocallyV1,
  type CreativeAssignmentConversationV1, type CreativeAssignmentEarlierKeepV1,
} from './intentCompiler';
import { readCreativeAssignmentEarlierReferenceV1 } from './earlierKeepWords';
import { CREATIVE_ASSIGNMENT_REPLY_COPY_V1, describeAlreadySatisfiedReplyV1 } from './replyLine';

const EMPTY: CreativeAssignmentGraphV1 = {
  version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), operations: [], regions: [], protection: null,
};
const WARM_KEPT = (onPhoto: boolean): CreativeAssignmentEarlierKeepV1 => ({
  operations: [{ kind: 'temperature', temperaturePermille: 480, tintPermille: 0 }],
  wordings: ['warmer'], onPhoto,
});
const NO_CHANGE: CreativeAssignmentConversationV1 = { lastChange: null, lastStep: null, firstStep: null, baselineGraph: EMPTY };

function interpret(text: string, earlierKeep: CreativeAssignmentEarlierKeepV1 | null, conversation: CreativeAssignmentConversationV1 = NO_CHANGE) {
  const result = interpretCreativeAssignmentLocallyV1({
    attempt: creativeAssignmentAttemptFixtureV1(),
    brief: { ...creativeAssignmentBriefFixtureV1(), originalText: text, clauses: [] },
    graph: EMPTY, currentDraft: null, scope: { kind: 'whole-photo' }, text,
    conversation: { ...conversation, earlierKeep },
  });
  if (result.code !== 'interpreted') throw new Error(`${text}: ${result.reason}`);
  return result;
}
const value = (result: ReturnType<typeof interpret>, kind: string, field: string): number | undefined => {
  const operation = result.graph.operations.find(item => item.kind === kind) as Record<string, unknown> | undefined;
  return operation?.[field] as number | undefined;
};
const supports = (result: ReturnType<typeof interpret>) => result.brief.clauses.map(clause => [clause.wording, clause.support]);

describe('words that point back at an earlier visit', () => {
  it.each([
    ['a bit warmer than last time', 'a bit warmer'],
    ['Brighter than before.', 'brighter'],
    ['less contrast compared to last time', 'less contrast'],
    ["undo last time's look", 'undo the look'],
  ])('%s reads as %s', (text, rest) => {
    expect(readCreativeAssignmentEarlierReferenceV1(text)).toEqual({ same: false, text: rest });
  });
  it.each(['same as before', 'the same look as last time', 'same edit again', 'like last time'])('%s asks for the kept look again', text => {
    expect(readCreativeAssignmentEarlierReferenceV1(text)?.same).toBe(true);
  });
  it('leaves ordinary wording alone, including the undo phrase "back to before"', () => {
    expect(readCreativeAssignmentEarlierReferenceV1('warmer')).toBeNull();
    expect(readCreativeAssignmentEarlierReferenceV1('go back to before')).toBeNull();
    // More words after the reference change its meaning: nothing is stripped.
    expect(readCreativeAssignmentEarlierReferenceV1('warmer than before the crop')).toBeNull();
  });
  it('reads "remove the edit from last time" and "a bit more than last time" as follow-ups', () => {
    expect(creativeAssignmentFollowUpV1('remove the edit from last time')?.kind).toBe('undo');
    // A named look is an undo only in context, against what it would undo.
    expect(creativeAssignmentFollowUpV1('undo the warm look')).toBeNull();
    expect(creativeAssignmentFollowUpV1('a bit more than last time')).toEqual({ kind: 'more', small: true });
  });
});

describe('a reopened photo builds on what it kept', () => {
  it('stacks "a bit warmer than last time" on the kept warmth the photo still carries', () => {
    expect(value(interpret('a bit warmer than last time', WARM_KEPT(true)), 'temperature', 'temperaturePermille')).toBe(160);
  });
  it('starts from the kept warmth when the photo no longer carries it', () => {
    expect(value(interpret('a bit warmer than last time', WARM_KEPT(false)), 'temperature', 'temperaturePermille')).toBe(640);
  });
  it('keeps the rest of the earlier look when one quality is stepped from it', () => {
    const earlier: CreativeAssignmentEarlierKeepV1 = { operations: [
      { kind: 'temperature', temperaturePermille: 480, tintPermille: 0 }, { kind: 'exposure', exposureMilliEv: 300 },
    ], wordings: ['warmer and brighter'], onPhoto: false };
    const result = interpret('warmer than last time', earlier);
    expect(value(result, 'temperature', 'temperaturePermille')).toBe(960);
    expect(value(result, 'exposure', 'exposureMilliEv')).toBe(300);
  });
  it('reads "same as before but brighter" as already done plus brighter while the look is on the photo', () => {
    const result = interpret('same as before but brighter', WARM_KEPT(true));
    expect(supports(result)).toEqual([['brighter', 'executable']]);
    expect(value(result, 'temperature', 'temperaturePermille')).toBeUndefined();
    expect(value(result, 'exposure', 'exposureMilliEv')).toBeGreaterThan(0);
  });
  it('answers a bare "same as before" on a photo that still carries the look by saying so', () => {
    expect(supports(interpret('same as before', WARM_KEPT(true)))).toEqual([['same as before', 'already-satisfied']]);
    expect(describeAlreadySatisfiedReplyV1('same as before')?.text).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.alreadyKeptLook);
  });
  it.each(['same as before on this photo', 'the same look as last time for this photo'])('recognizes the current-photo wording “%s”', text => {
    expect(readCreativeAssignmentEarlierReferenceV1(text)?.thisPhoto).toBe(true);
    expect(supports(interpret(text, WARM_KEPT(true))).map(([, support]) => support)).toEqual(['already-satisfied']);
    expect(describeAlreadySatisfiedReplyV1(text)?.text).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.alreadyKeptLook);
  });
  it('puts the kept look back for "same as before but brighter" when the photo lost it', () => {
    const result = interpret('same as before but brighter', WARM_KEPT(false));
    expect(value(result, 'temperature', 'temperaturePermille')).toBe(480);
    expect(value(result, 'exposure', 'exposureMilliEv')).toBeGreaterThan(0);
  });
  it('never drafts a counter-step for "undo the warm look": stacked inverses do not restore the photo', () => {
    const result = interpret('undo the warm look', WARM_KEPT(true));
    expect(result.graph.operations).toEqual([]);
    expect(supports(result)).toEqual([['undo the warm look', 'unsupported']]);
  });
  it.each(['get rid of the vignette effect', 'drop the grain filter', 'remove the sepia look'])('"%s" never takes back a remembered warm Keep', text => {
    const withMemory = interpret(text, WARM_KEPT(true));
    expect(value(withMemory, 'temperature', 'temperaturePermille')).toBeUndefined();
    expect(supports(withMemory)).toEqual(supports(interpret(text, null)));
  });
  it('"undo the warm look" does not take back a remembered Keep that moved other qualities', () => {
    const brightAndSaturated: CreativeAssignmentEarlierKeepV1 = { operations: [
      { kind: 'exposure', exposureMilliEv: 300 }, { kind: 'vibrance', vibrancePermille: 0, saturationPermille: 200 },
    ], wordings: ['brighter and more saturated'], onPhoto: true };
    const result = interpret('undo the warm look', brightAndSaturated);
    expect(result.graph.operations).toEqual([]);
    expect(supports(result)).toEqual(supports(interpret('undo the warm look', null)));
  });
  it('keeps a remembered clarity radius when stepping its amount', () => {
    const clarity: CreativeAssignmentEarlierKeepV1 = { operations: [{ kind: 'clarity', amountPermille: 200, radiusPixels: 24 }], wordings: ['more clarity'], onPhoto: true };
    expect(value(interpret('a bit more', clarity), 'clarity', 'radiusPixels')).toBe(24);
    expect(value(interpret('a bit more', clarity), 'clarity', 'amountPermille')).toBe(50);
  });
  it('steers only the named quality on a reopened photo with a compound Keep', () => {
    const earlier: CreativeAssignmentEarlierKeepV1 = { operations: [
      { kind: 'temperature', temperaturePermille: 480, tintPermille: 150 },
      { kind: 'exposure', exposureMilliEv: 300 },
    ], wordings: ['warmer and brighter'], onPhoto: true };
    const result = interpret('less on the warmth', earlier);
    expect(result.graph.operations).toEqual([
      expect.objectContaining({ kind: 'temperature', temperaturePermille: -160, tintPermille: 0 }),
    ]);
  });
  it('has nothing to undo when the photo no longer carries the kept look', () => {
    const result = interpret('undo the warm look', WARM_KEPT(false));
    expect(result.graph.operations).toEqual([]);
    expect(supports(result)).toEqual([['undo the warm look', 'already-satisfied']]);
  });
  it.each([
    ['a bit more', 120], ['less', -160], ['half that', -240], ['double it', 480],
  ])('steers "%s" by the kept change', (text, stacked) => {
    expect(value(interpret(text, WARM_KEPT(true)), 'temperature', 'temperaturePermille')).toBe(stacked);
  });
  it('refers to this visit\'s own change once there is one', () => {
    const change = { before: EMPTY, after: { ...EMPTY, operations: [{ instanceId: 'owned-1-0', kind: 'exposure', scope: { kind: 'whole-photo' }, exposureMilliEv: 400 }] } } as const;
    const result = interpret('a bit more', WARM_KEPT(true), { ...NO_CHANGE, lastChange: { ...change, wordings: ['brighter'] }, lastStep: change });
    expect(value(result, 'temperature', 'temperaturePermille')).toBeUndefined();
    expect(value(result, 'exposure', 'exposureMilliEv')).toBe(500);
  });
  it('without memory, "than last time" is emphasis and "same as before" is not understood', () => {
    expect(value(interpret('a bit warmer than last time', null), 'temperature', 'temperaturePermille')).toBe(160);
    expect(supports(interpret('same as before', null))).toEqual([['same as before', 'unsupported']]);
  });
});
