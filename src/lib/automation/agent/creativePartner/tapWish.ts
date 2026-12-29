import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { readPlacedWish } from '@/lib/command/steps/plainWish';
import { readThingsToTakeOut } from '@/lib/command/thingsToTakeOut';
import { canDraftCreativeAssignmentInRegionV1 } from './intentCompiler';
import { LEAVES_AS_IT_IS } from './messageSentences';
import { namedThingV1 } from './regions/namedObject';
import { readSubjectBackgroundRequest } from './regions/subjectBackgroundRequest';
import { SUBJECT_NOUN_RE } from './regions/subjectNouns';

/** A wish that is clear but for the thing in the photo it is meant for. One tap on that thing answers it. */
export interface TapWish {
  /** The thing in the person's words, as Ask says it back: "the marble", "your lamp". '' where they only pointed. */
  readonly thing: string;
  /** The wish once its place is marked: "make this brighter", "remove this". */
  readonly say: string;
  readonly takesOut: boolean;
}

const DETERMINER = '(?:the|that|this|those|these|my|our|his|her|their)';
/** A thing as it is named: "the marble", "my old lamp", "the lamp on the left". The longest name that leaves a wish Ask knows is the thing. */
const THING = new RegExp(`\\b${DETERMINER} (?:[\\p{L}'’-]+ ){0,6}?[\\p{L}'’-]+`, 'giu');
/** The photo, its light and its colors are no thing a finger can point at. */
const OF_THE_PHOTO = /\b(?:whole|entire|(?:whole|entire|overall) .+|room|kitchen|bathroom|bedroom|house|interior|place|view|garden|food|dish|day|weather|photo|picture|pic|image|shot|scene|light|lighting|colou?rs?|tones?|shadows?|highlights?|contrast|exposure|mood|look|feel|vibe|rest|everything|edges?|corners?|frame|crop|background|backdrop|bg|reds?|greens?|blues?|yellows?|oranges?|pinks?|purples?|whites?|blacks?|gr[ae]ys?)$/iu;
/** What says a color, an amount or a time stands after the thing and not in it. */
const IN_NO_THING = /\b(?:is|are|was|were|be|has|have|had|got|gone|went|turned|became|become|look|looks|seem|seems|a|an|and|or|but|so|to|too|more|less|much|bit|little|very|really|just|it|than|please|out|away|up|down|there|here|pop|stand|need|needs|want|should|could|can|(?:bright|dark|light|warm|cool|sharp|soft|blu|blurri|redd|green|clean|clear|strong|deep|shini|smooth|small|larg|bigg|whit|rich|pal|crisp|cold|dimm|bold|fresh|nic|yellow|pink|loud|calm)er)\b/iu;
const BEFORE_IT = /\s+(?:on|in|at|of|for|to|from|over|around)$/iu;

const sayBack = (thing: string): string => thing.replace(/^(?:my|our)\b/iu, 'your').replace(/^(?:this|that)\b/iu, 'the').replace(/^(?:these|those)\b/iu, 'the').replace(/^The\b/u, 'the');

