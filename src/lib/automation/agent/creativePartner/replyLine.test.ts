import { describe, expect, it } from 'vitest';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentBriefFixtureV1, creativeAssignmentRegionFixtureV1 } from './assignmentFixtures';
import { COLOR_NEUTRAL } from './colorTreatments';
import { prepareSubjectRecolor, readSubjectRecolor } from './regions/subjectRecolor';
import type { CreativeAssignmentGraphV1, CreativeAssignmentOperationValueV1, CreativeAssignmentSupportV1 } from './assignmentTypes';
import { CREATIVE_ASSIGNMENT_STEPS_V1, creativeAssignmentNamedTreatmentV1, interpretCreativeAssignmentLocallyV1, type CreativeAssignmentConversationV1 } from './intentCompiler';
import {
  CREATIVE_ASSIGNMENT_REPLY_COPY_V1, creativeAssignmentHistoryLabelV1, describeAlreadySatisfiedReplyV1, describeBalancedPhotoReplyV1,
  describeCreativeAssignmentDraftReplyV1, describeCreativeAssignmentFallbackHintV1, describeCreativeAssignmentGraphSummaryV1, describeCreativeAssignmentHintV1,
  nameCreativeAssignmentKeepV1,
} from './replyLine';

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
    ['faded', 'Applied the Matte Fade look.'],
    ['Matte Fade', 'Applied the Matte Fade look.'],
  ] as const)('%s → %s', (text, line) => {
    expect(draft(text)).toEqual({ kind: 'draft', text: line, parts: expect.any(Array) });
  });
  it('never answers a forward request with the opposite label', () => {
    const once = graphFor('make it pop');
    const strong = graphFor('make it pop', graphFor('make it pop', once));
    const reply = describeCreativeAssignmentDraftReplyV1({ text: 'make it pop', before: strong, after: once })?.text;
    expect(reply).not.toBe('Less pop');
    expect(reply).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.recipeEased('More pop'));
    expect(describeCreativeAssignmentDraftReplyV1({ text: 'less pop', before: strong, after: once })?.text).toBe('Less pop');
    // "too" alone is not a request for less: "make it pop too" is still a forward request.
    expect(describeCreativeAssignmentDraftReplyV1({ text: 'make it pop too', before: strong, after: once })?.text).not.toBe('Less pop');
    expect(describeCreativeAssignmentDraftReplyV1({ text: 'that is too much pop', before: strong, after: once })?.text).toBe('Less pop');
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
    expect(describeCreativeAssignmentDraftReplyV1({ text: 'Make it warmer', before: warm, after: EMPTY, undone: true })?.text).toBe('Undid the warming.');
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
    expect(hint('Make it lomo', 'unsupported', null)?.text).toBe('Choose Lomo in Looks; Ask can’t draft that look on the photo yet.');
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
    expect(creativeAssignmentNamedTreatmentV1('make it look like film')).toEqual({ kind: 'recipe', label: 'Film look' });
    expect(draft('make it look like film')?.text).toBe('Film look');
    expect(draft('make it look more appetizing')?.text).toBe('More appetizing');
    expect(draft('more moody and cinematic')?.text).toBe('Moodier and cinematic feel');
  });
});

describe('photo-aware correction replies', () => {
  it.each(['fix the colour cast', 'remove the colour cast'])('offers a Point action after an inconclusive "%s"', wording => {
    expect(describeCreativeAssignmentFallbackHintV1([{ support: 'needs-target', wording }])).toMatchObject({
      reason: 'needs-area', text: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.pointForColourCast,
    });
  });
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
  expect(describeAlreadySatisfiedReplyV1('Make it brighter')?.text).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.alreadyBright);
  expect(describeAlreadySatisfiedReplyV1('too dark')?.text).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.alreadyBright);
  expect(describeAlreadySatisfiedReplyV1('Make it darker')?.text).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.alreadyDark);
  expect(describeAlreadySatisfiedReplyV1('Increase contrast')?.text).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.alreadyHighContrast);
  expect(describeAlreadySatisfiedReplyV1('too flat')?.text).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.alreadyHighContrast);
  expect(describeAlreadySatisfiedReplyV1('make the colours pop')?.text).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.alreadyVivid);
  expect(describeAlreadySatisfiedReplyV1('fix the colour cast')?.text).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.balancedColour);
  expect(describeAlreadySatisfiedReplyV1('correct the color cast')?.text).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.balancedColour);
  expect(describeAlreadySatisfiedReplyV1('clear any cast')?.text).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.balancedColour);
  expect(describeAlreadySatisfiedReplyV1('fix fluorescent cast')?.text).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.balancedColour);
  expect(describeAlreadySatisfiedReplyV1('Make it warmer')).toBeNull();
});


