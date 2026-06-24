import { describe, expect, it } from 'vitest';

import { medianCut, type QuantizeImage } from './medianCut';

function makeImage(width: number, height: number, fill: (x: number, y: number) => [number, number, number, number]): QuantizeImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a] = fill(x, y);
      const i = (y * width + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = a;
    }
  }
  return { width, height, data };
}

function distinctColors(img: QuantizeImage): number {
  const set = new Set<number>();
  for (let i = 0; i < img.width * img.height; i += 1) {
    if (img.data[i * 4 + 3] === 0) continue;
    set.add((img.data[i * 4] << 16) | (img.data[i * 4 + 1] << 8) | img.data[i * 4 + 2]);
  }
  return set.size;
}

describe('medianCut', () => {
  it('reduces a many-colour gradient to at most the requested palette size', () => {
    const img = makeImage(64, 64, (x, y) => [(x * 4) % 256, (y * 4) % 256, ((x + y) * 2) % 256, 255]);
    const before = distinctColors(img);
    const { image, palette } = medianCut(img, { colors: 8 });
    expect(palette.length).toBeLessThanOrEqual(8);
    expect(distinctColors(image)).toBeLessThanOrEqual(8);
    expect(distinctColors(image)).toBeLessThan(before);
  });

  it('keeps two distinct colours roughly intact when asked for 2', () => {
    const img = makeImage(16, 16, (x) => (x < 8 ? [200, 30, 30, 255] : [30, 30, 200, 255]));
    const { image, palette } = medianCut(img, { colors: 2 });
    expect(palette.length).toBe(2);
    // Left stays reddish, right stays bluish.
    const left = [image.data[0], image.data[1], image.data[2]];
    const right = [image.data[(8) * 4], image.data[8 * 4 + 1], image.data[8 * 4 + 2]];
    expect(left[0]).toBeGreaterThan(left[2]); // red > blue
    expect(right[2]).toBeGreaterThan(right[0]); // blue > red
  });

  it('handles an image with fewer colours than the palette size', () => {
    const img = makeImage(8, 8, (x) => (x % 2 ? [10, 20, 30, 255] : [200, 210, 220, 255]));
    const { palette } = medianCut(img, { colors: 16 });
    expect(palette.length).toBeLessThanOrEqual(2); // only 2 source colours exist
    expect(palette.length).toBeGreaterThanOrEqual(1);
  });

  it('preserves alpha and skips fully transparent pixels', () => {
    const img = makeImage(16, 16, (x, y) => {
      const transparent = x >= 8;
      return [(x * 12) % 256, (y * 12) % 256, 100, transparent ? 0 : 255];
    });
    const { image } = medianCut(img, { colors: 4 });
    for (let p = 0; p < image.width * image.height; p += 1) {
      expect(image.data[p * 4 + 3]).toBe(img.data[p * 4 + 3]); // alpha preserved
    }
  });

  it('produces valid bytes and is deterministic', () => {
    const build = () => makeImage(40, 40, (x, y) => [(x * 6) % 256, (y * 6) % 256, ((x * y) % 200) + 30, 255]);
    const a = medianCut(build(), { colors: 12 });
    const b = medianCut(build(), { colors: 12 });
    expect(Array.from(a.image.data)).toEqual(Array.from(b.image.data));
    expect(a.palette).toEqual(b.palette);
    for (let i = 0; i < a.image.data.length; i += 1) {
      expect(a.image.data[i]).toBeGreaterThanOrEqual(0);
      expect(a.image.data[i]).toBeLessThanOrEqual(255);
    }
  });
});
