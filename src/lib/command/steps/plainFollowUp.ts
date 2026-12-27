import { readPlace } from '../values/places';
import { amountOf, isWrapped, plainWords, readPlainWish, sayJob } from './plainWish';

/**
 * What people type when the last thing is not quite right: "that's too much, now her dress looks orange, bring it back a
 * little". Said again in the few words Ask's follow-ups know: "a little less", "undo that", "the other way", or the
 * sentence before with the new figure in it. Null when it says something of its own.
 */

const PUT_BACK = /\bundo\b|\b(?:put|change|bring|turn|switch|get|set) (?:it|that|this|her|him|them|everything|(?:the|my) [a-z]+) back(?: to)? (?:how|like|the way|to (?:how|what|the way)|as) (?:it|they|she|he|that|things) (?:was|were|looked)\b|\bback (?:to )?(?:how|the way) (?:it|they|she|he) (?:was|were)\b|\b(?:take|get) (?:it|that|this) (?:back |all )?(?:off|away)\b|\bgo back\b(?=.*\b(?:before|fine|better)\b)|\b(?:looked|was) (?:fine|better|nicer|good) before\b/u;
const KEEPS_SOME = /\b(?:still (?:want|need)|not all of it|keep the [a-z]+ [a-z]+ in|only on|on the [a-z]+ only)\b/u;
const OTHER_WAY = /\b(?:other|opposite|wrong) (?:way|direction|side)\b/u;
const TOO_MUCH = /\btoo (?:much|strong|heavy|intense|fake|harsh|blurry|thick|big|large|noisy|grainy|blocky|sharp|crunchy|soft|colorful)\b|\bnot (?:that|so|as) (?:much|strong|thick|blurry|heavy)\b|\b(?:dial|pull|bring|tone|take|knock|turn) (?:it|that|this) (?:way |right )?(?:back|down)\b|\bless (?:of (?:it|that)|strong|[a-z]+)\b|\bsofter\b|\bhalf (?:of )?that\b/u;
const MORE = /\b(?:more of (?:it|that)|go on|keep going|even more|still (?:not enough|too (?:little|weak|small|dark)|(?:way |kinda |kind of |so |a bit |pretty )*(?:tiny|small|weak|little|tilted|crooked))|not enough|(?:way |much |even |go )?(?:bigger|stronger|larger|higher))\b|(?:^|, )more$/u;
const SIZE_BEFORE = /\b(?:bigger|larger|smaller)\b/u;

const SWAP: Readonly<Record<string, string>> = { left: 'right', right: 'left', clockwise: 'counterclockwise', counterclockwise: 'clockwise' };
const figured = (value: number): string => String(Math.round(value * 10) / 10);
const COLOR = /\b(?:(?:soft|light|pale|dark|warm|off)[- ])*(?:white|black|gray|beige|cream|blue|green|red|pink|yellow|orange|brown|purple|teal|navy)\b/u;

const FORMAT = /\b(?:jpe?g|png|webp|tiff?|pdf|avif)\b/gu;
/** "Put some back", "leave a little color in there": some of what was taken away returns. */
const SOME_BACK = /\b(?:put|bring|leave|keep|give)\b.*\b(?:some|little|bit)\b.*\b(?:back|in)\b/u;

