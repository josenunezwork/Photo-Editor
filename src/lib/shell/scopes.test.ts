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

// Rec. 709 YPbPr, computed independently of scopes.ts: the projection the vectorscope promises.
function rec709Chroma(r: number, g: number, b: number): { u: number; v: number } {
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return { u: (b - y) / 1.8556, v: (r - y) / 1.5748 };
}

function litCentroid(image: { width: number; height: number; data: Uint8ClampedArray }): { x: number; y: number; count: number } {
  let sumX = 0;
  let sumY = 0;
  let count = 0;

  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      if (image.data[(y * image.width + x) * 4 + 1] > 40) {
        sumX += x;
        sumY += y;
        count += 1;
      }
    }
  }

  return { x: sumX / count, y: sumY / count, count };
}

const VECTOR_PATCHES: ReadonlyArray<{ name: string; rgb: readonly [number, number, number]; tint: readonly [number, number, number] }> = [
  { name: 'red', rgb: [255, 0, 0], tint: [255, 80, 80] },
  { name: 'magenta', rgb: [255, 0, 255], tint: [255, 80, 255] },
  { name: 'blue', rgb: [0, 0, 255], tint: [120, 120, 255] },
  { name: 'cyan', rgb: [0, 255, 255], tint: [120, 255, 255] },
  { name: 'green', rgb: [0, 255, 0], tint: [120, 255, 120] },
  { name: 'yellow', rgb: [255, 255, 0], tint: [255, 255, 120] },
];

describe('vectorscope targets and skin-tone line', () => {
  const size = 200;
  const center = (size - 1) / 2;
  // A fully transparent source draws the graticule and no trace.
  const graticule = buildVectorscope(solid(1, 1, 0, 0, 0, 0), size);

  function pixel(x: number, y: number): readonly [number, number, number] {
    const index = (y * size + x) * 4;
    return [graticule.data[index], graticule.data[index + 1], graticule.data[index + 2]];
  }

  it.each(VECTOR_PATCHES)('plots a pure $name patch on the Rec. 709 angle, inside its own target box', ({ rgb, tint }) => {
    const trace = litCentroid(buildVectorscope(solid(16, 16, rgb[0], rgb[1], rgb[2]), size, { graticule: false, gain: 1, colorize: false }));
    const expected = rec709Chroma(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255);
    expect(trace.count).toBeGreaterThan(0);
    expect(Math.abs(trace.x - (center + expected.u * center))).toBeLessThanOrEqual(1);
    expect(Math.abs(trace.y - (center - expected.v * center))).toBeLessThanOrEqual(1);

    // The target box centre (marker drawn twice at half opacity) sits on the trace: the trace
    // pixel itself carries the marker's tint, with every arm of the marker around it.
    const tx = Math.round(trace.x);
    const ty = Math.round(trace.y);
    const markerTint = (x: number, y: number) => {
      const [r, g, b] = pixel(x, y);
      return tint.every((channel, index) => Math.abs([r, g, b][index] - (8 + (channel - 8) * 0.5)) <= 30
        || Math.abs([r, g, b][index] - (8 + (channel - 8) * 0.75)) <= 30);
    };
    expect(markerTint(tx, ty)).toBe(true);
    for (const [dx, dy] of [[-2, 0], [2, 0], [0, -2], [0, 2]] as const) {
      expect(markerTint(tx + dx, ty + dy)).toBe(true);
    }
  });

  it('draws the skin-tone line at 123 degrees (upper left) and nothing on the opposite ray', () => {
    const angle = (123 * Math.PI) / 180;

    for (const t of [0.3, 0.4, 0.6]) {
      const onLine = pixel(Math.round(center + Math.cos(angle) * t * center), Math.round(center - Math.sin(angle) * t * center));
      const opposite = pixel(Math.round(center - Math.cos(angle) * t * center), Math.round(center + Math.sin(angle) * t * center));
      expect(onLine[0]).toBeGreaterThan(30);
      expect(opposite[0]).toBeLessThanOrEqual(12);
    }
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
