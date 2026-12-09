import { inpaintDetailed } from '@/lib/patchMatch';
import { screenedPoissonBlend } from '@/lib/automation/generalImage/screenedPoissonBlend';
import type { GuidedPatchReplay, PixelRect, Raster, RgbCrop } from '@/lib/automation/generalImage/layerProgramTypes';

/**
 * LaMa (and a paid regional draft) gets the shading of a removed area right but smooths its grain: on wood, cardboard
 * and fabric its high-frequency error is several times its low-frequency error. This fill keeps the guide's low
 * frequencies, takes the high frequencies from the clean surround by PatchMatch, and corrects the seam with a
 * linear-light screened Poisson solve. Pure and deterministic; it writes only hole pixels.
 */
export const GUIDED_PATCH_FILL = Object.freeze({
  /** Gaussian sigma (px) that splits shading (kept from the guide) from grain (taken from the surround). */
  sigma: 3.5,
  /** Surround collar around the hole box: 0.75 x the hole's long side, clamped. */
  collarPx: Object.freeze({ min: 16, max: 64 }),
  /** Above these sizes PatchMatch costs more than a candidate is worth. */
  maxHolePixels: 120_000,
  maxWindowPixels: 600_000,
  /** Surround pixels whose gradient exceeds this multiple of the surround p95 (hardware, labels, edges) never source. */
  gradientClampP95: 2,
  /** A surround whose grain is weaker than this (sRGB levels, high-pass std) is plain: no candidate. */
  minSurroundGrain: 3,
  /** The guide must have lost texture: hole grain below this fraction of the surround grain. */
  maxGuideTextureRatio: 0.6,
  /** The fill must restore at least this much of the surround grain. */
  minFillTextureRatio: 0.7,
  /** Mean low-frequency drift from the guide inside the hole (sRGB levels) above which the fill is refused. */
  maxShadingDrift: 4,
  /**
   * Beside an excluded neighbour the fill is shifted to the unprotected ring and the drift is measured before that
   * shift; the shift itself (mean |change| over the hole, sRGB levels) may not exceed this. A larger step means the
   * guide's shading is wrong, not slightly off, and a uniform shift cannot correct it.
   */
  maxAlignmentShift: 10,
  minSourcePatches: 64,
  /** Largest amplification of the voted grain back toward the surround's grain amplitude. */
  maxGrainGain: 1.6,
});

export interface GuidedPatchFillOptions {
  /** Frame-sized; non-zero pixels (the mark, protected parts, people) never enter a source patch. */
  readonly excludedFrame?: Uint8Array;
  readonly seed?: number;
  /** Skip the surround-grain and guide-collapse gates (a caller that already measured a localized smudge). */
  readonly ungated?: boolean;
  /**
   * Native Keep: `frame` is this many times the working grid and `guide` is the upsampled working result. The collar,
   * patch size and gradient clamp scale with it; the shading split does not, so only grain finer than the working grid
   * is resynthesized. The screened Poisson seam solve is skipped (on a native grid it flattens fine grain).
   */
  readonly scale?: number;
}

export interface GuidedPatchFillResult {
  /** The ROI crop of `guide` with every hole pixel replaced and opaque. */
  readonly crop: RgbCrop;
  readonly holePixels: number;
  /** High-pass std of the clean surround, in sRGB levels. */
  readonly surroundGrain: number;
  /** Hole grain / surround grain for the guide and for the fill. */
  readonly guideTextureRatio: number;
  readonly fillTextureRatio: number;
  /** Mean |low(fill) - low(guide)| over the hole, in sRGB levels; before the ring alignment when `seamAligned`. */
  readonly shadingDrift: number;
  /** Surround pixels refused as sources by the gradient clamp. */
  readonly clampedSourcePixels: number;
  readonly validSources: number;
  /** Whether the screened Poisson seam correction ran. */
  readonly seamBlended: boolean;
  /**
   * The window held an excluded or transparent pixel, so the shading blur, drift measure and texture search gave
   * excluded and clamped pixels no weight.
   */
  readonly contextMasked: boolean;
  /** The hole touched an excluded pixel and was aligned to the unprotected ring by a median linear-light offset. */
  readonly seamAligned: boolean;
  /** Mean |change| the ring alignment made over the hole, in sRGB levels (0 when not aligned). */
  readonly alignmentShift: number;
  /** Amplification applied to the voted grain (1 = none). */
  readonly grainGain: number;
}

