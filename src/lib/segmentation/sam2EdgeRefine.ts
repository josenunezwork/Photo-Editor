// The outline of a mark, refined after the mark is already on the photo. The object finder answers a click at 256
// square for the whole frame, so on a 2,500 px photo one cell is ten pixels and a shoe's toe or a mug's foot comes
// back stepped or cut short. Here the same model reads the photo again up close, and the mark takes the better edge:
//
// 1. Shape: one pass on a crop around the mark. It is the new shape only when it is plainly the same object
//    ({@link REFINE_SAME_OBJECT}); it also drops backdrop blobs the whole-frame answer carried.
// 2. Edge: overlapping tiles along the outline, each asked about the mark's deepest point in it. A tile may move the
//    edge only inside a narrow band, and a change that reaches the band's far side is a leak (a piece of floor beside
//    a vase's foot), so it is dropped.
// 3. Last pixels: a colour guided filter at the source's size settles the edge on the photo's own edge.
//
// Measured on six jobs (sneaker, vase, mug, lamp; 2026-12-16): tiles gave the best outline on every one, but added
// backdrop on the vase, which is what the band and the leak rule are for.
//
// Worker-safe: pure functions over typed arrays.

import { PROMPT_OBJECT_CANDIDATES, PROMPT_OBJECT_MASK_SIZE } from './promptObjectModel';
import type { PromptPoint } from './sam2PromptEncode';

const M = PROMPT_OBJECT_MASK_SIZE;
const PLANE = M * M;

/** The crop answer replaces the first one at this overlap (IoU) or more. */
export const REFINE_SAME_OBJECT = 0.9;
/** A tile's answer counts at this overlap with the shape inside the tile. */
export const REFINE_TILE_AGREES = 0.85;
/** The band an edge may move in, each way, as a share of the object's long side. */
export const REFINE_BAND_SHARE = 0.02;
/** More tiles than this would take longer than a person waits; the tiles grow instead. */
export const REFINE_MAX_TILES = 6;

