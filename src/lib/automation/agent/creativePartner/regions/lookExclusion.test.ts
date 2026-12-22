import { describe, expect, it } from 'vitest';
import { readCreativeAssignmentCompoundStepsV1 } from '@/lib/automation/agent/creativePartner/compoundSteps';
import { readDraftScopeFollowUpV1 } from './draftScopeFollowUp';
import { LOOK_EXCLUSION_SCOPE_WORDS, readLookExclusionV1 } from './lookExclusion';

const LOOKS = ['darken it', 'brighten it', 'make it warmer', 'make it black and white', 'sharpen it', 'make it cinematic'];

describe('looks that leave a part out', () => {
  it.each([
    ['but not the background', 'subject'], [', not the background', 'subject'], ['except the background', 'subject'],
    ['without changing the background', 'subject'], ['but keep the background as it is', 'subject'], ['but leave the backdrop alone', 'subject'],
    ["but don't touch the background", 'subject'], ['and keep the background the same', 'subject'],
    ['but not the product', 'background'], ['but keep the subject as it is', 'background'], ['except the bottle', 'background'],
    ['but not the sky', 'non-sky'],
  ])('reads “%s” beside every look', (words, target) => {
    for (const look of LOOKS) {
      const plan = readCreativeAssignmentCompoundStepsV1(`${look} ${words}`.replace(' ,', ','));
      expect(plan, look).toMatchObject({ steps: [look], unboundProtection: null, exclusion: { target } });
    }
  });

  it('applies one exclusion to every look in the message', () => {
    expect(readCreativeAssignmentCompoundStepsV1('darken it and make it warmer, but not the background')).toMatchObject({
      steps: ['darken it', 'make it warmer'], exclusion: { target: 'subject', wording: 'not the background' } });
    expect(readCreativeAssignmentCompoundStepsV1('darken everything but the background')).toMatchObject({
      steps: ['darken it'], exclusion: { target: 'subject' } });
  });

  it.each(['darken it but not the label', 'warm it except the handles', 'darken it but not the background and the label',
    'darken it but not the table', 'darken it but not the background or the label'])('waits for the person on “%s”', words => {
    const plan = readCreativeAssignmentCompoundStepsV1(words);
    expect(plan.unboundProtection).not.toBeNull();
    expect(plan.exclusion).toBeUndefined();
  });

  it.each(['not too much', 'not too dark', 'not that dark', 'not by much', 'not black and white', 'not a lot'])('does not take “%s” for a part', words => {
    expect(readLookExclusionV1(words)).toBeNull();
    expect(readCreativeAssignmentCompoundStepsV1(`darken it but ${words}`).unboundProtection).toBeNull();
  });

  it('leaves edits that are not looks as they were read', () => {
    expect(readCreativeAssignmentCompoundStepsV1('remove the logo but not the text')).toEqual({ steps: ['remove the logo', 'not the text'], unboundProtection: null });
    expect(readCreativeAssignmentCompoundStepsV1('warm it, remove the logo but not the text').unboundProtection).toBeNull();
  });

  it.each([
    ['more contrast only on the product', 'more contrast', 'subject'], ['more contrast, only on the product', 'more contrast', 'subject'],
    ['add more contrast to the product', 'add more contrast', 'subject'], ['sharpen the mug', 'sharpen it', 'subject'],
    ['warmer on the background', 'warmer', 'background'], ['make the background warmer', 'make it warmer', 'background'],
    ['brighter on the left side', 'brighter', 'left'], ['brighten the left side a bit', 'brighten it a bit', 'left'],
    ['darker on the upper half', 'darker', 'top'], ['make the bottom darker', 'make it darker', 'bottom'],
  ])('reads where “%s” goes', (words, look, target) => {
    expect(readCreativeAssignmentCompoundStepsV1(words)).toMatchObject({ steps: [look], unboundProtection: null, exclusion: { target } });
  });

  it.each(['more contrast on the label', 'brighten the left mug', 'crop to the mug', 'crop the top', 'remove the logo on the left side',
    'make the top brighter and the bottom darker', 'warmer to the touch', 'brighten the top of the box', 'brighter in the morning'])('leaves “%s” whole', words => {
    expect(readCreativeAssignmentCompoundStepsV1(words).exclusion).toBeUndefined();
  });

  it.each([
    ['keep the background as it is', 'subject'], ['but not the background', 'subject'], ['only the product', 'subject'], ['just the bottle', 'subject'],
    ['leave the product as it is', 'background'], ['not the label', null], ['only the label', null], ['keep the background', null], ['not too much', null],
  ])('reads the second message “%s” the same way', (words, target) => {
    expect(readDraftScopeFollowUpV1(words, 'local')).toBe(target);
  });

  it.each(['subject', 'background', 'non-sky', 'left', 'right', 'top', 'bottom'] as const)('has follow-up words the scope reader takes for %s', target => {
    expect(readDraftScopeFollowUpV1(LOOK_EXCLUSION_SCOPE_WORDS[target], 'local')).toBe(target);
  });
});
