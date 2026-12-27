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
//   the background and is dropped. The rest vote: masks that overlap (half of the smaller one inside the other)
//   form one object; the object most points landed on wins, and another survives only if nearly as many points
//   landed on it (a stroke split evenly across two objects keeps both for Ask's Brush gate to judge). So the tail of
//   a mug scribble that ran onto the table (5 points on the mug, 3 on the table, measured) is dropped, and so is a
//   point that fell on the fabric inside a headphone band. Inside an object seen by three or more points, a pixel
//   needs two of them: one point's loose hull (headphones plus a rim of fabric, measured) adds nothing alone.
// - Click follow-up: one more decode of the click together with the far end of its mask, used only when that answer
//   is the same object plus an attached part (selectClickPairPlane); the model has no box or negative prompt, but it
//   takes two positive points.
// - Click contact seeds: one more single-point decode just beyond each end of the chosen mask (below, above, left,
//   right of its outermost cells), unioned only when that point's mask shares a part with the chosen one. The model
//   sees a lamp's shade+stem and its stem+base as two objects (a click on the shade never returns the base in any
//   candidate, even with a second point at the stem's end); a point just below the stem lands on the base, and its
//   mask shares the stem (selectClickSeedPlane).
// - Both: holes enclosed by the mask and smaller than 1 % of its area are filled (model speckle in texture; a mug
//   handle's hole is larger and stays), and loose islands under 1 % that hold no prompt point are removed.
// - Stroke lobes: a detached part of a stroke's mask that holds no stroke point and lies outside the brushed hull
//   is dropped whatever its size (dropDetachedStrokeLobes).
// - Point marks are checked against the photo afterwards (checkMarkAgainstPhoto, called from Ask's mark path):
//   background carried into the mark is cleared, and a mark that is a 3-edge backdrop is flagged
//   (promptMaskTouchesBackground) so Ask says so before Send.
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
/** Two stroke points see one object when this share of the smaller mask lies inside the other. */
export const PROMPT_STROKE_SAME_OBJECT_OVERLAP = 0.5;
/** Another object survives only when at least this share of the winning object's point count landed on it. */
export const PROMPT_STROKE_RUNNER_UP_RATIO = 0.75;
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
  /** Share of the candidate that lies inside candidate 0 (1 for candidate 0). Absent reads as 1. */
  readonly insideFirst?: number;
}

function checkDecode(decode: PromptDecode): void {
  if (decode.logits.length !== PROMPT_OBJECT_CANDIDATES * PLANE || decode.iou.length !== PROMPT_OBJECT_CANDIDATES) {
    throw new Error('The object selector returned an unexpected output.');
  }
}

export function candidatePlane(decode: PromptDecode, index: number): Float32Array {
  return decode.logits.subarray(index * PLANE, (index + 1) * PLANE);
}

export function planeIndex(point: PromptPoint, width: number, height: number): number {
  const x = Math.min(M - 1, Math.max(0, Math.floor((point.x * M) / width)));
  const y = Math.min(M - 1, Math.max(0, Math.floor((point.y * M) / height)));
  return y * M + x;
}

export function promptCandidateStats(decode: PromptDecode, probes: readonly PromptPoint[], width: number, height: number): PromptCandidateStats[] {
  checkDecode(decode);
  const stats: PromptCandidateStats[] = [];
  const first = candidatePlane(decode, 0);
  for (let k = 0; k < PROMPT_OBJECT_CANDIDATES; k++) {
    const plane = candidatePlane(decode, k);
    let area = 0, shared = 0;
    for (let i = 0; i < PLANE; i++) if (plane[i]! > 0) { area++; if (first[i]! > 0) shared++; }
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
      insideFirst: area ? shared / area : 1,
    });
  }
  return stats;
}

/** A smaller candidate this confident... */
export const PROMPT_MASK_ON_SURFACE_IOU = 0.65;
/** ...with less than this share of it inside candidate 0 means candidate 0 is the surface it lies on. */
export const PROMPT_MASK_ON_SURFACE_INSIDE = 0.75;

/**
 * A thin thing lying on a surface (a spoon on its saucer, a chain on the linen it encloses, a bag's strap against the
 * backdrop between it and the bag): candidate 0 holds the click only because the thing is one or two 256-plane cells
 * wide, and is the surface beside it. The thing itself is a smaller candidate the model is confident about, and most
 * of it lies outside candidate 0 (0.39 to 0.68 inside, measured). A part of candidate 0's object (a teapot's handle,
 * a pendant) lies inside it (0.92 or more on 24 photos, thinselect 2026-12-08), so c0-first keeps those. Returns that candidate, the
 * largest when two qualify, or null.
 */
function candidateOnSurface(stats: readonly PromptCandidateStats[], first: PromptCandidateStats): number | null {
  const on = stats.filter((s) => s.index !== 0 && s.contains > 0 && s.iou >= PROMPT_MASK_ON_SURFACE_IOU
    && (s.insideFirst ?? 1) < PROMPT_MASK_ON_SURFACE_INSIDE && s.coverage >= PROMPT_MASK_MIN_COVERAGE
    && s.coverage < first.coverage && s.edges < PROMPT_MASK_BACKGROUND_EDGES);
  return on.length ? on.reduce((a, b) => (b.coverage > a.coverage ? b : a)).index : null;
}

