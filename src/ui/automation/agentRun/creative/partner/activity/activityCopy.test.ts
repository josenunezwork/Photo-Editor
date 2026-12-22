import { expect, it } from 'vitest';

import { ACTIVITY_COPY } from './activityCopy';

it('names the way back to a run’s photos the same as Activity does', () => {
  expect(ACTIVITY_COPY.openReview).toBe('Review Results');
});
