import { describe, expect, it } from 'vitest';

import { multiScaleRetinex } from './retinex';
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

const isLightStripe = (x: number) => Math.floor(x / 4) % 2 === 0;

describe('multiScaleRetinex', () => {
  it('leaves a textureless (flat) image unchanged', () => {
    const img = makeImage(32, 32, () => [90, 130, 70, 255]);
    const out = multiScaleRetinex(img);
    for (let p = 0; p < out.width * out.height; p += 1) {
      expect(out.data[p * 4]).toBe(90);
      expect(out.data[p * 4 + 1]).toBe(130);
      expect(out.data[p * 4 + 2]).toBe(70);
    }
  });

  it('lifts shadow detail by dividing out the illumination', () => {
    // Vertical stripe reflectance (light 120 / dark 70) under a left-to-right
    // illumination ramp (dark on the left). Retinex should recover the stripe
    // contrast in the dark region.
    const img = makeImage(64, 16, (x) => {
      const refl = isLightStripe(x) ? 120 : 70;
      const ill = 0.25 + 0.75 * (x / 63);
      const v = Math.round(refl * ill);
      return [v, v, v, 255];
    });

    const leftContrast = (im: RgbaImage) => {
      let light = 0;
      let lightN = 0;
      let dark = 0;
      let darkN = 0;
      for (let y = 0; y < im.height; y += 1) {
        for (let x = 0; x < 16; x += 1) {
          const v = im.data[(y * im.width + x) * 4];
          if (isLightStripe(x)) {
            light += v;
            lightN += 1;
          } else {
            dark += v;
            darkN += 1;
          }
        }
      }
      return light / lightN - dark / darkN;
    };

    const before = leftContrast(img);
    const out = multiScaleRetinex(img);
    const after = leftContrast(out);
    expect(after).toBeGreaterThan(before * 1.8);
    expect(after).toBeGreaterThan(20);
  });

  it('does not tint a neutral (grayscale) image', () => {
    const img = makeImage(48, 24, (x, y) => {
      const v = (Math.floor(x / 4) + Math.floor(y / 4)) % 2 === 0 ? 60 : 180;
      return [v, v, v, 255];
    });
    const out = multiScaleRetinex(img);
    for (let p = 0; p < out.width * out.height; p += 1) {
      expect(out.data[p * 4]).toBe(out.data[p * 4 + 1]);
      expect(out.data[p * 4 + 1]).toBe(out.data[p * 4 + 2]);
    }
  });

  it('preserves alpha and produces valid bytes', () => {
    const img = makeImage(24, 24, (x, y) => [(x * 9) % 256, (y * 9) % 256, ((x + y) * 5) % 256, x % 2 ? 128 : 255]);
    const out = multiScaleRetinex(img);
    for (let i = 0; i < out.data.length; i += 1) {
      expect(out.data[i]).toBeGreaterThanOrEqual(0);
      expect(out.data[i]).toBeLessThanOrEqual(255);
    }
    for (let p = 0; p < out.width * out.height; p += 1) {
      expect(out.data[p * 4 + 3]).toBe(img.data[p * 4 + 3]);
    }
  });

  it('leaves the hidden RGB of fully-transparent pixels untouched', () => {
    const W = 16;
    const H = 16;
    const img = makeImage(W, H, (x, y) => {
      if (x === 0 && y === 0) return [7, 9, 11, 0]; // transparent, distinctive hidden RGB
      const v = (Math.floor(x / 4) + Math.floor(y / 4)) % 2 === 0 ? 60 : 180;
      return [v, v, v, 255];
    });
    const out = multiScaleRetinex(img);
    expect(out.data[0]).toBe(7);
    expect(out.data[1]).toBe(9);
    expect(out.data[2]).toBe(11);
    expect(out.data[3]).toBe(0);
  });

  it('keeps the hidden RGB of transparent pixels out of the surround', () => {
    // A bright opaque block beside a transparent block. The transparent block's
    // hidden RGB is the only difference between the two images, so any effect it
    // has on the *opaque* output is illumination bleeding through the Gaussian
    // surround — the defect normalised convolution exists to remove.
    const W = 48;
    const H = 24;
    const build = (hidden: number) => makeImage(W, H, (x, y) => {
      if (x >= W / 2) return [hidden, hidden, hidden, 0];
      const v = (Math.floor(x / 3) + Math.floor(y / 3)) % 2 === 0 ? 70 : 150;
      return [v, v, v, 255];
    });

    const dark = multiScaleRetinex(build(0));
    const light = multiScaleRetinex(build(255));

    for (let y = 0; y < H; y += 1) {
      for (let x = 0; x < W / 2; x += 1) {
        const i = (y * W + x) * 4;
        expect(dark.data[i]).toBe(light.data[i]);
        expect(dark.data[i + 1]).toBe(light.data[i + 1]);
        expect(dark.data[i + 2]).toBe(light.data[i + 2]);
      }
    }
  });

  it('leaves a fully opaque image byte-identical to the unweighted surround', () => {
    // The opaque fast path must be exactly the original computation, not merely
    // close to it: an all-ones weight plane makes normalised convolution the
    // identity, and MSRCR output is pinned by callers' expectations. These bytes
    // were captured from the implementation that predates alpha weighting.
    const img = makeImage(8, 4, (x, y) => {
      const v = (x * 29 + y * 71) % 256;
      return [v, (v * 3) % 256, (v * 7) % 256, 255];
    });
    const out = multiScaleRetinex(img);
    expect(Array.from(out.data.slice(0, 32))).toEqual([
      0, 0, 0, 255, 181, 209, 246, 255, 197, 242, 228, 255, 205, 170, 207, 255,
      219, 211, 180, 255, 230, 241, 253, 255, 239, 183, 242, 255, 247, 214, 225, 255,
    ]);
  });

  it('is deterministic', () => {
    const build = () => makeImage(40, 28, (x, y) => [(x * 6) % 256, (y * 7) % 256, ((x + y) * 4) % 256, 255]);
    const a = multiScaleRetinex(build());
    const b = multiScaleRetinex(build());
    expect(Array.from(a.data)).toEqual(Array.from(b.data));
  });
});
