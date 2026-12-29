/**
 * A picture in a new size, sharp and without rings: the plain way of the engine's `resampleRgbaCatmullRom` (detailTransfer.ts),
 * number for number. That file belongs to approved methods and reaches the whole engine, so the box cannot read it;
 * `place.test.ts` fails when the two differ.
 */
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';

export interface Rgba { readonly width: number; readonly height: number; readonly data: Uint8Array }

const LINEAR_BUCKETS = 4096;
const LINEAR_TO_SRGB8 = Uint8Array.from({ length: LINEAR_BUCKETS + 1 }, (_, i) => encodeLinear(i / LINEAR_BUCKETS));

function linearToSrgb8Fast(value: number): number {
  if (!(value > 0)) return 0;
  if (value >= 1) return 255;
  return LINEAR_TO_SRGB8[Math.round(value * LINEAR_BUCKETS)] ?? encodeLinear(value);
}

function clamp01(value: number): number {
  return value <= 0 ? 0 : value >= 1 ? 1 : value;
}

function catmullRomWeights(t: number): readonly [number, number, number, number] {
  const t2 = t * t;
  const t3 = t2 * t;
  return [
    -0.5 * t + t2 - 0.5 * t3,
    1 - 2.5 * t2 + 1.5 * t3,
    0.5 * t + 2 * t2 - 1.5 * t3,
    -0.5 * t2 + 0.5 * t3,
  ];
}

function clampCubicSample(
  arr: Float32Array,
  i0: number,
  i1: number,
  i2: number,
  i3: number,
  w0: number,
  w1: number,
  w2: number,
  w3: number,
): number {
  const v0 = arr[i0]!;
  const v1 = arr[i1]!;
  const v2 = arr[i2]!;
  const v3 = arr[i3]!;
  // When the neighbourhood is flat, the clamp already forces the exact shared value.
  if (v0 === v1 && v0 === v2 && v0 === v3) return v0;
  const raw = v0 * w0 + v1 * w1 + v2 * w2 + v3 * w3;
  const lo = Math.min(v0, v1, v2, v3);
  const hi = Math.max(v0, v1, v2, v3);
  return raw < lo ? lo : raw > hi ? hi : raw;
}

export function resample(source: Rgba, targetWidth: number, targetHeight: number): Rgba {
  if (
    !Number.isSafeInteger(targetWidth)
    || !Number.isSafeInteger(targetHeight)
    || targetWidth < 1
    || targetHeight < 1
    || source.width < 1
    || source.height < 1
    || source.data.length !== source.width * source.height * 4
  ) {
    throw new RangeError('Invalid resample dimensions or buffer length.');
  }
  if (source.width === targetWidth && source.height === targetHeight) {
    return { width: targetWidth, height: targetHeight, data: source.data.slice() };
  }
  const srcW = source.width;
  const srcH = source.height;
  const srcCount = srcW * srcH;
  const premulR = new Float32Array(srcCount);
  const premulG = new Float32Array(srcCount);
  const premulB = new Float32Array(srcCount);
  const alpha = new Float32Array(srcCount);
  for (let i = 0; i < srcCount; i += 1) {
    const p = i * 4;
    const a = source.data[p + 3]! / 255;
    premulR[i] = SRGB8_TO_LINEAR[source.data[p]!]! * a;
    premulG[i] = SRGB8_TO_LINEAR[source.data[p + 1]!]! * a;
    premulB[i] = SRGB8_TO_LINEAR[source.data[p + 2]!]! * a;
    alpha[i] = a;
  }

  const cxIdx = new Int32Array(targetWidth * 4);
  const cxW = new Float32Array(targetWidth * 4);
  const invScaleX = srcW / targetWidth;
  const invScaleY = srcH / targetHeight;
  for (let x = 0; x < targetWidth; x += 1) {
    const u = (x + 0.5) * invScaleX - 0.5;
    const ix = Math.floor(u);
    const [w0, w1, w2, w3] = catmullRomWeights(u - ix);
    const base = x * 4;
    cxIdx[base] = Math.max(0, Math.min(srcW - 1, ix - 1));
    cxIdx[base + 1] = Math.max(0, Math.min(srcW - 1, ix));
    cxIdx[base + 2] = Math.max(0, Math.min(srcW - 1, ix + 1));
    cxIdx[base + 3] = Math.max(0, Math.min(srcW - 1, ix + 2));
    cxW[base] = w0;
    cxW[base + 1] = w1;
    cxW[base + 2] = w2;
    cxW[base + 3] = w3;
  }

  const vertR = new Float32Array(srcW);
  const vertG = new Float32Array(srcW);
  const vertB = new Float32Array(srcW);
  const vertA = new Float32Array(srcW);
  const out = new Uint8Array(targetWidth * targetHeight * 4);

  for (let y = 0; y < targetHeight; y += 1) {
    const v = (y + 0.5) * invScaleY - 0.5;
    const iy = Math.floor(v);
    const [wy0, wy1, wy2, wy3] = catmullRomWeights(v - iy);
    const r0 = Math.max(0, Math.min(srcH - 1, iy - 1)) * srcW;
    const r1 = Math.max(0, Math.min(srcH - 1, iy)) * srcW;
    const r2 = Math.max(0, Math.min(srcH - 1, iy + 1)) * srcW;
    const r3 = Math.max(0, Math.min(srcH - 1, iy + 2)) * srcW;

    for (let sx = 0; sx < srcW; sx += 1) {
      vertR[sx] = clampCubicSample(premulR, r0 + sx, r1 + sx, r2 + sx, r3 + sx, wy0, wy1, wy2, wy3);
      vertG[sx] = clampCubicSample(premulG, r0 + sx, r1 + sx, r2 + sx, r3 + sx, wy0, wy1, wy2, wy3);
      vertB[sx] = clampCubicSample(premulB, r0 + sx, r1 + sx, r2 + sx, r3 + sx, wy0, wy1, wy2, wy3);
      vertA[sx] = clampCubicSample(alpha, r0 + sx, r1 + sx, r2 + sx, r3 + sx, wy0, wy1, wy2, wy3);
    }

    const dstRow = y * targetWidth * 4;
    for (let x = 0; x < targetWidth; x += 1) {
      const base = x * 4;
      const c0 = cxIdx[base]!;
      const c1 = cxIdx[base + 1]!;
      const c2 = cxIdx[base + 2]!;
      const c3 = cxIdx[base + 3]!;
      const cw0 = cxW[base]!;
      const cw1 = cxW[base + 1]!;
      const cw2 = cxW[base + 2]!;
      const cw3 = cxW[base + 3]!;

      const a = clamp01(clampCubicSample(vertA, c0, c1, c2, c3, cw0, cw1, cw2, cw3));
      const a8 = Math.round(a * 255);
      const dst = dstRow + x * 4;
      if (a8 === 0 || a <= 1e-6) {
        out[dst + 3] = 0;
        continue;
      }
      const invA = 1 / a;
      out[dst] = linearToSrgb8Fast(clampCubicSample(vertR, c0, c1, c2, c3, cw0, cw1, cw2, cw3) * invA);
      out[dst + 1] = linearToSrgb8Fast(clampCubicSample(vertG, c0, c1, c2, c3, cw0, cw1, cw2, cw3) * invA);
      out[dst + 2] = linearToSrgb8Fast(clampCubicSample(vertB, c0, c1, c2, c3, cw0, cw1, cw2, cw3) * invA);
      out[dst + 3] = a8;
    }
  }

  return { width: targetWidth, height: targetHeight, data: out };
}
