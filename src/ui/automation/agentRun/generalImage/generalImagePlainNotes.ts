import { GENERAL_IMAGE_CANVAS_RESULT_COPY as COPY } from './generalImageCanvasResultCopy';

/**
 * Engine notes are written for the engine's own checks and can carry scene-model and measurement vocabulary. The
 * panel shows only what a person can act on: a known internal sentence is translated, any other sentence with
 * internal vocabulary is left to the diagnostic, and the rest passes through unchanged.
 */
const NOT_FOUND = /^No grounded part matched ["“](.+?)["”]\.?$/iu;
const INTERNAL = /\b(?:erosion|eroded|grounded part|grounding|scene model|relative colou?r shift|delta ?e|ssim|psnr)\b/iu;

/** The note in plain words, or null when it is internal bookkeeping with nothing for the person to do. */
export function generalImagePlainNote(note: string | null | undefined): string | null {
  const text = note?.trim().replace(/\s+/g, ' ') ?? '';
  if (!text) return null;
  const missing = text.match(NOT_FOUND);
  if (missing) return COPY.notFoundInPhoto(missing[1]!);
  return INTERNAL.test(text) ? null : text;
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
