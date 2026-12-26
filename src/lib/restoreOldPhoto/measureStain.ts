import { linearToSrgb, srgbToLinear } from '@/lib/color/color';

import type { RestoreImage, Stain } from './restoreTypes';

/**
 * Estimates a confirmed stain's outer edge, optical absorption, and radial density in polar coordinates:
 * 1. Anti-aliased crop normalized to ~120 px radius, unwrapped in 360 directions.
 * 2. Two-turn DP closed outer edge: first on the outward drop of blue minus half the red, near the finder's outline.
 * 3. Per-color radial profile via median radial steps summed outside-in; absorption at the edge; least-squares
 *    density with neutral rest; constant interior and ±15° rim strength for rings.
 * 4. Further passes with the found profile and absorption; a wider search if the outline does not hold; at most two lift layers.
 */

const ANGLES = 360;
const TARGET_R = 120;
const R_MAX = 252;
const N_EDGE = 120;
const N_OUT = 180;
const DP_STEP = 5;
const RIM_WIN = 15;
const PASSES = 4;
/** How much a step of another color than the film's own counts against an edge, and how much stronger than the film's own it may be. */
const FOREIGN = 0.8;
const OVER = 1.6;
/** An outline is a stain's only if it steps like one this far round. */
const HELD = 0.8;

const COS = Float64Array.from({ length: ANGLES }, (_, a) => Math.cos((a * Math.PI * 2) / ANGLES));
const SIN = Float64Array.from({ length: ANGLES }, (_, a) => Math.sin((a * Math.PI * 2) / ANGLES));
const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

function medianOf(values: ArrayLike<number>, count = values.length): number {
  if (count <= 0) return 0;
  const copy = new Float64Array(count);
  for (let i = 0; i < count; i += 1) copy[i] = values[i]!;
  copy.sort();
  return copy[count >> 1]!;
}

function lerpWrap(arr: Float32Array, pos: number): number {
  const n = arr.length, i0 = Math.floor(pos) % n, t = pos - Math.floor(pos);
  return arr[i0]! * (1 - t) + arr[(i0 + 1) % n]! * t;
}

function bilerp(arr: ArrayLike<number>, stride: number, c: number, w: number, h: number, fx: number, fy: number): number {
  const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1);
  const wx = fx - x0, wy = fy - y0;
  return (arr[(y0 * w + x0) * stride + c]! * (1 - wx) + arr[(y0 * w + x1) * stride + c]! * wx) * (1 - wy)
    + (arr[(y1 * w + x0) * stride + c]! * (1 - wx) + arr[(y1 * w + x1) * stride + c]! * wx) * wy;
}

function applyLift(buf: Uint8Array | Uint8ClampedArray | Float32Array, stride: number, w: number, h: number, px0: number, py0: number, sx: number, sy: number, s: Stain): void {
  for (const { cover, gains } of s.extra ? [s, ...s.extra] : [s]) {
    for (let y = 0; y < h; y += 1) {
      const v = ((py0 + (y + 0.5) * sy - s.y) / s.height) * s.rows;
      if (v < 0 || v >= s.rows) continue;
      const fy = clamp(v - 0.5, 0, s.rows - 1);
      for (let x = 0; x < w; x += 1) {
        const u = ((px0 + (x + 0.5) * sx - s.x) / s.width) * s.columns;
        if (u < 0 || u >= s.columns) continue;
        const m = bilerp(cover, 1, 0, s.columns, s.rows, clamp(u - 0.5, 0, s.columns - 1), fy) / 255;
        if (m <= 0) continue;
        const o = (y * w + x) * stride;
        for (let c = 0; c < 3; c += 1) {
          const from = clamp(buf[o + c]! / 255, 0, 1);
          const out = 255 * linearToSrgb(srgbToLinear(from) * (1 - m) + srgbToLinear(Math.min(1, from * gains[c]!)) * m);
          buf[o + c] = stride === 4 ? Math.round(out) : out;
        }
      }
    }
  }
}

/** Applies already-confirmed stains in place using the engine's linear-light blend. */
export function liftStainsInPlace(image: RestoreImage, stains: readonly Stain[]): void {
  for (const s of stains) applyLift(image.data, 4, image.width, image.height, 0, 0, 1, 1, s);
}

