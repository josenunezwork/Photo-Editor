// Hair, fur and leaves at the edge of a cut-out. What finds the thing draws one line round it: the wall between the curls
// stays in, and so does the haze of wall in every strand. Here the wall's own color is laid under the thing's edge like a
// plate. What looks like the plate, and ends in a plain step at the thing, is a gap; what lies between is read as a mix.
//
// Every road to a cut-out ends here. It only takes away, only in front of a calm ground, and only where thing and ground
// are plainly different: a white mug on a white wall, or one whose shade nears the wall's color, stays as it was found.

import { srgbToLinear } from '@/lib/color/color';

interface Photo { readonly width: number; readonly height: number; readonly data: ArrayLike<number> }

/** How deep gaps are looked for, as a share of the photo's longer side, and its bounds in pixels. */
const DEEP = 0.045, DEEP_LEAST = 24, DEEP_MOST = 160;
/** Unrest of the ground, in levels, up to which it is calm, and from which nothing is read. */
const CALM = 5, RESTLESS = 10;
/** How far, in levels, a gap's color lies from the plate at most, beside the ground's own unrest, and how much darker it may be. */
const LIKE = 7, SHADE = 0.87;
/** A step from ground to thing, in levels, is plain from here on. */
const PLAIN = 42;
/** Share of the steps round about that must be plain before anything is opened, and from which all of it is. */
const FEW = 0.65, MOST = 0.85;
/** Share of the ground right outside the outline that must have the plate's color before the plate is believed, and from which it wholly is. */
const FITS = 0.7, FITS_WELL = 0.9;
/** Share of the border of a gap shut in on all sides that must be plain at once: a fold or a weave that nears the wall's color ends softly. */
const CRISP = 0.75;
/** How many times longer the thing's own edge is than the line that was drawn round it, where it is strands or leaves. */
const HARD = 1.05, STRANDS = 1.5, ALL_STRANDS = 2.1;
/** Shares of the thing below and above which a pixel is wholly ground, or wholly the thing. */
const NONE = 0.07, ALL = 0.93;
/** From this much of a pixel on, of 255, it belongs to what was found. */
const FOUND = 8;
/** How deep a fringe of half-covered pixels may be, as a share of the photo's longer side. */
const FRINGE = 0.009;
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
  for (let y = 0; y < height; y += 1) for (let x = 0, i = y * width; x < width; x += 1, i += 1) if (mask[i]! >= FOUND) {
    if (x < left) left = x; if (x > right) right = x; if (y < top) top = y; foot = y;
  }
  if (right < 0) return mask;
  left = Math.max(0, left - deep); top = Math.max(0, top - deep);
  const w = Math.min(width, right + deep + 1) - left, h = Math.min(height, foot + deep + 1) - top, n = w * h;
  const skip = width - w, first = top * width + left;
  /** The place in the photo of a place in the part that is worked on. */
  const full = (i: number) => i + ((i / w) | 0) * skip + first;
  const solid = new Uint8Array(n);
  for (let y = 0; y < h; y += 1) for (let x = 0, from = (y + top) * width + left; x < w; x += 1) solid[y * w + x] = Number(mask[from + x]! >= FOUND);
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
  /** Where a pixel lies between the middles of four squares: the first of them, the steps to the others, and the shares. */
  let at0 = 0, stepX = 0, stepY = 0, fx = 0, fy = 0;
  const between = (i: number): void => {
    const y = (i / w) | 0, gx = Math.max(0, Math.min(across - 1, (i - y * w + 0.5) / cell - 0.5)), gy = Math.max(0, Math.min(down - 1, (y + 0.5) / cell - 0.5)), x0 = gx | 0, y0 = gy | 0;
    at0 = y0 * across + x0; stepX = x0 < across - 1 ? 1 : 0; stepY = y0 < down - 1 ? across : 0; fx = gx - x0; fy = gy - y0;
  };
  /** The plate at a pixel, in levels, with its unrest; false where there is none. */
  const wallAt = (i: number): boolean => {
    between(i);
    let whole = 0, r = 0, g = 0, b = 0, unrest = 0;
    for (let corner = 0; corner < 4; corner += 1) {
      const at = (at0 + (corner & 1 ? stepX : 0) + (corner & 2 ? stepY : 0)) * 5;
      if (!(plate[at]! > 0)) continue;
      const part = (corner & 1 ? fx : 1 - fx) * (corner & 2 ? fy : 1 - fy);
      whole += part; r += plate[at + 1]! * part; g += plate[at + 2]! * part; b += plate[at + 3]! * part; unrest += plate[at + 4]! * part;
    }
    if (whole < 0.01) return false;
    wall[0] = r / whole; wall[1] = g / whole; wall[2] = b / whole; wall[3] = unrest / whole;
    return true;
  };
  const smooth = (cells: Float32Array, i: number): number => {
    between(i);
    return (cells[at0]! * (1 - fx) + cells[at0 + stepX]! * fx) * (1 - fy) + (cells[at0 + stepY]! * (1 - fx) + cells[at0 + stepY + stepX]! * fx) * fy;
  };
  /** How far a pixel lies from the plate, in levels. Call `wallAt` first. */
  const apart = (i: number): number => {
    const p = full(i) * 4;
    return Math.hypot(data[p]! - wall[0]!, data[p + 1]! - wall[1]!, data[p + 2]! - wall[2]!);
  };

  /** Whether a pixel has the plate's color, or that in a little less light. */
  const isLike = (i: number): boolean => {
    if (!wallAt(i) || wall[3]! > RESTLESS) return false;
    const p = full(i) * 4, r = data[p]!, g = data[p + 1]!, b = data[p + 2]!, br = wall[0]!, bg = wall[1]!, bb = wall[2]!;
    const level = Math.max(SHADE, Math.min(1.05, (r * br + g * bg + b * bb) / Math.max(1, br * br + bg * bg + bb * bb)));
    const dr = r - br * level, dg = g - bg * level, db = b - bb * level, most = LIKE + wall[3]! * 1.5;
    return dr * dr + dg * dg + db * db <= most * most;
  };

  // What looks like the ground inside the outline. 1: like it.
  const like = new Uint8Array(n);
  let any = false;
  for (let i = 0; i < n; i += 1) if (solid[i] && inside[i]! <= deep && isLike(i)) like[i] = 1;
  // One pixel says little: a thread of linen may have the wall's color. The nine round it decide.
  for (let y = 1, before = like.slice(); y < h - 1; y += 1) for (let x = 1, i = y * w + 1; x < w - 1; x += 1, i += 1) {
    if (!solid[i]) continue;
    let alike = 0, inThing = 0;
    for (const row of [i - w, i, i + w]) for (let k = row - 1; k <= row + 1; k += 1) { alike += before[k]!; inThing += solid[k]!; }
    if (alike === 0) continue;
    like[i] = Number(before[i] ? alike * 2 >= inThing : alike >= 7);
    if (like[i]) any = true;
  }

  /** Whether the thing's own color, plainly another than the plate's, begins within a few pixels from `j` on. Call `wallAt` first. */
  const isPlain = (j: number, d: number, reach = 4): boolean => {
    const least = PLAIN + wall[3]! * 2;
    for (let step = 0, k = j; step <= reach; step += 2, k += d * 2) if (k > 0 && k < n && solid[k] && apart(k) >= least) return true;
    return false;
  };

  const nextTo = (i: number, take: (j: number) => void) => {
    const x = i % w;
    if (x > 0) take(i - 1);
    if (x < w - 1) take(i + 1);
    if (i >= w) take(i - w);
    if (i < n - w) take(i + w);
  };
  // The likely gaps, piece by piece. One that ends softly inside the thing is its own shade, and one with a faint but
  // steady step at the drawn line is a pale part of its own.
  const sure = Math.max(4, Math.round(long * 0.0016)), pieces: { readonly at: number[]; readonly open: boolean; readonly crisp: boolean }[] = [], seen = new Uint8Array(n);
  for (let start = 0; any && start < n; start += 1) {
    if (!like[start] || seen[start]) continue;
    const at = [start];
    seen[start] = 1;
    let open = 0, rim = 0, plain = 0, crisp = 0, step = 0, stepR = 0, stepG = 0, stepB = 0;
    for (let k = 0; k < at.length; k += 1) {
      const i = at[k]!;
      nextTo(i, (j) => {
        if (like[j]) { if (!seen[j]) { seen[j] = 1; at.push(j); } return; }
        if (solid[j]) { rim += 1; if (wallAt(i) && isPlain(j, j - i)) { plain += 1; if (isPlain(j, j - i, 2)) crisp += 1; } return; }
        open += 1;
        const d = j - i, from = i - d * 2, to = j + d * 2;
        if (from < 0 || from >= n || to < 0 || to >= n || !like[from] || solid[to]) return;
        const p = full(from) * 4, q = full(to) * 4;
        step += 1; stepR += data[p]! - data[q]!; stepG += data[p + 1]! - data[q + 1]!; stepB += data[p + 2]! - data[q + 2]!;
      });
    }
    if (at.length < sure || plain < rim * FEW || (step >= 6 && Math.hypot(stepR, stepG, stepB) / step > 5)) continue;
    // Only what opens outwards says that there are strands here; a patch shut in on all sides never vouches for itself.
    const outwards = open >= rim * 0.15;
    if (outwards) for (const i of at) like[i] = 2;
    pieces.push({ at, open: outwards, crisp: crisp >= rim * CRISP });
  }

  // Round about each place: how long the thing's own edge is, how much of it is a plain step, how long the drawn line is,
  // and how well the plate tells the ground's color right outside.
  const SIGNS = 5, signs = new Float32Array(across * down * SIGNS);
  for (let i = 0; i < n; i += 1) {
    const at = cellOf(i) * SIGNS;
    if (!solid[i] && outside[i]! >= off && outside[i]! <= off * 4 && i & 1) { signs[at + 3]! += 1; if (isLike(i)) signs[at + 4]! += 1; }
    if (solid[i] ? like[i] !== 2 : outside[i] !== 1) continue;
    const walled = wallAt(i);
    nextTo(i, (j) => {
      if (!solid[j]) return;
      if (!solid[i]) signs[at + 2]! += 1;
      if (like[j] === 2 || !walled) return;
      signs[at]! += 1;
      if (isPlain(j, j - i)) signs[at + 1]! += 1;
    });
  }
  const round = carryOn(signs, SIGNS, across, down, 8);
  /** How far this place is to be believed, and how much its edge is made of strands. */
  const trust = new Float32Array(across * down), strands = new Float32Array(across * down);
  for (let at = 0; at < trust.length; at += 1) {
    const edge = round[at * SIGNS]!, line = round[at * SIGNS + 2]!, told = round[at * SIGNS + 3]!;
    if (!(edge > 0) || !(told > 0)) continue;
    const ragged = edge / Math.max(1e-6, line), plain = clamp((round[at * SIGNS + 1]! / edge - FEW) / (MOST - FEW)), fits = clamp((round[at * SIGNS + 4]! / told - FITS) / (FITS_WELL - FITS));
    strands[at] = clamp((ragged - STRANDS) / (ALL_STRANDS - STRANDS));
    trust[at] = clamp((plain * fits * clamp((ragged - HARD) / (STRANDS - HARD)) - 0.25) / 0.35);
  }
  const mean = (cells: Float32Array, at: readonly number[]) => { let sum = 0; for (const i of at) sum += cells[cellOf(i)]!; return sum / at.length; };
  /** 1: outside the drawn line; `OPENED`: a gap inside it. */
  const ground = new Uint8Array(n), OPENED = 2;
  let opened = false;
  for (let i = 0; i < n; i += 1) if (!solid[i]) ground[i] = 1;
  for (const { at, crisp, open } of pieces) {
    if (mean(trust, at) < 0.35 || (!open && (!crisp || at.length < sure * 8 || mean(strands, at) < 0.5))) continue;
    opened = true;
    for (const i of at) ground[i] = OPENED;
  }
  // Scraps of wall that now hang loose go with it.
  if (opened) {
    seen.fill(0);
    const parts: { readonly at: number[]; readonly own: number; readonly alike: number; readonly loose: boolean }[] = [];
    let largest = 0;
    for (let start = 0; start < n; start += 1) {
      if (ground[start] || seen[start]) continue;
      const at = [start];
      let own = 0, alike = 0, loose = false;
      seen[start] = 1;
      for (let k = 0; k < at.length; k += 1) {
        const i = at[k]!;
        if (like[i]) alike += 1; else if (wallAt(i) && apart(i) >= PLAIN) own += 1;
        nextTo(i, (j) => { if (ground[j] === OPENED) loose = true; else if (!ground[j] && !seen[j]) { seen[j] = 1; at.push(j); } });
      }
      largest = Math.max(largest, at.length);
      parts.push({ at, own, alike, loose });
    }
    for (const { alike, at, loose, own } of parts) if (loose && at.length < largest * 0.05 && (at.length < sure * 3 || (alike >= at.length * 0.3 && own < at.length * 0.2))) for (const i of at) ground[i] = OPENED;
  }

  // From the ground inwards, as long as the ground still shows through.
  const bare = ground.map((is) => Number(is > 0)), from = stepsTo(bare, 1, w, h, deep + 1), far = Math.min(deep, 64), fringe = Math.max(14, Math.round(long * FRINGE));
  const share = new Float32Array(n).fill(-1), queue: number[] = [], out = mask.slice(), beside = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) if (!ground[i] && from[i] === 1) { share[i] = 0; queue.push(i); nextTo(i, (j) => { if (ground[j] === OPENED) beside[i] = 1; }); }
  for (let k = 0; k < queue.length; k += 1) {
    const i = queue[k]!;
    share[i] = 1;
    if ((!beside[i] && smooth(trust, i) === 0) || !wallAt(i) || wall[3]! > RESTLESS) continue;
    const p = full(i) * 4, br = LINEAR[Math.round(wall[0]!)]!, bg = LINEAR[Math.round(wall[1]!)]!, bb = LINEAR[Math.round(wall[2]!)]!;
    const r = LINEAR[data[p]!]! - br, g = LINEAR[data[p + 1]!]! - bg, b = LINEAR[data[p + 2]!]! - bb, x = i % w, y = (i - x) / w;
    let best = Infinity, mix = 1;
    for (const [dx, dy] of LOOKS) {
      for (let step = 2, taken = 0; step <= far && taken < 2; step += 1) {
        const nx = Math.round(x + dx * step), ny = Math.round(y + dy * step);
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) break;
        const j = ny * w + nx;
        if (from[j]! < sure) { step += (sure - from[j]! - 1) >> 1; continue; }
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
    if (share[i]! < 0.9 && from[i]! < fringe) nextTo(i, (j) => { if (share[j]! < 0 && !ground[j] && solid[j]) { share[j] = 0; beside[j] = beside[i]!; queue.push(j); } });
  }
  for (let i = 0; i < n; i += 1) {
    if (!solid[i]) continue;
    if (!ground[i] && share[i]! < 0) continue;
    const at = full(i), calm = wallAt(i) ? clamp((RESTLESS - wall[3]!) / (RESTLESS - CALM)) : 0, much = ground[i] === OPENED || beside[i] ? 1 : calm * smooth(trust, i);
    const value = ground[i] ? 0 : clamp((share[i]! - NONE) / (ALL - NONE)) * 255;
    out[at] = Math.round(Math.min(mask[at]!, mask[at]! + (value - mask[at]!) * much));
  }
  return out;
}
