/** Deterministic, allocation-bounded RGBA8 cover crop for Studio image layers. */
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';

const SRGB_BYTE_TO_LINEAR = (() => {
  const values = new Float32Array(256);
  for (let value = 0; value < values.length; value += 1) values[value] = srgbToLinearChannel(value / 255);
  return values;
})();

export interface StudioRgba8PixelsV1 {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8Array;
}

function rgbaByteLength(width: number, height: number): number | null {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) return null;
  const pixels = width * height;
  const bytes = pixels * 4;
  return Number.isSafeInteger(pixels) && Number.isSafeInteger(bytes) ? bytes : null;
}

/** Bilinear cover sampling at pixel centres with deterministic RGBA8 rounding. */
export function coverCropStudioRgba8V1(
  source: StudioRgba8PixelsV1,
  width: number,
  height: number,
  maximumBytes: number,
): Uint8Array | null {
  const sourceBytes = rgbaByteLength(source.width, source.height);
  const outputBytes = rgbaByteLength(width, height);
  if (sourceBytes === null || outputBytes === null || source.pixels.byteLength !== sourceBytes
    || !Number.isSafeInteger(maximumBytes) || maximumBytes < 1 || outputBytes > maximumBytes) return null;

  const scale = Math.max(width / source.width, height / source.height);
  const cropWidth = width / scale;
  const cropHeight = height / scale;
  const left = (source.width - cropWidth) / 2;
  const top = (source.height - cropHeight) / 2;
  const output = new Uint8Array(outputBytes);

  for (let y = 0; y < height; y += 1) {
    const sourceY = Math.min(source.height - 1, Math.max(0, top + ((y + 0.5) / scale) - 0.5));
    const y0 = Math.floor(sourceY);
    const y1 = Math.min(source.height - 1, y0 + 1);
    const yWeight = sourceY - y0;
    for (let x = 0; x < width; x += 1) {
      const sourceX = Math.min(source.width - 1, Math.max(0, left + ((x + 0.5) / scale) - 0.5));
      const x0 = Math.floor(sourceX);
      const x1 = Math.min(source.width - 1, x0 + 1);
      const xWeight = sourceX - x0;
      const destination = (y * width + x) * 4;
      const upperLeft = (y0 * source.width + x0) * 4;
      const upperRight = (y0 * source.width + x1) * 4;
      const lowerLeft = (y1 * source.width + x0) * 4;
      const lowerRight = (y1 * source.width + x1) * 4;
      const inverseX = 1 - xWeight;
      const inverseY = 1 - yWeight;
      const upperLeftWeight = inverseX * inverseY;
      const upperRightWeight = xWeight * inverseY;
      const lowerLeftWeight = inverseX * yWeight;
      const lowerRightWeight = xWeight * yWeight;
      const upperLeftAlpha = source.pixels[upperLeft + 3]! / 255;
      const upperRightAlpha = source.pixels[upperRight + 3]! / 255;
      const lowerLeftAlpha = source.pixels[lowerLeft + 3]! / 255;
      const lowerRightAlpha = source.pixels[lowerRight + 3]! / 255;
      const alpha = (upperLeftAlpha * upperLeftWeight) + (upperRightAlpha * upperRightWeight)
        + (lowerLeftAlpha * lowerLeftWeight) + (lowerRightAlpha * lowerRightWeight);
      output[destination + 3] = Math.round(alpha * 255);
      for (let channel = 0; channel < 3; channel += 1) {
        const premultiplied = (SRGB_BYTE_TO_LINEAR[source.pixels[upperLeft + channel]!]! * upperLeftAlpha * upperLeftWeight)
          + (SRGB_BYTE_TO_LINEAR[source.pixels[upperRight + channel]!]! * upperRightAlpha * upperRightWeight)
          + (SRGB_BYTE_TO_LINEAR[source.pixels[lowerLeft + channel]!]! * lowerLeftAlpha * lowerLeftWeight)
          + (SRGB_BYTE_TO_LINEAR[source.pixels[lowerRight + channel]!]! * lowerRightAlpha * lowerRightWeight);
        const straightLinear = alpha > 0 ? premultiplied / alpha : 0;
        output[destination + channel] = Math.round(Math.min(1, Math.max(0, linearToSrgbChannel(straightLinear))) * 255);
      }
    }
  }
  return output;
}
