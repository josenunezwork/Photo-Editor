import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import type { CubeLut3D } from '@/lib/pixelOps/lutCube';
import { DOCUMENT_LUT_MAX_SIZE } from '@/model/LutAsset';

/**
 * Match Color — bounded perceptual mood transfer in Oklab.
 *
 * Transfers the lighting mood and color feel of a reference photo onto a target photo without the extreme swings of
 * unbounded lαβ matching:
 * - Works in Oklab (hue-linear, perceptual, no log singularity near black) with exact in-gamut chroma compression so
 *   channel clipping never invents a hue that is in neither photo.
 * - Downweights pure-white studio sweeps when reading mood statistics, and anchors near-white neutral grounds and deep
 *   blacks so a white backdrop stays white and shadows never crush.
 * - Uses isotropic vibrancy scaling (bounded) plus a softly capped mood tint, and protects human skin tones so skin
 *   always stays natural skin even between starkly different photos.
 *
 * Kept as a 3D LUT over linear RGB, so the photo's own pixels never change and saved projects keep their exact LUT.
 */

export interface ColorImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface Stats {
  mean: [number, number, number];
  std: [number, number, number];
  /** Mood statistics with pure-white studio sweeps downweighted when non-white content is present. */
  moodMean?: [number, number, number];
  moodStd?: [number, number, number];
  /** 98th-percentile Oklab chroma of visible pixels, bounding how saturated transferred colors may become. */
  p98Chroma?: number;
}

