import { downsamplePixelBuffer } from '@/lib/image/downsamplePixelBuffer';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';

import type { RestoreImage, Stain, StainLift } from './restoreTypes';

/**
 * Dried water on a print: a film with a sharp dark rim of dirt. It takes the same share of the light everywhere, of blue the
 * most and of red the least, so the steps of light in which the colors change in that way are its own, and what is left when only
 * those are added up is the film without the picture. That tells where it lies, in any shape and also at the edge of the print.
 * Its outline and how strong it is at each distance from it are then read from a larger picture.
 */

/** Long edge of the picture it is looked for in, and of the one it is measured in. */
const SEEK_EDGE = 640;
const READ_EDGE = 1600;
/** How much of blue a film takes at least, as a logarithm, and the least and greatest part of the print it covers. */
const FILM = 0.12;
/** Dried water is thin. What takes more of the blue than this is skin or cloth in the shade. */
const MOST_FILM = 0.7;
const LEAST_AREA = 0.012;
const MOST_AREA = 0.45;
/** How much more of blue its rim takes: shaded skin and hair have the colors of a film, but no rim of dirt. */
const RIM = 0.25;
/** On what part of its outline the light has to step as at a film's rim. */
const HELD = 0.62;
/** How far inside and outside of the outline its strength is read, in pixels of the larger picture. */
const INSIDE = 44;
const OUTSIDE = 9;
const SEARCH = 7;
const FADE = 8;
const BESIDE = 40;
/** Of the places of an outline every third is read: they are a pixel apart. */
const THIRD = 3;
/** From here on a place looks like the rim: 1 is just like it, 0 as far from it as no rim at all. */
const FITS = 0.25;
const SMOOTH = 4;
/** How wide the rim may be at one place, and how strong, both as parts of what they are along most of the outline. */
const WIDTHS = [0.8, 1, 1.25, 1.6, 2, 2.6, 3.4];
const STRONGEST = 1.7;
/** For how many places the usual rim counts where they are read together: grass says little of a rim on it. */
const USUAL = 4;
/** An adjustment in part mixes the colors of a strong one wrong, so the fading rim is lifted in as many small ones. */
const STEPS = 3;
/** Half of how thin a tongue of water may be. A thinner one is a thing in the photo. */
const THINNEST = 7;
/** The longest outline, in long edges: that of a stain is smooth. */
const RAGGED = 3;
/** An adjustment's area blends light, and light is about this power of a pixel's value. */
const LIGHT = 2.2;

const clamp = (value: number, low: number, high: number): number => Math.max(low, Math.min(high, value));
const ramp = (value: number, from: number, to: number): number => clamp((value - from) / (to - from), 0, 1);
const middleOf = (values: number[]): number => values.sort((a, b) => a - b)[values.length >> 1] ?? 0;

/** Beside what lifts it, how far each of its places is from its outline, below 0 inside. */
export interface WaterStain extends Stain { readonly far: Float32Array }

/** The logarithms of red, green and blue, a little calmed against grain. */
function logsOf({ width: w, height: h, data }: RestoreImage): readonly [Float32Array, Float32Array, Float32Array] {
  return [0, 1, 2].map((c) => {
    const raw = Float32Array.from({ length: w * h }, (_, i) => Math.log(Math.max(6, data[i * 4 + c]!)));
    return raw.map((value, i) => { const x = i % w, y = Math.floor(i / w), left = x ? raw[i - 1]! : value, right = x < w - 1 ? raw[i + 1]! : value, up = y ? raw[i - w]! : value, down = y < h - 1 ? raw[i + w]! : value; return (2 * value + left + right + up + down) / 6; });
  }) as unknown as [Float32Array, Float32Array, Float32Array];
}

/** How much of a step of light is a film's: all of the step of blue when red and green go along as they do under one, nothing when it is one of the picture. */
function filmStep(red: number, green: number, blue: number): number {
  const size = Math.abs(blue);
  if (size < 0.006) return 0;
  const r = red / blue, g = green / blue;
  return blue * ramp(r, -0.15, 0.02) * (1 - ramp(r, 0.42, 0.6)) * ramp(g, 0.2, 0.34) * (1 - ramp(g, 0.68, 0.85));
}

