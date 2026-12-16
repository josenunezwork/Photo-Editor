/**
 * The single geometric resample and the composite onto exact white.
 *
 * `resampleComposite` and `resampleSourceOpaque` (default) use the same
 * separable clamped Lanczos-3 filter in premultiplied linear light as normal
 * export (`src/lib/export/resize.ts`):
 *
 * - when reducing (`scale < 1`), Lanczos-3 stretched over `1 / scale` with
 *   each axis clamped to the tent footprint's `[min, max]` range so edges stay
 *   sharp without ringing across borders or into transparent backgrounds;
 * - when enlarging or at unit scale (`scale >= 1`), linear (tent) weights
 *   with radius 1, so enlarging is unchanged and unit scale with an integer
 *   translation copies pixels byte-exactly.
 *
 * One set of weights is applied to premultiplied linear-light colour and to
 * alpha together, then `out = a·fg + (1 − a)·1` in linear light, encoded to
 * sRGB8. Consequences the checker relies on:
 *
 * - `a = 0` encodes linear 1.0, which is exactly 255 on every channel;
 * - `a = 1` away from the silhouette takes the premultiplied sum unchanged,
 *   matching `resampleSourceOpaque` byte for byte;
 * - at unit scale and an integer translation every weight is 0 or 1, so the
 *   copy is byte-exact.
 *
 * `resampleAxisWeights`, `resampleFramingRgba` and `resampleSourceOpaque(..., 'tent')`
 * preserve the tent / box-area paths used by saved Looks and framing helpers.
 */
import { encodeLinear, SRGB8_TO_LINEAR } from './color';
import type { LayoutTransform } from './layout';
import { assertPlane, assertRgba, type RgbaImage, type Size } from './types';

/** Alpha within this of 0 or 1 snaps to it; float sums of normalised weights miss 1 by ~1e-16. */
const ALPHA_SNAP = 1e-6;
/** Linearised source rows kept for one resample; beyond this each row is converted per use. */
const LINEAR_ROW_CACHE_BYTES = 48 * 1024 * 1024;

export type ResampleKernel = 'lanczos' | 'tent';

interface AxisWeights {
  readonly offset: Int32Array;
  readonly start: Int32Array;
  readonly count: Int32Array;
  readonly weights: Float64Array;
  readonly lo: number;
  readonly hi: number;
}

interface LanczosAxisWeights extends AxisWeights {
  readonly coreStart: Int32Array;
  readonly coreEnd: Int32Array;
  readonly reducing: boolean;
}

function sinc(value: number): number {
  if (value === 0) return 1;
  const radians = Math.PI * value;
  return Math.sin(radians) / radians;
}

function bound(value: number, low: number, high: number): number {
  return value < low ? low : value > high ? high : value;
}

export function resampleAxisWeights(destSize: number, sourceSize: number, scale: number, translate: number, area = false): AxisWeights {
  // Integrate each source pixel over the destination footprint. Using a tent
  // this wide averages beyond that footprint and softens fine printed detail.
  const integrate = area && scale < 1;
  const radius = integrate ? 0.5 + 0.5 / scale : Math.max(1, 1 / scale);
  const halfPixel = 0.5 / scale;
  const span = Math.ceil(2 * radius) + 1;
  const offset = new Int32Array(destSize), start = new Int32Array(destSize), count = new Int32Array(destSize);
  const weights = new Float64Array(destSize * span);
  let lo = sourceSize, hi = -1;
  for (let d = 0; d < destSize; d += 1) {
    offset[d] = d * span;
    const u = (d + 0.5 - translate) / scale - 0.5;
    if (u < -0.5 || u >= sourceSize - 0.5) continue;
    const first = Math.max(0, Math.ceil(u - radius)), last = Math.min(sourceSize - 1, Math.floor(u + radius));
    let n = 0, total = 0, begin = -1;
    for (let i = first; i <= last; i += 1) {
      const w = integrate ? Math.min(i + 0.5, u + halfPixel) - Math.max(i - 0.5, u - halfPixel)
        : 1 - Math.abs(i - u) / radius;
      if (w <= 0) {
        if (begin >= 0) break;
        continue;
      }
      if (begin < 0) begin = i;
      weights[d * span + n] = w;
      total += w; n += 1;
    }
    if (n === 0) continue;
    for (let k = 0; k < n; k += 1) weights[d * span + k]! /= total;
    start[d] = begin; count[d] = n;
    if (begin < lo) lo = begin;
    if (begin + n - 1 > hi) hi = begin + n - 1;
  }
  return { offset, start, count, weights, lo, hi };
}

