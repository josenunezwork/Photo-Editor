/** Gregorian calendar math (UTC Date), algorithmic holidays (6 countries, off by default), and Intl names. */

export type CalendarWeekStart = 'sunday' | 'monday';
export type CalendarHolidayCountry = 'US' | 'GB' | 'CA' | 'DE' | 'FR' | 'ES';
export interface CalendarMonthRef { readonly year: number; readonly month: number }
export interface CalendarDayCell { readonly day: number | null; readonly weekday: number; readonly isWeekend: boolean }
export interface CalendarWeekRow { readonly weekNumber: number; readonly cells: readonly CalendarDayCell[] }
export interface CalendarMonthGrid { readonly year: number; readonly month: number; readonly daysInMonth: number; readonly weekdayOrder: readonly number[]; readonly weeks: readonly CalendarWeekRow[] }
export interface CalendarHoliday { readonly year: number; readonly month: number; readonly day: number; readonly name: string }

const SUNDAY_FIRST = new Set('US CA MX BR JP KR TW HK MO IL PH SG CO PE VE DO GT HN NI PA PR SV ZA ZW AU NZ IN ID TH MY SA AE EG KE NG PK'.split(' '));
export const CALENDAR_HOLIDAY_COUNTRIES: readonly { readonly code: CalendarHolidayCountry; readonly name: string }[] = [
  { code: 'US', name: 'United States' }, { code: 'GB', name: 'United Kingdom' }, { code: 'CA', name: 'Canada' },
  { code: 'DE', name: 'Germany' }, { code: 'FR', name: 'France' }, { code: 'ES', name: 'Spain' },
];
export const CALENDAR_LOCALE_OPTIONS: readonly { readonly code: string; readonly label: string }[] = [
  { code: '', label: 'System language' }, { code: 'en-US', label: 'English (US)' }, { code: 'en-GB', label: 'English (UK)' },
  { code: 'es-ES', label: 'Español' }, { code: 'fr-FR', label: 'Français' }, { code: 'de-DE', label: 'Deutsch' },
  { code: 'it-IT', label: 'Italiano' }, { code: 'pt-PT', label: 'Português' }, { code: 'nl-NL', label: 'Nederlands' },
  { code: 'sv-SE', label: 'Svenska' }, { code: 'pl-PL', label: 'Polski' }, { code: 'ja-JP', label: '日本語' },
  { code: 'ko-KR', label: '한국어' }, { code: 'zh-CN', label: '中文' },
];

export const isLeapYear = (y: number) => new Date(Date.UTC(y, 1, 29)).getUTCMonth() === 1;
export function daysInMonth(y: number, m: number): number {
  if (!Number.isInteger(m) || m < 1 || m > 12) throw new RangeError(`Calendar month must be 1..12, got ${String(m)}.`);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}
export const dayOfWeek = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).getUTCDay();
const dayOfYear = (y: number, m: number, d: number) => Math.round((Date.UTC(y, m - 1, d) - Date.UTC(y, 0, 1)) / 86_400_000) + 1;

export function isoWeekNumber(y: number, m: number, d: number): number {
  const thu = new Date(Date.UTC(y, m - 1, d + 4 - (dayOfWeek(y, m, d) || 7)));
  return Math.floor((thu.getTime() - Date.UTC(thu.getUTCFullYear(), 0, 1)) / 604_800_000) + 1;
}

export function sundayWeekNumber(y: number, m: number, d: number): number {
  const ord = dayOfYear(y, m, d);
  return ord + (6 - dayOfWeek(y, m, d)) > (isLeapYear(y) ? 366 : 365) ? 1 : Math.floor((ord - 1 + dayOfWeek(y, 1, 1)) / 7) + 1;
}

export function buildMonthGrid(year: number, month: number, weekStart: CalendarWeekStart): CalendarMonthGrid {
  const count = daysInMonth(year, month), leading = (dayOfWeek(year, month, 1) - (weekStart === 'sunday' ? 0 : 1) + 7) % 7;
  const slots = Math.ceil((leading + count) / 7) * 7;
  const weekdayOrder = weekStart === 'sunday' ? [0, 1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5, 6, 0];
  const weeks: CalendarWeekRow[] = [];
  for (let row = 0; row < slots; row += 7) {
    let anchor = 1, found = false;
    const cells = weekdayOrder.map((weekday, col) => {
      const d = row + col - leading + 1, valid = d >= 1 && d <= count;
      if (valid && !found) { anchor = d; found = true; }
      return { day: valid ? d : null, weekday, isWeekend: weekday === 0 || weekday === 6 };
    });
    weeks.push({ weekNumber: weekStart === 'monday' ? isoWeekNumber(year, month, anchor) : sundayWeekNumber(year, month, anchor), cells });
  }
  return { year, month, daysInMonth: count, weekdayOrder, weeks };
}

