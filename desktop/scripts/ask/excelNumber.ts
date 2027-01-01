/** A number in an Excel cell as the person sees it there: a price with its sign, a date as a day, an article number with its zeros. */

export interface NumberSeen { readonly text: string; /** The format has something that is not followed here, so the number stands plainly. */ readonly isPlain: boolean; /** The color that the format itself gives it, such as [White], as six signs; null where it gives none. */ readonly color: string | null }
export interface NumberManner { /** Of the file: days are counted from 1904. */ readonly is1904: boolean; /** Excel takes the comma and the short date from the Mac and does not write them into the file. */ readonly locale: string }

/** Formats that a file names by number alone. `SHORT` is ours: the short date of the Mac, which stands for the day after it. */
const BY_NUMBER: Readonly<Record<number, string>> = {
  0: 'General', 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 5: '"$"#,##0;("$"#,##0)', 6: '"$"#,##0;("$"#,##0)', 7: '"$"#,##0.00;("$"#,##0.00)', 8: '"$"#,##0.00;("$"#,##0.00)', 9: '0%', 10: '0.00%', 11: '0.00E+00', 12: '# ?/?', 13: '# ??/??',
  14: '[$-SHORT]d', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy', 18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM', 20: 'h:mm', 21: 'h:mm:ss', 22: '[$-SHORT]d h:mm', 37: '#,##0;(#,##0)', 38: '#,##0;(#,##0)', 39: '#,##0.00;(#,##0.00)', 40: '#,##0.00;(#,##0.00)',
  41: '#,##0;-#,##0;"-"', 42: '"$"#,##0;-"$"#,##0;"$-"', 43: '#,##0.00;-#,##0.00;"-"', 44: '"$"#,##0.00;-"$"#,##0.00;"$-"', 45: 'mm:ss', 46: '[h]:mm:ss', 49: '@',
};
export const formatByNumber = (id: number): string => BY_NUMBER[id] ?? 'General';

const COLORS: Readonly<Record<string, string>> = { black: '000000', white: 'ffffff', red: 'ff0000', green: '00ff00', blue: '0000ff', yellow: 'ffff00', magenta: 'ff00ff', cyan: '00ffff', color1: '000000', color2: 'ffffff' };
/** Which numbers a section is for, such as [>100]. */
const CONDITION = /\[(<=|>=|<>|<|>|=)\s*(-?\d{1,15}(?:\.\d{1,15})?)\]/u;
/** More places than any price, date or measure has. */
const MOST_PLACES = 30;
const LANGUAGES: Readonly<Record<string, string>> = { '409': 'en-US', '809': 'en-GB', '407': 'de-DE', '40C': 'fr-FR', '410': 'it-IT', '40A': 'es-ES', C0A: 'es-ES', '413': 'nl-NL', '416': 'pt-BR', '816': 'pt-PT', '415': 'pl-PL' };
type Part =
  | { readonly is: 'text'; readonly text: string }
  | { readonly is: 'digit'; readonly of: string }
  | { readonly is: 'date'; readonly of: string }
  | { readonly is: 'elapsed'; readonly of: string }
  | { readonly is: 'point' | 'comma' | 'percent' | 'general' | 'half' | 'given' | 'short' | 'long' | 'time' }
  | { readonly is: 'power'; readonly hasPlus: boolean };

