import { linearToSrgb, srgbToLinear } from '@/lib/color/color';
import { colorName } from '@/lib/shell/colorName';

import { ColoringPageCancelledError, PAINT_COLORS_MAX, PAINT_COLORS_MIN, type PaintPaletteEntry } from './coloringPageTypes';

export interface OklabImage {
  readonly width: number;
  readonly height: number;
  /** Per-pixel OKLab L (0..1), a (~-0.3..0.3), b (~-0.3..0.3). */
  readonly L: Float32Array;
  readonly a: Float32Array;
  readonly b: Float32Array;
  /** Per-pixel alpha (0..1). */
  readonly alpha: Float32Array;
}

export interface PaletteColorLab {
  readonly L: number;
  readonly a: number;
  readonly b: number;
  readonly r: number;
  readonly g: number;
  readonly bl: number;
  readonly hex: string;
}

const SRGB_TO_LIN = new Float32Array(256);
for (let i = 0; i < 256; i += 1) {
  SRGB_TO_LIN[i] = srgbToLinear(i / 255);
}

function linearToSrgbByte(v: number): number {
  const clamped = v <= 0 ? 0 : v >= 1 ? 1 : v;
  return Math.max(0, Math.min(255, Math.round(linearToSrgb(clamped) * 255)));
}

export function rgbBytesToOklab(rByte: number, gByte: number, bByte: number): [number, number, number] {
  const r = SRGB_TO_LIN[rByte & 255]!;
  const g = SRGB_TO_LIN[gByte & 255]!;
  const bl = SRGB_TO_LIN[bByte & 255]!;
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * bl);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * bl);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * bl);
  return [
    0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
  ];
}

export function oklabToRgbBytes(L: number, a: number, b: number): [number, number, number] {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;
  const r = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const bl = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s;
  return [linearToSrgbByte(r), linearToSrgbByte(g), linearToSrgbByte(bl)];
}

export function rgbBytesToHex(r: number, g: number, b: number): string {
  return '#'
    + r.toString(16).padStart(2, '0')
    + g.toString(16).padStart(2, '0')
    + b.toString(16).padStart(2, '0');
}

export function paletteColorFromOklab(L: number, a: number, b: number): PaletteColorLab {
  const [r, g, bl] = oklabToRgbBytes(L, a, b);
  return { L, a, b, r, g, bl, hex: rgbBytesToHex(r, g, bl) };
}

/** Area-averaged downsample to `maxEdge` on the long side, compositing transparent pixels over white paper. */
export function downsampleToWorkingOklab(
  rgba: Uint8Array | Uint8ClampedArray,
  srcW: number,
  srcH: number,
  maxEdge: number,
  signal?: AbortSignal,
): OklabImage {
  const longSide = Math.max(srcW, srcH);
  const scale = longSide > maxEdge ? maxEdge / longSide : 1;
  const width = Math.max(16, Math.round(srcW * scale));
  const height = Math.max(16, Math.round(srcH * scale));
  const n = width * height;
  const L = new Float32Array(n);
  const a = new Float32Array(n);
  const b = new Float32Array(n);
  const alpha = new Float32Array(n);

  const sx = srcW / width;
  const sy = srcH / height;

  for (let y = 0; y < height; y += 1) {
    if ((y & 63) === 0 && signal?.aborted) throw new ColoringPageCancelledError();
    const y0 = Math.floor(y * sy);
    const y1 = Math.max(y0 + 1, Math.min(srcH, Math.ceil((y + 1) * sy)));
    for (let x = 0; x < width; x += 1) {
      const x0 = Math.floor(x * sx);
      const x1 = Math.max(x0 + 1, Math.min(srcW, Math.ceil((x + 1) * sx)));
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let sa = 0;
      let count = 0;
      for (let py = y0; py < y1; py += 1) {
        let off = (py * srcW + x0) * 4;
        for (let px = x0; px < x1; px += 1, off += 4) {
          const av = rgba[off + 3]! / 255;
          // Composite onto clean white paper so transparent backgrounds stay white.
          sr += rgba[off]! * av + 255 * (1 - av);
          sg += rgba[off + 1]! * av + 255 * (1 - av);
          sb += rgba[off + 2]! * av + 255 * (1 - av);
          sa += av;
          count += 1;
        }
      }
      const inv = 1 / Math.max(1, count);
      const [lv, av2, bv] = rgbBytesToOklab(Math.round(sr * inv), Math.round(sg * inv), Math.round(sb * inv));
      const idx = y * width + x;
      L[idx] = lv;
      a[idx] = av2;
      b[idx] = bv;
      alpha[idx] = sa * inv;
    }
  }
  return { width, height, L, a, b, alpha };
}

