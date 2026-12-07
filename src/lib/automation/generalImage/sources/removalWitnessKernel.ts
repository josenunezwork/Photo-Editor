import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';

/**
 * Shared, truth-free measures for removal-draft witnesses: CIE Lab planes, a robust affine
 * surround plane, and a gradient-invariant (first-order, slope-extrapolated) boundary seam in
 * luma and chroma. Callers keep their own verdict shapes; these are the common rulers.
 */

const SRGB_TO_LINEAR = (() => {
  const lut = new Float32Array(256);
  for (let v = 0; v < 256; v += 1) {
    const c = v / 255;
    lut[v] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }
  return lut;
})();

function labF(t: number): number {
  return t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
}

export interface LabPlanes {
  readonly l: Float32Array;
  readonly a: Float32Array;
  readonly b: Float32Array;
}

/** CIE Lab (D65) per pixel of an RGBA raster; only `candidates` (when given) are converted, the rest stay 0. */
export function labPlanes(raster: Raster, candidates?: Int32Array): LabPlanes {
  const n = raster.width * raster.height;
  const l = new Float32Array(n);
  const a = new Float32Array(n);
  const b = new Float32Array(n);
  const d = raster.data;
  const count = candidates ? candidates.length : n;
  for (let t = 0; t < count; t += 1) {
    const i = candidates ? candidates[t]! : t;
    const o = i * 4;
    const r = SRGB_TO_LINEAR[d[o]!]!, g = SRGB_TO_LINEAR[d[o + 1]!]!, bl = SRGB_TO_LINEAR[d[o + 2]!]!;
    const fx = labF((0.4124 * r + 0.3576 * g + 0.1805 * bl) / 0.95047);
    const fy = labF(0.2126 * r + 0.7152 * g + 0.0722 * bl);
    const fz = labF((0.0193 * r + 0.1192 * g + 0.9505 * bl) / 1.08883);
    l[i] = 116 * fy - 16;
    a[i] = 500 * (fx - fy);
    b[i] = 200 * (fy - fz);
  }
  return { l, a, b };
}

function median(values: number[]): number {
  values.sort((x, y) => x - y);
  const mid = values.length >> 1;
  return values.length % 2 ? values[mid]! : (values[mid - 1]! + values[mid]!) / 2;
}

export interface SurroundPlane {
  /** Predicted value at (x, y) from the fitted affine plane. */
  readonly at: (x: number, y: number) => number;
  /** Robust (MAD) std of the inlier residuals. */
  readonly spread: number;
  readonly samples: number;
}

function solvePlane(xs: number[], ys: number[], zs: number[], keep: (k: number) => boolean): [number, number, number] | null {
  let n = 0, sx = 0, sy = 0, sz = 0, sxx = 0, syy = 0, sxy = 0, sxz = 0, syz = 0;
  for (let k = 0; k < zs.length; k += 1) {
    if (!keep(k)) continue;
    const x = xs[k]!, y = ys[k]!, z = zs[k]!;
    n += 1; sx += x; sy += y; sz += z; sxx += x * x; syy += y * y; sxy += x * y; sxz += x * z; syz += y * z;
  }
  if (n < 3) return null;
  const mx = sx / n, my = sy / n, mz = sz / n;
  const cxx = sxx / n - mx * mx, cyy = syy / n - my * my, cxy = sxy / n - mx * my;
  const cxz = sxz / n - mx * mz, cyz = syz / n - my * mz;
  const det = cxx * cyy - cxy * cxy;
  // A degenerate (collinear) sample set keeps a constant model.
  if (Math.abs(det) < 1e-6) return [mz, 0, 0];
  const gx = (cxz * cyy - cyz * cxy) / det;
  const gy = (cyz * cxx - cxz * cxy) / det;
  return [mz - gx * mx - gy * my, gx, gy];
}

/**
 * Least-squares affine plane over the selected pixels, refit once without residuals beyond
 * 2.5 robust std (so another object in the ring does not tilt it). Null below `minSamples`.
 */
export function fitSurroundPlane(
  values: Float32Array, select: (i: number) => boolean, width: number, height: number,
  candidates?: Int32Array, minSamples = 48,
): SurroundPlane | null {
  const total = candidates ? candidates.length : width * height;
  const at = (t: number) => (candidates ? candidates[t]! : t);
  const xs: number[] = [], ys: number[] = [], zs: number[] = [];
  // Subsample large rings on a fixed lattice: the fit is low-order, a few thousand points suffice.
  let count = 0;
  for (let t = 0; t < total; t += 1) if (select(at(t))) count += 1;
  if (count < minSamples) return null;
  const stride = Math.max(1, Math.floor(count / 6000));
  let seen = 0;
  for (let t = 0; t < total; t += 1) {
    const i = at(t);
    if (!select(i)) continue;
    if (seen++ % stride) continue;
    const x = i % width;
    xs.push(x); ys.push((i - x) / width); zs.push(values[i]!);
  }
  const first = solvePlane(xs, ys, zs, () => true);
  if (!first) return null;
  const residual = (c: readonly number[], k: number) => zs[k]! - (c[0]! + c[1]! * xs[k]! + c[2]! * ys[k]!);
  const absFirst = zs.map((_, k) => Math.abs(residual(first, k)));
  const cut = Math.max(1, 2.5 * 1.4826 * median(absFirst.slice()));
  const second = solvePlane(xs, ys, zs, k => absFirst[k]! <= cut) ?? first;
  const inliers: number[] = [];
  for (let k = 0; k < zs.length; k += 1) if (absFirst[k]! <= cut) inliers.push(residual(second, k));
  const med = median(inliers.slice());
  const spread = 1.4826 * median(inliers.map(v => Math.abs(v - med)));
  const [c0, gx, gy] = second;
  return { at: (x, y) => c0 + gx * x + gy * y, spread, samples: zs.length };
}