/** The click rule over candidate stats measured at the click; null means "no object here". */
export function pickClickCandidate(stats: readonly PromptCandidateStats[]): number | null {
  const first = stats.find((s) => s.index === 0);
  if (first && first.contains > 0 && first.coverage <= PROMPT_MASK_MAX_COVERAGE) return candidateOnSurface(stats, first) ?? 0;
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
  const picks: { plane: Float32Array; coverage: number; index: number; inside: Uint8Array; area: number; point: PromptPoint }[] = [];
  for (const decode of decodes) {
    const stats = promptCandidateStats(decode, [decode.point], width, height);
    const k = pickClickCandidate(stats);
    if (k === null) continue;
    const s = stats[k]!;
    if (s.coverage > PROMPT_MASK_MAX_COVERAGE || s.edges >= PROMPT_MASK_BACKGROUND_EDGES) continue;
    const plane = candidatePlane(decode, k);
    const inside = new Uint8Array(PLANE);
    let area = 0;
    for (let i = 0; i < PLANE; i++) if (plane[i]! > 0) { inside[i] = 1; area++; }
    picks.push({ plane, coverage: s.coverage, index: k, inside, area, point: decode.point });
  }
  if (!picks.length) return null;
  const sorted = picks.map((p) => p.coverage).sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  const median = sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
  const sized = picks.filter((p) => p.coverage <= PROMPT_STROKE_OUTLIER_RATIO * median);
  // Group the points by the object they saw (overlapping masks, transitively), then let the points vote.
  const group = sized.map((_, i) => i);
  const root = (i: number): number => (group[i] === i ? i : (group[i] = root(group[i]!)));
  for (let i = 0; i < sized.length; i++) {
    for (let j = i + 1; j < sized.length; j++) {
      let shared = 0;
      const a = sized[i]!.inside, b = sized[j]!.inside;
      for (let p = 0; p < PLANE; p++) shared += a[p]! & b[p]!;
      if (shared >= PROMPT_STROKE_SAME_OBJECT_OVERLAP * Math.min(sized[i]!.area, sized[j]!.area)) group[root(i)] = root(j);
    }
  }
  const members = new Map<number, number[]>();
  sized.forEach((_, i) => members.set(root(i), [...(members.get(root(i)) ?? []), i]));
  const most = Math.max(...[...members.values()].map((m) => m.length));
  const plane = new Float32Array(PLANE).fill(-Infinity);
  let kept = 0;
  const candidates: number[] = [];
  const keptPoints: PromptPoint[] = [];
  for (const ids of members.values()) {
    if (ids.length < PROMPT_STROKE_RUNNER_UP_RATIO * most) continue;
    kept += ids.length;
    const need = ids.length >= 3 ? 2 : 1;
    for (let p = 0; p < PLANE; p++) {
      let votes = 0, best = -Infinity, low = -Infinity;
      for (const id of ids) {
        const v = sized[id]!.plane[p]!;
        if (v > 0) { votes++; if (v > best) best = v; } else if (v > low) low = v;
      }
      // Per-pixel maximum of logits (the union) where enough points agree; elsewhere the strongest "outside" logit.
      const value = votes >= need ? best : votes > 0 ? Math.min(low, -1) : low;
      if (value > plane[p]!) plane[p] = value;
    }
    candidates.push(...ids.map((id) => sized[id]!.index));
    keptPoints.push(...ids.map((id) => sized[id]!.point));
  }
  for (let p = 0; p < PLANE; p++) if (!Number.isFinite(plane[p]!)) plane[p] = -1;
  // The hull is the kept points' own: a point dropped as backdrop or outlier never widens it.
  dropDetachedStrokeLobes(plane, keptPoints, width, height);
  return { plane, candidates, dropped: decodes.length - kept };
}

/** A stroke's brushed hull is widened by this many 256-plane cells (about a brush radius, 5 % of the frame). */
export const PROMPT_STROKE_HULL_MARGIN = 12;

/** Convex hull (counter-clockwise, no repeats) of plane-space points. */
function convexHull(points: readonly { x: number; y: number }[]): { x: number; y: number }[] {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  if (sorted.length < 3) return sorted;
  const cross = (o: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: { x: number; y: number }[] = [], upper: { x: number; y: number }[] = [];
  for (const p of sorted) { while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0) lower.pop(); lower.push(p); }
  for (let i = sorted.length - 1; i >= 0; i--) { const p = sorted[i]!; while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0) upper.pop(); upper.push(p); }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

/** Distance in cells from `p` to the convex polygon `hull` (0 inside it). */
function hullDistance(hull: readonly { x: number; y: number }[], p: { x: number; y: number }): number {
  if (!hull.length) return Infinity;
  if (hull.length === 1) return Math.hypot(p.x - hull[0]!.x, p.y - hull[0]!.y);
  let inside = hull.length >= 3, best = Infinity;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i]!, b = hull[(i + 1) % hull.length]!;
    const ex = b.x - a.x, ey = b.y - a.y, len = ex * ex + ey * ey;
    if ((ex * (p.y - a.y) - ey * (p.x - a.x)) < 0) inside = false;
    const t = len ? Math.max(0, Math.min(1, ((p.x - a.x) * ex + (p.y - a.y) * ey) / len)) : 0;
    best = Math.min(best, Math.hypot(p.x - (a.x + t * ex), p.y - (a.y + t * ey)));
  }
  return inside ? 0 : best;
}

/**
 * Clears 8-connected lobes of a stroke's plane that hold no stroke point and lie wholly outside the brushed hull
 * widened by {@link PROMPT_STROKE_HULL_MARGIN} (a loop of carpet beside a sneaker's heel that one point's mask
 * carried along, 2026-12-13). Lobes of any size go; a lobe the stroke touched or reached stays. Returns the cells
 * cleared.
 */