/** Lanczos-3 stretched over the reduction when shrinking (with tent core bounds), linear when enlarging. */
function resampleLanczosAxisWeights(destSize: number, sourceSize: number, scale: number, translate: number): LanczosAxisWeights {
  const reducing = scale < 1;
  const ratio = 1 / scale;
  const radius = reducing ? 3 * ratio : 1;
  const span = Math.ceil(2 * radius) + 1;
  const offset = new Int32Array(destSize), start = new Int32Array(destSize), count = new Int32Array(destSize);
  const coreStart = new Int32Array(destSize), coreEnd = new Int32Array(destSize);
  const weights = new Float64Array(destSize * span);
  let lo = sourceSize, hi = -1;
  for (let d = 0; d < destSize; d += 1) {
    const base = d * span;
    offset[d] = base;
    const u = (d + 0.5 - translate) / scale - 0.5;
    if (u < -0.5 || u >= sourceSize - 0.5) continue;
    const first = Math.max(0, Math.ceil(u - radius)), last = Math.min(sourceSize - 1, Math.floor(u + radius));
    if (first > last) continue;
    let n = 0, total = 0, begin = -1;
    if (reducing) {
      begin = first;
      for (let i = first; i <= last; i += 1) {
        const position = Math.abs(i - u) * scale;
        const w = position < 3 ? sinc(position) * sinc(position / 3) : 0;
        weights[base + n] = w;
        total += w; n += 1;
      }
      if (total === 0) continue;
      for (let k = 0; k < n; k += 1) weights[base + k]! /= total;
      let c0 = Math.max(begin, Math.floor(u - ratio) + 1);
      let c1 = Math.min(begin + n, Math.ceil(u + ratio));
      if (c1 <= c0) {
        c0 = Math.min(begin + n - 1, Math.max(begin, Math.round(u)));
        c1 = c0 + 1;
      }
      coreStart[d] = c0; coreEnd[d] = c1;
    } else {
      for (let i = first; i <= last; i += 1) {
        const w = 1 - Math.abs(i - u);
        if (w <= 0) {
          if (begin >= 0) break;
          continue;
        }
        if (begin < 0) begin = i;
        weights[base + n] = w;
        total += w; n += 1;
      }
      if (n === 0) continue;
      for (let k = 0; k < n; k += 1) weights[base + k]! /= total;
      coreStart[d] = begin; coreEnd[d] = begin + n;
    }
    start[d] = begin; count[d] = n;
    if (begin < lo) lo = begin;
    if (begin + n - 1 > hi) hi = begin + n - 1;
  }
  return { offset, start, count, weights, lo, hi, coreStart, coreEnd, reducing };
}

/** Receives each covered canvas pixel: premultiplied linear RGB and the raw alpha sum. */
type PixelSink = (index: number, alpha: number, r: number, g: number, b: number) => void;

