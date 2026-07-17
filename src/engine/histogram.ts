import { emptyHistogramData, type HistogramData } from '@/model/Histogram';
import type { BlendMode } from '@/model/types';

export function paintBlendModeIndex(mode: BlendMode): number {
  if (mode === 'multiply') {
    return 1;
  }

  if (mode === 'screen') {
    return 2;
  }

  return 0;
}

export function histogramFromPixels(pixels: Uint8Array, bins: number): HistogramData {
  const histogram = emptyHistogramData(bins);
  const maxBin = bins - 1;

  for (let index = 0; index < pixels.length; index += 4) {
    const alpha = pixels[index + 3] ?? 0;

    if (alpha === 0) {
      continue;
    }

    const red = pixels[index] ?? 0;
    const green = pixels[index + 1] ?? 0;
    const blue = pixels[index + 2] ?? 0;
    const lum = Math.round(0.2126 * red + 0.7152 * green + 0.0722 * blue);
    const rBin = Math.min(maxBin, Math.round((red / 255) * maxBin));
    const gBin = Math.min(maxBin, Math.round((green / 255) * maxBin));
    const bBin = Math.min(maxBin, Math.round((blue / 255) * maxBin));
    const lBin = Math.min(maxBin, Math.round((lum / 255) * maxBin));
    histogram.red[rBin] += 1;
    histogram.green[gBin] += 1;
    histogram.blue[bBin] += 1;
    histogram.luminance[lBin] += 1;
    histogram.sampleCount += 1;
  }

  for (let index = 0; index < bins; index += 1) {
    histogram.max = Math.max(
      histogram.max,
      histogram.red[index] ?? 0,
      histogram.green[index] ?? 0,
      histogram.blue[index] ?? 0,
      histogram.luminance[index] ?? 0,
    );
  }

  return histogram;
}