export function dropDetachedStrokeLobes(plane: Float32Array, points: readonly PromptPoint[], width: number, height: number): number {
  if (!points.length) return 0;
  const { inside } = insideOf(plane);
  const cells = new Set(points.map((p) => planeIndex(p, width, height)));
  const hull = convexHull([...cells].map((i) => ({ x: i % M, y: Math.floor(i / M) })));
  const seen = new Uint8Array(PLANE);
  let cleared = 0;
  for (let start = 0; start < PLANE; start++) {
    if (!inside[start] || seen[start]) continue;
    const part = partAt(inside, start)!;
    let holds = false, near = false;
    const ids: number[] = [];
    for (let i = 0; i < PLANE; i++) {
      if (!part[i]) continue;
      seen[i] = 1; ids.push(i);
      if (cells.has(i)) holds = true;
      if (!near && hullDistance(hull, { x: i % M, y: Math.floor(i / M) }) <= PROMPT_STROKE_HULL_MARGIN) near = true;
    }
    if (holds || near) continue;
    for (const i of ids) plane[i] = Math.min(plane[i]!, -1);
    cleared += ids.length;
  }
  return cleared;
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

/** Cells of a plane above zero, as a 0/1 map, and their count. */
function insideOf(plane: Float32Array): { inside: Uint8Array; area: number } {
  const inside = new Uint8Array(PLANE);
  let area = 0;
  for (let i = 0; i < PLANE; i++) if (plane[i]! > 0) { inside[i] = 1; area++; }
  return { inside, area };
}

/**
 * The follow-up prompt for a click: the interior cell of the chosen mask farthest from the click (in `width` x
 * `height` pixels), so a second decode of the click and that point together can reach a part attached beyond it.
 * Null when the click found no object or the mask has no interior cell.
 */
export function clickFollowUpPoint(decode: PromptDecode, click: PromptPoint, width: number, height: number): PromptPoint | null {
  const k = pickClickCandidate(promptCandidateStats(decode, [click], width, height));
  if (k === null) return null;
  const { inside } = insideOf(candidatePlane(decode, k));
  let best = -1, bestDistance = -1;
  for (let y = 1; y < M - 1; y++) {
    for (let x = 1; x < M - 1; x++) {
      const i = y * M + x;
      if (!inside[i] || !inside[i - 1] || !inside[i + 1] || !inside[i - M] || !inside[i + M]) continue;
      const dx = ((x + 0.5) * width) / M - click.x, dy = ((y + 0.5) * height) / M - click.y;
      const distance = dx * dx + dy * dy;
      if (distance > bestDistance) { bestDistance = distance; best = i; }
    }
  }
  return best < 0 ? null : { x: (((best % M) + 0.5) * width) / M, y: ((Math.floor(best / M) + 0.5) * height) / M };
}

/** Cells of `mask` in 8-connected parts that do not touch `anchor` (a second object somewhere else in the frame). */
function detachedArea(mask: Uint8Array, anchor: Uint8Array): number {
  const seen = new Uint8Array(PLANE), stack = new Int32Array(PLANE);
  let top = 0, attached = 0, area = 0;
  for (let i = 0; i < PLANE; i++) {
    if (mask[i]) area++;
    if (mask[i] && anchor[i]) { seen[i] = 1; stack[top++] = i; }
  }
  while (top) {
    const i = stack[--top]!;
    attached++;
    const x = i % M, y = (i - x) / M;
    for (let dy = -1; dy <= 1; dy++) {
      const ny = y + dy;
      if (ny < 0 || ny >= M) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx;
        if (nx < 0 || nx >= M) continue;
        const j = ny * M + nx;
        if (mask[j] && !seen[j]) { seen[j] = 1; stack[top++] = j; }
      }
    }
  }
  return area - attached;
}

/** The second mask must keep this share of the first. */
export const PROMPT_PAIR_KEEPS_FIRST = 0.9;
/** The second mask replaces the first only when it adds at least this share of it... */
export const PROMPT_PAIR_MIN_GROWTH = 0.03;
/** ...and at most this share (an attached part, not the table it stands on). */
export const PROMPT_PAIR_MAX_GROWTH = 1;

export interface PromptPairDecision {
  readonly choice: PromptPlaneChoice | null;
  /** Why the follow-up mask was used or not, for receipts and tests. */
  readonly reason: 'no-object' | 'first-only' | 'no-pair-candidate' | 'loses-first' | 'no-growth' | 'grows-too-much' | 'more-frame-edges' | 'detached' | 'pair';
}

/**
 * Point mark with a follow-up: `first` is the click alone, `second` the click plus {@link clickFollowUpPoint}. The
 * second decode's candidates qualify only as objects (both points inside, under the coverage cap, fewer than three
 * frame edges) that keep nearly all of the first mask, grow it by a part's worth (3 % to 100 %), touch no frame edge
 * the first did not and add nothing detached from it; the qualifying one with the highest predicted IoU is used.
 * Otherwise the answer is exactly the click alone. Measured on the 8 demo photos (markstable, 2026-12-08): the
 * bottle's cap and the whole headphones on a click on one cup are added; 23 of 27 marks are unchanged. The lamp's
 * base is not added (the only candidate that reaches it also touches the frame's bottom edge, and is ragged).
 */
export function selectClickPairPlane(first: PromptDecode, second: PromptPointsDecode | null, click: PromptPoint, width: number, height: number): PromptPairDecision {
  const one = selectClickPlane(first, click, width, height);
  if (!one) return { choice: null, reason: 'no-object' };
  if (!second) return { choice: one, reason: 'first-only' };
  const firstStats = promptCandidateStats(first, [click], width, height)[one.candidates[0]!]!;
  const pairStats = promptCandidateStats(second, second.points, width, height);
  const objects = pairStats.filter((s) => s.contains === 1 && s.coverage <= PROMPT_MASK_MAX_COVERAGE && s.edges < PROMPT_MASK_BACKGROUND_EDGES);
  if (!objects.length) return { choice: one, reason: 'no-pair-candidate' };
  const a = insideOf(one.plane);
  let reason: PromptPairDecision['reason'] = 'no-pair-candidate';
  let best: { index: number; iou: number } | null = null;
  for (const pick of objects) {
    const b = insideOf(candidatePlane(second, pick.index));
    let shared = 0;
    for (let i = 0; i < PLANE; i++) shared += a.inside[i]! & b.inside[i]!;
    if (shared < PROMPT_PAIR_KEEPS_FIRST * a.area) { reason = 'loses-first'; continue; }
    if (b.area < (1 + PROMPT_PAIR_MIN_GROWTH) * a.area) { reason = 'no-growth'; continue; }
    if (b.area > (1 + PROMPT_PAIR_MAX_GROWTH) * a.area) { reason = 'grows-too-much'; continue; }
    if (pick.edges > firstStats.edges) { reason = 'more-frame-edges'; continue; }
    if (detachedArea(b.inside, a.inside) > PROMPT_MASK_ISLAND_FRACTION * b.area) { reason = 'detached'; continue; }
    if (!best || pick.iou > best.iou) best = { index: pick.index, iou: pick.iou };
  }
  if (!best) return { choice: one, reason };
  return { choice: { plane: candidatePlane(second, best.index).slice(), candidates: [one.candidates[0]!, best.index], dropped: 0 }, reason: 'pair' };
}

