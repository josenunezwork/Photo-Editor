import { readPlace } from '@/lib/command/values/places';
import { amountOf, isForOwnReaders, isWrapped, plainWords, readPlainWish, sayJob, sayPlainly } from './plainWish';

/**
 * What people type when the last thing is not quite right: "that's too much, now her dress looks orange, bring it back a
 * little". Said again in the few words Ask's follow-ups know: "a little less", "undo that", "the other way", or the
 * sentence before with the new figure in it. Null when it says something of its own.
 */

const PUT_BACK = /\bundo\b|\b(?:put|change|bring|turn|switch|get|set) (?:it|that|this|her|him|them|everything|(?:the|my) [a-z]+) back(?: to)? (?:how|like|the way|to (?:how|what|the way)|as) (?:it|they|she|he|that|things) (?:was|were|looked)\b|\bback (?:to )?(?:how|the way) (?:it|they|she|he) (?:was|were)\b|\b(?:take|get) (?:it|that|this) (?:back |all )?(?:off|away)\b|\bgo back\b(?! (?:a|just|toward|some|half(?:way)?|out|to (?:like |about |around )?\d+)\b)|\blook (?:more |just )?normal\b|\bback to normal\b|\bgive me back the (?:proper|old|original|first)\b|\bsame (?:size|shape|way) (?:it|that) was\b|\bi (?:don't|dont) want (?:it|this)\b(?! (?:too|so|that|to)\b)|\b(?:looked|was|were) (?:fine|better|nicer|good|right|straight) before\b|\bput (?:it|that|this|them|him|her) back(?=$|[.,!?;]| please| like| how| the way)|\bback (?:a step|to (?:just )?one\b)|\bi (?:did(?:n't| not) (?:ask|want)|only wanted|just wanted)\b(?!.*\b(?:bring|less|softer|more|bit)\b)/u;
/** "Take the glow away", "lose the vignette": the step before, by its name. */
const NAMED_AWAY = /\b(?:take|get|lose|drop|remove|skip) the ([a-z]+)(?: (?:away|off|out|again|completely))?(?=$|[.,!?;]| and\b)/u;
const GONE_TOO = /\b(?:gone|missing|disappeared|put .* back|leave|keep|bring .* back)\b/u;
const KEEPS_SOME = /\b(?:still (?:want|need)|not all of it|keep the [a-z]+ [a-z]+ in|only on|on the [a-z]+ only)\b/u;
const OTHER_WAY = /\b(?:other|opposite|wrong) (?:way|direction|side)\b/u;
const TOO_MUCH = /\b(?:way |far |much |a (?:bit|little) )?too (?:much|far|strong|heavy|intense|fake|harsh|blurry|thick|big|large|noisy|grainy|blocky|sharp|crunchy|soft|colorful|crazy|dramatic|loud|chunky)\b|\blooks? (?:so |really |a bit |kinda )?(?:fake|unreal|unnatural|plastic)\b|\bnot so dark at the corners\b|\bnot (?:that|so|as) (?:much|strong|thick|blurry|heavy)\b|\b(?:dial|pull|bring|tone|take|knock|turn|ease) (?:it|that|this) (?:all )?(?:way |right |just )?(?:back|down)\b|\b(?:back|ease) (?:it |that )?off\b|\btake (?:some|a (?:bit|little)) (?:of (?:it|that) )?(?:back|off)\b|\b(?:slightly|a bit|a little|much|way) less\b|\b(?:less (?:of (?:it|that)|strong|[a-z]+)|halve (?:it|that)|closer to how|softer|subtler|gentler|milder|lighter touch|over the top|over ?done|half (?:of )?that)\b/u;
const MORE = /\b(?:more of (?:it|that)|a (?:little|tiny|bit|little bit|tiny bit) more|go on|keep going|even more|(?:push|crank|pump) (?:it|that) (?:up|more|harder|further)|still (?:not enough|too (?:little|weak|small|dark)|(?:way |kinda |kind of |so |a bit |pretty )*(?:tiny|small|weak|little|tilted|crooked))|not enough|barely (?:see|notice|bigger|changed?|any)|(?:can't|cannot|don't) (?:really |even )?(?:see|notice) (?:any|a|the|much)? ?(?:difference|change)|(?:way |much |even |go )?(?:bigger|stronger|larger|higher))\b|(?:^|, )more$/u;
const SIZE_BEFORE = /\b(?:bigger|larger|smaller)\b/u;

