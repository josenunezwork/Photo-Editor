import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { NEXT_LINE, saysWordsToWrite } from '@/lib/command/values/spokenWords';

/** One wish, whatever joins its words. */
const ONE_WISH = /\b(?:black (?:and|&|n) white|salt (?:and|&) pepper|teal (?:and|&) orange|orange (?:and|&) teal|cut (?:and|&) paste|copy (?:and|&) paste|before (?:and|&) after|shadows (?:and|&) highlights|highlights (?:and|&) shadows|(?:(?:red|green|blue),? )+(?:and|&) (?:red|green|blue)(?: channels?)?|\w+ and an? (?:half|quarter))\b/giu;
/** Words in quotes belong whole to the wish they stand in, also after a comma: `a caption at the bottom, "June, 1968"`. */
const QUOTED = /,?\s*(["“][^"“”]+["”])/gu;
/** "Put Happy Birthday in the middle, big and white": how the words look is no wish of its own. */
const LOOK = String.raw`(?:(?:very|really|nice and)\s+)?(?:in\s+)?(?:big|large|huge|small|tiny|bold|thin|italic|curved|all[- ]caps|(?:lower|upper)[- ]?case|white|black|red|orange|yellow|green|blue|purple|pink|brown|gr[ae]y|gold)(?:\s+(?:letters|text|writing|font))?`;
const HOW_THE_WORDS_LOOK = new RegExp(String.raw`(?:\s*,\s*|\s+and\s+|\s*,\s+and\s+)${LOOK}(?:(?:\s*,\s*|\s+and\s+)${LOOK})*\s*[.!]?$`, 'iu');
const FILLER = /^(?:i'd|i would|i want|i'd like|can you|could you|a|an|the|some|it|this|that|too|also|please|make it|add|give it|thanks?|thank you)$/u;
/** How a wish begins: a verb of the editor, or a word that says how the photo should be. */
const BEGINS = '(?:make|crop|cut|turn|rotate|flip|mirror|save|export|download|print|add|bump|raise|lower|trim|fix|merge|flatten|group|lock|unlock|align|draw|paint|open|close|find|fit|extend|zoom|print|deselect|put|place|write|remove|delete|erase|hide|show|blur|sharpen|brighten|darken|lighten|resize|scale|straighten|select|invert|fill|center|move|duplicate|copy|undo|convert|change|set|give|take|get|reduce|increase|lift|boost|smooth|soften|share|zoom|bring|more|less|warmer|cooler|brighter|darker|sharper|smaller|bigger|lighter|square|black|sepia|vintage|denoise|dehaze|posterize|pixelate|desaturate|colorize|whiten|enlarge|shrink|restore|clean|correct|apply|feather|tint|fade|retouch|censor|warm|cool|adjust|color|colour|tone|mute|saturate|expand|stretch|swap|replace|push|pull|drop|use|let|frame|round|stamp|type|liven|have)';
/** "Flip it an save", "crop n rotate", "flip + sepia". */
const TYPED_AND = new RegExp(`\\s+(?:an|n|nd|adn|und|&|\\+)\\s+(?=(?:it |then )?${BEGINS}\\b)|\\s+\\+\\s+(?=\\p{L})`, 'giu');
const JOINERS = /\s*(?:[,;]\s*(?!\d)|(?<!\b(?:ca?|st|nr|mrs?|dr|vol))[.!?]\s+|\n+|\s(?:and then|and after that|and|&|then|plus|also|after that|afterwards|as well as|followed by|when (?:that|this|it)(?:'s| is) done|once (?:that|this|it)(?:'s| is) done)(?=[\s,]))[\s,]*(?:(?:and|then|also|plus|after that|afterwards|finally|lastly|at the end|when (?:that|this|it)(?:'s| is) done|once (?:that|this|it)(?:'s| is) done)[\s,]+)*/iu;
const LEAD = /^(?:first(?: of all)?|firstly|second(?:ly)?|third(?:ly)?|next|finally|lastly|at the end|in the end|afterwards|if possible|with)[\s,]+(?=\S)/iu;

const ING: Readonly<Record<string, string>> = { cropping: 'crop', cutting: 'cut', flipping: 'flip', saving: 'save', making: 'make', resizing: 'resize', rotating: 'rotate', removing: 'remove', erasing: 'erase', duplicating: 'duplicate', scaling: 'scale', putting: 'put', hiding: 'hide', reducing: 'reduce', increasing: 'increase', smoothing: 'smooth', setting: 'set', taking: 'take', giving: 'give', blurring: 'blur', moving: 'move' };
/** "Sharpening it" is an order, "including the background" is none. */
const plainVerb = (words: string): string => words.replace(/^(\p{L}+)ing\b/iu, (all, stem: string) =>
  ING[all.toLowerCase()] ?? [stem, `${stem}e`].find(verb => OWN_VERB.test(verb)) ?? all);

const DONE: Readonly<Record<string, string>> = { blurred: 'blur', darkened: 'darken', warmed: 'warm', cropped: 'crop', croped: 'crop', flipped: 'flip', saved: 'save', exported: 'export', resized: 'resize', rotated: 'rotate', straightened: 'straighten', sharpened: 'sharpen', brightened: 'brighten', removed: 'remove' };
/** "Have it saved as a PNG" and "cropped to a square": what should be done to the photo, said as if it were done. */
const HAVE_IT_DONE = new RegExp(`^(?:(?:have|get|want|like|need) )?(it|this|(?:the|my) \\p{L}+) (?:to be )?(${Object.keys(DONE).join('|')})\\b`, 'iu');
const MORE: Readonly<Record<string, string>> = { sharp: 'sharpen it', bright: 'make it brighter', dark: 'make it darker', warm: 'make it warmer', cool: 'make it cooler', light: 'make it brighter' };
const DONE_TO = /^(cropped|croped|resized|rotated|saved|exported) (?=(?:to|as|by|at|in)\b)/iu;
/** "B&w + grain": a look by its name alone. */
const LOOK_ALONE = /^(?:a )?(?:(?:bit of|little|soft|light|subtle) )*(?:grain|vignette|(?:drop )?shadow|(?:thin |thick )?(?:white |black )?border)$/iu;
const BACKGROUND_ALONE = /^(?:an? )?(?:(?:plain|clean|solid|pure) )*(white|black|red|orange|yellow|green|blue|purple|pink|brown|gr[ae]y|beige|transparent) (?:background|bg|backdrop)$/iu;
const ON_A_BACKGROUND = /^((?:make it|crop(?: it)?(?: to)?|center|straighten|sharpen|brighten|resize) .+?) (?:with|on|and) an? (?:(?:plain|clean|solid|pure) )?(white|black|red|orange|yellow|green|blue|purple|pink|brown|gr[ae]y|beige|transparent) (?:background|bg|backdrop)$/iu;
/** A bare "1080 px" beside a crop is how large the photo should be. */
const PIXELS_ALONE = /^(\d{3,5}) ?(?:px|pixels?)$/iu;
const asAnOrder = (words: string): string => plainVerb(words)
  .replace(/^to (?=\p{L})/iu, '').replace(/ (?:afterwards|after that|at the end|as well|too)$/iu, '')
  .replace(/^resize(?: it)?(?: to)? (\d{3,5})(?: ?(?:px|pixels?))?$/iu, 'resize it to $1 px on the long side')
  .replace(/^fill the background with (?=\p{L}+$)/iu, 'make the background ').replace(/^make transparent$/iu, 'make the background transparent')
  .replace(/^make the background (?:a (?:bit|little) )?(?:softer|blurrier)$/iu, 'blur the background')
  .replace(/^(?:take|get|cut|edit) (?!the edge\b)((?:the|that|those|these|this|my|his|her|their|all) (?:[\p{L}-]+ ){0,2}[\p{L}-]+) (?:out|off|away)(?: of (?:it|there|the (?:photo|picture|image)))?$/iu, 'remove $1')
  .replace(/^(?:make|use|have|give it|put|add|i want) an? (?:(?:plain|clean|solid|pure) )?(white|black|red|orange|yellow|green|blue|purple|pink|brown|gr[ae]y|beige|transparent) (?:background|bg|backdrop)$/iu, 'make the background $1')
  .replace(/^(?:add|put|apply) (?:a |some )?(?:(?:soft|little|light) )?blur (?:to|on|in) the background$/iu, 'blur the background')
  .replace(/^make the sky (?:more )?blue$/iu, 'make the sky bluer')
  .replace(/^make (?:it|the file) (?=(?:under|below|less than|at most|smaller than) \d+(?:[.,]\d+)? ?[km]b$)/iu, '')
  .replace(/^make (?:the|my|our) (?:\p{L}+ )?(?:room|kitchen|bathroom|bedroom|house|interior|scene|place|view|garden|food|dish) (?=(?:(?:a )?(?:bit|little|lot|much) )?(?:brighter|lighter|darker|warmer|cooler|sharper|sunnier)$)/iu, 'make it ')
  .replace(/^smooth(?:en)? skin$/iu, 'smooth the skin').replace(/^(brighten|whiten|open|sharpen) (eyes|teeth)$/iu, '$1 the $2')
  .replace(/^make everything (?:(?:a )?(?:bit|little) )?(sharper|brighter|darker|warmer|cooler) (?:except(?: for)?|but(?: not)?) the background$/iu, 'make the subject $1')
  .replace(/^(?:let me|let's|i want to|i'd like to|i would like to|i need to) (?=\p{L})/iu, '')
  .replace(/^(?:put|place|move) (it|(?:the|my|our) (?:product|subject|person|item|object|thing)) (?:in|to|into|at) the (?:middle|center|centre)(?: of (?:it|the (?:photo|picture|image|frame)))?$/iu, 'center $1')
  .replace(/^(?:drop|pull down|bring down|tame|recover) the highlights\b/iu, 'lower the highlights')
  .replace(/^flatten(?: it| (?:the|this) (?:image|photo|picture))?$/iu, 'merge all the layers')
  .replace(/^(?:make|scale|enlarge) (?:it|this|the (?:photo|picture|image)) (?:to )?(?:twice|two times|double) (?:as (?:big|large)|the size|its size|bigger|larger)$|^double (?:the|its) size(?: of (?:it|the (?:photo|picture|image)))?$/iu, 'resize it to 200%')
  .replace(/^(?:make|turn) (?:my|the|his|her|their) eyes (?:(?:a )?(?:bit|little) )?brighter$/iu, 'brighten the eyes')
  .replace(/^(make|keep) (the background (?:blurry|blurred|soft|out of focus)),? (?:but|and|while) (?:keep(?:ing)?|leave|leaving) .+ (?:sharp|clear|crisp|in focus|as (?:it|they) (?:is|are))$/iu, '$1 $2')
  .replace(/^blur the background,? (?:but|and|while) (?:keep(?:ing)?|leave|leaving) .+ (?:sharp|clear|crisp|in focus|as (?:it|they) (?:is|are))$/iu, 'blur the background').replace(/^no background$/iu, 'remove the background')
  .replace(/^put (?:it|this|him|her|them) on (?:an? )?((?:plain |pure |solid )?(?:white|black|red|orange|yellow|green|blue|purple|pink|brown|gr[ae]y|beige))(?: background)?$/iu, 'make the background $1')
  .replace(/^it (?=(?:(?:a )?(?:bit|little|lot|much) )?\p{L}{2,}er$)/iu, 'make it ')
  .replace(/^(?:do |make )?(?:it )?more (sharp|bright|dark|warm|cool|light)$/iu, (_all, how: string) => MORE[how.toLowerCase()]!)
  .replace(HAVE_IT_DONE, (_all, thing: string, done: string) => `${DONE[done.toLowerCase()]!} ${thing}`)
  .replace(DONE_TO, (_all, done: string) => `${DONE[done.toLowerCase()]!} it `)
  .replace(LOOK_ALONE, look => `add ${look}`)
  .replace(BACKGROUND_ALONE, 'make the background $1');

const TAKES_BACK = /^(undo|revert) (?=\S)/iu;
const TAKES_A_LOOK_AWAY = /^(remove|delete|drop|lose|take off|get rid of) (?:(?:the|that|this|my) )?(?:\p{L}+ )?(?:grain|vignette|shadow|border)$/iu;
/** Words that may also be an order; right after "undo ..." they are the name of an edit. */
const NAMES_AN_EDIT = /^(?:(?:the|that|this|my) )?(?:crop|blur|fade|tint|frame|colou?r|tone|sepia|black and white|\p{L}+ing)(?: (?:look|edit|effect|change))?$/iu;
const SAYS_HOW = /^(?:(?:a )?(?:bit|little|lot|much) )?(?:more|less|\p{L}{2,}er)\b|^(?:it|them|but|no|not|keep|only|just)\b/iu;
/** "Undo the warmth and vignette", "remove the vignette and grain": the verb is said once and meant for each. */
function shareWhatIsTakenBack(pieces: readonly string[]): string[] {
  let verb: string | null = null, onlyLooks = false;
  return pieces.map(piece => {
    const undone = TAKES_BACK.exec(piece)?.[1], says = undone ?? TAKES_A_LOOK_AWAY.exec(piece)?.[1];
    if (says) { verb = says; onlyLooks = !undone; return piece; }
    const isName = onlyLooks ? LOOK_ALONE.test(piece) : NAMES_AN_EDIT.test(piece) || (!hasOwnVerb(piece) && !SAYS_HOW.test(piece));
    if (verb && isName) return `${verb} ${piece}`;
    verb = null;
    return piece;
  });
}

/** "Save it after cropping it" and "before you save it, crop it": said in the other order than done. */
function inTheOrderDone(words: string): string {
  const after = /^(.+?),? after (?:you(?:'ve| have)? |having )?((?:\p{L}+ing|cropped|resized|rotated|flipped|sharpened)\b.+)$/iu.exec(words);
  if (after) return `${plainVerb(after[2]!).replace(/^(crop|flip)ped\b|^(resize|rotate)d\b|^(sharpen)ed\b/iu, '$1$2$3')}, ${after[1]!}`;
  const before = /^before (?:you |i |we )?(.+?), (.+)$/iu.exec(words) ?? /^(.+?),? before (?:you |i |we )?((?:\p{L}+ing|save|export|print|share)\b.+)$/iu.exec(words);
  if (!before) return words;
  return /^before /iu.test(words) ? `${before[2]!}, ${plainVerb(before[1]!)}` : `${before[1]!}, ${plainVerb(before[2]!)}`;
}

/** "Make the sky and the sea bluer": what the last one says is meant for each. */
const NAMES_A_THING = /^(make|turn|set|get) ((?:the|my|our|his|her|their) [\p{L}-]+)$/iu;
const THING_AND_HOW = /^(?:the|my|our|his|her|their) [\p{L}-]+ (.+)$/iu;
const THING_AND_HOW_IT_SHOULD_BE = /^(?:the|my|our|his|her|their) [\p{L}-]+ (?:(?:a )?(?:bit|little|lot|much|more|less) )*(?:\p{L}{2,}er|red|orange|yellow|green|blue|purple|pink|brown|black|white|gr[ae]y|saturated|vivid|colorful|bold)$/iu;
function shareWhatIsSaidOnce(pieces: readonly string[]): string[] {
  const shared = [...pieces];
  for (let at = shared.length - 2; at >= 0; at -= 1) {
    const thing = NAMES_A_THING.exec(shared[at]!);
    // "Make the sky bluer and the grass greener": the verb is meant for each.
    const verb = /^(make|turn) (?:the|my|our|his|her|their) [\p{L}-]+ \S/iu.exec(shared[at]!)?.[1];
    if (verb && THING_AND_HOW_IT_SHOULD_BE.test(shared[at + 1]!)) { shared[at + 1] = `${verb} ${shared[at + 1]!}`; continue; }
    const how = THING_AND_HOW.exec(shared[at + 1]!)?.[1] ?? (thing && new RegExp(`^${thing[1]!} (?:the|my|our|his|her|their) [\\p{L}-]+ (.+)$`, 'iu').exec(shared[at + 1]!)?.[1]);
    if (!thing || !how) continue;
    shared[at] = `${shared[at]!} ${how}`;
    if (!shared[at + 1]!.toLowerCase().startsWith(`${thing[1]!.toLowerCase()} `)) shared[at + 1] = `${thing[1]!} ${shared[at + 1]!}`;
  }
  return shared;
}

const FORMAT = '(?:jpe?g|png|webp|avif|tiff?|pdf|gif|svg|psd)';
const SAVES = /^(?:save|export|download)\b/iu;
/** A file kind or a file size alone belongs to saving: "2000 px wide, jpg, under 1 mb". */
const ABOUT_THE_FILE = new RegExp(`^(?:(?:as )?(?:an? )?${FORMAT}(?: file)?(?:,? (?:quality )?\\d+ ?%?(?: quality)?)?|(?:under|below|max(?:imum)?|at most|less than|not more than) \\d+(?:[.,]\\d+)? ?[km]b|quality \\d+ ?%?|\\d+ ?% quality)$`, 'iu');
/** "Make the title bigger and red": how the same thing should be. */
const HOW_ALONE = /^(?:(?:a )?(?:bit|little|lot|much) )?(?:red|orange|yellow|green|blue|purple|pink|brown|black|white|gr[ae]y|bold|bigger|smaller|larger|wider|narrower|taller)$/iu;
const MAKES_A_THING = /^((?:make|turn) (?:the|my|our|his|her|their) [\p{L}-]+) \S/iu;
const MAKES_SMALLER = /^((?:make|scale) (?:it|this|the (?:photo|picture|image))) (?:smaller|bigger|larger)$/iu;
/** "It is too dark and crooked, can you fix both": the wishes stand before it. */
const ONLY_ASKS = /^(?:fix|do|correct|change|sort out|solve) (?:it|this|that|both|them|all|these)(?: (?:both|all))?(?: for me)?$/iu;
export const onlyAsksForTheRest = (piece: string): boolean => ONLY_ASKS.test(stripConversationalEdgesV1(piece));

function joinWhatBelongsTogether(pieces: readonly string[]): string[] {
  const joined: string[] = [];
  for (const piece of pieces) {
    const before = joined.at(-1), thing = before && HOW_ALONE.test(piece) ? MAKES_A_THING.exec(before)?.[1] : null;
    if (ABOUT_THE_FILE.test(piece)) {
      const kind = new RegExp(`^(?:as )?(?:an? )?(${FORMAT})\\b`, 'iu').exec(piece)?.[1], said = kind ? `as ${piece.replace(/^(?:as )?(?:an? )?/iu, '')}` : piece;
      if (before && SAVES.test(before)) joined[joined.length - 1] = `${before} ${said}`; else joined.push(`save ${said}`);
    // "Make the photo smaller, 1200 wide": the figure says how much.
    } else if (before && /^\d/u.test(piece) && MAKES_SMALLER.test(before)) joined[joined.length - 1] = before.replace(MAKES_SMALLER, `$1 ${piece}`);
    else joined.push(thing ? `${thing} ${piece}` : /^it \d/u.test(piece) ? `make ${piece}` : piece);
  }
  return joined.length > 1 ? joined.filter(piece => !ONLY_ASKS.test(piece)) : joined;
}

const OWN_VERB = new RegExp(`^${BEGINS}\\b`, 'iu');
/** "Brighten the person" needs no verb of the wish before it. */
export const hasOwnVerb = (piece: string): boolean => OWN_VERB.test(piece);

/** What a wish before it put on the photo, or changed there: "add a circle and fill it with yellow" is said of the circle. */
const ON_THE_PHOTO = 'text|title|headline|caption|words|logo|circle|rectangle|square|shape|arrow|line|sticker|label|badge|speech bubble|heart|star|layer mask|mask|watermark';
const NAMES_WHAT_IS_ON_IT = new RegExp(`(?:\\b(?:the|a|an|my|our|some|add|put|write|type) )(?:(?!photo|picture|image)\\p{L}+ )?(${ON_THE_PHOTO})\\b`, 'iu');
/** How a thing should be, never the photo: "add a title and make it brighter" still speaks of the photo. */
const HOW_A_THING_IS = '(?:(?:a )?(?:bit|little|lot|much) )?(?:red|orange|yellow|green|blue|purple|pink|brown|black|white|gr[ae]y|gold|silver|bold|italic|bigger|smaller|larger|thicker|thinner|round|transparent)$';
const ABOUT_IT = new RegExp(`^(?:(make|turn|color) (?:it|them)(?= ${HOW_A_THING_IS})|(fill|rotate|center|centre|move|outline|give|invert) (?:it|them)\\b)`, 'iu');
function sayWhatItIs(pieces: readonly string[]): string[] {
  let thing: string | null = null;
  return pieces.map(piece => {
    const said = thing && !/\bphoto|picture|image\b/iu.test(piece) ? piece.replace(ABOUT_IT, `$1$2 the ${thing}`) : piece;
    thing = (/^write\b/iu.test(piece) ? 'text' : NAMES_WHAT_IS_ON_IT.exec(piece)?.[1]?.toLowerCase()) ?? (/\b(?:it|them)\b/iu.test(piece) ? thing : null);
    return said;
  });
}

/** Joined or said in a way only this file reads: "crop n brighten", "first crop it, finally save it", "cropping it and making it warmer". */
const JOINED_OWN_WAY = new RegExp(`${TYPED_AND.source}|\\s&\\s|\\band (?:also|after that)\\b|(?:^|[,.;]\\s*|\\b(?:and|then) )(?:(?:first(?: of all)?|firstly|second(?:ly)?|third(?:ly)?|next|finally|lastly)\\b|(?:${Object.keys(ING).join('|')}|(?:brighten|darken|lighten|sharpen|straighten|blurr?|add|warm)ing)\\b|(?:have|get|want) (?:it|this|(?:the|my) \\p{L}+) (?:to be )?(?:${Object.keys(DONE).join('|')})\\b|(?:cropped|croped|resized|rotated|saved|exported) (?:to|as)\\b)|\\b(?:smaller|bigger|larger), (?:to )?\\d|\\bb ?[&/]? ?w\\b|\\bblack white\\b|\\bflatten (?:and|,)|\\b(?:and|then),? to \\p{L}|\\bno background\\b|\\b(?:do|make) (?:it )?more (?:sharp|bright|dark|warm|cool|light)\\b|\\bput (?:it|this|him|her|them) on (?:an? )?(?:plain |pure )?(?:white|black|gr[ae]y)\\b|\\b(?:can|could|would|will) u\\b|, ?\\d{3,5} ?(?:px|pixels?)(?=$|[,.]| and\\b)|\\b(?:white|black|gr[ae]y) (?:background|bg)(?: and| with|,)|, ?(?:shadow|vignette|grain)\\b|\\b(?:as well as|followed by|after that|afterwards)\\b|(?:^|[, ])resize(?: it)?(?: to)? \\d{3,5}(?:$|,| and\\b)|\\bfill (?:it|the background) with\\b|\\bmake (?:transparent\\b|the background (?:softer|blurrier))|(?:and|,) (?:a )?(?:\\p{L}+ )?(?:shadow|vignette|grain)$`, 'iu');

/** "Make the sky and the sea bluer" as two whole wishes; null when every wish is whole and plainly joined, so the words stay as they were typed. */
export function sayEachWishInFull(message: string): string | null {
  const wishes = splitWishes(message), typed = message.toLowerCase();
  // Ask itself takes back a list of edits named after one "undo".
  if (wishes.length > 1 && wishes.every(wish => TAKES_BACK.test(wish)) && !/\s[&+]\s/u.test(message)) return null;
  const isPlain = wishes.every(wish => typed.includes(wish.toLowerCase()));
  // "Keeping the handles silver" says how the wish before it is to be done, and stays with it.
  if (isPlain && !JOINED_OWN_WAY.test(message.trim()) || /\b(?:keeping|but keep|but leave)\b|[^,\s]\s+leaving\b/iu.test(message)) return null;
  return wishes.length > 1 && wishes.every(wish => hasOwnVerb(wish) || !/^(?:the|my|our|his|her|their|an?|it|them)\b/iu.test(wish)) ? wishes.join(' and ') : null;
}

/** The wishes of a message, each in its own words and in the order in which they are to be done. One wish comes back as one. */
export function splitWishes(message: string): string[] {
  const spoken = inTheOrderDone(stripConversationalEdgesV1(message.replace(/\b(can|could|would|will) u\b/giu, '$1 you')).replace(/\bb ?[&/]? ?w\b|\bblack white\b/giu, 'black and white').replace(TYPED_AND, ' and '));
  const said = (saysWordsToWrite(message) ? spoken.replace(HOW_THE_WORDS_LOOK, look => look.replaceAll(' ', '\u0001').replaceAll(',', '\u0002')) : spoken).replace(QUOTED, (_all, words: string) => ` ${words.replaceAll(' ', '\u0001').replaceAll(',', '\u0002')}`).replace(ONE_WISH, wish => wish.replaceAll(' ', '\u0001')).replace(NEXT_LINE, join => saysWordsToWrite(spoken) ? join.replaceAll(' ', '\u0001').replaceAll(',', '\u0002') : join).split(JOINERS)
    .map(piece => stripConversationalEdgesV1(piece.replaceAll('\u0001', ' ').replaceAll('\u0002', ',').replace(LEAD, '')))
    .filter(piece => piece.length > 0 && !FILLER.test(piece));
  const isSquare = said.some(piece => /\bsquare\b/iu.test(piece));
  const isCut = isSquare || said.some(piece => /\b(?:crop(?:ped)?|cut|trim|portrait|landscape|(?:re)?siz(?:e|ed))\b|\d ?[:x] ?\d/iu.test(piece));
  const pieces = said.flatMap(piece => {
    // "Make it square with a white background": two wishes, though nothing but "with" joins them.
    const [, wish, color] = ON_A_BACKGROUND.exec(piece) ?? [];
    return wish && color ? [wish, `make the background ${color}`] : [piece];
  }).map(piece => !isCut ? piece : piece.replace(PIXELS_ALONE, isSquare ? 'resize it to $1 px wide' : 'resize it to $1 px on the long side'));
  const shared = shareWhatIsSaidOnce(pieces.length > 1 ? sayWhatItIs(joinWhatBelongsTogether(shareWhatIsTakenBack(pieces).map(asAnOrder))) : pieces);
  // "Blur the background and the colors a bit stronger".
  return shared.map((piece, at) => at > 0 && THING_AND_HOW_IT_SHOULD_BE.test(piece) ? `make ${piece}` : piece);
}