/** The film whose steps are nearest to those found: solved coarse first, so that far places agree as well. */
function addUp(across: Float32Array, down: Float32Array, w: number, h: number): Float32Array {
  const sum = new Float32Array(w * h);
  if (Math.min(w, h) > 12) {
    const W = Math.ceil(w / 2), H = Math.ceil(h / 2), a = new Float32Array(W * H), d = new Float32Array(W * H);
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
      const i = Math.min(h - 1, 2 * y) * w + Math.min(w - 1, 2 * x), right = 2 * x + 1 < w ? 1 : 0, under = 2 * y + 1 < h ? w : 0;
      a[y * W + x] = (across[i]! + across[i + right]! + across[i + under]! + across[i + under + right]!) / 2;
      d[y * W + x] = (down[i]! + down[i + right]! + down[i + under]! + down[i + under + right]!) / 2;
    }
    const coarse = addUp(a, d, W, H);
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
      const u = clamp((x - 0.5) / 2, 0, W - 1), v = clamp((y - 0.5) / 2, 0, H - 1), i = Math.min(W - 2, Math.floor(u)), j = Math.min(H - 2, Math.floor(v)), p = u - i, q = v - j, at = j * W + i;
      sum[y * w + x] = (coarse[at]! * (1 - p) + coarse[at + 1]! * p) * (1 - q) + (coarse[at + W]! * (1 - p) + coarse[at + W + 1]! * p) * q;
    }
  }
  for (let turn = 0; turn < 60; turn += 1) for (let y = 0; y < h; y += 1) for (let x = (y + turn) % 2; x < w; x += 2) {
    const i = y * w + x;
    let all = 0, n = 0;
    if (x) { all += sum[i - 1]! + across[i - 1]!; n += 1; }
    if (x < w - 1) { all += sum[i + 1]! - across[i]!; n += 1; }
    if (y) { all += sum[i - w]! + down[i - w]!; n += 1; }
    if (y < h - 1) { all += sum[i + w]! - down[i]!; n += 1; }
    sum[i] = sum[i]! + 1.6 * (all / n - sum[i]!);
  }
  return sum;
}

/** For each pixel the nearest one of the outline and how far it is, below 0 inside. */
function fromOutline(inside: Uint8Array, w: number, h: number): { readonly far: Float32Array; readonly nearest: Int32Array; readonly outline: number[] } {
  const nearest = new Int32Array(w * h).fill(-1), far = new Float32Array(w * h).fill(1e6), outline: number[] = [];
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const i = y * w + x;
    if (inside[i] && ((x && !inside[i - 1]) || (x < w - 1 && !inside[i + 1]) || (y && !inside[i - w]) || (y < h - 1 && !inside[i + w]))) { outline.push(i); nearest[i] = i; far[i] = 0; }
  }
  const take = (i: number, x: number, y: number, from: number): void => { const to = nearest[from]!; if (to < 0) return; const off = Math.hypot(x - to % w, y - Math.floor(to / w)); if (off < far[i]!) { far[i] = off; nearest[i] = to; } };
  for (const forward of [true, false, true]) for (let n = 0; n < w * h; n += 1) {
    const i = forward ? n : w * h - 1 - n, x = i % w, y = Math.floor(i / w), s = forward ? -1 : 1;
    if (x + s >= 0 && x + s < w) take(i, x, y, i + s);
    if (y + s >= 0 && y + s < h) { take(i, x, y, i + s * w); if (x) take(i, x, y, i + s * w - 1); if (x < w - 1) take(i, x, y, i + s * w + 1); }
  }
  for (let i = 0; i < far.length; i += 1) far[i] = inside[i] ? -far[i]! - 0.5 : far[i]! - 0.5;
  return { far, nearest, outline };
}

type Logs = readonly [Float32Array, Float32Array, Float32Array];
/** What a film takes of each color at each distance from its outline, from `OUTSIDE` pixels outside to `INSIDE` within, as logarithms. */
type Profile = readonly [Float32Array, Float32Array, Float32Array];
interface Rim { readonly x: number; readonly y: number; readonly nx: number; readonly ny: number; off: number; sure: number; wide: number; strong: number }

const SPAN = INSIDE + OUTSIDE + 1;

