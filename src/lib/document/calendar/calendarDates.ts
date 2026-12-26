/**
 * Pure Gregorian calendar mathematics: leap years, weekday computation,
 * Sunday/Monday week grids, ISO-8601 and Sunday-start week numbers, and
 * 12-month calendar ranges starting from any month of any year.
 */

export type CalendarWeekStart = 'sunday' | 'monday';

export interface CalendarMonthRef {
  readonly year: number;
  /** 1 = January .. 12 = December. */
  readonly month: number;
}

export interface CalendarDayCell {
  /** 1..31 when the cell belongs to the month, or `null` for leading/trailing blank cells. */
  readonly day: number | null;
  readonly year: number;
  readonly month: number;
  /** 0 = Sunday .. 6 = Saturday. */
  readonly weekday: number;
  readonly isWeekend: boolean;
}

export interface CalendarWeekRow {
  /** ISO-8601 week number (when weekStart is Monday) or Sunday-first week number (when Sunday). */
  readonly weekNumber: number;
  readonly cells: readonly CalendarDayCell[];
}

export interface CalendarMonthGrid {
  readonly year: number;
  /** 1 = January .. 12 = December. */
  readonly month: number;
  readonly weekStart: CalendarWeekStart;
  readonly daysInMonth: number;
  /** Ordered weekday indices (0 = Sunday .. 6 = Saturday) for the 7 columns. */
  readonly weekdayOrder: readonly number[];
  readonly weeks: readonly CalendarWeekRow[];
}

const MONTH_LENGTHS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;

/** Regions whose calendar week traditionally starts on Sunday (CLDR supplemental weekData). */
const SUNDAY_FIRST_REGIONS = new Set([
  'US', 'CA', 'MX', 'BR', 'JP', 'KR', 'TW', 'HK', 'MO', 'IL', 'PH', 'SG',
  'CO', 'PE', 'VE', 'DO', 'GT', 'HN', 'NI', 'PA', 'PR', 'SV', 'ZA', 'ZW',
  'AU', 'NZ', 'IN', 'ID', 'TH', 'MY', 'SA', 'AE', 'EG', 'KE', 'NG', 'PK',
]);

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/** Days in Gregorian `month` (1..12) of `year`. */
export function daysInMonth(year: number, month: number): number {
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new RangeError(`Calendar month must be 1..12, got ${String(month)}.`);
  }
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  return MONTH_LENGTHS[month - 1]!;
}

/**
 * Gregorian day of week: 0 = Sunday, 1 = Monday, …, 6 = Saturday.
 * Uses Sakamoto's pure integer congruence (valid for all proleptic Gregorian years >= 1).
 */
export function dayOfWeek(year: number, month: number, day: number): number {
  const offsets = [0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4] as const;
  const adjustedYear = month < 3 ? year - 1 : year;
  const value = adjustedYear
    + Math.floor(adjustedYear / 4)
    - Math.floor(adjustedYear / 100)
    + Math.floor(adjustedYear / 400)
    + offsets[month - 1]!
    + day;
  return ((value % 7) + 7) % 7;
}

/** 1-based ordinal day of year (1..366). */
export function dayOfYear(year: number, month: number, day: number): number {
  let total = day;
  for (let m = 1; m < month; m += 1) total += daysInMonth(year, m);
  return total;
}

/**
 * ISO-8601 week number (1..53) for a Gregorian date.
 * Weeks start on Monday; week 1 is the week containing January 4 (the first Thursday).
 */
export function isoWeekNumber(year: number, month: number, day: number): number {
  // Convert Sunday=0..Saturday=6 into ISO Monday=1..Sunday=7.
  const dow = dayOfWeek(year, month, day);
  const isoDow = dow === 0 ? 7 : dow;
  // Shift to the Thursday of the same ISO week.
  const ordinal = dayOfYear(year, month, day);
  let thuOrdinal = ordinal + (4 - isoDow);
  let thuYear = year;

  if (thuOrdinal < 1) {
    thuYear = year - 1;
    thuOrdinal += isLeapYear(thuYear) ? 366 : 365;
  } else {
    const yearDays = isLeapYear(year) ? 366 : 365;
    if (thuOrdinal > yearDays) {
      thuYear = year + 1;
      thuOrdinal -= yearDays;
    }
  }

  return Math.floor((thuOrdinal - 1) / 7) + 1;
}

/**
 * Sunday-start week number (1..53, CLDR/US convention): week 1 of a year is the
 * Sunday–Saturday week containing January 1, so a trailing partial week in late
 * December that includes January 1 of the next year carries week 1 cleanly.
 */
