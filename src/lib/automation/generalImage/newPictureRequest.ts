import { asksForNoChange, asksForTheAppsOwn, bareRequest, namesTheAppsOwn } from './noChangeRequest';
import { isRemovalRequest } from './removalRequest';
import { readSceneStagingRequest } from './sceneStagingRequest';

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
  [new RegExp(`^(?:can|could) (${THE} .+?) be(?:come)? `, 'u'), 'make $1 '],
  [new RegExp(`^(${THE}(?: \\S+){1,4}?) (?:should|must|could|needs? to|has to|have to) (?!not\\b)(?:be(?:come)? )?`, 'u'), 'make $1 '],
  [new RegExp(`^(make (?:${SOMEONE}|${THE}(?: \\S+){1,4}?)) to (?:be(?:come)? )?`, 'u'), '$1 '],
  [new RegExp(`^(${NAMED}(?: \\S+){0,3}?|he|she|they) (?:should not|shouldn'?t) be (?:there|here|in .+)$`, 'u'), 'remove $1'],
  [new RegExp(`^i (?:do not|don'?t) (?:want|need) (${NAMED}(?: (?!to\\b)\\S+){0,3}?)(?: (?:there|here|(?:in|on|at) .+))?$`, 'u'), 'remove $1'],
  // Only with its place: "I want a warmer look" asks for no new thing.
  [new RegExp(`^(?:i (?:want|need)|i(?:'d| would) (?:like|love)|(?:can|could) (?:we|i|you) (?:have|get|see)|have|get|there (?:should|could|must) be|throw in|with) (?=(?:${SOME}|(?!(?:this|his|its|less)\\b)\\w+s) .*\\b(?:on|in|at|by|next to|beside|behind|under|over|above|below|near|around|here|there|background|backdrop)\\b)`, 'u'), 'add '],
  [/^throw (?:in )?(?=(?:an?|some|another|one|two|three|more)\b)/u, 'add '],
  // A thing without a verb: "another lamp on the table", "a different wall colour", "some flowers in the vase".
  [new RegExp(`^(?!.* (?:is|are|was|were|has|have|than)\\b)(?=(?:another|one more|an? (?:new|different)) (?!${OF_THE_PICTURE}(?=$|[ ,.!?])|(?:thing|idea|option|question|request|try|time|turn|way|word|project|folder|tab|window|chat)\\b)\\S+(?: \\S+){0,6}$|(?:some|more|two|three|four|five) \\S+(?: \\S+){0,3} (?:on|in|at|by|next to|beside|behind|under|over|above|below|near|around) \\S)`, 'u'), 'add '],
  // How the old background looks says nothing about the new one: "change the plain white background to a beach".
  [new RegExp(`\\b(${THE}) (?:\\S+ ){1,2}?(${BACKGROUND} (?:to|into|with|for|by)\\b)`, 'u'), '$1 $2'],
];

const plain = (words: string) => WISHES.reduce((asked, [wish, command]) => asked.replace(wish, command), bareRequest(words));

/** More or less of what is there already, a look or a set to match: work for the device or the planner. */
const MORE_OR_LESS = new RegExp(`\\b(?:(?:bright|dark|warm|cool|cold|sharp|soft|smooth|crisp|clear|vivid|punch|mood|haz|blurr)(?:er|est|y|ier|ed)?|light(?:er|est)?(?! (?:up|${COLOR})\\b)|(?:strong|weak|subtl|nic|bett)er?|blur|vibrant|colou?rful|saturated|contrasty?|faded|visible|pop|glow|focus(?:ed)?|dramatic|cinematic|amazing|professional|premium|upright|straight|square|match(?:ing)?|consistent|ready)\\b`, 'u');