/** Bilinearly resamples a single-channel 0..255 mask onto `dstW x dstH`. */
export function resampleMaskToWorking(
  mask: Uint8Array,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
): Uint8Array {
  if (srcW === dstW && srcH === dstH) return mask.slice();
  const out = new Uint8Array(dstW * dstH);
  for (let y = 0; y < dstH; y += 1) {
    const fy = ((y + 0.5) * srcH) / dstH - 0.5;
    const y0 = Math.max(0, Math.min(srcH - 1, Math.floor(fy)));
    const y1 = Math.min(srcH - 1, y0 + 1);
    const dy = Math.max(0, fy - y0);
    for (let x = 0; x < dstW; x += 1) {
      const fx = ((x + 0.5) * srcW) / dstW - 0.5;
      const x0 = Math.max(0, Math.min(srcW - 1, Math.floor(fx)));
      const x1 = Math.min(srcW - 1, x0 + 1);
      const dx = Math.max(0, fx - x0);
      const v00 = mask[y0 * srcW + x0]!;
      const v10 = mask[y0 * srcW + x1]!;
      const v01 = mask[y1 * srcW + x0]!;
      const v11 = mask[y1 * srcW + x1]!;
      const v = (v00 * (1 - dx) + v10 * dx) * (1 - dy) + (v01 * (1 - dx) + v11 * dx) * dy;
      out[y * dstW + x] = Math.round(v);
    }
  }
  return out;
}

/** Separable 1D Gaussian blur of a Float32Array plane. */
function gaussianBlurPlane(
  src: Float32Array,
  tmp: Float32Array,
  dst: Float32Array,
  width: number,
  height: number,
  sigma: number,
): void {
  const radius = Math.max(1, Math.min(20, Math.ceil(sigma * 2.2)));
  const kernel = new Float32Array(radius * 2 + 1);
  const inv2s2 = 1 / (2 * sigma * sigma);
  let sum = 0;
  for (let k = -radius; k <= radius; k += 1) {
    const w = Math.exp(-k * k * inv2s2);
    kernel[k + radius] = w;
    sum += w;
  }
  for (let i = 0; i < kernel.length; i += 1) kernel[i] = kernel[i]! / sum;

  // Horizontal
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      let acc = 0;
      for (let k = -radius; k <= radius; k += 1) {
        const cx = x + k < 0 ? 0 : x + k >= width ? width - 1 : x + k;
        acc += src[row + cx]! * kernel[k + radius]!;
      }
      tmp[row + x] = acc;
    }
  }
  // Vertical
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      let acc = 0;
      for (let k = -radius; k <= radius; k += 1) {
        const cy = y + k < 0 ? 0 : y + k >= height ? height - 1 : y + k;
        acc += tmp[cy * width + x]! * kernel[k + radius]!;
      }
      dst[row + x] = acc;
    }
  }
}

export interface RollingGuidanceOptions {
  readonly sigmaSpatial: number;
  readonly sigmaRange: number;
  readonly iterations: number;
  /** Optional binary wall mask (0 = background, >0 = distinct thing id) so smoothing never bleeds across things. */
  readonly thingWall: Uint8Array | null;
  /** Optional per-pixel protection (1 = verified face zone where detail stays gentler). */
  readonly protectMask: Uint8Array | null;
  /** Keep compact dark cavities inside subjects (eyes, dog nose/mouth, dark mug opening) sharp during initial blur. */
  readonly preserveSubjectDarkFeatures?: boolean;
  readonly signal?: AbortSignal;
}

/**
 * Generator stepper for the Separable Rolling Guidance Filter in OKLab space.
 * Yields between passes (~15-20 ms slices) so the worker can dequeue `{ kind: 'cancel' }`
 * immediately while keeping 100% shared math with synchronous callers.
 */
