import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { xdog } from './xdog';
import type { RgbaImage } from './rgbaImage';

function makeImage(
  width: number,
  height: number,
  fill: (x: number, y: number) => [number, number, number, number],
): RgbaImage {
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

describe('xdog', () => {
  it('renders a uniform image as a single flat grayscale value', () => {
    const img = makeImage(32, 32, () => [120, 160, 200, 255]);
    const out = xdog(img);
    const first = out.data[0];
    for (let p = 0; p < out.width * out.height; p += 1) {
      // Grayscale: R == G == B.
      expect(out.data[p * 4]).toBe(out.data[p * 4 + 1]);
      expect(out.data[p * 4 + 1]).toBe(out.data[p * 4 + 2]);
      // Flat: no spurious ink lines in a textureless region.
      expect(out.data[p * 4]).toBe(first);
    }
  });

  it('leaves a smooth bright gradient white (DoG ignores smooth ramps)', () => {
    // Luminance stays well above epsilon everywhere, so a plain threshold would
    // also be white — but the key XDoG property is that the *smooth ramp itself*
    // produces no dark ink, since the difference of Gaussians is ~0 on a ramp.
    const img = makeImage(64, 16, (x) => {
      const v = 200 + Math.round((x / 63) * 50); // 200..250
      return [v, v, v, 255];
    });
    const out = xdog(img);
    // Inspect the interior (avoid the very edge columns where clamp borders bite).
    for (let y = 0; y < out.height; y += 1) {
      for (let x = 3; x < out.width - 3; x += 1) {
        expect(out.data[(y * out.width + x) * 4]).toBeGreaterThanOrEqual(200);
      }
    }
  });

  it('draws a dark ink line where a thin feature breaks a bright field', () => {
    const lineX = 32;
    const img = makeImage(64, 24, (x) => {
      const v = x === lineX ? 60 : 220; // a single dark column on a bright field
      return [v, v, v, 255];
    });
    const out = xdog(img);
    const bg = out.data[(12 * 64 + 5) * 4]; // far-from-line background
    const lineCenter = out.data[(12 * 64 + lineX) * 4];
    expect(bg).toBeGreaterThan(180); // background reads as paper
    expect(lineCenter).toBeLessThan(bg - 40); // the line is inked darker
  });

  it('preserves alpha and produces valid bytes', () => {
    const img = makeImage(24, 24, (x, y) => [(x * 9) % 256, (y * 9) % 256, 90, x % 2 ? 128 : 255]);
    const out = xdog(img);
    for (let i = 0; i < out.data.length; i += 1) {
      expect(out.data[i]).toBeGreaterThanOrEqual(0);
      expect(out.data[i]).toBeLessThanOrEqual(255);
    }
    for (let p = 0; p < out.width * out.height; p += 1) {
      expect(out.data[p * 4 + 3]).toBe(img.data[p * 4 + 3]);
    }
  });

  it('is deterministic', () => {
    const build = () => makeImage(40, 30, (x, y) => [(x * 6) % 256, (y * 7) % 256, ((x + y) * 5) % 256, 255]);
    const a = xdog(build(), { sigma: 1.4, sharpen: 20 });
    const b = xdog(build(), { sigma: 1.4, sharpen: 20 });
    expect(Array.from(a.data)).toEqual(Array.from(b.data));
  });
});

describe('xdog hidden RGB under alpha 0', () => {
  // Left half: opaque ramp. Right half: alpha 0 carrying arbitrary hidden RGB.
  const build = (hidden: number): RgbaImage =>
    makeImage(32, 16, (x, y) => (x < 16 ? [40 + x * 8 + y, 60 + x * 6, 90 + y * 4, 255] : [hidden, hidden, hidden, 0]));

  it('does not let the hidden colour change visible pixels, and leaves it untouched', () => {
    const a = xdog(build(255));
    const b = xdog(build(0));
    for (let p = 0; p < 32 * 16; p += 1) {
      const i = p * 4;
      if (a.data[i + 3] === 0) {
        expect([a.data[i], a.data[i + 1], a.data[i + 2]]).toEqual([255, 255, 255]);
        expect([b.data[i], b.data[i + 1], b.data[i + 2]]).toEqual([0, 0, 0]);
      } else {
        expect(Array.from(a.data.slice(i, i + 4))).toEqual(Array.from(b.data.slice(i, i + 4)));
      }
    }
  });

  it('keeps a fully opaque layer byte-identical to the pre-fix output (sha-256 prefix)', () => {
    const img = makeImage(32, 16, (x, y) => [(40 + x * 8 + y) % 256, (60 + x * 6) % 256, (90 + y * 4 + x * x) % 256, 255]);
    const sha = createHash('sha256').update(xdog(img).data).digest('hex').slice(0, 16);
    expect(sha).toBe('7c33b201073d7d48');
  });
});
