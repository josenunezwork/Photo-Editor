/*
 * CR7 Cut 2 — the ring/candidate ranking model.
 *
 * Everything here is pure, deterministic integer arithmetic over HARD
 * (unfeathered) masks. cr7 § 3.4 fixes the order of operations and the reason
 * for it: score first, then intersect, then feather — soft edges must not bias
 * which candidate wins. The two admission thresholds are exported constants
 * with boundary tests, because changing either is a product-policy decision and
 * not tuning hidden inside a component.
 */

import {
  applyFeatherRadius,
  combineSelections,
  createSelectionFromMask,
  rasterizePolygon,
  type PointShape,
  type Selection,
  type SelectionCombineMode,
} from '@/model/Selection';

/** The semantic candidates the model can propose, plus the always-available ring. */
export type CircleItCandidateKindV1 = 'subject' | 'background' | 'skin' | 'sky-estimate' | 'ring';

/**
 * The fixed tie-break order from cr7 § 3.4. `ring` is last because it is the
 * fallback, never a winner of the automatic suggestion.
 */
export const CIRCLE_IT_CANDIDATE_ORDER_V1: readonly CircleItCandidateKindV1[] = Object.freeze([
  'subject',
  'background',
  'skin',
  'sky-estimate',
  'ring',
]);

/**
 * An automatic suggestion must clear BOTH thresholds. Expressed in basis points
 * so the comparison is integer-exact on every device: 1500 bps = IoU 0.15,
 * 5000 bps = intersection/ring 0.50.
 */
export const CIRCLE_IT_MIN_IOU_BPS = 1_500;
export const CIRCLE_IT_MIN_RING_COVERAGE_BPS = 5_000;

/** Feather applied to the accepted region, after scoring (§ 3.4). */
export const CIRCLE_IT_REVIEWED_FEATHER_PX = 1;

export interface CircleItCandidateScoreV1 {
  readonly kind: CircleItCandidateKindV1;
  /** Hard-mask pixel counts; no floating point enters the ranking. */
  readonly intersection: number;
  readonly candidateArea: number;
  readonly ringArea: number;
  readonly union: number;
  /** Basis points, floored. A zero union scores zero rather than dividing by it. */
  readonly iouBps: number;
  readonly ringCoverageBps: number;
  /** True when this candidate clears both thresholds. */
  readonly eligible: boolean;
}

function alpha8Selected(value: number | undefined): boolean {
  return value === 255;
}

/**
 * Rasterizes the staged ring polygon into the same hard 0/255 alpha8 plane the
 * segmentation candidates use, so scoring compares like with like.
 */
export function circleItRingAlpha8V1(
  points: readonly PointShape[],
  width: number,
  height: number,
): Uint8Array {
  const ring = new Uint8Array(width * height);
  if (points.length < 3) return ring;
  const rasterized = rasterizePolygon([...points], { width, height, antialias: false });
  for (let index = 0; index < ring.length; index += 1) {
    ring[index] = (rasterized.data[index] ?? 0) >= 0.5 ? 255 : 0;
  }
  return ring;
}

/**
 * One candidate's hard-mask agreement with the ring. `ring` and `candidate`
 * must be the same length; a mismatch is a caller bug, not a score of zero.
 */
export function scoreCircleItCandidateV1(
  kind: CircleItCandidateKindV1,
  ring: Uint8Array,
  candidate: Uint8Array,
): CircleItCandidateScoreV1 {
  if (ring.length !== candidate.length) {
    throw new Error('Circle It candidate and ring masks must share one plane.');
  }
  let intersection = 0;
  let candidateArea = 0;
  let ringArea = 0;
  for (let index = 0; index < ring.length; index += 1) {
    const inRing = alpha8Selected(ring[index]);
    const inCandidate = alpha8Selected(candidate[index]);
    if (inRing) ringArea += 1;
    if (inCandidate) candidateArea += 1;
    if (inRing && inCandidate) intersection += 1;
  }
  const union = ringArea + candidateArea - intersection;
  const iouBps = union === 0 ? 0 : Math.floor((intersection * 10_000) / union);
  const ringCoverageBps = ringArea === 0 ? 0 : Math.floor((intersection * 10_000) / ringArea);
  return Object.freeze({
    kind,
    intersection,
    candidateArea,
    ringArea,
    union,
    iouBps,
    ringCoverageBps,
    eligible: iouBps >= CIRCLE_IT_MIN_IOU_BPS && ringCoverageBps >= CIRCLE_IT_MIN_RING_COVERAGE_BPS,
  });
}