export function* rollingGuidanceSmoothSteps(
  img: OklabImage,
  options: RollingGuidanceOptions,
): Generator<number, OklabImage, void> {
  const { width, height, L, a, b, alpha } = img;
  const n = width * height;
  const { sigmaSpatial, sigmaRange, iterations, thingWall, protectMask, preserveSubjectDarkFeatures, signal } = options;

  let curL = new Float32Array(n);
  let curA = new Float32Array(n);
  let curB = new Float32Array(n);
  const tmp = new Float32Array(n);

  // Initial coarse Gaussian removes fine texture (grass, knit weave, fur strands, skin pores, grain).
  gaussianBlurPlane(L, tmp, curL, width, height, sigmaSpatial);
  gaussianBlurPlane(a, tmp, curA, width, height, sigmaSpatial);
  gaussianBlurPlane(b, tmp, curB, width, height, sigmaSpatial);
  if (signal?.aborted) throw new ColoringPageCancelledError();
  yield 0.15;

  // Keep verified faces AND high-contrast compact dark features inside subjects (dog eyes/nose/mouth,
  // dark mug interior rim) gently smoothed so they never dissolve before bilateral recovery.
  const needsGentle = Boolean(protectMask) || Boolean(preserveSubjectDarkFeatures && thingWall);
  if (needsGentle) {
    const gentleL = new Float32Array(n);
    const gentleA = new Float32Array(n);
    const gentleB = new Float32Array(n);
    const smallSigma = Math.max(1.2, Math.min(2.0, sigmaSpatial * 0.38));
    gaussianBlurPlane(L, tmp, gentleL, width, height, smallSigma);
    gaussianBlurPlane(a, tmp, gentleA, width, height, smallSigma);
    gaussianBlurPlane(b, tmp, gentleB, width, height, smallSigma);
    for (let i = 0; i < n; i += 1) {
      if (protectMask?.[i]) {
        curL[i] = gentleL[i]!;
        curA[i] = gentleA[i]!;
        curB[i] = gentleB[i]!;
      } else if (preserveSubjectDarkFeatures && thingWall && thingWall[i]! > 0) {
        // Only preserve genuine dark cavities/eyes/noses/rims markedly darker than local blur, not mid-tone fur.
        const darkDip = curL[i]! - gentleL[i]!;
        if (gentleL[i]! < 0.34 && darkDip > 0.11) {
          curL[i] = gentleL[i]!;
          curA[i] = gentleA[i]!;
          curB[i] = gentleB[i]!;
        }
      }
    }
  }

  if (signal?.aborted) throw new ColoringPageCancelledError();
  yield 0.25;

  const radius = Math.max(2, Math.min(14, Math.ceil(sigmaSpatial * 1.6)));
  const spatialW = new Float32Array(radius * 2 + 1);
  const inv2ss = 1 / (2 * sigmaSpatial * sigmaSpatial);
  for (let k = -radius; k <= radius; k += 1) {
    spatialW[k + radius] = Math.exp(-k * k * inv2ss);
  }
  const inv2sr = 1 / (2 * sigmaRange * sigmaRange);
  // Stronger chroma weight keeps hue edges (white sneaker vs baby-blue sole, green sofa vs cream wall) razor sharp.
  const chromaScale = 2.85;

  const hL = new Float32Array(n);
  const hA = new Float32Array(n);
  const hB = new Float32Array(n);
  let nextL = new Float32Array(n);
  let nextA = new Float32Array(n);
  let nextB = new Float32Array(n);

  const totalPasses = iterations * 2;
  let passIdx = 0;

  for (let iter = 0; iter < iterations; iter += 1) {
    if (signal?.aborted) throw new ColoringPageCancelledError();
    const rangeMul = iter === iterations - 1 ? 1.4 : 1.0;
    const effInv2sr = inv2sr * rangeMul;

    // Horizontal joint bilateral pass (guide = cur, value = original L/a/b).
    for (let y = 0; y < height; y += 1) {
      if ((y & 63) === 0 && signal?.aborted) throw new ColoringPageCancelledError();
      const row = y * width;
      for (let x = 0; x < width; x += 1) {
        const idx = row + x;
        const gL = curL[idx]!;
        const gA = curA[idx]!;
        const gB = curB[idx]!;
        const wall = thingWall ? thingWall[idx]! : 0;
        const localR = protectMask?.[idx] ? Math.max(2, radius >> 1) : radius;
        let wSum = 0;
        let accL = 0;
        let accA = 0;
        let accB = 0;
        const xMin = Math.max(0, x - localR);
        const xMax = Math.min(width - 1, x + localR);
        for (let nx = xMin; nx <= xMax; nx += 1) {
          const nIdx = row + nx;
          if (thingWall && thingWall[nIdx] !== wall) continue;
          const dL = curL[nIdx]! - gL;
          const dA = (curA[nIdx]! - gA) * chromaScale;
          const dB = (curB[nIdx]! - gB) * chromaScale;
          const dist2 = dL * dL + dA * dA + dB * dB;
          const w = spatialW[nx - x + radius]! * Math.exp(-dist2 * effInv2sr);
          wSum += w;
          accL += L[nIdx]! * w;
          accA += a[nIdx]! * w;
          accB += b[nIdx]! * w;
        }
        const invW = wSum > 1e-8 ? 1 / wSum : 0;
        hL[idx] = invW ? accL * invW : L[idx]!;
        hA[idx] = invW ? accA * invW : a[idx]!;
        hB[idx] = invW ? accB * invW : b[idx]!;
      }
    }
    passIdx += 1;
    if (signal?.aborted) throw new ColoringPageCancelledError();
    yield 0.25 + (0.75 * passIdx) / totalPasses;

    // Vertical joint bilateral pass (guide = cur, value = hL/hA/hB).
    for (let y = 0; y < height; y += 1) {
      if ((y & 63) === 0 && signal?.aborted) throw new ColoringPageCancelledError();
      const row = y * width;
      for (let x = 0; x < width; x += 1) {
        const idx = row + x;
        const gL = curL[idx]!;
        const gA = curA[idx]!;
        const gB = curB[idx]!;
        const wall = thingWall ? thingWall[idx]! : 0;
        const localR = protectMask?.[idx] ? Math.max(2, radius >> 1) : radius;
        let wSum = 0;
        let accL = 0;
        let accA = 0;
        let accB = 0;
        const yMin = Math.max(0, y - localR);
        const yMax = Math.min(height - 1, y + localR);
        for (let ny = yMin; ny <= yMax; ny += 1) {
          const nIdx = ny * width + x;
          if (thingWall && thingWall[nIdx] !== wall) continue;
          const dL = curL[nIdx]! - gL;
          const dA = (curA[nIdx]! - gA) * chromaScale;
          const dB = (curB[nIdx]! - gB) * chromaScale;
          const dist2 = dL * dL + dA * dA + dB * dB;
          const w = spatialW[ny - y + radius]! * Math.exp(-dist2 * effInv2sr);
          wSum += w;
          accL += hL[nIdx]! * w;
          accA += hA[nIdx]! * w;
          accB += hB[nIdx]! * w;
        }
        const invW = wSum > 1e-8 ? 1 / wSum : 0;
        nextL[idx] = invW ? accL * invW : hL[idx]!;
        nextA[idx] = invW ? accA * invW : hA[idx]!;
        nextB[idx] = invW ? accB * invW : hB[idx]!;
      }
    }

    const tL = curL; curL = nextL; nextL = tL;
    const tA = curA; curA = nextA; nextA = tA;
    const tB = curB; curB = nextB; nextB = tB;

    passIdx += 1;
    if (signal?.aborted) throw new ColoringPageCancelledError();
    yield 0.25 + (0.75 * passIdx) / totalPasses;
  }

  return { width, height, L: curL, a: curA, b: curB, alpha };
}

