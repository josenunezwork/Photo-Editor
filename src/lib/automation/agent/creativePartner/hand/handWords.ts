import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { isSpotHealRequest } from '@/lib/command/spotHealRequest';

/** Said at the start or the end of a wish: any wish then goes to the hand. "Made by hand" is something else. */
const BY_HAND = /^by hand\b|(?<!\b(?:made|crafted|painted|drawn|written|printed|carved|sewn|stitched|knitted|woven|built) )\bby hand$/u;
const THIN = /\b(?:cables?|wires?|cords?|ropes?|strings?|leash(?:es)?|power ?lines?|(?:phone|telephone|washing) lines?|(?<!\bin )lines?(?! of )|hairs?|flyaways?|strands?|threads?|twigs?|branch(?:es)?|poles?|antennas?|cracks?|creases?|folds?|wrinkles?|scratch(?:es)?|seams?|tape)\b/u;
/** Small things that lie on something. A mark counts where it is on a thing: a mark in a corner is a logo or a stamp, and Ask has its own way with those. */
const SMALL = /\bmarks? (?:on|off|from) (?:the|his|her|its|my|our|their|your|this|that|these|those) (?!(?:photo|picture|image|background|corner|left|right|top|bottom|side)\b)|\b(?:crumbs?|dust|dirt|mud|specks?|spots?|stains?|smudges?|smears?|fingerprints?|scuffs?|drops?|droplets?|drips?|splash(?:es)?|pimples?|blemish(?:es)?|zits?|acne|moles?|freckles?|scars?|stickers?|price ?tags?|leaf|leaves|petals?|litter|lint|fluff|nails?|screws?|hooks?|holes?|dents?|chips?|knots?)\b/u;
const TAKES_AWAY = /^(?:(?:remove|erase|delete|hide|lose|heal|get rid of|(?:take|paint|brush|rub|wipe|clean|clone) (?:out|off|away|up))\b|(?:take|get|paint|brush|rub|wipe|clean|clone)\b.+\b(?:away|off|out)\b)/u;
const SHADOW = /\b(?:shadow|glare|shine|reflection|hot ?spot|flare|(?:shadows|reflections) (?:on|under|behind|beside|across|over|from|below|around|next to))\b/u;
/** Said with where it lies: one shadow, and not the dark tones of the whole photo. */
const LIES = /\b(?:shadows?|glare|shine|reflections?|hot ?spot|flare) (?:on|under|behind|beside|across|over|from|of|in|at|near|below|around|next to) (?:the|his|her|its|my|our|their|your|this|that|these|those)\b/u;
const EVENS = /^(?:even|soften|lighten|brighten|darken|dim|lift|remove|take|reduce|tone|fix|clean|get rid of|lose|smooth|fade|ease|weaken|tame|calm)\b/u;
const LIGHTS = /^(?:lighten|brighten|darken|dim|light up|lift|tone down|dodge|burn)\b/u;
/** One named place on the photo; generic tonal words like "dark area" or "dark part" stay with the device. */
const ONE_PLACE = /\b(?:corner|side|spot|patch|strip|half|under|behind|beside|next to|left|right|top|bottom)\b/u;
/** The device knows these by itself and lights them well. */
const WHOLE = /\b(?:photo|picture|image|everything|whole|all|entire|subject|product|background|backdrop|sky)\b/u, TONES = /\b(?:shadows|highlights|corners|edges|sides)\b/u;
const WHOLE_GRADE = /\b(?:warmer|cooler|contrast|exposure|saturat\w+|vibran\w+|black and white|monochrome|sepia|vintage|cinematic|noir|pastel|vignette|grain|noise|crop|straighten|rotate|flip|resize|upscale)\b/u;
const COLOR_NAME = '(?:red|crimson|coral|orange|amber|yellow|gold|golden|ochre|olive|green|emerald|sage|teal|turquoise|cyan|blue|navy|indigo|purple|violet|lavender|plum|pink|rose|magenta|burgundy|maroon|brown|tan|beige|cream|ivory|charcoal|black|white|gr[ae]y|silver|bronze|copper)';
const COLOR_SHADE = '(?:(?:dark|deep|light|pale|bright|soft|warm|cool|rich|muted|pastel|forest|royal|sky|midnight|baby|hot|dusty|burnt|off|pure|matte|glossy|metallic|jet|slate)[- ])?';
/** Recoloring one named thing to a target color, never color grading, white balance, B&W, skin, or painting a new object. */
const COLORS = new RegExp(
  `^(?:colou?r|paint|tint|dye|recolou?r|repaint|make|turn|change(?=.* (?:to|into) )) (?:the|his|her|its|my|our|their|your|this|that|these|those) (?<thing>(?:[\\p{L}'’-]+ ){1,6}?)(?:(?:to|into) (?:a )?)?${COLOR_SHADE}${COLOR_NAME}(?:[- ]${COLOR_NAME})?$`,
  'u',
);
const NOT_COLOR_THING = /\b(?:photo|picture|image|everything|whole|all|entire|background|backdrop|sky|colou?rs?|tones?|shadows?|highlights?|midtones?|whites?|blacks?|skin|complexion|balance|grade|grading|cast|tint|hue|light|lighting|scene|look|mood|filter|exposure|contrast|vibrance|saturation|more|less|warmer|cooler|brighter|darker|vivid|muted|and)\b/u;
/** Colored spots/specks and skin blemishes stay with the device's Spot Healing. */
const SPOT_HEAL_EXTRA = new RegExp(
  `^(?:remove|erase|heal|clean(?: up)?|fix|repair|retouch|touch up|get rid of|take (?:out|off|away)) (?:(?:the|this|these|those|a|all|some|small|tiny|little|few|dark|pale|light|bright|visible|sensor|lens|water|dust|skin|face|facial|${COLOR_NAME}) )+(?:spots?|specks?|blemish(?:es)?)(?: (?:on|off|from|in) (?:(?![,;.!?&]|\\b(?:and|then|also|but|while)\\b).)+)?$`,
  'u',
);
const DRAWS = /^(?:(?:write|hand-?write|draw(?! (?:attention|the eye|focus|interest)\b)|sketch|doodle|scribble|scrawl|sign|circle|underline|cross out)\b|(?:add|put|place)\b.*\b(?:arrow|circle|ring around|underline|scribble|doodle|signature|handwriting|handwritten)\b)/u;
/** Coloring a black-and-white or old photo thing by thing, never whole-photo color grading or converting to B&W. */
const COLOR_OLD_PHOTO = /^(?:colou?ri[sz]e|colou?r|add colou?r to|bring colou?r to|put colou?r (?:in|into|on)) (?:(?:this|the|my|our|an?) )?(?:(?:old|vintage|aged|faded|black[- ]and[- ]white|b\s*&\s*w|bw|monochrome|sepia|greyscale|grayscale|family|grandparents?'?s?) )+(?:photo(?:graph)?|picture|image|portrait|print|snapshot)$/u;
const COLOR_PLAIN_OLD = /^colou?ri[sz]e (?:(?:this|the|my|our|it)(?: (?:photo(?:graph)?|picture|image|portrait|print))?)?$/u;
/** Words about writing that ask for a text, not for a pen. */
const TEXT_ONLY = /\b(?:caption|description|alt text|story|poem|e-?mail|post|title|subtitle|text layer|headline|heading)\b/u;

/**
 * Which wishes Ask can do by hand. `first` marks what goes to the hand although the device would answer: light or a
 * shadow on one place of the photo, where the device can only change the light of all of it, and what is asked for "by
 * hand".
 */
export function readHandWork(words: string): { readonly first: boolean } | null {
  const said = stripConversationalEdgesV1(words);
  if (!said || said.length > 500) return null;
  if (BY_HAND.test(said)) return { first: true };
  if (COLOR_OLD_PHOTO.test(said) || COLOR_PLAIN_OLD.test(said)) return { first: true };
  if (DRAWS.test(said)) return TEXT_ONLY.test(said) ? null : { first: false };
  // Small marks are healed on the device with a click on each; that stays the first way.
  if (isSpotHealRequest(said) || SPOT_HEAL_EXTRA.test(said)) return null;
  if (TAKES_AWAY.test(said) && (THIN.test(said) || SMALL.test(said))) return { first: false };
  if (EVENS.test(said) && SHADOW.test(said) && !WHOLE_GRADE.test(said)) return { first: LIES.test(said) && !WHOLE.test(said) };
  if (LIGHTS.test(said) && ONE_PLACE.test(said) && !WHOLE.test(said) && !TONES.test(said) && !WHOLE_GRADE.test(said)) return { first: true };
  const color = COLORS.exec(said)?.groups?.thing;
  return color && !NOT_COLOR_THING.test(color) ? { first: false } : null;
}

const BESIDES = /\b(?:photo|picture|image|background|backdrop|sky|everything|whole|crop|straighten|rotate|flip|resize|upscale|enlarge|square|look|film|black and white|monochrome|sepia|vignette|grain|white balance|colou?r (?:grade|grading|balance)|warmer|cooler|contrast|exposure|shadows|highlights|saturat\w+|vibran\w+|noise)\b/u;
/** Said while strokes are on the photo, but about the photo as a whole. */
export const asksBesidesHand = (words: string): boolean => readHandWork(words) === null && BESIDES.test(stripConversationalEdgesV1(words));

/** "Again", said about strokes that are on the photo: the same wish, placed anew. */
export const asksHandAgain = (words: string): boolean =>
  /^(?:(?:(?:do|try|make) (?:it|that|this) )?(?:again|once more|one more time)|try again|another (?:try|go|one)|redo (?:it|that|this))$/u.test(stripConversationalEdgesV1(words, { keepLeadingTry: true }));
