import { SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import type { BrandMarkBox } from '@/lib/marketplace/brandMarks';
import type { RgbaImage, Size } from '@/lib/marketplace/types';
import type { Point } from '@/model/types';

/**
 * A side-on cylinder seen in a photo (bottle, mug, can, tumbler), in image pixel coordinates
 * whose pixel centres sit at `x + 0.5`. A surface point at angle `θ` (0 faces the camera) and
 * axial height `h` projects to `origin + R·sin(θ)·normal + h·axis`, with `normal = (axisY, -axisX)`.
 * The view is modelled as orthographic: rim ellipses are measured as evidence, not used to bend
 * the wrap, because the silhouette alone cannot tell a camera above the rim from one below it.
 */
export interface CylinderSurface {
  readonly originX: number;
  readonly originY: number;
  /** Unit vector along the axis, pointing down the image. */
  readonly axisX: number;
  readonly axisY: number;
  /** Projected half-width in pixels. */
  readonly radius: number;
  /** Axial extent (pixels from the origin) over which both silhouette edges are straight and parallel. */
  readonly spanStart: number;
  readonly spanEnd: number;
  readonly evidence: 'rim' | 'shading';
}

/** Where the artwork's unit square lands on the cylinder: `u` spans angle, `v` spans axial height. */
export interface CylinderWrap {
  readonly theta0: number;
  readonly theta1: number;
  readonly h0: number;
  readonly h1: number;
}

/** Widest half-angle a placed graphic may wrap; past it foreshortening crushes the artwork. */
export const CYLINDER_MAX_WRAP_THETA = 1.15;

export function cylinderPoint(cylinder: CylinderSurface, theta: number, h: number): Point {
  const s = cylinder.radius * Math.sin(theta);
  return {
    x: cylinder.originX + s * cylinder.axisY + h * cylinder.axisX,
    y: cylinder.originY - s * cylinder.axisX + h * cylinder.axisY,
  };
}

export function cylinderWrapPoint(cylinder: CylinderSurface, wrap: CylinderWrap, u: number, v: number): Point {
  return cylinderPoint(cylinder, wrap.theta0 + (wrap.theta1 - wrap.theta0) * u, wrap.h0 + (wrap.h1 - wrap.h0) * v);
}

/**
 * Inverse wrap: writes the artwork coordinate of image point (`px`, `py`) to `out[0]` (u) and
 * `out[1]` (v). Returns false off the visible face of the cylinder.
 */
export function cylinderWrapUv(cylinder: CylinderSurface, wrap: CylinderWrap, px: number, py: number, out: Float64Array): boolean {
  const dx = px - cylinder.originX, dy = py - cylinder.originY;
  const s = dx * cylinder.axisY - dy * cylinder.axisX;
  const h = dx * cylinder.axisX + dy * cylinder.axisY;
  const ratio = s / cylinder.radius;
  if (!(ratio > -1 && ratio < 1)) return false;
  out[0] = (Math.asin(ratio) - wrap.theta0) / (wrap.theta1 - wrap.theta0);
  out[1] = (h - wrap.h0) / (wrap.h1 - wrap.h0);
  return true;
}

/** Image-space bounds of a wrapped artwork, sampled along its four curved edges. */
export function cylinderWrapBounds(cylinder: CylinderSurface, wrap: CylinderWrap) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const steps = 32;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    for (const [u, v] of [[t, 0], [t, 1], [0, t], [1, t]] as const) {
      const p = cylinderWrapPoint(cylinder, wrap, u, v);
      if (p.x < x0) x0 = p.x;
      if (p.x > x1) x1 = p.x;
      if (p.y < y0) y0 = p.y;
      if (p.y > y1) y1 = p.y;
    }
  }
  return { x0, y0, x1, y1 };
}

// ── Detection ────────────────────────────────────────────────────────────────

type Line = { a: number; b: number };