export interface StainSeed {
  readonly cx: number;
  readonly cy: number;
  readonly radius: number;
  readonly isRing: boolean;
  /** Optional angular outer radii (photo pixels, 0..2π) from the finder's confirmed component. */
  readonly sectorR?: Float32Array;
}

export interface MeasuredStain {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly columns: number;
  readonly rows: number;
  readonly layers: readonly Float32Array[];
  readonly absorption: readonly [number, number, number];
}

interface Polar { readonly rgb: Float32Array; readonly valid: Uint8Array }

interface ProfileFit {
  readonly absorption: readonly [number, number, number];
  readonly dFull: Float32Array;
  readonly dIn: number;
  readonly jRim: number;
  readonly rimWeight: Float32Array | null;
  readonly jZero: number;
  readonly peak: number;
}

function chromaAxis([kR, kG, kB]: readonly [number, number, number]) {
  const m = (kR + kG + kB) / 3, kr = kR - m, kg = kG - m, kb = kB - m;
  const inv = 1 / Math.max(1e-6, kr * kr + kg * kg + kb * kb);
  return (r: number, g: number, b: number): number => {
    const pm = (r + g + b) / 3;
    return ((r - pm) * kr + (g - pm) * kg + (b - pm) * kb) * inv;
  };
}

function unwrapPolar(rgb: Float32Array, cw: number, ch: number, cx: number, cy: number, rStep: number): Polar {
  const total = ANGLES * R_MAX, out = new Float32Array(total * 3), valid = new Uint8Array(total);
  for (let a = 0; a < ANGLES; a += 1) {
    const ca = COS[a]! * rStep, sa = SIN[a]! * rStep, base = a * R_MAX;
    for (let ri = 0; ri < R_MAX; ri += 1) {
      const fx = cx + ri * ca, fy = cy + ri * sa;
      if (fx < 0 || fy < 0 || fx > cw - 1 || fy > ch - 1) continue;
      if (rgb[(Math.floor(fy) * cw + Math.floor(fx)) * 3]! < 0) continue;
      const idx = base + ri;
      for (let c = 0; c < 3; c += 1) out[idx * 3 + c] = Math.log(Math.max(8, bilerp(rgb, 3, c, cw, ch, fx, fy)));
      valid[idx] = 1;
    }
  }
  return { rgb: out, valid };
}

/** `held`: share of the way round with at least 0.4 of the usual step; `fits`: mean step, as a share of what the film would give. */
interface Edge { readonly at: Float32Array; readonly held: number; readonly fits: number }

/**
 * The closed line (two turns of dynamic programming) that best steps outward by the stain's own film. Before its profile
 * is known that is a plain step of blue minus half the red; afterwards the profile itself, along its own absorption, and
 * whatever of the step such a film cannot do (another color, only darkness) counts against it: that is an edge of the scene.
 */
