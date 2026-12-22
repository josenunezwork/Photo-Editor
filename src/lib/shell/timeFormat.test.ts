import { describe, expect, it } from 'vitest';
import {
  NO_TIME, calendarDaysBetween, clockTimeText, durationText, exactTimeText, exactTimeTitle, machineTime, runningClockText,
  shortDateText, timeLeftText, upcomingTimeText, whenFragment, whenText,
} from './timeFormat';

const at = (year: number, month: number, day: number, hour = 12, minute = 0) => new Date(year, month - 1, day, hour, minute).getTime();
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** A Thursday afternoon. */
const now = at(2026, 12, 17, 15, 0);
const plain = (text: string) => text.replaceAll('\u202f', ' ');
const BAD = [Number.NaN, Number.POSITIVE_INFINITY, 9e15, -9e15];

describe('whenText', () => {
  it('is relative under a day', () => {
    expect(whenText(now, now)).toBe('Just now');
    expect(whenText(now - 59_999, now)).toBe('Just now');
    expect(whenText(now - MINUTE, now)).toBe('1 min ago');
    expect(whenText(now - 59 * MINUTE, now)).toBe('59 min ago');
    expect(whenText(now - HOUR, now)).toBe('1 hr ago');
    expect(whenText(now - 23 * HOUR, now)).toBe('23 hr ago');
  });

  it('then says Yesterday, the weekday within a week, and the date after that', () => {
    expect(whenText(now - 24 * HOUR, now, 'en-US')).toBe('Yesterday');
    expect(whenText(at(2026, 12, 16, 0, 5), now, 'en-US')).toBe('Yesterday');
    expect(whenText(at(2026, 12, 15, 23, 55), now, 'en-US')).toBe('Tuesday');
    expect(whenText(at(2026, 12, 11), now, 'en-US')).toBe('Friday');
    expect(whenText(at(2026, 12, 10), now, 'en-US')).toBe('Dec 10');
    expect(whenText(at(2026, 1, 3), now, 'en-US')).toBe('Jan 3');
  });

  it('shows the year only when it differs', () => {
    expect(whenText(at(2025, 12, 3), now, 'en-US')).toBe('Dec 3, 2025');
    expect(shortDateText(at(2026, 12, 20), at(2027, 1, 2), 'en-GB')).toBe('20 Dec 2026');
  });

  it('reads a clock set back as now, and a time a day or more ahead as its date', () => {
    expect(whenText(now + 10_000, now)).toBe('Just now');
    expect(whenText(at(2027, 3, 4), now, 'en-US')).toBe('Mar 4, 2027');
  });

  it('reads inside a sentence without lowering a weekday or a month', () => {
    expect(['Just now', 'Yesterday', 'Tuesday', 'Dec 3', '5 min ago', NO_TIME].map(whenFragment))
      .toEqual(['just now', 'yesterday', 'Tuesday', 'Dec 3', '5 min ago', NO_TIME]);
  });
});

describe('a time that cannot be read', () => {
  it.each(BAD)('%s is a dash or nothing, never a throw', bad => {
    for (const text of [
      whenText(bad, now), exactTimeText(bad), exactTimeText(bad, { seconds: true }), clockTimeText(bad), shortDateText(bad, now),
    ]) expect(text).toBe(NO_TIME);
    expect(exactTimeTitle(bad)).toBeUndefined();
    expect(machineTime(bad)).toBeUndefined();
  });

  it('gives no tooltip for a time that was never set', () => {
    expect(exactTimeTitle(undefined)).toBeUndefined();
    expect(exactTimeTitle(null)).toBeUndefined();
  });
});

it('gives the exact time with its date, and seconds only when asked', () => {
  const moment = new Date(2026, 11, 3, 15, 40, 12).getTime();
  expect(plain(exactTimeText(moment, { locale: 'en-US' }))).toBe('Dec 3, 2026, 3:40 PM');
  expect(plain(exactTimeText(moment, { locale: 'en-US', seconds: true }))).toBe('Dec 3, 2026, 3:40:12 PM');
  expect(plain(clockTimeText(moment, { locale: 'en-US' }))).toBe('3:40 PM');
});

it('names the day of a coming time only past 20 hours', () => {
  expect(plain(upcomingTimeText(now + HOUR, now, 'en-US'))).toBe('4:00 PM');
  expect(plain(upcomingTimeText(now + 24 * HOUR, now, 'en-US'))).toBe('Fri 3:00 PM');
});

it('counts calendar days, not spans of 24 hours', () => {
  expect(calendarDaysBetween(at(2026, 12, 16, 23, 59), at(2026, 12, 17, 0, 1))).toBe(1);
  expect(calendarDaysBetween(at(2026, 12, 17, 0, 1), at(2026, 12, 17, 23, 59))).toBe(0);
});

it('writes a settled duration in its two largest units', () => {
  expect([0, 45_000, 59_600, 125_000, 120_000, HOUR, 80 * MINUTE, 2 * HOUR - 1_000].map(durationText))
    .toEqual(['0 s', '45 s', '1 min', '2 min 5 s', '2 min', '1 hr', '1 hr 20 min', '2 hr']);
  expect(durationText(Number.NaN)).toBe(NO_TIME);
});

it('writes a running clock as m:ss of whole seconds passed', () => {
  expect([-5, 0, 7_900, 65_000, 725_000, Number.NaN].map(runningClockText)).toEqual(['0:00', '0:00', '0:07', '1:05', '12:05', '0:00']);
});

it('writes time left in minutes, then hours', () => {
  expect([1_000, 59_999, 90_000, 7 * MINUTE, 59.8 * MINUTE, 133 * MINUTE].map(timeLeftText)).toEqual([
    'less than a minute left', 'less than a minute left', 'about 2 min left', 'about 7 min left', 'about 1 hr left', 'about 2 hr 15 min left',
  ]);
});