describe('computed subject and background replies', () => {
  const region = { ...creativeAssignmentRegionFixtureV1(), provenance: 'local-match' as const };
  const regional = (operation: CreativeAssignmentOperationValueV1): CreativeAssignmentGraphV1 => ({ ...EMPTY,
    regions: [region], operations: [{ ...operation, instanceId: 'regional', scope: { kind: 'region', regionId: region.regionId } }] });
  it.each([
    ['blur the background', { kind: 'gaussian-blur', stdDevMilliPixels: 3800 }, 'Blurred the background (3.8 px).'],
    ['darken the background', { kind: 'exposure', exposureMilliEv: -350 }, 'Made the background darker, −0.35 EV.'],
    ['brighten the subject', { kind: 'exposure', exposureMilliEv: 350 }, 'Made the subject brighter, +0.35 EV.'],
    ['brighten the face', { kind: 'exposure', exposureMilliEv: 350 }, 'Made the face brighter, +0.35 EV.'],
    ['brighten just the face', { kind: 'exposure', exposureMilliEv: 350 }, 'Made the face brighter, +0.35 EV.'],
    ['make the background white', { kind: 'color-fill', redByte: 255, greenByte: 255, blueByte: 255, opacityPermille: 1000, transparentPermille: 0 }, 'Made the background white.'],
    ['make the background light grey', { kind: 'color-fill', redByte: 226, greenByte: 228, blueByte: 231, opacityPermille: 1000, transparentPermille: 0 }, 'Made the background light grey.'],
    ['make the background light pink', { kind: 'color-fill', redByte: 245, greenByte: 195, blueByte: 216, opacityPermille: 1000, transparentPermille: 0 }, 'Made the background light pink.'],
    ['make the background light blue', { kind: 'color-fill', redByte: 161, greenByte: 192, blueByte: 235, opacityPermille: 1000, transparentPermille: 0 }, 'Made the background light blue.'],
    ['make the background pale yellow', { kind: 'color-fill', redByte: 251, greenByte: 232, blueByte: 170, opacityPermille: 1000, transparentPermille: 0 }, 'Made the background pale yellow.'],
    ['make the background transparent', { kind: 'color-fill', redByte: 0, greenByte: 0, blueByte: 0, opacityPermille: 1000, transparentPermille: 1000 }, 'Made the background transparent.'],
    ['colour pop', { kind: 'vibrance', vibrancePermille: 0, saturationPermille: -1000 }, 'Made the background black and white.'],
  ] satisfies readonly (readonly [string, CreativeAssignmentOperationValueV1, string])[])('names the computed target for %s', (text, operation, expected) => {
    expect(describeCreativeAssignmentDraftReplyV1({ text, before: EMPTY, after: regional(operation) })?.text).toBe(expected);
    const whole: CreativeAssignmentGraphV1 = { ...EMPTY, operations: [{ ...operation, instanceId: 'whole', scope: { kind: 'whole-photo' } }] };
    const reply = describeCreativeAssignmentDraftReplyV1({ text, before: EMPTY, after: whole });
    expect(reply?.text).not.toMatch(/^(?:Background|Subject) /u);
  });
  it.each([['make it green', 'green'], ['make these white', 'white'], ['green', 'green']])(
    'names the colour of a marked-object recolour asked as %j', (text, colour) => {
      const recolor = { kind: 'recolor', redByte: 30, greenByte: 140, blueByte: 60, referenceLumaPermille: 500, amountPermille: 1000 } as const;
      expect(describeCreativeAssignmentDraftReplyV1({ text, before: EMPTY, after: regional(recolor), targetForRegion: () => 'subject' })?.text)
        .toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.surfaceRecolored(colour));
      // A whole-photo tint asked with the same words keeps its own description.
      const tint = { kind: 'temperature', temperaturePermille: -200, tintPermille: 0 } as const;
      expect(describeCreativeAssignmentDraftReplyV1({ text, before: EMPTY, after: regional(tint) })?.text)
        .not.toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.surfaceRecolored(colour));
    });
  it('describes a subject correction as the same white background around the new subject', () => {
    const fill = { kind: 'color-fill', redByte: 255, greenByte: 255, blueByte: 255, opacityPermille: 1000, transparentPermille: 0 } as const;
    const before = regional(fill);
    const lockers = { ...region, regionId: 'around-lockers' };
    const after = { ...before, regions: [lockers],
      operations: [{ ...fill, instanceId: 'regional', scope: { kind: 'region' as const, regionId: lockers.regionId } }] };
    expect(describeCreativeAssignmentDraftReplyV1({ text: 'No, keep the lockers, not the woman', before, after })?.text)
      .toBe('Made the background white.');
  });
  it('names the side and strength when the backdrop is narrowed', () => {
    const fill = { kind: 'color-fill', redByte: 255, greenByte: 255, blueByte: 255,
      opacityPermille: 833, transparentPermille: 0 } as const;
    const before = regional(fill);
    const after = { ...regional(fill), regions: [{ ...region, regionId: 'left-backdrop', provenance: 'drawn' as const }],
      operations: [{ ...fill, instanceId: 'regional', scope: { kind: 'region' as const, regionId: 'left-backdrop' } }] };
    expect(describeCreativeAssignmentDraftReplyV1({ text: 'only the left side', before, after })?.text)
      .toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.backgroundReplaced('white', 83, 'the left side'));
    const retainedRegion = { ...after, regions: [{ ...after.regions[0]!, provenance: 'local-match' as const }] };
    expect(describeCreativeAssignmentDraftReplyV1({ text: 'a bit less', before: EMPTY, after: retainedRegion, targetForRegion: () => 'left' })?.text)
      .toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.backgroundReplaced('white', 83, 'the left side'));
  });
  it('does not name one target for a mixed-scope change or a manually drawn region', () => {
    const after = regional({ kind: 'exposure', exposureMilliEv: -350 });
    const mixed: CreativeAssignmentGraphV1 = { ...after, operations: [
      { kind: 'temperature', temperaturePermille: 100, tintPermille: 0, instanceId: 'whole', scope: { kind: 'whole-photo' } }, ...after.operations,
    ] };
    expect(describeCreativeAssignmentDraftReplyV1({ text: 'darken the background', before: EMPTY, after: mixed })?.text).not.toMatch(/^Background /u);
    expect(describeCreativeAssignmentDraftReplyV1({ text: 'darken the background', before: EMPTY,
      after: { ...after, regions: [{ ...region, provenance: 'drawn' }] } })?.text).not.toMatch(/^Background /u);
  });
  it('requires all changed operations to share one region and one named target', () => {
    const after = regional({ kind: 'exposure', exposureMilliEv: -350 });
    const both: CreativeAssignmentGraphV1 = { ...after, regions: [region, { ...region, source: { ...region.source }, regionId: 'other', acceptanceId: 'other-acceptance' }],
      operations: [...after.operations, { kind: 'temperature', temperaturePermille: 100, tintPermille: 0,
        instanceId: 'other-operation', scope: { kind: 'region', regionId: 'other' } }] };
    expect(describeCreativeAssignmentDraftReplyV1({ text: 'darken the background', before: EMPTY, after: both })?.text).not.toMatch(/^Background /u);
    expect(describeCreativeAssignmentDraftReplyV1({ text: 'make the subject pop', before: EMPTY, after })?.text).not.toMatch(/^(?:Subject|Background) /u);
  });
  it('names black and white only for a single full desaturation change', () => {
    expect(describeCreativeAssignmentDraftReplyV1({ text: 'colour pop', before: EMPTY,
      after: regional({ kind: 'vibrance', vibrancePermille: 0, saturationPermille: -900 }) })?.text).not.toBe('Made the background black and white.');
    expect(describeCreativeAssignmentDraftReplyV1({ text: 'darken the background', before: EMPTY,
      after: regional({ kind: 'exposure', exposureMilliEv: -1000 }) })?.text).toBe('Made the background darker, −1 EV.');
    expect(describeCreativeAssignmentDraftReplyV1({
      text: 'blur the background a little',
      before: EMPTY,
      after: regional({ kind: 'gaussian-blur', stdDevMilliPixels: 5800 }),
      backgroundAlreadySoft: true,
    })?.text).toBe('Blurred the background (5.8 px); it was already soft.');
    const after = regional({ kind: 'vibrance', vibrancePermille: 0, saturationPermille: -1000 });
    const mixed: CreativeAssignmentGraphV1 = { ...after, operations: [...after.operations, { kind: 'gaussian-blur', stdDevMilliPixels: 3800,
      instanceId: 'blur', scope: { kind: 'region', regionId: region.regionId } }] };
    expect(describeCreativeAssignmentDraftReplyV1({ text: 'colour pop', before: EMPTY, after: mixed })?.text)
      .not.toBe('Made the background black and white.');
  });
  it('describes the actual change undone in a scoped request', () => {
    const before = regional({ kind: 'exposure', exposureMilliEv: -350 });
    expect(describeCreativeAssignmentDraftReplyV1({ text: 'darken the background', before,
      after: { ...before, operations: [] }, undone: true })?.text).toBe('Undid the darkening on the background.');
  });
  it('names retained regions for follow-ups and strength without naming other scopes', () => {
    const before = regional({ kind: 'gaussian-blur', stdDevMilliPixels: 3800 });
    const after = regional({ kind: 'gaussian-blur', stdDevMilliPixels: 5600 });
    const targetForRegion = (candidate: { acceptanceId: string }) => candidate.acceptanceId === region.acceptanceId ? 'background' as const : null;
    const unscoped = describeCreativeAssignmentDraftReplyV1({ text: 'more', before, after })!.text;
    for (const text of ['more', 'less', 'Strength']) {
      expect(describeCreativeAssignmentDraftReplyV1({ text, before, after, targetForRegion })?.text).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.scoped('background', unscoped));
    }
    expect(describeCreativeAssignmentDraftReplyV1({ text: 'more', before: after, after: before, undone: true, targetForRegion })?.text)
      .toBe('Undid the extra blur on the background.');
    expect(describeCreativeAssignmentDraftReplyV1({ text: 'more', before, after, targetForRegion: () => null })?.text).toBe(unscoped);
    const whole: CreativeAssignmentGraphV1 = { ...EMPTY, operations: [{ kind: 'gaussian-blur', stdDevMilliPixels: 5600, instanceId: 'whole', scope: { kind: 'whole-photo' } }] };
    expect(describeCreativeAssignmentDraftReplyV1({ text: 'more', before: EMPTY, after: whole, targetForRegion })?.text).toBe(unscoped);
    expect(describeCreativeAssignmentDraftReplyV1({ text: 'more', before, after, targetForRegion: () => 'subject' })?.text).toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.scoped('subject', unscoped));
  });
  it('describes steering a measured recolour as a colour change', () => {
    const navy = { kind: 'recolor' as const, redByte: 24, greenByte: 44, blueByte: 97, referenceLumaPermille: 641 };
    const before = regional({ ...navy, amountPermille: 1000 });
    const after = regional({ ...navy, amountPermille: 700 });
    expect(describeCreativeAssignmentDraftReplyV1({ text: 'a little less', before, after })).toMatchObject({
      parts: [{ quality: 'recolour', direction: 'less' }],
    });
    expect(describeCreativeAssignmentDraftReplyV1({ text: 'undo that', before: after, after: before, undone: true })?.text)
      .toContain('recolour');
  });
  it('leaves an ambiguous follow-up unlabelled and keeps whole-photo replies exact', () => {
    expect(describeCreativeAssignmentDraftReplyV1({ text: 'more', before: EMPTY,
      after: regional({ kind: 'gaussian-blur', stdDevMilliPixels: 3800 }) })?.text).toBe('Blurred, 3.8 px');
    expect(draft('Brighter')?.text).toBe('Brighter, +0.35 EV');
    expect(draft('black and white')?.text).toBe(CREATIVE_ASSIGNMENT_STEPS_V1.monochrome.label);
  });
  it('describes multi-operation subject and background results instead of listing sliders', () => {
    const whiteBg: CreativeAssignmentGraphV1 = {
      ...EMPTY,
      regions: [region],
      operations: [
        { kind: 'exposure', exposureMilliEv: 350, instanceId: 'bg-ex', scope: { kind: 'region', regionId: region.regionId } },
        { kind: 'vibrance', vibrancePermille: 0, saturationPermille: -600, instanceId: 'bg-vi', scope: { kind: 'region', regionId: region.regionId } },
      ],
    };
    expect(describeCreativeAssignmentDraftReplyV1({ text: 'pure white background', before: EMPTY, after: whiteBg })?.text)
      .toBe('Made the background cleaner and whiter.');
    const productOut: CreativeAssignmentGraphV1 = {
      ...EMPTY,
      regions: [region],
      operations: [
        { kind: 'brightness-contrast', brightnessPermille: 0, contrastPermille: 160, instanceId: 's-bc', scope: { kind: 'region', regionId: region.regionId } },
        { kind: 'vibrance', vibrancePermille: 200, saturationPermille: 0, instanceId: 's-vi', scope: { kind: 'region', regionId: region.regionId } },
        { kind: 'shadows-highlights', shadowsPermille: 240, highlightsPermille: 0, instanceId: 's-sh', scope: { kind: 'region', regionId: region.regionId } },
      ],
    };
    expect(describeCreativeAssignmentDraftReplyV1({ text: 'make the product stand out', before: EMPTY, after: productOut })?.text)
      .toBe('Brought out the subject with more contrast and colour.');
    const bgRegion = { ...region, source: { ...region.source }, regionId: 'bg-region', acceptanceId: 'bg-acceptance' };
    const dogPop: CreativeAssignmentGraphV1 = {
      ...EMPTY,
      regions: [region, bgRegion],
      operations: [
        { kind: 'exposure', exposureMilliEv: 150, instanceId: 's-ex', scope: { kind: 'region', regionId: region.regionId } },
        { kind: 'brightness-contrast', brightnessPermille: 0, contrastPermille: 100, instanceId: 's-bc', scope: { kind: 'region', regionId: region.regionId } },
        { kind: 'vibrance', vibrancePermille: 180, saturationPermille: 0, instanceId: 's-vi', scope: { kind: 'region', regionId: region.regionId } },
        { kind: 'exposure', exposureMilliEv: -180, instanceId: 'bg-ex', scope: { kind: 'region', regionId: bgRegion.regionId } },
      ],
    };
    expect(describeCreativeAssignmentDraftReplyV1({ text: 'make the dog pop', before: EMPTY, after: dogPop })?.text)
      .toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.subjectPopped);
  });
});

