/**
 * A held photo's scene class (backdrop and light) for shadow context records. Pure and deterministic: a fixed grid of
 * at most 64x64 samples, no per-call allocation beyond the returned class, and nothing that decides output reads it.
 */
import type { PhotoSceneBackdrop, PhotoSceneLighting, PhotoSceneV1 } from './contextTypes';

/** Version token for stored photo-feature rows so records from this sort stay distinct from earlier ones. */
export const PHOTO_SCENE_CLASSIFIER = 'ring-steps-v2';

/** Samples per side, at most; a smaller image samples each column or row once. */
const GRID = 64;
/** The border ring is the outer 6% of each side: where a backdrop shows around a centred subject. */
const RING_FRACTION = 0.06;
/**
 * Mean absolute luma step between horizontally or vertically adjacent ring samples above which the backdrop is
 * `textured`. A smooth light falloff moves about 2 per step; a seamless paper's noise stays under 4; wood grain or
 * fabric in either direction sits well above 12.
 */
export const TEXTURE_STEP = 12;
/**
 * Single-step luma jump between adjacent ring samples that marks a hard tone seam (such as a wall-and-floor horizon).
 * Measured locally rather than by global side-to-side spread so a smooth studio lighting gradient stays a plain
 * backdrop with `lighting: 'gradient'`; note that a subject reaching into the outer 6% ring also creates a seam.
 */
export const SEAM_STEP = 24;
/**
 * Adjacent ring pairs along one axis that must exceed `SEAM_STEP` to call a two-tone seam `textured`. Requiring 4 in
 * one direction ignores an isolated stray pixel (at most 2 per axis) while catching any seam crossing the 4-sample ring.
 */
export const SEAM_STEPS = 4;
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

// Module-level scratch buffers for the fixed 64-column grid: photoSceneClass is synchronous and pure, so reusing them
// avoids per-call heap allocations on the hot look-run and CLI batch paths.
const prevCol = new Float64Array(GRID);
const colX = new Int32Array(GRID);

/**
 * The scene class of an RGBA frame, or null when the frame is not a valid image (alpha is ignored). Backdrop from the
 * ring's horizontal/vertical local steps, two-tone seam jumps, chroma and mean luma; lighting from the frame's mean
 * luma and the ring's half-to-half spread.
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
  const halfW = width / 2;
  const halfH = height / 2;
  // x(i) is non-decreasing, so inner columns and left-half columns each form a single contiguous range.
  let innerStart = nx;
  let innerEnd = nx;
  let midCol = nx;
  for (let i = 0; i < nx; i++) {
    const x = Math.floor(((i + 0.5) * width) / nx);
    colX[i] = x * 4;
    prevCol[i] = -1;
    if (innerStart === nx && x >= ringLeft && x < ringRight) innerStart = i;
    if (innerStart < nx && innerEnd === nx && x >= ringRight) innerEnd = i;
    if (midCol === nx && x >= halfW) midCol = i;
  }
  let innerSum = 0; let inner = 0;
  let ringSum = 0; let ring = 0; let ringChroma = 0;
  let hStepSum = 0; let hSteps = 0; let hSharp = 0;
  let vStepSum = 0; let vSteps = 0; let vSharp = 0;
  let leftSum = 0; let left = 0; let rightSum = 0; let right = 0;
  let topSum = 0; let top = 0; let bottomSum = 0; let bottom = 0;
  let clearedInnerCols = false;

  for (let j = 0; j < ny; j++) {
    const y = Math.floor(((j + 0.5) * height) / ny);
    const rowBase = y * width * 4;
    const rowRing = y < ringTop || y >= ringBottom;
    const rowTop = y < halfH;
    let prevRow = -1;
    for (let i = 0; i < nx; i++) {
      if (!rowRing && i === innerStart && innerStart < innerEnd) {
        if (!clearedInnerCols) {
          for (let k = innerStart; k < innerEnd; k++) prevCol[k] = -1;
          clearedInnerCols = true;
        }
        for (let k = innerStart; k < innerEnd; k++) {
          const at = rowBase + colX[k]!;
          innerSum += 0.2126 * rgba[at]! + 0.7152 * rgba[at + 1]! + 0.0722 * rgba[at + 2]!;
        }
        inner += innerEnd - innerStart;
        prevRow = -1;
        i = innerEnd - 1;
        continue;
      }
      const at = rowBase + colX[i]!;
      const r = rgba[at]!; const g = rgba[at + 1]!; const b = rgba[at + 2]!;
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      ringSum += luma; ring++;
      const maxC = r > g ? (r > b ? r : b) : (g > b ? g : b);
      const minC = r < g ? (r < b ? r : b) : (g < b ? g : b);
      ringChroma += maxC - minC;
      if (prevRow >= 0) {
        const step = Math.abs(luma - prevRow);
        hStepSum += step; hSteps++;
        if (step > SEAM_STEP) hSharp++;
      }
      const above = prevCol[i]!;
      if (above >= 0) {
        const step = Math.abs(luma - above);
        vStepSum += step; vSteps++;
        if (step > SEAM_STEP) vSharp++;
      }
      prevRow = luma;
      prevCol[i] = luma;
      if (i < midCol) { leftSum += luma; left++; } else { rightSum += luma; right++; }
      if (rowTop) { topSum += luma; top++; } else { bottomSum += luma; bottom++; }
    }
  }
  const frameSum = ringSum + innerSum;
  const ringMean = ringSum / ring;
  const textured = (hSteps > 0 && hStepSum / hSteps > TEXTURE_STEP)
    || (vSteps > 0 && vStepSum / vSteps > TEXTURE_STEP)
    || hSharp >= SEAM_STEPS
    || vSharp >= SEAM_STEPS;
  const backdrop: PhotoSceneBackdrop = textured ? 'textured'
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