function valueAt(from: Float32Array, w: number, h: number, x: number, y: number): number {
  if (x < 0 || y < 0 || x > w - 1 || y > h - 1) return NaN;
  const i = Math.min(w - 2, Math.floor(x)), j = Math.min(h - 2, Math.floor(y)), u = x - i, v = y - j, at = j * w + i;
  return (from[at]! * (1 - u) + from[at + 1]! * u) * (1 - v) + (from[at + w]! * (1 - u) + from[at + w + 1]! * u) * v;
}

/** The places of the outline that lie in the picture, each with the way out of the film. */
function rimOf(inside: Uint8Array, w: number, h: number): { readonly rims: Rim[]; readonly far: Float32Array; readonly nearest: Int32Array } {
  const { far, nearest, outline } = fromOutline(inside, w, h), calm = far.slice();
  for (let turn = 0; turn < 3; turn += 1) { const last = calm.slice(); for (let y = 1; y < h - 1; y += 1) for (let x = 1; x < w - 1; x += 1) { const i = y * w + x; if (Math.abs(far[i]!) < 12) calm[i] = (last[i]! * 2 + last[i - 1]! + last[i + 1]! + last[i - w]! + last[i + w]!) / 6; } }
  const rims = outline.map((i): Rim => {
    const x = i % w, y = Math.floor(i / w), gx = calm[Math.min(i + 3, y * w + w - 1)]! - calm[Math.max(i - 3, y * w)]!, gy = calm[Math.min(h - 1, y + 3) * w + x]! - calm[Math.max(0, y - 3) * w + x]!, long = Math.hypot(gx, gy) || 1;
    return { x, y, nx: gx / long, ny: gy / long, off: 0, sure: 0, wide: 1, strong: 1 };
  });
  return { rims, far, nearest };
}

/** What lies across the outline, the middle of all its places: added up from the steps between neighbors, so that the picture cancels out. */
function profileOf(logs: Logs, w: number, h: number, rims: readonly Rim[]): Profile {
  const some = rims.filter((_, i) => i % Math.max(1, Math.floor(rims.length / 900)) === 0);
  return logs.map((from) => {
    const profile = new Float32Array(SPAN);
    for (let k = 1; k < SPAN; k += 1) {
      // Farther in the film fades so slowly that from one pixel to the next most of it is lost in whole levels.
      const steps: number[] = [], wide = k > OUTSIDE + FADE + 4 ? FADE : 1;
      for (const place of some) {
        const { x, y, nx, ny, off } = place, a = OUTSIDE - k + off, b = a + wide, step = valueAt(from, w, h, x + nx * a, y + ny * a) - valueAt(from, w, h, x + nx * b, y + ny * b);
        if (!Number.isNaN(step)) steps.push(step);
      }
      profile[k] = profile[k - wide]! + (steps.length > 20 ? middleOf(steps) : 0);
    }
    return profile;
  }) as unknown as Profile;
}

