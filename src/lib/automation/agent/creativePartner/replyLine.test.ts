import { describe, expect, it } from 'vitest';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentBriefFixtureV1 } from './assignmentFixtures';
import type { CreativeAssignmentGraphV1, CreativeAssignmentSupportV1 } from './assignmentTypes';
import { CREATIVE_ASSIGNMENT_STEPS_V1, creativeAssignmentNamedTreatmentV1, interpretCreativeAssignmentLocallyV1, type CreativeAssignmentConversationV1 } from './intentCompiler';
import { CREATIVE_ASSIGNMENT_REPLY_COPY_V1, describeBalancedPhotoReplyV1, describeCreativeAssignmentDraftReplyV1, describeCreativeAssignmentHintV1 } from './replyLine';

const EMPTY: CreativeAssignmentGraphV1 = { version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), operations: [], regions: [], protection: null };
function graphFor(text: string, graph: CreativeAssignmentGraphV1 = EMPTY, conversation?: CreativeAssignmentConversationV1): CreativeAssignmentGraphV1 {
  const result = interpretCreativeAssignmentLocallyV1({ attempt: creativeAssignmentAttemptFixtureV1(), brief: { ...creativeAssignmentBriefFixtureV1(), clauses: [] },
    graph, currentDraft: null, scope: { kind: 'whole-photo' }, text, ...conversation ? { conversation } : {} });
  if (result.code !== 'interpreted') throw new Error(result.reason);
  return result.graph;
}
const draft = (text: string, before = EMPTY, conversation?: CreativeAssignmentConversationV1) =>
  describeCreativeAssignmentDraftReplyV1({ text, before, after: graphFor(text, before, conversation) });

describe('MAGIC1 L5: the reply line describes the draft from its graph', () => {
  it.each([
    ['Make it warmer', 'Warmer, +48 %'],
    ['Make it cooler', 'Cooler, −48 %'],
    ['Brighter', 'Brighter, +0.35 EV'],
    ['Darker', 'Darker, −0.35 EV'],
    ['More contrast', 'More contrast, +15 %'],
    ['More Vivid', 'More vivid, +30 %'],
    ['Sharper', 'Sharper, +90 %'],
    ['Blur it by 2 pixels', 'Blurred, 2 px'],
    ['warmer by 30%', 'Warmer, +30 %'],
    ['More contrast and brighter', 'Brighter and more contrast'],
    ['Warmer, brighter and more contrast', 'Brighter, more contrast and warmer'],
    ['make it pop', 'More pop'],
    ['less pop', 'Less pop'],
    ['Make it moody', 'Moodier'],
    ['Give it a vintage look', 'Vintage feel'],
    ['cinematic', 'Cinematic feel'],
    ['softer', 'Softer'],
    ['faded', 'Matte Fade look'],
    ['Matte Fade', 'Matte Fade look'],
  ] as const)('%s → %s', (text, line) => {
    expect(draft(text)).toEqual({ kind: 'draft', text: line, parts: expect.any(Array) });
  });
  it('names corrections as corrections, with the size the person asked for', () => {
    const warm = graphFor('Make it warmer');
    const conversation: CreativeAssignmentConversationV1 = { lastChange: { before: EMPTY, after: warm, wordings: ['Make it warmer'] }, lastStep: { before: EMPTY, after: warm } };
    expect(draft('a bit less', warm, conversation)?.text).toBe('A little less warm');
    expect(draft('less', warm, conversation)?.text).toBe('Less warm');
    expect(draft('a bit less warm', warm, conversation)?.text).toBe('A little less warm');
    expect(draft('more', warm, conversation)?.text).toBe('Warmer, +72 %');
    expect(draft('half as much', warm, conversation)?.text).toBe('Less warm');
    const cool = graphFor('Make it cooler');
    expect(draft('a bit warmer', cool)?.text).toBe('A little less cool');
  });
  it('says what an undo took back, and says so when a change changed nothing', () => {
    const warm = graphFor('Make it warmer');
    expect(describeCreativeAssignmentDraftReplyV1({ text: 'Make it warmer', before: warm, after: EMPTY, undone: true })?.text).toBe('Took back “Make it warmer”');
    expect(describeCreativeAssignmentDraftReplyV1({ text: 'warmer again', before: warm, after: warm })?.text).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.noChange);
  });
  it('lists the qualities it names as structured parts too', () => {
    expect(draft('More contrast and warmer')?.kind === 'draft' && draft('More contrast and warmer')).toMatchObject({ parts: [
      { quality: 'contrast', direction: 'more' }, { quality: 'warmth', direction: 'more' }] });
    expect(draft('More Vivid')).toMatchObject({ parts: [{ quality: 'vividness', direction: 'more' }] });
  });
  it('is deterministic and refuses unreadable graphs', () => {
    expect(draft('Make it warmer')).toEqual(draft('Make it warmer'));
    expect(describeCreativeAssignmentDraftReplyV1({ text: 'x', before: { ...EMPTY, version: 'nope' } as unknown as CreativeAssignmentGraphV1, after: EMPTY })).toBeNull();
  });
});

