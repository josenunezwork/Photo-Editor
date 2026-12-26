// Hair, fur and leaves at the edge of a cut-out. What finds the thing draws one line round it: the wall between the curls
// stays in, and so does the haze of wall in every strand. Here the wall's own color is laid under the thing's edge like a
// plate. What looks like the plate, and ends in a plain step at the thing, is a gap; what lies between is read as a mix.
//
// Every road to a cut-out ends here. It only takes away, only in front of a calm ground, and only where thing and ground
// are plainly different: a white mug on a white wall, or one whose shade nears the wall's color, stays as it was found.

import { srgbToLinear } from '@/lib/color/color';

interface Photo { readonly width: number; readonly height: number; readonly data: ArrayLike<number> }

/** How deep gaps are looked for, as a share of the photo's longer side, and its bounds in pixels. */
const DEEP = 0.036, DEEP_LEAST = 24, DEEP_MOST = 160;
/** Unrest of the ground, in levels, up to which it is calm, and from which nothing is read. */
const CALM = 7, RESTLESS = 16;
/** How far, in levels, a gap's color lies from the plate at most, beside the ground's own unrest, and how much darker it may be. */
const LIKE = 7, SHADE = 0.84;
/** A step from ground to thing, in levels, is plain from here on. */
const PLAIN = 42;
/** Share of the steps round about that must be plain before anything is opened, and from which all of it is. */
const FEW = 0.5, MOST = 0.75;
/** How many times longer the thing's own edge is than the line that was drawn round it, where it is strands or leaves. */
const STRANDS = 1.5, ALL_STRANDS = 2.1;
/** Shares of the thing below and above which a pixel is wholly ground, or wholly the thing. */
const NONE = 0.07, ALL = 0.93;
const LOOKS = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [0.7, -0.7], [-0.7, 0.7], [-0.7, -0.7]] as const;

const LINEAR = Float32Array.from({ length: 256 }, (_, code) => srgbToLinear(code / 255));
const clamp = (value: number) => Math.max(0, Math.min(1, value));

/** Steps, up to `most`, to the nearest pixel that `is` marks. */
function stepsTo(is: Uint8Array, wanted: number, w: number, h: number, most: number): Uint8Array {
  const steps = new Uint8Array(is.length);
  for (let i = 0; i < steps.length; i += 1) {
    if (is[i] === wanted) continue;
    let least = most;
    if (i % w > 0) least = Math.min(least, steps[i - 1]! + 1);
    if (i >= w) least = Math.min(least, steps[i - w]! + 1);
    steps[i] = least;
  }
  for (let i = steps.length - 1; i >= 0; i -= 1) {
    let least = steps[i]!;
    if (least === 0) continue;
    if (i % w < w - 1) least = Math.min(least, steps[i + 1]! + 1);
    if (i < steps.length - w) least = Math.min(least, steps[i + w]! + 1);
    steps[i] = least;
  }
  return steps;
}

/** Sums per cell, `size` numbers each with the weight first: evened out, and carried on into cells that have none. */
function carryOn(cells: Float32Array, size: number, w: number, h: number, passes: number): Float32Array {
  let from = cells;
  for (let pass = 0; pass < passes; pass += 1) {
    const to = new Float32Array(from.length);
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
      const at = (y * w + x) * size;
      for (let yy = Math.max(0, y - 1); yy <= Math.min(h - 1, y + 1); yy += 1) for (let xx = Math.max(0, x - 1); xx <= Math.min(w - 1, x + 1); xx += 1) {
        const n = (yy * w + xx) * size, weight = yy === y && xx === x ? 1 : 0.06;
        for (let c = 0; c < size; c += 1) to[at + c]! += from[n + c]! * weight;
      }
    }
    from = to;
  }
  return from;
}