export interface CircleItRankingV1 {
  /** Scores in presentation order (the fixed order of § 3.4). */
  readonly ordered: readonly CircleItCandidateScoreV1[];
  /**
   * The one candidate the UI may pre-select, or `null` — below either
   * threshold, or on an exact score tie, the raw ring stays selected.
   */
  readonly suggested: CircleItCandidateKindV1 | null;
}

function orderIndex(kind: CircleItCandidateKindV1): number {
  const index = CIRCLE_IT_CANDIDATE_ORDER_V1.indexOf(kind);
  return index === -1 ? CIRCLE_IT_CANDIDATE_ORDER_V1.length : index;
}

/**
 * Ranks by IoU, then intersection/ring coverage, then the fixed order. An exact
 * tie on BOTH numbers between the top two eligible candidates suggests nothing:
 * a coin flip is not a proposal a person can review.
 */
export function rankCircleItCandidatesV1(
  scores: readonly CircleItCandidateScoreV1[],
): CircleItRankingV1 {
  const ordered = [...scores].sort((left, right) => orderIndex(left.kind) - orderIndex(right.kind));
  const eligible = ordered
    .filter((score) => score.kind !== 'ring' && score.eligible)
    .sort((left, right) => {
      if (left.iouBps !== right.iouBps) return right.iouBps - left.iouBps;
      if (left.ringCoverageBps !== right.ringCoverageBps) {
        return right.ringCoverageBps - left.ringCoverageBps;
      }
      return orderIndex(left.kind) - orderIndex(right.kind);
    });
  const best = eligible[0] ?? null;
  const runnerUp = eligible[1] ?? null;
  const tied =
    best !== null &&
    runnerUp !== null &&
    best.iouBps === runnerUp.iouBps &&
    best.ringCoverageBps === runnerUp.ringCoverageBps;
  return Object.freeze({
    ordered: Object.freeze(ordered),
    suggested: best === null || tied ? null : best.kind,
  });
}

function selectionFromAlpha8(alpha8: Uint8Array, width: number, height: number): Selection {
  const coverage = new Float32Array(alpha8.length);
  for (let index = 0; index < alpha8.length; index += 1) {
    coverage[index] = alpha8Selected(alpha8[index]) ? 1 : 0;
  }
  return createSelectionFromMask(width, height, coverage);
}

export interface CircleItPreviewSelectionRequestV1 {
  readonly ring: Uint8Array;
  /** Absent for `Keep Ring Selection`: the raw ring is feathered directly. */
  readonly candidate?: Uint8Array | null;
  readonly width: number;
  readonly height: number;
  readonly featherPx?: number;
}

/**
 * The previewed selection: intersect the ring with the candidate on hard masks,
 * then feather. An empty intersection is a candidate REFUSAL — the caller falls
 * back to `Keep Ring Selection` — never a silent empty preview.
 */
export function circleItPreviewSelectionV1(
  request: CircleItPreviewSelectionRequestV1,
): Selection | null {
  const { ring, candidate, width, height } = request;
  const feather = request.featherPx ?? CIRCLE_IT_REVIEWED_FEATHER_PX;
  const rawRing = selectionFromAlpha8(ring, width, height);
  if (rawRing.bounds === null) return null;
  if (!candidate) return applyFeatherRadius(rawRing, feather, true);
  const intersected = combineSelections(
    rawRing,
    selectionFromAlpha8(candidate, width, height),
    'intersect',
    width,
    height,
  );
  // `combineSelections` returns a Selection for every non-replace mode with a
  // non-null `current`; an empty intersection arrives as a zero plane whose
  // bounds are null. Both shapes are refusals here.
  if (!intersected || intersected.bounds === null) return null;
  return applyFeatherRadius(intersected, feather, true);
}

/**
 * The options bar's Feather as a preview feather. Zero (the default) means
 * "not set", so the reviewed feather stays in force and callers that never pass
 * one (Ask regions) keep their exact edge.
 */
export function circleItFeatherPx(featherRadius: number | undefined): number | undefined {
  return typeof featherRadius === 'number' && Number.isFinite(featherRadius) && featherRadius > 0
    ? featherRadius
    : undefined;
}

/**
 * What an accepted ring leaves selected under the options bar's selection mode.
 * It is the same combine the store's `applySelection` performs, so the Canvas
 * publish (which goes through the store, for one History entry) and this model
 * agree by construction.
 */
export function circleItAcceptedSelection(
  live: Selection | null,
  accepted: Selection,
  mode: SelectionCombineMode,
  width: number,
  height: number,
): Selection | null {
  return combineSelections(live, accepted, mode, width, height);
}
