import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { splitWishes } from './splitWishes';
import { PLACE_ADDITIVE_LEAD_RE, PLACE_ADDITIVE_TAIL_RE, PLACE_SAME_FOR_RE, PLACE_THING_RE, readPlaceChangeFollowUp, readTakeBackFollowUp } from './takeBackFollowUp';
import { isSizeOfSameShape, saysSizeOfPhoto } from './thingBefore';

/** Words before the point: "no, rather 16:9", "hmm, I meant the left one", "oh that is wrong, 10 instead". */
const CHATTER = /^(?:no|nah|nope|hm+|oh|ah|well|wait|rather|better|actually|but|and|then|now|sorry|i(?: am|'m) sorry|thank you|thanks|i (?:meant|mean|said)|(?:that(?:'s| is)|it(?:'s| is)) wrong)(?:[\s,.!]+|$)/u;
const CHATTER_AFTER = /[\s,]+(?:instead|rather|then|now|please|though|thanks)$/u;
/** Says what is wrong, beside a clause that says what to do. */
const REMARK = /^(?:oh |hm+ |sorry |well )*(?:it|that|this|is|i|they|thank|thanks|sorry|no|nah|oh|hm+)\b/u;
const AGAIN = /^(?:(?:do|run|apply|use|try) )?(?:(?:it|that|this|the same|the same thing) )?(?:again|agian|agin|once more|one more time|another time|a second time)$|^(?:the )?same again$|^again the same$|^(?:do )?(?:another|one more)(?: one)?$|^(?:the )?same(?: thing)?$|^repeat(?: (?:it|that|this))?$/u;
const IT = '(?:it|that|this|them|those|everything)';
const TAKE_BACK = new RegExp(`^(?:(?:flip|turn|put|change|set|bring|move|rotate|switch|get) ${IT} back(?: again)?|(?:(?:put|get|bring|change|set|turn) (?:${IT} )?|go )?back to (?:how|what|the way) ${IT} (?:was|were|looked)(?: before)?|(?:take|get) ${IT} (?:away|off|out|back)(?: again)?|(?:nvm|nevermind|never mind)[\\s,]*(?:undo(?: ${IT})?)?|undo(?: ${IT})? again|remove ${IT} again|(?:the |my )?\\p{L}+ back(?: again)?|(?:it (?:was|looked) )?better before|(?:like|as) (?:it was )?before)$`, 'u');
const LEAVE_IT = /^(?:(?:no|oh|ok|okay|well|then)[\s,]+)*(?:nvm|nevermind|never mind)(?:[\s,]+(?:it|that|this|then|thanks|thank you))*$/u;
const SWITCHED = /^(hide|show|lock|unlock|turn on|turn off) ((?:the|my|this|all) .+)$/u;
const SWITCH_BACK: Readonly<Record<string, string>> = { hide: 'show', show: 'hide', lock: 'unlock', unlock: 'lock', 'turn on': 'turn off', 'turn off': 'turn on' };
const SWITCH_IT = new RegExp(`^(hide|show|lock|unlock) ${IT}(?: again)?$|^(turn) ${IT} (on|off)(?: again)?$`, 'u');
const ORDINAL = /^(?:undo|take back|take away|remove|drop) (?:only |just )?the (first|second|third|last) (?:one|thing|step|change|part)$/u;
const TIMES = /^(?:(?:make|do|use) (?:it |that )?)?(twice|double|two times|triple|three times|half)(?: (?:that|it|this|again|as (?:much|big|wide|strong|many|large|high)|of (?:that|it|this)|the (?:size|amount)|that much))?$|^(double|triple|halve) (?:it|that)$/u;
const FACTOR: Readonly<Record<string, number>> = { twice: 2, double: 2, 'two times': 2, triple: 3, 'three times': 3, half: 0.5, halve: 0.5 };
const UNIT = '(?:%|°|percent|px|pixels?|degrees?|points?|pt|cm|mm|inch(?:es)?|stops?|k|mb|kb)';
const BY_SO_MUCH = new RegExp(`^(\\d+(?:\\.\\d+)?) ?${UNIT}? (more|less|wider|bigger|larger|higher|stronger|smaller|narrower|lower|weaker)$`, 'u');
const SMALL_STEP = '(?:(?:just |only )?(?:a )?(?:tiny |little )?(?:bit|little|touch|tad|hair|smidge) |slightly )';
const LARGE_STEP = '(?:(?:way|much|a lot|far) )';
const STEP = new RegExp(`^(?:make (?:it|that) )?(?:(${SMALL_STEP})|(${LARGE_STEP})|even |still )?(more|less|les|bigger|larger|wider|higher|stronger|smaller|narrower|lower|weaker|thinner|thicker)(?: than (?:this|that))?$`, 'u');
const GOES_DOWN = /^(?:less|les|smaller|narrower|lower|weaker|thinner)$/u;
/** "It is too yellow", said once more, asks for less yellow again, not for less of the correction. */
const WISHES_LESS = /\b(?:too|so|is|looks?|less|not|remove|reduce|fix|correct)\b|'s\b/u;
const TOO_MUCH = /^(?:(?:it|that|this|now it)(?:'s| is| looks)? |is |it's )?(?:a (?:bit|little) |far |way |much )?(?:too|not (?:so|that|as)) (\p{L}+)(?: now)?$/u;
const LARGE_WORDS = /^(?:much|strong|big|large|high|heavy|wide|many)$/u;
const SMALL_WORDS = /^(?:weak|small|low|little|narrow|thin|short)$/u;
const DIRECTIONS = [['left', 'right'], ['clockwise', 'counterclockwise'], ['up', 'down'], ['top', 'bottom'], ['horizontally', 'vertically'], ['horizontal', 'vertical'], ['front', 'back'], ['in', 'out']] as const;
const OTHER_WAY = /^(?:(?:go|do|turn|flip|rotate|make|move)(?: it| that)? )?(?:(?:in|to|on) )?(?:the |an? )?(?:other|opposite|wrong) (?:way|direction|side|one)(?: (?:around|round))?$/u;
const DIRECTION = /^(?:(?:go|turn|flip|rotate|move|put|align)(?: it| that)? )?(?:(?:to|on|at|in) )?(?:the )?(left|right|top|bottom|up|down|clockwise|counterclockwise|horizontally|vertically|front|back)(?: (?:one|side|way|direction))?$/u;
/** "Turn it the right way up" names no side. */
const NO_SIDE = /\bright (?:way|size|color|side up)\b/u;
const RATIO = /(\d+(?:\.\d+)?) ?(?::|by|x|×) ?(\d+(?:\.\d+)?)/u;
const FORMAT = /\b(?:jpe?g|png|webp|avif|tiff?|pdf|gif|svg|psd)\b/u;
const COLOR = /\b(?:(?:light|dark|pale|bright|deep|hot|navy|sky) )?(?:red|orange|yellow|green|blue|purple|pink|brown|black|white|gr[ae]y|beige|cream|gold|silver|turquoise|teal)\b/u;
/** No digits of a color such as #336699. */
const NUMBER = /(?<![\p{L}\d:.#])[+-]?\d+(?:\.\d+)?(?![\d:])/gu;
/** Of these there is no part. */
const WHOLE_ONES = /^ ?(?:levels?|colou?rs?|segments?|sides?|slices?|tiles?|steps?|copies)\b/u;
const VALUE_LEAD = /^(?:(?:make|set|change|turn|save|export|use|try|crop|cut|do|resize)(?: (?:it|that|this|them))? )?(?:(?:to|into|as|at|by|in|a|an|with) )*/u;

const round = (value: number): string => String(Number(value.toPrecision(2)) === value || Math.abs(value) < 10 ? Math.round(value * 10) / 10 : Math.round(value));
/** Every figure of the wish, except the two of a shape or digits inside quoted words: "resize it to 1000 by 500" halves both, "crop to 4:5" and 'write "Route 2410"' have none. */
function withFigures(wish: string, change: (value: number) => number): string | null {
  if (/\bcrop\b/u.test(wish) || !NUMBER.test(wish)) { NUMBER.lastIndex = 0; return null; }
  NUMBER.lastIndex = 0;
  const quotes = [...wish.matchAll(/["“”][^"“”]+["“”]|'[^']+'/gu)].map(match => [match.index, match.index + match[0].length] as const);
  let changed = false;
  const next = wish.replace(NUMBER, (said: string, at: number) => {
    if (quotes.some(([start, end]) => at >= start && at < end)) return said;
    changed = true;
    const before = Number(said), exact = change(before), whole = Math.round(exact);
    const after = WHOLE_ONES.test(wish.slice(at + said.length)) ? whole === before ? before + Math.sign(exact - before) : whole : exact;
    return `${said.startsWith('+') && after >= 0 ? '+' : ''}${round(after)}`;
  });
  return changed ? next : null;
}

function withDirection(wish: string, said: string | null): string | null {
  if (NO_SIDE.test(wish)) return null;
  for (const pair of DIRECTIONS) {
    if (said !== null && !(pair as readonly string[]).includes(said)) continue;
    const spoken = new RegExp(`\\b(${pair.join('|')})\\b`, 'gu');
    if (!spoken.test(wish)) continue;
    const other = wish.replace(spoken, word => said ?? (word === pair[0] ? pair[1] : pair[0]));
    return other === wish ? null : other;
  }
  return null;
}

/** "rather 16:9", "no, 900", "as webp instead": the said value in the place of the one before. */
function withValue(said: string, wish: string): string | null {
  const value = said.replace(VALUE_LEAD, '').replace(/ (?:one|ones)$/u, '');
  const whole = (pattern: RegExp): boolean => new RegExp(`^(?:${pattern.source})$`, 'u').test(value);
  if (/\b(?:crop|cut|square)\b/u.test(wish) && isSizeOfSameShape(value, wish)) return null;
  if ((whole(RATIO) || value === 'square') && /\b(?:crop|cut|square)\b/u.test(wish)) return value === 'square' ? 'crop it square' : `crop it to ${value.replace(RATIO, '$1:$2')}`;
  if (whole(FORMAT) && /\b(?:save|export|download)\b/u.test(wish)) return FORMAT.test(wish) ? wish.replace(FORMAT, value) : `${wish} as ${value}`;
  if (whole(COLOR) && COLOR.test(wish)) return wish.replace(COLOR, value);
  const turn = /^(\d+(?:\.\d+)?) ?(?:degrees?|°)(?: (?:to the )?(left|right))?$/u.exec(value);
  if (turn && /\b(?:straighten|rotate|turn|tilt|level)\b/u.test(wish)) return `rotate it ${turn[1]!} degrees${turn[2] ? ` to the ${turn[2]}` : /\b(?:to the )?(left|right)\b/u.exec(wish)?.[1] ? ` to the ${/\b(left|right)\b/u.exec(wish)![1]!}` : ''}`;
  const figure = new RegExp(`^([+-]?\\d+(?:\\.\\d+)?)( ?${UNIT})?(?: (?:wide|high|tall))?$`, 'u').exec(value);
  const old = [...wish.matchAll(NUMBER)];
  if (figure && old.length === 0 && figure[2] && /%|percent/u.test(figure[2]) && !/\bcrop\b/u.test(wish)) {
    return `${wish} ${figure[1]!}${figure[2]}`;
  }
  if (!figure || saysSizeOfPhoto(value, wish) || old.length !== 1 || /\bcrop\b/u.test(wish)) return null;
  const sign = old[0]![0].startsWith('+') && !/^[+-]/u.test(figure[1]!) ? '+' : '';
  return wish.replace(new RegExp(`(?<![\\p{L}\\d:.#])[+-]?\\d+(?:\\.\\d+)?(${figure[2] ? ` ?${UNIT}\\b` : '(?!)'})?`, 'u'), `${sign}${figure[1]!}${figure[2] ?? ''}`);
}

/** "And the shoes too", "the same for the logo", "and the grass greener": the same job for another thing. */
function forAnotherThing(raw: string, wish: string): string | null {
  const said = raw.trim().toLowerCase().replace(/[.!?]+$/u, '');
  if (!PLACE_ADDITIVE_LEAD_RE.test(said) && !PLACE_ADDITIVE_TAIL_RE.test(said) && !PLACE_SAME_FOR_RE.test(said.replace(PLACE_ADDITIVE_LEAD_RE, ''))) return null;
  const words = said.replace(PLACE_ADDITIVE_LEAD_RE, '').replace(PLACE_ADDITIVE_TAIL_RE, '').replace(PLACE_SAME_FOR_RE, '');
  const other = /^((?:the|my|our|his|her|their) [\p{L}-]+(?: (?:side|half|corner|edge|layer))?)( .+)?$/u.exec(words);
  const thing = PLACE_THING_RE.exec(wish);
  if (!other || !thing || thing[0] === other[1]) return null;
  const how = other[2]?.trim();
  if (!how) return wish.replace(PLACE_THING_RE, other[1]!);
  return /^(?:\p{L}+er|more .+|less .+)$/u.test(how) || COLOR.test(how) ? `${wish.slice(0, thing.index)}${other[1]!} ${how}` : null;
}

function readClause(said: string, wish: string): string | null {
  if (AGAIN.test(said)) return wish;
  const switched = SWITCHED.exec(wish), turned = SWITCH_IT.exec(said);
  if (turned && switched) return turned[1] ? `${turned[1]} ${switched[2]!}` : `turn ${turned[3]!} ${switched[2]!}`;
  if (TAKE_BACK.test(said)) return switched ? `${SWITCH_BACK[switched[1]!]!} ${switched[2]!}` : 'undo that';
  const takeNamedOff = /^(?:take|get) (?:the|that|this) ([\p{L}-]+) (?:off|away|back)(?: again)?$/u.exec(said);
  if (takeNamedOff && wish.includes(takeNamedOff[1]!)) return 'undo that';
  if (/^(?:only |just )?a (?:tiny |small )?(?:hint|touch|bit|trace) of (?:it|that|this)$/u.test(said)) {
    return withFigures(wish, value => value / 2) ?? 'half as much';
  }
  const place = ORDINAL.exec(said)?.[1];
  if (place) {
    const steps = splitWishes(wish), at = place === 'last' ? steps.length - 1 : ['first', 'second', 'third'].indexOf(place);
    return steps.length > 1 && at < steps.length ? `undo that and ${steps.filter((_, index) => index !== at).join(' and ')}` : place === 'last' ? 'undo that' : null;
  }
  const times = TIMES.exec(said);
  if (times && !saysSizeOfPhoto(said, wish)) return withFigures(wish, value => value * FACTOR[times[1] ?? times[2]!]!);
  const more = BY_SO_MUCH.exec(said);
  if (more) return withFigures(wish, value => value + Number(more[1]) * (GOES_DOWN.test(more[2]!) ? -1 : 1) * (value < 0 ? -1 : 1));
  const step = STEP.exec(said);
  const complaint = step ? null : TOO_MUCH.exec(said)?.[1];
  const named = complaint !== null && complaint !== undefined && complaint.length > 3 && wish.includes(complaint.slice(0, 4)) && !WISHES_LESS.test(wish);
  if (step || complaint && (named || LARGE_WORDS.test(complaint) || SMALL_WORDS.test(complaint))) {
    const down = step ? GOES_DOWN.test(step[3]!) : named || LARGE_WORDS.test(complaint!);
    const factor = step?.[2] ? 2 : step?.[1] || !step ? 1.25 : 1.5;
    return withFigures(wish, value => (down ? value / factor : value * factor)) ?? (complaint || /^(?:les|little)\b/u.test(said) ? `a bit ${down ? 'less' : 'more'}` : step && / than (?:this|that)$/u.test(said) ? said.replace(/ than .+$/u, '') : null);
  }
  const moreOfIt = /^(?:(?:a )?(?:bit|little) |much |even )?(more|less) (\p{L}{4,})$/u.exec(said);
  if (moreOfIt && splitWishes(wish).length < 2 && new RegExp(`^(?:make (?:it |the \\p{L}+ )?)?${moreOfIt[2]!}(?: it)?$`, 'u').test(wish)) return `make it a bit ${said.replace(/^(?:a )?(?:bit|little) /u, '')}`;
  if (OTHER_WAY.test(said)) return /\bcrop\b/u.test(wish) && RATIO.test(wish) ? wish.replace(RATIO, '$2:$1') : withDirection(wish, null);
  const direction = DIRECTION.exec(said)?.[1];
  if (direction) return withDirection(wish, direction);
  return withValue(said, wish);
}

/**
 * A sentence that only makes sense after another one, as the whole wish it stands for: "twice that" after "make it 600
 * pixels wide" is "make it 1200 pixels wide". `wish` is the last thing that was asked for. Null when it says something
 * of its own, or when the earlier wish has no such value, side or thing.
 */
export function sayFollowUpInFull(sentence: string, wish: string): string | null {
  const earlier = stripConversationalEdgesV1(wish);
  if (!earlier) return null;
  const takeBack = readTakeBackFollowUp(sentence);
  if (takeBack?.kind === 'take-back') {
    if (takeBack.keepOpen) return null;
    const switched = SWITCHED.exec(earlier);
    return switched && TAKE_BACK.test(stripConversationalEdgesV1(sentence)) ? `${SWITCH_BACK[switched[1]!]!} ${switched[2]!}` : 'undo that';
  }
  if (takeBack?.kind === 'too-much') {
    return withFigures(earlier, value => value / 2) ?? 'half as much';
  }
  const another = forAnotherThing(sentence, earlier) ?? readPlaceChangeFollowUp(sentence, earlier);
  if (another) return another;
  const clauses = sentence.toLowerCase().replace(/[’‘]/gu, "'").split(/[,.;!?]+\s+|\s+but\s+/u).filter(Boolean);
  const spoken = clauses.slice(0, -1).every(clause => REMARK.test(clause.trim())) ? [clauses.at(-1)!, ...clauses.slice(0, -1)]
    : clauses.length > 1 && TOO_MUCH.test(stripConversationalEdgesV1(clauses[0]!)) ? [...clauses.slice(1), clauses[0]!]
      : [sentence.toLowerCase()];
  for (const clause of spoken) {
    let said = stripConversationalEdgesV1(clause);
    for (let before = ''; before !== said;) { before = said; said = stripConversationalEdgesV1(said.replace(CHATTER, '')).replace(CHATTER_AFTER, ''); }
    const full = said ? readClause(said, earlier) : null;
    if (full) return full;
  }
  return null;
}

/** "Never mind" and no word of undoing: after a button nobody pressed there is nothing to take back but the button. */
export const leavesItBe = (sentence: string): boolean => LEAVE_IT.test(stripConversationalEdgesV1(sentence).replace(/[.!]+$/u, ''));

/** Points at something said before and nothing else, so without it there is nothing to do. */
export function onlyGoesOn(sentence: string): boolean {
  const said = stripConversationalEdgesV1(sentence).replace(CHATTER, '');
  return readTakeBackFollowUp(sentence) !== null || AGAIN.test(said) || TIMES.test(said) || OTHER_WAY.test(said) || STEP.test(said) || ORDINAL.test(said) || /^(?:it |that )?(?:is |'s )?(?:too much|too strong|not (?:so|that) (?:much|strong))$/u.test(said);
}
