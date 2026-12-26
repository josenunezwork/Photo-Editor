import { isRemovalRequest } from './removalRequest';
import { readSceneStagingRequest } from './sceneStagingRequest';

const POLITE = /^(?:(?:please|pls|plz|now|then|and|also|ok(?:ay)?|hey|hi|just)\b[\s,]*|(?:can|could|would|will) (?:you|u)\s+(?:please\s+)?|i(?:'d| would) like (?:you )?to\s+|i want (?:you )?to\s+|let(?:'s| us)\s+|help me\s+)+/u;
const POLITE_END = /(?:[\s,.!?]|\b(?:please|pls|plz|thanks|thank you)\b)+$/u;

const COLOR = '(?:red|orange|yellow|green|blue|navy|teal|turquoise|cyan|purple|violet|lilac|pink|magenta|burgundy|maroon|brown|beige|cream|ivory|white|black|gr[ae]y|silver|gold(?:en)?|olive|khaki|mint|coral|peach|lavender)';

const BACKGROUND = '(?:background|backdrop|surroundings)';

const SOMEONE = '(?:him|her|them|me|us|everyone|everybody)';
const THE = '(?:the|his|her|its|their|my|our|your|this|that|these|those|all|both|every|each)';
const SOME = '(?:an?|some|more|another|one|two|three|four|five|\\d+|a few)';
/** The picture itself, and what the app puts on it: the device and the planner work on those. */
const OF_THE_PICTURE = '(?:(?:photo|image|picture|shot|file|version|draft|result|change|edit|layer|word|letter|label|shadow|highlight|midtone|colou?r|tone|edge|outline|corner|border|margin|product|subject|one)s?|canvas|original|crop|mask|selection|text|title|caption|headline|price|font|lettering|logo|watermark|blacks|whites|light|lighting|look|style|mood|composition|horizon|perspective|skin|teeth|complexion)';
/** Someone or something in the photo; "her teeth" are not "her". */
const NAMED = `(?!(?:her|${THE}) (?:\\S+ ){0,2}${OF_THE_PICTURE}\\b)(?:${SOMEONE}|${THE} (?!an?\\b)\\S+)`;

/** A wish, read as the command it stands for: "the sofa should be blue", "have her smile", "I want a cat on the sofa". */
const WISHES: ReadonlyArray<readonly [RegExp, string]> = [
  [new RegExp(`^(?:i (?:want|need|wish)|i(?:'d| would) (?:like|love)|have|get|let) (?!me\\b|us\\b)(?=(?:${SOMEONE}|${THE} \\S+) \\S)`, 'u'), 'make '],
  [new RegExp(`^(?:can|could|should) (${THE} .+?) be(?:come)? `, 'u'), 'make $1 '],
  [new RegExp(`^(${THE}(?: \\S+){1,4}?) (?:should|must|could|needs? to|has to|have to) (?!not\\b)(?:be(?:come)? )?`, 'u'), 'make $1 '],
  [new RegExp(`^(make (?:${SOMEONE}|${THE}(?: \\S+){1,4}?)) to (?:be(?:come)? )?`, 'u'), '$1 '],
  [new RegExp(`^(${NAMED}(?: \\S+){0,3}?|he|she|they) (?:should not|shouldn'?t) be (?:there|here|in .+)$`, 'u'), 'remove $1'],
  [new RegExp(`^i (?:do not|don'?t) (?:want|need) (${NAMED}(?: (?!to\\b)\\S+){0,3}?)(?: (?:there|here|(?:in|on|at) .+))?$`, 'u'), 'remove $1'],
  // Only with its place: "I want a warmer look" asks for no new thing.
  [new RegExp(`^(?:i (?:want|need)|i(?:'d| would) (?:like|love)|(?:can|could) (?:we|i|you) (?:have|get|see)|have|get|there (?:should|could|must) be|throw in|with) (?=(?:${SOME}|(?!(?:this|his|its|less)\\b)\\w+s) .*\\b(?:on|in|at|by|next to|beside|behind|under|over|above|below|near|around|here|there|background|backdrop)\\b)`, 'u'), 'add '],
  [/^throw in /u, 'add '],
  // How the old background looks says nothing about the new one: "change the plain white background to a beach".
  [new RegExp(`\\b(${THE}) (?:\\S+ ){1,2}?(${BACKGROUND} (?:to|into|with|for|by)\\b)`, 'u'), '$1 $2'],
];