export const calendarMonthsForRange = (y: number, m: number): readonly CalendarMonthRef[] =>
  Array.from({ length: 12 }, (_, i) => ({ year: y + Math.floor((m - 1 + i) / 12), month: ((m - 1 + i) % 12) + 1 }));
export const defaultCalendarYear = (now = new Date()) => (now.getMonth() >= 9 ? now.getFullYear() + 1 : now.getFullYear());

export function defaultWeekStart(locale: string | undefined = typeof navigator !== 'undefined' ? navigator.language : undefined): CalendarWeekStart {
  const norm = locale?.trim().replace(/_/g, '-');
  if (!norm) return 'monday';
  try {
    const p = new Intl.Locale(norm) as Intl.Locale & { getWeekInfo?: () => { firstDay?: number }; weekInfo?: { firstDay?: number } };
    const fd = (typeof p.getWeekInfo === 'function' ? p.getWeekInfo() : p.weekInfo)?.firstDay;
    if (fd === 7 || fd === 1) return fd === 7 ? 'sunday' : 'monday';
    const r = p.maximize().region?.toUpperCase();
    if (r) return SUNDAY_FIRST.has(r) ? 'sunday' : 'monday';
  } catch {
    const m = /-([A-Za-z]{2})(?:$|[-])/u.exec(norm);
    if (m?.[1]) return SUNDAY_FIRST.has(m[1].toUpperCase()) ? 'sunday' : 'monday';
  }
  return 'monday';
}

/** Anonymous Gregorian Easter (Meeus/Jones/Butcher). */
export function easterSunday(year: number) {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  return { year, month: Math.floor((h + l - 7 * m + 114) / 31), day: ((h + l - 7 * m + 114) % 31) + 1 };
}

const nthDow = (y: number, m: number, dow: number, nth: number) => 1 + ((dow - dayOfWeek(y, m, 1) + 7) % 7) + (nth - 1) * 7;
const lastDow = (y: number, m: number, dow: number) => daysInMonth(y, m) - ((dayOfWeek(y, m, daysInMonth(y, m)) - dow + 7) % 7);

const FIXED_HOLIDAYS: Readonly<Record<CalendarHolidayCountry, readonly (readonly [number, number, string])[]>> = {
  US: [[1, 1, 'New Year’s Day'], [6, 19, 'Juneteenth'], [7, 4, 'Independence Day'], [11, 11, 'Veterans Day'], [12, 25, 'Christmas Day']],
  GB: [[1, 1, 'New Year’s Day'], [12, 25, 'Christmas Day'], [12, 26, 'Boxing Day']],
  CA: [[1, 1, 'New Year’s Day'], [9, 30, 'Truth & Reconciliation'], [11, 11, 'Remembrance Day'], [12, 25, 'Christmas Day'], [12, 26, 'Boxing Day']],
  DE: [[1, 1, 'Neujahr'], [5, 1, 'Tag der Arbeit'], [10, 3, 'Tag der Deutschen Einheit'], [12, 25, '1. Weihnachtstag'], [12, 26, '2. Weihnachtstag']],
  FR: [[1, 1, 'Jour de l’an'], [5, 1, 'Fête du Travail'], [5, 8, 'Victoire 1945'], [7, 14, 'Fête nationale'], [8, 15, 'Assomption'], [11, 1, 'Toussaint'], [11, 11, 'Armistice'], [12, 25, 'Noël']],
  ES: [[1, 1, 'Año Nuevo'], [1, 6, 'Reyes'], [5, 1, 'Día del Trabajo'], [8, 15, 'Asunción'], [10, 12, 'Fiesta Nacional'], [11, 1, 'Todos los Santos'], [12, 6, 'Constitución'], [12, 8, 'Inmaculada'], [12, 25, 'Navidad']],
};
const EASTER_HOLIDAYS: Readonly<Record<CalendarHolidayCountry, readonly (readonly [number, string])[]>> = {
  US: [], GB: [[-2, 'Good Friday'], [1, 'Easter Monday']], CA: [[-2, 'Good Friday']],
  DE: [[-2, 'Karfreitag'], [1, 'Ostermontag'], [39, 'Christi Himmelfahrt'], [50, 'Pfingstmontag']],
  FR: [[1, 'Lundi de Pâques'], [39, 'Ascension'], [50, 'Lundi de Pentecôte']], ES: [[-2, 'Viernes Santo']],
};