const SWAP: Readonly<Record<string, string>> = { left: 'right', right: 'left', clockwise: 'counterclockwise', counterclockwise: 'clockwise' };
const figured = (value: number): string => String(Math.round(value * 10) / 10);
const COLOR = /\b(?:(?:soft|light|pale|dark|warm|off)[- ])*(?:white|black|gray|beige|cream|blue|green|red|pink|yellow|orange|brown|purple|teal|navy)\b/u;

/** A sentence that says a color and nothing else: "no, a warmer gray please", "make the backdrop more like cream". With any other word in it, "add a red hat" would paint the background red. */
const COLOR_TALK = new Set(('white black gray beige cream blue green red pink yellow orange brown purple teal navy soft light pale dark warm off a an the it that this to of in on and or but so no nah nope not now '
  + "wait ok okay hmm well maybe perhaps please just actually instead rather again still too very really more less much pure plain solid bit little touch like with try make made go use do want need have be is was look looks should would could can "
  + "you we i i'd i'll it's that's let's color shade tone one background backdrop behind her him them than darker lighter warmer cooler softer brighter something closer kind sort think prefer change turn for me").split(' '));
const saysOnlyAColor = (text: string): boolean => text.split(/[^a-z']+/u).every(word => word === '' || COLOR_TALK.has(word));

const FORMAT = /\b(?:jpe?g|png|webp|tiff?|pdf|avif)\b/gu;
/** "Put some back", "leave a little color in there": some of what was taken away returns. */
const SOME_BACK = /\b(?:put|bring|leave|keep|give)\b.*\b(?:some|little|bit)\b.*\b(?:back|in)\b|\b(?:put|bring|give) back (?:some|a (?:little|bit|touch))\b/u;

/** What each kind of step looks like when there is too much or too little of it, and how less and more of it are said when "a little less" does not serve. */
interface Kind { readonly step: RegExp; readonly own: readonly string[]; readonly less: RegExp; readonly more: RegExp; /** Its other way is a wish by itself: "lighten it a little" after "darker". */ readonly isPlainStep?: true; readonly sayLess?: string; readonly sayMore?: string }
const KINDS: readonly Kind[] = [
  { step: /\bcool/u, own: ['warmth'], less: /\btoo (?:blue|cold|icy)\b|\bwarm/u, more: /\bstill (?:too )?(?:warm|yellow|orange)\b/u, isPlainStep: true },
  { step: /\bwarm/u, own: ['warmth'], less: /\btoo (?:orange|yellow|warm|hot)\b|\bsunburn\b/u, more: /\bstill (?:too )?(?:cold|blue|cool)\b/u, isPlainStep: true },
  { step: /\b(?:darker|darken)\b/u, own: ['light'], less: /\btoo dark\b|\blighter\b/u, more: /\bstill (?:too )?(?:bright|light)\b/u, isPlainStep: true },
  { step: /\b(?:brighter|brighten|lighter|lighten)\b/u, own: ['light'], less: /\btoo (?:bright|light|white)\b|\b(?:washed|blown) out\b/u, more: /\b(?:still )?too dark\b/u, isPlainStep: true },
  { step: /\bblur\b.*\bbackground\b/u, own: ['sharp', 'blur'], less: /\b(?:sharper|soften it less)\b|\btoo (?:blurry|soft|much)\b|\bless blur/u, more: /\bsoften\b|\bsofter\b|\btoo sharp\b|\bblurrier\b|\bmore blur/u, sayLess: 'blur the background a little', sayMore: 'blur the background more' },
  { step: /\b(?:blur|feather|glow|soften|softer)\b/u, own: ['sharp', 'blur', 'light'], less: /\b(?:sharper|crisper|cleaner|lighter|tight|tighter|fuzzy|milky|halo|less (?:blurry|soft|fuzzy))\b|\btoo (?:blurry|soft|fuzzy|dreamy)\b|\bdream\b/u, more: /\bsoften\b|\bsofter\b|\bblurrier\b|\bhard and\b|\btoo (?:sharp|hard)\b/u },
  { step: /\b(?:sharpen|sharper|clarity)\b/u, own: ['sharp', 'blur'], less: /\b(?:softer|smoother|crunchy|harsh|grain)\b|\btoo sharp\b/u, more: /\bstill\b.*\b(?:blurry|fuzzy|soft)\b|\b(?:blurry|fuzzy|soft) still\b|\bsharper\b/u },
  { step: /\bvignette\b/u, own: ['light'], less: /\b(?:tunnel|too (?:dark|black|heavy|strong))\b|\blighter\b/u, more: /\bdarker\b|\bcan(?:'t|not) see it\b/u },
  { step: /\bgrain\b/u, own: ['light'], less: /\btoo (?:grainy|noisy|rough)\b|\blighter\b|\bsand\w*\b/u, more: /\btoo clean\b|\bmore grain\b|\bless smooth\b/u },
  { step: /\bcontrast\b/u, own: ['contrast', 'pop', 'light'], less: /\bharsh\b(?<!not too harsh)|\bless contrast\b/u, more: /\bflat\b|\bpush it\b|\bmore pop\b/u },
  { step: /\bdown the highlights\b/u, own: ['light'], less: /\btoo (?:dark|dull|flat|gray)\b|\bbright (?:bits|spots|parts) back\b/u, more: /\b(?:still|now)\b.*\b(?:white|bright|glowing|blown)\b|\bglowing\b|\b(?:glare|it|spots|bits|parts) (?:back )?down\b|\bless bright\b/u },
  { step: /\blift the shadows\b/u, own: ['shadows', 'light'], less: /\b(?:washed out|gray and flat|too (?:bright|light|flat))\b/u, more: /\bstill\b.*\bdark\b|\bdark still\b|\bthem more\b/u, sayMore: 'more' },
  { step: /\bsepia\b/u, own: ['light', 'warmth'], less: /\b(?:lighten|less brown|too (?:brown|orange|yellow)|hints?)\b/u, more: /\bmore brown\b/u },
  { step: /\b(?:reduce|less|remove) (?:the )?(?:noise|grain)\b/u, own: ['sharp'], less: /\b(?:plastic|waxy|smeared|losing|lost|washed out)\b/u, more: /\bstill\b.*\b(?:there|grainy|noisy|speckles?|grain)\b|\bgrainy\b|\bclean it up\b/u },
  { step: /\bhaze\b/u, own: ['contrast', 'sharp', 'light'], less: /\bease it back\b|\bpart of the mood\b|\btoo (?:clear|harsh|dark)\b/u, more: /\bstill\b|\bless (?:foggy|hazy)\b|\bclearer\b/u, sayLess: 'reduce the haze a little', sayMore: 'reduce the haze more' },
  { step: /\b(?:take|less|reduce)\b.*\bcolors?\b/u, own: ['saturation'], less: /\btoo (?:gray|dull|pale|much|far)\b|\bcolors? back\b|\bbring some back\b/u, more: /\bstill too (?:colorful|bright|strong)\b/u, sayLess: 'a little more saturated', sayMore: 'less saturated' },
  { step: /\b(?:saturated|saturation|colorful|stronger)\b/u, own: ['saturation', 'light', 'pop'], less: /\b(?:shouting|loud|neon|garish|cartoon|softer)\b|\btoo (?:bright|colorful)\b/u, more: /\bpush it\b|\bstill\b(?!.*\btoo\b)|\bpop\b|\blivelier\b/u },
  { step: /\b(?:posterize|pixelate)\b/u, own: ['sharp', 'light'], less: /\b(?:smaller|flatter|comic|recogni[sz]able|too)\b/u, more: /\b(?:bigger|chunkier|bolder)\b/u },
];

/** The figure a person gives instead: "like 3 px", "make it like 10", "go down to 4". Years are no figures. */
function newFigure(text: string, old: string): string | null {
  const found = [...text.matchAll(/(?<!not |[\d.:])\b(\d+(?:\.\d+)?)(?= ?(px|pixels?|degrees?|°)?(?:\b|$|[.,!?]))(?! (?:is|was) too)/gu)]
    .filter(([figure], index, all) => !(/^(?:1[89]|20)\d\d$/u.test(figure) && !/^\d{4}$/u.test(old)) && (all[index]![2] || new RegExp(`\\b(?:like|to|about|around|maybe|be|just|only|at|try|it) ${figure.replace('.', '\\.')}\\b`, 'u').test(text)));
  return found.at(-1)?.[1] ?? null;
}

export function sayNextPlainly(message: string, last: string): string | null {
  if (message.length > 600 || last.length > 600 || isForOwnReaders(message)) return null;
  const text = plainWords(message), before = plainWords(last);
  if (!before || !isWrapped(message) && text.split(' ').length < 5 || text.length > 400) return null;
  // "Undo that but keep the crop" keeps one step of several, which Ask reads by its steps.
  if (/\bundo\b.*\b(?:but|and) (?:keep|leave)\b/u.test(text)) return null;
  const isTurn = /\b(?:rotate|turn|tilt)\b.*\d/u.test(before), degrees = /(\d+(?:\.\d+)?) ?(?:degrees?|°)/u, turned = degrees.exec(before)?.[1];
  // "Make the logo bigger", "at a higher quality" after a look: a size is no more of that look.
  if (/\b(?:bigger|larger|higher)\b/u.test(text) && !/\b(?:size|big|small|wide|px|border|bigger|smaller|posterize|pixelate|\d)/u.test(before)) return null;
  // Flipped twice is as it was.
  if (/\b(?:flip|mirror)\b/u.test(before) && (OTHER_WAY.test(text) || PUT_BACK.test(text))) return 'undo that';
  if (OTHER_WAY.test(text) && (isTurn || !PUT_BACK.test(text))) {
    const to = degrees.exec(text)?.[1] ?? '1';
    if (/^turn (?:the|my) [a-z]+ \d/u.test(before) && !/\b(?:left|right|clockwise)\b/u.test(before)) return `${degrees.test(text) ? before.replace(turned!, to) : before} to the left`;
    if (!turned || !/\b(?:bit|little|just|back)\b/u.test(text) || Number(turned) % 90 === 0) return 'the other way';
    const side = /\b(?:left|right|clockwise|counterclockwise)\b/u.exec(before)?.[0];
    return side ? before.replace(turned, to).replace(side, SWAP[side]!) : `${before.replace(turned, to)} to the left`;
  }
  // "Leave a little color in her cheeks" is a wish for that place, and never for the whole photo.
  const isColorAtPlace = /\bcolors? (?:back )?(?:in|on|to) (?:the|her|his|their|my) (?!photo|picture|image|whole|rest)[a-z]+/u.test(text);
  const isColorless = /\bblack and white\b|\bsepia\b/u.test(before);
  if (isColorless && !SOME_BACK.test(text) && /\bcolou?rs? (?:back|again)\b|\bback (?:to |in )?(?:the )?(?:full )?colou?r\b/u.test(text) && !/\b(?:some|bit|little)\b/u.test(text)) return 'undo that';
  if (/\b(?:just |plain |only )black and white\b/u.test(text) && saysOnlyAColor(text) && !/\bblack and white\b/u.test(before)) return 'black and white';
  const isLessColor = /\b(?:take|less|reduce)\b.*\bcolors?\b/u.test(before);
  const isNotLast = /\b(warmth|contrast|color|light)\b/u.exec(text)?.[1];
  if (isColorless && isColorAtPlace) return null;
  if (SOME_BACK.test(text) && !(isNotLast && !isColorless && !before.includes(isNotLast)) && !/\b(?:only|just the)\b/u.test(text) && !isLessColor && !/\bcontrast\b/u.test(text)) return 'a little less';
  if (SOME_BACK.test(text) && isLessColor && /\bcolou?r|\bsome back\b/u.test(text)) return 'a little more saturated';
  if (KEEPS_SOME.test(text)) return null;
  // "No, not square", "I don't want it to look like a movie": the look itself was wrong.
  const isLook = /\b(?:cinematic|vintage|black and white|sepia|posterize|pixelate)\b/u.test(before);
  const notThat = /\bnot ([a-z]+)\b/u.exec(text)?.[1], isRefused = !!notThat && notThat.length > 3 && !/^(?:make|want|like|that|this|turn|give)$/u.test(notThat) && before.includes(notThat) && !/\bbackground\b/u.test(before) || isLook && /\b(?:(?:don't|dont|didn't) want it|don't make it|smooth again)\b/u.test(text);
  const named = NAMED_AWAY.exec(text)?.[1];
  const isUndo = isRefused || PUT_BACK.test(text) || named !== undefined && named !== 'background' && before.includes(named) || /\bremove the background\b/u.test(before) && GONE_TOO.test(text) && /^(?:no|nope|nah|wait|oh|oops|why|ugh)\b/u.test(text) || /^hide\b/u.test(before) && /\bi (?:need|want) (?:it|that|the)\b|\bback\b|\bnot hide\b/u.test(text);
  const jobs = readPlainWish(isUndo ? text.replace(new RegExp(PUT_BACK, 'gu'), ', ').replace(/\bundo (?:it|that|this)\b(?: whole thing)?(?: and)?/gu, ', ') : text, true);
  if (isUndo) {
    const next = jobs?.filter(({ place }) => place === null);
    return next && next.length > 0 ? `undo that and make it ${next.map(sayJob).join(' and ')}` : 'undo that';
  }
  // A size, a border, a see-through layer: the sentence before with another figure or color in it.
  const amount = amountOf(text), share = /\b(half|two thirds|three quarters|a third|a quarter)\b/u.exec(text)?.[1];
  const part = share ? { half: 50, 'two thirds': 67, 'three quarters': 75, 'a third': 33, 'a quarter': 25 }[share]! : amount.percent;
  const number = /\d+(?:\.\d+)?(?= ?(?:px|pixels?)\b)/u.exec(before)?.[0];
  const old = number ?? turned, wanted = old ? newFigure(text, old) : null;
  if (old && wanted && wanted !== old) {
    const side = turned ? /\b(?:to the|go|back) (left|right)\b/u.exec(text)?.[1] : undefined, again = last.replace(old, wanted);
    return !side ? again : /\b(?:left|right)\b/u.test(again) ? again.replace(/\b(?:left|right)\b/u, side) : `${again} to the ${side}`;
  }
  if (old && wanted) return last;
  if (number && /\bborder\b/u.test(before)) {
    const by = /\b(?:thicker|wider|bigger|too (?:thin|small))\b/u.test(text) ? 2 : /\b(?:thin(?:ner)?|too (?:thick|wide|big|much)|thick edge|narrow(?:er)?|smaller)\b/u.test(text) ? 0.5 : null;
    if (by && !part) return last.replace(number, figured(Number(number) * by));
  }
  if (number && part && /\bthat\b|\bas\b/u.test(text)) return last.replace(number, figured(Number(number) * part / 100));
  if (/\b(?:transparent|see-through|opacity)\b/u.test(before) && part) return `${before.replace(/\b(?:half|\d+%) ?/u, '')}`.replace(/\b(transparent|see-through)\b/u, `${/\b(?:solid|opaque|visible)\b/u.test(text) ? 100 - part : part}% transparent`);
  const moved = /^(?:move|put|place) ((?:the|my) [a-z]+(?: [a-z]+)?) (?:to|in|on|at)\b/u.exec(before)?.[1], corner = moved ? readPlace(text.replace(/^.*\b(?:i want|put|move|should be)\b/u, '')) : null;
  const thing = /\b(?:the|my) (?:headline|logo|title|text)\b/u.exec(before)?.[0];
  if (thing && /\b(?:transparent|see-through|opacity)\b/u.test(before)) {
    if (/\b(?:fainter|more faded|ghost|more (?:see[- ]?thr\w+|transparent)|can still see|too (?:strong|solid|visible))\b/u.test(text)) return `make ${thing} 75% transparent`;
    if (/\b(?:more (?:solid|visible)|too (?:faint|weak|light)|stronger|(?:can't|cannot|hardly|barely) see|disappear\w*)\b/u.test(text)) return `make ${thing} 25% transparent`;
  }
  if (thing && SIZE_BEFORE.test(before)) {
    const way = /\b(?:smaller|shrink|too (?:big|large|huge)|crowd\w*|down|less|shouting)\b/u.test(text) ? 'smaller' : /\b(?:bigger|larger|still|too small|barely)\b/u.test(text) ? 'bigger' : null;
    if (way) return `make ${thing} ${amount.size === 'small' ? 'a little ' : amount.size === 'large' ? 'much ' : ''}${way}`;
  }
  const side = /\b(left|right|top|bottom)\b/u.exec(before)?.[1], other = side && { left: 'right', right: 'left', top: 'bottom', bottom: 'top' }[side];
  if (side && other && /^select\b/u.test(before) && new RegExp(`\\b(?:the|do|select) ${other}\\b`, 'u').test(text)) return before.replace(side, other);
  const copied = /^duplicate ((?:the|my) [a-z]+)/u.exec(before)?.[1];
  if (copied && /\b(?:put|move|place)\b.*\b(?:copy|one|it)\b/u.test(text) && !/\b(?:under|behind|below|on top)\b/u.test(text)) return `move ${copied}`;
  if (moved && !corner && /\b(?:nudge|move|shift|bring)\b/u.test(text) || moved && /\b(?:nudge|(?:down|up|left|right|in|over) a (?:bit|little|touch)|(?:a bit|a little) (?:down|up|left|right|in))\b/u.test(text)) return `move ${moved}`;
  if (number && /\bpx wide\b/u.test(before) && /\btoo (?:big|wide|large)\b/u.test(text) && !/\bfile\b/u.test(text)) return last.replace(number, String(Math.round(Number(number) * 2 / 3)));
  if (number && /\bpx wide\b/u.test(before) && /\b(?:wider|bigger|larger)\b/u.test(text) && !/\bagain\b/u.test(text)) return last.replace(number, String(Math.round(Number(number) * 1.5)));
  if (/\bpx wide\b/u.test(before) && /\btoo (?:small|tiny|little)\b/u.test(text)) return 'undo that';
  if (/\bhalf (?:the|its) size\b/u.test(before) && /\b(?:smaller|too big)\b/u.test(text) && !part) return 'resize it to 50%';
  if (/\bhalf (?:the|its) size\b/u.test(before) && (/\b(?:bigger|larger|too small)\b/u.test(text) && !part || /\bhalfway\b/u.test(text))) return 'resize it to 75%';
  if (/\b(?:size|big|small|wide)\b/u.test(before) && !SIZE_BEFORE.test(before) && part) return `resize it to ${part}%`;
  if (/\bbackground\b/u.test(before) && COLOR.test(before) && saysOnlyAColor(text) && !/\b(?:don't|do not)\b/u.test(text)) {
    // Said in full, it needs nobody to say it again: "make the background a lighter gray" would lose "lighter".
    if (/^(?:please )?(?:make|change|turn|set) (?:the|my) back(?:ground|drop)\b/u.test(text)) return null;
    // "There's still gray behind her", "a bit whiter": the same once more.
    if (/\bstill\b.*\b(?:gray|there|dark|showing)\b|\bwhiter\b/u.test(text)) return last;
    const colors = [...text.replace(/\bnot (?:pure )?[a-z]+\b|\b[a-z]+ is \w+|\b(?:looks?|too|so|went|still) (?:\w+ )?[a-z]+/gu, ' ').matchAll(new RegExp(COLOR, 'gu'))].map(([color]) => color);
    if (colors.length > 0) return `make the background ${colors.at(-1)!.replace(/^(?:soft|warm) /u, '')}`;
  }
  if (/\bblack and white\b/u.test(text) && !/\b(?:not|don't|keep|except)\b/u.test(text) && saysOnlyAColor(text)) return 'black and white';
  if (/^(?:save|export|download)\b/u.test(before) || /\bfile\b/u.test(text)) {
    if (/\b(?:smaller|too (?:big|large|heavy)|huge)\b/u.test(text)) return 'make the file smaller';
    const format = text.replace(/\b(?:not|instead of|(?:saved|came out)(?: as)?)(?: an?)? \w+/gu, ' ').match(FORMAT)?.[0] ?? text.match(FORMAT)?.at(-1);
    if (format) return `export as ${format}`;
  }
  if (/\bzoom/u.test(before)) {
    const to = /\b\d{2,4}\b/u.exec(text)?.[0];
    return to ? `zoom to ${to}%` : /\b(?:whole|all of it|entire|fit)\b/u.test(text) && !/\bout\b/u.test(text) ? 'fit on screen' : /\b(?:too|back|out|less|smaller)\b/u.test(text) ? 'zoom out' : /\b(?:closer|more|bigger)\b/u.test(text) ? 'zoom in' : null;
  }
  if (/^(?:hide|show)\b/u.test(before) && /\bstill (?:there|visible|showing|hidden|gone)\b/u.test(text)) return last;
  const asked = /\b(?:i want|put|move|should be)\b.*$/u.exec(text)?.[0];
  if (moved && corner && asked) {
    const down = /\b(?:up|top|upper)\b/u.test(asked) ? 'top' : /\b(?:down|bottom|lower)\b/u.test(asked) ? 'bottom' : null, across = /\b(left|right)\b/u.exec(asked)?.[1];
    return `move ${moved} to the ${down && across ? `${down} ${across}` : corner.name}`;
  }
  // "Cool, but can you ..." is praise and not a wish for colder light.
  const praise = /^(?:cool|nice|sweet|hot)[,.!]* (?=but\b|now\b|can\b|thanks\b)/u;
  if (!jobs && praise.test(text)) return text.replace(praise, '').replace(/^but /u, '');
  const kind = KINDS.find(({ step }) => step.test(before));
  // A wish about something else, or at a place, is a step of its own; "sharper" after a blur is less of the blur.
  const isOther = jobs?.some(({ place, quality }) => place !== null && !before.includes(place.split(' ').at(-1)!) && !(/\bvignette\b/u.test(before) && /\b(?:corners|edges)$/u.test(place)) || !quality || !kind?.own.includes(quality)) ?? false;
  // "Too dark now, lighten it a little" already says the step.
  if (kind && !isOther && !(jobs && kind.isPlainStep)) {
    const isOver = /\btoo much\b|\bnot (?:that|so) much\b|\bless(?=$|[.,!?;]| please)/u.test(text);
    const isMore = !isOver && kind.more.test(text) && !kind.less.test(text), isLess = !isMore && (isOver || kind.less.test(text) || !jobs && TOO_MUCH.test(text));
    if (isLess) return kind.sayLess ?? (part === 50 || /\bhalf(?:way)?\b/u.test(text) ? 'half as much' : amount.size === 'large' ? 'much less' : 'a little less');
    if (isMore || !jobs && MORE.test(text)) return kind.sayMore ?? (amount.size === 'small' ? 'a little more' : amount.size === 'large' ? 'much more' : 'more');
  }
  if (jobs) return isWrapped(message) ? jobs.map(sayJob).join(', ') : sayPlainly(message, true);
  if (/^(?:no|nah|nope)\b/u.test(text) && /\b(?:just|only) the\b|\bnot like that\b/u.test(text)) return 'undo that';
  if (SIZE_BEFORE.test(before) && MORE.test(text)) return last;
  if (/\bstraight/u.test(before) && /\b(?:tilted|crooked|slanted)\b/u.test(text)) return last;
  if (TOO_MUCH.test(text)) return part === 50 || /\bhalf(?:way)?\b/u.test(text) ? 'half as much' : amount.size === 'large' ? 'much less' : 'a little less';
  return MORE.test(text) ? 'more' : null;
}