/** A contact seed lands this many 256-plane cells beyond the chosen mask's outermost cell (about 3 % of the frame). */
export const PROMPT_SEED_GAP = 7;
/** A seed's mask joins only when at least this share of it lies inside the chosen mask (they share a part)... */
export const PROMPT_SEED_SHARES_SEED = 0.2;
/** ...and it covers at least this share of the chosen mask (a shared stem, not a sliver along the outline). */
export const PROMPT_SEED_SHARES_FIRST = 0.1;
/** A chosen mask touching more frame edges than this is a backdrop region; it is never grown. */
export const PROMPT_SEED_MAX_FIRST_EDGES = 1;

/** Which frame edges a plane's mask touches, as top/bottom/left/right bits. */
function edgeBits(inside: Uint8Array): number {
  let bits = 0;
  for (let i = 0; i < M; i++) {
    if (inside[i]) bits |= 1;
    if (inside[(M - 1) * M + i]) bits |= 2;
    if (inside[i * M]) bits |= 4;
    if (inside[i * M + M - 1]) bits |= 8;
  }
  return bits;
}
const bitCount = (bits: number) => (bits & 1) + ((bits >> 1) & 1) + ((bits >> 2) & 1) + ((bits >> 3) & 1);

/** The 8-connected part of `inside` that holds `cell`, or null when the cell is outside. */
export function partAt(inside: Uint8Array, cell: number): Uint8Array | null {
  if (!inside[cell]) return null;
  const part = new Uint8Array(PLANE), stack = new Int32Array(PLANE);
  let top = 0;
  part[cell] = 1; stack[top++] = cell;
  while (top) {
    const i = stack[--top]!;
    const x = i % M, y = (i - x) / M;
    for (let dy = -1; dy <= 1; dy++) {
      const ny = y + dy;
      if (ny < 0 || ny >= M) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx;
        if (nx < 0 || nx >= M) continue;
        const j = ny * M + nx;
        if (inside[j] && !part[j]) { part[j] = 1; stack[top++] = j; }
      }
    }
  }
  return part;
}

/**
 * Contact seeds for a click's chosen `plane`: just beyond the outermost cells of the part holding the click, below,
 * above, left and right (each at the median of the outermost three rows or columns, {@link PROMPT_SEED_GAP} cells
 * out), in `width` x `height` pixels. Specks elsewhere in the plane are ignored, a seed off the frame or back inside
 * the mask is skipped, and a backdrop-like mask (more than {@link PROMPT_SEED_MAX_FIRST_EDGES} frame edges) gets none.
 */
export function clickContactSeeds(plane: Float32Array, click: PromptPoint, width: number, height: number): PromptPoint[] {
  const { inside } = insideOf(plane);
  const part = partAt(inside, planeIndex(click, width, height));
  if (!part || bitCount(edgeBits(part)) > PROMPT_SEED_MAX_FIRST_EDGES) return [];
  let minX = M, maxX = -1, minY = M, maxY = -1;
  for (let i = 0; i < PLANE; i++) {
    if (!part[i]) continue;
    const x = i % M, y = (i - x) / M;
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  const median = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1]!;
  const along = (rows: boolean, from: number, to: number) => {
    const values: number[] = [];
    for (let i = 0; i < PLANE; i++) {
      if (!part[i]) continue;
      const x = i % M, y = (i - x) / M, v = rows ? y : x;
      if (v >= from && v <= to) values.push(rows ? x : y);
    }
    return median(values);
  };
  const cells: [number, number][] = [
    [along(true, maxY - 2, maxY), maxY + PROMPT_SEED_GAP],
    [along(true, minY, minY + 2), minY - PROMPT_SEED_GAP],
    [minX - PROMPT_SEED_GAP, along(false, minX, minX + 2)],
    [maxX + PROMPT_SEED_GAP, along(false, maxX - 2, maxX)],
  ];
  return cells
    .filter(([x, y]) => x >= 0 && x < M && y >= 0 && y < M && !inside[y * M + x])
    .map(([x, y]) => ({ x: ((x + 0.5) * width) / M, y: ((y + 0.5) * height) / M }));
}

export interface PromptSeedDecision {
  readonly choice: PromptPlaneChoice;
  /** Per seed decode, whether its mask joined and if not why, for receipts and tests. */
  readonly seeds: readonly ('joined' | 'no-object' | 'backdrop' | 'more-frame-edges' | 'no-shared-part' | 'no-growth' | 'grows-too-much' | 'detached')[];
}

/**
 * Grows a click's chosen mask with the masks its contact seeds ({@link clickContactSeeds}) found. A seed's mask (the
 * click rule at the seed) joins only when it is an object (under the coverage cap, fewer than three frame edges,
 * no frame edge the chosen mask does not touch), shares a part with the chosen mask (at least
 * {@link PROMPT_SEED_SHARES_SEED} of it inside, covering {@link PROMPT_SEED_SHARES_FIRST} of the chosen mask; a
 * shadow or table beside the object shares nothing), grows it by 3 % to 100 % and adds nothing detached. Joined
 * masks are unioned as a per-pixel logit maximum, and the union must still grow by at most 100 %; otherwise the
 * answer is exactly `first`. Measured on the 8 demo photos (markbase, 2026-12-08): the lamp's base joins a click on
 * its shade (the base's mask shares the stem).
 */