/** A new ground behind the thing, or the thing cut out of it, is another job than taking it away. */
const CUTS_OUT = /\b(?:cut\s?-?outs?|cut\b.*\bout|background|backdrop|transparent)\b/iu;
/** "Them" may be anywhere and many: no one tap answers that. */
const MANY_ANYWHERE = /\b(?:them|they|these|those|all|every\w*|any\w*)$/iu;
/** Ways to ask for a thing to go that the click tool's reader leaves alone. */
const GOES = /^(?:(?:can|could|may|might|should) )?((?:the|that|this|my|our|his|her) (?:(?!has|have|needs?|must|to)[^\s,.;:!?]+ )+?)(?:(?:can|could|may|should|might) )?(?:go(?: away)?|disappear|leave|come out)$/iu;
const HAS_TO_GO = /^((?:the|that|this|my|our|his|her) .+?) (?:has|have|needs?|must|got) (?:to )?(?:go(?: away)?|disappear|be gone)$/iu;
const CLEARS = /^clear (?:away |off |out )?(?=the |that |this |those |these |my |our )/iu;
const BESIDE = /,? (?:while (?:you'?re|you are|ur) (?:at it|there)|too|as well|also|if (?:you can|possible)|though)$/iu;

/** "The wool around it", "the linen behind it". */
const NEXT_TO_IT = / (?:around|behind|beside|next to|under|underneath|below|in front of) (?:it|them|him|her)\b/iu;
/** Ways to say how a thing should be that only make sense at its place, and what they come down to there. */
const AT_THE_THING: readonly (readonly [RegExp, string])[] = [
  [/\b(?:stand|stick) out\b|\bpop\b|\bbring out\b|\bcome (?:forward|alive)\b|\blivelier\b/iu, 'make this more vivid'],
  [/\bshin(?:e|y|ier)\b|\bgloss(?:y|ier)\b|\bcrisper\b/iu, 'make this more contrast'],
  [/\bwhite(?:r|n)\b|\bcleaner\b/iu, 'whiten this'],
];

/** Every name in the words that may be the thing, the longest first at each place. */
function thingsNamed(words: string): readonly string[] {
  const found = new Set<string>();
  for (const { index } of words.matchAll(new RegExp(`\\b${DETERMINER} `, 'giu'))) {
    const rest = words.slice(index).split(' ');
    for (let count = Math.min(8, rest.length); count >= 2; count -= 1) {
      const name = rest.slice(0, count).join(' ').replace(/[,.!?]+$/u, '');
      if (!/[,.;:!?]/u.test(name) && new RegExp(`^${THING.source}$`, 'iu').test(name) && !IN_NO_THING.test(name.replace(/^\S+ /u, '')) && !/\b(?:on|in|at|of|by|the|my|with|behind|under)$/iu.test(name)) found.add(name);
    }
  }
  return [...found];
}

/**
 * The wish in `wording` that a tap can complete, or null: where the words are no clear order, and where they are for the whole photo.
 */
export function readTapWish(wording: string): TapWish | null {
  const words = stripConversationalEdgesV1(wording).replace(/[\s.!?]+$/u, '').replace(BESIDE, '').replace(NEXT_TO_IT, '');
  if (!words || LEAVES_AS_IT_IS.test(words) || CUTS_OUT.test(words)) return null;
  const goes = (GOES.exec(words) ?? HAS_TO_GO.exec(words))?.[1]?.trim(), away = readThingsToTakeOut(goes ? `remove ${goes}` : words.replace(CLEARS, 'remove '));
  if (away) {
    if (!away[0] || /^(?:them|they)$/iu.test(away[0])) return MANY_ANYWHERE.test(words) || /\b(?:them|they)\b/iu.test(words) ? null : { thing: /\b(?:him|her)\b/iu.test(words) ? 'the person' : '', say: 'remove this', takesOut: true };
    return { thing: sayBack(`the ${away[0]}`), say: 'remove this', takesOut: true };
  }
  const placed = readPlacedWish(words);
  const names = placed?.place ? [placed.place] : thingsNamed(words);
  for (const name of names) {
    if (OF_THE_PHOTO.test(name)) continue;
    const at = words.indexOf(name), before = words.slice(0, at), after = words.slice(at + name.length);
    const ways = placed?.place ? [`make this ${placed.say}`, placed.say] : [`${before}this${after}`, `${before.replace(BEFORE_IT, '').trim()}${after}`.trim(), `make this ${after.trim()}`, ...AT_THE_THING.filter(([said]) => said.test(before + after)).map(([, meant]) => meant)];
    const say = ways.find(way => /\S+ \S+|er$/u.test(way) && canDraftCreativeAssignmentInRegionV1(way));
    if (say) return { thing: sayBack(name), say, takesOut: false };
  }
  return null;
}

/** Words for whatever the photo is of: there is nothing to look for by such a name. */
const NAMES_NO_ONE_THING = /\b(?:subjects?|products?|items?|objects?|things?|stuff|one|portrait|foreground)$/iu;

/** The thing a wish would change, as a finder can look for it ("the red mug"), or ''. What is to go has its own card. */
export function thingToFindV1(wording: string): string {
  const wish = readTapWish(wording), noun = wish?.takesOut ? '' : wish?.thing ?? namedThingV1(wording) ?? '';
  return NAMES_NO_ONE_THING.test(noun) || / (?:and|but|then) /iu.test(noun) ? '' : noun.includes(' ') || !noun ? noun : `the ${noun}`;
}

/** Whether Ask takes the photo's main subject for a thing of this name ("the bottle", "the dog", "the person"). */
export const isSubjectNameV1 = (thing: string): boolean => SUBJECT_NOUN_RE.test(thing.toLowerCase().split(' ').at(-1)!) || namedThingV1(`make ${thing.toLowerCase()} brighter`) !== null;

/** The words that can be drafted at a marked place: the person's own, or else the same wish without the thing's name ("brighten this"). */
export const wordsAtPlaceV1 = (wording: string): string => readSubjectBackgroundRequest(wording, 'local') || canDraftCreativeAssignmentInRegionV1(wording) ? wording : readTapWish(wording)?.say ?? wording;

/** "The drums" and "the people" are asked for in the plural. */
export const isSeveral = (thing: string): boolean => /(?:[^su'’i]s|people|men|children)$/iu.test(thing.split(/ (?:on|in|at|of|by|with|behind|under|next)\b/u, 1)[0]!);
