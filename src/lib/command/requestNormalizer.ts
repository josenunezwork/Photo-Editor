/**
 * Shared conversational edge normaliser for Ask request matchers.
 *
 * Strips conversational prefixes ("now", "ok", "please", "can you", "i want",
 * "let us") and polite or additive tails ("please", "thanks", "too", "as well")
 * at clause boundaries only, never inside a phrase or across partial words.
 */

export const CONVERSATIONAL_EDGE_FILLER_V1 = Object.freeze({
  leading: Object.freeze(
    "and|also|then|but|so|now|ok|okay|please|actually|can you|could you|would you|will you|i want to|i want|i would like to|i would like|i'd like to|i'd like|let us|let's|lets|just|with|try making it|try making|try to|try".split('|'),
  ),
  trailing: Object.freeze('please|thanks|thank you|thx'.split('|')),
});

const isTryLeading = (word: string): boolean => word === 'try' || word.startsWith('try ');
const LEADING_SORTED = Object.freeze([...CONVERSATIONAL_EDGE_FILLER_V1.leading].sort((a, b) => b.length - a.length));
const LEADING_KEEP_JUST = Object.freeze(LEADING_SORTED.filter(word => word !== 'just'));
const LEADING_KEEP_TRY = Object.freeze(LEADING_SORTED.filter(word => !isTryLeading(word)));
const LEADING_KEEP_JUST_AND_TRY = Object.freeze(LEADING_SORTED.filter(word => word !== 'just' && !isTryLeading(word)));
const TRAILING_SORTED = Object.freeze([...CONVERSATIONAL_EDGE_FILLER_V1.trailing].sort((a, b) => b.length - a.length));

export interface ConversationalEdgeOptionsV1 {
  /** Retains leading "just" for scope matchers where "just the background" means "only the background". */
  readonly keepLeadingJust?: boolean;
  /** Retains leading "try" prefixes when a caller needs the literal leading verb. */
  readonly keepLeadingTry?: boolean;
  /** Retains trailing "too" / "as well" when a caller needs literal tail tokens. */
  readonly keepAdditiveTail?: boolean;
}

/** Lower-cased, whitespace-collapsed text with conversational edge words and edge punctuation removed. */
export function stripConversationalEdgesV1(raw: string, options?: ConversationalEdgeOptionsV1): string {
  const leading = options?.keepLeadingJust && options?.keepLeadingTry
    ? LEADING_KEEP_JUST_AND_TRY
    : options?.keepLeadingJust
      ? LEADING_KEEP_JUST
      : options?.keepLeadingTry
        ? LEADING_KEEP_TRY
        : LEADING_SORTED;
  let rest = raw
    .toLowerCase()
    .replace(/[’‘]/gu, "'")
    .replace(/\s+/gu, ' ')
    .replace(/^[\s,.!?;:]+|[\s,.!?;:]+$/gu, '');
  for (let changed = true; changed && rest.length > 0;) {
    changed = false;
    for (const word of leading) {
      if (rest === word) {
        rest = '';
        changed = true;
        break;
      }
      if (rest.startsWith(`${word} `) || rest.startsWith(`${word},`)) {
        rest = rest.slice(word.length).replace(/^[\s,]+/u, '');
        changed = true;
        break;
      }
    }
    for (const word of TRAILING_SORTED) {
      if (rest === word) {
        rest = '';
        changed = true;
        break;
      }
      if (rest.endsWith(` ${word}`) || rest.endsWith(`,${word}`)) {
        rest = rest.slice(0, -word.length).replace(/[\s,]+$/u, '');
        changed = true;
        break;
      }
    }
    if (!options?.keepAdditiveTail) {
      const withoutAdditiveTail = rest.replace(/(?:[\s,]+(?:too|as well))+$/u, '');
      if (withoutAdditiveTail !== rest && withoutAdditiveTail.length > 0) {
        rest = withoutAdditiveTail;
        changed = true;
      }
    }
  }
  return rest;
}
