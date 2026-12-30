/**
 * What goes wrong where something was taken away and signs.ts cannot see: letters nobody asked for, a line of the thing
 * behind that stops, and old print that only became paler. Told from both pictures and what changed; no verdict, only where to look.
 */
import { boxOf, cut, scaled, wider, within } from '@/lib/automation/askChain/picture';
import { places } from '@/lib/automation/askChain/shown';
import type { Box, Pixels } from '@/lib/automation/askChain/types';
import { grown } from '@/lib/automation/cutTool/grown';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';

import { grainOf, lumaAt } from './grain';

export interface Harm { readonly kind: 'letters' | 'line' | 'ink'; readonly box: Box; /** What was measured, for the one who looks. */ readonly words: string }

/** Only the changed place is looked at, at most this large; and gaps this narrow in the change belong to it. */
const EDGE = 1400, GAP = 8;
/** All steps are in 255ths as stored. An edge counts from `STRONG` on, or from so many times what nine tenths of the surroundings stay under. */
const STRONG = 24, OVER_AROUND = 1.5;
/** The same edge as before: at least so much of the limit, and a direction whose cosine is this. */
const STILL = 0.6, SAME_WAY = 0.8;
/** Fewer new edge pixels are a speck. On plain ground (so much of it within so many steps, and hardly an edge) two letters in a row are enough, else three. */
const SPECK = 10, PLAIN = 0.96, PLAIN_STEP = 4;
/** So many rows of that length may be expected by chance: above it they are texture, like the slots of a vent. */
const BY_CHANCE = 0.05;
/** A line: its step, how much of it must go on outside, and what is left of a wiped one. From the old rail check. */
const STEP = 20, CARRIED = 0.75, WIPED = 0.45, LEVEL = 12;
/** So far outside a line must run on, at both ends; and so far off, for each pixel of its way, its other end may lie. */
const RUN = 8, DRIFT = 0.03;
/** Pale ink: grain times this is noise, but never under 4; the cosine of 18 degrees, for the way from ground to ink; and how wide a stroke may be. */
const OF_GRAIN = 2.5, LEAST_NOISE = 4, SAME_INK = Math.cos(Math.PI / 10), LEAST_INK = 12, STROKE = 12;
const AXES = [[1, 0], [0, 1], [1, 1], [1, -1]] as const;

interface Slopes { readonly width: number; readonly height: number; readonly light: Float32Array; readonly across: Float32Array; readonly down: Float32Array; readonly strong: Float32Array }
/** Divided by 4, so that a step of 50 is a slope of 50. */
function slopesOf({ data, height, width }: Pixels): Slopes {
  const count = width * height, light = new Float32Array(count), across = new Float32Array(count), down = new Float32Array(count), strong = new Float32Array(count);
  for (let p = 0; p < count; p += 1) light[p] = lumaAt(data, p * 4);
  for (let y = 1; y < height - 1; y += 1) for (let x = 1; x < width - 1; x += 1) {
    const p = y * width + x, a = p - width, b = p + width;
    across[p] = (light[a + 1]! - light[a - 1]! + 2 * (light[p + 1]! - light[p - 1]!) + light[b + 1]! - light[b - 1]!) / 4;
    down[p] = (light[b - 1]! - light[a - 1]! + 2 * (light[b]! - light[a]!) + light[b + 1]! - light[a + 1]!) / 4;
    strong[p] = Math.hypot(across[p]!, down[p]!);
  }
  return { width, height, light, across, down, strong };
}

/** The longest row of strokes on one line, when it is longer than chance makes it among so many; `least` of them in any case. */
export function rowIn(strokes: readonly Box[], least: number): Box | null {
  if (!strokes.length) return null;
  const all = [...strokes].sort((a, b) => a.left - b.left), length = all.map(() => 1), from = all.map(() => -1);
  const far = all.reduce((most, one) => Math.max(most, one.right - one.left), 0) + all.reduce((most, one) => Math.max(most, one.bottom - one.top), 0);
  let pairs = 0, last = 0;
  for (let n = 1; n < all.length; n += 1) {
    const b = all[n]!;
    for (let m = n - 1; m >= 0; m -= 1) {
      const a = all[m]!;
      if (b.left - a.left > far) break;
      const one = a.bottom - a.top, other = b.bottom - b.top, tall = Math.max(one, other), gap = b.left - a.right;
      if (gap < 0 || gap > tall || tall > Math.min(one, other) * 1.5 || Math.abs(a.bottom - b.bottom) > tall * 0.25) continue;
      pairs += 1;
      if (length[m]! + 1 > length[n]!) { length[n] = length[m]! + 1; from[n] = m; }
    }
    if (length[n]! > length[last]!) last = n;
  }
  // How often two strokes outside of the row line up tells how long a row chance would make.
  const longest = length[last]!, others = all.length - longest, rate = others > 0 ? Math.max(0, pairs - longest + 1) / others : 0;
  let needed = least;
  while (needed < all.length && all.length * rate ** (needed - 1) > BY_CHANCE) needed += 1;
  if (longest < needed) return null;
  let { bottom, left, right, top } = all[last]!;
  for (let n = from[last]!; n >= 0; n = from[n]!) { const one = all[n]!; left = Math.min(left, one.left); top = Math.min(top, one.top); right = Math.max(right, one.right); bottom = Math.max(bottom, one.bottom); }
  return { left, top, right, bottom };
}

