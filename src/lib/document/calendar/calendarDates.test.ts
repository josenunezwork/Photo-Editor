import { describe, expect, it } from 'vitest';

import {
  buildMonthGrid,
  calendarMonthsForRange,
  dayOfWeek,
  daysInMonth,
  defaultCalendarYear,
  defaultWeekStart,
  isLeapYear,
  isoWeekNumber,
  sundayWeekNumber,
} from './calendarDates';
import {
  easterSunday,
  holidaysForMonth,
  holidaysForYear,
  type CalendarHolidayCountry,
} from './calendarHolidays';
import { formatCalendarYearSpan, formatMonthName, formatWeekdayNames } from './calendarLocale';

/** Published astronomical/Gregorian Easter Sunday dates for 2024–2032. */
const PUBLISHED_EASTER: Readonly<Record<number, readonly [month: number, day: number]>> = {
  2024: [3, 31],
  2025: [4, 20],
  2026: [4, 5],
  2027: [3, 28],
  2028: [4, 16],
  2029: [4, 1],
  2030: [4, 21],
  2031: [4, 13],
  2032: [3, 28],
};

describe('calendarDates — 2024 through 2032 exact verification', () => {
  it('matches JS Date.UTC for every single day of every month from 2024 to 2032 under both week starts', () => {
    for (let year = 2024; year <= 2032; year += 1) {
      const expectedLeap = new Date(Date.UTC(year, 1, 29)).getUTCMonth() === 1;
      expect(isLeapYear(year)).toBe(expectedLeap);

      for (let month = 1; month <= 12; month += 1) {
        const expectedDays = new Date(Date.UTC(year, month, 0)).getUTCDate();
        expect(daysInMonth(year, month)).toBe(expectedDays);

        for (const weekStart of ['sunday', 'monday'] as const) {
          const grid = buildMonthGrid(year, month, weekStart);
          expect(grid.daysInMonth).toBe(expectedDays);
          expect(grid.weekdayOrder).toEqual(weekStart === 'sunday' ? [0, 1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5, 6, 0]);
          expect(grid.weeks.length).toBeGreaterThanOrEqual(4);
          expect(grid.weeks.length).toBeLessThanOrEqual(6);

          const seenDays: number[] = [];
          for (const row of grid.weeks) {
            expect(row.cells).toHaveLength(7);
            expect(row.weekNumber).toBeGreaterThanOrEqual(1);
            expect(row.weekNumber).toBeLessThanOrEqual(53);

            for (let col = 0; col < 7; col += 1) {
              const cell = row.cells[col]!;
              expect(cell.weekday).toBe(grid.weekdayOrder[col]);
              if (cell.day !== null) {
                const jsDow = new Date(Date.UTC(year, month - 1, cell.day)).getUTCDay();
                expect(dayOfWeek(year, month, cell.day)).toBe(jsDow);
                expect(cell.weekday).toBe(jsDow);
                expect(cell.isWeekend).toBe(jsDow === 0 || jsDow === 6);
                seenDays.push(cell.day);
              }
            }
          }
          expect(seenDays).toEqual(Array.from({ length: expectedDays }, (_, idx) => idx + 1));
        }
      }
    }
  });

  it('verifies leap years 2024, 2028, 2032 and non-leap years 2025–2027, 2029–2031', () => {
    expect([2024, 2028, 2032].map((y) => daysInMonth(y, 2))).toEqual([29, 29, 29]);
    expect([2025, 2026, 2027, 2029, 2030, 2031].map((y) => daysInMonth(y, 2))).toEqual([28, 28, 28, 28, 28, 28]);
    // Century leap-year rules.
    expect(isLeapYear(1900)).toBe(false);
    expect(isLeapYear(2000)).toBe(true);
    expect(isLeapYear(2100)).toBe(false);
  });

  it('computes ISO-8601 week numbers (including 53-week years 2026 & 2032) and Sunday week numbers', () => {
    // 2026 starts on Thursday Jan 1 -> 53 ISO weeks; Dec 31 2026 is Thu of W53.
    expect(isoWeekNumber(2026, 1, 1)).toBe(1);
    expect(isoWeekNumber(2026, 12, 31)).toBe(53);
    // 2027 starts on Friday Jan 1 -> Jan 1–3 belong to 2026 W53; Mon Jan 4 is W01.
    expect(isoWeekNumber(2027, 1, 1)).toBe(53);
    expect(isoWeekNumber(2027, 1, 3)).toBe(53);
    expect(isoWeekNumber(2027, 1, 4)).toBe(1);
    // 2032 is a leap year starting on Thursday -> 53 ISO weeks.
    expect(isoWeekNumber(2032, 12, 30)).toBe(53);
    // Sunday-start week 1 contains Jan 1; Dec 31 2028 (Sun) shares W01 with Jan 1 2029 (Mon).
    expect(sundayWeekNumber(2027, 1, 1)).toBe(1);
    expect(sundayWeekNumber(2027, 1, 3)).toBe(2);
    expect(sundayWeekNumber(2028, 12, 30)).toBe(53);
    expect(sundayWeekNumber(2028, 12, 31)).toBe(1);
    expect(sundayWeekNumber(2029, 1, 1)).toBe(1);
  });

  it('rolls 12-month ranges cleanly across year boundaries and defaults to 2027 in late Dec 2026', () => {
    expect(defaultCalendarYear(new Date(Date.UTC(2026, 11, 26)))).toBe(2027);
    expect(defaultCalendarYear(new Date(Date.UTC(2027, 2, 15)))).toBe(2027);
    const midYear = calendarMonthsForRange(2027, 7);
    expect(midYear).toHaveLength(12);
    expect(midYear[0]).toEqual({ year: 2027, month: 7 });
    expect(midYear[5]).toEqual({ year: 2027, month: 12 });
    expect(midYear[6]).toEqual({ year: 2028, month: 1 });
    expect(midYear[11]).toEqual({ year: 2028, month: 6 });
    expect(formatCalendarYearSpan(2027, 1)).toBe('2027');
    expect(formatCalendarYearSpan(2027, 7)).toBe('2027–2028');
  });

  it('picks regional week starts and formats localized month and weekday names', () => {
    expect(defaultWeekStart('en-US')).toBe('sunday');
    expect(defaultWeekStart('de-DE')).toBe('monday');
    expect(defaultWeekStart('fr-FR')).toBe('monday');
    expect(defaultWeekStart('es-ES')).toBe('monday');
    expect(formatMonthName(1, 'es-ES', 'long')).toBe('Enero');
    expect(formatMonthName(1, 'fr-FR', 'long')).toBe('Janvier');
    expect(formatWeekdayNames('en-US', 'short')).toHaveLength(7);
  });
});

