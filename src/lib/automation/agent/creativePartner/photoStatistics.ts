import type { CreativeAssignmentOperationValueV1 } from './assignmentTypes';

/** Local composite estimates, never provider input or preservation evidence (ADR 0103). */
export interface PhotoStatistics {
  readonly sampleCount: number;
  readonly colorRangeFractions?: readonly number[];
  readonly medianLuminance: number;
  readonly lowLuminance: number;
  readonly highLuminance: number;
  readonly highlightChannel: number;
  readonly medianSaturation: number;
  readonly colourfulFraction: number;
  readonly neutralCount: number;
  readonly neutralMean: readonly [number, number, number];
}
export type AutoCorrectionKind = 'all' | 'light' | 'colour';

/** Whole phrases only: unconsumed meaning must keep the existing unserved response. */
export function autoCorrectionKind(text: string): AutoCorrectionKind | null {
  const words = text.trim().toLowerCase().replace(/[.!?]+$/u, '').replace(/\s+/gu, ' ').replace(/^please /u, '').replace(/ please$/u, '');
  if (/^(?:enhance|auto enhance|auto|auto fix|fix it|fix this photo|make it better|improve it|improve this photo|make it look professional)$/u.test(words)) return 'all';
  if (/^fix the (?:lighting|exposure)$/u.test(words)) return 'light';
  if (/^(?:fix the (?:colou?rs|white balance)|remove the colou?r cast|balance the colou?rs)$/u.test(words)) return 'colour';
  return null;
}
const linear = (value: number): number => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
const srgb = (value: number): number => value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055;
const LINEAR = Float64Array.from({ length: 256 }, (_, i) => linear(i / 255));
const clamp = (value: number, low: number, high: number): number => Math.max(low, Math.min(high, value));
function percentile(histogram: Uint32Array, count: number, fraction: number): number {
  const rank = Math.max(1, Math.ceil(count * fraction));
  let total = 0;
  for (let i = 0; i < histogram.length; i++) {
    total += histogram[i]!;
    if (total >= rank) return i / (histogram.length - 1);
  }
  return 1;
}

/** RGBA is top-left sRGB. Optional coverage has one alpha8 value per sample pixel. */
export function analysePhotoStatistics(rgba: Uint8Array | Uint8ClampedArray, coverage?: Uint8Array): PhotoStatistics | null {
  const pixels = rgba.length / 4;
  if (!Number.isInteger(pixels) || pixels < 1 || pixels > 256 * 256 || coverage && coverage.length !== pixels) return null;
  const luminance = new Uint32Array(4096), maximum = new Uint32Array(256), saturation = new Uint32Array(256);
  const colorCounts = [0, 0, 0, 0, 0, 0];
  let sampleCount = 0, colourful = 0, neutralCount = 0, red = 0, green = 0, blue = 0;
  for (let i = 0; i < pixels; i++) {
    const offset = i * 4;
    if (rgba[offset + 3] === 0 || coverage && coverage[i] === 0) continue;
    const r = rgba[offset]!, g = rgba[offset + 1]!, b = rgba[offset + 2]!;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const sat = max === 0 ? 0 : (max - min) / max;
    const light = 0.2126 * LINEAR[r]! + 0.7152 * LINEAR[g]! + 0.0722 * LINEAR[b]!;
    luminance[Math.round(light * 4095)]!++;
    maximum[max]!++; saturation[Math.round(sat * 255)]!++; sampleCount++;
    if (sat > 0.6) colourful++;
    if (sat >= 0.08 && max - min >= 8) {
      const delta = max - min;
      const sextant = max === r ? ((g - b) / delta + 6) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
      colorCounts[Math.floor(sextant + 0.5) % 6]!++;
    }
    if (sat <= 0.4 && light >= 0.03 && max < 250) {
      neutralCount++; red += r / 255; green += g / 255; blue += b / 255;
    }
  }
  if (sampleCount === 0) return null;
  return Object.freeze({ sampleCount, colorRangeFractions: Object.freeze(colorCounts.map(count => count / sampleCount)), medianLuminance: percentile(luminance, sampleCount, 0.5),
    lowLuminance: percentile(luminance, sampleCount, 0.01), highLuminance: percentile(luminance, sampleCount, 0.99),
    highlightChannel: percentile(maximum, sampleCount, 0.995), medianSaturation: percentile(saturation, sampleCount, 0.5),
    colourfulFraction: colourful / sampleCount, neutralCount,
    neutralMean: Object.freeze([red / Math.max(1, neutralCount), green / Math.max(1, neutralCount), blue / Math.max(1, neutralCount)]) as readonly [number, number, number] });
}

