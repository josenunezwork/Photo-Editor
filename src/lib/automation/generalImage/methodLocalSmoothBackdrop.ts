import { smoothBackdropCutout, type SmoothBackdropRefusal } from '@/lib/marketplace/smoothBackdropCutout';
import { maskSanity } from '@/lib/marketplace/subject';
import { measureMaxSourceEdgeContact } from '@/lib/marketplace/qualification';
import { assessSubjectMattePlacementV1 } from '@/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement';
import { upsampleAlpha8Bilinear } from '@/lib/selection/subjectMattePreparation';
import { METHOD_CLIPPED_CONTACT } from './methodLocalFraming';
import { countSubjectMattePieces, type deriveClassicalSubject } from './methodLocalSubject';

export const SMOOTH_BACKDROP_ROUTE = 'smooth-backdrop';

/**
 * Refusal token for a studio photo whose product is too close in tone to its backdrop: the frame's outer band is
 * quiet, yet no outline holds across edge levels (or no edge closes around anything). Review groups it apart from a
 * busy room, whose cause is clutter rather than tone.
 */
export const LOW_CONTRAST_REASON = 'low-contrast';

/** Cutout refusals that, behind a quiet backdrop, mean the product's edge is too faint to close an outline. */
const FAINT_OUTLINE_REFUSALS: ReadonlySet<SmoothBackdropRefusal> = new Set(['no-product', 'unstable-outline']);

/**
 * Refusals that mean "no outline was found", from the classical routes and from either local model. Positive evidence
 * (a person, a second product a model saw, a mark, a product cut by the frame) is never in this set.
 */
const NO_OUTLINE_TOKENS: ReadonlySet<string> = new Set(['not-separated', 'no-subject', 'model-unsure', 'edge-disagreement',
  'contradicts-classical-mask', 'implausible-subject-size', 'split-subject', 'subject-prompt-not-found',
  'local-object-model-unavailable', 'local-segmenter-unavailable']);

/**
 * The smooth-backdrop route is the last on-device answer: it runs only for a photo every earlier route refused for want
 * of an outline, so a photo that already passes keeps its matte byte for byte. The busy-scene reader's own
 * `more-than-one-product` counts as "no outline" (it reads a vignette's dark corners as objects); a model's does not.
 */
export function smoothBackdropMayAnswer(refusalReason: string, classical: Pick<ReturnType<typeof deriveClassicalSubject>, 'evidence' | 'hasAlpha'>,
  attemptReasons: readonly (string | null | undefined)[]): boolean {
  if (classical.hasAlpha) return false;
  const busyCount = classical.evidence.route === 'busy-scene' && classical.evidence.reason === 'more-than-one-product'
    && !attemptReasons.includes('more-than-one-product');
  return refusalReason.split('; ').every(token => NO_OUTLINE_TOKENS.has(token) || token.startsWith('mask covers')
    || (busyCount && token === 'more-than-one-product'));
}

export type SmoothBackdropSubject =
  | { readonly status: 'admitted'; readonly alpha: Uint8Array; readonly confidence: number; readonly borderContact: number }
  /** `quietBackdrop`: the frame's outer band is edge-free, so this is a studio photo whose outline could not be closed. */
  | { readonly status: 'refused'; readonly reason: 'not-separated' | 'more-than-one-product' | 'cropped-at-source-frame'; readonly quietBackdrop: boolean;
    /** Many edges lie off the product's contour: clutter, which a quiet outer band alone does not rule out. */
    readonly clutter?: boolean;
    /** Quiet backdrop and no outline that holds: the product is too close in tone to the backdrop (never with `clutter`). */
    readonly lowContrast?: boolean };

/**
 * The product matte at source size, or why not. After the cutout's own leak guards the matte passes the same sanity,
 * frame-contact, interior and one-product checks as a plain-background matte. `cut` is this grid's cutout when the caller has it.
 */
export function deriveSmoothBackdropSubject(source: { width: number; height: number },
  working: { width: number; height: number; data: Uint8Array }, cut = smoothBackdropCutout(working)): SmoothBackdropSubject {
  if ('refusal' in cut) {
    return { status: 'refused', reason: 'not-separated', quietBackdrop: cut.quietBackdrop, ...(cut.refusal === 'stray-edges' ? { clutter: true } : {}),
      ...(cut.quietBackdrop && FAINT_OUTLINE_REFUSALS.has(cut.refusal) ? { lowContrast: true } : {}) };
  }
  const refused = (reason: 'not-separated' | 'more-than-one-product' | 'cropped-at-source-frame') =>
    ({ status: 'refused' as const, reason, quietBackdrop: true });
  const { width, height } = working, { alpha } = cut;
  const sanity = maskSanity(alpha, { width, height });
  const borderContact = Math.max(sanity.borderContact, measureMaxSourceEdgeContact(alpha, { width, height }));
  if (!sanity.sane) return refused('not-separated');
  if (borderContact > METHOD_CLIPPED_CONTACT) return refused('cropped-at-source-frame');
  // The colour-contrast edge grade is not asked: on a low-contrast product it reads a real outline as unsupported, and
  // this matte's contour already lies on linked edges that hold across edge levels.
  if (assessSubjectMattePlacementV1({ width, height, rgba: working.data, subjectAlpha: alpha, method: 'plain-background', hasFace: false }) === 'low') return refused('not-separated');
  if (countSubjectMattePieces(alpha, width, height) > 1) return refused('more-than-one-product');
  return { status: 'admitted', alpha: upsampleAlpha8Bilinear(alpha, width, height, source.width, source.height), confidence: 0.95, borderContact };
}

/**
 * The refusal token a held smooth-backdrop answer reports: `low-contrast` for a quiet studio backdrop whose product is
 * too close in tone to it, otherwise the route's own reason.
 */
export function smoothBackdropRefusalReason(smooth: Extract<SmoothBackdropSubject, { status: 'refused' }>): string {
  return smooth.lowContrast ? LOW_CONTRAST_REASON : smooth.reason;
}