function findEdgeDp(polar: Polar, rMax: number, lambda: number, prior: Float32Array | null, isRing: boolean, fit?: ProfileFit): Edge {
  const score = new Float32Array(ANGLES * R_MAX);
  const loK = fit ? -14 : -5, hiK = fit ? Math.min(20, Math.max(10, fit.jZero - N_EDGE + 8)) : 5, len = hiK - loK + 1;
  const tpl = Float32Array.from({ length: len }, (_, i) => (fit ? fit.dFull[clamp(N_EDGE + loK + i, 0, N_OUT)]! : Math.sign(-loK - i)));
  const cap = fit ? clamp(fit.peak * 1.15, 0.28, 0.65) : 0.40, k = fit?.absorption ?? [0, 0, 1], kk = k[0] ** 2 + k[1] ** 2 + k[2] ** 2;
  const mean = tpl.reduce((sum, v) => sum + v, 0) / len;
  let up = 0;
  for (let i = 0; i < len; i += 1) { tpl[i] = tpl[i]! - mean; up += Math.max(0, tpl[i]!); }
  for (let i = 0; i < len; i += 1) tpl[i] = tpl[i]! / Math.max(1e-4, up);
  // A step much stronger than the film's own is an edge of the scene too.
  const most = fit ? OVER * tpl.reduce((sum, v, i) => sum + v * fit.dFull[clamp(N_EDGE + loK + i, 0, N_OUT)]!, 0) : cap;
  const line = new Float32Array(len * 3), step = [0, 0, 0], mid = [0, 0, 0];

  for (let a = 0; a < ANGLES; a += 1) {
    const base = a * R_MAX;
    let lastV = R_MAX - 1;
    while (lastV >= 24 && !polar.valid[base + lastV]) lastV -= 1;
    for (let r = 24; r <= Math.min(rMax, lastV); r += 1) {
      let n = 0;
      mid.fill(0); step.fill(0);
      for (let i = 0; i < len; i += 1) {
        const rf = clamp(fit ? (r * (N_EDGE + loK + i)) / N_EDGE : r + loK + i, 0, lastV), r0 = Math.floor(rf), t = rf - r0;
        n += polar.valid[base + r0]!;
        for (let c = 0; c < 3; c += 1) {
          const v = polar.rgb[(base + r0) * 3 + c]! * (1 - t) + polar.rgb[(base + Math.min(lastV, r0 + 1)) * 3 + c]! * t;
          line[i * 3 + c] = v; mid[c]! += v / len;
        }
      }
      if (n < len * 0.7) continue;
      for (let i = 0; i < len; i += 1) {
        const dr = line[i * 3]! - mid[0]!, dg = line[i * 3 + 1]! - mid[1]!, db = line[i * 3 + 2]! - mid[2]!;
        const w = tpl[i]! * Math.min(1, cap / Math.max(1e-4, Math.abs(dr), Math.abs(dg), Math.abs(db)));
        step[0]! -= w * dr; step[1]! -= w * dg; step[2]! -= w * db;
      }
      if (!fit) { score[base + r] = clamp(step[2]! - 0.5 * step[0]!, 0, cap); continue; }
      const film = (step[0]! * k[0] + step[1]! * k[1] + step[2]! * k[2]) / kk;
      score[base + r] = clamp(Math.min(film, 2 * most - film) - FOREIGN * Math.hypot(step[0]! - film * k[0], step[1]! - film * k[1], step[2]! - film * k[2]), 0, cap);
    }
  }

  const rMin = 24, span = rMax - rMin + 1, turns = ANGLES * 2;
  const prev = new Float32Array(span), curr = new Float32Array(span), back = new Int8Array(turns * span);
  const cell = (a: number, r: number): number => {
    let v = score[a * R_MAX + r]!;
    if (prior) {
      const rp = prior[a]!, hi = Math.min(rMax, Math.ceil(rp * (isRing ? 1.40 : 1.55))), lo = isRing ? rMin : Math.max(rMin, Math.floor(rp * 0.65));
      if (r < lo || r > hi) return -1e4;
      const ex = r > rp * 1.35 ? r - rp * 1.35 : !isRing && r < rp * 0.80 ? rp * 0.80 - r : 0;
      if (ex > 0) v -= 0.08 * (ex / Math.max(24, rp)) ** 2;
    }
    return v;
  };
  for (let i = 0; i < span; i += 1) prev[i] = cell(0, rMin + i);
  for (let t = 1; t < turns; t += 1) {
    const a = t % ANGLES, bRow = t * span;
    for (let i = 0; i < span; i += 1) {
      let best = -1e9, bestDr = 0;
      for (let dr = Math.max(-DP_STEP, -i), hi = Math.min(DP_STEP, span - 1 - i); dr <= hi; dr += 1) {
        const val = prev[i + dr]! - lambda * dr * dr;
        if (val > best) { best = val; bestDr = dr; }
      }
      curr[i] = cell(a, rMin + i) + best;
      back[bRow + i] = bestDr;
    }
    prev.set(curr);
  }
  let idx = 0;
  for (let i = 1; i < span; i += 1) if (prev[i]! > prev[idx]!) idx = i;
  const raw = new Float32Array(ANGLES);
  for (let t = turns - 1; t >= ANGLES; t -= 1) { raw[t - ANGLES] = rMin + idx; idx += back[t * span + idx]!; }
  const got = Float32Array.from(raw, (r, a) => score[a * R_MAX + r]!), usual = medianOf(got);
  return {
    at: Float32Array.from(raw, (r, a) => (raw[(a + ANGLES - 1) % ANGLES]! + 2 * r + raw[(a + 1) % ANGLES]!) / 4),
    fits: got.reduce((sum, v) => sum + v, 0) / ANGLES / most,
    held: got.reduce((sum, v) => sum + Number(v > usual * 0.4), 0) / ANGLES,
  };
}