function accumulateTent(source: RgbaImage, alpha: Float32Array | null, transform: LayoutTransform, sink: PixelSink, area = false): void {
  const { width: dw, height: dh } = transform.canvas;
  const sw = source.width, data = source.data;
  const xw = resampleAxisWeights(dw, sw, transform.scale, transform.translateX, area);
  const yw = resampleAxisWeights(dh, source.height, transform.scale, transform.translateY, area);
  if (xw.hi < 0 || yw.hi < 0) return;
  const columns = xw.hi - xw.lo + 1;
  const rowColour = new Float64Array(columns * 3), rowAlpha = new Float64Array(columns);
  for (let dy = 0; dy < dh; dy += 1) {
    const ny = yw.count[dy]!;
    if (ny === 0) continue;
    rowColour.fill(0); rowAlpha.fill(0);
    for (let k = 0; k < ny; k += 1) {
      const wy = yw.weights[yw.offset[dy]! + k]!, sy = yw.start[dy]! + k;
      for (let c = 0; c < columns; c += 1) {
        const sx = xw.lo + c, si = sy * sw + sx, a = alpha ? alpha[si]! : 1;
        if (a === 0) continue;
        const wa = wy * a, p = si * 4;
        rowAlpha[c]! += wa;
        rowColour[c * 3]! += wa * SRGB8_TO_LINEAR[data[p]!]!;
        rowColour[c * 3 + 1]! += wa * SRGB8_TO_LINEAR[data[p + 1]!]!;
        rowColour[c * 3 + 2]! += wa * SRGB8_TO_LINEAR[data[p + 2]!]!;
      }
    }
    for (let dx = 0; dx < dw; dx += 1) {
      const nx = xw.count[dx]!;
      if (nx === 0) continue;
      let a = 0, r = 0, g = 0, b = 0;
      for (let k = 0; k < nx; k += 1) {
        const wx = xw.weights[xw.offset[dx]! + k]!, c = xw.start[dx]! + k - xw.lo;
        a += wx * rowAlpha[c]!;
        r += wx * rowColour[c * 3]!;
        g += wx * rowColour[c * 3 + 1]!;
        b += wx * rowColour[c * 3 + 2]!;
      }
      sink(dy * dw + dx, a, r, g, b);
    }
  }
}

function isOpaqueRegion(alpha: Float32Array, sw: number, xLo: number, xHi: number, yLo: number, yHi: number): boolean {
  for (let sy = yLo; sy <= yHi; sy += 1) {
    const base = sy * sw;
    for (let sx = xLo; sx <= xHi; sx += 1) {
      if (alpha[base + sx] !== 1) return false;
    }
  }
  return true;
}

