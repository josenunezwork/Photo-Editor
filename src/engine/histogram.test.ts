import { describe, expect, it } from 'vitest';

import { histogramFromPixels, paintBlendModeIndex } from './histogram';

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

describe('paintBlendModeIndex', () => {
  it('maps multiply to 1', () => {
    expect(paintBlendModeIndex('multiply')).toBe(1);
  });

  it('maps screen to 2', () => {
    expect(paintBlendModeIndex('screen')).toBe(2);
  });

  it('maps any other mode to 0', () => {
    expect(paintBlendModeIndex('normal')).toBe(0);
  });
});
