import { emptyHistogramData, type HistogramData } from '@/model/Histogram';
import { photoLightNeutral, photoNeutral } from '@/lib/color/photoNeutral';
import type { Selection } from '@/model/Selection';

/**
 * Which pixels of a layer sample grid the selection covers (1 = at least half
 * covered). `toDocument` maps sample-grid coordinates to document space;
 * `bottomUp` reads rows in WebGL readback order (row 0 is the bottom of the
 * layer). A selection without data covers all of its width and height. Returns
 * null, meaning the whole layer, when no sample centre lands in the selection: a
 * selection thinner than the sample spacing would otherwise leave nothing to measure.
 */
export function selectionSampleWeights(
  selection: Selection,
  width: number,
  height: number,
  toDocument: (x: number, y: number, out: { x: number; y: number }) => boolean,
  bottomUp = false,
): Uint8Array | null {
  let selected = 0;
  const everywhere = selection.data.length === 0;
  const weights = new Uint8Array(width * height);
  const point = { x: 0, y: 0 };
  for (let row = 0; row < height; row += 1) {
    const y = (bottomUp ? height - 1 - row : row) + 0.5;
    for (let x = 0; x < width; x += 1) {
      if (!toDocument(x + 0.5, y, point)) continue;
      const ix = Math.floor(point.x);
      const iy = Math.floor(point.y);
      if (ix < 0 || iy < 0 || ix >= selection.width || iy >= selection.height) continue;
      const coverage = everywhere ? 1 : selection.data[iy * selection.width + ix] ?? 0;
      if (coverage >= 0.5) {
        weights[row * width + x] = 1;
        selected += 1;
      }
    }
  }
  return selected > 0 ? weights : null;
}

/**
 * Counts opaque pixels into channel bins. With `weights` (one
 * per pixel, 0 or 1) only weighted pixels count, so the histogram describes only
 * the selected pixels at the same scale as an unselected one. The color of the light is
 * read better when the photo's `width` in pixels is known.
 */
export function histogramFromPixels(pixels: Uint8Array, bins: number, weights: Uint8Array | null = null, width?: number): HistogramData {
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

  histogram.neutral = width ? photoLightNeutral(pixels, width, weights) : photoNeutral(pixels, weights);
  return histogram;
}