describe('calendarHolidays — Easter 2024–2032 and statutory rules for 6 countries', () => {
  it('matches published Gregorian Easter Sunday dates for every year from 2024 to 2032', () => {
    for (let year = 2024; year <= 2032; year += 1) {
      const easter = easterSunday(year);
      const [expectedMonth, expectedDay] = PUBLISHED_EASTER[year]!;
      expect([easter.month, easter.day]).toEqual([expectedMonth, expectedDay]);
      expect(dayOfWeek(easter.year, easter.month, easter.day)).toBe(0);
    }
  });

  it('computes fixed, nth-weekday, last-weekday, and Easter-anchored holidays accurately for 2027', () => {
    // 2027 Easter is Sunday March 28 -> Good Friday Mar 26, Easter Monday Mar 29, Ascension May 6, Whit Monday May 17.
    const find = (country: CalendarHolidayCountry, month: number, day: number) =>
      holidaysForYear(country, 2027).find((h) => h.month === month && h.day === day);

    // US 2027: MLK Jan 18 (3rd Mon), Memorial Day May 31 (last Mon), Labor Day Sep 6 (1st Mon), Thanksgiving Nov 25 (4th Thu).
    expect(find('US', 1, 18)?.name).toContain('Martin Luther King');
    expect(find('US', 5, 31)?.name).toBe('Memorial Day');
    expect(find('US', 9, 6)?.name).toBe('Labor Day');
    expect(find('US', 11, 25)?.name).toBe('Thanksgiving');
    expect(find('US', 7, 4)?.name).toBe('Independence Day');

    // GB 2027: Good Friday Mar 26, Easter Monday Mar 29, Early May May 3, Spring May 31, Summer Aug 30, Dec 25 Sat -> sub Dec 27 & 28.
    expect(find('GB', 3, 26)?.name).toBe('Good Friday');
    expect(find('GB', 3, 29)?.name).toBe('Easter Monday');
    expect(find('GB', 5, 3)?.name).toBe('Early May Bank Holiday');
    expect(find('GB', 5, 31)?.name).toBe('Spring Bank Holiday');
    expect(find('GB', 8, 30)?.name).toBe('Summer Bank Holiday');
    expect(find('GB', 12, 27)?.name).toContain('sub');
    expect(find('GB', 12, 28)?.name).toContain('sub');

    // CA 2027: Victoria Day is Mon before May 25 -> May 24; Thanksgiving 2nd Mon Oct -> Oct 11.
    expect(find('CA', 5, 24)?.name).toBe('Victoria Day');
    expect(find('CA', 10, 11)?.name).toBe('Thanksgiving');
    expect(find('CA', 7, 1)?.name).toBe('Canada Day');

    // DE 2027: Karfreitag Mar 26, Ostermontag Mar 29, Christi Himmelfahrt May 6, Pfingstmontag May 17.
    expect(find('DE', 3, 26)?.name).toBe('Karfreitag');
    expect(find('DE', 3, 29)?.name).toBe('Ostermontag');
    expect(find('DE', 5, 6)?.name).toBe('Christi Himmelfahrt');
    expect(find('DE', 5, 17)?.name).toBe('Pfingstmontag');
    expect(find('DE', 10, 3)?.name).toBe('Tag der Deutschen Einheit');

    // FR 2027: Lundi de Pâques Mar 29, Ascension May 6, Pentecôte May 17, Bastille Jul 14.
    expect(find('FR', 3, 29)?.name).toBe('Lundi de Pâques');
    expect(find('FR', 5, 6)?.name).toBe('Ascension');
    expect(find('FR', 5, 17)?.name).toBe('Lundi de Pentecôte');
    expect(find('FR', 7, 14)?.name).toBe('Fête nationale');

    // ES 2027: Reyes Jan 6, Viernes Santo Mar 26, Fiesta Nacional Oct 12, Constitución Dec 6.
    expect(find('ES', 1, 6)?.name).toBe('Reyes');
    expect(find('ES', 3, 26)?.name).toBe('Viernes Santo');
    expect(find('ES', 10, 12)?.name).toBe('Fiesta Nacional');
    expect(find('ES', 12, 6)?.name).toBe('Constitución');

    // Off by default yields an empty map.
    expect(holidaysForMonth(null, 2027, 12).size).toBe(0);
  });
});