/** The words without what is only polite. */
const bare = (words: string) => words.normalize('NFKC').replace(/[\u2018\u2019]/gu, "'").toLowerCase().replace(/\s+/gu, ' ').trim().replace(POLITE, '').replace(POLITE_END, '');
const plain = (words: string) => WISHES.reduce((asked, [wish, command]) => asked.replace(wish, command), bare(words));

/** More or less of what is there already, a look or a set to match: work for the device or the planner. */
const MORE_OR_LESS = new RegExp(`\\b(?:(?:bright|dark|warm|cool|cold|sharp|soft|smooth|crisp|clear|vivid|punch|mood|haz|blurr)(?:er|est|y|ier|ed)?|light(?:er|est)?(?! (?:up|${COLOR})\\b)|(?:strong|weak|subtl|nic|bett)er?|blur|vibrant|colou?rful|saturated|contrasty?|faded|visible|pop|glow|focus(?:ed)?|dramatic|cinematic|amazing|professional|premium|upright|straight|square|match(?:ing)?|consistent|ready)\\b`, 'u');

/** Work the device or the planner does better and for nothing: size, crop, light and tone, a plain background, lettering, a brand graphic, the app itself. */
const NOT_A_NEW_PICTURE = [
  /\b(?:upscale|upsize|enlarge the (?:photo|image|picture)|resize|crop|uncrop|straighten(?! (?:his|her|their|my)\b)|level|deskew|flip|mirror|pixels? wide|megapixels?|dpi)\b/u,
  /^(?:rotate|turn|flip) (?:the |this |my )?(?:whole )?(?:photo|image|picture|it)\b(?! into)/u,
  /\b(?:extend|expand|widen|outpaint)\b.*\b(?:photo|image|picture|canvas|frame|background|edges?|sides?|left|right|top|bottom)\b/u,
  /\b(?:brightness|exposure|contrast|saturation|vibrance|white balance|temperature|tint|sharpness|clarity|vignette|grain|noise|gamma|curves|levels|red[- ]?eyes?|stand out|cent(?:er|re)ed|aligned|keystone|perspective|haze|aspect ratio|format|resolution|opacity|blend mode|brush size|font|cmyk|rgb|jpe?g|png|webp|tiff?|pdf)\b|\d ?(?:[x×] ?\d|%)/u,
  new RegExp(`\\b(?:colou?r|${COLOR}) (?:cast|tint)\\b|^(?:change|set|make) (?:the |its )?(?:size|width|height|dimensions?|brush)\\b|^show me (?:what|how|where)\\b`, 'u'),
  // But "make this light blue" is a colour.
  new RegExp(`^(?:make|turn) (?:it|this|the (?:whole )?(?:photo|image|picture)) (?:look )?(?:a (?:bit|little|touch) |much |slightly |far )?(?:(?:more|less) ${COLOR}\\b|(?:more |less )?(?!\\S+ ${COLOR}\\b)(?:bright|dark|light|warm|cool|cold|sharp|soft|vivid|contrast|colou?rful|saturated|crisp|clear|faded|moody|punchy|smaller|bigger|larger|wider|square))`, 'u'),
  /^(?:brighten|darken|lighten|warm|cool|sharpen|blur|desaturate|denoise)\b/u,
  /^(?!colou?ri[sz]e\b).*\b(?:black[- ]and[- ]white|b ?& ?w|grayscale|greyscale|sepia|monochrome)\b/u,
  new RegExp(`\\b(?:remove|delete|erase|cut out|take (?:out|away|off)|drop|get rid of|clear)\\b.{0,12}\\b${BACKGROUND}\\b(?!.*\\b(?:people|person|man|woman|car|sign|clutter|objects?|things?)\\b)`, 'u'),
  new RegExp(`\\btake (?:the|this|its) ${BACKGROUND} (?:out|away|off)\\b`, 'u'),
  new RegExp(`\\b(?:(?:plain|solid|pure|simple|clean|studio|neutral|seamless)(?: \\S+)?|transparent|gradient|off[- ]white|${COLOR}) ${BACKGROUND}\\b`, 'u'),
  new RegExp(`\\b${BACKGROUND}\\b(?: to| into| with| in)?(?: be)?(?: an?| the)?(?: (?:pure|plain|solid|simple|light(?:er)?|dark(?:er)?|soft|pale))* (?:transparent|plain|simpler|simple|solid|neutral|clean(?:er)?|seamless|gradient|off[- ]white|${COLOR})(?: (?:colou?r|tone|shade))?(?=$|[.,!?;]| (?:and|with|but|so|for|like|behind|around)\\b)`, 'u'),
  /\b(?:add|put|place|write|insert|type|set)\b.{0,40}\b(?:text|words?|caption|title|headline|label|watermark|logo|badge|sticker|signature|price|date)\b/u,
  /^add (?:\S+ ){0,4}(?:warmth|glow|depth|drama|definition|details?|punch|blur|bokeh|look|feel|mood|tone)\b/u,
  /^(?:add|put|place|draw|give|set|insert)\b(?: \S+){0,5} (?:borders?|frames?|margins?|rounded corners)(?: around\b.*)?$/u,
  new RegExp(`^fill (?:it|this|that|the (?:area|selection|photo|image|canvas|layer)) (?:with|in) (?:\\S+ )?${COLOR}$`, 'u'),
  /^(?:show|hide|open|close|move|add|put|place|set|draw|make|change|fill|turn|toggle|switch|lock|unlock|merge|duplicate|select|rename|group)\b(?: \S+){0,10} (?:layers?(?! of\b)|selection|snapping|image engine|planner)\b/u,
  /^(?:show|hide|open|close|toggle|turn|switch|add)\b(?: \S+){0,3} (?:rulers?|grids?|guides?|panels?|masks?|histogram|toolbars?|sidebar|document|project|original)\b/u,
  /^(?:open|close|reopen|show(?: me)?) (?:(?:the|this|that|my|a|new|last|next|other) )*(?:photo|image|picture|file|before|after)\b/u,
  // Another photo has to go along, and one picture is made from this one alone.
  /^(?:replace|swap|exchange|substitute|switch)\b.* (?:with|for|by|to) (?:this|that|these|those)(?: (?:photo|image|picture|one)s?)?$|\blike (?:this|that|the one in the) (?:photo|image|picture)$|\b(?:like|as|from|with|for|to|match(?:ing|es)?) (?:in )?the (?:other|attached|reference|previous) (?:photo|image|picture|one)s?$/u,
];

