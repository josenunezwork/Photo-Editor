import { describe, expect, it } from 'vitest';

import { inpaint, inpaintDetailed, mulberry32, type InpaintImage } from './patchMatch';

function makeImage(width: number, height: number, fill: (x: number, y: number) => [number, number, number, number]): InpaintImage {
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

function rectMask(width: number, height: number, rx: number, ry: number, rw: number, rh: number): Uint8Array {
  const mask = new Uint8Array(width * height);
  for (let y = ry; y < ry + rh; y += 1) {
    for (let x = rx; x < rx + rw; x += 1) {
      mask[y * width + x] = 1;
    }
  }
  return mask;
}

describe('mulberry32', () => {
  it('is deterministic for a given seed', () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    const seqA = [a(), a(), a(), a()];
    const seqB = [b(), b(), b(), b()];
    expect(seqA).toEqual(seqB);
  });

  it('produces values in [0, 1)', () => {
    const r = mulberry32(7);
    for (let i = 0; i < 1000; i += 1) {
      const v = r();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('produces different streams for different seeds', () => {
    expect(mulberry32(1)()).not.toBe(mulberry32(2)());
  });
});

describe('inpaint', () => {
  it('returns an unchanged copy when there is no hole', () => {
    const img = makeImage(8, 8, () => [10, 20, 30, 255]);
    const result = inpaint(img, new Uint8Array(8 * 8), { seed: 1 });
    expect(result.data).not.toBe(img.data);
    expect(Array.from(result.data)).toEqual(Array.from(img.data));
  });

  it('fills a hole in a constant image with that exact color', () => {
    const img = makeImage(20, 20, () => [100, 150, 200, 255]);
    const mask = rectMask(20, 20, 8, 8, 4, 4);
    const result = inpaint(img, mask, { seed: 3, iterations: 4 });
    for (let y = 8; y < 12; y += 1) {
      for (let x = 8; x < 12; x += 1) {
        const i = (y * 20 + x) * 4;
        expect(result.data[i]).toBe(100);
        expect(result.data[i + 1]).toBe(150);
        expect(result.data[i + 2]).toBe(200);
      }
    }
  });

  it('leaves known (non-hole) pixels exactly as they were', () => {
    const img = makeImage(20, 16, (x) => (x < 10 ? [200, 30, 30, 255] : [30, 30, 200, 255]));
    const mask = rectMask(20, 16, 4, 6, 3, 3);
    const result = inpaint(img, mask, { seed: 5 });
    for (let y = 0; y < 16; y += 1) {
      for (let x = 0; x < 20; x += 1) {
        if (mask[y * 20 + x]) continue;
        const i = (y * 20 + x) * 4;
        expect(result.data[i]).toBe(img.data[i]);
        expect(result.data[i + 1]).toBe(img.data[i + 1]);
        expect(result.data[i + 2]).toBe(img.data[i + 2]);
      }
    }
  });

  it('fills from the surrounding texture (a hole inside a red region becomes red)', () => {
    const img = makeImage(28, 16, (x) => (x < 14 ? [210, 40, 40, 255] : [40, 40, 210, 255]));
    const mask = rectMask(28, 16, 4, 6, 4, 4); // fully inside the red half
    const result = inpaint(img, mask, { seed: 11, iterations: 6 });

    let sumR = 0;
    let sumB = 0;
    let n = 0;
    for (let y = 6; y < 10; y += 1) {
      for (let x = 4; x < 8; x += 1) {
        const i = (y * 28 + x) * 4;
        sumR += result.data[i];
        sumB += result.data[i + 2];
        n += 1;
      }
    }
    expect(sumR / n).toBeGreaterThan(150); // reddish
    expect(sumB / n).toBeLessThan(120); // not blue
  });

  it('preserves the alpha channel of hole pixels', () => {
    const img = makeImage(16, 16, (x, y) => {
      const inHole = x >= 6 && x < 9 && y >= 6 && y < 9;
      return [120, 120, 120, inHole ? 128 : 255];
    });
    const mask = rectMask(16, 16, 6, 6, 3, 3);
    const result = inpaint(img, mask, { seed: 2 });
    for (let y = 6; y < 9; y += 1) {
      for (let x = 6; x < 9; x += 1) {
        expect(result.data[(y * 16 + x) * 4 + 3]).toBe(128);
      }
    }
  });

  it('is deterministic for a fixed seed', () => {
    const build = () => makeImage(24, 20, (x, y) => [((x * 13 + y * 7) % 200) + 20, (x * 5) % 256, (y * 9) % 256, 255]);
    const mask = rectMask(24, 20, 8, 7, 5, 5);
    const a = inpaint(build(), mask, { seed: 99 });
    const b = inpaint(build(), mask, { seed: 99 });
    expect(Array.from(a.data)).toEqual(Array.from(b.data));
  });

  it('produces only valid bytes (no NaN, in 0..255)', () => {
    const img = makeImage(24, 20, (x, y) => [(x * 11) % 256, (y * 17) % 256, ((x + y) * 3) % 256, 255]);
    const mask = rectMask(24, 20, 9, 8, 5, 5);
    const result = inpaint(img, mask, { seed: 4 });
    for (let i = 0; i < result.data.length; i += 1) {
      expect(Number.isNaN(result.data[i])).toBe(false);
      expect(result.data[i]).toBeGreaterThanOrEqual(0);
      expect(result.data[i]).toBeLessThanOrEqual(255);
    }
  });

  it('flat-fills with the mean color when the image is too small for a full patch', () => {
    // 5x5 with patch 7 → no valid full patch center; should still fill, no crash.
    const img = makeImage(5, 5, () => [80, 160, 240, 255]);
    const mask = rectMask(5, 5, 2, 2, 1, 1);
    const result = inpaint(img, mask, { seed: 1, patchSize: 7 });
    const i = (2 * 5 + 2) * 4;
    expect(result.data[i]).toBe(80);
    expect(result.data[i + 1]).toBe(160);
    expect(result.data[i + 2]).toBe(240);
  });

  it('never copies from excluded source pixels', () => {
    // Left half red, right half blue; the hole sits on the border. Excluding the red half leaves only blue sources.
    const img = makeImage(40, 20, x => (x < 20 ? [255, 0, 0, 255] : [0, 0, 255, 255]));
    const mask = rectMask(40, 20, 17, 8, 6, 4);
    const exclude = rectMask(40, 20, 0, 0, 20, 20);
    const { image, validSources } = inpaintDetailed(img, mask, { seed: 3, patchSize: 5, excludeSourceMask: exclude });
    expect(validSources).toBeGreaterThan(0);
    for (let y = 8; y < 12; y += 1) {
      for (let x = 17; x < 23; x += 1) {
        const i = (y * 40 + x) * 4;
        expect([image.data[i], image.data[i + 2]]).toEqual([0, 255]);
      }
    }
    // Without the exclusion the red half is copied too.
    const free = inpaint(img, mask, { seed: 3, patchSize: 5 });
    expect(free.data[(9 * 40 + 17) * 4]).toBe(255);
  });

  it('reports no sources when the exclusion leaves none, and keeps the default search unchanged', () => {
    const img = makeImage(20, 20, (x, y) => [(x * 13) % 256, (y * 7) % 256, ((x + y) * 5) % 256, 255]);
    const mask = rectMask(20, 20, 8, 8, 3, 3);
    expect(inpaintDetailed(img, mask, { excludeSourceMask: new Uint8Array(400).fill(1) }).validSources).toBe(0);
    expect(inpaintDetailed(img, mask, { seed: 5 }).image.data).toEqual(inpaint(img, mask, { seed: 5 }).data);
    expect(inpaintDetailed(img, mask, { seed: 5, excludeSourceMask: new Uint8Array(400) }).image.data)
      .toEqual(inpaint(img, mask, { seed: 5 }).data);
  });
});
