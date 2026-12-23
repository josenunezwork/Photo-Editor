// Carries a plain backdrop on past the edge of a photo, for `catalogue:one-shape`: a smooth field is fitted to the clear
// backdrop beside the edge, continued outward, and given the photo's own grain. Product pixels are never read or written.
export type Side = 'left' | 'right' | 'top' | 'bottom';
export const SIDES: readonly Side[] = ['left', 'right', 'top', 'bottom'];
export interface Raster { width: number; height: number; rgba: Uint8Array }
/** The part of the canvas the photo covers, whole pixels only. */
export interface Window { left: number; top: number; right: number; bottom: number }
/** Whether a canvas pixel is backdrop and nothing else. */
export type Clear = (x: number, y: number) => boolean;

export interface BackdropEdge {
  /** Canvas pixels to be added on this side. */
  readonly gap: number;
  /** Root mean square and largest departure from a smooth fit, in sRGB steps; `swing` is the fit's own steepest change. */
  readonly rms: number; readonly peak: number; readonly swing: number;
  /** Strongest line running along the edge, in sRGB steps: far fainter than grain, but it shows as a join and repeats. */
  readonly line: number;
  /** Unevenness in patches of 8 pixels: cloth, stains and soft shapes, which grain is not. */
  readonly blotch: number;
}

const CHANNELS = [0, 1, 2] as const;

/** Addresses one side of the window as (along the edge, depth inward); negative depth is the gap to fill. */
function sideView(raster: Raster, window: Window, side: Side) {
  const across = side === 'left' || side === 'right';
  const from = across ? window.top : window.left, to = across ? window.bottom : window.right;
  // Both run in the inner loops over every pixel, so they are plain sums.
  const inward = side === 'left' || side === 'top' ? 1 : -1, first = side === 'left' ? window.left : side === 'right' ? window.right - 1 : side === 'top' ? window.top : window.bottom - 1;
  const place = (along: number, depth: number) => across ? { x: first + inward * depth, y: from + along } : { x: from + along, y: first + inward * depth };
  const start = (across ? from * raster.width + first : first * raster.width + from) * 4;
  const perAlong = (across ? raster.width : 1) * 4, perDepth = inward * (across ? 1 : raster.width) * 4;
  const index = (along: number, depth: number) => start + along * perAlong + depth * perDepth;
  const gap = side === 'left' ? window.left : side === 'right' ? raster.width - window.right : side === 'top' ? window.top : raster.height - window.bottom;
  return { length: to - from, place, index, gap };
}

function smoothed(values: ArrayLike<number>, sigma: number): Float64Array {
  const radius = Math.max(1, Math.round(sigma * 2.5)), n = values.length, out = new Float64Array(n);
  const kernel = Float64Array.from({ length: 2 * radius + 1 }, (_, i) => Math.exp(-0.5 * ((i - radius) / sigma) ** 2));
  const total = kernel.reduce((sum, value) => sum + value, 0);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    if (i >= radius && i < n - radius) {
      for (let k = 0, j = i - radius; k <= 2 * radius; k++, j++) sum += values[j]! * kernel[k]!;
      out[i] = sum / total;
      continue;
    }
    for (let k = -radius; k <= radius; k++) {
      // Point reflection about the end value keeps a slope going at both ends.
      const j = i + k;
      const value = j < 0 ? 2 * values[0]! - values[Math.min(n - 1, -j)]! : j >= n ? 2 * values[n - 1]! - values[Math.max(0, 2 * n - 2 - j)]! : values[j]!;
      sum += value * kernel[k + radius]!;
    }
    out[i] = sum / total;
  }
  return out;
}

const running = (values: Float64Array): Float64Array => {
  const sums = new Float64Array(values.length + 1);
  for (let i = 0; i < values.length; i++) sums[i + 1] = sums[i]! + values[i]!;
  return sums;
};