const EPS = 1e-4;
const LINEAR_BYTE = Float32Array.from({ length: 256 }, (_, i) => srgbToLinearChannel(i / 255));

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/** Linear sRGB (0..1) → Oklab (L in 0..1, opponent a and b). */
function linearSrgbToOklab(r: number, g: number, b: number): [number, number, number] {
  const l = Math.cbrt(Math.max(0, 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b));
  const m = Math.cbrt(Math.max(0, 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b));
  const s = Math.cbrt(Math.max(0, 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b));
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** Oklab → linear sRGB (may fall outside 0..1 when out of gamut). */
function oklabToLinearSrgb(L: number, a: number, b: number): [number, number, number] {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;
  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;
  return [
    +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

/** Projects Oklab (L, a, b) smoothly into the linear sRGB gamut at constant lightness & hue. */
function oklabToInGamutLinearRgb(L: number, a: number, b: number, output: Float32Array, offset: number): void {
  const lc = clamp01(L);
  let [r, g, bVal] = oklabToLinearSrgb(lc, a, b);
  if (r >= 0 && r <= 1 && g >= 0 && g <= 1 && bVal >= 0 && bVal <= 1) {
    output[offset] = r;
    output[offset + 1] = g;
    output[offset + 2] = bVal;
    return;
  }
  let lo = 0;
  let hi = 1;
  for (let step = 0; step < 10; step += 1) {
    const mid = (lo + hi) * 0.5;
    const [tr, tg, tb] = oklabToLinearSrgb(lc, a * mid, b * mid);
    if (tr >= 0 && tr <= 1 && tg >= 0 && tg <= 1 && tb >= 0 && tb <= 1) lo = mid;
    else hi = mid;
  }
  [r, g, bVal] = oklabToLinearSrgb(lc, a * lo, b * lo);
  output[offset] = clamp01(r);
  output[offset + 1] = clamp01(g);
  output[offset + 2] = clamp01(bVal);
}

/**
 * Smooth membership in the human skin region of Oklab (covers fair ivory through deep brown skin: warm hue angle
 * ~20°..70°, moderate chroma 0.02..0.15, lightness 0.22..0.88).
 */
function skinWeight(L: number, a: number, b: number): number {
  const chroma = Math.hypot(a, b);
  if (chroma < 0.015 || a <= 0 || b <= 0) return 0;
  const hue = Math.atan2(b, a); // radians; human skin sits around 0.72 rad (~41 deg)
  const hueScore = Math.exp(-(((hue - 0.74) / 0.34) ** 2));
  const chromaScore = smoothstep(0.015, 0.04, chroma) * smoothstep(0.17, 0.11, chroma);
  const lumaScore = smoothstep(0.18, 0.3, L) * smoothstep(0.92, 0.8, L);
  return hueScore * chromaScore * lumaScore;
}

/**
 * Alpha-weighted Oklab mean and standard deviation (plus backdrop-filtered mood statistics and chroma ceiling).
 * Transparent pixels carry arbitrary hidden RGB, so weighting by alpha excludes them; falls back to equal weights if
 * the image is fully transparent.
 */
export function labStats(data: Uint8ClampedArray, width: number, height: number): Stats {
  const n = width * height;
  const lab = new Float64Array(n * 3);
  const alphaW = new Float64Array(n);
  const chromas: number[] = [];
  let wsum = 0;
  let nonWhiteW = 0;

  for (let i = 0; i < n; i += 1) {
    const o = i * 4;
    const [L, a, b] = linearSrgbToOklab(
      LINEAR_BYTE[data[o]!]!,
      LINEAR_BYTE[data[o + 1]!]!,
      LINEAR_BYTE[data[o + 2]!]!,
    );
    lab[i * 3] = L;
    lab[i * 3 + 1] = a;
    lab[i * 3 + 2] = b;
    const w = data[o + 3]! / 255;
    alphaW[i] = w;
    wsum += w;
    if (w > 0.05) {
      const c = Math.hypot(a, b);
      chromas.push(c);
      if (!(L > 0.95 && c < 0.018)) nonWhiteW += w;
    }
  }

  const unweighted = wsum <= EPS;
  if (unweighted) wsum = n;

  const mean: [number, number, number] = [0, 0, 0];
  const std: [number, number, number] = [0, 0, 0];
  for (let c = 0; c < 3; c += 1) {
    let sum = 0;
    for (let i = 0; i < n; i += 1) sum += lab[i * 3 + c]! * (unweighted ? 1 : alphaW[i]!);
    mean[c] = sum / wsum;
    let spread = 0;
    for (let i = 0; i < n; i += 1) {
      const d = lab[i * 3 + c]! - mean[c]!;
      spread += (unweighted ? 1 : alphaW[i]!) * d * d;
    }
    std[c] = Math.sqrt(spread / wsum);
  }

  // Downweight pure-white studio backdrops in the mood stats when real non-white subject content exists,
  // so a product on a pure white sweep carries the subject's mood instead of blowing out targets to white.
  let moodMean: [number, number, number] = [...mean];
  let moodStd: [number, number, number] = [...std];
  if (!unweighted && nonWhiteW >= wsum * 0.05 && nonWhiteW < wsum * 0.92) {
    const moodW = new Float64Array(n);
    let mSum = 0;
    for (let i = 0; i < n; i += 1) {
      const w = alphaW[i]!;
      if (w <= 0) continue;
      const L = lab[i * 3]!;
      const c = Math.hypot(lab[i * 3 + 1]!, lab[i * 3 + 2]!);
      const isBackdrop = L > 0.95 && c < 0.018;
      const mw = isBackdrop ? w * 0.06 : w;
      moodW[i] = mw;
      mSum += mw;
    }
    if (mSum > EPS) {
      moodMean = [0, 0, 0];
      moodStd = [0, 0, 0];
      for (let c = 0; c < 3; c += 1) {
        let sum = 0;
        for (let i = 0; i < n; i += 1) sum += lab[i * 3 + c]! * moodW[i]!;
        moodMean[c] = sum / mSum;
        let spread = 0;
        for (let i = 0; i < n; i += 1) {
          const d = lab[i * 3 + c]! - moodMean[c]!;
          spread += moodW[i]! * d * d;
        }
        moodStd[c] = Math.sqrt(spread / mSum);
      }
    }
  }

  chromas.sort((x, y) => x - y);
  const p98Chroma = chromas.length > 0 ? chromas[Math.min(chromas.length - 1, Math.floor(chromas.length * 0.98))]! : 0;

  return { mean, std, moodMean, moodStd, p98Chroma };
}

/** Max perceptual lightness shift in Oklab (enough for a clear bright/moody shift without crushing or blowing out). */
const MAX_LUMA_SHIFT = 0.12;
/** Max perceptual mood tint in Oklab (rich warm/cool cast without turning neutral scenes neon). */
const MAX_CHROMA_SHIFT = 0.042;

/** The transfer from encoded sRGB (0..1) to linear RGB (0..1). */
export function createColorTransfer(src: Stats, ref: Stats) {
  const sMean = src.moodMean ?? src.mean;
  const rMean = ref.moodMean ?? ref.mean;
  const sStd = src.moodStd ?? src.std;
  const rStd = ref.moodStd ?? ref.std;

  // Bounded smooth lightness shift: transfers small differences cleanly, saturates gracefully on extreme pairs.
  const rawDL = rMean[0] - sMean[0];
  const shiftL = MAX_LUMA_SHIFT * Math.tanh((rawDL * 0.55) / MAX_LUMA_SHIFT);

  // Bounded contrast ratio: gentle adaptation without crushing shadows or clipping highlights.
  const rawScaleL = sStd[0] > 0.015 ? rStd[0] / Math.max(sStd[0], 0.035) : 1;
  const scaleL = Math.min(1.25, Math.max(0.82, 1 + (rawScaleL - 1) * 0.55));

  // Bounded chromatic mood tint (vector-capped so hue direction is preserved without inventing garish casts).
  // When the target carries a uniform lighting color cast (high mean cast relative to chromatic spread, e.g. cold blue
  // vs warm lamp room), neutralize only the opposing cast component toward neutral before applying the bounded mood tint
  // so naturally colorful scenes and same-direction pairs stay within MAX_CHROMA_SHIFT.
  const srcCStd = Math.hypot(sStd[1], sStd[2]);
  const refCStd = Math.hypot(rStd[1], rStd[2]);
  const rawDa = rMean[1] - sMean[1];
  const rawDb = rMean[2] - sMean[2];
  const srcCast = Math.hypot(sMean[1], sMean[2]);
  const castUniformity = smoothstep(0.58, 0.76, srcCast / (srcCast + srcCStd + 1e-6));
  const opposing = srcCast > 1e-6 ? -(rawDa * sMean[1] + rawDb * sMean[2]) / srcCast : 0;
  const neutralize = Math.max(0, Math.min(srcCast, opposing));
  const extraCast = Math.min(0.085, neutralize * 0.9) * castUniformity;
  const neutShift = extraCast > 1e-6 ? extraCast * Math.tanh((neutralize * 0.85) / extraCast) : 0;
  const neutA = srcCast > 1e-6 ? (-sMean[1] / srcCast) * neutShift : 0;
  const neutB = srcCast > 1e-6 ? (-sMean[2] / srcCast) * neutShift : 0;
  const moodDa = rawDa - neutA;
  const moodDb = rawDb - neutB;
  const moodMag = Math.hypot(moodDa, moodDb);
  const moodCapped = moodMag > 1e-6 ? MAX_CHROMA_SHIFT * Math.tanh((moodMag * 0.7) / MAX_CHROMA_SHIFT) : 0;
  const shiftA = neutA + (moodMag > 1e-6 ? (moodDa / moodMag) * moodCapped : 0);
  const shiftB = neutB + (moodMag > 1e-6 ? (moodDb / moodMag) * moodCapped : 0);
  const shiftMag = Math.hypot(shiftA, shiftB);
  const skinShiftFloor = 0.28 * Math.min(1, MAX_CHROMA_SHIFT / Math.max(shiftMag, MAX_CHROMA_SHIFT));

  // Isotropic vibrancy scale (plus tiny per-axis balance) so hues stay faithful and never invent alien colors.
  const isoScale = srcCStd > 0.008
    ? Math.min(1.22, Math.max(0.76, 1 + (refCStd / Math.max(srcCStd, 0.02) - 1) * 0.45))
    : 1;
  const axisBalance = (rAxis: number, sAxis: number): number => {
    if (sAxis <= 0.012) return isoScale;
    const ratio = rAxis / Math.max(sAxis, 0.02);
    const bounded = Math.min(1.12, Math.max(0.88, ratio / Math.max(0.5, isoScale)));
    return isoScale * bounded;
  };
  const scaleA = axisBalance(rStd[1], sStd[1]);
  const scaleB = axisBalance(rStd[2], sStd[2]);

  // Saturation ceiling: never invent a saturation level absent from both target and reference.
  const maxPaletteChroma = Math.max(src.p98Chroma ?? 0.22, ref.p98Chroma ?? 0.22, 0.04);

  const srcMeanL = sMean[0];
  const srcMeanA = sMean[1];
  const srcMeanB = sMean[2];

  return (R0: number, G0: number, B0: number, output: Float32Array, offset: number) => {
    const linR = srgbToLinearChannel(clamp01(R0));
    const linG = srgbToLinearChannel(clamp01(G0));
    const linB = srgbToLinearChannel(clamp01(B0));
    const [L, a, b] = linearSrgbToOklab(linR, linG, linB);
    const chroma = Math.hypot(a, b);

    // Pin black & white endpoints, and protect white/near-white neutral studio grounds completely.
    const endFade = smoothstep(0.02, 0.14, L) * smoothstep(0.99, 0.86, L);
    const whiteGround = smoothstep(0.83, 0.94, L) * smoothstep(0.055, 0.014, chroma);
    const keep = endFade * (1 - whiteGround);

    // Protect human skin tones from turning blue, green, or neon pink while still letting warm/cool mood harmonize.
    const skin = skinWeight(L, a, b);
    const lumaWeight = keep * (1 - 0.4 * skin);
    const chromaShiftWeight = keep * (1 - (1 - skinShiftFloor) * skin);
    const chromaScaleBlend = keep * (1 - 0.55 * skin);

    // Lightness transfer (monotonic and anchored away from clipping).
    const targetL = (L - srcMeanL) * scaleL + srcMeanL + shiftL;
    const newL = clamp01(L + (targetL - L) * lumaWeight);

    // Chromatic transfer: tempered on near-neutral grays so grays carry a subtle mood cast without looking dyed.
    const grayTemper = 0.55 + 0.45 * smoothstep(0, 0.035, chroma);
    const scaledA = a + ((a - srcMeanA) * scaleA + srcMeanA - a) * chromaScaleBlend;
    const scaledB = b + ((b - srcMeanB) * scaleB + srcMeanB - b) * chromaScaleBlend;
    let newA = scaledA + shiftA * chromaShiftWeight * grayTemper;
    let newB = scaledB + shiftB * chromaShiftWeight * grayTemper;

    // Never exceed the richer of the two photos' own saturation ceiling (while keeping target's own vivid pixels).
    const newChroma = Math.hypot(newA, newB);
    const cap = Math.max(chroma, maxPaletteChroma);
    if (newChroma > cap && newChroma > 1e-6) {
      const shrink = cap / newChroma;
      newA *= shrink;
      newB *= shrink;
    }

    oklabToInGamutLinearRgb(newL, newA, newB, output, offset);
  };
}

/** So many of the photo's pixels, gone over so often, settle the table. */
const FIT_PIXELS = 16_000;
const FIT_PASSES = 4;
/** How far each pixel moves the corners around it toward its own color. */
const FIT_SHARE = 0.5;
/** In the darkest cell a channel without light is read at this share of a step: hardly a photo has the pure colors of its corners. */
const DARKEST_SHARE = 0.3;

/**
 * The table's steps are even in linear light, so its first one spans a fifth of the tones, between corners of pure color. Mixed
 * from those, brown hair turns red and dark leaves turn brown. This moves the corners until the photo's own colors come out as `apply` gives them.
 */
function fitToPhoto(data: Float32Array, size: number, photo: ColorImage, apply: ReturnType<typeof createColorTransfer>): void {
  const last = size - 1;
  const step = Math.max(1, Math.floor(photo.data.length / 4 / FIT_PIXELS)) * 4;
  const wanted = new Float32Array(3);
  const weights = new Float64Array(8);
  const corners = new Int32Array(8);
  for (let pass = 0; pass < FIT_PASSES; pass += 1) {
    for (let at = 0; at < photo.data.length; at += step) {
      if (photo.data[at + 3]! < 128) continue;
      const [r, g, b] = [photo.data[at]! / 255, photo.data[at + 1]! / 255, photo.data[at + 2]! / 255];
      const [x, y, z] = [srgbToLinearChannel(r) * last, srgbToLinearChannel(g) * last, srgbToLinearChannel(b) * last];
      const [x0, y0, z0] = [Math.min(last - 1, Math.floor(x)), Math.min(last - 1, Math.floor(y)), Math.min(last - 1, Math.floor(z))];
      let squares = 0;
      for (let corner = 0; corner < 8; corner += 1) {
        const [cx, cy, cz] = [corner & 1, (corner >> 1) & 1, corner >> 2];
        const weight = (cx ? x - x0 : 1 - x + x0) * (cy ? y - y0 : 1 - y + y0) * (cz ? z - z0 : 1 - z + z0);
        weights[corner] = weight;
        corners[corner] = (((z0 + cz) * size + y0 + cy) * size + x0 + cx) * 3;
        squares += weight ** 2;
      }
      apply(r, g, b, wanted, 0);
      for (let channel = 0; channel < 3; channel += 1) {
        let mixed = 0;
        for (let corner = 0; corner < 8; corner += 1) mixed += weights[corner]! * data[corners[corner]! + channel]!;
        const move = ((wanted[channel]! - mixed) / squares) * FIT_SHARE;
        for (let corner = 0; corner < 8; corner += 1) {
          const node = corners[corner]! + channel;
          data[node] = Math.min(1, Math.max(0, data[node]! + weights[corner]! * move));
        }
      }
    }
  }
}

/** The look that gives `target` the colors of `reference`, as a table over linear RGB. */
export function createMatchColorCube(target: ColorImage, reference: ColorImage, title: string): CubeLut3D {
  const hasVisiblePixels = (image: ColorImage) => image.data.some((value, index) => index % 4 === 3 && value > 0);
  if (!hasVisiblePixels(target) || !hasVisiblePixels(reference)) throw new Error('Color matching needs visible pixels in both samples.');
  const apply = createColorTransfer(
    labStats(target.data, target.width, target.height), labStats(reference.data, reference.width, reference.height),
  );
  const size = DOCUMENT_LUT_MAX_SIZE;
  const encodedInputs = Array.from({ length: size }, (_, i) => linearToSrgbChannel(i / (size - 1)));
  const darkest = linearToSrgbChannel(DARKEST_SHARE / (size - 1));
  const read = (index: number, inDarkestCell: boolean) => index === 0 && inDarkestCell ? darkest : encodedInputs[index]!;
  const data = new Float32Array(size ** 3 * 3);
  let offset = 0;
  for (let b = 0; b < size; b += 1) {
    for (let g = 0; g < size; g += 1) {
      for (let r = 0; r < size; r += 1) {
        const inDarkestCell = Math.max(r, g, b) === 1;
        apply(read(r, inDarkestCell), read(g, inDarkestCell), read(b, inDarkestCell), data, offset);
        offset += 3;
      }
    }
  }
  fitToPhoto(data, size, target, apply);
  return { title, size, domainMin: [0, 0, 0], domainMax: [1, 1, 1], data };
}
