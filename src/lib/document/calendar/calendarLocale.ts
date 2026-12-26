/**
 * Localized month and weekday names via `Intl.DateTimeFormat` using UTC noon
 * reference dates so timezone offsets can never shift a month or weekday.
 */

export interface CalendarLocaleOption {
  /** Empty string means the device's own system language. */
  readonly code: string;
  readonly label: string;
}

export const CALENDAR_LOCALE_OPTIONS: readonly CalendarLocaleOption[] = [
  { code: '', label: 'System language' },
  { code: 'en-US', label: 'English (US)' },
  { code: 'en-GB', label: 'English (UK)' },
  { code: 'es-ES', label: 'Español' },
  { code: 'fr-FR', label: 'Français' },
  { code: 'de-DE', label: 'Deutsch' },
  { code: 'it-IT', label: 'Italiano' },
  { code: 'pt-PT', label: 'Português' },
  { code: 'nl-NL', label: 'Nederlands' },
  { code: 'sv-SE', label: 'Svenska' },
  { code: 'pl-PL', label: 'Polski' },
  { code: 'ja-JP', label: '日本語' },
  { code: 'ko-KR', label: '한국어' },
  { code: 'zh-CN', label: '中文' },
];

export function resolveCalendarLocale(locale: string): string {
  const trimmed = locale.trim();
  if (trimmed) return trimmed;
  if (typeof navigator !== 'undefined' && navigator.language) return navigator.language;
  return 'en-US';
}

function capitalizeFirst(value: string, locale: string): string {
  if (!value) return value;
  const first = Array.from(value)[0];
  if (!first) return value;
  return first.toLocaleUpperCase(locale) + value.slice(first.length);
}

/** Full localized month name (`month` is 1..12), title-cased for display headers. */
export function formatMonthName(month: number, locale: string, style: 'long' | 'short' = 'long'): string {
  const resolved = resolveCalendarLocale(locale);
  // 2027-MM-15T12:00:00Z is safely mid-month and mid-day in every timezone.
  const date = new Date(Date.UTC(2027, month - 1, 15, 12, 0, 0));
  const raw = new Intl.DateTimeFormat(resolved, { month: style, timeZone: 'UTC' }).format(date);
  return capitalizeFirst(raw, resolved);
}

/**
 * Localized weekday labels indexed by 0 = Sunday .. 6 = Saturday.
 * `2027-01-03` is a Sunday, so `3 + dow` hits Sunday..Saturday exactly.
 */
export function formatWeekdayNames(locale: string, style: 'short' | 'narrow' | 'long' = 'short'): readonly string[] {
  const resolved = resolveCalendarLocale(locale);
  const formatter = new Intl.DateTimeFormat(resolved, { weekday: style, timeZone: 'UTC' });
  const names: string[] = [];
  for (let dow = 0; dow < 7; dow += 1) {
    const date = new Date(Date.UTC(2027, 0, 3 + dow, 12, 0, 0));
    const raw = formatter.format(date).replace(/\.$/u, '');
    names.push(capitalizeFirst(raw, resolved));
  }
  return names;
}

/** Clean cover range label, e.g. `"2027"` or `"2027–2028"`. */
export function formatCalendarYearSpan(startYear: number, startMonth: number): string {
  return startMonth === 1 ? startYear.toString() : `${startYear.toString()}–${(startYear + 1).toString()}`;
}

/** Clean cover subtitle, e.g. `"January — December"` or `"July 2027 — June 2028"`. */
export function formatCalendarRangeSubtitle(startYear: number, startMonth: number, locale: string): string {
  const firstMonth = formatMonthName(startMonth, locale, 'long');
  const endMonthIndex = ((startMonth + 10) % 12) + 1;
  const lastMonth = formatMonthName(endMonthIndex, locale, 'long');
  if (startMonth === 1) return `${firstMonth} — ${lastMonth}`;
  return `${firstMonth} ${startYear.toString()} — ${lastMonth} ${(startYear + 1).toString()}`;
}