function measureProfile(polar: Polar, edge: Float32Array, isRingHint: boolean): ProfileFit | null {
  const cols = N_OUT + 1, uRgb = new Float32Array(ANGLES * cols * 3), uValid = new Uint8Array(ANGLES * cols);
  for (let a = 0; a < ANGLES; a += 1) {
    const e = edge[a]!, pBase = a * R_MAX, uBase = a * cols;
    for (let j = 0; j <= N_OUT; j += 1) {
      const r = (j / N_EDGE) * e, r0 = Math.floor(r);
      if (r0 < 0 || r0 + 1 >= R_MAX || !polar.valid[pBase + r0] || !polar.valid[pBase + r0 + 1]) continue;
      const t = r - r0, idx = (uBase + j) * 3, p0 = (pBase + r0) * 3;
      for (let c = 0; c < 3; c += 1) uRgb[idx + c] = polar.rgb[p0 + c]! * (1 - t) + polar.rgb[p0 + 3 + c]! * t;
      uValid[uBase + j] = 1;
    }
  }

  const prof = [new Float32Array(cols), new Float32Array(cols), new Float32Array(cols)] as const, buf = new Float64Array(ANGLES);
  for (let c = 0; c < 3; c += 1) {
    for (let j = 0; j < N_OUT; j += 1) {
      let n = 0;
      for (let a = 0; a < ANGLES; a += 1) {
        const i0 = a * cols + j;
        if (uValid[i0] && uValid[i0 + 1]) { buf[n] = uRgb[(i0 + 1) * 3 + c]! - uRgb[i0 * 3 + c]!; n += 1; }
      }
      if (n >= 20) prof[c]![j] = medianOf(buf, n);
    }
    for (let j = N_OUT - 1; j >= 0; j -= 1) prof[c]![j] = prof[c]![j + 1]! + prof[c]![j]!;
    const z = medianOf(prof[c]!.subarray(156, 179));
    for (let j = 0; j <= N_OUT; j += 1) prof[c]![j] = prof[c]![j]! - z;
  }

  let jRim = 112, qRim = -1e9, jAll = 24, qAll = -1e9;
  for (let j = 16; j <= 132; j += 1) {
    const q = prof[2][j]! - 0.5 * prof[0][j]!;
    if (q > qAll) { qAll = q; jAll = j; }
    if (j >= 88 && q > qRim) { qRim = q; jRim = j; }
  }
  const jRef = qRim >= qAll * 0.45 ? jRim : jAll;
  if (Math.max(qRim, qAll) < 0.04) return null;

  const [eR, eG, eB] = [0, 1, 2].map((c) => (prof[c]![jRef - 1]! + prof[c]![jRef]! + prof[c]![jRef + 1]!) / 3) as [number, number, number];
  if (eB < 0.05 || eG < eB * 0.2 || eG > eB * 0.72 || eR > eB * 0.6) return null;

  const absorption: readonly [number, number, number] = [clamp(eR / eB, 0, 0.3), Math.min(eG / eB, 0.6), 1];
  const proj = chromaAxis(absorption);
  const dFull = Float32Array.from({ length: cols }, (_, j) => Math.max(0, proj(prof[0][j]!, prof[1][j]!, prof[2][j]!)));
  let peak = 0;
  for (let j = 14; j <= 134; j += 1) if (dFull[j]! > peak) peak = dFull[j]!;
  if (peak < 0.08) return null;

  let jZero = Math.min(N_OUT - 3, jRef + 6);
  for (let j = jRef + 2; j <= 140; j += 1) { jZero = j; if (dFull[j]! <= Math.max(0.010, peak * 0.02)) break; }
  for (let j = jZero; j <= N_OUT; j += 1) dFull[j] = j < jZero + 4 ? dFull[j]! * (1 - (j - jZero) / 4) : 0;

  const dRimPeak = dFull[jRim]!;
  let jInner = Math.max(60, jRim - 22);
  for (let j = jRim - 4, minIn = dRimPeak; j >= Math.max(58, jRim - 34); j -= 1) if (dFull[j]! < minIn) { minIn = dFull[j]!; jInner = j; }
  const dInProf = Math.max(0, medianOf(dFull.subarray(Math.max(40, jInner - 12), jInner + 1)));
  const bandProj = (a: number, jA: number, jB: number): number => {
    const base = a * cols;
    let s0 = 0, s1 = 0, s2 = 0, n = 0;
    for (let j = jA; j <= jB; j += 1) if (uValid[base + j]) {
      const o = (base + j) * 3;
      s0 += uRgb[o]!; s1 += uRgb[o + 1]!; s2 += uRgb[o + 2]!; n += 1;
    }
    return n ? proj(s0 / n, s1 / n, s2 / n) : NaN;
  };
  const cVal = medianOf(dFull.subarray(12, 20));
  // A ring is paler inside than at its rim, all the way to the middle; a drip with a dark edge is not.
  if (cVal > Math.max(dInProf * 1.3, dRimPeak * 0.8) || dRimPeak <= dInProf * (isRingHint ? 1.12 : 1.25)) {
    // Steps lose a little each time the film is uneven. Where most directions are calm, the paper right outside tells how much is gone.
    const outside = Float64Array.from({ length: ANGLES }, (_, a) => bandProj(a, Math.min(N_OUT - 1, jZero + 2), Math.min(N_OUT, jZero + 10)));
    for (let j = 0; j < jZero; j += 1) {
      let n = 0;
      for (let a = 0; a < ANGLES; a += 1) { const v = outside[a]! - bandProj(a, j, j); if (!Number.isNaN(v)) { buf[n] = v; n += 1; } }
      const direct = Math.max(0, medianOf(buf, n));
      for (let i = 0; i < n; i += 1) buf[i] = Math.abs(buf[i]! - direct);
      if (n >= ANGLES * 0.6) dFull[j] = dFull[j]! + (direct - dFull[j]!) * clamp((0.12 - medianOf(buf, n)) / 0.06, 0, 1);
    }
    peak = dFull.reduce((most, v) => Math.max(most, v), 0);
    const mid = medianOf(dFull.subarray(12, 20));
    for (let j = 0; j < 14; j += 1) dFull[j] = mid + (dFull[j]! - mid) * (j / 14);
    return { absorption, dFull, dIn: 0, jRim, rimWeight: null, jZero, peak };
  }

  const dO = new Float64Array(ANGLES), dI = new Float64Array(ANGLES);
  let nDir = 0;
  for (let a = 0; a < ANGLES; a += 1) {
    const pr = bandProj(a, Math.max(0, jRim - 1), Math.min(N_OUT, jRim + 1));
    const po = bandProj(a, Math.min(N_OUT - 1, jZero + 2), Math.min(N_OUT, jZero + 10));
    const pi = bandProj(a, Math.max(36, jInner - 10), Math.max(38, jInner - 2));
    dO[a] = po - pr; dI[a] = pi - pr;
    if (!Number.isNaN(po) && !Number.isNaN(pi)) { buf[nDir] = po - pi; nDir += 1; }
  }
  const dIn = Math.min(dRimPeak * 0.88, nDir >= 80 ? Math.max(0, medianOf(buf, nDir)) : dInProf);
  while (jInner > 52 && dFull[jInner]! > dIn + (dRimPeak - dIn) * 0.06) jInner -= 1;
  dFull.fill(dIn, 0, jInner);

  const rimRef = Math.max(0, (dFull[jRim - 1]! + dFull[jRim]! + dFull[jRim + 1]!) / 3 - dIn);
  const rimWeight = new Float32Array(ANGLES).fill(1);
  if (rimRef > 0.035) {
    const own = new Float32Array(ANGLES), sure = new Float32Array(ANGLES);
    for (let a = 0; a < ANGLES; a += 1) {
      let n = 0;
      for (let da = -RIM_WIN; da <= RIM_WIN; da += 1) {
        const al = (a + da + ANGLES) % ANGLES;
        if (!Number.isNaN(dO[al]!)) { buf[n] = dO[al]! - dIn; n += 1; }
        if (!Number.isNaN(dI[al]!)) { buf[n] = dI[al]!; n += 1; }
      }
      if (n < 12) continue;
      own[a] = medianOf(buf, n) / rimRef;
      for (let i = 0; i < n; i += 1) buf[i] = Math.abs(buf[i]! / rimRef - own[a]!);
      sure[a] = 1 / (medianOf(buf, n) ** 2 + 0.01);
    }
    // Where the scene under the rim is busy, the calm directions beside it tell its strength.
    for (let a = 0; a < ANGLES; a += 1) {
      let sum = 0.01, all = 0.01;
      for (let d = -45; d <= 45; d += 1) { const at = (a + d + ANGLES) % ANGLES, w = sure[at]! * Math.exp(-((d / 20) ** 2)); sum += w * own[at]!; all += w; }
      rimWeight[a] = clamp(sum / all, 0.4, 1.5);
    }
  }
  return { absorption, dFull, dIn, jRim, rimWeight, jZero, peak };
}

