// The outline of a mark, refined after the mark is already on the photo. The object finder answers a click at 256
// square for the whole frame, so on a 2,500 px photo one cell is ten pixels and a shoe's toe or a mug's foot comes
// back stepped or cut short. Here the same model reads the photo again up close, and the mark takes the better edge:
//
// 1. Shape: one pass on a crop around the mark. It is the new shape only when it is plainly the same object
//    ({@link REFINE_SAME_OBJECT}); it also drops backdrop blobs the whole-frame answer carried.
// 2. Edge: overlapping tiles along the outline, each asked about the mark's deepest point in it. A tile may move the
//    edge only inside a narrow band, and a change that reaches the band's far side is a leak (a piece of floor beside
//    a vase's foot), so it is dropped.
// 3. Last pixels: a linear-light edge matte solver settles hair, fur, leaf gaps and hard edges on the photo's own edge.
//
// Measured on six jobs (sneaker, vase, mug, lamp; 2026-12-16): tiles gave the best outline on every one, but added
// backdrop on the vase, which is what the band and the leak rule are for.
//
// Worker-safe: pure functions over typed arrays.

import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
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
export const REFINE_MAX_TILES = 16;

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

const LIN = Float32Array.from({ length: 256 }, (_, i) => srgbToLinearChannel(i / 255));
const SQRT_LIN = Float32Array.from({ length: 256 }, (_, i) => Math.sqrt(LIN[i]!));
const EXP_DIFF = Float32Array.from({ length: 766 }, (_, d) => Math.exp(-d / 20));

const SURE_BG = 0, SURE_FG = 1, UNKNOWN = 2;
/** Adaptive step distances along each ray: 1-px precision nearby, reaching 44 px in 12 lookups. */
const RAY_STEPS = [1, 2, 3, 4, 6, 8, 11, 15, 20, 26, 34, 44] as const;
const MATTE_RAYS = 6, MATTE_TURNS = 9;
const MAX_TILE_SWATCHES = 4, MAX_LOCAL_SWATCHES = 6;
/** Compact 13-neighbor gathering offsets (dx, dy pairs). */
const GATHER_OFFSETS = [0, 0, -1, 0, 1, 0, 0, -1, 0, 1, -3, 0, 3, 0, 0, -3, 0, 3, -3, -3, 3, -3, -3, 3, 3, 3] as const;

export interface EdgeMatteOptions {
  /** Linear RGB color behind a mask-only overlay (Put Behind letters); null otherwise. */
  readonly letters?: readonly [number, number, number] | null;
  /** Optional full-size sRGB RGBA buffer to receive decontaminated edge pixels in-place. */
  readonly clean?: Uint8Array;
}

/** Manhattan steps to the nearest pixel where `solid` equals `target`, capped at `most`. */
function stepsToValue(solid: Uint8Array, target: 0 | 1, w: number, h: number, most: number): Uint8Array {
  const n = w * h;
  const steps = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) steps[i] = solid[i] === target ? 0 : most;
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      const i = row + x;
      let v = steps[i]!;
      if (v === 0) continue;
      if (y > 0) v = Math.min(v, steps[i - w]! + 1);
      if (x > 0) v = Math.min(v, steps[i - 1]! + 1);
      steps[i] = v;
    }
  }
  for (let y = h - 1; y >= 0; y -= 1) {
    const row = y * w;
    for (let x = w - 1; x >= 0; x -= 1) {
      const i = row + x;
      let v = steps[i]!;
      if (v === 0) continue;
      if (y < h - 1) v = Math.min(v, steps[i + w]! + 1);
      if (x < w - 1) v = Math.min(v, steps[i + 1]! + 1);
      steps[i] = v;
    }
  }
  return steps;
}

/**
 * Per-tile greedy multi-swatch pool: stores up to `MAX_LOCAL_SWATCHES` distinct (sr, sg, sb, spread, linR, linG, linB)
 * swatches gathered from the 3x3 (or 5x5) tile neighborhood so split/textured backgrounds and multi-tone hair stay separated.
 */
interface SwatchGrid {
  readonly gw: number;
  readonly gh: number;
  readonly cell: number;
  readonly counts: Uint8Array;
  /** Per tile: MAX_LOCAL_SWATCHES * 7 floats (sr, sg, sb, spread, linR, linG, linB). */
  readonly data: Float32Array;
}

function addTileSample(raw: Float32Array, counts: Uint8Array, tile: number, sr: number, sg: number, sb: number): void {
  const base = tile * MAX_TILE_SWATCHES * 5;
  const count = counts[tile]!;
  let best = -1, bestD2 = Infinity;
  for (let k = 0; k < count; k += 1) {
    const o = base + k * 5, w = raw[o]!;
    const dr = raw[o + 1]! / w - sr, dg = raw[o + 2]! / w - sg, db = raw[o + 3]! / w - sb;
    const d2 = dr * dr + dg * dg + db * db;
    if (d2 < bestD2) { bestD2 = d2; best = k; }
  }
  const sq = sr * sr + sg * sg + sb * sb;
  // Cluster radius 0.08 in sqrt-linear space (~20 sRGB levels) keeps distinct tones separate while smoothing gradients.
  if (best >= 0 && (bestD2 <= 0.0064 || count >= MAX_TILE_SWATCHES)) {
    const o = base + best * 5;
    raw[o]! += 1; raw[o + 1]! += sr; raw[o + 2]! += sg; raw[o + 3]! += sb; raw[o + 4]! += sq;
  } else {
    const o = base + count * 5;
    raw[o] = 1; raw[o + 1] = sr; raw[o + 2] = sg; raw[o + 3] = sb; raw[o + 4] = sq;
    counts[tile] = count + 1;
  }
}

