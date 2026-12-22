import { expect, it } from 'vitest';

import { ACTIVITY_COPY } from './activityCopy';

it('names the way back to a run’s photos the same as Activity does', () => {
  expect(ACTIVITY_COPY.openReview).toBe('Review Results');
});

it('names Ask’s Activity sections the way the Activity dialog does', () => {
  expect([ACTIVITY_COPY.current, ACTIVITY_COPY.parked, ACTIVITY_COPY.completed]).toEqual(['Running', 'Not Finished', 'Done']);
});
