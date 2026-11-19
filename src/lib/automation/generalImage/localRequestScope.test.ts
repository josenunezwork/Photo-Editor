import { describe, expect, it } from 'vitest';
import { classifyGeneralImageRequestScope } from './localRequestScope';
import { PIXEL_LOCK_COPY } from './pixelLockCopy';

describe('classifyGeneralImageRequestScope', () => {
  it.each([
    'The things inside the lockers look pasted in. Make what you see through the locker glass look real.',
    'Make what you see through the glass look natural without changing the room.',
    'Fix the label on the bottle.',
    'Clean up the background behind the speaker.',
    'Remove the logo on the left door.',
    'Retouch only the windows across the cabinet.',
    'Brighten the face and leave the shirt unchanged.',
  ])('classifies part-scoped request %j as local', (goal) => {
    const result = classifyGeneralImageRequestScope(goal);
    expect(result.scope).toBe('local');
    expect(result.matchedPhrase).not.toBeNull();
  });

  it('classifies a LOCAL EDIT: planner prompt as local even when the goal text is short', () => {
    const result = classifyGeneralImageRequestScope('Clean this up', 'LOCAL EDIT: Retouch the locker panes only.');
    expect(result.scope).toBe('local');
  });

  it.each([
    'Make this photo look warmer.',
    'Brighten the whole photo slightly.',
    'Give the entire image a classic black and white film look.',
    'Improve the overall contrast and color balance.',
    'Sharpen the photo slightly.',
  ])('classifies whole-photo request %j as whole-photo', (goal) => {
    const result = classifyGeneralImageRequestScope(goal);
    expect(result.scope).toBe('whole-photo');
  });

  it('honors explicit user whole-photo override after a Show me the area pause', () => {
    const result = classifyGeneralImageRequestScope(
      'Make what you see through the locker glass look real.',
      'LOCAL EDIT: Retouch only the locker windows.',
      [PIXEL_LOCK_COPY.showAreaWholePhotoOption],
    );
    expect(result.scope).toBe('whole-photo');
    expect(result.wholePhotoConfirmed).toBe(true);
  });
});