function newLetters(was: Slopes, now: Slopes, inside: Uint8Array, free: Uint8Array): Box | null {
  const { height, width } = was, near = grown(inside, width, height, 6), beside = grown(inside, width, height, 2), rim = grown(inside.map((one) => 1 - one), width, height, 2), slopes: number[] = [], lights: number[] = [];
  for (let p = 0; p < near.length; p += 1) if (near[p] && !beside[p]) { slopes.push(was.strong[p]!); lights.push(was.light[p]!); }
  if (slopes.length < 64) return null;
  slopes.sort((a, b) => a - b); lights.sort((a, b) => a - b);
  const around = slopes[Math.floor(slopes.length * 0.9)]!, middle = lights[lights.length >> 1]!, isPlain = around < STRONG / 2 && lights.filter((one) => Math.abs(one - middle) <= PLAIN_STEP).length >= lights.length * PLAIN, least = Math.max(STRONG, OVER_AROUND * around);
  const { components, labels } = labelComponents(near.map((is, p) => (is && now.strong[p]! >= least ? 1 : 0)), width, height), goesOn = new Uint8Array(components.length + 1), fresh = new Uint32Array(components.length + 1), boxes = Array.from({ length: components.length + 1 }, () => ({ left: width, top: height, right: 0, bottom: 0 }));
  for (let p = 0; p < labels.length; p += 1) {
    const k = labels[p]!;
    if (!k) continue;
    const isOld = was.strong[p]! >= least * STILL && was.across[p]! * now.across[p]! + was.down[p]! * now.down[p]! >= SAME_WAY * was.strong[p]! * now.strong[p]!;
    if (!inside[p]) { if (isOld) goesOn[k] = 1; continue; }
    if (isOld || rim[p] || !free[p]) continue;
    const box = boxes[k]!, x = p % width, y = (p - x) / width;
    fresh[k]! += 1;
    box.left = Math.min(box.left, x); box.right = Math.max(box.right, x + 1); box.top = Math.min(box.top, y); box.bottom = Math.max(box.bottom, y + 1);
  }
  // The shape of a letter; what hangs together with an edge outside is the thing behind, going on.
  return rowIn(boxes.filter(({ bottom, left, right, top }, k) => { const w = right - left, h = bottom - top; return !goesOn[k] && fresh[k]! >= SPECK && w >= 2 && h >= 4 && w <= h * 1.5 && h <= w * 4; }), isPlain ? 2 : 3);
}

