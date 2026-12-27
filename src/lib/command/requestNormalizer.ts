/**
 * Shared conversational edge normaliser for Ask request matchers.
 *
 * Strips conversational prefixes ("now", "ok", "please", "can you", "i want",
 * "let us") and polite or additive tails ("please", "thanks", "too", "as well")
 * at clause boundaries only, never inside a phrase or across partial words.
 */

const GREETING_LEADING = Object.freeze(
  'hi|hey|hello|hi there|hello there|hey there|hi again|good morning|good afternoon|good evening|good day|dear all|excuse me'.split('|'),
);
const THANKS_LEADING_LIST = Object.freeze(
  'thank you so much|thank you very much|thank you again|thank you in advance|thank you|thanks so much|thanks a lot|thanks a million|thanks again|thanks in advance|thanks|many thanks in advance|many thanks'.split('|'),
);
const GREETING_OR_THANKS_SORTED = Object.freeze([...GREETING_LEADING, ...THANKS_LEADING_LIST].sort((a, b) => b.length - a.length));
const GREETING_OR_THANKS_SET = new Set<string>(GREETING_OR_THANKS_SORTED);

export const CONVERSATIONAL_EDGE_FILLER_V1 = Object.freeze({
  leading: Object.freeze([
    ...'and|also|then|but|so|now|ok|okay'.split('|'),
    ...GREETING_LEADING,
    ...THANKS_LEADING_LIST,
    ..."please|pls|plz|actually|maybe|can you|could you|would you|will you|can we|could we|can i|could i|would you mind|do you mind|is it possible to|i want to|i want|i need to|i need|i really need|i would like to|i would like|i'd like to|i'd like|i would love to|i would love|i'd love to|i'd love|let us|let's|lets|just|with|try making it|try making|try to|try".split('|'),
  ]),
  trailing: Object.freeze(
    "please|pls|plz|thanks|thank you|thank you very much|thank you so much|thanks a lot|thanks so much|thanks a million|thanks again|thank you again|thanks in advance|thank you in advance|many thanks in advance|many thanks|much appreciated|have a nice day|have a good day|have a great day|good job|great job|well done|you are great|you're great|bye|goodbye|if possible|if you can|when you have time|thx|cheers|for me".split('|'),
  ),
});

const isTryLeading = (word: string): boolean => word === 'try' || word.startsWith('try ');
const LEADING_SORTED = Object.freeze([...CONVERSATIONAL_EDGE_FILLER_V1.leading].sort((a, b) => b.length - a.length));
const LEADING_KEEP_JUST = Object.freeze(LEADING_SORTED.filter(word => word !== 'just'));
const LEADING_KEEP_TRY = Object.freeze(LEADING_SORTED.filter(word => !isTryLeading(word)));
const LEADING_KEEP_JUST_AND_TRY = Object.freeze(LEADING_SORTED.filter(word => word !== 'just' && !isTryLeading(word)));
const TRAILING_SORTED = Object.freeze([...CONVERSATIONAL_EDGE_FILLER_V1.trailing].sort((a, b) => b.length - a.length));
const TRAILING_SET = new Set<string>(TRAILING_SORTED);