/** The backdrop beside one edge as a value at the edge and an inward slope for every position along it, from clear pixels only. */
export function fitEdge(raster: Raster, window: Window, side: Side, depth: number, clear: Clear) {
  const view = sideView(raster, window, side), { length, index, place } = view;
  const open = new Uint8Array(length * depth);
  // Sums over depth at every position: weight, depth, depth squared, then value and value times depth for each color.
  const sums = Array.from({ length: 9 }, () => new Float64Array(length));
  for (let a = 0; a < length; a++) for (let d = 0; d < depth; d++) {
    const { x, y } = place(a, d);
    if (!clear(x, y)) continue;
    const p = index(a, d);
    open[a * depth + d] = 1;
    sums[0]![a]!++; sums[1]![a]! += d; sums[2]![a]! += d * d;
    for (const c of CHANNELS) { const v = raster.rgba[p + c]!; sums[3 + c]![a]! += v; sums[6 + c]![a]! += v * d; }
  }
  const flat = sums.map(running), leaning = sums.map(values => running(values.map((value, a) => value * a))), square = running(sums[0]!.map((value, a) => value * a * a));
  const within = (totals: Float64Array, a: number, half: number) => totals[Math.min(length, a + half + 1)]! - totals[Math.max(0, a - half)]!;
  const reach = (a: number, half: number) => {
    // Where the product takes up most of the strip, look further along the edge.
    let wide = half;
    while (wide < length && within(flat[0]!, a, wide) < 0.35 * (2 * half + 1) * depth) wide = Math.ceil(wide * 1.5);
    return wide;
  };
  const narrow = Math.max(3, Math.round(length * 0.035)), broadly = Math.max(6, Math.round(length * 0.2));
  const level: Float64Array[] = [], slope: Float64Array[] = [], broad: Float64Array[] = [];
  const narrowReach = Array.from({ length }, (_, a) => reach(a, narrow)), broadReach = Array.from({ length }, (_, a) => reach(a, broadly));
  for (const c of CHANNELS) {
    const tilt = Float64Array.from({ length }, (_, a) => {
      const half = broadReach[a]!, w = within(flat[0]!, a, half);
      if (!w) return 0;
      const d = within(flat[1]!, a, half) / w, v = within(flat[3 + c]!, a, half) / w;
      const spread = within(flat[2]!, a, half) - w * d * d;
      return (within(flat[6 + c]!, a, half) - w * d * v) / (spread + 0.1 * w * depth * depth / 12);
    });
    const lines = (halves: number[]) => Float64Array.from({ length }, (_, a) => {
      const half = halves[a]!, w = within(flat[0]!, a, half);
      if (!w) return NaN;
      const lean = tilt[a]!, m = within(leaning[0]!, a, half) / w;
      const v = (within(flat[3 + c]!, a, half) - lean * within(flat[1]!, a, half)) / w;
      const cross = within(leaning[3 + c]!, a, half) - lean * within(leaning[1]!, a, half) - w * m * v, spread = within(square, a, half) - w * m * m;
      return v + cross / (spread + 1) * (a - m);
    });
    slope.push(smoothed(tilt, narrow)); level.push(smoothed(lines(narrowReach), narrow / 2)); broad.push(smoothed(lines(broadReach), narrow));
  }
  const residual = (a: number, d: number, c: number) => raster.rgba[index(a, d) + c]! - level[c]![a]! - slope[c]![a]! * d;
  return { ...view, depth, level, slope, broad, residual, isOpen: (a: number, d: number) => open[a * depth + d] === 1, clearShare: flat[0]![length]! / (length * depth) };
}
type Fit = ReturnType<typeof fitEdge>;

