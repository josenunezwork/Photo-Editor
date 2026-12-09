import type { CandidateRankerFn, PixelRect, Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import { computeRing, DEFAULT_MATTE_BAND_PX } from '@/lib/automation/generalImage/matteExpr';
import { scoreLayerCandidate } from '@/lib/automation/generalImage/measuredVerification';
import { measureBoundaryFlux, traceBoundaryFlux } from './boundaryFlux';
import { interiorBlotchDominates, measureRemovalDraftDefects, type RemovalDraftDefectWitness } from './removalFloorTrigger';
import {
  evaluateGeneratedVsLocalDraft,
  GENERATED_SELECTION_MIN_IMPROVEMENT,
  MARK_CONTOUR_LIMIT,
  measureRetainedMarkContour,
  type EvaluateGeneratedVsLocalInput,
  type GeneratedDraftTaskKind,
  type GeneratedSelectionRejectReason,
  type GeneratedVsLocalSelection,
  type TruthFreeDraftSignals,
} from './generatedDraftSelection';

export {
  evaluateGeneratedVsLocalDraft,
  GENERATED_SELECTION_MIN_IMPROVEMENT,
  MARK_CONTOUR_LIMIT,
  measureRetainedMarkContour,
  type EvaluateGeneratedVsLocalInput,
  type GeneratedDraftTaskKind,
  type GeneratedSelectionRejectReason,
  type GeneratedVsLocalSelection,
  type TruthFreeDraftSignals,
};

interface RemovalPatchEvidence {
  readonly before: Raster;
  readonly incumbent: Raster;
  readonly matte: ResolvedMatte;
  readonly core: Uint8Array;
  readonly donorRefused: boolean;
}

/** Scores the selected on-device draft before another model can interpret it. */
export function measuredRemovalNeedsPaidPatch({ before, incumbent, matte, core, donorRefused }: RemovalPatchEvidence): boolean {
  const score = scoreLayerCandidate({ kind: 'removal', before, after: incumbent, matte,
    groundedMarkTargets: [{ id: 'mark', roi: matte.roi, alpha: core }],
  });
  if (score.outsideMatte.violatedPixels || score.personProtection?.violatedPixels) return false;
  const retainedContour = measureRetainedMarkContour(before, incumbent, core, true);
  // Uncovering a stronger edge can restore the substrate's original contrast.
  if (retainedContour !== null && retainedContour > MARK_CONTOUR_LIMIT && retainedContour <= 1) return true;
  if (score.ringMatch?.residualInkChroma?.residualPixels) return true;
  if (donorRefused && score.seam.meanAddedStep > 14) return true;

  // Use the same edge witnesses as local competition. Opposing, high-contrast edges must
  // both break before a texture mismatch can justify sending a patch.
  const witnesses = traceBoundaryFlux(before, matte);
  const { errors } = measureBoundaryFlux(incumbent, witnesses);
  const sourceFlux = measureBoundaryFlux(before, witnesses);
  const broken = [0, 0, 0, 0];
  for (const [index, { face, exterior: [left, right] }] of witnesses.entries()) {
    const contrast = left.reduce((sum, value, channel) => sum + Math.abs(value - right[channel]!), 0) / 3;
    const error = errors[index]!;
    if (contrast >= 24 && 1 - error / contrast < 0.45 && error > sourceFlux.errors[index]! + contrast / 8) broken[face]!++;
  }
  return (broken[0]! >= 3 && broken[1]! >= 3) || (broken[2]! >= 3 && broken[3]! >= 3);
}

export interface PaidPatchShowdown {
  readonly before: Raster;
  readonly incumbent: Raster;
  readonly paid: Raster;
  readonly matte: ResolvedMatte;
  readonly core: Uint8Array;
  readonly layerId: string;
  readonly intent: string;
  readonly taskKind?: GeneratedDraftTaskKind;
  readonly landmarks?: readonly PixelRect[];
  readonly registrationQuality?: EvaluateGeneratedVsLocalInput['registrationQuality'];
  /** The caller measured that the local draft still shows the removed object and the paid draft does not. */
  readonly localShowsObject?: boolean;
  /**
   * The removal witness kinds that flag the local draft when the same witness, on the same matte, calls the paid draft
   * clean. On a quality tie the paid draft then wins: it fixed the defect the call was made for.
   */
  readonly localWitnessDefects?: readonly string[];
  /**
   * measureRemovalDraftDefects of `incumbent` and of `paid`, when the caller already has them. Each must be measured on
   * this showdown's `before`, `matte` (its roi and alpha; the band is not read) and `core`, with or without `advisory`
   * (it adds no kind and no score). A missing one is measured here, only when it is read.
   */
  readonly localWitness?: RemovalDraftDefectWitness;
  readonly paidWitness?: RemovalDraftDefectWitness;
  /** Ignored: selection is decided at $0 on truth-free signals; kept so existing callers compile. */
  readonly rank?: CandidateRankerFn;
  readonly signal: AbortSignal;
}

/**
 * A paid repair wins only when its integrity checks pass and its truth-free quality beats the
 * local draft by the selection margin, or when the local draft still shows the removed object's
 * outline and the paid one does not and only the soft quality margin held it back.
 * No visual ranker is asked; `rankCalls` is always 0.
 */
export async function paidPatchWins(input: PaidPatchShowdown): Promise<Readonly<{ winner: 'paid' | 'local'; rankCalls: number; reason: string }>> {
  const { before, incumbent, paid, core, landmarks, registrationQuality, signal } = input;
  const { roi, alpha } = input.matte;
  if (signal.aborted) return { winner: 'local', rankCalls: 0, reason: 'aborted' };
  // The grounded band's cells may all be editable once the measured mark footprint is completed.
  const adjacent = computeRing(alpha, roi.width, roi.height, 1);
  const band = computeRing(alpha, roi.width, roi.height, DEFAULT_MATTE_BAND_PX)
    .map((coverage, index) => adjacent[index] ? 0 : coverage);
  const matte = { ...input.matte, band };
  const selection = evaluateGeneratedVsLocalDraft({
    taskKind: input.taskKind ?? 'clean-plate',
    before,
    local: incumbent,
    generated: paid,
    matte,
    core,
    landmarks,
    ...(registrationQuality ? { registrationQuality } : {}),
  });
  if (signal.aborted) return { winner: 'local', rankCalls: 0, reason: 'aborted' };
  if (selection.winner === 'paid') return { winner: 'paid', rankCalls: 0, reason: selection.reason };
  // The quality score weighs ring colour and grain; a relit surround can cost the paid draft that margin even when
  // it removed the object the local draft left visible. Only the soft margin is overridden, never a hard rejection.
  const localContour = selection.local.retainedContour, paidContour = selection.paid.retainedContour;
  const measuredHere = localContour !== null && localContour > MARK_CONTOUR_LIMIT
    && paidContour !== null && paidContour <= MARK_CONTOUR_LIMIT;
  if (selection.reason === 'no-measurable-improvement' && (measuredHere || input.localShowsObject === true)) {
    return { winner: 'paid', rankCalls: 0, reason: `object-outline-removed (local ${localContour}, paid ${paidContour})` };
  }
  // The witness flagged the local draft and calls the paid draft clean; only the soft margin held the paid draft back.
  if (selection.reason === 'no-measurable-improvement' && input.localWitnessDefects?.length) {
    return { winner: 'paid', rankCalls: 0, reason: `local-witness-defect (${input.localWitnessDefects.join(', ')})` };
  }
  // A local fill that left a dark or bright blotch over much of the patch (LaMa over an opaque sticker) can score within
  // the margin of a clean paid patch: the quality score reads the ring, not the interior tone. When the paid draft is not
  // measurably worse and the blotch is the local draft's alone, the paid draft wins.
  if (selection.reason === 'no-measurable-improvement' && selection.improvement >= 0) {
    const local = input.localWitness ?? measureRemovalDraftDefects({ before, draft: incumbent, matte, core });
    const kept = input.paidWitness ?? measureRemovalDraftDefects({ before, draft: paid, matte, core });
    if (interiorBlotchDominates(local, kept)) {
      return { winner: 'paid', rankCalls: 0,
        reason: `local-interior-blotch (share ${local.scores.interiorBlotchShare.toFixed(3)}/${kept.scores.interiorBlotchShare.toFixed(3)})` };
    }
  }
  // The outline measure reads only the source step on the core edge, and an edit-gated read can return nothing; a
  // ghost made of the object's kept shadow and a smoothed silhouette is read pairwise instead: how much of what the
  // other draft removed (before minus other) is still in this draft (this minus other), in high-pass so relight
  // does not count.
  if (selection.reason === 'no-measurable-improvement') {
    const retention = measurePairwiseObjectRetention(before, incumbent, paid, roi, core);
    if (retention && localRetainsObject(retention)) {
      const { local, paid: kept } = retention;
      return { winner: 'paid', rankCalls: 0,
        reason: `object-retained-locally (share ${local.share.toFixed(3)}/${kept.share.toFixed(3)}, cos ${local.cosine.toFixed(3)})` };
    }
  }
  return { winner: 'local', rankCalls: 0, reason: selection.reason };
}

/** The local draft keeps a share of the removed object along its shape; the paid draft's leftover does not follow it. */
export const RETAINED_OBJECT_MIN_SHARE = 0.07;
export const RETAINED_OBJECT_MIN_COSINE = 0.2;
const RETAINED_OBJECT_PAID_RATIO = 1.5;
const RETAINED_OBJECT_REACH_PX = 3;
const RETAINED_OBJECT_HIGH_PASS_PX = 12;
const RETAINED_OBJECT_MIN_PIXELS = 64;

export interface ObjectRetention {
  /** <this - other, before - other> / |before - other|^2: the share of the other draft's removal still present. */
  readonly share: number;
  /** The same projection as a cosine: how closely the leftover follows the removed object's shape. */
  readonly cosine: number;
}

export function localRetainsObject(retention: Readonly<{ local: ObjectRetention; paid: ObjectRetention }>): boolean {
  const { local, paid } = retention;
  return local.share >= RETAINED_OBJECT_MIN_SHARE && local.cosine >= RETAINED_OBJECT_MIN_COSINE
    && paid.cosine < RETAINED_OBJECT_MIN_COSINE && local.share >= RETAINED_OBJECT_PAID_RATIO * Math.max(0, paid.share);
}

/** Box-mean high-pass of the RGB channels over the roi (window clamped to the roi). */
function highPassRoi(raster: Raster, roi: PixelRect, radius: number): Float32Array {
  const { width: w, height: h } = roi;
  const out = new Float32Array(w * h * 3);
  const table = new Float64Array((w + 1) * (h + 1));
  for (let c = 0; c < 3; c += 1) {
    table.fill(0);
    for (let y = 0; y < h; y += 1) {
      let row = 0;
      for (let x = 0; x < w; x += 1) {
        row += raster.data[((roi.y + y) * raster.width + roi.x + x) * 4 + c]!;
        table[(y + 1) * (w + 1) + x + 1] = table[y * (w + 1) + x + 1]! + row;
      }
    }
    for (let y = 0; y < h; y += 1) {
      const y0 = Math.max(0, y - radius), y1 = Math.min(h, y + radius + 1);
      for (let x = 0; x < w; x += 1) {
        const x0 = Math.max(0, x - radius), x1 = Math.min(w, x + radius + 1);
        const sum = table[y1 * (w + 1) + x1]! - table[y0 * (w + 1) + x1]! - table[y1 * (w + 1) + x0]! + table[y0 * (w + 1) + x0]!;
        const i = y * w + x;
        out[i * 3 + c] = raster.data[((roi.y + y) * raster.width + roi.x + x) * 4 + c]! - sum / ((x1 - x0) * (y1 - y0));
      }
    }
  }
  return out;
}

/**
 * Pairwise, truth-free object retention on the mark core (grown by 3 px): for each draft, the share and cosine of
 * the other draft's removal signal (before minus other) that remains in it (this minus other). A draft that keeps a
 * faint copy of the object reads a positive share along the object's shape; two clean fills with different texture
 * read near zero both ways. Null when the core is empty or off the roi grid.
 */
export function measurePairwiseObjectRetention(
  before: Raster, local: Raster, paid: Raster, roi: PixelRect, core: Uint8Array,
): Readonly<{ local: ObjectRetention; paid: ObjectRetention }> | null {
  const { width: w, height: h } = roi;
  if (core.length !== w * h || roi.x < 0 || roi.y < 0) return null;
  for (const raster of [before, local, paid]) {
    if (raster.width !== before.width || raster.height !== before.height
      || roi.x + w > raster.width || roi.y + h > raster.height) return null;
  }
  const seed = new Uint8Array(w * h);
  for (let i = 0; i < seed.length; i += 1) seed[i] = core[i]! >= 128 ? 1 : 0;
  const region = computeRing(core, w, h, RETAINED_OBJECT_REACH_PX);
  let pixels = 0;
  for (let i = 0; i < region.length; i += 1) if (seed[i] || region[i]) pixels += 1;
  if (pixels < RETAINED_OBJECT_MIN_PIXELS) return null;
  const b = highPassRoi(before, roi, RETAINED_OBJECT_HIGH_PASS_PX);
  const l = highPassRoi(local, roi, RETAINED_OBJECT_HIGH_PASS_PX);
  const p = highPassRoi(paid, roi, RETAINED_OBJECT_HIGH_PASS_PX);
  const project = (self: Float32Array, other: Float32Array): ObjectRetention => {
    let uv = 0, uu = 0, vv = 0;
    for (let i = 0; i < seed.length; i += 1) {
      if (!seed[i] && !region[i]) continue;
      for (let c = 0; c < 3; c += 1) {
        const k = i * 3 + c;
        const u = self[k]! - other[k]!, v = b[k]! - other[k]!;
        uv += u * v; uu += u * u; vv += v * v;
      }
    }
    return { share: vv > 0 ? uv / vv : 0, cosine: uu > 0 && vv > 0 ? uv / Math.sqrt(uu * vv) : 0 };
  };
  return { local: project(l, p), paid: project(p, l) };
}
