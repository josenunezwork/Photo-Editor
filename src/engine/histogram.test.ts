import { describe, expect, it } from 'vitest';

import { prepareSourceToDocumentPoint } from '@/lib/layer/layerTransform';
import type { Selection } from '@/model/Selection';

import { histogramFromPixels, selectionSampleWeights } from './histogram';

describe('histogramFromPixels', () => {
  it('yields zero sampleCount for an all-transparent buffer', () => {
    const pixels = new Uint8Array([
      255, 0, 0, 0,
      0, 255, 0, 0,
      0, 0, 255, 0,
    ]);
    const histogram = histogramFromPixels(pixels, 256);

    expect(histogram.sampleCount).toBe(0);
    expect(histogram.max).toBe(0);
    expect(histogram.red.every((count) => count === 0)).toBe(true);
    expect(histogram.green.every((count) => count === 0)).toBe(true);
    expect(histogram.blue.every((count) => count === 0)).toBe(true);
    expect(histogram.luminance.every((count) => count === 0)).toBe(true);
  });

  it('places a single opaque red pixel in the correct red and luminance bins', () => {
    const pixels = new Uint8Array([255, 0, 0, 255]);
    const histogram = histogramFromPixels(pixels, 256);

    expect(histogram.sampleCount).toBe(1);
    // Pure red maps to the last red bin.
    expect(histogram.red[255]).toBe(1);
    // Luminance of pure red = round(0.2126 * 255) = 54.
    const expectedLum = Math.round(0.2126 * 255);
    expect(histogram.luminance[expectedLum]).toBe(1);
    // Zero-valued green/blue land in bin 0.
    expect(histogram.green[0]).toBe(1);
    expect(histogram.blue[0]).toBe(1);
    expect(histogram.max).toBe(1);
  });

  it('maps channel value 0 to the first bin and 255 to the last bin', () => {
    const pixels = new Uint8Array([
      0, 0, 0, 255,
      255, 255, 255, 255,
    ]);
    const bins = 256;
    const histogram = histogramFromPixels(pixels, bins);

    expect(histogram.sampleCount).toBe(2);
    // Black pixel -> bin 0 across every channel.
    expect(histogram.red[0]).toBe(1);
    expect(histogram.green[0]).toBe(1);
    expect(histogram.blue[0]).toBe(1);
    expect(histogram.luminance[0]).toBe(1);
    // White pixel -> last bin across every channel.
    expect(histogram.red[bins - 1]).toBe(1);
    expect(histogram.green[bins - 1]).toBe(1);
    expect(histogram.blue[bins - 1]).toBe(1);
    expect(histogram.luminance[bins - 1]).toBe(1);
    expect(histogram.max).toBe(1);
  });

  it('clamps to the last bin when using a small bin count', () => {
    const pixels = new Uint8Array([255, 255, 255, 255]);
    const bins = 4;
    const histogram = histogramFromPixels(pixels, bins);

    expect(histogram.red[bins - 1]).toBe(1);
    expect(histogram.green[bins - 1]).toBe(1);
    expect(histogram.blue[bins - 1]).toBe(1);
    expect(histogram.luminance[bins - 1]).toBe(1);
    expect(histogram.sampleCount).toBe(1);
  });
});

function topHalfSelection(width: number, height: number, coverage = 1): Selection {
  const data = new Float32Array(width * height);
  data.fill(coverage, 0, width * (height / 2));
  return { id: 'sel', width, height, data, bounds: null, feather: 0 };
}

function grid(width: number, height: number, offset = { x: 0, y: 0 }) {
  return prepareSourceToDocumentPoint({
    offset,
    size: { w: width, h: height },
    sourceSize: { w: width, h: height },
    rotation: 0,
  });
}

describe('selection-weighted histograms', () => {
  // 2x2 sample: top row white, bottom row black, all opaque (top-left row order).
  const topWhite = new Uint8Array([
    255, 255, 255, 255, 255, 255, 255, 255,
    0, 0, 0, 255, 0, 0, 0, 255,
  ]);

  it('counts only pixels at least half selected', () => {
    const weights = selectionSampleWeights(topHalfSelection(2, 2, 0.5), 2, 2, grid(2, 2));
    const histogram = histogramFromPixels(topWhite, 256, weights);

    expect(histogram.luminance[255]).toBe(2);
    expect(histogram.luminance[0]).toBe(0);
    expect(histogram.sampleCount).toBe(2);
  });

  it('reads bottom-up readback rows from the right selection rows', () => {
    const bottomUpTopWhite = new Uint8Array([...topWhite.subarray(8), ...topWhite.subarray(0, 8)]);
    const weights = selectionSampleWeights(topHalfSelection(2, 2), 2, 2, grid(2, 2), true);
    const histogram = histogramFromPixels(bottomUpTopWhite, 256, weights);

    expect(histogram.luminance[255]).toBe(2);
    expect(histogram.luminance[0]).toBe(0);
  });

  it('follows the layer offset into document space', () => {
    // Layer moved down by 2 rows in a 2x6 document; selection over document rows 2-3 is the layer's top row.
    const data = new Float32Array(12);
    data.fill(1, 4, 6);
    const weights = selectionSampleWeights({ id: 's', width: 2, height: 6, data, bounds: null, feather: 0 }, 2, 2, grid(2, 2, { x: 0, y: 2 }));

    expect(Array.from(weights ?? [])).toEqual([1, 1, 0, 0]);
  });

  it('keeps transparent selected pixels out and reports zero when nothing opaque is selected', () => {
    const transparentTop = new Uint8Array(topWhite);
    transparentTop[3] = 0;
    transparentTop[7] = 0;
    const weights = selectionSampleWeights(topHalfSelection(2, 2), 2, 2, grid(2, 2));
    const histogram = histogramFromPixels(transparentTop, 256, weights);

    expect(histogram.sampleCount).toBe(0);
    expect(histogram.max).toBe(0);
  });

  it('is unchanged without weights', () => {
    expect(histogramFromPixels(topWhite, 256, null).sampleCount).toBe(4);
  });
});

describe('selection histogram review fixes', () => {
  it('keeps the unselected sample scale: a full selection counts each pixel once', () => {
    const pixels = new Uint8Array(4 * 4).fill(200);
    const weights = selectionSampleWeights(topHalfSelection(2, 4), 2, 2, grid(2, 2));
    expect(histogramFromPixels(pixels, 256, weights).sampleCount).toBe(4);
  });

  it('falls back to the whole layer when the selection falls between sample centres', () => {
    // 1-px-wide column at document x=1 of a 4x4 document, sampled on a 2x2 grid (centres at x=1, 3 in document px).
    const data = new Float32Array(16);
    for (let y = 0; y < 4; y += 1) data[y * 4 + 2] = 1;
    const sel: Selection = { id: 'thin', width: 4, height: 4, data, bounds: null, feather: 0 };
    const toDocument = prepareSourceToDocumentPoint({ offset: { x: 0, y: 0 }, size: { w: 4, h: 4 }, sourceSize: { w: 2, h: 2 }, rotation: 0 });
    expect(selectionSampleWeights(sel, 2, 2, toDocument)).toBeNull();
  });
});
