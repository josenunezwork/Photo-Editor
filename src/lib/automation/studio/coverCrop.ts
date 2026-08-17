/** Deterministic, allocation-bounded RGBA8 cover crop for Studio image layers. */
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color';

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
      const weights = [(1 - xWeight) * (1 - yWeight), xWeight * (1 - yWeight), (1 - xWeight) * yWeight, xWeight * yWeight] as const;
      const offsets = [upperLeft, upperRight, lowerLeft, lowerRight] as const;
      let alpha = 0;
      for (let sample = 0; sample < 4; sample += 1) alpha += (source.pixels[offsets[sample]! + 3]! / 255) * weights[sample]!;
      output[destination + 3] = Math.round(alpha * 255);
      for (let channel = 0; channel < 3; channel += 1) {
        let premultiplied = 0;
        for (let sample = 0; sample < 4; sample += 1) {
          const sampleAlpha = source.pixels[offsets[sample]! + 3]! / 255;
          premultiplied += srgbToLinearChannel(source.pixels[offsets[sample]! + channel]! / 255) * sampleAlpha * weights[sample]!;
        }
        const straightLinear = alpha > 0 ? premultiplied / alpha : 0;
        output[destination + channel] = Math.round(Math.min(1, Math.max(0, linearToSrgbChannel(straightLinear))) * 255);
      }
    }
  }
  return output;
}