/** Lines that run up to the change on both sides and are ground in between. Another thing standing before them is no harm: it has another color than either side of the line. */
function goneLines(was: Slopes, now: Slopes, before: Pixels, after: Pixels, inside: Uint8Array, free: Uint8Array): Uint8Array | null {
  const { height, width } = was, is = new Uint8Array(inside.length), two = grown(inside, width, height, 2), three = grown(inside, width, height, 3);
  const at = (x: number, y: number): number => { const u = Math.round(x), v = Math.round(y); return u < 1 || v < 1 || u > width - 2 || v > height - 2 ? -1 : v * width + u; };
  /** How far across the line, at most `wide`, an edge of this direction lies. */
  const found = (of: Slopes, x: number, y: number, gx: number, gy: number, least: number, wide: number): number | null => {
    const g = Math.hypot(gx, gy);
    for (let n = 0; n <= wide * 2; n += 1) { const by = n % 2 ? (n + 1) / 2 : -n / 2, q = at(x + gx / g * by, y + gy / g * by); if (q >= 0 && of.strong[q]! >= least && of.across[q]! * gx + of.down[q]! * gy >= SAME_WAY * of.strong[q]! * g) return by; }
    return null;
  };
  /** The sum of its slopes where it runs on outside, in both pictures; one slope alone points a little beside the way. */
  const runs = (x: number, y: number, tx: number, ty: number, gx: number, gy: number, least: number): readonly [number, number] | null => {
    const g = Math.hypot(gx, gy);
    let sx = 0, sy = 0, seen = 0;
    for (let k = 1; k <= RUN; k += 1) {
      const u = x + tx * k, v = y + ty * k, q = at(u, v), by = q < 0 || inside[q] ? null : found(was, u, v, gx, gy, least, 1);
      if (by === null || found(now, u, v, gx, gy, least, 1) === null) continue;
      const r = at(u + gx / g * by, v + gy / g * by);
      sx += was.across[r]!; sy += was.down[r]!; seen += 1;
    }
    return seen >= RUN - 1 ? [sx, sy] : null;
  };
  let hits = 0;
  for (let p = 0; p < is.length; p += 1) {
    const g = was.strong[p]!;
    if (!three[p] || two[p] || g < STEP) continue;
    const x = p % width, y = (p - x) / width, least = g * CARRIED;
    for (const way of [1, -1] as const) {
      const ox = was.down[p]! / g * way, oy = -was.across[p]! / g * way, sum = runs(x, y, ox, oy, was.across[p]!, was.down[p]!, least);
      if (!sum) continue;
      const [gx, gy] = sum, long = Math.hypot(gx, gy), tx = -gy / long * way, ty = gx / long * way;
      let k = 1, isIn = false, q = at(x + tx, y + ty);
      while (q >= 0 && (isIn ? two[q] : k <= 6)) { isIn ||= inside[q] === 1; k += 1; q = at(x + tx * k, y + ty * k); }
      if (q < 0 || !isIn) continue;
      const off = found(was, x + tx * k, y + ty * k, gx, gy, least, 1 + Math.min(6, Math.round(k * DRIFT)));
      if (off === null) continue;
      const lx = x + tx * k + gx / long * off, ly = y + ty * k + gy / long * off, one = at(x + ox * 4 - gx / long * 4, y + oy * 4 - gy / long * 4), other = at(x + ox * 4 + gx / long * 4, y + oy * 4 + gy / long * 4);
      if (one < 0 || other < 0 || !runs(lx, ly, tx, ty, gx, gy, least)) continue;
      const gone: number[] = [];
      let all = 0;
      for (let s = 1; s < k; s += 1) {
        const u = x + (lx - x) * s / k, v = y + (ly - y) * s / k, r = at(u, v);
        if (r < 0 || !free[r]) continue;
        all += 1;
        if (found(now, u, v, gx, gy, g * WIPED, 2) !== null) continue;
        if ([0, 1, 2].every((c) => { const a = before.data[one * 4 + c]!, b = before.data[other * 4 + c]!, value = after.data[r * 4 + c]!; return value >= Math.min(a, b) - LEVEL && value <= Math.max(a, b) + LEVEL; })) gone.push(r);
      }
      if (gone.length < Math.max(6, all * 0.25)) continue;
      hits += 1;
      for (const r of gone) is[r] = 1;
    }
  }
  return hits >= 3 ? is : null;
}

