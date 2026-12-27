import { linearToSrgb, srgbToLinear } from '@/lib/color/color';

import type { RestoreImage, Stain } from './restoreTypes';

/**
 * Estimates a confirmed stain's outer edge, optical absorption, and radial density in polar coordinates:
 * 1. Anti-aliased crop normalized to ~120 px radius, unwrapped in 360 directions.
 * 2. Two-turn DP closed outer edge, judged only on in-picture angles for edge-clipped stains.
 * 3. Per-color radial profile via median radial steps summed outside-in; interior absorption and ground-capped body lift.
 * 4. Post-lift residual rim measured in 24 angular pieces (±3% of radius) smoothed round the ring, capped by the ground.
 */

const ANGLES = 360, TARGET_R = 120, R_MAX = 252, N_EDGE = 120, N_OUT = 180;
const DP_STEP = 8, PASSES = 4, PIECES = 24, FOREIGN = 0.8, OVER = 1.6, HELD = 0.8, MIN_IN_PIC = 0.3;
const LIGHT = 2.2, RIM_LO = -15, RIM_STEP = 0.5, D_THETA = (Math.PI * 2) / ANGLES;

const COS = Float64Array.from({ length: ANGLES }, (_, a) => Math.cos(a * D_THETA));
const SIN = Float64Array.from({ length: ANGLES }, (_, a) => Math.sin(a * D_THETA));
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

/** What a density needs: gains for the strongest place, and for each place the share of them that fits all three channels best. */
export function liftOf(density: Float32Array, absorption: readonly [number, number, number]): Pick<Stain, 'cover' | 'gains'> {
  const most = density.reduce((a, b) => Math.max(a, b), 0), lift = (value: number): number[] => absorption.map((k) => Math.exp(LIGHT * k * value) - 1);
  const full = lift(most), all = Math.max(1e-8, full.reduce((sum, value) => sum + value * value, 0));
  return {
    gains: absorption.map((k) => Math.exp(k * most)) as [number, number, number],
    cover: Uint8Array.from(density, (value) => (value ? Math.round(255 * Math.min(1, lift(value).reduce((sum, part, c) => sum + part * full[c]!, 0) / all)) : 0)),
  };
}

/** Fills missing ring pieces from their valid neighbours and smooths circularly round the ring. */
function smoothRing(values: Float32Array, has: Uint8Array): Float32Array {
  const n = values.length, out = new Float32Array(values);
  if (!has.some(Boolean)) return out.fill(1);
  for (let i = 0; i < n; i += 1) if (!has[i]) {
    let dL = 1, dR = 1;
    while (dL < n && !has[(i - dL + n) % n]) dL += 1;
    while (dR < n && !has[(i + dR) % n]) dR += 1;
    out[i] = (values[(i - dL + n) % n]! * dR + values[(i + dR) % n]! * dL) / (dL + dR);
  }
  const tmp = new Float32Array(n);
  for (let p = 0; p < 2; p += 1) {
    for (let i = 0; i < n; i += 1) tmp[i] = (out[(i + n - 1) % n]! + 2 * out[i]! + out[(i + 1) % n]!) / 4;
    out.set(tmp);
  }
  return out;
}

/** Caps a share so `inMed + share * liftY` never exceeds `outMed + outVar` (outer ring median plus its MAD spread). */
function capByGround(inMed: number, outBuf: Float64Array, n: number, liftY: number, share: number, madBuf: Float64Array): number {
  if (n < 4 || liftY <= 0.005) return share;
  const outMed = medianOf(outBuf, n);
  for (let i = 0; i < n; i += 1) madBuf[i] = Math.abs(outBuf[i]! - outMed);
  const ceiling = outMed + Math.max(0.015, 1.4826 * medianOf(madBuf, n));
  return inMed <= ceiling && inMed + share * liftY > ceiling ? Math.min(share, Math.max(0, (ceiling - inMed) / liftY)) : share;
}

/** Two-turn circular DP returning the best state index for each of the 360 angles. */
function solveClosedDp(cell: (a: number, s: number) => number, states: number, maxStep: number, lambda: number): Int16Array {
  const turns = ANGLES * 2, prev = new Float32Array(states), curr = new Float32Array(states), back = new Int8Array(turns * states);
  for (let s = 0; s < states; s += 1) prev[s] = cell(0, s);
  for (let t = 1; t < turns; t += 1) {
    const a = t % ANGLES, bRow = t * states;
    for (let s = 0; s < states; s += 1) {
      let best = -1e9, bestDs = 0;
      for (let ds = Math.max(-maxStep, -s), hi = Math.min(maxStep, states - 1 - s); ds <= hi; ds += 1) {
        const val = prev[s + ds]! - lambda * ds * ds;
        if (val > best) { best = val; bestDs = ds; }
      }
      curr[s] = cell(a, s) + best;
      back[bRow + s] = bestDs;
    }
    prev.set(curr);
  }
  let idx = 0;
  for (let s = 1; s < states; s += 1) if (prev[s]! > prev[idx]!) idx = s;
  const path = new Int16Array(ANGLES);
  for (let t = turns - 1; t >= ANGLES; t -= 1) { path[t - ANGLES] = idx; idx += back[t * states + idx]!; }
  return path;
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
  readonly sectorR?: Float32Array;
}

