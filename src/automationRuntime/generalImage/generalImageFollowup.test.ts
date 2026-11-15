import { describe, expect, it } from 'vitest';
import { blendGeneralImageResult, classifyGeneralImageFollowup, generalImageFollowupGoal } from './generalImageFollowup';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';

describe('engine follow-up classification', () => {
  it.each(['a bit less', 'a bit more', 'a little less', 'a little more', 'slightly less', 'slightly more', 'less', 'more', 'less intense', 'more intensity', 'reduce the effect', 'increase strength', 'tone it down', 'dial it up a bit', 'please a bit less!', 'lessen intensity'])('keeps whole-result strength local: %s', text => expect(classifyGeneralImageFollowup(text).kind).toBe('blend'));
  it.each(['try again', 'again', 'retry', 'another try', 'another attempt', 'one more try', 'redo it', 'give it another try'])('retries the same request: %s', text => expect(classifyGeneralImageFollowup(text).kind).toBe('retry'));
  it.each(['undo that', 'undo', 'go back', 'previous step', 'revert the last change', 'undo the last edit'])('returns to the preceding step: %s', text => expect(classifyGeneralImageFollowup(text).kind).toBe('undo'));
  it.each(['smaller', 'more red', 'less red', 'a bit more red', 'move it to the left', 'keep the balloon but remove the string', 'less blur on the face', 'make the logo less intense', 'remove it', 'bigger', 'make it blue'])('sends an actual refinement: %s', text => expect(classifyGeneralImageFollowup(text).kind).toBe('refine'));
  it('carries the previous request and uses a fresh attempt for retry', () => {
    expect(generalImageFollowupGoal('Add a balloon', 'smaller', false)).toContain('Previous request: Add a balloon\nFollow-up: smaller');
    expect(generalImageFollowupGoal('Add a balloon', 'try again', true)).toBe('Add a balloon');
  });
});

describe('local engine strength', () => {
  const source = encodeGeneralImagePixels(1, 1, new Uint8Array([0, 0, 0, 128]))!;
  const result = encodeGeneralImagePixels(1, 1, new Uint8Array([255, 255, 255, 128]))!;
  it('mixes in linear light and preserves equal alpha', () => expect([...decodeGeneralImagePixels(blendGeneralImageResult(source, result, 0.5)!)!]).toEqual([188, 188, 188, 128]));
  it('retains exact endpoints and refuses invalid strength or dimensions', () => {
    expect(blendGeneralImageResult(source, result, 0)).toBe(source);
    expect(blendGeneralImageResult(source, result, 1)).toBe(result);
    expect(blendGeneralImageResult(source, result, NaN)).toBeNull();
    expect(blendGeneralImageResult(source, { ...result, width: 2 }, 0.5)).toBeNull();
  });
});
