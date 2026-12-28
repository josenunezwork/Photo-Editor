// The way people type a request (phone and shop words, a dropped "o", two wishes with no "and"),
// rewritten into the words Ask's on-device readers already know. `readEverydayAskWordsV1` runs inside
// `repairAskSpellingV1` after the typo pass, so every reader hears the same thing and "a bit blury" meets the
// same rule as "a bit blurry"; like chat shorthand it is never reported as a spelling repair.
// Each rewrite lands on a phrase a reader already maps; adding a rewrite that lands nowhere only hides the
// request from the "cannot do that on the device" answer, so check the target phrase reads first.
// A rewrite that adds or removes an "and" belongs in `readEverydayWishesV1`: clauses are split before any
// reader repairs its words, so an "and" added here would stay inside one clause.
// Every rewrite must leave its own output unchanged: readers repair words the splitter has already rewritten.

import { normalizeMindGerundV1, stripPoliteClosing, stripPoliteLead, stripPoliteOpening } from '@/lib/command/requestNormalizer';
import { joinSpokenStops, readSpokenAmounts } from '@/lib/command/spokenNumbers';
import { resolveBackgroundColourName } from '@/lib/selection/subjectBackgroundColours';
import { SUBJECT_PERSON_NOUN_SOURCE, SUBJECT_PRODUCT_NOUN_SOURCE, SUBJECT_SCENE_NOUN_SOURCE } from './regions/subjectNouns';
import { rewriteLookSentenceV1 } from './askLookSentence';

