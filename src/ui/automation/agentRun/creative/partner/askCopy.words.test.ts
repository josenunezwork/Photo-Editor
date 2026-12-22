// Ask's wording: "Keep" names only the action that applies a draft.

import { describe, expect, it } from 'vitest';

import { ASK_COPY } from './askCopy';

describe('Ask words', () => {
  it('holding Before says what releasing shows, not "keep"', () => {
    expect(ASK_COPY.beforeHeld).toBe('Showing the photo before this draft. Release to see the draft again.');
  });
});
