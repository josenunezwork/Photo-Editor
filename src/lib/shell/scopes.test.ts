import { describe, expect, it } from 'vitest';

import { buildLumaWaveform, buildRgbParade, buildVectorscope, scopeSampleMeta, type ScopeSource } from './scopes';

function solid(width: number, height: number, r: number, g: number, b: number, alpha = 255): ScopeSource {
  const data = new Uint8ClampedArray(width * height * 4);

  for (let i = 0; i < width * height; i += 1) {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = alpha;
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
      ariaLabel: 'Luma waveform built from a 256 × 144 composite sample into a 256 × 168 scope output',
      detailLabel: 'Scope 256 × 168',
      label: 'Sample 256 × 144',
      summaryText: [
        'Scope sample summary',
        'Mode: Luma waveform',
        'Composite sample: 256 × 144',
        'Scope output: 256 × 168',
      ].join('\n'),
      tooltip: 'Luma waveform uses a 256 × 144 composite sample and renders a 256 × 168 scope image.',
    });
    expect(scopeSampleMeta('vectorscope', 200, 160, 200, 200).label).toBe('Sample 200 × 160');
  });

  it('clamps invalid dimensions for defensive UI copy', () => {
    expect(scopeSampleMeta('parade', Number.NaN, -1, 256.9, 168.7)).toMatchObject({
      detailLabel: 'Scope 256 × 168',
      label: 'Sample 0 × 0',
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

function blackTraceStrengths(alpha: number): readonly [number, number, number, number, number] {
  const source = solid(1, 1, 0, 0, 0, alpha);
  const waveform = buildLumaWaveform(source, 1, 3, { graticule: false, gain: 0.5 });
  const parade = buildRgbParade(source, 3, 3, { graticule: false, gain: 0.5 });
  const vectorscope = buildVectorscope(source, 3, { colorize: false, graticule: false, gain: 0.5 });
  const bottomRow = 2;
  const vectorCenter = 1;

  return [
    waveform.data[(bottomRow * waveform.width) * 4 + 1],
    parade.data[(bottomRow * parade.width) * 4],
    parade.data[(bottomRow * parade.width + 1) * 4 + 1],
    parade.data[(bottomRow * parade.width + 2) * 4 + 2],
    vectorscope.data[(vectorCenter * vectorscope.width + vectorCenter) * 4 + 1],
  ];
}

function rgbaRow(...pixels: ReadonlyArray<readonly [number, number, number, number]>): ScopeSource {
  const data = new Uint8ClampedArray(pixels.length * 4);

  for (let pixel = 0; pixel < pixels.length; pixel += 1) {
    const offset = pixel * 4;
    data[offset] = pixels[pixel][0];
    data[offset + 1] = pixels[pixel][1];
    data[offset + 2] = pixels[pixel][2];
    data[offset + 3] = pixels[pixel][3];
  }

  return { width: pixels.length, height: 1, data };
}

function colorizedVectorPixel(source: ScopeSource): readonly [number, number, number] {
  const image = buildVectorscope(source, 1, {
    colorize: true,
    graticule: false,
    gain: 0.5,
  });

  return [image.data[0], image.data[1], image.data[2]];
}

describe('scope alpha handling', () => {
  it('keeps fully transparent black out of every trace while retaining opaque black', () => {
    expect(blackTraceStrengths(0)).toEqual([8, 8, 8, 8, 8]);
    expect(blackTraceStrengths(255)).toEqual([136, 136, 136, 136, 136]);
  });

  it('weights partially transparent pixels between absent and opaque in every trace', () => {
    const absent = blackTraceStrengths(0);
    const partial = blackTraceStrengths(128);
    const opaque = blackTraceStrengths(255);

    for (let scope = 0; scope < partial.length; scope += 1) {
      expect(partial[scope]).toBeGreaterThan(absent[scope]);
      expect(partial[scope]).toBeLessThan(opaque[scope]);
      expect(partial[scope] - absent[scope]).toBeCloseTo(
        (opaque[scope] - absent[scope]) * (128 / 255),
        0,
      );
    }
  });

  it('uses an alpha-weighted RGB average and ignores hidden color in the colorized vectorscope', () => {
    const visible = rgbaRow(
      [255, 64, 0, 192],
      [0, 128, 255, 63],
    );
    const withHiddenColor = rgbaRow(
      [255, 64, 0, 192],
      [0, 128, 255, 63],
      [32, 255, 192, 0],
    );

    expect(colorizedVectorPixel(visible)).toEqual([104, 48, 40]);
    expect(colorizedVectorPixel(withHiddenColor)).toEqual([104, 48, 40]);
  });
});
