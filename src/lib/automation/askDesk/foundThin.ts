/**
 * The thin part that stands out of a thing and goes on in front of it: a wick, a stem, an aerial, a handle. The finder counts it to the
 * thing, and on a copy of the photo it is too small to be told apart; so it is taken from the thing's own shape and followed inward by color.
 */
import { grown, HALF, shrunk, type Size } from '@/lib/automation/programBox/kit/maskPixels';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import type { Box, Pixels } from '@/lib/automation/askChain/types';

/** In shares of the longer side of the thing: what is thinner stands out, and is at least so long. */
const THIN = 0.022, LONG = 0.03;
/** With what lies in front of the thing it is so many times longer than wide, it is followed inward for so many times its length outside, and looked for in a strip so many times its width to both sides. */
const SLIM = 1.8, INWARD = 6, ACROSS = 1.4, /** It rises out of the thing: over so much of its width it fades into it. */ FOOT = 0.45;
/** An edge weaker than this is none, nor is one that has faded to this share of what it was. */
const LEAST_OFF = 6, FADED = 0.4;
/** Turns to both sides, in radians: the first one is as it looks from outside. */
const TURNS = [0, -0.17, 0.17, -0.34, 0.34, -0.52, 0.52];

interface Spur { readonly cover: Uint8Array; /** So many times its width it goes on in front of the thing. */ readonly goesOn: number }
/** `whole` is the thing's cover on the small copy, and `by` the pixels of the photo in one of the copy. `off`: where the copy lies in the photo. `own`: the thing without what stands on it, where no finder says that this belongs to it: it has to begin there and go on in front of it. */
export function thinPartsOf(photo: Pixels, cover: Uint8Array, whole: Uint8Array, small: Size, by: number, off: readonly [number, number], own: Uint8Array | null = null): Spur[] {
  const isFree = own !== null;
  const long = longOf(small, isFree), thin = Math.max(2, long * THIN * (isFree ? 1.2 : 1)), body = grown(shrunk(own ?? whole, small, thin), small, thin + 1), hard = HALF;
  const over = whole.map((one, p) => (one >= hard && body[p]! < hard ? 255 : 0));
  const { components, labels } = labelComponents(over, small.width, small.height, 8);
  return components.filter(({ pixels }) => pixels > long * LONG * 2).sort((a, b) => b.pixels - a.pixels).slice(0, isFree ? 8 : 2).flatMap(({ id }) => {
    const piece = over.map((_, p) => (labels[p] === id ? 255 : 0));
    const one = followed(photo, cover, piece, body, small, by, off, isFree); return one ? [one] : [];
  }).sort((a, b) => (isFree ? b.goesOn - a.goesOn : 0)).slice(0, isFree ? 1 : 2);
}

/** So much, over all three colors, a line differs from the ground on both of its sides; and those two are so much alike. */
const LINE = 36, ALIKE = 0.6, COPY = 400;
/** So far around a thing, in shares of it, something that stands out of it may end. */
export const AROUND = 0.3;
/** The longer side of the thing itself on its copy. */
const longOf = ({ height, width }: Size, isFree: boolean): number => Math.max(width, height) / (isFree ? 1 + 2 * AROUND : 1);
/**
 * The cover with every thin line on the ground around it that touches it and ends near by: lighter or darker than what is on both of its
 * sides. The gap between two boards goes on past the place that is looked at, and is none.
 */
