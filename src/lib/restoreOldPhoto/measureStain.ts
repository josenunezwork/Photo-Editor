import { linearToSrgb, srgbToLinear } from '@/lib/color/color';

import type { RestoreImage, Stain } from './restoreTypes';

/**
 * Estimates a confirmed stain's outer edge, optical absorption, and radial density in polar coordinates:
 * 1. Anti-aliased crop normalized to ~120 px radius, unwrapped in 360 directions.
 * 2. Two-turn DP closed outer edge, judged only on in-picture angles for edge-clipped stains.
 * 3. Per-color radial profile via median radial steps outside-in; 24-piece ground cap on the interior.
 * 4. Post-lift residual rim in a ±3% radius band across 24 smoothed pieces (0..2×), capped by the ground.
 */

const ANGLES = 360, TARGET_R = 120, R_MAX = 252, N_EDGE = 120, N_OUT = 180;
const DP_STEP = 8, PASSES = 4, PIECES = 24, FOREIGN = 0.8, OVER = 1.6, HELD = 0.8, MIN_IN_PIC = 0.3;
const LIGHT = 2.2, D_THETA = (Math.PI * 2) / ANGLES;

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const lum3 = (a: ArrayLike<number>, o: number): number => (a[o]! + a[o + 1]! + a[o + 2]!) / 3;
const lastVOf = (polar: Polar, a: number): number => { let v = R_MAX - 1; while (v >= 0 && !polar.valid[a * R_MAX + v]) v -= 1; return v; };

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
  for (const { cover, gains } of s.extra ? [s, ...s.extra] : [s]) for (let y = 0; y < h; y += 1) {
    const v = ((py0 + (y + 0.5) * sy - s.y) / s.height) * s.rows;
    if (v < 0 || v >= s.rows) continue;
    for (let x = 0; x < w; x += 1) {
      const u = ((px0 + (x + 0.5) * sx - s.x) / s.width) * s.columns;
      if (u < 0 || u >= s.columns) continue;
      const m = bilerp(cover, 1, 0, s.columns, s.rows, clamp(u - 0.5, 0, s.columns - 1), clamp(v - 0.5, 0, s.rows - 1)) / 255;
      if (m <= 0) continue;
      for (let c = 0; c < 3; c += 1) {
        const o = (y * w + x) * stride + c, f = clamp(buf[o]! / 255, 0, 1);
        const out = 255 * linearToSrgb(srgbToLinear(f) * (1 - m) + srgbToLinear(Math.min(1, f * gains[c]!)) * m);
        buf[o] = stride === 4 ? Math.round(out) : out;
      }
    }
  }
}

/** What a density needs: gains for the strongest place, and for each place the share of them that fits all three channels best. */
export function liftOf(density: Float32Array, absorption: readonly [number, number, number]): Pick<Stain, 'cover' | 'gains'> {
  const most = density.reduce((a, b) => Math.max(a, b), 0), lift = (v: number): number[] => absorption.map((k) => Math.exp(LIGHT * k * v) - 1);
  const full = lift(most), all = Math.max(1e-8, full.reduce((s, v) => s + v * v, 0));
  return {
    gains: absorption.map((k) => Math.exp(k * most)) as [number, number, number],
    cover: Uint8Array.from(density, (v) => (v ? Math.round(255 * Math.min(1, lift(v).reduce((s, p, c) => s + p * full[c]!, 0) / all)) : 0)),
  };
}

function smoothRing(values: Float32Array, has: Uint8Array): Float32Array {
  const n = values.length, out = new Float32Array(values), tmp = new Float32Array(n);
  if (!has.includes(1)) return out.fill(1);
  for (let i = 0; i < n; i += 1) if (!has[i]) {
    let dL = 1, dR = 1;
    while (!has[(i - dL + n) % n]) dL += 1;
    while (!has[(i + dR) % n]) dR += 1;
    out[i] = (values[(i - dL + n) % n]! * dR + values[(i + dR) % n]! * dL) / (dL + dR);
  }
  for (let p = 0; p < 2; p += 1) { for (let i = 0; i < n; i += 1) tmp[i] = (out[(i + n - 1) % n]! + 2 * out[i]! + out[(i + 1) % n]!) / 4; out.set(tmp); }
  return out;
}

