/** Local, selection-bounded red-eye correction. */
export interface RedEyeImage {
  width: number;
  height: number;
  data: ArrayLike<number>;
}

/**
 * Corrects an already-bounded region and blends each corrected channel by the
 * exact 0..1 selection coverage. This keeps feathered selection edges smooth
 * without downsampling either the pixels or the selection mask.
 */
export function removeRedEyeRegion(image: RedEyeImage, coverage: ArrayLike<number>): Uint8Array {
  const output = new Uint8Array(image.data);
  const pixels = Math.min(coverage.length, image.width * image.height);
  for (let pixel = 0; pixel < pixels; pixel += 1) {
    const amount = Math.min(1, Math.max(0, coverage[pixel] ?? 0));
    if (amount === 0) continue;
    const index = pixel * 4;
    const r = image.data[index] ?? 0;
    const g = image.data[index + 1] ?? 0;
    const b = image.data[index + 2] ?? 0;
    if (r < 40 || r <= g * 1.2 || r <= b * 1.2) continue;
    const neutral = Math.round(Math.min(255, Math.max(0, (g + b) * 0.5 * 0.88)));
    output[index] = Math.round(r + (neutral - r) * amount);
    output[index + 1] = Math.round(g + (neutral - g) * amount);
    output[index + 2] = Math.round(b + (neutral - b) * amount);
  }
  return output;
}

/**
 * Desaturates only pixels with clear red-channel dominance and reins their
 * value toward the surrounding green/blue response. Alpha and unselected
 * pixels are byte-identical.  The selection is an explicit human gesture; no
 * detector chooses a face, eye, or region.
 */
export function removeRedEye(image: RedEyeImage, mask: ArrayLike<number>): Uint8ClampedArray {
  return new Uint8ClampedArray(removeRedEyeRegion(image, mask));
}