export interface RefineRect { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
export interface RefineTile { readonly rect: RefineRect; readonly point: PromptPoint }
export interface RefineTileAnswer { readonly rect: RefineRect; readonly plane: Float32Array }

/** The box around the mask's non-zero pixels, or null when it is empty. */
export function maskBounds(mask: Uint8Array, width: number, height: number): RefineRect | null {
  let x0 = width, x1 = -1, y0 = height, y1 = -1;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let left = 0;
    while (left < width && !mask[row + left]) left++;
    if (left === width) continue;
    let right = width - 1;
    while (!mask[row + right]) right--;
    if (left < x0) x0 = left;
    if (right > x1) x1 = right;
    if (y < y0) y0 = y;
    y1 = y;
  }
  return x1 < 0 ? null : { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}

/** `bounds` with a tenth of its size (at least 32 px) around it, inside the frame. */
export function refineCropRect(bounds: RefineRect, width: number, height: number): RefineRect {
  const mx = Math.max(32, Math.round(bounds.width * 0.1)), my = Math.max(32, Math.round(bounds.height * 0.1));
  const x = Math.max(0, bounds.x - mx), y = Math.max(0, bounds.y - my);
  return { x, y, width: Math.min(width, bounds.x + bounds.width + mx) - x, height: Math.min(height, bounds.y + bounds.height + my) - y };
}

/** 0/255 mask resized to `dstW` x `dstH`: bilinear, cut at one half, so an enlarged edge is not a staircase. */
export function resizeBinaryMask(src: Uint8Array, srcW: number, srcH: number, dstW: number, dstH: number): Uint8Array {
  if (srcW === dstW && srcH === dstH) return src.slice();
  const out = new Uint8Array(dstW * dstH);
  for (let y = 0; y < dstH; y++) {
    const gy = Math.max(0, Math.min(srcH - 1, ((y + 0.5) * srcH) / dstH - 0.5));
    const y0 = Math.floor(gy), y1 = Math.min(srcH - 1, y0 + 1), fy = gy - y0;
    for (let x = 0; x < dstW; x++) {
      const gx = Math.max(0, Math.min(srcW - 1, ((x + 0.5) * srcW) / dstW - 0.5));
      const x0 = Math.floor(gx), x1 = Math.min(srcW - 1, x0 + 1), fx = gx - x0;
      const top = src[y0 * srcW + x0]! * (1 - fx) + src[y0 * srcW + x1]! * fx;
      const bottom = src[y1 * srcW + x0]! * (1 - fx) + src[y1 * srcW + x1]! * fx;
      if (top * (1 - fy) + bottom * fy >= 127.5) out[y * dstW + x] = 255;
    }
  }
  return out;
}

const DEPTH_STEP = 8;

/**
 * The mask pixel in `rect` farthest from the mask's edge and from the rectangle's own sides (on an 8 px grid), with
 * the mask's share of the rectangle; null when the mask is absent there.
 */
export function deepestPoint(mask: Uint8Array, width: number, rect: RefineRect): { point: PromptPoint; share: number } | null {
  const step = Math.max(1, Math.min(DEPTH_STEP, Math.floor(Math.min(rect.width, rect.height) / 16)));
  const w = Math.ceil(rect.width / step), h = Math.ceil(rect.height / step);
  const d = new Int32Array(w * h);
  let inside = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!mask[(rect.y + y * step) * width + rect.x + x * step]) continue;
    inside++;
    d[y * w + x] = 1 + Math.min(x > 0 ? d[y * w + x - 1]! : 0, y > 0 ? d[(y - 1) * w + x]! : 0);
  }
  if (!inside) return null;
  let best = 0, at = 0;
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) {
    const i = y * w + x;
    if (!d[i]) continue;
    d[i] = Math.min(d[i]!, 1 + Math.min(x < w - 1 ? d[i + 1]! : 0, y < h - 1 ? d[i + w]! : 0));
    if (d[i]! > best) { best = d[i]!; at = i; }
  }
  return { point: { x: rect.x + (at % w) * step + 0.5, y: rect.y + Math.floor(at / w) * step + 0.5 }, share: inside / (w * h) };
}

/** Overlapping tiles that hold a piece of the mask's edge, each with the point to ask the model about. */
export function refineTiles(mask: Uint8Array, width: number, height: number): RefineTile[] {
  const bounds = maskBounds(mask, width, height);
  if (!bounds) return [];
  const area = refineCropRect(bounds, width, height);
  for (let side = Math.max(384, Math.min(1536, Math.round(Math.max(bounds.width, bounds.height) / 3))); ; side = Math.round(side * 1.25)) {
    const tiles: RefineTile[] = [];
    const starts = (from: number, length: number, limit: number) => {
      const out: number[] = [];
      for (let at = from; at < from + length; at += Math.round(side * 0.75)) {
        // The last tile is shifted back inside the frame, never cut to a sliver.
        const start = Math.max(0, Math.min(at, limit - side));
        if (out[out.length - 1] !== start) out.push(start);
      }
      return out;
    };
    for (const y of starts(area.y, area.height, height)) for (const x of starts(area.x, area.width, width)) {
      const rect = { x, y, width: Math.min(side, width - x), height: Math.min(side, height - y) };
      const deepest = deepestPoint(mask, width, rect);
      if (deepest && deepest.share >= 0.05 && deepest.share <= 0.95) tiles.push({ rect, point: deepest.point });
    }
    if (tiles.length <= REFINE_MAX_TILES) return tiles;
  }
}