export function selectClickSeedPlane(first: PromptPlaneChoice, seeds: readonly PromptPointDecode[], width: number, height: number): PromptSeedDecision {
  const a = insideOf(first.plane);
  const firstEdges = edgeBits(a.inside);
  const union = first.plane.slice();
  const reasons: PromptSeedDecision['seeds'][number][] = [];
  const added: number[] = [];
  for (const seed of seeds) {
    const stats = promptCandidateStats(seed, [seed.point], width, height);
    const k = pickClickCandidate(stats);
    if (k === null) { reasons.push('no-object'); continue; }
    if (stats[k]!.coverage > PROMPT_MASK_MAX_COVERAGE || stats[k]!.edges >= PROMPT_MASK_BACKGROUND_EDGES) { reasons.push('backdrop'); continue; }
    const plane = candidatePlane(seed, k);
    const b = insideOf(plane);
    if (edgeBits(b.inside) & ~firstEdges) { reasons.push('more-frame-edges'); continue; }
    let shared = 0, grown = 0;
    for (let i = 0; i < PLANE; i++) { shared += a.inside[i]! & b.inside[i]!; grown += b.inside[i]! & (1 - a.inside[i]!); }
    if (shared < PROMPT_SEED_SHARES_SEED * b.area || shared < PROMPT_SEED_SHARES_FIRST * a.area) { reasons.push('no-shared-part'); continue; }
    if (grown < PROMPT_PAIR_MIN_GROWTH * a.area) { reasons.push('no-growth'); continue; }
    if (grown > PROMPT_PAIR_MAX_GROWTH * a.area) { reasons.push('grows-too-much'); continue; }
    const joined = new Uint8Array(PLANE);
    for (let i = 0; i < PLANE; i++) joined[i] = a.inside[i]! | b.inside[i]!;
    if (detachedArea(joined, a.inside) > PROMPT_MASK_ISLAND_FRACTION * b.area) { reasons.push('detached'); continue; }
    reasons.push('joined');
    added.push(k);
    for (let i = 0; i < PLANE; i++) if (plane[i]! > union[i]!) union[i] = plane[i]!;
  }
  if (!added.length) return { choice: first, seeds: reasons };
  const total = insideOf(union).area;
  if (total > (1 + PROMPT_PAIR_MAX_GROWTH) * a.area) {
    return { choice: first, seeds: reasons.map((r) => (r === 'joined' ? 'grows-too-much' : r)) };
  }
  return { choice: { plane: union, candidates: [...first.candidates, ...added], dropped: 0 }, seeds: reasons };
}

/**
 * A click's decodes in the order the runtime makes them: the click alone, then the optional two-point follow-up
 * (two points), then one single-point decode per contact seed. The pair rule runs first; the seeds grow its answer.
 */
export function selectClickMarkPlane(decodes: readonly PromptPointsDecode[], width: number, height: number): PromptPlaneChoice | null {
  const first = decodes[0];
  if (!first) return null;
  const pair = decodes.slice(1).find((d) => d.points.length === 2) ?? null;
  const { choice } = selectClickPairPlane(first, pair, first.point, width, height);
  if (!choice) return null;
  const seeds = decodes.slice(1).filter((d) => d.points.length === 1);
  return seeds.length ? selectClickSeedPlane(choice, seeds, width, height).choice : choice;
}

/** The contact seeds for a click whose decodes so far are `decodes` (the click alone, then the optional pair). */
export function clickSeedPoints(decodes: readonly PromptPointsDecode[], width: number, height: number): PromptPoint[] {
  const first = decodes[0];
  if (!first) return [];
  const pair = decodes.slice(1).find((d) => d.points.length === 2) ?? null;
  const { choice } = selectClickPairPlane(first, pair, first.point, width, height);
  return choice ? clickContactSeeds(choice.plane, first.point, width, height) : [];
}

/** Point mark from all its decodes (see {@link selectClickMarkPlane}). Null means the click found no object. */
export function resolveClickMarkMask(decodes: readonly PromptPointsDecode[], width: number, height: number): PromptMask | null {
  const choice = selectClickMarkPlane(decodes, width, height);
  return choice ? finishPromptMask(choice.plane, width, height, [decodes[0]!.point]) : null;
}

/** A decoder answer with every point of its prompt (`point` is the one it was decoded for). */
export interface PromptPointsDecode extends PromptPointDecode {
  readonly points: readonly PromptPoint[];
}

/** Point mark with a follow-up decode (see {@link selectClickPairPlane}). Null means the click found no object. */
export function resolveClickPairMask(first: PromptDecode, second: PromptPointsDecode | null, click: PromptPoint, width: number, height: number): PromptMask | null {
  const { choice } = selectClickPairPlane(first, second, click, width, height);
  return choice ? finishPromptMask(choice.plane, width, height, [click]) : null;
}

/** Point mark: one decode of the click (plus padding). Null means the click found no object; fall back. */
export function resolveClickMask(decode: PromptDecode, click: PromptPoint, width: number, height: number): PromptMask | null {
  const choice = selectClickPlane(decode, click, width, height);
  return choice ? finishPromptMask(choice.plane, width, height, [click]) : null;
}

/** A single thing is 0.87 or more (a plate, a pot, a pillow, a mug); what the model draws of a thing it cannot tell from the rest is 0.8 or less (half a shoe). */
const PROMPT_PART_IOU = 0.85;

/**
 * What lies right at the point: the plate alone, or the candle, where {@link resolveClickMarkMask} answers both with the
 * candle on its plate. That is the candidate the model is surest of; when it is sure of none, the click's own.
 */
export function resolvePartMask(decode: PromptPointDecode, width: number, height: number): PromptMask | null {
  const sure = promptCandidateStats(decode, [decode.point], width, height)
    .filter((s) => s.contains > 0 && s.iou >= PROMPT_PART_IOU && s.coverage <= PROMPT_MASK_MAX_COVERAGE && s.edges < PROMPT_MASK_BACKGROUND_EDGES);
  if (!sure.length) return resolveClickMask(decode, decode.point, width, height);
  const { index } = sure.reduce((a, b) => (b.iou > a.iou ? b : a));
  return finishPromptMask(candidatePlane(decode, index), width, height, [decode.point]);
}

/**
 * Surface/backdrop variant of `resolveClickMask` for Color an Old Photo: keeps `candidateOnSurface` for foreground
 * objects resting on a surface, requires `PROMPT_MASK_IOU_FLOOR` so low-IoU backdrops never beat a confident object,
 * and picks the largest high-IoU candidate up to 97% coverage (admitting full walls, floors, and tables).
 */