/** The same closed edge, told from a middle moved by (dx, dy). */
function aroundNewMiddle(edge: Float32Array, dx: number, dy: number): Float32Array {
  const out = new Float32Array(ANGLES);
  for (let i = 0; i < ANGLES * 4; i += 1) {
    const at = i / 4, r = lerpWrap(edge, at), t = (at * Math.PI) / 180, x = r * Math.cos(t) - dx, y = r * Math.sin(t) - dy;
    const a = Math.round((Math.atan2(y, x) * 180) / Math.PI + ANGLES) % ANGLES;
    out[a] = Math.max(out[a]!, Math.hypot(x, y));
  }
  for (let a = 1; a < ANGLES * 2; a += 1) if (!out[a % ANGLES]) out[a % ANGLES] = out[(a - 1) % ANGLES]!;
  return out;
}

interface Traced { readonly edge: Float32Array; readonly fit: ProfileFit; readonly held: number; readonly fits: number; readonly cx: number; readonly cy: number; readonly rStep: number }

/** Edge and profile by turns: each pass looks for the profile just found, round the middle just found, and may grow past the edge before it. */
function traceStain(rgb: Float32Array, cw: number, ch: number, cx: number, cy: number, rStep: number, isRing: boolean, first: Float32Array | null | undefined): Traced | null {
  let polar = unwrapPolar(rgb, cw, ch, cx, cy, rStep), edge = findEdgeDp(polar, R_MAX - 7, 0.012, first ?? null, isRing), fit = measureProfile(polar, edge.at, isRing);
  if (!fit) return null;
  for (let pass = 0; pass < PASSES; pass += 1) {
    let inside = 0, dx = 0, dy = 0, prior = edge.at;
    for (let a = 0; a < ANGLES; a += 1) if (polar.valid[a * R_MAX + Math.min(R_MAX - 1, Math.round(prior[a]!))]) {
      inside += 1; dx += prior[a]! * COS[a]!; dy += prior[a]! * SIN[a]!;
    }
    dx /= inside; dy /= inside;
    if (inside >= ANGLES * 0.96 && Math.hypot(dx, dy) * rStep >= 1.5) {
      cx += dx * rStep; cy += dy * rStep;
      polar = unwrapPolar(rgb, cw, ch, cx, cy, rStep);
      prior = aroundNewMiddle(prior, dx, dy);
    }
    edge = findEdgeDp(polar, R_MAX - 12, clamp(fit.peak * 0.055, 0.02, 0.045), prior, isRing, fit);
    fit = measureProfile(polar, edge.at, isRing) ?? fit;
  }
  return { edge: edge.at, fit, held: edge.held, fits: edge.fits, cx, cy, rStep };
}

