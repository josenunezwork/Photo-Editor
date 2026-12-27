/**
 * Every way people say an amount, rewritten into figures once, so the readers of values know one spelling only: "thirty
 * percent" is 30%, "1,200" and "1.2k" are 1200, "8,5" is 8.5, "half a stop" is 0.5 stops, "a quarter turn" 90°, "a third
 * smaller" 33% smaller, "twice as big" 200% as big. The words in quotes are somebody's text and stay out of it.
 */

const ONES = 'zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen'.split('|');
const TENS = 'twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety'.split('|');
const UNIT_WORDS = ['percent', 'pixels', 'pixel', 'degrees', 'degree', 'inches', 'centimeters', 'centimeter', 'millimeters', 'stops'];
const COUNTED = /^(?:%|percent|px|pixels?|degrees?|°|stops?|ev|cm|mm|centimet(?:er|re)s?|millimet(?:er|re)s?|inch(?:es)?|times|thirds?|quarters?|halves|hundred|thousand|megabytes?|kilobytes?|mb|kb|levels?|colors)\b/u;
const PARTS: Readonly<Record<string, number>> = { half: 2, halves: 2, third: 3, quarter: 4, fifth: 5, tenth: 10 };
const PART = String.raw`(?:(an?|one|\d+) )?(half|halves|third|quarter|fifth|tenth)s?`;
/** The left half and the upper third are places. */
const NO_PLACE = String.raw`(?<!\b(?:left|right|top|bottom|upper|lower|middle|center|first|second|last|other)(?: hand)? )`;
const COMPARED = 'smaller|bigger|larger|shorter|wider|narrower|taller|higher|lower|brighter|lighter|darker|warmer|cooler|colder|stronger|weaker|softer|sharper|more|less|thicker|thinner';
const PLAIN_WORD: Readonly<Record<string, string>> = { bigger: 'big', larger: 'big', stronger: 'strong', wider: 'wide', taller: 'tall', higher: 'high', brighter: 'bright' };

const short = (value: number): string => String(Math.round(value * 1000) / 1000);
const partOf = (count: string | undefined, part: string): number => (count && /\d/u.test(count) ? Number(count) : 1) / PARTS[part]!;
const percentOf = (count: string | undefined, part: string): string => `${Math.round(partOf(count, part) * 100)}%`;

/** A letter too many, too few or two swapped in the name of a unit: "pecent", "degres". */
function isUnitSlip(typed: string, unit: string): boolean {
  if (typed === unit || typed[0] !== unit[0] || Math.abs(typed.length - unit.length) > 1) return false;
  let at = 0;
  while (at < typed.length && typed[at] === unit[at]) at += 1;
  const rest = (from: number, to: number) => typed.slice(at + from) === unit.slice(at + to);
  return rest(1, 1) || rest(1, 0) || rest(0, 1) || typed[at] === unit[at + 1] && typed[at + 1] === unit[at] && rest(2, 2);
}

const PLACE_WORDS = ['bottom', 'corner', 'middle', 'center', 'right'];
/** The names of units and places without a slip of the finger. */
export const withoutUnitSlips = (text: string): string => text.replace(/[a-z]{5,}/gu, word => (UNIT_WORDS.includes(word) || PLACE_WORDS.includes(word) ? word : [...UNIT_WORDS, ...PLACE_WORDS].find(unit => isUnitSlip(word, unit)) ?? word));

/** "One thousand two hundred" is 1200. A bare "one" may be a thing ("the left one"), so it counts only before a unit. */
function digitsForWords(text: string): string {
  const words = text.replace(new RegExp(`\\b(${TENS.join('|')})-(${ONES.slice(1, 10).join('|')})\\b`, 'gu'), '$1 $2').split(' ');
  const out: string[] = [];
  for (let at = 0; at < words.length;) {
    let next = at, whole = 0, part = 0, tail = '';
    for (; next < words.length && !tail; next += 1) {
      const [, word = '', end = ''] = /^([a-z]*)([,.;:!?]*)$/u.exec(words[next]!) ?? [];
      const one = ONES.indexOf(word), ten = TENS.indexOf(word);
      if (one >= 0 && (part % 100 === 0 || part % 10 === 0 && part % 100 >= 20 && one < 10)) part += one;
      else if (ten >= 0 && part % 100 === 0) part += (ten + 2) * 10;
      else if (word === 'hundred') part = (part || 1) * 100;
      else if (word === 'thousand') { whole += (part || 1) * 1000; part = 0; }
      else if (word === 'a' && next === at && /^(?:hundred|thousand)\b/u.test(words[next + 1] ?? '')) continue;
      else if (word === 'and' && next > at && /^(?:hundred|thousand)$/u.test(words[next - 1]!) && (ONES.includes(words[next + 1] ?? '') || TENS.includes(words[next + 1] ?? ''))) continue;
      else break;
      tail = end;
    }
    const value = whole + part;
    if (next === at || words[at] === 'one' && next === at + 1 && !COUNTED.test(words[next] ?? '') && !/^and a (?:half|quarter)/u.test(words.slice(next, next + 3).join(' '))) { out.push(words[at]!); at += 1; continue; }
    const more = /^and an? (half|quarter)\b/u.exec(words.slice(next, next + 3).join(' '))?.[1];
    if (more && !tail) { out.push(short(value + partOf(undefined, more))); at = next + 3; continue; }
    if (words[next] === 'point' && ONES.includes(words[next + 1] ?? '')) { out.push(`${value}.${ONES.indexOf(words[next + 1]!)}`); at = next + 2; continue; }
    out.push(`${value}${tail}`);
    at = next;
  }
  return out.join(' ');
}

