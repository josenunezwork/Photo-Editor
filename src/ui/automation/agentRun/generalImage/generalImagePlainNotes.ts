import { GENERAL_IMAGE_CANVAS_RESULT_COPY as COPY } from './generalImageCanvasResultCopy';

/**
 * Engine notes are written for the engine's own checks and can carry scene-model and measurement vocabulary. The
 * panel shows only what a person can act on: a known internal sentence is translated, any other sentence with
 * internal vocabulary is left to the diagnostic, and the rest passes through unchanged.
 */
const NOT_FOUND = /^No grounded part matched ["“](.+?)["”]\.?$/iu;
const INTERNAL = /\b(?:erosion|eroded|grounded part|grounding|scene model|relative colou?r shift|delta ?e|ssim|psnr)\b/iu;

/**
 * Engine words with a plain equivalent are rewritten rather than dropped, so a critic sentence about "crop-2" or
 * "inpainting" still reaches the person, naming an area and a fill.
 */
const PLAIN_WORDS: readonly (readonly [RegExp, string | ((...groups: string[]) => string)])[] = [
  [/\bcrops?[-_ ]?(\d+)\b/giu, (_match, number) => `area ${number}`],
  [/\binpaint(?:ing|ed)?\b/giu, 'fill'],
  [/\bchromatic (?:halo|fringe|fringing|aberration)s?\b/giu, 'coloured edge'],
  [/\bhalo(?:es|s)?\b/giu, 'glow around the edge'],
  [/\b(?:an? )?\d+(?:\.\d+)?\s?px(?:[- ]wide)?\b/giu, 'a thin'],
  [/\bpx\b/giu, 'pixels'],
];

function plainWords(text: string): string {
  let plain = text;
  for (const [pattern, replacement] of PLAIN_WORDS) {
    plain = typeof replacement === 'string' ? plain.replace(pattern, replacement) : plain.replace(pattern, replacement);
  }
  return plain === text ? text : plain.charAt(0).toUpperCase() + plain.slice(1);
}

/** The note in plain words, or null when it is internal bookkeeping with nothing for the person to do. */
export function generalImagePlainNote(note: string | null | undefined): string | null {
  const text = note?.trim().replace(/\s+/g, ' ') ?? '';
  if (!text) return null;
  const missing = text.match(NOT_FOUND);
  if (missing) return COPY.notFoundInPhoto(missing[1]!);
  return INTERNAL.test(text) ? null : plainWords(text);
}

const SHORT_LABEL_LIMIT = 60;

/**
 * A critic sentence as a short label for a try: plain words, its first clause, at most about sixty characters. It is
 * a label beside a thumbnail, never the panel's headline.
 */
export function generalImagePlainShortLabel(note: string | null | undefined): string | null {
  const plain = generalImagePlainNote(note);
  if (!plain) return null;
  const clause = (plain.match(/^.*?[.!?;:](?:\s|$)/u)?.[0] ?? plain).trim().replace(/[.!?;:]$/u, '');
  if (clause.length <= SHORT_LABEL_LIMIT) return clause;
  const cut = clause.slice(0, SHORT_LABEL_LIMIT);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), 40)).trimEnd()}…`;
}

/** The result panel's "what to check": plain, distinct, and at most two lines. */
export const GENERAL_IMAGE_WHAT_TO_CHECK_LIMIT = 2;

/** Whatever is left over the limit waits behind one closed disclosure. */
export const GENERAL_IMAGE_CHECK_BUDGET_COPY = Object.freeze({
  moreToCheck: (count: number) => `More to check (${String(count)})`,
});

export function generalImageWhatToCheck(notes: readonly (string | null | undefined)[]): readonly string[] {
  const plain: string[] = [];
  for (const note of notes) {
    const text = generalImagePlainNote(note);
    if (text && !plain.includes(text)) plain.push(text);
    if (plain.length === GENERAL_IMAGE_WHAT_TO_CHECK_LIMIT) break;
  }
  return plain;
}
