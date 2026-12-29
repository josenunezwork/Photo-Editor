/**
 * Unified panorama projection math (planar, Panini with optional vertical squeeze and vertical Panini,
 * and cylindrical) plus automatic content-aware projection selection that chains straight 3D edges across
 * overlapping photos by great-circle coplanarity and chooses the projection with minimal bow under a 1/3
 * full-frame (2D corner) stretch cap.
 */

import type { GrayFloatImage } from './panoramaFeatures';
import {
  undistortCentered,
  type CameraModel,
  type PanoramaProjection,
  type SolvedPanoramaGeometry,
} from './panoramaGeometry';

export interface PanoramaProjectionParams {
  /** Horizontal Panini parameter: 0 = planar, > 0 = Panini, Infinity = cylindrical. */
  readonly d: number;
  /** Top/bottom squeeze in [0..1] blending Panini S_h(theta) toward 1/cos(theta) to keep horizontal lines straight. */
  readonly sy: number;
  /** Vertical Panini parameter: 0 = rectilinear tan(phi), > 0 = vertical Panini. */
  readonly dv: number;
}

export const PLANAR_PARAMS: PanoramaProjectionParams = { d: 0, sy: 0, dv: 0 };
export const CYLINDRICAL_PARAMS: PanoramaProjectionParams = { d: Infinity, sy: 0, dv: 0 };

const MAX_END_STRETCH = 1.322; // Margin below 4/3 (+33.3%) absorbs small BA yaw/focal variance so rendered corners stay < +1/3.

export function projectionKindForParams(p: PanoramaProjectionParams): PanoramaProjection {
  if (!Number.isFinite(p.d) && p.dv <= 0) return 'cylindrical';
  return p.d === 0 && p.dv <= 0 ? 'planar' : 'panini';
}

/** Vertical scale factor `S_y(cos(theta))` for a projection. Always equals 1 at center (`cosT = 1`). */
export function paniniSyFactor(cosT: number, d: number, sy: number): number {
  if (!Number.isFinite(d)) return 1;
  const s = (d + 1) / (d + cosT);
  return sy <= 0 ? s : (1 - sy) * s + sy / Math.max(0.15, cosT);
}

/** Inverts horizontal coordinate `X` into `(sinT, cosT, invSy)` once per column for zero-trig hot warp loops. */
export function paniniColumnFromX(
  X: number,
  outF: number,
  p: PanoramaProjectionParams,
): { readonly sinT: number; readonly cosT: number; readonly invSy: number } | null {
  const u = X / outF;
  let sinT: number;
  let cosT: number;
  if (!Number.isFinite(p.d)) {
    if (Math.abs(u) > Math.PI * 0.98) return null;
    sinT = Math.sin(u);
    cosT = Math.cos(u);
  } else if (p.d === 0) {
    const inv = 1 / Math.hypot(u, 1);
    sinT = u * inv;
    cosT = inv;
  } else {
    const k = u / (p.d + 1);
    const k2 = k * k;
    const disc = 1 + k2 * (1 - p.d * p.d);
    if (disc < 0) return null;
    cosT = (-p.d * k2 + Math.sqrt(disc)) / (1 + k2);
    sinT = k * (p.d + cosT);
    if (p.d + cosT <= 0.05) return null;
  }
  return { sinT, cosT, invSy: 1 / paniniSyFactor(cosT, p.d, p.sy) };
}

