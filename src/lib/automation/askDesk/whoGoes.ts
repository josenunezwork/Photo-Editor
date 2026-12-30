/**
 * Who goes to the desk: what one program seldom gets right, at once, and whatever came to nothing or to doubts down the road, with
 * what was found there. All else stays on the road, as quick and as cheap as it was.
 */
import type { RoadEnd } from '@/lib/automation/askRoad/road';

import { isOver } from './isOver';
import { againstOf, type Weighed } from './tries';

/** `part`: one part of a thing gets another color. `away`: something goes and what is behind it has to be made. `apart`: some of several things, or one that is held or fine as hair, on a new ground. */
export type HardKind = 'apart' | 'away' | 'part';

const GROUND = String.raw`(?:back-?ground|back-?drop|ground|canvas)`, COLOR = String.raw`(?:#[0-9a-f]{3,8}\b|\b(?:black|white|gr[ae]y|silver|gold(?:en)?|red|crimson|burgundy|orange|coral|yellow|mustard|green|olive|sage|mint|teal|turquoise|blue|navy|purple|violet|lilac|lavender|pink|rose|brown|tan|beige|cream|ivory)\b)`;
const AWAY = /\b(?:remov(?:e|ed|ing)|eras(?:e|ed)|delet(?:e|ed)|get rid of|without|retouch|take\b[^.;,]{0,60}\b(?:away|out|off)|(?:can|should|must|has to|have to) (?:go|disappear|come off)|(?:is|are) (?:to be )?gone)\b/iu;
/** The ground itself, or its shadow and light, is no thing with something behind it. */
const ONLY_GROUND = new RegExp(String.raw`\b(?:remov(?:e|ed|ing)|eras(?:e|ed)|delet(?:e|ed)|get rid of|without|take(?: away| out| off)?) (?:the |its |all |any |this |that |old |a )*(?:\w+ )?${GROUND}\b`, 'giu');
const RECOLOR = new RegExp(String.raw`\b(?:recolou?r|dye|repaint)\b|\b(?:make|turn|change|paint|colou?r)\b[^.;]{0,80}?(?:\b(?:in|to|into)\b[^.;]{0,20})?${COLOR}|\b(?:in|to|into) (?:\w+ ){0,3}${COLOR}`, 'iu');
/** Of a color, but no thing gets another one. */
const NO_THING = new RegExp(String.raw`\bblack (?:and|&) white\b|\b(?:make|turn|change|colou?r)\b[^.;,]{0,30}\b${GROUND}\b|\b${GROUND}\b[^.;]{0,30}${COLOR}|${COLOR}[^.;]{0,20}\b${GROUND}\b|\b(?:text|word|letter|caption|title|price|line|logo|frame|border|banner|badge|writing|written)s?\b[^.;]{0,60}${COLOR}|${COLOR}[^.;]{0,20}\b(?:text|word|letter|caption|title|price|line|logo|frame|border|banner|badge)s?\b|\bon (?:an? |the )?(?:\w+ ){0,3}${COLOR}|\b(?:write|writes|add|put|type|insert)\b`, 'iu');
const APART = /\b(?:hair|fur|furry|feathers?|wires?|cords?|cables?|chains?|straps?|strings?|laces?|fringes?|branch(?:es)?|leaves|plants?|flowers?|bouquet|lace|mesh|net|glass(?:es)?|transparent (?:bottle|vase|jar|glass)|without the (?:hand|person|model|stand|holder)s?)\b/iu;
const NEW_GROUND = new RegExp(String.raw`\b${GROUND}\b|\bcut[- ]?outs?\b|\bcut (?:\w+ ){0,5}out\b|\bon (?:an? |the )?(?:\w+ ){0,3}${COLOR}`, 'iu');
/** Only this one of what is there, the rest away. */
const ONLY = /^\s*(?:please )?(?:just|only|keep only|nothing but)\b/iu;