/** The candidate plane that overlaps `mask` best inside `rect`, compared at the plane's own cells. */
export function bestCandidateFor(logits: Float32Array, mask: Uint8Array, width: number, rect: RefineRect): { plane: Float32Array; iou: number } {
  let best = { plane: logits.subarray(0, PLANE), iou: -1 };
  const xs = new Int32Array(M);
  for (let x = 0; x < M; x++) xs[x] = rect.x + Math.min(rect.width - 1, Math.floor(((x + 0.5) * rect.width) / M));
  for (let k = 0; k < PROMPT_OBJECT_CANDIDATES; k++) {
    const plane = logits.subarray(k * PLANE, (k + 1) * PLANE);
    let both = 0, either = 0;
    for (let y = 0; y < M; y++) {
      const row = (rect.y + Math.min(rect.height - 1, Math.floor(((y + 0.5) * rect.height) / M))) * width;
      for (let x = 0; x < M; x++) {
        const a = plane[y * M + x]! > 0, b = mask[row + xs[x]!]! > 0;
        if (a && b) both++;
        if (a || b) either++;
      }
    }
    const iou = either ? both / either : 0;
    if (iou > best.iou) best = { plane, iou };
  }
  return best;
}

/** Calls `visit` with each pixel of `rect` and the plane's bilinear logit there. */
function samplePlane(plane: Float32Array, rect: RefineRect, visit: (x: number, y: number, logit: number) => void): void {
  for (let y = 0; y < rect.height; y++) {
    const gy = Math.max(0, Math.min(M - 1, ((y + 0.5) * M) / rect.height - 0.5));
    const y0 = Math.floor(gy), y1 = Math.min(M - 1, y0 + 1), fy = gy - y0;
    for (let x = 0; x < rect.width; x++) {
      const gx = Math.max(0, Math.min(M - 1, ((x + 0.5) * M) / rect.width - 0.5));
      const x0 = Math.floor(gx), x1 = Math.min(M - 1, x0 + 1), fx = gx - x0;
      const top = plane[y0 * M + x0]! * (1 - fx) + plane[y0 * M + x1]! * fx;
      const bottom = plane[y1 * M + x0]! * (1 - fx) + plane[y1 * M + x1]! * fx;
      visit(x, y, top * (1 - fy) + bottom * fy);
    }
  }
}

/** The crop's answer as a frame-sized 0/255 mask. */
export function pasteRefinePlane(plane: Float32Array, rect: RefineRect, width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height);
  samplePlane(plane, rect, (x, y, logit) => { if (logit > 0) out[(rect.y + y) * width + rect.x + x] = 255; });
  return out;
}

/** Chamfer distance in thirds of a pixel to the nearest pixel where `seed` is non-zero, capped at `cap` thirds. */
function chamfer(seed: Uint8Array, width: number, height: number, cap: number): Uint16Array {
  const d = new Uint16Array(width * height).fill(cap);
  const at = (i: number, v: number) => { if (v < d[i]!) d[i] = v; };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    if (seed[i]) { d[i] = 0; continue; }
    if (x > 0) at(i, d[i - 1]! + 3);
    if (y > 0) { at(i, d[i - width]! + 3); if (x > 0) at(i, d[i - width - 1]! + 4); if (x < width - 1) at(i, d[i - width + 1]! + 4); }
  }
  for (let y = height - 1; y >= 0; y--) for (let x = width - 1; x >= 0; x--) {
    const i = y * width + x;
    if (!d[i]) continue;
    if (x < width - 1) at(i, d[i + 1]! + 3);
    if (y < height - 1) { at(i, d[i + width]! + 3); if (x < width - 1) at(i, d[i + width + 1]! + 4); if (x > 0) at(i, d[i + width - 1]! + 4); }
  }
  return d;
}

/** Marks the pixels of `mask` that have a 4-neighbour on the other side. */
function edgePixels(mask: Uint8Array, width: number, height: number): Uint8Array {
  const edge = new Uint8Array(mask.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x, v = mask[i]! > 0;
    if ((x > 0 && mask[i - 1]! > 0 !== v) || (x < width - 1 && mask[i + 1]! > 0 !== v)
      || (y > 0 && mask[i - width]! > 0 !== v) || (y < height - 1 && mask[i + width]! > 0 !== v)) edge[i] = 1;
  }
  return edge;
}