function gatherSwatches(raw: Float32Array, rawCounts: Uint8Array, gw: number, gh: number, cell: number, fallbackRaw?: Float32Array, fallbackCounts?: Uint8Array): SwatchGrid {
  const nTiles = gw * gh;
  const counts = new Uint8Array(nTiles);
  const data = new Float32Array(nTiles * MAX_LOCAL_SWATCHES * 7);
  const tmpW = new Float32Array(MAX_LOCAL_SWATCHES);
  const tmpS = new Float32Array(MAX_LOCAL_SWATCHES * 4); // sr, sg, sb, sq

  const gatherAt = (tx: number, ty: number, src: Float32Array, srcCounts: Uint8Array, radius: number): number => {
    let totalW = 0, used = 0;
    const y0 = Math.max(0, ty - radius), y1 = Math.min(gh - 1, ty + radius);
    const x0 = Math.max(0, tx - radius), x1 = Math.min(gw - 1, tx + radius);
    for (let yy = y0; yy <= y1; yy += 1) {
      for (let xx = x0; xx <= x1; xx += 1) {
        const t = yy * gw + xx, cnt = srcCounts[t]!;
        const base = t * MAX_TILE_SWATCHES * 5;
        for (let k = 0; k < cnt; k += 1) {
          const o = base + k * 5, w = src[o]!;
          if (w <= 0) continue;
          totalW += w;
          const sr = src[o + 1]! / w, sg = src[o + 2]! / w, sb = src[o + 3]! / w;
          let hit = -1, bestD2 = Infinity;
          for (let m = 0; m < used; m += 1) {
            const mw = tmpW[m]!, mo = m * 4;
            const dr = tmpS[mo]! / mw - sr, dg = tmpS[mo + 1]! / mw - sg, db = tmpS[mo + 2]! / mw - sb;
            const d2 = dr * dr + dg * dg + db * db;
            if (d2 < bestD2) { bestD2 = d2; hit = m; }
          }
          if (hit >= 0 && (bestD2 <= 0.0064 || used >= MAX_LOCAL_SWATCHES)) {
            const mo = hit * 4;
            tmpW[hit]! += w; tmpS[mo]! += src[o + 1]!; tmpS[mo + 1]! += src[o + 2]!; tmpS[mo + 2]! += src[o + 3]!; tmpS[mo + 3]! += src[o + 4]!;
          } else {
            const mo = used * 4;
            tmpW[used] = w; tmpS[mo] = src[o + 1]!; tmpS[mo + 1] = src[o + 2]!; tmpS[mo + 2] = src[o + 3]!; tmpS[mo + 3] = src[o + 4]!;
            used += 1;
          }
        }
      }
    }
    if (totalW < 12) return 0;
    const minW = Math.max(2, totalW * 0.06);
    let outCnt = 0;
    const dstBase = (ty * gw + tx) * MAX_LOCAL_SWATCHES * 7;
    for (let m = 0; m < used; m += 1) {
      const mw = tmpW[m]!;
      if (mw < minW) continue;
      const mo = m * 4;
      const sr = tmpS[mo]! / mw, sg = tmpS[mo + 1]! / mw, sb = tmpS[mo + 2]! / mw;
      const spread = Math.sqrt(Math.max(0, tmpS[mo + 3]! / mw - sr * sr - sg * sg - sb * sb));
      const d = dstBase + outCnt * 7;
      data[d] = sr; data[d + 1] = sg; data[d + 2] = sb; data[d + 3] = spread;
      data[d + 4] = sr * sr; data[d + 5] = sg * sg; data[d + 6] = sb * sb;
      outCnt += 1;
    }
    return outCnt;
  };

  let anyFilled = false;
  for (let ty = 0; ty < gh; ty += 1) {
    for (let tx = 0; tx < gw; tx += 1) {
      let c = gatherAt(tx, ty, raw, rawCounts, 1);
      if (c === 0) c = gatherAt(tx, ty, raw, rawCounts, 2);
      if (c === 0) c = gatherAt(tx, ty, raw, rawCounts, 4);
      counts[ty * gw + tx] = c;
      if (c > 0) anyFilled = true;
    }
  }
  // Only fall back to unfiltered samples if the entire subject had zero distinct foreground tiles (extreme low-contrast);
  // otherwise BFS below carries genuine foreground swatches across wide loose halos so wall tiles never become foreground.
  if (!anyFilled && fallbackRaw && fallbackCounts) {
    for (let ty = 0; ty < gh; ty += 1) {
      for (let tx = 0; tx < gw; tx += 1) {
        let c = gatherAt(tx, ty, fallbackRaw, fallbackCounts, 1);
        if (c === 0) c = gatherAt(tx, ty, fallbackRaw, fallbackCounts, 3);
        counts[ty * gw + tx] = c;
      }
    }
  }
  // Propagate swatches from filled tiles to any remaining empty tiles so no tile boundary ever drops to zero swatches.
  const tq = new Int32Array(nTiles);
  let tHead = 0, tTail = 0;
  for (let t = 0; t < nTiles; t += 1) if (counts[t]! > 0) tq[tTail++] = t;
  while (tHead < tTail) {
    const t = tq[tHead++]!, tx = t % gw, ty = (t - tx) / gw;
    const cnt = counts[t]!, srcBase = t * MAX_LOCAL_SWATCHES * 7;
    for (let d = 0; d < 4; d += 1) {
      const nx = d === 0 ? tx - 1 : d === 1 ? tx + 1 : tx;
      const ny = d === 2 ? ty - 1 : d === 3 ? ty + 1 : ty;
      if (nx < 0 || nx >= gw || ny < 0 || ny >= gh) continue;
      const nt = ny * gw + nx;
      if (counts[nt]! > 0) continue;
      counts[nt] = cnt;
      data.set(data.subarray(srcBase, srcBase + cnt * 7), nt * MAX_LOCAL_SWATCHES * 7);
      tq[tTail++] = nt;
    }
  }
  return { gw, gh, cell, counts, data };
}

/** Zero-allocation scratch output for `nearestSwatch` and `bestSwatchLineFit`. */
let swatchDist = Infinity, swatchSpread = 0;
let fitSep = 0, fitProj = 0, fitLineErr = 0;

function nearestSwatch(grid: SwatchGrid, tile: number, sr: number, sg: number, sb: number): void {
  const cnt = grid.counts[tile]!;
  if (cnt === 0) { swatchDist = Infinity; swatchSpread = 0; return; }
  const base = tile * MAX_LOCAL_SWATCHES * 7;
  let bestD2 = Infinity, bestSpread = 0;
  for (let k = 0; k < cnt; k += 1) {
    const o = base + k * 7;
    const dr = sr - grid.data[o]!, dg = sg - grid.data[o + 1]!, db = sb - grid.data[o + 2]!;
    const d2 = dr * dr + dg * dg + db * db;
    if (d2 < bestD2) { bestD2 = d2; bestSpread = grid.data[o + 3]!; }
  }
  swatchDist = Math.sqrt(bestD2);
  swatchSpread = bestSpread;
}

/** Checks if linear pixel `(ir, ig, ib)` lies near a `(F, B)` segment from the tile's swatch pools. */
function bestSwatchLineFit(
  fgGrid: SwatchGrid,
  bgGrid: SwatchGrid,
  tile: number,
  ir: number,
  ig: number,
  ib: number,
  minSep: number,
): boolean {
  const fc = fgGrid.counts[tile]!, bc = bgGrid.counts[tile]!;
  if (fc === 0 || bc === 0) return false;
  const fBase = tile * MAX_LOCAL_SWATCHES * 7, bBase = tile * MAX_LOCAL_SWATCHES * 7;
  let bestErr = Infinity, bestSep = 0, bestProj = 0;
  for (let f = 0; f < fc; f += 1) {
    const fo = fBase + f * 7;
    const fr = fgGrid.data[fo + 4]!, fg = fgGrid.data[fo + 5]!, fb = fgGrid.data[fo + 6]!;
    for (let b = 0; b < bc; b += 1) {
      const bo = bBase + b * 7;
      const br = bgGrid.data[bo + 4]!, bg = bgGrid.data[bo + 5]!, bb = bgGrid.data[bo + 6]!;
      const dr = fr - br, dg = fg - bg, db = fb - bb;
      const sep = dr * dr + dg * dg + db * db;
      if (sep < minSep) continue;
      const raw = ((ir - br) * dr + (ig - bg) * dg + (ib - bb) * db) / sep;
      const proj = Math.max(0, Math.min(1, raw));
      const er = ir - (br + proj * dr), eg = ig - (bg + proj * dg), eb = ib - (bb + proj * db);
      const err = er * er + eg * eg + eb * eb;
      if (err / sep < bestErr) {
        bestErr = err / sep;
        bestSep = sep;
        bestProj = raw;
      }
    }
  }
  if (bestSep <= 0) return false;
  fitSep = bestSep; fitProj = bestProj; fitLineErr = bestErr * bestSep;
  return true;
}

interface MatteState {
  readonly fullWidth: number;
  readonly fullHeight: number;
  readonly left: number;
  readonly top: number;
  readonly w: number;
  readonly h: number;
  readonly baseReach: number;
  readonly rgb: Uint8Array;
  readonly held: Float32Array;
  readonly kind: Uint8Array;
  readonly open: Int32Array;
  readonly slot: Int32Array;
  readonly fgSwatches: SwatchGrid;
  readonly bgSwatches: SwatchGrid;
  readonly propF: Float32Array;
  readonly propB: Float32Array;
  readonly pairs: Float32Array;
  readonly share: Float32Array;
  readonly trust: Uint8Array;
  readonly settled: Float32Array;
  readonly sure: Float32Array;
  readonly colors: Float32Array;
  readonly apartness: Float32Array;
}