const ADJECTIVES = 'dark|bright|light|warm|cold|cool|yellow|blue|orange|green|pink|red|saturated|harsh|flat|noisy|grainy|blurry|soft|dull';
const DEGREE = '(?:a bit|a little|slightly|kinda|bit)';
/** Trailing polite words are stripped by `stripPoliteClosing` before rules run; only end punctuation remains. */
const POLITE_START = String.raw`(?:(?:can|could|would) you )?(?:(?:please|maybe) )*`;
const LEADING_POLITE_REQUEST = /^(?:(?:can|could|would) you )?(?:(?:please|pls|plz|maybe),?\s+)*/iu;
const POLITE_END = String.raw`(?=\s*[.!?]?$)`;
const NEGATED_OPENING = /^\s*(?:(?:no|nope|please|just|actually),?\s+)*(?:don['’]?t|do not|never|i (?:don['’]?t|do not) want)\b/iu;
/** Known foreground subjects that map "blur everything except …" to background blur; never background, sky, sides, faces, or unknown parts. */
const BG_BLUR_SUBJECT = `(?:it|them|him|her|me|us|(?:(?:the|this|that|my|our|her|his|their|a|an) )?(?:main subject|foreground|object|model|woman|man|girl|boy|child|kid|baby|couple|${SUBJECT_PERSON_NOUN_SOURCE}|${SUBJECT_PRODUCT_NOUN_SOURCE}|${SUBJECT_SCENE_NOUN_SOURCE}))`;
const BG_BLUR_DEGREE = '(?:(?:(a bit|a little|slightly)|(so|really|very|way|super|a lot|much)) )?';
const bgBlurWithDegree = (gentle = '', strong = '') => gentle ? 'blur the background a bit' : strong ? 'blur the background a lot' : 'blur the background';
const TOO_DARK_TAIL = /(\btoo dark)(?:,?\s+(?:and\s+)?|\s+)(?:i\s+)?(?:can'?t|cannot)\s+see\s+(?:anything|much|a thing)(?:\s+at\s+all)?(?=$|\s*[,.!?]|\s+(?:and|but|so|please|pls|can|could|would|fix)\b)/giu;
/** Strictly aligns with `PHOTO_FAULTS` in `namedProblems.ts` plus geometry faults handled below, with degree modifiers only (never multi-clause text). */
const COMPLAINT_DEGREE = String.raw`(?:(?:still|a (?:little |tiny )?(?:bit|little|touch|tad)|slightly|a lot|way|far|much|really|very|so|pretty|quite|rather|kind of|kinda|sort of|just|too|overly)\s+)*`;
const COMPLAINT_PHOTO_FAULT = String.raw`(?:flat|dull|washed out|lifeless|gr[ae]y|drab|hazy|muddy|soft|blurry|blurred|fuzzy|unfocused|unsharp|out of focus|harsh|noisy|grainy|underexposed|dark|dim|gloomy|overexposed|blown out|bright|yellow|blue|red|green|orange|magenta|pink|warm|cold|contrasty|saturated|glaring)`;
const COMPLAINT_GEOMETRY_FAULT = String.raw`(?:crooked|wonky|tilted|slanted|skewed|off[- ]level|not straight|not level|uneven|leaning)`;
const COMPLAINT_FIX_TAIL = new RegExp(`^((?:(?:it'?s|its|it is|it (?:looks?|seems?|feels?)|(?:the|this|that|my) (?:photo|image|picture|pic|shot) (?:is|looks?|seems?|feels?))\\s+${COMPLAINT_DEGREE}(?:${COMPLAINT_PHOTO_FAULT}|${COMPLAINT_GEOMETRY_FAULT})|(?:too|overly)\\s+${COMPLAINT_PHOTO_FAULT}))(?:,?\\s+)(?:(?:(?:can|could|would) (?:you|u) (?:(?:please|pls) )?|please |pls )fix(?: (?:it|that|this))?|fix (?:it|that|this)(?:,?\\s*(?:please|pls))?)(?:,?\\s*(?:for me|please|pls))*\\s*[.!?]?$`, 'iu');
const lookOf = (words: string) => new RegExp(`^${POLITE_START}(?:make it |turn it into |make it look )?(?:like )?(?:a |an )?(?:${words})(?: look| style)?${POLITE_END}`, 'iu');
/** Requires an explicit look cue ("make it look like …", "like a …", "… look/style"): never "turn it into" or bare nouns. */
const likeCue = (words: string) => `(?:make (?:it|this) )?(?:look )?like (?:a |an )?(?:${words})`;
const lookCueOf = (words: string) => new RegExp(`^${POLITE_START}(?:${likeCue(words)}|(?:(?:make|give) (?:it|this) )?(?:a |an )?(?:${words}) (?:look|style|vibe|feel))${POLITE_END}`, 'iu');

/** What people call a slight color, and the color. The spelling pass, which knows none of them, has made "greens" of "greenish" by the time these are read. */
const SLIGHT_COLORS: Readonly<Record<string, string>> = { yellowish: 'yellow', yellowy: 'yellow', yellows: 'yellow', orangey: 'orange', orangish: 'orange', bluish: 'blue', blueish: 'blue', greenish: 'green', greens: 'green', reddish: 'red', pinkish: 'pink' };
/** A word the spelling pass may turn into another, though the person has spelled it well. */
export const isSlightColorWord = (word: string): boolean => Object.hasOwn(SLIGHT_COLORS, word.toLowerCase());
const SLIGHT = /* @__PURE__ */ Object.keys(SLIGHT_COLORS).join('|'), PLAIN_COLOR = 'yellow|orange|blue|green|red|magenta|pink';
const plainColor = (word: string) => SLIGHT_COLORS[word.toLowerCase()] ?? word.toLowerCase();
const OF_PHOTO = String.raw`(?:it|this|that|(?:the|this|that|my) (?:photo|image|picture|pic|shot))`;
const SAYS_HOW = String.raw`(?:${OF_PHOTO}(?:['’]?s| is| looks?| seems?| feels?| (?:came|turned) out| has (?:gone|turned))|its|looks?)`;
/** Unasked-for by what people call it. Without one of these "a blue tint" may be a wish, and so is every sentence with a verb: "add a blue tint". */
const UNWANTED = '(?:very |really )?(?:slight|faint|light|subtle|strong|heavy|weird|strange|odd|ugly|nasty|horrible|annoying|unwanted)';

type Rewrite = readonly [RegExp, string | ((match: string, ...groups: string[]) => string)];

const READABILITY_TAIL = /(?:,?\s+)?(?:so (?:that )?(?:i|you|we|people) can read (?:it|this|them|(?:the )?(?:text|words|title|letters|type|headline|caption|copy))|so (?:the )?(?:text|words|title|letters|type|headline|caption|copy) (?:can be read|is readable|are readable|reads?(?: better| clearly)?|stands? out(?: more| better)?|pops?(?: more| better)?)|to make (?:it|(?:the )?(?:text|words|title|letters|type)) (?:easier to read|readable|stand out|pop)|for (?:better )?readability)(?=\s*[.!?]?$)/iu;
const BEHIND_WORDS = /\b(background|backdrop|photo|picture|image) behind (?:the )?(?:text|words|title|letters|type|headline|caption|copy)\b/iu;

/** True when the wording explicitly asks to darken or calm the photo behind words so they can be read. */
export function asksForReadabilityBehindOverlays(text: string): boolean {
  const trimmed = text.trim();
  return READABILITY_TAIL.test(trimmed) || BEHIND_WORDS.test(trimmed);
}

const EVERYDAY: readonly Rewrite[] = [
  // "Darker background so I can read it" / "dim the background behind the text" -> background edit beneath overlays.
  [new RegExp(`^${POLITE_START}(?:(?:darken|dim) (?:it|this|(?:the )?(?:photo|picture|image))|make (?:it|this|(?:the )?(?:photo|picture|image)) (?:darker|dimmer))${READABILITY_TAIL.source}`, 'iu'), 'make the background darker'],
  [READABILITY_TAIL, ''],
  [BEHIND_WORDS, 'background'],
  // "It's greenish" and "it has a slight green tint" say of the photo that it is green. "Make it greenish" and "a greenish wall" do not.
  [new RegExp(`^(${SAYS_HOW} ${COMPLAINT_DEGREE})(${SLIGHT})${POLITE_END}`, 'iu'), (_m, says: string, color: string) => says + plainColor(color)],
  [new RegExp(`^(?:(?:(?:${OF_PHOTO} )?has(?: got)?|(?:it|there)['’]s(?: got)?|there is) an? (?:${UNWANTED} |bit of an? )?|an? ${UNWANTED} |an? (?=[a-z]+ (?:tinge|cast)))(${PLAIN_COLOR}|${SLIGHT})(?: colou?r)? (?:tint|tinge|cast|hue)(?: (?:to|on|over|in) (?:it|everything|the (?:photo|image|picture)))?${POLITE_END}`, 'iu'),
    (_m, color: string) => `it's ${plainColor(color)}`],
  [new RegExp(`^${POLITE_START}make (it|this|the (?:photo|image|picture)) (?:look )?(?:(?:a (?:bit|little|touch|tad)|slightly) )?(${SLIGHT})${POLITE_END}`, 'iu'), (_m, it: string, color: string) => `make ${it} a bit ${plainColor(color)}`],
  // An opinion about a fault is the complaint itself: "I think the photo is too yellow".
  [/^i (?:think|feel) (?:that )?(?=(?:the|this|that|my|it|it's)\b.*\btoo\b)/iu, ''],
  // "It would be lovely if the corners were a bit darker" is a wish for just that.
  [/^it would be (?:so |really |very )?(?:lovely|great|nice|good|perfect|wonderful) if ((?:the|this|that|my) [a-z]+(?: [a-z]+)?|it) (?:was|were|could be|would be|looked) /iu, 'make $1 '],
  // "to dark" is "too dark": reading it as "darker" did the opposite of what was asked.
  [new RegExp(`(^|\\b(?:it'?s|it is|is|looks?|way|a bit|a little|far|much|kinda|bit)\\s+)to\\s+(${ADJECTIVES})\\b`, 'giu'), '$1too $2'],
  // Possessive face words map to "the face" so local face edits and scope follow-ups reach them.
  [/\b(?:her|his|their|my|our|your) (faces?)\b/giu, 'the $1'],
  // Everyday background-blur sentences reach the full subject-matte blur instead of a 1.5 px whole-photo step.
  [new RegExp(`^${POLITE_START}(?:blur|soften) (?:(?:everything|all) (?:except(?: for)?|but|apart from|around|behind) ${BG_BLUR_SUBJECT}|the rest(?: (?:except(?: for)?|but|apart from|around|behind) ${BG_BLUR_SUBJECT})?)(?: (?:(a bit|a little|slightly)|(a lot|really|very)))?${POLITE_END}`, 'iu'),
    (_m, gentle = '', strong = '') => bgBlurWithDegree(gentle, strong)],
  // Require "make" for blurry/out of focus so focus complaints ("the background is blurry") still sharpen the background.
  [new RegExp(`^${POLITE_START}make (?:the )?background ${BG_BLUR_DEGREE}(?:(?:more|even) )?(?:blurry|blurred|blurrier|out of focus)${POLITE_END}`, 'iu'),
    (_m, gentle = '', strong = '') => bgBlurWithDegree(gentle, strong)],
  [new RegExp(`^${POLITE_START}(?:(?:make )?(?:the )?background ${BG_BLUR_DEGREE}(?:less busy|less distracting|calmer)|(?:the )?background(?: (?:is|looks?))? ${BG_BLUR_DEGREE}(?:too busy|too distracting))${POLITE_END}`, 'iu'),
    (_m, g1 = '', s1 = '', g2 = '', s2 = '') => bgBlurWithDegree(g1 || g2, s1 || s2)],
  // Drop trailing "can't see anything" after "too dark" so the exposure complaint still reads.
  [TOO_DARK_TAIL, '$1'],
  // Drop trailing "can you / please fix it" on a complaint so the complaint keeps its own reader.
  [COMPLAINT_FIX_TAIL, '$1'],
  [lookCueOf('(?:the )?(?:evening|sunset|golden hour|late afternoon)'), 'golden hour look'],
  // Only "like a movie": "a movie look with flare" names a look of its own, which the learned reader finds.
  [new RegExp(`^${POLITE_START}${likeCue('(?:movie|film still|hollywood)(?: scene)?')}${POLITE_END}`, 'iu'), 'cinematic'],
  [new RegExp(`^${POLITE_START}make (?:the |these |those )?(?:lights?|lamps?|candles?) (?:glow|shine)(?: (a bit|a little|slightly))?${POLITE_END}`, 'iu'),
    (_m, gentle = '') => gentle ? 'add a little glow' : 'add a glow'],
  [new RegExp(`^${POLITE_START}make (?:it|this|the (?:food|dish|meal|cake))(?: look)?(?: (a bit|a little|slightly))?(?: more)? (?:yummy|tasty|delicious|appeti[sz]ing|mouthwatering)${POLITE_END}`, 'iu'),
    (_m, gentle = '') => gentle ? 'a bit more appetizing' : 'more appetizing'],
  [new RegExp(`^${POLITE_START}(?:(?:crop|make|fit|resize)(?: (?:it|this|the (?:photo|image|picture)))? )?for (?:(?:a|an|my) (?:(?:insta(?:gram)?|ig) )?(?:story|reel|tiktok)|(?:insta(?:gram)?|ig) (?:stor(?:y|ies)|reels?)|tiktok)${POLITE_END}`, 'iu'), 'crop to 9:16'],
  [new RegExp(`^${POLITE_START}(?:(?:go|take (?:it|this|me)) )?back to (?:the )?(?:start|beginning|original)${POLITE_END}`, 'iu'), 'start over'],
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
  [new RegExp(`\\b(?:remove|fix|correct|reduce) (?:the |that |this )?(?:${UNWANTED} )?(${PLAIN_COLOR}|${SLIGHT}) (?:cast|tint|tinge|hue)(?=$|\\s*[,.!?]|\\s+(?:and|but|please|pls)\\b)`, 'giu'), (_m, color: string) => `too ${plainColor(color)}`],
  [/\b(?:a |an )?(?:old (?:photo|picture|school)|old[- ]timey|retro film|old film|aged) (?:look|feel|vibe|style)\b/giu, 'vintage'],
  [/\b(blur|soften) (?:what'?s |everything )?behind(?: (?:it|them|him|her|me|us|the (?:subject|person|product|object|model|dog|cat|portrait))\b|(?=$|\s*[,.!?]|\s+(?:and|but|please|pls|a bit|a little|slightly|more|less)\b))/giu, '$1 the background'],
  [/\bmake it look (?:old|aged|vintage|retro)\b/giu, 'vintage'],
  [/\b(?:sunset|golden hour) (?:vibe|look|feel|tones?|glow)\b/giu, 'golden hour look'],
  [/\b(?:a )?warm sepia\b/giu, 'sepia'],
  // "Turn it into / change it to / I want it as a <look> picture/photo/image" for every look "make it …" drafts.
  [/[\s\S]+/u, rewriteLookSentenceV1],
  [/^((?:(?:can|could|would) you )?(?:please )?)(?:turn|convert|make|change) (it|this|that|(?:the|this|that|my) (?:photo|image|picture))(?: (?:in|into|to))? an? (black and white|b ?& ?w|b\/w|bw|monochrome|gr[ae]yscale|sepia) (?:photo|image|picture|one|version)\b/iu, '$1make $2 $3'],
  [/\bchange the background colou?r to (?=[a-z])/iu, 'change the background to '],
  [/\bmake the colou?rs? less (?:strong|intense|bright|vivid|saturated|loud)\b/iu, 'less saturation'],
  [/\b(?:remove|take away|get rid of) the (?:white|black|gr[ae]y|green|blue|old|messy|ugly) background\b/iu, 'remove the background'],
  // "Fill the background with blue" colors the background, never the light of the photo.
  [/^fill (?:in )?(the background|the backdrop) (?:with|in) (?=[a-z]+(?: [a-z]+)?[.!?]?$)/iu, 'make $1 '],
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
  const words = readSpokenAmounts(normalizeMindGerundV1(stripPoliteOpening(text)));
  const stripped = stripPoliteClosing(stripPoliteLead(words)).replace(LEADING_POLITE_REQUEST, '');
  if (NEGATED_OPENING.test(stripped)) return text;
  let rewritten = stripped;
  for (const [pattern, replacement] of EVERYDAY) {
    rewritten = typeof replacement === 'string' ? rewritten.replace(pattern, replacement) : rewritten.replace(pattern, replacement);
  }
  return rewritten !== stripped ? rewritten : words;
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
  const core = stripPoliteClosing(stripPoliteLead(stripPoliteOpening(text.trim())));
  if (NEGATED_OPENING.test(core)) return text;
  const restraint = RESTRAINT.exec(core)?.groups;
  let words = restraint ? core : text;
  if (restraint) {
    const wish = restraint.wish!.replace(LEADING_POLITE_REQUEST, ''), quality = restraint.quality!;
    const same = /^(?:much|bad)$/iu.test(quality) || QUALITY_FAMILIES.some(family => family.test(wish) && family.test(quality));
    const gentle = /\b(?:a (?:bit|little|touch|tad)|slightly|bit|little)\b/iu.test(wish);
    const lead = /^(?:make it|make)\s+/iu.exec(wish)?.[0] ?? '';
    words = same && !gentle ? `${lead}a bit ${wish.slice(lead.length)}` : wish;
  }
  const base = restraint ? words : core;
  const rewritten = joinSpokenStops(base)
    // "It's too yellow, could you fix that" is one wish: the question only points back at the fault.
    .replace(/(\btoo [a-z]+),? (?:and )?(?:can|could|would|will) you (?:please )?(?:fix|correct|change|help with) (?:it|that|this)(?: please)?\s*[.!?]*$/iu, '$1')
    // Drop trailing ", and I can't see anything" or ", can you fix it" before clause splitting so commas/"and" do not split them.
    .replace(TOO_DARK_TAIL, '$1')
    .replace(COMPLAINT_FIX_TAIL, '$1')
    // Join misspelled monochrome pairs before clause splitting so "blak and wite" is not split on "and".
    .replace(/\b(?:blak|black)\s+(?:and|&|n)\s+(?:wite|whit)\b|\bblak\s+(?:and|&|n)\s+white\b/giu, 'black and white')
    .replace(/\b(more|less) ((?!(?:or|and|than|but|then|of)\b)[a-z]+) (more|less) ([a-z]+)\b/giu, '$1 $2 and $3 $4');
  return restraint || rewritten !== base ? rewritten : words;
}

/** Compiles a slice of `EVERYDAY` patterns so V8 never compiles all rules in one turn; returns next index or `-1`. */
export function warmEverydayAskWordsSliceV1(from: number, count: number): number {
  const end = Math.min(EVERYDAY.length, from + count);
  for (let i = from; i < end; i += 1) {
    const pattern = EVERYDAY[i]![0];
    pattern.test('enhance');
    if (pattern.global || pattern.sticky) pattern.lastIndex = 0;
  }
  return end < EVERYDAY.length ? end : -1;
}
