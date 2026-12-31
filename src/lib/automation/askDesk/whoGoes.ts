/**
 * Who goes to the desk: what one program seldom gets right, at once, and whatever came to nothing or to doubts down the road, with
 * what was found there. All else stays on the road, as quick and as cheap as it was.
 *
 * The English patterns are a free shortcut for plain words and never the last word: what they miss, in whatever language, goes on all the
 * same when the road doubts it, when a cut-out is refused there, or when its small writer wants a picture that costs money. Whether a picture has to be generated is for the
 * model that leads at the desk, after its own look (DESK.md); nobody is asked for money before that.
 */
import type { Front } from '@/lib/automation/programBox/programBox';
import type { CountedAs } from '@/lib/automation/programBox/seenUnit';
import { countedAt, toldDoubt } from './placeTold';
import type { CutOut } from '@/lib/automation/askRoad/contract';
import type { PassJob, Paying } from '@/lib/automation/askRoad/passes';
import type { RoadEnd } from '@/lib/automation/askRoad/road';
import { losesGood } from '@/lib/automation/askRoad/whatStands';
import { WriterError } from '@/lib/automation/program/writeProgram';
import { isBuiltOn } from '@/lib/automation/programBox/kit/unsure';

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

/** Whether that may go at all is said on the short way, so such a wish does not begin where the one before it ended. */
export const goesTheShortWay = (wish: string): boolean => MARKS.test(wish);
/** Null says nothing about the wish but that no pattern fits it. */
export function hardKind(wish: string): HardKind | null {
  if (MARKS.test(wish)) return null;
  if (AWAY.test(wish.replace(ONLY_GROUND, ' '))) return 'away';
  if (ONLY.test(wish) || (NEW_GROUND.test(wish) && APART.test(wish))) return 'apart';
  return wish.split(/(?<=[.;!?])\s+|,\s+(?:and |then )?/u).some((part) => RECOLOR.test(part) && !NO_THING.test(part)) ? 'part' : null;
}

/** What is still against it: a fault that was seen, or that nothing came of it. A question to the owner is a good end, and so is a picture with a fault that they can live with and read of. */
export function doubtsIn({ doubts, looks, outcome }: Pick<RoadEnd, 'doubts' | 'looks' | 'outcome'>, counted: CountedAs = 'own'): readonly string[] {
  if (outcome.answer?.did === 'ask') return [];
  const seen = [...doubts, ...looks.flatMap(({ doubts: found, name }) => (found ?? []).filter(({ isSlight }) => !isSlight).map((doubt) => { const at = toldDoubt(doubt, counted); return `${name}${at ? `, inside ${at}` : ''}: ${doubt.why}`; }))];
  return outcome.answer?.did === 'refuse' && !outcome.results.length ? [outcome.answer.say || 'It was given up.', ...seen] : seen;
}
const MOST_HANDED = 6000;
const wantedOf = ({ of, tool, words }: Paying): string => `- It wanted an image model, which costs money, ${tool === 'cutOut' ? 'to find the edge of' : 'to draw'} “${words}” in ${of}. Nobody was asked to pay for that. Whether it is needed is for you to decide.`;
/** For the desk, in words: the program that was tried and what was wrong, the pictures it wanted to have paid, and what the finders could not get. */
const handedOf = (end: RoadEnd | null, wanted: readonly Paying[], refused: readonly string[], front?: Front): string => [...wanted.map(wantedOf), ...refused.map((say) => `- ${say}`), ...(end ? [...doubtsIn(end, countedAt(front)).map((one) => `- ${one}`), ...end.looks.flatMap(({ doubts, name }) => (doubts ?? []).filter(({ isFaint }) => isFaint).map(({ why }) => `- ${name}, faint and surely there: ${why}`)), `Its program, of which nothing is kept:\n${end.program}`] : [])].join('\n').slice(0, MOST_HANDED);

