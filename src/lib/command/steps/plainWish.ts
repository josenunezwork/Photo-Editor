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
}

const FIGURES: Readonly<Record<string, string>> = { five: '5', ten: '10', fifteen: '15', twenty: '20', thirty: '30', forty: '40', fifty: '50', sixty: '60', seventy: '70', eighty: '80' };
const CHATTER = /\b(?:lol|lmao|haha|tbh|rn|btw|ugh|hmm+|umm?|oh|kinda|kind of|sorta|sort of|basically|actually|literally|i guess|i think|or whatever|or so|if that makes sense|would (?:ya|you)$)\b/gu;

export const plainWords = (text: string): string => text.toLowerCase().replace(/[’‘]/gu, "'").replace(/["“”()]|\p{Extended_Pictographic}/gu, ' ')
  .replace(/\blike,\s*/gu, 'like ').replace(/\bu\b/gu, 'you').replace(/\b(?:pls|plz)\b/gu, 'please').replace(/\bcolour/gu, 'color').replace(/\bgrey/gu, 'gray')
  .replace(new RegExp(`\\b(?:${Object.keys(FIGURES).join('|')})\\b(?=(?: \\w+)? ?(?:percent|%|degrees|or so|out of))`, 'gu'), word => FIGURES[word]!)
  .replace(/ percent\b/gu, '%').replace(/\b(make (?:it|this|that|them|the \w+)) bit (?=\w+er\b)/gu, '$1 a bit ').replace(CHATTER, ' ').replace(/\s+/gu, ' ').replace(/\bi (?:want|need|would like|'d like) (it|them|that|(?:the|that) \w+) (?=(?:(?:a (?:bit|little)|much|way|more) )?(?:brighter|lighter|darker|warmer|cooler|sharper|softer|clearer|greener|bluer|bright|dark|warm)\b)/gu, 'make $1 ').replace(/\bmake (it|them|that) (bright|dark|warm)(?![a-z])/gu, 'make $1 $2er').trim();

const VERB = '(?:make|brighten|lighten|darken|dim|tone|bring|turn|pull|push|bump|crank|lift|raise|lower|drop|reduce|soften|blur|sharpen|warm|cool(?= (?:it|this|that|the|down|off)\\b)|knock|take|shift|give|dial|boost|fade|calm|get|wipe|clean|remove|erase|rotate|tilt|straighten|increase|decrease|light|open|go|add|put|fix|smooth|move|shrink|enlarge|resize|crop|replace|change|swap|hide|try|flip|mirror|undo|select|save|export|duplicate|auto|copy|paste|draw|write|zoom|invert|kill|cut|restore|send|center|rename|dehaze|pixelate|posterize|scale|color(?= (?:it|this|the|that)\\b))';
/** The editor's own things have commands that read them. */
const EDITOR_WORDS = /\b(?:filter|layers?|brush|mask|selection|tool|preset|highlights|noise|film grain|vignette|headline|logo|text|title|format|file)\b/u;
const LEAD = /^(?:(?:ok|okay|so|and|also|then|now|hey|well|please|maybe|perhaps|just|only|like|can|could|would|will|you|we|ya|kindly|i want you to|i'd like you to|i would like you to|i want to)[\s,]+)+/u;
const REQUEST = new RegExp(`^${VERB}\\b(?! (?:is|was)\\b)`, 'u');
/** "Leave the wall alone", "not the cloth under it", "the rest is fine": it says where, which the place says already. */
const GUARD = /^(?:and |but |or )?(?:not\b|nothing\b|no\b|without\b|leave\b|keep\b|don'?t\b|do not\b|(?:just |only )?(?:the |everything |everybody |anything )?(?:rest|else)\b)/u;
const GUARD_INSIDE = /\s+(?:without (?:touching|changing|affecting)|and not|but not|not) .*$/u;
/** Where a new thought starts in dictated words that carry no commas. */
const NEW_THOUGHT = new RegExp(`[.!?;]+\\s*|,\\s*|\\s+(?:but|so(?! it'?s (?:a |more |really )?(?:bit |little )?[a-z]+(?:y|er)\\b)|because|cuz|cause|since|although|though)\\s+|\\s+(?=(?:can|could|would) (?:you|we) )|\\s+and\\s+(?=(?:also |then |maybe |please |just |can you |could you )*${VERB}\\b|leave\\b|keep\\b|you\\b|i\\b|its?\\b)|\\s+(?=(?:his|her|its|their|it's|it|they|he|she|i) (?:[a-z]+ ){0,2}(?:is|are|looks?|can't|cant|cannot)\\b)`, 'u');

/** What is wrong, and so which way it has to go. */
const COMPLAINTS: readonly (readonly [RegExp, Quality, boolean])[] = [
  [/\b(?:too|so|looks?|looking|very|all) (?:gray and cold|cold|blue)\b/u, 'warmth', true],
  [/\btoo (?:orange|yellow|warm|hot|orangey|yellowish)\b|\bso (?:orange|yellow)\b/u, 'warmth', false],
  [/\btoo green\b/u, 'saturation', false],
  [/\b(?:blurry|fuzzy|out of focus)\b/u, 'sharp', true],
  [/\btoo (?:bright|white|light|shiny|harsh)\b|\bblow(?:n|ing) out\b|\bblasting\b|\bglar(?:e|ing)\b|\bburning\b/u, 'light', false],
  [/\b(?:too|so|really|very|pretty|kinda) (?:dark|black|dim)\b|\blooks? (?:dark|dim|black)\b|\blost in\b|\bin (?:\w+ ){0,2}(?:shade|shadow)\b/u, 'light', true],
];
const DOWN = /\b(?:down|less|lower|drop|reduce|decrease|dial|knock|calm|fade|out)\b|\bback(?= way| a| down| by|$)/u;
const UP = /\b(?:up|more|raise|increase|boost|crank|push|bump|lift|stronger|higher)\b/u;

const wordsFor = (one: string): RegExp => new RegExp(`\\b(?:${one})\\b`, 'u');
/** Named qualities, the surest first. Each says which way it goes by itself; null reads "up" and "down" around it. */
const QUALITIES: readonly (readonly [RegExp, Quality, boolean | null])[] = [
  [wordsFor('contrast'), 'contrast', null],
  [/\b(?:lift|raise|bump|bring|open|pull)\b.*\bshadows\b|\bshadow detail\b|\bshadows\b.*\bup\b/u, 'shadows', true],
  [wordsFor('saturation|saturated|saturate|colorful|vivid|(?:the|more|less|some) colors? (?:on .+ )?(?:up|down|out|back)|more colou?r|less color'), 'saturation', null],
  [wordsFor('less (?:blurry|fuzzy|soft)|(?:make|get|be|look)\\b.* (?:sharp|crisp|clear)|sharper|sharpen|crisper|clearer'), 'sharp', true],
  [wordsFor('sharpness'), 'sharp', null],
  [wordsFor('(?:less|not so|reduce the|pull the|take the|knock the|drop the|get the) (?:orange|yellow|warm|warmth|orangey)|cooler|colder|cool'), 'warmth', false],
  [wordsFor('warmer|warmth|warm|toward orange|(?:more|bit) (?:yellow|orange|golden)'), 'warmth', null],
  [wordsFor('greener|lusher|(?:more|normal|nicer) green'), 'green', true],
  [wordsFor('bluer|more blue|the blues? (?:up|a lot|stronger)'), 'blue', true],
  [wordsFor('redder|more red'), 'red', true],
  [/\byellows? up\b/u, 'yellow', true],
  [/\bblur(?:ry|red|rier)?\b|\bout of focus\b|\bsoften (?:the |this |my )?(?:whole|entire|photo|picture|image|edges?)\b/u, 'blur', true],
  [wordsFor('pop|pops|stand out|stands out'), 'pop', true],
  [wordsFor('less (?:dark|black|dim)|brighten|brighter|lighten|lighter|paler|more (?:light|bright|visible)'), 'light', true],
  [wordsFor('brightness'), 'light', null],
  [wordsFor('darken|darker|dimmer|dim|half as bright|less (?:bright|light|white|strong|harsh|glaring|shiny)'), 'light', false],
  [wordsFor('as bright'), 'light', true],
];

/** `isPlain`: it only says up or down, so it may go on from the wish before it. */
function changeOf(part: string, complaints: string): (Change & Readonly<{ isPlain?: true }>) | null {
  // Shadows that are dropped or softened get lighter.
  if (/\b(?:drop|soften|reduce|tone|lighten|brighten)\b.*\bshadows?\b/u.test(part)) return { quality: 'light', up: true };
  const named = QUALITIES.find(([pattern]) => pattern.test(part));
  if (named) return { quality: named[1], up: named[2] ?? !(DOWN.test(part) && !/\bback up\b|\bback in\b/u.test(part)) };
  const wrong = COMPLAINTS.find(([pattern]) => pattern.test(complaints));
  if (/\b(?:inch(?:es)?|cm|mm|px|pixels?|closer|degrees?|bigger|smaller|size)\b/u.test(part)) return null;
  // "Tone it down", "bring him up": what goes up or down is what was wrong, and otherwise the light.
  if (/\b(?:tone|knock|dial|bring|turn|pull|take|bump|drop|push|lower|calm|dim|soften)\b/u.test(part) && (DOWN.test(part.replace(/\bout\b/gu, '')) || /\bsoften\b/u.test(part))) {
    return wrong && !(wrong[1] === 'light' && wrong[2]) ? { quality: wrong[1], up: wrong[2], isPlain: true } : { quality: 'light', up: false, isPlain: true };
  }
  if (/\b(?:lift|bring|bump|turn|light|crank|pull|push)\b/u.test(part) && UP.test(part)) return wrong && wrong[1] === 'warmth' ? { quality: 'warmth', up: wrong[2], isPlain: true } : { quality: 'light', up: true, isPlain: true };
  return null;
}

const SMALL_STEP = '(?:(?:ever so )?(?:slightly|gently)|(?:a |the |just )(?:(?:tiny|little|wee|small|slight|lightest|teeny) )*(?:bit|little|touch|tad|hair|smidge|smidgen|notch|nudge|shade|hint|whisper|brush)(?! (?:of (?!light|it\\b)|or two|thing|girl|boy|kid|one|bits?\\b|[a-z]+ (?:corner|part|side|of|on|in|at)))|(?:tiny|little) bit(?! of)|barely)';
const SMALL = new RegExp(`\\b${SMALL_STEP}\\b`, 'u');
const LARGE = /\b(?:a (?:whole )?lot|way(?! (?:too|down|up|back))|much (?=more|less|\w+er\b)|a (?:good|great) deal|a ton|crank|nearly (?:black|white|gone)|almost (?:\w+ )?(?:black|dark|gone|glowing)|really (?:push|blurry|dark|bright|strong)|very strong)\b/u;
const SPARING = /\bnot (?:too much|a lot|much|by much)\b/gu;
/** A complaint says how wrong it is, not how much to change: "way too bright", "a bit dark". */
const HOW_WRONG = /\b(?:way |much |far |a (?:bit|little) |a few shades )?too \w+/gu;

const hasAmount = ({ size, percent, stops }: Amount): boolean => (size ?? percent ?? stops) !== undefined;
/** "A little, like 10 percent": a figure says it better than a word, and the first word better than the next. */
const joined = (first: Amount, next: Amount): Amount => (next.percent !== undefined || next.stops !== undefined || !hasAmount(first) ? next : first);

export function amountOf(words: string): Amount {
  const text = words.replace(HOW_WRONG, ' ');
  const stops = /\b(?:(\d+(?:\.\d+)?)|(?:a )?(quarter|half|third)(?: of a)?) stops?\b/u.exec(text);
  if (stops) return { stops: stops[1] ? Number(stops[1]) : { quarter: 0.25, half: 0.5, third: 0.33 }[stops[2]!]! };
  const figure = /(\d+(?:\.\d+)?) ?%|\b(\d+) out of (?:100|a hundred)\b|\b(?:by|around|about)(?: (?:like|about|around|maybe))* (\d+)\b(?! ?(?:px|pixels?|degrees?|°|cm|mm|inch))/u.exec(text);
  if (figure) return { percent: Number(figure[1] ?? figure[2] ?? figure[3]) };
  if (/\b(?:double|twice|two times)\b/u.test(text)) return { percent: 100 };
  const left = /\b(half|a quarter|a third|two thirds) of (?:what|how) (?:it|he|she|they)\b/u.exec(text)?.[1];
  if (left) return { percent: { half: 50, 'a quarter': 75, 'a third': 67, 'two thirds': 33 }[left]! };
  const share = /\b(?:by |about |around |down |up |like |maybe |roughly |back )+(half(?:way)?|a third|a quarter|two thirds)\b/u.exec(text)?.[1] ?? /^(half(?:way)?|a third|a quarter)\b/u.exec(text)?.[1];
  if (share) return { percent: share.startsWith('half') ? 50 : { 'a third': 33, 'a quarter': 25, 'two thirds': 67 }[share]! };
  const small = text.search(SMALL), large = text.replace(SPARING, ' ').search(LARGE);
  if (large >= 0 && (small < 0 || large < small)) return { size: 'large' };
  return small >= 0 || SPARING.test(text) ? { size: 'small' } : {};
}

const ADJECTIVES: Readonly<Record<Quality, readonly [up: string, down: string]>> = {
  light: ['brighter', 'darker'], warmth: ['warmer', 'cooler'], saturation: ['more saturated', 'less saturated'], contrast: ['more contrast', 'less contrast'], shadows: ['lifted shadows', 'deeper shadows'],
  sharp: ['sharper', 'softer'], blur: ['blur', 'sharper'], pop: ['more pop', 'less pop'], green: ['more green', 'less green'], blue: ['more blue', 'less blue'], red: ['more red', 'less red'], yellow: ['more yellow', 'less yellow'],
};
const IN_FIGURES: Partial<Readonly<Record<Quality, string>>> = { light: 'brightness', warmth: 'temperature', saturation: 'saturation', contrast: 'contrast', shadows: 'shadows' };
/** Over the whole photo these name a range of colors. */
const RANGES: Partial<Readonly<Record<Quality, string>>> = { green: 'greens', blue: 'blues', red: 'reds', yellow: 'yellows' };

function sayChange({ quality, up }: Change, { size, percent, stops }: Amount, isWhole: boolean): string {
  const sign = up ? '+' : '-', figured = IN_FIGURES[quality];
  if (stops && (quality === 'light' || quality === 'shadows')) return `exposure ${sign}${stops} stops`;
  if (percent && figured) return percent === 100 && quality === 'light' ? `exposure ${sign}1 stops` : `${figured} ${sign}${percent}%`;
  if (percent && RANGES[quality]) return `saturation ${sign}${percent}%`;
  const range = isWhole ? RANGES[quality] : undefined;
  if (range) return `${size === 'small' ? 'a little ' : ''}${up ? 'richer' : 'less'} ${range}`;
  return `${size === 'small' ? 'a little ' : size === 'large' ? 'much ' : ''}${ADJECTIVES[quality][up ? 0 : 1]}`;
}

const DETERMINER = "(?:the|that|this|those|these|his|her|its|their|my|our|him|them|it|everything|[a-z]+'s)";
const WHOLE = /^(?:(?:the|this|that|my|our) )?(?:(?:whole|entire|overall) )?(?:room|house|space|photo|picture|pic|image|photograph|shot|thing|scene|page|paper|slide|scan|document|writing|handwriting|pencil|lot|colors?|light|lighting)$|^(?:everything|it all|all of it)$/u;
const POINTS_BACK = /^(?:it|that|this|them|those|these|him|her|there|(?:(?:just |only )?(?:that|this|those|these|the)) (?:(?:one|little|whole|same|dark|bright) )*(?:one|spots?|corner|part|area|bits?|patch|strip|edge|light|leg|side|place|glow))$/u;
/** Where the thing ends and what is to happen with it begins. */
const NP_END = new RegExp(`\\s+(?:${SMALL_STEP}|look(?:s|ing)?|more|less|much|way|really|almost|nearly|bright(?:er)|lighter|darker|warmer|cooler|sharper|softer|clearer|blurry|paler|greener|bluer|pop|stand out|dimmer|(?:twice|half) as|toward|see-through|go away|showing|up(?! (?:in|at|by|near|on))|down(?! (?:at|in|on|under|near|by the))|back(?! (?:row|wall|side|of|leg|part|door|garden|yard))|by (?:about|around|like|maybe|\\d|half|a )|about|around(?= (?:a |\\d))|like|maybe|roughly|until|so|where|which|who|that|and|than|please|only|just|itself|as|enough|to be|a (?:normal|lot|good|whole|third|quarter|few|couple)|\\d)(?:\\s.*)?$|\\s+(?:is|are)\\s.*$`, 'u');
const PLACED = /\b(?:on|in|at|near|by|under|behind|over|around|along|across|above|below|beside|next to|toward|towards|between)\s+(?:the|that|this|his|her|its|their|my|both)\b/u;
const SPOT_OF_ITS_OWN = /\b(?:only |just )?(?:where|near|under|behind|on|in|at|around|along|by|over|above|below) (?:the |his |her |its |their |my )?[^,]*$/u;

function tidyPlace(words: string): string | null {
  const place = words.replace(/\b(?:just|only|like|maybe|please|itself|there|here)\b/gu, ' ').replace(/\s+/gu, ' ').trim().replace(/\s+(?:on|in|at|near|by|under|behind|over|of|the|a|and|or|to|with|from|for)$/u, '').trim();
  const kept = place.split(' ').slice(0, 12).join(' ').replace(/\s+(?:on|in|at|near|by|under|behind|over|of|the|a|and|to|next)+$/u, '');
  return kept.length > 1 ? kept : null;
}

/** The thing a remark is about: "the snow on the left side is way too white". */
function subjectOf(part: string): string | null {
  const said = part.replace(LEAD, '');
  if (/^(?:it|that|this|they|there|he|she|what|here|i|we|you)(?:'s| (?:is|was|are|looks?))\b|^(?:i|you|we) /u.test(said)) return null;
  const found = new RegExp(`^(${DETERMINER} .+?|(?:up|down|over)? ?(?:in |at |by |on |near )?(?:the )?(?:very |far )?(?:top|bottom|left|right|upper|lower|middle|corner).*?)(?:(?:'s(?= (?:way|too|so|really|very|a|kind|not|sitting|coming|looking|gone|blown|all|just|pretty|basically)\\b)|\\s+(?:is|are|looks?|seems?|feels?|gets?|has|was|were|goes|comes))\\s+(.*))?$`, 'u').exec(said);
  // "The lamp makes everybody look yellow": the lamp is not what looks wrong.
  if (/\b(?:makes?|made|making|turns?|turned)\b/u.test(found?.[1] ?? '')) return null;
  const name = found?.[1]?.replace(/\s+where\s.*$/u, '');
  if (!name || POINTS_BACK.test(name) || WHOLE.test(name)) return null;
  const spot = /\b(?:on|in|at) the (?:\w+ )?(?:left|right|top|bottom|upper|lower|middle)(?: (?:side|corner|edge|half|part))?\b/u.exec(found?.[2] ?? '')?.[0];
  return tidyPlace(spot ? `${name} ${spot}` : name);
}

/** The thing a wish is about, by its own words; `''` for the whole photo and null when it only points back. */
function objectOf(part: string): string | null {
  const cut = part.replace(GUARD_INSIDE, '').replace(/\b(?:just|only)\b/gu, ' ').replace(/\s+/gu, ' ');
  const after = cut.replace(new RegExp(`^${VERB}(?: up(?! (?:in|at|by|near|top))| down(?! (?:in|at|by|near))| back| off)?\\s*`, 'u'), '');
  const start = new RegExp(`(?:^|\\s)(${DETERMINER}(?:\\s.*)?)$`, 'u').exec(after)?.[1];
  const first = new RegExp(`\\b${DETERMINER}\\b.*$`, 'u').exec(after)?.[0] ?? start ?? '';
  let name = first.replace(NP_END, '').trim();
  // "The brightness on grandpa's face": the thing stands behind the quality.
  const quality = /^(?:the |some of the |some )?(?:brightness|contrast|saturation|warmth|sharpness|shadows?|color|colors|light|glow|glare|darkness|shadow detail|blues?|oranges?|yellows?|reds?|greens?)(?=$| (?:on|of|in|at|from|around|for)\b)/u.exec(name)?.[0];
  if (quality !== undefined && !/^(?:the )?(?:glow|glare|shadow)\b/u.test(name) || !name) {
    const behind = /\b(?:on|of|in|at|under|from|around|for)\s+((?:the|his|her|its|their|my|both|[a-z]+'s)\b.*)$/u.exec(after.slice(Math.max(0, after.indexOf(name) + (quality?.length ?? 0))))?.[1]?.replace(NP_END, '').trim();
    name = behind ?? '';
  }
  if (name && POINTS_BACK.test(name)) {
    const own = SPOT_OF_ITS_OWN.exec(cut.slice(cut.indexOf(name) + name.length))?.[0];
    return own && !/\b(?:photo|picture|image)\b/u.test(own) && PLACED.test(own) ? `~${own.trim()}` : null;
  }
  if (!name) return /\bwhere .*$/u.exec(cut)?.[0].replace(/^/u, '~') ?? '';
  return WHOLE.test(name) ? '' : tidyPlace(name) ?? '';
}

const SPECKS = '(?:dust|specks?|crumbs?|scratch(?:es)?|stains?|smudges?|dirt|lint|crumb)';
const TAKES_AWAY = new RegExp(`\\b(?:get rid of|thin|fewer|half as many|less|wipe|clean|remove|erase|take (?:off|out)|go away|gone|away)\\b`, 'u');

/**
 * The wishes of a message, plainly. `goesOn`: something was done just before, so "it" is that and not a thing in the photo.
 */
export function readPlainWish(message: string, goesOn = false): readonly PlainJob[] | null {
  // A color by its code is a color to paint with, not a step of light.
  if (message.length > 600 || /#[0-9a-f]{3,8}\b/iu.test(message)) return null;
  const parts = plainWords(message).split(NEW_THOUGHT).map(part => part?.trim().replace(/^(?:like|maybe|and|or)\s+/u, '')).filter((part): part is string => !!part);
  const speck = new RegExp(`\\b${SPECKS}\\b`, 'u').exec(message.toLowerCase())?.[0];
  const jobs: { change: Change; place: string | null; amount: Amount; /** A wish of another kind, in the words its command knows. */ say?: string }[] = [];
  const remarks: string[] = [];
  let about: string | null = null, points = false;
  for (const part of parts) {
    const before = jobs.at(-1), wish = part.replace(LEAD, '').replace(/^(?:it|that|this) be (?=an? |much |more |less |\w+er\b)/u, 'make it ');
    if (GUARD.test(part)) { if (before && /^not (?:too much|a lot|much)/u.test(part)) before.amount = joined(before.amount, { size: 'small' }); continue; }
    if (IDIOM.test(wish)) continue;
    if (speck && REQUEST.test(wish) && TAKES_AWAY.test(wish) && (wish.includes(speck) || /\b(?:it|that|this|them|those|these|one)\b/u.test(wish))) {
      if (!before?.say) jobs.push({ change: { quality: 'light', up: true }, place: null, amount: {}, say: `remove the ${speck}` });
      continue;
    }
    const turn = /^(?:rotate|turn|tilt|straighten)\b.*?(\d+(?:\.\d+)?) ?(?:degrees?|°)(?:.*?\b(left|right|clockwise|counterclockwise)\b)?/u.exec(wish);
    if (turn && !EDITOR_WORDS.test(wish)) { jobs.push({ change: { quality: 'light', up: true }, place: null, amount: {}, say: `rotate ${turn[1]} degrees${turn[2] ? ` to the ${turn[2]}` : ''}` }); continue; }
    const grown = /^(?:make|enlarge|shrink) ((?:the|my) (?:headline|logo|title|text)(?: text)?)\b.*\b(bigger|larger|smaller)\b/u.exec(wish);
    if (grown && parts.length > 1) { jobs.push({ change: { quality: 'light', up: true }, place: null, amount: { percent: 100 }, say: `make ${grown[1]!.replace(' text', '')} ${grown[2]}` }); continue; }
    const amount = amountOf(wish);
    if (!REQUEST.test(BARE.test(wish) ? `make it ${wish}` : wish)) {
      // "Like just a tiny bit" after a wish says how much; anything else says what is wrong, or names the thing.
      if (before && !/\b(?:is|are|looks?|i|want|enough)\b/u.test(part)) before.amount = joined(before.amount, amount);
      else if (!before) {
        // "Clarity +20 and sharpen": a figure without a verb is a wish of its own.
        if (/\d/u.test(part) && !/\b(?:is|are|was|were|looks?|have|has|i|we)\b/u.test(part)) return null;
        remarks.push(part); about ??= goesOn ? null : subjectOf(part);
      }
      continue;
    }
    const change = EDITOR_WORDS.test(wish) ? null : changeOf(wish, remarks.join(', '));
    // After something was done, "bring it down" means that, and is Ask's own follow-up.
    if (change?.isPlain && goesOn) { points = true; continue; }
    if (!change) {
      // "Go like 40 percent": more of the wish before.
      if (before && /^(?:go|push|crank|double|make it|turn it|move it)\b/u.test(wish) && hasAmount(amount)) { before.amount = joined(before.amount, amount); continue; }
      return null;
    }
    const object = objectOf(wish);
    // The same wish in other words: "way bluer, like crank the blue up a lot", "warmer, turn it up a good bit".
    if (before && !before.say && !object && (change.isPlain || change.quality === before.change.quality && change.up === before.change.up)) { before.amount = joined(before.amount, amount); continue; }
    const wrongThing = COMPLAINTS.some(([pattern, quality]) => quality === change.quality && pattern.test(remarks.join(', '))) ? about : null;
    const place = object === '' ? wrongThing : object === null ? about ?? before?.place ?? (goesOn ? null : pointedAt(wish)) : object.startsWith('~') ? ownSpot(object.slice(1), about) : object;
    // Darker corners are a vignette, which Ask makes without a place.
    if (place && change.quality === 'light' && /^(?:the |these |those )?(?:corners|edges)$/u.test(place)) return null;
    const behind = change.quality === 'blur' && change.up && place !== null && /^(?:the |my )?(?:whole )?background$/u.test(place);
    jobs.push({ change, amount, place: behind ? null : place, ...(behind && { say: `blur the background${amount.size === 'small' ? ' a little' : ''}` }) });
    // "Make it brighter and warmer": the second change is for the same thing.
    for (const more of wish.split(/ and (?:a (?:bit|little) )?/u).slice(1)) {
      const also = changeOf(more, '');
      if (also && !also.isPlain && also.quality !== change.quality) jobs.push({ change: also, amount: amountOf(more), place });
    }
  }
  if (jobs.length === 0 && speck && /\b(?:just|only|please)\b/u.test(message) && !parts.some(part => GUARD.test(part) || /\b(?:leave|keep)\b/u.test(part) || REQUEST.test(part.replace(LEAD, '')))) return [{ say: `remove the ${speck}`, place: null }];
  if (jobs.length === 0 || jobs.length > 4 || points && jobs.some(({ place }) => place !== null)) return null;
  return jobs.map(({ change, place, amount, say }): PlainJob => {
    // Green in a lawn and blue in a sky are a range of colors, which needs no mark.
    const colored = change.quality === 'green' ? /\b(?:grass|lawn|leaves|trees|foliage|plants)$/u : change.quality === 'blue' ? /\b(?:sky|water)$/u : null;
    const scene = place && change.up ? colored?.exec(place)?.[0] : undefined;
    if (scene) return { say: `${amount.size === 'small' ? 'a little ' : ''}${change.quality === 'green' ? 'greener' : 'bluer'} ${scene.replace('lawn', 'grass')}`, place: null };
    return { say: say ?? sayChange(change, amount, place === null), place, ...(!say && { quality: change.quality }) };
  });
}

/** "Less yellow?", "a bit brighter" */
const BARE = /^(?:(?:a (?:tiny |little )?(?:bit|little|touch)|much|way|slightly) )?(?:(?:more|less) [a-z]+|brighter|darker|lighter|warmer|cooler|sharper)$/u;
const IDIOM = /^(?:take the edge off|go crazy|push it$|really push it|make sure\b)/u;
/** "Tone that down near the horizon": the spot belongs to the thing named before; "on the left side of her face" stands alone. */
function ownSpot(spot: string, about: string | null): string | null {
  const alone = spot.replace(/^(?:(?:up |down )?(?:on|in|at|near|by) )(?=the |his |her |its |their |my )/u, '');
  return tidyPlace(about && !/ of /u.test(spot) && !spot.startsWith('where') ? `${about} ${spot}` : alone);
}
const pointedAt = (wish: string): string | null => /\b(?:that|this|those) (?:\w+ )?(?:spots?|corner|part|area|bits?|patch|strip|edge|one)\b|\b(?:him|her)\b/u.exec(wish)?.[0] ?? null;

const SAID = '(?:a little |much )?(?:brighter|darker|warmer|cooler|(?:more|less) (?:saturated|contrast|pop|green|blue|red|yellow)|lifted shadows|deeper shadows|sharper|softer|blur)';
const SAID_IN_FIGURES = '(?:(?:brightness|temperature|saturation|contrast|shadows) [+-]\\d+(?:\\.\\d+)?%|exposure [+-]\\d+(?:\\.\\d+)? stops)';
const ON_A_PLACE = new RegExp(`^make (.+?) (${SAID})$|^(${SAID_IN_FIGURES}|${SAID}) at: (.+)$`, 'u');
const IS_ADJECTIVE = /(?:brighter|darker|warmer|cooler|sharper|softer)$/u;

/** One job as a sentence Ask's readers take; `readPlacedWish` takes it apart again. */
export const sayJob = ({ say, place }: PlainJob): string => (place === null ? say : IS_ADJECTIVE.test(say) ? `make ${place} ${say}` : `${say} at: ${place}`);
export function readPlacedWish(sentence: string): PlainJob | null {
  const found = ON_A_PLACE.exec(sentence.trim());
  if (!found) return null;
  const place = found[1] ?? found[4]!;
  return WHOLE.test(place) || /^(?:it|that|this|them)$/u.test(place) ? null : { say: found[2] ?? found[3]!, place };
}

const SIDE_OF_PHOTO = /^(?:the )?(?:(?:very|far) )?(?:(?:top|bottom|upper|lower|left|right|middle|center)[- ]?(?:hand )?)+(?:half|third|quarter|side|corner|edge|part|area)?(?: (?:of|in) (?:the|this|my) (?:photo|picture|image))?$/u;
/** Short words in one piece are what Ask's own readers were made for; there is nothing to take off them. */
export const isWrapped = (message: string): boolean => { const plain = plainWords(message).replace(LEAD, ''); return plain.split(' ').length > 8 || plain.split(NEW_THOUGHT).filter(part => part?.trim()).length > 1; };

export function sayPlainly(message: string, goesOn = false): string | null {
  const jobs = readPlainWish(message, goesOn);
  // A side or a corner of the photo alone is a place the commands can select by themselves.
  if (jobs && !isWrapped(message) && !jobs.some(({ say, place }) => place !== null && !SIDE_OF_PHOTO.test(place) && /^(?:a little|much)\b|\d/u.test(say))) return null;
  return jobs && jobs.map(sayJob).join(', ');
}
