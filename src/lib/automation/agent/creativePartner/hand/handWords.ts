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
const WHOLE = /\b(?:photo|picture|image|background|backdrop|sky|everything|whole|all|entire|subject|product)\b/u, TONES = /\b(?:shadows|highlights|corners|edges|sides)\b/u;
const WHOLE_GRADE = /\b(?:warmer|cooler|contrast|exposure|(?:de)?saturat\w+|vibran\w+|black and white|monochrome|sepia|vintage|cinematic|noir|pastel|vignette|grain|(?:de)?noise|crop|straighten|rotate|flip|resize|upscale)\b/u;
const COLOR_NAME = '(?:red|crimson|coral|orange|amber|yellow|gold|golden|ochre|olive|green|emerald|sage|teal|turquoise|cyan|blue|navy|indigo|purple|violet|lavender|plum|pink|rose|magenta|burgundy|maroon|brown|tan|beige|cream|ivory|charcoal|black|white|gr[ae]y|silver|bronze|copper)';
const COLOR_SHADE = '(?:(?:dark|deep|light|pale|bright|soft|warm|cool|rich|muted|pastel|forest|royal|sky|midnight|baby|hot|dusty|burnt|off|pure|matte|glossy|metallic|jet|slate)[- ])?';
/** Recoloring one named thing to a target color, never color grading, white balance, B&W, skin, or painting a new object. */
const COLORS = new RegExp(
  `^(?:(?:re)?colou?r|(?:re)?paint|tint|dye|make|turn|change(?=.* (?:to|into) )) (?:only |just )?(?:the|his|her|its|my|our|their|your|this|that|these|those) ((?:[\\p{L}'’-]+,? ){1,7}?)(?:(?:to(?: be)?|into) )?(?:a )?${COLOR_SHADE}${COLOR_NAME}(?:[- ]${COLOR_NAME})?(?: (?:on|under|behind|beside|across|over|from|of|in|at|near|below|around|next to) (?:the|his|her|its|my|our|their|your|this|that|these|those) (?:(?:left|right|top|bottom) )?[\\p{L}'’-]+)?$`,
  'u',
);
const SHADE_ONLY = new RegExp(`^${COLOR_SHADE}$`, 'u');
const NOT_COLOR_THING = /\b(?:colou?rs?|tones?|shadows?|highlights?|midtones?|whites?|blacks?|skin|complexion|balance|grade|grading|cast|tint|hue|light|lighting|scene|look|mood|filter|more|less|brighter|darker|vivid|muted|and|used|seems?|appears?|supposed)\b|\b(?:in|of|with) $/u;
/** Extra adjectives for colored spots/specks and skin blemishes that stay with the device's Spot Healing. */
const SPOT_ADJ = new RegExp(`\\b(?:little|few|bright|lens|water|skin|face|facial|${COLOR_NAME}) `, 'gu');
const DRAWS = /^(?:(?:write|hand-?write|draw(?! (?:attention|the eye|focus|interest)\b)|sketch|doodle|scribble|scrawl|sign|circle|underline|cross out)\b|(?:add|put|place)\b.*\b(?:arrow|circle|ring around|underline|scribble|doodle|signature|handwriting|handwritten)\b)/u;
/** Words about writing that ask for a text, not for a pen. */
const TEXT_ONLY = /\b(?:caption|description|alt text|story|poem|e-?mail|post|title|subtitle|text layer|headline|heading)\b/u;

const KEEP = /^(?:only|just|not|no|nothing|leave|keep|dont?|do not|without|except)\b/u;
const TAIL = /^(?:its?|thats?|they|this|there|for|to)\b/u;
const ACT = /^(?:make|turn|change|replace|add|put|place|blur|sharpen|export|save|warm|cool|adjust|apply|enhance|enlarge|cut out|mirror|invert|download|spot.?heal|brighter|darker)\b/u;
const DRAW_STYLE = new RegExp(`^make it (?:(?:thin|thick|bold|small|big|neat|subtle|loose|faint|${COLOR_SHADE}${COLOR_NAME})(?:$|,? and | ))+$`, 'u');
const CUT = /[.!?;]+ | ?[—–] ?| - |,? (?:but |(?=(?:because|since|without|except|while|so (?:that|it|you|we))\b))/u;
const JOIN = /(, ?(?:(?:and|then|also) )*| (?:(?<!\bblack )and(?! white\b)|then|also) )/u;
const asksChange = (s: string): boolean => ACT.test(s) || TAKES_AWAY.test(s) || EVENS.test(s) || LIGHTS.test(s) || DRAWS.test(s) || WHOLE_GRADE.test(s) || isSpotHealRequest(s);
const clean = (s: string): string => stripConversationalEdgesV1(s, { keepLeadingJust: true });