/** Builds the cropped work region, multi-swatch pools, adaptive trimap (gaps + fur + strands) and propagated colors. */
function prepareEdgeMatte(mask: ArrayLike<number>, maskScale: number, rgba: ArrayLike<number>, fullWidth: number, fullHeight: number): MatteState | null {
  const nFull = fullWidth * fullHeight;
  if (rgba.length < nFull * 4 || mask.length !== nFull) return null;
  const thresh = maskScale * 0.5;
  let left = fullWidth, right = -1, top = fullHeight, foot = -1;
  for (let y = 0; y < fullHeight; y += 1) {
    const row = y * fullWidth;
    for (let x = 0; x < fullWidth; x += 1) {
      if (mask[row + x]! >= thresh) {
        if (x < left) left = x;
        if (x > right) right = x;
        if (y < top) top = y;
        if (y > foot) foot = y;
      }
    }
  }
  if (right < 0) return null;

  const longSide = Math.max(fullWidth, fullHeight);
  const baseReach = Math.max(3, Math.min(8, Math.round(longSide * 0.0025)));
  const gapReach = Math.max(52, Math.min(180, Math.round(longSide * 0.16)));
  const outerReach = Math.max(56, Math.min(72, Math.round(longSide * 0.22)));
  const pad = outerReach + 8;

  left = Math.max(0, left - pad); top = Math.max(0, top - pad);
  right = Math.min(fullWidth - 1, right + pad); foot = Math.min(fullHeight - 1, foot + pad);
  const w = right - left + 1, h = foot - top + 1, n = w * h;
  const rgb = new Uint8Array(n * 4);
  const solid = new Uint8Array(n);
  const held = new Float32Array(n);
  const invScale = 1 / maskScale;
  let solidCount = 0;
  for (let y = 0; y < h; y += 1) {
    const srcRow = (y + top) * fullWidth + left;
    const dstRow = y * w;
    for (let x = 0; x < w; x += 1) {
      const s = srcRow + x, d = dstRow + x;
      const p4 = s * 4, d4 = d * 4;
      rgb[d4] = rgba[p4]!; rgb[d4 + 1] = rgba[p4 + 1]!; rgb[d4 + 2] = rgba[p4 + 2]!; rgb[d4 + 3] = rgba[p4 + 3]!;
      const mv = mask[s]! * invScale;
      held[d] = mv;
      if (mv >= 0.5) { solid[d] = 1; solidCount += 1; }
    }
  }

  const inside = stepsToValue(solid, 0, w, h, gapReach + 2);
  const outside = stepsToValue(solid, 1, w, h, outerReach + 2);

  // Build local multi-swatch background pool first from exterior pixels.
  const cell = Math.max(16, Math.min(32, Math.round(Math.max(w, h) / 24)));
  const gw = Math.ceil(w / cell), gh = Math.ceil(h / cell);
  const stride = n > 4_000_000 ? 4 : n > 400_000 ? 2 : 1;
  const rawBg = new Float32Array(gw * gh * MAX_TILE_SWATCHES * 5);
  const rawBgCnt = new Uint8Array(gw * gh);
  const bgMinDist = Math.min(32, Math.max(20, Math.round(outerReach * 0.45)));
  const bgMaxDist = outerReach + cell * 2;
  let bgSamples = 0;
  for (let y = 0; y < h; y += stride) {
    const ty = Math.floor(y / cell) * gw;
    for (let x = 0; x < w; x += stride) {
      const i = y * w + x;
      const od = outside[i]!;
      if (od <= bgMinDist || od > bgMaxDist || rgb[i * 4 + 3] === 0) continue;
      addTileSample(rawBg, rawBgCnt, ty + Math.floor(x / cell), SQRT_LIN[rgb[i * 4]!]!, SQRT_LIN[rgb[i * 4 + 1]!]!, SQRT_LIN[rgb[i * 4 + 2]!]!);
      bgSamples += 1;
    }
  }
  if (bgSamples < 24) {
    for (let y = 0; y < h; y += stride) {
      const ty = Math.floor(y / cell) * gw;
      for (let x = 0; x < w; x += stride) {
        const i = y * w + x;
        const od = outside[i]!;
        if (od <= baseReach || od > bgMaxDist || rgb[i * 4 + 3] === 0) continue;
        addTileSample(rawBg, rawBgCnt, ty + Math.floor(x / cell), SQRT_LIN[rgb[i * 4]!]!, SQRT_LIN[rgb[i * 4 + 1]!]!, SQRT_LIN[rgb[i * 4 + 2]!]!);
      }
    }
  }
  let bgSwatches = gatherSwatches(rawBg, rawBgCnt, gw, gh, cell);

  // Initial base trimap: narrow band around coarse contour so plain hard edges and thin trims stay protected.
  const kind = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    if (solid[i]) kind[i] = inside[i]! > baseReach ? SURE_FG : UNKNOWN;
    else kind[i] = outside[i]! > baseReach ? SURE_BG : UNKNOWN;
  }

  // Pre-build a high-contrast core foreground swatch pool (`> 0.12` away from exterior background) so the exterior
  // background flood stops cleanly at genuine same-hue solid objects (e.g. a ceramic mug on sand) without ever
  // mistaking a softly shaded wall gradient (typically 0.04-0.08 drift) for foreground.
  const rawCoreFg = new Float32Array(gw * gh * MAX_TILE_SWATCHES * 5);
  const rawCoreFgCnt = new Uint8Array(gw * gh);
  const fgMaxDist = gapReach + cell * 2;
  for (let y = 0; y < h; y += stride) {
    const ty = Math.floor(y / cell) * gw;
    for (let x = 0; x < w; x += stride) {
      const i = y * w + x;
      const id = inside[i]!;
      if (id <= baseReach || id > fgMaxDist || rgb[i * 4 + 3] === 0) continue;
      const tile = ty + Math.floor(x / cell);
      const sr = SQRT_LIN[rgb[i * 4]!]!, sg = SQRT_LIN[rgb[i * 4 + 1]!]!, sb = SQRT_LIN[rgb[i * 4 + 2]!]!;
      nearestSwatch(bgSwatches, tile, sr, sg, sb);
      if (swatchDist > Math.max(0.12, Math.min(0.18, 2.5 * swatchSpread + 0.05))) {
        addTileSample(rawCoreFg, rawCoreFgCnt, tile, sr, sg, sb);
      }
    }
  }
  const coreFgSwatches = gatherSwatches(rawCoreFg, rawCoreFgCnt, gw, gh, cell);

  // Precompute per-tile background busyness (high color spread means textured/cluttered backdrop rather than a smooth wall).
  const tileBusy = new Uint8Array(gw * gh);
  for (let t = 0; t < gw * gh; t += 1) {
    const cnt = bgSwatches.counts[t]!, base = t * MAX_LOCAL_SWATCHES * 7;
    let maxSp = 0;
    for (let k = 0; k < cnt; k += 1) {
      const sp = bgSwatches.data[base + k * 7 + 3]!;
      if (sp > maxSp) maxSp = sp;
    }
    if (maxSp > 0.045) tileBusy[t] = 1;
  }

  // 1a) Continuous exterior background flood into loose coarse halos and open notches (curls, fur, leaf gaps, gradients).
  // Walking pixel-to-pixel from the exterior follows smooth wall/sky lighting gradients with zero tile boundary seams,
  // while stopping cleanly at real object edges (including low-contrast linen, pale trims, or same-hue products).
  const compQueue = new Int32Array(n);
  const seedIdx = new Int32Array(n).fill(-1);
  const acceptedGap = new Uint8Array(n);
  let anyGap = false;
  let fHead = 0, fTail = 0;
  for (let y = 0; y < h; y += 1) {
    const ty = Math.floor(y / cell) * gw;
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      const i = row + x;
      if (outside[i]! !== 1 || rgb[i * 4 + 3] === 0) continue;
      const tile = ty + Math.floor(x / cell);
      nearestSwatch(bgSwatches, tile, SQRT_LIN[rgb[i * 4]!]!, SQRT_LIN[rgb[i * 4 + 1]!]!, SQRT_LIN[rgb[i * 4 + 2]!]!);
      const seedTol = tileBusy[tile] ? 0.052 : 0.078;
      if (swatchDist <= seedTol) {
        seedIdx[i] = i;
        compQueue[fTail++] = i;
      }
    }
  }
  let floodedSamples = 0;
  while (fHead < fTail) {
    const cur = compQueue[fHead++]!;
    const cx = cur % w, cy = (cur - cx) / w;
    const cSr = SQRT_LIN[rgb[cur * 4]!]!, cSg = SQRT_LIN[rgb[cur * 4 + 1]!]!, cSb = SQRT_LIN[rgb[cur * 4 + 2]!]!;
    const anchor = seedIdx[cur]!;
    const aSr = SQRT_LIN[rgb[anchor * 4]!]!, aSg = SQRT_LIN[rgb[anchor * 4 + 1]!]!, aSb = SQRT_LIN[rgb[anchor * 4 + 2]!]!;
    const busyBg = tileBusy[Math.floor(((anchor - (anchor % w)) / w) / cell) * gw + Math.floor((anchor % w) / cell)]! !== 0;
    for (let d = 0; d < 4; d += 1) {
      const nx = d === 0 ? cx - 1 : d === 1 ? cx + 1 : cx;
      const ny = d === 2 ? cy - 1 : d === 3 ? cy + 1 : cy;
      if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
      const nb = ny * w + nx;
      const nbIn = inside[nb]!;
      if (seedIdx[nb]! >= 0 || !solid[nb] || nbIn > gapReach || rgb[nb * 4 + 3] === 0) continue;
      const nSr = SQRT_LIN[rgb[nb * 4]!]!, nSg = SQRT_LIN[rgb[nb * 4 + 1]!]!, nSb = SQRT_LIN[rgb[nb * 4 + 2]!]!;
      const stepDist = Math.hypot(nSr - cSr, nSg - cSg, nSb - cSb);
      const stepTol = busyBg ? 0.022 : 0.032;
      if (stepDist > stepTol) continue;
      const anchorDist = Math.hypot(nSr - aSr, nSg - aSg, nSb - aSb);
      // Allow smooth lighting gradients over long spans (inside >> baseReach) while blocking abrupt low-contrast
      // hard edges and pale trims right at the contour (e.g. 0.065 jump within 2 px).
      const maxAnchorTol = busyBg ? 0.055 : 0.095;
      const localAnchorTol = Math.min(maxAnchorTol, 0.042 + nbIn * 0.0022);
      if (anchorDist > localAnchorTol) continue;
      const tile = Math.floor(ny / cell) * gw + Math.floor(nx / cell);
      if (busyBg) {
        nearestSwatch(bgSwatches, tile, nSr, nSg, nSb);
        if (swatchDist > 0.052) continue;
      }
      // Refuse to flood into pixels matching the subject's high-contrast core foreground colors.
      nearestSwatch(coreFgSwatches, tile, nSr, nSg, nSb);
      if (swatchDist < Math.max(0.08, anchorDist * 1.5)) continue;
      seedIdx[nb] = anchor;
      acceptedGap[nb] = 1;
      kind[nb] = UNKNOWN;
      anyGap = true;
      compQueue[fTail++] = nb;
      // Only feed deep flooded background pixels into rawBg so anti-aliased boundary pixels never pollute bgSwatches.
      if (nbIn > baseReach + 2 && (nx % stride === 0) && (ny % stride === 0)) {
        addTileSample(rawBg, rawBgCnt, tile, nSr, nSg, nSb);
        floodedSamples += 1;
      }
    }
  }
  // Refresh bgSwatches with flooded local background colors so enclosed pockets inside curls/leaves see exact nearby wall colors.
  if (floodedSamples > 0) bgSwatches = gatherSwatches(rawBg, rawBgCnt, gw, gh, cell);
  // When flooding opened a loose coarse halo, also mark verified exterior baseReach pixels as acceptedGap so the 5x5
  // pure-background check bridges cleanly across the old coarse contour with zero ghost crust.
  if (anyGap) {
    for (let y = 0; y < h; y += 1) {
      const ty = Math.floor(y / cell) * gw;
      const row = y * w;
      for (let x = 0; x < w; x += 1) {
        const i = row + x;
        const od = outside[i]!;
        if (od === 0 || od > baseReach || rgb[i * 4 + 3] === 0) continue;
        const tile = ty + Math.floor(x / cell);
        nearestSwatch(bgSwatches, tile, SQRT_LIN[rgb[i * 4]!]!, SQRT_LIN[rgb[i * 4 + 1]!]!, SQRT_LIN[rgb[i * 4 + 2]!]!);
        if (swatchDist <= (tileBusy[tile] ? 0.052 : 0.078)) acceptedGap[i] = 1;
      }
    }
  }

  // Build clean foreground swatch pool from remaining interior pixels (excluding exterior-flooded wall halo).
  const rawFg = new Float32Array(gw * gh * MAX_TILE_SWATCHES * 5);
  const rawFgCnt = new Uint8Array(gw * gh);
  const rawFgAll = new Float32Array(gw * gh * MAX_TILE_SWATCHES * 5);
  const rawFgAllCnt = new Uint8Array(gw * gh);
  for (let y = 0; y < h; y += stride) {
    const ty = Math.floor(y / cell) * gw;
    for (let x = 0; x < w; x += stride) {
      const i = y * w + x;
      const id = inside[i]!;
      if (id <= baseReach || id > fgMaxDist || acceptedGap[i] || rgb[i * 4 + 3] === 0) continue;
      const tile = ty + Math.floor(x / cell);
      const sr = SQRT_LIN[rgb[i * 4]!]!, sg = SQRT_LIN[rgb[i * 4 + 1]!]!, sb = SQRT_LIN[rgb[i * 4 + 2]!]!;
      addTileSample(rawFgAll, rawFgAllCnt, tile, sr, sg, sb);
      nearestSwatch(bgSwatches, tile, sr, sg, sb);
      if (swatchDist > Math.max(0.055, Math.min(0.11, 2.2 * swatchSpread + 0.018))) {
        addTileSample(rawFg, rawFgCnt, tile, sr, sg, sb);
      }
    }
  }
  const fgSwatches = gatherSwatches(rawFg, rawFgCnt, gw, gh, cell, rawFgAll, rawFgAllCnt);

  // 1b) Enclosed interior pockets (gaps between leaves, curl loops, basket handles) not reached by the exterior flood.
  const bgLike = new Uint8Array(n);
  for (let y = 0; y < h; y += 1) {
    const ty = Math.floor(y / cell) * gw;
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      const i = row + x;
      if (!solid[i] || acceptedGap[i] || inside[i]! > gapReach || rgb[i * 4 + 3] === 0) continue;
      const tile = ty + Math.floor(x / cell);
      const sr = SQRT_LIN[rgb[i * 4]!]!, sg = SQRT_LIN[rgb[i * 4 + 1]!]!, sb = SQRT_LIN[rgb[i * 4 + 2]!]!;
      nearestSwatch(bgSwatches, tile, sr, sg, sb);
      const bDist = swatchDist, bSpread = swatchSpread;
      const tol = Math.max(0.044, Math.min(0.085, 2.2 * bSpread + 0.018));
      if (bDist > tol) continue;
      nearestSwatch(fgSwatches, tile, sr, sg, sb);
      if (swatchDist >= Math.max(0.10, 2.1 * bDist)) bgLike[i] = 1;
    }
  }

  const seen = new Uint8Array(n);
  for (let start = 0; start < n; start += 1) {
    if (!bgLike[start] || seen[start]) continue;
    let head = 0, tail = 0;
    compQueue[tail++] = start;
    seen[start] = 1;
    let touchesOuter = false, rimContrast = 0, rimStep = 0, rimCnt = 0;
    let minIn = 255, gx0 = w, gx1 = 0, gy0 = h, gy1 = 0;
    while (head < tail) {
      const cur = compQueue[head++]!;
      const id = inside[cur]!;
      if (id < minIn) minIn = id;
      if (id <= baseReach + 1) touchesOuter = true;
      const x = cur % w, y = (cur - x) / w;
      if (x < gx0) gx0 = x; if (x > gx1) gx1 = x;
      if (y < gy0) gy0 = y; if (y > gy1) gy1 = y;
      const tile = Math.floor(y / cell) * gw + Math.floor(x / cell);
      const cSr = SQRT_LIN[rgb[cur * 4]!]!, cSg = SQRT_LIN[rgb[cur * 4 + 1]!]!, cSb = SQRT_LIN[rgb[cur * 4 + 2]!]!;
      for (let d = 0; d < 4; d += 1) {
        const nx = d === 0 ? x - 1 : d === 1 ? x + 1 : x;
        const ny = d === 2 ? y - 1 : d === 3 ? y + 1 : y;
        if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
        const nb = ny * w + nx;
        if (bgLike[nb]) {
          if (!seen[nb]) { seen[nb] = 1; compQueue[tail++] = nb; }
        } else if (acceptedGap[nb]) {
          touchesOuter = true;
        } else if (solid[nb]) {
          // Measure both 2-px rim contrast and 1-px border step: real gaps between leaves/curls/handles meet a sharp
          // step edge, whereas smooth shading/reflections on glossy ceramics drift gently across the rim.
          const rx = Math.max(0, Math.min(w - 1, x + (nx - x) * 2));
          const ry = Math.max(0, Math.min(h - 1, y + (ny - y) * 2));
          const rp = ry * w + rx;
          if (!bgLike[rp] && !acceptedGap[rp]) {
            nearestSwatch(bgSwatches, tile, SQRT_LIN[rgb[rp * 4]!]!, SQRT_LIN[rgb[rp * 4 + 1]!]!, SQRT_LIN[rgb[rp * 4 + 2]!]!);
            rimContrast += swatchDist;
            rimStep += Math.hypot(SQRT_LIN[rgb[nb * 4]!]! - cSr, SQRT_LIN[rgb[nb * 4 + 1]!]! - cSg, SQRT_LIN[rgb[nb * 4 + 2]!]! - cSb);
            rimCnt += 1;
          }
        }
      }
    }
    const gwBox = gx1 - gx0 + 1, ghBox = gy1 - gy0 + 1;
    // A crisp rectangular label deep inside a solid product fills its box and sits far from the outer edge: keep it solid.
    const isDeepLabel = minIn > baseReach * 4 && Math.min(gwBox, ghBox) >= 18 && tail >= gwBox * ghBox * 0.88;
    const sharpRim = rimCnt > 0 && rimContrast / rimCnt >= 0.24 && rimStep / rimCnt >= 0.065;
    const accept = touchesOuter || (!isDeepLabel && tail >= 4 && tail <= solidCount * 0.35 && sharpRim);
    if (!accept) continue;
    anyGap = true;
    for (let k = 0; k < tail; k += 1) {
      const idx = compQueue[k]!;
      acceptedGap[idx] = 1;
      kind[idx] = UNKNOWN;
    }
  }

  if (anyGap) {
    // Pure interior of a verified gap (at least 2 px from any non-gap pixel) becomes SURE_BG so rays inside deep gaps sample local B immediately without mistaking noisy highlights for background.
    const expandR = Math.max(2, Math.min(3, Math.round(baseReach * 0.75)));
    for (let y = 0; y < h; y += 1) {
      const row = y * w;
      for (let x = 0; x < w; x += 1) {
        const i = row + x;
        if (!acceptedGap[i]) continue;
        let pure = true;
        for (let dy = -2; dy <= 2 && pure; dy += 1) {
          const ny = y + dy;
          if (ny < 0 || ny >= h) { pure = false; break; }
          const nrow = ny * w;
          for (let dx = -2; dx <= 2; dx += 1) {
            const nx = x + dx;
            if (nx < 0 || nx >= w || (!acceptedGap[nrow + nx] && kind[nrow + nx] !== SURE_BG)) { pure = false; break; }
          }
        }
        if (pure) {
          kind[i] = SURE_BG;
          continue;
        }
        // Only dilate UNKNOWN around interior gap pixels (never around exterior baseReach seeds, which already sit next to baseReach UNKNOWN).
        if (!solid[i]) continue;
        // Dilate UNKNOWN around gap edges so mixed rims of comb teeth, grass blades, leaves and curls are matted cleanly.
        for (let dy = -expandR; dy <= expandR; dy += 1) {
          const ny = y + dy;
          if (ny < 0 || ny >= h) continue;
          const nrow = ny * w;
          for (let dx = -expandR; dx <= expandR; dx += 1) {
            const nx = x + dx;
            if (nx >= 0 && nx < w && kind[nrow + nx] === SURE_FG) kind[nrow + nx] = UNKNOWN;
          }
        }
      }
    }
  }

  // 2) Inward soft-fur flood: open connected collinear (F, B) mix pixels inside solid so wide soft fur fringes lose pale rims.
  // Require genuine local color transition in the 3x3 neighborhood so solid flat trims (like a pale rim on a dark mug/disc)
  // or smooth ceramic bodies are never mistaken for soft fur.
  const mixReach = Math.min(28, Math.max(18, baseReach * 5));
  let mHead = 0, mTail = 0;
  seen.fill(0);
  for (let i = 0; i < n; i += 1) {
    if (kind[i] === UNKNOWN && solid[i]) { compQueue[mTail++] = i; seen[i] = 1; }
  }
  while (mHead < mTail) {
    const cur = compQueue[mHead++]!;
    const x = cur % w, y = (cur - x) / w;
    for (let d = 0; d < 4; d += 1) {
      const nx = d === 0 ? x - 1 : d === 1 ? x + 1 : x;
      const ny = d === 2 ? y - 1 : d === 3 ? y + 1 : y;
      if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
      const nb = ny * w + nx;
      if (seen[nb] || kind[nb] !== SURE_FG || inside[nb]! > mixReach || rgb[nb * 4 + 3] === 0) continue;
      seen[nb] = 1;
      const sr = SQRT_LIN[rgb[nb * 4]!]!, sg = SQRT_LIN[rgb[nb * 4 + 1]!]!, sb = SQRT_LIN[rgb[nb * 4 + 2]!]!;
      let maxVar = 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        const yy = ny + dy;
        if (yy < 0 || yy >= h) continue;
        const row = yy * w;
        for (let dx = -1; dx <= 1; dx += 1) {
          const xx = nx + dx;
          if ((dx === 0 && dy === 0) || xx < 0 || xx >= w) continue;
          const p4 = (row + xx) * 4;
          const dv = Math.hypot(SQRT_LIN[rgb[p4]!]! - sr, SQRT_LIN[rgb[p4 + 1]!]! - sg, SQRT_LIN[rgb[p4 + 2]!]! - sb);
          if (dv > maxVar) maxVar = dv;
        }
      }
      if (maxVar < 0.020) continue;
      const tile = Math.floor(ny / cell) * gw + Math.floor(nx / cell);
      nearestSwatch(fgSwatches, tile, sr, sg, sb);
      if (swatchDist <= Math.max(0.045, 2.0 * swatchSpread)) continue;
      if (bestSwatchLineFit(fgSwatches, bgSwatches, tile, LIN[rgb[nb * 4]!]!, LIN[rgb[nb * 4 + 1]!]!, LIN[rgb[nb * 4 + 2]!]!, 0.03)
        && fitProj >= 0.06 && fitProj <= 0.86 && fitLineErr <= 0.025 * fitSep) {
        kind[nb] = UNKNOWN;
        compQueue[mTail++] = nb;
      }
    }
  }

  // 3) Outer thin strands, curls, whiskers and grass tips extending outside the coarse mask up to outerReach.
  const fgLike = new Uint8Array(n);
  let anyOuterCand = false;
  for (let y = 0; y < h; y += 1) {
    const ty = Math.floor(y / cell) * gw;
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      const i = row + x;
      const od = outside[i]!;
      if (solid[i] || od <= baseReach || od > outerReach || rgb[i * 4 + 3] === 0) continue;
      const tile = ty + Math.floor(x / cell);
      const sr = SQRT_LIN[rgb[i * 4]!]!, sg = SQRT_LIN[rgb[i * 4 + 1]!]!, sb = SQRT_LIN[rgb[i * 4 + 2]!]!;
      nearestSwatch(bgSwatches, tile, sr, sg, sb);
      if (swatchDist <= Math.max(0.045, Math.min(0.095, 2.3 * swatchSpread + 0.018))) continue;
      if (bestSwatchLineFit(fgSwatches, bgSwatches, tile, LIN[rgb[i * 4]!]!, LIN[rgb[i * 4 + 1]!]!, LIN[rgb[i * 4 + 2]!]!, 0.02)
        && fitProj >= 0.16 && fitProj <= 1.12 && fitLineErr <= 0.04 * fitSep) {
        fgLike[i] = 1;
        anyOuterCand = true;
      }
    }
  }

  if (anyOuterCand) {
    // Only thin structures (strands, curl loops, whiskers, grass blades, leaves, fur tufts) grow outward: thick solid objects are refused.
    const strandHalf = Math.max(5, Math.min(9, Math.round(baseReach * 1.8)));
    const isThin = (idx: number): boolean => {
      const x = idx % w, y = (idx - x) / w;
      const axes = [[1, 0], [0, 1], [1, 1], [1, -1]] as const;
      for (let a = 0; a < 4; a += 1) {
        const [dx, dy] = axes[a]!;
        let span = 1;
        for (let s = 1; s <= strandHalf; s += 1) {
          const nx = x + dx * s, ny = y + dy * s;
          if (nx < 0 || nx >= w || ny < 0 || ny >= h || !fgLike[ny * w + nx]) break;
          span += 1;
        }
        for (let s = 1; s <= strandHalf; s += 1) {
          const nx = x - dx * s, ny = y - dy * s;
          if (nx < 0 || nx >= w || ny < 0 || ny >= h || !fgLike[ny * w + nx]) break;
          span += 1;
        }
        if (span <= strandHalf * 2) return true;
      }
      return false;
    };

    let oHead = 0, oTail = 0;
    seen.fill(0);
    for (let y = 0; y < h; y += 1) {
      const row = y * w;
      for (let x = 0; x < w; x += 1) {
        const i = row + x;
        if (!fgLike[i] || outside[i]! !== baseReach + 1) continue;
        if (isThin(i)) { seen[i] = 1; compQueue[oTail++] = i; }
      }
    }
    while (oHead < oTail) {
      const cur = compQueue[oHead++]!;
      const x = cur % w, y = (cur - x) / w;
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = y + dy;
        if (ny < 0 || ny >= h) continue;
        const nrow = ny * w;
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx;
          if ((dx === 0 && dy === 0) || nx < 0 || nx >= w) continue;
          const nb = nrow + nx;
          if (seen[nb] || !fgLike[nb]) continue;
          if (isThin(nb)) { seen[nb] = 1; compQueue[oTail++] = nb; }
        }
      }
    }
    const padOut = baseReach >= 6 ? 2 : 1;
    for (let k = 0; k < oTail; k += 1) {
      const cur = compQueue[k]!, x = cur % w, y = (cur - x) / w;
      for (let dy = -padOut; dy <= padOut; dy += 1) {
        const ny = y + dy;
        if (ny < 0 || ny >= h) continue;
        const nrow = ny * w;
        for (let dx = -padOut; dx <= padOut; dx += 1) {
          const nx = x + dx;
          if (nx >= 0 && nx < w && kind[nrow + nx] === SURE_BG) kind[nrow + nx] = UNKNOWN;
        }
      }
    }
  }

  let openCount = 0;
  for (let i = 0; i < n; i += 1) if (kind[i] === UNKNOWN) openCount += 1;
  const open = new Int32Array(openCount);
  const slot = new Int32Array(n).fill(-1);
  for (let i = 0, at = 0; i < n; i += 1) {
    if (kind[i] === UNKNOWN) { open[at] = i; slot[i] = at; at += 1; }
  }

  // Fast 8-connected BFS propagation of nearest SURE_FG and SURE_BG linear RGB across UNKNOWN pixels.
  const propagate = (targetSide: number): Float32Array => {
    const out = new Float32Array(openCount * 4); // r, g, b, dist
    const q = new Int32Array(openCount);
    let qHead = 0, qTail = 0;
    for (let at = 0; at < openCount; at += 1) {
      const i = open[at]!, x = i % w, y = (i - x) / w;
      let sr = 0, sg = 0, sb = 0, hits = 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = y + dy;
        if (ny < 0 || ny >= h) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx;
          if ((dx === 0 && dy === 0) || nx < 0 || nx >= w) continue;
          const nb = ny * w + nx;
          if (kind[nb] !== targetSide || rgb[nb * 4 + 3] === 0) continue;
          sr += LIN[rgb[nb * 4]!]!; sg += LIN[rgb[nb * 4 + 1]!]!; sb += LIN[rgb[nb * 4 + 2]!]!;
          hits += 1;
        }
      }
      if (hits > 0) {
        const o = at * 4;
        out[o] = sr / hits; out[o + 1] = sg / hits; out[o + 2] = sb / hits; out[o + 3] = 1;
        q[qTail++] = at;
      }
    }
    while (qHead < qTail) {
      const at = q[qHead++]!;
      const o = at * 4, dist = out[o + 3]!;
      if (dist >= 72) continue;
      const i = open[at]!, x = i % w, y = (i - x) / w;
      const r = out[o]!, g = out[o + 1]!, b = out[o + 2]!;
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = y + dy;
        if (ny < 0 || ny >= h) continue;
        const nrow = ny * w;
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx;
          if ((dx === 0 && dy === 0) || nx < 0 || nx >= w) continue;
          const m = slot[nrow + nx]!;
          if (m < 0 || out[m * 4 + 3]! > 0) continue;
          const mo = m * 4;
          out[mo] = r; out[mo + 1] = g; out[mo + 2] = b; out[mo + 3] = dist + 1;
          q[qTail++] = m;
        }
      }
    }
    return out;
  };

  return {
    fullWidth, fullHeight, left, top, w, h, baseReach, rgb, held, kind, open, slot, fgSwatches, bgSwatches,
    propF: propagate(SURE_FG), propB: propagate(SURE_BG),
    pairs: new Float32Array(openCount * 6), share: new Float32Array(openCount), trust: new Uint8Array(openCount),
    settled: new Float32Array(openCount), sure: new Float32Array(openCount),
    colors: new Float32Array(openCount * 3), apartness: new Float32Array(openCount * 3),
  };
}