function accumulateLanczosOpaque(
  source: RgbaImage, xw: LanczosAxisWeights, yw: LanczosAxisWeights, dw: number, dh: number, sink: PixelSink,
): void {
  const sw = source.width, data = source.data, xLo = xw.lo, columns = xw.hi - xLo + 1;
  const reducing = yw.reducing;
  const rowR = new Float64Array(columns), rowG = new Float64Array(columns), rowB = new Float64Array(columns);
  const lowR = reducing ? new Float64Array(columns) : null;
  const highR = reducing ? new Float64Array(columns) : null;
  const lowG = reducing ? new Float64Array(columns) : null;
  const highG = reducing ? new Float64Array(columns) : null;
  const lowB = reducing ? new Float64Array(columns) : null;
  const highB = reducing ? new Float64Array(columns) : null;

  let maxNy = 0;
  for (let dy = 0; dy < dh; dy += 1) if (yw.count[dy]! > maxNy) maxNy = yw.count[dy]!;
  const rowLen = columns * 3;
  const cacheRows = maxNy * rowLen * 8 <= LINEAR_ROW_CACHE_BYTES ? maxNy : 0;
  const cached = new Map<number, Float64Array>();
  const spare: Float64Array[] = [];
  const scratch = cacheRows === 0 ? new Float64Array(rowLen) : null;
  const linearRow = (sy: number): Float64Array => {
    let lin = cached.get(sy);
    if (lin) return lin;
    if (scratch) lin = scratch;
    else {
      lin = spare.pop() ?? new Float64Array(rowLen);
      cached.set(sy, lin);
    }
    let srcOff = (sy * sw + xLo) * 4;
    for (let c = 0, o = 0; c < columns; c += 1, srcOff += 4, o += 3) {
      lin[o] = SRGB8_TO_LINEAR[data[srcOff]!]!;
      lin[o + 1] = SRGB8_TO_LINEAR[data[srcOff + 1]!]!;
      lin[o + 2] = SRGB8_TO_LINEAR[data[srcOff + 2]!]!;
    }
    return lin;
  };

  for (let dy = 0; dy < dh; dy += 1) {
    const ny = yw.count[dy]!;
    if (ny === 0) continue;
    const yStart = yw.start[dy]!, yBase = yw.offset[dy]!;
    if (!scratch) {
      for (const [sy, lin] of cached) {
        if (sy >= yStart) break;
        cached.delete(sy); spare.push(lin);
      }
    }
    rowR.fill(0); rowG.fill(0); rowB.fill(0);
    if (reducing) {
      lowR!.fill(1); highR!.fill(0);
      lowG!.fill(1); highG!.fill(0);
      lowB!.fill(1); highB!.fill(0);
    }
    const yCoreStart = yw.coreStart[dy]!, yCoreEnd = yw.coreEnd[dy]!;
    for (let k = 0; k < ny; k += 1) {
      const sy = yStart + k, wy = yw.weights[yBase + k]!;
      const inCore = reducing && sy >= yCoreStart && sy < yCoreEnd;
      if (wy === 0 && !inCore) continue;
      const lin = linearRow(sy);
      if (inCore) {
        for (let c = 0, o = 0; c < columns; c += 1, o += 3) {
          const lr = lin[o]!, lg = lin[o + 1]!, lb = lin[o + 2]!;
          rowR[c]! += wy * lr; rowG[c]! += wy * lg; rowB[c]! += wy * lb;
          if (lr < lowR![c]!) lowR![c] = lr;
          if (lr > highR![c]!) highR![c] = lr;
          if (lg < lowG![c]!) lowG![c] = lg;
          if (lg > highG![c]!) highG![c] = lg;
          if (lb < lowB![c]!) lowB![c] = lb;
          if (lb > highB![c]!) highB![c] = lb;
        }
      } else {
        for (let c = 0, o = 0; c < columns; c += 1, o += 3) {
          rowR[c]! += wy * lin[o]!;
          rowG[c]! += wy * lin[o + 1]!;
          rowB[c]! += wy * lin[o + 2]!;
        }
      }
    }
    if (reducing) {
      for (let c = 0; c < columns; c += 1) {
        rowR[c] = bound(rowR[c]!, lowR![c]!, highR![c]!);
        rowG[c] = bound(rowG[c]!, lowG![c]!, highG![c]!);
        rowB[c] = bound(rowB[c]!, lowB![c]!, highB![c]!);
      }
    }
    const dstRow = dy * dw;
    for (let dx = 0; dx < dw; dx += 1) {
      const nx = xw.count[dx]!;
      if (nx === 0) continue;
      const xBase = xw.offset[dx]!, c0 = xw.start[dx]! - xLo;
      let r = 0, g = 0, b = 0;
      for (let k = 0; k < nx; k += 1) {
        const wx = xw.weights[xBase + k]!, c = c0 + k;
        r += wx * rowR[c]!; g += wx * rowG[c]!; b += wx * rowB[c]!;
      }
      if (reducing) {
        let loR = 1, hiR = 0, loG = 1, hiG = 0, loB = 1, hiB = 0;
        const cs = xw.coreStart[dx]! - xLo, ce = xw.coreEnd[dx]! - xLo;
        for (let c = cs; c < ce; c += 1) {
          const vr = rowR[c]!, vg = rowG[c]!, vb = rowB[c]!;
          if (vr < loR) loR = vr;
          if (vr > hiR) hiR = vr;
          if (vg < loG) loG = vg;
          if (vg > hiG) hiG = vg;
          if (vb < loB) loB = vb;
          if (vb > hiB) hiB = vb;
        }
        r = bound(r, loR, hiR); g = bound(g, loG, hiG); b = bound(b, loB, hiB);
      }
      sink(dstRow + dx, 1, r, g, b);
    }
  }
}