export interface MeasuredPass {
  readonly density: Float32Array;
  readonly absorption: readonly [number, number, number];
}

export interface MeasuredStain {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly columns: number;
  readonly rows: number;
  readonly passes: readonly MeasuredPass[];
}

interface Polar { readonly rgb: Float32Array; readonly valid: Uint8Array }

interface ProfileFit {
  readonly absorption: readonly [number, number, number];
  readonly inAbsorption: readonly [number, number, number];
  readonly dFull: Float32Array;
  readonly dIn: number;
  readonly jRim: number;
  readonly jZero: number;
  readonly isSoftSkirt: boolean;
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
      if (fx < 0 || fy < 0 || fx > cw - 1 || fy > ch - 1 || rgb[(Math.floor(fy) * cw + Math.floor(fx)) * 3]! < 0) continue;
      const idx = base + ri;
      for (let c = 0; c < 3; c += 1) out[idx * 3 + c] = Math.log(Math.max(8, bilerp(rgb, 3, c, cw, ch, fx, fy)));
      valid[idx] = 1;
    }
  }
  return { rgb: out, valid };
}

function samplePolar(polar: Polar, a: number, r: number, out3: Float64Array): boolean {
  const r0 = Math.floor(r), base = a * R_MAX;
  if (r0 < 0 || r0 + 1 >= R_MAX || !polar.valid[base + r0] || !polar.valid[base + r0 + 1]) return false;
  const t = r - r0, o = (base + r0) * 3;
  for (let c = 0; c < 3; c += 1) out3[c] = polar.rgb[o + c]! * (1 - t) + polar.rgb[o + 3 + c]! * t;
  return true;
}

/** Average of `polar` along angle `a` for `r = r0 + d * step` over integer `d in [dA..dB]`. */
function bandAvgPolar(polar: Polar, a: number, r0: number, step: number, dA: number, dB: number, out3: Float32Array, off: number, tmp3: Float64Array): boolean {
  let s0 = 0, s1 = 0, s2 = 0, n = 0;
  for (let d = dA; d <= dB; d += 1) if (samplePolar(polar, a, r0 + d * step, tmp3)) { s0 += tmp3[0]!; s1 += tmp3[1]!; s2 += tmp3[2]!; n += 1; }
  if (n < 3) return false;
  out3[off] = s0 / n; out3[off + 1] = s1 / n; out3[off + 2] = s2 / n;
  return true;
}

interface Edge { readonly at: Float32Array; readonly held: number; readonly fits: number; readonly inPic: number }

