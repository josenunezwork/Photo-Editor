import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { isSpotHealRequest } from '@/lib/command/spotHealRequest';

/**
 * Which wishes Ask can do by hand. `first` marks what goes to the hand although the device would answer: light on one
 * place of the photo, where the device can only change the light of all of it, and a thing that is asked for by hand.
 */
export type HandWork = { readonly kind: 'take-away' | 'shadow' | 'light' | 'color' | 'draw'; readonly first: boolean };

const THIN = /\b(?:cables?|wires?|cords?|ropes?|strings?|leash(?:es)?|power ?lines?|(?:phone|telephone|washing) lines?|lines?|hairs?|flyaways?|strands?|threads?|twigs?|branch(?:es)?|poles?|antennas?|cracks?|creases?|folds?|wrinkles?|scratch(?:es)?|seams?|tape)\b/u;
const TAKES_AWAY = /^(?:(?:remove|erase|delete|hide|lose|heal|get rid of|(?:take|paint|brush|rub|wipe|clean|clone) (?:out|off|away|up))\b|(?:take|get|paint|brush|rub|wipe|clean|clone)\b.+\b(?:away|off|out)\b)/u;
const SHADOW = /\b(?:shadow|glare|shine|reflection|hot ?spot|flare|(?:shadows|reflections) (?:on|under|behind|beside|across|over|from|below|around|next to))\b/u;
const EVENS = /^(?:even|soften|lighten|brighten|darken|dim|lift|remove|take|reduce|tone|fix|clean|get rid of|lose|smooth|fade|ease|weaken|tame|calm)\b/u;
const LIGHTS = /^(?:lighten|brighten|darken|dim|light up|lift|tone down|dodge|burn)\b/u;
const ONE_PLACE = /\b(?:corner|side|spot|patch|edge|area|part|strip|half|under|behind|beside|next to|left|right|top|bottom)\b/u;
/** The device knows these by itself and lights them well. */
const WHOLE = /\b(?:photo|picture|image|everything|whole|all|entire|subject|product|background|backdrop|sky|shadows|highlights|corners|edges|sides)\b/u;
const COLORS = /^(?:colou?r|paint|tint|dye|recolou?r|make|turn)\b.+\b(?:red|crimson|coral|orange|amber|yellow|gold|ochre|olive|green|teal|turquoise|blue|navy|purple|violet|plum|pink|magenta|brown|tan|beige|cream|black|white|gr[ae]y|silver|burgundy)\b/u;
const DRAWS = /^(?:(?:write|hand-?write|draw|sketch|doodle|scribble|scrawl|sign|circle|underline|cross out)\b|(?:add|put|place)\b.*\b(?:arrow|circle|ring|underline|scribble|doodle|signature|handwriting|handwritten)\b)/u;
/** Words about writing that ask for a text, not for a pen. */
const TEXT_ONLY = /\b(?:caption|description|alt text|story|poem|e-?mail|post|title for|text layer|headline)\b/u;

export function readHandWork(words: string): HandWork | null {
  const said = stripConversationalEdgesV1(words);
  if (!said || said.length > 500) return null;
  if (DRAWS.test(said)) return TEXT_ONLY.test(said) ? null : { kind: 'draw', first: false };
  // Small marks are healed on the device with a click on each; that stays the first way.
  if (isSpotHealRequest(said)) return null;
  if (TAKES_AWAY.test(said) && THIN.test(said)) return { kind: 'take-away', first: false };
  if (EVENS.test(said) && SHADOW.test(said)) return { kind: 'shadow', first: false };
  if (LIGHTS.test(said) && ONE_PLACE.test(said) && !WHOLE.test(said)) return { kind: 'light', first: true };
  if (COLORS.test(said)) return { kind: 'color', first: /\bby hand\b/u.test(said) };
  return null;
}

const BESIDES = /\b(?:photo|picture|image|background|backdrop|everything|whole|crop|straighten|rotate|flip|resize|upscale|enlarge|square|look|film|black and white|warmer|cooler|contrast|exposure|saturat\w+|vibran\w+|noise)\b/u;
/** Said while strokes are on the photo, but about the photo as a whole. */
export const asksBesidesHand = (words: string): boolean => readHandWork(words) === null && BESIDES.test(stripConversationalEdgesV1(words));

/** "Again", said about strokes that are on the photo: the same wish, placed anew. */
export const asksHandAgain = (words: string): boolean =>
  /^(?:(?:(?:do|try|make) (?:it|that|this) )?(?:again|once more|one more time)|try again|another (?:try|go|one)|redo (?:it|that|this))$/u.test(stripConversationalEdgesV1(words, { keepLeadingTry: true }));
