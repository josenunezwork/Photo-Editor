import { describe, expect, it } from 'vitest';
import { ASK_SET_REVIEW_COPY as COPY } from './askSetReviewCopy';

describe('ASK_SET_REVIEW_COPY review and photo naming', () => {
  it('names the surface Review everywhere it is titled, closed, guarded, or referenced', () => {
    expect(COPY.title).toBe('Review');
    expect(COPY.closeSurface).toBe('Close Review');
    expect(COPY.closeGuardTitle).toBe('Close Review?');
    expect(COPY.replyKeepUnavailable).toBe('Choose the ready drafts to keep in this review.');
  });

  it('calls items photos instead of tiles in every reply asking for or checking a number', () => {
    expect(COPY.replyClarifyOnce('this one', [], 8))
      .toBe('Which photo do you mean by “this one”? Reply with its number (#1–#8).');
    expect(COPY.replyClarifyOnce('the red shoe', [2, 5], 8))
      .toBe('Which photo do you mean by “the red shoe”? Reply with its number (candidates #2, #5 (out of #1–#8)).');
    expect(COPY.replyNoneBlurry(8))
      .toBe('None of the 8 photos look blurry on this device. Name a photo number (#1–#8) to leave one out.');
    expect(COPY.replyNoPriorFocus(8))
      .toBe('Name which photo number to undo (#1–#8), for example “undo #3”.');
    expect(COPY.replyOutOfRange(9, 8))
      .toBe('Photo #9 is not in this review (#1–#8).');

    const lines = [
      COPY.title,
      COPY.closeSurface,
      COPY.closeGuardTitle,
      COPY.replyKeepUnavailable,
      COPY.replyClarifyOnce('this one', [], 8),
      COPY.replyClarifyOnce('the red shoe', [2, 5], 8),
      COPY.replyNoneBlurry(8),
      COPY.replyNoPriorFocus(8),
      COPY.replyOutOfRange(9, 8),
    ];
    expect(COPY.title).not.toMatch(/\bdrafts\b/i);
    expect(COPY.closeGuardTitle).not.toMatch(/\bdrafts\b/i);
    for (const line of lines) {
      expect(line).not.toMatch(/\btiles?\b/i);
      expect(line).not.toMatch(/\bset review\b/i);
    }
  });

  it('uses Leave Out / Left Out wording across tile controls, notes, counts, and replies', () => {
    expect(COPY.skipOne).toBe('Leave Out');
    expect(COPY.includeOne).toBe('Include');
    expect(COPY.skippedBadge).toBe('Left Out');
    expect(COPY.noteSkippedManual).toBe('Left out — unchanged');
    expect(COPY.noteSkippedPortrait).toBe('Portrait — left out for product request');
    expect(COPY.noteSkippedNotPortrait).toBe('Portrait uncertain — left out');
    expect(COPY.noteSkippedBlurry).toBe('Left out — blurry');
    expect(COPY.replyPreparedSet({
      total: 3, drafts: 2, eligible: 2, edgeChecks: 0, subjectChoices: 0,
      scenes: 0, skipped: 1, kept: 0, unchanged: 0, unavailable: 0,
    }, '')).toContain('Left out 1 photo.');
    expect(COPY.replySkippedTiles([2, 4])).toBe('Left out #2, #4.');
    expect(COPY.replySkippedForEngine([2]))
      .toBe('#2 is left out and waiting for the image engine, so the words weren’t applied. Include it to put it back in the engine queue.');
    expect(COPY.replyEngineSetAdjustUnavailable)
      .toBe('These photos are queued for the image engine. Leave out or include photos here, or open one photo to adjust it.');
    expect(COPY.replySetNotUnderstood)
      .toBe('Not sure what to change on this set. Try “leave out #2”, “make #3 warmer”, or “keep all”.');
  });
});
