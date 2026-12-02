import type { CandidateRankerFn, PixelRect, Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import { computeRing, DEFAULT_MATTE_BAND_PX } from '@/lib/automation/generalImage/matteExpr';
import { scoreLayerCandidate } from '@/lib/automation/generalImage/measuredVerification';
import { buildCandidateContactSheet } from '@/lib/automation/generalImage/reviewContract';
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

function amplifiedPatchDifference(a: Raster, b: Raster, roi: PixelRect): Raster {
  const { width, height } = roi;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const from = ((roi.y + y) * a.width + roi.x + x) * 4;
    const to = (y * width + x) * 4;
    for (let c = 0; c < 3; c++) data[to + c] = Math.min(255, 4 * Math.abs(a.data[from + c]! - b.data[from + c]!));
    data[to + 3] = 255;
  }
  return { width, height, data };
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
  readonly rank?: CandidateRankerFn;
  readonly signal: AbortSignal;
}

/** A paid repair has to measurably beat the local result on truth-free signals, and win visual rank when attached. */
export async function paidPatchWins(input: PaidPatchShowdown): Promise<Readonly<{ winner: 'paid' | 'local'; rankCalls: number }>> {
  const { before, incumbent, paid, core, layerId, intent, landmarks, registrationQuality, rank, signal } = input;
  const { roi, alpha } = input.matte;
  if (signal.aborted) return { winner: 'local', rankCalls: 0 };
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
  if (selection.winner !== 'paid') return { winner: 'local', rankCalls: 0 };
  if (!rank) return { winner: 'paid', rankCalls: 0 };
  const localScore = selection.localCandidateScore;
  const paidScore = selection.paidCandidateScore;

  const candidates = [{ raster: incumbent, score: localScore }, { raster: paid, score: paidScore }];
  let wins = 0, rankCalls = 0;
  for (const paidIndex of [1, 0]) {
    if (signal.aborted) return { winner: 'local', rankCalls };
    const ordered = (paidIndex === 1 ? candidates : [...candidates].reverse()).map(({ raster, score }, index) => ({
      raster, score, label: index === 0 ? 'A' as const : 'B' as const,
    }));
    const sheet = buildCandidateContactSheet({ before, matte, candidates: ordered.map(c => ({ id: c.label, label: c.label, raster: c.raster })) });
    try {
      rankCalls++;
      const decision = await rank({
        layerId, intent, contactSheet: sheet.sheet, cropNormRect: sheet.cropNormRect,
        amplifiedDifference: amplifiedPatchDifference(incumbent, paid, sheet.cropRoi),
        candidates: ordered.map(c => ({ candidateId: c.label, label: c.label, sourceKind: 'patch', measuredScore: c.score.compositeScore, summary: c.score.summary })),
      });
      const expected = ordered[paidIndex]!.label;
      if (decision?.winner === expected && !decision.rejected?.includes(expected)) wins++;
    } catch {
      // Local stays keepable if comparison is unavailable.
    }
  }
  return { winner: wins === 2 && !signal.aborted ? 'paid' : 'local', rankCalls };
}