/** Forward projects a leveled 3D world ray `(wx, wy, wz)` into centered panorama coordinates `(X, Y)`. */
export function projectWorldRayToPanorama(
  wx: number,
  wy: number,
  wz: number,
  projection: PanoramaProjection,
  outF: number,
  params?: PanoramaProjectionParams,
): { readonly X: number; readonly Y: number } | null {
  const p = params ?? (projection === 'planar' ? PLANAR_PARAMS : CYLINDRICAL_PARAMS);
  if (p.d === 0 && p.dv === 0) {
    if (wz <= 0.1) return null;
    return { X: (wx / wz) * outF, Y: (wy / wz) * outF };
  }
  const h = Math.hypot(wx, wz);
  if (h < 1e-6) return null;
  const cosT = wz / h;
  const sinT = wx / h;
  let x: number;
  if (!Number.isFinite(p.d)) {
    x = Math.atan2(wx, wz);
  } else {
    const den = p.d + cosT;
    if (den <= 0.05) return null;
    x = ((p.d + 1) * sinT) / den;
  }
  const sy = paniniSyFactor(cosT, p.d, p.sy);
  let v: number;
  if (p.dv <= 0) {
    v = wy / h;
  } else {
    const denV = p.dv * Math.hypot(h, wy) + h;
    if (denV <= 1e-6) return null;
    v = ((p.dv + 1) * wy) / denV;
  }
  return { X: x * outF, Y: sy * v * outF };
}

/** Unprojects centered panorama coordinates `(X, Y)` into a leveled 3D world ray `(wx, wy, wz)`. */
export function unprojectPanoramaToWorldRay(
  X: number,
  Y: number,
  projection: PanoramaProjection,
  outF: number,
  params?: PanoramaProjectionParams,
): readonly [number, number, number] | null {
  const p = params ?? (projection === 'planar' ? PLANAR_PARAMS : CYLINDRICAL_PARAMS);
  if (p.d === 0 && p.dv === 0) return [X / outF, Y / outF, 1];
  const col = paniniColumnFromX(X, outF, p);
  if (!col) return null;
  const tv = (Y / outF) * col.invSy;
  if (p.dv <= 0) return [col.sinT, tv, col.cosT];
  const kv = tv / (p.dv + 1);
  const kv2 = kv * kv;
  const discV = 1 + kv2 * (1 - p.dv * p.dv);
  if (discV < 0) return null;
  const cosP = (-p.dv * kv2 + Math.sqrt(discV)) / (1 + kv2);
  if (cosP <= 1e-4) return null;
  return [cosP * col.sinT, kv * (p.dv + cosP), cosP * col.cosT];
}

// ── Angular Span & Full-Frame 2D Corner Stretch ──────────────────────────────

function measureCameraAngularSpan(cameras: readonly CameraModel[]) {
  let minTheta = Infinity;
  let maxTheta = -Infinity;
  let minPhi = Infinity;
  let maxPhi = -Infinity;
  let minPitch = Infinity;
  let maxPitch = -Infinity;
  for (const cam of cameras) {
    const R = cam.R;
    const pitch = Math.atan2(R[5], Math.hypot(R[2], R[8]));
    if (pitch < minPitch) minPitch = pitch;
    if (pitch > maxPitch) maxPitch = pitch;
    for (const sx of [-cam.fullWidth * 0.5, 0, cam.fullWidth * 0.5]) {
      for (const sy of [-cam.fullHeight * 0.5, 0, cam.fullHeight * 0.5]) {
        const dx = sx / cam.focalFullPx;
        const dy = sy / cam.focalFullPx;
        const wx = R[0] * dx + R[1] * dy + R[2];
        const wy = R[3] * dx + R[4] * dy + R[5];
        const wz = R[6] * dx + R[7] * dy + R[8];
        const th = Math.atan2(wx, wz);
        const ph = Math.atan2(wy, Math.hypot(wx, wz));
        if (th < minTheta) minTheta = th;
        if (th > maxTheta) maxTheta = th;
        if (ph < minPhi) minPhi = ph;
        if (ph > maxPhi) maxPhi = ph;
      }
    }
  }
  return { minTheta, maxTheta, minPhi, maxPhi, pitchSpan: maxPitch - minPitch };
}

/**
 * Measures max horizontal (`dX/dtheta`) and full 2D corner vertical (`dY/dphi = S_y(cos theta) * v'(phi)`)
 * scale stretch relative to center across the cropped angular span.
 */
