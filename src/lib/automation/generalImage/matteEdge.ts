import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import type { RgbCrop } from './layerProgramTypes';

const EDGE_RADIUS = 2;
const SAMPLE_RADIUS = 5;
const MIN_SEPARATION_SQUARED = 0.0025;

export interface MatteEdge {
  /** Fraction of the edited surface in the original photograph. */
  readonly fraction: Uint8Array;
  /** Photo with the recovered straight foreground in place of mixed pixels. */
  readonly foreground: RgbCrop;
  /** Marks pixels whose original colour contains a separable background contribution. */
  readonly separated: Uint8Array;
}

function nearOpposite(alpha: Uint8Array, width: number, height: number, x: number, y: number, radius: number): boolean {
  const side = alpha[y * width + x]! >= 128;
  const left = Math.max(0, x - radius), right = Math.min(width - 1, x + radius);
  const top = Math.max(0, y - radius), bottom = Math.min(height - 1, y + radius);
  const upper = top * width, lower = bottom * width, row = y * width;
  return (alpha[row + left]! >= 128) !== side || (alpha[row + right]! >= 128) !== side
    || (alpha[upper + x]! >= 128) !== side || (alpha[lower + x]! >= 128) !== side
    || (alpha[upper + left]! >= 128) !== side || (alpha[upper + right]! >= 128) !== side
    || (alpha[lower + left]! >= 128) !== side || (alpha[lower + right]! >= 128) !== side;
}

/**
 * Fits the photo pixel to the line between nearby opaque samples on the two sides of
 * the matte. Ambiguous colours retain the supplied matte. Searching a fixed window
 * only in the band keeps the work bounded even on a native-size crop.
 */
export function estimateMatteEdge(
  crop: RgbCrop,
  alpha: Uint8Array,
  outerBand: Uint8Array,
  allowOuter: boolean,
  preserveSoftWeights = false,
): MatteEdge {
  const { width, height, data } = crop;
  const fraction = alpha.slice();
  const separated = new Uint8Array(alpha.length);
  let foreground = data;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const prior = alpha[i]!;
      if (!prior && (!allowOuter || !outerBand[i])) continue;
      if (preserveSoftWeights && prior > 0 && prior < 255) continue;
      if (!nearOpposite(alpha, width, height, x, y, EDGE_RADIUS)) continue;
      const p = i * 4;
      if (data[p + 3] !== 255) continue;

      let front = -1, back = -1;
      let frontDistance = Infinity, backDistance = Infinity;
      for (let yy = Math.max(0, y - SAMPLE_RADIUS); yy <= Math.min(height - 1, y + SAMPLE_RADIUS); yy++) {
        for (let xx = Math.max(0, x - SAMPLE_RADIUS); xx <= Math.min(width - 1, x + SAMPLE_RADIUS); xx++) {
          const j = yy * width + xx;
          const a = alpha[j]!;
          const distance = (x - xx) ** 2 + (y - yy) ** 2;
          if (distance <= EDGE_RADIUS ** 2 || data[j * 4 + 3] !== 255) continue;
          if (a === 255 && distance < frontDistance && !nearOpposite(alpha, width, height, xx, yy, 1)) {
            front = j * 4;
            frontDistance = distance;
          } else if (a === 0 && distance < backDistance && !nearOpposite(alpha, width, height, xx, yy, 1)) {
            back = j * 4;
            backDistance = distance;
          }
        }
      }
      if (front < 0 || back < 0) continue;
      const br = SRGB8_TO_LINEAR[data[back]!]!, bg = SRGB8_TO_LINEAR[data[back + 1]!]!, bb = SRGB8_TO_LINEAR[data[back + 2]!]!;
      const dr = SRGB8_TO_LINEAR[data[front]!]! - br;
      const dg = SRGB8_TO_LINEAR[data[front + 1]!]! - bg;
      const db = SRGB8_TO_LINEAR[data[front + 2]!]! - bb;
      const separation = dr * dr + dg * dg + db * db;
      if (separation < MIN_SEPARATION_SQUARED) continue;
      const cr = SRGB8_TO_LINEAR[data[p]!]! - br;
      const cg = SRGB8_TO_LINEAR[data[p + 1]!]! - bg;
      const cb = SRGB8_TO_LINEAR[data[p + 2]!]! - bb;
      const fit = (cr * dr + cg * dg + cb * db) / separation;
      const projected = Math.min(1, Math.max(0, fit));
      const er = cr - projected * dr, eg = cg - projected * dg, eb = cb - projected * db;
      // Bound perpendicular error and extrapolation so unrelated texture cannot open the matte.
      if (er * er + eg * eg + eb * eb > Math.min(0.0016, separation * 0.04)) continue;
      if (fit < -0.08 || fit > 1.08) continue;
      // Treat near-endpoint matches as pure to avoid writing sensor and quantization noise into the surround.
      const amount = projected < 0.025 ? 0 : projected > 0.975 ? 1 : projected;
      fraction[i] = Math.round(amount * 255);
      if (amount === 0 || amount === 1) continue;

      if (foreground === data) foreground = data.slice();
      separated[i] = 1;
      // Assign the fit residual to both endpoints with the minimum squared colour correction.
      // This retains local texture without dividing by a near-zero coverage.
      const residualGain = amount / (amount * amount + (1 - amount) ** 2);
      foreground[p] = encodeLinear(br + dr + residualGain * er);
      foreground[p + 1] = encodeLinear(bg + dg + residualGain * eg);
      foreground[p + 2] = encodeLinear(bb + db + residualGain * eb);
    }
  }
  return { fraction, foreground: { ...crop, data: foreground }, separated };
}

/**
 * Replaces the foreground contribution in a mixed pixel. The original background,
 * including any fit residual, remains in the photo. A clear replacement removes
 * only the edited fraction and returns straight RGB for the remaining alpha.
 */
export function compositeMatteEdge(
  original: Uint8Array, foreground: Uint8Array, edited: Uint8Array, out: Uint8Array, offset: number, weight: number, editedOffset = offset,
): void {
  const editedAlpha = edited[editedOffset + 3]! / 255;
  const alpha = 1 - weight * (1 - editedAlpha);
  out[editedOffset + 3] = Math.round(alpha * 255);
  for (let channel = 0; channel < 3; channel++) {
    const p = offset + channel;
    out[editedOffset + channel] = encodeLinear((
      SRGB8_TO_LINEAR[original[p]!]!
      + weight * (editedAlpha * SRGB8_TO_LINEAR[edited[editedOffset + channel]!]! - SRGB8_TO_LINEAR[foreground[p]!]!)
    ) / alpha);
  }
}
