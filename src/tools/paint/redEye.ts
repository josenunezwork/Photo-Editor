/** Local, selection-bounded red-eye correction. */
export interface RedEyeImage {
  width: number;
  height: number;
  data: ArrayLike<number>;
}

/**
 * Corrects an already-bounded region: only pixels with clear red-channel
 * dominance (stronger than skin) are desaturated toward their green/blue
 * response, ramping in smoothly with redness, each channel
 * blended by the exact 0..1 selection coverage so feathered edges stay smooth
 * without downsampling the pixels or the mask. Alpha and unselected pixels are
 * byte-identical. The selection is an explicit human gesture; no detector
 * chooses a face, eye, or region.
 */
export function removeRedEyeRegion(image: RedEyeImage, coverage: ArrayLike<number>): Uint8Array {
  const output = new Uint8Array(image.data);
  const pixels = Math.min(coverage.length, image.width * image.height);
  for (let pixel = 0; pixel < pixels; pixel += 1) {
    const amount = Math.min(1, Math.max(0, coverage[pixel] ?? 0));
    if (amount === 0) continue;
    const index = pixel * 4;
    // Hidden colour under a fully transparent pixel is not red-eye.
    if ((image.data[index + 3] ?? 255) === 0) continue;
    const r = image.data[index] ?? 0;
    const g = image.data[index + 1] ?? 0;
    const b = image.data[index + 2] ?? 0;
    // Skin and eyelids sit at red/max(green, blue) <= 1.6; flash pupils reach full weight at 2.2.
    const maxGB = Math.max(g, b);
    if (r < 40 || r <= maxGB * 1.6) continue;
    const ratio = maxGB > 0 ? r / maxGB : 2.2;
    const weight = amount * Math.min(1, (ratio - 1.6) / 0.6);
    const neutral = Math.round(Math.min(255, Math.max(0, (g + b) * 0.5 * 0.88)));
    output[index] = Math.round(r + (neutral - r) * weight);
    output[index + 1] = Math.round(g + (neutral - g) * weight);
    output[index + 2] = Math.round(b + (neutral - b) * weight);
  }
  return output;
}