/** Whether a cut-out has anything to gain here at all; then its mask, 0 to 255, with the gaps open and the strands read. */
export function settleStrands(mask: Uint8Array, photo: Photo): Uint8Array {
  const { data, height, width } = photo, long = Math.max(width, height);
  const deep = Math.max(DEEP_LEAST, Math.min(DEEP_MOST, Math.round(long * DEEP)));
  let left = width, right = -1, top = height, foot = -1;
  for (let y = 0; y < height; y += 1) for (let x = 0, i = y * width; x < width; x += 1, i += 1) if (mask[i]! >= 128) {
    if (x < left) left = x; if (x > right) right = x; if (y < top) top = y; foot = y;
  }
  if (right < 0) return mask;
  left = Math.max(0, left - deep); top = Math.max(0, top - deep);
  const w = Math.min(width, right + deep + 1) - left, h = Math.min(height, foot + deep + 1) - top, n = w * h;
  const full = (i: number) => (Math.floor(i / w) + top) * width + i % w + left;
  const solid = new Uint8Array(n);
  for (let y = 0; y < h; y += 1) for (let x = 0, from = (y + top) * width + left; x < w; x += 1) solid[y * w + x] = Number(mask[from + x]! >= 128);
  const inside = stepsTo(solid, 0, w, h, deep + 1), outside = stepsTo(solid, 1, w, h, deep + 1);

  // The plate: the ground's color in squares, carried on under the thing.
  const cell = Math.max(6, deep >> 2), across = Math.ceil(w / cell), down = Math.ceil(h / cell), off = Math.max(3, Math.round(long * 0.002));
  const cellOf = (i: number) => Math.floor(Math.floor(i / w) / cell) * across + Math.floor(i % w / cell);
  const sums = new Float32Array(across * down * 5);
  for (let y = 0; y < h; y += 1) for (let x = y & 1; x < w; x += 2) {
    const i = y * w + x;
    if (outside[i]! < off || outside[i]! > deep) continue;
    const p = full(i) * 4, at = cellOf(i) * 5, r = data[p]!, g = data[p + 1]!, b = data[p + 2]!;
    if (data[p + 3] === 0) continue;
    sums[at]! += 1; sums[at + 1]! += r; sums[at + 2]! += g; sums[at + 3]! += b; sums[at + 4]! += r * r + g * g + b * b;
  }
  for (let at = 0; at < sums.length; at += 5) {
    const count = sums[at]!;
    if (count < 4) { sums.fill(0, at, at + 5); continue; }
    const unrest = Math.sqrt(Math.max(0, (sums[at + 4]! - (sums[at + 1]! ** 2 + sums[at + 2]! ** 2 + sums[at + 3]! ** 2) / count) / count / 3));
    // A restless square says less about the wall than a calm one beside it.
    const weight = 1 / (count * (1 + (unrest / CALM) ** 2));
    for (let c = 1; c < 4; c += 1) sums[at + c]! *= weight;
    sums[at] = count * weight; sums[at + 4] = unrest * count * weight;
  }
  const plate = carryOn(sums, 5, across, down, 6);
  for (let at = 0; at < plate.length; at += 5) if (plate[at]! > 0) for (let c = 1; c < 5; c += 1) plate[at + c]! /= plate[at]!;
  const wall = new Float32Array(4);
  /** The plate at a pixel, in levels, with its unrest; false where there is none. */
  const wallAt = (i: number): boolean => {
    const gx = Math.max(0, Math.min(across - 1, (i % w + 0.5) / cell - 0.5)), gy = Math.max(0, Math.min(down - 1, (Math.floor(i / w) + 0.5) / cell - 0.5));
    const x0 = Math.floor(gx), y0 = Math.floor(gy), fx = gx - x0, fy = gy - y0, x1 = Math.min(across - 1, x0 + 1), y1 = Math.min(down - 1, y0 + 1);
    let whole = 0;
    wall.fill(0);
    for (const [at, share] of [[y0 * across + x0, (1 - fx) * (1 - fy)], [y0 * across + x1, fx * (1 - fy)], [y1 * across + x0, (1 - fx) * fy], [y1 * across + x1, fx * fy]] as const) {
      if (!(plate[at * 5]! > 0)) continue;
      whole += share;
      for (let c = 0; c < 4; c += 1) wall[c]! += plate[at * 5 + 1 + c]! * share;
    }
    if (whole < 0.01) return false;
    for (let c = 0; c < 4; c += 1) wall[c]! /= whole;
    return true;
  };
  /** How far a pixel lies from the plate, in levels. Call `wallAt` first. */
  const apart = (i: number): number => {
    const p = full(i) * 4;
    return Math.hypot(data[p]! - wall[0]!, data[p + 1]! - wall[1]!, data[p + 2]! - wall[2]!);
  };

  // What looks like the ground inside the outline. 1: like it.
  const like = new Uint8Array(n);
  let any = false;
  for (let i = 0; i < n; i += 1) {
    if (!solid[i] || inside[i]! > deep || !wallAt(i) || wall[3]! > RESTLESS) continue;
    const p = full(i) * 4, r = data[p]!, g = data[p + 1]!, b = data[p + 2]!, [br = 0, bg = 0, bb = 0, unrest = 0] = wall;
    const level = Math.max(SHADE, Math.min(1.05, (r * br + g * bg + b * bb) / Math.max(1, br * br + bg * bg + bb * bb)));
    if (Math.hypot(r - br * level, g - bg * level, b - bb * level) <= LIKE + unrest * 1.5) { like[i] = 1; any = true; }
  }

  // Round about each place: how long the thing's own edge is, how much of it is a plain step, how long the drawn line is.
  const signs = new Float32Array(across * down * 3);
  for (let y = 1; y < h - 1; y += 1) for (let x = 1; x < w - 1; x += 1) {
    const i = y * w + x;
    if (!like[i] && solid[i]) continue;
    if (!solid[i] && outside[i] !== 1) continue;
    for (const d of [-1, 1, -w, w]) {
      const j = i + d;
      if (!solid[j]) continue;
      const at = cellOf(i) * 3;
      if (!solid[i]) signs[at + 2]! += 1;
      if (like[j]) continue;
      const two = j + d * 2, five = j + d * 4;
      if (!wallAt(i)) continue;
      signs[at]! += 1;
      const step = Math.max(apart(j), two > 0 && two < n && solid[two] ? apart(two) : 0, five > 0 && five < n && solid[five] ? apart(five) : 0);
      if (step >= PLAIN + wall[3]! * 2) signs[at + 1]! += 1;
    }
  }
  const round = carryOn(signs, 3, across, down, 5);
  /** How far this place is to be believed, and how much its edge is made of strands. */
  const trust = new Float32Array(across * down), strands = new Float32Array(across * down);
  for (let at = 0; at < trust.length; at += 1) {
    const edge = round[at * 3]!, line = round[at * 3 + 2]!;
    if (!(edge > 0)) continue;
    trust[at] = clamp((round[at * 3 + 1]! / edge - FEW) / (MOST - FEW));
    strands[at] = clamp((edge / Math.max(1e-6, line) - STRANDS) / (ALL_STRANDS - STRANDS));
  }

  // Which of the likely gaps are gaps, piece by piece.
  const ground = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) if (!solid[i]) ground[i] = 1;
  if (any) {
    const seen = new Uint8Array(n);
    for (let start = 0; start < n; start += 1) {
      if (!like[start] || seen[start]) continue;
      const piece = [start];
      seen[start] = 1;
      let open = 0, step = 0, stepR = 0, stepG = 0, stepB = 0, believed = 0, strand = 0;
      for (let k = 0; k < piece.length; k += 1) {
        const i = piece[k]!, x = i % w, at = cellOf(i);
        believed += trust[at]!; strand += strands[at]!;
        for (const [j, within] of [[i - 1, x > 0], [i + 1, x < w - 1], [i - w, i >= w], [i + w, i < n - w]] as const) {
          if (!within) continue;
          if (!solid[j]) {
            open += 1;
            // A faint but steady step at the drawn line: the thing has a pale part of its own there.
            const d = j - i, from = i - d, to = j + d * 2;
            if (from >= 0 && from < n && to >= 0 && to < n && like[from] && !solid[to]) {
              const p = full(from) * 4, q = full(to) * 4;
              step += 1; stepR += data[p]! - data[q]!; stepG += data[p + 1]! - data[q + 1]!; stepB += data[p + 2]! - data[q + 2]!;
            }
          } else if (like[j] && !seen[j]) { seen[j] = 1; piece.push(j); }
        }
      }
      if (piece.length < 3 || believed / piece.length < 0.05) continue;
      if (step >= 6 && Math.hypot(stepR, stepG, stepB) / step > 5) continue;
      if (!open && strand / piece.length < 0.5) continue;
      for (const i of piece) if (trust[cellOf(i)]! > 0) ground[i] = 1;
    }
  }

  // From the ground inwards, as long as the ground still shows through.
  const from = stepsTo(ground, 1, w, h, deep + 1), sure = Math.max(4, Math.round(long * 0.0016)), far = deep;
  const share = new Float32Array(n).fill(-1), queue: number[] = [], out = mask.slice();
  const nextTo = (i: number, take: (j: number) => void) => {
    const x = i % w;
    if (x > 0) take(i - 1);
    if (x < w - 1) take(i + 1);
    if (i >= w) take(i - w);
    if (i < n - w) take(i + w);
  };
  for (let i = 0; i < n; i += 1) if (!ground[i] && from[i] === 1) { share[i] = 0; queue.push(i); }
  for (let k = 0; k < queue.length; k += 1) {
    const i = queue[k]!, believed = trust[cellOf(i)]!;
    share[i] = 1;
    if (believed === 0 || !wallAt(i) || wall[3]! > RESTLESS) continue;
    const p = full(i) * 4, br = LINEAR[Math.round(wall[0]!)]!, bg = LINEAR[Math.round(wall[1]!)]!, bb = LINEAR[Math.round(wall[2]!)]!;
    const r = LINEAR[data[p]!]! - br, g = LINEAR[data[p + 1]!]! - bg, b = LINEAR[data[p + 2]!]! - bb, x = i % w, y = (i - x) / w;
    let best = Infinity, mix = 1;
    for (const [dx, dy] of LOOKS) {
      for (let step = 2, taken = 0; step <= far && taken < 2; step += step < 12 ? 1 : 3) {
        const nx = Math.round(x + dx * step), ny = Math.round(y + dy * step);
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) break;
        const j = ny * w + nx;
        if (from[j]! < sure) continue;
        const q = full(j) * 4, fr = LINEAR[data[q]!]! - br, fg = LINEAR[data[q + 1]!]! - bg, fb = LINEAR[data[q + 2]!]! - bb;
        const length = fr * fr + fg * fg + fb * fb;
        if (length < 0.004) continue;
        taken += 1;
        step += sure;
        const along = clamp((r * fr + g * fg + b * fb) / length);
        const miss = Math.hypot(r - along * fr, g - along * fg, b - along * fb) / Math.sqrt(length) + step * 0.002;
        if (miss < best) { best = miss; mix = along; }
      }
    }
    if (best === Infinity) continue;
    // A color that is on no line between the two is the thing's own.
    const own = clamp((best - 0.22) / 0.2);
    share[i] = mix + (1 - mix) * own;
    if (share[i]! < 0.9) nextTo(i, (j) => { if (share[j]! < 0 && !ground[j] && solid[j]) { share[j] = 0; queue.push(j); } });
  }
  for (let i = 0; i < n; i += 1) {
    if (!solid[i]) continue;
    if (!ground[i] && share[i]! < 0) continue;
    const at = full(i), calm = wallAt(i) ? clamp((RESTLESS - wall[3]!) / (RESTLESS - CALM)) : 0, much = calm * trust[cellOf(i)]!;
    const value = ground[i] ? 0 : clamp((share[i]! - NONE) / (ALL - NONE)) * 255;
    out[at] = Math.round(Math.min(mask[at]!, mask[at]! + (value - mask[at]!) * much));
  }
  return out;
}