const A_BIT = '(?:a (?:bit|little|touch|hint|tad)|slightly|somewhat|much|far|way|even|more|less|too)';
/** The colour or the light as the thing meant: "the color", "some warmth", "all the yellow". */
const OF_LIGHT = `(?:(?:the|its|all|some|any|more|less|a|an|(?:a (?:bit|little|touch|hint|lot)|lots|most|all) (?:more )?of) )*(?:(?:overall|general|natural|ambient|dark|bright|deep|warm|cool|cold|strong|harsh|soft) )?(?:colou?rs?|colou?ring|light(?:ing)?|brightness|exposure|contrast|saturation|vibrance|shadows?|highlights?|midtones?|darks|whites|blacks|tones?|hues?|mood|warmth|temperature|atmosphere|vibe)`;
const OF_A_SHADE = `(?:(?:the|its|all|some|any|more|less|(?:a (?:bit|little|touch|hint|lot)|lots|most|all) (?:more )?of) )+${COLOR}s?(?: (?:tones?|hues?|shades?))?`;
const COMPARED = '(?:bright|dark|light|warm|cool|cold|soft|hard|deep|strong|weak|rich|pal|mut|dull|dimm|clear|clean|high|low|bett|nic|blu|redd|green|yellow|pink|whit|black|brown|gr[ae]y)er';
/** What follows it then; "the red car", "the blue locker" and "the light fixture" are things. */
const MEANT_ITSELF = `(?=$|[,.!?;]| (?:out|away|off|up|down|back|in|on|at|from|to|${A_BIT}|pop|stand|${COMPARED}|${COLOR}(?=$|[,.!?;]))\\b)`;
const WHOLE = '(?:it|this|that|them|everything|(?:the |this |my )?(?:whole |entire )?(?:photo|image|picture|scene|room|thing)(?! of\\b))';
const TUNES = [
  // "Take the color out", "make the red darker", "set the brightness in the room", "add some blue to the shadows". A lamp may be on or off.
  new RegExp(`^(?!(?:turn|switch) (?:o(?:n|ff) |.* o(?:n|ff)$))\\S+(?: (?:in|out|up|down|back|with|on))? (?:${OF_LIGHT}|${OF_A_SHADE})${MEANT_ITSELF}(?!.* (?:on|in) .+ to (?:\\S+ )?${COLOR}$)`, 'u'),
  // "Give it some color", "give the wall a blue tone", "give this a warm vintage look".
  new RegExp(`^give (?:${WHOLE}|all of these|${SOMEONE}|${THE} \\S+(?: \\S+)?) (?:${OF_LIGHT}|${OF_A_SHADE}|(?:an?|some|more|the same) (?:\\S+ ){0,3}(?:tone|look|feel|vibe|mood|atmosphere|style))\\b`, 'u'),
  // "Make the wall less yellow", "make everything a bit blue", "turn it all blue".
  new RegExp(`\\b${A_BIT} ${COLOR}\\b|^(?:make|turn|paint|tint|colou?r) (?:everything|it all|all of it) `, 'u'),
  /\b(?:shadows|highlights|midtones)\b/u,
];
const TUNED = /^(?:make|turn|paint|set|show|keep)\b/u;
const NAMES_A_COLOR = new RegExp(`\\b${COLOR}\\b`, 'u');

/** Words about the colour or the light itself, not about a thing that should have another one: "make the wall blue" gives it one. */
export function tunesColorOrLight(words: string): boolean {
  const asked = plain(words);
  return TUNES.some(pattern => pattern.test(asked)) || TUNED.test(asked) && MORE_OR_LESS.test(asked) && !NAMES_A_COLOR.test(asked);
}

/** "Make the mug light blue": a color is all that is asked. */
export const namesAColorLast = (words: string): boolean => new RegExp(`^make .* ${COLOR}$`, 'u').test(plain(words));

/** Work the device or the planner does better and for nothing: size, crop, light and tone, a plain background, lettering, a brand graphic. */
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
  // Another photo has to go along, and one picture is made from this one alone.
  /^(?:replace|swap|exchange|substitute|switch)\b.* (?:with|for|by|to) (?:this|that|these|those)(?: (?:photo|image|picture|one)s?)?$|\blike (?:this|that|the one in the) (?:photo|image|picture)$|\b(?:like|as|from|with|for|to|match(?:ing|es)?) (?:in )?the (?:other|attached|reference|previous) (?:photo|image|picture|one)s?$/u,
];