/** How far, in pixels, tiles may move the edge of an object whose long side is `longSide`. */
export function refineBand(longSide: number): number { return Math.max(4, Math.round(longSide * REFINE_BAND_SHARE)); }

/**
 * The shape with its edge moved to where the tiles put it. Tiles overlap and are blended, weakest at their own sides.
 * Only pixels within `band` of the shape's edge may change; a change that reaches the far side of the band is not an
 * edge correction but a leak, so it is undone together with everything within a band of it.
 */
export function mergeRefineTiles(shape: Uint8Array, width: number, height: number, answers: readonly RefineTileAnswer[], band: number): Uint8Array {
  const bounds = maskBounds(shape, width, height);
  if (!bounds || !answers.length) return shape.slice();
  const votes = new Float32Array(shape.length), weights = new Float32Array(shape.length);
  for (const { rect, plane } of answers) {
    const ramp = Math.max(1, Math.min(rect.width, rect.height) * 0.25);
    samplePlane(plane, rect, (x, y, logit) => {
      // A tile side on the frame's own edge has nothing beyond it, so it keeps its full weight there.
      const left = rect.x === 0 ? ramp : x + 1, right = rect.x + rect.width === width ? ramp : rect.width - x;
      const top = rect.y === 0 ? ramp : y + 1, bottom = rect.y + rect.height === height ? ramp : rect.height - y;
      const weight = Math.max(0.01, Math.min(1, Math.min(left, right, top, bottom) / ramp));
      const i = (rect.y + y) * width + rect.x + x;
      votes[i] += weight * Math.max(-1, Math.min(1, logit / 4)); weights[i] += weight;
    });
  }
  const cap = band * 3;
  const near = chamfer(edgePixels(shape, width, height), width, height, cap + 1);
  const changed = new Uint8Array(shape.length), leak = new Uint8Array(shape.length);
  let leaks = 0;
  for (let i = 0; i < shape.length; i++) {
    if (!weights[i] || near[i]! > cap || (votes[i]! > 0) === (shape[i]! > 0)) continue;
    changed[i] = 1;
    if (near[i]! > cap - 5) { leak[i] = 1; leaks++; }
  }
  const spoiled = leaks ? chamfer(leak, width, height, cap * 2) : null;
  const out = shape.slice();
  for (let i = 0; i < out.length; i++) if (changed[i] && !(spoiled && spoiled[i]! < cap * 1.5)) out[i] = shape[i] ? 0 : 255;
  return out;
}

interface MaskParts { readonly step: number; readonly w: number; readonly h: number; readonly labels: Uint16Array; /** Labels of the parts that hold a fiftieth of the mask or more, largest first. */ readonly large: readonly number[] }

/** The mask's 4-connected parts, on a grid of at most 512 cells a side. */
function maskParts(mask: Uint8Array, width: number, height: number): MaskParts {
  const step = Math.max(1, Math.ceil(Math.max(width, height) / 512));
  const w = Math.ceil(width / step), h = Math.ceil(height / step);
  const inside = (i: number) => mask[Math.floor(i / w) * step * width + (i % w) * step]! > 0;
  const labels = new Uint16Array(w * h), stack = new Int32Array(w * h);
  const sizes: number[] = [0];
  let total = 0;
  for (let start = 0; start < labels.length; start++) {
    // Past 65,000 parts the rest are specks; they share the last label, which is never a large part.
    if (labels[start] || !inside(start)) continue;
    const label = Math.min(65_535, sizes.length);
    let top = 0, size = 0;
    stack[top++] = start; labels[start] = label;
    const visit = (i: number) => { if (!labels[i] && inside(i)) { labels[i] = label; stack[top++] = i; } };
    while (top) {
      const i = stack[--top]!, x = i % w;
      size++;
      if (x > 0) visit(i - 1);
      if (x < w - 1) visit(i + 1);
      if (i >= w) visit(i - w);
      if (i < labels.length - w) visit(i + w);
    }
    total += size;
    if (sizes.length <= 65_535) sizes.push(size);
  }
  const large = sizes.map((size, label) => ({ size, label })).filter(p => p.label > 0 && p.size >= total / 50).sort((a, b) => b.size - a.size).map(p => p.label);
  return { step, w, h, labels, large };
}