/**
 * Which wishes Ask can do by hand. `first` marks what goes to the hand although the device would answer: light or a
 * shadow on one place of the photo, where the device can only change the light of all of it, and what is asked for "by
 * hand".
 */
export function readHandWork(words: string): { readonly first: boolean } | null {
  const said = stripConversationalEdgesV1(words.replace(/\bi(?:.d| would)? (?:like|want) (?=.+ to be )/giu, 'make '));
  if (!said || said.length > 500) return null;
  if (BY_HAND.test(said)) return { first: true };
  let first: boolean | null = null, draw = false, place = false;
  for (const part of said.replace(/["“][^"”]*["”]/gu, 'x').replace(/ \(([^)]+)\)$/u, '. $1').split(CUT)) {
    const p = part.split(JOIN);
    let cur = p[0]!;
    for (let i = 1; i <= p.length; i += 2) {
      const next = p[i + 1], nh = next ? clean(next) : '';
      if (next && cur && !KEEP.test(nh) && !TAIL.test(nh) && !asksChange(nh)) { cur += p[i]! + next; continue; }
      const h = clean(cur), c = h.replace(/^(?:you to|only|just|to) /u, ''), grade = WHOLE_GRADE.test(c), whole = WHOLE.test(c);
      cur = next ?? '';
      if (!c || (KEEP.test(h) && !(c !== h && asksChange(c))) || (draw && DRAW_STYLE.test(c) && !grade)) continue;
      if (BY_HAND.test(c)) { first = true; place = false; continue; }
      if (isSpotHealRequest(/\b(?:spots?|specks?|blemish)/u.test(c) ? c.replace(/^take (?:off|away) /u, 'take out ').replace(SPOT_ADJ, '') : c)) return null;
      const color = !grade && !whole ? COLORS.exec(c)?.[1] : undefined;
      const one = DRAWS.test(c) ? (TEXT_ONLY.test(c) ? null : false)
        : TAKES_AWAY.test(c) && (THIN.test(c) || SMALL.test(c)) ? false
          : EVENS.test(c) && SHADOW.test(c) && !grade ? (LIES.test(c) || place) && !whole
            : LIGHTS.test(c) && (ONE_PLACE.test(c) || place) && !whole && !TONES.test(c) && !grade ? true
              : color && !NOT_COLOR_THING.test(color) && !SHADE_ONLY.test(color) ? false : null;
      if (one !== null) { first = first || one; draw ||= DRAWS.test(c); place = false; }
      else if (asksChange(c.replace(/^while (\S+?)(?:([a-z])\2)?ing\b/u, '$1')) || BESIDES.test(c)) return null;
      else place = ONE_PLACE.test(c) && !whole;
    }
  }
  return first === null ? null : { first };
}

const BESIDES = /\b(?:photo|picture|image|background|backdrop|sky|everything|whole|enlarge|square|(?<!\bthey )look|film|white balance|colou?r (?:grade|grading|balance)|shadows|highlights)\b/u;
/** Said while strokes are on the photo, but about the photo as a whole. */
export const asksBesidesHand = (words: string): boolean => {
  const s = stripConversationalEdgesV1(words);
  return readHandWork(words) === null && (WHOLE_GRADE.test(s) || BESIDES.test(s));
};

/** "Again", said about strokes that are on the photo: the same wish, placed anew. */
export const asksHandAgain = (words: string): boolean =>
  /^(?:(?:(?:do|try|make) (?:it|that|this) )?(?:again|once more|one more time)|try again|another (?:try|go|one)|redo (?:it|that|this))$/u.test(stripConversationalEdgesV1(words, { keepLeadingTry: true }));