/** Measures a confirmed stain in polar coordinates and returns at most two trimmed density layers. */
export function measureStain(photo: RestoreImage, seed: StainSeed, earlier: readonly Stain[] = []): MeasuredStain | null {
  const step = Math.max(1, seed.radius / TARGET_R), half = Math.ceil(seed.radius * 2.4);
  const px0 = Math.max(0, Math.floor(seed.cx - half)), py0 = Math.max(0, Math.floor(seed.cy - half));
  const px1 = Math.min(photo.width, Math.ceil(seed.cx + half)), py1 = Math.min(photo.height, Math.ceil(seed.cy + half));
  const cw = Math.max(24, Math.round((px1 - px0) / step)), ch = Math.max(24, Math.round((py1 - py0) / step));
  if (cw < 24 || ch < 24) return null;

  const rgb = new Float32Array(cw * ch * 3), sx = (px1 - px0) / cw, sy = (py1 - py0) / ch, { width: pw, height: ph, data } = photo;
  for (let y = 0; y < ch; y += 1) {
    const sy0 = Math.max(0, Math.floor(py0 + y * sy)), sy1 = Math.min(ph, Math.max(sy0 + 1, Math.ceil(py0 + (y + 1) * sy)));
    for (let x = 0; x < cw; x += 1) {
      const sx0 = Math.max(0, Math.floor(px0 + x * sx)), sx1 = Math.min(pw, Math.max(sx0 + 1, Math.ceil(px0 + (x + 1) * sx)));
      let sr = 0, sg = 0, sb = 0, ok = true, n = 0;
      for (let py = sy0; py < sy1; py += 1) for (let px = sx0; px < sx1; px += 1) {
        const at = (py * pw + px) * 4;
        sr += data[at]!; sg += data[at + 1]!; sb += data[at + 2]!;
        if (data[at + 3]! < 250) ok = false;
        n += 1;
      }
      const o = (y * cw + x) * 3;
      rgb[o] = ok ? sr / n : -1; rgb[o + 1] = sg / n; rgb[o + 2] = sb / n;
    }
  }
  for (const s of earlier) if (s.x + s.width > px0 && s.x < px1 && s.y + s.height > py0 && s.y < py1) applyLift(rgb, 3, cw, ch, px0, py0, sx, sy, s);

  const cx = (seed.cx - px0) / sx - 0.5, cy = (seed.cy - py0) / sy - 0.5, rStep0 = seed.radius / (TARGET_R * Math.max(sx, sy));
  const { sectorR } = seed;
  let found = traceStain(rgb, cw, ch, cx, cy, rStep0, seed.isRing, sectorR && Float32Array.from({ length: ANGLES }, (_, a) => Math.max(24, (lerpWrap(sectorR, (a * sectorR.length) / ANGLES) * TARGET_R) / seed.radius)));
  if (found && (found.held < HELD || found.held * found.fits < 0.52)) {
    // The finder saw only a part of it (a face, a dark thing underneath): look wider, from a few middles nearby.
    for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const away = 0.7 * TARGET_R * rStep0, wider = traceStain(rgb, cw, ch, cx + dx * away, cy + dy * away, rStep0 * 1.5, seed.isRing, null);
      if (wider && wider.held * wider.fits > found.held * found.fits * 1.05) found = wider;
    }
  }
  if (!found || found.held < HELD) return null;
  const { edge, fit, cx: cxC, cy: cyC, rStep } = found;

  const full = new Float32Array(cw * ch), uLimit = fit.jZero + 4;
  let minX = cw, maxX = -1, minY = ch, maxY = -1, peak2D = 0;
  for (let y = 0; y < ch; y += 1) {
    for (let x = 0; x < cw; x += 1) {
      const dx = x - cxC, dy = y - cyC, aF = ((Math.atan2(dy, dx) + Math.PI * 2) % (Math.PI * 2)) * (ANGLES / (Math.PI * 2));
      const e = lerpWrap(edge, aF), uBin = e > 1 ? (Math.hypot(dx, dy) / (rStep * e)) * N_EDGE : uLimit;
      if (uBin >= uLimit) continue;
      const j0 = Math.min(N_OUT - 1, Math.floor(uBin)), wj = uBin - j0;
      const dVal = fit.dFull[j0]! * (1 - wj) + fit.dFull[j0 + 1]! * wj;
      let total = dVal;
      if (fit.rimWeight) {
        const base = uBin <= fit.jRim ? fit.dIn : Math.min(fit.dIn, dVal);
        total = base + Math.max(0, dVal - base) * lerpWrap(fit.rimWeight, aF);
      }
      if (total <= 0.004) continue;
      total = Math.min(1.65, total);
      full[y * cw + x] = total;
      if (total > peak2D) peak2D = total;
      if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
  }
  if (maxX < minX || peak2D < 0.09) return null;

  const tx0 = Math.max(0, minX - 2), ty0 = Math.max(0, minY - 2);
  const columns = Math.min(cw, maxX + 3) - tx0, rows = Math.min(ch, maxY + 3) - ty0;
  const count = peak2D > 0.2 ? 2 : 1, cap = peak2D / count;
  const layers = Array.from({ length: count }, (_, k) => {
    const layer = new Float32Array(columns * rows), lo = k * cap;
    for (let y = 0; y < rows; y += 1) for (let x = 0; x < columns; x += 1) layer[y * columns + x] = clamp(full[(ty0 + y) * cw + tx0 + x]! - lo, 0, cap);
    return layer;
  });

  return { x: px0 + tx0 * sx, y: py0 + ty0 * sy, width: columns * sx, height: rows * sy, columns, rows, layers, absorption: fit.absorption };
}
