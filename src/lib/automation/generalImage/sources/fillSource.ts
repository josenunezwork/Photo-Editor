import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as COPY } from '@/lib/automation/generalImage/layerProgramCopy';
import type { Rgb, RgbCrop, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { fitRailExtrusion, renderRailExtrusion } from './railExtrusion';
import { fitSeamContinuation, renderSeamContinuation } from './seamContinuation';
import { SourceUnavailableError, type SourcePlugin } from './types';

function percentileSorted(sorted: readonly number[], fraction: number, fallback: number): number {
  if (sorted.length === 0) return fallback;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor(sorted.length * fraction)));
  return sorted[idx]!;
}

/**
 * Fits a 2D linear shading plane `c0 + cx * x + cy * y` to ring samples via 3x3 normal equations.
 * Returns null if the ring points are degenerate (collinear or too sparse).
 */
function fitLinearPlane(
  xs: readonly number[],
  ys: readonly number[],
  vs: readonly number[],
): readonly [number, number, number] | null {
  const n = xs.length;
  if (n < 12) return null;
  let s1 = 0, sx = 0, sy = 0, sxx = 0, sxy = 0, syy = 0, sv = 0, sxv = 0, syv = 0;
  for (let i = 0; i < n; i++) {
    const x = xs[i]!, y = ys[i]!, v = vs[i]!;
    s1 += 1;
    sx += x;
    sy += y;
    sxx += x * x;
    sxy += x * y;
    syy += y * y;
    sv += v;
    sxv += x * v;
    syv += y * v;
  }
  // Solve 3x3 symmetric system via Cramers/Gaussian elimination.
  const a00 = s1, a01 = sx, a02 = sy, b0 = sv;
  const a10 = sx, a11 = sxx, a12 = sxy, b1 = sxv;
  const a20 = sy, a21 = sxy, a22 = syy, b2 = syv;
  const det = a00 * (a11 * a22 - a12 * a21)
    - a01 * (a10 * a22 - a12 * a20)
    + a02 * (a10 * a21 - a11 * a20);
  if (!Number.isFinite(det) || Math.abs(det) < 1e-6) return null;
  const c0 = (b0 * (a11 * a22 - a12 * a21) - a01 * (b1 * a22 - a12 * b2) + a02 * (b1 * a21 - a11 * b2)) / det;
  const cx = (a00 * (b1 * a22 - a12 * b2) - b0 * (a10 * a22 - a12 * a20) + a02 * (a10 * b2 - b1 * a20)) / det;
  const cy = (a00 * (a11 * b2 - b1 * a21) - a01 * (a10 * b2 - b1 * a20) + b0 * (a10 * a21 - a11 * a20)) / det;
  if (!Number.isFinite(c0) || !Number.isFinite(cx) || !Number.isFinite(cy)) return null;
  return [c0, cx, cy] as const;
}

/**
 * Computes ring-matched fill pixels for `alpha > 0` from the unmasked surround `ring`.
 * Uses exact median RGB on flat backdrops and a bounded linear shading plane on gently shaded surfaces.
 */
