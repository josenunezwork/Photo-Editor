// Ask's wording: "Keep" names only the action that applies a draft.

import { describe, expect, it } from 'vitest';

import { ACTIVITY_COPY } from './activity/activityCopy';
import { ASK_COPY, ASK_SUBJECT_STARTERS } from './askCopy';
import { ASK_DRAFT_PARTS_COPY } from './askDraftPartsCopy';
import { ASK_REFINE_ROW_COPY } from './askRefineRowCopy';
import { ASK_SET_REVIEW_COPY } from './askSetReviewCopy';

describe('Ask words', () => {
  it('holding Before says what releasing shows, not "keep"', () => {
    expect(ASK_COPY.beforeHeld).toBe('Showing Before, the photo without this draft. Go back to After, then keep it.');
  });

  it('calls the tab of past requests "Requests", so "Activity" names only the runs dialog', () => {
    expect(ASK_COPY.activity).toBe('Requests');
    expect(ASK_COPY.activityUnavailable).toBe('No requests yet.');
    expect(ACTIVITY_COPY.title).toBe('Requests');
    expect(ACTIVITY_COPY.liveReviewUnavailable).toBe('This series isn’t open any more. This list stays open.');
  });

  it('names the retry of a set tile "Try Again", like the rest of Ask, and keeps the image engine in its paid label', () => {
    expect(ASK_SET_REVIEW_COPY.retryOne).toBe('Try Again');
    expect(ASK_SET_REVIEW_COPY.retryLabel(2, 'Photo 2')).toBe('Try #2 Photo 2 again with the image engine');
    expect(ASK_SET_REVIEW_COPY.retryPrepLabel(2, 'Photo 2')).toBe('Try #2 Photo 2 again');
    expect(ASK_SET_REVIEW_COPY.noteStoppedDraft).toBe('Stopped before this draft was finished. Try again to finish it.');
  });

  it('spells labels the American way, while the request text and id that are sent stay as they were', () => {
    const pop = ASK_SUBJECT_STARTERS.find(starter => starter.id === 'colour-pop');
    expect(pop?.label).toBe('Color pop');
    expect(pop?.text).toBe('Colour pop');
    expect(ASK_REFINE_ROW_COPY.reasons.colour.label).toBe('Color');
    expect(ASK_REFINE_ROW_COPY.reasons.colour.text).toMatch(/^The colour is not right/);
    expect(ASK_DRAFT_PARTS_COPY.recoloured('the coat')).toBe('Recolored the coat');
  });

  it('names the engine limit "spending limit" when it runs out, as the line above it does', () => {
    expect(ASK_SET_REVIEW_COPY.engineAllowanceExhausted).toBe('The remaining spending limit cannot cover the next photo.');
    expect(ASK_SET_REVIEW_COPY.engineLimit('$5.00')).toBe('Spending limit: $5.00.');
  });
});
