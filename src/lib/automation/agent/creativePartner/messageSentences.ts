import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { hasOwnVerb } from '@/lib/command/steps/splitWishes';
import { resolveBackgroundColourName } from '@/lib/selection/subjectBackgroundColours';

/** A mark and white space after it, a smiley between words, or a new line. "St. Pauls" and "no. 5" go on, and so does a number such as 1.5. */
const SENTENCE_END = /(?<!\b(?:ca?|st|nr|no|mrs?|ms|dr|vol|vs))[.!?…]+[”’')]*\s+|\s*\p{Extended_Pictographic}[\p{Extended_Pictographic}\u{FE0F}\u{200D}]*\s*|\s*\n\s*/giu;
const QUOTED = /["“][^"“”]*["”]/gu;

/** The sentences of a message that say something. What stands in quotes is one piece, whatever marks are in it. */
export function sentencesOfMessage(text: string): readonly string[] {
  const read = text.replace(QUOTED, words => words.replace(/[.!?…\n]/gu, ','));
  const sentences: string[] = [];
  let from = 0;
  for (const end of read.matchAll(SENTENCE_END)) {
    sentences.push(text.slice(from, end.index).trim());
    from = end.index + end[0].length;
  }
  return [...sentences, text.slice(from).trim()].filter(sentence => /[\p{L}\p{N}]/u.test(sentence) && stripConversationalEdgesV1(sentence) !== '');
}

/** A piece that orders, compares or repeats. "My go-to airport shoe" and "I need it for Friday" do none of it. */
export const asksForSomething = (piece: string): boolean => !ASKS_FOR_HELP.test(cutChat(piece)) && (hasOwnVerb(piece) || /\b(?:again|twice|once more|undo|(?!(?:\p{L}*(?:mother|father|sister|daughter|other|ever)|after|over|under|her|later|together)\b)\p{L}+er)\b/iu.test(piece));

const CHAT_BEFORE = /^(?:(?:ok|okay|hmm+|ah|yes|yeah|so|also|and|but|then|hey|hi|oh|well|like|maybe|perhaps|honestly|basically|actually|just|kinda|kind of|sort of|if (?:u|you) can|if possible|let['’]?s(?: also)?|(?:can|could|would|will) (?:u|you|we)(?: (?:also|maybe|please|pls|just))*|please|pls)[\s,]+)+(?=\S)/iu;
const CHAT_AFTER = /[\s,]+(?:lol|haha+|tho|though|tbh|ngl|please|pls|too|perhaps|as well|a bit too|if (?:u|you) can|if possible|or something|if (?:that|it)(?:['’]s| is) (?:ok(?:ay)?|easy|possible)|sweetheart|dear|coach|mate|(?:that )?would be (?:great|nice|lovely|amazing)[^,]*)[\s,.!?]*$/iu;
/** Why, for what and like what. It is cut off where the words before it are a wish Ask can do. */
const WHY = /[\s,(]+(?:so(?: that)? (?=(?:it|its|it's|they|they're|the|i|we|he|she|people|my|our|you|that|this)\b)|because |cause |cuz |since |as if |it(?:['’]?s| is) (?:too|so|kinda|not|just|the) |rather than |to match ).+$/iu;
const REASONS: readonly RegExp[] = [WHY, /\s+(?:on|to|in) (?:it|them|this|there)$/iu,
  /[\s,(]+(?:for|on|in) (?:my|our|the|a|an|his|her|their|this) (?:[\p{L}'’-]+ ){0,3}[\p{L}'’-]+$/iu,
  /[\s,(]+(?:like|instead of|than|without|but not|where|while|when|under|underneath|behind|with|around|from) .+$/iu, /[\s,]+underneath$/iu,
];
const ALL = '(?:the|our|my|this) (?:(?:whole|entire|overall) )?(?:light|lighting|lights|room|scene|thing|photo|picture|pic|image|shot|colou?rs|tones|place|space)';
/** "I need it to feel warm" is a wish, said as what it is for. */
const GOAL = /^(?:(?:i|we)(?: (?:really |just )?(?:need|want|would (?:really )?(?:like|love))|['’]d (?:like|love))|need|want) (?:it|this|them) (?:to (?:feel|look|be) (?=\S)|(?=(?:a (?:bit|little|touch) )?\p{L}+er$))/iu;
/** "Clean up the carpet background so it's plain white": the color is said as the outcome. */
const COLOR_AS_OUTCOME = /^((?:clean up|make|turn|change) (?:the|my|our) )(?:[\p{L}-]+ )?(background|backdrop)\b.* (?:so|to|into) (?:it(?:['’]?s| is) )?(?:an? )?(.+?)(?: or .*)?$/iu;
const COLOR_PHRASE = /^(?:make|turn|change) ((?:the |my |our )?(?:background|backdrop|bg))(?: look)?(?: (?:in)?to)? (?:(?:more )?like )?(?:an? )?((?:[\p{L}-]+ ){0,3}[\p{L}-]+)$/iu;
const PHOTO = '(?:it|this|(?:the |my |this )?(?:whole )?(?:photo|picture|pic|image|shot|light|lighting|colou?rs?))';
const COLOR = '(red|green|blue|yellow|orange|pink|purple)';
/** What strangers say in place of an order, and the order in it. */
const MEANS: readonly (readonly [RegExp, string])[] = [
  [/^(?:can|could|should) ((?:it|this|that|they|them)|the [\p{L} ]+?) (?:be|look|feel) (.+?)(?: instead)?$/iu, 'make $1 $2'],
  [/^(it|the [\p{L} ]+?) (?:should|could) be (?!the\b|an? (?!bit|little))(.+)$/iu, 'make $1 $2'],
  [/^(?:can |could )?(the [\p{L} ]+?) (?:can |could )?(?:go away|go|disappear|be gone)$/iu, 'remove $1'],
  [/^(?:the )?(background|backdrop) (?:should|must|needs to|has to) be (.+)$/iu, 'make the $1 $2'],
  [/^(?:i|we)(?:['’]d| would)? rather have (.+)$/iu, 'make it $1'],
  [/^(?:(?:i|we)(?:['’]d| would)? (?:only |just |really )*(?:want|need|like|love)|have) (the [\p{L} ]+?) ((?:a (?:bit|little|touch|lot) |much )?(?:[\p{L}]+er|more \p{L}+))$/iu, 'make $1 $2'],
  [/^(?:i|we) (?:only |just |really )*want (?:it|the [\p{L} ]+?) (?:\p{L}+ and )?colou?rful$/iu, 'make it more colorful'],
  [/^(?:the light was\b.* |way |much |so much )?more golden\b.*$/iu, 'make it warmer'],
  [/^(sharpen|brighten|lighten) (?:her|him|them|me|us)(?=$| (?:up|a|just|some)\b)/iu, '$1 it'],
  [/^(?:i|we|make|turn)\b.* (?:in|into) (?:a )?(?:\p{L}+ )?sepia\b.*$/iu, 'make it sepia'],
  [/^(?:the )?colou?rs (?:have |are |look )?(?:all )?faded\b.*$/iu, 'make the colors pop'],
  [/^give (?:it|them) (?:some |more |a bit of |a bit more )?(?:punch|pop|life)$/iu, 'make it pop'],
  [/^(crop (?:it |this )?(?:to|in) \d+:\d+) for .+$/iu, '$1'],
  [/^(?:i|we)(?:['’]d| would)? (?:really |just )?(?:want|need|like|love) (the [\p{L} ]+?) to (?!be\b|feel\b|look\b)(.+)$/iu, 'let $1 $2'],
  [/^(?:i|we|make|turn)\b.* (?:in|into) black (?:and|&) white$/iu, 'make it black and white'],
  [/^make (?:it|this|the (?:photo|picture))(?: look)? (?:more )?like an? old(?:[- ]time)? (?:photo|photograph|picture)$/iu, 'make it vintage'],
  [new RegExp(`^(?:.* (?:but|and|says?|said|thinks?) )?${PHOTO}(?:['’]?s| is| are| was| looks?| seems?| came out| turned out)(?: (?:a bit|a little|a|way|very|really|rather|kinda|so|super|extremely|pretty|quite|too|just))* (dark|dim|bright|yellow|orange|blue|cold|warm|flat|dull|grainy|noisy|blurry|washed out)(?: (?:photo|picture|pic|one|shot))?(?: (?:to|for|in|on) .*)?$`, 'iu'), 'it is too $1'],
  [/^.*\bsomething ((?:a (?:bit|little) )?\p{L}+er)$/iu, 'make it $1'],
  [new RegExp(`^give (?:${PHOTO}|the whole thing) (?:a (?:bit|little) )?(more .+)$`, 'iu'), '$1'],
  [/^(?:bump|raise|boost)(?: up)? the contrast$/iu, 'more contrast'],
  [/^(?:a )?(dark|light|bright) (background|backdrop)$/iu, 'make the $2 $1er'],
  [/^make everything (?=.*er$)/iu, 'make it '],
  [new RegExp(`^(?:.* (?:but|and) )?${PHOTO} (?:is|came out) (?:so |very |really )?(?:full of|covered in) (?:grain|noise)$`, 'iu'), 'reduce the grain'],
  [/^(the [\p{L}]+) (?:was|were)(?: (?:so|much|way|a lot|even))* (bluer|greener|redder|brighter|more dramatic|more colou?rful)(?: (?:than|in)\b.*)?$/iu, 'make $1 $2'],
  [/^.*\bon(?:to)? an? ([\p{L} -]+?) (?:background|backdrop)$/iu, 'make the background $1'],
  [/^.*?\b((?:pure |plain |clean )?(?:white|black|gr[ae]y)) behind (?:the|my|our|it)\b.*$/iu, 'make the background $1'],
  [/^blur (?:everything (?:but|except) .+|the (?:back |brick )?walls?( a (?:bit|little))?)$/iu, 'blur the background$1'],
  [/^(blur|darken|lighten|brighten|soften) (?:whatever|everything|what|all|the [\p{L} ]+?)(?:['’]?s| is| that is)? (?:behind|around) (?:it|them|her|him|me|us|the|my)\b.*$|^(blur|darken|lighten|brighten|soften) (?:whatever|everything|what)\b.* in the back$/iu, '$1$2 the background'],
  [new RegExp(`^(?:calm|tone|turn|bring) the ${COLOR}s? down$`, 'iu'), 'tone down the $1s'],
  [new RegExp(`^make the ${COLOR}s?(?: (?:a bit|a little|much|even))? (?:stronger|richer|deeper|bolder|more intense)$`, 'iu'), 'make the $1s pop'],
  [/^(?:a |in )?(square|\d+:\d+)(?: (?:format|crop|size|shape))?$/iu, 'crop it to $1'],
  [/^make (?:it|the light) ((?:a (?:bit|little) )?)(?:co[sz]ier|more co[sz]y)$/iu, 'make it $1warmer'],
];
const meaning = (words: string): string => MEANS.reduce((said, [stranger, order]) => said.replace(stranger, order), words.replace(GOAL, 'make it ')).replace(/^make (?:The|My|Our|It|the [Bb]ackground (?=\p{Lu})|the Background)\b.*$/u, order => order.toLowerCase());
/** The same wish in the words Ask's readers know, where it does not know the stranger's. */
function saidPlainly(typed: string): readonly [string] | null {
  const words = meaning(typed);
  const color = COLOR_PHRASE.exec(words.replace(COLOR_AS_OUTCOME, 'make the $2 $3'));
  if (color) {
    const names = color[2]!.replace(/\b(?:soft |light |pale )?blush(?: pink)?\b/iu, 'light pink').replace(/\boatmeal\b/iu, 'cream').replace(/[- ]?(?:colou?r(?:ed)?|tone|shade|one)$/iu, '').split(' ');
    const at = names.findIndex((_, i) => !/(?:er|ish)$/iu.test(names[i]!) && resolveBackgroundColourName(names.slice(i).join(' ')));
    if (at >= 0) return [`make ${color[1]!} ${names.slice(at).join(' ')}`];
  }
  const plain = words
    .replace(/^(?:a |the )?(?:more )?clean(?:er)? (?:background|backdrop)$|^the (?:background|backdrop) (?:more )?clean(?:er)?$/iu, 'clean up the background')
    .replace(new RegExp(`^(make|turn|get) ${ALL}(?: (?:look|feel))? (?=\\S)`, 'iu'), 'make it ')
    .replace(new RegExp(`^(warm|brighten|lighten|cool|tone)( up| down)? ${ALL}(?: (?:up|down))?(?=$| a )`, 'iu'), (_all, verb: string, way = '') => `${verb} it${way as string}`)
    .replace(/^((?:a (?:bit|little) )?(?:warmer|brighter|cooler|darker|softer)) (?:light|lighting|tones?|colou?rs|feel|look|mood|vibes?)$/iu, 'make it $1')
    .replace(/^(?:soften|lighten) the (?:shadow|shadows? (?:under(?:neath)?|below|beneath|behind)\b.*)$/iu, 'soften the shadows')
    .replace(/^crop (?:it |this )?(?:in )?((?:a (?:bit|little) )?)(?:tighter|closer)\b.*$/iu, 'crop it $1tighter')
    .replace(/^make (?:it|this|(?:the|this|my) (?:photo|picture|image))(?: (?:look|feel))?(?= )(?!.*\b(?:night|into)\b).* (?:cozy|cosy|sunny|homely)\b.*$/iu, 'make it warmer')
    .replace(/^make (?:it|this|(?:the|this|my) (?:photo|picture|image)) (?:look )?(?:less (?:dingy|gloomy|dull)|fresher)$/iu, 'make it brighter')
    .replace(/^make the [\p{L}-]+ ([\p{L}-]+) pop\b/iu, 'make the $1 pop').replace(/^((?:make|brighten|lighten|darken|blur|soften|clean up|warm up)) the [\p{L}-]+ (background|backdrop)\b/iu, '$1 the $2')
    .replace(/\bpop (?:(?:a (?:bit|little) )?more|out)$/iu, 'pop');
  return plain === typed ? null : [plain];
}

/** What must stay as it is. `compoundSteps.ts` knows what to do with it. "Leave some space at the top" is a wish. */
export const LEAVES_AS_IT_IS = /^(?:(?:keep|leave|preserve|keeping|leaving|preserving) (?!only\b|(?:a|an|some|more|enough|extra|room|space)\b)|without (?:changing|affecting|touching)\b|(?:do not|don['’]?t) (?:change|affect|touch|alter|mess)\b|while (?:keeping|leaving|preserving)\b)/iu;
/** "Don't add any words", "nothing too fancy" and "keep it simple" hold as long as nobody does it. */
const HOLDS_BY_ITSELF = /^(?:(?:keep|leave) (?:it\b|(?:this|that)$)|(?:do not|don['’]?t|never|no need to) (?!change|affect|touch|alter|mess)|(?:no|not|nothing|nor)\b(?! the\b))/iu;
const NAMES_A_THING = /^(?:the|my|our|his|her|their|its|a|an|some|that|those|these)\s+[\p{L}'’-]+(?:\s+[\p{L}'’-]+){0,7}$|^[\p{L}'’-]+(?:\s+(?:alone|the same|as (?:it is|they are)|[\p{L}'’-]+|(?:in|on|at) the [\p{L} ]+))?$/iu;
const SAYS_HOW_IT_IS = /\b(?:is|are|was|were|looks?|has|have|it|i|we|he|she)\b|['’](?:s|re|m|d|ll) (?!the\b)|^its (?:the|a|an|so|too|for|not|just)\b/iu;
const MAKES = /^((?:make|turn|get) .+?)(?: look)?(?: (?:a |much |even )?(?:bit |little |lot )?)?[\p{L}-]+er$/iu;
const INSTEAD = / (?:instead of|rather than) .+$/iu;
const HOW = /^(?:a (?:bit|little|lot) |much |more |less |even )?[\p{L}-]+$/iu;
/** What is wrong with the photo, and the wish that mends it. Said beside that wish it is its reason, not a second dose. */
const FAULT = /^(?:it|this|(?:the )?(?:photo|picture|pic|image|shot|whole thing|lighting|light|room))(?:['’]?s| is| looks?| seems?| came out)\b/iu;
const FAULT_OF_A_PART = /^(?:the|my) (?:[\p{L}-]+ ){1,3}(?:is|are|looks?|seems?)\b/iu;
const MENDED_BY: readonly (readonly [RegExp, RegExp])[] = [[/\b(?:dark|dim|dull|gloomy|dingy|underexposed)\b/iu, /\b(?:bright|light(?:er|en))/iu], [/\b(?:blue|bluish|cold|cool)\b/iu, /\bwarm/iu],
  [/\b(?:yellow|orange|warm)/iu, /\b(?:cool|less (?:yellow|orange|warm))/iu], [/\b(?:blurry|soft)\b/iu, /\bsharp/iu], [/\b(?:flat|dull|washed)\b/iu, /\b(?:contrast|pop)\b/iu]];

/** "Brighten it … make the whole thing lighter": the photo as a whole gets one dose of light and one of warmth. */
const ALL_OF_IT = new RegExp(`^(?:make|brighten|lighten|warm|turn|get)\\b.*(?:\\b(?:it|this)\\b|${ALL})|^(?:a (?:bit|little) )?(?:warmer|brighter|lighter)(?: (?:light|lighting|tones?|colou?rs))?$`, 'iu');

const NAMES_A_PAGE = /\b(?:receipt|page|paper|document|whiteboard|worksheet|homework|scan(?:ned)?|letter|recipe)\b/iu;

/** "Keep the vase the same tho, just the background and flowers please": the second half says the first once more. */
const ONLY_THE_REST = /^((?:keep|leave)\b.+?)(?: tho| though)?, (?:just|its|it['’]s)\b.*$/iu;
/** "The brick is too loud, can you blur it?" speaks of the brick, and what stands behind the thing is the background. */
const SPEAKS_OF = /(?:^|\b(?:says?|said|think|thinks) )((?:the|my|our) (?:[\p{L}-]+ ){0,2}?[\p{L}-]+)( (?:behind|around|in the back)\b[^,]*?| (?:above|under|below|next to|on|in|of) [^,]*?)? (?:is|are|was|were|looks?|seems?)\b/iu;
const BEHIND = /\b(?:background|backdrop|walls?|bricks?)$/iu;
/** "Can you fix that?" after what is wrong adds nothing to it. */
const MEND_THAT = /^(?:fix|sort|change|correct|get|clean|take|bring|help|do something about)(?: \p{L}+)? (?:that|it|this|the (?:exposure|light|lighting|colou?rs?))(?: (?:out|up|off|away|for me))*$|^tone (?:it|that|this) down(?: a (?:bit|little))?$/iu;
/** "Can you help me?", "would anyone be able to help?" and "can anybody do that?" say nothing of what to do. */
const ASKS_FOR_HELP = /^(?:(?:can|could|would|will|is|are) (?:(?:you|u|we|someone|somebody|anyone|anybody)(?: (?:here|please))? )?)?(?:(?:be )?(?:able|willing) to )?(?:help(?: (?:me|us|him|her|them))?(?: (?:out|with (?:this|that|it)))?|do (?:that|this|it)|(?:is )?(?:that|this|it) (?:be )?possible)$/iu;
/** "It's a moody shot" praises, and "the green" names: neither asks for it. */
const NO_ORDER = /^(?:it|this)(?:['’]?s| is) an? |^the (?:red|green|blue|yellow|orange|pink|purple|black|white|gr[ae]y)s?(?: behind\b.*)?$/iu;
/** "Would you wipe them away?" orders, whatever its verb is. */
const ORDERS = /^(?:[\p{L}]+,? )?(?:let['’]?s|(?:can|could|would|will) (?:u|you|we|someone|somebody|anyone|anybody)) (?!(?:(?:please|pls|kindly) )?(?:believe|imagine|see|tell|show)\b)/iu;
/** "The sun came from behind" tells, and orders nothing. */
const TELLS = /^(?:the|my|our|his|her|it|this|these|they|there|i|we|he|she)\b[^,]*?\b(?:came|was|were|is|are|has|have|had|goes|took|says?|said|gave|loved?|wants?|wanted)\b/iu;
const cutChat = (piece: string): string => {
  let said = piece.trim().replace(ONLY_THE_REST, '$1');
  for (let before = ''; before !== said;) { before = said; said = said.replace(CHAT_BEFORE, '').replace(CHAT_AFTER, '').replace(/[\s,.!?…]+$/u, ''); }
  return said;
};

/**
 * The wishes of a message of several sentences. Strangers tell a story around what they want: what the photo is for, why, who asks.
 * That is no wish, and as a step of its own it would stand under "Not done yet". `split` reads one sentence as if it stood alone,
 * `canDo` says whether Ask can do the words; what it cannot do stays in the person's own words. Null for one sentence, which is read as it always was.
 */
export function wishesOfMessage(text: string, split: (sentence: string) => readonly string[], canDo: (words: string, namesItsPlace: boolean) => boolean): readonly string[] | null {
  const sentences = sentencesOfMessage(text);
  if (sentences.length < 2) return null;
  const wishes: string[] = [], limitsSaidFirst: string[] = [];
  // The shadow on a photographed page belongs to Clean Up a Page, not to the shadows of the photo.
  const isOfAPage = NAMES_A_PAGE.test(text), serves = (words: string, namesItsPlace: boolean): boolean => !(isOfAPage && /\bshadows?\b/iu.test(words)) && canDo(words, namesItsPlace);
  // First the words that name their place or their crop outright, then what Ask can do once the place is clear.
  const inWordsAskKnows = (said: string): string | undefined => {
    const shorter = [...new Set([said, ...REASONS.map(reason => said.replace(reason, '')), REASONS.reduce((left, reason) => left.replace(reason, ''), said)])].filter(Boolean);
    // "It's a dark photo" is no order for a darker one: where the words mean something else, that comes first.
    const ways = shorter.flatMap(words => meaning(words) === words ? [words, ...saidPlainly(words) ?? []] : [...saidPlainly(words) ?? [], words]);
    return ways.find(words => serves(words, true)) ?? ways.find(words => serves(words, false));
  };
  let spokenOf = null as string | null, saidIn = -1, faultNamed = false;
  for (const [number, sentence] of sentences.entries()) {
    let before = null as string | null, list: string[] = wishes, isLimit = false, isStory = false;
    // "A clean, bright white" is one color.
    for (const piece of split(sentence.replace(/\b(an? (?:clean|soft|light|warm|bright|pale|dark|deep|crisp|pure|nice|simple|plain)), (?=\p{L})/giu, '$1 '))) {
      const said = cutChat(piece);
      if (!said || ASKS_FOR_HELP.test(said)) continue;
      const add = (words: string, to = wishes) => { to.push(words); before = words; list = to; };
      const about = SPEAKS_OF.exec(said) ?? /^(the [\p{L}]+)( behind)\b/iu.exec(said), it = number - saidIn <= 1 ? spokenOf : null;
      if (about) { spokenOf = new RegExp(`^${PHOTO}$`, 'iu').test(about[1]!) ? null : BEHIND.test(about[1]!) || /^ (?:behind|around|in the back)/iu.test(about[2] ?? '') ? 'the background' : about[1]!; saidIn = number; }
      if (it && /^(?:do not|don['’]?t) (?:change|touch) (?:it|that)$/iu.test(said)) { add(said.replace(/(?:it|that)$/iu, it), wishes.length > 0 ? wishes : limitsSaidFirst); isLimit = true; continue; }
      if (HOLDS_BY_ITSELF.test(said)) { before = null; isLimit = true; continue; }
      if (LEAVES_AS_IT_IS.test(said) || /^not the\b/iu.test(said)) { add(said, wishes.length > 0 ? wishes : limitsSaidFirst); if (ONLY_THE_REST.test(piece.trim())) before = null; isLimit = true; continue; }
      // "Brighten the background, like a warmer cream tone instead of this blue-gray" says which color it should have.
      const color = before && /\b(?:background|backdrop|bg)\b/iu.test(before) && INSTEAD.test(said) ? saidPlainly(`make the background ${said.replace(INSTEAD, '').replace(/^more like |\/[\p{L}-]+/giu, '')}`)?.[0] : null;
      if (color && /^make the background [\p{L} -]+$/iu.test(color) && serves(color, true)) { list[list.length - 1] = before = color; continue; }
      if (faultNamed && MEND_THAT.test(said)) continue;
      // Light and warmth for a part no mask finds still go to the whole photo. A blur of all of it would be the opposite of the wish.
      const meant = before?.startsWith('it is too ') && /^(?:dark|dim|flat|dull|blurry|grainy|noisy)$/iu.test(said) ? `it is too ${said}` : it && !about && (it === 'the background' || /^(?:blur|soften)\b|\bwhiter$/iu.test(said)) ? meaning(said).replace(/\b(?:it|them|that)\b/iu, it) : said;
      const makes = before && HOW.test(said) ? MAKES.exec(before)?.[1] : null;
      const whole = makes ? `${makes} ${said}` : meant, goesOn = isLimit && (!hasOwnVerb(said) || !said.includes(' '));
      // "I took this at dusk, with a shadow": what goes on with the story is no wish, unless it says how the photo should be or what is wrong with it.
      const tells = isStory && !hasOwnVerb(said) && !GOAL.test(said) && !/\p{L}er\b/u.test(said) && !FAULT.test(said) && !FAULT_OF_A_PART.test(said) && meaning(said) === said;
      const done = goesOn || tells || NO_ORDER.test(said) && meaning(said) === said ? undefined : inWordsAskKnows(whole);
      const bare = said.replace(WHY, ''), means = meaning(bare) !== bare.replace(GOAL, 'make it ');
      faultNamed ||= done !== undefined && (means || FAULT.test(said));
      if (done) { add(done); isLimit = false; }
      else if (!goesOn && (makes || means || ORDERS.test(piece.trim()) || hasOwnVerb(said) && !TELLS.test(said) && !NO_ORDER.test(said) && !/^(?:black|white|color|cool|clean|open|square|light|warm)\b.* (?:is|are)\b/iu.test(said))) { const told = (makes ? whole : said).replace(WHY, ''); add(told.split(' ').length > 2 ? told : whole); isLimit = false; }
      // "Remove the boxes and the buckets" names two things of one wish.
      else if (before && !/^(?:just|only|like)\b/iu.test(piece.trim()) && NAMES_A_THING.test(said) && !SAYS_HOW_IT_IS.test(said) && !TELLS.test(said)) {
        const at = sentence.indexOf(before), end = sentence.indexOf(said, at + before.length), both = at < 0 || end < 0 ? `${before} and ${said}` : sentence.slice(at, end + said.length);
        if (isLimit || !serves(before, false) || serves(both, true)) list[list.length - 1] = before = both;
        else if (/^(?:the|my|our|his|her|their)\b/iu.test(said)) wishes.push(said);
      } else isStory = true;
    }
  }
  const doses = wishes.map(wish => ALL_OF_IT.test(wish) ? /\bwarm/iu.test(wish) ? 'warm' : /\b(?:bright|light(?:er|en))/iu.test(wish) ? 'bright' : null : null);
  // "A bit brighter, it looks dull": the reason is no second dose. "A lot brighter, it is so dark" measures how dark it is, once.
  const isOnlyWhy = (wish: string, at: number): boolean => {
    const ofAll = FAULT.test(wish);
    return (ofAll || FAULT_OF_A_PART.test(wish)) && MENDED_BY.some(([fault, cure]) => fault.test(wish)
      && (wishes.some(other => !FAULT.test(other) && !FAULT_OF_A_PART.test(other) && cure.test(other) && (ofAll ? !/\b(?:dark|dim|gloomy)\b/iu.test(wish) || /\b(?:bit|little|slightly|touch|tad)\b/iu.test(other) : ALL_OF_IT.test(other) || /\bthem\b/iu.test(other)))
        || ofAll && wishes.slice(0, at).some(other => FAULT.test(other) && fault.test(other))));
  };
  const asked = wishes.filter((wish, at) => (doses[at] === null || doses.indexOf(doses[at]!) === at) && !isOnlyWhy(wish, at));
  return asked.some(wish => !LEAVES_AS_IT_IS.test(wish)) ? [...new Set([...asked, ...limitsSaidFirst])] : null;
}
