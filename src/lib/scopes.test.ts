import { describe, expect, it } from 'vitest';

import { buildLumaWaveform, buildRgbParade, buildVectorscope, scopeSampleMeta, type ScopeSource } from './scopes';

function solid(width: number, height: number, r: number, g: number, b: number): ScopeSource {
  const data = new Uint8ClampedArray(width * height * 4);

  for (let i = 0; i < width * height; i += 1) {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = 255;
  }

  return { width, height, data };
}

function rowHasTrace(image: { width: number; height: number; data: Uint8ClampedArray }, y: number): boolean {
  for (let x = 0; x < image.width; x += 1) {
    const index = (y * image.width + x) * 4;
    // Trace adds green-dominant energy on top of the dim grey background.
    if (image.data[index + 1] > 40) {
      return true;
    }
  }

  return false;
}

describe('scopeSampleMeta', () => {
  it('describes the sampled composite and rendered scope sizes', () => {
    expect(scopeSampleMeta('waveform', 256, 144, 256, 168)).toEqual({
      ariaLabel: 'Luma waveform built from a 256 x 144 composite sample into a 256 x 168 scope output',
      detailLabel: 'Scope 256 x 168',
      label: 'Sample 256 x 144',
      summaryText: [
        'Scope sample summary',
        'Mode: Luma waveform',
        'Composite sample: 256 x 144',
        'Scope output: 256 x 168',
      ].join('\n'),
      tooltip: 'Luma waveform uses a 256 x 144 composite sample and renders a 256 x 168 scope image.',
    });
    expect(scopeSampleMeta('vectorscope', 200, 160, 200, 200).label).toBe('Sample 200 x 160');
  });

  it('clamps invalid dimensions for defensive UI copy', () => {
    expect(scopeSampleMeta('parade', Number.NaN, -1, 256.9, 168.7)).toMatchObject({
      detailLabel: 'Scope 256 x 168',
      label: 'Sample 0 x 0',
    });
  });
});

describe('buildLumaWaveform', () => {
  it('puts a white image at the top of the waveform', () => {
    const image = buildLumaWaveform(solid(8, 4, 255, 255, 255), 16, 32, { graticule: false, gain: 1 });
    expect(rowHasTrace(image, 0)).toBe(true);
    expect(rowHasTrace(image, image.height - 1)).toBe(false);
  });

  it('puts a black image at the bottom of the waveform', () => {
    const image = buildLumaWaveform(solid(8, 4, 0, 0, 0), 16, 32, { graticule: false, gain: 1 });
    expect(rowHasTrace(image, image.height - 1)).toBe(true);
    expect(rowHasTrace(image, 0)).toBe(false);
  });

  it('puts mid grey near the middle of the waveform', () => {
    const image = buildLumaWaveform(solid(8, 4, 128, 128, 128), 16, 32, { graticule: false, gain: 1 });
    let litRow = -1;

    for (let y = 0; y < image.height; y += 1) {
      if (rowHasTrace(image, y)) {
        litRow = y;
        break;
      }
    }

    expect(litRow).toBeGreaterThan(image.height * 0.3);
    expect(litRow).toBeLessThan(image.height * 0.7);
  });

  it('returns a background-only image for an empty source without throwing', () => {
    const image = buildLumaWaveform({ width: 0, height: 0, data: new Uint8ClampedArray(0) }, 16, 16);
    expect(image.width).toBe(16);
    expect(image.data.length).toBe(16 * 16 * 4);
  });
});

describe('buildRgbParade', () => {
  it('lights the red panel high and the green/blue panels low for a pure-red image', () => {
    const image = buildRgbParade(solid(12, 4, 255, 0, 0), 24, 32, { graticule: false, gain: 1 });
    const panel = Math.floor(image.width / 3);

    const redHigh = sampleChannelAtRow(image, 0, panel, 0, 'r');
    const greenLow = sampleChannelAtRow(image, panel, panel * 2, image.height - 1, 'g');
    const blueLow = sampleChannelAtRow(image, panel * 2, panel * 3, image.height - 1, 'b');

    expect(redHigh).toBe(true);
    expect(greenLow).toBe(true);
    expect(blueLow).toBe(true);
  });
});

function sampleChannelAtRow(
  image: { width: number; height: number; data: Uint8ClampedArray },
  startX: number,
  endX: number,
  y: number,
  channel: 'r' | 'g' | 'b',
): boolean {
  const channelOffset = channel === 'r' ? 0 : channel === 'g' ? 1 : 2;

  for (let x = startX; x < endX; x += 1) {
    const index = (y * image.width + x) * 4 + channelOffset;
    if (image.data[index] > 40) {
      return true;
    }
  }

  return false;
}

describe('buildVectorscope', () => {
  it('plots a pure-red image above the center (positive R-Y)', () => {
    const size = 64;
    const image = buildVectorscope(solid(16, 16, 255, 0, 0), size, { graticule: false, gain: 1, colorize: false });
    const center = (size - 1) / 2;

    let litAbove = false;
    let litBelow = false;

    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const index = (y * size + x) * 4;
        const lit = image.data[index + 1] > 40;

        if (!lit) {
          continue;
        }

        if (y < center - 2) {
          litAbove = true;
        }

        if (y > center + 2) {
          litBelow = true;
        }
      }
    }

    expect(litAbove).toBe(true);
    expect(litBelow).toBe(false);
  });

  it('keeps a neutral grey image near the center', () => {
    const size = 64;
    const image = buildVectorscope(solid(16, 16, 128, 128, 128), size, { graticule: false, gain: 1, colorize: false });
    const center = Math.round((size - 1) / 2);
    const index = (center * size + center) * 4;
    expect(image.data[index + 1]).toBeGreaterThan(40);
  });
});
