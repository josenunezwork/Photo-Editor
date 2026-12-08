// Which of the object model's three candidate masks a Point click or a Brush stroke means, and how the chosen
// 256-square logits become a document-sized mask. Ported from the measured rules of the markseg spike (2026-12-08,
// 8 demo photos plus 8 untuned cross-check photos), not from the original plan:
//
// - Click, "c0-first": candidate 0 is almost always the whole object, but its predicted IoU is often low (0.02 to
//   0.6 on a lamp, sneaker, headphones, watch), so any IoU floor or "largest valid" ranking rejects exactly the
//   whole-object mask (that rule scored 2/8; c0-first 6/8). Take c0 when it holds the click and covers at most 0.65
//   of the frame. Otherwise the largest candidate that holds the click, is object-sized, touches fewer than three
//   frame edges and has a competitive IoU. Otherwise nothing: a background click is refused, never answered with the
//   best-scoring wall (the spike's argmax fallback let a white backdrop through on a white-on-white sneaker).
// - Stroke, "rule E": one decode per sampled stroke point, the click rule per point, then the union. A point whose
//   mask is frame-sized, touches three edges, or covers more than three times the median of the others landed on
//   the background and is dropped. So is a point whose mask holds under three quarters as many of the stroke's
//   points as the best one does: a stroke that runs off the object onto a table or floor (the spike's vase; the
//   Ask proof's mug, 5 points on the mug and 3 on the table) leaves its tail on a neighbour the person did not mean,
//   and a union would edit it. Dropping a minority part instead only shrinks the mask, and Ask's Brush gate then
//   keeps the stroke as brushed. A stroke split evenly across two objects keeps both for that gate to judge.
// - Both: holes enclosed by the mask and smaller than 1 % of its area are filled (model speckle in texture; a mug
//   handle's hole is larger and stays), and loose islands under 1 % that hold no prompt point are removed.
//
// Worker-safe: pure functions over typed arrays.

import { PROMPT_OBJECT_CANDIDATES, PROMPT_OBJECT_MASK_SIZE } from './promptObjectModel';
import type { PromptPoint } from './sam2PromptEncode';

const M = PROMPT_OBJECT_MASK_SIZE;
const PLANE = M * M;

/** Above this share of the frame a candidate is the background, not an object. */
export const PROMPT_MASK_MAX_COVERAGE = 0.65;
export const PROMPT_MASK_MIN_COVERAGE = 0.001;
/** A mask touching this many frame edges is the background or the surface the object stands on. */
export const PROMPT_MASK_BACKGROUND_EDGES = 3;
export const PROMPT_MASK_IOU_FLOOR = 0.65;
export const PROMPT_MASK_IOU_MARGIN = 0.1;
export const PROMPT_STROKE_OUTLIER_RATIO = 3;
/** A stroke point's mask must hold at least this share of the stroke points the best point's mask holds. */
export const PROMPT_STROKE_MIN_SHARE_RATIO = 0.75;
export const PROMPT_MASK_HOLE_FRACTION = 0.01;
export const PROMPT_MASK_ISLAND_FRACTION = 0.01;

/** One decoder answer: three 256-square logit planes back to back, and their three predicted IoUs. */
export interface PromptDecode {
  readonly logits: Float32Array;
  readonly iou: ArrayLike<number>;
}

export interface PromptCandidateStats {
  readonly index: number;
  readonly iou: number;
  /** Share of the 256-square plane above zero. */
  readonly coverage: number;
  /** Share of the probe points that fall inside the candidate. */
  readonly contains: number;
  /** How many of the four frame edges the candidate touches. */
  readonly edges: number;
}

function checkDecode(decode: PromptDecode): void {
  if (decode.logits.length !== PROMPT_OBJECT_CANDIDATES * PLANE || decode.iou.length !== PROMPT_OBJECT_CANDIDATES) {
    throw new Error('The object selector returned an unexpected output.');
  }
}

export function candidatePlane(decode: PromptDecode, index: number): Float32Array {
  return decode.logits.subarray(index * PLANE, (index + 1) * PLANE);
}

function planeIndex(point: PromptPoint, width: number, height: number): number {
  const x = Math.min(M - 1, Math.max(0, Math.floor((point.x * M) / width)));
  const y = Math.min(M - 1, Math.max(0, Math.floor((point.y * M) / height)));
  return y * M + x;
}

export function promptCandidateStats(decode: PromptDecode, probes: readonly PromptPoint[], width: number, height: number): PromptCandidateStats[] {
  checkDecode(decode);
  const stats: PromptCandidateStats[] = [];
  for (let k = 0; k < PROMPT_OBJECT_CANDIDATES; k++) {
    const plane = candidatePlane(decode, k);
    let area = 0;
    for (let i = 0; i < PLANE; i++) if (plane[i]! > 0) area++;
    let top = false, bottom = false, left = false, right = false;
    for (let i = 0; i < M; i++) {
      top ||= plane[i]! > 0; bottom ||= plane[(M - 1) * M + i]! > 0;
      left ||= plane[i * M]! > 0; right ||= plane[i * M + M - 1]! > 0;
    }
    const inside = probes.filter((p) => plane[planeIndex(p, width, height)]! > 0).length;
    stats.push({
      index: k,
      iou: Number(decode.iou[k]),
      coverage: area / PLANE,
      contains: probes.length ? inside / probes.length : 0,
      edges: Number(top) + Number(bottom) + Number(left) + Number(right),
    });
  }
  return stats;
}