/** Whether that may go at all is decided on the short way, whose page says so first. */
const MARKS = /watermark|©|copyright|(?:stock|maker|supplier|manufacturer|competitor|other shop|another shop)(?:['’]s)?\b[^.;]{0,40}\b(?:name|logo|brand|mark|sign)/iu;

export function hardKind(wish: string): HardKind | null {
  if (MARKS.test(wish)) return null;
  if (AWAY.test(wish.replace(ONLY_GROUND, ' '))) return 'away';
  if (ONLY.test(wish) || (NEW_GROUND.test(wish) && APART.test(wish))) return 'apart';
  return wish.split(/(?<=[.;!?])\s+|,\s+(?:and |then )?/u).some((part) => RECOLOR.test(part) && !NO_THING.test(part)) ? 'part' : null;
}

/** What is still against it: a fault that was seen, or that nothing came of it. A question to the owner is a good end. */
export function doubtsIn({ doubts, looks, outcome }: Pick<RoadEnd, 'doubts' | 'looks' | 'outcome'>): readonly string[] {
  if (outcome.answer?.did === 'ask') return [];
  const seen = [...doubts, ...looks.flatMap(({ doubts: found, name }) => (found ?? []).map(({ place, why }) => `${name}${place ? `, inside [${[place.box.left, place.box.top, place.box.right, place.box.bottom].map(Math.round).join(', ')}]` : ''}: ${why}`))];
  return outcome.answer?.did === 'refuse' && !outcome.results.length ? [outcome.answer.say || 'It was given up.', ...seen] : seen;
}
const MOST_HANDED = 6000;
/** For the desk, in words: the program that was tried and what was wrong. */
const handedOf = (end: RoadEnd): string => `${doubtsIn(end).map((one) => `- ${one}`).join('\n')}\nIts program, of which nothing is kept:\n${end.program}`.slice(0, MOST_HANDED);

/** Somebody else's mark, or words that are not true: refused for that, it is no failure that another way could cure. */
const NOT_ALLOWED = /watermark|©|copyright|trademark|(?:else['’]s|other|another) (?:\w+ ){0,2}(?:brand|shop|maker|name|logo|mark|company)|belongs? to|not (?:yours|true)|untrue|invented|false claim|mislead|counterfeit|\baward|test mark|earlier price/iu;
export const isForbidden = ({ outcome }: Pick<RoadEnd, 'outcome'>): boolean => outcome.answer?.did === 'refuse' && !outcome.results.length && NOT_ALLOWED.test(outcome.answer.say);

/** `first`: what the road made already, when it made something. */
export interface Ways { readonly wish: string; readonly signal: AbortSignal; readonly road: () => Promise<RoadEnd>; readonly desk: (handed: string, first: RoadEnd | null) => Promise<Weighed> }
export async function roadOrDesk({ desk, road, signal, wish }: Ways): Promise<RoadEnd> {
  const mustEnd = (error: unknown): boolean => signal.aborted || isOver(error);
  if (hardKind(wish)) {
    // Nobody there to lead, or it broke: the short way is still open.
    try { return await desk('', null); } catch (error) { if (mustEnd(error)) throw error; return road(); }
  }
  const first = await road();
  if (!doubtsIn(first).length || isForbidden(first)) return first;
  const hasFirst = first.outcome.results.length > 0;
  // What is done already is never lost with the desk.
  const second = await desk(handedOf(first), hasFirst ? first : null).catch((error: unknown) => { if (mustEnd(error)) throw error; return null; });
  if (!second) return first;
  if (!hasFirst) return second.outcome.results.length || second.outcome.answer?.did === 'ask' ? second : first;
  if (second.isUnseen || !second.outcome.results.length) return second.outcome.answer?.did === 'ask' ? second : first;
  // The one with less against it; of two alike the one that took more care.
  return againstOf(second) > againstOf(first) ? first : second;
}
