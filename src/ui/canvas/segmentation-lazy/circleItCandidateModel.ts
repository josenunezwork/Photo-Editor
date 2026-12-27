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
  createSelectionFromNormalizedMask,
  rasterizePolygon,
  type PointShape,
  type Selection,
} from '@/model/Selection';

/** The semantic candidates the model can propose, plus the always-available ring. */
export type CircleItCandidateKindV1 = 'thing' | 'subject' | 'background' | 'skin' | 'sky-estimate' | 'ring';

/**
 * The fixed tie-break order from cr7 § 3.4. `ring` is last because it is the
 * fallback, never a winner of the automatic suggestion.
 */
export const CIRCLE_IT_CANDIDATE_ORDER_V1: readonly CircleItCandidateKindV1[] = Object.freeze([
  'thing',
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
/**
 * A background mask covering effectively the whole ring (>= 99.5%) adds no real
 * edge inside it — intersecting returns the raw ring unchanged.
 */
export const CIRCLE_IT_UNSPLIT_BACKGROUND_BPS = 9_950;
/** Candidates covering less than 0.5% of the ring are noise and omitted from lists. */
export const CIRCLE_IT_MIN_VISIBLE_RING_COVERAGE_BPS = 50;

/** Feather applied to the accepted region, after scoring (§ 3.4). */
export const CIRCLE_IT_REVIEWED_FEATHER_PX = 1;

export function isCircleItUnsplitBackgroundV1(
  score: Pick<CircleItCandidateScoreV1, 'kind' | 'ringArea' | 'ringCoverageBps'>,
): boolean {
  return score.kind === 'background'
    && score.ringArea > 0
    && score.ringCoverageBps >= CIRCLE_IT_UNSPLIT_BACKGROUND_BPS;
}

export function isCircleItCandidateVisibleV1(
  score: Pick<CircleItCandidateScoreV1, 'kind' | 'ringArea' | 'ringCoverageBps'>,
): boolean {
  return score.ringCoverageBps >= CIRCLE_IT_MIN_VISIBLE_RING_COVERAGE_BPS
    && !isCircleItUnsplitBackgroundV1(score);
}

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
 * `plane` for a picture of another size, each pixel from the one at its place. The finder refuses a photo above its limit, so
 * a larger one is looked at on a smaller copy: the ring goes down to the copy, and what was found comes back up.
 */
export function selectionPlaneAtSize<Plane extends Uint8Array | Float32Array>(
  plane: Plane, width: number, height: number, toWidth: number, toHeight: number,
): Plane {
  if (width === toWidth && height === toHeight) return plane;
  const out = (plane instanceof Float32Array ? new Float32Array(toWidth * toHeight) : new Uint8Array(toWidth * toHeight)) as Plane;
  const columns = new Uint32Array(toWidth);
  for (let x = 0; x < toWidth; x += 1) columns[x] = Math.floor((x + 0.5) * width / toWidth);
  let last = -1;
  for (let y = 0; y < toHeight; y += 1) {
    const row = Math.floor((y + 0.5) * height / toHeight);
    const start = y * toWidth;
    if (row === last) out.copyWithin(start, start - toWidth, start);
    else for (let x = 0; x < toWidth; x += 1) out[start + x] = plane[row * width + columns[x]!]!;
    last = row;
  }
  return out;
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
  const unsplitBackground = isCircleItUnsplitBackgroundV1({ kind, ringArea, ringCoverageBps });
  return Object.freeze({
    kind,
    intersection,
    candidateArea,
    ringArea,
    union,
    iouBps,
    ringCoverageBps,
    eligible: !unsplitBackground
      && iouBps >= CIRCLE_IT_MIN_IOU_BPS
      && ringCoverageBps >= CIRCLE_IT_MIN_RING_COVERAGE_BPS,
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
    .filter((score) => score.kind !== 'ring' && score.eligible && !isCircleItUnsplitBackgroundV1(score))
    .sort((left, right) => {
      if (left.iouBps !== right.iouBps) return right.iouBps - left.iouBps;
      if (left.ringCoverageBps !== right.ringCoverageBps) {
        return right.ringCoverageBps - left.ringCoverageBps;
      }
      return orderIndex(left.kind) - orderIndex(right.kind);
    });
  // A person in the ring is told best by the people model. Anything else is "background" to it, however well that fits the ring.
  const thing = ordered.find((score) => score.kind === 'thing' && score.intersection > 0);
  if (thing && eligible[0]?.kind !== 'subject') return Object.freeze({ ordered: Object.freeze(ordered), suggested: 'thing' });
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

/**
 * The ring, cut down to the candidate where there is one, as a hard selection. One walk and one plane: a selection each
 * for ring and candidate and a third for their intersection hold the window about twice as long on a large photo.
 */
function hardSelection(ring: Uint8Array, candidate: Uint8Array | null | undefined, width: number, height: number): Selection {
  if (candidate && candidate.length !== ring.length) {
    throw new Error('Circle It candidate and ring masks must share one plane.');
  }
  const coverage = new Float32Array(ring.length);
  for (let index = 0; index < ring.length; index += 1) {
    if (alpha8Selected(ring[index]) && (!candidate || alpha8Selected(candidate[index]))) coverage[index] = 1;
  }
  return createSelectionFromNormalizedMask(width, height, coverage);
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
  const hard = hardSelection(ring, candidate, width, height);
  if (hard.bounds === null) return null;
  return applyFeatherRadius(hard, request.featherPx ?? CIRCLE_IT_REVIEWED_FEATHER_PX, true);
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