describe('MAGIC1 L1/L4: a hint says what to ask instead', () => {
  const warm = graphFor('Make it warmer');
  const unkept: CreativeAssignmentConversationV1 = { lastChange: { before: EMPTY, after: warm, wordings: ['Make it warmer'] }, lastStep: { before: EMPTY, after: warm } };
  const kept: CreativeAssignmentConversationV1 = { ...unkept, lastStep: null };
  const nothing: CreativeAssignmentConversationV1 = { lastChange: null, lastStep: null };
  const hint = (wording: string, support: CreativeAssignmentSupportV1, conversation: CreativeAssignmentConversationV1 | null) =>
    describeCreativeAssignmentHintV1({ unserved: [{ wording, support }], conversation });
  it.each([
    ['less', 'unsupported', nothing, 'no-last-change'],
    ['a bit more', 'unsupported', null, 'no-last-change'],
    ['undo that', 'unsupported', nothing, 'nothing-to-undo'],
    ['go back', 'unsupported', kept, 'already-kept'],
    ['Teal and Orange', 'unsupported', null, 'look-elsewhere'],
    ['Make it lomo', 'unsupported', unkept, 'look-elsewhere'],
    ['Give it a vintage film look', 'unsupported', null, 'not-understood'],
    ['yes', 'unsupported', unkept, 'not-understood'],
  ] as const)('%s', (wording, support, conversation, reason) => {
    expect(hint(wording, support, conversation)).toMatchObject({ kind: 'hint', reason });
  });
  it('words each hint in one sentence', () => {
    expect(hint('less', 'unsupported', nothing)?.text).toBe('Say what to change first, for example “Make it warmer” or “More contrast”.');
    expect(hint('Make it lomo', 'unsupported', null)?.text).toBe('“Lomo” is in Looks; Ask can’t draft that look on the photo yet.');
    expect(hint('go back', 'unsupported', kept)?.text).toBe('That change is already kept. You can undo it in History.');
    expect(hint('yes', 'unsupported', null)?.text).toBe('I can’t make that change here yet; try “Make it warmer” or “More contrast”.');
  });
  it('asks which quality when the last change named two', () => {
    const both = graphFor('More contrast and warmer');
    const conversation: CreativeAssignmentConversationV1 = { lastChange: { before: EMPTY, after: both, wordings: ['More contrast', 'warmer'] }, lastStep: { before: EMPTY, after: both } };
    expect(hint('less', 'needs-clarification', conversation)).toEqual({ kind: 'hint', reason: 'which-quality', text: 'Less of which: contrast or warmth?' });
    expect(hint('a bit more', 'needs-clarification', conversation)?.text).toBe('More of which: contrast or warmth?');
  });
  it('adds nothing where the surface already says it', () => {
    expect(hint('Make the sky bluer', 'needs-target', null)).toBeNull();
    expect(hint('Set temperature to 70%', 'needs-clarification', null)).toBeNull();
    expect(hint('undo that', 'unsupported', unkept)).toBeNull();
    expect(describeCreativeAssignmentHintV1({ unserved: [], conversation: null })).toBeNull();
  });
});