function capByGround(inMed: number, outBuf: Float64Array, n: number, liftY: number, share: number, madBuf: Float64Array): number {
  if (n < 4 || liftY <= 0.005) return share;
  const outMed = medianOf(outBuf, n);
  for (let i = 0; i < n; i += 1) madBuf[i] = Math.abs(outBuf[i]! - outMed);
  const ceil = outMed + clamp(1.4826 * medianOf(madBuf, n), 0.008, 0.08);
  return inMed <= ceil && inMed + share * liftY > ceil ? Math.min(share, Math.max(0, (ceil - inMed) / liftY)) : share;
}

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
      curr[s] = cell(a, s) + best; back[bRow + s] = bestDs;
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

export interface StainSeed { readonly cx: number; readonly cy: number; readonly radius: number; readonly isRing: boolean; readonly sectorR?: Float32Array }
export interface MeasuredPass { readonly density: Float32Array; readonly absorption: readonly [number, number, number] }
export interface MeasuredStain {
  readonly x: number; readonly y: number; readonly width: number; readonly height: number;
  readonly columns: number; readonly rows: number;
  readonly passes: readonly MeasuredPass[];
}

interface Polar { readonly rgb: Float32Array; readonly valid: Uint8Array }
interface ProfileFit { readonly absorption: readonly [number, number, number]; readonly dFull: Float32Array; readonly dIn: number; readonly jRim: number; readonly jZero: number; readonly isSoftSkirt: boolean; readonly peak: number }

function chromaAxis([kR, kG, kB]: readonly [number, number, number]) {
  const m = (kR + kG + kB) / 3, kr = kR - m, kg = kG - m, kb = kB - m, inv = 1 / Math.max(1e-6, kr * kr + kg * kg + kb * kb);
  return (r: number, g: number, b: number): number => { const pm = (r + g + b) / 3; return ((r - pm) * kr + (g - pm) * kg + (b - pm) * kb) * inv; };
}

