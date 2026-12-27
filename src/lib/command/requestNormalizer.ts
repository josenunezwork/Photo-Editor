/**
 * Shared conversational edge normaliser for Ask request matchers.
 *
 * Strips conversational prefixes ("now", "ok", "please", "can you", "i want",
 * "let us") and polite or additive tails ("please", "thanks", "too", "as well")
 * at clause boundaries only, never inside a phrase or across partial words.
 */

export const CONVERSATIONAL_EDGE_FILLER_V1 = Object.freeze({
  leading: Object.freeze(
    "and|also|then|but|so|now|ok|okay|hi|hey|hello|hi there|please|pls|plz|actually|maybe|can you|could you|would you|will you|can we|could we|can i|could i|would you mind|do you mind|is it possible to|i want to|i want|i need to|i need|i really need|i would like to|i would like|i'd like to|i'd like|i would love to|i would love|i'd love to|i'd love|let us|let's|lets|just|with|try making it|try making|try to|try".split('|'),
  ),
  trailing: Object.freeze('please|pls|plz|thanks|thank you|thx|cheers|for me'.split('|')),
});

const isTryLeading = (word: string): boolean => word === 'try' || word.startsWith('try ');
const LEADING_SORTED = Object.freeze([...CONVERSATIONAL_EDGE_FILLER_V1.leading].sort((a, b) => b.length - a.length));
const LEADING_KEEP_JUST = Object.freeze(LEADING_SORTED.filter(word => word !== 'just'));
const LEADING_KEEP_TRY = Object.freeze(LEADING_SORTED.filter(word => !isTryLeading(word)));
const LEADING_KEEP_JUST_AND_TRY = Object.freeze(LEADING_SORTED.filter(word => word !== 'just' && !isTryLeading(word)));
const TRAILING_SORTED = Object.freeze([...CONVERSATIONAL_EDGE_FILLER_V1.trailing].sort((a, b) => b.length - a.length));

/** Edge punctuation, re-stripped after every filler word so "Make it brighter. Thanks!" ends clean. */
const EDGE_PUNCTUATION_LEADING = /^[\s,.!?;:]+/u;
const EDGE_PUNCTUATION_TRAILING = /[\s,.!?;:]+$/u;
/** Ends a leading filler word: "ok brighten", "ok, brighten", or sentence punctuation then a space ("ok. brighten"). */
const endsLeadingFiller = (rest: string, word: string): boolean => {
  const next = rest.charAt(word.length);
  return next === ' ' || next === ',' || ('.!;'.includes(next) && next !== '' && rest.charAt(word.length + 1) === ' ');
};

export interface ConversationalEdgeOptionsV1 {
  /** Retains leading "just" for scope matchers where "just the background" means "only the background". */
  readonly keepLeadingJust?: boolean;
  /** Retains leading "try" prefixes when a caller needs the literal leading verb. */
  readonly keepLeadingTry?: boolean;
  /** Retains trailing "too" / "as well" when a caller needs literal tail tokens. */
  readonly keepAdditiveTail?: boolean;
}

/** Gerunds following "would/do you mind …" normalized back to base verbs so every reader hears one imperative form. */
const MIND_GERUNDS: Readonly<Record<string, string>> = Object.freeze({
  making: 'make', turning: 'turn', cropping: 'crop', straightening: 'straighten', blurring: 'blur',
  sharpening: 'sharpen', brightening: 'brighten', darkening: 'darken', warming: 'warm', cooling: 'cool',
  removing: 'remove', deleting: 'delete', duplicating: 'duplicate', hiding: 'hide', renaming: 'rename',
  resizing: 'resize', saving: 'save', exporting: 'export', adding: 'add', putting: 'put', giving: 'give',
  lifting: 'lift', recovering: 'recover', reducing: 'reduce', fixing: 'fix', cleaning: 'clean',
  centering: 'center', centring: 'centre', leveling: 'level', levelling: 'level',
});
const MIND_GERUND_LEADING_RE = new RegExp(`^(${Object.keys(MIND_GERUNDS).join('|')})\\b`, 'u');
const MIND_GERUND_PHRASE_RE = new RegExp(`^(?:would|do) you mind (${Object.keys(MIND_GERUNDS).join('|')})\\b`, 'iu');