/** Somebody else's mark, or words that are not true: refused for that, it is no failure that another way could cure. What was tried first and did not work was not refused for that, whatever the words sound like. */
const NOT_ALLOWED = /watermark|©|copyright|trademark|(?:else['’]s|other|another) (?:\w+ ){0,2}(?:brand|shop|maker|name|logo|mark|company)|belongs? to|not (?:yours|true)|untrue|invented|false claim|mislead|counterfeit|\baward|test mark|earlier price/iu;
export const isForbidden = ({ memory, outcome }: Pick<RoadEnd, 'memory' | 'outcome'>): boolean => outcome.answer?.did === 'refuse' && !outcome.results.length && !memory.steps.size && NOT_ALLOWED.test(outcome.answer.say);

/** Thrown where the short way would show a price. A `WriterError`, so that what it had made before is still handed on. */
class WantsPicture extends WriterError { constructor() { super('failed'); this.name = 'WantsPicture'; } }
/** Thrown where a cut-out is refused and what was found is too unsure to build on: a small writer that mends its mask seldom gets the edge right, and pays for each try. */
class CutRefused extends WriterError { constructor() { super('failed'); this.name = 'CutRefused'; } }

export interface Ways {
  readonly wish: string;
  readonly files?: readonly string[];
  readonly signal: AbortSignal;
  /** The front that whoever leads at the desk is told. Without a word it is 3. */
  readonly front?: Front;
  /** The short way, with this `agree` in place of the question to the person. It throws: a plain no would count as the person's own, and the desk could not ask any more. */
  readonly road: (agree: PassJob['agree'], /** What the road's cutter is to go through. */ watched: (cutOut: CutOut) => CutOut) => Promise<RoadEnd>;
  /** `first`: what the road made already, when it made something. */
  readonly desk: (handed: string, first: RoadEnd | null) => Promise<Weighed & { readonly isCutOff?: boolean }>;
}
export async function roadOrDesk({ desk, files = [], front, road, signal, wish }: Ways): Promise<RoadEnd> {
  const mustEnd = (error: unknown): boolean => signal.aborted || isOver(error), wanted: Paying[] = [], refused: string[] = [];
  const watched = (cutOut: CutOut): CutOut => async (...given) => { const made = await cutOut(...given); if (made.ok || !made.isRefused || isBuiltOn(made.nearly)) return made; refused.push(made.say); throw new CutRefused(); };
  /** Null: it came to a picture that has to be paid or to a cut-out that was refused, and had made nothing before. `isAlone`: nobody leads at the desk, so the writer mends what it can. */
  const short = (isAlone: boolean): Promise<RoadEnd | null> => road(({ pictures }) => { wanted.push(...pictures); return Promise.reject(new WantsPicture()); }, isAlone ? (cutOut) => cutOut : watched)
    .catch((error: unknown) => { if ((error instanceof WantsPicture || error instanceof CutRefused) && !signal.aborted) return null; throw error; });
  if (hardKind(wish)) {
    // Nobody there to lead, or it broke: the short way is still open, but not for money.
    try { return await desk('', null); } catch (error) {
      if (mustEnd(error)) throw error;
      const made = await short(true);
      if (!made) throw error;
      return made;
    }
  }
  const first = await short(false);
  if (first && ((!wanted.length && !refused.length && !doubtsIn(first).length) || isForbidden(first))) return first;
  const hasFirst = first !== null && first.outcome.results.length > 0;
  // What is done already is never lost with the desk.
  const second = await desk(handedOf(first, wanted, refused, front), hasFirst ? first : null).catch(async (error: unknown) => {
    if (mustEnd(error)) throw error;
    if (first) return null;
    const alone = refused.length ? await short(true) : null;
    if (!alone) throw error;
    return alone as Weighed & { readonly isCutOff?: boolean };
  });
  if (!first || !second) return (second ?? first)!;
  // Of two that made nothing the one that looked closer has the last word, unless it only ran out of time.
  if (!hasFirst) return second.isCutOff && !second.outcome.results.length ? first : second;
  if (second.isUnseen || !second.outcome.results.length) return second.outcome.answer?.did === 'ask' ? second : first;
  // The one with less against it; of two alike the one that took more care.
  return againstOf(second) > againstOf(first) || losesGood(second, first, files) ? first : second;
}