export function measureProjectionStretch(
  minTheta: number,
  maxTheta: number,
  minPhi: number,
  maxPhi: number,
  _isMultiRow: boolean,
  p: PanoramaProjectionParams,
): { readonly maxSX: number; readonly minSX: number; readonly maxSY: number; readonly maxSV: number; readonly maxAny: number } {
  const thM = Math.min(Math.PI * 0.49, Math.max(Math.abs(minTheta), Math.abs(maxTheta)) * 0.96);
  const phM = Math.min(Math.PI * 0.46, Math.max(Math.abs(minPhi), Math.abs(maxPhi)) * 0.94);
  const dDeriv = (cosA: number, d: number): number => {
    if (!Number.isFinite(d)) return 1;
    if (d <= 0) return cosA <= 0.1 ? Infinity : 1 / (cosA * cosA);
    const den = d + cosA;
    return den <= 0.05 ? Infinity : ((d + 1) * (d * cosA + 1)) / (den * den);
  };
  let maxSX = 1;
  let minSX = 1;
  let maxSYHoriz = 1;
  let maxSV = 1;
  for (let i = 0; i <= 12; i += 1) {
    const cT = Math.cos((thM * i) / 12);
    const sx = dDeriv(cT, p.d);
    const sy = paniniSyFactor(cT, p.d, p.sy);
    if (!Number.isFinite(sx) || !Number.isFinite(sy)) return { maxSX: Infinity, minSX: 0, maxSY: Infinity, maxSV: Infinity, maxAny: Infinity };
    if (sx > maxSX) maxSX = sx;
    if (sx < minSX) minSX = sx;
    if (sy > maxSYHoriz) maxSYHoriz = sy;
    const sv = dDeriv(Math.cos((phM * i) / 12), p.dv);
    if (!Number.isFinite(sv)) return { maxSX: Infinity, minSX: 0, maxSY: Infinity, maxSV: Infinity, maxAny: Infinity };
    if (sv > maxSV) maxSV = sv;
  }
  // Because `Y(theta, phi) = S_y(cos theta) * v(phi)` is separable across planar, Panini, and cylindrical,
  // `maxSYHoriz * maxSV` is the exact maximum vertical stretch `dY/dphi` over the entire 2D `(theta, phi)` frame.
  const maxSY = maxSYHoriz * maxSV;
  return { maxSX, minSX, maxSY, maxSV, maxAny: Math.max(maxSX, maxSY) };
}

/** Keeps an existing Panini projection across manual shot placement only while the widened frame stays stretch-safe. */
export function preservePanoramaProjectionIfSafe(
  baseGeom: SolvedPanoramaGeometry,
  nextGeom: SolvedPanoramaGeometry,
): SolvedPanoramaGeometry {
  if (baseGeom.projection !== 'panini' || !baseGeom.projectionParams) return nextGeom;
  const span = measureCameraAngularSpan(nextGeom.cameras);
  const st = measureProjectionStretch(span.minTheta, span.maxTheta, span.minPhi, span.maxPhi, false, baseGeom.projectionParams);
  if (st.maxAny > MAX_END_STRETCH || st.minSX < 0.72) return nextGeom;
  return { ...nextGeom, projection: projectionKindForParams(baseGeom.projectionParams), projectionParams: baseGeom.projectionParams };
}

// ── 3D Great-Circle Straight-Edge Chaining & Projection Selection ────────────

interface WorldEdgeChain {
  readonly cams: Set<number>;
  readonly rays: (readonly [number, number, number])[];
  nx: number;
  ny: number;
  nz: number;
  t0: number;
  t1: number;
  readonly pol: number;
}

function planeNormal(
  rA: readonly [number, number, number],
  rB: readonly [number, number, number],
): readonly [number, number, number] | null {
  let nx = rA[1] * rB[2] - rA[2] * rB[1];
  let ny = rA[2] * rB[0] - rA[0] * rB[2];
  let nz = rA[0] * rB[1] - rA[1] * rB[0];
  const len = Math.hypot(nx, ny, nz);
  if (len < 1e-6) return null;
  if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; }
  return [nx / len, ny / len, nz / len];
}

