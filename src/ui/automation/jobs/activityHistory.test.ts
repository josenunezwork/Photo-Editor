import { expect, it } from 'vitest';
import { activityRowTime } from './activityHistory';

it('names today and yesterday, then the date, with the year only when it differs', () => {
  const now = new Date(2026, 11, 21, 9, 0).getTime();
  const clock = (at: Date) => at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const today = new Date(2026, 11, 21, 0, 5);
  const yesterday = new Date(2026, 11, 20, 23, 55);
  const earlier = new Date(2026, 11, 3, 15, 40);
  const lastYear = new Date(2025, 11, 3, 15, 40);
  expect(activityRowTime(today.getTime(), now)).toBe(`Today, ${clock(today)}`);
  expect(activityRowTime(yesterday.getTime(), now)).toBe(`Yesterday, ${clock(yesterday)}`);
  expect(activityRowTime(earlier.getTime(), now)).toBe(`${earlier.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}, ${clock(earlier)}`);
  expect(activityRowTime(earlier.getTime(), now)).not.toContain('2026');
  expect(activityRowTime(lastYear.getTime(), now)).toContain('2025');
  expect(activityRowTime(Number.NaN, now)).toBe('Time unavailable');
});