describe('everyday reply labels', () => {
  it.each([
    ['golden hour', 'goldenHour'], ['sunset glow', 'goldenHour'], ['make it look like winter', 'winter'],
    ['autumn tones', 'autumn'], ['pastel', 'pastel'], ['night look', 'night'], ['high key', 'highKey'],
    ['low key', 'lowKey'], ['noir', 'noir'], ['high contrast black and white', 'noir'],
  ] as const)('names %s from the recipe it applies', (text, property) => {
    expect(draft(text)?.text).toBe(CREATIVE_ASSIGNMENT_STEPS_V1[property].label);
  });
  it('names a tint draft rather than claiming nothing changed', () => {
    expect(draft('pink tint')).toMatchObject({ parts: [{ quality: 'tint', direction: 'more' }] });
    expect(draft('tint it green')).toMatchObject({ parts: [{ quality: 'tint', direction: 'less' }] });
    expect(draft('less yellow')?.text).toBe(`${CREATIVE_ASSIGNMENT_REPLY_COPY_V1.lessColor('yellow')}, −16 %`);
  });
  it('keeps the full description when a color correction accompanies another change', () => {
    const reply = draft('less yellow and brighter');
    expect(reply?.text).not.toContain(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.lessColor('yellow'));
    expect(reply).toMatchObject({ parts: [{ quality: 'brightness' }, { quality: 'warmth' }] });
  });
  it('gives whole Look names priority but preserves property words', () => {
    expect(creativeAssignmentNamedTreatmentV1('Cool Cinematic')).toMatchObject({ kind: 'look', look: { id: 'cool-cinema' } });
    expect(creativeAssignmentNamedTreatmentV1('vivid')).toBeNull();
    expect(creativeAssignmentNamedTreatmentV1('more dramatic')).toBeNull();
    expect(creativeAssignmentNamedTreatmentV1('Dramatic')).toMatchObject({ kind: 'look', look: { id: 'dramatic' } });
    expect(creativeAssignmentNamedTreatmentV1('make it look like film')).toBeNull();
  });
});

describe('photo-aware correction replies', () => {
  it('names the measured changes and their visible values', () => {
    const after: CreativeAssignmentGraphV1 = { ...EMPTY, operations: [
      { instanceId: 'light', scope: { kind: 'whole-photo' }, kind: 'exposure', exposureMilliEv: 400 },
      { instanceId: 'colour', scope: { kind: 'whole-photo' }, kind: 'temperature', temperaturePermille: -100, tintPermille: 0 },
    ] };
    expect(describeCreativeAssignmentDraftReplyV1({ text: 'enhance', before: EMPTY, after })?.text)
      .toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.corrected('brighter +0.4 EV, cooler −10 %'));
    expect(describeCreativeAssignmentDraftReplyV1({ text: 'enhance', before: EMPTY, after, requestedScope: { kind: 'region', regionId: 'area' } })?.text)
      .toBe(`${CREATIVE_ASSIGNMENT_REPLY_COPY_V1.corrected('brighter +0.4 EV, cooler −10 %')}. ${CREATIVE_ASSIGNMENT_REPLY_COPY_V1.wholePhotoCorrection}`);
    expect(describeCreativeAssignmentDraftReplyV1({ text: 'warmer', before: EMPTY, after })?.text)
      .not.toContain(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.corrected(''));
  });
});


it('limits an unchanged lighting or colour reply to the requested correction', () => {
  expect(describeBalancedPhotoReplyV1().text).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.balancedPhoto);
  expect(describeBalancedPhotoReplyV1('light').text).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.balancedLight);
  expect(describeBalancedPhotoReplyV1('colour').text).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.balancedColour);
});