function fitLine(ys: readonly number[], xs: readonly number[]): Line | null {
  const n = ys.length;
  if (n < 2) return null;
  let sy = 0, sx = 0, syy = 0, sxy = 0;
  for (let i = 0; i < n; i++) {
    sy += ys[i]!; sx += xs[i]!; syy += ys[i]! * ys[i]!; sxy += ys[i]! * xs[i]!;
  }
  const den = n * syy - sy * sy;
  if (Math.abs(den) < 1e-9) return null;
  const b = (n * sxy - sy * sx) / den;
  return { a: (sx - b * sy) / n, b };
}

const coverage = (mask: Uint8Array, i: number) => mask[i]! / 255;

/** Silhouette left and right edges per row, at sub-pixel precision from the matte's anti-aliasing. */
function rowEdges(mask: Uint8Array, width: number, box: BrandMarkBox) {
  const rows: { y: number; left: number; right: number }[] = [];
  for (let y = box.y; y < box.y + box.height; y++) {
    const row = y * width;
    let first = -1, last = -1;
    for (let x = box.x; x < box.x + box.width; x++) {
      if (mask[row + x]! >= 128) {
        if (first < 0) first = x;
        last = x;
      }
    }
    if (first < 0) continue;
    const before = first > 0 ? coverage(mask, row + first - 1) : 0;
    const after = last + 1 < width ? coverage(mask, row + last + 1) : 0;
    rows.push({
      y: y + 0.5,
      left: first - before + (1 - coverage(mask, row + first)),
      right: last + 1 - (1 - coverage(mask, row + last)) + after,
    });
  }
  return rows;
}

/** Least-squares fit of `values = c0 + c1·f1 + c2·f2`; returns coefficients and residual sum of squares. */
function fit3(values: readonly number[], f1: readonly number[], f2: readonly number[]) {
  const m = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  const r = [0, 0, 0];
  for (let i = 0; i < values.length; i++) {
    const row = [1, f1[i]!, f2[i]!];
    for (let p = 0; p < 3; p++) {
      r[p]! += row[p]! * values[i]!;
      for (let q = 0; q < 3; q++) m[p]![q]! += row[p]! * row[q]!;
    }
  }
  // Gauss-Jordan on the 3×3 normal equations.
  for (let col = 0; col < 3; col++) {
    let pivot = col;
    for (let row = col + 1; row < 3; row++) if (Math.abs(m[row]![col]!) > Math.abs(m[pivot]![col]!)) pivot = row;
    if (Math.abs(m[pivot]![col]!) < 1e-12) return null;
    [m[col], m[pivot]] = [m[pivot]!, m[col]!];
    [r[col], r[pivot]] = [r[pivot]!, r[col]!];
    for (let row = 0; row < 3; row++) {
      if (row === col) continue;
      const factor = m[row]![col]! / m[col]![col]!;
      for (let q = 0; q < 3; q++) m[row]![q]! -= factor * m[col]![q]!;
      r[row]! -= factor * r[col]!;
    }
  }
  const c = [r[0]! / m[0]![0]!, r[1]! / m[1]![1]!, r[2]! / m[2]![2]!] as const;
  let sse = 0;
  for (let i = 0; i < values.length; i++) sse += (values[i]! - c[0] - c[1] * f1[i]! - c[2] * f2[i]!) ** 2;
  return { c, sse };
}

/**
 * Fits `t = t0 + q·sqrt(1 - (s/R)²)` to the matte's end contour walked outward from one end of the
 * straight span. A real rim is an ellipse arc that meets the straight sides; a flat or rounded
 * panel end leaves a sag near zero or a poor fit.
 */