export function sayNextPlainly(message: string, last: string): string | null {
  const text = plainWords(message), before = plainWords(last);
  if (!before || !isWrapped(message) && text.split(' ').length < 5 || text.length > 400) return null;
  if (SOME_BACK.test(text) && !/\bonly\b/u.test(text)) return 'a little less';
  if (KEEPS_SOME.test(text)) return null;
  const jobs = readPlainWish(message.replace(/\bundo (?:it|that|this)\b(?: and)?/giu, ','), true);
  if (PUT_BACK.test(text)) {
    const next = /\bundo\b/u.test(text) ? jobs?.filter(({ place }) => place === null) : null;
    return next && next.length > 0 ? `undo that and make it ${next.map(sayJob).join(' and ')}` : 'undo that';
  }
  const degrees = /(\d+(?:\.\d+)?) ?(?:degrees?|°)/u, turned = degrees.exec(before)?.[1];
  if (OTHER_WAY.test(text)) {
    if (!turned || !/\b(?:bit|little|just|back)\b/u.test(text) || Number(turned) % 90 === 0) return 'the other way';
    const to = degrees.exec(text)?.[1] ?? '1', side = /\b(?:left|right|clockwise|counterclockwise)\b/u.exec(before)?.[0];
    return side ? before.replace(turned, to).replace(side, SWAP[side]!) : `${before.replace(turned, to)} to the left`;
  }
  // A size, a border, a see-through layer: the sentence before with another figure or color in it.
  const amount = amountOf(text), share = /\b(half|two thirds|three quarters|a third|a quarter)\b/u.exec(text)?.[1];
  const part = share ? { half: 50, 'two thirds': 67, 'three quarters': 75, 'a third': 33, 'a quarter': 25 }[share]! : amount.percent;
  const number = /\d+(?:\.\d+)?(?= ?(?:px|pixels?)\b)/u.exec(before)?.[0];
  if (number && part && /\bthat\b|\bas\b/u.test(text)) return last.replace(number, figured(Number(number) * part / 100));
  if (/\b(?:transparent|see-through|opacity)\b/u.test(before) && part) return `${before.replace(/\b(?:half|\d+%) ?/u, '')}`.replace(/\b(transparent|see-through)\b/u, `${/\b(?:solid|opaque|visible)\b/u.test(text) ? 100 - part : part}% transparent`);
  if (/\b(?:size|big|small|wide)\b/u.test(before) && !SIZE_BEFORE.test(before) && part) return `resize it to ${part}%`;
  if (/\bbackground\b/u.test(before) && COLOR.test(before)) {
    const colors = [...text.replace(/\bnot (?:pure )?[a-z]+\b|\b[a-z]+ is \w+/gu, ' ').matchAll(new RegExp(COLOR, 'gu'))].map(([color]) => color);
    if (colors.length > 0) return `make the background ${colors.at(-1)!.replace(/^(?:soft|warm) /u, '')}`;
  }
  if (/\bblack and white\b/u.test(text) && !/\b(?:not|keep|except)\b/u.test(text)) return 'black and white';
  if (/^(?:save|export|download)\b/u.test(before) || /\bfile\b/u.test(text)) {
    if (/\b(?:smaller|too (?:big|large|heavy)|huge)\b/u.test(text)) return 'make the file smaller';
    const format = text.match(FORMAT)?.at(-1);
    if (format) return `export as ${format}`;
  }
  if (/\bzoom/u.test(before)) { const to = /\b\d{2,4}\b/u.exec(text)?.[0]; return to ? `zoom to ${to}%` : null; }
  if (/^(?:hide|show)\b/u.test(before) && /\bstill (?:there|visible|showing|hidden|gone)\b/u.test(text)) return last;
  const thing = /^(?:move|put|place) ((?:the|my) [a-z]+(?: [a-z]+)?) (?:to|in|on|at)\b/u.exec(before)?.[1], corner = thing ? readPlace(text.replace(/^.*\b(?:i want|put|move|should be)\b/u, '')) : null;
  const wanted = /\b(?:i want|put|move|should be)\b.*$/u.exec(text)?.[0];
  if (thing && corner && wanted) {
    const down = /\b(?:up|top|upper)\b/u.test(wanted) ? 'top' : /\b(?:down|bottom|lower)\b/u.test(wanted) ? 'bottom' : null, across = /\b(left|right)\b/u.exec(wanted)?.[1];
    return `move ${thing} to the ${/\bcorner\b/u.test(wanted) && down && across ? `${down} ${across}` : corner.name}`;
  }
  if (jobs) return jobs.map(sayJob).join(', ');
  if (SIZE_BEFORE.test(before) && MORE.test(text)) return last;
  if (/\bstraight/u.test(before) && /\b(?:tilted|crooked|slanted)\b/u.test(text)) return last;
  if (TOO_MUCH.test(text)) return part === 50 || /\bhalf(?:way)?\b/u.test(text) ? 'half as much' : amount.size === 'large' ? 'much less' : 'a little less';
  return MORE.test(text) ? 'more' : null;
}
