import type { CandidateRankerFn, PixelRect, Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import { computeRing, DEFAULT_MATTE_BAND_PX } from '@/lib/automation/generalImage/matteExpr';
import { scoreLayerCandidate } from '@/lib/automation/generalImage/measuredVerification';
import { measureBoundaryFlux, traceBoundaryFlux } from './boundaryFlux';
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
  return { winner: 'local', rankCalls: 0, reason: selection.reason };
}