function accumulateLanczosAlpha(
  source: RgbaImage, alpha: Float32Array, xw: LanczosAxisWeights, yw: LanczosAxisWeights, dw: number, dh: number, sink: PixelSink,
): void {
  const sw = source.width, data = source.data, xLo = xw.lo, yLo = yw.lo, columns = xw.hi - xLo + 1;
  const reducing = yw.reducing;
  const sourceRows = yw.hi - yLo + 1;
  const spanFirst = new Int32Array(sourceRows), spanLast = new Int32Array(sourceRows);
  for (let r = 0; r < sourceRows; r += 1) {
    const base = (yLo + r) * sw + xLo;
    let first = 0, last = columns - 1;
    while (first < columns && alpha[base + first] === 0) first += 1;
    while (last > first && alpha[base + last] === 0) last -= 1;
    spanFirst[r] = first; spanLast[r] = first < columns ? last : -1;
  }

  const rowR = new Float64Array(columns), rowG = new Float64Array(columns), rowB = new Float64Array(columns);
  const rowA = new Float64Array(columns);
  const lowR = reducing ? new Float64Array(columns) : null;
  const highR = reducing ? new Float64Array(columns) : null;
  const lowG = reducing ? new Float64Array(columns) : null;
  const highG = reducing ? new Float64Array(columns) : null;
  const lowB = reducing ? new Float64Array(columns) : null;
  const highB = reducing ? new Float64Array(columns) : null;
  const lowA = reducing ? new Float64Array(columns) : null;
  const highA = reducing ? new Float64Array(columns) : null;

  let maxNy = 0;
  for (let dy = 0; dy < dh; dy += 1) if (yw.count[dy]! > maxNy) maxNy = yw.count[dy]!;
  const rowLen = columns * 4;
  const cacheRows = maxNy * rowLen * 8 <= LINEAR_ROW_CACHE_BYTES ? maxNy : 0;
  const cached = new Map<number, Float64Array>();
  const spare: Float64Array[] = [];
  const scratch = cacheRows === 0 ? new Float64Array(rowLen) : null;
  const linearRow = (sy: number): Float64Array => {
    let lin = cached.get(sy);
    if (lin) return lin;
    if (scratch) lin = scratch;
    else {
      lin = spare.pop() ?? new Float64Array(rowLen);
      cached.set(sy, lin);
    }
    const r = sy - yLo, sf = spanFirst[r]!, sl = spanLast[r]!;
    if (sf > sl) return lin;
    const base = sy * sw + xLo;
    for (let c = sf, o = sf * 4; c <= sl; c += 1, o += 4) {
      const si = base + c, a = alpha[si]!;
      if (a === 0) {
        lin[o] = 0; lin[o + 1] = 0; lin[o + 2] = 0; lin[o + 3] = 0;
        continue;
      }
      const p = si * 4;
      lin[o] = a * SRGB8_TO_LINEAR[data[p]!]!;
      lin[o + 1] = a * SRGB8_TO_LINEAR[data[p + 1]!]!;
      lin[o + 2] = a * SRGB8_TO_LINEAR[data[p + 2]!]!;
      lin[o + 3] = a;
    }
    return lin;
  };

  let touchedLo = 0, touchedHi = columns - 1;
  for (let dy = 0; dy < dh; dy += 1) {
    const ny = yw.count[dy]!;
    if (ny === 0) continue;
    const yStart = yw.start[dy]!, yBase = yw.offset[dy]!;
    if (!scratch) {
      for (const [sy, lin] of cached) {
        if (sy >= yStart) break;
        cached.delete(sy); spare.push(lin);
      }
    }
    let activeLo = columns, activeHi = -1;
    for (let k = 0; k < ny; k += 1) {
      const r = yStart + k - yLo;
      const sf = spanFirst[r]!, sl = spanLast[r]!;
      if (sf > sl) continue;
      if (sf < activeLo) activeLo = sf;
      if (sl > activeHi) activeHi = sl;
    }
    if (activeLo > activeHi) continue;
    if (touchedHi >= touchedLo) {
      rowR.fill(0, touchedLo, touchedHi + 1);
      rowG.fill(0, touchedLo, touchedHi + 1);
      rowB.fill(0, touchedLo, touchedHi + 1);
      rowA.fill(0, touchedLo, touchedHi + 1);
    }
    touchedLo = activeLo; touchedHi = activeHi;
    if (reducing) {
      lowR!.fill(1, activeLo, activeHi + 1); highR!.fill(0, activeLo, activeHi + 1);
      lowG!.fill(1, activeLo, activeHi + 1); highG!.fill(0, activeLo, activeHi + 1);
      lowB!.fill(1, activeLo, activeHi + 1); highB!.fill(0, activeLo, activeHi + 1);
      lowA!.fill(1, activeLo, activeHi + 1); highA!.fill(0, activeLo, activeHi + 1);
    }
    const yCoreStart = yw.coreStart[dy]!, yCoreEnd = yw.coreEnd[dy]!;
    for (let k = 0; k < ny; k += 1) {
      const sy = yStart + k, wy = yw.weights[yBase + k]!;
      const inCore = reducing && sy >= yCoreStart && sy < yCoreEnd;
      const r = sy - yLo, sf = spanFirst[r]!, sl = spanLast[r]!;
      if (inCore) {
        if (sf > sl) {
          lowR!.fill(0, activeLo, activeHi + 1);
          lowG!.fill(0, activeLo, activeHi + 1);
          lowB!.fill(0, activeLo, activeHi + 1);
          lowA!.fill(0, activeLo, activeHi + 1);
          continue;
        }
        if (sf > activeLo) {
          lowR!.fill(0, activeLo, sf);
          lowG!.fill(0, activeLo, sf);
          lowB!.fill(0, activeLo, sf);
          lowA!.fill(0, activeLo, sf);
        }
        if (sl < activeHi) {
          lowR!.fill(0, sl + 1, activeHi + 1);
          lowG!.fill(0, sl + 1, activeHi + 1);
          lowB!.fill(0, sl + 1, activeHi + 1);
          lowA!.fill(0, sl + 1, activeHi + 1);
        }
        const lin = linearRow(sy);
        for (let c = sf, o = sf * 4; c <= sl; c += 1, o += 4) {
          const pr = lin[o]!, pg = lin[o + 1]!, pb = lin[o + 2]!, pa = lin[o + 3]!;
          rowR[c]! += wy * pr; rowG[c]! += wy * pg; rowB[c]! += wy * pb; rowA[c]! += wy * pa;
          if (pr < lowR![c]!) lowR![c] = pr;
          if (pr > highR![c]!) highR![c] = pr;
          if (pg < lowG![c]!) lowG![c] = pg;
          if (pg > highG![c]!) highG![c] = pg;
          if (pb < lowB![c]!) lowB![c] = pb;
          if (pb > highB![c]!) highB![c] = pb;
          if (pa < lowA![c]!) lowA![c] = pa;
          if (pa > highA![c]!) highA![c] = pa;
        }
      } else {
        if (wy === 0 || sf > sl) continue;
        const lin = linearRow(sy);
        for (let c = sf, o = sf * 4; c <= sl; c += 1, o += 4) {
          rowR[c]! += wy * lin[o]!;
          rowG[c]! += wy * lin[o + 1]!;
          rowB[c]! += wy * lin[o + 2]!;
          rowA[c]! += wy * lin[o + 3]!;
        }
      }
    }
    if (reducing) {
      for (let c = activeLo; c <= activeHi; c += 1) {
        const rawA = rowA[c]!;
        const a = bound(rawA, lowA![c]!, highA![c]!);
        if (a <= 0) {
          rowR[c] = 0; rowG[c] = 0; rowB[c] = 0; rowA[c] = 0;
          continue;
        }
        let vr = rowR[c]!, vg = rowG[c]!, vb = rowB[c]!;
        // Keep premultiplied colour proportional when negative lobes outside a cutout overshoot alpha.
        if (rawA > 0 && a !== rawA) {
          const scaleA = a / rawA;
          vr *= scaleA; vg *= scaleA; vb *= scaleA;
        }
        rowR[c] = Math.min(a, bound(vr, lowR![c]!, highR![c]!));
        rowG[c] = Math.min(a, bound(vg, lowG![c]!, highG![c]!));
        rowB[c] = Math.min(a, bound(vb, lowB![c]!, highB![c]!));
        rowA[c] = a;
      }
    }
    const dstRow = dy * dw;
    for (let dx = 0; dx < dw; dx += 1) {
      const nx = xw.count[dx]!;
      if (nx === 0) continue;
      const c0 = xw.start[dx]! - xLo;
      if (c0 + nx - 1 < activeLo || c0 > activeHi) continue;
      const xBase = xw.offset[dx]!;
      let a = 0, r = 0, g = 0, b = 0;
      const kStart = c0 < activeLo ? activeLo - c0 : 0;
      const kEnd = c0 + nx - 1 > activeHi ? activeHi - c0 + 1 : nx;
      for (let k = kStart; k < kEnd; k += 1) {
        const wx = xw.weights[xBase + k]!, c = c0 + k;
        a += wx * rowA[c]!;
        r += wx * rowR[c]!;
        g += wx * rowG[c]!;
        b += wx * rowB[c]!;
      }
      if (reducing) {
        let loR = 1, hiR = 0, loG = 1, hiG = 0, loB = 1, hiB = 0, loA = 1, hiA = 0;
        const cs = xw.coreStart[dx]! - xLo, ce = xw.coreEnd[dx]! - xLo;
        for (let c = cs; c < ce; c += 1) {
          const vr = rowR[c]!, vg = rowG[c]!, vb = rowB[c]!, va = rowA[c]!;
          if (vr < loR) loR = vr;
          if (vr > hiR) hiR = vr;
          if (vg < loG) loG = vg;
          if (vg > hiG) hiG = vg;
          if (vb < loB) loB = vb;
          if (vb > hiB) hiB = vb;
          if (va < loA) loA = va;
          if (va > hiA) hiA = va;
        }
        const rawA = a;
        a = bound(rawA, loA, hiA);
        if (a <= 0) continue;
        if (rawA > 0 && a !== rawA) {
          const scaleA = a / rawA;
          r *= scaleA; g *= scaleA; b *= scaleA;
        }
        r = Math.min(a, bound(r, loR, hiR));
        g = Math.min(a, bound(g, loG, hiG));
        b = Math.min(a, bound(b, loB, hiB));
      }
      sink(dstRow + dx, a, r, g, b);
    }
  }
}