/** A section: what stands between two semicolons. */
function sectionsOf(format: string): readonly string[] {
  return format.match(/(?:"[^"]*"|\\.|\[[^\]]*\]|[^;"\\[]|["\\[])+|(?<=;|^)(?=;|$)/gsu) ?? [''];
}
/** Null where it has something that is not followed here. */
function partsOf(section: string): { readonly parts: readonly Part[]; readonly language: string | null; readonly color: string | null } | null {
  const parts: Part[] = [];
  let language: string | null = null, color: string | null = null;
  for (const [one] of section.matchAll(/"[^"]*"?|\\.|_.|\*.|\[[^\]]*\]|General|AM\/PM|A\/P|E[+-]|y+|m+|d+|h+|s+|[\s\S]/giu)) {
    const first = one[0]!, low = one.toLowerCase();
    if (first === '"') parts.push({ is: 'text', text: one.replaceAll('"', '') });
    else if (first === '\\' && one.length > 1) parts.push({ is: 'text', text: one.slice(1) });
    else if (first === '_' || first === '*') continue;
    else if (first === '[') {
      const money = /^\[\$([^\]-]*)(?:-([^\]]*))?\]$/u.exec(one);
      if (money) {
        const code = (money[2] ?? '').toUpperCase();
        if (money[1]) parts.push({ is: 'text', text: money[1] });
        if (code === 'SHORT') parts.push({ is: 'short' }); else if (code === 'F800') parts.push({ is: 'long' }); else if (code === 'F400') parts.push({ is: 'time' });
        language = LANGUAGES[code.replace(/^0+/u, '')] ?? language;
      } else if (/^\[(?:h+|m+|s+)\]$/u.test(low)) parts.push({ is: 'elapsed', of: low.slice(1, -1) });
      else if (/^\[(?:black|blue|cyan|green|magenta|red|white|yellow|color ?\d+)\]$/u.test(low)) color = COLORS[low.slice(1, -1).replace(' ', '')] ?? null;
      else if (!CONDITION.test(one)) return null;
    } else if (low === 'general') parts.push({ is: 'general' });
    else if (low === 'am/pm' || low === 'a/p') parts.push({ is: 'half' });
    else if (low === 'e+' || low === 'e-') parts.push({ is: 'power', hasPlus: low === 'e+' });
    else if (/^[ymdhs]/u.test(low)) parts.push({ is: 'date', of: low });
    else if (first === '0' || first === '#' || first === '?') parts.push({ is: 'digit', of: first });
    else if (first === '.') parts.push({ is: 'point' });
    else if (first === ',') parts.push({ is: 'comma' });
    else if (first === '%') parts.push({ is: 'percent' });
    else if (first === '@') parts.push({ is: 'given' });
    else parts.push({ is: 'text', text: one });
  }
  return { parts, language, color };
}

/** To so many places, a half away from zero, by the fifteen digits that Excel counts. */
function rounded(value: number, places: number): string {
  const exact = Number(value.toPrecision(15)), text = String(exact);
  return exact >= 1e15 || text.includes('e') ? exact.toFixed(places) : Number(`${Math.round(Number(`${text}e${places}`))}e-${places}`).toFixed(places);
}
/** Making one of these takes longer than all else of a cell, and a list has half a million. */
function kept<T>(make: (key: string) => T): (key: string) => T {
  const all = new Map<string, T>();
  return (key) => { let one = all.get(key); if (one === undefined) { one = make(key); all.set(key, one); } return one; };
}
const signsOf = kept((locale): { readonly point: string; readonly group: string } => {
  const parts = new Intl.NumberFormat(locale, { numberingSystem: 'latn' }).formatToParts(1_234_567.8), of = (type: string): string => (parts.find((one) => one.type === type)?.value ?? '').replace(/[\u00a0\u202f]/gu, ' ');
  return { point: of('decimal') || '.', group: of('group') };
});
const madeDates = kept((key) => { const [locale, how] = JSON.parse(key) as [string, Intl.DateTimeFormatOptions]; return new Intl.DateTimeFormat(locale, { ...how, timeZone: 'UTC' }); });
const dates = (locale: string, how: Intl.DateTimeFormatOptions): Intl.DateTimeFormat => madeDates(JSON.stringify([locale, how]));
/** Without a format. An article number keeps all of its digits, where a narrow cell would show 4.00638E+12. */
export function plainNumber(value: number, locale: string): string {
  const own = Number.isInteger(value) && Math.abs(value) < 1e15 ? String(value) : String(Number(value.toPrecision(10)));
  return own.replace('.', signsOf(locale).point).replace('e', 'E');
}