const ONLY_AN_AMOUNT = new Set('a|an|about|at|around|roughly|to|by|of|with|in|on|the|and|not|no|more|than|or|so|maybe|perhaps|only|radius|amount|strength|intensity|angle|opacity|size|quality|please|px|pixel|pixels|degree|degrees|stop|stops|cm|mm|inch|inches|as|strong|kb|mb|max|most'.split('|'));
/** A piece that only says how much ("radius 1.5", "forty percent perhaps") belongs to the wish before it; "1200 wide" may be a wish of its own. */
export function saysOnlyAnAmount(piece: string): boolean {
  const text = amountsInFigures(piece);
  return /\d/u.test(text) && !/\d ?[x×:] ?\d/u.test(text) && (text.match(/[a-z]+/gu) ?? []).every(word => ONLY_AN_AMOUNT.has(word));
}

const SAYS_A_PART = /\b(?:half|halves|thirds?|quarters?|fifths?|tenths?)\b|[½⅓¼]/iu;
/** "One and a half cm" as "1.5 cm" where a command is looked for: the names and the learned reader know figures, not parts. Words in quotes stay the person's own. */
export const withPartsInFigures = (said: string): string => (SAYS_A_PART.test(said) && !/["“”]/u.test(said) ? amountsInFigures(said) : said);

/** The sentence, in small letters, with every amount in figures. */
export function amountsInFigures(sentence: string): string {
  let text = sentence.toLowerCase().replace(/["“”][^"“”]*["“”]/gu, ' ').replace(/[−–](?=\d)/gu, '-').replace(/½/gu, ' half').replace(/⅓/gu, ' third').replace(/¼/gu, ' quarter').replace(/colour/gu, 'color').replace(/\s+/gu, ' ').trim();
  text = digitsForWords(withoutUnitSlips(text))
    .replace(/(?<![\d.,:/])(\d+) and (?:an? |one )?(half|quarter)\b/gu, (_m, whole: string, part: string) => short(Number(whole) + partOf(undefined, part)))
    .replace(/(\d),(?=\d{3}(?!\d))/gu, '$1').replace(/(\d),(?=\d{1,2}(?![\d,]))/gu, '$1.').replace(/\b(\d{1,2})\.(\d{3})(?= ?(?:px|pixels?))/gu, '$1$2')
    .replace(/\b(\d+(?:\.\d+)?)k(?= (?:px|pixels?|wide|high|tall|across))/gu, (_m, thousands: string) => short(Number(thousands) * 1000))
    .replace(/(\d) ?(?:percent|per cent|pct)\b/gu, '$1%').replace(/(\d) %/gu, '$1%')
    .replace(/(\d) ?mega ?bytes?\b/gu, '$1 mb').replace(/(\d) ?kilo ?bytes?\b/gu, '$1 kb')
    .replace(/\b(minus|plus) (?=\d)/gu, (_m, word: string) => (word === 'minus' ? '-' : '+'));
  // "+1/3" of a stop, but "9/16" is a shape.
  text = text.replace(/(?:\b(\d+) )?\b(\d)\/(\d)(?= ?(?:of an? )?(?:stops?|ev|inch(?:es)?|cm|degrees?)\b)|(?<=\b(?:ev|exposure)[^\d]{0,12})(\d)\/(\d)\b/gu,
    (_m, whole?: string, a?: string, b?: string, c?: string, d?: string) => short(Number(whole ?? 0) + Number(a ?? c) / Number(b ?? d)));
  return text
    .replace(new RegExp(`\\b${PART} (?:of )?(?:an? |the )?(?:full )?turns?\\b`, 'gu'), (_m, count: string | undefined, part: string) => `${short(partOf(count, part) * 360)} degrees`)
    .replace(new RegExp(`\\b${PART} (?:of )?(?:an? )?(?=(?:f-)?(?:stops?|ev|inch(?:es)?|cm|centimet(?:er|re)s?|degrees?)\\b)`, 'gu'), (_m, count: string | undefined, part: string) => `${short(partOf(count, part))} `)
    .replace(new RegExp(`\\b(twice|double|triple|(?<![\\d.])[1-8](?:\\.\\d+)? ?x(?! ?\\d)|(?<![\\d.])[1-8](?:\\.\\d+)? times)(?! (?:exposure|chin|click|tap))(?: as| the| its)?(?: (${COMPARED})\\b)?`, 'gu'),
      (_m, times: string, word?: string) => `${(/^\d/u.test(times) ? Number.parseFloat(times) : times === 'triple' ? 3 : 2) * 100}% as${word ? ` ${PLAIN_WORD[word] ?? word}` : ''}`)
    .replace(new RegExp(`${NO_PLACE}\\b${PART}(?= (?:as (?:big|large|strong|much|wide|high|tall|bright)|(?:of )?(?:the|its) (?:size|strength|width|height|opacity|original)|strength|opacity|opaque|transparent|transparency|see[- ]through|${COMPARED})\\b)`, 'gu'),
      (_m, count: string | undefined, part: string) => percentOf(count, part))
    .replace(new RegExp(`(?<=\\b(?:by|to|at) (?:about |around |roughly |only )?)${PART}\\b(?! (?:past|of the|size)\\b)`, 'gu'), (_m, count: string | undefined, part: string) => percentOf(count, part))
    .replace(/\bhalf(?=[- ]transparent\b)/gu, '50%');
}