export function edgeQuality(fit: Fit): Omit<BackdropEdge, 'gap'> {
  const { length, depth } = fit;
  let squares = 0, count = 0, swing = 0, line = 0;
  const off: number[] = [], rows = Array.from({ length: depth }, () => [0, 0, 0, 0]);
  const across = (depth + 7) >> 3, patches = new Float64Array(((length + 7) >> 3) * across * 4);
  for (let a = 0; a < length; a++) for (let d = 0; d < depth; d++) {
    if (!fit.isOpen(a, d)) continue;
    let worst = 0;
    const patch = ((a >> 3) * across + (d >> 3)) * 4, row = rows[d]!;
    for (let c = 0; c < 3; c++) { const r = fit.residual(a, d, c); squares += r * r; row[c]! += r; patches[patch + c]! += r; worst = Math.max(worst, Math.abs(r)); }
    row[3]!++; patches[patch + 3]!++; off.push(worst); count += 3;
  }
  const ranked = Float64Array.from(off).sort();
  const step = Math.max(2, Math.round(length * 0.05));
  for (const c of CHANNELS) for (let a = step; a < length; a++) swing = Math.max(swing, Math.abs(fit.level[c]![a]! - fit.level[c]![a - step]!));
  for (let d = 0; d < depth; d++) for (const c of CHANNELS) {
    if (rows[d]![3]! < 0.3 * length) continue;
    const beside = [d - 3, d - 2, d + 2, d + 3].flatMap(at => rows[at] && rows[at]![3]! >= 0.3 * length ? [rows[at]![c]! / rows[at]![3]!] : []);
    if (beside.length) line = Math.max(line, Math.abs(rows[d]![c]! / rows[d]![3]! - beside.reduce((sum, value) => sum + value, 0) / beside.length));
  }
  let uneven = 0, whole = 0;
  for (let p = 0; p < patches.length; p += 4) if (patches[p + 3]! >= 32) { whole++; uneven += Math.max(...CHANNELS.map(c => (patches[p + c]! / patches[p + 3]!) ** 2)); }
  return { rms: Math.sqrt(squares / Math.max(1, count)), peak: ranked[Math.floor(ranked.length * 0.998)] ?? 0, swing, line, blotch: Math.sqrt(uneven / Math.max(1, whole)) };
}

/** A fixed pattern in [0, 1): rounding a smooth fade with it leaves no bands, and the same photo gives the same bytes. */
const dither = (x: number, y: number) => { const v = (Math.imul(x + 1, 0x9e3779b1) ^ Math.imul(y + 1, 0x85ebca77)) >>> 0; return ((Math.imul(v ^ (v >>> 15), 0x2c1b3c6d) >>> 8) & 0xffff) / 65536; };

/** The most of a soft patch or a mark beside the edge, in sRGB steps, that is mirrored outward: more would show as its ghost. */
const SOFT_MAX = 1;