/** Moves each place of the outline to where its rim fits best, together with the places beside it. The share of places where the light steps as at a rim comes back. */
function settle(logs: Logs, w: number, h: number, rims: Rim[], profile: Profile): number {
  // The rim itself: from two pixels outside to eight within.
  const from = OUTSIDE - 3, to = OUTSIDE + 9, long = to - from + 1, shape = profile.map((values) => { const part = values.subarray(from, to + 1), mean = part.reduce((sum, value) => sum + value, 0) / long; return part.map((value) => value - mean); }), power = shape.reduce((sum, part) => sum + part.reduce((all, value) => all + value * value, 0), 0);
  if (power < 1e-4) return 0;
  const line = new Float64Array(long + 2 * SEARCH), wide = line.length;
  const fits = rims.map(({ x, y, nx, ny, off }, i) => {
    if (i % THIRD) return null;
    const fit = new Float32Array(2 * SEARCH + 1).fill(-1), dots = new Float64Array(fit.length), rests = new Float64Array(fit.length);
    for (let c = 0; c < 3; c += 1) {
      for (let n = 0; n < wide; n += 1) { const a = OUTSIDE - from - n + off + SEARCH; line[n] = valueAt(logs[c]!, w, h, x + nx * a, y + ny * a); }
      for (let k = 0; k < fit.length; k += 1) {
        const start = 2 * SEARCH - k;
        let mean = 0;
        for (let n = 0; n < long; n += 1) mean += line[start + n]! / long;
        for (let n = 0; n < long; n += 1) { const value = line[start + n]! - mean; dots[k]! += value * shape[c]![n]!; rests[k]! += value * value; }
      }
    }
    // 1 where it is the rim exactly; what is stronger or other than it counts against it.
    for (let k = 0; k < fit.length; k += 1) if (!Number.isNaN(rests[k]!)) fit[k] = 1 - Math.sqrt(Math.max(0, rests[k]! - 2 * dots[k]! + power) / power);
    return fit.every((value) => value === -1) ? null : fit;
  });
  const cells = new Map<number, number[]>(), CELL = 12, keyOf = (x: number, y: number): number => Math.floor(y / CELL) * 4096 + Math.floor(x / CELL);
  rims.forEach(({ x, y }, i) => { if (!fits[i]) return; const key = keyOf(x, y), cell = cells.get(key); if (cell) cell.push(i); else cells.set(key, [i]); });
  let held = 0, seen = 0;
  const moved = rims.map((rim) => {
    const sum = new Float32Array(2 * SEARCH + 1);
    let all = 0;
    for (let v = -1; v <= 1; v += 1) for (let u = -1; u <= 1; u += 1) for (const j of cells.get(keyOf(rim.x + u * CELL, rim.y + v * CELL)) ?? []) {
      const other = rims[j]!, near = Math.exp(-(((other.x - rim.x) ** 2 + (other.y - rim.y) ** 2) / 60)) * (other.nx * rim.nx + other.ny * rim.ny > 0.5 ? 1 : 0);
      if (!near) continue;
      all += near;
      for (let k = 0; k < sum.length; k += 1) sum[k]! += near * Math.max(-0.5, fits[j]![k]!);
    }
    if (!all) return { off: rim.off, sure: -1 };
    let best = SEARCH;
    for (let k = 0; k < sum.length; k += 1) if (sum[k]! - 0.01 * all * Math.abs(k - SEARCH) > sum[best]! - 0.01 * all * Math.abs(best - SEARCH)) best = k;
    const left = sum[best - 1], right = sum[best + 1], bend = left === undefined || right === undefined ? 0 : left - 2 * sum[best]! + right;
    return { off: rim.off + best - SEARCH + (bend < -1e-6 ? clamp(0.5 * (left! - right!) / bend, -0.5, 0.5) : 0), sure: sum[best]! / all };
  });
  moved.forEach(({ off, sure }, i) => { rims[i]!.off = sure > FITS ? off : 0; rims[i]!.sure = Math.max(0, sure); if (sure >= 0) { seen += 1; held += Number(sure > FITS); } });
  return seen ? held / seen : 0;
}

/** The area without thin notches and tongues, and without what hangs on it by one only: water leaves none so thin. */
function evened(first: Uint8Array, w: number, h: number): Uint8Array {
  const wide = fromOutline(first, w, h).far, spread = fromOutline(Uint8Array.from(wide, (value) => Number(value < THINNEST)), w, h).far, core = Uint8Array.from(spread, (value) => Number(value < -2 * THINNEST));
  const { components, labels } = labelComponents(core, w, h, 4), most = components.slice().sort((a, b) => b.pixels - a.pixels)[0];
  if (!most) return first;
  return Uint8Array.from(fromOutline(Uint8Array.from(labels, (label) => Number(label === most.id)), w, h).far, (value) => Number(value < THINNEST));
}

/** A film has no holes: a thing in the photo that has other colors makes one. */
function withoutHoles(inside: Uint8Array, w: number, h: number): Uint8Array {
  const { components, labels } = labelComponents(inside.map((value) => 1 - value), w, h, 4), open = new Set(components.filter(({ box, pixels }) => box.x === 0 || box.y === 0 || box.x + box.width === w || box.y + box.height === h || pixels > 0.2 * w * h).map(({ id }) => id));
  return inside.map((value, i) => (value || !open.has(labels[i]!) ? 1 : 0));
}