function accumulateLanczos(source: RgbaImage, alpha: Float32Array | null, transform: LayoutTransform, sink: PixelSink): void {
  const { width: dw, height: dh } = transform.canvas;
  const xw = resampleLanczosAxisWeights(dw, source.width, transform.scale, transform.translateX);
  const yw = resampleLanczosAxisWeights(dh, source.height, transform.scale, transform.translateY);
  if (xw.hi < 0 || yw.hi < 0) return;
  if (alpha === null || isOpaqueRegion(alpha, source.width, xw.lo, xw.hi, yw.lo, yw.hi)) {
    accumulateLanczosOpaque(source, xw, yw, dw, dh, sink);
  } else {
    accumulateLanczosAlpha(source, alpha, xw, yw, dw, dh, sink);
  }
}

function snapAlpha(a: number): number {
  if (a < ALPHA_SNAP) return 0;
  if (a > 1 - ALPHA_SNAP) return 1;
  return a;
}

export interface ResampleCompositeInput {
  /** The cutout foreground (straight alpha; its own alpha channel is ignored). */
  readonly foreground: RgbaImage;
  /** The refined matte on the source grid. */
  readonly alpha: Float32Array;
  readonly transform: LayoutTransform;
}

export interface ResampleCompositeResult {
  /** Opaque composite on exact white; alpha bytes are 255. */
  readonly rgba: Uint8Array;
  /** The matte on the canvas grid, snapped so the core is exactly 1 and the background exactly 0. */
  readonly alpha: Float32Array;
  readonly size: Size;
}