/**
 * Whole wishes that one of the app's own commands answers on this device and for nothing. Each ends where the wish ends, so a
 * second job ("… and remove the man") or a thing of the same name ("the fog machine") still asks for a picture. As with
 * `asksForTheAppsOwn`, add only words that a command answers.
 */
const THE_PHOTO = '(?:it|(?:the|this|my) (?:photo|image|picture))';
const A_COMMAND_DOES_IT = [
  // Dehaze. Fog on a window or on glasses is a thing in the photo.
  new RegExp(`^(?:remove|get rid of) (?:the |this )?fog(?: (?:in|from) ${THE_PHOTO})?$`, 'u'),
  // Restore Old Photo. What is torn or missing has to be made up.
  /^(?:(?:restore|repair) (?:this|the|my|an?) (?:old (?:scratched|damaged)|(?:scratched|damaged) old)|(?:restore|repair|fix) (?:this|the|my|an?) (?:old faded|faded old)) (?:photo|picture)$/u,
  // Clean Up a Page.
  /^clean up (?:this|the|my|a) (?:scanned|photographed) page$/u,
  // Healing Brush.
  /^(?:remove|get rid of) (?:the|this|that|my) (?:pimple|acne)$/u,
  // Add Light: only the light itself. A lamp is a thing.
  new RegExp(`^(?:add a lamp light from the side|(?:add|put) some light (?:on|to) ${THE_PHOTO})$`, 'u'),
  // Canvas Size.
  new RegExp(`^add (?:some |more )?(?:(?:empty|blank|extra|white) )?space around ${THE_PHOTO}$`, 'u'),
  /^make (?:my|the|this) screenshot look (?:nice|good) in a window frame$/u,
  /^give it a dither(?:ed)? (?:pattern|look)$/u,
  new RegExp(`^make ${THE_PHOTO} look (?:cross[- ]processed|like portra(?: film)?)$`, 'u'),
  /^put an outline around the (?:letters|text|words)$/u,
  // What only the view changes.
  new RegExp(`^show (?:me )?${THE_PHOTO} (?:at (?:100 percent|actual size)|(?:the way|like) it was before)$`, 'u'),
];

/** The other ways also read `isRemovalRequest`, which knows neither "take the lamp away" nor "make him disappear". */
const TAKES_OUT = [
  /^take\s+(?:\S.*\saway\b|away\s+\S)/u,
  /^make\s+\S.*\s(?:disappear|vanish|gone|go(?: away)?|out|off (?:the|his|her|its|my|our|their|this|that) \S+)$/u,
  /^(?:make|cut|leave|edit|photoshop)\s+\S.*\bout of (?:the |this |my )?(?:photo|image|picture|shot|frame|scene)\b/u,
  new RegExp(`^(?:lose|hide|ditch) ${THE} \\S+|^(?:edit|photoshop|airbrush|paint) out \\S+`, 'u'),
  /^(?:wipe|brush|sweep|wash|peel|scrape|rub|scrub|pull|pick)\s+\S.*\s(?:off|away|out|from|up)\b/u,
  new RegExp(`^without ${THE} \\S+`, 'u'),
];
/**
 * "Remove this": nothing but a mark says what is meant, and it may be anything, a person as well as a crumb. So it is with
 * the verb alone, which is all that Ask's idea "Remove something…" leaves in the box.
 */
const THIS_ONE = /^(?:remove|erase|delete|clear)$|^(?:remove|erase|delete|get rid of|wipe out|take (?:out|away|off)|clear) (?:(?:this|that|it|these|those|them)(?: one| ones| thing| things)?|something)(?: (?:out|away|off|here))?$|^(?:take|get) (?:this|that|it|these|those|them|something) (?:out|away|off)$/u;
const takesOut = (asked: string) => isRemovalRequest(asked) || THIS_ONE.test(asked) || TAKES_OUT.some(pattern => pattern.test(asked));

