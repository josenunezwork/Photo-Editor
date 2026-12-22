import { describe, expect, it } from 'vitest';

import { boxBlurSeparable, dehaze, estimateAtmosphere, minFilterSeparable } from './dehaze';
import type { RgbaImage } from './rgbaImage';

function makeImage(width: number, height: number, fill: (x: number, y: number) => [number, number, number, number]): RgbaImage {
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

function contrast(img: RgbaImage): number {
  let min = 255;
  let max = 0;
  for (let i = 0; i < img.width * img.height; i += 1) {
    const y = 0.2126 * img.data[i * 4] + 0.7152 * img.data[i * 4 + 1] + 0.0722 * img.data[i * 4 + 2];
    if (y < min) min = y;
    if (y > max) max = y;
  }
  return max - min;
}

describe('minFilterSeparable', () => {
  it('shrinks bright regions to the local minimum', () => {
    // A single dark pixel should spread to its (2r+1)² neighborhood.
    const w = 7;
    const h = 7;
    const src = new Float32Array(w * h).fill(200);
    src[3 * w + 3] = 10; // center dark
    const out = minFilterSeparable(src, w, h, 1);
    // The 3x3 around center becomes 10; outside stays 200.
    expect(out[3 * w + 3]).toBe(10);
    expect(out[2 * w + 2]).toBe(10);
    expect(out[0]).toBe(200);
  });

  it('matches direct 2D window minimum across wide and tall non-tile-multiple shapes', () => {
    const w = 73;
    const h = 29;
    const src = new Float32Array(w * h);
    for (let i = 0; i < src.length; i += 1) {
      src[i] = ((i * 37 + 11) % 251) + (i % 7) * 0.25;
    }
    for (const r of [1, 5, 11]) {
      const actual = minFilterSeparable(src, w, h, r);
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          let expected = Infinity;
          for (let dy = -r; dy <= r; dy += 1) {
            const sy = Math.max(0, Math.min(h - 1, y + dy));
            for (let dx = -r; dx <= r; dx += 1) {
              const sx = Math.max(0, Math.min(w - 1, x + dx));
              const v = src[sy * w + sx];
              if (v < expected) expected = v;
            }
          }
          expect(actual[y * w + x]).toBe(expected);
        }
      }
    }
  });

  it('handles radius >= dimension, 1px axes, and +Infinity hole sentinels identically to direct 2D min', () => {
    const cases: Array<[number, number, number]> = [
      [1, 1, 3],
      [1, 9, 2],
      [9, 1, 2],
      [13, 11, 11],
      [13, 11, 25],
      [19, 17, 7],
    ];
    for (const [w, h, r] of cases) {
      const src = new Float32Array(w * h);
      for (let i = 0; i < src.length; i += 1) {
        src[i] = i % 5 === 0 ? Number.POSITIVE_INFINITY : ((i * 29 + 7) % 199) * 0.5;
      }
      const actual = minFilterSeparable(src, w, h, r);
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          let expected = Number.POSITIVE_INFINITY;
          for (let dy = -r; dy <= r; dy += 1) {
            const sy = Math.max(0, Math.min(h - 1, y + dy));
            for (let dx = -r; dx <= r; dx += 1) {
              const sx = Math.max(0, Math.min(w - 1, x + dx));
              const v = src[sy * w + sx]!;
              if (v < expected) expected = v;
            }
          }
          expect(actual[y * w + x], `${w}x${h} r=${r} (${x},${y})`).toBe(expected);
        }
      }
    }
  });
});

describe('boxBlurSeparable', () => {
  it('averages toward the mean and returns a copy for radius 0', () => {
    const src = new Float32Array([0, 0, 100, 0, 0]);
    const copy = boxBlurSeparable(src, 5, 1, 0);
    expect(copy).not.toBe(src);
    expect(Array.from(copy)).toEqual([0, 0, 100, 0, 0]);
    const blurred = boxBlurSeparable(src, 5, 1, 1);
    expect(blurred[2]).toBeLessThan(100); // the spike is spread out
    expect(blurred[1]).toBeGreaterThan(0);
  });
});

describe('estimateAtmosphere', () => {
  it('picks a bright haze color, never pure black', () => {
    // Mostly hazy gray with a bright white corner; dark channel highest where brightest.
    const img = makeImage(20, 20, (x, y) => (x > 16 && y < 4 ? [250, 248, 245, 255] : [180, 185, 190, 255]));
    const dark = new Float32Array(20 * 20);
    for (let i = 0; i < 20 * 20; i += 1) {
      dark[i] = Math.min(img.data[i * 4], img.data[i * 4 + 1], img.data[i * 4 + 2]);
    }
    const [r, g, b] = estimateAtmosphere(img.data, dark, 20, 20);
    expect(r).toBeGreaterThan(200);
    expect(g).toBeGreaterThan(200);
    expect(b).toBeGreaterThan(200);
  });
});