/** Shared-sampling directional search for open pixels in `[from, to)`. */
function sampleOpenRange(state: MatteState, from: number, to: number): void {
  const { w, h, rgb, held, kind, open, fgSwatches, bgSwatches, propF, propB, pairs, share, trust } = state;
  const fCands = new Float32Array(12 * 4), bCands = new Float32Array(12 * 4);
  const rayCos = new Float32Array(MATTE_RAYS * MATTE_TURNS), raySin = new Float32Array(MATTE_RAYS * MATTE_TURNS);
  for (let t = 0; t < MATTE_TURNS; t += 1) {
    const turn = t / MATTE_TURNS;
    for (let r = 0; r < MATTE_RAYS; r += 1) {
      const ang = ((r + turn) * 2 * Math.PI) / MATTE_RAYS;
      rayCos[t * MATTE_RAYS + r] = Math.cos(ang);
      raySin[t * MATTE_RAYS + r] = Math.sin(ang);
    }
  }
  const addUnique = (buf: Float32Array, count: number, r: number, g: number, b: number, dist: number, max: number): number => {
    for (let k = 0; k < count; k += 1) {
      const o = k * 4;
      const dr = buf[o]! - r, dg = buf[o + 1]! - g, db = buf[o + 2]! - b;
      if (dr * dr + dg * dg + db * db < 0.001) {
        if (dist < buf[o + 3]!) buf[o + 3] = dist;
        return count;
      }
    }
    if (count < max) {
      const o = count * 4;
      buf[o] = r; buf[o + 1] = g; buf[o + 2] = b; buf[o + 3] = dist;
      return count + 1;
    }
    return count;
  };

  for (let at = from; at < to; at += 1) {
    const i = open[at]!, x = i % w, y = (i - x) / w;
    const ir = LIN[rgb[i * 4]!]!, ig = LIN[rgb[i * 4 + 1]!]!, ib = LIN[rgb[i * 4 + 2]!]!;
    const sr = SQRT_LIN[rgb[i * 4]!]!, sg = SQRT_LIN[rgb[i * 4 + 1]!]!, sb = SQRT_LIN[rgb[i * 4 + 2]!]!;
    const hVal = held[i]!;
    let fc = 0, bc = 0;
    const turnBase = ((x % 3) + (y % 3) * 3) * MATTE_RAYS;
    for (let ray = 0; ray < MATTE_RAYS; ray += 1) {
      const dx = rayCos[turnBase + ray]!, dy = raySin[turnBase + ray]!;
      let wantF = true, wantB = true;
      for (let s = 0; s < RAY_STEPS.length && (wantF || wantB); s += 1) {
        const step = RAY_STEPS[s]!;
        const px = Math.round(x + dx * step), py = Math.round(y + dy * step);
        if (px < 0 || py < 0 || px >= w || py >= h) break;
        const p = py * w + px, side = kind[p]!;
        if (side === SURE_FG && wantF && rgb[p * 4 + 3]! > 0) {
          wantF = false;
          fc = addUnique(fCands, fc, LIN[rgb[p * 4]!]!, LIN[rgb[p * 4 + 1]!]!, LIN[rgb[p * 4 + 2]!]!, step, 6);
        } else if (side === SURE_BG && wantB && rgb[p * 4 + 3]! > 0) {
          wantB = false;
          bc = addUnique(bCands, bc, LIN[rgb[p * 4]!]!, LIN[rgb[p * 4 + 1]!]!, LIN[rgb[p * 4 + 2]!]!, step, 6);
        }
      }
    }
    if (propF[at * 4 + 3]! > 0) fc = addUnique(fCands, fc, propF[at * 4]!, propF[at * 4 + 1]!, propF[at * 4 + 2]!, propF[at * 4 + 3]!, 7);
    if (propB[at * 4 + 3]! > 0) bc = addUnique(bCands, bc, propB[at * 4]!, propB[at * 4 + 1]!, propB[at * 4 + 2]!, propB[at * 4 + 3]!, 7);
    const tile = Math.floor(y / fgSwatches.cell) * fgSwatches.gw + Math.floor(x / fgSwatches.cell);
    if (fc < 2) {
      const cnt = fgSwatches.counts[tile]!, base = tile * MAX_LOCAL_SWATCHES * 7;
      for (let k = 0; k < cnt; k += 1) {
        const o = base + k * 7;
        fc = addUnique(fCands, fc, fgSwatches.data[o + 4]!, fgSwatches.data[o + 5]!, fgSwatches.data[o + 6]!, 24, 9);
      }
    }
    if (bc < 2) {
      const cnt = bgSwatches.counts[tile]!, base = tile * MAX_LOCAL_SWATCHES * 7;
      for (let k = 0; k < cnt; k += 1) {
        const o = base + k * 7;
        bc = addUnique(bCands, bc, bgSwatches.data[o + 4]!, bgSwatches.data[o + 5]!, bgSwatches.data[o + 6]!, 24, 9);
      }
    }

    let best = Infinity, bestAlpha = hVal;
    let bfr = 0, bfg = 0, bfb = 0, bbr = 0, bbg = 0, bbb = 0;
    for (let f = 0; f < fc; f += 1) {
      const fo = f * 4;
      const fr = fCands[fo]!, fg = fCands[fo + 1]!, fb = fCands[fo + 2]!, fd = fCands[fo + 3]!;
      for (let k = 0; k < bc; k += 1) {
        const bo = k * 4;
        const br = bCands[bo]!, bg = bCands[bo + 1]!, bb = bCands[bo + 2]!, bd = bCands[bo + 3]!;
        const dr = fr - br, dg = fg - bg, db = fb - bb;
        const apart = dr * dr + dg * dg + db * db;
        const mix = apart < 1e-5 ? hVal : Math.max(0, Math.min(1, ((ir - br) * dr + (ig - bg) * dg + (ib - bb) * db) / apart));
        const mr = Math.sqrt(Math.max(0, br + mix * dr)), mg = Math.sqrt(Math.max(0, bg + mix * dg)), mb = Math.sqrt(Math.max(0, bb + mix * db));
        const misfit = Math.hypot(sr - mr, sg - mg, sb - mb);
        const cost = misfit + 0.0007 * (fd + bd) + 0.004 * Math.abs(mix - hVal);
        if (cost < best) {
          best = cost; bestAlpha = mix;
          bfr = fr; bfg = fg; bfb = fb; bbr = br; bbg = bg; bbb = bb;
        }
      }
    }
    share[at] = bestAlpha;
    if (best < Infinity) {
      trust[at] = 1;
      const po = at * 6;
      pairs[po] = bfr; pairs[po + 1] = bfg; pairs[po + 2] = bfb;
      pairs[po + 3] = bbr; pairs[po + 4] = bbg; pairs[po + 5] = bbb;
    }
  }
}

