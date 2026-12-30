import { isCableRemovalRequest } from './cableRemovalRequest';
import { isRetouchRemoveRequest, isSpotHealRequest } from './spotHealRequest';
import { hasOwnVerb } from './steps/splitWishes';
import { stripConversationalEdgesV1, stripRequestReason } from './requestNormalizer';

const TAKE = '(?:remove|erase|delete|get rid of|take (?:away|out|off)|wipe out|paint out|edit out|cut out|photoshop out|airbrush out|lose|ditch)';
const GONE = '(?:gone|removed|erased|deleted|out(?: of (?:it|there|here|(?:the|this|my) (?:photo|picture|image|shot)))?|taken (?:out|away|off)|away)';
const NAMED = '((?!(?:me|us|out|to)\\b)[^.!?;:]+?)';
const WISHES = [
  new RegExp(`^${TAKE} ${NAMED}$`, 'u'),
  new RegExp(`^(?:take|get|cut|edit|paint|photoshop|airbrush|wipe) ${NAMED} (?:out|away|off)(?: (?:at|in|on|near|by) [^.!?;:,]+)?$`, 'u'),
  // "Take the glasses off the table", but not what someone wears.
  new RegExp(`^(?:take|get|wipe|clean) (?!(?:a|some|the) (?:bit|little|touch|lot|hint|edge)\\b)${NAMED} (?:off|from)(?: of)? (?:the|that|this|my) (?!.*\\b(?:person|people|man|woman|men|women|guy|girl|boy|kid|child|children|baby|model|bride|groom|lady)\\b)[^.!?;:,]+$`, 'u'),
  new RegExp(`^make ${NAMED} (?:disappear|vanish|go away|gone)$`, 'u'),
  new RegExp(`^(?:i (?:want|need)|i(?:'d| would) like|have|get) ${NAMED} ${GONE}$`, 'u'),
  new RegExp(`^((?:the|that|this|these|those|my|his|her) [^.!?;:]+?) ${GONE}$`, 'u'),
  new RegExp(`^(?:can|could|should) ${NAMED} be ${GONE}$`, 'u'),
  new RegExp(`^${NAMED} (?:should be ${GONE}|(?:has|have|needs?|must) (?:to )?(?:go(?: away)?|be ${GONE}))$`, 'u'),
  /^(?:the (?:photo|picture|image) |the same |it |this )?without ((?!\S+ing\b)[^.!?;:]+)$/u,
];
/** "Off the table", "from the photo": the photo itself is no place in it. */
const WHERE_IT_IS_ANYWAY = /\s+(?:(?:out )?(?:from|of|off|in|on) (?:it|here|there|(?:the|this|that|my) (?:photo|picture|image|shot|pic|frame)))$/u;
/** Light, tone, the photo itself, writing, and what the app puts on it: other tools do those, or Ask itself. */
const NO_THING = /(?:^|\s)(?:account|original|program|app|further|closer|adjustments?|pepper dots|creases?|folds?|scratch(?:es)?|specks?|spots?|dust|light|sun|shadows?|highlights?|noise|grain|cast|tint|hue|saturation|contrast|exposure|brightness|darkness|warmth|yellow(?:ness)?|redness|red|blue(?:ness)?|green(?:ness)?|blur|haze|fog|mist|vignette|glow|glare|shine|reflections?|flash|sharpness|skin|wrinkles?|acne|pimples?|layers?|backgrounds?|backdrop|bg|filters?|effects?|edits?|changes?|looks?|photos?|images?|pictures?|colou?rs?|eyes?|redeye|text|words?|letters?|lettering|writing|captions?|titles?|selection|mask|guides?|grid|rulers?|crop|borders?|frames?|margins?|edges?|corners?|sides?|top|bottom|half|part|space|sky|noise|exif|metadata|location|history|steps?|copy|copies|file|folder|project|everything|all|panels?|cables?|wires?|cords?)(?: again| too| now)?$/u;
/** "…, it's distracting", "…, I told you already" and "…, leave the rest" name no further thing. */
const TELLS_MORE = /,\s*(?:its|it's|it is|that's|they|they're|i|we|you|leave|keep|as)\b.*$/u;
const ARTICLE = /^(?:(?:just|only|also|both|all|all of|even) )*(?:(?:the|a|an|my|his|her|its|our|their|some|any|those|these|that|this) )?/u;
/** Nothing but a finger says what is meant. */
const POINTED = /^(?:it|him|her|them|something|(?:this|that|these|those)(?: (?:one|ones|thing|things|object|objects|part|spot|bit|guy|man|woman|person))?)$/u;

/** Somewhere in the words stands what no click can take out: "a crease right across the face, is there a way to take that out". */
const namesNoThing = (words: string): boolean => words.toLowerCase().split(/[^\p{L}]+/u).some(word => word !== '' && NO_THING.test(word));

/**
 * The things a wish wants taken out of the photo, as the person called them: "take the lamp and the man on the left out" is
 * ["lamp", "man on the left"], and "remove this" is [""]. Null for every other wish, also where a thing stands beside
 * another job. A click on each says which one is meant. The wish may stand in one clause: "there's a cat hair on the
 * front, can you take that off for me".
 */
export function readThingsToTakeOut(words: string): readonly string[] | null {
  const things = readWish(words);
  if (things || namesNoThing(words)) return things;
  const clauses = words.split(/[.!?;,]+\s+|\s+(?:and|because|so|it's|its)\s+/iu).filter(clause => clause.trim() !== ''), wish = clauses.find(clause => readWish(clause));
  return wish !== undefined && clauses.every(clause => clause === wish || !hasOwnVerb(stripConversationalEdgesV1(clause))) ? readWish(wish) : null;
}

function readWish(words: string): readonly string[] | null {
  const spoken = stripRequestReason(stripConversationalEdgesV1(words)).replace(TELLS_MORE, '').replace(/[.!?\s]+$/u, '');
  if (isSpotHealRequest(spoken) || isCableRemovalRequest(spoken) || isRetouchRemoveRequest(spoken)) return null;
  const named = WISHES.map(wish => wish.exec(spoken)?.[1]).find(Boolean);
  if (!named || /\b(?:but|then|instead|replace|while|so|make|put|add|if|is|are|do|don't|i)\b/u.test(named)) return null;
  const things = named.split(/\s*,\s*(?:and\s+)?|\s+(?:and|&|plus)\s+/u).map(thing => thing.replace(WHERE_IT_IS_ANYWAY, ''));
  if (things.length > 4) return null;
  const read = things.map(thing => {
    if (POINTED.test(thing)) return '';
    const bare = thing.replace(ARTICLE, ''), [head = ''] = bare.split(/ (?:in|on|at|by|with|without|from|behind|near|next|beside|under|over|above|below|of|to|who|that|which|standing|sitting)\b/u, 1);
    return head && !NO_THING.test(head) && bare.split(' ').length < 9 ? bare : null;
  });
  return read.every(thing => thing !== null) ? read as string[] : null;
}
