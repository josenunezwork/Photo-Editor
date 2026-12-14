import { describe, expect, it } from 'vitest';

import { mulberry32 } from '@/lib/patchMatch';

import { canny } from './canny';
import type { RgbaImage } from './rgbaImage';

// Canny on a cut-out must not depend on the RGB bytes hidden under alpha 0
// (an erased area's old texture, or whatever the cut-out tool left there).

const W = 40;
const H = 40;
const INSET = 8; // 24×24 opaque square inside an alpha-0 frame

function inside(x: number, y: number): boolean {
  return x >= INSET && x < W - INSET && y >= INSET && y < H - INSET;
}

function cutOut(hidden: (x: number, y: number) => [number, number, number]): RgbaImage {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const i = (y * W + x) * 4;
      if (inside(x, y)) {
        // Opaque textured square: stripes plus a diagonal ramp.
        const v = ((x >> 2) % 2 ? 200 : 60) + ((x + y) % 7) * 4;
        data[i] = v;
        data[i + 1] = (v * 3) % 256;
        data[i + 2] = 255 - v;
        data[i + 3] = 255;
      } else {
        const [r, g, b] = hidden(x, y);
        data[i] = r;
        data[i + 1] = g;
        data[i + 2] = b;
        data[i + 3] = 0;
      }
    }
  }
  return { width: W, height: H, data };
}

function opaqueRgb(img: RgbaImage, src: RgbaImage): number[] {
  const bytes: number[] = [];
  for (let p = 0; p < W * H; p += 1) {
    if (src.data[p * 4 + 3] === 0) continue;
    bytes.push(img.data[p * 4], img.data[p * 4 + 1], img.data[p * 4 + 2]);
  }
  return bytes;
}

describe('canny with alpha-0 holes', () => {
  it('gives byte-identical opaque output whatever RGB hides under alpha 0', () => {
    const a = cutOut(() => [0, 0, 0]);
    const rnd = mulberry32(7);
    const b = cutOut(() => [(rnd() * 256) | 0, (rnd() * 256) | 0, (rnd() * 256) | 0]);
    const c = cutOut(() => [255, 255, 255]);
    const outA = canny(a);
    const outB = canny(b);
    const outC = canny(c);
    const rgbA = opaqueRgb(outA, a);
    expect(rgbA.some((v) => v === 255)).toBe(true); // the texture still yields edges
    expect(opaqueRgb(outB, b)).toEqual(rgbA);
    expect(opaqueRgb(outC, c)).toEqual(rgbA);
    // Alpha bytes are preserved.
    for (let p = 0; p < W * H; p += 1) expect(outB.data[p * 4 + 3]).toBe(b.data[p * 4 + 3]);
  });

  it('draws no silhouette edge around a flat opaque shape', () => {
    for (const hidden of [0, 255]) {
      const data = new Uint8ClampedArray(W * H * 4);
      for (let p = 0; p < W * H; p += 1) {
        const x = p % W;
        const y = (p - x) / W;
        const on = inside(x, y);
        data[p * 4] = on ? 230 : hidden;
        data[p * 4 + 1] = on ? 230 : hidden;
        data[p * 4 + 2] = on ? 230 : hidden;
        data[p * 4 + 3] = on ? 255 : 0;
      }
      const out = canny({ width: W, height: H, data });
      for (let p = 0; p < W * H; p += 1) expect(out.data[p * 4]).toBe(0);
    }
  });

  it('handles a fully transparent layer (all black, alpha kept)', () => {
    const rnd = mulberry32(3);
    const data = new Uint8ClampedArray(16 * 16 * 4);
    for (let i = 0; i < data.length; i += 4) {
      data[i] = (rnd() * 256) | 0;
      data[i + 1] = (rnd() * 256) | 0;
      data[i + 2] = (rnd() * 256) | 0;
    }
    const out = canny({ width: 16, height: 16, data });
    for (let i = 0; i < out.data.length; i += 1) expect(out.data[i]).toBe(0);
  });
});