export function withStanding(photo: Pixels, cover: Uint8Array, { bottom, left, right, top }: Box): Uint8Array {
  const wide = right - left, high = bottom - top, by = Math.max(1, Math.max(wide, high) / (COPY * (1 + 2 * AROUND))), width = Math.max(1, Math.round(wide / by)), height = Math.max(1, Math.round(high / by)), tone = new Float32Array(width * height * 3), own = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const l = left + Math.floor(x * by), t = top + Math.floor(y * by), r = Math.min(right, Math.max(l + 1, Math.floor(left + (x + 1) * by))), b = Math.min(bottom, Math.max(t + 1, Math.floor(top + (y + 1) * by))), q = y * width + x;
    let many = 0; for (let v = t; v < b; v += 1) for (let u = l; u < r; u += 1) { const p = v * photo.width + u; many += 1; for (let c = 0; c < 3; c += 1) tone[q * 3 + c]! += photo.data[p * 4 + c]!; if (cover[p]! > 20) own[q] = 255; }
    for (let c = 0; c < 3; c += 1) tone[q * 3 + c]! /= Math.max(1, many);
  }
  /* From its middle or its rim, both sides lie past it. */ const thin = Math.max(4, Math.round(longOf({ width, height }, true) * THIN * 2) + 1), off = (a: number, b: number): number => Math.abs(tone[a * 3]! - tone[b * 3]!) + Math.abs(tone[a * 3 + 1]! - tone[b * 3 + 1]!) + Math.abs(tone[a * 3 + 2]! - tone[b * 3 + 2]!), line = new Uint8Array(own.length), wideOwn = grown(own, { width, height }, 2);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const p = y * width + x;
    if (own[p]) continue;
    for (const [u, v] of [[thin, 0], [0, thin], [thin, thin], [thin, -thin]] as const) {
      if (x - u < 0 || x + u >= width || y - Math.abs(v) < 0 || y + Math.abs(v) >= height) continue;
      const a = p - v * width - u, b = p + v * width + u, least = Math.min(off(p, a), off(p, b));
      if (!own[a] && !own[b] && least > LINE && off(a, b) < least * ALIKE) { line[p] = 1; break; }
    }
  }
  const { components, labels } = labelComponents(line, width, height, 8), out = cover.slice();
  for (const { id, pixels, touchesFrame } of components) {
    if (touchesFrame || pixels < longOf({ width, height }, true) * LONG) continue;
    const mine: number[] = []; let isBeside = false; for (let p = 0; p < labels.length; p += 1) if (labels[p] === id) { mine.push(p); if (wideOwn[p]) isBeside = true; }
    if (!isBeside) continue;
    // Its color is that of the half that differs most from the ground right around it: between the two a pixel is partly covered.
    const piece = new Uint8Array(line.length); for (const p of mine) piece[p] = 255;
    const near = grown(piece, { width, height }, 2), beyond = grown(piece, { width, height }, 5), mean = (all: readonly number[]): number[] => [0, 1, 2].map((c) => all.reduce((sum, p) => sum + tone[p * 3 + c]!, 0) / Math.max(1, all.length)), ring = [...beyond.keys()].filter((p) => beyond[p]! >= HALF && near[p]! < HALF && !own[p]), ground = mean(ring);
    const far = (p: number): number => Math.abs(tone[p * 3]! - ground[0]!) + Math.abs(tone[p * 3 + 1]! - ground[1]!) + Math.abs(tone[p * 3 + 2]! - ground[2]!), core = mean(mine.sort((a, b) => far(b) - far(a)).slice(0, Math.ceil(mine.length / 3))), way = core.map((one, c) => one - ground[c]!), long = way.reduce((sum, one) => sum + one * one, 0);
    if (!ring.length || long < 1) continue;
    // Inside of it all is its own, whatever color it has there: only at its rim the color tells how much.
    const inner = shrunk(piece.map((one, p) => Math.max(one, own[p]!)), { width, height }, 1);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      if (near[y * width + x]! < HALF) continue;
      for (let v = top + Math.floor(y * by); v < Math.min(bottom, top + Math.floor((y + 1) * by)); v += 1) for (let u = left + Math.floor(x * by); u < Math.min(right, left + Math.floor((x + 1) * by)); u += 1) {
        const p = v * photo.width + u, part = way.reduce((sum, one, c) => sum + one * (photo.data[p * 4 + c]! - ground[c]!), 0) / long;
        out[p] = Math.max(out[p]!, inner[y * width + x]! >= HALF ? 255 : 0, Math.round(255 * Math.min(1, Math.max(0, part * 1.25 - 0.12))));
      }
    }
  }
  return out;
}