export type GuidedPatchFillOutcome =
  | { readonly ok: true; readonly result: GuidedPatchFillResult }
  | { readonly ok: false; readonly declined: string };

function gaussianKernel(sigma: number): Float32Array {
  const radius = Math.ceil(sigma * 3);
  const kernel = new Float32Array(radius * 2 + 1);
  let sum = 0;
  for (let i = -radius; i <= radius; i++) {
    const weight = Math.exp(-(i * i) / (2 * sigma * sigma));
    kernel[i + radius] = weight;
    sum += weight;
  }
  return kernel.map(weight => weight / sum);
}

/**
 * Normalised (masked) Gaussian: blur(plane x weight) / blur(weight), so zero-weight pixels never shape the result. A
 * pixel with no weighted neighbour keeps its own value. Returns the blur for one weight map.
 */
function maskedBlur(weight: Float32Array, width: number, height: number, kernel: Float32Array) {
  const den = blur(weight, width, height, kernel);
  return (plane: Float32Array): Float32Array => {
    const num = blur(plane.map((v, i) => v * weight[i]!), width, height, kernel);
    return num.map((v, i) => (den[i]! > 1e-4 ? v / den[i]! : plane[i]!));
  };
}

const SRGB_TO_LINEAR = Float64Array.from({ length: 256 }, (_, v) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});

function linearToSrgbByte(linear: number): number {
  const c = Math.max(0, Math.min(1, linear));
  return Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055));
}

function median(values: number[]): number {
  values.sort((a, b) => a - b);
  const mid = values.length >> 1;
  return values.length % 2 ? values[mid]! : (values[mid - 1]! + values[mid]!) / 2;
}

/** Separable Gaussian with clamped edges. */
function blur(plane: Float32Array, width: number, height: number, kernel: Float32Array): Float32Array {
  const radius = (kernel.length - 1) >> 1;
  const tmp = new Float32Array(plane.length);
  const out = new Float32Array(plane.length);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      let acc = 0;
      for (let k = -radius; k <= radius; k++) acc += kernel[k + radius]! * plane[row + Math.min(width - 1, Math.max(0, x + k))]!;
      tmp[row + x] = acc;
    }
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let acc = 0;
      for (let k = -radius; k <= radius; k++) acc += kernel[k + radius]! * tmp[Math.min(height - 1, Math.max(0, y + k)) * width + x]!;
      out[y * width + x] = acc;
    }
  }
  return out;
}

function planes(data: ArrayLike<number>, count: number): [Float32Array, Float32Array, Float32Array] {
  const r = new Float32Array(count), g = new Float32Array(count), b = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    r[i] = data[i * 4]!;
    g[i] = data[i * 4 + 1]!;
    b[i] = data[i * 4 + 2]!;
  }
  return [r, g, b];
}

function luma(rgb: readonly Float32Array[], count: number): Float32Array {
  const y = new Float32Array(count);
  for (let i = 0; i < count; i++) y[i] = 0.2126 * rgb[0]![i]! + 0.7152 * rgb[1]![i]! + 0.0722 * rgb[2]![i]!;
  return y;
}

function stdOver(values: Float32Array, select: (i: number) => boolean): number {
  let n = 0, sum = 0, sq = 0;
  for (let i = 0; i < values.length; i++) {
    if (!select(i)) continue;
    const v = values[i]!;
    n++;
    sum += v;
    sq += v * v;
  }
  if (n < 2) return 0;
  const mean = sum / n;
  return Math.sqrt(Math.max(0, sq / n - mean * mean));
}

/** High-pass std of the luma inside `select`, after blurring the whole window with `lowOf`. */
function grain(lum: Float32Array, lowOf: (plane: Float32Array) => Float32Array, select: (i: number) => boolean): number {
  const low = lowOf(lum);
  const high = lum.map((v, i) => v - low[i]!);
  return stdOver(high, select);
}

