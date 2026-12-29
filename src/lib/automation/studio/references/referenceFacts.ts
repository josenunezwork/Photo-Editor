/**
 * Reference facts (DT0 of the Designer Team program).
 *
 * A reference image today is reduced to `{digest, role, filename, w, h}` and
 * influences nothing: the Studio never looks at it and no model ever sees it.
 * This module defines what a reference image *is* to the rest of the program —
 * a bounded, locally computed, closed-vocabulary description.
 *
 * It exists for two reasons that pull in the same direction:
 *
 * 1. **Measure, don't perceive.** A VLM cannot read absolute colours or subtle
 *    tonal relationships off pixels. The useful thing to send about a reference
 *    is its numbers, as text, with stated units — not the picture.
 * 2. **Privacy by default.** Facts are derived in the browser and carry no
 *    pixels, so sending them needs no consent. Sending the *image* remains a
 *    separate, itemised consent under the ADR 0023 pattern.
 *
 * The palette here is also the value source `DesignColorSourceV2` indexes with
 * `{ source: 'reference', digest, rank }` — so when a candidate uses a colour
 * "from the reference", it is using a value extracted from the operator's own
 * image rather than one a model invented.
 */
import type { Sha256Hex } from '@/lib/automation/core/digest';

export const REFERENCE_FACTS_V1 = 'reference-facts-v1' as const;

export type ReferenceRoleV1 =
  | 'mood' | 'composition' | 'typography' | 'palette' | 'image-treatment' | 'avoid';
export type ReferenceContrastClassV1 = 'low' | 'medium' | 'high';

export interface ReferencePaletteEntryV1 {
  /** 0 is the most-covering colour; this is the index `DesignColorSourceV2` names. */
  readonly rank: number;
  readonly hex: string;
  /** Share of sampled pixels nearest this entry, in bp of the whole. */
  readonly coverageBp: number;
}

export interface ReferenceLuminanceV1 {
  readonly meanBp: number;
  readonly p05Bp: number;
  readonly p50Bp: number;
  readonly p95Bp: number;
}

export interface ReferenceSaturationV1 {
  /**
   * Mean chroma over the samples at or below `p95ChromaBp` — an upper-trimmed
   * mean, not a plain one. The trim is not a convenience: this record refuses
   * `meanChromaBp > p95ChromaBp`, and a plain mean legitimately exceeds its own
   * 95th percentile on a near-monochrome image carrying one saturated accent,
   * which is an entirely ordinary reference-board image. Clamping a plain mean
   * would be repair, which this program bans; trimming satisfies the invariant
   * by construction. The legend and the model-facing description both name it
   * as trimmed, because a number described as something it is not is worse than
   * no number at all.
   */
  readonly meanChromaBp: number;
  readonly p95ChromaBp: number;
}

export interface ReferenceSaliencyV1 {
  readonly x: number; readonly y: number; readonly width: number; readonly height: number;
}

export interface ReferenceFactsV1 {
  readonly version: typeof REFERENCE_FACTS_V1;
  readonly kind: 'reference-facts';
  /** The reference board item this describes. */
  readonly digest: Sha256Hex;
  readonly role: ReferenceRoleV1;
  readonly width: number;
  readonly height: number;
  /** width/height x 10000; 10000 = square, 17780 = 16:9. */
  readonly aspectBp: number;
  readonly palette: readonly ReferencePaletteEntryV1[];
  readonly luminance: ReferenceLuminanceV1;
  readonly contrastClass: ReferenceContrastClassV1;
  /** Signed: positive is warmer than neutral, negative cooler. bp of a unit ratio. */
  readonly warmthBp: number;
  readonly saturation: ReferenceSaturationV1;
  /** Permille-space box of the dominant subject, or null when none was found. */
  readonly saliency: ReferenceSaliencyV1 | null;
}