export function resolveSurfaceMask(decode: PromptPointDecode, width: number, height: number): PromptMask | null {
  const stats = promptCandidateStats(decode, [decode.point], width, height);
  const eligible = stats.filter((s) => s.contains > 0 && s.coverage >= PROMPT_MASK_MIN_COVERAGE && s.coverage <= 0.97);
  if (!eligible.length) return null;
  const maxIou = Math.max(...eligible.map((s) => s.iou));
  const floor = Math.max(PROMPT_MASK_IOU_FLOOR, maxIou - PROMPT_MASK_IOU_MARGIN);
  const valid = eligible.filter((s) => s.iou >= floor);
  if (!valid.length) return null;
  const first = stats.find((s) => s.index === 0);
  const largest = valid.reduce((a, b) => (b.coverage > a.coverage ? b : a));
  const index = largest.index === 0 && first ? (candidateOnSurface(stats, first) ?? 0) : largest.index;
  return finishPromptMask(candidatePlane(decode, index), width, height, [decode.point]);
}

/** Brush mark: one decode per sampled stroke point. Null means no point found an object; fall back. */
export function resolveStrokeMask(decodes: readonly PromptPointDecode[], width: number, height: number): PromptMask | null {
  const choice = selectStrokePlane(decodes, width, height);
  return choice ? finishPromptMask(choice.plane, width, height, decodes.map((d) => d.point)) : null;
}

/** The ring of photo just outside a mark that stands for "the background here", in pixels per 1000 of the long edge. */
export const PROMPT_RING_WIDTH = 30;
/** A pixel reads as that background when its 3x3 colour lies within this many ring deviations of the ring's mean... */
export const PROMPT_RING_COLOUR_SIGMAS = 2;
/** ...or within this flat colour distance (0..441 RGB), whichever is larger. */
export const PROMPT_RING_COLOUR_FLOOR = 10;
/** An outline pixel crosses no real edge when the colour step across it is at most this many times the ring's texture... */
export const PROMPT_SEAM_TEXTURE_RATIO = 2;
/** ...or this flat step, whichever is larger. */
export const PROMPT_SEAM_FLOOR = 8;
/** A background-like region leaves the mark when at least this share of its stretch of outline is seamless. */
export const PROMPT_SEAM_SHARE = 0.5;
/** A whole mark is the background when the region holding the click is at least this share of it, seamless too. */
export const PROMPT_BACKGROUND_MARK_SHARE = 0.5;
/**
 * True when a finished 0/255 (or 0..1) mark touches {@link PROMPT_MASK_BACKGROUND_EDGES} or more frame edges: the
 * table or wall a click landed on. The click rule still answers a backdrop click with it (a click on the wall means
 * the wall; a lamp cord's c0 is the backdrop, measured), so the mark is kept and Ask says, before Send, that it
 * picked up the background (a spoon handle's click outlined the whole tabletop, 2026-12-13).
 */
export function promptMaskTouchesBackground(alpha: ArrayLike<number>, width: number, height: number, threshold = 0.5): boolean {
  if (alpha.length !== width * height || width < 1 || height < 1) return false;
  let top = false, bottom = false, left = false, right = false;
  for (let x = 0; x < width; x++) { top ||= alpha[x]! >= threshold; bottom ||= alpha[(height - 1) * width + x]! >= threshold; }
  for (let y = 0; y < height; y++) { left ||= alpha[y * width]! >= threshold; right ||= alpha[y * width + width - 1]! >= threshold; }
  return Number(top) + Number(bottom) + Number(left) + Number(right) >= PROMPT_MASK_BACKGROUND_EDGES;
}

/**
 * The check runs only over a textured background (linen, carpet, wood): on a plain sweep "no edge across the
 * outline" proves nothing (a flat photo has no edges anywhere), so the mark stays as the model gave it.
 */
export const PROMPT_RING_MIN_TEXTURE = 4;

/**
 * A ring whose colours lie farther than this from their mean (0..441 RGB) is several things at once: past a table's
 * edges, a dark radiator, a pale floor and the mug in its middle (75, measured; one cloth or one wood reads 6 to 36).
 * Two of its deviations then take in almost any colour, so it cannot say that most of a mark is background.
 */
export const PROMPT_RING_ONE_BACKGROUND = 50;
/**
 * Beside a mixed ring colour proves nothing, so the seam has to: this share of a region's outline must meet the
 * photo without an edge. Over 13 photos a sweater carried in with a mug read 0.79 to 0.98; a shoe's sole and lining, a
 * jar's rim and a tabletop, all cut or refused at the ordinary half, read 0.50 to 0.76 (2026-12-22).
 */
export const PROMPT_MIXED_RING_SEAM_SHARE = 0.75;
/**
 * At the ordinary seam share, the region under the click must be this much of the mark for the mark to be background
 * beside a mixed ring: a carpet or a wall reads 0.82 to 1, a white sneaker with its box behind it 0.54.
 */
export const PROMPT_MIXED_RING_MARK_SHARE = 0.8;

export interface PromptPixelCheck {
  /** 'background' when the mark itself is a piece of the background (nothing was changed); else 'object'. */
  readonly verdict: 'object' | 'background';
  /** Mask pixels cleared as background (0 for 'background'). */
  readonly dropped: number;
}

/**
 * True when the 8-connected part of `mask` holding `clickIndex` is background: at least {@link PROMPT_SEAM_SHARE}
 * of its outline (against the cleared background and the background outside the mark alike) crosses no edge (a third
 * when the patch is on average the ring's own colour), or it
 * is a speck (under {@link PROMPT_CLICK_SPECK_SHARE} of the mark, no longer than {@link PROMPT_CLICK_SPECK_EXTENT}
 * per 1000 of the long edge, mean colour within twice the ring's range). The step across the outline is read from
 * the patch's own pixels (at most 2 px back, never through to its far side), so a 2 px cord's edge is its own. A
 * cord or strap is long, never a speck.
 */
