import { isCableRemovalRequest } from './cableRemovalRequest';
import { isRetouchRemoveRequest, isSpotHealRequest } from './spotHealRequest';
import { stripConversationalEdgesV1, stripRequestReason } from './requestNormalizer';

const TAKE = '(?:remove|erase|delete|get rid of|take (?:away|out|off)|wipe out|paint out|edit out|cut out|photoshop out|airbrush out|lose|ditch)';
const GONE = '(?:gone|removed|erased|deleted|out(?: of (?:it|there|here|(?:the|this|my) (?:photo|picture|image|shot)))?|taken (?:out|away|off)|away)';
const NAMED = '((?!(?:me|us|out|to)\\b)[^.!?;:]+?)';
const WISHES = [
  new RegExp(`^${TAKE} ${NAMED}$`, 'u'),
  new RegExp(`^(?:take|get|cut|edit|paint|photoshop|airbrush|wipe) ${NAMED} (?:out|away|off)$`, 'u'),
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
const NO_THING = /(?:^|\s)(?:shadows?|highlights?|noise|grain|cast|tint|hue|saturation|contrast|exposure|brightness|darkness|warmth|yellow(?:ness)?|redness|red|blue(?:ness)?|green(?:ness)?|blur|haze|fog|mist|vignette|glow|glare|shine|reflections?|flash|sharpness|skin|wrinkles?|acne|pimples?|layers?|backgrounds?|backdrop|bg|filters?|effects?|edits?|changes?|looks?|photos?|images?|pictures?|colou?rs?|eyes?|redeye|text|words?|letters?|lettering|writing|captions?|titles?|selection|mask|guides?|grid|rulers?|crop|borders?|frames?|margins?|edges?|corners?|sides?|top|bottom|half|part|space|sky|noise|exif|metadata|location|history|steps?|copy|copies|file|folder|project|everything|all|panels?|cables?|wires?|cords?)$/u;
const ARTICLE = /^(?:(?:just|only|also|both|all|all of|even) )*(?:(?:the|a|an|my|his|her|its|our|their|some|any|those|these|that|this) )?/u;
/** Nothing but a finger says what is meant. */
const POINTED = /^(?:it|him|her|them|something|(?:this|that|these|those)(?: (?:one|ones|thing|things|object|objects|part|spot|bit|guy|man|woman|person))?)$/u;

/**
 * The things a wish wants taken out of the photo, as the person called them: "take the lamp and the man on the left out" is
 * ["lamp", "man on the left"], and "remove this" is [""]. Null for every other wish, also where a thing stands beside
 * another job. A click on each says which one is meant.
 */
export function readThingsToTakeOut(words: string): readonly string[] | null {
  const spoken = stripRequestReason(stripConversationalEdgesV1(words)).replace(/[.!?\s]+$/u, '');
  if (isSpotHealRequest(spoken) || isCableRemovalRequest(spoken) || isRetouchRemoveRequest(spoken)) return null;
  const named = WISHES.map(wish => wish.exec(spoken)?.[1]).find(Boolean);
  if (!named || /\b(?:but|then|instead|replace|while|so|make|put|add|if)\b/u.test(named)) return null;
  const things = named.split(/\s*,\s*(?:and\s+)?|\s+(?:and|&|plus)\s+/u).map(thing => thing.replace(WHERE_IT_IS_ANYWAY, ''));
  if (things.length > 4) return null;
  const read = things.map(thing => {
    if (POINTED.test(thing)) return '';
    const bare = thing.replace(ARTICLE, ''), [head = ''] = bare.split(/ (?:in|on|at|by|with|without|from|behind|near|next|beside|under|over|above|below|of|to|who|that|which|standing|sitting)\b/u, 1);
    return head && !NO_THING.test(head) && bare.split(' ').length < 9 ? bare : null;
  });
  return read.every(thing => thing !== null) ? read as string[] : null;
}
