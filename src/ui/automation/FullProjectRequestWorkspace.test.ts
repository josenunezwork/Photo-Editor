import { describe, expect, it } from 'vitest';

import {
  FULL_PROJECT_REQUEST_VISUAL_ANALYSIS_THRESHOLD,
  fullProjectRequestCanLeave,
  fullProjectRequestReviewerNextScrollBehavior,
  fullProjectRequestVisualMode,
} from './FullProjectRequestWorkspace';

describe('FullProjectRequestWorkspace view-model guards', () => {
  it('uses adaptive analysis only at the reviewed large-project threshold', () => {
    expect(fullProjectRequestVisualMode(FULL_PROJECT_REQUEST_VISUAL_ANALYSIS_THRESHOLD - 1)).toBe('representative');
    expect(fullProjectRequestVisualMode(FULL_PROJECT_REQUEST_VISUAL_ANALYSIS_THRESHOLD)).toBe('project-analysis');
  });

  it('does not allow leaving during active planning and respects reduced motion for reviewer recovery', () => {
    expect(fullProjectRequestCanLeave(true)).toBe(false);
    expect(fullProjectRequestCanLeave(false)).toBe(true);
    expect(fullProjectRequestReviewerNextScrollBehavior(true)).toBe('auto');
    expect(fullProjectRequestReviewerNextScrollBehavior(false)).toBe('smooth');
  });
});