function followed(photo: Pixels, cover: Uint8Array, piece: Uint8Array, body: Uint8Array, small: Size, by: number, [left, top]: readonly [number, number], isFree: boolean): Spur | null {
  let many = 0, sx = 0, sy = 0, fx = 0, fy = 0, feet = 0;
  const places: (readonly [number, number])[] = [];
  for (let p = 0; p < piece.length; p += 1) {
    if (!piece[p]) continue;
    const x = p % small.width, y = (p - x) / small.width;
    many += 1; sx += x; sy += y; places.push([x, y]);
    // Where a thin one of another color stands in front of it, the thing has a notch: then they touch at its corners.
    if ([1, -1, small.width, -small.width, ...(isFree ? [small.width + 1, small.width - 1, -small.width + 1, -small.width - 1] : [])].some((to) => (body[p + to] ?? 0) >= HALF)) { feet += 1; fx += x; fy += y; }
  }
  // Without a foot on the thing it is a crumb beside it.
  if (!feet) return null;
  const foot = [fx / feet, fy / feet] as const, way = [foot[0] - sx / many, foot[1] - sy / many] as const, length = Math.hypot(...way);
  if (length < 1) return null;
  const way1 = [way[0] / length, way[1] / length] as const, tip = Math.min(...places.map(([x, y]) => (x - foot[0]) * way1[0] + (y - foot[1]) * way1[1])), high = -tip, wide = many / Math.max(1, high);
  if (high < longOf(small, isFree) * LONG * 0.6 || wide > longOf(small, isFree) * THIN * 2.4) return null;
  const out = new Uint8Array(photo.width * photo.height), w = wide * by, h = high * by, start = [left + (foot[0] + 0.5) * by, top + (foot[1] + 0.5) * by] as const;
  // Outside of the thing its own cover is the rim.
  for (let y = Math.floor(start[1] - h * 1.3 - w); y < start[1] + h * 1.3 + w; y += 1) for (let x = Math.floor(start[0] - h * 1.3 - w); x < start[0] + h * 1.3 + w; x += 1) {
    if (x < 0 || y < 0 || x >= photo.width || y >= photo.height) continue;
    const s = Math.min(small.width - 1, Math.max(0, Math.floor((x - left) / by))), t = Math.min(small.height - 1, Math.max(0, Math.floor((y - top) / by)));
    let isNear = false;
    for (let v = Math.max(0, t - 2); v <= Math.min(small.height - 1, t + 2) && !isNear; v += 1) for (let u = Math.max(0, s - 2); u <= Math.min(small.width - 1, s + 2); u += 1) if (piece[v * small.width + u]) { isNear = true; break; }
    if (isNear && (x - start[0]) * way1[0] + (y - start[1]) * way1[1] < -1) out[y * photo.width + x] = cover[y * photo.width + x]!;
  }
  // Then in front of the thing: its strip laid straight, and on each side the line along the strongest edge from top to foot. What little shows of it outside tells its way only roughly: of a few turns the one that keeps strong edges on both sides for the longest way counts.
  const half = Math.ceil(w * ACROSS), across = half * 2 + 1, before = Math.ceil(h * 0.7), rows = before + Math.ceil(Math.max(h * INWARD, w * INWARD / 2));
  const along = (turn: number): { readonly on: readonly [number, number]; readonly end: number; readonly sides: readonly [Float32Array, Float32Array]; readonly holds: number } => {
    const on = [way1[0] * Math.cos(turn) - way1[1] * Math.sin(turn), way1[0] * Math.sin(turn) + way1[1] * Math.cos(turn)] as const, strip = new Float32Array(rows * across * 3), steep = new Float32Array(rows * across);
    for (let r = 0; r < rows; r += 1) for (let c = 0; c < across; c += 1) {
      const x = Math.min(photo.width - 1, Math.max(0, Math.round(start[0] + on[0] * (r - before) - on[1] * (c - half)))), y = Math.min(photo.height - 1, Math.max(0, Math.round(start[1] + on[1] * (r - before) + on[0] * (c - half)))), p = (y * photo.width + x) * 4;
      for (let n = 0; n < 3; n += 1) strip[(r * across + c) * 3 + n] = photo.data[p + n]!;
    }
    const mean = (r: number, from: number, to: number, n: number): number => { let sum = 0, many = 0; for (let v = Math.max(0, r - 2); v <= Math.min(rows - 1, r + 2); v += 1) for (let c = Math.max(0, from); c <= Math.min(across - 1, to); c += 1) { sum += strip[(v * across + c) * 3 + n]!; many += 1; } return sum / Math.max(1, many); };
    for (let r = 0; r < rows; r += 1) for (let c = 2; c < across - 2; c += 1) steep[r * across + c] = Math.hypot(...[0, 1, 2].map((n) => mean(r, c - 2, c - 1, n) - mean(r, c + 1, c + 2, n)));
    const sides = [edgeDown(steep, rows, across, Math.round(half - w * 1.1), Math.round(half - w * 0.15)), edgeDown(steep, rows, across, Math.round(half + w * 0.15), Math.round(half + w * 1.1))] as const;
    // Its foot is where a side has lost the edge it had.
    const edge = sides.map((side) => { const all = Array.from({ length: rows }, (_, r) => steep[r * across + Math.round(side[r]!)]!), first = all.slice(before, before + Math.ceil(w)).sort((a, b) => a - b); return { all, least: Math.max(LEAST_OFF, first[first.length >> 1]! * FADED) }; });
    let end = before, faint = 0;
    for (let r = before; r < rows && faint < w * 0.35; r += 1) { if (edge.some(({ all, least }) => all[r]! < least)) faint += 1; else { faint = 0; end = r; } }
    let holds = 0; for (let r = 0; r <= end && r < rows; r += 1) holds += Math.min(edge[0]!.all[r]!, edge[1]!.all[r]!);
    return { on, end, sides, holds };
  };
  const { end, on, sides } = TURNS.map(along).reduce((best, one) => (one.holds > best.holds * 1.02 ? one : best));
  if (h + end - before < w * SLIM || (isFree && end - before < w)) return null;
  for (let y = Math.floor(start[1] - h - w); y <= start[1] + h * INWARD + w; y += 1) for (let x = Math.floor(start[0] - h * INWARD - w); x <= start[0] + h * INWARD + w; x += 1) {
    if (x < 0 || y < 0 || x >= photo.width || y >= photo.height) continue;
    const r = Math.round((x - start[0]) * on[0] + (y - start[1]) * on[1]) + before, c = -(x - start[0]) * on[1] + (y - start[1]) * on[0] + half;
    // Whoever drew the thing without a finder took a stub of it along: there it is laid from its tip on.
    if (r < before - (isFree ? h * 0.7 : w * 0.4) || r < 0 || r > end || r >= rows) continue;
    // Just above the thing it still stands free, and what is soft beside it is its own.
    const wide = sides[1][r]! - sides[0][r]!, bow = wide > 0 ? Math.min(1.5, Math.abs(c - (sides[0][r]! + sides[1][r]!) / 2) * 2 / wide) : 0, soft = r < before + by * 1.5 ? by * 2 : 0.5, value = Math.round(255 * Math.min(1, Math.max(0, Math.min(c - sides[0][r]! + soft, sides[1][r]! - c + soft, (end - r - w * FOOT * bow * bow) / (w * FOOT)))));
    if (value && r <= end) { const p = y * photo.width + x; out[p] = Math.max(out[p]!, isFree ? value : Math.min(value, cover[p]!)); }
  }
  return { cover: out, goesOn: (end - before) / w };
}