describe('a recipe is named only when the draft made it', () => {
  it('names the warmth alone when the recipe part of the request was not drafted', () => {
    const text = 'Make it warmer and give it a vintage film look';
    expect(draft(text)?.text).toMatch(/^Warmer/u);
    expect(draft(text)?.text).not.toContain('Vintage');
  });
  it('still names a recipe the draft made in full', () => {
    expect(draft('vintage')?.text).toBe('Vintage feel');
    expect(draft('golden hour')?.text).toBe('Golden hour');
  });
});

it('describes a whole-frame scope override without inventing opposing temperature changes', () => {
  const after = graphFor('cinematic');
  const region = creativeAssignmentRegionFixtureV1();
  const before: CreativeAssignmentGraphV1 = { ...after, regions: [region], operations: after.operations.map(operation => ({ ...operation, scope: { kind: 'region', regionId: region.regionId } })) };
  expect(describeCreativeAssignmentDraftReplyV1({ text: 'including the background', before, after }))
    .toMatchObject({ kind: 'draft', text: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.includingBackground });
});

describe('one-gesture part-drag fallback hints', () => {
  it.each([
    ['sharpen the eyes', 'Drag over the eyes'],
    ['whiten the teeth', 'Drag over the teeth'],
    ['soften the skin', 'Drag over the skin'],
    ['blur the sign', 'Drag over the sign'],
    ['brighten her face', 'Drag over her face'],
  ] as const)('prompts "%s" with "%s"', (wording, expected) => {
    expect(describeCreativeAssignmentFallbackHintV1([{ support: 'needs-target', wording }])).toEqual({
      kind: 'hint',
      reason: 'needs-area',
      text: expected,
    });
  });

  it('keeps the generic area hint when the clause cannot draft inside a region', () => {
    expect(describeCreativeAssignmentFallbackHintV1([{ support: 'needs-target', wording: 'her dress bluer' }])).toEqual({
      kind: 'hint',
      reason: 'needs-area',
      text: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.needsArea,
    });
  });
});