/** Edge punctuation, re-stripped after every filler word so "Make it brighter. Thanks!" ends clean. */
const EDGE_PUNCTUATION_LEADING = /^[\s,.!?;:]+/u;
const EDGE_PUNCTUATION_TRAILING = /[\s,.!?;:]+$/u;
/** A noun right after a greeting or thanks ("thank you card", "good morning sign") means the phrase names that object, not filler. */
const LITERAL_ARTIFACT_NEXT = /^\s+(?:card|note|letter|text|sign|message)s?\b/u;
/** Leading thanks stays attached to an approval ("thanks, that looks great") so a waiting paid picture is not auto-kept. */
const THANKS_LEADING = /^(?:many )?thanks?(?: you)?\b/u;
const APPROVAL_TAIL = /^(?:(?:(?:it|that|this) )?(?:looks? )?(?:perfect|great|good|nice|lovely|beautiful|wonderful|awesome)|(?:i )?(?:love|like) (?:it|this|that))$/u;
/** Text-writing cues keep unquoted ending words whole so "write thank you" or "make it say thank you" keeps "thank you". */
const WRITES_LITERAL_WORDS = /(?:^(?:caption|title)\b|\b(?:write|saying|says?|(?:add|put)(?: a| the)? (?:text(?! layer\b)|words|caption|title|label))\b|(?<!\b(?:the|this|that|a|an|my|its|different|same|what|which) )\btype\b(?! of\b))/iu;
const ENDS_WITH_CLOSING_QUOTE = /["”']$/u;
const protectsTrailingLiteral = (rest: string, tailStart: number): boolean => {
  const before = rest.slice(0, tailStart).replace(EDGE_PUNCTUATION_TRAILING, '');
  return before.length > 0 && !ENDS_WITH_CLOSING_QUOTE.test(before) && WRITES_LITERAL_WORDS.test(before);
};

/** Ends a leading filler word: "ok brighten", "ok, brighten", or sentence punctuation then a space ("ok. brighten"). */
const endsLeadingFiller = (rest: string, word: string): boolean => {
  const next = rest.charAt(word.length);
  if (next === ' ' && GREETING_OR_THANKS_SET.has(word)) {
    const tail = rest.slice(word.length);
    if (LITERAL_ARTIFACT_NEXT.test(tail)) return false;
    if (THANKS_LEADING.test(word) && /^\s+for\b/u.test(tail)) return false;
  }
  return next === ' ' || next === ',' || ('.!;'.includes(next) && next !== '' && rest.charAt(word.length + 1) === ' ');
};

/**
 * An opening that only asks nicely: a greeting, asking whether it is possible, or saying that one wishes. Something must
 * follow it, so a greeting alone stays a greeting. "I think the photo is too yellow" is no opening: it says what is wrong.
 */
const POLITE_OPENING = new RegExp(`^(?:${[
  '(?:hello|hi|hey|good (?:morning|afternoon|evening|day)|excuse me|pardon me|sorry(?: (?:to|for|about) [^,.!]*)?)(?: there| again)?\\s*[,!.]+ (?:and |but |so )?|dear \\w+[,!] ',
  '(?:would|could|can|will) (?:you|we) (?:be so (?:kind|good) as to|please|kindly|maybe|perhaps|possibly|help me(?: to)?(?= \\S+ (?:the|this|that|my|an?|it)\\b)) ',
  '(?:please )(?:would|could|can|will) you |(?:can|could|may) i please ',
  "(?:i was|i am|i'm) (?:just )?(?:wondering|hoping)(?: if| whether| that)? you (?:could|can|would|might) (?:please )?",
  '(?:do you think|would it be possible|is it possible|is there (?:a|any) way|any chance)(?: that| for)? ?(?:you (?:could|can)|to) ',
  "(?:i would|i'd) be (?:so |very |really )?(?:grateful|happy|glad|thankful) if you (?:could|would) ",
  "(?:i would|i'd) (?:really )?like you to |i (?:want|need) you to |(?:i am|i'm) trying to ",
  "(?:when|if) (?:you (?:have|get|can|could|don't mind)|it(?:'s| is) (?:possible|not too much))[^,.!]*, ",
  '(?:please )?(?:be so (?:good|kind) as to|kindly|allow me to|help me(?: to)?(?= \\S+ (?:the|this|that|my|an?|it)\\b)) ',
].join('|')})(?=\\S)`, 'iu');

/** An opening cut off at its comma. It is filler like "thanks", or it would stand in the list of what was not done. */
const OPENING_ALONE = /^(?:excuse me|pardon me|sorry (?:to|for) (?:bother|disturb|trouble|the trouble|bothering|disturbing)\b.*|dear \w+|(?:when|if) (?:you (?:have|get) (?:a|the|some) (?:moment|minute|second|time|chance)|(?:it(?:'s| is) )?not too much (?:trouble|work)|it(?:'s| is) possible))$/u;

/** The words after every polite opening, in the person's own spelling. */
export function stripPoliteOpening(text: string): string {
  let rest = text.trimStart();
  for (let before = ''; before !== rest;) { before = rest; rest = rest.replace(POLITE_OPENING, ''); }
  return rest === text.trimStart() ? text : rest;
}

/**
 * Strips leading greetings and thanks ("Good morning, ", "Hi there, ", "Thanks! ") while keeping literal objects
 * ("thank you card") and approvals ("thanks a lot, that looks great") intact. With `dropWhole`, a clause that is
 * nothing but polite filler becomes "".
 */
export function stripPoliteLead(text: string, dropWhole = false): string {
  let rest = text.trimStart();
  for (let changed = true; changed && rest.length > 0;) {
    changed = false;
    const lower = rest.toLowerCase().replace(/[’‘]/gu, "'");
    const bare = lower.replace(EDGE_PUNCTUATION_TRAILING, '');
    if (dropWhole && (bare === '' || GREETING_OR_THANKS_SET.has(bare) || TRAILING_SET.has(bare) || OPENING_ALONE.test(bare))) {
      return '';
    }
    for (const word of GREETING_OR_THANKS_SORTED) {
      if (lower.startsWith(word) && endsLeadingFiller(lower, word)) {
        const afterLower = lower.slice(word.length).replace(EDGE_PUNCTUATION_LEADING, '');
        if (THANKS_LEADING.test(word) && APPROVAL_TAIL.test(afterLower.replace(EDGE_PUNCTUATION_TRAILING, ''))) {
          return rest === text.trimStart() ? text : rest;
        }
        const after = rest.slice(word.length).replace(EDGE_PUNCTUATION_LEADING, '');
        if (!dropWhole && after.length === 0) return rest === text.trimStart() ? text : rest;
        rest = after;
        changed = true;
        break;
      }
    }
  }
  return rest === text.trimStart() ? text : rest;
}

/** Strips trailing conversational filler ("Thank you so much!", "thanks a lot") while keeping case and literal writing cues intact. */
export function stripPoliteClosing(text: string): string {
  let rest = text.trimEnd();
  for (let changed = true; changed && rest.length > 0;) {
    changed = false;
    const withoutPunct = rest.replace(EDGE_PUNCTUATION_TRAILING, '');
    const lower = withoutPunct.toLowerCase().replace(/[’‘]/gu, "'");
    if (lower.length === 0) break;
    for (const word of TRAILING_SORTED) {
      if (lower === word) break;
      if (lower.endsWith(` ${word}`) || lower.endsWith(`,${word}`) || lower.endsWith(`.${word}`) || lower.endsWith(`!${word}`) || lower.endsWith(`?${word}`)) {
        const tailStart = withoutPunct.length - word.length;
        if (protectsTrailingLiteral(lower, tailStart)) break;
        const next = withoutPunct.slice(0, tailStart)
          .replace(EDGE_PUNCTUATION_TRAILING, '')
          .replace(/(?:[\s,]+and)+$/iu, '')
          .replace(EDGE_PUNCTUATION_TRAILING, '');
        if (next.length === 0) break;
        rest = next;
        changed = true;
        break;
      }
    }
  }
  return rest === text.trimEnd() ? text : rest;
}

/** Why a person wants it. Only the command reader drops it: "for my shop" is what the shop recipes listen for. */
const REASON = /[\s,]+(?:so (?:that|i|it|we|they)|because|since|as i|in case|for (?:my|our|the|a) (?:blog|shop|store|website|site|friend|mother|sister|brother|boss|post|album)|for a moment|for later|right now)\b.*$/u;
export const stripRequestReason = (text: string): string => text.replace(REASON, '');

export interface ConversationalEdgeOptionsV1 {
  /** Retains leading "just" for scope matchers where "just the background" means "only the background". */
  readonly keepLeadingJust?: boolean;
  /** Retains leading "try" prefixes when a caller needs the literal leading verb. */
  readonly keepLeadingTry?: boolean;
  /** Retains trailing "too" / "as well" when a caller needs literal tail tokens. */
  readonly keepAdditiveTail?: boolean;
}

/** Gerunds following "would/do you mind …" or "how about …" normalized back to base verbs so every reader hears one imperative form. */
const MIND_GERUNDS: Readonly<Record<string, string>> = Object.freeze({
  making: 'make', turning: 'turn', cropping: 'crop', straightening: 'straighten', blurring: 'blur',
  sharpening: 'sharpen', brightening: 'brighten', darkening: 'darken', warming: 'warm', cooling: 'cool',
  removing: 'remove', deleting: 'delete', duplicating: 'duplicate', hiding: 'hide', renaming: 'rename',
  resizing: 'resize', saving: 'save', exporting: 'export', adding: 'add', putting: 'put', giving: 'give',
  lifting: 'lift', recovering: 'recover', reducing: 'reduce', fixing: 'fix', cleaning: 'clean',
  centering: 'center', centring: 'centre', leveling: 'level', levelling: 'level',
});
const MIND_GERUND_LEADING_RE = new RegExp(`^(${Object.keys(MIND_GERUNDS).join('|')})\\b`, 'u');
const MIND_GERUND_PHRASE_RE = new RegExp(`^(?:(?:would|do) you mind|how about|what about) (${Object.keys(MIND_GERUNDS).join('|')})\\b`, 'iu');

/** Rewrites "would/do you mind <gerund>" and "how about <gerund>" into its base verb before edge-stripping runs. */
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
  let rest = normalizeMindGerundV1(stripPoliteOpening(raw
    .toLowerCase()
    .replace(/[’‘]/gu, "'")
    .replace(/\s+/gu, ' ')
    .replace(EDGE_PUNCTUATION_LEADING, '')))
    .replace(EDGE_PUNCTUATION_TRAILING, '');
  if (OPENING_ALONE.test(rest)) return '';
  let strippedMind = false;
  for (let changed = true; changed && rest.length > 0;) {
    changed = false;
    // Match whole-string filler first so a shorter leading prefix never half-eats a longer trailing phrase.
    if (leading.includes(rest) || TRAILING_SORTED.includes(rest)) {
      rest = '';
      break;
    }
    for (const word of leading) {
      if (rest.startsWith(word) && endsLeadingFiller(rest, word)) {
        const after = rest.slice(word.length).replace(EDGE_PUNCTUATION_LEADING, '');
        if (THANKS_LEADING.test(word) && APPROVAL_TAIL.test(after)) break;
        if (word === 'would you mind' || word === 'do you mind') strippedMind = true;
        rest = after;
        changed = true;
        break;
      }
    }
    if (rest.length > 0) {
      for (const word of TRAILING_SORTED) {
        if (rest === word) {
          rest = '';
          changed = true;
          break;
        }
        if (rest.endsWith(` ${word}`) || rest.endsWith(`,${word}`)) {
          const tailStart = rest.length - word.length;
          if (protectsTrailingLiteral(rest, tailStart)) break;
          rest = rest.slice(0, tailStart)
            .replace(EDGE_PUNCTUATION_TRAILING, '')
            .replace(/(?:[\s,]+and)+$/u, '')
            .replace(EDGE_PUNCTUATION_TRAILING, '');
          changed = true;
          break;
        }
      }
      if (!options?.keepAdditiveTail) {
        const additiveMatch = /(?:[\s,]+(?:too|as well))+$/u.exec(rest);
        if (additiveMatch && additiveMatch.index > 0 && !protectsTrailingLiteral(rest, additiveMatch.index)) {
          rest = rest.slice(0, additiveMatch.index).replace(EDGE_PUNCTUATION_TRAILING, '');
          changed = true;
        }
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
const PURPOSE_TAIL = '(?:so (?:that )?(?:i|we) can |to |for (?:an? |the |my )?)(?:email|e-mail|mail|send|share|upload|post|attach|print(?:ing)?|web(?: ?(?:page|site))?|presentation|report|blog|shop|store|social|message|text)(?: .*)?';
const SAVE_SMALLER_RE = new RegExp(`^(?:save|export|download) ${PHOTO_REF} (?:a (?:little )?(?:bit )?)?smaller(?: ${PURPOSE_TAIL})?$`, 'u');
const MAKE_RESIZE_FOR_PURPOSE_RE = new RegExp(`^make ${PHOTO_REF} (?:a (?:little )?(?:bit )?|much |slightly )?(?:smaller|bigger|larger) ${PURPOSE_TAIL}$`, 'u');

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
  if (SAVE_SMALLER_RE.test(text)) return 'smaller file';
  if (MAKE_RESIZE_FOR_PURPOSE_RE.test(text)) return 'image size';
  return text;
}