/** The other ways also read `isRemovalRequest`, which knows neither "take the lamp away" nor "make him disappear". */
const TAKES_OUT = [
  /^take\s+\S.*\saway\b/u,
  /^make\s+\S.*\s(?:disappear|vanish|gone|go(?: away)?|out|off (?:the|his|her|its|my|our|their|this|that) \S+)$/u,
  /^(?:make|cut|leave|edit|photoshop)\s+\S.*\bout of (?:the |this |my )?(?:photo|image|picture|shot|frame|scene)\b/u,
  new RegExp(`^(?:lose|hide|ditch) ${THE} \\S+|^(?:edit|photoshop|airbrush|paint) out \\S+`, 'u'),
  /^(?:wipe|brush|sweep|wash|peel|scrape|rub|scrub|pull|pick)\s+\S.*\s(?:off|away|out|from|up)\b/u,
  new RegExp(`^without ${THE} \\S+`, 'u'),
];
/** "Remove this": nothing but a mark says what is meant, and it may be anything, a person as well as a crumb. */
const THIS_ONE = /^(?:remove|erase|delete|get rid of|wipe out|take (?:out|away|off)|clear) (?:this|that|it|these|those|them)(?: one| ones| thing| things)?(?: (?:out|away|off))?$|^(?:take|get) (?:this|that|it|these|those|them) (?:out|away|off)$/u;
const takesOut = (asked: string) => isRemovalRequest(asked) || THIS_ONE.test(asked) || TAKES_OUT.some(pattern => pattern.test(asked));

/** Whether the words leave it to the person's mark to say what goes. */
export function removesWhatIsMarked(words: string): boolean {
  return THIS_ONE.test(bare(words));
}

/** "Cover the table with a white cloth": something comes there, named after "with" or "in". */
const LAID_OVER = /^(?:cover|wrap|surround|decorate|top|fill)\b.+\b(?:with|in)\b\s+\S+/u;

