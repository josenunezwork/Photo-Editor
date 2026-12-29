import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { repairAskSpellingV1 } from './spellingRepair';

export type SteeringFollowUpKindV1 =
  | 'undo'
  | 'first'
  | 'reset'
  | 'half'
  | 'double'
  | 'more'
  | 'less'
  | 'much-more'
  | 'much-less';

const IT_IS = "(?:(?:it's|its|that's|thats|this is|it is|that is) )?";
const SMALL_TAIL = '(?: a (?:bit|little|touch|tad)| slightly)?';
const PRONOUN = '(?:it|that|this)';

/** A standalone confirmation can act on the reviewed draft in the active view. */
export function isAskKeepConfirmation(text: string): boolean {
  return /^keep(?: (?:it|that|this)(?: draft)?| the draft)?$/u.test(stripConversationalEdgesV1(text));
}

const REPEAT_NOUN = '(?:edit|look|changes?|adjustments?|treatment|thing)';
/** What lies on a photo and can go to the others as it is. */
const PUT_ON_NOUN = '(?:(?:this |that |the |the same |my )?(?:price(?: sign| tag)?|sign|tag|logo|badge|sticker|words|text))';
const REPEAT_ON_OTHERS_RE = new RegExp(
  `^(?:(?:do|apply|try|use|repeat|copy|put) (?:this|that|it|the same(?: ${REPEAT_NOUN})?)|(?:put|add|copy) ${PUT_ON_NOUN}(?: and ${PUT_ON_NOUN})?|(?:the )?same(?: ${REPEAT_NOUN})?) (?:to|on|for) (?:(?:all (?:of )?)?the others|(?:all (?:of )?)?(?:the |my )?other (?:open )?(?:photos|images|pictures|tabs))$`,
  'u',
);

export function isAskRepeatOnOtherPhotos(text: string): boolean {
  return REPEAT_ON_OTHERS_RE.test(stripConversationalEdgesV1(text));
}

const MUCH_LESS_RE = new RegExp(
  `^(?:${IT_IS}(?:way|far|much) too much|(?:a lot|way|far|much) less(?: of ${PRONOUN})?)$`,
  'u',
);

const BIT_MUCH_RE = new RegExp(
  `^${IT_IS}(?:a )?(?:bit|little|tad|touch) much$`,
  'u',
);

const LESS_RE = new RegExp(
  [
    `^${IT_IS}not (?:quite )?(?:that|this|so|too|as) much$`,
    `^${IT_IS}(?:(?:a (?:bit|little|touch|tad)|slightly) )?too much$`,
    `^(?:(?:a (?:bit|little|touch|tad)|slightly) )?less of ${PRONOUN}$`,
    `^tone (?:${PRONOUN} )?down${SMALL_TAIL}$`,
    `^(?:dial|pull|bring|turn) (?:${PRONOUN} )?(?:back|down)(?: a notch)?${SMALL_TAIL}$`,
    `^take (?:${PRONOUN} )?down(?: a notch)?${SMALL_TAIL}$`,
    `^(?:ease|back) (?:${PRONOUN} )?(?:off|back)(?: (?:on )?${PRONOUN})?${SMALL_TAIL}$`,
  ].join('|'),
  'u',
);

const MUCH_MORE_RE = new RegExp(
  [
    `^(?:(?:make|give(?: me)?) (?:${PRONOUN} )?)?(?:way|a lot|much|far|loads) more(?: of ${PRONOUN})?$`,
    `^(?:go|push ${PRONOUN}|take ${PRONOUN}) (?:way|much|a lot) further$`,
    `^push ${PRONOUN} a lot$`,
  ].join('|'),
  'u',
);

const MORE_RE = new RegExp(
  [
    `^go(?: (?:even|a (?:bit|little|touch|tad)|slightly))? further$`,
    `^(?:push|take) ${PRONOUN}(?: (?:even|a (?:bit|little|touch|tad)|slightly))? further$`,
    `^push ${PRONOUN}(?: (?:up|more|a (?:bit|little|touch|tad)|slightly))?$`,
  ].join('|'),
  'u',
);

