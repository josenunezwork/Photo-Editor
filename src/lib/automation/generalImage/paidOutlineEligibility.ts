/**
 * Which Method subject holds may be offered a paid outline: only an opaque, quiet photo whose free outline was tried
 * and failed. Tokens are the subject refusal reasons as the Method records them (`deriveClassicalSubject`,
 * `assessSubjectMatte`, `resolveLocalObjectSubject` in methodLocalSubject.ts / localObjectSubject.ts), one failure per
 * entry, details joined by "; " (see `isMethodPointCutoutFailure`).
 */

/** The free route answered and could not separate the product. */
export const PAID_OUTLINE_ELIGIBLE_TOKENS: ReadonlySet<string> = new Set([
  'not-separated', 'no-subject',
  // A quiet studio backdrop the product blends into: the same outline failure as not-separated, named by its cause.
  'low-contrast',
  // Object-model refusals of its own matte.
  'model-unsure', 'edge-disagreement', 'implausible-subject-size', 'contradicts-classical-mask',
]);

/**
 * Never eligible, listed so the table is explicit. A busy scene, a person or animal, several products or a frame crop is
 * not an outline problem; source alpha already is the outline; an unavailable local model means the free route has not
 * answered yet.
 */
export const PAID_OUTLINE_INELIGIBLE_TOKENS: ReadonlySet<string> = new Set([
  'person-or-animal', 'more-than-one-product', 'cropped-at-source-frame',
  'local-object-model-unavailable', 'local-segmenter-unavailable',
]);

/** Subject routes whose refusal a paid outline must not answer. */
export const PAID_OUTLINE_INELIGIBLE_ROUTES: ReadonlySet<string> = new Set(['busy-scene', 'mark-evidence', 'source-alpha']);

function eligibleToken(token: string): boolean {
  // `maskSanity` writes its coverage refusal with numbers ("mask covers 0.0012 of the frame (< 0.002)").
  return PAID_OUTLINE_ELIGIBLE_TOKENS.has(token) || token.startsWith('mask covers');
}

/** True only when every token of every failure is an outline refusal and the route allows it. */
export function paidOutlineEligible(failures: readonly string[], subjectRoute: string | null | undefined): boolean {
  if (!failures.length) return false;
  if (subjectRoute && PAID_OUTLINE_INELIGIBLE_ROUTES.has(subjectRoute)) return false;
  return failures.every(failure => {
    const tokens = failure.split('; ');
    return tokens.length > 0 && tokens.every(token => eligibleToken(token.trim()));
  });
}
