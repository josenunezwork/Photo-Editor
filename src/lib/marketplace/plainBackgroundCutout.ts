import { createSelectionFromNormalizedMask, featherSelection, growSelection, shrinkSelection } from '@/model/Selection';
import { fuzzySelect, type PixelBuffer } from '@/tools/select/fuzzy';
import { labelComponents } from './morphology';

export interface CutoutAssessment { valid: boolean; coverage: number; mainBodyShare: number }

export function assessCutout(alpha: Uint8Array, width: number, height: number): CutoutAssessment {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || alpha.length !== width * height) {
    return { valid: false, coverage: 0, mainBodyShare: 0 };
  }
  const binary = new Uint8Array(alpha.length);
  let count = 0;
  for (let i = 0; i < alpha.length; i += 1) {
    if (alpha[i]! >= 128) {
      binary[i] = 1;
      count += 1;
    }
  }
  const coverage = count / binary.length;
  if (coverage < 0.01 || coverage > 0.95) return { valid: false, coverage, mainBodyShare: 0 };
  const { components, labels } = labelComponents(binary, width, height);
  const mainBodyShare = components.reduce((largest, part) => Math.max(largest, part.pixels), 0) / count;
  const main = components.reduce((largest, part) => part.pixels > largest.pixels ? part : largest);
  const mainId = main.id;
  let perimeter = 0;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const i = row + x;
      if (labels[i] !== mainId) continue;
      if (x === 0 || labels[i - 1] !== mainId) perimeter += 1;
      if (x === width - 1 || labels[i + 1] !== mainId) perimeter += 1;
      if (y === 0 || labels[i - width] !== mainId) perimeter += 1;
      if (y === height - 1 || labels[i + width] !== mainId) perimeter += 1;
    }
  }
  return { valid: mainBodyShare >= 0.9 && perimeter / Math.sqrt(main.pixels) <= 12, coverage, mainBodyShare };
}

function computePlainBackgroundCutoutPair(source: PixelBuffer): { alpha: Uint8Array; unfeathered: Uint8Array } | null {
  const { width, height, data } = source;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 3 || height < 3 || data.length !== width * height * 4) return null;
  const edge: number[] = [];
  for (let x = 0; x < width; x += 1) edge.push(x, (height - 1) * width + x);
  for (let y = 1; y < height - 1; y += 1) edge.push(y * width, y * width + width - 1);
  const mean = new Float64Array(3), variance = new Float64Array(3);
  for (const i of edge) {
    if (data[i * 4 + 3] !== 255) return null;
    for (let c = 0; c < 3; c += 1) mean[c] = mean[c]! + data[i * 4 + c]! / edge.length;
  }
  let maxDeviation = 0;
  for (const i of edge) for (let c = 0; c < 3; c += 1) {
    const deviation = Math.abs(data[i * 4 + c]! - mean[c]!);
    variance[c] = variance[c]! + deviation * deviation / edge.length;
    maxDeviation = Math.max(maxDeviation, deviation);
  }
  const sigma = Math.sqrt(Math.max(...variance));
  if (sigma > 8 || maxDeviation > 24) return null;
  const threshold = Math.min(48, Math.max(12, 6 * sigma));
  const background = new Float32Array(width * height);
  for (const i of edge) {
    if (background[i]) continue;
    const selected = fuzzySelect(source, i % width, Math.floor(i / width), { threshold, criterion: 'composite', antialias: false, diagonal: false });
    const sel = selected.data;
    for (let j = 0; j < background.length; j += 1) {
      if (sel[j]! > background[j]!) background[j] = sel[j]!;
    }
  }
  const inverted = new Float32Array(background.length);
  for (let i = 0; i < background.length; i += 1) inverted[i] = 1 - background[i]!;
  const subject = createSelectionFromNormalizedMask(width, height, inverted);
  const closed = shrinkSelection(growSelection(subject, 1), 1);
  const closedData = closed.data;
  const unfeathered = new Uint8Array(closedData.length);
  for (let i = 0; i < closedData.length; i += 1) unfeathered[i] = Math.round(closedData[i]! * 255);
  const feathered = featherSelection(closed, 1).data;
  const alpha = new Uint8Array(feathered.length);
  for (let i = 0; i < feathered.length; i += 1) alpha[i] = Math.round(feathered[i]! * 255);
  return assessCutout(alpha, width, height).valid ? { alpha, unfeathered } : null;
}

export function plainBackgroundCutout(source: PixelBuffer): Uint8Array | null {
  return computePlainBackgroundCutoutPair(source)?.alpha ?? null;
}

export function chooseMarketplaceCutout(
  source: PixelBuffer,
  portraitAlpha: Uint8Array | null,
): { alpha: Uint8Array; method: 'portrait' | 'plain-background'; seedAlpha?: Uint8Array } | null {
  if (portraitAlpha && assessCutout(portraitAlpha, source.width, source.height).valid) {
    return { alpha: portraitAlpha, method: 'portrait' };
  }
  const plain = computePlainBackgroundCutoutPair(source);
  return plain ? { alpha: plain.alpha, method: 'plain-background', seedAlpha: plain.unfeathered } : null;
}