/** The click rule over candidate stats measured at the click; null means "no object here". */
export function pickClickCandidate(stats: readonly PromptCandidateStats[]): number | null {
  const first = stats.find((s) => s.index === 0);
  if (first && first.contains > 0 && first.coverage <= PROMPT_MASK_MAX_COVERAGE) return 0;
  const maxIou = Math.max(...stats.map((s) => s.iou));
  const floor = Math.max(PROMPT_MASK_IOU_FLOOR, maxIou - PROMPT_MASK_IOU_MARGIN);
  const valid = stats.filter((s) => s.contains > 0 && s.coverage >= PROMPT_MASK_MIN_COVERAGE && s.coverage <= PROMPT_MASK_MAX_COVERAGE
    && s.edges < PROMPT_MASK_BACKGROUND_EDGES && s.iou >= floor);
  if (!valid.length) return null;
  return valid.reduce((a, b) => (b.coverage > a.coverage ? b : a)).index;
}

export interface PromptPlaneChoice {
  /** 256-square logits of the chosen mask (for a stroke, the per-pixel maximum of the kept points' masks). */
  readonly plane: Float32Array;
  readonly candidates: readonly number[];
  readonly dropped: number;
}

export function selectClickPlane(decode: PromptDecode, click: PromptPoint, width: number, height: number): PromptPlaneChoice | null {
  const k = pickClickCandidate(promptCandidateStats(decode, [click], width, height));
  return k === null ? null : { plane: candidatePlane(decode, k).slice(), candidates: [k], dropped: 0 };
}

export interface PromptPointDecode extends PromptDecode {
  readonly point: PromptPoint;
}

export function selectStrokePlane(decodes: readonly PromptPointDecode[], width: number, height: number): PromptPlaneChoice | null {
  const picks: { plane: Float32Array; coverage: number; index: number; share: number }[] = [];
  const strokePoints = decodes.map((d) => d.point);
  for (const decode of decodes) {
    const stats = promptCandidateStats(decode, [decode.point], width, height);
    const k = pickClickCandidate(stats);
    if (k === null) continue;
    const s = stats[k]!;
    if (s.coverage > PROMPT_MASK_MAX_COVERAGE || s.edges >= PROMPT_MASK_BACKGROUND_EDGES) continue;
    const plane = candidatePlane(decode, k);
    const share = strokePoints.filter((p) => plane[planeIndex(p, width, height)]! > 0).length / strokePoints.length;
    picks.push({ plane, coverage: s.coverage, index: k, share });
  }
  if (!picks.length) return null;
  const sorted = picks.map((p) => p.coverage).sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  const median = sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
  const sized = picks.filter((p) => p.coverage <= PROMPT_STROKE_OUTLIER_RATIO * median);
  const best = Math.max(...sized.map((p) => p.share));
  const kept = sized.filter((p) => p.share >= PROMPT_STROKE_MIN_SHARE_RATIO * best);
  // Per-pixel maximum of logits is the union of the thresholded masks and keeps the edges smooth for upsampling.
  const plane = kept[0]!.plane.slice();
  for (const p of kept.slice(1)) for (let i = 0; i < PLANE; i++) if (p.plane[i]! > plane[i]!) plane[i] = p.plane[i]!;
  return { plane, candidates: kept.map((p) => p.index), dropped: decodes.length - kept.length };
}

/**
 * Bilinear upsample of 256-square logits to `width` x `height` (half-pixel centres) and threshold above zero, so
 * the outline is smooth at document size instead of 256-step stairs. Returns 0/255 alpha.
 */
export function upsamplePromptLogits(plane: Float32Array, width: number, height: number): Uint8Array {
  if (plane.length !== PLANE || !Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) {
    throw new Error('Invalid mask for the object selector.');
  }
  const out = new Uint8Array(width * height);
  const x0s = new Int32Array(width), x1s = new Int32Array(width), wxs = new Float32Array(width);
  for (let x = 0; x < width; x++) {
    const fx = Math.max(0, Math.min(M - 1, ((x + 0.5) * M) / width - 0.5));
    x0s[x] = Math.floor(fx); x1s[x] = Math.min(M - 1, x0s[x]! + 1); wxs[x] = fx - x0s[x]!;
  }
  for (let y = 0; y < height; y++) {
    const fy = Math.max(0, Math.min(M - 1, ((y + 0.5) * M) / height - 0.5));
    const y0 = Math.floor(fy), y1 = Math.min(M - 1, y0 + 1), wy = fy - y0;
    const r0 = y0 * M, r1 = y1 * M, row = y * width;
    for (let x = 0; x < width; x++) {
      const x0 = x0s[x]!, x1 = x1s[x]!, wx = wxs[x]!;
      const top = plane[r0 + x0]! * (1 - wx) + plane[r0 + x1]! * wx;
      const bottom = plane[r1 + x0]! * (1 - wx) + plane[r1 + x1]! * wx;
      const v = top * (1 - wy) + bottom * wy;
      out[row + x] = v > 0 ? 255 : 0;
    }
  }
  return out;
}