export function resampleComposite(input: ResampleCompositeInput): ResampleCompositeResult {
  assertRgba(input.foreground, 'Foreground');
  assertPlane(input.alpha, input.foreground, 'Source alpha');
  const size = input.transform.canvas, pixels = size.width * size.height;
  const rgba = new Uint8Array(pixels * 4).fill(255), outAlpha = new Float32Array(pixels);
  accumulateLanczos(input.foreground, input.alpha, input.transform, (i, raw, r, g, b) => {
    const a = snapAlpha(raw);
    if (a === 0) return;
    outAlpha[i] = a;
    const white = 1 - a, p = i * 4;
    rgba[p] = encodeLinear(r + white);
    rgba[p + 1] = encodeLinear(g + white);
    rgba[p + 2] = encodeLinear(b + white);
  });
  return { rgba, alpha: outAlpha, size };
}

/**
 * The source resampled through the same transform with every pixel opaque:
 * the drift reference. Pixels outside the source get alpha byte 0.
 *
 * Pass `'tent'` when matching a saved-Look / `frameSubjectOnBackground` tent pass.
 */
export function resampleSourceOpaque(source: RgbaImage, transform: LayoutTransform, kernel: ResampleKernel = 'lanczos'): Uint8Array {
  assertRgba(source, 'Source');
  const rgba = new Uint8Array(transform.canvas.width * transform.canvas.height * 4);
  const write: PixelSink = (i, _alpha, r, g, b) => {
    const p = i * 4;
    rgba[p] = encodeLinear(r + 0);
    rgba[p + 1] = encodeLinear(g + 0);
    rgba[p + 2] = encodeLinear(b + 0);
    rgba[p + 3] = 255;
  };
  if (kernel === 'tent') accumulateTent(source, null, transform, write);
  else accumulateLanczos(source, null, transform, write);
  return rgba;
}