function extractCameraStraightEdges(gray: GrayFloatImage, cam: CameraModel, camIdx: number): WorldEdgeChain[] {
  const { data, width: w, height: h } = gray;
  if (w < 32 || h < 32) return [];
  const n = w * h;
  const mag = new Float32Array(n);
  const nxArr = new Float32Array(n);
  const nyArr = new Float32Array(n);

  for (let y = 2; y < h - 2; y += 1) {
    const row = y * w;
    for (let x = 2; x < w - 2; x += 1) {
      const i = row + x;
      const gx = -data[i - w - 1]! + data[i - w + 1]! - 2 * data[i - 1]! + 2 * data[i + 1]! - data[i + w - 1]! + data[i + w + 1]!;
      const gy = -data[i - w - 1]! - 2 * data[i - w]! - data[i - w + 1]! + data[i + w - 1]! + 2 * data[i + w]! + data[i + w + 1]!;
      const m2 = gx * gx + gy * gy;
      if (m2 < 0.0016) continue;
      const m = Math.sqrt(m2);
      mag[i] = m;
      nxArr[i] = gx / m;
      nyArr[i] = gy / m;
    }
  }

  const ridge = new Uint8Array(n);
  const seeds: number[] = [];
  for (let y = 4; y < h - 4; y += 1) {
    const row = y * w;
    for (let x = 4; x < w - 4; x += 1) {
      const i = row + x;
      const m = mag[i]!;
      if (m < 0.045 || Math.abs(nyArr[i]!) < 0.25) continue;
      const sx = Math.round(nxArr[i]!);
      const sy = Math.round(nyArr[i]!);
      if (m >= mag[i + sy * w + sx]! && m >= mag[i - sy * w - sx]!) {
        ridge[i] = 1;
        if (m >= 0.068) seeds.push(i);
      }
    }
  }

  seeds.sort((a, b) => mag[b]! - mag[a]!);
  const used = new Uint8Array(n);
  const ptsX = new Float32Array(700);
  const ptsY = new Float32Array(700);
  const minSpan = Math.max(15, 0.055 * Math.max(w, h));
  const scaleX = cam.fullWidth / w;
  const scaleY = cam.fullHeight / h;
  const halfDiag = 0.5 * Math.hypot(cam.fullWidth, cam.fullHeight);
  const R = cam.R;
  const out: { readonly span: number; readonly chain: WorldEdgeChain }[] = [];

  for (let sIdx = 0; sIdx < seeds.length && out.length < 56; sIdx += 1) {
    const start = seeds[sIdx]!;
    if (used[start]) continue;
    const x0 = start % w;
    const y0 = (start - x0) / w;
    const nx0 = nxArr[start]!;
    const ny0 = nyArr[start]!;
    const tx = -ny0;
    const ty = nx0;

    let count = 0;
    ptsX[count] = x0;
    ptsY[count] = y0;
    count += 1;
    used[start] = 1;

    for (const dir of [1, -1]) {
      let cx = x0;
      let cy = y0;
      let gaps = 0;
      while (count < 690) {
        const px = cx + dir * tx;
        const py = cy + dir * ty;
        let bestI = -1;
        let bestM = 0;
        let bestX = px;
        let bestY = py;
        for (const off of [0, -1, 1]) {
          const rx = Math.round(px + off * nx0);
          const ry = Math.round(py + off * ny0);
          if (rx < 4 || rx >= w - 4 || ry < 4 || ry >= h - 4) continue;
          const ni = ry * w + rx;
          if (!ridge[ni] || used[ni]) continue;
          // Signed gradient dot keeps one consistent dark-to-light polarity along the edge.
          if (nxArr[ni]! * nx0 + nyArr[ni]! * ny0 > 0.93 && mag[ni]! > bestM) {
            bestM = mag[ni]!;
            bestI = ni;
            bestX = rx;
            bestY = ry;
          }
        }
        if (bestI >= 0) {
          used[bestI] = 1;
          ptsX[count] = bestX;
          ptsY[count] = bestY;
          count += 1;
          cx = bestX;
          cy = bestY;
          gaps = 0;
        } else {
          gaps += 1;
          if (gaps > 2) break;
          cx = px;
          cy = py;
        }
      }
    }
    if (count < minSpan * 0.62) continue;

    let mx = 0;
    let my = 0;
    for (let k = 0; k < count; k += 1) { mx += ptsX[k]!; my += ptsY[k]!; }
    mx /= count;
    my /= count;
    let cxx = 0;
    let cxy = 0;
    let cyy = 0;
    for (let k = 0; k < count; k += 1) {
      const dx = ptsX[k]! - mx;
      const dy = ptsY[k]! - my;
      cxx += dx * dx;
      cxy += dx * dy;
      cyy += dy * dy;
    }
    const ang = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
    const ux = Math.cos(ang);
    const uy = Math.sin(ang);
    let tMin = Infinity;
    let tMax = -Infinity;
    let sqPerp = 0;
    let maxPerp = 0;
    for (let k = 0; k < count; k += 1) {
      const dx = ptsX[k]! - mx;
      const dy = ptsY[k]! - my;
      const t = dx * ux + dy * uy;
      const p = Math.abs(-dx * uy + dy * ux);
      if (t < tMin) tMin = t;
      if (t > tMax) tMax = t;
      sqPerp += p * p;
      if (p > maxPerp) maxPerp = p;
    }
    const span = tMax - tMin;
    if (span < minSpan || count < span * 0.60 || Math.sqrt(sqPerp / count) > 0.60 || maxPerp > 1.5) continue;

    // Fit `perp(u) = c0 + c1*u + c2*u^2` (u in [-1, 1]) so pixel staircase noise is smoothed while real image curvature
    // (such as a cylindrical-world line curving inside a pinhole camera) stays intact.
    const tMid = 0.5 * (tMin + tMax);
    const halfSpan = Math.max(1, 0.5 * span);
    let s0 = 0, s1 = 0, s2 = 0, s3 = 0, s4 = 0, r0 = 0, r1 = 0, r2 = 0;
    for (let k = 0; k < count; k += 1) {
      const dx = ptsX[k]! - mx;
      const dy = ptsY[k]! - my;
      const u = (dx * ux + dy * uy - tMid) / halfSpan;
      const p = -dx * uy + dy * ux;
      const u2 = u * u;
      s0 += 1; s1 += u; s2 += u2; s3 += u2 * u; s4 += u2 * u2;
      r0 += p; r1 += u * p; r2 += u2 * p;
    }
    const m00 = s2 * s4 - s3 * s3;
    const m01 = -(s1 * s4 - s2 * s3);
    const m02 = s1 * s3 - s2 * s2;
    const det = s0 * m00 + s1 * m01 + s2 * m02;
    let c0 = 0, c1 = 0, c2 = 0;
    if (Math.abs(det) > 1e-8) {
      const invDet = 1 / det;
      c0 = (m00 * r0 + m01 * r1 + m02 * r2) * invDet;
      c1 = (m01 * r0 + (s0 * s4 - s2 * s2) * r1 - (s0 * s3 - s1 * s2) * r2) * invDet;
      c2 = (m02 * r0 - (s0 * s3 - s1 * s2) * r1 + (s0 * s2 - s1 * s1) * r2) * invDet;
    }
    if (Math.abs(c2) > 0.58) continue;

    const rays: (readonly [number, number, number])[] = [];
    for (let bi = 0; bi < 7; bi += 1) {
      const u = -1 + (2 * bi) / 6;
      const t = tMid + u * halfSpan;
      const p = c0 + c1 * u + c2 * u * u;
      const un = undistortCentered(
        (mx + t * ux - p * uy + 0.5) * scaleX - cam.fullWidth * 0.5,
        (my + t * uy + p * ux + 0.5) * scaleY - cam.fullHeight * 0.5,
        halfDiag,
        cam.k1,
      );
      const dx = un.x / cam.focalFullPx;
      const dy = un.y / cam.focalFullPx;
      const wx = R[0] * dx + R[1] * dy + R[2];
      const wy = R[3] * dx + R[4] * dy + R[5];
      const wz = R[6] * dx + R[7] * dy + R[8];
      const inv = 1 / Math.hypot(wx, wy, wz);
      rays.push([wx * inv, wy * inv, wz * inv]);
    }
    let t0 = Math.atan2(rays[0]![0], rays[0]![2]);
    let t1 = Math.atan2(rays[rays.length - 1]![0], rays[rays.length - 1]![2]);
    if (t0 > t1) {
      rays.reverse();
      [t0, t1] = [t1, t0];
    }
    if (t1 - t0 < 0.04) continue;
    const pn = planeNormal(rays[0]!, rays[rays.length - 1]!);
    if (!pn || pn[1] < 0.22) continue;
    const ys0 = rays[0]![1] / Math.max(1e-6, Math.hypot(rays[0]![0], rays[0]![2]));
    const ys1 = rays[rays.length - 1]![1] / Math.max(1e-6, Math.hypot(rays[rays.length - 1]![0], rays[rays.length - 1]![2]));
    if (Math.max(Math.abs(ys0), Math.abs(ys1)) < 0.02) continue;
    const pol = (R[3] * nx0 + R[4] * ny0) >= 0 ? 1 : -1;
    out.push({ span, chain: { cams: new Set([camIdx]), rays, nx: pn[0], ny: pn[1], nz: pn[2], t0, t1, pol } });
  }
  out.sort((a, b) => b.span - a.span);
  return out.slice(0, 26).map((x) => x.chain);
}