/**
 * Replaces the hole pixels of `guide` (frame-sized, same grid as `frame`) inside `roi` with the guide's shading plus
 * grain synthesized from `frame`'s clean surround. `hole` is ROI-sized; non-zero marks a pixel to synthesize. Without
 * `ungated`, declines unless the surround is textured and the guide lost its texture.
 */
export function guidedPatchFill(
  frame: Raster, guide: Raster, roi: PixelRect, hole: Uint8Array, options: GuidedPatchFillOptions = {},
): GuidedPatchFillOutcome {
  const decline = (declined: string): GuidedPatchFillOutcome => ({ ok: false, declined });
  const settings = GUIDED_PATCH_FILL;
  const frameCount = frame.width * frame.height;
  if (frame.data.length !== frameCount * 4 || guide.width !== frame.width || guide.height !== frame.height
    || guide.data.length !== frame.data.length || hole.length !== roi.width * roi.height
    || roi.x < 0 || roi.y < 0 || roi.x + roi.width > frame.width || roi.y + roi.height > frame.height) {
    return decline('The guide, hole and frame do not share one grid.');
  }
  if (options.excludedFrame && options.excludedFrame.length !== frameCount) return decline('The exclusion is not frame-sized.');
  const scale = options.scale ?? 1;
  if (!(scale >= 1)) return decline('The grid scale is below the working grid.');
  let left = roi.width, top = roi.height, right = -1, bottom = -1, holePixels = 0;
  for (let i = 0; i < hole.length; i++) {
    if (!hole[i]) continue;
    const x = i % roi.width, y = Math.floor(i / roi.width);
    holePixels++;
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x);
    bottom = Math.max(bottom, y);
  }
  if (!holePixels) return decline('The hole is empty.');
  if (holePixels > settings.maxHolePixels) return decline('The hole is too large for a texture search.');
  const pad = guidedPatchCollar(right - left + 1, bottom - top + 1, scale);
  const wx = Math.max(0, roi.x + left - pad), wy = Math.max(0, roi.y + top - pad);
  const window = {
    x: wx, y: wy,
    width: Math.min(frame.width, roi.x + right + 1 + pad) - wx,
    height: Math.min(frame.height, roi.y + bottom + 1 + pad) - wy,
  };
  const count = window.width * window.height;
  if (count > settings.maxWindowPixels) return decline('The surround window is too large for a texture search.');
  const { width: ww, height: wh } = window;

  // Window buffers: `comp` is the frame with the guide inside the hole, so the mark never shapes any blur.
  const inHole = new Uint8Array(count);
  const excluded = new Uint8Array(count);
  const comp = new Uint8Array(count * 4);
  const guideData = new Uint8Array(count * 4);
  for (let y = 0; y < wh; y++) {
    for (let x = 0; x < ww; x++) {
      const fx = wx + x, fy = wy + y, i = y * ww + x, f = fy * frame.width + fx;
      const rx = fx - roi.x, ry = fy - roi.y;
      const holed = rx >= 0 && ry >= 0 && rx < roi.width && ry < roi.height && hole[ry * roi.width + rx]! > 0;
      inHole[i] = holed ? 1 : 0;
      guideData.set(guide.data.subarray(f * 4, f * 4 + 4), i * 4);
      comp.set((holed ? guide : frame).data.subarray(f * 4, f * 4 + 4), i * 4);
      if (!holed && (options.excludedFrame?.[f] || frame.data[f * 4 + 3]! < 240)) excluded[i] = 1;
    }
  }
  // The split stays at `sigma` native pixels: the upsampled guide already holds every band the working grid carries,
  // including the grain the preview synthesized, so only the finer native band is resynthesized.
  const kernel = gaussianKernel(settings.sigma);
  const compRgb = planes(comp, count);
  const compLum = luma(compRgb, count);

  // Gradient clamp: a source patch may not carry an edge much stronger than the surround's own grain.
  const gradient = new Float32Array(count);
  for (let y = 1; y < wh - 1; y++) {
    for (let x = 1; x < ww - 1; x++) {
      const i = y * ww + x;
      gradient[i] = Math.abs(compLum[i + 1]! - compLum[i - 1]!) + Math.abs(compLum[i + ww]! - compLum[i - ww]!);
    }
  }
  const surroundGradients: number[] = [];
  for (let i = 0; i < count; i++) if (!inHole[i] && !excluded[i]) surroundGradients.push(gradient[i]!);
  if (surroundGradients.length < settings.minSourcePatches) return decline('The surround has too few clean pixels.');
  surroundGradients.sort((a, b) => a - b);
  const p95 = surroundGradients[Math.min(surroundGradients.length - 1, Math.floor(surroundGradients.length * 0.95))]!;
  const ceiling = Math.max(settings.gradientClampP95 * p95, 8);
  const clamp = new Uint8Array(count);
  const clampRadius = Math.round(2 * scale);
  let clampedSourcePixels = 0;
  for (let y = 0; y < wh; y++) {
    for (let x = 0; x < ww; x++) {
      const i = y * ww + x;
      if (inHole[i] || excluded[i] || gradient[i]! <= ceiling) continue;
      for (let dy = -clampRadius; dy <= clampRadius; dy++) {
        for (let dx = -clampRadius; dx <= clampRadius; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= ww || ny >= wh) continue;
          const j = ny * ww + nx;
          if (!inHole[j] && !excluded[j] && !clamp[j]) {
            clamp[j] = 1;
            clampedSourcePixels++;
          }
        }
      }
    }
  }
  // A seam against an excluded or transparent neighbour would pull that colour into the hole.
  let touchesExcluded = false;
  for (let i = 0; i < count && !touchesExcluded; i++) {
    if (!inHole[i]) continue;
    const x = i % ww, y = Math.floor(i / ww);
    for (let dy = -1; dy <= 1 && !touchesExcluded; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx >= 0 && ny >= 0 && nx < ww && ny < wh && excluded[ny * ww + nx]) { touchesExcluded = true; break; }
      }
    }
  }
  const sourceExclusion = new Uint8Array(count);
  for (let i = 0; i < count; i++) sourceExclusion[i] = excluded[i] || clamp[i] ? 1 : 0;
  const small = Math.max(right - left + 1, bottom - top + 1) <= 24 * scale;
  // On a native grid a working-size patch holds too little context to place the grain (tl3-componentkeep's growth).
  const patchGrowth = scale === 1 ? 0 : 2 * Math.round(1.5 * (Math.min(scale, 4) - 1));
  const patchSize = (small ? 5 : 7) + patchGrowth;
  // A protected part (or transparent edge) that runs along one side of the hole and through the whole window cuts the
  // surround there: no clean texture continues past that side to anchor the grain's phase, and on measured strap scenes
  // the synthesized grain then errs more than the smooth guide (tl4-shadingmask: 14.4 vs 10.6 truth MAE). The test reads
  // only the masks, so it runs before the shading split and the texture search; where the search would also have found
  // too few source patches, that reason still wins, as it did when the search ran first.
  const sealed = touchesExcluded && sealedSide(excluded, ww, wh, {
    left: roi.x + left - wx, top: roi.y + top - wy, right: roi.x + right - wx, bottom: roi.y + bottom - wy,
  });
  const declineSealed = () => decline(cleanSourcePatches(inHole, sourceExclusion, ww, wh, patchSize) < settings.minSourcePatches
    ? NO_SOURCE : 'A protected part runs along a whole side of the hole; grain without a phase anchor there would err more than the guide.');
  // Ungated, no decline stands between here and the search, so the grain measures are skipped too.
  if (sealed && options.ungated) return declineSealed();
  // Beside a protected part or a transparent edge, excluded and clamped pixels get no weight in the shading split or the
  // grain measures, so a dark strap or a white rim never bleeds into the fill or reads as a high-pass step inside the
  // hole. A window without an excluded pixel keeps the plain blur.
  let contextMasked = false;
  for (let i = 0; i < count && !contextMasked; i++) if (excluded[i]) contextMasked = true;
  const lowOf = contextMasked
    ? maskedBlur(Float32Array.from(excluded, (e, i) => (e || clamp[i] ? 0 : 1)), ww, wh, kernel)
    : (plane: Float32Array) => blur(plane, ww, wh, kernel);

  const clean = (i: number) => !inHole[i] && !excluded[i] && !clamp[i];
  const surroundGrain = grain(compLum, lowOf, clean);
  const guideTextureRatio = surroundGrain > 0 ? grain(compLum, lowOf, i => inHole[i] === 1) / surroundGrain : 1;
  if (!options.ungated) {
    if (surroundGrain < settings.minSurroundGrain) return decline('The surround is plain; the guide needs no grain.');
    if (guideTextureRatio >= settings.maxGuideTextureRatio) return decline('The guide already keeps the surround grain.');
  }
  if (sealed) return declineSealed();

  // Grain image: frame minus its shading, offset to mid-grey, so the search matches texture whatever the lighting.
  const compLow = compRgb.map(lowOf);
  const detail = new Uint8ClampedArray(count * 4);
  for (let i = 0; i < count; i++) {
    for (let c = 0; c < 3; c++) detail[i * 4 + c] = Math.round(compRgb[c]![i]! - compLow[c]![i]! + 128);
    detail[i * 4 + 3] = 255;
  }
  const { image, validSources } = inpaintDetailed({ width: ww, height: wh, data: detail }, inHole, {
    patchSize, iterations: small ? 5 : 6, seed: options.seed ?? 1, excludeSourceMask: sourceExclusion,
    ...(contextMasked ? { ignoreExcludedContext: true } : {}),
  });
  if (validSources < settings.minSourcePatches) return decline(NO_SOURCE);

  // Voting averages overlapping patches and so damps the grain; restore the clean surround's grain amplitude.
  const grainOf = (source: ArrayLike<number>, select: (i: number) => boolean) => {
    const plane = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      plane[i] = 0.2126 * source[i * 4]! + 0.7152 * source[i * 4 + 1]! + 0.0722 * source[i * 4 + 2]! - 128;
    }
    return stdOver(plane, select);
  };
  const synthesized = grainOf(image.data, i => inHole[i] === 1);
  const gain = synthesized > 0 ? Math.min(settings.maxGrainGain, Math.max(1, grainOf(detail, clean) / synthesized)) : 1;
  // Fuse: the guide's shading (low of comp, which equals the guide inside the hole) plus the synthesized grain.
  const draftData = comp.slice();
  for (let i = 0; i < count; i++) {
    if (!inHole[i]) continue;
    for (let c = 0; c < 3; c++) {
      draftData[i * 4 + c] = Math.max(0, Math.min(255, Math.round(compLow[c]![i]! + gain * (image.data[i * 4 + c]! - 128))));
    }
    draftData[i * 4 + 3] = 255;
  }
  let fused = draftData;
  let seamBlended = false;
  let seamAligned = false;
  // The ring alignment is a deliberate correction of the guide, so the drift below is measured on the fill before it.
  let unaligned = draftData;
  let alignmentShift = 0;
  if (touchesExcluded) {
    unaligned = draftData.slice();
    seamAligned = alignToUnprotectedRing(draftData, inHole, clean, ww, wh);
    if (seamAligned) {
      let shift = 0;
      for (let i = 0; i < count; i++) {
        if (inHole[i]) for (let c = 0; c < 3; c++) shift += Math.abs(draftData[i * 4 + c]! - unaligned[i * 4 + c]!);
      }
      alignmentShift = shift / (holePixels * 3);
    }
  }
  else if (scale === 1) {
    // On a native grid (scale > 1) the guide's shading already meets the surround, and the seam solve flattens grain.
    try {
      const seam = screenedPoissonBlend({ width: ww, height: wh, data: draftData }, inHole.map(v => v ? 255 : 0));
      if (seam.raster.data !== draftData) {
        fused = Uint8Array.from(seam.raster.data);
        seamBlended = true;
      }
    } catch {
      // A seam the solver cannot measure keeps the fused draft.
    }
  }

  const fusedRgb = planes(fused, count);
  const fillTextureRatio = surroundGrain > 0
    ? grain(luma(fusedRgb, count), lowOf, i => inHole[i] === 1) / surroundGrain : 0;
  const guideLow = planes(guideData, count).map(lowOf);
  const fusedLow = (unaligned === fused ? fusedRgb : planes(unaligned, count)).map(lowOf);
  let drift = 0;
  for (let i = 0; i < count; i++) {
    if (!inHole[i]) continue;
    for (let c = 0; c < 3; c++) drift += Math.abs(fusedLow[c]![i]! - guideLow[c]![i]!);
  }
  const shadingDrift = drift / (holePixels * 3);
  if (!options.ungated && fillTextureRatio < settings.minFillTextureRatio) return decline('The fill did not restore the surround grain.');
  if (shadingDrift > settings.maxShadingDrift) return decline('The fill moved the guide shading.');
  if (alignmentShift > settings.maxAlignmentShift) return decline('The guide shading is too far from the unprotected ring to align.');

  const out = new Uint8Array(roi.width * roi.height * 4);
  for (let row = 0; row < roi.height; row++) {
    const start = ((roi.y + row) * frame.width + roi.x) * 4;
    out.set(guide.data.subarray(start, start + roi.width * 4), row * roi.width * 4);
  }
  for (let i = 0; i < count; i++) {
    if (!inHole[i]) continue;
    const x = wx + i % ww - roi.x, y = wy + Math.floor(i / ww) - roi.y;
    const o = (y * roi.width + x) * 4;
    out[o] = fused[i * 4]!;
    out[o + 1] = fused[i * 4 + 1]!;
    out[o + 2] = fused[i * 4 + 2]!;
    out[o + 3] = 255;
  }
  return {
    ok: true,
    result: Object.freeze({
      crop: Object.freeze({ width: roi.width, height: roi.height, roi: Object.freeze({ ...roi }), data: out }),
      holePixels, surroundGrain, guideTextureRatio, fillTextureRatio, shadingDrift, clampedSourcePixels, validSources,
      seamBlended, contextMasked, seamAligned, alignmentShift, grainGain: gain,
    }),
  };
}