export function resampleFramingRgba(source: RgbaImage, transform: LayoutTransform, padding?: readonly [number, number, number]): Uint8Array {
  assertRgba(source, 'Source');
  const rgba = new Uint8Array(transform.canvas.width * transform.canvas.height * 4);
  const pad = padding?.map(channel => SRGB8_TO_LINEAR[channel]!);
  if (padding) {
    for (let p = 0; p < rgba.length; p += 4) {
      rgba[p] = padding[0]; rgba[p + 1] = padding[1]; rgba[p + 2] = padding[2]; rgba[p + 3] = 255;
    }
  }
  let alpha: Float32Array | null = null;
  for (let p = 3; p < source.data.length; p += 4) {
    if (source.data[p] === 255) continue;
    alpha = Float32Array.from({ length: source.width * source.height }, (_, index) => source.data[index * 4 + 3]! / 255);
    break;
  }
  accumulateTent(source, alpha, transform, (i, raw, r, g, b) => {
    const a = snapAlpha(raw);
    if (a === 0) return;
    const p = i * 4;
    rgba[p] = encodeLinear(pad ? r + (1 - a) * pad[0]! : r / a);
    rgba[p + 1] = encodeLinear(pad ? g + (1 - a) * pad[1]! : g / a);
    rgba[p + 2] = encodeLinear(pad ? b + (1 - a) * pad[2]! : b / a);
    rgba[p + 3] = pad ? 255 : Math.round(a * 255);
  }, true);
  return rgba;
}