/** Compact 13-neighbor pair gathering for open pixels in `[from, to)`. */
function gatherOpenRange(state: MatteState, from: number, to: number): void {
  const { w, h, rgb, held, open, slot, pairs, share, trust, settled, sure, colors, apartness } = state;
  for (let at = from; at < to; at += 1) {
    const i = open[at]!, x = i % w, y = (i - x) / w;
    const ir = LIN[rgb[i * 4]!]!, ig = LIN[rgb[i * 4 + 1]!]!, ib = LIN[rgb[i * 4 + 2]!]!;
    const sr = SQRT_LIN[rgb[i * 4]!]!, sg = SQRT_LIN[rgb[i * 4 + 1]!]!, sb = SQRT_LIN[rgb[i * 4 + 2]!]!;
    const hVal = held[i]!;
    let c0 = Infinity, c1 = Infinity, c2 = Infinity, a0 = -1, a1 = -1, a2 = -1;
    for (let n = 0; n < GATHER_OFFSETS.length; n += 2) {
      const dx = GATHER_OFFSETS[n]!, dy = GATHER_OFFSETS[n + 1]!;
      const px = x + dx, py = y + dy;
      if (px < 0 || py < 0 || px >= w || py >= h) continue;
      const other = slot[py * w + px]!;
      if (other < 0 || !trust[other]) continue;
      const po = other * 6;
      const br = pairs[po + 3]!, bg = pairs[po + 4]!, bb = pairs[po + 5]!;
      const dr = pairs[po]! - br, dg = pairs[po + 1]! - bg, db = pairs[po + 2]! - bb;
      const apart = dr * dr + dg * dg + db * db;
      const mix = apart < 1e-5 ? hVal : Math.max(0, Math.min(1, ((ir - br) * dr + (ig - bg) * dg + (ib - bb) * db) / apart));
      const mr = Math.sqrt(Math.max(0, br + mix * dr)), mg = Math.sqrt(Math.max(0, bg + mix * dg)), mb = Math.sqrt(Math.max(0, bb + mix * db));
      const cost = Math.hypot(sr - mr, sg - mg, sb - mb) + 0.0006 * (Math.abs(dx) + Math.abs(dy)) + 0.015 * Math.abs(mix - share[other]!) + 0.004 * Math.abs(mix - hVal);
      if (cost < c0) { c2 = c1; a2 = a1; c1 = c0; a1 = a0; c0 = cost; a0 = other; }
      else if (cost < c1) { c2 = c1; a2 = a1; c1 = cost; a1 = other; }
      else if (cost < c2) { c2 = cost; a2 = other; }
    }
    settled[at] = hVal;
    colors[at * 3] = ir; colors[at * 3 + 1] = ig; colors[at * 3 + 2] = ib;
    if (a0 < 0) continue;
    let po = a0 * 6;
    let fr = pairs[po]!, fg = pairs[po + 1]!, fb = pairs[po + 2]!, br = pairs[po + 3]!, bg = pairs[po + 4]!, bb = pairs[po + 5]!, cnt = 1;
    if (a1 >= 0) {
      po = a1 * 6;
      fr += pairs[po]!; fg += pairs[po + 1]!; fb += pairs[po + 2]!; br += pairs[po + 3]!; bg += pairs[po + 4]!; bb += pairs[po + 5]!; cnt += 1;
    }
    if (a2 >= 0) {
      po = a2 * 6;
      fr += pairs[po]!; fg += pairs[po + 1]!; fb += pairs[po + 2]!; br += pairs[po + 3]!; bg += pairs[po + 4]!; bb += pairs[po + 5]!; cnt += 1;
    }
    fr /= cnt; fg /= cnt; fb /= cnt; br /= cnt; bg /= cnt; bb /= cnt;
    const dr = fr - br, dg = fg - bg, db = fb - bb;
    const apart = dr * dr + dg * dg + db * db;
    const mix = apart < 1e-5 ? hVal : Math.max(0, Math.min(1, ((ir - br) * dr + (ig - bg) * dg + (ib - bb) * db) / apart));
    const off = Math.hypot(sr - Math.sqrt(Math.max(0, br + mix * dr)), sg - Math.sqrt(Math.max(0, bg + mix * dg)), sb - Math.sqrt(Math.max(0, bb + mix * db)));
    const sepNorm = Math.sqrt(apart);
    const told = Math.exp(-((off / 0.07) ** 2)) * Math.max(0, Math.min(1, (sepNorm - 0.022) / 0.06));
    settled[at] = hVal + told * (mix - hVal);
    sure[at] = 0.05 + told * Math.exp(-off * 18);
    if (told > 0.5 && mix < 0.98) { colors[at * 3] = fr; colors[at * 3 + 1] = fg; colors[at * 3 + 2] = fb; }
    apartness[at * 3] = told * dr; apartness[at * 3 + 1] = told * dg; apartness[at * 3 + 2] = told * db;
  }
}