/**
 * Surround collar around a hole box of `width` x `height`: 0.75 x its long side, clamped, on a grid `scale` x working.
 * Always a whole number of pixels.
 */
export function guidedPatchCollar(width: number, height: number, scale = 1): number {
  const { min, max } = GUIDED_PATCH_FILL.collarPx;
  // Whole pixels: a fractional Keep scale (4000 / 1536) must not make the window fractional.
  const fit = Math.round(0.75 * Math.max(width, height));
  return Math.min(Math.round(max * scale), Math.max(Math.round(min * scale), fit));
}

/**
 * The marker a working-grid guided fill hands Keep: its hole, seed and source exclusion within collar reach of the
 * hole (one extra working pixel covers native rounding). `mark` is ROI-sized (the candidate's write alpha); mask value 2
 * is the mark, 1 any other pixel `excludedFrame` refuses. Frame-sized `guardedFrame` (protected parts and people) is
 * always 1, even under the mark, so Keep grows it by half a working pixel. Null for an empty hole.
 */
export function guidedPatchReplay(
  frame: Readonly<{ width: number; height: number }>, roi: PixelRect, hole: Uint8Array, mark: Uint8Array,
  excludedFrame: Uint8Array | undefined, seed = 1, guardedFrame?: Uint8Array,
): GuidedPatchReplay | null {
  let left = roi.width, top = roi.height, right = -1, bottom = -1;
  for (let i = 0; i < hole.length; i++) {
    if (!hole[i]) continue;
    const x = i % roi.width, y = Math.floor(i / roi.width);
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x);
    bottom = Math.max(bottom, y);
  }
  if (right < 0 || hole.length !== roi.width * roi.height || mark.length !== hole.length) return null;
  const reach = guidedPatchCollar(right - left + 1, bottom - top + 1) + 1;
  const x0 = Math.max(0, roi.x + left - reach), y0 = Math.max(0, roi.y + top - reach);
  const rect = Object.freeze({
    x: x0, y: y0,
    width: Math.min(frame.width, roi.x + right + 1 + reach) - x0,
    height: Math.min(frame.height, roi.y + bottom + 1 + reach) - y0,
  });
  const mask = new Uint8Array(rect.width * rect.height);
  for (let y = 0; y < rect.height; y++) {
    for (let x = 0; x < rect.width; x++) {
      const fx = rect.x + x, fy = rect.y + y, rx = fx - roi.x, ry = fy - roi.y;
      const marked = rx >= 0 && ry >= 0 && rx < roi.width && ry < roi.height && mark[ry * roi.width + rx]! > 0;
      if (guardedFrame?.[fy * frame.width + fx]) mask[y * rect.width + x] = 1;
      else if (marked) mask[y * rect.width + x] = 2;
      else if (excludedFrame?.[fy * frame.width + fx]) mask[y * rect.width + x] = 1;
    }
  }
  return Object.freeze({ seed, hole: hole.slice(), excluded: Object.freeze({ rect, mask }) });
}

