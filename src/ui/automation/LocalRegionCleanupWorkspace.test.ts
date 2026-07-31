import { describe, expect, it } from 'vitest';

import {
  localCleanupContainedImageFrame,
  localRegionCleanupCoveragePercent,
  localRegionExecutionGateMode,
  reviewedLocalGoalSuggestionHandoff,
} from './LocalRegionCleanupWorkspace';

describe('LocalRegionCleanupWorkspace safety model', () => {
  it('never turns a rejected advertised Web Lock into an unlocked local retry', () => {
    expect(localRegionExecutionGateMode({ available: true, mode: 'web-locks' })).toBe('exclusive');
    expect(localRegionExecutionGateMode({ available: false, reason: 'web-locks-missing' })).toBe('local-only');
    expect(localRegionExecutionGateMode({ available: false, reason: 'web-locks-rejected' })).toBe('blocked');
  });

  it('maps authoring to contained source pixels and excludes letterbox space', () => {
    expect(localCleanupContainedImageFrame(400, 300, 1600, 900)).toEqual({ left: 0, top: 37.5, width: 400, height: 225 });
    expect(localCleanupContainedImageFrame(0, 300, 1600, 900)).toBeNull();
  });

  it('calculates union coverage instead of double-counting overlapping regions', () => {
    expect(localRegionCleanupCoveragePercent([
      { id: 'one', leftBp: 0, topBp: 0, rightBp: 5000, bottomBp: 5000 },
      { id: 'two', leftBp: 2500, topBp: 0, rightBp: 7500, bottomBp: 5000 },
    ])).toBe(37.5);
  });

  it('copies only an explicitly reviewed local goal into the optional suggestion handoff', () => {
    expect(reviewedLocalGoalSuggestionHandoff(' Remove the wire. ')).toEqual({ goal: ' Remove the wire. ', canSeedOptionalSuggestion: false });
    expect(reviewedLocalGoalSuggestionHandoff(null)).toBeNull();
  });
});
