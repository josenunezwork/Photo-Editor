import { stripConversationalEdgesV1 as strip } from '@/lib/command/requestNormalizer';
import { isRetouchRemoveRequest as isRetouch, isSpotHealRequest as isSpot } from '@/lib/command/spotHealRequest';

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
  `^(?:(?:re)?colou?r|(?:re)?paint|tint|dye|make|turn|change(?=.* (?:to|into) )) (?:only |just )?(?:the|his|her|its|my|our|their|your|this|that|these|those) ((?:[\\p{L}'-]+,? ){1,7}?)(?:(?:to(?: be)?|into) )?(?:a )?${COLOR_SHADE}${COLOR_NAME}(?:[- ]${COLOR_NAME})?(?: (?:on|under|behind|beside|across|over|from|of|in|at|near|below|around|next to) (?:the|his|her|its|my|our|their|your|this|that|these|those) (?:[\\p{L}'-]+ ){0,2}[\\p{L}'-]+)?$`,
  'u',
);
const SHADE_ONLY = new RegExp(`^${COLOR_SHADE}$`, 'u');
/** "Dark green" is a color; the device would hear "dark" and change the light of the photo. */
const LIT_COLOR = new RegExp(`\\b(?:dark|light|pale|bright|warm|cool|muted)[- ]${COLOR_NAME}\\b`, 'u');
const NOT_COLOR_THING = /\b(?:colou?rs?|tones?|shadows?|highlights?|midtones?|whites?|blacks?|skin|complexion|balance|grade|grading|cast|tint|hue|light|lighting|scene|look|mood|filter|more|less|brighter|darker|vivid|muted|and)\b|\b(?:in|of|with) $/u;
/** Extra adjectives for colored spots/specks and skin blemishes that stay with the device's Spot Healing. */
const SPOT_ADJ = new RegExp(`\\b(?:little|few|bright|lens|water|skin|face|facial|${COLOR_NAME}) `, 'gu');
const DRAWS = /^(?:(?:write|hand-?write|draw(?! (?:attention|the eye|focus|interest)\b)|sketch|doodle|scribble|scrawl|sign|circle|underline|cross out|number (?:the|these|those|my|our|each)|connect\b.+\bwith a line)\b|(?:(?:add|put|place)\b.*|an? (?:(?:hand-?drawn|dotted|dashed|thin|small|big|white|black|red) )*)\b(?:arrow|circle|ring around|underline|scribble|doodle|signature|handwriting|handwritten|check ?mark|heart|speech bubble|dotted line|(?:frame|outline) around|sun in)\b)/u;
/** An edge that is pushed or evened in one place. A tilted horizon is not: that is a turn of the whole photo. */
const PUSHES = /^(?:(?:push|nudge|tuck|pull)\b(?!.*\b(?:colou?rs?|tones?|shadows|highlights|midtones|whites|blacks|reds|greens|blues|yellows|brightness|light)\b).+\b(?:in|out|up|down|over|back|straight)\b|stretch\b.+\bto the\b|make the edge of\b.+\bstraight\b|fill the gap in\b|the \b.+\b(?:bulges|is bumpy|is wavy)\b)/u;
/** Coloring a black-and-white or old photo thing by thing, never whole-photo color grading or converting to B&W. */
const COLOR_OLD_PHOTO = /^(?:colou?ri[sz]e|colou?r|add colou?r to|bring colou?r to|put colou?r (?:in|into|on)) (?:(?:this|the|my|our|an?) )?(?:(?:old|vintage|aged|faded|black[- ]and[- ]white|b\s*&\s*w|bw|monochrome|sepia|greyscale|grayscale|family|grandparents?'?s?) )+(?:photo(?:graph)?|picture|image|portrait|print|snapshot)$/u;
const COLOR_PLAIN_OLD = /^colou?ri[sz]e (?:(?:this|the|my|our|it)(?: (?:photo(?:graph)?|picture|image|portrait|print))?)?$/u;
/** Words about writing that ask for a text, not for a pen. */
const TEXT_ONLY = /\b(?:caption|description|alt text|story|poem|e-?mail|post|title|subtitle|text layer|headline|heading)\b/u;
/** Drawn with a named pen: the device would only ask what is meant by it. */
const INK = /\bin (?:[a-z]+ )?(?:marker|pencil|chalk|crayon|ink|pen)\b/u;
/** A mark on words that are there already. */
const MARKS = /^(?:circle|underline|cross out)\b/u;
const BESIDES = /\b(?:enlarge|square|look|film|white balance|colou?r (?:grade|grading|balance)|shadows|highlights)\b/u;

const KEEP = /^(?:only|just|not|no|nothing|leave|keep|dont?|do not|without|except)\b/u;
const REASON = /^(?:so|because|since|its?|they|thats?)\b/u;
const ACT = /^(?:make|turn|change|replace|add|put|place|blur|sharpen|export|save|warm|cool|spot.?heal)/u;
const CUT = /[.!?;]+ | ?[—–()] ?| - |,? (?:but |(?=(?:because|since|without|except|while|so)\b))/u;
const JOIN = /(, ?(?:(?:and|then|also) )*| (?:and|then|also) )/u;
const asks = (s: string): boolean => ACT.test(s) || TAKES_AWAY.test(s) || EVENS.test(s) || LIGHTS.test(s) || DRAWS.test(s) || PUSHES.test(s) || WHOLE_GRADE.test(s) || isSpot(s);

/**
 * Which wishes Ask can do by hand. `first` marks what goes to the hand although the device would answer: light or a
 * shadow on one place of the photo, where the device can only change the light of all of it, and what is asked for "by
 * hand".
 */
export function readHandWork(words: string): { readonly first: boolean } | null {
  const said = strip(words);
  if (!said || said.length > 500) return null;
  if (BY_HAND.test(said)) return { first: true };
  if (COLOR_OLD_PHOTO.test(said) || COLOR_PLAIN_OLD.test(said)) return { first: true };
  let first: boolean | null = null, pen = false, place = false, pushed = false, other = false;
  for (const part of said.replace(/"[^"]*"/gu, 'x').split(CUT)) {
    const p = part.split(JOIN);
    for (let i = 1, cur = p[0]!; i <= p.length; i += 2) {
      const next = p[i + 1], nh = next ? strip(next, { keepLeadingJust: true }) : '';
      if (next && cur && !KEEP.test(nh) && !REASON.test(nh) && !asks(nh) && !WHOLE.test(nh) && !BESIDES.test(nh)) { cur += p[i]! + next; continue; }
      const raw = cur, h = strip(cur, { keepLeadingJust: true }), c = h.replace(/^(?:only|just|to|while) /u, ''), g = WHOLE_GRADE.test(c), w = WHOLE.test(c);
      cur = next ?? '';
      if (!c || (KEEP.test(h) && !(c !== h && asks(c)))) continue;
      // "The sole's edge is bumpy, smooth it": the second half says the same wish once more.
      if (pushed && /^(?:smooth|even|straighten|make) (?:it|them)(?: (?:out|even|smooth|straight))?$/u.test(c)) { first = true; continue; }
      if (BY_HAND.test(c)) { first = true; place = false; continue; }
      if (isSpot(c.replace(/^take (?:off|away) /u, 'take out ').replace(SPOT_ADJ, ''))) return null;
      const col = !g && !w ? COLORS.exec(/\b(?:like|want) /iu.test(words) && c.includes(' to be ') ? `make ${c}` : pen ? c.replace(/^make it (?:(?:thin|bold|small) and )?/u, 'make the x ') : c)?.[1] : undefined;
      const one = DRAWS.test(c) ? (TEXT_ONLY.test(c) && !MARKS.test(c) ? null : false)
        : PUSHES.test(c) && !g && !w ? false
          : TAKES_AWAY.test(c) && (THIN.test(c) || SMALL.test(c)) ? false
          : EVENS.test(c) && SHADOW.test(c) && !g ? (LIES.test(c) || place) && !w
            : LIGHTS.test(c) && (ONE_PLACE.test(c) || place) && !w && !TONES.test(c) && !g ? true
              : col && !NOT_COLOR_THING.test(col) && !SHADE_ONLY.test(col) ? LIT_COLOR.test(c) : null;
      if (one !== null) {
        const draws = DRAWS.test(c);
        first = first || one || draws && INK.test(c); pushed = PUSHES.test(c); place = false;
        pen ||= draws; other ||= !draws && !pushed && !/^make it\b/u.test(c);
      }
      else if (asks(c) || ((w || BESIDES.test(c)) && (!REASON.test(raw) || /\b(?:needs?|should|want)\b/u.test(c)))) return null;
      else place = ONE_PLACE.test(c) && !w;
    }
  }
  // The device would do its own half of such a wish and forget the drawing.
  return first === null ? null : { first: first || pen && other };
}

/** Said when a person wants the hand itself, and not the device's own way. */
export const saysByHand = (words: string): boolean => BY_HAND.test(strip(words));

/** Said while strokes are on the photo, but about the photo as a whole. */
export const asksBesidesHand = (words: string): boolean => {
  const s = strip(words);
  return readHandWork(words) === null && (WHOLE_GRADE.test(s) || WHOLE.test(s) || BESIDES.test(s));
};

/** "Again", said about strokes that are on the photo: the same wish, placed anew. */
export const asksHandAgain = (words: string): boolean =>
  /^(?:(?:(?:do|try|make) (?:it|that|this) )?(?:again|once more|one more time)|try again|another (?:try|go|one)|redo (?:it|that|this))$/u.test(strip(words, { keepLeadingTry: true }));

const REPAIR_DET = '(?:the|his|her|its|my|our|their|your|this|that|these|those)';
const REPAIR_LOC = '(?:in|on|across|over|under|beside|behind|next to|around|along|off|from|at|near|by|of)';
const REPAIR_PRON = '(?:him|her|it|them|me|us)';
const REPAIR_WORD = "[\\p{L}'-]+";
const REPAIR_PLACE = `${REPAIR_LOC} (?:${REPAIR_PRON}|${REPAIR_DET} ${REPAIR_WORD}(?: ${REPAIR_WORD}){0,3})`;
const REPAIR_BROKEN_ADJ = '(?:chipped|crooked|scratched|stained|scuffed|smudged|wrinkled|creased|dented|dirty|dusty)';
const REPAIR_ADJ = `(?:(?:small|tiny|big|large|dark|light|bright|hard|harsh|heavy|deep|faint|slight|visible|noticeable|ugly|stray|loose|bad|old|white|black|red|brown|yellow|gr[ae]y|${REPAIR_BROKEN_ADJ}) )*`;
const REPAIR_FAULT = `(?:shadow|shadows(?= ${REPAIR_LOC} (?:${REPAIR_PRON}|${REPAIR_DET}\\b))|shine|glare|reflections?|redness|creases?|wrinkles?|folds?|scratch(?:es)?|stains?|scuffs?|chip|chipped (?:corner|edge|rim|lip|side|paint|spot|part)|dents?|cables?|wires?|cords?|dust(?: (?:spots?|specks?))?|fingerprints?|smudges?|smears?|crumbs?|dirt|mud|lint|specks?|(?:stray|loose) hairs?|flyaways?|(?<=\\ba )hair\\b|(?<!\\b(?:his|her|my|our|their|your) )hairs?(?= ${REPAIR_LOC} ))`;
const REPAIR_STATE = `(?:${REPAIR_BROKEN_ADJ}|blotchy|patchy|uneven|(?:too|very|really|overly) shiny)`;
const REPAIR_SURFACE = '(?:walls?|floor|table(?: ?cloth)?|cloth|backdrop|shirt|dress|skin(?: tone)?)';
const REPAIR_IRON_THING = '(?:shirt|dress|table ?cloth|cloth|backdrop|blouse|jacket|coat|skirt|pants|trousers|suit|collar|sleeve|curtain|linen|sheet|fabric|clothes|tee|t-shirt|top)';
const REPAIR_CLEAN_MOD = '(?:(?:left|right|front|back|leather|suede|canvas|ceramic|wooden|metal|plastic|glass|running|tennis) )?';
const REPAIR_CLEAN_THING = '(?:shoes?|sneakers?|trainers?|boots?|heels?|sandals?|loafers?|soles?|midsoles?|laces?|glass(?:es)?|lens(?:es)?|screen|mirror|mug|cup|plate|bowl|dish|vase|bottle|jar|pot|pan|lid|leather|suede|fabric|cloth|table ?cloth|carpet|rug|mat|shirt|dress|jacket|coat|pants|trousers|jeans|bag|purse|belt|collar|sleeve|cuff)';
const REPAIR_TILTABLE = '(?:(?:picture |photo )?frame|lid|cap|tie|collar|bottle|jar|label|sign|painting|poster|clock|mirror|box|card|tag|vase|mug|cup|lamp(?:shade)?|shade|hat|glasses|pendant|strap|belt|seam|hem|curtain|table ?cloth|cloth)';
const REPAIR_EXTRA_WHOLE = /\b(?:scene|room|horizon)\b/u;
const REPAIR_BODY_SHAPE = /\b(?:face|forehead|nose|jaw(?:line)?|chin|eyes?|eyebrows?|lips?|mouth|ears?|t(?:ee|oo)th|smile|head|neck|shoulders?|(?:his|her|my|our|their|your) back|waist|hips?|stomach|belly|chest|arms?|hands?|fingers?|legs?|thighs?|feet|body|figure|posture|person|people|m[ae]n|wom[ae]n|bangs|curls|hairstyle|hairline|(?:his|her|my|our|their|your|the) hair|younger|older|thinner|slimmer|skinnier|fatter)\b/u;
const REPAIR_ARCHITECTURAL = /\b(?:walls?|floors?|ceilings?|towers?|pillars?|columns?|doorways?|doors?|windows?|buildings?|houses?|shelves?|shelf|lines?|edges?|verticals?|horizontals?|perspective|camera|shot|view|angle|tilt)\b/u;
const REPAIR_TONAL_THING = /\b(?:perspective|buildings?|camera|shot|view|light(?:ing)?|exposure|colou?rs?|(?<!\bskin )tones?)\b/u;
const REPAIR_CLAUSE_BREAK = /[.!?;]|\b(?:and|then|also|but|while)\b/u;

const REPAIR_ORDER_FAULT = new RegExp(`^(?:remove|get rid of|fix|repair|mend|clean(?: up)?|iron(?: out)?|smooth(?: out)?|even out|reduce|tone down|soften|erase|take (?:out|off|away)|wipe (?:off|away|out)) (?:(?:${REPAIR_DET}|an?|some) )?${REPAIR_ADJ}${REPAIR_FAULT}(?: ${REPAIR_PLACE})?$`, 'u');
const REPAIR_ORDER_OFF_FAULT = new RegExp(`^(?:clean|wipe|take|get|rub|brush) (?:(?:${REPAIR_DET}|an?|some) )?${REPAIR_ADJ}${REPAIR_FAULT} (?:off|out of|from) ${REPAIR_DET} ${REPAIR_WORD}(?: ${REPAIR_WORD}){0,2}$`, 'u');
const REPAIR_ORDER_SURFACE = new RegExp(`^(?:even out|smooth(?: out)?) ${REPAIR_DET} (?:${REPAIR_WORD} )?${REPAIR_SURFACE}(?: ${REPAIR_PLACE})?$`, 'u');
const REPAIR_ORDER_IRON = new RegExp(`^iron(?: out)? ${REPAIR_DET} (?:${REPAIR_WORD} )?${REPAIR_IRON_THING}(?: ${REPAIR_PLACE})?$`, 'u');
const REPAIR_ORDER_CLEAN = new RegExp(`^clean(?: up)? ${REPAIR_DET} ${REPAIR_ADJ}${REPAIR_CLEAN_MOD}${REPAIR_CLEAN_THING}(?: ${REPAIR_PLACE})?$`, 'u');
const REPAIR_ORDER_STRAIGHTEN = new RegExp(`^straighten(?: out)? ${REPAIR_DET} (?:(?:crooked|tilted|leaning|slanted|skewed|lopsided|uneven) )?${REPAIR_TILTABLE}(?: ${REPAIR_PLACE})?$`, 'u');
const REPAIR_ORDER_STATE_THING = new RegExp(`^(?:fix|repair|mend) ${REPAIR_DET} (${REPAIR_BROKEN_ADJ}) ((?:${REPAIR_WORD} ){0,2}${REPAIR_WORD})(?: ${REPAIR_PLACE})?$`, 'u');
const REPAIR_ORDER_RESTORE = new RegExp(`^make ${REPAIR_DET} ((?:${REPAIR_WORD} ){0,3}${REPAIR_WORD}) (white|clean|flat|smooth|even|straight) again$`, 'u');
const REPAIR_PORTRAIT_SKIN_STATE = new RegExp(`^${REPAIR_DET} (?:forehead|nose|chin|cheek|cheeks|face|skin(?: tone)?) (?:is|are|looks?|seems?) (?:(?:a (?:bit|little)|slightly|really|very|quite|pretty|so|way|still|too|overly) )?(?:shiny|blotchy|patchy|uneven)$`, 'u');
const REPAIR_THERE_IS = new RegExp(`^there(?:'s| is| are) (?:(?:an?|some|a (?:lot|bit) of|too much|a little) )?${REPAIR_ADJ}${REPAIR_FAULT} ${REPAIR_PLACE}$`, 'u');
const REPAIR_HAS_FAULT = new RegExp(`^${REPAIR_DET} ((?:${REPAIR_WORD} ){0,3}${REPAIR_WORD}) (?:has|have) (?:(?:an?|some|a (?:lot|bit) of|too much|a little) )?${REPAIR_ADJ}${REPAIR_FAULT}(?: ${REPAIR_PLACE})?$`, 'u');
const REPAIR_THING_STATE = new RegExp(`^${REPAIR_DET} ((?:${REPAIR_WORD} ){0,3}${REPAIR_WORD}) (?:is(?: on)?|are(?: on)?|looks?|seems?|sits?|hangs?) (?:(?:a (?:bit|little)|slightly|really|very|quite|pretty|so|way|still) )?(${REPAIR_STATE})(?: ${REPAIR_PLACE})?$`, 'u');
const REPAIR_FAULT_TOO = new RegExp(`^${REPAIR_DET} ${REPAIR_ADJ}${REPAIR_FAULT}(?: ${REPAIR_PLACE})? (?:is|are|looks?) (?:(?:way |much |a (?:bit|little) )?too (?:hard|harsh|dark|strong|bright|visible|noticeable|sharp|heavy|distracting|bad|deep|prominent)|(?:too )?(?:harsh|distracting|noticeable))$`, 'u');

const hasRepairWhole = (text: string): boolean => {
  const checked = text.replace(/\b(?:picture|photo) frames?\b/gu, 'frame').replace(/\bbackdrops?\b/gu, 'cloth');
  return WHOLE.test(checked) || REPAIR_EXTRA_WHOLE.test(checked);
};
const isOffBrushThing = (thing: string, crooked: boolean): boolean =>
  crooked && REPAIR_ARCHITECTURAL.test(thing) || REPAIR_TONAL_THING.test(thing);

/**
 * Whole-sentence local repair orders and complaints for one fault or surface. Called only when a wish would otherwise
 * open the paid picture, so on-device edits and non-edit replies stay untouched.
 */
export function readHandRepair(words: string): boolean {
  const trimmed = words.trim();
  if (!trimmed) return false;
  const said = strip(words).replace(/^(iron|smooth|soften|mend)ing\b/u, '$1').replace(/^evening out\b/u, 'even out');
  if (!said || said.length > 500 || REPAIR_CLAUSE_BREAK.test(said)
    || WHOLE_GRADE.test(said.replace(/^straighten(?: out)?\b/u, ''))
    || hasRepairWhole(said) || isRetouch(said)) return false;
  const question = trimmed.endsWith('?');
  if (question && trimmed.toLowerCase().replace(/[’‘]/gu, "'").replace(/\s+/gu, ' ').replace(/[?!.,;\s]+$/u, '') === said) return false;
  if (!question && REPAIR_PORTRAIT_SKIN_STATE.test(said)) return true;
  if (REPAIR_BODY_SHAPE.test(said)) return false;
  if (REPAIR_ORDER_FAULT.test(said) || REPAIR_ORDER_OFF_FAULT.test(said) || REPAIR_ORDER_SURFACE.test(said)
    || REPAIR_ORDER_IRON.test(said) || REPAIR_ORDER_CLEAN.test(said) || REPAIR_ORDER_STRAIGHTEN.test(said)) return true;
  const stateOrder = REPAIR_ORDER_STATE_THING.exec(said);
  if (stateOrder) return !isOffBrushThing(stateOrder[2]!, stateOrder[1] === 'crooked');
  const restore = REPAIR_ORDER_RESTORE.exec(said);
  if (restore) return !isOffBrushThing(restore[1]!, restore[2] === 'straight');
  if (question) return false;
  if (REPAIR_THERE_IS.test(said) || REPAIR_FAULT_TOO.test(said)) return true;
  const hasFault = REPAIR_HAS_FAULT.exec(said);
  if (hasFault) return !REPAIR_TONAL_THING.test(hasFault[1]!);
  const stateMatch = REPAIR_THING_STATE.exec(said);
  if (stateMatch) return !isOffBrushThing(stateMatch[1]!, stateMatch[2] === 'crooked');
  return false;
}