export function fillMatchRing(rgbCrop: RgbCrop, alpha: Uint8Array, ring: Uint8Array): RgbCrop {
  const { width, height, data, roi } = rgbCrop;
  const out = data.slice();
  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];
  const xs: number[] = [];
  const ys: number[] = [];

  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const i = row + x;
      if (ring[i]! < 128 || alpha[i]! > 0) continue;
      const o = i * 4;
      if (data[o + 3]! < 240) continue;
      rs.push(data[o]!);
      gs.push(data[o + 1]!);
      bs.push(data[o + 2]!);
      xs.push(x);
      ys.push(y);
    }
  }
  if (rs.length === 0) {
    // Fallback to any unmasked opaque pixels inside the crop if ring is empty.
    for (let y = 0; y < height; y++) {
      const row = y * width;
      for (let x = 0; x < width; x++) {
        const i = row + x;
        if (alpha[i]! > 0) continue;
        const o = i * 4;
        if (data[o + 3]! < 240) continue;
        rs.push(data[o]!);
        gs.push(data[o + 1]!);
        bs.push(data[o + 2]!);
        xs.push(x);
        ys.push(y);
      }
    }
  }
  if (rs.length === 0) {
    throw new SourceUnavailableError('fill:match-ring', 'Surround-matched fill requires unmasked pixels around the target.');
  }

  const sortedR = [...rs].sort((a, b) => a - b);
  const sortedG = [...gs].sort((a, b) => a - b);
  const sortedB = [...bs].sort((a, b) => a - b);
  const med: Rgb = [
    percentileSorted(sortedR, 0.5, 255),
    percentileSorted(sortedG, 0.5, 255),
    percentileSorted(sortedB, 0.5, 255),
  ];
  const spread = Math.max(
    percentileSorted(sortedR, 0.85, med[0]) - percentileSorted(sortedR, 0.15, med[0]),
    percentileSorted(sortedG, 0.85, med[1]) - percentileSorted(sortedG, 0.15, med[1]),
    percentileSorted(sortedB, 0.85, med[2]) - percentileSorted(sortedB, 0.15, med[2]),
  );

  // Use linear shading plane only when the surround has a gentle smooth gradient (not flat, not noisy high-contrast).
  const usePlane = spread > 3 && spread <= 28 && rs.length >= 16;
  const planeR = usePlane ? fitLinearPlane(xs, ys, rs) : null;
  const planeG = usePlane ? fitLinearPlane(xs, ys, gs) : null;
  const planeB = usePlane ? fitLinearPlane(xs, ys, bs) : null;
  const loR = Math.max(0, percentileSorted(sortedR, 0.1, med[0]) - 6);
  const hiR = Math.min(255, percentileSorted(sortedR, 0.9, med[0]) + 6);
  const loG = Math.max(0, percentileSorted(sortedG, 0.1, med[1]) - 6);
  const hiG = Math.min(255, percentileSorted(sortedG, 0.9, med[1]) + 6);
  const loB = Math.max(0, percentileSorted(sortedB, 0.1, med[2]) - 6);
  const hiB = Math.min(255, percentileSorted(sortedB, 0.9, med[2]) + 6);

  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const i = row + x;
      if (alpha[i]! === 0) continue;
      const o = i * 4;
      if (planeR && planeG && planeB) {
        out[o] = Math.max(loR, Math.min(hiR, Math.round(planeR[0] + planeR[1] * x + planeR[2] * y)));
        out[o + 1] = Math.max(loG, Math.min(hiG, Math.round(planeG[0] + planeG[1] * x + planeG[2] * y)));
        out[o + 2] = Math.max(loB, Math.min(hiB, Math.round(planeB[0] + planeB[1] * x + planeB[2] * y)));
      } else {
        out[o] = med[0];
        out[o + 1] = med[1];
        out[o + 2] = med[2];
      }
      out[o + 3] = 255;
    }
  }
  return { width, height, roi: { ...roi }, data: out };
}

const FLAT_WITNESS_PIXELS = 3;

function forEachFlatSpan(
  crop: RgbCrop,
  alpha: Uint8Array,
  columns: boolean,
  visit: (start: number, length: number, stride: number, color: number) => void,
) {
  const { width, height, data } = crop;
  const lineLength = columns ? height : width;
  const lineCount = columns ? width : height;
  const stride = columns ? width : 1;
  const lineStride = columns ? 1 : width;
  const witness = (pixel: number) => {
    const offset = pixel * 4;
    if (alpha[pixel] || data[offset + 3] !== 255) return 0;
    return 1 + (data[offset]! * 65536 + data[offset + 1]! * 256 + data[offset + 2]!);
  };
  for (let line = 0; line < lineCount; line++) {
    const first = line * lineStride;
    let pos = 0;
    while (pos < lineLength) {
      if (!alpha[first + pos * stride]) {
        pos++;
        continue;
      }
      const start = pos;
      while (pos < lineLength && alpha[first + pos * stride]) pos++;
      if (start < FLAT_WITNESS_PIXELS || pos + FLAT_WITNESS_PIXELS > lineLength) continue;
      const color = witness(first + (start - 1) * stride);
      if (!color) continue;
      let agrees = true;
      for (let sample = 0; sample < FLAT_WITNESS_PIXELS; sample++) {
        if (witness(first + (start - 1 - sample) * stride) !== color
          || witness(first + (pos + sample) * stride) !== color) {
          agrees = false;
          break;
        }
      }
      if (agrees) visit(first + start * stride, pos - start, stride, color);
    }
  }
}