/** Conservative native values; estimates choose amounts, never new execution authority. */
export function autoCorrection(stats: PhotoStatistics, kind: AutoCorrectionKind = 'all'): readonly CreativeAssignmentOperationValueV1[] {
  const operations: CreativeAssignmentOperationValueV1[] = [];
  const { colorRangeFractions: _colors, ...correctionStatistics } = stats;
  if (stats.sampleCount < 1 || !Object.values(correctionStatistics).flat().every(Number.isFinite)) return operations;
  if (kind !== 'colour') {
    const mid = stats.medianLuminance;
    const wanted = mid > 0 && mid < 0.12 ? Math.log2(0.18 / mid) : mid > 0.32 ? Math.log2(0.25 / mid) : 0;
    const ceiling = stats.highlightChannel > 0 ? -Math.log2(linear(stats.highlightChannel)) : 1;
    // Round toward safety so quantisation cannot exceed the sampled highlight ceiling.
    const exposure = Math.floor(clamp(Math.min(wanted, ceiling), -1, 1) * 1000);
    const liftShadows = stats.lowLuminance <= 0.003 && mid >= 0.12 && mid <= 0.32;
    const recoverHighlights = stats.highLuminance >= 0.9 && mid > 0 && mid < 0.12;
    const toneCorrection = liftShadows || recoverHighlights;
    if (toneCorrection) operations.push({ kind: 'shadows-highlights',
      shadowsPermille: liftShadows ? 350 : stats.lowLuminance <= 0.03 ? 250 : 0,
      highlightsPermille: recoverHighlights ? -350 : 0 });
    const appliedExposure = !toneCorrection && Math.abs(exposure) >= 80 ? exposure : 0;
    if (appliedExposure !== 0) operations.push({ kind: 'exposure', exposureMilliEv: appliedExposure });
    const gain = 2 ** (appliedExposure / 1000);
    const low = srgb(stats.lowLuminance * gain), high = srgb(stats.highLuminance * gain);
    const range = high - low;
    // A contrast stretch around grey would swallow a lift while the midtones remain dark.
    const correctedMidtone = srgb(mid * gain);
    if (!toneCorrection && range > 0.04 && range < 0.6 && correctedMidtone >= 0.4 && correctedMidtone <= 0.7) {
      const head = srgb(linear(stats.highlightChannel) * gain);
      const safeSlope = head > 0.5 ? 0.5 / Math.max(0.001, head - 0.5) : 2;
      const slope = Math.min(0.7 / range, safeSlope);
      const contrast = Math.floor(clamp(4 * Math.atan(slope) / Math.PI - 1, 0, 0.18) * 1000);
      if (contrast >= 30) operations.push({ kind: 'brightness-contrast', brightnessPermille: 0, contrastPermille: contrast });
    }
  }
  if (kind !== 'light' && stats.colourfulFraction < 0.25 && stats.medianSaturation < 0.45
    && stats.neutralCount >= Math.max(8, stats.sampleCount * 0.15)) {
    const [r, g, b] = stats.neutralMean, rb = (r + b) / 2;
    const warmth = r + b > 0 ? clamp((b - r) / (0.3 * (r + b)) * 0.5, -0.3, 0.3) : 0;
    const tint = g + rb > 0 ? clamp((g - rb) / (0.12 * g + 0.06 * rb) * 0.5, -0.15, 0.15) : 0;
    const temperaturePermille = Math.abs(warmth) >= 0.025 ? Math.round(warmth * 1000) : 0;
    const tintPermille = Math.abs(tint) >= 0.025 ? Math.round(tint * 1000) : 0;
    if (temperaturePermille || tintPermille) operations.push({ kind: 'temperature', temperaturePermille, tintPermille });
  }
  if (kind === 'all' && stats.medianSaturation > 0.015 && stats.medianSaturation < 0.16 && stats.colourfulFraction < 0.1) {
    operations.push({ kind: 'vibrance', vibrancePermille: 80, saturationPermille: 0 });
  }
  return Object.freeze(operations);
}

/** Pixel centers determine coverage identically for browser commands and offline rendering. */
export function analysePhotoRegionStatistics(sample: Readonly<{ width: number; height: number; data: Uint8Array | Uint8ClampedArray }>, region: Readonly<{ x: number; y: number; width: number; height: number }>): PhotoStatistics | null {
  if (!Number.isInteger(sample.width) || !Number.isInteger(sample.height) || sample.width < 1 || sample.height < 1
    || sample.width * sample.height > 256 * 256 || sample.data.length !== sample.width * sample.height * 4
    || ![region.x, region.y, region.width, region.height].every(Number.isFinite)
    || region.x < 0 || region.y < 0 || region.width <= 0 || region.height <= 0 || region.x + region.width > 1 || region.y + region.height > 1) return null;
  const coverage = new Uint8Array(sample.width * sample.height);
  for (let row = 0; row < sample.height; row++) for (let col = 0; col < sample.width; col++) {
    const x = (col + .5) / sample.width, y = (row + .5) / sample.height;
    if (x >= region.x && x < region.x + region.width && y >= region.y && y < region.y + region.height) coverage[row * sample.width + col] = 255;
  }
  return analysePhotoStatistics(sample.data, coverage);
}
