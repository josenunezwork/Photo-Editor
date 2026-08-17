/** Local, selection-bounded red-eye correction. */
export interface RedEyeImage {
  width: number;
  height: number;
  data: ArrayLike<number>;
}

/**
 * Desaturates only pixels with clear red-channel dominance and reins their
 * value toward the surrounding green/blue response. Alpha and unselected
 * pixels are byte-identical.  The selection is an explicit human gesture; no
 * detector chooses a face, eye, or region.
 */
export function removeRedEye(image: RedEyeImage, mask: ArrayLike<number>): Uint8ClampedArray {
  const output = new Uint8ClampedArray(image.data);
  const pixels = Math.min(mask.length, image.width * image.height);
  for (let pixel = 0; pixel < pixels; pixel += 1) {
    if ((mask[pixel] ?? 0) === 0) continue;
    const index = pixel * 4;
    const r = image.data[index] ?? 0;
    const g = image.data[index + 1] ?? 0;
    const b = image.data[index + 2] ?? 0;
    if (r < 40 || r <= g * 1.2 || r <= b * 1.2) continue;
    // G/B are a robust local pupil-value proxy: do not turn a flash highlight
    // black, but remove the saturated red component and preserve edge detail.
    const neutral = Math.round(Math.min(255, Math.max(0, (g + b) * 0.5 * 0.88)));
    output[index] = neutral;
    output[index + 1] = neutral;
    output[index + 2] = neutral;
  }
  return output;
}