function clickPatchIsBackground(mask: Uint8Array, originalArea: number, clickIndex: number, width: number, height: number,
  dist: (i: number, j: number) => number, seamLimit: number, fromRing: (i: number) => number, colourLimit: number): boolean {
  const seen = new Uint8Array(mask.length), stack = new Int32Array(mask.length);
  let top = 0, outline = 0, seamless = 0, size = 0, colour = 0;
  let minX = width, maxX = -1, minY = height, maxY = -1;
  stack[top++] = clickIndex; seen[clickIndex] = 1;
  while (top) {
    const i = stack[--top]!;
    size++; colour += fromRing(i);
    const x = i % width, y = (i - x) / width;
    if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
    let dir: readonly [number, number] | null = null;
    for (const d of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
      const nx = x + d[0], ny = y + d[1];
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      if (!mask[ny * width + nx]) { dir = d; break; }
    }
    if (dir) {
      outline++;
      // Inside: the farthest patch pixel up to 2 px back. Outside: 3 px on, clamped to the frame.
      let back = i;
      for (let k = 1; k <= 2; k++) {
        const bx = x - k * dir[0], by = y - k * dir[1];
        if (bx < 0 || by < 0 || bx >= width || by >= height || !mask[by * width + bx]) break;
        back = by * width + bx;
      }
      const ox = Math.min(width - 1, Math.max(0, x + 3 * dir[0])), oy = Math.min(height - 1, Math.max(0, y + 3 * dir[1]));
      if (dist(back, oy * width + ox) <= seamLimit) seamless++;
    }
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const j = ny * width + nx;
      if (mask[j] && !seen[j]) { seen[j] = 1; stack[top++] = j; }
    }
  }
  if (outline && seamless >= PROMPT_SEAM_SHARE * outline) return true;
  // A patch that is on average the ring's own colour needs only a third of its outline seamless: a crease or shadow
  // line through the cloth gives it an edge on one side (a blob of linen split by a fold).
  if (outline && colour / size <= colourLimit && seamless >= PROMPT_SEAM_SHARE_RING_COLOURED * outline) return true;
  const extent = Math.max(maxX - minX, maxY - minY) + 1;
  const speckExtent = Math.max(8, (PROMPT_CLICK_SPECK_EXTENT * Math.max(width, height)) / 1000);
  return size < PROMPT_CLICK_SPECK_SHARE * originalArea && extent <= speckExtent && colour / size <= 2 * colourLimit;
}

/** Seamless outline share that marks a ring-coloured patch under the click as background. */
export const PROMPT_SEAM_SHARE_RING_COLOURED = 1 / 3;
/** A patch left under the click smaller than this share of the mark... */
export const PROMPT_CLICK_SPECK_SHARE = 0.05;
/** ...and no longer than this, per 1000 pixels of the long edge, coloured near the ring, is a speck of background. */
export const PROMPT_CLICK_SPECK_EXTENT = 30;

/**
 * Checks a Point mark against the photo it was made on. The model's whole-object candidate is often the object plus
 * the cloth inside and around it (headphones on linen: the band's interior and a rim of linen came with it,
 * 2026-12-13); its predicted IoU cannot tell. The photo can: the ring just outside the mark is the background, and
 * a part of the mark with the ring's colour that meets the outline without any edge (the colour step across the
 * outline no larger than the ring's own texture) is that same background carried in. Such regions are cleared,
 * unless they hold the click. A region with no outline at all (enclosed by the object) is cleared when its colour
 * and texture match the ring. When the region holding the click is itself most of the mark and seamless, the mark
 * is a blob of background, and the verdict is 'background' with `mask` unchanged. `mask` (0/255) and `rgba` are
 * `width` x `height`; `click` is in those pixels. Over a plain backdrop (ring texture under
 * {@link PROMPT_RING_MIN_TEXTURE}) nothing is judged: a white object on a white sweep keeps everything.
 */
