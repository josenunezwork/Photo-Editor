/**
 * How the app writes a time. One rule set, so a card, a menu and a dialog never spell the same moment differently:
 *
 * - `whenText`: how long ago. Relative under a day ("5 min ago", "3 hr ago"), then "Yesterday", then the weekday
 *   within a week, then a short date whose year shows only when it is not this year.
 * - `exactTimeText`: the whole date and time, for the tooltip behind `whenText` and for records that need it.
 * - `durationText`: a settled length of time ("2 min 5 s"). `runningClockText`: a clock still ticking ("2:05"), whose
 *   width must not jump each second.
 *
 * Stored times are only checked to be numbers, and `Intl` and `toISOString` throw on one outside the Date range, so
 * every function here answers a bad time with a dash (or nothing, for an attribute) instead of throwing.
 */

export const NO_TIME = '—';

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function validDate(at: number | null | undefined): Date | null {
  if (typeof at !== 'number') return null;
  const date = new Date(at);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Longest a kept formatter outlives a change of time zone or language that the offset check below cannot see. */
const FORMATTERS_KEPT_MS = SECOND;
/** More than the shapes this file writes, in several languages. */
const FORMATTERS_MAX = 32;
const formatters = new Map<string, Intl.DateTimeFormat>();
let formattersMadeAt = 0;
let formattersOffset = 0;

/**
 * Building an `Intl.DateTimeFormat` costs far more than using one, and a long list (History) writes a time per row on
 * every change, so one is kept for each language and set of options. A formatter holds the time zone and default
 * language it was built under, and neither announces a change everywhere; so all are dropped once the device's offset
 * from UTC differs, and every second in any case, which also covers a new language or a zone with the same offset today.
 */
function formatterFor(options: Intl.DateTimeFormatOptions, locale: string | undefined): Intl.DateTimeFormat {
  const now = new Date();
  const age = now.getTime() - formattersMadeAt;
  const offset = now.getTimezoneOffset();
  // A negative age is a clock that was set back.
  if (age < 0 || age >= FORMATTERS_KEPT_MS || offset !== formattersOffset || formatters.size >= FORMATTERS_MAX) {
    formatters.clear();
    formattersMadeAt = now.getTime();
    formattersOffset = offset;
  }
  // The key spells out every option: the same ones in another order only build a second formatter.
  const key = JSON.stringify([locale, options]);
  let formatter = formatters.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, options);
    formatters.set(key, formatter);
  }
  return formatter;
}

function format(at: number, options: Intl.DateTimeFormatOptions, locale?: string): string {
  const date = validDate(at);
  return date ? formatterFor(options, locale).format(date) : NO_TIME;
}

/** Whole calendar days from one moment to a later one, in this device's time zone; a clock change does not shift it. */
export function calendarDaysBetween(from: number, to: number): number {
  const day = (at: number) => {
    const date = new Date(at);
    return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY;
  };
  return day(to) - day(from);
}

/** `'Dec 3'`, or `'Dec 3, 2025'` once that is not this year. */
export function shortDateText(at: number, now: number = Date.now(), locale?: string): string {
  const date = validDate(at);
  if (!date) return NO_TIME;
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  return format(at, { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) }, locale);
}

/** `'Tuesday'`. */
export function weekdayText(at: number, locale?: string): string {
  return format(at, { weekday: 'long' }, locale);
}

/** How long ago, as a label of its own: `'Just now'`, `'5 min ago'`, `'3 hr ago'`, `'Yesterday'`, `'Tuesday'`, `'Dec 3'`. */
export function whenText(at: number, now: number = Date.now(), locale?: string): string {
  if (!validDate(at)) return NO_TIME;
  const age = now - at;
  // A little ahead is a clock that was set back; a day or more ahead is a date, and "Just now" would be untrue.
  if (age <= -DAY) return shortDateText(at, now, locale);
  if (age < MINUTE) return 'Just now';
  if (age < HOUR) return `${Math.floor(age / MINUTE).toString()} min ago`;
  const days = calendarDaysBetween(at, now);
  // `days < 1` past 24 hours is the long day a clock change makes.
  if (age < DAY || days < 1) return `${Math.floor(age / HOUR).toString()} hr ago`;
  if (days === 1) return 'Yesterday';
  return days < 7 ? weekdayText(at, locale) : shortDateText(at, now, locale);
}

