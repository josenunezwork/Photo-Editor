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

  it('reads ready, need you, kept: at most three parts, in the band\'s order, zero parts left out', () => {
    // zero has 4 drafts, 1 kept and 1 unavailable photo.
    expect(COPY.headerCounts(zero)).toBe('4 ready · 1 needs you · 1 kept');
    expect(COPY.headerCounts({ ...zero, waitingOnAnswer: 2, edgeChecks: 1, subjectChoices: 2, scenes: 1 }, 1, 2))
      .toBe('3 ready · 10 need you · 1 kept');
    expect(COPY.headerCounts({ ...zero, unavailable: 0, kept: 0 })).toBe('4 ready');
    expect(COPY.headerCounts({ ...zero, drafts: 1, edgeChecks: 1, kept: 0 })).toBe('2 need you');
    expect(COPY.headerCounts({ ...zero, drafts: 0, unavailable: 0 })).toBe('1 kept');
  });

  it('shortens only the counts line, never preparing or keeping lines', () => {
    expect(COPY.isOutcomeCounts(COPY.outcomeCounts(zero), zero)).toBe(true);
    expect(COPY.isOutcomeCounts(COPY.keepingAll(1, 2), zero)).toBe(false);
    expect(COPY.isOutcomeCounts(COPY.preparingProgress(1, 2), zero)).toBe(false);
  });
});

it('labels the bulk Keep "Keep N Selected", with plain "Keep" at zero, and never calls the ticked count "Keep All"', () => {
  expect(COPY.keepAll(12)).toBe('Keep 12 Selected');
  expect(COPY.keepAll(0)).toBe('Keep');
  expect(COPY.includeCheckboxLabel(3, 'Mug')).toBe('Include #3 Mug');
  expect(COPY.replyIncludedTiles([1, 2])).toBe('Selected #1, #2 to keep.');
});

describe('review grid run headings', () => {
  it('names each run with its count', () => {
    expect(COPY.runHeading.need(6)).toBe('6 need you');
    expect(COPY.runHeading.need(1)).toBe('1 needs you');
    expect(COPY.runHeading.ready(40)).toBe('40 ready');
    expect(COPY.runHeading.done(4)).toBe('4 done');
  });
});

it('calls the engine "the image engine" in sentences and "Image Engine" on buttons, and points at the button that exists', () => {
  expect(COPY.sendToEngine).toBe('Send to Image Engine');
  expect(COPY.engineOverBudget).toContain('higher than your image engine spending limit');
  expect(COPY.noteWaitingForEngine).toBe('Waiting for the image engine. Press Review and Send… above to send this photo.');
  expect(COPY.replyRequeuedTiles([2])).toBe('#2 is back in the engine queue. Press Review and Send… to send it.');
  expect(COPY.replyRequeuedTiles([2, 3])).toBe('#2, #3 are back in the engine queue. Press Review and Send… to send them.');
  expect(COPY.engineRecipient('Example provider')).toBe('Goes to: Example provider.');
  expect(COPY.runEngine).toBe('Review and Send…');
});
