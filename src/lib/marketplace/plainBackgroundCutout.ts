import { createSelectionFromNormalizedMask, featherSelection, growSelection, shrinkSelection } from '@/model/Selection';
import { fuzzySelect, type PixelBuffer } from '@/tools/select/fuzzy';
import { labelComponents } from './morphology';

export interface CutoutAssessment { valid: boolean; coverage: number; mainBodyShare: number }

export function assessCutout(alpha: Uint8Array, width: number, height: number): CutoutAssessment {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || alpha.length !== width * height) return { valid: false, coverage: 0, mainBodyShare: 0 };
  const binary = Uint8Array.from(alpha, value => Number(value >= 128));
  const count = binary.reduce((sum, value) => sum + value, 0);
  const coverage = count / binary.length;
  if (coverage < 0.01 || coverage > 0.95) return { valid: false, coverage, mainBodyShare: 0 };
  const { components, labels } = labelComponents(binary, width, height);
  const mainBodyShare = components.reduce((largest, part) => Math.max(largest, part.pixels), 0) / count;
  const main = components.reduce((largest, part) => part.pixels > largest.pixels ? part : largest);
  let perimeter = 0;
  for (let i = 0; i < binary.length; i++) {
    if (labels[i] !== main.id) continue;
    const x = i % width, y = Math.floor(i / width);
    if (x === 0 || labels[i - 1] !== main.id) perimeter++;
    if (x === width - 1 || labels[i + 1] !== main.id) perimeter++;
    if (y === 0 || labels[i - width] !== main.id) perimeter++;
    if (y === height - 1 || labels[i + width] !== main.id) perimeter++;
  }
  return { valid: mainBodyShare >= 0.9 && perimeter / Math.sqrt(main.pixels) <= 12, coverage, mainBodyShare };
}

export function plainBackgroundCutout(source: PixelBuffer): Uint8Array | null {
  const { width, height, data } = source;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 3 || height < 3 || data.length !== width * height * 4) return null;
  const edge: number[] = [];
  for (let x = 0; x < width; x++) { edge.push(x, (height - 1) * width + x); }
  for (let y = 1; y < height - 1; y++) { edge.push(y * width, y * width + width - 1); }
  const mean = new Float64Array(3), variance = new Float64Array(3);
  for (const i of edge) {
    if (data[i * 4 + 3] !== 255) return null;
    for (let c = 0; c < 3; c++) mean[c] = mean[c]! + data[i * 4 + c]! / edge.length;
  }
  let maxDeviation = 0;
  for (const i of edge) for (let c = 0; c < 3; c++) {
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
    for (let j = 0; j < background.length; j++) background[j] = Math.max(background[j]!, selected.data[j]!);
  }
  const subject = createSelectionFromNormalizedMask(width, height, Float32Array.from(background, value => 1 - value));
  const closed = shrinkSelection(growSelection(subject, 1), 1);
  const alpha = Uint8Array.from(featherSelection(closed, 1).data, value => Math.round(value * 255));
  return assessCutout(alpha, width, height).valid ? alpha : null;
}

export function chooseMarketplaceCutout(source: PixelBuffer, portraitAlpha: Uint8Array | null): { alpha: Uint8Array; method: 'portrait' | 'plain-background' } | null {
  if (portraitAlpha && assessCutout(portraitAlpha, source.width, source.height).valid) return { alpha: portraitAlpha, method: 'portrait' };
  const alpha = plainBackgroundCutout(source);
  return alpha ? { alpha, method: 'plain-background' } : null;
}
