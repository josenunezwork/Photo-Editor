import { linearToSrgb, srgbToLinear } from '@/lib/color/color';

import type { RestoreImage, Stain } from './restoreTypes';

/**
 * Estimates a confirmed stain's outer edge, optical absorption, and radial density in polar coordinates:
 * 1. Anti-aliased crop normalized to ~120 px radius, unwrapped in 360 directions.
 * 2. Two-turn DP closed outer edge on clipped outward drop (blue minus half red), guided by the finder's radial prior.
 * 3. Per-color radial profile via median radial steps summed outside-in; absorption at the edge; least-squares
 *    density with neutral rest; constant interior and ±15° rim strength for rings.
 * 4. Second pass with the found profile before splitting into at most two capped lift layers.
 */

const ANGLES = 360;
const TARGET_R = 120;
const R_MAX = 252;
const N_EDGE = 120;
const N_OUT = 180;
const DP_STEP = 5;
const RIM_WIN = 15;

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

function findEdgeDp(polar: Polar, rMax: number, lambda: number, prior: Float32Array | null, isRing: boolean, fit?: ProfileFit): Float32Array {
  const score = new Float32Array(ANGLES * R_MAX), film = new Float32Array(ANGLES * R_MAX);
  const proj = fit ? chromaAxis(fit.absorption) : null;
  for (let i = 0; i < film.length; i += 1) {
    if (polar.valid[i]) film[i] = proj ? -proj(polar.rgb[i * 3]!, polar.rgb[i * 3 + 1]!, polar.rgb[i * 3 + 2]!) : 0.5 * polar.rgb[i * 3]! - polar.rgb[i * 3 + 2]!;
  }
  const loK = fit ? -14 : -5, hiK = fit ? Math.min(20, Math.max(10, fit.jZero - N_EDGE + 8)) : 5, len = hiK - loK + 1;
  const tpl = Float32Array.from({ length: len }, (_, i) => (fit ? fit.dFull[clamp(N_EDGE + loK + i, 0, N_OUT)]! : loK + i < 0 ? 1 : loK + i > 0 ? -1 : 0));
  const cap = fit ? clamp(fit.peak * 1.15, 0.28, 0.65) : 0.40;
  let mT = 0, pT = 0;
  for (let i = 0; i < len; i += 1) mT += tpl[i]!;
  mT /= len;
  for (let i = 0; i < len; i += 1) { tpl[i] = tpl[i]! - mT; if (tpl[i]! > 0) pT += tpl[i]!; }
  for (let i = 0; i < len; i += 1) tpl[i] = tpl[i]! / Math.max(1e-4, pT);

  for (let a = 0; a < ANGLES; a += 1) {
    const base = a * R_MAX;
    let lastV = -1;
    for (let r = 0; r < R_MAX; r += 1) if (polar.valid[base + r]) lastV = r;
    if (lastV < 24) continue;
    for (let r = 24; r <= Math.min(rMax, lastV); r += 1) {
      let acc = 0, fMean = 0, n = 0;
      for (let i = 0; i < len; i += 1) {
        const rf = clamp(fit ? (r * (N_EDGE + loK + i)) / N_EDGE : r + loK + i, 0, lastV), r0 = Math.floor(rf);
        if (!polar.valid[base + r0]) continue;
        const t = rf - r0, v = film[base + r0]! * (1 - t) + film[base + Math.min(lastV, r0 + 1)]! * t;
        fMean += v; n += 1;
      }
      if (n < len * 0.7) continue;
      fMean /= n;
      for (let i = 0; i < len; i += 1) {
        const rf = clamp(fit ? (r * (N_EDGE + loK + i)) / N_EDGE : r + loK + i, 0, lastV), r0 = Math.floor(rf);
        const t = rf - r0, v = film[base + r0]! * (1 - t) + film[base + Math.min(lastV, r0 + 1)]! * t;
        acc += tpl[i]! * clamp(v - fMean, -cap, cap);
      }
      if (acc > 0) score[base + r] = Math.min(cap, acc);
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
  return Float32Array.from({ length: ANGLES }, (_, a) => (raw[(a + ANGLES - 1) % ANGLES]! + 2 * raw[a]! + raw[(a + 1) % ANGLES]!) / 4);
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
  if (eB < 0.05 || eG < 0.005 || eB <= eG * 1.25) return null;

  const absorption: readonly [number, number, number] = [clamp(eR / eB, 0, 0.65), clamp(eG / eB, 0.05, 0.85), 1];
  const proj = chromaAxis(absorption);
  const dFull = Float32Array.from({ length: cols }, (_, j) => Math.max(0, proj(prof[0][j]!, prof[1][j]!, prof[2][j]!)));
  let peak = 0;
  for (let j = 14; j <= 134; j += 1) if (dFull[j]! > peak) peak = dFull[j]!;
  if (peak < 0.08) return null;

  let jZero = Math.min(N_OUT - 3, jRef + 6);
  for (let j = jRef + 2; j <= N_OUT - 3; j += 1) { jZero = j; if (dFull[j]! <= Math.max(0.010, peak * 0.02)) break; }
  for (let j = jZero; j <= N_OUT; j += 1) dFull[j] = j < jZero + 4 ? dFull[j]! * (1 - (j - jZero) / 4) : 0;

  const dRimPeak = dFull[jRim]!;
  let jInner = Math.max(60, jRim - 22);
  for (let j = jRim - 4, minIn = dRimPeak; j >= Math.max(58, jRim - 34); j -= 1) if (dFull[j]! < minIn) { minIn = dFull[j]!; jInner = j; }
  const dInProf = Math.max(0, medianOf(dFull.subarray(Math.max(40, jInner - 12), jInner + 1)));
  if (!((isRingHint && dRimPeak > dInProf * 1.12) || dRimPeak > dInProf * 1.25)) {
    const cVal = medianOf(dFull.subarray(12, 20));
    for (let j = 0; j < 14; j += 1) dFull[j] = cVal + (dFull[j]! - cVal) * (j / 14);
    return { absorption, dFull, dIn: 0, jRim, rimWeight: null, jZero, peak };
  }

  const bandProj = (a: number, jA: number, jB: number): number => {
    const base = a * cols;
    let s0 = 0, s1 = 0, s2 = 0, n = 0;
    for (let j = jA; j <= jB; j += 1) if (uValid[base + j]) {
      const o = (base + j) * 3;
      s0 += uRgb[o]!; s1 += uRgb[o + 1]!; s2 += uRgb[o + 2]!; n += 1;
    }
    return n ? proj(s0 / n, s1 / n, s2 / n) : NaN;
  };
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
    for (let a = 0; a < ANGLES; a += 1) {
      let n = 0;
      for (let da = -RIM_WIN; da <= RIM_WIN; da += 1) {
        const al = (a + da + ANGLES) % ANGLES;
        if (!Number.isNaN(dO[al]!)) { buf[n] = dO[al]! - dIn; n += 1; }
        if (!Number.isNaN(dI[al]!)) { buf[n] = dI[al]!; n += 1; }
      }
      if (n >= 12) rimWeight[a] = clamp(medianOf(buf, n) / rimRef, 0.45, 1.35);
    }
  }
  return { absorption, dFull, dIn, jRim, rimWeight, jZero, peak };
}

/** Measures a confirmed stain in polar coordinates (two passes) and returns at most two trimmed density layers. */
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

  let cxC = (seed.cx - px0) / sx - 0.5, cyC = (seed.cy - py0) / sy - 0.5;
  const rStep = seed.radius / (TARGET_R * Math.max(sx, sy)), priorScale = TARGET_R / seed.radius;
  const priorOf = (dx: number, dy: number) => seed.sectorR && Float32Array.from({ length: ANGLES }, (_, a) => Math.max(24, lerpWrap(seed.sectorR!, (a * seed.sectorR!.length) / ANGLES) * priorScale - dx * COS[a]! - dy * SIN[a]!));
  let prior = priorOf(0, 0) ?? null, polar = unwrapPolar(rgb, cw, ch, cxC, cyC, rStep);
  const edge1 = findEdgeDp(polar, R_MAX - 7, 0.012, prior, seed.isRing);
  const fit1 = measureProfile(polar, edge1, seed.isRing);
  if (!fit1) return null;

  let inB = 0, mx = 0, my = 0;
  for (let a = 0; a < ANGLES; a += 1) if (polar.valid[a * R_MAX + Math.min(R_MAX - 1, Math.round(edge1[a]!))]) {
    inB += 1; mx += edge1[a]! * rStep * COS[a]!; my += edge1[a]! * rStep * SIN[a]!;
  }
  if (inB >= ANGLES * 0.96) {
    const dx = mx / inB, dy = my / inB, shift = Math.hypot(dx, dy);
    if (shift >= 1.5 && shift <= TARGET_R * 0.35 * rStep) {
      cxC += dx; cyC += dy;
      polar = unwrapPolar(rgb, cw, ch, cxC, cyC, rStep);
      prior = priorOf(dx / rStep, dy / rStep) ?? null;
    }
  }

  const edge2 = findEdgeDp(polar, R_MAX - 12, clamp(fit1.peak * 0.022, 0.008, 0.018), prior, seed.isRing, fit1);
  const fit = measureProfile(polar, edge2, seed.isRing) ?? fit1;

  const full = new Float32Array(cw * ch), uLimit = fit.jZero + 4;
  let minX = cw, maxX = -1, minY = ch, maxY = -1, peak2D = 0;
  for (let y = 0; y < ch; y += 1) {
    for (let x = 0; x < cw; x += 1) {
      const dx = x - cxC, dy = y - cyC, aF = ((Math.atan2(dy, dx) + Math.PI * 2) % (Math.PI * 2)) * (ANGLES / (Math.PI * 2));
      const e = lerpWrap(edge2, aF), uBin = e > 1 ? (Math.hypot(dx, dy) / (rStep * e)) * N_EDGE : uLimit;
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
  const count = peak2D > 0.36 ? 2 : 1, cap = peak2D / count;
  const layers = Array.from({ length: count }, (_, k) => {
    const layer = new Float32Array(columns * rows), lo = k * cap;
    for (let y = 0; y < rows; y += 1) for (let x = 0; x < columns; x += 1) layer[y * columns + x] = clamp(full[(ty0 + y) * cw + tx0 + x]! - lo, 0, cap);
    return layer;
  });

  return { x: px0 + tx0 * sx, y: py0 + ty0 * sy, width: columns * sx, height: rows * sy, columns, rows, layers, absorption: fit.absorption };
}