export function checkMarkAgainstPhoto(mask: Uint8Array, rgba: ArrayLike<number>, width: number, height: number, click: PromptPoint): PromptPixelCheck {
  const n = width * height;
  if (mask.length !== n || rgba.length < n * 4) return { verdict: 'object', dropped: 0 };
  let area = 0;
  for (let i = 0; i < n; i++) if (mask[i]) area++;
  if (!area || area === n) return { verdict: 'object', dropped: 0 };
  // 3x3 mean colour.
  const box = new Float32Array(n * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let r = 0, g = 0, b = 0, c = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= width) continue;
          const p = (yy * width + xx) * 4;
          r += rgba[p]!; g += rgba[p + 1]!; b += rgba[p + 2]!; c++;
        }
      }
      const o = (y * width + x) * 3;
      box[o] = r / c; box[o + 1] = g / c; box[o + 2] = b / c;
    }
  }
  const dist = (i: number, j: number) => Math.hypot(box[i * 3]! - box[j * 3]!, box[i * 3 + 1]! - box[j * 3 + 1]!, box[i * 3 + 2]! - box[j * 3 + 2]!);
  // The ring: outside pixels 2..R steps (4-connected) from the mark.
  const R = Math.max(3, Math.round((PROMPT_RING_WIDTH * Math.max(width, height)) / 1000));
  const step = new Uint16Array(n);
  let frontier: number[] = [];
  for (let i = 0; i < n; i++) {
    if (mask[i]) continue;
    const x = i % width, y = (i - x) / width;
    if ((x > 0 && mask[i - 1]) || (x < width - 1 && mask[i + 1]) || (y > 0 && mask[i - width]) || (y < height - 1 && mask[i + width])) { step[i] = 1; frontier.push(i); }
  }
  for (let d = 2; d <= R && frontier.length; d++) {
    const next: number[] = [];
    for (const i of frontier) {
      const x = i % width, y = (i - x) / width;
      for (const j of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, y > 0 ? i - width : -1, y < height - 1 ? i + width : -1]) {
        if (j >= 0 && !mask[j] && !step[j]) { step[j] = d; next.push(j); }
      }
    }
    frontier = next;
  }
  let ringCount = 0, mr = 0, mg = 0, mb = 0;
  for (let i = 0; i < n; i++) if (step[i]! >= 2) { ringCount++; mr += box[i * 3]!; mg += box[i * 3 + 1]!; mb += box[i * 3 + 2]!; }
  if (!ringCount) return { verdict: 'object', dropped: 0 };
  mr /= ringCount; mg /= ringCount; mb /= ringCount;
  const fromMean = (i: number) => Math.hypot(box[i * 3]! - mr, box[i * 3 + 1]! - mg, box[i * 3 + 2]! - mb);
  let spread = 0, texture = 0, pairs = 0;
  for (let i = 0; i < n; i++) {
    if (step[i]! < 2) continue;
    spread += fromMean(i) ** 2;
    // Both directions, so grain running along one axis (planks, ribs) still reads as texture.
    if (i % width < width - 3 && step[i + 3]! >= 2) { texture += dist(i, i + 3); pairs++; }
    if (i + 3 * width < n && step[i + 3 * width]! >= 2) { texture += dist(i, i + 3 * width); pairs++; }
  }
  spread = Math.sqrt(spread / ringCount);
  texture = pairs ? texture / pairs : 0;
  if (texture < PROMPT_RING_MIN_TEXTURE) return { verdict: 'object', dropped: 0 };
  const colourLimit = Math.max(PROMPT_RING_COLOUR_FLOOR, PROMPT_RING_COLOUR_SIGMAS * spread);
  const seamLimit = Math.max(PROMPT_SEAM_FLOOR, PROMPT_SEAM_TEXTURE_RATIO * texture);
  const mixedRing = spread > PROMPT_RING_ONE_BACKGROUND;
  const seamShare = mixedRing ? PROMPT_MIXED_RING_SEAM_SHARE : PROMPT_SEAM_SHARE;
  const like = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (mask[i] && fromMean(i) <= colourLimit) like[i] = 1;
  // Regions (4-connected) of background-like mark pixels, with their outline and seamless outline pixel counts.
  const clickIndex = Math.min(height - 1, Math.max(0, Math.floor(click.y))) * width + Math.min(width - 1, Math.max(0, Math.floor(click.x)));
  /** The colour step across a boundary at `i` towards (dx, dy): 2 px back to 3 px on, clamped to the frame. */
  const stepAcross = (i: number, dx: number, dy: number) => {
    const x = i % width, y = (i - x) / width;
    const ix = Math.min(width - 1, Math.max(0, x - 2 * dx)), iy = Math.min(height - 1, Math.max(0, y - 2 * dy));
    const ox = Math.min(width - 1, Math.max(0, x + 3 * dx)), oy = Math.min(height - 1, Math.max(0, y + 3 * dy));
    return dist(iy * width + ix, oy * width + ox);
  };
  const seen = new Uint8Array(n), stack = new Int32Array(n);
  const drops: number[][] = [];
  let dropped = 0;
  for (let start = 0; start < n; start++) {
    if (!like[start] || seen[start]) continue;
    const ids: number[] = [];
    let top = 0, outline = 0, seamless = 0, holdsClick = false, inner = 0, innerPairs = 0;
    stack[top++] = start; seen[start] = 1;
    while (top) {
      const i = stack[--top]!;
      ids.push(i);
      if (i === clickIndex) holdsClick = true;
      const x = i % width, y = (i - x) / width;
      const nbrs: [number, number, number][] = [[x > 0 ? i - 1 : -1, -1, 0], [x < width - 1 ? i + 1 : -1, 1, 0], [y > 0 ? i - width : -1, 0, -1], [y < height - 1 ? i + width : -1, 0, 1]];
      let edgeDir: [number, number] | null = null;
      for (const [j, dx, dy] of nbrs) {
        if (j < 0) continue;
        if (!mask[j]) { edgeDir ??= [dx, dy]; continue; }
        if (like[j] && !seen[j]) { seen[j] = 1; stack[top++] = j; }
      }
      if (x < width - 3 && like[i + 3]) { inner += dist(i, i + 3); innerPairs++; }
      if (y < height - 3 && like[i + 3 * width]) { inner += dist(i, i + 3 * width); innerPairs++; }
      if (edgeDir) {
        outline++;
        if (stepAcross(i, edgeDir[0], edgeDir[1]) <= seamLimit) seamless++;
      }
    }
    const isSeamless = outline > 0 && seamless >= seamShare * outline;
    if (holdsClick) {
      const surface = mixedRing && ids.length >= PROMPT_MIXED_RING_MARK_SHARE * area && seamless >= PROMPT_SEAM_SHARE * outline;
      if (outline > 0 && (surface || (isSeamless && ids.length >= PROMPT_BACKGROUND_MARK_SHARE * area))) return { verdict: 'background', dropped: 0 };
      continue;
    }
    if (ids.length < PROMPT_MASK_HOLE_FRACTION * area) continue;
    const innerTexture = innerPairs ? inner / innerPairs : texture;
    const enclosedMatch = !mixedRing && outline === 0 && innerTexture <= 2 * texture + PROMPT_SEAM_FLOOR && innerTexture >= texture / 2;
    if (isSeamless || enclosedMatch) { drops.push(ids); dropped += ids.length; }
  }
  if (!dropped) return { verdict: 'object', dropped: 0 };
  const original = mask.slice();
  for (const ids of drops) for (const i of ids) mask[i] = 0;
  // Single pixels of the cleared background that read unlike the ring (weave, noise) are left as specks: clear them.
  dropped += removeSmallIslands(mask, width, height, [click]);
  // What is left under the click decides whether the mark was ever an object. Nothing left, or a patch that meets the
  // cleared background mostly without an edge (a fold or shadow of the same cloth), means the click was on the
  // background: the mark is restored and called background. An object (a band, a strap, a slate edge) meets it
  // across a real edge however thin it is or however near its edge the click landed.
  // Clearing nearly all of the mark means it was never the object, whatever fold is left under the click.
  if (!mask[clickIndex] || dropped >= (1 - PROMPT_MASK_HOLE_FRACTION) * area
    || clickPatchIsBackground(mask, area, clickIndex, width, height, dist, seamLimit, fromMean, colourLimit)) {
    mask.set(original);
    return { verdict: 'background', dropped: 0 };
  }
  return { verdict: 'object', dropped };
}