export function rollingGuidanceSmooth(img: OklabImage, options: RollingGuidanceOptions): OklabImage {
  const gen = rollingGuidanceSmoothSteps(img, options);
  while (true) {
    const step = gen.next();
    if (step.done) return step.value;
  }
}

/** Perceptual OKLab squared distance with balanced chroma weighting. */
export function oklabDistSq(l1: number, a1: number, b1: number, l2: number, a2: number, b2: number): number {
  const dL = l1 - l2;
  const da = (a1 - a2) * 2.1;
  const db = (b1 - b2) * 2.1;
  return dL * dL + da * da + db * db;
}

/**
 * Generator stepper for deterministic harmonious OKLab K-Means++ palette quantization.
 * Yields between seeding, Lloyd iterations, and pixel assignment so worker cancellation stays immediate.
 */
export function* quantizeOklabPaletteSteps(
  smoothed: OklabImage,
  requestedColors: number,
  options: Readonly<{
    activeMask: Uint8Array | null;
    subjectMask: Uint8Array | null;
    enforceDistinct: boolean;
    signal?: AbortSignal;
  }>,
): Generator<number, { readonly labels: Int32Array; readonly palette: PaletteColorLab[] }, void> {
  const { width, height, L, a, b } = smoothed;
  const n = width * height;
  const kTarget = Math.max(2, Math.min(32, Math.round(requestedColors)));
  const { activeMask, subjectMask, enforceDistinct, signal } = options;

  // Deterministic spatially-stratified sampling (up to ~16,000 pixels) for fast, repeatable clustering.
  const stride = Math.max(1, Math.floor(Math.sqrt(n / 16_000)));
  const sampleIdx: number[] = [];
  const sampleW: number[] = [];
  for (let y = stride >> 1; y < height; y += stride) {
    for (let x = stride >> 1; x < width; x += stride) {
      const idx = y * width + x;
      if (activeMask && !activeMask[idx]) continue;
      const chroma = Math.hypot(a[idx]!, b[idx]!);
      const isSub = subjectMask ? (subjectMask[idx]! >= 128 ? 1 : 0) : 0;
      const weight = (1 + isSub * 1.7) * (1 + Math.min(1.6, chroma * 6.5));
      sampleIdx.push(idx);
      sampleW.push(weight);
    }
  }

  if (sampleIdx.length === 0) {
    const white: PaletteColorLab = { L: 1, a: 0, b: 0, r: 255, g: 255, bl: 255, hex: '#ffffff' };
    const labels = new Int32Array(n).fill(-1);
    return { labels, palette: [white] };
  }

  const m = sampleIdx.length;
  const cL = new Float64Array(kTarget);
  const cA = new Float64Array(kTarget);
  const cB = new Float64Array(kTarget);

  let firstSeed = sampleIdx[0]!;
  let bestStartScore = -1;
  for (let i = 0; i < m; i += 1) {
    const idx = sampleIdx[i]!;
    const score = sampleW[i]! * (0.4 + L[idx]!);
    if (score > bestStartScore) {
      bestStartScore = score;
      firstSeed = idx;
    }
  }
  cL[0] = L[firstSeed]!;
  cA[0] = a[firstSeed]!;
  cB[0] = b[firstSeed]!;

  // Deterministic farthest-weighted K-Means++ seeding with tight floor so subtle tonal steps survive at 14-24 colors.
  const seedMinD2 = enforceDistinct
    ? (kTarget >= 20 ? 0.00003 : kTarget >= 14 ? 0.00005 : 0.00009)
    : 0.00012;
  const minD2 = new Float64Array(m).fill(Infinity);
  let kActual = 1;
  for (let c = 1; c < kTarget; c += 1) {
    let bestI = -1;
    let bestVal = 0;
    const prevL = cL[c - 1]!;
    const prevA = cA[c - 1]!;
    const prevB = cB[c - 1]!;
    for (let i = 0; i < m; i += 1) {
      const idx = sampleIdx[i]!;
      const d2 = oklabDistSq(L[idx]!, a[idx]!, b[idx]!, prevL, prevA, prevB);
      if (d2 < minD2[i]!) minD2[i] = d2;
      const val = minD2[i]! * sampleW[i]!;
      if (val > bestVal) {
        bestVal = val;
        bestI = i;
      }
    }
    if (bestI < 0 || minD2[bestI]! < seedMinD2) break;
    const pick = sampleIdx[bestI]!;
    cL[c] = L[pick]!;
    cA[c] = a[pick]!;
    cB[c] = b[pick]!;
    kActual += 1;
  }

  if (signal?.aborted) throw new ColoringPageCancelledError();
  yield 0.2;

  // Lloyd refinement (16 iterations on samples).
  const sumL = new Float64Array(kActual);
  const sumA = new Float64Array(kActual);
  const sumB = new Float64Array(kActual);
  const sumW = new Float64Array(kActual);

  for (let iter = 0; iter < 16; iter += 1) {
    if (signal?.aborted) throw new ColoringPageCancelledError();
    sumL.fill(0);
    sumA.fill(0);
    sumB.fill(0);
    sumW.fill(0);
    for (let i = 0; i < m; i += 1) {
      const idx = sampleIdx[i]!;
      const lv = L[idx]!;
      const av = a[idx]!;
      const bv = b[idx]!;
      let bestC = 0;
      let bestD = Infinity;
      for (let c = 0; c < kActual; c += 1) {
        const d = oklabDistSq(lv, av, bv, cL[c]!, cA[c]!, cB[c]!);
        if (d < bestD) { bestD = d; bestC = c; }
      }
      const w = sampleW[i]!;
      sumL[bestC] = sumL[bestC]! + lv * w;
      sumA[bestC] = sumA[bestC]! + av * w;
      sumB[bestC] = sumB[bestC]! + bv * w;
      sumW[bestC] = sumW[bestC]! + w;
    }
    let maxShift = 0;
    for (let c = 0; c < kActual; c += 1) {
      const w = sumW[c]!;
      if (w <= 0) continue;
      const nl = sumL[c]! / w;
      const na = sumA[c]! / w;
      const nb = sumB[c]! / w;
      const shift = oklabDistSq(nl, na, nb, cL[c]!, cA[c]!, cB[c]!);
      if (shift > maxShift) maxShift = shift;
      cL[c] = nl;
      cA[c] = na;
      cB[c] = nb;
    }
    if ((iter & 3) === 3) {
      if (signal?.aborted) throw new ColoringPageCancelledError();
      yield 0.2 + ((iter + 1) / 16) * 0.5;
    }
    if (maxShift < 1e-6) break;
  }

  // Merge only genuinely near-duplicate centroids, scaling separation with `kTarget` so requesting
  // 14 or 24 colors produces distinct shades instead of collapsing down to ~10.
  let centroids: Array<{ L: number; a: number; b: number; weight: number }> = [];
  for (let c = 0; c < kActual; c += 1) {
    if (sumW[c]! > 0) centroids.push({ L: cL[c]!, a: cA[c]!, b: cB[c]!, weight: sumW[c]! });
  }
  if (enforceDistinct && centroids.length > PAINT_COLORS_MIN) {
    const minSepSq = kTarget >= 20 ? 0.00012 : kTarget >= 14 ? 0.00022 : 0.00042;
    let merged = true;
    while (merged && centroids.length > PAINT_COLORS_MIN) {
      merged = false;
      let bestI = -1;
      let bestJ = -1;
      let bestD = minSepSq;
      for (let i = 0; i < centroids.length; i += 1) {
        for (let j = i + 1; j < centroids.length; j += 1) {
          const d = oklabDistSq(centroids[i]!.L, centroids[i]!.a, centroids[i]!.b, centroids[j]!.L, centroids[j]!.a, centroids[j]!.b);
          if (d < bestD) { bestD = d; bestI = i; bestJ = j; }
        }
      }
      if (bestI >= 0 && bestJ >= 0) {
        const ci = centroids[bestI]!;
        const cj = centroids[bestJ]!;
        const w = ci.weight + cj.weight;
        centroids[bestI] = {
          L: (ci.L * ci.weight + cj.L * cj.weight) / w,
          a: (ci.a * ci.weight + cj.a * cj.weight) / w,
          b: (ci.b * ci.weight + cj.b * cj.weight) / w,
          weight: w,
        };
        centroids.splice(bestJ, 1);
        merged = true;
      }
    }
  }

  // Harmonize very light near-neutral whites toward crisp paper-friendly ivory/white,
  // and sort palette cleanly from lightest to darkest (with hue grouping) like a real paint box.
  centroids = centroids.map((c) => {
    const chroma = Math.hypot(c.a, c.b);
    if (c.L > 0.94 && chroma < 0.018) return { ...c, L: Math.min(0.985, c.L + 0.015), a: c.a * 0.4, b: c.b * 0.4 };
    return c;
  });
  centroids.sort((u, v) => {
    const cu = Math.hypot(u.a, u.b) < 0.025 ? 0 : 1;
    const cv = Math.hypot(v.a, v.b) < 0.025 ? 0 : 1;
    if (cu !== cv) return cu - cv;
    if (cu === 0) return v.L - u.L;
    const hu = (Math.atan2(u.b, u.a) + Math.PI * 2) % (Math.PI * 2);
    const hv = (Math.atan2(v.b, v.a) + Math.PI * 2) % (Math.PI * 2);
    const bucketU = Math.floor(hu / (Math.PI / 3));
    const bucketV = Math.floor(hv / (Math.PI / 3));
    if (bucketU !== bucketV) return bucketU - bucketV;
    return v.L - u.L;
  });

  const palette: PaletteColorLab[] = centroids.map((c) => paletteColorFromOklab(c.L, c.a, c.b));
  if (signal?.aborted) throw new ColoringPageCancelledError();
  yield 0.8;

  // Assign every active pixel to its nearest palette entry.
  const labels = new Int32Array(n).fill(-1);
  const pLen = palette.length;
  for (let i = 0; i < n; i += 1) {
    if (activeMask && !activeMask[i]) continue;
    const lv = L[i]!;
    const av = a[i]!;
    const bv = b[i]!;
    let bestC = 0;
    let bestD = Infinity;
    for (let c = 0; c < pLen; c += 1) {
      const pc = palette[c]!;
      const d = oklabDistSq(lv, av, bv, pc.L, pc.a, pc.b);
      if (d < bestD) { bestD = d; bestC = c; }
    }
    labels[i] = bestC;
  }

  return { labels, palette };
}