/** Rewrites "would/do you mind <gerund>" into its base verb before edge-stripping runs. */
export function normalizeMindGerundV1(text: string): string {
  return text.replace(MIND_GERUND_PHRASE_RE, (_m, verb: string) => MIND_GERUNDS[verb.toLowerCase()]!);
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
    .replace(EDGE_PUNCTUATION_LEADING, '')
    .replace(EDGE_PUNCTUATION_TRAILING, '');
  let strippedMind = false;
  for (let changed = true; changed && rest.length > 0;) {
    changed = false;
    for (const word of leading) {
      if (rest === word) {
        rest = '';
        changed = true;
        break;
      }
      if (rest.startsWith(word) && endsLeadingFiller(rest, word)) {
        if (word === 'would you mind' || word === 'do you mind') strippedMind = true;
        rest = rest.slice(word.length).replace(EDGE_PUNCTUATION_LEADING, '');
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
        rest = rest.slice(0, -word.length).replace(EDGE_PUNCTUATION_TRAILING, '');
        changed = true;
        break;
      }
    }
    if (!options?.keepAdditiveTail) {
      const withoutAdditiveTail = rest.replace(/(?:[\s,]+(?:too|as well))+$/u, '').replace(EDGE_PUNCTUATION_TRAILING, '');
      if (withoutAdditiveTail !== rest && withoutAdditiveTail.length > 0) {
        rest = withoutAdditiveTail;
        changed = true;
      }
    }
  }
  if (strippedMind) {
    rest = rest.replace(MIND_GERUND_LEADING_RE, verb => MIND_GERUNDS[verb]!);
  }
  return rest;
}

const NEGATED_COMMAND_RE = /^(?:(?:no|nope),?\s+)?(?:don'?t|do not|never|not|i (?:don'?t|do not) want)\b/u;
const PHOTO_REF = '(?:it|this|that|(?:the|this|that|my) (?:photo|image|picture|pic|shot))';

/**
 * Everyday phrasing for editor commands Ask offers as buttons: demonstratives on layer actions
 * ("delete this layer" -> "delete layer"), photo borders ("a border" -> Canvas Size, not Select > Border),
 * words on the photo, web resizing and smaller file exports. Negated requests return empty so nothing is offered.
 */
export function normalizeEverydayCommandWordsV1(spoken: string): string {
  if (!spoken || NEGATED_COMMAND_RE.test(spoken)) return '';
  const text = spoken.replace(/\b(?:this|that|my|the|current|active) layer\b/gu, 'layer');
  if (/^(?:(?:add|put|place|give(?: it)?|make) )?(?:a )?(?:(?:white|black|thin|thick|small|simple|plain|clean) )?border(?: (?:around|on) (?:it|this|that|(?:the|this|my) (?:photo|image|picture|pic|shot)))?$/u.test(text)) {
    return 'add a border';
  }
  if (new RegExp(`^(?:(?:add|put|place|write|type) )?(?:some |a few )?words on ${PHOTO_REF}$`, 'u').test(text)) {
    return 'add text';
  }
  if (new RegExp(`^(?:resize|scale|size)(?: ${PHOTO_REF})? for (?:a |the |my )?web ?(?:page|site)$`, 'u').test(text)) {
    return 'resize for web';
  }
  if (new RegExp(`^(?:(?:save|export|download)(?: ${PHOTO_REF})? as |make ${PHOTO_REF} )?(?:a )?small(?:er)? file$`, 'u').test(text)) {
    return 'smaller file';
  }
  if (new RegExp(`^(?:save|export|download) ${PHOTO_REF} (?:a (?:little )?(?:bit )?)?smaller(?: (?:so (?:that )?(?:i|we) can |to |for (?:an? |the |my )?)(?:email|e-mail|mail|send|share|upload|post|attach|web(?: ?(?:page|site))?|presentation|report|blog|shop|store|social|message|text)(?: .*)?)?$`, 'u').test(text)) {
    return 'smaller file';
  }
  if (new RegExp(`^make ${PHOTO_REF} (?:a (?:little )?(?:bit )?|much |slightly )?(?:smaller|bigger|larger) (?:so (?:that )?(?:i|we) can |to |for (?:an? |the |my )?)(?:email|e-mail|mail|send|share|upload|post|attach|print(?:ing)?|web(?: ?(?:page|site))?|presentation|report|blog|shop|store|social|message|text)(?: .*)?$`, 'u').test(text)) {
    return 'image size';
  }
  return text;
}
