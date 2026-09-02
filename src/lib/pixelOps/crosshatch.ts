/**
 * Crosshatch pencil sketch (tonal hatching NPR).
 *
 * Reproduces pen-and-ink / pencil crosshatching, where tone is built up by the
 * DENSITY of overlaid line sets rather than by shading: bright areas stay blank,
 * and as a region darkens, successive sets of parallel hatch lines are added at the
 * classic engraving angles (one set → diagonal hatch, two → crosshatch, then
 * horizontal and vertical) until the darkest tones read as a dense mesh. Distinct
 * from the edge-contour stylizers (XDoG ink, Canny) and the dot-based ones (stipple,
 * halftone): here the marks are oriented strokes whose count encodes luminance.
 * Pure, deterministic, no GPU. Alpha preserved.
 */

export interface CrosshatchImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface CrosshatchOptions {
  /** Line spacing in px. Clamped >= 2. Default 5. */
  spacing?: number;
  /** Line thickness in px. Default 1.2. */
  lineWidth?: number;
  /** Luma thresholds (descending, 0..1) at which each successive hatch set turns on.
   *  Default [0.8, 0.6, 0.4, 0.2] → up to 4 overlaid sets. */
  thresholds?: number[];
}

const REC709 = [0.2126, 0.7152, 0.0722] as const;
// Classic engraving hatch angles, applied in order as tone darkens.
const ANGLES = [
  (45 * Math.PI) / 180,
  (135 * Math.PI) / 180,
  0,
  (90 * Math.PI) / 180,
];

/**
 * Apply crosshatch hatching. Returns a new black-on-white image; the input is not
 * mutated and fully-transparent pixels keep their original RGB.
 */
export function crosshatch(img: CrosshatchImage, options: CrosshatchOptions = {}): CrosshatchImage {
  const { width, height, data } = img;
  const out: CrosshatchImage = { width, height, data: new Uint8ClampedArray(data) };
  if (width < 2 || height < 2) return out;

  const spacing = Math.max(2, options.spacing ?? 5);
  const lineWidth = Math.max(0.1, options.lineWidth ?? 1.2);
  const thresholds = (options.thresholds ?? [0.8, 0.6, 0.4, 0.2]).slice(0, ANGLES.length);

  // Precompute the projection bases for each angle.
  const cos = ANGLES.map((a) => Math.cos(a));
  const sin = ANGLES.map((a) => Math.sin(a));

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      if (data[i + 3] === 0) continue; // leave transparent pixels untouched

      const luma = (data[i] * REC709[0] + data[i + 1] * REC709[1] + data[i + 2] * REC709[2]) / 255;

      // Number of active hatch sets = how many thresholds the luma falls below.
      let inked = false;
      for (let k = 0; k < thresholds.length; k += 1) {
        if (luma <= thresholds[k]) {
          const proj = x * cos[k] + y * sin[k];
          const m = proj - Math.floor(proj / spacing) * spacing; // [0, spacing)
          if (m < lineWidth) {
            inked = true;
            break;
          }
        }
      }

      const v = inked ? 30 : 255; // ink vs paper
      out.data[i] = v;
      out.data[i + 1] = v;
      out.data[i + 2] = v;
      // alpha preserved.
    }
  }

  return out;
}