function measureRim(mask: Uint8Array, size: Size, box: BrandMarkBox, cylinder: Omit<CylinderSurface, 'evidence'>, end: 1 | -1): boolean {
  const { radius: R } = cylinder;
  const samples = Math.max(9, Math.min(41, Math.round(R)));
  const ts: number[] = [], sq: number[] = [];
  const startH = end > 0 ? cylinder.spanEnd : cylinder.spanStart;
  const reach = Math.max(4, R * 1.2);
  for (let j = 0; j < samples; j++) {
    const s = (-0.85 + 1.7 * j / (samples - 1)) * R;
    let prev = 1;
    let found: number | null = null;
    for (let step = 0; step <= reach * 4; step++) {
      const h = startH + end * (step / 4 - 2);
      const px = cylinder.originX + s * cylinder.axisY + h * cylinder.axisX;
      const py = cylinder.originY - s * cylinder.axisX + h * cylinder.axisY;
      const ix = Math.floor(px), iy = Math.floor(py);
      const inBox = ix >= box.x && ix < box.x + box.width && iy >= box.y && iy < box.y + box.height;
      const value = inBox && ix >= 0 && iy >= 0 && ix < size.width && iy < size.height ? coverage(mask, iy * size.width + ix) : 0;
      if (value < 0.5) {
        found = h - end * 0.25 * (0.5 - value) / Math.max(1e-6, prev - value);
        break;
      }
      prev = value;
    }
    if (found === null) return false;
    ts.push(found);
    sq.push(Math.sqrt(1 - (s / R) ** 2));
  }
  let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (let i = 0; i < ts.length; i++) { n++; sx += sq[i]!; sy += ts[i]!; sxx += sq[i]! ** 2; sxy += sq[i]! * ts[i]!; }
  const den = n * sxx - sx * sx;
  if (den < 1e-9) return false;
  const q = (n * sxy - sx * sy) / den;
  const t0 = (sy - q * sx) / n;
  let sse = 0;
  for (let i = 0; i < ts.length; i++) sse += (ts[i]! - t0 - q * sq[i]!) ** 2;
  const rms = Math.sqrt(sse / n);
  const sag = q * end; // outward bulge in pixels at the front
  return sag >= Math.max(1.5, 0.06 * R) && sag <= 0.9 * R && rms <= Math.max(0.6, 0.08 * sag)
    && Math.abs(t0 - startH) <= Math.max(2.5, 0.12 * R);
}

/**
 * Lambertian shading across a cylinder is `a + b·cos θ + c·sin θ` with `sin θ = s/R`: symmetric
 * roll-off toward both edges that steepens near them. A flat panel's light gradient is linear, and a
 * spotlight's falloff is closer to quadratic, so both are rejected.
 */
function measureShading(source: RgbaImage, mask: Uint8Array, box: BrandMarkBox, cylinder: Omit<CylinderSurface, 'evidence'>): boolean {
  const bins = 24;
  const values: number[][] = Array.from({ length: bins }, () => []);
  const { radius: R } = cylinder;
  for (let y = box.y; y < box.y + box.height; y++) for (let x = box.x; x < box.x + box.width; x++) {
    const i = y * source.width + x;
    if (mask[i] !== 255 || source.data[i * 4 + 3] !== 255) continue;
    const dx = x + 0.5 - cylinder.originX, dy = y + 0.5 - cylinder.originY;
    const h = dx * cylinder.axisX + dy * cylinder.axisY;
    if (h < cylinder.spanStart || h > cylinder.spanEnd) continue;
    const ratio = (dx * cylinder.axisY - dy * cylinder.axisX) / R;
    if (ratio <= -0.96 || ratio >= 0.96) continue;
    const bin = Math.floor((ratio + 0.96) / 1.92 * bins);
    const p = i * 4;
    values[bin]!.push(0.2126 * SRGB8_TO_LINEAR[source.data[p]!]! + 0.7152 * SRGB8_TO_LINEAR[source.data[p + 1]!]!
      + 0.0722 * SRGB8_TO_LINEAR[source.data[p + 2]!]!);
  }
  const lum: number[] = [], cosine: number[] = [], sine: number[] = [], square: number[] = [];
  for (let k = 0; k < bins; k++) {
    const list = values[k]!;
    if (list.length < 3) continue;
    list.sort((a, b) => a - b);
    const ratio = -0.96 + (k + 0.5) * 1.92 / bins;
    lum.push(list[list.length >> 1]!);
    cosine.push(Math.sqrt(1 - ratio * ratio));
    sine.push(ratio);
    square.push(ratio * ratio);
  }
  if (lum.length < bins * 0.75) return false;
  const lambert = fit3(lum, cosine, sine);
  const spot = fit3(lum, square, sine);
  if (!lambert || !spot) return false;
  const mean = lum.reduce((sum, value) => sum + value, 0) / lum.length;
  const total = lum.reduce((sum, value) => sum + (value - mean) ** 2, 0);
  const [a, b] = lambert.c;
  return b >= 0.02 && b >= 0.15 * Math.max(1e-6, a + b) && total > 0
    && 1 - lambert.sse / total >= 0.85 && lambert.sse <= 0.6 * spot.sse;
}