export function quantizeOklabPalette(
  smoothed: OklabImage,
  requestedColors: number,
  options: Readonly<{
    activeMask: Uint8Array | null;
    subjectMask: Uint8Array | null;
    enforceDistinct: boolean;
    signal?: AbortSignal;
  }>,
): { readonly labels: Int32Array; readonly palette: PaletteColorLab[] } {
  const gen = quantizeOklabPaletteSteps(smoothed, requestedColors, options);
  while (true) {
    const step = gen.next();
    if (step.done) return step.value;
  }
}

/** Natural painter synonym pools so duplicate base names from `colorName` become distinct artist paint names. */
const PAINT_NAME_SYNONYMS: Readonly<Record<string, readonly string[]>> = {
  brown: ['Mocha', 'Walnut', 'Umber', 'Cocoa', 'Sienna', 'Chestnut', 'Hazel', 'Espresso'],
  orange: ['Apricot', 'Caramel', 'Terracotta', 'Ochre', 'Cinnamon', 'Amber', 'Rust', 'Copper'],
  beige: ['Warm sand', 'Linen', 'Oat', 'Buff', 'Stone', 'Wheat', 'Parchment', 'Taupe'],
  cream: ['Ivory', 'Vanilla', 'Eggshell', 'Chalk', 'Pearl', 'Butter', 'Champagne'],
  gray: ['Silver gray', 'Stone', 'Ash', 'Pewter', 'Dove gray', 'Slate', 'Charcoal', 'Smoke'],
  grey: ['Silver gray', 'Stone', 'Ash', 'Pewter', 'Dove gray', 'Slate', 'Charcoal', 'Smoke'],
  peach: ['Blush', 'Apricot', 'Melon', 'Shell pink', 'Sand', 'Warm cream'],
  pink: ['Rose', 'Blush pink', 'Coral', 'Dusty rose', 'Berry pink', 'Salmon'],
  red: ['Terracotta', 'Brick red', 'Crimson', 'Mahogany', 'Burgundy', 'Rust'],
  yellow: ['Straw', 'Honey', 'Golden ochre', 'Butter', 'Mustard', 'Lemon'],
  olive: ['Moss green', 'Sage', 'Khaki', 'Lichen', 'Fern', 'Army green'],
  green: ['Sage green', 'Forest green', 'Moss green', 'Leaf green', 'Pine', 'Eucalyptus', 'Mint'],
  teal: ['Seafoam', 'Turquoise', 'Deep teal', 'Aqua', 'Jade', 'Spruce'],
  blue: ['Sky blue', 'Slate blue', 'Steel blue', 'Denim blue', 'Powder blue', 'Cobalt', 'Harbor blue', 'Navy'],
  navy: ['Midnight blue', 'Indigo', 'Deep slate', 'Prussian blue'],
  purple: ['Lavender', 'Plum', 'Violet', 'Mauve', 'Mulberry', 'Eggplant'],
  white: ['Ivory', 'Off-white', 'Snow', 'Porcelain', 'Alabaster'],
  black: ['Charcoal', 'Soft black', 'Ink', 'Obsidian', 'Graphite'],
};