describe('creativeAssignmentHistoryLabelV1 names a marked recolour by its new colour', () => {
  const region = { ...creativeAssignmentRegionFixtureV1(), regionId: 'mark', provenance: 'local-match' as const };
  const graphOf = (operation: CreativeAssignmentOperationValueV1): CreativeAssignmentGraphV1 => ({
    ...EMPTY, regions: [region], operations: [{ ...operation, instanceId: 'recolor-1', scope: { kind: 'region', regionId: region.regionId } }],
  });
  // A saturated green and a warm red product both take "recolour the product blue" as a hue turn of their own colour range.
  it.each([[[70, 150, 60], 'blue'], [[190, 40, 35], 'blue'], [[60, 70, 170], 'red'], [[200, 60, 50], 'green']] as const)(
    'labels %j recoloured %s as that colour, not as the range it left', (finish, colour) => {
      const data = new Uint8Array(Array.from({ length: 64 }, (_, i) => [...finish.map(v => v + (i % 5)), 255]).flat());
      const prepared = prepareSubjectRecolor(readSubjectRecolor(`recolour the product ${colour}`)!, { width: 8, height: 8, data },
        new Uint8Array(64).fill(255), new AbortController().signal, false)!;
      expect(prepared.operation.kind).toBe('color-range');
      expect(creativeAssignmentHistoryLabelV1(graphOf(prepared.operation))).toBe(`Ask: recoloured ${colour}`);
    });

  it('labels a marked "make this blue" by the colour it painted', () => {
    const data = new Uint8Array(Array.from({ length: 64 }, (_, i) => [120 + (i % 5), 112, 48, 255]).flat());
    const prepared = prepareSubjectRecolor(readSubjectRecolor('make this blue')!, { width: 8, height: 8, data },
      new Uint8Array(64).fill(255), new AbortController().signal, true)!;
    expect(creativeAssignmentHistoryLabelV1(graphOf(prepared.operation))).toBe('Ask: recoloured blue');
  });

  it('keeps a small hue nudge described as an adjusted range', () => {
    const operation = { kind: 'color-range', ...COLOR_NEUTRAL, bluesHuePermille: -170 } as CreativeAssignmentOperationValueV1;
    expect(creativeAssignmentHistoryLabelV1(graphOf(operation))).toBe('Ask: adjusted blues');
  });
});

