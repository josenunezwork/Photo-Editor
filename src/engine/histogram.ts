import { emptyHistogramData, type HistogramData } from '@/model/Histogram';
import type { Selection } from '@/model/Selection';

/**
 * Selection coverage (0-255) for each pixel of a layer sample grid. `toDocument`
 * maps sample-grid coordinates to document space; `bottomUp` reads rows in
 * WebGL readback order (row 0 is the bottom of the layer).
 */
export function selectionSampleWeights(
  selection: Selection,
  width: number,
  height: number,
  toDocument: (x: number, y: number, out: { x: number; y: number }) => boolean,
  bottomUp = false,
): Uint8Array {
  const weights = new Uint8Array(width * height);
  const point = { x: 0, y: 0 };
  for (let row = 0; row < height; row += 1) {
    const y = (bottomUp ? height - 1 - row : row) + 0.5;
    for (let x = 0; x < width; x += 1) {
      if (!toDocument(x + 0.5, y, point)) continue;
      const ix = Math.floor(point.x);
      const iy = Math.floor(point.y);
      if (ix < 0 || iy < 0 || ix >= selection.width || iy >= selection.height) continue;
      const coverage = selection.data[iy * selection.width + ix] ?? 0;
      weights[row * width + x] = Math.round(Math.min(1, Math.max(0, coverage)) * 255);
    }
  }
  return weights;
}

/**
 * Counts opaque pixels into channel bins. With `weights` (one 0-255 coverage
 * per pixel) each pixel counts by its weight, so the histogram describes only
 * the selected pixels; `sampleCount` is then the weight sum.
 */
export function histogramFromPixels(pixels: Uint8Array, bins: number, weights: Uint8Array | null = null): HistogramData {
  const histogram = emptyHistogramData(bins);
  const maxBin = bins - 1;

  for (let index = 0; index < pixels.length; index += 4) {
    const alpha = pixels[index + 3] ?? 0;

    const weight = weights ? weights[index / 4] ?? 0 : 1;

    if (alpha === 0 || weight === 0) {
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
    histogram.red[rBin] += weight;
    histogram.green[gBin] += weight;
    histogram.blue[bBin] += weight;
    histogram.luminance[lBin] += weight;
    histogram.sampleCount += weight;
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