function numberIn(parts: readonly Part[], value: number, locale: string): string | null {
  const { group, point } = signsOf(locale), at = parts.findIndex(({ is }) => is === 'point'), power = parts.findIndex(({ is }) => is === 'power'), isDigit = ({ is }: Part): boolean => is === 'digit';
  const whole = at < 0 ? parts : parts.slice(0, at), after = at < 0 ? [] : parts.slice(at + 1), count = whole.filter(isDigit).length, places = (power < 0 ? after : parts.slice(at < 0 ? parts.length : at + 1, power)).filter(isDigit).length;
  if (places > MOST_PLACES || parts.some(({ is }) => is === 'date' || is === 'elapsed' || is === 'half')) return null;
  if (power >= 0) {
    if (parts.slice(0, power).filter(isDigit).length - places !== 1 || parts.some(({ is }) => is === 'percent' || is === 'comma')) return null;
    const [near, far] = value.toExponential(places).split('e') as [string, string], least = parts.slice(power).filter(isDigit).length, sign = far.startsWith('-') ? '-' : (parts[power] as { readonly hasPlus: boolean }).hasPlus ? '+' : '';
    return `${near.replace('.', point)}E${sign}${far.slice(1).padStart(least, '0')}`;
  }
  // A fraction, such as 1 1/2.
  if (parts.some((one, n) => one.is === 'text' && one.text === '/' && parts.slice(n).some(isDigit))) return null;
  const lastDigit = parts.findLastIndex(isDigit), thousands = parts.filter(({ is }, n) => is === 'comma' && n > lastDigit).length, firstDigit = parts.findIndex(isDigit), isGrouped = whole.some(({ is }, n) => is === 'comma' && n > firstDigit && n < whole.findLastIndex(isDigit));
  const shown = value * 100 ** parts.filter(({ is }) => is === 'percent').length / 1000 ** thousands, [int, fraction = ''] = rounded(shown, places).split('.') as [string, string?], digits = int === '0' ? '' : int;
  const wanted = after.filter(isDigit).map((one) => (one as { readonly of: string }).of);
  if (!Number.isFinite(shown)) return null;
  let kept = fraction.length;
  while (kept > 0 && fraction[kept - 1] === '0' && wanted[kept - 1] !== '0') kept -= 1;
  /** The digit that counts so many places from the right, with the sign of the thousands after it. */
  const digitAt = (place: number, least: string): string => { const one = digits[digits.length - 1 - place] ?? (least === '0' ? '0' : ''); return one && isGrouped && place > 0 && place % 3 === 0 ? one + group : one; };
  let out = '', nth = 0, behind = 0, isAfter = false;
  for (const one of parts) {
    if (one.is === 'text') out += one.text;
    else if (one.is === 'percent') out += '%';
    else if (one.is === 'general') out += plainNumber(value, locale);
    else if (one.is === 'point' && !isAfter) { if (!count) out += digits; isAfter = true; out += point; }
    else if (one.is === 'point') out += '.';
    else if (one.is === 'digit' && isAfter) { if (behind < kept) out += fraction[behind]!; behind += 1; }
    else if (one.is === 'digit') {
      if (nth === 0) for (let place = digits.length - 1; place >= count; place -= 1) out += digitAt(place, '#');
      out += digitAt(count - 1 - nth, one.of);
      nth += 1;
    }
  }
  return out;
}