/** 3x3 color-preserving polish, connectivity cleanup, optional letters compensation and edge pixel cleaning. */
function finalizeEdgeMatte(state: MatteState, options?: EdgeMatteOptions): Float32Array {
  const { fullWidth, fullHeight, left, top, w, h, rgb, held, kind, open, slot, settled, sure, colors, apartness } = state;
  const n = w * h;
  const covered = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    if (slot[i]! < 0) covered[i] = kind[i]!;
  }
  for (let at = 0; at < open.length; at += 1) {
    const i = open[at]!, x = i % w, y = (i - x) / w;
    const r0 = rgb[i * 4]!, g0 = rgb[i * 4 + 1]!, b0 = rgb[i * 4 + 2]!;
    let sum = 0, weights = 0;
    const y0 = Math.max(0, y - 1), y1 = Math.min(h - 1, y + 1);
    const x0 = Math.max(0, x - 1), x1 = Math.min(w - 1, x + 1);
    for (let yy = y0; yy <= y1; yy += 1) {
      const row = yy * w;
      for (let xx = x0; xx <= x1; xx += 1) {
        const p = row + xx, other = slot[p]!;
        const diff = Math.abs(rgb[p * 4]! - r0) + Math.abs(rgb[p * 4 + 1]! - g0) + Math.abs(rgb[p * 4 + 2]! - b0);
        const weight = (p === i ? 2 : 1) * (other < 0 ? 1 : sure[other]!) * EXP_DIFF[diff]!;
        sum += weight * (other < 0 ? kind[p]! : settled[other]!);
        weights += weight;
      }
    }
    const v = weights > 0 ? sum / weights : settled[at]!;
    covered[i] = v < 0.02 ? 0 : v > 0.98 ? 1 : v;
  }

  // Drop disconnected specks not joined to SURE_FG (or to solid core if every pixel was opened), keeping a 2-px soft rim.
  const joined = new Uint8Array(n);
  const q = new Int32Array(n);
  let qHead = 0, qTail = 0;
  for (let i = 0; i < n; i += 1) if (kind[i] === SURE_FG) { joined[i] = 1; q[qTail++] = i; }
  if (qTail === 0) {
    for (let i = 0; i < n; i += 1) if (held[i]! >= 0.5 && covered[i]! >= 0.5) { joined[i] = 1; q[qTail++] = i; }
  }
  while (qHead < qTail) {
    const cur = q[qHead++]!, x = cur % w, y = (cur - x) / w;
    for (let dy = -1; dy <= 1; dy += 1) {
      const ny = y + dy;
      if (ny < 0 || ny >= h) continue;
      const nrow = ny * w;
      for (let dx = -1; dx <= 1; dx += 1) {
        const nx = x + dx;
        if (nx < 0 || nx >= w) continue;
        const p = nrow + nx;
        if (joined[p] || covered[p]! < 0.12) continue;
        joined[p] = 1;
        q[qTail++] = p;
      }
    }
  }
  for (let i = 0; i < n; i += 1) {
    if (joined[i] || covered[i] === 0) continue;
    const x = i % w, y = (i - x) / w;
    let beside = false;
    for (let yy = Math.max(0, y - 2); yy <= Math.min(h - 1, y + 2) && !beside; yy += 1) {
      for (let xx = Math.max(0, x - 2); xx <= Math.min(w - 1, x + 2); xx += 1) {
        if (joined[yy * w + xx]) { beside = true; break; }
      }
    }
    if (!beside) covered[i] = 0;
  }

  const out = new Float32Array(fullWidth * fullHeight);
  const letters = options?.letters ?? null;
  const clean = options?.clean;
  for (let i = 0; i < n; i += 1) {
    let value = covered[i]!;
    if (value === 0) continue;
    const at = slot[i]!;
    if (letters && value < 1 && at >= 0) {
      let along = 0, whole = 0;
      for (let c = 0; c < 3; c += 1) {
        const step = LIN[rgb[i * 4 + c]!]! - letters[c]!;
        along += (colors[at * 3 + c]! - letters[c]!) * step;
        whole += step * step;
      }
      if (whole > 0.002) value = Math.max(value * value, Math.min(Math.sqrt(value), (value * along) / whole));
    }
    const x = i % w, to = ((i - x) / w + top) * fullWidth + x + left;
    out[to] = value;
    if (clean && value < 1 && at >= 0) {
      for (let c = 0; c < 3; c += 1) {
        clean[to * 4 + c] = Math.round(255 * linearToSrgbChannel(Math.max(0, Math.min(1, LIN[rgb[i * 4 + c]!]! + (1 - value) * apartness[at * 3 + c]!))));
      }
    }
  }
  return out;
}