export interface BoundarySeam {
  /** Mean |first-order step| across the mask edge after removing the outward slope (luma, Lab L). */
  readonly lumaStep: number;
  /** Same statistic between surround triplets in the source: the texture's own floor. */
  readonly lumaFloor: number;
  /** Mean |(a,b) step| across the edge after removing the outward chroma slope. */
  readonly chromaStep: number;
  readonly chromaFloor: number;
  /** |Mean signed inward step| in luma: a coherent tone offset of the whole fill. */
  readonly lumaCoherent: number;
  readonly pairs: number;
  readonly floorPairs: number;
}

export interface BoundarySeamInput {
  readonly draft: LabPlanes;
  readonly source: LabPlanes;
  readonly mask: Uint8Array;
  readonly width: number;
  readonly height: number;
  /** Exterior pixels whose source colour is surround (not another object the draft did not make). */
  readonly exteriorIsSurround: (i: number) => boolean;
  /** Source pixels that form the surround floor sample. */
  readonly surround: (i: number) => boolean;
  /** Pixels to visit (every inside and surround pixel must be listed); the whole grid when absent. */
  readonly candidates?: Int32Array;
}

/**
 * Gradient-invariant seam: for each edge crossing (inside i, outside j, next outside k on the
 * same line) the step is (V_i - V_j) - (V_j - V_k), so a smooth sweep reads ~0 while a step,
 * including an isoluminant colour step, does not. The floor is the same statistic on surround
 * triplets of the source.
 */
export function measureBoundarySeam(input: BoundarySeamInput): BoundarySeam {
  const { draft, source, mask, width, height } = input;
  let lumaSum = 0, chromaSum = 0, signedSum = 0, pairs = 0;
  let lumaFloorSum = 0, chromaFloorSum = 0, floorPairs = 0;
  const crossing = (i: number, j: number, k: number) => {
    if (!input.exteriorIsSurround(j) || mask[k] || !input.exteriorIsSurround(k)) return;
    const sl = (draft.l[i]! - draft.l[j]!) - (draft.l[j]! - draft.l[k]!);
    const sa = (draft.a[i]! - draft.a[j]!) - (draft.a[j]! - draft.a[k]!);
    const sb = (draft.b[i]! - draft.b[j]!) - (draft.b[j]! - draft.b[k]!);
    lumaSum += Math.abs(sl);
    chromaSum += Math.hypot(sa, sb);
    signedSum += sl;
    pairs += 1;
  };
  const floor = (p: number, q: number, r: number) => {
    if (mask[p] || mask[q] || mask[r] || !input.surround(p) || !input.surround(q) || !input.surround(r)) return;
    const sl = (source.l[p]! - source.l[q]!) - (source.l[q]! - source.l[r]!);
    const sa = (source.a[p]! - source.a[q]!) - (source.a[q]! - source.a[r]!);
    const sb = (source.b[p]! - source.b[q]!) - (source.b[q]! - source.b[r]!);
    lumaFloorSum += Math.abs(sl);
    chromaFloorSum += Math.hypot(sa, sb);
    floorPairs += 1;
  };
  const total = input.candidates ? input.candidates.length : width * height;
  for (let t = 0; t < total; t += 1) {
    const i = input.candidates ? input.candidates[t]! : t;
    const x = i % width;
    const y = (i - x) / width;
    const inside = mask[i] === 1;
    if (!inside && !input.surround(i)) continue;
    // Four directions: the crossing runs from the inside pixel outward.
    for (const [dx, dy] of DIRECTIONS) {
      const x2 = x + 2 * dx, y2 = y + 2 * dy;
      if (x2 < 0 || y2 < 0 || x2 >= width || y2 >= height) continue;
      const j = i + dy * width + dx;
      const k = j + dy * width + dx;
      if (inside) {
        if (!mask[j]) crossing(i, j, k);
      } else if (dx + dy > 0) floor(i, j, k);
    }
  }
  return {
    lumaStep: pairs ? lumaSum / pairs : 0,
    lumaFloor: floorPairs ? lumaFloorSum / floorPairs : 0,
    chromaStep: pairs ? chromaSum / pairs : 0,
    chromaFloor: floorPairs ? chromaFloorSum / floorPairs : 0,
    lumaCoherent: pairs ? Math.abs(signedSum / pairs) : 0,
    pairs,
    floorPairs,
  };
}

const DIRECTIONS: readonly (readonly [number, number])[] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
