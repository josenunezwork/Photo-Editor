import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';

export type TakeBackFollowUp =
  | Readonly<{
      kind: 'take-back';
      /** A second wish in the same sentence that stays open after taking back ("keep the cake brighter"). */
      keepOpen: string | null;
    }>
  | Readonly<{
      kind: 'too-much';
      /** Optional trailing remark ("she looks like a ghost now"). */
      reason: string | null;
    }>;

export const ASK_TAKE_BACK_COPY = Object.freeze({
  tookBack: (name: string) => (name ? `Took back ${name}.` : 'Took back the last step.'),
  tookBackWithOpen: (name: string, open: string) =>
    `${name ? `Took back ${name}.` : 'Took back the last step.'} Still open: ${open}.`,
  droppedDraft: 'Dropped the draft.',
  droppedDraftWithOpen: (open: string) => `Dropped the draft. Still open: ${open}.`,
  dropDraftFailed: 'Couldn’t drop the draft right now.',
  undoFailed: 'Couldn’t undo that step right now.',
  nothingToTakeBack: 'Nothing to undo yet. Try “warmer” or “brighter”.',
  nothingToTakeBackWithOpen: (open: string) => `Nothing to undo yet. Still open: ${open}.`,
  loweredStrength: (name: string, percent: number) => `Lowered ${name} to ${percent}%.`,
  nothingToToneDown: 'Nothing to tone down yet.',
  noStrengthToLower: 'The last step has no strength to lower.',
  undoHistory: 'Undo History',
});

/** Turns a History command label into the plain name a person expects ("Add Black & White" -> "Black & White"). */
export function takeBackStepName(label: string | null | undefined): string {
  return (label ?? '').trim().replace(/^(?:Ask:\s+|Add\s+|Apply\s+)/u, '').replace(/[.!?]+$/u, '').trim();
}

const LEAD_IN = /^(?:(?:no|nah|nope|wait|hold on|hang on|actually|oops|whoops|sorry|hmm+|oh|ah|well|ugh|yikes|whoa|ok|okay)(?:[\s,.!]+|$))+/u;
const TAIL_POLITE = /[\s,]+(?:please|pls|plz|thanks|thank you|though|now)$/u;
const IT = '(?:it|that|this|them|those)';

const DIRECT_UNDO_RE = new RegExp(
  [
    `^(?:undo|revert|reverse|roll back)(?: (?:${IT}|last|the last(?: one| step| change| edit)?|what (?:i|you|we)(?: just)? did|everything(?: (?:i|you|we) did)?|all of ${IT}))?(?: again)?$`,
    `^(?:step back|start over|start again|start from scratch|reset(?: (?:${IT}|all|everything))?)$`,
    `^(?:(?:go|put|change|turn|bring|set|switch|flip|move|rotate|take|roll|get) ${IT} back|go back|back one(?: step)?|go back (?:one(?: step)?|a step))(?: again)?$`,
    `^(?:(?:put|change|turn|bring|set|switch|get|go) (?:${IT} )?)?back to (?:(?:how|what|the way) ${IT} (?:was|were|looked)(?: before)?|(?:the )?(?:before|start|beginning|original|first(?: one| draft| edit| look)?|previous(?: one| step)?|earlier(?: one)?))$`,
    `^(?:like|as) (?:it (?:was|looked) )?before$`,
    `^(?:leave|keep) ${IT} (?:alone|as it was|the way it was|how it was)$`,
    `^(?:scratch|scrap|forget|ditch|drop|cancel|lose) ${IT}(?: one| change| edit| step)?$`,
    `^(?:take|get) ${IT} (?:back|off)(?: again)?$`,
    `^(?:remove|drop|delete|take off|get rid of|undo) (?:the|that|this|my) (?:last )?(?:change|edit|step|effect|filter|adjustment|look)(?: again)?$`,
  ].join('|'),
  'u',
);