/** The way from the first row to the last that keeps to the steepest places and moves at most a step aside per row. */
function edgeDown(steep: Float32Array, rows: number, across: number, from: number, to: number): Float32Array {
  const wide = to - from + 1, cost = new Float32Array(rows * wide), way = new Int8Array(rows * wide);
  for (let r = 0; r < rows; r += 1) for (let c = 0; c < wide; c += 1) {
    const own = 1 / (1 + steep[r * across + c + from]!);
    let best = r ? Infinity : 0;
    if (r) for (let step = -1; step <= 1; step += 1) { const u = c + step; if (u < 0 || u >= wide) continue; const sum = cost[(r - 1) * wide + u]! + (step ? 0.02 : 0); if (sum < best) { best = sum; way[r * wide + c] = step; } }
    cost[r * wide + c] = own + best;
  }
  const out = new Float32Array(rows);
  let at = 0;
  for (let c = 1; c < wide; c += 1) if (cost[(rows - 1) * wide + c]! < cost[(rows - 1) * wide + at]!) at = c;
  for (let r = rows - 1; r >= 0; r -= 1) { out[r] = at + from; at += way[r * wide + at]!; }
  // A step of a whole pixel is no edge; it is evened over a few rows.
  return out.map((_, r) => { let sum = 0, many = 0; for (let v = Math.max(0, r - 3); v <= Math.min(rows - 1, r + 3); v += 1) { sum += out[v]!; many += 1; } return sum / many; });
}
