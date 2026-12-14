import { describe, expect, it } from 'vitest';

import { dehaze } from './dehaze';
import type { RgbaImage } from './rgbaImage';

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
