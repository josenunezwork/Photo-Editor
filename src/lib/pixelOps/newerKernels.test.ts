import { describe, expect, it } from 'vitest';

import { evenLighting } from './evenLighting';
import { lowPolyDetail } from './lowPolyDetail';
import { photoDehaze } from './photoDehaze';
import type { RgbaImage } from './rgbaImage';
import { stippleDots } from './stippleDots';

function picture(width: number, height: number, at: (x: number, y: number) => readonly [number, number, number, number?]): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0, i = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1, i += 4) {
      const [r, g, b, a = 255] = at(x, y);
      data.set([r, g, b, a], i);
    }
  }
  return { width, height, data };
}

const pixel = ({ data, width }: RgbaImage, x: number, y: number): number[] => Array.from(data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4));
const luma = (p: readonly number[]): number => p[0]! * 0.2126 + p[1]! * 0.7152 + p[2]! * 0.0722;

const KERNELS = {
  evenLighting: (img: RgbaImage) => evenLighting(img, { strength: 0.8, saturation: 1, contrast: 0.2 }),
  lowPolyDetail: (img: RgbaImage) => lowPolyDetail(img, { cellSize: 24, jitter: 0.5, edgePoints: 1, seed: 3 }),
  photoDehaze: (img: RgbaImage) => photoDehaze(img, { patchRadius: 7, omega: 0.5, smoothRadius: 24 }),
  photoDehazeAdd: (img: RgbaImage) => photoDehaze(img, { patchRadius: 7, omega: -0.35, smoothRadius: 24 }),
  stippleDots: (img: RgbaImage) => stippleDots(img, { density: 0.12, iterations: 3, dotRadius: 1, seed: 3 }),
};