/** Matches natural whole-clause steering expressions that adjust the previous change. */
export function readSteeringFollowUpPhraseV1(
  wording: string,
): Readonly<{ kind: SteeringFollowUpKindV1; small: boolean }> | null {
  const cleaned = stripConversationalEdgesV1(repairAskSpellingV1(wording).text);
  if (!cleaned || /\d/u.test(cleaned)) return null;
  if (MUCH_LESS_RE.test(cleaned)) return { kind: 'much-less', small: false };
  if (BIT_MUCH_RE.test(cleaned)) return { kind: 'less', small: false };
  const hasSmallQualifier = /\b(?:a (?:bit|little|touch|tad)|slightly)\b/u.test(cleaned);
  if (LESS_RE.test(cleaned)) return { kind: 'less', small: hasSmallQualifier };
  if (MUCH_MORE_RE.test(cleaned)) return { kind: 'much-more', small: false };
  if (MORE_RE.test(cleaned)) return { kind: 'more', small: hasSmallQualifier };
  return null;
}

type SteeringDirection = -1 | 1;

export type ComparativeSteeringV1 =
  | Readonly<{ axis: 'warmth' | 'lightness' | 'shadow-softness'; direction: SteeringDirection; small: boolean; large?: true }>
  | Readonly<{ axis: 'intensity' }>
  | Readonly<{ axis: 'reverse'; small: boolean }>;

export interface SteeringIntervalV1 {
  readonly lo: number;
  readonly cur: number;
  readonly hi: number;
}

export function readComparativeSteeringV1(wording: string): ComparativeSteeringV1 | null {
  const unqualified = stripConversationalEdgesV1(repairAskSpellingV1(wording).text).replace(/^make it /u, '');
  const scaled = unqualified.replace(/^(?:much|a lot|way|far) /u, '');
  const text = scaled.replace(/^(?:a (?:little |tiny )?(?:bit|little|touch|tad)|slightly) /u, '');
  const small = text !== scaled;
  const strength = scaled !== unqualified && !small ? { small, large: true as const } : { small };
  if (text === 'warmer' || text === 'cooler') return { axis: 'warmth', direction: text === 'warmer' ? 1 : -1, ...strength };
  if (text === 'darker' || text === 'lighter' || text === 'brighter') return { axis: 'lightness', direction: text === 'darker' ? -1 : 1, ...strength };
  if (text === 'softer shadow' || text === 'sharper shadow') return { axis: 'shadow-softness', direction: text === 'softer shadow' ? 1 : -1, ...strength };
  if (text === 'less intense') return { axis: 'intensity' };
  const reverse = /^too far[, ]+back off( slightly| a (?:bit|little))?$/u.exec(text);
  if (reverse) return { axis: 'reverse', small: small || reverse[1] !== undefined };
  return null;
}

/**
 * A comparison with nothing on that side to compare against: no draft the person turned down lies there, only the
 * end of the control. It moves one ordinary step, never halfway to that end ("brighter" is not +4 stops).
 * `photo` is the photo's own value when it lies that way. The first turn back towards it lands between the two,
 * as "darker" after "brighten it" asks for less brightening; asked again, the steps carry on past the photo.
 */
export function stepSteeringValueV1(
  current: number, direction: SteeringDirection, steps: Readonly<{ normal: number; small: number }>,
  amount: Readonly<{ small: boolean; large?: boolean }>, photo: number | null, turnedBackAlready: boolean,
): number {
  const next = current + direction * (amount.small ? steps.small : amount.large ? steps.normal * 2 : steps.normal);
  if (photo === null || amount.large || (photo - current) * direction <= 0 || (next - photo) * direction < 0) return next;
  if (amount.small) return photo;
  return turnedBackAlready ? next : Math.round(current + (photo - current) / 2);
}

/** A comparison discards the half the person has ruled out. An endpoint is an unchanged draft. */
export function bisectSteeringIntervalV1(
  interval: SteeringIntervalV1, direction: SteeringDirection, integer = false,
): SteeringIntervalV1 {
  const quantum = integer ? 1 : 0;
  const lo = direction > 0 ? interval.cur + quantum : interval.lo;
  const hi = direction < 0 ? interval.cur - quantum : interval.hi;
  if (lo > hi) return interval;
  const midpoint = lo + (hi - lo) / 2;
  return { lo, cur: integer ? Math.round(midpoint) : midpoint, hi };
}
