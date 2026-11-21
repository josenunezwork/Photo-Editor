import { describe, expect, it } from 'vitest';
import { encodeGeneralImagePixels, decodeGeneralImagePixels } from './pixels';
import { GENERAL_IMAGE_UPSCALE_COPY, generalImageUpscaleDimensions, generalImageUpscaleRefusal, generalImageUpscaleRequestForSource, parseGeneralImageUpscaleRequest, steerGeneralImageUpscale } from './upscale';
import { UPSCALE_TILE_SIZE, renderGeneralImageUpscale } from './upscaleRaster';

describe('upscale request', () => {
  it.each([
    ['Make this a sharp 1000 × 1000 product photo without changing the product.', { width: 1000, height: 1000 }],
    ['Upscale this image to 1000 x 1000 px and sharpen it.', { width: 1000, height: 1000 }],
    ['Enlarge this photo by 2×', { scale: 2 }],
    ['Upscale', { scale: 2 }],
    ['Remove the brand from this 320 × 320 photo', null],
    ['Resize to 1000 × 1000 and recolor the locker', null],
  ])('recognizes standalone requests in %s', (prompt, expected) => {
    expect(parseGeneralImageUpscaleRequest(prompt)).toEqual(expected);
  });

  it('checks aspect and pixel ceilings on the actual source', () => {
    expect(generalImageUpscaleDimensions({ width: 401, height: 400 }, { scale: 1.5 })).toEqual({ width: 602, height: 600 });
    expect(generalImageUpscaleRefusal({ width: 401, height: 400 }, { width: 602, height: 600 })).toBeNull();
    expect(generalImageUpscaleRefusal({ width: 1000, height: 1000 }, { width: 2000, height: 2050 })).toBe(GENERAL_IMAGE_UPSCALE_COPY.ratio);
    expect(generalImageUpscaleRefusal({ width: 2048, height: 2048 }, { width: 4096, height: 4096 })).toBe(GENERAL_IMAGE_UPSCALE_COPY.size);
    expect(generalImageUpscaleRequestForSource('Resize to 128 × 128', { width: 256, height: 256 })).toBeNull();
    expect(generalImageUpscaleRequestForSource('Make this a sharp 256 × 256 photo', { width: 256, height: 256 })).toBeNull();
  });

  it('steers the enlargement above the source size and stays inside the local pixel limits', () => {
    const source = { width: 320, height: 240 };
    const twoTimes = { width: 640, height: 480 };
    const less = steerGeneralImageUpscale(source, twoTimes, twoTimes, -1 / 6, false)!;
    expect(less).toEqual({ width: 587, height: 440 });
    expect(steerGeneralImageUpscale(source, less, twoTimes, 0.5, false)).toEqual({ width: 747, height: 560 });
    expect(steerGeneralImageUpscale(source, less, twoTimes, 0.5, true)).toEqual({ width: 480, height: 360 });
    expect(steerGeneralImageUpscale(source, { width: 1280, height: 960 }, twoTimes, 0.5, false)).toBeNull();
  });
});

it('crops overlapping inference tiles, preserves flat colour, and keeps alpha edges free of inferred luminance', async () => {
  const width = 131, height = 2;
  const data = Uint8Array.from({ length: width * height * 4 }, (_, i) => [40, 90, 140, 255][i % 4]!);
  data[3] = 0;
  const source = encodeGeneralImagePixels(width, height, data)!;
  let count = 0;
  const result = await renderGeneralImageUpscale(source, { width: 262, height: 4 }, async () => {
    count += 1;
    return new Float32Array((UPSCALE_TILE_SIZE * 4) ** 2).fill(1);
  }, new AbortController().signal);
  const decoded = decodeGeneralImagePixels(result)!;
  expect(count).toBe(2);
  expect([...decoded.subarray(0, 4)]).toEqual([40, 90, 140, 0]);
  expect([...decoded.subarray(4, 8)]).toEqual([40, 90, 140, 64]);
  expect([...decoded.subarray(255 * 4, 257 * 4)]).toEqual([40, 90, 140, 255, 40, 90, 140, 255]);
});