/** The outline after its places have moved, as a new inside. Between them the way moved is that of the nearest, and all of it is smoothed: water leaves no jags. */
function grown(far: Float32Array, nearest: Int32Array, rims: readonly Rim[], w: number, h: number, smooth = SMOOTH): { readonly inside: Uint8Array; readonly far: Float32Array } {
  const offs = new Float32Array(w * h);
  for (const rim of rims) offs[rim.y * w + rim.x] = rim.off;
  let moved = far.map((value, i) => value - (Math.abs(value) < INSIDE + 6 ? offs[nearest[i]!]! : 0));
  for (let turn = 0; turn < smooth; turn += 1) {
    const last = moved;
    moved = last.slice();
    for (let y = 1; y < h - 1; y += 1) for (let x = 1; x < w - 1; x += 1) { const i = y * w + x; if (Math.abs(last[i]!) < INSIDE) moved[i] = (last[i]! * 2 + last[i - 1]! + last[i + 1]! + last[i - w]! + last[i + w]!) / 6; }
  }
  return { inside: withoutHoles(Uint8Array.from(moved, (value) => Number(value < 0)), w, h), far: moved };
}

/** The film and its rim across the outline, each as a share of its strongest place, and what they take of each color there. */
interface Parts { readonly film: Float32Array; readonly edge: Float32Array; readonly inner: readonly number[]; readonly rim: readonly number[] }

const between = (values: Float32Array, at: number): number => { const k = Math.min(SPAN - 2, Math.floor(at)); return values[k]! + (values[k + 1]! - values[k]!) * (at - k); };

/** How wide and how strong the rim is at each place, where that brings the light on its way in nearest to one level: dirt gathers where a tongue of water dried last. */
function fitRims(logs: Logs, w: number, h: number, rims: readonly Rim[], { film, edge, inner, rim: takes }: Parts): void {
  // Only from the peak on inward: outside of it a place half a pixel off would count for more than all the rest.
  const from = OUTSIDE + 2, long = SPAN - from, shapes = WIDTHS.map((wide) => { const shape = Float32Array.from({ length: long }, (_, n) => { const depth = n + from - OUTSIDE; return between(edge, Math.min(SPAN - 1, OUTSIDE + (depth > 0 ? depth / wide : depth))); }), mean = shape.reduce((sum, value) => sum + value, 0) / long; return shape.map((value) => value - mean); });
  const power = shapes.map((shape) => shape.reduce((sum, value) => sum + value * value, 0) * takes.reduce((sum, value) => sum + value * value, 0));
  const cells = new Map<number, { readonly x: number; readonly y: number; readonly dots: Float64Array; readonly rest: number }[]>(), keyOf = (x: number, y: number): number => Math.floor(y / 24) * 4096 + Math.floor(x / 24);
  rims.forEach(({ x, y, nx, ny, off, sure }, i) => {
    if (i % THIRD || sure <= FITS) return;
    const dots = new Float64Array(WIDTHS.length), line = new Float64Array(long);
    let rest = 0;
    for (let c = 0; c < 3; c += 1) {
      for (let n = 0; n < long; n += 1) { const depth = OUTSIDE - from - n + off; line[n] = -valueAt(logs[c]!, w, h, x + nx * depth, y + ny * depth) - inner[c]! * film[n + from]!; }
      if (line.some(Number.isNaN)) return;
      const mean = line.reduce((sum, value) => sum + value, 0) / long;
      for (let n = 0; n < long; n += 1) { const value = line[n]! - mean; rest += value * value; for (let k = 0; k < shapes.length; k += 1) dots[k]! += value * shapes[k]![n]! * takes[c]!; }
    }
    const key = keyOf(x, y), cell = cells.get(key);
    if (cell) cell.push({ x, y, dots, rest }); else cells.set(key, [{ x, y, dots, rest }]);
  });
  for (const place of rims) {
    const sums = new Float64Array(WIDTHS.length);
    let all = 0, rests = 0;
    for (let v = -1; v <= 1; v += 1) for (let u = -1; u <= 1; u += 1) for (const { x, y, dots, rest } of cells.get(keyOf(place.x + u * 24, place.y + v * 24)) ?? []) {
      const near = Math.exp(-((x - place.x) ** 2 + (y - place.y) ** 2) / 50);
      all += near; rests += near * rest;
      for (let k = 0; k < sums.length; k += 1) sums[k]! += near * dots[k]!;
    }
    if (all < 0.5) continue;
    const strong = power.map((value, k) => clamp((sums[k]! + USUAL * value) / ((all + USUAL) * value), 0.5, STRONGEST)), left = strong.map((value, k) => rests - 2 * value * sums[k]! + value * value * all * power[k]! + 0.12 * rests * Math.abs(Math.log(WIDTHS[k]!))), least = Math.min(...left), sway = 0.08 * Math.max(0, least) + 0.01 * all;
    // The widths that fit nearly as well count as well, so that it changes gently along the way.
    let wide = 0, strength = 0, weights = 0;
    left.forEach((value, k) => { const weight = Math.exp(-(value - least) / sway); wide += weight * Math.log(WIDTHS[k]!); strength += weight * strong[k]!; weights += weight; });
    place.wide = Math.exp(wide / weights);
    place.strong = strength / weights;
  }
}

