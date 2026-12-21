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
      .toBe('None of the 8 photos look blurry on this device. Name a photo number (#1–#8) to skip one.');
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
});

describe('ASK_SET_REVIEW_COPY header status', () => {
  const zero = { total: 9, drafts: 4, eligible: 2, edgeChecks: 0, subjectChoices: 0, scenes: 0, skipped: 1, kept: 1, unchanged: 1,
    unavailable: 1, waitingOnAnswer: 0, withEngine: 0 };

  it('shows at most three parts: answers, engine, checks (edge plus product), then Keep All if room', () => {
    expect(COPY.headerCounts({ ...zero, waitingOnAnswer: 2, edgeChecks: 1, subjectChoices: 2 }, 3))
      .toBe('2 waiting on your answer · 3 with the image engine · 3 need a check');
    expect(COPY.headerCounts({ ...zero, edgeChecks: 1 }, 0)).toBe('1 needs a check · 2 ticked to keep');
    expect(COPY.headerCounts(zero, 0)).toBe('2 ticked to keep');
    expect(COPY.headerCounts(zero, 0, 1, 2)).toBe('1 stopped · 2 not sent · 2 ticked to keep');
    expect(COPY.headerCounts({ ...zero, waitingOnAnswer: 1, edgeChecks: 1 }, 2, 1, 2)).toBe('1 waiting on your answer · 1 stopped · 2 not sent');
  });

  it('shortens only the counts line, never preparing or keeping lines', () => {
    expect(COPY.isOutcomeCounts(COPY.outcomeCounts(zero), zero)).toBe(true);
    expect(COPY.isOutcomeCounts(COPY.keepingAll(1, 2), zero)).toBe(false);
    expect(COPY.isOutcomeCounts(COPY.preparingProgress(1, 2), zero)).toBe(false);
  });
});

it('labels the bulk Keep "Keep N", with plain "Keep" at zero, and never calls the ticked count "Keep All"', () => {
  expect(COPY.keepAll(12)).toBe('Keep 12');
  expect(COPY.keepAll(0)).toBe('Keep');
  expect(COPY.includeCheckboxLabel(3, 'Mug')).toBe('Include #3 Mug');
  expect(COPY.replyIncludedTiles([1, 2])).toBe('Included #1, #2 to keep.');
});