const NO_SOURCE = 'No clean textured source patch is near the hole.';

/**
 * How many source patch centres `inpaintDetailed` would accept for this hole, exclusion and patch size (its
 * `validSources`): a whole patch inside the window with no hole or excluded pixel. Mirrors its odd size of at least 3.
 */
export function cleanSourcePatches(
  hole: Uint8Array, exclusion: Uint8Array, width: number, height: number, patchSize: number,
): number {
  const half = (Math.max(3, patchSize | 1) - 1) >> 1;
  if (width - 1 - half < half || height - 1 - half < half) return 0;
  const iw = width + 1;
  const integral = new Int32Array(iw * (height + 1));
  let known = 0;
  for (let y = 0; y < height; y++) {
    let rowSum = 0;
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (!hole[i]) known++;
      rowSum += hole[i] || exclusion[i] ? 1 : 0;
      integral[(y + 1) * iw + x + 1] = integral[y * iw + x + 1]! + rowSum;
    }
  }
  if (!known || known === width * height) return 0;
  let valid = 0;
  for (let cy = half; cy < height - half; cy++) {
    for (let cx = half; cx < width - half; cx++) {
      const x0 = cx - half, y0 = cy - half, x1 = cx + half + 1, y1 = cy + half + 1;
      if (integral[y1 * iw + x1]! - integral[y0 * iw + x1]! - integral[y1 * iw + x0]! + integral[y0 * iw + x0]! === 0) valid++;
    }
  }
  return valid;
}

