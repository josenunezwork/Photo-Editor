/**
 * Where a finished picture may be bad, found by program and for nothing: a new hard edge where the change ends, a rest in
 * the old color beside it, the old ground on the rim of a cut-out, a strip along a side. A sign is no verdict: it says
 * where to look. What the given picture shows at the same place already is no sign.
 */
import { stepsTo } from '@/lib/automation/askChain/stepsTo';
import { apart, boxOf } from '@/lib/automation/askChain/picture';
import { places } from '@/lib/automation/askChain/places';
import type { Box, Pixels } from '@/lib/automation/askChain/types';

export type SignKind = 'edge' | 'rest' | 'rim' | 'strip';
export interface Sign { readonly kind: SignKind; readonly box: Box; /** What was measured, for the one who looks. */ readonly words: string }

/** How far a line of a side may lie from the side, and still be a strip. */
const STRIP = 0.03, EVEN = 7, STEP = 14, /** From here on a step in the photo is an edge, and no shade. */ EDGE_STOOD = 12;
const isLike = (one: Pixels, other: Pixels): boolean => one.width === other.width && one.height === other.height;

/** What changed by more than saving the picture again does: single pixels along an edge do not count. */
export function changedIn(before: Pixels, after: Pixels): Uint8Array {
  const by = apart(before, after), count = new Uint32Array(256);
  for (const one of by) count[one]! += 1;
  let middle = 0;
  for (let seen = count[0]!; seen < by.length / 2; seen += count[middle]!) middle += 1;
  const least = Math.min(24, Math.max(6, middle * 3)), { height, width } = after, out = new Uint8Array(by.length), is = new Uint8Array(by.length);
  for (let p = 0; p < by.length; p += 1) if (by[p]! > least) is[p] = 1;
  for (let y = 1; y < height - 1; y += 1) {
    const last = y * width + width - 1;
    // How many of the three by three round it did, column after column.
    for (let p = y * width + 1, left = 0, here = is[p - 1 - width]! + is[p - 1]! + is[p - 1 + width]!, right = is[p - width]! + is[p]! + is[p + width]!; p < last; p += 1) {
      left = here; here = right; right = is[p + 1 - width]! + is[p + 1]! + is[p + 1 + width]!;
      if (is[p] && left + here + right >= 5) out[p] = 1;
    }
  }
  return out;
}

/** So much of a picture is shown at once when its edges must be seen. */
export const closeEdge = ({ height, width }: Pick<Pixels, 'height' | 'width'>): number => Math.max(240, Math.round(Math.max(width, height) * 0.16));
/** The part of a large place where most of it is: the middle of a ring is empty. */
function densest(is: Uint8Array, size: Pixels, box: Box): Box {
  const { width } = size, cell = Math.max(8, closeEdge(size) >> 3), n = 8, w = Math.ceil((box.right - box.left) / cell), h = Math.ceil((box.bottom - box.top) / cell), row = w + 1;
  if (w <= n && h <= n) return box;
  const sums = new Uint32Array(row * (h + 1)), cells = new Uint32Array(w * h);
  for (let y = box.top; y < box.bottom; y += 1) for (let x = box.left; x < box.right; x += 1) if (is[y * width + x]) cells[Math.floor((y - box.top) / cell) * w + Math.floor((x - box.left) / cell)]! += 1;
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) sums[(y + 1) * row + x + 1] = cells[y * w + x]! + sums[y * row + x + 1]! + sums[(y + 1) * row + x]! - sums[y * row + x]!;
  let best = -1, at: readonly [number, number, number, number] = [0, 0, w, h];
  for (let y = 0; y <= Math.max(0, h - n); y += 1) for (let x = 0; x <= Math.max(0, w - n); x += 1) {
    const r = Math.min(w, x + n), b = Math.min(h, y + n), sum = sums[b * row + r]! - sums[y * row + r]! - sums[b * row + x]! + sums[y * row + x]!;
    if (sum > best) { best = sum; at = [x, y, r, b]; }
  }
  return { left: box.left + at[0] * cell, top: box.top + at[1] * cell, right: Math.min(box.right, box.left + at[2] * cell), bottom: Math.min(box.bottom, box.top + at[3] * cell) };
}

/** The largest step of a channel over two pixels, across or down. */
function stepAt({ data, height, width }: Pixels, p: number): number {
  const x = p % width, y = (p - x) / width, l = (p - (x > 0 ? 1 : 0)) * 4, r = (p + (x < width - 1 ? 1 : 0)) * 4, u = (p - (y > 0 ? width : 0)) * 4, d = (p + (y < height - 1 ? width : 0)) * 4;
  let most = 0;
  for (let c = 0; c < 3; c += 1) most = Math.max(most, Math.abs(data[r + c]! - data[l + c]!), Math.abs(data[d + c]! - data[u + c]!));
  return most;
}

