import { expect, it } from 'vitest';

import { planBackAt } from './claudePlanLimit';

const NOW = new Date(2026, 11, 30, 11, 0).getTime(), at = (hour: number, minute = 0, day = 30): number => new Date(2026, 11, day, hour, minute).getTime();
const lines = (...events: object[]): string => events.map((one) => JSON.stringify(one)).join('\n');
const refused = (rateLimitType: string, resetsAt?: number): object => ({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType, resetsAt } });
const said = (result: string): object => ({ type: 'result', is_error: true, result });

it('takes the time from the record that refused, and the later one of two', () => {
  expect(planBackAt(lines(refused('five_hour', at(14) / 1000), refused('seven_day', at(9, 0, 31) / 1000), said('You’ve hit your limit · resets 2pm')), NOW)).toBe(at(9, 0, 31));
});

it('reads the hour in the sentence, today or tomorrow', () => {
  expect([planBackAt(lines(said('You’ve hit your session limit · resets 2:10pm (Europe/Madrid)')), NOW), planBackAt(lines(said("You've hit your limit · resets 12am")), NOW)]).toEqual([at(14, 10), at(0, 0, 31)]);
});

it('says nothing where Claude said nothing, or a time that cannot be', () => {
  expect([planBackAt(lines(said('You’ve hit your weekly limit')), NOW), planBackAt(lines(refused('five_hour', 1), said('Something else resets 3pm')), NOW), planBackAt('no answer', NOW)]).toEqual([null, null, null]);
});
