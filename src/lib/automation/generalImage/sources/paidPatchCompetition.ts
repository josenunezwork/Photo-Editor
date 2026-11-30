import { measureGenerativeHallucination } from '@/lib/automation/generalImage/generativeHallucination';
import type { CandidateRankerFn, PixelRect, Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import { computeRing, DEFAULT_MATTE_BAND_PX } from '@/lib/automation/generalImage/matteExpr';
import { measureMarkRemovalRegression, scoreLayerCandidate, type CandidateMeasuredScore } from '@/lib/automation/generalImage/measuredVerification';
import { buildCandidateContactSheet } from '@/lib/automation/generalImage/reviewContract';
import { rastersIdenticalInRoi } from './compete';

const MARK_CONTOUR_LIMIT = 0.28;
const CONTOUR_EDGE_MINIMUM = 12;

/** Measures how much of the source's signed colour step still follows the grounded mark contour. */
export function measureRetainedMarkContour(before: Raster, after: Raster, core: Uint8Array): number | null {
  const { width, height } = before;
  if (after.width !== width || after.height !== height || core.length !== width * height) return null;
  let energy = 0, agreement = 0, pairs = 0;
  const testPair = (i: number, j: number) => {
    if (Boolean(core[i]) === Boolean(core[j])) return;
    const p = i * 4, q = j * 4;
    const dr = before.data[p]! - before.data[q]!;
    const dg = before.data[p + 1]! - before.data[q + 1]!;
    const db = before.data[p + 2]! - before.data[q + 2]!;
    if (Math.max(Math.abs(dr), Math.abs(dg), Math.abs(db)) < CONTOUR_EDGE_MINIMUM) return;
    energy += dr * dr + dg * dg + db * db;
    agreement += dr * (after.data[p]! - after.data[q]!)
      + dg * (after.data[p + 1]! - after.data[q + 1]!)
      + db * (after.data[p + 2]! - after.data[q + 2]!);
    pairs++;
  };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const index = y * width + x;
    if (x + 1 < width) testPair(index, index + 1);
    if (y + 1 < height) testPair(index, index + width);
  }
  return pairs >= 32 && energy > 0 ? Math.max(0, agreement / energy) : null;
}

export function measuredRemovalNeedsPaidPatch(
  score: CandidateMeasuredScore, retainedContour: number | null, donorRefused: boolean,
): boolean {
  if (score.outsideMatte.violatedPixels || score.personProtection?.violatedPixels) return false;
  return (retainedContour !== null && retainedContour > MARK_CONTOUR_LIMIT)
    || (donorRefused && score.seam.meanAddedStep > 14);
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
  readonly landmarks?: readonly PixelRect[];
  readonly rank: CandidateRankerFn;
  readonly signal: AbortSignal;
}

/** A paid repair has to improve the local result and win with either position in the comparison. */
export async function paidPatchWins(input: PaidPatchShowdown): Promise<Readonly<{ winner: 'paid' | 'local'; rankCalls: number }>> {
  const { before, incumbent, paid, core, layerId, intent, landmarks, rank, signal } = input;
  const { roi, alpha } = input.matte;
  // The grounded band's cells may all be editable once the measured mark footprint is completed.
  const adjacent = computeRing(alpha, roi.width, roi.height, 1);
  const band = computeRing(alpha, roi.width, roi.height, DEFAULT_MATTE_BAND_PX)
    .map((coverage, index) => adjacent[index] ? 0 : coverage);
  const matte = { ...input.matte, band };
  const localScore = scoreLayerCandidate({ kind: 'removal', before, after: incumbent, matte });
  const paidScore = scoreLayerCandidate({ kind: 'removal', before, after: paid, matte });
  const localRing = localScore.ringMatch;
  const paidRing = paidScore.ringMatch;
  const textureOrColorRegressed = !paidRing?.ringPixels || !localRing?.ringPixels
    || paidRing.chromaResidual > localRing.chromaResidual + 4
    || paidRing.gradientRatioError > localRing.gradientRatioError + 0.25;
  const paidContour = measureRetainedMarkContour(before, paid, core);
  if (signal.aborted || textureOrColorRegressed || paidScore.compositeScore + 0.08 < localScore.compositeScore || !paidScore.passedHardChecks || (paidContour !== null && paidContour > MARK_CONTOUR_LIMIT)
    || measureMarkRemovalRegression(before, incumbent, paid, matte.roi, core)?.regressed
    || rastersIdenticalInRoi(incumbent, paid, matte.roi)) return { winner: 'local', rankCalls: 0 };
  const report = measureGenerativeHallucination(before, paid, matte.alpha, landmarks, core);
  if (report.hallucinationFlagged || report.landmarksCorrupted) return { winner: 'local', rankCalls: 0 };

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
