import { describe, expect, it } from 'vitest';

import { samplePixels } from './coverage';
import { pickerSampleWindow } from './pickerSample';

const MAX_DIMENSION = 16_384;

interface ReadbackStub {
  data: Uint8Array;
  width: number;
  height: number;
}

/**
 * Stand-in for `Compositor.captureCompositeRectSample`: returns the requested
 * rect out of a synthetic full-document image, and asserts the rect is one the
 * real method would accept (all-integer, non-empty, fully inside the document).
 */
function mockRectReadback(
  documentWidth: number,
  documentHeight: number,
  rect: { x: number; y: number; width: number; height: number },
  texel: (x: number, y: number) => [number, number, number, number],
): ReadbackStub {
  const valid = Number.isSafeInteger(rect.x) && Number.isSafeInteger(rect.y)
    && Number.isSafeInteger(rect.width) && Number.isSafeInteger(rect.height)
    && rect.x >= 0 && rect.y >= 0 && rect.width >= 1 && rect.height >= 1
    && rect.x + rect.width <= documentWidth && rect.y + rect.height <= documentHeight;

  if (!valid) {
    throw new Error('Invalid composite sample rect.');
  }

  const data = new Uint8Array(rect.width * rect.height * 4);

  for (let row = 0; row < rect.height; row += 1) {
    for (let column = 0; column < rect.width; column += 1) {
      const [r, g, b, a] = texel(rect.x + column, rect.y + row);
      const offset = (row * rect.width + column) * 4;
      data[offset] = r;
      data[offset + 1] = g;
      data[offset + 2] = b;
      data[offset + 3] = a;
    }
  }

  return { data, width: rect.width, height: rect.height };
}

/** The full-document readback the picker used to take. */
function mockFullReadback(
  width: number,
  height: number,
  texel: (x: number, y: number) => [number, number, number, number],
): ReadbackStub {
  return mockRectReadback(width, height, { x: 0, y: 0, width, height }, texel);
}

describe('pickerSampleWindow', () => {
  it('centres a 1 px sample on the clicked texel', () => {
    const window = pickerSampleWindow(4000, 3000, 1234.7, 999.2, 1);

    expect(window).toEqual({ rect: { x: 1234, y: 999, width: 1, height: 1 }, x: 0, y: 0 });
  });

  it('expands a 5 px sample to the full box away from the edges', () => {
    const window = pickerSampleWindow(4000, 3000, 100, 200, 5);

    expect(window).toEqual({ rect: { x: 98, y: 198, width: 5, height: 5 }, x: 2, y: 2 });
  });

  it('clamps then offsets at each corner of a 16,384 px document', () => {
    const last = MAX_DIMENSION - 1;

    expect(pickerSampleWindow(MAX_DIMENSION, MAX_DIMENSION, 0, 0, 5))
      .toEqual({ rect: { x: 0, y: 0, width: 3, height: 3 }, x: 0, y: 0 });
    expect(pickerSampleWindow(MAX_DIMENSION, MAX_DIMENSION, last, 0, 5))
      .toEqual({ rect: { x: last - 2, y: 0, width: 3, height: 3 }, x: 2, y: 0 });
    expect(pickerSampleWindow(MAX_DIMENSION, MAX_DIMENSION, 0, last, 5))
      .toEqual({ rect: { x: 0, y: last - 2, width: 3, height: 3 }, x: 0, y: 2 });
    expect(pickerSampleWindow(MAX_DIMENSION, MAX_DIMENSION, last, last, 5))
      .toEqual({ rect: { x: last - 2, y: last - 2, width: 3, height: 3 }, x: 2, y: 2 });
  });

  it('never asks for more than the sample box, whatever the document size', () => {
    for (const size of [1, 2, 1024, MAX_DIMENSION]) {
      for (const sampleSize of [1, 3, 5]) {
        const window = pickerSampleWindow(size, size, Math.floor(size / 2), Math.floor(size / 2), sampleSize);

        expect(window).not.toBeNull();
        expect(window!.rect.width).toBeLessThanOrEqual(sampleSize);
        expect(window!.rect.height).toBeLessThanOrEqual(sampleSize);
        // 25 texels is far below captureCompositeRectSample's 65,536 cap, so
        // it resamples at scale 1 and stays texel-exact.
        expect(window!.rect.width * window!.rect.height).toBeLessThanOrEqual(65_536);
      }
    }
  });

  it('rejects points outside the document, matching samplePixels', () => {
    expect(pickerSampleWindow(100, 100, -1, 50, 3)).toBeNull();
    expect(pickerSampleWindow(100, 100, 50, -0.5, 3)).toBeNull();
    expect(pickerSampleWindow(100, 100, 100, 50, 3)).toBeNull();
    expect(pickerSampleWindow(100, 100, 50, 100, 3)).toBeNull();
    expect(pickerSampleWindow(100, 100, Number.NaN, 10, 3)).toBeNull();
    expect(pickerSampleWindow(0, 100, 0, 10, 3)).toBeNull();
  });
});

describe('picker rect readback parity with the full-composite readback', () => {
  // A gradient whose value depends on both axes, so any coordinate slip
  // produces a different average.
  const texel = (x: number, y: number): [number, number, number, number] => [
    (x * 7) % 256,
    (y * 11) % 256,
    (x + y) % 256,
    255,
  ];

  it('picks the same colour as the full readback at every position of a small document', () => {
    const width = 9;
    const height = 7;
    const full = mockFullReadback(width, height, texel);

    for (const sampleSize of [1, 3, 5]) {
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const window = pickerSampleWindow(width, height, x, y, sampleSize);
          expect(window).not.toBeNull();

          const bounded = samplePixels(
            mockRectReadback(width, height, window!.rect, texel),
            window!.x,
            window!.y,
            sampleSize,
          );

          expect(bounded).toEqual(samplePixels(full, x, y, sampleSize));
        }
      }
    }
  });

  it('produces a rect the real readback accepts at the far corner of a 16,384 px document', () => {
    const last = MAX_DIMENSION - 1;
    const window = pickerSampleWindow(MAX_DIMENSION, MAX_DIMENSION, last, last, 5);

    expect(window).not.toBeNull();
    // The full-document readback this replaces would be 16384^2 * 4 = 1 GiB,
    // over MAX_RGBA8_BUFFER_BYTES (512 MiB) — it threw instead of picking.
    expect(MAX_DIMENSION * MAX_DIMENSION * 4).toBeGreaterThan(512 * 1024 * 1024);
    expect(() => mockRectReadback(MAX_DIMENSION, MAX_DIMENSION, window!.rect, texel)).not.toThrow();

    const color = samplePixels(
      mockRectReadback(MAX_DIMENSION, MAX_DIMENSION, window!.rect, texel),
      window!.x,
      window!.y,
      5,
    );

    expect(color).not.toBeNull();
  });
});
