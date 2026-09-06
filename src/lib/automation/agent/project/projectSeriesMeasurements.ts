import { srgbToLinearChannel } from '@/lib/color/color';
import { srgb8ToLabInto } from '@/lib/automation/agent/agentColorDifference';

export interface ProjectSeriesRasterV1 {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8Array | Uint8ClampedArray;
}
export interface ProjectSeriesMeasurementsV1 {
  readonly sampled: number;
  readonly valid: number;
  readonly medianLuminance: number;
  readonly probableMonochrome: boolean;
}
export interface ProjectSeriesNeutralMeasurementsV1 { readonly valid: number; readonly meanChroma: number; readonly meanLightness: number }
const LINEAR = Float64Array.from({ length: 256 }, (_, value) => srgbToLinearChannel(value / 255));
const MAX_SAMPLES = 65_536;

export function projectSeriesRasterValidV1(raster: ProjectSeriesRasterV1): boolean {
  return Number.isSafeInteger(raster.width) && Number.isSafeInteger(raster.height) && raster.width > 0 && raster.height > 0
    && raster.width * raster.height <= 3_000_000 && raster.pixels.length === raster.width * raster.height * 4;
}
function luminance(pixels: ProjectSeriesRasterV1['pixels'], offset: number): number {
  return 0.2126729 * LINEAR[pixels[offset]] + 0.7151522 * LINEAR[pixels[offset + 1]] + 0.072175 * LINEAR[pixels[offset + 2]];
}
/** Deterministic evenly distributed statistics; never a replacement for full-size output proof. */
export function measureProjectSeriesV1(raster: ProjectSeriesRasterV1): ProjectSeriesMeasurementsV1 | null {
  if (!projectSeriesRasterValidV1(raster)) return null;
  const total = raster.width * raster.height, sampled = Math.min(total, MAX_SAMPLES), values = new Float64Array(sampled);
  let valid = 0, monochrome = 0;
  const lab = new Float64Array(3);
  for (let index = 0; index < sampled; index += 1) {
    const offset = Math.floor((index + 0.5) * total / sampled) * 4;
    if (raster.pixels[offset + 3] / 255 < 0.99) continue;
    const y = luminance(raster.pixels, offset);
    if (y < 0.01 || y > 0.95) continue;
    values[valid++] = y;
    srgb8ToLabInto(raster.pixels[offset], raster.pixels[offset + 1], raster.pixels[offset + 2], lab);
    if (Math.hypot(lab[1], lab[2]) < 3) monochrome += 1;
  }
  if (valid < 1024 || valid / sampled < 0.1) return null;
  const sorted = values.subarray(0, valid).sort(), middle = Math.floor(valid / 2);
  const medianLuminance = valid % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  return { sampled, valid, medianLuminance, probableMonochrome: monochrome / valid >= 0.95 };
}

export function measureProjectSeriesNeutralV1(raster: ProjectSeriesRasterV1, rect: Readonly<{ x: number; y: number; width: number; height: number }>): ProjectSeriesNeutralMeasurementsV1 | null {
  if (!projectSeriesRasterValidV1(raster) || ![rect.x, rect.y, rect.width, rect.height].every(Number.isSafeInteger)
    || rect.x < 0 || rect.y < 0 || rect.width <= 0 || rect.height <= 0 || rect.x + rect.width > raster.width || rect.y + rect.height > raster.height) return null;
  const total = rect.width * rect.height, sampled = Math.min(total, MAX_SAMPLES);
  let valid = 0, sumChroma = 0, sumLightness = 0;
  const lab = new Float64Array(3);
  for (let index = 0; index < sampled; index += 1) {
    const at = Math.floor((index + 0.5) * total / sampled), offset = ((rect.y + Math.floor(at / rect.width)) * raster.width + rect.x + at % rect.width) * 4;
    if (raster.pixels[offset + 3] / 255 < 0.99) continue;
    const y = luminance(raster.pixels, offset);
    if (y < 0.01 || y > 0.95) continue;
    srgb8ToLabInto(raster.pixels[offset], raster.pixels[offset + 1], raster.pixels[offset + 2], lab);
    sumChroma += Math.hypot(lab[1], lab[2]); sumLightness += lab[0]; valid += 1;
  }
  return valid < 256 ? null : { valid, meanChroma: sumChroma / valid, meanLightness: sumLightness / valid };
}

/** Every output pixel is checked; a successful small preview cannot pass this gate. */
export function proveProjectSeriesOutputV1(before: ProjectSeriesRasterV1, after: ProjectSeriesRasterV1): 'passed' | 'clipping-increased' | 'preservation-unverifiable' {
  if (!projectSeriesRasterValidV1(before) || !projectSeriesRasterValidV1(after) || before.width !== after.width || before.height !== after.height) return 'preservation-unverifiable';
  let opaque = 0, beforeHighlight = 0, afterHighlight = 0, beforeShadow = 0, afterShadow = 0;
  for (let offset = 0; offset < before.pixels.length; offset += 4) {
    if (before.pixels[offset + 3] !== after.pixels[offset + 3]) return 'preservation-unverifiable';
    if (before.pixels[offset + 3] / 255 < 0.99) continue;
    opaque += 1;
    const b = before.pixels, a = after.pixels;
    if (Math.max(b[offset], b[offset + 1], b[offset + 2]) === 255) beforeHighlight += 1;
    if (Math.max(a[offset], a[offset + 1], a[offset + 2]) === 255) afterHighlight += 1;
    if (Math.min(b[offset], b[offset + 1], b[offset + 2]) === 0) beforeShadow += 1;
    if (Math.min(a[offset], a[offset + 1], a[offset + 2]) === 0) afterShadow += 1;
  }
  if (opaque === 0) return 'preservation-unverifiable';
  return afterHighlight - beforeHighlight > opaque * 0.001 || afterShadow - beforeShadow > opaque * 0.001 ? 'clipping-increased' : 'passed';
}