/**
 * Whether the line just outside one side of the hole box (window coordinates) is excluded across the whole window, so
 * the protected part both touches that side and splits the surround.
 */
function sealedSide(
  excluded: Uint8Array, width: number, height: number,
  box: Readonly<{ left: number; top: number; right: number; bottom: number }>,
): boolean {
  const column = (x: number) => {
    if (x < 0 || x >= width) return false;
    for (let y = 0; y < height; y++) if (!excluded[y * width + x]) return false;
    return true;
  };
  const row = (y: number) => {
    if (y < 0 || y >= height) return false;
    for (let x = 0; x < width; x++) if (!excluded[y * width + x]) return false;
    return true;
  };
  return column(box.left - 1) || column(box.right + 1) || row(box.top - 1) || row(box.bottom + 1);
}

/** Fewest unprotected ring pixels a seam alignment trusts. */
const MIN_ALIGNMENT_RING = 8;

/**
 * With the seam solve skipped (it would pull an excluded neighbour's colour in), shifts the whole fill by the median
 * linear-light step between the unprotected ring pixels and the hole pixels they touch. Edits `draft` in place; false
 * when too few ring pixels are unprotected to measure the step.
 */
function alignToUnprotectedRing(
  draft: Uint8Array, inHole: Uint8Array, unprotected: (i: number) => boolean, width: number, height: number,
): boolean {
  const steps: [number[], number[], number[]] = [[], [], []];
  for (let i = 0; i < inHole.length; i++) {
    if (!unprotected(i)) continue;
    const x = i % width, y = Math.floor(i / width);
    let n = 0;
    const sum = [0, 0, 0];
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height || !inHole[ny * width + nx]) continue;
        const j = ny * width + nx;
        for (let c = 0; c < 3; c++) sum[c] += SRGB_TO_LINEAR[draft[j * 4 + c]!]!;
        n++;
      }
    }
    if (!n) continue;
    for (let c = 0; c < 3; c++) steps[c]!.push(SRGB_TO_LINEAR[draft[i * 4 + c]!]! - sum[c]! / n);
  }
  if (steps[0].length < MIN_ALIGNMENT_RING) return false;
  const offset = steps.map(median);
  for (let i = 0; i < inHole.length; i++) {
    if (!inHole[i]) continue;
    for (let c = 0; c < 3; c++) draft[i * 4 + c] = linearToSrgbByte(SRGB_TO_LINEAR[draft[i * 4 + c]!]! + offset[c]!);
  }
  return true;
}