/**
 * Deduplicates human color names returned by `@/lib/shell/colorName` across a Paint-by-Numbers palette,
 * assigning natural lightness qualifiers ("Pale brown", "Deep brown") and painter synonyms ("Mocha", "Walnut")
 * so every swatch in the key has a distinct, plain color name.
 */
export function deduplicatePaintNames(
  hexes: readonly string[],
  baseNameFn: (hex: string) => string,
): string[] {
  const lightness = hexes.map((hex) => {
    const raw = hex.replace(/^#/, '');
    const r = parseInt(raw.slice(0, 2), 16) || 0;
    const g = parseInt(raw.slice(2, 4), 16) || 0;
    const b = parseInt(raw.slice(4, 6), 16) || 0;
    return rgbBytesToOklab(r, g, b)[0];
  });
  const rawNames = hexes.map((hex) => baseNameFn(hex) || 'Gray');

  const byName = new Map<string, number[]>();
  rawNames.forEach((name, i) => {
    const list = byName.get(name) ?? [];
    list.push(i);
    byName.set(name, list);
  });

  const finalNames = [...rawNames];
  for (const [base, indices] of byName) {
    if (indices.length <= 1) continue;
    const sorted = [...indices].sort((u, v) => lightness[v]! - lightness[u]!);
    const stripped = base.replace(/^(Light|Pale|Soft|Dark|Deep|Mid|Warm|Cool|Grayish)\s+/i, '');
    const lowerStripped = stripped.charAt(0).toLowerCase() + stripped.slice(1);
    const qualifiers = sorted.length === 2
      ? ['Light ', 'Deep ']
      : sorted.length === 3
        ? ['Pale ', '', 'Deep ']
        : ['Pale ', 'Light ', 'Mid ', 'Deep ', 'Dark '];
    sorted.forEach((idx, rank) => {
      const q = qualifiers[rank];
      if (q !== undefined) {
        finalNames[idx] = q === '' ? base : `${q}${lowerStripped}`;
      } else {
        finalNames[idx] = base;
      }
    });
  }

  const used = new Set<string>();
  for (let i = 0; i < finalNames.length; i += 1) {
    const name = finalNames[i]!;
    if (!used.has(name)) {
      used.add(name);
      continue;
    }
    const lower = name.toLowerCase();
    let replacement: string | null = null;
    for (const [key, pool] of Object.entries(PAINT_NAME_SYNONYMS)) {
      if (lower.includes(key)) {
        const unused = pool.find((candidate) => !used.has(candidate));
        if (unused) {
          replacement = unused;
          break;
        }
      }
    }
    if (!replacement) {
      const prefixes = ['Soft ', 'Warm ', 'Muted ', 'Rich ', 'Deep ', 'Pale ', 'Dark '];
      const base = name.replace(/^(Light|Pale|Soft|Dark|Deep|Mid|Warm|Cool|Muted|Rich|Grayish)\s+/i, '');
      const baseLow = base.charAt(0).toLowerCase() + base.slice(1);
      replacement = prefixes.map((p) => `${p}${baseLow}`).find((cand) => !used.has(cand))
        ?? `Shade ${(i + 1).toString()} ${baseLow}`;
    }
    finalNames[i] = replacement;
    used.add(replacement);
  }

  return finalNames;
}

/** Builds the final numbered paint palette using `@/lib/shell/colorName` with distinct painter deduplication. */
export function buildNamedPaintPalette(
  palette: readonly PaletteColorLab[],
  areaShares: readonly number[],
  baseNameFn: (hex: string) => string = colorName,
): PaintPaletteEntry[] {
  const names = deduplicatePaintNames(palette.map((c) => c.hex), baseNameFn);

  return palette.map((c, i) => ({
    number: i + 1,
    hex: c.hex,
    name: names[i]!,
    areaShare: areaShares[i] ?? 0,
  }));
}

/** Clamps Paint-by-Numbers color count to the contract range 8..24. */
export function clampPaintColorCount(value: number): number {
  if (!Number.isFinite(value)) return 14;
  return Math.max(PAINT_COLORS_MIN, Math.min(PAINT_COLORS_MAX, Math.round(value)));
}

/** Renders the small finished-color thumbnail RGBA from the final region-color map. */
export function renderReferenceThumbnail(
  colorLabels: Int32Array,
  srcW: number,
  srcH: number,
  palette: readonly PaletteColorLab[],
  maxEdge = 240,
): { readonly width: number; readonly height: number; readonly rgba: Uint8Array } {
  const longSide = Math.max(srcW, srcH);
  const scale = longSide > maxEdge ? maxEdge / longSide : 1;
  const width = Math.max(24, Math.round(srcW * scale));
  const height = Math.max(24, Math.round(srcH * scale));
  const rgba = new Uint8Array(width * height * 4);
  const sx = srcW / width;
  const sy = srcH / height;

  for (let y = 0; y < height; y += 1) {
    const y0 = Math.floor(y * sy);
    const y1 = Math.max(y0 + 1, Math.min(srcH, Math.ceil((y + 1) * sy)));
    for (let x = 0; x < width; x += 1) {
      const x0 = Math.floor(x * sx);
      const x1 = Math.max(x0 + 1, Math.min(srcW, Math.ceil((x + 1) * sx)));
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let count = 0;
      for (let py = y0; py < y1; py += 1) {
        const row = py * srcW;
        for (let px = x0; px < x1; px += 1) {
          const cid = colorLabels[row + px]!;
          if (cid >= 0 && cid < palette.length) {
            const p = palette[cid]!;
            sr += p.r;
            sg += p.g;
            sb += p.bl;
          } else {
            sr += 255;
            sg += 255;
            sb += 255;
          }
          count += 1;
        }
      }
      const inv = 1 / Math.max(1, count);
      const out = (y * width + x) * 4;
      rgba[out] = Math.round(sr * inv);
      rgba[out + 1] = Math.round(sg * inv);
      rgba[out + 2] = Math.round(sb * inv);
      rgba[out + 3] = 255;
    }
  }

  return { width, height, rgba };
}