/** Chains collinear 3D segments across overlapping photos via great-circle coplanarity (`n · r = 0`) and gradient polarity. */
function chainEdgesAcrossPhotos(chains: WorldEdgeChain[]): WorldEdgeChain[] {
  const sorted = [...chains].sort((a, b) => a.t0 - b.t0);
  const used = new Uint8Array(sorted.length);
  const merged: WorldEdgeChain[] = [];

  for (let i = 0; i < sorted.length; i += 1) {
    if (used[i]) continue;
    used[i] = 1;
    const s = sorted[i]!;
    const cur: WorldEdgeChain = { cams: new Set(s.cams), rays: [...s.rays], nx: s.nx, ny: s.ny, nz: s.nz, t0: s.t0, t1: s.t1, pol: s.pol };
    let grew = true;
    while (grew) {
      grew = false;
      let bestJ = -1;
      let bestErr = 0.0042;
      for (let j = 0; j < sorted.length; j += 1) {
        if (used[j]) continue;
        const cand = sorted[j]!;
        if (cand.pol !== cur.pol || cand.t1 <= cur.t1 + 0.02) continue;
        const gap = cand.t0 - cur.t1;
        if (gap > 0.22 || gap < -(cur.t1 - cur.t0) * 0.85) continue;
        if (Math.abs(cur.nx * cand.nx + cur.ny * cand.ny + cur.nz * cand.nz) < (gap > 0.06 ? 0.9992 : 0.9970)) continue;
        const pn = planeNormal(cur.rays[0]!, cand.rays[cand.rays.length - 1]!);
        if (!pn) continue;
        let maxE = 0;
        for (const r of cur.rays) maxE = Math.max(maxE, Math.abs(pn[0] * r[0] + pn[1] * r[1] + pn[2] * r[2]));
        for (const r of cand.rays) maxE = Math.max(maxE, Math.abs(pn[0] * r[0] + pn[1] * r[1] + pn[2] * r[2]));
        if (maxE < (gap > 0.06 ? 0.0019 : 0.0042) && maxE < bestErr) {
          bestErr = maxE;
          bestJ = j;
        }
      }
      if (bestJ >= 0) {
        used[bestJ] = 1;
        const add = sorted[bestJ]!;
        for (const c of add.cams) cur.cams.add(c);
        for (const r of add.rays) cur.rays.push(r);
        cur.rays.sort((a, b) => Math.atan2(a[0], a[2]) - Math.atan2(b[0], b[2]));
        cur.t0 = Math.atan2(cur.rays[0]![0], cur.rays[0]![2]);
        cur.t1 = Math.atan2(cur.rays[cur.rays.length - 1]![0], cur.rays[cur.rays.length - 1]![2]);
        const pn = planeNormal(cur.rays[0]!, cur.rays[cur.rays.length - 1]!);
        if (pn) { cur.nx = pn[0]; cur.ny = pn[1]; cur.nz = pn[2]; }
        grew = true;
      }
    }
    merged.push(cur);
  }
  return merged;
}