describe('dehaze', () => {
  it('increases contrast of a hazy (low-contrast, whitish) image', () => {
    // Simulate haze: blend a colorful gradient toward white.
    const img = makeImage(48, 48, (x, y) => {
      const r = 60 + (x * 2) % 120;
      const g = 50 + (y * 2) % 120;
      const b = 70 + ((x + y)) % 100;
      const haze = 0.7; // heavy haze
      return [
        Math.round(r * (1 - haze) + 235 * haze),
        Math.round(g * (1 - haze) + 235 * haze),
        Math.round(b * (1 - haze) + 235 * haze),
        255,
      ];
    });
    const before = contrast(img);
    const after = contrast(dehaze(img, { patchRadius: 5, smoothRadius: 6 }));
    expect(after).toBeGreaterThan(before);
  });

  it('preserves alpha and produces valid bytes', () => {
    const img = makeImage(32, 32, (x, y) => [(x * 7) % 256, (y * 7) % 256, 200, x % 2 ? 128 : 255]);
    const out = dehaze(img, { patchRadius: 3, smoothRadius: 4 });
    for (let i = 0; i < out.data.length; i += 1) {
      expect(Number.isNaN(out.data[i])).toBe(false);
      expect(out.data[i]).toBeGreaterThanOrEqual(0);
      expect(out.data[i]).toBeLessThanOrEqual(255);
    }
    for (let p = 0; p < out.width * out.height; p += 1) {
      expect(out.data[p * 4 + 3]).toBe(img.data[p * 4 + 3]);
    }
  });

  it('is deterministic for the same input and options', () => {
    const build = () => makeImage(40, 30, (x, y) => [(x * 5 + 100) % 256, (y * 5 + 90) % 256, 210, 255]);
    const a = dehaze(build(), { patchRadius: 4 });
    const b = dehaze(build(), { patchRadius: 4 });
    expect(Array.from(a.data)).toEqual(Array.from(b.data));
  });
});

describe('dehaze.alphaHoles', () => {
  const W = 48;
  const H = 32;
  const HALF = 24;

  /** Synthetic hazy gradient: a colourful ramp blended 70% toward a light grey. */
  function hazy(x: number, y: number): [number, number, number] {
    const r = 40 + ((x * 5) % 150);
    const g = 30 + ((y * 4) % 140);
    const b = 60 + ((x + y) * 3) % 120;
    const haze = 0.7;
    return [
      Math.round(r * (1 - haze) + 230 * haze),
      Math.round(g * (1 - haze) + 225 * haze),
      Math.round(b * (1 - haze) + 220 * haze),
    ];
  }

  function layer(hidden: number): RgbaImage {
    const data = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y += 1) {
      for (let x = 0; x < W; x += 1) {
        const i = (y * W + x) * 4;
        if (x < HALF) {
          const [r, g, b] = hazy(x, y);
          data[i] = r;
          data[i + 1] = g;
          data[i + 2] = b;
          data[i + 3] = 255;
        } else {
          data[i] = hidden;
          data[i + 1] = hidden;
          data[i + 2] = hidden;
          data[i + 3] = 0;
        }
      }
    }
    return { width: W, height: H, data };
  }

  function leftHalfOnly(): RgbaImage {
    const data = new Uint8ClampedArray(HALF * H * 4);
    for (let y = 0; y < H; y += 1) {
      for (let x = 0; x < HALF; x += 1) {
        const i = (y * HALF + x) * 4;
        const [r, g, b] = hazy(x, y);
        data[i] = r;
        data[i + 1] = g;
        data[i + 2] = b;
        data[i + 3] = 255;
      }
    }
    return { width: HALF, height: H, data };
  }

  describe('dehaze with alpha-0 holes', () => {
    const black = layer(0);
    const white = layer(255);
    const outBlack = dehaze(black);
    const outWhite = dehaze(white);

    it('opaque output does not depend on the hidden RGB under alpha 0', () => {
      for (let y = 0; y < H; y += 1) {
        for (let x = 0; x < HALF; x += 1) {
          const i = (y * W + x) * 4;
          expect([outBlack.data[i], outBlack.data[i + 1], outBlack.data[i + 2]]).toEqual([
            outWhite.data[i],
            outWhite.data[i + 1],
            outWhite.data[i + 2],
          ]);
        }
      }
    });

    it('dehazes pixels next to the hole as strongly as an opaque-only run', () => {
      const ref = dehaze(leftHalfOnly());
      const x = HALF - 3; // 2 px from the first transparent column
      for (const y of [4, 16, 27]) {
        const i = (y * W + x) * 4;
        const j = (y * HALF + x) * 4;
        for (let c = 0; c < 3; c += 1) {
          expect(Math.abs(outBlack.data[i + c] - ref.data[j + c])).toBeLessThanOrEqual(3);
          expect(Math.abs(outWhite.data[i + c] - ref.data[j + c])).toBeLessThanOrEqual(3);
        }
        // And the reference really did change the pixel (the test is not vacuous).
        const [r0] = hazy(x, y);
        expect(Math.abs(ref.data[j] - r0)).toBeGreaterThan(10);
      }
    });

    it('leaves alpha-0 pixels byte-identical', () => {
      const grey = layer(90);
      for (const [src, out] of [
        [black, outBlack],
        [white, outWhite],
        [grey, dehaze(grey)],
      ] as const) {
        for (let p = 0; p < W * H; p += 1) {
          if (src.data[p * 4 + 3] !== 0) continue;
          for (let c = 0; c < 4; c += 1) expect(out.data[p * 4 + c]).toBe(src.data[p * 4 + c]);
        }
      }
    });

    it('a fully transparent layer comes back unchanged', () => {
      const empty = { width: 8, height: 8, data: new Uint8ClampedArray(8 * 8 * 4).fill(0) };
      for (let p = 0; p < 64; p += 1) empty.data[p * 4] = 200;
      expect(Array.from(dehaze(empty).data)).toEqual(Array.from(empty.data));
    });
  });
});
