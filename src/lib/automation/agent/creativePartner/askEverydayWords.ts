// The way people type a request (phone and shop words, a dropped "o", two wishes with no "and"),
// rewritten into the words Ask's on-device readers already know. `readEverydayAskWordsV1` runs inside
// `repairAskSpellingV1` after the typo pass, so every reader hears the same thing and "a bit blury" meets the
// same rule as "a bit blurry"; like chat shorthand it is never reported as a spelling repair.
// Each rewrite lands on a phrase a reader already maps; adding a rewrite that lands nowhere only hides the
// request from the "cannot do that on the device" answer, so check the target phrase reads first.
// A rewrite that adds or removes an "and" belongs in `readEverydayWishesV1`: clauses are split before any
// reader repairs its words, so an "and" added here would stay inside one clause.
// Every rewrite must leave its own output unchanged: readers repair words the splitter has already rewritten.

import { normalizeMindGerundV1, stripPoliteOpening } from '@/lib/command/requestNormalizer';
import { joinSpokenStops, readSpokenAmounts } from '@/lib/command/spokenNumbers';
import { resolveBackgroundColourName } from '@/lib/selection/subjectBackgroundColours';

const ADJECTIVES = 'dark|bright|light|warm|cold|cool|yellow|blue|orange|green|pink|red|saturated|harsh|flat|noisy|grainy|blurry|soft|dull';
const DEGREE = '(?:a bit|a little|slightly|kinda|bit)';
/** A whole-clause rewrite still matches with a trailing "please" or question mark: readers strip them only after repairing. */
const POLITE_END = String.raw`(?=,?\s*(?:for me)?,?\s*(?:please|pls|thanks|thank you)?\s*[.!?]?$)`;
const NEGATED_OPENING = /^\s*(?:(?:no|nope|please|just|actually),?\s+)*(?:don'?t|do not|never|i (?:don'?t|do not) want)\b/iu;
const lookOf = (words: string) => new RegExp(`^(?:(?:can|could|would) you )?(?:(?:please|maybe) )*(?:make it |turn it into |make it look )?(?:like )?(?:a |an )?(?:${words})(?: look| style)?${POLITE_END}`, 'iu');

type Rewrite = readonly [RegExp, string | ((match: string, ...groups: string[]) => string)];

