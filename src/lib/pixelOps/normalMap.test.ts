import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { normalMap } from './normalMap';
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

describe('normalMap', () => {
  it('maps a flat image to the neutral up-normal (128,128,255)', () => {
    const img = makeImage(16, 16, () => [120, 120, 120, 255]);
    const out = normalMap(img);
    for (let p = 0; p < out.width * out.height; p += 1) {
      expect(out.data[p * 4]).toBe(128);
      expect(out.data[p * 4 + 1]).toBe(128);
      expect(out.data[p * 4 + 2]).toBe(255);
    }
  });

  it('encodes a horizontal height ramp as a consistent X tilt', () => {
    // Brightness increases with x → surface slopes in x → nx deviates from 128.
    const img = makeImage(16, 16, (x) => {
      const v = Math.round((x / 15) * 255);
      return [v, v, v, 255];
    });
    const out = normalMap(img, { strength: 2 });
    // Interior column (avoid the clamped border) all tilts the same way.
    const sample = out.data[(8 * 16 + 8) * 4];
    expect(sample).not.toBe(128);
    // The whole interior tilts in one consistent direction.
    for (let y = 2; y < 14; y += 1) {
      const v = out.data[(y * 16 + 8) * 4];
      expect(v < 128).toBe(sample < 128);
    }
  });

  it('keeps nz positive (B >= 128 — normals point outward)', () => {
    const img = makeImage(20, 20, (x, y) => [(x * 17) % 256, (y * 13) % 256, ((x + y) * 7) % 256, 255]);
    const out = normalMap(img, { strength: 5 });
    for (let p = 0; p < out.width * out.height; p += 1) {
      expect(out.data[p * 4 + 2]).toBeGreaterThanOrEqual(128);
    }
  });

  it('preserves alpha and produces valid bytes', () => {
    const img = makeImage(18, 18, (x, y) => [(x * 9) % 256, (y * 9) % 256, 100, x % 2 ? 128 : 255]);
    const out = normalMap(img);
    for (let i = 0; i < out.data.length; i += 1) {
      expect(out.data[i]).toBeGreaterThanOrEqual(0);
      expect(out.data[i]).toBeLessThanOrEqual(255);
    }
    for (let p = 0; p < out.width * out.height; p += 1) {
      expect(out.data[p * 4 + 3]).toBe(img.data[p * 4 + 3]);
    }
  });

  it('inverts the tilt direction when invert is set', () => {
    const img = makeImage(16, 16, (x) => {
      const v = Math.round((x / 15) * 255);
      return [v, v, v, 255];
    });
    const a = normalMap(img, { strength: 2, invert: false });
    const b = normalMap(img, { strength: 2, invert: true });
    const va = a.data[(8 * 16 + 8) * 4];
    const vb = b.data[(8 * 16 + 8) * 4];
    expect(va < 128).not.toBe(vb < 128); // opposite X tilt
  });

  it('is deterministic', () => {
    const build = () => makeImage(24, 20, (x, y) => [(x * 6) % 256, (y * 7) % 256, ((x + y) * 4) % 256, 255]);
    const a = normalMap(build());
    const b = normalMap(build());
    expect(Array.from(a.data)).toEqual(Array.from(b.data));
  });
});

describe('normalMap hidden RGB under alpha 0', () => {
  // Left half: opaque ramp. Right half: alpha 0 carrying arbitrary hidden RGB.
  const build = (hidden: number): RgbaImage =>
    makeImage(32, 16, (x, y) => (x < 16 ? [40 + x * 8 + y, 60 + x * 6, 90 + y * 4, 255] : [hidden, hidden, hidden, 0]));

  it('does not let the hidden colour change visible pixels, and leaves it untouched', () => {
    const a = normalMap(build(255));
    const b = normalMap(build(0));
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
    const sha = createHash('sha256').update(normalMap(img).data).digest('hex').slice(0, 16);
    expect(sha).toBe('0a6181b93f50cc79');
  });
});
