import { GENERAL_IMAGE_CANVAS_RESULT_COPY as COPY } from './generalImageCanvasResultCopy';

/**
 * Engine notes are written for the engine's own checks and can carry scene-model and measurement vocabulary. The
 * panel shows only what a person can act on: a known internal sentence is translated, any other sentence with
 * internal vocabulary is left to the diagnostic, and the rest passes through unchanged.
 */
const NOT_FOUND = /^No grounded part matched ["“](.+?)["”]\.?$/iu;
const INTERNAL = /\b(?:erosion|eroded|grounded part|grounding|scene model|relative colou?r shift|delta ?e|ssim|psnr)\b/iu;

/**
 * Engine words with a plain equivalent, for a try's short label only: "crop-2" names an area, "inpainting" a fill, and
 * a pixel width before an edge word reads as "thin". Any other pixel figure keeps its number ("12 pixels"), so an
 * instruction such as "shift the logo 12px left" stays exact. Other plain notes pass through unchanged.
 */
const EDGE_NOUN = '(?:coloured edge|seam|edge|line|outline|border|rim|band|gap|fringe|halo|glow)';
const PLAIN_WORDS: readonly (readonly [RegExp, (...groups: string[]) => string])[] = [
  [/\bcrops?[-_ ]?(\d+)\b/giu, (_match, number) => `area ${number!}`],
  [/\binpainting\b/giu, () => 'fill'],
  [/\binpainted\b/giu, () => 'filled'],
  [/\binpaint\b/giu, () => 'fill'],
  [/\bchromatic (?:halo|fringe|fringing|aberration)s?\b/giu, () => 'coloured edge'],
  [new RegExp(`\\b(an?|the) \\d+(?:\\.\\d+)?\\s?px(?:[- ]wide)? (${EDGE_NOUN})\\b`, 'giu'), (_match, article, noun) => `${/^the$/iu.test(article!) ? article! : article!.charAt(0) === 'A' ? 'A' : 'a'} thin ${noun!}`],
  [/\bhalo(?:es|s)?\b/giu, () => 'glow around the edge'],
  [/\b(\d+(?:\.\d+)?)\s?px\b(?:[- ](wide))?/giu, (_match, number, wide) => `${number!} ${number === '1' ? 'pixel' : 'pixels'}${wide ? ' wide' : ''}`],
  [/\bpx\b/giu, () => 'pixels'],
];

function plainWords(text: string): string {
  let plain = text;
  for (const [pattern, replacement] of PLAIN_WORDS) plain = plain.replace(pattern, replacement);
  // A label starts with a capital, including one that now starts with a rewritten word ("crop-2" -> "Area 2").
  return plain.charAt(0).toUpperCase() + plain.slice(1);
}

/** The note in plain words, or null when it is internal bookkeeping with nothing for the person to do. */
export function generalImagePlainNote(note: string | null | undefined): string | null {
  const text = note?.trim().replace(/\s+/g, ' ') ?? '';
  if (!text) return null;
  const missing = text.match(NOT_FOUND);
  if (missing) return COPY.notFoundInPhoto(missing[1]!);
  return INTERNAL.test(text) ? null : text;
}

const SHORT_LABEL_LIMIT = 60;

/**
 * A critic sentence as a short label for a try: engine words made plain, its first clause, at most about sixty
 * characters. It is a label beside a thumbnail, never the panel's headline.
 */
export function generalImagePlainShortLabel(note: string | null | undefined): string | null {
  const kept = generalImagePlainNote(note);
  if (!kept) return null;
  const plain = plainWords(kept);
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