describe('the newer kernels of Even Out Lighting, Low Poly and Stipple', () => {
  it.each(Object.entries(KERNELS))('%s leaves its input, the alpha and the color under clear pixels alone', (_name, run) => {
    const source = picture(160, 120, (x, y) => [x, 90 + y, 40, x < 30 ? 0 : 255 - (y % 3)]);
    const before = source.data.slice();
    const out = run(source);
    expect(source.data).toEqual(before);
    expect(run(source).data).toEqual(out.data);
    for (let i = 0; i < before.length; i += 4) {
      if (before[i + 3] === 0) expect(Array.from(out.data.subarray(i, i + 4))).toEqual(Array.from(before.subarray(i, i + 4)));
      else expect(out.data[i + 3]).toBe(before[i + 3]);
    }
  });

  it('evens a wall in falling light without giving it a color, and keeps a dark thing on it dark', () => {
    const wall = (x: number): number => 210 - x * 0.35;
    const source = picture(400, 300, (x, y) => (Math.abs(x - 200) < 24 && Math.abs(y - 150) < 40 ? [30, 30, 32] : [wall(x), wall(x), wall(x)]));
    const out = KERNELS.evenLighting(source);
    for (const x of [20, 120, 300, 380]) {
      const [r, g, b] = pixel(out, x, 40);
      expect(Math.max(r!, g!, b!) - Math.min(r!, g!, b!)).toBeLessThanOrEqual(1);
    }
    const fall = luma(pixel(out, 20, 40)) - luma(pixel(out, 380, 40));
    expect(fall).toBeLessThan((wall(20) - wall(380)) * 0.6);
    expect(luma(pixel(out, 200, 150))).toBeLessThan(60);
  });

  it('evens a vignetted plain ground without casting a dark shade around a bright or dark object', () => {
    const source = picture(320, 240, (x, y) => {
      if (Math.hypot(x - 160, y - 120) < 28) return [245, 245, 245];
      if (Math.hypot(x - 160, y - 92) < 18) return [45, 45, 45];
      const edge = Math.hypot((x - 160) / 160, (y - 120) / 120);
      const v = Math.round(224 - 22 * edge * edge);
      return [v, v, v];
    });
    const out = KERNELS.evenLighting(source);
    // Plain ground around the object never darkens below the original ground.
    expect(luma(pixel(out, 115, 120))).toBeGreaterThanOrEqual(luma(pixel(source, 115, 120)));
    // Vignetted corner of the plain ground is lifted more than halfway toward the center level.
    const beforeFall = luma(pixel(source, 115, 120)) - luma(pixel(source, 6, 6));
    const afterFall = luma(pixel(out, 115, 120)) - luma(pixel(out, 6, 6));
    expect(afterFall).toBeLessThan(beforeFall * 0.45);

    // A dark object near the left border never reflects into a bright padded peak that suppresses the edge lift.
    const nearEdge = picture(320, 240, (x, y) => {
      if (Math.hypot(x - 28, y - 120) < 16) return [35, 35, 35];
      const edge = Math.hypot((x - 160) / 160, (y - 120) / 120);
      const v = Math.round(220 - 20 * edge * edge);
      return [v, v, v];
    });
    const nearOut = KERNELS.evenLighting(nearEdge);
    expect(Math.abs(luma(pixel(nearOut, 4, 120)) - luma(pixel(nearOut, 315, 120)))).toBeLessThanOrEqual(2);
  });

  it('dehaze clears real haze, barely touches a clear dark room, and adds haze softly when negative', () => {
    const darkRoom = picture(120, 90, (x, y) => {
      const v = x > 100 && y < 15 ? 230 : 18 + ((x * 3 + y * 5) % 45);
      return [v, Math.round(v * 0.92), Math.round(v * 0.85)];
    });
    const darkOut = photoDehaze(darkRoom, { patchRadius: 5, omega: 0.5, smoothRadius: 12 });
    expect(darkOut.data).toEqual(darkRoom.data);
    expect(darkOut.noOpReason).toBe('no-haze');
    expect(photoDehaze(darkRoom, { patchRadius: 5, omega: 0, smoothRadius: 12 }).noOpReason).toBe('zero-strength');

    const hazy = picture(120, 90, (x, y) => {
      const base = ((x >> 3) + (y >> 3)) % 2 === 0 ? 45 : 190;
      const v = Math.round(base * 0.4 + 235 * 0.6);
      return [v, v, Math.min(255, v + 4)];
    });
    const clearOut = photoDehaze(hazy, { patchRadius: 5, omega: 0.7, smoothRadius: 12 });
    expect(clearOut.noOpReason).toBeUndefined();
    const spread = (img: RgbaImage) => {
      let lo = 255, hi = 0;
      for (let i = 0; i < img.data.length; i += 4) {
        const y = luma(Array.from(img.data.subarray(i, i + 4)));
        if (y < lo) lo = y;
        if (y > hi) hi = y;
      }
      return hi - lo;
    };
    expect(spread(clearOut)).toBeGreaterThan(spread(hazy) * 1.4);

    // Light warm haze (25%) also clears noticeably at starting strength (0.5).
    const warmHazy = picture(120, 90, (x, y) => {
      const base = ((x >> 3) + (y >> 3)) % 2 === 0 ? 40 : 185;
      return [Math.round(base * 0.72 + 242 * 0.28), Math.round(base * 0.72 + 226 * 0.28), Math.round(base * 0.72 + 204 * 0.28)];
    });
    expect(spread(photoDehaze(warmHazy, { patchRadius: 5, omega: 0.5, smoothRadius: 12 }))).toBeGreaterThan(spread(warmHazy) * 1.15);

    const added = photoDehaze(darkRoom, { patchRadius: 5, omega: -0.4, smoothRadius: 12 });
    expect(added.noOpReason).toBeUndefined();
    expect(luma(pixel(added, 30, 50))).toBeGreaterThan(luma(pixel(darkRoom, 30, 50)) + 15);
    expect(luma(pixel(added, 30, 50))).toBeLessThan(180);
  });

  it('gives a busy part more and smaller facets than a plain one, and leaves no pixel out', () => {
    const source = picture(600, 400, (x, y) => (x < 300 ? [180, 170, 160] : [128 + 100 * Math.sin(x / 7) * Math.cos(y / 9), 120, 90 + (y % 60)]));
    const out = KERNELS.lowPolyDetail(source);
    const steps = (from: number, to: number): number => {
      let count = 0;
      for (let y = 5; y < 400; y += 10) for (let x = from + 1; x < to; x += 1) if (pixel(out, x, y).join() !== pixel(out, x - 1, y).join()) count += 1;
      return count;
    };
    expect(steps(310, 590)).toBeGreaterThan(400);
    // On a plain wall every facet has the wall's own color, up to the frame.
    for (const [x, y] of [[0, 0], [0, 399], [150, 200], [40, 399]] as const) expect(pixel(out, x, y)).toEqual([180, 170, 160, 255]);
  });

  it('lays dots as dense as the photo is dark, and none on white', () => {
    const inked = (tone: number): number => {
      const { data } = KERNELS.stippleDots(picture(800, 200, () => [tone, tone, tone]));
      let sum = 0;
      for (let i = 0; i < data.length; i += 4) sum += 255 - data[i]!;
      return sum / (data.length / 4) / 255;
    };
    expect(inked(255)).toBe(0);
    expect(inked(200)).toBeGreaterThan(0.05);
    expect(inked(120)).toBeGreaterThan(inked(200) * 1.7);
    expect(inked(10)).toBeGreaterThan(0.75);
  });
});