/**
 * Puts back what joined the mark's parts when `out`, a closer look at `mark`, came back in more pieces than the mark
 * had: up close the model sees a lamp's shade and its base as two things and cuts the stem between them. The pixels of
 * the mark that lie within two bands of both sides of a gap are restored, so the rest of the new outline stays.
 * Changes `out`.
 */
export function keepMarkJoined(out: Uint8Array, mark: Uint8Array, width: number, height: number, band: number): void {
  const wanted = maskParts(mark, width, height).large.length;
  // Each pass joins the largest part to whatever lies nearest; a mark rarely has more joins than this.
  for (let pass = 0; pass < 3; pass++) {
    // Added pixels are left out of the count: a cord that joins shade and base must not hide the cut stem.
    const { step, w, h, labels, large } = maskParts(out.map((v, i) => (mark[i] ? v : 0)), width, height);
    if (large.length <= wanted) return;
    const others = new Set(large.slice(1));
    const reach = Math.ceil((2 * band) / step) * 3;
    const toFirst = chamfer(Uint8Array.from(labels, label => (label === large[0] ? 1 : 0)), w, h, reach + 1);
    const toOthers = chamfer(Uint8Array.from(labels, label => (others.has(label) ? 1 : 0)), w, h, reach + 1);
    let restored = 0;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const i = y * width + x, cell = Math.floor(y / step) * w + Math.floor(x / step);
      if (mark[i] && !out[i] && toFirst[cell]! <= reach && toOthers[cell]! <= reach) { out[i] = 255; restored++; }
    }
    if (!restored) return;
  }
}

const BLOCK = 128;

function boxMean(src: Float32Array, w: number, h: number, r: number, out: Float32Array, column: Float64Array): void {
  column.fill(0, 0, w);
  for (let y = 0; y <= Math.min(h - 1, r); y++) for (let x = 0; x < w; x++) column[x]! += src[y * w + x]!;
  for (let y = 0; y < h; y++) {
    const rows = Math.min(h - 1, y + r) - Math.max(0, y - r) + 1;
    let sum = 0;
    for (let x = 0; x <= Math.min(w - 1, r); x++) sum += column[x]!;
    for (let x = 0; x < w; x++) {
      const cols = Math.min(w - 1, x + r) - Math.max(0, x - r) + 1;
      out[y * w + x] = sum / (rows * cols);
      if (x + r + 1 < w) sum += column[x + r + 1]!;
      if (x - r >= 0) sum -= column[x - r]!;
    }
    const enter = y + r + 1, leave = y - r;
    for (let x = 0; x < w; x++) column[x]! += (enter < h ? src[enter * w + x]! : 0) - (leave >= 0 ? src[leave * w + x]! : 0);
  }
}

/**
 * The 0/255 mask with its edge settled on the photo's: a colour guided filter (He et al. 2010), run only in the blocks
 * that hold an edge. Returns soft 0..255 coverage; away from the edge the mask is unchanged.
 */