export function holidaysForYear(country: CalendarHolidayCountry, year: number): readonly CalendarHoliday[] {
  const e = easterSunday(year), out: CalendarHoliday[] = FIXED_HOLIDAYS[country].map(([month, day, name]) => ({ year, month, day, name }));
  for (const [off, name] of EASTER_HOLIDAYS[country]) {
    const dt = new Date(Date.UTC(e.year, e.month - 1, e.day + off));
    out.push({ year: dt.getUTCFullYear(), month: dt.getUTCMonth() + 1, day: dt.getUTCDate(), name });
  }
  const add = (month: number, day: number, name: string) => out.push({ year, month, day, name });
  if (country === 'US') {
    add(1, nthDow(year, 1, 1, 3), 'Martin Luther King Jr. Day'); add(2, nthDow(year, 2, 1, 3), 'Presidents’ Day');
    add(5, lastDow(year, 5, 1), 'Memorial Day'); add(9, nthDow(year, 9, 1, 1), 'Labor Day');
    add(10, nthDow(year, 10, 1, 2), 'Indigenous Peoples’ Day'); add(11, nthDow(year, 11, 4, 4), 'Thanksgiving');
  } else if (country === 'GB') {
    const j1 = dayOfWeek(year, 1, 1), d25 = dayOfWeek(year, 12, 25);
    if (j1 === 6 || j1 === 0) add(1, j1 === 6 ? 3 : 2, 'New Year (sub.)');
    add(5, nthDow(year, 5, 1, 1), 'Early May Bank Holiday'); add(5, lastDow(year, 5, 1), 'Spring Bank Holiday'); add(8, lastDow(year, 8, 1), 'Summer Bank Holiday');
    if (d25 === 5) add(12, 28, 'Boxing Day (sub.)');
    else if (d25 === 6) { add(12, 27, 'Christmas (sub.)'); add(12, 28, 'Boxing Day (sub.)'); }
    else if (d25 === 0) add(12, 27, 'Christmas (sub.)');
  } else if (country === 'CA') {
    add(5, 24 - ((dayOfWeek(year, 5, 24) - 1 + 7) % 7), 'Victoria Day');
    add(7, dayOfWeek(year, 7, 1) === 0 ? 2 : 1, 'Canada Day');
    add(9, nthDow(year, 9, 1, 1), 'Labour Day'); add(10, nthDow(year, 10, 1, 2), 'Thanksgiving');
  }
  return out;
}

export function holidaysForMonth(country: CalendarHolidayCountry | null, year: number, month: number): ReadonlyMap<number, readonly CalendarHoliday[]> {
  const map = new Map<number, CalendarHoliday[]>();
  if (!country) return map;
  for (const h of holidaysForYear(country, year)) if (h.year === year && h.month === month) (map.get(h.day) ?? (map.set(h.day, []), map.get(h.day)!)).push(h);
  return map;
}

const locOf = (locale: string) => locale.trim() || (typeof navigator !== 'undefined' && navigator.language) || 'en-US';
const cap = (v: string, loc: string) => { const f = Array.from(v)[0]; return f ? f.toLocaleUpperCase(loc) + v.slice(f.length) : v; };
export const formatMonthName = (m: number, locale: string, style: 'long' | 'short' = 'long') =>
  cap(new Intl.DateTimeFormat(locOf(locale), { month: style, timeZone: 'UTC' }).format(new Date(Date.UTC(2027, m - 1, 15, 12))), locOf(locale));
export function formatWeekdayNames(locale: string, style: 'short' | 'narrow' = 'short'): readonly string[] {
  const loc = locOf(locale), fmt = new Intl.DateTimeFormat(loc, { weekday: style, timeZone: 'UTC' });
  return Array.from({ length: 7 }, (_, d) => cap(fmt.format(new Date(Date.UTC(2027, 0, 3 + d, 12))).replace(/\.$/u, ''), loc));
}
export const formatCalendarYearSpan = (y: number, m: number) => (m === 1 ? y.toString() : `${y}–${y + 1}`);
export const formatCalendarRangeSubtitle = (y: number, m: number, loc: string) =>
  m === 1 ? `${formatMonthName(1, loc)} — ${formatMonthName(12, loc)}` : `${formatMonthName(m, loc)} ${y} — ${formatMonthName(((m + 10) % 12) + 1, loc)} ${y + 1}`;