export function continueBackdrop(raster: Raster, fit: Fit): void {
  const { length, depth } = fit, fade = depth * 2;
  const whole = Array.from({ length }, (_, a) => a).filter(a => { for (let d = 0; d < depth; d++) if (!fit.isOpen(a, d)) return false; return true; });
  // Beside the product a column has too little backdrop of its own, so its grain comes from a clear column of the same edge.
  // Every further turn of the strip starts elsewhere along the edge: the same grain over and over would show as a pattern.
  const lenders = Array.from({ length: Math.ceil(fit.gap / depth) }, (_, turn) => {
    const shift = turn ? Math.floor(dither(turn, 977) * length) : 0;
    return Int32Array.from({ length }, (_value, a) => {
      const from = (a + shift) % length;
      if (turn ? fit.isOpen(from, 0) && fit.isOpen(from, depth >> 1) && fit.isOpen(from, depth - 1) : false) return from;
      return whole.length ? whole[Math.floor(dither(a, 977 + turn) * whole.length)]! : -1;
    });
  });
  const own = CHANNELS.map(c => Array.from({ length: depth }, (_, d) => Float64Array.from({ length }, (_value, a) => fit.isOpen(a, d) ? fit.residual(a, d, c) : 0)));
  // Only fine grain may repeat: a soft patch in the strip would otherwise come back as a pattern.
  let squares = 0, count = 0;
  for (const rows of own) for (const row of rows) for (const value of row) if (value) { squares += value * value; count++; }
  const most = Math.max(1, 2.5 * Math.sqrt(squares / Math.max(1, count)));
  // Beside the product only the open pixels count, or its outline would come back as a faint contour.
  const share = Array.from({ length: depth }, (_, d) => {
    const row = Float64Array.from({ length }, (_value, a) => fit.isOpen(a, d) ? 1 : 0);
    return row.includes(0) ? smoothed(row, 3) : row;
  });
  const patch = own.map(rows => rows.map((row, d) => smoothed(row, 3).map((value, a) => value / Math.max(0.1, share[d]![a]!))));
  // What a whole column has in common would run on as a streak.
  const streak = own.map((rows, c) => Float64Array.from({ length }, (_, a) => { let sum = 0, open = 0; for (let d = 0; d < depth; d++) if (fit.isOpen(a, d)) { sum += rows[d]![a]! - patch[c]![d]![a]!; open++; } return sum / Math.max(1, open); }));
  const nearness = Float64Array.from({ length: fit.gap + 1 }, (_, out) => Math.exp(-out / depth));
  const leaning = Float64Array.from({ length: fit.gap + 1 }, (_, out) => 1 - Math.exp(-out / fade));
  for (let a = 0; a < length; a++) {
    for (let out = 1; out <= fit.gap; out++) {
      // The photo's own grain, mirrored at the edge, sits on the continued field, so level and grain both meet at the join.
      const turn = Math.floor((out - 1) / depth), into = (out - 1) % depth, mirrored = turn % 2 ? depth - 1 - into : into;
      const p = fit.index(a, -out), near = nearness[out]!, round = 0.05 + 0.9 * dither(a, out), open = fit.isOpen(a, mirrored);
      const from = !turn && open ? a : lenders[turn]![a]!;
      for (let c = 0; c < 3; c++) {
        const drift = Math.max(-3, Math.min(3, -fit.slope[c]![a]! * fade * leaning[out]!));
        // Unevenness along the edge would run on as streaks, so it fades out within a strip's depth.
        const level = fit.broad[c]![a]! + (fit.level[c]![a]! - fit.broad[c]![a]!) * near;
        const fine = from < 0 ? 0 : own[c]![mirrored]![from]! - patch[c]![mirrored]![from]! - streak[c]![from]!;
        const soft = open ? Math.max(-SOFT_MAX, Math.min(SOFT_MAX, patch[c]![mirrored]![a]!)) * near : 0;
        raster.rgba[p + c] = Math.max(0, Math.min(255, Math.floor(level + drift + Math.max(-most, Math.min(most, fine)) + soft + round)));
      }
      raster.rgba[p + 3] = 255;
    }
  }
}

/**
 * The strongest change of color across each join, over 16 pixels along it and 3 on either side, in sRGB steps. Everything
 * in the photo counts here, also what the fit left out: a soft smear or shadow that ends at the old edge shows as cut off.
 */
export function joinSteps(raster: Raster, window: Window): Record<Side, number> {
  const along = 16, deep = 3, steps = { left: 0, right: 0, top: 0, bottom: 0 };
  for (const side of SIDES) {
    const { length, index, gap } = sideView(raster, window, side);
    if (gap < deep) continue;
    for (const c of CHANNELS) {
      const sums = running(Float64Array.from({ length }, (_, a) => {
        let apart = 0;
        for (let d = 0; d < deep; d++) apart += raster.rgba[index(a, d) + c]! - raster.rgba[index(a, -1 - d) + c]!;
        return apart / deep;
      }));
      for (let a = along; a <= length; a++) steps[side] = Math.max(steps[side], Math.abs(sums[a]! - sums[a - along]!) / along);
    }
  }
  return steps;
}
