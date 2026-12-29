/**
 * People wrap a wish in reasons, asides and pointing words: "the gray wall behind the coat looks way too dark on the left side,
 * can you lighten only that corner a bit?". Read here is what changes, by how much and where, said again in the few words
 * Ask's own readers know: "make the gray wall behind the coat a little brighter". Null when any wish in it stays unread.
 */

type Quality = 'light' | 'warmth' | 'saturation' | 'contrast' | 'shadows' | 'sharp' | 'blur' | 'pop' | 'green' | 'blue' | 'red' | 'yellow';
interface Change { readonly quality: Quality; readonly up: boolean }
interface Amount { readonly size?: 'small' | 'large'; readonly percent?: number; readonly stops?: number }
export interface PlainJob {
  /** The change alone, as it is said once the place is marked: "a little brighter", "brightness -33%". */
  readonly say: string;
  /** Where it was asked for, in the person's words; null for the whole photo. */
  readonly place: string | null;
  /** What it changes, when it is a change of light, color or sharpness. */
  readonly quality?: Quality;
  /** Parts named as staying as they are. Said again after the wish, so that whoever drafts it leaves them out or names them. */
  readonly stays?: readonly string[];
}

const FIGURES: Readonly<Record<string, string>> = { one: '1', two: '2', three: '3', four: '4', five: '5', ten: '10', fifteen: '15', twenty: '20', thirty: '30', hundred: '100', forty: '40', fifty: '50', sixty: '60', seventy: '70', eighty: '80' };
const CHATTER = /\b(?:lol|lmao|haha|tbh|rn|btw|ugh|hmm+|umm?|oh|kinda|kind of|sorta|sort of|basically|actually|literally|honestly|frankly|imo|prob|i guess|i think|or whatever|or so|if that makes sense|would (?:ya|you)$)\b/gu;

