/**
 * Algorithmic holiday calculation — only statutory holidays whose rule is
 * mathematically certain (fixed dates, nth/last weekday of a month, statutory
 * weekend-substitute rules, and Gregorian Easter offsets).
 *
 * Switched off by default (`null`). Covers US, UK, Canada, Germany, France, Spain.
 */

import { dayOfWeek, daysInMonth } from './calendarDates';

export type CalendarHolidayCountry = 'US' | 'GB' | 'CA' | 'DE' | 'FR' | 'ES';

export interface CalendarHoliday {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly name: string;
}

export interface HolidayCountryOption {
  readonly code: CalendarHolidayCountry;
  readonly name: string;
}

export const CALENDAR_HOLIDAY_COUNTRIES: readonly HolidayCountryOption[] = [
  { code: 'US', name: 'United States' },
  { code: 'GB', name: 'United Kingdom' },
  { code: 'CA', name: 'Canada' },
  { code: 'DE', name: 'Germany' },
  { code: 'FR', name: 'France' },
  { code: 'ES', name: 'Spain' },
];

/**
 * Anonymous Gregorian Easter algorithm (Meeus/Jones/Butcher).
 * Returns `{ month, day }` (month is 3 for March or 4 for April) for any Gregorian year.
 */
export function easterSunday(year: number): { readonly year: number; readonly month: number; readonly day: number } {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return { year, month, day };
}

/** Shifts a Gregorian date by `deltaDays` (positive or negative) using pure UTC date math. */
export function shiftDate(
  year: number,
  month: number,
  day: number,
  deltaDays: number,
): { readonly year: number; readonly month: number; readonly day: number } {
  const date = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  };
}

/**
 * Day of month for the `nth` (1..5) occurrence of `weekday` (0 = Sunday .. 6 = Saturday)
 * in `(year, month)`.
 */
export function nthWeekdayOfMonth(year: number, month: number, weekday: number, nth: number): number {
  const firstDow = dayOfWeek(year, month, 1);
  const delta = (weekday - firstDow + 7) % 7;
  return 1 + delta + (nth - 1) * 7;
}

/** Day of month for the last occurrence of `weekday` (0 = Sunday .. 6 = Saturday) in `(year, month)`. */
export function lastWeekdayOfMonth(year: number, month: number, weekday: number): number {
  const count = daysInMonth(year, month);
  const lastDow = dayOfWeek(year, month, count);
  const delta = (lastDow - weekday + 7) % 7;
  return count - delta;
}

/** Monday strictly preceding `day` in `(year, month)` (used for Canada's Victoria Day, Monday before May 25). */
function mondayBefore(year: number, month: number, beforeDay: number): number {
  for (let d = beforeDay - 1; d >= beforeDay - 7; d -= 1) {
    if (dayOfWeek(year, month, d) === 1) return d;
  }
  return beforeDay - 1;
}

