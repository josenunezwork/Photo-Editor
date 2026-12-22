// Ask's wording: "Keep" names only the action that applies a draft.

import { describe, expect, it } from 'vitest';

import { ACTIVITY_COPY } from './activity/activityCopy';
import { ASK_COPY } from './askCopy';

describe('Ask words', () => {
  it('holding Before says what releasing shows, not "keep"', () => {
    expect(ASK_COPY.beforeHeld).toBe('Showing the photo before this draft. Release to see the draft again.');
  });

  it('calls the tab of past requests "Requests", so "Activity" names only the runs dialog', () => {
    expect(ASK_COPY.activity).toBe('Requests');
    expect(ASK_COPY.activityUnavailable).toBe('No requests yet.');
    expect(ACTIVITY_COPY.title).toBe('Requests');
    expect(ACTIVITY_COPY.liveReviewUnavailable).toBe('This series isn’t open any more. This list stays open.');
  });
});