const MISTAKE_RE = new RegExp(
  [
    `^(?:oops|whoops|my bad|mistake|that was a mistake|wrong|wrong one|wrong button|bad idea|never ?mind|nvm)(?: (?:${IT}|then|thanks|thank you))?$`,
    `^(?:not that|not that one|not this|not this one|not like that|not what i meant|i didn'?t mean (?:that|to do that|to)|didn'?t mean (?:that|to)|didn'?t want (?:that|this)|i don'?t want (?:that|this)|(?:i )?(?:don'?t|do not) like ${IT}(?: anymore| now)?|(?:i )?hate ${IT})$`,
    `^(?:that|it|this) (?:ruined|messed up|wrecked|broke) (?:it|that|the photo|the picture|the image|everything)$`,
    `^(?:(?:that|it|this) (?:looks?|is|'s|got|made it) |looks? )?(?:much |way |even )?(?:worse|awful|terrible|horrible|ruined|messed up)(?: now)?$`,
  ].join('|'),
  'u',
);

/** Color or look terms that contrast an earlier look with the current edit ("the blue was right", "the warmer one was nicer"). */
const CONTRAST_LOOK = '(?:(?:light|dark|pale|bright|deep|warm|cool|soft|muted|vivid|natural) )?(?:red|orange|yellow|green|blue|purple|pink|brown|black|white|gr[ae]y|beige|cream|gold|silver|teal|sepia|noir|bw|black and white|colou?r|warm(?:er)?|cool(?:er)?|bright(?:er)?|dark(?:er)?|light(?:er)?|soft(?:er)?|sharp(?:er)?|natural|vivid|muted)';
const EARLIER_ANCHOR = '(?:first|previous|earlier|original|old|other|prior|one before)';
const BEFORE_TAIL = '(?:before|earlier|the old way)';

/** Every branch requires an explicit before/earlier anchor or a contrasted look comparison so plain praise never matches. */
const PREFER_BEFORE_RE = new RegExp(
  [
    `^(?:the )?${EARLIER_ANCHOR}(?: (?:one|version|edit|look|draft|photo|picture|colou?r))? (?:was|looked) (?:much |way |so |a lot )?(?:better|nicer|right|good|fine|prettier|cleaner|great|best|ok|okay|more natural)(?: ${BEFORE_TAIL})?$`,
    `^(?:it|that|this|he|she|they|(?:the|my|her|his|their) [\\p{L}-]+(?: [\\p{L}-]+)?) (?:was|looked) (?:much |way |so |a lot )?(?:better|nicer|right|fine|good|great|ok|okay|prettier|cleaner|more natural) ${BEFORE_TAIL}$`,
    `^(?:the )?(?:${CONTRAST_LOOK}(?: (?:one|look|version|tone|tint|cast))?|[\\p{L}-]+ one) (?:was|looked) (?:much |way |so |a lot )?(?:better|nicer|right|prettier|cleaner|more natural)$`,
    `^(?:i )?(?:liked|loved|preferred) (?:how it (?:was|looked)|the way it (?:was|looked)|the ${EARLIER_ANCHOR}(?: (?:one|version|look|edit|photo|picture))?|the one before)(?: (?:much |way |a lot )?(?:better|more))?(?: ${BEFORE_TAIL})?$`,
    `^(?:i )?(?:liked|loved|preferred) (?:it|that|this|the photo|the picture|the image|(?:the|my|her|his|their) [\\p{L}-]+(?: [\\p{L}-]+)?)(?: (?:much |way |a lot )?(?:better|more))? ${BEFORE_TAIL}$`,
    `^(?:i )?(?:liked|loved|preferred) the (?:${CONTRAST_LOOK}(?: (?:one|look|version))?|[\\p{L}-]+ one) (?:much |way |a lot )?(?:better|more)$`,
    `^(?:i )?preferred the (?:${CONTRAST_LOOK}(?: (?:one|look|version))?|[\\p{L}-]+ one)$`,
    `^(?:i )?prefer (?:how it (?:was|looked)|the way it (?:was|looked)|the ${EARLIER_ANCHOR}(?: (?:one|version|look))?|(?:it|that|this) ${BEFORE_TAIL})$`,
    `^(?:before|earlier|the old way|the way it was|how it was)(?: (?:was|looked))? (?:much |way |a lot )?(?:better|nicer|right|fine|good|prettier|cleaner|great)$`,
  ].join('|'),
  'u',
);

const STANDALONE_NO_WAIT_RE = /^(?:no,? wait|wait,? no|nope|nah|never ?mind|nvm)$/u;

