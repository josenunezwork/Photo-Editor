import { expect, it } from 'vitest';
import type { Layer as PsdLayer } from 'ag-psd';

import { rasterizeVectorShape } from './vectorShape';

const corner = (x: number, y: number) => ({ linked: false, points: [x, y, x, y, x, y] });
const rectPath = (x0: number, y0: number, x1: number, y1: number, operation: 'combine' | 'subtract' | 'intersect' | 'exclude' = 'combine') => ({
  open: false,
  fillRule: 'non-zero' as const,
  operation,
  knots: [corner(x0, y0), corner(x1, y0), corner(x1, y1), corner(x0, y1)],
});

it('rasterizes a solid-color rectangle vector shape with sharp edges and exact color', () => {
  const shape: PsdLayer = {
    name: 'Rect',
    vectorFill: { type: 'color', color: { r: 67, g: 74, b: 84 } },
    vectorMask: { paths: [rectPath(10, 20, 50, 40)] },
  };
  const made = rasterizeVectorShape(shape);
  expect(made).not.toBeNull();
  const { data, height, left, top, width } = made!;
  expect([left, top, width, height]).toEqual([10, 20, 40, 20]);
  const pixel = (x: number, y: number) => [...data.slice(((y - top) * width + (x - left)) * 4, ((y - top) * width + (x - left)) * 4 + 4)];
  expect(pixel(10, 20)).toEqual([67, 74, 84, 255]);
  expect(pixel(49, 39)).toEqual([67, 74, 84, 255]);
});

it('supports cubic Bezier curves (rounded corners) and subtract operations', () => {
  const k = 0.55228475 * 10;
  // Circle of radius 10 centered at (20, 20), with an inner square hole subtracted.
  const circle = {
    open: false,
    fillRule: 'non-zero' as const,
    operation: 'combine' as const,
    knots: [
      { linked: true, points: [20 - k, 10, 20, 10, 20 + k, 10] },
      { linked: true, points: [30, 20 - k, 30, 20, 30, 20 + k] },
      { linked: true, points: [20 + k, 30, 20, 30, 20 - k, 30] },
      { linked: true, points: [10, 20 + k, 10, 20, 10, 20 - k] },
    ],
  };
  const shape: PsdLayer = {
    name: 'Ring',
    vectorFill: { type: 'color', color: { r: 220, g: 50, b: 40 } },
    vectorMask: { paths: [circle, rectPath(16, 16, 24, 24, 'subtract')] },
  };
  const made = rasterizeVectorShape(shape);
  expect(made).not.toBeNull();
  const alphaAt = (x: number, y: number) => made!.data[((y - made!.top) * made!.width + (x - made!.left)) * 4 + 3]!;
  // Outside the circle corners: clear.
  expect(alphaAt(10, 10)).toBe(0);
  // Inside the ring: solid.
  expect(alphaAt(20, 12)).toBe(255);
  // Inside the subtracted hole: clear.
  expect(alphaAt(20, 20)).toBe(0);
});

it('returns null for non-solid fills, disabled masks, or stroked vector shapes', () => {
  expect(rasterizeVectorShape({ name: 'Plain' })).toBeNull();
  expect(rasterizeVectorShape({
    name: 'Disabled',
    vectorFill: { type: 'color', color: { r: 0, g: 0, b: 0 } },
    vectorMask: { disable: true, paths: [rectPath(0, 0, 10, 10)] },
  })).toBeNull();
  expect(rasterizeVectorShape({
    name: 'Stroked',
    vectorFill: { type: 'color', color: { r: 0, g: 0, b: 0 } },
    vectorStroke: { strokeEnabled: true },
    vectorMask: { paths: [rectPath(0, 0, 10, 10)] },
  })).toBeNull();
});