const NEW_PICTURE = [
  // Put something in.
  /^(?:add|insert|include|draw|paint|place|put|drop|plant|hang|stand|sit|lay|set|give|show|dress|wear)\s+\S+/u,
  LAID_OVER,
  // One thing for another.
  /\b(?:replace|swap|exchange|substitute)\b\s+\S+|^switch (?:the|his|her|their) .+ (?:with|and|of)\b/u,
  /\binstead of\b/u,
  // Something becomes something else.
  /^(?:turn|change|convert|transform|make|redo|restyle|recolou?r|re-?paint|dye|colou?r)\b.+\b(?:into|to|like|as)\b\s+\S+/u,
  new RegExp(`^(?:turn|change|make|recolou?r|re-?paint|paint|dye|colou?r)\\b.+\\b${COLOR}\\b`, 'u'),
  /^(?:make|let)\s+(?:him|her|them|it|the|his|its|their|this|that|my|our)\b.+\b(?:smile|laugh|look|stand|sit|face|hold|wear|snow(?:y|ing)?|rain(?:y|ing)?|fog(?:gy)?|sunny|cloudy|stormy|night|day|dusk|dawn|sunset|sunrise|winter|summer|autumn|fall|spring|empty|full|open|closed|old|new|clean|dirty|broken|whole$)\b/u,
  /^(?:make|turn) (?:it|this|that) an? (?:\S+ ){0,2}(?:painting|drawing|sketch|cartoon|comic|watercolou?r|illustration|mosaic|scene)\b/u,
  new RegExp(`^(?:open|close|shut|fill|empty|fold|unfold|light|move|shift|tilt|lift|raise|lower|rotate|spin|blow out|fix|repair|mend|restore|straighten|tidy(?: up)?|declutter|decorate|furnish|iron|comb|shave|polish|melt|freeze|unwrap|tie|untie|button(?: up)?|zip(?: up)?|make(?= \\S+ bed$)) (?!\\S+ (?:background|sky|whole)\\b)${NAMED}`, 'u'),
  new RegExp(`^(?:turn|switch) (?:(?:on|off) ${THE} \\S+|${NAMED}(?: \\S+)* (?:on|off|around|over|upside down|sideways|away)\\b)`, 'u'),
  new RegExp(`^(?:see|imagine) ${NAMED}.* (?:with|without|at|in|as)\\b`, 'u'),
  /^colou?ri[sz]e\b|^(?:restore|repair|fix)\b.*\b(?:torn|ripped|missing|(?:old|faded|damaged)\b.*\b(?:photo|image|picture|portrait))\b/u,
];
/** "Make the floor marble", "make him bald": how something in the photo should be. */
const SHOULD_BE = new RegExp(`^make ${NAMED}(?: \\S+)+`, 'u');

const THING_IN_IT = '(?:people|persons?|m[ae]n|wom[ae]n|guys?|kids?|crowd|cars?|walls?|signs?|trees?|plants?|flowers?|lights?|sky|buildings?|houses?|objects?|things?|stuff|items?|chairs?|colou?rs?)';
/** "Make the background a beach", "swap the background for a lake"; not "the background wall". */
const THE_BACKGROUND = new RegExp(`^(?:make|change|turn|replace|swap|switch|set|do) (?:out |up )?(?:${THE} )?(?:\\S+ )?${BACKGROUND}\\b(?! ${THING_IN_IT}\\b)`, 'u');
/** "Give it a wooden table background", "beach background", "a forest as the background". */
const A_BACKGROUND = [
  new RegExp(`^(?:(?:add|use|give|put|set|insert|try|make) (?:(?!as\\b)\\S+ ){0,4}?)?(?:an?|some|another|new|different) (?:(?!(?:in|on|at|to|into|of|with|${THE})\\b)\\S+ ){0,4}?${BACKGROUND}(?=$|:| (?:behind|around|with|of|like|that|from|for|in|on|at|to)\\b)`, 'u'),
  // Without a verb and an article it has to be a place or a stuff, and no order to the app: "select background".
  new RegExp(`^(?!.*\\b${THE}\\b|(?:no|without|same|current|original|existing|old|whole|entire|photo|image|picture|product|layer|select|hide|show|lock|unlock|keep|leave|isolate|separate|extract|mask|edit|invert|flatten|fill|fix|improve|enhance|smooth|soften|adjust|match|export|save|copy|duplicate|rename|merge|group|open|close|view|zoom|toggle|scale|check|find|reduce|increase|what|why|how|where|is|are|does|less|more)\\b)(?:[\\w'-]+ ){1,3}${BACKGROUND}$`, 'u'),
  new RegExp(`^(?:(?:add|use|put|set) )?(?:an?|some) .+ as (?:the |its |a |my )?(?:new )?${BACKGROUND}$`, 'u'),
];
/** And nothing else: with "here", or a second sentence such as "the floor too", a mark is about more than the background. */
const onlyAnotherBackground = (asked: string) => !/\bhere\b|[.!?] \S/u.test(asked) && (THE_BACKGROUND.test(asked) || A_BACKGROUND.some(pattern => pattern.test(asked)));