describe('creativeAssignmentHistoryLabelV1 and multi-operation kept summary', () => {
  it('names a Keep with the words Ask gave it, only for that exact graph and only until it settles', () => {
    const first = graphFor('blur this');
    const second = { ...EMPTY, operations: [
      { kind: 'pixelate' as const, instanceId: 'pix', scope: { kind: 'whole-photo' as const }, blockPixels: 69 },
      ...first.operations,
    ] };
    const summary = creativeAssignmentHistoryLabelV1(second);
    const release = nameCreativeAssignmentKeepV1(second, 'Ask: Pixelated, 69 px blocks');
    // A parsed copy may order its keys differently; the content is what names it.
    const reordered = JSON.parse(JSON.stringify({ protection: second.protection, regions: second.regions, operations: second.operations,
      sourceDigest: second.sourceDigest, version: second.version })) as CreativeAssignmentGraphV1;
    expect(creativeAssignmentHistoryLabelV1(reordered)).toBe('Ask: Pixelated, 69 px blocks');
    // Any other Keep (an earlier graph, a batch) keeps the summary label.
    expect(creativeAssignmentHistoryLabelV1(first)).toBe(creativeAssignmentHistoryLabelV1(first));
    expect(creativeAssignmentHistoryLabelV1(first)).not.toBe('Ask: Pixelated, 69 px blocks');
    release();
    expect(creativeAssignmentHistoryLabelV1(second)).toBe(summary);
  });

  it('ranks up to four plain-words changes by visual impact and appends "+N more" without internal op names', () => {
    const baseRegion = creativeAssignmentRegionFixtureV1();
    const bgRegion = { ...baseRegion, regionId: 'bg-region', provenance: 'local-match' as const, source: { ...baseRegion.source } };
    const eyesRegion = { ...baseRegion, regionId: 'eyes-region', provenance: 'local-match' as const, source: { ...baseRegion.source } };
    const multiGraph: CreativeAssignmentGraphV1 = {
      ...EMPTY,
      regions: [bgRegion, eyesRegion],
      operations: [
        { kind: 'brightness-contrast', instanceId: 'bc-1', scope: { kind: 'whole-photo' }, brightnessPermille: 180, contrastPermille: 160 },
        { kind: 'temperature', instanceId: 'temp-1', scope: { kind: 'whole-photo' }, temperaturePermille: 230, tintPermille: 0 },
        { kind: 'clarity', instanceId: 'cl-1', scope: { kind: 'whole-photo' }, amountPermille: 130, radiusPixels: 24 },
        { kind: 'gaussian-blur', instanceId: 'blur-bg', scope: { kind: 'region', regionId: bgRegion.regionId }, stdDevMilliPixels: 8000 },
        { kind: 'color-fill', instanceId: 'fill-bg', scope: { kind: 'region', regionId: bgRegion.regionId }, redByte: 255, greenByte: 255, blueByte: 255, opacityPermille: 1000, transparentPermille: 0 },
        { kind: 'sharpen', instanceId: 'sharp-eyes', scope: { kind: 'region', regionId: eyesRegion.regionId }, stdDevMilliPixels: 750, scalePermille: 450, thresholdPermille: 10 },
      ],
    };
    const label = creativeAssignmentHistoryLabelV1(multiGraph);
    expect(label).toBe('Ask: white background, blurred background, brighter, warmer, +3 more');
    expect(label).not.toMatch(/color-fill|gaussian-blur|brightness-contrast/u);
    expect(describeCreativeAssignmentGraphSummaryV1(multiGraph, { maxItems: 4, capitalise: true }))
      .toBe('White background, blurred background, brighter, warmer, +3 more');
  });

  it('describes background replacement cleanly when superseding an earlier background blur region', () => {
    const baseRegion = creativeAssignmentRegionFixtureV1();
    const blurRegion = { ...baseRegion, regionId: 'bg-blur-1', provenance: 'local-match' as const, source: { ...baseRegion.source } };
    const fillRegion = { ...baseRegion, regionId: 'bg-fill-2', provenance: 'local-match' as const, source: { ...baseRegion.source } };
    const beforeGraph: CreativeAssignmentGraphV1 = {
      ...EMPTY,
      regions: [blurRegion],
      operations: [
        { kind: 'gaussian-blur', instanceId: 'op-blur', scope: { kind: 'region', regionId: blurRegion.regionId }, stdDevMilliPixels: 5800 },
      ],
    };
    const afterGraph: CreativeAssignmentGraphV1 = {
      ...EMPTY,
      regions: [fillRegion],
      operations: [
        { kind: 'color-fill', instanceId: 'op-fill', scope: { kind: 'region', regionId: fillRegion.regionId }, redByte: 255, greenByte: 255, blueByte: 255, opacityPermille: 1000, transparentPermille: 0 },
      ],
    };
    expect(describeCreativeAssignmentDraftReplyV1({ text: 'make the background white', before: beforeGraph, after: afterGraph })?.text)
      .toBe('Made the background white.');
  });

  it('reports the cast step delta rather than total draft warmth on a named cast correction', () => {
    const beforeGraph: CreativeAssignmentGraphV1 = {
      ...EMPTY,
      operations: [
        { kind: 'temperature', instanceId: 'temp-1', scope: { kind: 'whole-photo' }, temperaturePermille: 560, tintPermille: 0 },
      ],
    };
    const afterGraph: CreativeAssignmentGraphV1 = {
      ...EMPTY,
      operations: [
        { kind: 'temperature', instanceId: 'temp-1', scope: { kind: 'whole-photo' }, temperaturePermille: 610, tintPermille: 0 },
      ],
    };
    expect(describeCreativeAssignmentDraftReplyV1({ text: 'remove the blue cast', before: beforeGraph, after: afterGraph })?.text)
      .toBe('I couldn’t measure a strong blue cast; here’s a small correction: warmer +5 %');
  });

  it('summarizes regional bright+desaturated studio background whitening as whitened background', () => {
    const baseRegion = creativeAssignmentRegionFixtureV1();
    const bgRegion = { ...baseRegion, regionId: 'bg-whiten', provenance: 'local-match' as const, source: { ...baseRegion.source } };
    const studioGraph: CreativeAssignmentGraphV1 = {
      ...EMPTY,
      regions: [bgRegion],
      operations: [
        { kind: 'exposure', instanceId: 'exp-bg', scope: { kind: 'region', regionId: bgRegion.regionId }, exposureMilliEv: 400 },
        { kind: 'vibrance', instanceId: 'vib-bg', scope: { kind: 'region', regionId: bgRegion.regionId }, vibrancePermille: 0, saturationPermille: -900 },
        { kind: 'temperature', instanceId: 'temp-1', scope: { kind: 'whole-photo' }, temperaturePermille: 180, tintPermille: 0 },
      ],
    };
    expect(creativeAssignmentHistoryLabelV1(studioGraph)).toBe('Ask: whitened background, warmer');
  });
});