/**
 * Evaluates straight 3D edges chained across overlapping photos under planar, Panini, and cylindrical projections,
 * leaving cylindrical only when multi-photo great-circle evidence proves real 3D edges bow in cylindrical view
 * and a full-frame stretch-safe (`< 1/3`) candidate clearly straightens them.
 */
export function choosePanoramaProjection(
  geom: SolvedPanoramaGeometry,
  edgeGrays: readonly GrayFloatImage[],
): SolvedPanoramaGeometry {
  if (geom.projection === 'planar' || geom.cameras.length < 3) return geom;

  const { minTheta, maxTheta, minPhi, maxPhi, pitchSpan } = measureCameraAngularSpan(geom.cameras);
  const hfovDeg = ((maxTheta - minTheta) * 180) / Math.PI;
  const vfovDeg = ((maxPhi - minPhi) * 180) / Math.PI;
  const isMultiRow = pitchSpan > 0.16 && vfovDeg > 62;
  if (hfovDeg < 68 && !isMultiRow) return geom;

  const rawChains: WorldEdgeChain[] = [];
  for (let c = 0; c < geom.cameras.length; c += 1) {
    const cam = geom.cameras[c]!;
    const g = edgeGrays[cam.shotIndex];
    if (g) rawChains.push(...extractCameraStraightEdges(g, cam, c));
  }
  const merged = chainEdgesAcrossPhotos(rawChains);

  // Separate genuine 3D straight lines (tight great-circle `n · r = 0` that arch toward the horizon in cylindrical)
  // from cylindrical-world lines (straight in cylindrical `(theta, ySlope)` with larger great-circle error).
  const verified3D: WorldEdgeChain[] = [];
  let planarEv = 0;
  let cylEv = 0;
  let maxSpan = 0;
  for (const ch of merged) {
    if (ch.cams.size < 2) continue;
    const span = ch.t1 - ch.t0;
    if (span < 0.22) continue;
    const pn = planeNormal(ch.rays[0]!, ch.rays[ch.rays.length - 1]!);
    if (!pn) continue;
    let maxGC = 0;
    for (const r of ch.rays) maxGC = Math.max(maxGC, Math.abs(pn[0] * r[0] + pn[1] * r[1] + pn[2] * r[2]));
    const pts = ch.rays.map((r) => [Math.atan2(r[0], r[2]), r[1] / Math.max(1e-6, Math.hypot(r[0], r[2]))] as const);
    const [x0, y0] = pts[0]!;
    const [x1, y1] = pts[pts.length - 1]!;
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) continue;
    let maxCyl = 0;
    let signedMid = 0;
    for (const [x, y] of pts) {
      const t = ((x - x0) * dx + (y - y0) * dy) / (len * len);
      const perp = Math.abs((x - x0) * dy - (y - y0) * dx) / len;
      if (perp > maxCyl) { maxCyl = perp; signedMid = y - (y0 + t * dy); }
    }
    const arches = 0.5 * (y0 + y1) * signedMid > 0;
    if (arches && maxGC < 0.0020 && maxCyl > Math.max(0.0010, maxGC * 2.5)) {
      verified3D.push(ch);
      planarEv += span * (maxCyl - maxGC);
      if (span > maxSpan) maxSpan = span;
    } else if (maxCyl < 0.0022 && maxGC > Math.max(0.0024, maxCyl * 1.5)) {
      cylEv += span * (maxGC - maxCyl);
    }
  }
  const hasEvidence = verified3D.length >= 2 || (!isMultiRow && verified3D.length === 1 && maxSpan >= 0.45);
  if (!hasEvidence || planarEv <= cylEv * 2.0) return geom;

  const scoreCandidate = (p: PanoramaProjectionParams): number => {
    const proj = projectionKindForParams(p);
    const xL = projectWorldRayToPanorama(Math.sin(minTheta), 0, Math.cos(minTheta), proj, 1, p);
    const xR = projectWorldRayToPanorama(Math.sin(maxTheta), 0, Math.cos(maxTheta), proj, 1, p);
    if (!xL || !xR || xR.X <= xL.X + 0.05) return Infinity;
    const W = xR.X - xL.X;
    const bows: { readonly len: number; readonly bowPct: number }[] = [];
    let maxLen = 0;
    for (const ch of verified3D) {
      const pts: [number, number][] = [];
      for (const r of ch.rays) {
        const pt = projectWorldRayToPanorama(r[0], r[1], r[2], proj, 1, p);
        if (pt) pts.push([pt.X, pt.Y]);
      }
      if (pts.length < 5) continue;
      const [x0, y0] = pts[0]!;
      const [x1, y1] = pts[pts.length - 1]!;
      const dx = x1 - x0;
      const dy = y1 - y0;
      const len = Math.hypot(dx, dy);
      if (len < 0.04 * W) continue;
      let maxD = 0;
      for (const [x, y] of pts) maxD = Math.max(maxD, Math.abs((x - x0) * dy - (y - y0) * dx) / len);
      bows.push({ len, bowPct: (maxD / W) * 100 });
      if (len > maxLen) maxLen = len;
    }
    if (bows.length === 0) return Infinity;
    let wSum = 0;
    let bSum = 0;
    let maxLong = 0;
    for (const b of bows) {
      const w = b.len * b.len * b.len;
      wSum += w;
      bSum += w * b.bowPct;
      if (b.len >= maxLen * 0.65 && b.bowPct > maxLong) maxLong = b.bowPct;
    }
    return 0.45 * maxLong + 0.55 * (bSum / Math.max(1e-9, wSum));
  };

  const cylScore = scoreCandidate(CYLINDRICAL_PARAMS);
  const dList = [0, 0.5, 0.75, 1.0, 1.2, 1.5, 1.9, 2.35];
  const syList = [0, 0.08, 0.18, 0.35, 0.65, 1.0];
  const dvList = [0, 0.7, 1.0, 1.4, 2.0, 3.0];

  let bestParams: PanoramaProjectionParams | null = null;
  let bestObj = Infinity;
  let bestRaw = Infinity;
  for (const dv of dvList) {
    for (const d of dList) {
      for (const sy of d === 0 ? [0] : syList) {
        const cand: PanoramaProjectionParams = { d, sy, dv };
        const st = measureProjectionStretch(minTheta, maxTheta, minPhi, maxPhi, isMultiRow, cand);
        if (st.maxAny > MAX_END_STRETCH || st.minSX < 0.72) continue;
        const sc = scoreCandidate(cand);
        if (!Number.isFinite(sc)) continue;
        const obj = sc + 0.0002 * (st.maxAny - 1) + 0.0005 * dv;
        if (obj < bestObj) {
          bestObj = obj;
          bestRaw = sc;
          bestParams = cand;
        }
      }
    }
  }

  if (!bestParams || !(bestRaw < cylScore - 0.025 && bestRaw < cylScore * 0.80)) return geom;
  return { ...geom, projection: projectionKindForParams(bestParams), projectionParams: bestParams };
}
