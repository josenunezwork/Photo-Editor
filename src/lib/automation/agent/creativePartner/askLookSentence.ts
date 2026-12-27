import { creativeAssignmentLookV1 } from './treatmentMapping';

/**
 * Look words and phrases that Ask's on-device "make it …" compiler drafts directly
 * (besides every draftable shipped Look in `creativeAssignmentLookV1`).
 * Kept in `agent-leaf` because `askEverydayWords.ts` cannot import `intentCompiler.ts`
 * (`agent-ask-rules`); `askEverydayWords.test.ts` checks parity against
 * `CREATIVE_ASSIGNMENT_VOCABULARY_V1` and `OP_PRESETS`.
 */
const KNOWN_MAKE_IT_LOOKS: ReadonlySet<string> = new Set([
  'black and white', 'monochrome', 'grayscale', 'greyscale', 'desaturated',
  'high contrast black and white', 'black and white high contrast',
  'high contrast monochrome', 'monochrome high contrast',
  'sepia', 'noir', 'vintage', 'retro', 'faded vintage', 'faded retro', 'washed out vintage',
  'cinematic', 'filmic', 'moody', 'pastel', 'dreamy', 'hdr',
  'golden hour', 'sunset glow', 'golden sunset', 'sunset look',
  'winter', 'autumn', 'night',
  'high key', 'highkey', 'airy', 'airy and bright', 'bright and airy', 'light and airy',
  'low key', 'lowkey',
  'film', 'analog', 'analogue', '35mm', 'analog film', 'analogue film', '35mm film', 'film look',
  'faded', 'fade', 'matte', 'matte fade', 'washed out', 'washed-out',
  'vivid', 'vibrant', 'colorful', 'colourful', 'muted', 'natural',
]);

const PHOTO_REF = '(?:it|this|that|(?:the|this|that|my) (?:photo|image|picture|pic|shot))';
const WISH_AS = `(?:i (?:want|need|would like|would love)|i['’]d (?:like|love)) (${PHOTO_REF}) as`;
const TRAILING_PHOTO_NOUN = / (?:picture|photo|image|pic|shot|one)$/u;
const TRAILING_LOOK_NOUN = / (?:look|style)$/u;
const TRAILING_FILM_NOUN = / film$/u;
const POLITE_TAIL = /((?:,?\s*(?:for me|please|pls|thanks|thank you))+)$/iu;
const NEGATED_PREFIX = /(?:^|[\s,])(?:don['’]?t|do not|never|not)\s+$/iu;

/**
 * Matches "turn it into / change it to / convert it to / I want it as (a/an) <look> (picture|photo|image)".
 * Non-greedy capture stops at the first real clause boundary while keeping internal "and" in
 * look names ("black and white", "bright and airy") intact.
 */
const LOOK_SENTENCE_RE = new RegExp(
  `\\b(?:(?:turn|convert|make) (${PHOTO_REF}) into|(?:change|convert) (${PHOTO_REF}) (?:to|into)|${WISH_AS}) (?:a |an )?([\\p{L}0-9&/ '-]{2,56}?)(?=$|\\s*[,;.!?]|\\s+but\\b|\\s+and\\s+(?!(?:white|bright|airy)\\b))`,
  'giu',
);

function normalizeLookCandidate(raw: string): string {
  const collapsed = raw
    .trim()
    .toLowerCase()
    .replace(/\s+/gu, ' ')
    .replace(TRAILING_PHOTO_NOUN, '')
    .trim();
  return collapsed
    .replace(/\bblack\s*-\s*and\s*-\s*white\b/gu, 'black and white')
    .replace(/\bb\s*(?:&|\/)\s*w\b/gu, 'black and white')
    .replace(/\bbw\b/gu, 'black and white')
    .replace(/\s*&\s*/gu, ' and ');
}

function isDraftableLook(candidate: string): boolean {
  if (KNOWN_MAKE_IT_LOOKS.has(candidate)) return true;
  if (TRAILING_FILM_NOUN.test(candidate)) {
    const base = candidate.replace(TRAILING_FILM_NOUN, '').trim();
    if (base.length > 0 && isDraftableLook(base)) return true;
  }
  const shipped = creativeAssignmentLookV1(candidate);
  return Boolean(shipped?.operations);
}

/**
 * Rewrites "turn it into / change it to / I want it as a <look> picture/photo/image"
 * into "make it <look>" for every look that "make it …" drafts on the device.
 * Non-looks and engine-only styles (like "oil painting" or "snowy mountain") are left untouched.
 */
export function rewriteLookSentenceV1(words: string): string {
  return words.replace(
    LOOK_SENTENCE_RE,
    (match, r1: string | undefined, r2: string | undefined, r3: string | undefined, rawLook: string, offset: number) => {
      if (!(r1 || r2 || r3)) return match;
      if (NEGATED_PREFIX.test(words.slice(0, offset))) return match;
      const tailMatch = POLITE_TAIL.exec(rawLook);
      const tail = tailMatch ? tailMatch[1]! : '';
      const head = tailMatch ? rawLook.slice(0, tailMatch.index) : rawLook;
      const candidate = normalizeLookCandidate(head);
      if (isDraftableLook(candidate)) return `make it ${candidate}${tail}`;
      const withoutLook = candidate.replace(TRAILING_LOOK_NOUN, '').trim();
      if (withoutLook !== candidate && isDraftableLook(withoutLook)) return `make it ${withoutLook}${tail}`;
      return match;
    },
  );
}