/**
 * Detects a side-on cylindrical part from its matte: two straight, parallel silhouette edges over a
 * long span, confirmed by an elliptical rim at either end or by cylindrical shading across it.
 * Returns null whenever the evidence is not clear, so the caller keeps the planar placement.
 */
export function detectCylindricalSurface(source: RgbaImage, mask: Uint8Array, box: BrandMarkBox): CylinderSurface | null {
  if (mask.length !== source.width * source.height || box.width < 16 || box.height < 16) return null;
  const rows = rowEdges(mask, source.width, box);
  if (rows.length < 16) return null;
  // The body width is the most common row width; a neck or shoulder is a minority of rows.
  const histogram = new Map<number, number>();
  for (const row of rows) {
    const key = Math.round(row.right - row.left);
    histogram.set(key, (histogram.get(key) ?? 0) + 1);
  }
  let modeWidth = 0, modeCount = 0;
  for (const [key] of histogram) {
    let count = 0;
    for (let d = -1; d <= 1; d++) count += histogram.get(key + d) ?? 0;
    if (count > modeCount || (count === modeCount && key > modeWidth)) { modeCount = count; modeWidth = key; }
  }
  if (modeWidth < 16) return null;
  const tolerance = Math.max(1.5, modeWidth * 0.02);
  // Longest contiguous run of body-width rows (gaps up to two rows).
  let best: typeof rows = [], current: typeof rows = [];
  for (const row of rows) {
    const inlier = Math.abs(row.right - row.left - modeWidth) <= tolerance;
    const last = current[current.length - 1];
    if (inlier && last && row.y - last.y > 3) {
      if (current.length > best.length) best = current;
      current = [];
    }
    if (inlier) current.push(row);
  }
  if (current.length > best.length) best = current;
  if (best.length < Math.max(16, 0.3 * box.height)) return null;

  let run = best, left: Line | null = null, right: Line | null = null;
  for (let pass = 0; pass < 2; pass++) {
    left = fitLine(run.map(r => r.y), run.map(r => r.left));
    right = fitLine(run.map(r => r.y), run.map(r => r.right));
    if (!left || !right) return null;
    const limit = 1 + modeWidth * 0.01;
    const kept = run.filter(r => Math.abs(r.left - left!.a - left!.b * r.y) <= limit && Math.abs(r.right - right!.a - right!.b * r.y) <= limit);
    if (kept.length === run.length) break;
    run = kept;
  }
  if (!left || !right || run.length < Math.max(16, 0.3 * box.height)) return null;
  let sse = 0;
  for (const r of run) sse += (r.left - left.a - left.b * r.y) ** 2 + (r.right - right.a - right.b * r.y) ** 2;
  const slope = (left.b + right.b) / 2;
  if (Math.sqrt(sse / (2 * run.length)) > 0.75 || Math.abs(left.b - right.b) > 0.03 || Math.abs(slope) > Math.tan(25 * Math.PI / 180)) return null;

  const norm = Math.hypot(slope, 1);
  const axisX = slope / norm, axisY = 1 / norm;
  const y0 = run[0]!.y, y1 = run[run.length - 1]!.y;
  const centre = (y: number) => (left!.a + right!.a) / 2 + slope * y;
  const width = (right.a - left.a) + (right.b - left.b) * (y0 + y1) / 2;
  const base = {
    originX: centre(y0),
    originY: y0,
    axisX,
    axisY,
    radius: width / 2 / norm,
    spanStart: 0,
    spanEnd: (y1 - y0) * norm,
  };
  const rim = measureRim(mask, source, box, base, 1) || measureRim(mask, source, box, base, -1);
  if (rim) return { ...base, evidence: 'rim' };
  return measureShading(source, mask, box, base) ? { ...base, evidence: 'shading' } : null;
}