/** The hardest step within two pixels: a rim that is drawn anew lies a pixel beside the old one, and is the same rim. */
function stepNear(from: Pixels, p: number): number {
  const { height, width } = from, x = p % width, y = (p - x) / width;
  let most = 0;
  for (let v = Math.max(0, y - 2); v <= Math.min(height - 1, y + 2); v += 1) for (let u = Math.max(0, x - 2); u <= Math.min(width - 1, x + 2); u += 1) most = Math.max(most, stepAt(from, v * width + u));
  return most;
}
/** Hard edges that were not there, just where the change ends: a cut shadow, a ring around a filled place. Where the photo has an edge already, the change ends at the rim of a thing, and that is where a new color ends. */
function edges(before: Pixels, after: Pixels, changed: Uint8Array): Sign[] {
  const { height, width } = after, far = stepsTo((p) => changed[p] === 1, width, height, 3), deep = stepsTo((p) => changed[p] === 0, width, height, 3), rim: number[] = [], steps: number[] = [];
  for (let p = 0; p < changed.length; p += 1) if ((far[p]! > 0 && far[p]! <= 2) || (deep[p]! > 0 && deep[p]! <= 2)) { rim.push(p); steps.push(stepAt(before, p)); }
  if (rim.length < 24) return [];
  const noise = [...steps].sort((a, b) => a - b)[steps.length >> 1]!, least = Math.max(6, noise * 2.5), is = new Uint8Array(changed.length);
  const around: number[] = [], hop = Math.max(1, Math.floor(changed.length / 4000));
  for (let p = 0; p < changed.length; p += hop) around.push(stepAt(before, p));
  const stood = Math.max(EDGE_STOOD, around.sort((a, b) => a - b)[around.length >> 1]! * 3);
  let count = 0;
  rim.forEach((p, n) => { const now = stepAt(after, p); if (now >= least && steps[n]! < now / 2 && stepNear(before, p) < stood) { is[p] = 1; count += 1; } });
  if (count < Math.max(24, rim.length * 0.06)) return [];
  return places(is, width, 3).map((box) => ({ kind: 'edge', box: densest(is, after, box), words: 'a hard edge that was not there before, where the change ends' }));
}

const binOf = (data: Uint8ClampedArray, at: number): number => ((data[at]! >> 4) << 8) | ((data[at + 1]! >> 4) << 4) | (data[at + 2]! >> 4);
/** Pixels beside the change that kept the color of what went, and stand out from what came instead. */
function rests(before: Pixels, after: Pixels, changed: Uint8Array): Sign[] {
  const { height, width } = after, went = new Uint32Array(4096), came = new Uint32Array(4096), kept = new Uint32Array(4096);
  let all = 0, left = 0;
  const beyond = Math.min(250, Math.max(12, Math.round(Math.max(width, height) * 0.05))), near = stepsTo((p) => changed[p] === 1, width, height, beyond);
  for (let p = 0; p < changed.length; p += 1) {
    if (changed[p]) { went[binOf(before.data, p * 4)]! += 1; came[binOf(after.data, p * 4)]! += 1; all += 1; }
    else if (near[p]! >= beyond) { kept[binOf(after.data, p * 4)]! += 1; left += 1; }
  }
  if (all < 24) return [];
  const isOld = (bin: number): boolean => went[bin]! > all * 0.004 && went[bin]! > came[bin]! * 6 && kept[bin]! <= Math.max(left * 0.0005, went[bin]!), is = new Uint8Array(changed.length);
  let count = 0;
  for (let p = 0; p < changed.length; p += 1) if ((changed[p] || near[p]! < beyond) && isOld(binOf(after.data, p * 4))) is[p] = 1;
  // Only what hangs together with the change: the same color farther off is another thing's.
  const front: number[] = [];
  for (let p = 0; p < is.length; p += 1) if (is[p] && near[p]! <= 3) { is[p] = 2; front.push(p); }
  while (front.length) { const p = front.pop()!, x = p % width; count += 1; for (let v = -2; v <= 2; v += 1) for (let u = Math.max(-2, -x); u <= Math.min(2, width - 1 - x); u += 1) { const q = p + v * width + u; if (is[q] === 1) { is[q] = 2; front.push(q); } } }
  for (let p = 0; p < is.length; p += 1) is[p] = is[p] === 2 ? 1 : 0;
  if (count < Math.max(12, all * 0.002)) return [];
  return places(is, width, 2).map((box) => ({ kind: 'rest', box: densest(is, after, box), words: 'pixels that still have the color of what was changed' }));
}