const EVERYDAY: readonly Rewrite[] = [
  // An opinion about a fault is the complaint itself: "I think the photo is too yellow".
  [/^i (?:think|feel) (?:that )?(?=(?:the|this|that|my|it|it's)\b.*\btoo\b)/iu, ''],
  // "It would be lovely if the corners were a bit darker" is a wish for just that.
  [/^it would be (?:so |really |very )?(?:lovely|great|nice|good|perfect|wonderful) if ((?:the|this|that|my) [a-z]+(?: [a-z]+)?|it) (?:was|were|could be|would be|looked) /iu, 'make $1 '],
  // "to dark" is "too dark": reading it as "darker" did the opposite of what was asked.
  [new RegExp(`(^|\\b(?:it'?s|it is|is|looks?|way|a bit|a little|far|much|kinda|bit)\\s+)to\\s+(${ADJECTIVES})\\b`, 'giu'), '$1too $2'],
  // A bare "a bit blurry" is a complaint about the photo, never a wish to blur it. Not "soft": "soft, please"
  // asks for a softer look, and "it's soft" or "too soft" already read as a complaint without this rule.
  [/^((?:a bit|a little|kinda|slightly|too|so|really|very|bit|still)\s+)?(blurry|out of focus)(?=$|\s*[,.]|\s+(?:and|can|could|pls|please|fix)\b)/iu, "it's $1$2"],
  // The amount stays: "a bit out of focus" sharpens gently, as "a bit blurry" does.
  [/\bout of focus\b/giu, 'blurry'],
  // "I want lots of grain" is a wish: only "too much", or saying the photo has it, complains.
  [/(?<!\badd )\btoo much (?:noise|grain)\b/giu, 'too noisy'],
  [/\b(?:there(?:'?s| is)|it has|it'?s got) (?:so much|lots of|a lot of|loads of) (?:noise|grain)\b/giu, 'too noisy'],
  [new RegExp(`^(?:so much|lots of|a lot of) noise${POLITE_END}`, 'iu'), 'too noisy'],
  [new RegExp(`^underexposed(?:,?\\s*(?:fix it|can you fix(?: it)?))?${POLITE_END}`, 'iu'), "it's underexposed"],
  [new RegExp(`\\bfix the light${POLITE_END}`, 'giu'), 'fix the lighting'],
  [/\bmake (?:the )?whites? white\b/giu, 'fix the white balance'],
  [/\bmake (?:it|this|the (?:photo|image|picture)) nicer\b/giu, 'make it better'],
  [new RegExp(`^(?:a )?soft(?:er)? (?:look|feel|vibe)${POLITE_END}`, 'iu'), 'softer'],
  // A bare "soft" is a wish for the look; "a bit soft" may be a complaint about focus, so it is left unread.
  [new RegExp(`^soft${POLITE_END}`, 'iu'), 'softer'],
  [/\b(?:it'?s|its|this is|that'?s|that is|(?:the|this|that|my) (?:photo|image|picture|pic|shot|horizon) (?:is|looks?|seems?)|horizon (?:is|looks?)|it (?:looks?|seems?)) (?:(?:a (?:bit|little|touch|tad)|slightly|kinda|kind of|sort of|so|really|very|pretty|quite|too) )?(?:crooked|wonky|tilted|slanted|skewed|off[- ]level|not straight|not level|uneven|leaning)\b/giu, 'straighten it'],
  [/\brotate it (?:a (?:bit|little|touch)|slightly)\b/giu, 'straighten it'],
  [/\b(?:square|1:1) (?:for|4) (?:insta(?:gram)?|ig|the gram|a post)\b/giu, 'crop to square'],
  [/\bcrop (?:out )?(?:the )?(?:edges|borders|sides)\b/giu, 'crop in a bit'],
  [/\bcontrastier\b/giu, 'more contrast'],
  [new RegExp(`^(?:make it |give it )?high[- ]contrast${POLITE_END}`, 'iu'), 'more contrast'],
  [new RegExp(`^(?:(?:i want|give it|add) )?(${DEGREE} )?(more|less) light${POLITE_END}`, 'iu'),
    (_m, degree = '', way: string) => `${degree}${way.toLowerCase() === 'more' ? 'brighter' : 'darker'}`],
  // "High-contrast b&w" meets the Noir row of the phrase table, which knows "high contrast" with a space.
  [/\bhigh-contrast\b/giu, 'high contrast'],
  [/\bhigh contrast (?:b ?& ?w|b\/w|bw)\b/giu, 'high contrast black and white'],
  // Only the wish for them: "less dark corners", "the corners are too dark", and "remove the dark corners" ask for the opposite.
  [new RegExp(`^(?:(?:add|give it|i want|with) )?(?:some )?dark(?:er)? (?:corners|edges)${POLITE_END}`, 'iu'), 'darken the edges'],
  [new RegExp(`^(?:(?:can|could|would) you )?(?:(?:please|maybe) )*(?:make|turn|get) (?:the )?(?:corners|edges) (?:(${DEGREE}) )?dark(?:er)?(?: (${DEGREE}))?${POLITE_END}`, 'iu'),
    (_m, before = '', after = '') => (before || after) ? `${before || after} darken the edges` : 'darken the edges'],
  // The dark corners a lens leaves: lifting the edges is the edit that takes them away.
  [new RegExp(`^(?:brighten|lighten|lift|less|fewer|no|fix|remove|get rid of|take out) (?:the |my |those )?dark(?:er)? (?:corners|edges)${POLITE_END}`, 'iu'), 'white vignette'],
  [new RegExp(`^(?:brighten|lighten) (?:the )?(?:corners|edges)${POLITE_END}`, 'iu'), 'white vignette'],
  [/\b(?:show|bring out|get) more detail in the (?:dark (?:bits|parts|areas)|shadows)\b/giu, 'lift the shadows'],
  [/\bdark (?:bits|parts)\b/giu, 'shadows'],
  [new RegExp(`^(?:more|add|add some|bring out) (?:more )?detail${POLITE_END}`, 'iu'), 'more clarity'],
  [/\bmore vivid (reds|oranges|yellows|greens|cyans|blues|magentas)\b/giu, 'richer $1'],
  [new RegExp(`\\b(?:the )?colou?rs (?:look|are|seem) (${DEGREE} )?(?:so |really |very )?(?:dull|flat|lifeless|boring)\\b`, 'giu'),
    (_m, degree = '') => `${degree}more vibrant`],
  [new RegExp(`\\b(?:the )?colou?rs (?:are|look) (${DEGREE} |way |far |much )?(?:too much|over the top|too strong|too loud)\\b`, 'giu'),
    (_m, degree = '') => /^(?:way|far|much) $/iu.test(degree) ? 'way too saturated' : degree ? `${degree}less saturated` : 'too saturated'],
  [/\btoo (yellow|orange|blue|green|warm|cold) (?:inside|indoors|in here|in the room)\b/giu, 'too $1'],
  [/\bfix the (yellow|orange|blue) (?:(?:indoor|room|warm|harsh|fluorescent|tungsten) )?(?:light|lights|lighting|cast|tint)\b/giu, 'too $1'],
  // "Get rid of" and "take ... away/out" are "remove" to every reader: "get rid of the noise" denoises, "take the lamp away" names the removal.
  // The color is no thing: "remove the color" would read as one, and a paid picture would be offered for it.
  [/\bget rid of\b/giu, 'remove'],
  [/\btake ((?:the|this|that|my|a|an) (?!(?:[\p{L}'’-]+ ){0,3}colou?rs?\b)[\p{L}'’-]+(?: [\p{L}'’-]+){0,3}) (?:away|out)(?=$|\s*[,.!?]|\s+(?:of|from|and|but|please|pls)\b)/giu, 'remove $1'],
  [/\btake away ((?:the|this|that|my|a|an) (?!(?:[\p{L}'’-]+ ){0,3}colou?rs?\b)[\p{L}'’-]+(?: [\p{L}'’-]+){0,3})(?=$|\s*[,.!?]|\s+(?:from|and|but|please|pls)\b)/giu, 'remove $1'],
  // "Remove the yellow" is a cast, not a thing for Heal or Clone; "remove the yellow flowers" keeps its words.
  [/\b(?:remove|take out) (?:the |that )?(yellow|orange|blue|green|magenta|pink)(?: (?:cast|tint|tone))?(?=$|\s*[,.!?]|\s+(?:and|but|please|pls|from|in|on)\b)/giu, 'too $1'],
  [/\b(?:a |an )?(?:old (?:photo|picture|school)|old[- ]timey|retro film|old film|aged) (?:look|feel|vibe|style)\b/giu, 'vintage'],
  [/\b(blur|soften) (?:what'?s |everything )?behind(?: (?:it|them|him|her|me|us|the (?:subject|person|product|object|model|dog|cat|portrait))\b|(?=$|\s*[,.!?]|\s+(?:and|but|please|pls|a bit|a little|slightly|more|less)\b))/giu, '$1 the background'],
  [/\bmake it look (?:old|aged|vintage|retro)\b/giu, 'vintage'],
  [/\b(?:sunset|golden hour) (?:vibe|look|feel|tones?|glow)\b/giu, 'golden hour look'],
  [/\b(?:a )?warm sepia\b/giu, 'sepia'],
  // "Turn this into black and white" / "turn it into sepia": "into" is not in the tone filler list.
  [/\bturn (it|this|that|(?:the|this|that|my) (?:photo|image|picture)) into (?=(?:black and white|b ?& ?w|b\/w|bw|monochrome|grayscale|greyscale|sepia|noir|vintage|retro|pastel|cinematic|moody)\b)/giu, 'make $1 '],
  // Looks the device has but cannot draft: the reply names the Look to choose.
  [lookOf('oil painting|painting|painted|watercolou?r'), 'oil painting'],
  [lookOf('cartoon|comic|cartoony'), 'comic book'],
  [lookOf('pencil sketch|drawing|sketch|pencil drawing'), 'pencil sketch'],
  // "Plain" says no more than the colour does, and the backdrop reader knows the colour.
  [/\b(?:plain|simple|clean|solid) (white|black|gr[ae]y) (background|backdrop)\b/giu, '$1 $2'],
  [/\b(background|backdrop) (?:to )?(?:plain|clean|solid) (white|black|gr[ae]y)\b/giu, '$1 $2'],
  [/\bgive (?:it|this|that|(?:the|this|my) (?:photo|image|picture|product|subject)) (?:a )?([a-z -]+?) (background|backdrop)\b/giu,
    (match, colour: string, noun: string) => resolveBackgroundColourName(colour.trim()) ? `on a ${colour} ${noun}` : match],
  [/\bremove the (?:background|backdrop)(?:,| and|, and) (?:then )?(?:make|turn) it (?:plain |pure |clean )?(white|black|gr[ae]y)\b/giu, 'make the background $1'],
  [/\bcut out (?:the |this |my )?(?:product|item|object|thing|subject)(?:,| on| with)? (?:a )?(white|black|gr[ae]y) (background|backdrop)\b/giu, 'put it on a $1 $2'],
  [/\bcut out (?:the |this |my )?(?:product|item|object|thing|subject)(?:,| and|, and)? (?:then )?(?:put|place|set) (?:it|them) on(?:to)? (?=(?:a |an )?(?:white|black|gr[ae]y)\b)/giu, 'put it on '],
  // "Cut out the product to a new layer" lifts a marked area; only the bare request means the background goes.
  [/\bcut out the (?:product|item|object|thing)\b(?!\s+(?:on|onto|to|into)\b)/giu, 'remove the background'],
];

/** People's wording rewritten into the words the readers know; unchanged when negated or no rewrite applies. */
export function readEverydayAskWordsV1(text: string): string {
  if (NEGATED_OPENING.test(text)) return text;
  let words = readSpokenAmounts(normalizeMindGerundV1(stripPoliteOpening(text)));
  for (const [pattern, replacement] of EVERYDAY) {
    words = typeof replacement === 'string' ? words.replace(pattern, replacement) : words.replace(pattern, replacement);
  }
  return words;
}

/** Words of one quality, so "brighter but not too bright" is known as a limit on the same wish. */
const QUALITY_FAMILIES: readonly RegExp[] = [
  /\b(?:bright|brighter|light|lighter|exposed)\b/iu,
  /\b(?:dark|darker|moody)\b/iu,
  /\b(?:warm|warmer|orange|yellow|yellowy|hot)\b/iu,
  /\b(?:cool|cooler|cold|colder|blue|bluish)\b/iu,
  /\b(?:saturated|colou?rful|vivid|vibrant|punchy|intense)\b/iu,
  /\b(?:contrast|contrasty|harsh)\b/iu,
  /\b(?:sharp|sharper|crisp|crunchy)\b/iu,
];
const RESTRAINT = /^(?<wish>.+?)(?:,?\s+but\s+|,\s+)(?:not|don'?t (?:make it|go|get)|without (?:making it|going|getting))\s+(?:too|so|overly|that)\s+(?<quality>[a-z]+(?: [a-z]+)?)\s*[.!]?$/iu;

/**
 * Wording that changes how a message splits into wishes, read before it is split. "Brighter but not too warm" is a
 * limit, not a second wish: on its own "not too warm" reads "less warm" and cooled the photo. A limit on the same
 * quality makes the wish gentle ("brighter but not too much"); a limit on another quality is already kept, because
 * the wish does not change it. "More contrast less saturation" gains the "and" that makes it two wishes.
 */
export function readEverydayWishesV1(text: string): string {
  if (NEGATED_OPENING.test(text)) return text;
  const restraint = RESTRAINT.exec(text.trim())?.groups;
  let words = text;
  if (restraint) {
    const wish = restraint.wish!, quality = restraint.quality!;
    const same = /^(?:much|bad)$/iu.test(quality) || QUALITY_FAMILIES.some(family => family.test(wish) && family.test(quality));
    const gentle = /\b(?:a (?:bit|little|touch|tad)|slightly|bit|little)\b/iu.test(wish);
    const lead = /^(?:make it|make)\s+/iu.exec(wish)?.[0] ?? '';
    words = same && !gentle ? `${lead}a bit ${wish.slice(lead.length)}` : wish;
  }
  return joinSpokenStops(words)
    // "It's too yellow, could you fix that" is one wish: the question only points back at the fault.
    .replace(/(\btoo [a-z]+),? (?:and )?(?:can|could|would|will) you (?:please )?(?:fix|correct|change|help with) (?:it|that|this)(?: please)?\s*[.!?]*$/iu, '$1')
    // Join misspelled monochrome pairs before clause splitting so "blak and wite" is not split on "and".
    .replace(/\b(?:blak|black)\s+(?:and|&|n)\s+(?:wite|whit)\b|\bblak\s+(?:and|&|n)\s+white\b/giu, 'black and white')
    .replace(/\b(more|less) ((?!(?:or|and|than|but|then|of)\b)[a-z]+) (more|less) ([a-z]+)\b/giu, '$1 $2 and $3 $4');
}