function findEdgeDp(polar: Polar, rMax: number, lambda: number, prior: Float32Array | null, isRing: boolean, fit?: ProfileFit, tightPrior = false): Edge {
  const score = new Float32Array(ANGLES * R_MAX);
  const loK = fit ? -9 : -5, hiK = fit ? Math.min(14, Math.max(7, fit.jZero - N_EDGE + 4)) : 5, len = hiK - loK + 1;
  const tpl = Float32Array.from({ length: len }, (_, i) => (fit ? fit.dFull[clamp(N_EDGE + loK + i, 0, N_OUT)]! : Math.sign(-loK - i)));
  const cap = fit ? clamp(fit.peak * 1.15, 0.28, 0.65) : 0.40, k = fit?.absorption ?? [0, 0, 1], kk = k[0] ** 2 + k[1] ** 2 + k[2] ** 2;
  const mean = tpl.reduce((sum, v) => sum + v, 0) / len;
  let up = 0;
  for (let i = 0; i < len; i += 1) { tpl[i] = tpl[i]! - mean; up += Math.max(0, tpl[i]!); }
  for (let i = 0; i < len; i += 1) tpl[i] = tpl[i]! / Math.max(1e-4, up);
  const most = fit ? OVER * tpl.reduce((sum, v, i) => sum + v * fit.dFull[clamp(N_EDGE + loK + i, 0, N_OUT)]!, 0) : cap;
  const line = new Float32Array(len * 3), step = [0, 0, 0], mid = [0, 0, 0], lastValid = new Int16Array(ANGLES);

  for (let a = 0; a < ANGLES; a += 1) {
    const base = a * R_MAX;
    let lastV = R_MAX - 1;
    while (lastV >= 0 && !polar.valid[base + lastV]) lastV -= 1;
    lastValid[a] = lastV;
    for (let r = 24; r <= Math.min(rMax, lastV - 3); r += 1) {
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

  const rMin = 24, span = rMax - rMin + 1;
  const hiMult = tightPrior ? 1.22 : fit ? 1.80 : isRing ? 1.40 : 1.55;
  const path = solveClosedDp((a, s) => {
    const r = rMin + s;
    let v = score[a * R_MAX + r]!;
    if (prior) {
      const rp = prior[a]!, hi = Math.min(rMax, Math.ceil(rp * hiMult)), lo = isRing ? rMin : Math.max(rMin, Math.floor(rp * 0.65));
      if (r < lo || r > hi) return -1e4;
      const ex = r > rp * 1.32 ? r - rp * 1.32 : !isRing && r < rp * 0.80 ? rp * 0.80 - r : 0;
      if (ex > 0) v -= (tightPrior ? 0.12 : 0.04) * (ex / Math.max(24, rp)) ** 2;
    }
    return v;
  }, span, DP_STEP, lambda);

  const gotValid = new Float32Array(ANGLES), at = new Float32Array(ANGLES);
  let nValid = 0, sumValid = 0;
  for (let a = 0; a < ANGLES; a += 1) {
    const r = rMin + path[a]!;
    at[a] = r;
    if (lastValid[a]! >= 30 && r <= lastValid[a]! - 5) { gotValid[nValid] = score[a * R_MAX + r]!; sumValid += gotValid[nValid]!; nValid += 1; }
  }
  const inPic = nValid / ANGLES;
  if (inPic < MIN_IN_PIC) return { at, fits: 0, held: 0, inPic };
  const usual = medianOf(gotValid, nValid);
  let heldCount = 0;
  if (usual >= 0.015) for (let i = 0; i < nValid; i += 1) if (gotValid[i]! > usual * 0.4) heldCount += 1;
  return { at, fits: sumValid / nValid / most, held: heldCount / nValid, inPic };
}

function measureProfile(polar: Polar, edge: Float32Array, isRingHint: boolean): ProfileFit | null {
  const cols = N_OUT + 1, uRgb = new Float32Array(ANGLES * cols * 3), uValid = new Uint8Array(ANGLES * cols);
  const edgeInPic = new Uint8Array(ANGLES);
  let nInPic = 0;
  for (let a = 0; a < ANGLES; a += 1) {
    const e = edge[a]!, pBase = a * R_MAX, uBase = a * cols;
    if (e >= 24 && e + 5 < R_MAX && polar.valid[pBase + Math.min(R_MAX - 1, Math.round(e + 5))]) { edgeInPic[a] = 1; nInPic += 1; }
    for (let j = 0; j <= N_OUT; j += 1) {
      const r = (j / N_EDGE) * e, r0 = Math.floor(r);
      if (r0 < 0 || r0 + 1 >= R_MAX || !polar.valid[pBase + r0] || !polar.valid[pBase + r0 + 1]) continue;
      const t = r - r0, idx = (uBase + j) * 3, p0 = (pBase + r0) * 3;
      for (let c = 0; c < 3; c += 1) uRgb[idx + c] = polar.rgb[p0 + c]! * (1 - t) + polar.rgb[p0 + 3 + c]! * t;
      uValid[uBase + j] = 1;
    }
  }
  if (nInPic < ANGLES * MIN_IN_PIC) return null;

  const prof = [new Float32Array(cols), new Float32Array(cols), new Float32Array(cols)] as const, buf = new Float64Array(ANGLES);
  for (let c = 0; c < 3; c += 1) {
    for (let j = 0; j < N_OUT; j += 1) {
      let n = 0;
      for (let a = 0; a < ANGLES; a += 1) {
        if (j >= 80 && !edgeInPic[a]) continue;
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
  const bandMean = (a: number, jA: number, jB: number, c: number): number => {
    const base = a * cols;
    let s = 0, n = 0;
    for (let j = jA; j <= jB; j += 1) if (uValid[base + j]) { s += uRgb[(base + j) * 3 + c]!; n += 1; }
    return n ? s / n : NaN;
  };
  const bandProj = (a: number, jA: number, jB: number): number => {
    const r = bandMean(a, jA, jB, 0);
    return Number.isNaN(r) ? NaN : proj(r, bandMean(a, jA, jB, 1), bandMean(a, jA, jB, 2));
  };

  // Measure interior difference per angle once, filtering out scene brightness jumps (horizons, doors, dark objects).
  const jOut0 = Math.min(N_OUT - 1, jZero + 2), jOut1 = Math.min(N_OUT, jZero + 10);
  const jInLo = Math.max(24, jInner - 18), jInHi = Math.max(jInLo + 4, jInner - 2);
  const diff = new Float32Array(ANGLES * 3), hasDiff = new Uint8Array(ANGLES);
  let directRimB = 0, nRimB = 0;
  for (let a = 0; a < ANGLES; a += 1) {
    if (!edgeInPic[a]) continue;
    const po0 = bandMean(a, jOut0, jOut1, 0), po1 = bandMean(a, jOut0, jOut1, 1), po2 = bandMean(a, jOut0, jOut1, 2);
    const pi0 = bandMean(a, jInLo, jInHi, 0), pr2 = bandMean(a, Math.max(0, jRim - 1), Math.min(N_OUT, jRim + 1), 2);
    if (!Number.isNaN(po2) && !Number.isNaN(pr2)) { buf[nRimB] = po2 - pr2; nRimB += 1; }
    if (!Number.isNaN(po0) && !Number.isNaN(pi0)) {
      diff[a * 3] = po0 - pi0;
      diff[a * 3 + 1] = po1 - bandMean(a, jInLo, jInHi, 1);
      diff[a * 3 + 2] = po2 - bandMean(a, jInLo, jInHi, 2);
      hasDiff[a] = 1;
    }
  }
  if (nRimB >= 40) directRimB = medianOf(buf, nRimB);

  let rLim = 10;
  for (const lim of [0.10, 0.20, 0.42]) {
    let n = 0;
    for (let a = 0; a < ANGLES; a += 1) if (hasDiff[a] && Math.abs(diff[a * 3]!) < lim && diff[a * 3 + 2]! > -0.15 && diff[a * 3 + 2]! < 0.70) n += 1;
    if (n >= 28) { rLim = lim; break; }
  }
  const [inR, inG, inB] = [0, 1, 2].map((c) => {
    let n = 0;
    for (let a = 0; a < ANGLES; a += 1) {
      if (hasDiff[a] && (rLim >= 10 || (Math.abs(diff[a * 3]!) < rLim && diff[a * 3 + 2]! > -0.15 && diff[a * 3 + 2]! < 0.70))) {
        buf[n] = diff[a * 3 + c]!; n += 1;
      }
    }
    return n >= 25 ? medianOf(buf, n) : medianOf(prof[c]!.subarray(Math.max(16, jInner - 28), Math.max(24, jInner + 1)));
  }) as [number, number, number];

  const inAbsorption: readonly [number, number, number] =
    inB >= 0.05 && inG >= inB * 0.16 && inG <= inB * 0.78 && inR >= 0 && inR <= inB * 0.6
      ? [clamp(inR / inB, 0, 0.35), clamp(inG / inB, 0.15, 0.65), 1] : absorption;
  const inProj = chromaAxis(inAbsorption);
  let nInDir = 0;
  for (let a = 0; a < ANGLES; a += 1) {
    if (hasDiff[a] && (rLim >= 10 || (Math.abs(diff[a * 3]!) < rLim && diff[a * 3 + 2]! > -0.15 && diff[a * 3 + 2]! < 0.70))) {
      buf[nInDir] = inProj(diff[a * 3]!, diff[a * 3 + 1]!, diff[a * 3 + 2]!); nInDir += 1;
    }
  }
  const dInOnProj = Math.max(0, proj(inR, inG, inB));
  const dInProf = nInDir >= 25 ? Math.max(0, medianOf(buf, nInDir)) : Math.max(0, inProj(inR, inG, inB));

  const isSoftSkirt = dFull[Math.min(N_OUT, jRim + 5)]! > peak * 0.30;
  const innerProfMed = medianOf(dFull.subarray(Math.max(30, jInner - 14), Math.max(34, jInner + 1)));
  const hasDarkRim = dRimPeak > dInOnProj * (isRingHint ? 1.10 : 1.14) || (inB >= 0.05 && directRimB > inB * 1.18);
  if (!hasDarkRim || innerProfMed > Math.max(dInOnProj * 1.55, dRimPeak * 0.92)) {
    const outside = Float64Array.from({ length: ANGLES }, (_, a) => (edgeInPic[a] ? bandProj(a, jOut0, jOut1) : NaN));
    for (let j = 0; j < jZero; j += 1) {
      let n = 0;
      for (let a = 0; a < ANGLES; a += 1) { const v = outside[a]! - bandProj(a, j, j); if (!Number.isNaN(v)) { buf[n] = v; n += 1; } }
      const direct = Math.max(0, medianOf(buf, n));
      for (let i = 0; i < n; i += 1) buf[i] = Math.abs(buf[i]! - direct);
      if (n >= Math.max(60, nInPic * 0.6)) dFull[j] = dFull[j]! + (direct - dFull[j]!) * clamp((0.12 - medianOf(buf, n)) / 0.06, 0, 1);
    }
    peak = dFull.reduce((most, v) => Math.max(most, v), 0);
    const mid = medianOf(dFull.subarray(12, 20));
    for (let j = 0; j < 14; j += 1) dFull[j] = mid + (dFull[j]! - mid) * (j / 14);
    return { absorption, inAbsorption: absorption, dFull, dIn: 0, jRim, jZero, isSoftSkirt, peak };
  }

  const dInProjClamped = Math.min(dRimPeak * 0.88, dInOnProj);
  const rimPeakInBasis = dRimPeak * (absorption[0] + absorption[1] + absorption[2]) / Math.max(1e-4, inAbsorption[0] + inAbsorption[1] + inAbsorption[2]);
  const dIn = Math.min(rimPeakInBasis * 0.88, dInProf);
  while (jInner > 52 && dFull[jInner]! > dInProjClamped + (dRimPeak - dInProjClamped) * 0.06) jInner -= 1;
  dFull.fill(dInProjClamped, 0, jInner);
  return { absorption, inAbsorption, dFull, dIn, jRim, jZero, isSoftSkirt, peak };
}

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

interface Traced { readonly edge: Float32Array; readonly fit: ProfileFit; readonly held: number; readonly fits: number; readonly inPic: number; readonly cx: number; readonly cy: number; readonly rStep: number }

function traceStain(rgb: Float32Array, cw: number, ch: number, cx: number, cy: number, rStep: number, isRing: boolean, first: Float32Array | null | undefined): Traced | null {
  let polar = unwrapPolar(rgb, cw, ch, cx, cy, rStep), edge = findEdgeDp(polar, R_MAX - 7, 0.005, first ?? null, isRing), fit = measureProfile(polar, edge.at, isRing);
  if (!fit) return null;
  for (let pass = 0; pass < PASSES; pass += 1) {
    let inside = 0, dx = 0, dy = 0, prior = edge.at;
    for (let a = 0; a < ANGLES; a += 1) if (polar.valid[a * R_MAX + Math.min(R_MAX - 1, Math.round(prior[a]!))]) {
      inside += 1; dx += prior[a]! * COS[a]!; dy += prior[a]! * SIN[a]!;
    }
    dx /= Math.max(1, inside); dy /= Math.max(1, inside);
    if (inside >= ANGLES * 0.96 && Math.hypot(dx, dy) * rStep >= 1.5) {
      cx += dx * rStep; cy += dy * rStep;
      polar = unwrapPolar(rgb, cw, ch, cx, cy, rStep);
      prior = aroundNewMiddle(prior, dx, dy);
    }
    edge = findEdgeDp(polar, R_MAX - 12, clamp(fit.peak * 0.005, 0.002, 0.006), prior, isRing, fit, pass === PASSES - 1);
    fit = measureProfile(polar, edge.at, isRing) ?? fit;
  }
  return { edge: edge.at, fit, held: edge.held, fits: edge.fits, inPic: edge.inPic, cx, cy, rStep };
}

function splitDensity(full: Float32Array, cw: number, tx0: number, ty0: number, columns: number, rows: number, peak: number, absorption: readonly [number, number, number]): MeasuredPass[] {
  const count = peak > 0.32 ? 2 : 1, cap = peak / count;
  return Array.from({ length: count }, (_, k) => {
    const density = new Float32Array(columns * rows), lo = k * cap;
    for (let y = 0; y < rows; y += 1) for (let x = 0; x < columns; x += 1) density[y * columns + x] = clamp(full[(ty0 + y) * cw + tx0 + x]! - lo, 0, cap);
    return { density, absorption };
  });
}

/** Locks a traced stain outline onto the exact 50% outer cliff (0.5-bin steps within ±7 bins). */
function refineSharpEdge(polar: Polar, edge: Float32Array, absorption: readonly [number, number, number]): Float32Array {
  const HALF = 14, STATES = HALF * 2 + 1, k = absorption, kk = k[0] ** 2 + k[1] ** 2 + k[2] ** 2;
  const scores = new Float32Array(ANGLES * STATES), tmpA = new Float64Array(3), tmpB = new Float64Array(3);
  for (let a = 0; a < ANGLES; a += 1) {
    const base = a * R_MAX, rBase = edge[a]!;
    let lastV = R_MAX - 1;
    while (lastV >= 0 && !polar.valid[base + lastV]) lastV -= 1;
    const inPic = lastV >= 30 && rBase <= lastV - 4;
    for (let s = 0; s < STATES; s += 1) {
      const anchor = -0.00015 * (s - HALF) * (s - HALF);
      if (!inPic) { scores[a * STATES + s] = anchor; continue; }
      const rf = rBase + (s - HALF) * 0.5;
      if (rf < 22 || rf + 2 >= lastV || !samplePolar(polar, a, rf + 0.5, tmpA) || !samplePolar(polar, a, rf - 0.5, tmpB)) {
        scores[a * STATES + s] = anchor - 0.5; continue;
      }
      const o0 = tmpA[0]!, o1 = tmpA[1]!, o2 = tmpA[2]!, i0 = tmpB[0]!, i1 = tmpB[1]!, i2 = tmpB[2]!;
      samplePolar(polar, a, rf + 1.25, tmpA); samplePolar(polar, a, rf - 1.25, tmpB);
      const dr = (o0 + tmpA[0]! - i0 - tmpB[0]!) * 0.5, dg = (o1 + tmpA[1]! - i1 - tmpB[1]!) * 0.5, db = (o2 + tmpA[2]! - i2 - tmpB[2]!) * 0.5;
      const film = (dr * k[0] + dg * k[1] + db * k[2]) / kk;
      scores[a * STATES + s] = clamp(film - FOREIGN * Math.hypot(dr - film * k[0], dg - film * k[1], db - film * k[2]), 0, 0.75) + anchor;
    }
  }
  const path = solveClosedDp((a, s) => scores[a * STATES + s]!, STATES, 5, 0.0015);
  return Float32Array.from({ length: ANGLES }, (_, a) => edge[a]! + (path[a]! - HALF) * 0.5);
}

/** Measures residual rim in a 0.5-bin perpendicular band, with 24-piece ±3% angular strength and per-piece ground cap. */
function measureResidualRim(polarAfter: Polar, edge: Float32Array, cosN: Float32Array, fit: ProfileFit) {
  const { isSoftSkirt } = fit, rimHi = isSoftSkirt ? Math.min(8, Math.max(2, fit.jZero - N_EDGE)) : 1;
  const rimLen = Math.round((rimHi - RIM_LO) / RIM_STEP) + 1;
  const outRef = new Float32Array(ANGLES * 3), inRef = new Float32Array(ANGLES * 3), hasRef = new Uint8Array(ANGLES), isCalm = new Uint8Array(ANGLES);
  const tmp3 = new Float64Array(3);
  let nInPic = 0, edgeSum = 0, nCalm = 0;

  for (let a = 0; a < ANGLES; a += 1) {
    const e = edge[a]!;
    if (e < 24 || e + rimHi + 9 >= R_MAX || !polarAfter.valid[a * R_MAX + Math.min(R_MAX - 1, Math.round(e + rimHi + 8))]) continue;
    nInPic += 1; edgeSum += e;
    const invCos = 1 / cosN[a]!;
    if (bandAvgPolar(polarAfter, a, e, invCos, rimHi + 1, rimHi + 8, outRef, a * 3, tmp3)
      && bandAvgPolar(polarAfter, a, e, invCos, RIM_LO - 8, RIM_LO - 1, inRef, a * 3, tmp3)) {
      hasRef[a] = 1;
      if (Math.abs((outRef[a * 3]! + outRef[a * 3 + 1]! + outRef[a * 3 + 2]!) - (inRef[a * 3]! + inRef[a * 3 + 1]! + inRef[a * 3 + 2]!)) < 0.66) { isCalm[a] = 1; nCalm += 1; }
    }
  }
  if (nInPic < ANGLES * MIN_IN_PIC) return null;
  const meanEdge = edgeSum / nInPic, useCalm = nCalm >= 30, span = rimHi + 1 - (RIM_LO - 1);
  const prof = [new Float32Array(rimLen), new Float32Array(rimLen), new Float32Array(rimLen)] as const, buf = new Float64Array(ANGLES * 3);

  for (let idx = 0; idx < rimLen; idx += 1) {
    const dist = RIM_LO + idx * RIM_STEP, t = clamp((dist - (RIM_LO - 1)) / span, 0, 1);
    let n = 0;
    for (let a = 0; a < ANGLES; a += 1) {
      if (!hasRef[a] || (useCalm && !isCalm[a]) || !samplePolar(polarAfter, a, edge[a]! + dist / cosN[a]!, tmp3)) continue;
      for (let c = 0; c < 3; c += 1) buf[c * ANGLES + n] = inRef[a * 3 + c]! * (1 - t) + outRef[a * 3 + c]! * t - tmp3[c]!;
      n += 1;
    }
    if (n >= 20) for (let c = 0; c < 3; c += 1) prof[c]![idx] = medianOf(buf.subarray(c * ANGLES, c * ANGLES + n), n);
  }

  let peakIdx = Math.round((-1 - RIM_LO) / RIM_STEP), bestB = 0;
  for (let idx = 4; idx < rimLen - 1; idx += 1) if (prof[2][idx]! > bestB) { bestB = prof[2][idx]!; peakIdx = idx; }
  if (bestB < 0.025) return null;

  const pLo = Math.max(0, peakIdx - 1), pHi = Math.min(rimLen - 1, peakIdx + 1);
  const [rR, rG, rB] = [0, 1, 2].map((c) => (prof[c]![pLo]! + prof[c]![peakIdx]! + prof[c]![pHi]!) / 3) as [number, number, number];
  const rimAbs: readonly [number, number, number] =
    rB >= 0.025 && rG >= rB * 0.15 && rG <= rB * 0.85 && rR >= -0.02 && rR <= rB * 0.72
      ? [clamp(rR / rB, 0, 0.42), clamp(rG / rB, 0.15, 0.72), 1] : fit.absorption;
  const kk = rimAbs[0] ** 2 + rimAbs[1] ** 2 + rimAbs[2] ** 2;
  const dotRim = (r: number, g: number, b: number): number => (r * rimAbs[0] + g * rimAbs[1] + b * rimAbs[2]) / kk;

  const rimD = new Float32Array(rimLen);
  for (let idx = 0; idx < rimLen; idx += 1) {
    const dist = RIM_LO + idx * RIM_STEP, fadeIn = idx < 4 ? idx / 4 : 1;
    const fadeOut = isSoftSkirt ? (idx >= rimLen - 3 ? (rimLen - 1 - idx) / 3 : 1) : clamp((0.75 - dist) / 0.5, 0, 1);
    rimD[idx] = Math.max(0, dotRim(prof[0][idx]!, prof[1][idx]!, prof[2][idx]!)) * fadeIn * fadeOut;
  }

  const halfBand = Math.max(2, Math.round((meanEdge * 0.03) / RIM_STEP));
  const bLo = Math.max(0, peakIdx - halfBand), bHi = Math.min(rimLen - 1, peakIdx + halfBand);
  let rimPeakVal = 0;
  for (let idx = bLo; idx <= bHi; idx += 1) if (rimD[idx]! > rimPeakVal) rimPeakVal = rimD[idx]!;
  if (rimPeakVal < 0.025) return null;
  const minExpected = Math.max(0.015, rimPeakVal * 0.35), perPiece = ANGLES / PIECES;
  const pieceBuf = new Float64Array(perPiece * (bHi - bLo + 1)), outLum = new Float64Array(perPiece), rimLum = new Float64Array(perPiece), madBuf = new Float64Array(perPiece);
  const rimLiftY = rimPeakVal * ((rimAbs[0] + rimAbs[1] + rimAbs[2]) / 3), peakDist = RIM_LO + peakIdx * RIM_STEP;
  const pieceShare = new Float32Array(PIECES).fill(1), hasPiece = new Uint8Array(PIECES);

  for (let p = 0; p < PIECES; p += 1) {
    let nVal = 0, nLum = 0;
    for (let k = 0; k < perPiece; k += 1) {
      const a = p * perPiece + k;
      if (!hasRef[a]) continue;
      const e = edge[a]!, invCos = 1 / cosN[a]!;
      for (let idx = bLo; idx <= bHi; idx += 1) {
        const expected = rimD[idx]!;
        if (expected < minExpected) continue;
        const dist = RIM_LO + idx * RIM_STEP;
        if (!samplePolar(polarAfter, a, e + dist * invCos, tmp3)) continue;
        const t = clamp((dist - (RIM_LO - 1)) / span, 0, 1);
        pieceBuf[nVal] = dotRim(
          inRef[a * 3]! * (1 - t) + outRef[a * 3]! * t - tmp3[0]!,
          inRef[a * 3 + 1]! * (1 - t) + outRef[a * 3 + 1]! * t - tmp3[1]!,
          inRef[a * 3 + 2]! * (1 - t) + outRef[a * 3 + 2]! * t - tmp3[2]!,
        ) / expected;
        nVal += 1;
      }
      if (samplePolar(polarAfter, a, e + peakDist * invCos, tmp3)) {
        outLum[nLum] = (outRef[a * 3]! + outRef[a * 3 + 1]! + outRef[a * 3 + 2]!) / 3;
        rimLum[nLum] = (tmp3[0]! + tmp3[1]! + tmp3[2]!) / 3;
        nLum += 1;
      }
    }
    if (nVal >= 6) {
      hasPiece[p] = 1;
      pieceShare[p] = capByGround(medianOf(rimLum, nLum), outLum, nLum, rimLiftY, clamp(medianOf(pieceBuf, nVal), 0, 2), madBuf);
    }
  }
  return { rimD, rimHi, rimAbs, pieceShare: smoothRing(pieceShare, hasPiece) };
}

/** Measures a confirmed stain in polar coordinates and returns trimmed density passes with per-pass absorption. */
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
  if (found && found.held >= 0.35 && (found.held < HELD || found.held * found.fits < 0.52 || found.inPic < 0.85)) {
    const meanR = (t: Traced) => t.edge.reduce((s, r) => s + r, 0) * t.rStep;
    const tries: readonly (readonly [number, number, number])[] = found.held < HELD || found.held * found.fits < 0.52
      ? [[0, 0, 1.5], [1, 0, 1.5], [-1, 0, 1.5], [0, 1, 1.5], [0, -1, 1.5]] : [[0, 0, 1], [0, 0, 1.5]];
    for (const [dx, dy, mult] of tries) {
      const away = 0.7 * TARGET_R * rStep0, wider = traceStain(rgb, cw, ch, cx + dx * away, cy + dy * away, rStep0 * mult, seed.isRing, null);
      if (!wider || wider.held < HELD) continue;
      if ((found.inPic < 0.85 && meanR(wider) > meanR(found) * 1.15 && wider.held * wider.fits >= 0.40)
        || wider.held * wider.fits > found.held * found.fits * 1.05) found = wider;
    }
  }
  if (!found || found.held < HELD) return null;
  const { cx: cxC, cy: cyC, rStep } = found;
  const polar = unwrapPolar(rgb, cw, ch, cxC, cyC, rStep);
  const edge = found.fit.isSoftSkirt ? found.edge : refineSharpEdge(polar, found.edge, found.fit.absorption);
  const fit = measureProfile(polar, edge, seed.isRing) ?? found.fit;
  const cosN = Float32Array.from({ length: ANGLES }, (_, a) => {
    const e = edge[a]!, de = (edge[(a + 1) % ANGLES]! - edge[(a + ANGLES - 1) % ANGLES]!) / (2 * D_THETA);
    return Math.max(0.35, e / Math.hypot(e, de));
  });

  // Cap interior lift per 24 pieces so the lifted inside never exceeds the clean outer ring plus its variation.
  const groundCap = new Float32Array(PIECES).fill(1);
  {
    const has = new Uint8Array(PIECES), perPiece = ANGLES / PIECES;
    const outBuf = new Float64Array(perPiece), inBuf = new Float64Array(perPiece), madBuf = new Float64Array(perPiece);
    const out3 = new Float32Array(3), in3 = new Float32Array(3), tmp3 = new Float64Array(3);
    const liftY = (fit.dIn > 0 ? fit.dIn : medianOf(fit.dFull.subarray(Math.max(24, fit.jRim - 28), Math.max(28, fit.jRim - 14))))
      * ((fit.inAbsorption[0] + fit.inAbsorption[1] + fit.inAbsorption[2]) / 3);
    if (liftY > 0.005) {
      for (let p = 0; p < PIECES; p += 1) {
        let n = 0;
        for (let k = 0; k < perPiece; k += 1) {
          const a = p * perPiece + k, e = edge[a]!;
          if (e >= 24 && e + 11 < R_MAX && bandAvgPolar(polar, a, e, 1, 3, 11, out3, 0, tmp3)
            && bandAvgPolar(polar, a, e, 1, -28, -16, in3, 0, tmp3)) {
            outBuf[n] = (out3[0]! + out3[1]! + out3[2]!) / 3;
            inBuf[n] = (in3[0]! + in3[1]! + in3[2]!) / 3;
            n += 1;
          }
        }
        if (n >= 4) { has[p] = 1; groundCap[p] = capByGround(medianOf(inBuf, n), outBuf, n, liftY, 1, madBuf); }
      }
      groundCap.set(smoothRing(groundCap, has));
    }
  }

  const renderMap = (evalAt: (pF: number, rCrop: number, e: number, dist: number) => number) => {
    const map = new Float32Array(cw * ch);
    let peak = 0, x0 = cw, x1 = -1, y0 = ch, y1 = -1;
    for (let y = 0; y < ch; y += 1) for (let x = 0; x < cw; x += 1) {
      const dx = x - cxC, dy = y - cyC, ang = (Math.atan2(dy, dx) + Math.PI * 2) % (Math.PI * 2);
      const aF = ang * (ANGLES / (Math.PI * 2)), e = lerpWrap(edge, aF), rCrop = Math.hypot(dx, dy) / rStep;
      const dVal = evalAt(ang * (PIECES / (Math.PI * 2)), rCrop, e, (rCrop - e) * lerpWrap(cosN, aF));
      if (dVal <= 0.004) continue;
      const v = Math.min(1.65, dVal);
      map[y * cw + x] = v;
      if (v > peak) peak = v;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    return { map, peak, x0, x1, y0, y1 };
  };

  const uLimit = fit.jZero + 4;
  const body = renderMap((pF, rCrop, e, dist) => {
    if (fit.dIn > 0) return dist >= 0.75 ? 0 : fit.dIn * clamp((0.75 - dist) / 1.5, 0, 1) * lerpWrap(groundCap, pF);
    const uBin = e > 1 ? (rCrop / e) * N_EDGE : uLimit;
    if (uBin >= uLimit) return 0;
    const j0 = Math.min(N_OUT - 1, Math.floor(uBin)), wj = uBin - j0;
    return (fit.dFull[j0]! * (1 - wj) + fit.dFull[j0 + 1]! * wj) * lerpWrap(groundCap, pF);
  });
  let { x0: minX, x1: maxX, y0: minY, y1: maxY } = body;

  const rgbAfter = new Float32Array(rgb);
  const applyOnCrop = (map: Float32Array, peak: number, abs: readonly [number, number, number]): void => {
    const [first, ...rest] = splitDensity(map, cw, 0, 0, cw, ch, peak, abs).map(({ density, absorption }) => liftOf(density, absorption));
    if (first) applyLift(rgbAfter, 3, cw, ch, 0, 0, 1, 1, { x: 0, y: 0, width: cw, height: ch, columns: cw, rows: ch, ...first, ...(rest.length ? { extra: rest } : {}) });
  };
  if (body.peak >= 0.01 && maxX >= minX) applyOnCrop(body.map, body.peak, fit.inAbsorption);

  const rimPasses: { readonly map: Float32Array; readonly peak: number; readonly abs: readonly [number, number, number] }[] = [];
  for (let round = 0; round < 2; round += 1) {
    const residual = measureResidualRim(unwrapPolar(rgbAfter, cw, ch, cxC, cyC, rStep), edge, cosN, fit);
    if (!residual) break;
    const { rimD, rimHi, rimAbs, pieceShare } = residual, rimLen = rimD.length;
    const step = renderMap((pF, _, __, dist) => {
      if (dist < RIM_LO || dist > rimHi) return 0;
      const fIdx = (dist - RIM_LO) / RIM_STEP, i0 = Math.min(rimLen - 2, Math.floor(fIdx)), wf = fIdx - i0;
      return (rimD[i0]! * (1 - wf) + rimD[i0 + 1]! * wf) * lerpWrap(pieceShare, pF);
    });
    if (step.peak < 0.025) break;
    rimPasses.push({ map: step.map, peak: step.peak, abs: rimAbs });
    if (step.x0 < minX) minX = step.x0; if (step.x1 > maxX) maxX = step.x1; if (step.y0 < minY) minY = step.y0; if (step.y1 > maxY) maxY = step.y1;
    if (round === 0) applyOnCrop(step.map, step.peak, rimAbs);
  }

  const maxPeak = rimPasses.reduce((m, p) => Math.max(m, p.peak), body.peak);
  if (maxX < minX || maxPeak < 0.09) return null;

  const tx0 = Math.max(0, minX - 2), ty0 = Math.max(0, minY - 2);
  const columns = Math.min(cw, maxX + 3) - tx0, rows = Math.min(ch, maxY + 3) - ty0;
  const passes: MeasuredPass[] = [];
  if (body.peak >= 0.01) passes.push(...splitDensity(body.map, cw, tx0, ty0, columns, rows, body.peak, fit.inAbsorption));
  for (const { map, peak, abs } of rimPasses) passes.push(...splitDensity(map, cw, tx0, ty0, columns, rows, peak, abs));
  return passes.length ? { x: px0 + tx0 * sx, y: py0 + ty0 * sy, width: columns * sx, height: rows * sy, columns, rows, passes } : null;
}