function unwrapPolar(rgb: Float32Array, cw: number, ch: number, cx: number, cy: number, rStep: number): Polar {
  const total = ANGLES * R_MAX, out = new Float32Array(total * 3), valid = new Uint8Array(total);
  for (let a = 0; a < ANGLES; a += 1) {
    const ca = Math.cos(a * D_THETA) * rStep, sa = Math.sin(a * D_THETA) * rStep, base = a * R_MAX;
    for (let ri = 0; ri < R_MAX; ri += 1) {
      const fx = cx + ri * ca, fy = cy + ri * sa;
      if (fx < 0 || fy < 0 || fx > cw - 1 || fy > ch - 1 || rgb[(Math.floor(fy) * cw + Math.floor(fx)) * 3]! < 0) continue;
      for (let c = 0; c < 3; c += 1) out[(base + ri) * 3 + c] = Math.log(Math.max(8, bilerp(rgb, 3, c, cw, ch, fx, fy)));
      valid[base + ri] = 1;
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

function filmScore(dr: number, dg: number, db: number, k: readonly [number, number, number], kk: number, most: number, cap: number): number {
  const film = (dr * k[0] + dg * k[1] + db * k[2]) / kk;
  return clamp(Math.min(film, 2 * most - film) - FOREIGN * Math.hypot(dr - film * k[0], dg - film * k[1], db - film * k[2]), 0, cap);
}

function findEdgeDp(polar: Polar, rMax: number, lambda: number, prior: Float32Array | null, isRing: boolean, fit?: ProfileFit) {
  const score = new Float32Array(ANGLES * R_MAX);
  const loK = fit ? -9 : -5, hiK = fit ? Math.min(14, Math.max(7, fit.jZero - N_EDGE + 4)) : 5, len = hiK - loK + 1;
  const tpl = Float32Array.from({ length: len }, (_, i) => (fit ? fit.dFull[clamp(N_EDGE + loK + i, 0, N_OUT)]! : Math.sign(-loK - i)));
  const cap = fit ? clamp(fit.peak * 1.15, 0.28, 0.65) : 0.40, k = fit?.absorption ?? [0, 0, 1], kk = k[0] ** 2 + k[1] ** 2 + k[2] ** 2;
  const mean = tpl.reduce((s, v) => s + v, 0) / len;
  let up = 0;
  for (let i = 0; i < len; i += 1) { tpl[i] = tpl[i]! - mean; up += Math.max(0, tpl[i]!); }
  for (let i = 0; i < len; i += 1) tpl[i] = tpl[i]! / Math.max(1e-4, up);
  const most = fit ? OVER * tpl.reduce((s, v, i) => s + v * fit.dFull[clamp(N_EDGE + loK + i, 0, N_OUT)]!, 0) : cap;
  const line = new Float32Array(len * 3), step = [0, 0, 0], mid = [0, 0, 0], lastValid = new Int16Array(ANGLES);

  for (let a = 0; a < ANGLES; a += 1) {
    const base = a * R_MAX, lastV = lastVOf(polar, a);
    lastValid[a] = lastV;
    for (let r = 24; r <= Math.min(rMax, lastV - 3); r += 1) {
      let n = 0;
      mid.fill(0); step.fill(0);
      for (let i = 0; i < len; i += 1) {
        const rf = clamp(fit ? (r * (N_EDGE + loK + i)) / N_EDGE : r + loK + i, 0, lastV), r0 = Math.floor(rf), t = rf - r0;
        n += polar.valid[base + r0]!;
        for (let c = 0; c < 3; c += 1) { const v = polar.rgb[(base + r0) * 3 + c]! * (1 - t) + polar.rgb[(base + Math.min(lastV, r0 + 1)) * 3 + c]! * t; line[i * 3 + c] = v; mid[c]! += v / len; }
      }
      if (n < len * 0.7) continue;
      for (let i = 0; i < len; i += 1) {
        const dr = line[i * 3]! - mid[0]!, dg = line[i * 3 + 1]! - mid[1]!, db = line[i * 3 + 2]! - mid[2]!;
        const w = tpl[i]! * Math.min(1, cap / Math.max(1e-4, Math.abs(dr), Math.abs(dg), Math.abs(db)));
        step[0]! -= w * dr; step[1]! -= w * dg; step[2]! -= w * db;
      }
      score[base + r] = fit ? filmScore(step[0]!, step[1]!, step[2]!, k, kk, most, cap) : clamp(step[2]! - 0.5 * step[0]!, 0, cap);
    }
  }

  const hiMult = fit ? 1.80 : isRing ? 1.40 : 1.55;
  const path = solveClosedDp((a, s) => {
    const r = 24 + s;
    if (prior) {
      const rp = prior[a]!;
      if (r < (isRing ? 24 : Math.max(24, Math.floor(rp * 0.65))) || r > Math.min(rMax, Math.ceil(rp * hiMult))) return -1e4;
      const ex = r > rp * 1.32 ? r - rp * 1.32 : !isRing && r < rp * 0.80 ? rp * 0.80 - r : 0;
      return score[a * R_MAX + r]! - (ex > 0 ? 0.04 * (ex / Math.max(24, rp)) ** 2 : 0);
    }
    return score[a * R_MAX + r]!;
  }, rMax - 23, DP_STEP, lambda);

  const gotValid = new Float32Array(ANGLES), at = new Float32Array(ANGLES);
  let nValid = 0, sumValid = 0;
  for (let a = 0; a < ANGLES; a += 1) {
    const r = 24 + path[a]!; at[a] = r;
    if (lastValid[a]! >= 30 && r <= lastValid[a]! - 5) { gotValid[nValid] = score[a * R_MAX + r]!; sumValid += gotValid[nValid]!; nValid += 1; }
  }
  if (nValid < ANGLES * MIN_IN_PIC) return { at, fits: 0, held: 0 };
  const usual = medianOf(gotValid, nValid);
  let heldCount = 0;
  if (usual >= 0.015) for (let i = 0; i < nValid; i += 1) if (gotValid[i]! > usual * 0.4) heldCount += 1;
  return { at, fits: sumValid / nValid / most, held: heldCount / nValid };
}

function measureProfile(polar: Polar, edge: Float32Array, isRingHint: boolean): ProfileFit | null {
  const cols = N_OUT + 1, edgeInPic = new Uint8Array(ANGLES), t0 = new Float64Array(3), t1 = new Float64Array(3);
  let nInPic = 0;
  for (let a = 0; a < ANGLES; a += 1) {
    const e = edge[a]!;
    if (e >= 24 && e + 5 < R_MAX && polar.valid[a * R_MAX + Math.min(R_MAX - 1, Math.round(e + 5))]) { edgeInPic[a] = 1; nInPic += 1; }
  }
  if (nInPic < ANGLES * MIN_IN_PIC) return null;

  const prof = [new Float32Array(cols), new Float32Array(cols), new Float32Array(cols)] as const, buf = new Float64Array(ANGLES * 3);
  for (let j = 0; j < N_OUT; j += 1) {
    let n = 0;
    for (let a = 0; a < ANGLES; a += 1) {
      if (j >= 80 && !edgeInPic[a]) continue;
      const e = edge[a]!;
      if (samplePolar(polar, a, (j / N_EDGE) * e, t0) && samplePolar(polar, a, ((j + 1) / N_EDGE) * e, t1)) {
        for (let c = 0; c < 3; c += 1) buf[c * ANGLES + n] = t1[c]! - t0[c]!;
        n += 1;
      }
    }
    if (n >= 20) for (let c = 0; c < 3; c += 1) prof[c]![j] = medianOf(buf.subarray(c * ANGLES, c * ANGLES + n), n);
  }
  for (let c = 0; c < 3; c += 1) {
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
  const [eR, eG, eB] = prof.map((p) => (p[jRef - 1]! + p[jRef]! + p[jRef + 1]!) / 3) as [number, number, number];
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
  const dInProf = dFull[jInner]!, isSoftSkirt = dFull[Math.min(N_OUT, jRim + 5)]! > peak * 0.30;

  if (dRimPeak <= dInProf * (isRingHint ? 1.10 : 1.14) || dFull[Math.max(30, jInner - 10)]! > Math.max(dInProf * 1.55, dRimPeak * 0.92)) {
    const mid = dFull[16]!;
    for (let j = 0; j < 14; j += 1) dFull[j] = mid + (dFull[j]! - mid) * (j / 14);
    return { absorption, dFull, dIn: 0, jRim, jZero, isSoftSkirt, peak };
  }

  const dIn = Math.min(dRimPeak * 0.88, dInProf);
  while (jInner > 52 && dFull[jInner]! > dIn + (dRimPeak - dIn) * 0.06) jInner -= 1;
  dFull.fill(dIn, 0, jInner);
  return { absorption, dFull, dIn, jRim, jZero, isSoftSkirt, peak };
}

function traceStain(rgb: Float32Array, cw: number, ch: number, cx: number, cy: number, rStep: number, isRing: boolean, first: Float32Array | null | undefined) {
  let polar = unwrapPolar(rgb, cw, ch, cx, cy, rStep), edge = findEdgeDp(polar, R_MAX - 7, 0.005, first ?? null, isRing), fit = measureProfile(polar, edge.at, isRing);
  if (!fit) return null;
  for (let pass = 0; pass < PASSES; pass += 1) {
    let inside = 0, dx = 0, dy = 0, prior = edge.at;
    for (let a = 0; a < ANGLES; a += 1) if (polar.valid[a * R_MAX + Math.min(R_MAX - 1, Math.round(prior[a]!))]) { inside += 1; dx += prior[a]! * Math.cos(a * D_THETA); dy += prior[a]! * Math.sin(a * D_THETA); }
    dx /= Math.max(1, inside); dy /= Math.max(1, inside);
    if (inside >= ANGLES * 0.96 && Math.hypot(dx, dy) * rStep >= 1.5) {
      cx += dx * rStep; cy += dy * rStep;
      polar = unwrapPolar(rgb, cw, ch, cx, cy, rStep);
      prior = Float32Array.from({ length: ANGLES }, (_, a) => Math.max(24, prior[a]! - dx * Math.cos(a * D_THETA) - dy * Math.sin(a * D_THETA)));
    }
    edge = findEdgeDp(polar, R_MAX - 12, clamp(fit.peak * 0.005, 0.002, 0.006), prior, isRing, fit);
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
      for (let py = sy0; py < sy1; py += 1) for (let px = sx0; px < sx1; px += 1) { const at = (py * pw + px) * 4; sr += data[at]!; sg += data[at + 1]!; sb += data[at + 2]!; if (data[at + 3]! < 250) ok = false; n += 1; }
      const o = (y * cw + x) * 3;
      rgb[o] = ok ? sr / n : -1; rgb[o + 1] = sg / n; rgb[o + 2] = sb / n;
    }
  }
  for (const s of earlier) if (s.x + s.width > px0 && s.x < px1 && s.y + s.height > py0 && s.y < py1) applyLift(rgb, 3, cw, ch, px0, py0, sx, sy, s);

  const cx = (seed.cx - px0) / sx - 0.5, cy = (seed.cy - py0) / sy - 0.5, rStep0 = seed.radius / (TARGET_R * Math.max(sx, sy));
  const { sectorR } = seed;
  let found = traceStain(rgb, cw, ch, cx, cy, rStep0, seed.isRing, sectorR && Float32Array.from({ length: ANGLES }, (_, a) => Math.max(24, (lerpWrap(sectorR, (a * sectorR.length) / ANGLES) * TARGET_R) / seed.radius)));
  if (found && found.held >= 0.35 && (found.held < HELD || found.held * found.fits < 0.52)) {
    for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const away = 0.7 * TARGET_R * rStep0, wider = traceStain(rgb, cw, ch, cx + dx * away, cy + dy * away, rStep0 * 1.5, seed.isRing, null);
      if (wider && wider.held >= HELD && wider.held * wider.fits > found.held * found.fits * 1.05) found = wider;
    }
  }
  if (!found || found.held < HELD) return null;
  const { cx: cxC, cy: cyC, rStep } = found, polar = unwrapPolar(rgb, cw, ch, cxC, cyC, rStep);
  let edge = found.edge;
  if (!found.fit.isSoftSkirt) {
    const HALF = 20, STATES = HALF * 2 + 1, ak = found.fit.absorption, akk = ak[0] ** 2 + ak[1] ** 2 + ak[2] ** 2;
    const sc = new Float32Array(ANGLES * STATES), tA = new Float64Array(3), tB = new Float64Array(3);
    for (let a = 0; a < ANGLES; a += 1) {
      const rBase = edge[a]!, lastV = lastVOf(polar, a);
      for (let s = 0; s < STATES; s += 1) {
        const anc = -0.00005 * (s - HALF) ** 2, rf = rBase + (s - HALF) * 0.5;
        sc[a * STATES + s] = lastV < 30 || rBase > lastV - 4 ? anc
          : rf >= 22 && rf + 2 < lastV && samplePolar(polar, a, rf + 0.75, tA) && samplePolar(polar, a, rf - 0.75, tB)
            ? filmScore(tA[0]! - tB[0]!, tA[1]! - tB[1]!, tA[2]! - tB[2]!, ak, akk, 10, 0.75) + anc : anc - 0.5;
      }
    }
    const p = solveClosedDp((a, s) => sc[a * STATES + s]!, STATES, 7, 0.0008);
    edge = Float32Array.from({ length: ANGLES }, (_, a) => edge[a]! + (p[a]! - HALF) * 0.5);
  }
  const fit = measureProfile(polar, edge, seed.isRing) ?? found.fit;
  const { absorption: k, isSoftSkirt, dFull, dIn, jRim, jZero } = fit;
  const kMean = lum3(k, 0), kk = k[0] ** 2 + k[1] ** 2 + k[2] ** 2, proj = chromaAxis(k);

  // 24-piece ground cap (inside never lifts brighter than outer ring + variation) and ±3% residual rim share (0..2×).
  const outRef = new Float32Array(ANGLES * 3), in3 = new Float32Array(3), isCalm = new Uint8Array(ANGLES);
  const tmp3 = new Float64Array(3), perPiece = ANGLES / PIECES, rimHi = isSoftSkirt ? Math.min(8, Math.max(2, jZero - N_EDGE)) : 1;
  const bandAvg = (a: number, r0: number, dA: number, dB: number, dst: Float32Array, off: number) => {
    let s0 = 0, s1 = 0, s2 = 0, n = 0;
    for (let d = dA; d <= dB; d += 1) if (samplePolar(polar, a, r0 + d, tmp3)) { s0 += tmp3[0]!; s1 += tmp3[1]!; s2 += tmp3[2]!; n += 1; }
    if (n < 3) return false;
    dst[off] = s0 / n; dst[off + 1] = s1 / n; dst[off + 2] = s2 / n;
    return true;
  };
  const groundCap = new Float32Array(PIECES).fill(1), pieceShare = new Float32Array(PIECES).fill(1);
  const outBuf = new Float64Array(perPiece), inBuf = new Float64Array(perPiece), madBuf = new Float64Array(perPiece);
  const rimPeak = Math.max(0, dFull[jRim]! - dIn), halfBand = Math.max(2, Math.round((edge.reduce((s, v) => s + v, 0) / ANGLES) * 0.03));
  const rimBuf = new Float64Array(perPiece * (halfBand * 2 + 1)), hasG = new Uint8Array(PIECES), hasR = new Uint8Array(PIECES);
  const baseD = dIn || dFull[Math.max(24, jRim - 20)]!;
  let sR = 0, sG = 0, sB = 0, nCalm = 0;
  for (let p = 0; p < PIECES; p += 1) {
    let nG = 0;
    for (let m = 0; m < perPiece; m += 1) {
      const a = p * perPiece + m, e = edge[a]!;
      if (e < 24 || e + rimHi + 9 >= R_MAX || !polar.valid[a * R_MAX + Math.min(R_MAX - 1, Math.round(e + rimHi + 8))]) continue;
      if (!bandAvg(a, e, rimHi + 1, rimHi + 8, outRef, a * 3) || !bandAvg(a, e, -30, -18, in3, 0)) continue;
      const oL = lum3(outRef, a * 3), iL = lum3(in3, 0);
      if (Math.abs(oL - iL) < 0.24) {
        isCalm[a] = 1;
        const dr = outRef[a * 3]! - in3[0]!, db = outRef[a * 3 + 2]! - in3[2]!;
        if (Math.abs(dr) < 0.2 && db > 0.04 && db < 0.7) { sR += dr; sG += outRef[a * 3 + 1]! - in3[1]!; sB += db; nCalm += 1; }
      }
      outBuf[nG] = oL; inBuf[nG] = iL; nG += 1;
    }
    if (nG >= 4) { hasG[p] = 1; groundCap[p] = capByGround(medianOf(inBuf, nG), outBuf, nG, baseD * kMean, 1, madBuf); }
  }
  const inK: readonly [number, number, number] = nCalm >= 15 && sB > 0.05 * nCalm && sG >= sB * 0.16 && sG <= sB * 0.78 && sR >= 0 && sR <= sB * 0.6
    ? [clamp(sR / sB, 0, 0.35), clamp(sG / sB, 0.15, 0.65), 1] : k;
  const inMean = lum3(inK, 0);
  const dInBody = dIn > 0 ? Math.min(dFull[jRim]! * 0.88, nCalm >= 15 ? Math.max(dIn, chromaAxis(inK)(sR / nCalm, sG / nCalm, sB / nCalm)) : dIn) : 0;

  if (dIn > 0 && rimPeak >= 0.025) {
    for (let p = 0; p < PIECES; p += 1) {
      let nR = 0, nRL = 0;
      const gCap = groundCap[p]!;
      for (let m = 0; m < perPiece; m += 1) {
        const a = p * perPiece + m, e = edge[a]!;
        if (!outRef[a * 3]!) continue;
        for (let d = -halfBand; d <= Math.min(halfBand, rimHi); d += 1) {
          const exp = Math.max(0, dFull[clamp(Math.round(((e + d) / e) * N_EDGE), 0, N_OUT)]! - dIn);
          if (exp < Math.max(0.015, rimPeak * 0.3) || !samplePolar(polar, a, e + d, tmp3)) continue;
          let dot = 0;
          for (let c = 0; c < 3; c += 1) dot += (outRef[a * 3 + c]! - tmp3[c]! - dInBody * gCap * inK[c]!) * k[c]!;
          rimBuf[nR] = dot / (kk * exp); nR += 1;
        }
        if (samplePolar(polar, a, e - 1, tmp3)) { outBuf[nRL] = lum3(outRef, a * 3); inBuf[nRL] = lum3(tmp3, 0) + dInBody * gCap * inMean; nRL += 1; }
      }
      if (nR >= 6) { hasR[p] = 1; pieceShare[p] = capByGround(medianOf(inBuf, nRL), outBuf, nRL, rimPeak * kMean, clamp(medianOf(rimBuf, nR), 0, 2), madBuf); }
    }
  }
  const smoothG = smoothRing(groundCap, hasG), smoothR = smoothRing(pieceShare, hasR);
  const meanG = smoothG.reduce((s, v) => s + v, 0) / PIECES;

  const bodyMap = new Float32Array(cw * ch), rimMap = new Float32Array(cw * ch), uLimit = jZero + 4;
  let minX = cw, maxX = -1, minY = ch, maxY = -1, bodyPeak = 0, rimPeak2D = 0;
  for (let y = 0; y < ch; y += 1) for (let x = 0; x < cw; x += 1) {
    const dx = x - cxC, dy = y - cyC, ang = (Math.atan2(dy, dx) + Math.PI * 2) % (Math.PI * 2);
    const aF = ang * (ANGLES / (Math.PI * 2)), pF = ang * (PIECES / (Math.PI * 2));
    const e = lerpWrap(edge, aF), rCrop = Math.hypot(dx, dy) / rStep, dist = rCrop - e, uBin = e > 1 ? (rCrop / e) * N_EDGE : uLimit;
    if (uBin >= uLimit && (isSoftSkirt || dist > 1.5)) continue;
    const gCap = meanG + (lerpWrap(smoothG, pF) - meanG) * clamp(rCrop / Math.max(1, e * 0.65), 0, 1), rShare = lerpWrap(smoothR, pF);
    let bV = 0, rV = 0;
    if (uBin < uLimit) {
      const j0 = Math.min(N_OUT - 1, Math.floor(uBin)), wj = uBin - j0, dVal = dFull[j0]! * (1 - wj) + dFull[j0 + 1]! * wj;
      bV = (dIn > 0 ? (isSoftSkirt ? (uBin <= jRim ? dInBody : Math.min(dInBody, dVal)) : dInBody * clamp(0.5 - dist, 0, 1)) : dVal) * gCap;
      rV = dIn > 0 ? Math.max(0, dVal - dIn) * (isSoftSkirt ? 1 : clamp(0.75 - dist, 0, 1)) * rShare : 0;
    }
    if (!isSoftSkirt && dist > -2.5 && dist <= 1.5) {
      const a = Math.round(aF) % ANGLES, o = (y * cw + x) * 3;
      if (isCalm[a] && rgb[o]! >= 0) {
        const obsC = proj(outRef[a * 3]! - Math.log(Math.max(8, rgb[o]!)), outRef[a * 3 + 1]! - Math.log(Math.max(8, rgb[o + 1]!)), outRef[a * 3 + 2]! - Math.log(Math.max(8, rgb[o + 2]!)));
        const maxRim = rimPeak * rShare, g = clamp((dist + 2.5) / 1.5, 0, 1);
        if (dist > 0) { bV = 0; rV = obsC > 0.08 ? Math.min(dInBody * gCap + maxRim, obsC) * clamp((1.5 - dist) / 1.5, 0, 1) : 0; }
        else { const rem = Math.max(0, obsC - bV); rV = rV * (1 - g) + (rem > 0.05 ? Math.min(maxRim * 1.15, Math.max(rV, rem)) : Math.min(rV, rem * 1.15)) * g; }
      }
    }
    if (bV <= 0.004 && rV <= 0.004) continue;
    const idx = y * cw + x;
    if (bV > 0.004) { bodyMap[idx] = Math.min(1.65, bV); bodyPeak = Math.max(bodyPeak, bodyMap[idx]!); }
    if (rV > 0.004) { rimMap[idx] = Math.min(1.65, rV); rimPeak2D = Math.max(rimPeak2D, rimMap[idx]!); }
    if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  if (maxX < minX || Math.max(bodyPeak, rimPeak2D) < 0.09) return null;

  const tx0 = Math.max(0, minX - 2), ty0 = Math.max(0, minY - 2), columns = Math.min(cw, maxX + 3) - tx0, rows = Math.min(ch, maxY + 3) - ty0;
  const passes: MeasuredPass[] = [];
  for (const [map, pk, abs] of [[bodyMap, bodyPeak, inK], [rimMap, rimPeak2D, k]] as const) if (pk >= 0.015) {
    const count = pk > 0.32 ? 2 : 1, cap = pk / count;
    for (let i = 0; i < count; i += 1) passes.push({
      absorption: abs,
      density: Float32Array.from({ length: columns * rows }, (_, q) => clamp(map[(ty0 + Math.floor(q / columns)) * cw + tx0 + (q % columns)]! - i * cap, 0, cap)),
    });
  }
  return passes.length ? { x: px0 + tx0 * sx, y: py0 + ty0 * sy, width: columns * sx, height: rows * sy, columns, rows, passes } : null;
}