/** Fills 4-connected background regions that do not reach the frame edge and are under `maxFraction` of the mask's area. */
export function fillSmallHoles(mask: Uint8Array, width: number, height: number, maxFraction = PROMPT_MASK_HOLE_FRACTION): number {
  let area = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i]) area++;
  const limit = maxFraction * area;
  const seen = new Uint8Array(mask.length), stack = new Int32Array(mask.length), component: number[] = [];
  let filled = 0;
  for (let start = 0; start < mask.length; start++) {
    if (mask[start] || seen[start]) continue;
    let top = 0, edge = false;
    component.length = 0;
    stack[top++] = start; seen[start] = 1;
    while (top) {
      const i = stack[--top]!;
      component.push(i);
      const x = i % width, y = (i - x) / width;
      if (x === 0 || y === 0 || x === width - 1 || y === height - 1) edge = true;
      if (x > 0 && !mask[i - 1] && !seen[i - 1]) { seen[i - 1] = 1; stack[top++] = i - 1; }
      if (x < width - 1 && !mask[i + 1] && !seen[i + 1]) { seen[i + 1] = 1; stack[top++] = i + 1; }
      if (y > 0 && !mask[i - width] && !seen[i - width]) { seen[i - width] = 1; stack[top++] = i - width; }
      if (y < height - 1 && !mask[i + width] && !seen[i + width]) { seen[i + width] = 1; stack[top++] = i + width; }
    }
    if (!edge && component.length < limit) { for (const i of component) mask[i] = 255; filled += component.length; }
  }
  return filled;
}

/**
 * Clears 8-connected mask islands under `minFraction` of the mask's area that hold none of `keep` (the prompt
 * points), so stray specks on a neighbour go but a small part the person pointed at stays.
 */
export function removeSmallIslands(mask: Uint8Array, width: number, height: number, keep: readonly PromptPoint[] = [], minFraction = PROMPT_MASK_ISLAND_FRACTION): number {
  let area = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i]) area++;
  const limit = minFraction * area;
  const kept = new Set(keep.map((p) => Math.min(height - 1, Math.max(0, Math.floor(p.y))) * width + Math.min(width - 1, Math.max(0, Math.floor(p.x)))));
  const seen = new Uint8Array(mask.length), stack = new Int32Array(mask.length), component: number[] = [];
  let removed = 0;
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || seen[start]) continue;
    let top = 0, holdsPoint = false;
    component.length = 0;
    stack[top++] = start; seen[start] = 1;
    while (top) {
      const i = stack[--top]!;
      component.push(i);
      if (kept.has(i)) holdsPoint = true;
      const x = i % width, y = (i - x) / width;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if ((dx === 0 && dy === 0) || nx < 0 || nx >= width) continue;
          const j = ny * width + nx;
          if (mask[j] && !seen[j]) { seen[j] = 1; stack[top++] = j; }
        }
      }
    }
    if (!holdsPoint && component.length < limit) { for (const i of component) mask[i] = 0; removed += component.length; }
  }
  return removed;
}

export interface PromptMask {
  readonly width: number;
  readonly height: number;
  /** 0/255 per pixel. */
  readonly alpha: Uint8Array;
  readonly coverage: number;
}

/** The chosen logits to the final document-sized mask: upsample, fill speckle holes, drop stray islands. */
export function finishPromptMask(plane: Float32Array, width: number, height: number, points: readonly PromptPoint[]): PromptMask {
  const alpha = upsamplePromptLogits(plane, width, height);
  fillSmallHoles(alpha, width, height);
  removeSmallIslands(alpha, width, height, points);
  let area = 0;
  for (let i = 0; i < alpha.length; i++) if (alpha[i]) area++;
  return { width, height, alpha, coverage: area / alpha.length };
}

/** Point mark: one decode of the click (plus padding). Null means the click found no object; fall back. */
export function resolveClickMask(decode: PromptDecode, click: PromptPoint, width: number, height: number): PromptMask | null {
  const choice = selectClickPlane(decode, click, width, height);
  return choice ? finishPromptMask(choice.plane, width, height, [click]) : null;
}

/** Brush mark: one decode per sampled stroke point. Null means no point found an object; fall back. */
export function resolveStrokeMask(decodes: readonly PromptPointDecode[], width: number, height: number): PromptMask | null {
  const choice = selectStrokePlane(decodes, width, height);
  return choice ? finishPromptMask(choice.plane, width, height, decodes.map((d) => d.point)) : null;
}