/** Fill only where original, opaque samples bracketing the mark agree on a flat surface in both axes. */
export function fillAgreedSurround(crop: RgbCrop, alpha: Uint8Array, limit?: Uint8Array) {
  if (limit && limit.length !== alpha.length) return null;
  const horizontal = new Uint32Array(alpha.length);
  forEachFlatSpan(crop, alpha, false, (start, length, _stride, color) => {
    horizontal.fill(color, start, start + length);
  });
  const data = crop.data.slice();
  const writes = new Uint8Array(alpha.length);
  forEachFlatSpan(crop, alpha, true, (start, length, stride, color) => {
    const packed = color - 1;
    const r = packed >>> 16, g = (packed >>> 8) & 255, b = packed & 255;
    for (let i = start; i < start + length * stride; i += stride) {
      const offset = i * 4;
      if (horizontal[i] !== color || data[offset + 3] !== 255) continue;
      if (data[offset] === r && data[offset + 1] === g && data[offset + 2] === b) continue;
      const write = limit ? Math.min(limit[i]!, alpha[i]!) : alpha[i]!;
      if (!write) continue;
      data[offset] = r;
      data[offset + 1] = g;
      data[offset + 2] = b;
      writes[i] = write;
    }
  });
  return writes.some(Boolean) ? { crop: { ...crop, data }, alpha: writes } : null;
}

export const fillSourcePlugin: SourcePlugin = Object.freeze({
  id: 'builtin:fill',
  canHandle(source: Source): boolean {
    return 'fill' in source;
  },
  execute(source: Source, rgbCrop: RgbCrop, alpha: Uint8Array, ring: Uint8Array) {
    if (!('fill' in source)) throw new TypeError('fillSourcePlugin received a non-fill Source.');
    if (source.fill === 'match-ring') {
      return fillMatchRing(rgbCrop, alpha, ring);
    }
    if (source.fill === 'continue-seam') {
      const seamContinuation = fitSeamContinuation(rgbCrop, alpha);
      if (!seamContinuation) {
        throw new SourceUnavailableError('fill:continue-seam', 'A seam needs compatible visible edges on both sides of the mark.');
      }
      return { ...renderSeamContinuation(rgbCrop, alpha, seamContinuation), seamContinuation };
    }
    if (source.fill === 'extrude-rail') {
      const railExtrusion = fitRailExtrusion(rgbCrop, alpha);
      if (!railExtrusion) {
        throw new SourceUnavailableError('fill:extrude-rail', COPY.railCrossSectionUnavailable);
      }
      return { ...renderRailExtrusion(rgbCrop, alpha, railExtrusion), railExtrusion };
    }
    const { width, height, roi, data } = rgbCrop;
    const out = data.slice();
    if (source.fill === 'transparent') {
      for (let i = 0; i < width * height; i++) {
        if (alpha[i]! === 0) continue;
        const o = i * 4;
        out[o] = 0;
        out[o + 1] = 0;
        out[o + 2] = 0;
        out[o + 3] = 0;
      }
      return { width, height, roi: { ...roi }, data: out };
    }
    const [r, g, b] = source.fill;
    for (let i = 0; i < width * height; i++) {
      if (alpha[i]! === 0) continue;
      const o = i * 4;
      out[o] = r;
      out[o + 1] = g;
      out[o + 2] = b;
      out[o + 3] = 255;
    }
    return { width, height, roi: { ...roi }, data: out };
  },
});