const apartAt = (one: Pixels, p: number, other: Pixels, q: number): number => (Math.abs(one.data[p * 4]! - other.data[q * 4]!) + Math.abs(one.data[p * 4 + 1]! - other.data[q * 4 + 1]!) + Math.abs(one.data[p * 4 + 2]! - other.data[q * 4 + 2]!)) / 3;
/** Strokes that lie between their old color and the ground, on ground that stayed: they were to go and are only paler. */
function paleInk(was: Pixels, now: Pixels, free: Uint8Array, noise: number): Uint8Array | null {
  const { height, width } = was, is = new Uint8Array(free.length), at = (x: number, y: number): number => (x < 0 || y < 0 || x >= width || y >= height ? -1 : y * width + x), stays = (q: number): boolean => apartAt(was, q, now, q) < noise, ground = [0, 0, 0];
  const fromGround = (of: Pixels, q: number): number => (Math.abs(of.data[q * 4]! - ground[0]!) + Math.abs(of.data[q * 4 + 1]! - ground[1]!) + Math.abs(of.data[q * 4 + 2]! - ground[2]!)) / 3;
  /** Steps to the ground beside a stroke, one past its soft rim; 0 when there is none near. */
  const steps = (x: number, y: number, dx: number, dy: number): number => { for (let k = 1; k < STROKE; k += 1) { const q = at(x + dx * k, y + dy * k); if (q < 0) return 0; if (stays(q)) { const next = at(x + dx * (k + 1), y + dy * (k + 1)); return next >= 0 && stays(next) ? k + 1 : 0; } } return 0; };
  const isPale = (p: number, x: number, y: number, dx: number, dy: number): boolean => {
    const back = steps(x, y, -dx, -dy), on = back && steps(x, y, dx, dy);
    if (!on || back + on > STROKE + 2) return false;
    const one = at(x - dx * back, y - dy * back), other = at(x + dx * on, y + dy * on);
    if (apartAt(now, one, now, other) > noise) return false;
    let along = 0, inks = 0, rests = 0;
    for (let c = 0; c < 3; c += 1) { ground[c] = (now.data[one * 4 + c]! + now.data[other * 4 + c]!) / 2; const ink = was.data[p * 4 + c]! - ground[c]!, rest = now.data[p * 4 + c]! - ground[c]!; along += ink * rest; inks += ink * ink; rests += rest * rest; }
    const ink = fromGround(was, p), rest = fromGround(now, p);
    if (ink < noise * 2 || rest < Math.max(LEAST_INK, noise) || rest > ink - noise || along < SAME_INK * Math.sqrt(inks * rests)) return false;
    // Beside full ink it is the soft rim of a new letter.
    for (let v = -2; v <= 2; v += 1) for (let u = -2; u <= 2; u += 1) { const q = at(x + u, y + v); if (q >= 0 && fromGround(now, q) > ink - noise) return false; }
    return true;
  };
  let changed = 0, count = 0;
  for (let p = 0; p < is.length; p += 1) {
    if (!free[p] || stays(p)) continue;
    const x = p % width, y = (p - x) / width;
    changed += 1;
    if (AXES.some(([dx, dy]) => isPale(p, x, y, dx, dy))) is[p] = 1;
  }
  const { components, labels } = labelComponents(is, width, height);
  for (let p = 0; p < is.length; p += 1) if (is[p]) { if (components[labels[p]! - 1]!.pixels < 3) is[p] = 0; else count += 1; }
  return count >= Math.max(12, changed * 0.002) ? is : null;
}

/** `changed`: 1 where the solid pictures, of one size, differ (`changedIn` of signs.ts). `laid`: where our own program put things and words: nothing there is an invention. */
export function harmsIn(before: Pixels, after: Pixels, changed: Uint8Array, laid: readonly Box[] = []): Harm[] {
  const place = boxOf(changed, after.width, 1);
  if (!place || before.width !== after.width || before.height !== after.height) return [];
  const area = within(wider(place, Math.max(24, Math.round(Math.max(place.right - place.left, place.bottom - place.top) * 0.1))), after), was = scaled(cut(before, area), EDGE), now = scaled(cut(after, area), EDGE);
  const { height, width } = now, kx = (area.right - area.left) / width, ky = (area.bottom - area.top) / height, mask = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) mask[y * width + x] = changed[(area.top + Math.floor((y + 0.5) * ky)) * after.width + area.left + Math.floor((x + 0.5) * kx)]!;
  const inside = grown(grown(mask, width, height, GAP).map((one) => 1 - one), width, height, GAP).map((one) => 1 - one), free = inside.slice();
  for (const one of laid) {
    const { bottom, left, right, top } = within(wider({ left: (one.left - area.left) / kx, right: (one.right - area.left) / kx, top: (one.top - area.top) / ky, bottom: (one.bottom - area.top) / ky }, 2), now);
    if (right > left) for (let y = top; y < bottom; y += 1) free.fill(0, y * width + left, y * width + right);
  }
  const a = slopesOf(was), b = slopesOf(now), letters = newLetters(a, b, inside, free), lines = goneLines(a, b, was, now, inside, free), ink = paleInk(was, now, free, Math.max(LEAST_NOISE, OF_GRAIN * (grainOf(was) ?? 0)));
  const real = ({ bottom, left, right, top }: Box): Box => within({ left: area.left + left * kx, right: area.left + right * kx, top: area.top + top * ky, bottom: area.top + bottom * ky }, after);
  return [
    ...(letters ? [{ kind: 'letters' as const, box: real(letters), words: 'new marks in a row, like letters, that were not there before' }] : []),
    ...(lines ? places(lines, width, 2).map((box) => ({ kind: 'line' as const, box: real(box), words: 'a line that goes on at both sides is gone in between' })) : []),
    ...(ink ? places(ink, width, 2).map((box) => ({ kind: 'ink' as const, box: real(box), words: 'strokes that were there before and are only paler now' })) : []),
  ];
}
