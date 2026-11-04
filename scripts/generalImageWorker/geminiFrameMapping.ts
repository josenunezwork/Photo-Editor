/** Experimental full-frame transport; only fixed source-derived transforms may move pixels. */
import { GENERAL_IMAGE_LIMITS } from '@/lib/automation/generalImage/types';

export interface GeminiFrameMapping {
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  readonly carrierWidth: number;
  readonly carrierHeight: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly offsetX: number;
  readonly offsetY: number;
}
const MAX_CARRIER_PIXELS = 2528 * 1696;
const linear = Float64Array.from({ length: 256 }, (_, value) => {
  const srgb = value / 255;
  return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
});
function srgbByte(value: number): number {
  const bounded = Math.max(0, Math.min(1, value));
  return Math.round(255 * (bounded <= 0.0031308 ? bounded * 12.92 : 1.055 * bounded ** (1 / 2.4) - 0.055));
}
function geometry(width: number, height: number, maxPixels: number): boolean {
  return Number.isSafeInteger(width) && Number.isSafeInteger(height) && width > 0 && height > 0 && width * height <= maxPixels;
}
/** Pixel-center coordinates map as carrier = source * scale + offset, with full edge coverage. */
export function createGeminiFrameMapping(sourceWidth: number, sourceHeight: number, carrierWidth: number, carrierHeight: number): GeminiFrameMapping | null {
  if (!geometry(sourceWidth, sourceHeight, GENERAL_IMAGE_LIMITS.maxPixels) || !geometry(carrierWidth, carrierHeight, MAX_CARRIER_PIXELS)) return null;
  const scaleX = carrierWidth / sourceWidth, scaleY = carrierHeight / sourceHeight;
  if (Math.min(scaleX, scaleY) < 0.25 || Math.max(scaleX, scaleY) > 8 || Math.max(scaleX / scaleY, scaleY / scaleX) > 1.25) return null;
  return Object.freeze({ sourceWidth, sourceHeight, carrierWidth, carrierHeight, scaleX, scaleY, offsetX: (scaleX - 1) / 2, offsetY: (scaleY - 1) / 2 });
}
function admitted(mapping: GeminiFrameMapping): void {
  const expected = createGeminiFrameMapping(mapping.sourceWidth, mapping.sourceHeight, mapping.carrierWidth, mapping.carrierHeight);
  if (!expected || expected.scaleX !== mapping.scaleX || expected.scaleY !== mapping.scaleY || expected.offsetX !== mapping.offsetX || expected.offsetY !== mapping.offsetY) throw new Error('Gemini full-frame mapping is not admitted.');
}
/** Bilinear filtering uses premultiplied linear light; hidden RGB cannot bleed through transparent neighbors. */
function resample(bytes: Uint8Array, width: number, height: number, outputWidth: number, outputHeight: number): Uint8Array {
  if (bytes.length !== width * height * 4) throw new Error('Gemini full-frame pixel dimensions are invalid.');
  if (width === outputWidth && height === outputHeight) return new Uint8Array(bytes);
  const output = new Uint8Array(outputWidth * outputHeight * 4);
  for (let y = 0; y < outputHeight; y++) {
    const sy = Math.max(0, Math.min(height - 1, (y + 0.5) * height / outputHeight - 0.5));
    const y0 = Math.floor(sy), y1 = Math.min(height - 1, y0 + 1), fy = sy - y0;
    for (let x = 0; x < outputWidth; x++) {
      const sx = Math.max(0, Math.min(width - 1, (x + 0.5) * width / outputWidth - 0.5));
      const x0 = Math.floor(sx), x1 = Math.min(width - 1, x0 + 1), fx = sx - x0;
      const a = (y0 * width + x0) * 4, b = (y0 * width + x1) * 4, c = (y1 * width + x0) * 4, d = (y1 * width + x1) * 4;
      const wa = (1 - fx) * (1 - fy) * bytes[a + 3]! / 255, wb = fx * (1 - fy) * bytes[b + 3]! / 255;
      const wc = (1 - fx) * fy * bytes[c + 3]! / 255, wd = fx * fy * bytes[d + 3]! / 255;
      const alpha = wa + wb + wc + wd, destination = (y * outputWidth + x) * 4;
      output[destination + 3] = Math.round(alpha * 255);
      if (alpha > 0) for (let channel = 0; channel < 3; channel++) output[destination + channel] = srgbByte((linear[bytes[a + channel]!]! * wa + linear[bytes[b + channel]!]! * wb + linear[bytes[c + channel]!]! * wc + linear[bytes[d + channel]!]! * wd) / alpha);
    }
  }
  return output;
}
export function prepareGeminiFullFrame(source: Uint8Array, mapping: GeminiFrameMapping): Uint8Array {
  admitted(mapping);
  return resample(source, mapping.sourceWidth, mapping.sourceHeight, mapping.carrierWidth, mapping.carrierHeight);
}
/** This nearest-neighbor guide is advisory; only the original native mask grants output permission. */
export function prepareGeminiFullFrameMask(mask: Uint8Array, mapping: GeminiFrameMapping): Uint8Array {
  admitted(mapping);
  const { sourceWidth, sourceHeight, carrierWidth, carrierHeight } = mapping;
  if (mask.length !== sourceWidth * sourceHeight * 4) throw new Error('Gemini full-frame mask dimensions are invalid.');
  const guide = new Uint8Array(carrierWidth * carrierHeight * 4);
  for (let y = 0; y < carrierHeight; y++) for (let x = 0; x < carrierWidth; x++) {
    const sx = Math.min(sourceWidth - 1, Math.floor((x + 0.5) * sourceWidth / carrierWidth));
    const sy = Math.min(sourceHeight - 1, Math.floor((y + 0.5) * sourceHeight / carrierHeight));
    const alpha = mask[(sy * sourceWidth + sx) * 4 + 3]!, offset = (y * carrierWidth + x) * 4;
    guide[offset] = guide[offset + 1] = guide[offset + 2] = alpha;
    guide[offset + 3] = 255;
  }
  return guide;
}
/** Resamples the whole carrier to source geometry, including areas outside permission; the caller zeroes it after use. */
export function mapGeminiFullFrame(candidate: Uint8Array, mapping: GeminiFrameMapping): Uint8Array {
  admitted(mapping);
  return resample(candidate, mapping.carrierWidth, mapping.carrierHeight, mapping.sourceWidth, mapping.sourceHeight);
}
/** The masked copy never expands native permission or replaces original alpha, including hidden RGB at alpha zero. */
export function pasteGeminiFullFrame(mapped: Uint8Array, source: Uint8Array, mask: Uint8Array | null): Uint8Array {
  if (mapped.length !== source.length || mask !== null && mask.length !== source.length) throw new Error('Gemini full-frame restoration dimensions are invalid.');
  const output = new Uint8Array(source);
  for (let offset = 0; offset < output.length; offset += 4) {
    if (source[offset + 3] === 0 || mask !== null && mask[offset + 3] === 0) continue;
    output[offset] = mapped[offset]!; output[offset + 1] = mapped[offset + 1]!; output[offset + 2] = mapped[offset + 2]!;
  }
  return output;
}
export function restoreGeminiFullFrame(candidate: Uint8Array, source: Uint8Array, mask: Uint8Array | null, mapping: GeminiFrameMapping): Uint8Array {
  admitted(mapping);
  if (source.length !== mapping.sourceWidth * mapping.sourceHeight * 4 || mask !== null && mask.length !== source.length) throw new Error('Gemini full-frame restoration dimensions are invalid.');
  const mapped = mapGeminiFullFrame(candidate, mapping);
  try { return pasteGeminiFullFrame(mapped, source, mask); }
  finally { mapped.fill(0); }
}
export function geminiFrameMappingMeasurements(mapping: GeminiFrameMapping): Readonly<Record<string, number>> {
  admitted(mapping);
  // Offsets are (scale - 1) / 2 and the carrier-to-source transform is its exact inverse, so only the scales are reported;
  // the measurement record stays within the 32-key limit that best-of ranking also appends to.
  return { frameMappingVersion: 1, sourceToCarrierScaleX: mapping.scaleX, sourceToCarrierScaleY: mapping.scaleY,
    carrierSourceX: 0, carrierSourceY: 0, carrierSourceAreaFraction: 1,
    transportResampled: Number(mapping.sourceWidth !== mapping.carrierWidth || mapping.sourceHeight !== mapping.carrierHeight) };
}