const TOO_MUCH_HEAD_RE = /^(?:(?:it's|its|that's|thats|this is|it is|that is) )?(?:(?:a (?:bit|little|touch|tad)|slightly|way|far|much|kind of|kinda|a little bit) )?(?:too much|too strong|too intense|too heavy|overdone|over the top|a (?:bit|little) much|not (?:quite )?(?:so|that|as) (?:much|strong))(?=$|[\s,.;!?—-])/u;
/** Detects a replacement edit, value, comparative, or look name in a second clause so take-back never swallows it. */
const EDIT_OR_VALUE_RE = /\d|^(?:make|turn|set|change|crop|rotate|flip|blur|sharpen|brighten|darken|warm|cool|add|remove|delete|erase|save|export|download|select|zoom|resize|put|place|give|keep|leave|try|fix|apply|use|adjust|boost|lift|straighten|enhance|invert|reduce|increase|lower|raise|dial|pull|push|tone|balance|level|tilt|soften|smooth|fade|tint|shift|swap|replace|switch|go|do|show|hide|open|close|copy|paste|fill|paint|draw|clear|flatten|merge|duplicate|center|align|mirror|cut|trim|scale|clean|heal|retouch|saturate|desaturate|let'?s|can you|could you)\b|\b(?:brighter|darker|warmer|cooler|sharper|softer|bluer|greener|redder|more|less|stronger|weaker|lighter|deeper|richer|cleaner|clearer|smaller|bigger|larger|wider|taller|narrower|higher|lower)\b|^(?:sepia|noir|vignette|monochrome|gr[ae]yscale|black and white|bw|square|vintage|matte|cinematic|dramatic|vivid|muted|crisp|grain|glow|clarity|contrast|exposure|shadows|highlights|saturation|vibrance|jpe?g|png|webp)$/u;
const SAME_AS_BEFORE_KEEP_RE = /^(?:keep|leave) (?:it|that|this|the (?:photo|picture|image)) (?:alone|as it was|the way it was|how it was)$/u;

function cleanClause(raw: string): string {
  let text = raw.normalize('NFKC').replace(/[’‘]/gu, "'").trim().toLowerCase().replace(/[.!?]+$/u, '').replace(/\s+/gu, ' ');
  for (let prev = ''; prev !== text;) {
    prev = text;
    text = text.replace(TAIL_POLITE, '').trim();
  }
  return text;
}

function stripLeadIn(text: string): string {
  return text.replace(LEAD_IN, '').trim();
}

function isPureTakeBack(clause: string, allowBareLeadIn = true): boolean {
  if (!clause) return false;
  if (allowBareLeadIn && STANDALONE_NO_WAIT_RE.test(clause)) return true;
  const stripped = stripLeadIn(clause);
  if (!stripped) return false;
  return DIRECT_UNDO_RE.test(stripped) || MISTAKE_RE.test(stripped) || PREFER_BEFORE_RE.test(stripped);
}

/**
 * Reads an everyday follow-up that either takes back a mistake/unwanted change (optionally with a second "but keep ..."
 * wish that stays open) or complains that a strength-bearing step was "too much". Returns null for compliments,
 * replacement edits ("no wait, try sepia"), questions, or photo problems like "too much noise".
 */
export function readTakeBackFollowUp(sentence: string): TakeBackFollowUp | null {
  const raw = sentence.normalize('NFKC').replace(/[’‘]/gu, "'").trim();
  if (!raw || raw.endsWith('?')) return null;
  const cleaned = cleanClause(raw);
  if (!cleaned) return null;

  // 1. Two wishes: "<take back>, but keep <something>" (e.g. "Undo that, but keep the cake brighter").
  const keepSplit = /^(.+?)(?:,?\s+but\s+|,\s+(?:except\s+)?|\s+except\s+)((?:keep|leave)\s+\S.+)$/iu.exec(raw.replace(/[.!?]+$/u, '').trim());
  if (keepSplit) {
    const first = cleanClause(keepSplit[1]!);
    const second = keepSplit[2]!.trim();
    if (!SAME_AS_BEFORE_KEEP_RE.test(cleanClause(second)) && isPureTakeBack(first, false)) {
      return { kind: 'take-back', keepOpen: second };
    }
  }

  // Reversed two wishes: "keep the cake brighter, undo the rest".
  const revSplit = /^((?:keep|leave)\s+\S.+?)(?:,?\s+but\s+|,\s+)(undo\s+(?:that|it|this|the rest|everything)|take\s+(?:that|it)\s+back|change\s+(?:it|that)\s+back|go\s+back)$/iu.exec(raw.replace(/[.!?]+$/u, '').trim());
  if (revSplit && !SAME_AS_BEFORE_KEEP_RE.test(cleanClause(revSplit[1]!))) {
    return { kind: 'take-back', keepOpen: revSplit[1]!.trim() };
  }

  // 2. Single-clause or lead-in + take-back/mistake/prefer-before.
  if (isPureTakeBack(cleaned)) return { kind: 'take-back', keepOpen: null };

  // 3. "Too much" (with optional trailing descriptive remark like "too much, she looks like a ghost now").
  // Must not match "too much noise/glare/grain", nor swallow a replacement value/edit ("too much, try 50%").
  const withoutLead = stripLeadIn(cleaned);
  const tooMuch = TOO_MUCH_HEAD_RE.exec(withoutLead);
  if (tooMuch) {
    const restRaw = withoutLead.slice(tooMuch[0].length).trim();
    if (!restRaw) return { kind: 'too-much', reason: null };
    const pause = /^(?:[,.;!?—]+|-+|because\b)\s*(.*)$/u.exec(restRaw);
    if (pause) {
      const tail = cleanClause(pause[1] ?? '');
      if (!tail) return { kind: 'too-much', reason: null };
      if (isPureTakeBack(tail)) return { kind: 'take-back', keepOpen: null };
      if (!EDIT_OR_VALUE_RE.test(tail)) return { kind: 'too-much', reason: tail };
    }
  }

  // 4. Two clauses where one is a clear take-back and the other is a complaint/remark, never a replacement edit.
  const parts = cleaned.split(/[,.;!?—]+\s+|\s+-\s+/u).map(part => part.trim()).filter(Boolean);
  if (parts.length === 2) {
    const first = parts[0]!, second = parts[1]!;
    if (isPureTakeBack(second) && !EDIT_OR_VALUE_RE.test(stripLeadIn(first))) {
      return { kind: 'take-back', keepOpen: null };
    }
    if (isPureTakeBack(first, false) && !EDIT_OR_VALUE_RE.test(stripLeadIn(second))) {
      return { kind: 'take-back', keepOpen: null };
    }
  }

  return null;
}

/** Shared place-change patterns reused by `sayFollowUpInFull.ts` so both stay in sync. */
export const PLACE_THING_RE = /\b(?:the|my|our|his|her|their|its) (?!same\b|other\b|whole\b)[\p{L}-]+(?: (?:side|half|corner|edge|layer))?\b/u;
export const PLACE_ADDITIVE_LEAD_RE = /^(?:and|now|then|also|plus)[\s,]+(?:also |now )?/u;
export const PLACE_ADDITIVE_TAIL_RE = /[\s,]+(?:too|also|as well)$/u;
export const PLACE_SAME_FOR_RE = /^(?:do |apply )?(?:the )?same (?:thing )?(?:for|on|with|to) /u;

const PLACE_EXCLUDE_NOUN = /^(?:same|other|whole|entire|first|second|third|last|next|previous|earlier|original|old|one|ones|step|steps|change|changes|edit|edits|part|parts|bit|little|touch|tad|hint|lot|much|rest|crop|warmth|brightness|contrast|blur|grain|vignette|sepia|exposure|saturation|vibrance|clarity|sharpness|glow|noise|shadow|shadows|highlight|highlights|color|colour|colors|colours|look|effect|filter|adjustment|black|white)$/u;
const EXCLUSIVE_PLACE_RE = /^(?:(?:now|no|actually|rather|better|try|do|apply|put)(?: (?:it|that|this))?[\s,]+)?(?:only|just)(?: (?:on|to|in|for))? ((?:the|my|our|his|her|their|its) (?:[\p{L}-]+ )?[\p{L}-]+)$/u;
const BARE_QUALITY_RE = /^(?:(?:a )?(?:bit|little|touch|tad|lot|much|slightly) )?(?:brighter|darker|lighter|warmer|cooler|sharper|softer|clearer|cleaner|bluer|greener|redder|yellower|more vivid|less vivid|more saturated|less saturated|black and white|sepia)$/u;
const ON_DEVICE_STEERING_FOLLOW_UP_RE = new RegExp(
  [
    '^undo\\b',
    '^(?:only |just )?a (?:tiny |small )?(?:hint|touch|bit|trace) of (?:it|that|this)$',
    '^(?:(?:it\'s|its|that\'s|thats|it is|that is) )?(?:(?:not (?:quite )?(?:so|that|as) |too )blurry|(?:(?:a (?:bit|little|touch|tad)|slightly|even) )?softer)$',
    '^(?:take|get) (?:the|that|this) (?:vignette|blur|grain|sepia|glow|filter|effect|look|adjustment|crop|warmth|brightness|contrast|saturation|vibrance|clarity|sharpness|shadows|highlights|tint|exposure|noir|monochrome|black and white) (?:off|away|back)(?: again)?$',
  ].join('|'),
  'u',
);

function isValidPlacePhrase(phrase: string): boolean {
  const words = phrase.trim().split(/\s+/u);
  if (words.length < 2 || words.length > 3) return false;
  const head = words.at(-1)!;
  return !PLACE_EXCLUDE_NOUN.test(head) && !(words.length === 3 && PLACE_EXCLUDE_NOUN.test(words[1]!) && head === 'part');
}

function extractPlaceChangeTarget(sentence: string): string | null {
  const said = sentence.normalize('NFKC').replace(/[’‘]/gu, "'").trim().toLowerCase().replace(/[.!?]+$/u, '').replace(/\s+/gu, ' ');
  if (!said) return null;
  const exclusive = EXCLUSIVE_PLACE_RE.exec(said);
  if (exclusive && isValidPlacePhrase(exclusive[1]!)) return exclusive[1]!;
  if (PLACE_ADDITIVE_LEAD_RE.test(said) || PLACE_ADDITIVE_TAIL_RE.test(said) || PLACE_SAME_FOR_RE.test(said.replace(PLACE_ADDITIVE_LEAD_RE, ''))) {
    const words = said.replace(PLACE_ADDITIVE_LEAD_RE, '').replace(PLACE_ADDITIVE_TAIL_RE, '').replace(PLACE_SAME_FOR_RE, '').trim();
    if (/^(?:the|my|our|his|her|their|its) [\p{L}-]+(?: [\p{L}-]+)?$/u.test(words) && isValidPlacePhrase(words)) {
      return words;
    }
  }
  return null;
}

function applyJobToPlace(wish: string, place: string): string | null {
  const cleanedWish = stripConversationalEdgesV1(wish);
  if (!cleanedWish) return null;
  const existingThing = PLACE_THING_RE.exec(cleanedWish);
  if (existingThing) {
    if (existingThing[0] === place || existingThing[0] === cleanedWish) return null;
    return cleanedWish.replace(PLACE_THING_RE, place);
  }
  if (/\b(?:it|them)\b/u.test(cleanedWish)) {
    return cleanedWish.replace(/\b(?:it|them)\b/u, place);
  }
  if (BARE_QUALITY_RE.test(cleanedWish)) return `make ${place} ${cleanedWish}`;
  return `${cleanedWish} on ${place}`;
}

/**
 * Keeps the job of the earlier sentence and moves or extends it to another place:
 * "now the sky too" after "make it brighter" -> "make the sky brighter";
 * "just the legs" after "blur the background" -> "blur the legs".
 */
export function readPlaceChangeFollowUp(sentence: string, wish: string): string | null {
  if (!wish.trim() || extractPlaceChangeTarget(wish) !== null) return null;
  const target = extractPlaceChangeTarget(sentence);
  return target ? applyJobToPlace(wish, target) : null;
}

/**
 * True when a sentence is an on-device follow-up (take-back, strength complaint, place move, or blur/effect steering)
 * that must never open or prompt the image engine.
 */
export function isOnDeviceFollowUpSentence(sentence: string): boolean {
  if (readTakeBackFollowUp(sentence) !== null) return true;
  if (extractPlaceChangeTarget(sentence) !== null) return true;
  const cleaned = cleanClause(sentence);
  return Boolean(cleaned) && ON_DEVICE_STEERING_FOLLOW_UP_RE.test(stripLeadIn(cleaned));
}