export function sundayWeekNumber(year: number, month: number, day: number): number {
  const yearDays = isLeapYear(year) ? 366 : 365;
  const ordinal = dayOfYear(year, month, day);
  const dow = dayOfWeek(year, month, day);
  if (ordinal + (6 - dow) > yearDays) return 1;
  const jan1Dow = dayOfWeek(year, 1, 1);
  return Math.floor((ordinal - 1 + jan1Dow) / 7) + 1;
}

/** Ordered weekday indices for column headers, starting from `weekStart`. */
export function weekdayOrderFor(weekStart: CalendarWeekStart): readonly number[] {
  return weekStart === 'sunday' ? [0, 1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5, 6, 0];
}

/**
 * Builds the 4–6 week rows for one Gregorian month.
 * Leading and trailing cells outside the month have `day: null`.
 */
export function buildMonthGrid(
  year: number,
  month: number,
  weekStart: CalendarWeekStart,
): CalendarMonthGrid {
  const count = daysInMonth(year, month);
  const firstDow = dayOfWeek(year, month, 1);
  const startDow = weekStart === 'sunday' ? 0 : 1;
  const leadingBlanks = (firstDow - startDow + 7) % 7;
  const totalSlots = Math.ceil((leadingBlanks + count) / 7) * 7;
  const weekdayOrder = weekdayOrderFor(weekStart);
  const weeks: CalendarWeekRow[] = [];

  for (let rowStart = 0; rowStart < totalSlots; rowStart += 7) {
    const cells: CalendarDayCell[] = [];
    let anchorDay = 1;
    let foundAnchor = false;

    for (let col = 0; col < 7; col += 1) {
      const slot = rowStart + col;
      const dayNumber = slot - leadingBlanks + 1;
      const weekday = weekdayOrder[col]!;
      const valid = dayNumber >= 1 && dayNumber <= count;
      if (valid && !foundAnchor) {
        anchorDay = dayNumber;
        foundAnchor = true;
      }
      cells.push({
        day: valid ? dayNumber : null,
        year,
        month,
        weekday,
        isWeekend: weekday === 0 || weekday === 6,
      });
    }

    // For a Monday-start week, every day in the row shares the exact same ISO week number.
    // For a Sunday-start week, every day in the row shares the same Sunday week number.
    const weekNumber = weekStart === 'monday'
      ? isoWeekNumber(year, month, anchorDay)
      : sundayWeekNumber(year, month, anchorDay);

    weeks.push({ weekNumber, cells });
  }

  return {
    year,
    month,
    weekStart,
    daysInMonth: count,
    weekdayOrder,
    weeks,
  };
}

/** Twelve consecutive months starting at `(startYear, startMonth)`. */
export function calendarMonthsForRange(startYear: number, startMonth: number): readonly CalendarMonthRef[] {
  const months: CalendarMonthRef[] = [];
  for (let offset = 0; offset < 12; offset += 1) {
    const zeroBased = (startMonth - 1) + offset;
    const year = startYear + Math.floor(zeroBased / 12);
    const month = (zeroBased % 12) + 1;
    months.push({ year, month });
  }
  return months;
}

/** Default calendar year: next year during the last quarter (Oct–Dec), else the current year. */
export function defaultCalendarYear(now: Date = new Date()): number {
  return now.getMonth() >= 9 ? now.getFullYear() + 1 : now.getFullYear();
}

/**
 * Resolves the system's week start (Sunday or Monday) from the browser/runtime locale.
 * Uses `Intl.Locale.prototype.getWeekInfo()` / `weekInfo` when available, with a
 * deterministic regional table fallback so every runtime produces the right default.
 */
export function defaultWeekStart(
  locale: string | undefined = typeof navigator !== 'undefined' ? navigator.language : undefined,
): CalendarWeekStart {
  if (!locale) return 'monday';
  const normalized = locale.trim().replace(/_/g, '-');
  if (!normalized) return 'monday';

  try {
    const parsed = new Intl.Locale(normalized) as Intl.Locale & {
      getWeekInfo?: () => { firstDay?: number };
      weekInfo?: { firstDay?: number };
    };
    const info = typeof parsed.getWeekInfo === 'function' ? parsed.getWeekInfo() : parsed.weekInfo;
    if (info?.firstDay === 7) return 'sunday';
    if (info?.firstDay === 1) return 'monday';
    const region = parsed.maximize().region?.toUpperCase();
    if (region) return SUNDAY_FIRST_REGIONS.has(region) ? 'sunday' : 'monday';
  } catch {
    const match = /-([A-Za-z]{2})(?:$|[-])/u.exec(normalized);
    if (match?.[1]) return SUNDAY_FIRST_REGIONS.has(match[1].toUpperCase()) ? 'sunday' : 'monday';
  }
  return 'monday';
}