const DAY = 86_400_000, two = (value: number): string => value.toString().padStart(2, '0');
function dateIn(parts: readonly Part[], serial: number, { is1904, locale }: NumberManner, language: string): string | null {
  if (serial < 0 || serial > 2_958_466) return null;
  const seconds = Math.round(serial * 86_400), days = Math.floor(seconds / 86_400), clock = seconds % 86_400;
  // Excel counts a 29 February 1900 that never was.
  const date = new Date((is1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, days < 60 ? 31 : 30)) + days * DAY), hour = Math.floor(clock / 3600), minute = Math.floor(clock / 60) % 60, second = clock % 60;
  const inWords = (how: Intl.DateTimeFormatOptions): string => dates(language, how).format(date).replace(/\.$/u, '');
  const isHalf = parts.some(({ is }) => is === 'half'), clocks = parts.flatMap((one, n) => (one.is === 'date' || one.is === 'elapsed' ? [{ n, of: one.of[0]! }] : []));
  let out = '', isMac = false;
  for (const [n, one] of parts.entries()) {
    if (one.is === 'text') { if (!isMac) out += one.text; }
    else if (one.is === 'short') { out += dates(locale, { dateStyle: 'short' }).formatToParts(date).map(({ type, value }) => (type === 'year' ? date.getUTCFullYear().toString() : value)).join(''); if (parts.some(({ is }, at) => is === 'date' && at > n + 1)) { out += ' '; } isMac = true; }
    else if (one.is === 'long') return dates(locale, { dateStyle: 'full' }).format(date);
    else if (one.is === 'time') return dates(locale, { timeStyle: 'medium' }).format(new Date(clock * 1000)).replace(/\u202f/gu, ' ');
    else if (one.is === 'half') out += hour < 12 ? 'AM' : 'PM';
    else if (one.is === 'elapsed') { const many = Math.floor(seconds / ({ h: 3600, m: 60, s: 1 }[one.of[0]!]!)); out += many.toString().padStart(one.of.length, '0'); }
    else if (one.is === 'comma') out += ',';
    else if (one.is === 'point') { if (parts[n + 1]?.is === 'digit') return null; out += '.'; }
    else if (one.is === 'date') {
      const { of } = one, at = clocks.findIndex((other) => other.n === n), isMinute = of[0] === 'm' && of.length <= 2 && (clocks[at - 1]?.of === 'h' || clocks[at + 1]?.of === 's'), long = of.length > 1;
      if (isMac && !isMinute && !'hs'.includes(of[0]!)) continue;
      isMac = false;
      const by = (value: number): string => (long ? two(value) : value.toString());
      if (isMinute) out += by(minute);
      else if (of[0] === 'y') out += of.length > 2 ? date.getUTCFullYear().toString() : two(date.getUTCFullYear() % 100);
      else if (of[0] === 'h') out += by(isHalf ? hour % 12 || 12 : hour);
      else if (of[0] === 's') out += by(second);
      else if (of.length <= 2) out += by(of[0] === 'm' ? date.getUTCMonth() + 1 : date.getUTCDate());
      else if (of[0] === 'd') out += inWords({ weekday: of.length === 3 ? 'short' : 'long' });
      else out += of.length === 5 ? inWords({ month: 'long' })[0]! : of.length === 3 ? inWords({ month: 'short' }) : dates(language, { month: 'long', day: 'numeric' }).formatToParts(date).find(({ type }) => type === 'month')!.value;
    } else return null;
  }
  return out;
}

/** The section for that number, and whether it says by itself how one below zero looks. */
function sectionFor(value: number, sections: readonly string[]): readonly [section: string, isOwn: boolean] {
  if (sections.some((one) => CONDITION.test(one))) {
    const at = sections.slice(0, 3).findIndex((one) => {
      const found = CONDITION.exec(one), than = Number(found?.[2]);
      return !found || { '<': value < than, '>': value > than, '<=': value <= than, '>=': value >= than, '<>': value !== than, '=': value === than }[found[1]!];
    });
    return [sections[at] ?? 'General', false];
  }
  return value < 0 && sections.length > 1 ? [sections[1]!, true] : [value === 0 && sections.length > 2 ? sections[2]! : sections[0]!, false];
}
export function numberSeen(value: number, format: string, manner: NumberManner): NumberSeen {
  const { locale } = manner, [section, isOwn] = sectionFor(value, sectionsOf(format)), plain: NumberSeen = { text: plainNumber(value, locale), isPlain: true, color: null }, read = partsOf(section);
  if (!read) return plain;
  const { color, language, parts } = read, size = Math.abs(value);
  if (parts.some(({ is }) => is === 'given') || (parts.length > 0 && parts.every(({ is }) => is === 'general'))) return { ...plain, isPlain: false, color };
  const isDate = parts.some(({ is }) => is === 'date' || is === 'elapsed' || is === 'short' || is === 'long' || is === 'time');
  const text = isDate ? dateIn(parts, value, manner, language ?? locale) : numberIn(parts, size, locale);
  if (text === null) return { ...plain, color };
  return { text: `${!isDate && value < 0 && !isOwn && /[1-9]/u.test(text) ? '-' : ''}${text}`.trim(), isPlain: false, color };
}
/** Words in a cell as its format shows them: with something before or after them, as in "Art. "@, or not at all, as in ;;; */
export function textSeen(value: string, format: string): Pick<NumberSeen, 'color' | 'text'> {
  const sections = sectionsOf(format), section = sections[3] ?? (sections.at(-1)!.includes('@') ? sections.at(-1)! : null), read = section === null ? null : partsOf(section);
  return { color: read?.color ?? null, text: read?.parts.every(({ is }) => is === 'given' || is === 'text') ? read.parts.map((one) => (one.is === 'text' ? one.text : value)).join('') : value };
}