it('says a short click-to-keep line when automatic subject targeting cannot qualify the matte', () => {
  const reply = describeCreativeAssignmentFallbackHintV1([{ support: 'needs-target', wording: 'make the background white' }]);
  expect(reply).toEqual({ kind: 'hint', reason: 'needs-area', text: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.confirmSubject });
  expect(reply.text).toBe('Click the subject to keep · Esc cancels');
});

it('asks for a click on the subject a correction names, never how to protect it', () => {
  expect(describeCreativeAssignmentFallbackHintV1([{ support: 'needs-target', wording: 'No, keep the lockers, not the woman' }]))
    .toEqual({ kind: 'hint', reason: 'needs-area', text: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.confirmNamedSubject('the lockers') });
  expect(describeCreativeAssignmentFallbackHintV1([{ support: 'needs-target', wording: 'The lockers are the product, put them on white instead' }]).text)
    .toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.confirmNamedSubject('the lockers'));
});

it('asks for the named part to be marked when a recolour names one part of the product', () => {
  expect(describeCreativeAssignmentFallbackHintV1([{ support: 'needs-target', wording: 'Recolor the cap dark green' }]))
    .toEqual({ kind: 'hint', reason: 'needs-area', text: CREATIVE_ASSIGNMENT_REPLY_COPY_V1.markPartToRecolor });
  expect(describeCreativeAssignmentFallbackHintV1([{ support: 'needs-target', wording: 'Recolor the mailbox dark green' }]).text)
    .toBe(CREATIVE_ASSIGNMENT_REPLY_COPY_V1.confirmSubject);
});