/**
 * Shared linear-light edge matte solver for Cut Out, SAM2 closer look, Add from Another Photo, New Background and Put
 * Behind: opens background gaps between leaves/curls, recovers thin strands/fur, and removes pale fur rims while keeping
 * plain hard edges crisp. Synchronous variant for workers.
 */
export function refineEdgeMatte(mask: Float32Array, rgba: ArrayLike<number>, width: number, height: number, options?: EdgeMatteOptions): Float32Array {
  const state = prepareEdgeMatte(mask, 1, rgba, width, height);
  if (!state) return mask.slice();
  sampleOpenRange(state, 0, state.open.length);
  gatherOpenRange(state, 0, state.open.length);
  return finalizeEdgeMatte(state, options);
}

/** Cooperative async variant of {@link refineEdgeMatte} that yields periodically and honours `signal`. */
export async function refineEdgeMatteAsync(
  mask: Float32Array,
  rgba: ArrayLike<number>,
  width: number,
  height: number,
  signal: AbortSignal,
  options?: EdgeMatteOptions,
): Promise<Float32Array> {
  const breathe = async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); signal.throwIfAborted(); };
  const state = prepareEdgeMatte(mask, 1, rgba, width, height);
  if (!state) return mask.slice();
  await breathe();
  const CHUNK = 40_000;
  for (let from = 0; from < state.open.length; from += CHUNK) {
    sampleOpenRange(state, from, Math.min(state.open.length, from + CHUNK));
    if (from + CHUNK < state.open.length) await breathe();
  }
  await breathe();
  for (let from = 0; from < state.open.length; from += CHUNK) {
    gatherOpenRange(state, from, Math.min(state.open.length, from + CHUNK));
    if (from + CHUNK < state.open.length) await breathe();
  }
  await breathe();
  return finalizeEdgeMatte(state, options);
}

/**
 * The 0/255 mask with its edge settled on the photo's in linear light via the shared edge matte solver.
 * Returns soft 0..255 coverage; away from the edge the mask is unchanged.
 */
export function snapMaskEdge(mask: Uint8Array, rgba: ArrayLike<number>, width: number, height: number): Uint8Array {
  const state = prepareEdgeMatte(mask, 255, rgba, width, height);
  if (!state) return mask.slice();
  sampleOpenRange(state, 0, state.open.length);
  gatherOpenRange(state, 0, state.open.length);
  const alpha = finalizeEdgeMatte(state);
  const out = new Uint8Array(alpha.length);
  for (let i = 0; i < alpha.length; i += 1) out[i] = Math.round(alpha[i]! * 255);
  return out;
}