/** One pass of an adjustment: gains for the strongest place, and for each place the share of them that fits all three colors best. */
function liftOf(strength: Float32Array, takes: readonly number[]): StainLift {
  const full = takes.map((value) => Math.exp(LIGHT * value) - 1), all = full.reduce((sum, value) => sum + value * value, 0);
  return { gains: takes.map((value) => Math.exp(value)) as [number, number, number], cover: Uint8Array.from(strength, (share) => (share > 0 ? Math.round(255 * clamp(takes.reduce((sum, value, c) => sum + (Math.exp(LIGHT * value * share) - 1) * full[c]!, 0) / all, 0, 1)) : 0)) };
}

function measured(logs: Logs, w: number, h: number, first: Uint8Array, scale: number): WaterStain | null {
  const start = fromOutline(withoutHoles(evened(first, w, h), w, h), w, h);
  let { inside, far } = grown(start.far, start.nearest, [], w, h), held = 0, profile: Profile | null = null;
  for (let turn = 0; turn < 5; turn += 1) {
    const rim = rimOf(inside, w, h);
    if (rim.rims.length < 60 || rim.rims.length > RAGGED * Math.max(w, h)) return null;
    profile = profileOf(logs, w, h, rim.rims);
    held = settle(logs, w, h, rim.rims, profile);
    const sure = rim.rims.filter((place) => place.sure > FITS);
    if (sure.length > 60) { profile = profileOf(logs, w, h, sure); held = settle(logs, w, h, rim.rims, profile); }
    if (turn === 0 && held < HELD / 2) return null;
    ({ inside, far } = grown(rim.far, rim.nearest, rim.rims, w, h));
  }
  if (!profile || held < HELD) return null;
  // Last its places go exactly to where they fit: a pixel beside it the rim would stay as a line.
  const { rims, far: last, nearest } = rimOf(inside, w, h);
  settle(logs, w, h, rims, profile);
  profile = profileOf(logs, w, h, rims.filter(({ sure }) => sure > FITS));
  ({ far } = grown(last, nearest, rims, w, h, 1));
  const inner = profile.map((values) => -middleOf(Array.from(values.subarray(SPAN - 14)))), taken = profile.map((values) => values.map((value) => -value));
  // Blue is taken most and red least, all the way in: anything else is a thing in the picture.
  if (inner[2]! < FILM || inner[2]! > MOST_FILM || inner[0]! > 0.6 * inner[2]! || inner[1]! > 0.85 * inner[2]! || inner[1]! < 0.2 * inner[2]!) return null;
  let peak = OUTSIDE;
  for (let k = OUTSIDE; k < OUTSIDE + 12; k += 1) if (taken[2]![k]! > taken[2]![peak]!) peak = k;
  const rim = [0, 1, 2].map((c) => Math.max(0, taken[c]![peak]! - inner[c]!)), rimPower = rim.reduce((sum, value) => sum + value * value, 0), hasRim = rim[2]! > RIM;
  if (!hasRim) return null;
  const film = Float32Array.from({ length: SPAN }, (_, k) => (k >= peak ? 1 : clamp(taken[2]![k]! / taken[2]![peak]!, 0, 1)));
  const edge = Float32Array.from({ length: SPAN }, (_, k) => (k > SPAN - 10 ? 0 : clamp([0, 1, 2].reduce((sum, c) => sum + (taken[c]![k]! - inner[c]! * film[k]!) * rim[c]!, 0) / rimPower, 0, 1)));

  fitRims(logs, w, h, rims, { film, edge, inner, rim });
  const widthAt = new Float32Array(w * h).fill(1), strengthAt = new Float32Array(w * h).fill(1);
  for (const { x, y, wide, strong } of rims) { widthAt[y * w + x] = wide; strengthAt[y * w + x] = strong; }
  let [left, top, right, bottom] = [w, h, 0, 0];
  for (let i = 0; i < far.length; i += 1) if (far[i]! < OUTSIDE) { left = Math.min(left, i % w); right = Math.max(right, i % w); top = Math.min(top, Math.floor(i / w)); bottom = Math.max(bottom, Math.floor(i / w)); }
  const columns = right - left + 1, rows = bottom - top + 1, places = Int32Array.from({ length: columns * rows }, (_, n) => (top + Math.floor(n / columns)) * w + left + (n % columns));
  const filmed = Float32Array.from(places, (i) => between(film, clamp(OUTSIDE - far[i]!, 0, SPAN - 1))), rimmed = Float32Array.from(places, (i) => between(edge, clamp(OUTSIDE - far[i]! / (far[i]! < 0 ? widthAt[nearest[i]!]! : 1), 0, SPAN - 1)) * strengthAt[nearest[i]!]!);
  return { far: Float32Array.from(places, (i) => far[i]!), x: left * scale, y: top * scale, width: columns * scale, height: rows * scale, columns, rows, ...liftOf(filmed, inner), extra: Array.from({ length: Math.ceil(STEPS * STRONGEST) }, (_, step) => liftOf(rimmed.map((share) => clamp(share * STEPS - step, 0, 1)), rim.map((value) => value / STEPS))).filter((lift) => lift.cover.some((value) => value > 0)) };
}