/** "Now the can too": the words name another thing and leave out what to do with it, which only the sentence before says. */
const NEXT_THING = /^(?:the|that|this|those|these|his|her|its|their|my|our|a|an)\b[^.!?]{1,60}\b(?:too|as well|also)$/u;

/** The words read on their own, or as the rest of the sentence before them. */
export function continuesRequest(words: string): boolean {
  return NEXT_THING.test(bare(words));
}

/** Something comes in, or takes another thing's place. It has a size of its own, which a mark made beforehand cannot know. */
const NEW_THING = [
  /^(?:add|insert|include|draw|place|put|drop|plant|hang|stand|sit|lay)\s+\S+/u,
  LAID_OVER,
  /\b(?:replace|swap|exchange|substitute)\b\s+\S+/u,
  /^(?:turn|change|convert|transform)\b.+\binto\b\s+\S+/u,
];
const ALL_OF_IT = '(?:rest|(?:(?:whole|entire) )?(?:photo|image|picture|scene))\\b';
/** After "this" it says how the marked place should look, or that it is only a place: "make this light blue", "make this corner green". */
const NO_THING = `(?:${COLOR}|light|dark|bright|pale|deep|warm|cool|more|less|much|very|a|an|all|in|into|to|like|as|look|bit|spot|corner|side|half|end|strip|piece|place|edge)\\b`;
/** One thing or person the words name themselves ("her dress", "this wall"), so a stroke on it says which one, not how much of it. */
const NAMED_THING = new RegExp('^(?:make|let|turn|change|convert|transform|redo|restyle|recolou?r|re-?paint|paint|dye|colou?r|give|dress|open|close|shut|fill|empty|fold|unfold|light|move|shift|tilt|lift|raise|lower'
  + '|rotate|spin|switch|fix|repair|mend|restore|straighten|tidy|iron|comb|shave|polish|melt|freeze|unwrap|tie|untie|button|zip)'
  + ` (?:(?:him|her|them|me|us|his|its|their|my|our|the)\\b(?! ${ALL_OF_IT})|(?<!^(?:make|let|turn) )(?:this|that|these|those) (?!${NO_THING}|${ALL_OF_IT})\\S|(?:this|that|these|those) (?!${NO_THING}|${ALL_OF_IT})\\S+ \\S)`, 'u');
const NAMES_AN_AREA = /\b(?:areas?|parts?|regions?|sections?|selections?|patch(?:es)?|marked|brushed|selected|highlighted)\b/u;

const ADDS_TO_THE_PHOTO = /^\S+ (?:an?|some|another|more|one|two|three|four|five)\b/u;

/**
 * What a mark says beside the words: what to take out, where a new thing comes, which thing changes, or how far the change
 * may reach. It says nothing where the photo's thing goes into a new scene, which is all new, or where all of the background
 * becomes another one; "put a vase on the counter" only adds to the scene there is.
 */
export type MarkMeaning = 'take-out' | 'put-here' | 'this-one' | 'limit' | 'new-scene' | 'background';

export function markMeaning(words: string): MarkMeaning {
  const asked = plain(words);
  if (NAMES_AN_AREA.test(asked)) return 'limit';
  if (readSceneStagingRequest(bare(words)) && !ADDS_TO_THE_PHOTO.test(asked)) return 'new-scene';
  if (takesOut(asked)) return 'take-out';
  if (onlyAnotherBackground(asked)) return 'background';
  return NEW_THING.some(pattern => pattern.test(asked)) ? 'put-here' : NAMED_THING.test(asked) ? 'this-one' : 'limit';
}

/**
 * Whether the words ask for something only a new picture can show: a thing taken out, put in, replaced, or changed into
 * something else. Only then does the send card offer one direct picture before the planned way.
 */
export function asksForNewPicture(words: string): boolean {
  const asked = plain(words);
  // The planner turns every new scene down, whatever else the words hold, so those come first.
  if (readSceneStagingRequest(bare(words))) return true;
  if (asked === '' || NOT_A_NEW_PICTURE.some(pattern => pattern.test(asked))) return false;
  return takesOut(asked) || [...NEW_PICTURE, ...A_BACKGROUND].some(pattern => pattern.test(asked))
    || (SHOULD_BE.test(asked) || THE_BACKGROUND.test(asked)) && !MORE_OR_LESS.test(asked);
}
