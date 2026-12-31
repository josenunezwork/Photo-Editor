/**
 * The thin part that stands out of a thing and goes on in front of it: a wick, a stem, an aerial, a handle. The finder counts it to the
 * thing, and on a copy of the photo it is too small to be told apart; so it is taken from the thing's own shape and followed inward by color.
 */
import { grown, HALF, shrunk, type Size } from '@/lib/automation/programBox/kit/maskPixels';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import type { Pixels } from '@/lib/automation/askChain/types';

/** In shares of the longer side of the thing: what is thinner stands out, and is at least so long. */
const THIN = 0.022, LONG = 0.03;
/** With what lies in front of the thing it is so many times longer than wide, it is followed inward for so many times its length outside, and looked for in a strip so many times its width to both sides. */
const SLIM = 1.8, INWARD = 6, ACROSS = 1.4, /** It rises out of the thing: over so much of its width it fades into it. */ FOOT = 0.45;
/** An edge weaker than this is none, nor is one that has faded to this share of what it was. */
const LEAST_OFF = 6, FADED = 0.4;

interface Spur { readonly cover: Uint8Array }
/** `whole` is the thing's cover on the small copy, and `by` the pixels of the photo in one of the copy. `off`: where the copy lies in the photo. */
export function thinPartsOf(photo: Pixels, cover: Uint8Array, whole: Uint8Array, small: Size, by: number, off: readonly [number, number]): Spur[] {
  const long = Math.max(small.width, small.height), thin = Math.max(2, long * THIN), body = grown(shrunk(whole, small, thin), small, thin + 1), hard = HALF;
  const over = whole.map((one, p) => (one >= hard && body[p]! < hard ? 255 : 0));
  const { components, labels } = labelComponents(over, small.width, small.height, 8);
  return components.filter(({ pixels }) => pixels > long * LONG * 2).sort((a, b) => b.pixels - a.pixels).slice(0, 2).flatMap(({ id }) => {
    const piece = over.map((_, p) => (labels[p] === id ? 255 : 0));
    const one = followed(photo, cover, piece, body, small, by, off); return one ? [{ cover: one }] : [];
  });
}

function followed(photo: Pixels, cover: Uint8Array, piece: Uint8Array, body: Uint8Array, small: Size, by: number, [left, top]: readonly [number, number]): Uint8Array | null {
  let many = 0, sx = 0, sy = 0, fx = 0, fy = 0, feet = 0;
  const places: (readonly [number, number])[] = [];
  for (let p = 0; p < piece.length; p += 1) {
    if (!piece[p]) continue;
    const x = p % small.width, y = (p - x) / small.width;
    many += 1; sx += x; sy += y; places.push([x, y]);
    if ([1, -1, small.width, -small.width].some((to) => (body[p + to] ?? 0) >= HALF)) { feet += 1; fx += x; fy += y; }
  }
  // Without a foot on the thing it is a crumb beside it.
  if (!feet) return null;
  const foot = [fx / feet, fy / feet] as const, way = [foot[0] - sx / many, foot[1] - sy / many] as const, length = Math.hypot(...way);
  if (length < 1) return null;
  const on = [way[0] / length, way[1] / length] as const, tip = Math.min(...places.map(([x, y]) => (x - foot[0]) * on[0] + (y - foot[1]) * on[1])), high = -tip, wide = many / Math.max(1, high);
  if (high < Math.max(small.width, small.height) * LONG * 0.6 || wide > Math.max(small.width, small.height) * THIN * 2.4) return null;
  const out = new Uint8Array(photo.width * photo.height), w = wide * by, h = high * by, start = [left + (foot[0] + 0.5) * by, top + (foot[1] + 0.5) * by] as const;
  // Outside of the thing its own cover is the rim.
  for (let y = Math.floor(start[1] - h * 1.3 - w); y < start[1] + h * 1.3 + w; y += 1) for (let x = Math.floor(start[0] - h * 1.3 - w); x < start[0] + h * 1.3 + w; x += 1) {
    if (x < 0 || y < 0 || x >= photo.width || y >= photo.height) continue;
    const s = Math.min(small.width - 1, Math.max(0, Math.floor((x - left) / by))), t = Math.min(small.height - 1, Math.max(0, Math.floor((y - top) / by)));
    let isNear = false;
    for (let v = Math.max(0, t - 2); v <= Math.min(small.height - 1, t + 2) && !isNear; v += 1) for (let u = Math.max(0, s - 2); u <= Math.min(small.width - 1, s + 2); u += 1) if (piece[v * small.width + u]) { isNear = true; break; }
    if (isNear && (x - start[0]) * on[0] + (y - start[1]) * on[1] < -1) out[y * photo.width + x] = cover[y * photo.width + x]!;
  }
  // Then in front of the thing: its strip laid straight, and on each side the line along the strongest edge from top to foot.
  const half = Math.ceil(w * ACROSS), across = half * 2 + 1, before = Math.ceil(h * 0.7), rows = before + Math.ceil(h * INWARD), strip = new Float32Array(rows * across * 3), steep = new Float32Array(rows * across);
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
  if (h + end - before < w * SLIM) return null;
  for (let y = Math.floor(start[1] - h - w); y <= start[1] + h * INWARD + w; y += 1) for (let x = Math.floor(start[0] - h * INWARD - w); x <= start[0] + h * INWARD + w; x += 1) {
    if (x < 0 || y < 0 || x >= photo.width || y >= photo.height) continue;
    const r = Math.round((x - start[0]) * on[0] + (y - start[1]) * on[1]) + before, c = -(x - start[0]) * on[1] + (y - start[1]) * on[0] + half;
    if (r < before - w * 0.4 || r > end || r >= rows) continue;
    // Just above the thing it still stands free, and what is soft beside it is its own.
    const wide = sides[1][r]! - sides[0][r]!, bow = wide > 0 ? Math.min(1.5, Math.abs(c - (sides[0][r]! + sides[1][r]!) / 2) * 2 / wide) : 0, soft = r < before + by * 1.5 ? by * 2 : 0.5, value = Math.round(255 * Math.min(1, Math.max(0, Math.min(c - sides[0][r]! + soft, sides[1][r]! - c + soft, (end - r - w * FOOT * bow * bow) / (w * FOOT)))));
    if (value && r <= end) { const p = y * photo.width + x; out[p] = Math.max(out[p]!, Math.min(value, cover[p]!)); }
  }
  return out;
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