/** `whenText` after a word: "Edited just now", "Deleted yesterday". Weekdays and months keep their capital. */
export function whenFragment(when: string): string {
  return when === 'Just now' || when === 'Yesterday' ? when.toLowerCase() : when;
}

/** `'Dec 3, 2026, 3:40 PM'`. `seconds` is for lists whose entries can share a minute. */
export function exactTimeText(at: number, options: { readonly seconds?: boolean; readonly locale?: string } = {}): string {
  return format(at, { dateStyle: 'medium', timeStyle: options.seconds ? 'medium' : 'short' }, options.locale);
}

/** `exactTimeText` for a `title`: absent, not a dash, when there is no time to show. */
export function exactTimeTitle(at: number | null | undefined): string | undefined {
  return typeof at === 'number' && validDate(at) ? exactTimeText(at) : undefined;
}

/** The `dateTime` attribute of a `<time>`; absent for a bad time, where `toISOString` would throw. */
export function machineTime(at: number): string | undefined {
  return validDate(at)?.toISOString();
}

/** `'3:40 PM'`. */
export function clockTimeText(at: number, options: { readonly seconds?: boolean; readonly locale?: string } = {}): string {
  return format(at, { hour: 'numeric', minute: '2-digit', ...(options.seconds ? { second: '2-digit' } : {}) }, options.locale);
}

/** A time still to come: `'3:40 PM'` within the next 20 hours, otherwise with its day (`'Fri 3:40 PM'`). */
export function upcomingTimeText(at: number, now: number, locale?: string): string {
  return at - now < 20 * HOUR ? clockTimeText(at, { locale })
    : format(at, { weekday: 'short', hour: 'numeric', minute: '2-digit' }, locale);
}

/** A settled length of time: `'45 s'`, `'2 min 5 s'`, `'1 hr 20 min'`. A part at zero is left out. */
export function durationText(ms: number): string {
  if (!Number.isFinite(ms)) return NO_TIME;
  const seconds = Math.max(0, Math.round(ms / SECOND));
  if (seconds < 60) return `${seconds.toString()} s`;
  // An hour or more is said to the minute, rounded before it is split so it never reads "1 hr 60 min".
  const [whole, rest, unit, restUnit] = seconds < 3_600
    ? [Math.floor(seconds / 60), seconds % 60, 'min', 's']
    : [Math.floor(Math.round(seconds / 60) / 60), Math.round(seconds / 60) % 60, 'hr', 'min'];
  return `${whole.toString()} ${unit}${rest === 0 ? '' : ` ${rest.toString()} ${restUnit}`}`;
}

/** A clock still running, as `m:ss`: `'0:07'`, `'12:05'`. Whole seconds passed, so it never runs ahead. */
export function runningClockText(ms: number): string {
  const seconds = Number.isFinite(ms) ? Math.max(0, Math.floor(ms / SECOND)) : 0;
  return `${Math.floor(seconds / 60).toString()}:${(seconds % 60).toString().padStart(2, '0')}`;
}

/** The estimate beside a progress line: `'less than a minute left'`, `'about 7 min left'`, `'about 2 hr 15 min left'`. */
export function timeLeftText(ms: number): string {
  if (!Number.isFinite(ms) || ms < MINUTE) return 'less than a minute left';
  // Past an hour the estimate is not good to the minute.
  const step = ms < HOUR ? MINUTE : 5 * MINUTE;
  return `about ${durationText(Math.round(ms / step) * step)} left`;
}