export function snapMaskEdge(mask: Uint8Array, rgba: ArrayLike<number>, width: number, height: number): Uint8Array {
  const out = mask.slice();
  const r = Math.max(2, Math.round((4 * Math.max(width, height)) / 1024));
  const eps = 1e-3, pad = 2 * r;
  const edge = edgePixels(mask, width, height);
  const reach = chamfer(edge, width, height, pad * 3 + 1);
  const size = (BLOCK + 2 * pad) ** 2;
  const buf = () => new Float32Array(size);
  const I = [buf(), buf(), buf()], P = buf(), mI = [buf(), buf(), buf()], mP = buf();
  const cov = [buf(), buf(), buf()], vars = [buf(), buf(), buf(), buf(), buf(), buf()];
  const t = buf(), A = [buf(), buf(), buf()], B = buf(), mA = [buf(), buf(), buf()], mB = buf();
  const column = new Float64Array(BLOCK + 2 * pad);
  const PAIRS = [[0, 0], [0, 1], [0, 2], [1, 1], [1, 2], [2, 2]] as const;
  for (let by = 0; by < height; by += BLOCK) for (let bx = 0; bx < width; bx += BLOCK) {
    const ex = Math.min(width, bx + BLOCK), ey = Math.min(height, by + BLOCK);
    let touched = false;
    for (let y = by; y < ey && !touched; y++) for (let x = bx; x < ex; x++) if (reach[y * width + x]! <= pad * 3) { touched = true; break; }
    if (!touched) continue;
    const x0 = Math.max(0, bx - pad), y0 = Math.max(0, by - pad), w = Math.min(width, ex + pad) - x0, h = Math.min(height, ey + pad) - y0, n = w * h;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x, s = (y0 + y) * width + x0 + x;
      for (let c = 0; c < 3; c++) I[c]![i] = rgba[s * 4 + c]! / 255;
      P[i] = mask[s]! / 255;
    }
    boxMean(P, w, h, r, mP, column);
    for (let c = 0; c < 3; c++) boxMean(I[c]!, w, h, r, mI[c]!, column);
    for (let c = 0; c < 3; c++) {
      for (let i = 0; i < n; i++) t[i] = I[c]![i]! * P[i]!;
      boxMean(t, w, h, r, cov[c]!, column);
      for (let i = 0; i < n; i++) cov[c]![i]! -= mI[c]![i]! * mP[i]!;
    }
    PAIRS.forEach(([a, b], k) => {
      for (let i = 0; i < n; i++) t[i] = I[a]![i]! * I[b]![i]!;
      boxMean(t, w, h, r, vars[k]!, column);
      for (let i = 0; i < n; i++) vars[k]![i]! -= mI[a]![i]! * mI[b]![i]!;
    });
    for (let i = 0; i < n; i++) {
      const rr = vars[0]![i]! + eps, rg = vars[1]![i]!, rb = vars[2]![i]!, gg = vars[3]![i]! + eps, gb = vars[4]![i]!, bb = vars[5]![i]! + eps;
      const c0 = gg * bb - gb * gb, c1 = gb * rb - rg * bb, c2 = rg * gb - gg * rb;
      const det = rr * c0 + rg * c1 + rb * c2;
      const p = cov[0]![i]!, q = cov[1]![i]!, s = cov[2]![i]!;
      const a0 = (c0 * p + c1 * q + c2 * s) / det;
      const a1 = (c1 * p + (rr * bb - rb * rb) * q + (rg * rb - rr * gb) * s) / det;
      const a2 = (c2 * p + (rg * rb - rr * gb) * q + (rr * gg - rg * rg) * s) / det;
      A[0]![i] = a0; A[1]![i] = a1; A[2]![i] = a2;
      B[i] = mP[i]! - a0 * mI[0]![i]! - a1 * mI[1]![i]! - a2 * mI[2]![i]!;
    }
    for (let c = 0; c < 3; c++) boxMean(A[c]!, w, h, r, mA[c]!, column);
    boxMean(B, w, h, r, mB, column);
    for (let y = by; y < ey; y++) for (let x = bx; x < ex; x++) {
      const s = y * width + x;
      if (reach[s]! > pad * 3) continue;
      const i = (y - y0) * w + x - x0;
      const q = mA[0]![i]! * I[0]![i]! + mA[1]![i]! * I[1]![i]! + mA[2]![i]! * I[2]![i]! + mB[i]!;
      out[s] = Math.round(255 * Math.max(0, Math.min(1, (q - 0.5) * 1.4 + 0.5)));
    }
  }
  return out;
}