export const plainWords = (text: string): string => text.toLowerCase().replace(/[’‘]/gu, "'").replace(/["“”()]|\p{Extended_Pictographic}/gu, ' ')
  .replace(/\blike,\s*/gu, 'like ').replace(/\bu\b/gu, 'you').replace(/\b(?:pls|plz)\b/gu, 'please').replace(/\bcolour/gu, 'color').replace(/\bgrey/gu, 'gray')
  .replace(new RegExp(`\\b(?:${Object.keys(FIGURES).join('|')})\\b(?=(?: \\w+)? ?(?:percent|%|degrees|or so|out of|steps? (?:toward|warmer|cooler)))`, 'gu'), word => FIGURES[word]!)
  .replace(/\b(way|really|very|much),? \1\b/gu, '$1').replace(/(?<=\b(?:maybe|about|around|by|like) )(?:ten|fifteen|twenty|thirty|forty|fifty)\b(?! (?:years?|people|times))/gu, word => FIGURES[word]!).replace(/ percent\b/gu, '%').replace(/\b(make (?:it|this|that|them|the \w+)) bit (?=\w+er\b)/gu, '$1 a bit ').replace(CHATTER, ' ').replace(/\s+/gu, ' ').replace(/\bmake (it|them|that) (bright|dark|warm)(?![a-z]| (?:red|orange|yellow|green|teal|blue|navy|purple|pink|brown|gray|beige|gold)\b)/gu, 'make $1 $2er').trim();

/** "I want it softer": a wish when no other is said, and otherwise the reason for one. */
const WANTS = /^(?:so )?i(?: want| need| would like|'d like) (it|them|that|him|her|(?:the|that) \w+) (?=(?:(?:a (?:bit|little|touch|tad)|much|way|more) )?(?:brighter|lighter|darker|warmer|cooler|sharper|softer|clearer|greener|bluer|bright|dark|warm)\b)/u;

const VERB = '(?:make|brighten|lighten|darken|dim|tone|bring|turn|pull|push|bump|crank|lift|raise|lower(?! (?:left|right|corner|half|part|edge|third|side)\\b)|drop|reduce|soften|blur|sharpen|warm|cool(?= (?:it|this|that|the|down|off)\\b)|knock|take|shift|give|dial|boost|fade|calm|get|wipe|clean|remove|erase|rotate|tilt|straighten|increase|decrease|light|open|go|add|put|fix|smooth|move|shrink|enlarge|resize|crop|replace|change|swap|hide|try|flip|mirror|undo|select|save|export|duplicate|auto|copy|paste|draw|write|zoom|invert|lose|boost|dull(?= (?:it|that|them|down)\\b)|deepen|kill|cut|restore|send|center|rename|dehaze|pixelate|posterize|scale|color(?= (?:it|this|the|that)\\b))';
/** The editor's own things have commands that read them. */
const EDITOR_WORDS = /\b(?:filter|layers?|brush(?:ing)?|mask|stencil|cut-?out|opaque|opacity|half strength|(?:this|that) piece|correction|selection|selected|(?:the|this|my) (?:active|current|chosen|marked|highlighted|outlined)|tool|slider that|preset|adjustment|tweak|curves?|histogram|highlights|noise|film grain|vignette|headline|logo|text|title|caption|sticker|stamp|badge|emblem|icon|watermark|sheet|format|file|document|canvas)\b/u;
/** Light and color words are in these too, but what is asked for is a look, a new thing or another place for one. */
const OTHER_JOB = new RegExp([
  '(?<!\\bback )\\binto\\b|\\bonto\\b', '\\band place\\b', '^(?:lift|pull|take)\\b.*\\boff the\\b', '\\bpop with\\b(?! (?:more|richer))', '\\bblur\\b.*\\b(?:faces|(?:license|number) plates?|names|badges?|address(?:es)?|numbers)\\b', '\\bpupils?\\b|\\bred\\b.*\\beyes?\\b', '\\b(?:retro|vintage|cinema(?:tic)?|movie|film|comic|cartoon|noir|duotone|monochrome|grayscale|nostalgic|pop art|postcard|palette|aesthetic|finish|toy|spotlight|drop shadow)\\b',
  '^give\\b(?!.*\\b(?:a (?:\\w+ )?(?:bit|little|touch|tad|hint|lot|boost|lift|pop)|some|more|less)\\b)',
  '^(?:put|add|change|replace|swap|write|draw|open|send|copy|center|scale|select|save|export|duplicate|paste|flip|mirror|hide|rename|zoom|convert|swap)\\b(?! (?:in |back )?(?:(?:just|maybe|like|the|its|some|more|a|an|little|tiny|bit|touch|tad|hint|dash|lot|good|deal|extra|of|bigger|nice|\\d+%?) )*(?:contrast|warmth|saturation|brightness|sharpness|clarity|colors?|light(?!s)|pop|punch|blur|blue|red|green|yellow|orange|shadows?|details?|darker|brighter|lighter|warmer|cooler)\\b(?! \\w+s\\b))',
  '^(?:drop|push|move|pull|lift|bring|place|shift|take)\\b.*\\b(?:to|toward|towards|against|down in|over to) (?:the |its )?(?:\\w+[- ]){0,2}(?:left|right|top|bottom|corner|edge|border|center|middle|rim|side|foot|front|back)\\b',
  '\\bfrom (?:\\w+ )?(?:gray|white|black|blue|red|green|yellow|orange|brown|pink) to\\b', '^turn\\b.*\\b(?:gray|white|black|blue|red|green|yellow|orange|brown|pink|purple|gold)$',
].join('|'), 'u');
/** What stands for a place must be a thing or a spot; words like these mean the sentence was cut in the wrong spot. */
const NO_PLACE = /\b(?:straight|squarely|smoothly|while|without|instead|keeping|using|turning|until|rather|i can|i want|to be|enough|distracts?|grabs?|hurts?|screams?|sits?|feels?|looks?|makes?|making|view|area i|tone|mood|look|wash|reflection from|all$)\b|^(?:the |my |its )?(?:boundary|contour|line|lines|curve)\b/u;
const LEAD = /^(?:(?:wait|sorry|(?:one|1) (?:more|last|other) thing|ok|okay|so|and|but|also|then|now|hey|well|please|maybe|perhaps|just|only|like|can|could|would|will|you|we|ya|kindly|try to|(?:would )?(?:it be possible|is it possible|be so kind as|be kind enough|be able|(?:is there )?a way)(?: for you)? to|i wonder (?:if|whether)|i was hoping|i'd love it if|do me a favou?r|i want you to|i'd like you to|i would like you to|i want to)[\s,]+)+/u;
const REQUEST = new RegExp(`^${VERB}\\b(?! (?:is|was)\\b)`, 'u');
/** "Leave the wall alone", "not the cloth under it", "the rest is fine": it says where, which the place says already. */
const GUARD = /^(?:and |but |or )?(?:not\b|nothing\b|no\b|without\b|leave\b|keep\b|don'?t\b|do not\b|(?:just |only )?(?:the |everything |everybody |anything )?(?:rest|else)\b)/u;
const GUARD_INSIDE = /\s+(?:without (?:touching|changing|affecting)|and not|but not|not) .*$/u;

/** What a wish leaves alone. `isBare`: only named, as in "keep the sky", which can also ask for something else. */
export interface Limit { readonly stays: string; readonly isBare: boolean }
const HELD_PART = String.raw`(?<stays>(?:(?:the|my|our|this|that|its|their|his|her) )?\p{L}[\p{L}'-]*(?: \p{L}[\p{L}'-]*){0,4}?)`;
const AS_IT_IS = '(?:(?:exactly |just )?(?:as|like|the way) (?:it|they) (?:is|are|was|were)|as is|alone|unchanged|untouched|intact|(?:the )?same|in colou?r|normal|natural|white|bright|dark)';
const LIMITS: readonly RegExp[] = [
  new RegExp(`^(?:not|except(?: for)?|excluding|apart from|(?:without|do not|don'?t) (?:chang|affect|touch|alter)(?:e|ing)?) (?:on |to |in )?${HELD_PART}$`, 'u'),
  new RegExp(`^(?:while )?(?:keep|leave|preserve|keeping|leaving|preserving) ${HELD_PART} ${AS_IT_IS}$`, 'u'),
  new RegExp(`^${HELD_PART} (?:(?:has|have|needs?) to|should|must) (?:stay|remain|be left) ${AS_IT_IS}$`, 'u'),
];
const BARE_LIMIT = new RegExp(`^(?:while )?(?:keep|leave|preserve|keeping|leaving|preserving|without) ${HELD_PART}$`, 'u');
/** The one reading of "not X", "except X", "keep X as it is", "X has to stay white", for every kind of wish. */
export function readLimit(words: string): Limit | null {
  const clause = words.replace(/^(?:(?:but|and|just) )+/u, '');
  for (const form of LIMITS) { const stays = form.exec(clause)?.groups?.stays; if (stays) return { stays, isBare: false }; }
  const stays = BARE_LIMIT.exec(clause)?.groups?.stays;
  return stays ? { stays, isBare: true } : null;
}
/** "But not crunchy", "nothing crazy", "don't overdo it": how far the wish may go, which is a little of it. */
const NOT_FAR = /^(?:but |and )?(?:not (?:too|a lot|much|over\w+|to the point|(?:\w+y|fake|harsh|orange|artificial)$)|nothing (?:too )?(?:crazy|wild|extreme|heavy|dramatic)|(?:do not|don'?t|without) (?:over\w+|(?:wash|blow)\w* it out|go(?:ing)? (?:crazy|overboard|too far)))\b/u;

/** Where a new thought starts in dictated words that carry no commas. */
const NEW_THOUGHT = new RegExp(`[.!?;]+\\s*|,\\s*|\\s+(?:but|(?<!\\b(?:not|looks?|is|are|was|were|feels?|gets?|it's|that's) )so(?! it'?s (?:a |more |really )?(?:bit |little )?[a-z]+(?:y|er)\\b)|because|cuz|cause|since|although|though)\\s+|\\s+(?=(?:can|could|would) (?:you|we) )|\\s+and\\s+(?=(?:also |then |maybe |please |just |can you |could you )*${VERB}\\b|leave\\b|keep\\b|you\\b|i\\b|its?\\b)|(?<!\\b(?:make|makes|making|let|how|of|in|on|at|under|behind|near|by|around|over|above|below|beside|to|from|with))\\s+(?=(?:his|her|its|their|it's|it|they|he|she|i) (?:[a-z]+ ){0,2}(?:is|are|looks?|can't|cant|cannot)\\b)`, 'u');

/** What is wrong, and so which way it has to go. */
const COMPLAINTS: readonly (readonly [RegExp, Quality, boolean])[] = [
  [/\b(?:too|so|looks?|looking|very|all) (?:gray and cold|cold|blue)\b/u, 'warmth', true],
  [/\btoo (?:orange|yellow|warm|hot|orangey|yellowish)\b|\bso (?:orange|yellow)\b/u, 'warmth', false],
  [/\blooks? (?:orange|yellow)\b/u, 'warmth', false],
  [/\btoo green\b/u, 'saturation', false],
  [/\b(?:blurry|fuzzy|out of focus)\b/u, 'sharp', true],
  [/\btoo (?:bright|white|light|shiny|harsh)\b|\blooks? (?:a (?:bit|little) |so |really )?harsh\b|\bblow(?:n|ing) out\b|\bblasting\b|\bglar(?:e|ing)\b|\bburning\b/u, 'light', false],
  [/\b(?:too|so|really|very|pretty|kinda) (?:dark|black|dim)\b|\blooks? (?:dark|dim|black)\b|\b(?:almost|nearly|basically|pitch) black\b|\blost in\b|\bin (?:\w+ ){0,2}(?:shade|shadow)\b/u, 'light', true],
];
const DOWN = /\b(?:down|off|soften|less|lower|drop|reduce|decrease|dial|knock|calm|fade|out)\b|\bback(?= way| a| down| by|$)/u;
const UP = /\b(?:up|more|raise|increase|boost|crank|push|bump|lift|stronger|higher)\b/u;

const wordsFor = (one: string): RegExp => new RegExp(`\\b(?:${one})\\b`, 'u');
/** Named qualities, the surest first. Each says which way it goes by itself; null reads "up" and "down" around it. */
const QUALITIES: readonly (readonly [RegExp, Quality, boolean | null])[] = [
  [/\bwarm colors?\b/u, 'warmth', null],
  [/\b(?:take|get|pull|cut|drain|tone)\b.*\b(?:brown|orange|yellow|amber)(?: (?:tint|cast|tone))?\b.*\b(?:out|off|down|back)\b|\b(?:take|get) (?:out|off) .*\b(?:brown|orange|yellow)\b|\bless brown\b|\b(?:brown|orange|yellow)\b.*\b(?:weaker|less strong)\b/u, 'warmth', false],
  [/\b(?:take|get|pull|cut|drain|tone)\b.*\bblues?(?: (?:tint|cast|tone))?\b.*\b(?:out|off|down)\b|\b(?:take|get) (?:out|off) .*\bblue\b/u, 'warmth', true],
  [/\b(?:turn|push|bump|crank|bring|boost)\b.*\bgreens?\b.*\bup\b/u, 'green', true],
  [/\b(?:turn|push|bump|crank|bring|boost)\b.*\breds?\b.*\bup\b/u, 'red', true],
  [/\b(?:cut|take|pull|tone|bring|dial|reduce|soften|kill|knock)\b.*\bglare\b/u, 'light', false],
  [wordsFor('contrast'), 'contrast', null],
  [/\bdeepen\b.*\bshadows\b/u, 'shadows', false],
  [/\b(?:lift|raise|bump|bring|open|pull)\b.*\bshadows\b|\bshadow detail\b|\bshadows\b.*\bup\b/u, 'shadows', true],
  [wordsFor('saturation|saturated|saturate|colorful|vivid|(?:the|more|less|some) colors? (?:on .+ )?(?:up|down|out|back)|more colou?r|less color|color(?:\'s)? (?:strength|intensity)|colors? (?:\\w+ )?(?:richer|livelier)|(?:richer|livelier) colors?|color off'), 'saturation', null],
  [wordsFor('less (?:blurry|fuzzy|soft)|(?:make|get|be|look)\\b.* (?:sharp|crisp|clear)|sharper|sharpen|crisper|clearer'), 'sharp', true],
  [wordsFor('sharpness|details?(?= up)|(?:up|raise|boost) the details?'), 'sharp', null],
  [wordsFor('(?:less|not so|reduce the|pull the|take the|knock the|drop the|get the) (?:orange|yellow|warm|warmth|orangey)|cooler|colder|cool'), 'warmth', false],
  [wordsFor('toward gray|grayer|(?:more|bit) gray|less colorful'), 'saturation', false],
  [wordsFor('richer|more punch|(?:more )?punchy|punchier|(?:bump|turn|push|crank|boost|pump) (?:up )?.*colors?|colors? of .* up'), 'saturation', null],
  [wordsFor('warmer|warmth|warm|toward orange|yellows? up|(?:more|bit) (?:yellow|orange|golden)'), 'warmth', null],
  [wordsFor('greener|lusher|(?:more|normal|nicer|deeper) green|greens? (?:up|stronger|more strong|deeper)'), 'green', true],
  [wordsFor('bluer|(?:more|add some|add|deeper) blue|blues? (?:up|a lot|stronger|more strong|deeper|come back|back)'), 'blue', true],
  [wordsFor('redder|(?:more|deeper) red|reds? (?:up|stronger|more strong|deeper|.* stronger)'), 'red', true],
  [/\bblur(?:ry|red|rier)?\b|\bout of focus\b|\bsoften (?:the |this |my )?(?:whole|entire|photo|picture|image|edges?)\b/u, 'blur', true],
  [wordsFor('pop|pops|stand out|stands out'), 'pop', true],
  [wordsFor('(?:less|not (?:so|as|that)|half as) (?:dark|black|dim)|brighten|brighter|lighten|lighter|paler|whiter|more (?:light|bright|visible)|(?:show|shows|showing|visible|easier to see|show up)(?: up)?(?: (?:a (?:little |tiny )?bit|a little|some))? more|easier to see'), 'light', true],
  [wordsFor('brightness'), 'light', null],
  [wordsFor('darken|darker|deepen|dimmer|dim|half as bright|(?:less|not so|not as) (?:\\w+ly )?(?:bright|light|white|strong|harsh|glaring|shiny|blinding|blown out|washed out)|calmer|duller|dull (?:(?:it|that|them) )?down'), 'light', false],
  [wordsFor('as bright'), 'light', true],
];

const SPEAKS_OF_LIGHT = /\blights?\b|\bdark|\bbright|\bshad(?:e|ow)|\bglar|\bglow|\bshin(?:e|y|ing)|\bblind|\bvisible\b|\b(?:white|whiter|black|pale|dim|muddy|murky|dull|gloom\w*|loud|harsh|strong|intense|washed|washing|blown|fades?|lost in|blasting|orange|green|yellow)\b|\bcan(?:'t|not| barely| hardly| not) (?:really |even )?(?:see|make out)\b|\b(?:barely|hardly) (?:see|make)/u;
/** `isPlain`: it only says up or down, so it may go on from the wish before it. */
function changeOf(part: string, complaints: string): (Change & Readonly<{ isPlain?: true }>) | null {
  // Shadows that are dropped or softened get lighter, and so does one that is lifted.
  if (/\b(?:drop|soften|reduce|tone|lighten|brighten)\b.*\bshadows?\b|\b(?:lift|raise|open)\b.*\bshadow\b|\b(?:cut|reduce|take|get|drop|dial)\b.*\b(?:darkness|gloom)\b|\b(?:take|bring|tone) down\b.*\bshadow\b/u.test(part)) return { quality: 'light', up: true };
  const named = QUALITIES.find(([pattern]) => pattern.test(part));
  if (named) return { quality: named[1], up: named[2] ?? !(DOWN.test(part) && !/\bback (?:up|in)\b|\bcolors? back\b|\bback some\b|\b(?:some|more)\b.*\bback\b/u.test(part)) };
  const wrong = COMPLAINTS.find(([pattern]) => pattern.test(complaints));
  // "Fix just that spot", said of one that is blown out; a thing that is only too loud has a tool of its own.
  if (/^(?:fix|bring back|get back|recover)\b/u.test(part) && !/\b(?:colors?|sharp\w*)\b/u.test(part)) return wrong && (wrong[1] === 'light' || wrong[1] === 'warmth') ? { quality: wrong[1], up: wrong[2] } : null;
  if (!wrong && (/^calm\b/u.test(part) || /\bsoften\b/u.test(part) && !/\b(?:light|lights|lamps?|glare|shine|reflections?|sun|sunlight|highlights?|glow|bright\w*|white|it|that|this|them)\b/u.test(part))) return null;
  if (/\b(?:inch(?:es)?|cm|mm|px|pixels?|closer|degrees?|bigger|smaller|size)\b/u.test(part)) return null;
  // "Tone it down", "bring him up": what goes up or down is what was wrong, and otherwise the light.
  if (/\b(?:tone|knock|dial|bring|turn|pull|take|bump|drop|push|lower|calm|dim|soften)\b/u.test(part) && (DOWN.test(part.replace(/\b(?:out|off)\b/gu, '')) || /\bsoften\b/u.test(part))) {
    return wrong && !(wrong[1] === 'light' && wrong[2]) ? { quality: wrong[1], up: wrong[2], isPlain: true } : { quality: 'light', up: false, isPlain: true };
  }
  // "Pull her dress up", "lift his chin" move something; up is brighter where dark or light is spoken of.
  const isOfLight = !!wrong || SPEAKS_OF_LIGHT.test(`${part} ${complaints}`) || /^(?:it|that|this|crank|turn|push|bump|go)\b|\b(?:it|that|this|those|them)\b/u.test(part) && !/\b(?:him|her|his)\b/u.test(part);
  if (isOfLight && /\b(?:lift|bring|bump|turn|light|crank|pull|push|boost)\b/u.test(part) && (/^(?:lift|boost|crank)\b/u.test(part) || UP.test(part))) return wrong && wrong[1] === 'warmth' ? { quality: 'warmth', up: wrong[2], isPlain: true } : { quality: 'light', up: true, isPlain: true };
  return null;
}

const SMALL_STEP = '(?:(?:ever so )?(?:slightly|gently)|(?:a |the |just )(?:(?:tiny|little|wee|small|slight|lightest|teeny) )*(?:bit|little|touch|tad|hair|smidge|smidgen|notch|nudge|shade|hint|whisper|brush)(?! (?:of (?!light|it\\b)|or two|thing|girl|boy|kid|one|bits?\\b|[a-z]+ (?:corner|part|side|of|on|in|at)))|(?:tiny|little) bit(?! of)|barely)';
const SMALL = new RegExp(`\\b${SMALL_STEP}\\b`, 'u');
const LARGE = /\b(?:a (?:whole )?lot|a bunch|way(?! (?:too|down|up|back))|much (?=more|less|\w+er\b)|a good (?:amount|chunk|bit)|to the max|really really|(?:two|three|four) times|as far as it|a (?:good|great) deal|a ton|crank|nearly (?:black|white|gone)|almost (?:\w+ )?(?:black|dark|gone|glowing)|really (?:push|blurry|dark|bright|strong)|very strong)\b/u;
const SPARING = /\bnot (?:too much|a lot|much|by much)\b/gu;
/** A complaint says how wrong it is, not how much to change: "way too bright", "a bit dark". */
const HOW_WRONG = /\b(?:way |much |far |a (?:bit|little) |a few shades )?too \w+/gu;

const hasAmount = ({ size, percent, stops }: Amount): boolean => (size ?? percent ?? stops) !== undefined;
/** "A little, like 10 percent": a figure says it better than a word, and the first word better than the next. */
const joined = (first: Amount, next: Amount): Amount => (next.percent !== undefined || next.stops !== undefined || !hasAmount(first) || first.size === 'large' && next.size === 'small' ? next : first);

const SHARES: Readonly<Record<string, number>> = { half: 50, halfway: 50, 'a third': 33, 'one third': 33, 'a quarter': 25, 'one quarter': 25, 'two thirds': 67, 'three quarters': 75, 'three-quarters': 75, 'a tenth': 10, 'a fifth': 20 };
const ONE_SHARE = `(${Object.keys(SHARES).sort((a, b) => b.length - a.length).join('|')})`;
const SHARE = new RegExp(`(?:^|\\b(?:by|about|around|down|up|like|maybe|perhaps|roughly|back|it|say|almost) )${ONE_SHARE}\\b|\\b((?:a|one) (?:third|quarter))(?= (?:less|more|[a-z]+er)\\b)|\\b(half)(?= as )`, 'u');
/** "To a third of what it is now", "half of how it was": what is left of it. */
const LEFT = new RegExp(`\\bto (?:(?:about|maybe|like|around|roughly) )*${ONE_SHARE}\\b|\\b${ONE_SHARE} of (?:what|how) (?:it|he|she|they)\\b`, 'u');

export function amountOf(words: string): Amount {
  const text = words.replace(HOW_WRONG, ' ');
  const stops = /\b(?:(\d+(?:\.\d+)?)|(?:a )?(quarter|half|third)(?: of a)?) stops?\b/u.exec(text);
  if (stops) return { stops: stops[1] ? Number(stops[1]) : { quarter: 0.25, half: 0.5, third: 0.33 }[stops[2]!]! };
  if (/\b(?:two|three|four|five|six|a few|a couple(?: of)?)(?: or \w+)? (?:notches|steps|clicks|ticks)\b|\ba (?:notch|step|click) or two\b/u.test(text)) return { size: 'small' };
  const figure = /(\d+(?:\.\d+)?) ?%|\b(\d+) out of (?:100|a hundred)\b|\b(?:by|around|about|maybe|like|plus)(?: (?:like|about|around|maybe))* (\d+)\b(?! ?(?:px|pixels?|degrees?|°|cm|mm|inch|k|kelvin|of|times))/u.exec(text);
  if (figure) return { percent: Number(figure[1] ?? figure[2] ?? figure[3]) };
  if (/\b(?:double|twice|two times)\b/u.test(text)) return { percent: 100 };
  const kept = LEFT.exec(text), left = kept?.[1] ?? kept?.[2];
  if (left) return { percent: 100 - SHARES[left]! };
  const shares = SHARE.exec(text), share = shares?.[1] ?? shares?.[2] ?? shares?.[3];
  if (share) return { percent: SHARES[share]! };
  if (/\bhalf again\b/u.test(text)) return { percent: 50 };
  const small = text.search(SMALL), large = text.replace(SPARING, ' ').search(LARGE);
  if (large >= 0 && (small < 0 || large < small)) return { size: 'large' };
  return small >= 0 || SPARING.test(text) ? { size: 'small' } : {};
}

const ADJECTIVES: Readonly<Record<Quality, readonly [up: string, down: string]>> = {
  light: ['brighter', 'darker'], warmth: ['warmer', 'cooler'], saturation: ['more saturated', 'less saturated'], contrast: ['more contrast', 'less contrast'], shadows: ['lifted shadows', 'deeper shadows'],
  sharp: ['sharper', 'softer'], blur: ['blur', 'sharper'], pop: ['more pop', 'less pop'], green: ['more green', 'less green'], blue: ['more blue', 'less blue'], red: ['more red', 'less red'], yellow: ['more yellow', 'less yellow'],
};
const IN_FIGURES: Partial<Readonly<Record<Quality, string>>> = { light: 'brightness', warmth: 'temperature', saturation: 'saturation', contrast: 'contrast', shadows: 'shadows', sharp: 'sharpness' };
/** Over the whole photo these name a range of colors. */
const RANGES: Partial<Readonly<Record<Quality, string>>> = { green: 'greens', blue: 'blues', red: 'reds', yellow: 'yellows' };

function sayChange({ quality, up }: Change, { size, percent, stops }: Amount, isWhole: boolean): string {
  const sign = up ? '+' : '-', figured = IN_FIGURES[quality];
  if (stops && (quality === 'light' || quality === 'shadows')) return `exposure ${sign}${stops} stops`;
  if (percent && figured && (up || quality !== 'sharp')) return percent === 100 && quality === 'light' ? `exposure ${sign}1 stops` : `${figured} ${sign}${percent}%`;
  // "Less saturated" and "less contrast" alone steer a draft by a hair; as a first wish they have to show.
  if (!up && !isWhole && (quality === 'saturation' || quality === 'contrast')) return `${figured} -${size === 'small' ? 10 : size === 'large' ? 40 : 20}%`;
  if (percent && RANGES[quality]) return `saturation ${sign}${percent}%`;
  const range = isWhole ? RANGES[quality] : undefined;
  if (range) return `${size === 'small' ? 'a little ' : ''}${up ? 'richer' : 'less'} ${range}`;
  // Red is a range of colors, which has no larger step.
  return `${size === 'small' ? 'a little ' : size === 'large' && quality !== 'red' ? 'much ' : ''}${ADJECTIVES[quality][up ? 0 : 1]}`;
}

const DETERMINER = "(?:the|that|this|those|these|his|her|its|their|my|our|him|them|it|everything|[a-z]+'s)";
const WHOLE = /^(?:the |my )?(?:whole|entire) house$|^(?:(?:the|this|that|my|our) )?(?:(?:whole|entire|overall) )?(?:room|space|photo|picture|pic|image|photograph|poster|shot|thing(?:'s)?|scene|page|paper|slide|scan|document|writing|handwriting|pencil|lot|colors?|light|lighting)$|^(?:everything|it all|all of it)$/u;
const POINTS_BACK = /^(?:it|that|this|them|those|these|him|her|there|that first|(?:(?:just |only )?(?:that|this|those|these|the)) (?:(?:one|little|whole|same|dark|bright) )*(?:one|spots?|corner|part|area|bits?|patch|strip|edge|light|leg|side|place|glow))$/u;
/** Where the thing ends and what is to happen with it begins. */
const NP_END = new RegExp(`\\s+(?:${SMALL_STEP}|(?:by )?(?:a|one) (?:third|quarter|half)|look(?:s|ing)?|more|less|much|way|really|almost|nearly|bright(?:er)|lighter|darker|warmer|cooler|sharper|softer|clearer|crisper|livelier|richer|punchier|blurry|paler|greener|bluer|pop|stand out|dimmer|(?:twice|half) as|toward|see-through|go away|showing|out(?! (?:there|of|in|at))|off|up(?! (?:in|at|by|near|on))|down(?! (?:at|in|on|under|near|by the))|back(?! (?:row|wall|side|of|leg|part|door|garden|yard))|by (?:about|around|roughly|like|maybe|\\d|half|a )|about|around(?= (?:a |\\d))|like|maybe|roughly|until|so|where|which|who|that|and|than|please|only|just|itself|as|enough|to be|a (?:normal|lot|good|whole|third|quarter|few|couple)|\\d)(?:\\s.*)?$|\\s+(?:is|are)\\s.*$`, 'u');
const PLACED = /\b(?:on|in|at|near|by|under|behind|over|around|along|across|above|below|beside|next to|toward|towards|between)\s+(?:the|that|this|his|her|its|their|my|both)\b/u;
const SPOT_OF_ITS_OWN = /\b(?:only |just )?(?:where|near|under|behind|on|in|at|around|along|by|over|above|below) (?:the |his |her |its |their |my )?[^,]*$/u;

function tidyPlace(words: string): string | null {
  const place = words.replace(/\b(?:just|only|like|maybe|please|itself|there|here)\b/gu, ' ').replace(/\s+/gu, ' ').trim().replace(/ (?:too|also|as well)$/u, '').replace(/\s+(?:on|in|at|near|by|under|behind|over|of|the|a|and|or|to|with|from|for)$/u, '').trim();
  const kept = place.replace(/ (?:with|and|where|which|so|because) .*$/u, '').split(' ').slice(0, 12).join(' ').replace(/\s+(?:on|in|at|near|by|under|behind|over|of|the|a|and|to|next)+$/u, '');
  return kept.length > 1 ? kept : null;
}

/** "Lower left corner, the rocks by the lake, could you ...": a thing or a place named before the wish, with nothing said of it. */
function frontedPlace(part: string): string | null {
  const said = part.replace(LEAD, '').replace(/^(?:look at|see) (?=the |that |his |her |my )/u, '').replace(/^(?:up |down |over |right )?(?:in|at|on|near|by|under) (?=the |that |his |her |my |this )/u, '');
  if (/^where (?:the|his|her|its|my|their) /u.test(said)) return said;
  const name = said.replace(/ (?:where|that|which|who|that's|who's) .*$/u, '');
  if (/\b(?:is|are|was|were|looks?|seems?|has|have|had|needs?|isn't|aren't|i|i'm|we|you|it's|that's|makes?)\b|'s (?:way|too|so|really|very|a|kind|not|all|just|pretty|gone|dark|bright|pale|dull)\b/u.test(name)) return null;
  if (!/^(?:the|that|this|those|these|his|her|its|their|my|our|up top|(?:very |far )?(?:top|bottom|left|right|upper|lower|middle)|[a-z]+ (?:in|at|on|by|near|under|behind) the)\b/u.test(name)
    || /^(?:this|that|these|those)$|^(?:the|this|that) (?:way|time|thing|last|first|next|same|rest|other|end|photo|picture|image|whole)\b/u.test(name)) return null;
  return tidyPlace(name);
}
/** Of two places named one after the other the thing says more than the side it is on; "the far edge of it" is the first one's edge. */
function nearer(first: string | null, next: string): string {
  if (!first) return next;
  if (/^(?:the |its |just the )?(?:very )?(?:ends?|tips?|roots|top part|bottom part|edges?)$/u.test(next)) return `${next} of ${first}`;
  return / of it$/u.test(next) ? next.replace(/it$/u, first) : /^(?:the |that |this |his |her |my )?(?:very |far )?(?:up top|top|bottom|left|right|upper|lower)\b/u.test(first) ? next : first;
}

/** "Sofa could use a bit more pop" */
const COULD_USE = /^(the |his |her |my |its |their )?([a-z]+(?: [a-z]+)?) (?:could use|could do with|needs?) (?=(?:a (?:bit|little|touch) |some )?(?:more|less) )/u;
/** "Can those look a touch darker", "can that be made less bright": asked of the thing itself. */
const asWish = (wish: string, part: string): string => (COULD_USE.test(wish) ? wish.replace(COULD_USE, (_, the: string | undefined, thing: string) => `give ${the ?? 'the '}${thing} `) : /^(?:\w+ )?(?:can|could|would|may)\b/u.test(part)
  ? wish.replace(/^((?:it|that|this|those|these|them|they|(?:the|that|his|her|my|its) [a-z' ]{2,40}?)) (?:be made|be|look|get|go|come out) (?=(?:(?:an?|just|much|way|slightly|not) (?:\w+ ){0,3})?(?:less|more|so|as|\w+er)\b)/u, 'make $1 ') : wish);

/** "Brighten the face, left side only", "make the faces brighter, the left one is too dark": the place comes after the wish. */
const SAID_AFTER = /^(?:(?:but|just|only) )*(?:(?:on|in|at) )?(?:the |her |his |its )?((?:very |far )?(?:left|right|top|bottom|upper|lower|middle)(?: (?:left|right))?)(?: hand)?(?: (side|half|part|corner|edge|third|one))?(?: (?:only|please|(?:is|looks?) (?:way )?too \w+))*$/u;
function narrowed(place: string | null, part: string): string | null {
  const [, side, piece] = SAID_AFTER.exec(part) ?? [];
  if (!side) return place;
  if (place && piece === 'one') return `the ${side} ${place.replace(/^(?:the|my|our|her|his|their) /u, '')}`;
  return `the ${side} ${piece === 'one' ? 'side' : piece ?? 'side'}${place ? ` of ${place}` : ''}`;
}

/** The thing a remark is about: "the snow on the left side is way too white". */
function subjectOf(part: string): string | null {
  const said = part.replace(LEAD, '').replace(/^there(?:'s| is| are|s) (?:an?|this|some) (?=\w)/u, 'the ').replace(/^(?!(?:it|that|this|what|everything|top|bottom|left|right|up|down|over) )(?=[a-z]+ (?:on|in|at|by|near) the (?:\w+ ){1,2}(?:is|are|looks?) )/u, 'the ');
  if (/^the (?:[a-z-]+ ){1,3}(?:on|in|at|by|under|near|around|along|across|over) (?:the|his|her|my|its|their) /u.test(said) && said !== part.replace(LEAD, '')) return tidyPlace(said);
  if (/^(?:it|that|this|they|there|he|she|what|here|i|we|you)(?:'s| (?:is|was|are|looks?))\b|^(?:i|you|we) /u.test(said)) return null;
  const found = new RegExp(`^(${DETERMINER} .+?|(?:up|down|over)? ?(?:in |at |by |on |near )?(?:the )?(?:very |far )?(?:top|bottom|left|right|upper|lower|middle|corner).*?)(?:(?:'s(?= (?:way|too|so|really|very|a|kind|not|sitting|coming|looking|gone|blown|all|just|pretty|basically|dark|bright|blurry|pale|gray|dull|blue|yellow|orange|washed|lost|hard)\\b)|\\s+(?:is|are|looks?|seems?|feels?|gets?|has|was|were|goes|comes))\\s+(.*))?$`, 'u').exec(said);
  // "The lamp makes everybody look yellow": the lamp is not what looks wrong.
  if (/\b(?:makes?|made|making|turns?|turned)\b/u.test(found?.[1] ?? '')) return null;
  const name = found?.[1]?.replace(/\s+where\s.*$/u, '');
  if (!name || POINTS_BACK.test(name)) return null;
  const spot = /\b(?:on|in|at) the (?:\w+ )?(?:left|right|top|bottom|upper|lower|middle)(?: (?:side|corner|edge|half|part))?\b/u.exec(found?.[2] ?? '')?.[0];
  // "The picture is way too dark on the left side": that side is the place.
  if (WHOLE.test(name)) return spot ? tidyPlace(spot.replace(/^\w+ /u, '')) : null;
  return tidyPlace(spot ? `${name} ${spot}` : name);
}

/** "The whole thing's sharpness", "the van's color": the thing is before it. */
const OF_IT = /(?<=[a-z])'s (?:own )?(?:sharpness|brightness|contrast|saturation|warmth|colors?|color strength|light)$/u;
/** The thing a wish is about, by its own words; `*` for the whole photo, `''` when none is named and null when it only points back. */
function objectOf(part: string): string | null {
  const cut = part.replace(GUARD_INSIDE, '').replace(/\b(?:just|only)\b/gu, ' ').replace(/\s+/gu, ' ');
  const after = cut.replace(new RegExp(`^${VERB}(?: up(?! (?:in|at|by|near|top))| down(?! (?:in|at|by|near))| back| off)?\\s*`, 'u'), '').replace(/^(it|that|this|them) off\b/u, '$1');
  const start = new RegExp(`(?:^|\\s)(${DETERMINER}(?:\\s.*)?)$`, 'u').exec(after)?.[1];
  const first = new RegExp(`\\b${DETERMINER}\\b.*$`, 'u').exec(after)?.[0] ?? start ?? '';
  let name = first.replace(NP_END, '').replace(OF_IT, '').trim();
  // "The brightness on grandpa's face": the thing stands behind the quality.
  const quality = /^(?:the |some of the |some )?(?:brightness|contrast|saturation|warmth|sharpness|shadows?|color|colors|light|glow|glare|darkness|shadow detail|blues?|oranges?|yellows?|reds?|greens?|(?:blue|orange|yellow|green|red|brown) (?:tint|cast|tone|tinge))(?=$| (?:on|of|in|at|from|around|for)\b)/u.exec(name)?.[0];
  if (quality !== undefined && !/^(?:the )?(?:glow|glare|shadow)\b/u.test(name) || !name) {
    const behind = /\b(?:on|of|in|at|under|from|around|for)\s+((?:the|that|this|those|these|his|her|its|their|my|both|[a-z]+'s)\b.*)$/u.exec(after.slice(Math.max(0, after.indexOf(name) + (quality?.length ?? 0))))?.[1]?.replace(NP_END, '').trim();
    name = behind ?? '';
  }
  if (name && POINTS_BACK.test(name)) {
    const own = SPOT_OF_ITS_OWN.exec(cut.slice(cut.indexOf(name) + name.length))?.[0];
    return own && !/\b(?:photo|picture|image)\b/u.test(own) && (PLACED.test(own) || /^where /u.test(own.trim())) ? `~${own.trim()}` : null;
  }
  if (!name) return /\bwhere .*$/u.exec(cut)?.[0].replace(/^/u, '~') ?? '';
  return WHOLE.test(name) ? '*' : tidyPlace(name) ?? '';
}

const SHINE = /\b(?:shin(?:y|e|ing)|sweaty|greasy)\b/u, SKIN = /\b(?:face|forehead|cheeks?|nose|skin|chin)\b/u;
/** Small things that are wiped off; "get rid of it" alone would mean the layer. */
const SPECKS = '(?:dust|spots?|blobs?|marks?|smears?|fingerprints?|creases?|scuffs?|blotch(?:es)?|pimples?|blemish(?:es)?|specks?|crumbs?|scratch(?:es)?|stains?|smudges?|dirt|lint|crumb)';
const TAKES_AWAY = new RegExp(`\\b(?:get rid of|cut|thin|fewer|half as many|less|wipe|clean|remove|erase|fade|take (?:off|out|down)|take (?:the|that|this|it)\\b.* (?:off|out|down)|even out|go away|gone|away)\\b`, 'u');

/**
 * "But not the background", "undo the warmth and make it brighter", "go back to the first one", "the bag is the product", "brighter
 * on the right and warmer overall": what stays as it is, which step goes, what the thing is or where each step belongs is half
 * of the wish. Ask's own readers hear both; here one half would be lost and the other done to everything.
 */
const FOR_OWN_READERS = new RegExp([
  String.raw`\b(?:but|and|just) (?:not|keep|leave) (?:the|her|his|my|their|your|its) [a-z]`, String.raw`\b(?:except|including)\b|\bwithout (?:touching|changing)\b`,
  String.raw`\bundo (?:the |my )?(?!(?:the|my|it|this|that|these|those|them|last|whole|edits?|changes?|steps?|things?|everything|all|what|whatever|please|now|again|and|or|so|but|because|cause|since|for|i|you|just|only)\b)[a-z]`,
  String.raw`\bundo (?:it|this|that) and the [a-z]`, String.raw`\bgo back to the (?:first|original|start|beginning)\b`,
  String.raw`\b(?:is|are) the (?:product|subject)\b`, String.raw`\b(?:cent(?:er|re)|tidy|match|balance|grade)\b`, String.raw`\b(?:background|noise|white),? (?:and )?make it\b`, String.raw`\band [^,.;]*\boverall\b`,
].join('|'), 'u');
export const isForOwnReaders = (message: string): boolean => FOR_OWN_READERS.test(plainWords(message));

/**
 * The wishes of a message, plainly. `goesOn`: something was done just before, so "it" is that and not a thing in the photo.
 */
export function readPlainWish(message: string, goesOn = false): readonly PlainJob[] | null {
  // A color by its code is a color to paint with, not a step of light.
  if (message.length > 600 || isForOwnReaders(message) || /#[0-9a-f]{3,8}\b/iu.test(message) || /^\s*(?:what(?! if)|how(?! about)|why|which)\b/iu.test(message)) return null;
  const parts = plainWords(message).split(NEW_THOUGHT).map(part => part?.trim().replace(/^(?:like|maybe|and|or)\s+/u, '')).filter((part): part is string => !!part);
  const found = new RegExp(`\\b${SPECKS}\\b`, 'u').exec(message.toLowerCase())?.[0];
  // "The glare on the road, tone that spot down": the spot is where, and not what goes away.
  const speck = found && /^spots?$/u.test(found) && COMPLAINTS.some(([pattern]) => pattern.test(parts.join(', '))) || /\b(?:just|only) (?:that|this) (?:\w+ )?spot\b/u.test(message.toLowerCase()) ? undefined : found;
  if (!goesOn && /\bblack and white\b/u.test(parts.join(' ')) && /\bcolors? back\b|\bback (?:to|in) (?:the )?color\b/u.test(parts.join(' '))) return [{ say: 'undo that', place: null }];
  const jobs: { change: Change; place: string | null; amount: Amount; /** A wish of another kind, in the words its command knows. */ say?: string }[] = [];
  const remarks: string[] = [], stays: string[] = [];
  let about: string | null = null, fronted: string | null = null, points = false;
  for (const [index, spoken] of parts.entries()) {
    const wants = WANTS.exec(spoken);
    if (wants && (jobs.length > 0 || parts.some((other, at) => at !== index && REQUEST.test(other.replace(LEAD, ''))))) continue;
    const part = wants ? spoken.replace(WANTS, 'make $1 ') : spoken.replace(/^i(?: want| need|'d like) (it|them|that|him|her) lifted\b/u, 'lift $1').replace(/^i(?: want| need| would like|'d like) (?=(?:(?:a (?:third|quarter|half|bit|little|lot)|half|much|some|\d+%) )?(?:less|more) (?:colors?|contrast|light|warmth)\b)/u, 'make it ');
    const before = jobs.at(-1), wish = asWish(part.replace(LEAD, ''), part).replace(/^(?:it|that|this) be (?=an? |much |more |less |\w+er\b)/u, 'make it ');
    const limit = readLimit(part);
    if (GUARD.test(part) || limit) {
      if (before && NOT_FAR.test(part)) before.amount = joined(before.amount, { size: 'small' });
      else if (limit && /^(?:the|my|our|his|her|their|its) (?!(?:rest|others?|whole|photo|picture|image|colou?rs?|light|look|style|mood|shape|size|proportions)\b)/u.test(limit.stays)) stays.push(limit.stays);
      continue;
    }
    if (IDIOM.test(wish) || before && isRetold(wish)) continue;
    if (speck && REQUEST.test(wish) && TAKES_AWAY.test(wish) && (wish.includes(speck) || /\b(?:it|that|this|them|those|these|one)\b/u.test(wish))) {
      if (!before?.say) jobs.push({ change: { quality: 'light', up: true }, place: null, amount: {}, say: `remove the ${speck}` });
      continue;
    }
    const amount = amountOf(wish);
    const cut = /^(?:crop|cut|trim|take)\b.*?\b(third|quarter|half)\b.*?\b(left|right|top|bottom)\b|^(?:crop|cut|trim|take)\b.*?\b(left|right|top|bottom) (third|quarter|half)\b/u.exec(wish);
    if (cut && /\b(?:crop|off|out|trim)\b/u.test(wish)) { jobs.push({ change: { quality: 'light', up: true }, place: null, amount: {}, say: `crop off the ${cut[2] ?? cut[3]} ${cut[1] ?? cut[4]}` }); continue; }
    if (/^(?:lose|reduce|less|take|cut|remove|get rid)\b.*\b(?:haze|fog)\b/u.test(wish)) { jobs.push({ change: { quality: 'light', up: true }, place: null, amount: {}, say: `reduce the haze${amount.size === 'small' ? ' a little' : ''}` }); continue; }
    if (SHINE.test(`${wish} ${remarks.join(' ')}`) && SKIN.test(`${wish} ${remarks.join(' ')}`) && /\b(?:shin\w+|soften|tone|down|less|off)\b/u.test(wish)) { jobs.push({ change: { quality: 'light', up: true }, place: null, amount: {}, say: 'take the shine off the face' }); continue; }
    const leans = /^(?:rotate|turn|tilt)\b.*\b(left|right)\b/u.exec(wish)?.[1], by = /\b(\d+(?:\.\d+)?)(?: or \w+)? ?(?:degrees?|°)/u.exec(parts.join(' '))?.[1];
    if (leans && by && !EDITOR_WORDS.test(wish)) { jobs.push({ change: { quality: 'light', up: true }, place: null, amount: {}, say: `rotate ${by} degrees to the ${leans}` }); continue; }
    const turn = /^(?:rotate|turn|tilt|straighten)\b.*?(\d+(?:\.\d+)?) ?(?:degrees?|°)(?:.*?\b(left|right|clockwise|counterclockwise)\b)?/u.exec(wish);
    if (turn && !EDITOR_WORDS.test(wish)) { jobs.push({ change: { quality: 'light', up: true }, place: null, amount: {}, say: `rotate ${turn[1]} degrees${turn[2] ? ` to the ${turn[2]}` : ''}` }); continue; }
    const grown = /^(?:make|enlarge|shrink) ((?:the|my) (?:headline|logo|title|text)(?: text)?)\b.*\b(bigger|larger|smaller)\b/u.exec(wish);
    if (grown && parts.length > 1) { jobs.push({ change: { quality: 'light', up: true }, place: null, amount: { percent: 100 }, say: `make ${grown[1]!.replace(' text', '')} ${grown[2]}` }); continue; }
    if (!REQUEST.test(BARE.test(wish) ? `make it ${wish}` : wish)) {
      if (before && !before.say && SAID_AFTER.test(part)) { before.place = narrowed(before.place, part); continue; }
      // "Like just a tiny bit" after a wish says how much; anything else says what is wrong, or names the thing.
      if (before && !/\b(?:is|are|looks?|i|want|enough)\b/u.test(part.replace(/^i'd say\b/u, ''))) before.amount = joined(before.amount, amount);
      else if (!before) {
        // "Clarity +20 and sharpen": a figure without a verb is a wish of its own.
        if (/\d/u.test(part) && !/\b(?:is|are|was|were|looks?|have|has|i|we)\b/u.test(part)) return null;
        remarks.push(part);
        const front = goesOn ? null : frontedPlace(part);
        if (front) { fronted = nearer(fronted, front); continue; } about ??= goesOn ? null : subjectOf(part);
      }
      continue;
    }
    const change = EDITOR_WORDS.test(wish) || OTHER_JOB.test(wish) ? null : changeOf(wish, remarks.join(', '));
    // "Lose the haze, take it down to 15", "make that scratch gone, make it half as dark".
    if (before?.say && (change?.isPlain || !change) && objectOf(wish) === null) continue;
    // After something was done, "bring it down" means that, and is Ask's own follow-up.
    const spot = goesOn && /\b(?:those|them|that|it|this)\b/u.test(wish) ? spotIn(remarks) : null;
    if (change?.isPlain && goesOn && !spot) { points = true; continue; }
    if (!change) {
      // "Go like 40 percent": more of the wish before.
      if (before && /^(?:go|push|crank|double|make it|turn it|move it)\b/u.test(wish) && hasAmount(amount)) { before.amount = joined(before.amount, amount); continue; }
      return null;
    }
    const object = objectOf(wish);
    // "Pull back a little", "bring up the picker": nothing in it speaks of light or color.
    if (!goesOn && !before && change.isPlain && !SPEAKS_OF_LIGHT.test(parts.join(' ')) && !COMPLAINTS.some(([pattern]) => pattern.test(parts.join(', ')))) return null;
    // The same wish in other words: "way bluer, like crank the blue up a lot", "warmer, turn it up a good bit".
    if (before && !before.say && object === null && change.isPlain && (before.change.quality !== 'light' || before.change.up === change.up)) { before.amount = joined(before.amount, amount); continue; }
    if (before && !before.say && (object === '' || object === '*' || object === null && /\b(?:it|that)\b/u.test(wish)) && (change.isPlain || change.quality === before.change.quality && change.up === before.change.up)) { before.amount = joined(before.amount, amount); continue; }
    const whose = fronted && ONE_OF_SEVERAL.test(fronted) ? /^(?:his|her|their|its) (\w+)$/u.exec(object ?? '')?.[1] : undefined;
    // "Lad at the far right, bring his face up a bit": his, and nobody else's.
    const place = whose ? `the ${whose} of ${fronted!.replace(/^(?!(?:the|that|this|my|his|her) )/u, 'the ')}` : object === '*' ? null : object === null && spot ? spot : object === '' ? fronted ?? about : object === null ? fronted ?? about ?? before?.place ?? placeIn(remarks) ?? (goesOn ? null : pointedAt(wish)) : object.startsWith('~') ? ownSpot(object.slice(1), fronted ?? about) : object;
    // Darker corners are a vignette, which Ask makes without a place.
    if (place && change.quality === 'light' && !change.up && /^(?:the |these |those )?(?:corners|edges)$/u.test(place)) return null;
    if (place && NO_PLACE.test(place)) return null;
    const behind = change.quality === 'blur' && change.up && place !== null && /^(?:the |my )?(?:whole )?background(?: behind .*)?$/u.test(place);
    jobs.push({ change, amount, place: behind ? null : place, ...(behind && { say: `blur the background${amount.size === 'small' ? ' a little' : ''}` }) });
    // "Make it brighter and warmer": the second change is for the same thing.
    for (const more of wish.split(/ and (?:a (?:bit|little) )?/u).slice(1)) {
      const also = changeOf(more, '');
      if (also && !also.isPlain && also.quality !== change.quality) jobs.push({ change: also, amount: amountOf(more), place });
    }
  }
  if (jobs.length === 0 && speck && /\b(?:just|only|please)\b/u.test(message) && !parts.some(part => GUARD.test(part) || /\b(?:leave|keep)\b/u.test(part) || REQUEST.test(part.replace(LEAD, '')))) return [{ say: `remove the ${speck}`, place: null }];
  if (jobs.length === 0 || jobs.length > 4 || points && jobs.some(({ place }) => place !== null)) return null;
  // A wish for one place leaves the others as they are; one for the whole photo has to be told what stays.
  const told = stays.length > 0 && jobs.every(({ place, say }) => place === null && !say) ? { stays } : null;
  return jobs.map(({ change, place, amount, say }, at): PlainJob => {
    if (place && /\bsky\b/u.test(place) && change.quality === 'warmth' && change.up && /\btoo blue\b/u.test(remarks.join(' '))) return { say: sayChange({ quality: 'saturation', up: false }, amount, false), place, quality: 'saturation' };
    if (place && change.quality === 'green') return { say: sayChange({ quality: 'saturation', up: change.up }, amount, false), place, quality: 'saturation' };
    return { say: say ?? sayChange(change, amount, place === null), place, ...(!say && { quality: change.quality }), ...(at === jobs.length - 1 && told) };
  });
}

/** "Less yellow?", "a bit brighter" */
const BARE = /^(?:(?:a (?:tiny |little )?(?:bit|little|touch)|much|way|slightly) )?(?:(?:more|less) (?!than\b)[a-z]+|brighter|darker|lighter|warmer|cooler|sharper)(?: (?:a (?:tiny |little )?(?:bit|little|touch)|by .*|please|(?:on|in|at|around|near|over) (?:the|his|her|my) .*))?$/u;
/** "Make it look like a sunrise", after the wish itself: what it is for. */
const RETELLS = /^(?:make (?:it|them|that|him|her) look\b|go no\b|go as\b|do (?:it|that) \b|or more\b)/u;
/** "Like a painting" is no such reason: it asks for another picture. Only a light or an hour of the day says what warmer or brighter is for. */
const ANOTHER_LOOK = /\blook (?:painted|drawn|sketched|hand-drawn|printed|old|aged|faded|sepia)\b|\blook (?:like|as if)\b(?!.*\b(?:sun\w*|(?:golden|blue) hour|morning|noon|midday|afternoon|evening|dawn|dusk|day(?:light|time)?|summer|spring|(?:candle|lamp|fire)?light|lit|real(?: life)?|normal)\b)/u;
const isRetold = (wish: string): boolean => RETELLS.test(wish) && !OTHER_JOB.test(wish) && !ANOTHER_LOOK.test(wish);
const IDIOM = /^(?:take the (?:edge|chill) off|take the harsh|go crazy|push it$|really push it|make sure\b)/u;
/** "Tone that down near the horizon": the spot belongs to the thing named before; "on the left side of her face" stands alone. */
function ownSpot(spot: string, about: string | null): string | null {
  const alone = spot.replace(/^(?:(?:up |down )?(?:on|in|at|near|by) )(?=the |his |her |its |their |my )/u, '');
  return tidyPlace(about && !/ of /u.test(spot) && !spot.startsWith('where') ? `${about} ${spot}` : alone);
}
/** After a step: "still too dark in the corners", "the bright spots on his shirt are blinding", "the sky went white" name a place for the next one. */
function spotIn(remarks: readonly string[]): string | null {
  const said = remarks.join(' , ');
  if (/^(?:now )?the sky\b(?!.*\b(?:fine|good)\b)/u.test(said)) return 'the sky';
  const looks = /\b((?:the|his|her|my|their) (?!photo|picture|whole|image|rest)[a-z]+) (?:looks?|is|went|turned) (?:(?:too|so|all|way|a bit) )*(?:orange|yellow|blue|dark|bright|white)\b/u.exec(said)?.[1] ?? /\b(the (?:left|right|top|bottom|upper|lower) (?:side|half|part|corner|edge)) (?:looks?|is|went|turned) (?:(?:way|a bit|much|now) )*too (?:dark|bright|white|black|light)\b/u.exec(said)?.[1];
  if (looks && !/ (?:colors?|light|edges?|corners?|way)$/u.test(looks)) return looks;
  const thing = /\b(?:the|those|these) (?:[a-z]+ ){1,2}(?:in|on|under|around|behind) (?:the|his|her|my|their) (?!photo|picture|whole|way|image)[a-z]+\b/u.exec(said)?.[0];
  const where = /\btoo (?:dark|bright|white|black|light) (?:in|on|under|around|behind) (the|his|her|my|their) (?!photo|picture|whole|image)([a-z]+)\b/u.exec(said);
  return where ? `${where[1]!} ${where[2]!}` : thing ? tidyPlace(thing) : null;
}
/** "... because of that red glare on his face": what "it" is, when a remark names a thing at a place. */
const placeIn = (remarks: readonly string[]): string | null => {
  const found = /\b(?:that|this|the|an?) (?:[a-z]+ ){1,3}(?:on|under|behind|around) (?:the|his|her|my|its|their) [a-z]+\b/u.exec(remarks.join(' , '))?.[0];
  return found ? tidyPlace(found.replace(/^an? /u, 'the ')) : null;
};
const pointedAt = (wish: string): string | null => /\b(?:that|this|those) (?:\w+ )?(?:spots?|corner|part|area|bits?|patch|strip|edge|one)\b|\b(?:him|her)\b/u.exec(wish)?.[0] ?? null;

const SAID = '(?:a little |much )?(?:brighter|darker|warmer|cooler|(?:more|less) (?:saturated|contrast|pop|green|blue|red|yellow)|lifted shadows|deeper shadows|sharper|softer|blur)';
const SAID_IN_FIGURES = '(?:(?:brightness|temperature|saturation|contrast|shadows|sharpness) [+-]\\d+(?:\\.\\d+)?%|exposure [+-]\\d+(?:\\.\\d+)? stops)';
const ON_A_PLACE = new RegExp(`^make (.+?) (${SAID})$|^(${SAID_IN_FIGURES}|${SAID}) at: (.+)$`, 'u');
/** Ask finds people by itself, when nothing tells one from another. */
const PEOPLE = /^(?:(?:the|my|our|both|these|those) )?(?:him|her|them|kids?|children|child|man|men|woman|women|girls?|boys?|guys?|lady|baby|couple|family|grandma|grandpa|people)$/u;
const FINDS_PEOPLE = /^(?:a little )?(?:brighter|darker|warmer)$/u;
const IS_ADJECTIVE = /(?:brighter|darker|warmer|cooler|sharper|softer)$/u;

/** Ask finds a face or hair by itself, but not which one, nor a part of it: there the person marks it. */
const ONE_OF_SEVERAL = /\b(?:far|left|right|nearest|closest|ends?|tips?|roots|part|side|edges?) (?:of|side|end|edge|corner)\b|\b(?:ends|tips|roots|part|edges?) of\b|\b(?:far|the) (?:left|right|upper|lower|top|bottom|middle)\b/u;
/** One job as a sentence Ask's readers take; `readPlacedWish` takes it apart again. "A darker sky" is a range of colors to them, and a gray sky has none. */
export const sayJob = ({ stays = [], ...job }: PlainJob): string => [sayWish(job), ...stays.map(part => `keep ${part} as it is`)].join(', ');
const sayWish = ({ say, place }: PlainJob): string => (place === null ? say : PEOPLE.test(place) && FINDS_PEOPLE.test(say) ? `make the people ${say}` : IS_ADJECTIVE.test(say) && !/\bsky\b/u.test(place) && !ONE_OF_SEVERAL.test(place) ? `make ${place} ${say}` : `${say} at: ${place}`);
export function readPlacedWish(sentence: string): PlainJob | null {
  const found = ON_A_PLACE.exec(sentence.trim());
  if (!found) return null;
  const place = (found[1] ?? found[4]!).replace(/ (?:slightly|just|really|even|somewhat|way|a (?:bit|touch|tad)|(?:by )?(?:a|one) (?:third|quarter|half))$/u, '');
  // "Make it warmer and sharper" names no place: what stands before the last word is another change.
  return /^it\b| (?:and|but|then|or|,)$/u.test(place) || WHOLE.test(place) || /\b(?:mask|selection|layers?)\b/u.test(place) || /^(?:it|that|this|them)$/u.test(place) ? null : { say: found[2] ?? found[3]!, place };
}

const SIDE_OF_PHOTO = /^(?:the )?(?:(?:very|far) )?(?:(?:top|bottom|upper|lower|left|right|middle|center)[- ]?(?:hand )?)+(?:half|third|quarter|side|corner|edge|part|area)?(?: (?:of|in) (?:the|this|my) (?:photo|picture|image))?$/u;
/** Every change is for a thing the person has to mark; half of the photo a command selects by itself. */
export const needsBrush = (sentence: string): boolean => sentence.split(', ').every(part => { const placed = readPlacedWish(part); return !!placed?.place && !SIDE_OF_PHOTO.test(placed.place); });
const DO_NOT = "(?:please )?(?:do not|don'?t|no need to)";
/** The wish in a sentence that says first, or only, what is not wanted. */
const TURNED: readonly (readonly [RegExp, string])[] = [
  // "Don't remove the shadow, just make it softer": what follows is the wish, for the thing named before it.
  [new RegExp(`^${DO_NOT} (?!change|touch|affect|alter|mess)[a-z]+ ((?:the|my|his|her|their) (?:[a-z-]+ )?[a-z-]+?),? (?:but )?(?:just|only|instead) (${VERB}) it\\b(.*)$`, 'u'), '$2 $1$3'],
  [new RegExp(`^${DO_NOT} (?!change|touch|affect|alter|mess)[a-z]+(?: (?:it|this))?,? (?:but )?(?:just|only|instead) (${VERB}\\b.*)$`, 'u'), '$1'],
  [new RegExp(`^${DO_NOT} make (it|this|(?:the|my|his|her) [a-z]+) (?:so|that|as) ([a-z]+)$`, 'u'), 'make $1 less $2'],
  [/^((?:[a-z]+ ){1,2}(?:background|bg)) without (?:the |a |any )?shadows?$/u, '$1'],
  [/^no (shadows?|noise|grain|blur|haze|glare|reflections?|wrinkles?|dust)(?: please)?$/u, 'remove the $1'],
  [/^no colou?rs?(?: please)?$/u, 'black and white'],
  [/^(?:remove|delete|erase) everything (?:except(?: for)?|but|apart from) ((?:the|my|his|her) [a-z -]+)$/u, 'cut out $1'],
  [new RegExp(`^(.+?[a-z]) (?:but )?(?:only|just) (${SMALL_STEP})$`, 'u'), '$1 $2'],
];
function sayTurned(message: string, goesOn: boolean): string | null {
  const plain = plainWords(message).replace(/[.!]+$/u, '');
  // After a step, "no blur" speaks of that step.
  const found = goesOn && plain.startsWith('no ') ? undefined : TURNED.find(([form]) => form.test(plain));
  return found ? plain.replace(found[0], found[1]) : null;
}

/** Short words in one piece are what Ask's own readers were made for; there is nothing to take off them, unless they say what is not wanted. */
export const isWrapped = (message: string): boolean => { if (sayTurned(message, false)) return true; const plain = plainWords(message).replace(LEAD, ''); return plain.split(' ').length > 8 || plain.split(NEW_THOUGHT).filter(part => part?.trim()).length > 1; };

/** "Make the whole picture a third brighter": the commands know figures, not shares. */
const A_SHARE = /\b(?:a|one) (?:third|quarter|half)\b|\b(?:half|twice) as\b/iu;
export function sayPlainly(message: string, goesOn = false): string | null {
  const turned = sayTurned(message, goesOn);
  if (turned) return sayPlainly(turned, goesOn) ?? turned;
  const jobs = readPlainWish(message, goesOn);
  // A side or a corner of the photo alone is a place the commands can select by themselves.
  if (jobs && !isWrapped(message) && !(A_SHARE.test(message) && jobs.every(({ say, place }) => place === null && /\d/u.test(say))) && !jobs.some(({ say, place }) => place !== null && (PEOPLE.test(place) && FINDS_PEOPLE.test(say) || !SIDE_OF_PHOTO.test(place) && /^(?:a little|much)\b|\d/u.test(say)))) return null;
  return jobs && jobs.map(sayJob).join(', ');
}