/** The old ground on the rim of a thing that was cut out. `ground` is its color, where it is known. */
function rims({ data, height, width }: Pixels, ground: readonly number[]): Sign[] {
  const far = stepsTo((p) => data[p * 4 + 3]! < 20, width, height, 9), tile = Math.max(24, Math.round(Math.max(width, height) / 60)), across = Math.ceil(width / tile), sums = new Float64Array(across * Math.ceil(height / tile) * 8), is = new Uint8Array(width * height);
  for (let p = 0; p < far.length; p += 1) {
    const d = far[p]!, isRim = d >= 1 && d <= 2 && data[p * 4 + 3]! >= 128;
    if (!isRim && (d < 5 || d > 8)) continue;
    const at = (Math.floor(Math.floor(p / width) / tile) * across + Math.floor(p % width / tile)) * 8 + (isRim ? 0 : 4);
    for (let c = 0; c < 3; c += 1) sums[at + c]! += data[p * 4 + c]!;
    sums[at + 3]! += 1;
  }
  let bad = 0, all = 0;
  for (let t = 0; t < sums.length / 8; t += 1) {
    const at = t * 8, rim = sums[at + 3]!, inner = sums[at + 7]!;
    if (rim < 8 || inner < 8) continue;
    let along = 0, whole = 0;
    for (let c = 0; c < 3; c += 1) { const i = sums[at + 4 + c]! / inner, to = ground[c]! - i; along += (sums[at + c]! / rim - i) * to; whole += to * to; }
    if (whole < 40 * 40) continue;
    all += 1;
    if (along / whole < 0.25) continue;
    bad += 1;
    is[Math.min(height - 1, Math.floor(t / across) * tile + (tile >> 1)) * width + Math.min(width - 1, t % across * tile + (tile >> 1))] = 1;
  }
  if (bad < 3 || bad < all * 0.12) return [];
  return places(is, width, 2).map((box) => ({ kind: 'rim', box, words: `the color of the old ground on the rim of what was cut out, along ${Math.round(bad / all * 100).toString()} % of it` }));
}

/** An even line of another color along a side: a bit of the ground that was cut with the picture. */
function strips(from: Pixels): Sign[] {
  const { data, height, width } = from, found: Sign[] = [];
  for (const side of ['left', 'top', 'right', 'bottom'] as const) {
    const isRow = side === 'top' || side === 'bottom', long = isRow ? width : height, deep = isRow ? height : width, most = Math.max(3, Math.round(deep * STRIP)), pixel = (n: number, along: number): number => { const at = side === 'left' || side === 'top' ? n : deep - 1 - n; return (isRow ? at * width + along : along * width + at) * 4; };
    const mean = [0, 0, 0];
    for (let along = 0; along < long; along += 1) for (let c = 0; c < 3; c += 1) mean[c]! += data[pixel(0, along) + c]! / long;
    /** Of a line: how much of it is of the color of the outermost one. */
    const like = (n: number): number => { let same = 0; for (let along = 0; along < long; along += 1) { const at = pixel(n, along); if (data[at + 3]! > 200 && Math.max(...mean.map((m, c) => Math.abs(data[at + c]! - m))) <= EVEN) same += 1; } return same / long; };
    if (deep < 40 || like(0) < 0.9) continue;
    let thick = 1;
    while (thick <= most && like(thick) >= 0.9) thick += 1;
    if (thick > most) continue;
    let other = 0;
    for (let along = 0; along < long; along += 1) { const at = pixel(Math.min(deep - 1, thick + 2), along); if (Math.max(...mean.map((m, c) => Math.abs(data[at + c]! - m))) > STEP) other += 1; }
    if (other < long * 0.85) continue;
    const to = Math.min(long, 200), near = thick + 2;
    found.push({ kind: 'strip', box: isRow ? { left: 0, right: to, top: side === 'top' ? 0 : height - near, bottom: side === 'top' ? near : height } : { top: 0, bottom: to, left: side === 'left' ? 0 : width - near, right: side === 'left' ? near : width }, words: `an even line, ${thick.toString()} ${thick === 1 ? 'pixel' : 'pixels'} thick, along the whole ${side} side` });
  }
  return found;
}

export const isPartlyClear = ({ data }: Pixels): boolean => { let clear = 0; for (let at = 3; at < data.length; at += 4) if (data[at]! < 20) clear += 1; return clear > data.length / 4 * 0.02; };
/** The color most of the outer line has. */
export function groundOf({ data, height, width }: Pixels): number[] {
  const of: number[][] = [[], [], []];
  for (let p = 0; p < width * height; p += p % width === width - 1 || Math.floor(p / width) % (height - 1) === 0 ? 1 : width - 1) for (let c = 0; c < 3; c += 1) of[c]!.push(data[p * 4 + c]!);
  return of.map((list) => list.sort((a, b) => a - b)[list.length >> 1]!);
}

/** `before` is the given picture the result comes from, whatever its size; null when it comes from several, or none: then an even line along a side is a margin. */
export function signsOf(before: Pixels | null, after: Pixels): Sign[] {
  const found: Sign[] = [], isClear = isPartlyClear(after);
  if (before && isClear && !isPartlyClear(before)) found.push(...rims(after, groundOf(before)));
  if (before && isLike(before, after)) {
    const old = new Set(strips(before).map(({ words }) => words));
    found.push(...strips(after).filter(({ words }) => !old.has(words)));
    if (!isClear) { const changed = changedIn(before, after); if (boxOf(changed, after.width, 1)) found.push(...rests(before, after, changed), ...edges(before, after, changed)); }
  } else if (before) found.push(...strips(after));
  return found;
}