/** Whether the words leave it to the person's mark to say what goes. */
export function removesWhatIsMarked(words: string): boolean {
  return THIS_ONE.test(bareRequest(words));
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
  new RegExp(`^(?:turn|switch) (?:(?:on|off) ${THE} \\S+|the light (?:on|off)$|${NAMED}(?: \\S+)* (?:on|off|around|over|upside down|sideways|away)\\b)`, 'u'),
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

/** "Now the can too", "and the lamp": the words name another thing and leave out what to do with it, which only the sentence before says. */
const NEXT_THING = [
  /^(?:the|that|this|those|these|his|her|its|their|my|our|a|an)\b[^.!?]{1,60}\b(?:too|as well|also)$/u,
  /^(?:and|now|then|also|next)(?:[\s,]+(?:and|now|then|also))?[\s,]+(?:the|that|those|these|his|her|its|their|my|our)(?: (?!(?:is|are|was|were|has|have|had|should|must|could|can|will|needs?|looks?|seems?|feels?|too)\b)[^\s.!?]+){1,6}[.!?]?$/u,
];

/** The words read on their own, or as the rest of the sentence before them. */
export function continuesRequest(words: string): boolean {
  return (NEXT_THING[0]!.test(bareRequest(words)) || NEXT_THING[1]!.test(words.trim().toLowerCase())) && !asksForNoChange(words);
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
const AREA = '(?:areas?|parts?|regions?|sections?|selections?|patch(?:es)?)', MARKED = '(?:marked|brushed|selected|highlighted)';
const NAMES_AN_AREA = new RegExp(`\\b(?:${AREA}|${MARKED})\\b`, 'u');
/** "Move it here", "put the lamp in the marked area": the mark is where it goes, not what goes. */
const GOES_TO_THE_MARK = new RegExp(`\\b(?:here|there|(?:in|on|at|to|into|onto|inside|over) ${THE} (?:${AREA}|${MARKED}))\\b`, 'u');

/** "Put flowers on the counter", "put a vase in the kitchen": a new thing for the scene there is, named without "the" or "it". */
const ADDS_TO_THE_PHOTO = new RegExp(`^\\S+ (?:an?|some|another|more|one|two|three|four|five)\\b|^(?:add|put|place|set|insert|drop|draw|show|display|position|hang|stand|sit|lay|plant) (?!(?:${SOMEONE}|${THE}|it|everything|(?:product|item|subject|object|photo|image|picture)s?)\\b)\\S`, 'u');
/** "Remove the tv set in the living room": a room tells where the thing is, and "set" or "display" may be the thing. */
const CHANGES_THE_PHOTO = /^(?!.*\b(?:lifestyle|scenes?|scenery|staging|look like)\b)(?:remove|erase|delete|get rid|take|clear|clean|lose|hide|wipe|replace|swap|exchange|substitute|switch|make|turn|change|convert|recolou?r|re-?paint|paint|dye|colou?r|fix|repair|restore|open|close|light|cover|fill|move(?! (?:it|this|them|these|the (?:product|item|subject|object))\b))\b/u;
/** The photo's own thing goes somewhere else altogether, so all around it is new. */
const isNewScene = (words: string, asked: string) => readSceneStagingRequest(bareRequest(words)) && !ADDS_TO_THE_PHOTO.test(asked) && !CHANGES_THE_PHOTO.test(asked);

/**
 * What a mark says beside the words: what to take out, where a new thing comes, which thing changes, or how far the change
 * may reach. It says nothing where the photo's thing goes into a new scene, or where all of the background becomes another one.
 */
export type MarkMeaning = 'take-out' | 'put-here' | 'this-one' | 'limit' | 'new-scene' | 'background';

export function markMeaning(words: string): MarkMeaning {
  const asked = plain(words), moves = movesAThing(words) !== null;
  if (NAMES_AN_AREA.test(asked) && !moves) return 'limit';
  if (isNewScene(words, asked)) return 'new-scene';
  if (takesOut(asked)) return 'take-out';
  if (onlyAnotherBackground(asked)) return 'background';
  // "Put the mug by a lake" or "move this to the left" says where, so the mark says what. It is no limit: the thing shows at both places.
  if (moves) return GOES_TO_THE_MARK.test(asked) ? 'put-here' : 'this-one';
  return NEW_THING.some(pattern => pattern.test(asked)) ? 'put-here' : NAMED_THING.test(asked) ? 'this-one' : 'limit';
}

const STUFF = '(?:wood(?:en)?|oak|walnut|bamboo|marble|stone|granite|concrete|brick|tiled?|metal(?:lic)?|steel|chrome|copper|brass|bronze|glass|ceramic|plastic|leather|velvet|silk|linen|denim|fabric|matte?|glossy|shiny|rusty|striped|checkered|plaid|floral|patterned|blonde?)';
const KEEPS_ITS_SHAPE = [
  new RegExp(`^(?:make|turn|change|switch|paint|re-?paint|recolou?r|dye|colou?r)\\b.+\\b(?:${COLOR}|${STUFF})(?: (?:colou?r|instead|too|now|again))?$`, 'u'),
  /^(?:make|turn|change|convert|transform|redo|restyle)\b.+\b(?:painting|drawing|sketch|cartoon|comic|watercolou?r|illustration|mosaic|poster)$|^colou?ri[sz]e\b/u,
  new RegExp(`^(?:make|let) ${NAMED}(?: \\S+)? (?:smile|laugh|grin|frown)\\b|^(?:open|close) (?:his|her|their) eyes\\b`, 'u'),
];

const IT = '(?:it|this|that|these|those|them|him|her|me|us|everything)';
const BESIDE = '(?:in front of|on top of|in the middle of|at the (?:foot|edge|end|side) of|next to|on(?:to)?|in(?:to|side)?|at|to|by|near|beside|against|under(?:neath)?|beneath|below|above|over|among(?:st)?|between|behind|outside|along|across)';
const FEW_WORDS = `(?:(?!${BESIDE}\\b)\\S+ ){0,3}?`;
/** How a thing lies, where in the picture, or what somebody wears: "in a row", "to a corner", "in a red dress". */
const NO_PLACE = `(?:(?!(?:${BESIDE}|and|with|of|that|which)\\b)\\S+ ){0,3}?`
  + '(?:bit|little|touch|few|angle|tilt|side|corner|edge|half|row|line|pile|position|place|spot|pose|way|colou?rs?|shades?|tone|styles?|size|shape|circle|square|rectangle|oval|triangle|heart|frame|grid|collage|finish|material|pattern|look|mood|light|version'
  + '|level|quality|scale|price|minute|second|moment|friend|client|email|message|post|story|document|presentation|link|zip|tab|page|website|list|screen|(?:new|other|second|separate) window'
  + '|dress|suit|shirt|t-?shirt|blouse|sweater|hoodie|jacket|coat|uniform|costume|outfit|skirt|jeans|pants|shorts|hat|cap|helmet|scarf|tie|tuxedo|gown|robe|vest|apron|mask|wig|shoes|boots|sneakers|gloves|glasses|sunglasses|bikini|swimsuit)'
  + `(?=$|[,.!?;]| (?:${BESIDE}|and|with|that|which|so|but)\\b)`;
const KNOWN_PLACE = '(?:beach|sea(?:side|shore|bed)?|ocean|shore|coast|lake|river|waterfall|pool|mountains?|hills?|cliffs?|valley|desert|dunes?|forest|jungle|woods|wilderness|nature|meadow|fields?|countryside|farm|park|garden|(?:back|front|court)?yard|lawn'
  + '|grass|sand|snow|ice|rain|water|sky|clouds?|space|moon|mars|stars|sunset|sunshine|city|town|village|streets?|road|sidewalk|bridge|roof(?:top)?|balcony|terrace|patio|porch|kitchen|bathroom|bed ?room|(?:living|dining)[ -]?room|hallway|garage'
  + '|office|studio|gym|caf[eé]|restaurant|bar|store|supermarket|library|museum|church|hotel|airport|station|stadium|stage|market|table|desk|counter(?:top)?|shelf|floor|ground|wall|bench|sofa|couch|bed|chair|fireplace|(?<!(?:new|other|second|separate) )window|car|boat|ship|plane|train'
  + '|marble|wood|stone|concrete|asphalt|pavement|tiles|bricks?|gravel|pebbles|moss|hay|velvet|silk|linen|leaves|rocks?|flowers)';
const A_PLACE = `(?:in front of (?!${IT}\\b)|${BESIDE} (?:(?:an?|some|another|two|three) (?!${NO_PLACE})\\S|(?:${THE} )?${FEW_WORDS}${KNOWN_PLACE}\\b)|out(?:side|doors)$)`;
const OWN_THING = `(?!${THE} (?:hair|arms?|hands?|legs?|feet|head)\\b)(?:${IT}|${THE}(?: \\S+){1,5}?)`;
/** "Put the mug by a mountain lake", "make it float in the clouds", "I want it on a wooden table": a place for what is there already. */
const GOES_SOMEWHERE = [
  new RegExp(`^(?:put|place|set|stand|hang|lay|sit|lean|rest|park|bring|carry|move|take|send|show|display|photograph|render|picture|position|situate|stage|drop|float|imagine|see) ${OWN_THING} (?:\\S+ ){0,3}?${A_PLACE}`, 'u'),
  new RegExp(`^(?:make|have|let|i (?:want|need)|i(?:'d| would) (?:like|love)) (?!(?:\\S+ ){1,4}?(?:look(?! (?:like|as if)\\b)|smile|laugh|wave|point|stare|hold|wear)\\b)${OWN_THING} (?:look (?:like|as if) (?:\\S+ ){1,4}?)?`
    + `(?:(?:stand|sit|lie|lay|lean|rest|float|fly|hang|swim|walk|run|dance|jump|sleep|be|appear)\\S* (?:down |up |out )?)?(?!(?:in)?to\\b)${A_PLACE}`, 'u'),
];
/** On a cut-out there is nothing but the thing, so any place the words name for it is a new one, and so is all that comes behind it. */
const PLACES_A_CUT_OUT = [
  ...GOES_SOMEWHERE,
  new RegExp(`^(?:put|place|set|stand|hang|lay|sit|move|bring|take|show) ${IT} (?:\\S+ ){0,2}?${BESIDE} ${THE} (?!${NO_PLACE}|${FEW_WORDS}(?:left|right|top|bottom|middle|cent(?:er|re)|front|back|(?:fore|back)ground|upper|lower|other|same)\\b)\\S`, 'u'),
  // "Put a beach behind it", "add the sea behind her", "trees in the background"; a shadow or a glow belongs to the thing.
  new RegExp(`^(?!.*\\b(?:shadow|glow|halo|outline|border|stroke)s?\\b)(?:add|put|place|draw|paint|show|set|insert|hang|have|see|give) (?!${IT}\\b)(?:(?!${THE}\\b).+ behind (?:${IT}|${THE} )|.+ behind ${IT}(?=$|[ ,.!?;])|(?!${THE}\\b).+ in the background\\b)`, 'u'),
  // "Surround it with flowers", "fill the empty part with a beach", "change what's behind it to a forest".
  new RegExp(`^(?:surround|(?:fill|cover|replace) (?:in )?${THE} (?:(?:transparent|see-through|empty|clear|blank|white) \\S+|${BACKGROUND})|(?:change|replace|swap|turn|make) (?:what(?:'s| is)|everything|all) (?:behind|around))\\b`, 'u'),
];

/**
 * Whether something new comes behind all that the photo shows: another background, or another place for its thing. `cutOut`: a
 * good part of the photo is see-through (`isCutOut`).
 */
export function asksForNewSurroundings(words: string, cutOut: boolean): boolean {
  const asked = plain(words);
  if (isNewScene(words, asked) || onlyAnotherBackground(asked)) return true;
  return cutOut && [asked, ...asked.split(/[.!?;]\s+|,\s+|\s+(?:and|then|but)\s+/u)].map(plain)
    .some(part => onlyAnotherBackground(part) || PLACES_A_CUT_OUT.some(pattern => pattern.test(part)));
}

/**
 * Whether something may come, go or take another shape in a cut-out as it is. Another colour, stuff, style or face leaves
 * the outlines where they are, and behind a thing in another place there is a new background everywhere.
 */
export function movesOutlines(words: string): boolean {
  if (asksForNewSurroundings(words, true)) return false;
  // "Make the mug red. That is done. Now the can too." is how the words after a kept picture go along.
  return !plain(words).split(/[.!?;]\s+/u).every(said => said === 'that is done' || continuesRequest(said) || KEEPS_ITS_SHAPE.some(pattern => pattern.test(said)));
}

/** "Put a cat here" adds one, "put the cat here" takes the one that is there. */
const MOVES_A_THING = /^(?:(?:move|shift|slide|push|pull|drag|relocate|reposition)\b|(?:put|place|set|stand|hang|lay|sit|bring|carry) (?:it|this|that|these|those|them|him|her|the|his|its|their|my|our)\b)/u;
/** "Put her hair in a bun", "put the lights on", "set it to red" and "put this area in shadow" move nothing. */
const STAYS = new RegExp(`^(?:put|place|set|stand|hang|lay|sit|bring|carry) (?:${THE} (?:hair (?:${BESIDE}|up|down|back)|(?:${MARKED} )?${AREA})\\b|.* (?:on|off|(?:to|in) (?!(?:an?|${THE}) )(?:\\S+ )?(?:${COLOR}|${STUFF}))$)`, 'u');

/** What the photo shows goes to another side of it ("move this lamp to the left"), or to a place the words name ("I want it on a beach"). */
export function movesAThing(words: string): 'in-photo' | 'to-a-place' | null {
  const said = plain(words).split(/[.!?;]\s+/u).filter(part => !STAYS.test(part));
  return said.some(part => GOES_SOMEWHERE.some(pattern => pattern.test(part))) ? 'to-a-place' : said.some(part => MOVES_A_THING.test(part)) ? 'in-photo' : null;
}

/** Whether one picture answers the words once the person has chosen the image engine, also where a command of the app does the job for nothing. */
export function onePictureAnswers(words: string): boolean {
  if (asksForNoChange(words) || namesTheAppsOwn(words)) return false;
  const asked = plain(words);
  // The planner turns every new scene down, whatever else the words hold, so those come first.
  if (readSceneStagingRequest(bareRequest(words)) && !tunesColorOrLight(words)) return true;
  if (asked === '' || NOT_A_NEW_PICTURE.some(pattern => pattern.test(asked))) return false;
  return takesOut(asked) || [...NEW_PICTURE, ...A_BACKGROUND, ...GOES_SOMEWHERE].some(pattern => pattern.test(asked))
    || (SHOULD_BE.test(asked) || THE_BACKGROUND.test(asked)) && !MORE_OR_LESS.test(asked);
}

/**
 * Whether the words ask for something only a new picture can show: a thing taken out, put in, replaced, or changed into
 * something else. Only for these does Ask go to the image engine by itself.
 */
export function asksForNewPicture(words: string): boolean {
  return onePictureAnswers(words) && !asksForTheAppsOwn(words) && !A_COMMAND_DOES_IT.some(pattern => pattern.test(plain(words)));
}
