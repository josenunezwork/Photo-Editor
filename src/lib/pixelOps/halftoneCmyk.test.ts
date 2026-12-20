import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { halftoneCmyk } from './halftoneCmyk';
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

describe('halftoneCmyk', () => {
  it('leaves white paper white (no ink)', () => {
    const img = makeImage(32, 32, () => [255, 255, 255, 255]);
    const out = halftoneCmyk(img);
    for (let p = 0; p < out.width * out.height; p += 1) {
      expect(out.data[p * 4]).toBe(255);
      expect(out.data[p * 4 + 1]).toBe(255);
      expect(out.data[p * 4 + 2]).toBe(255);
    }
  });

  it('renders solid black as (almost) fully inked', () => {
    const img = makeImage(32, 32, () => [0, 0, 0, 255]);
    const out = halftoneCmyk(img);
    let dark = 0;
    for (let p = 0; p < out.width * out.height; p += 1) {
      if (out.data[p * 4] < 40) dark += 1;
    }
    // K screen at full ink covers ~the whole field.
    expect(dark).toBeGreaterThan(out.width * out.height * 0.85);
  });

  it('turns a flat mid-gray into a black-dots-on-white halftone pattern', () => {
    const img = makeImage(48, 48, () => [128, 128, 128, 255]);
    const out = halftoneCmyk(img, { cellSize: 6 });
    let light = 0;
    let dark = 0;
    for (let p = 0; p < out.width * out.height; p += 1) {
      const v = out.data[p * 4];
      if (v > 200) light += 1;
      else if (v < 60) dark += 1;
      // Mid-gray is achromatic → only the K screen → grayscale dots.
      expect(out.data[p * 4]).toBe(out.data[p * 4 + 1]);
      expect(out.data[p * 4 + 1]).toBe(out.data[p * 4 + 2]);
    }
    expect(light).toBeGreaterThan(0);
    expect(dark).toBeGreaterThan(0);
  });

  it('preserves alpha and leaves transparent pixels untouched', () => {
    const img = makeImage(24, 24, (x, y) => {
      if (x === 0 && y === 0) return [7, 9, 11, 0];
      return [(x * 9) % 256, (y * 9) % 256, 100, x % 2 ? 128 : 255];
    });
    const out = halftoneCmyk(img);
    for (let i = 0; i < out.data.length; i += 1) {
      expect(out.data[i]).toBeGreaterThanOrEqual(0);
      expect(out.data[i]).toBeLessThanOrEqual(255);
    }
    for (let p = 0; p < out.width * out.height; p += 1) {
      expect(out.data[p * 4 + 3]).toBe(img.data[p * 4 + 3]);
    }
    // Transparent pixel keeps its hidden RGB.
    expect(out.data[0]).toBe(7);
    expect(out.data[1]).toBe(9);
    expect(out.data[2]).toBe(11);
  });

  it('keeps faint highlights mostly white (soft-edge feather capped by dot size)', () => {
    // Near-white input → tiny ink. Dots must stay sparse/faint, not stamp a hard
    // dot in every cell from the antialias feather.
    const img = makeImage(48, 48, () => [253, 253, 253, 255]);
    const out = halftoneCmyk(img, { cellSize: 6 });
    let light = 0;
    for (let p = 0; p < out.width * out.height; p += 1) {
      if (out.data[p * 4] > 200) light += 1;
    }
    expect(light).toBeGreaterThan(out.width * out.height * 0.9);
  });

  it('is deterministic', () => {
    const build = () => makeImage(40, 30, (x, y) => [(x * 6) % 256, (y * 7) % 256, ((x + y) * 4) % 256, 255]);
    const a = halftoneCmyk(build());
    const b = halftoneCmyk(build());
    expect(Array.from(a.data)).toEqual(Array.from(b.data));
  });

  it('stays bit-identical to per-pixel Math.cos/Math.sin evaluation across colour and alpha channels', () => {
    const width = 97;
    const height = 83;
    const img = makeImage(width, height, (x, y) => {
      if ((x * 13 + y * 7) % 19 === 0) return [11, 22, 33, 0];
      return [(x * 11 + y * 3) % 256, (y * 17 + x * 5) % 256, ((x + y) * 9) % 256, 255];
    });
    const out = halftoneCmyk(img, { cellSize: 6 });

    // Reference computation using unhoisted Math.cos / Math.sin inside the pixel loop.
    const angles = [(15 * Math.PI) / 180, (75 * Math.PI) / 180, 0, (45 * Math.PI) / 180];
    const cell = 6;
    const dmax = (cell * Math.SQRT2) / 2;
    const refScreen = (x: number, y: number, ink: number, angle: number) => {
      if (ink <= 0) return 0;
      const ca = Math.cos(angle);
      const sa = Math.sin(angle);
      const u = x * ca + y * sa;
      const v = -x * sa + y * ca;
      const cu = (u / cell - Math.round(u / cell)) * cell;
      const cv = (v / cell - Math.round(v / cell)) * cell;
      const d = Math.sqrt(cu * cu + cv * cv);
      const radius = dmax * Math.sqrt(ink <= 1 ? ink : 1);
      let cov = radius - d + 0.5;
      if (cov <= 0) return 0;
      const cap = radius * 2;
      if (cov > cap) cov = cap;
      return cov >= 1 ? 1 : cov;
    };
    const expected = new Uint8ClampedArray(img.data);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = (y * width + x) * 4;
        if (img.data[i + 3] === 0) continue;
        const r = img.data[i]! / 255;
        const g = img.data[i + 1]! / 255;
        const b = img.data[i + 2]! / 255;
        const k = 1 - Math.max(r, g, b);
        let c = 0;
        let m = 0;
        let yk = 0;
        if (k < 1) {
          const inv = 1 / (1 - k);
          c = (1 - r - k) * inv;
          m = (1 - g - k) * inv;
          yk = (1 - b - k) * inv;
        }
        const covC = refScreen(x, y, c, angles[0]!);
        const covM = refScreen(x, y, m, angles[1]!);
        const covY = refScreen(x, y, yk, angles[2]!);
        const covK = refScreen(x, y, k, angles[3]!);
        expected[i] = Math.round(Math.max(0, (1 - covC) * (1 - covK)) * 255);
        expected[i + 1] = Math.round(Math.max(0, (1 - covM) * (1 - covK)) * 255);
        expected[i + 2] = Math.round(Math.max(0, (1 - covY) * (1 - covK)) * 255);
      }
    }

    expect(createHash('sha256').update(out.data).digest('hex'))
      .toBe(createHash('sha256').update(expected).digest('hex'));
  });
});
