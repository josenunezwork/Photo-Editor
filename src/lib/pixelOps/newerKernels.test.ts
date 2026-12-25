import { describe, expect, it } from 'vitest';

import { evenLighting } from './evenLighting';
import { lowPolyDetail } from './lowPolyDetail';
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