/** Returns statutory holidays for `country` in Gregorian `year`. */
export function holidaysForYear(country: CalendarHolidayCountry, year: number): readonly CalendarHoliday[] {
  const easter = easterSunday(year);
  const fromEaster = (offset: number, name: string): CalendarHoliday => {
    const shifted = shiftDate(easter.year, easter.month, easter.day, offset);
    return { ...shifted, name };
  };
  const fixed = (month: number, day: number, name: string): CalendarHoliday => ({ year, month, day, name });

  switch (country) {
    case 'US':
      return [
        fixed(1, 1, 'New Year’s Day'),
        fixed(1, nthWeekdayOfMonth(year, 1, 1, 3), 'Martin Luther King Jr. Day'),
        fixed(2, nthWeekdayOfMonth(year, 2, 1, 3), 'Presidents’ Day'),
        fixed(5, lastWeekdayOfMonth(year, 5, 1), 'Memorial Day'),
        fixed(6, 19, 'Juneteenth'),
        fixed(7, 4, 'Independence Day'),
        fixed(9, nthWeekdayOfMonth(year, 9, 1, 1), 'Labor Day'),
        fixed(10, nthWeekdayOfMonth(year, 10, 1, 2), 'Indigenous Peoples’ Day'),
        fixed(11, 11, 'Veterans Day'),
        fixed(11, nthWeekdayOfMonth(year, 11, 4, 4), 'Thanksgiving'),
        fixed(12, 25, 'Christmas Day'),
      ];

    case 'GB': {
      // England & Wales statutory bank holidays (Banking and Financial Dealings Act 1971).
      const jan1Dow = dayOfWeek(year, 1, 1);
      const newYearSub = jan1Dow === 6 ? 3 : jan1Dow === 0 ? 2 : null;
      const dec25Dow = dayOfWeek(year, 12, 25);
      const christmasEntries: CalendarHoliday[] = [
        fixed(12, 25, 'Christmas Day'),
        fixed(12, 26, 'Boxing Day'),
      ];
      if (dec25Dow === 5) {
        // Dec 25 Fri, Dec 26 Sat → Dec 28 Mon substitute Boxing Day.
        christmasEntries.push(fixed(12, 28, 'Boxing Day (sub.)'));
      } else if (dec25Dow === 6) {
        // Dec 25 Sat, Dec 26 Sun → Dec 27 Mon & Dec 28 Tue substitutes.
        christmasEntries.push(fixed(12, 27, 'Christmas (sub.)'), fixed(12, 28, 'Boxing Day (sub.)'));
      } else if (dec25Dow === 0) {
        // Dec 25 Sun, Dec 26 Mon → Dec 27 Tue substitute Christmas Day.
        christmasEntries.push(fixed(12, 27, 'Christmas (sub.)'));
      }
      return [
        fixed(1, 1, 'New Year’s Day'),
        ...(newYearSub ? [fixed(1, newYearSub, 'New Year (sub.)')] : []),
        fromEaster(-2, 'Good Friday'),
        fromEaster(1, 'Easter Monday'),
        fixed(5, nthWeekdayOfMonth(year, 5, 1, 1), 'Early May Bank Holiday'),
        fixed(5, lastWeekdayOfMonth(year, 5, 1), 'Spring Bank Holiday'),
        fixed(8, lastWeekdayOfMonth(year, 8, 1), 'Summer Bank Holiday'),
        ...christmasEntries,
      ];
    }

    case 'CA': {
      // Federal statutory holidays (Holidays Act / Canada Labour Code).
      const jul1Dow = dayOfWeek(year, 7, 1);
      return [
        fixed(1, 1, 'New Year’s Day'),
        fromEaster(-2, 'Good Friday'),
        fixed(5, mondayBefore(year, 5, 25), 'Victoria Day'),
        fixed(7, jul1Dow === 0 ? 2 : 1, 'Canada Day'),
        fixed(9, nthWeekdayOfMonth(year, 9, 1, 1), 'Labour Day'),
        fixed(9, 30, 'Truth & Reconciliation'),
        fixed(10, nthWeekdayOfMonth(year, 10, 1, 2), 'Thanksgiving'),
        fixed(11, 11, 'Remembrance Day'),
        fixed(12, 25, 'Christmas Day'),
        fixed(12, 26, 'Boxing Day'),
      ];
    }

    case 'DE':
      // Nationwide German statutory holidays (bundeseinheitliche Feiertage).
      return [
        fixed(1, 1, 'Neujahr'),
        fromEaster(-2, 'Karfreitag'),
        fromEaster(1, 'Ostermontag'),
        fixed(5, 1, 'Tag der Arbeit'),
        fromEaster(39, 'Christi Himmelfahrt'),
        fromEaster(50, 'Pfingstmontag'),
        fixed(10, 3, 'Tag der Deutschen Einheit'),
        fixed(12, 25, '1. Weihnachtstag'),
        fixed(12, 26, '2. Weihnachtstag'),
      ];

    case 'FR':
      // French national statutory holidays (Code du travail L3133-1).
      return [
        fixed(1, 1, 'Jour de l’an'),
        fromEaster(1, 'Lundi de Pâques'),
        fixed(5, 1, 'Fête du Travail'),
        fixed(5, 8, 'Victoire 1945'),
        fromEaster(39, 'Ascension'),
        fromEaster(50, 'Lundi de Pentecôte'),
        fixed(7, 14, 'Fête nationale'),
        fixed(8, 15, 'Assomption'),
        fixed(11, 1, 'Toussaint'),
        fixed(11, 11, 'Armistice'),
        fixed(12, 25, 'Noël'),
      ];

    case 'ES':
      // Spanish nationwide holidays (fiestas nacionales no sustituibles).
      return [
        fixed(1, 1, 'Año Nuevo'),
        fixed(1, 6, 'Reyes'),
        fromEaster(-2, 'Viernes Santo'),
        fixed(5, 1, 'Día del Trabajo'),
        fixed(8, 15, 'Asunción'),
        fixed(10, 12, 'Fiesta Nacional'),
        fixed(11, 1, 'Todos los Santos'),
        fixed(12, 6, 'Constitución'),
        fixed(12, 8, 'Inmaculada'),
        fixed(12, 25, 'Navidad'),
      ];
  }
}

/** Holidays falling in a single `(year, month)`, mapped by day `1..31`. */
export function holidaysForMonth(
  country: CalendarHolidayCountry | null,
  year: number,
  month: number,
): ReadonlyMap<number, readonly CalendarHoliday[]> {
  const byDay = new Map<number, CalendarHoliday[]>();
  if (!country) return byDay;
  for (const holiday of holidaysForYear(country, year)) {
    if (holiday.year !== year || holiday.month !== month) continue;
    const list = byDay.get(holiday.day);
    if (list) list.push(holiday);
    else byDay.set(holiday.day, [holiday]);
  }
  return byDay;
}

const COMPACT_HOLIDAY_NAMES: Readonly<Record<string, string>> = {
  'New Year’s Day': 'New Year’s',
  'Martin Luther King Jr. Day': 'MLK Day',
  'Presidents’ Day': 'Presidents’',
  'Independence Day': 'Independence',
  'Indigenous Peoples’ Day': 'Indigenous Day',
  'Early May Bank Holiday': 'Early May',
  'Spring Bank Holiday': 'Spring Bank',
  'Summer Bank Holiday': 'Summer Bank',
  'Boxing Day (sub.)': 'Boxing (sub.)',
  'Christmas (sub.)': 'Christmas (sub.)',
  'New Year (sub.)': 'New Year (sub.)',
  'Truth & Reconciliation': 'Truth & Reconcil.',
  'Remembrance Day': 'Remembrance',
  'Tag der Deutschen Einheit': 'Dt. Einheit',
  'Christi Himmelfahrt': 'Himmelfahrt',
  '1. Weihnachtstag': '1. Weihnacht.',
  '2. Weihnachtstag': '2. Weihnacht.',
  'Lundi de Pentecôte': 'Pentecôte',
  'Todos los Santos': 'Todos Santos',
};

/** Concise holiday label for compact Desk tent cells and Year Poster legends. */
export function compactHolidayName(name: string, maxChars = 16): string {
  const mapped = COMPACT_HOLIDAY_NAMES[name] ?? name;
  return mapped.length > maxChars ? mapped.slice(0, maxChars - 1).trimEnd() + '…' : mapped;
}