// ── Artwork fit ──────────────────────────────────────────────────────────────

function wrapAround(
  cylinder: CylinderSurface,
  asset: Size,
  theta0: number,
  theta1: number,
  h0: number,
  h1: number,
): CylinderWrap | null {
  // Aspect-preserving fit of the artwork in unwrapped surface units (arc length × axial height).
  const arc = cylinder.radius * (theta1 - theta0);
  const tall = h1 - h0;
  if (arc < 4 || tall < 4) return null;
  const scale = Math.min(arc / asset.width, tall / asset.height);
  const halfTheta = asset.width * scale / cylinder.radius / 2;
  const halfH = asset.height * scale / 2;
  const thetaC = (theta0 + theta1) / 2, hC = (h0 + h1) / 2;
  return { theta0: thetaC - halfTheta, theta1: thetaC + halfTheta, h0: hC - halfH, h1: hC + halfH };
}

/**
 * Places artwork on a detected cylinder. `contain` fills the straight body within the usable wrap
 * angle; a target rect (explicit box or default mark slot) is read as the image extent the graphic
 * should cover, converted to the angle and height it spans on the cylinder.
 */
export function fitArtworkOnCylinder(
  cylinder: CylinderSurface,
  asset: Size,
  options: { readonly insetPx: number; readonly targetRect: BrandMarkBox | null },
): CylinderWrap | null {
  if (asset.width < 1 || asset.height < 1) return null;
  const R = cylinder.radius;
  const limit = CYLINDER_MAX_WRAP_THETA;
  const inset = options.insetPx;
  const insetTheta = Math.min(0.5, inset / R);
  if (!options.targetRect) {
    return wrapAround(cylinder, asset, -limit + insetTheta, limit - insetTheta,
      cylinder.spanStart + inset, cylinder.spanEnd - inset);
  }
  const rect = options.targetRect;
  let sMin = Infinity, sMax = -Infinity, hMin = Infinity, hMax = -Infinity;
  for (const [x, y] of [[rect.x, rect.y], [rect.x + rect.width, rect.y], [rect.x, rect.y + rect.height], [rect.x + rect.width, rect.y + rect.height]] as const) {
    const dx = x - cylinder.originX, dy = y - cylinder.originY;
    const s = dx * cylinder.axisY - dy * cylinder.axisX;
    const h = dx * cylinder.axisX + dy * cylinder.axisY;
    sMin = Math.min(sMin, s); sMax = Math.max(sMax, s); hMin = Math.min(hMin, h); hMax = Math.max(hMax, h);
  }
  const maxS = R * Math.sin(limit - insetTheta);
  const theta0 = Math.asin(Math.max(-maxS, Math.min(maxS, sMin)) / R);
  const theta1 = Math.asin(Math.max(-maxS, Math.min(maxS, sMax)) / R);
  const h0 = Math.max(cylinder.spanStart + inset, hMin);
  const h1 = Math.min(cylinder.spanEnd - inset, hMax);
  if (theta1 <= theta0 || h1 <= h0) return null;
  return wrapAround(cylinder, asset, theta0, theta1, h0, h1);
}
