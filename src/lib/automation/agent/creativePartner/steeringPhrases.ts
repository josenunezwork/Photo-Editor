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

export function isAskRepeatOnOtherPhotos(text: string): boolean {
  return /^(?:do|apply|try|use|repeat|copy) (?:this|that|it|the same(?: (?:edit|look|changes?|adjustments?|treatment))?) (?:to|on|for) (?:the others|(?:the )?other (?:open )?(?:photos|images|pictures|tabs))$/u
    .test(stripConversationalEdgesV1(text));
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
  | Readonly<{ axis: 'warmth' | 'lightness' | 'shadow-softness'; direction: SteeringDirection; small: boolean }>
  | Readonly<{ axis: 'intensity' }>
  | Readonly<{ axis: 'reverse'; small: boolean }>;

export interface SteeringIntervalV1 {
  readonly lo: number;
  readonly cur: number;
  readonly hi: number;
}

export function readComparativeSteeringV1(wording: string): ComparativeSteeringV1 | null {
  const unqualified = stripConversationalEdgesV1(repairAskSpellingV1(wording).text).replace(/^make it /u, '');
  const text = unqualified.replace(/^(?:a (?:bit|little|touch|tad)|slightly) /u, '');
  const small = text !== unqualified;
  if (text === 'warmer' || text === 'cooler') return { axis: 'warmth', direction: text === 'warmer' ? 1 : -1, small };
  if (text === 'darker' || text === 'lighter' || text === 'brighter') return { axis: 'lightness', direction: text === 'darker' ? -1 : 1, small };
  if (text === 'softer shadow' || text === 'sharper shadow') return { axis: 'shadow-softness', direction: text === 'softer shadow' ? 1 : -1, small };
  if (text === 'less intense') return { axis: 'intensity' };
  const reverse = /^too far[, ]+back off( slightly| a (?:bit|little))?$/u.exec(text);
  if (reverse) return { axis: 'reverse', small: small || reverse[1] !== undefined };
  return null;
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
