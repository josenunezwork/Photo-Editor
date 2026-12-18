/**
 * A held photo's scene class (backdrop and light) for shadow context records. Pure and deterministic: a fixed grid of
 * at most 64x64 samples, no allocation beyond a few accumulators, and nothing that decides output reads it.
 */
import type { PhotoSceneBackdrop, PhotoSceneLighting, PhotoSceneV1 } from './contextTypes';

/** Samples per side, at most; a smaller image samples each column or row once. */
const GRID = 64;
/** The border ring is the outer 6% of each side: where a backdrop shows around a centred subject. */
const RING_FRACTION = 0.06;
/**
 * Mean absolute luma step between horizontally adjacent ring samples above which the backdrop is `textured`. A smooth
 * light falloff moves about 2 per step; a seamless paper's noise stays under 4; wood grain or fabric is well above 12.
 */
const TEXTURE_STEP = 12;
/** Mean ring chroma (max minus min channel) above which a plain backdrop is `plain-colour`: grey and white stay under 15. */
const COLOUR_CHROMA = 40;
/** Mean ring luma at or above which a plain, unsaturated backdrop is `plain-light` (else `plain-dark`). */
const LIGHT_LUMA = 128;
/** Mean luma of the frame inside the ring below which the subject is `dim` (a dark room; a lit subject on velvet stays above). */
const DIM_LUMA = 60;
/** Mean luma of the whole frame above which the photo is `bright` (overexposed): a white sweep with a subject stays below. */
const BRIGHT_LUMA = 240;
/** Ring luma difference, left half against right or top against bottom, above which the light is a `gradient`. */
const GRADIENT_LUMA = 40;

/**
 * The scene class of an RGBA frame, or null when the frame is not a valid image (alpha is ignored). Backdrop from the
 * ring's local texture, chroma and mean luma; lighting from the frame's mean luma and the ring's half-to-half spread.
 */
export function photoSceneClass(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number): PhotoSceneV1 | null {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0
    || rgba.length < width * height * 4) return null;
  const nx = Math.min(GRID, width);
  const ny = Math.min(GRID, height);
  const ringLeft = width * RING_FRACTION;
  const ringRight = width * (1 - RING_FRACTION);
  const ringTop = height * RING_FRACTION;
  const ringBottom = height * (1 - RING_FRACTION);
  let frameSum = 0;
  let innerSum = 0; let inner = 0;
  let ringSum = 0; let ring = 0; let ringChroma = 0;
  let stepSum = 0; let steps = 0;
  let leftSum = 0; let left = 0; let rightSum = 0; let right = 0;
  let topSum = 0; let top = 0; let bottomSum = 0; let bottom = 0;
  for (let j = 0; j < ny; j++) {
    const y = Math.floor(((j + 0.5) * height) / ny);
    const rowRing = y < ringTop || y >= ringBottom;
    let previous = -1;
    for (let i = 0; i < nx; i++) {
      const x = Math.floor(((i + 0.5) * width) / nx);
      const at = (y * width + x) * 4;
      const r = rgba[at]!; const g = rgba[at + 1]!; const b = rgba[at + 2]!;
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      frameSum += luma;
      if (!rowRing && x >= ringLeft && x < ringRight) {
        innerSum += luma; inner++; previous = -1;
        continue;
      }
      ringSum += luma; ring++;
      ringChroma += Math.max(r, g, b) - Math.min(r, g, b);
      if (previous >= 0) { stepSum += Math.abs(luma - previous); steps++; }
      previous = luma;
      if (x < width / 2) { leftSum += luma; left++; } else { rightSum += luma; right++; }
      if (y < height / 2) { topSum += luma; top++; } else { bottomSum += luma; bottom++; }
    }
  }
  const ringMean = ringSum / ring;
  const backdrop: PhotoSceneBackdrop = steps > 0 && stepSum / steps > TEXTURE_STEP ? 'textured'
    : ringChroma / ring > COLOUR_CHROMA ? 'plain-colour'
      : ringMean >= LIGHT_LUMA ? 'plain-light' : 'plain-dark';
  const half = (a: number, na: number, b: number, nb: number) => (na > 0 && nb > 0 ? Math.abs(a / na - b / nb) : 0);
  const spread = Math.max(half(leftSum, left, rightSum, right), half(topSum, top, bottomSum, bottom));
  const innerMean = inner > 0 ? innerSum / inner : frameSum / (nx * ny);
  const lighting: PhotoSceneLighting = innerMean < DIM_LUMA ? 'dim'
    : frameSum / (nx * ny) > BRIGHT_LUMA ? 'bright'
      : spread > GRADIENT_LUMA ? 'gradient' : 'even';
  return { backdrop, lighting };
}