/** The water stains of a print, at most four. */
export function findWaterStains(photo: RestoreImage): WaterStain[] {
  const source = { width: photo.width, height: photo.height, data: photo.data as Uint8Array }, seek = downsamplePixelBuffer(source, SEEK_EDGE), { width: w, height: h } = seek;
  if (Math.min(w, h) < 64) return [];
  const [red, green, blue] = logsOf(seek), across = new Float32Array(w * h), down = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const i = y * w + x;
    if (x < w - 1) across[i] = filmStep(red[i + 1]! - red[i]!, green[i + 1]! - green[i]!, blue[i + 1]! - blue[i]!);
    if (y < h - 1) down[i] = filmStep(red[i + w]! - red[i]!, green[i + w]! - green[i]!, blue[i + w]! - blue[i]!);
  }
  const film = addUp(across, down, w, h), ground = middleOf(Array.from(film.filter((_, i) => i % 7 === 0)));
  const read = downsamplePixelBuffer(source, READ_EDGE), large = logsOf(read), up = read.width / w, stains: WaterStain[] = [];
  for (const least of [2.2 * FILM, FILM]) {
    const { components, labels } = labelComponents(Uint8Array.from(film, (value) => Number(ground - value > least)), w, h, 8);
    for (const { id, pixels, box } of components.slice().sort((a, b) => b.pixels - a.pixels).slice(0, 6)) {
      if (pixels < LEAST_AREA * w * h || pixels > MOST_AREA * w * h || stains.length >= 4) continue;
      const x0 = Math.max(0, Math.floor(box.x * up) - BESIDE), y0 = Math.max(0, Math.floor(box.y * up) - BESIDE), wide = Math.min(read.width, Math.ceil((box.x + box.width) * up) + BESIDE) - x0, high = Math.min(read.height, Math.ceil((box.y + box.height) * up) + BESIDE) - y0;
      const first = Uint8Array.from({ length: wide * high }, (_, i) => Number(labels[Math.min(h - 1, Math.floor((y0 + Math.floor(i / wide)) / up)) * w + Math.min(w - 1, Math.floor((x0 + (i % wide)) / up))] === id));
      const part = large.map((from) => { const out = new Float32Array(wide * high); for (let y = 0; y < high; y += 1) out.set(from.subarray((y0 + y) * read.width + x0, (y0 + y) * read.width + x0 + wide), y * wide); return out; }) as unknown as Logs;
      const scale = photo.width / read.width, own = measured(part, wide, high, first, scale), stain = own && { ...own, x: own.x + x0 * scale, y: own.y + y0 * scale };
      if (stain && !stains.some((other) => Math.min(other.x + other.width, stain.x + stain.width) - Math.max(other.x, stain.x) > 0.5 * Math.min(other.width, stain.width) && Math.min(other.y + other.height, stain.y + stain.height) - Math.max(other.y, stain.y) > 0.5 * Math.min(other.height, stain.height))) stains.push(stain);
    }
  }
  return stains;
}
