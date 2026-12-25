import { describe, expect, it } from 'vitest';

import { mulberry32 } from '@/lib/patchMatch';

import { fillContentAware } from './contentAwareFill';
import { FILL_HOLE, fillTexture, type TextureFillImage } from './textureFill';

type Color = readonly [number, number, number];

function picture(width: number, height: number, grain: number, at: (x: number, y: number) => Color): TextureFillImage {
  const random = mulberry32(3), data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const n = (random() - 0.5) * grain, [r, g, b] = at(x, y);
    data.set([r + n, g + n, b + n, 255], (y * width + x) * 4);
  }
  return { width, height, data };
}

function hole(width: number, height: number, x0: number, y0: number, x1: number, y1: number): Uint8Array {
  const state = new Uint8Array(width * height);
  for (let y = y0; y < y1; y += 1) state.fill(FILL_HOLE, y * width + x0, y * width + x1);
  return state;
}

describe('Content-Aware Fill', () => {
  it('carries a skirting board straight on behind a basket, and leaves the cable beside it whole', () => {
    const W = 460, H = 380, [x0, y0, x1, y1] = [140, 70, 320, 290] as const;
    const board = (x: number): number => 130 + 0.1 * x, floor = (x: number): number => 172 + 0.12 * x;
    const room = (x: number, y: number): Color => {
      if (y < board(x)) return [150 + 0.08 * x, 165 + 0.08 * x, 185 + 0.08 * x];
      if (y < floor(x)) return [205, 206, 210];
      // A white cable cuts the lower left corner of the selection.
      if (Math.abs(y - 262 - 0.35 * (x - 120)) < 3) return [245, 245, 245];
      const grain = 10 * Math.sin(y * 0.9 + 2 * Math.sin(x * 0.02));
      return [150 + grain, 112 + grain, 78 + grain];
    };
    const basket = (x: number, y: number): boolean => ((x - 235) / 80) ** 2 + ((y - 175) / 95) ** 2 < 1;
    const image = picture(W, H, 6, (x, y) => (basket(x, y) ? [70, 48, 30] : room(x, y)));
    const out = fillContentAware(image, hole(W, H, x0, y0, x1, y1))!;
    const red = (x: number, y: number): number => [-2, -1, 0, 1, 2].reduce((sum, i) => sum + out[(y * W + x + i) * 4]!, 0) / 5;
    let bent = 0;
    for (let x = x0 + 4; x < x1 - 4; x += 4) for (const [line, above] of [[board(x), 150 + 0.08 * x], [floor(x), 205]] as const) {
      const below = line === board(x) ? 205 : 150;
      let y = Math.round(line) - 12;
      while (y < line + 12 && Math.abs(red(x, y) - above) < Math.abs(red(x, y) - below)) y += 1;
      bent = Math.max(bent, Math.abs(y - line));
    }
    expect(bent).toBeLessThan(2.5);
    let worst = 0;
    for (let y = y0; y + 6 <= y1; y += 6) for (let x = x0; x + 6 <= x1; x += 6) {
      let off = 0;
      for (let j = y; j < y + 6; j += 1) for (let i = x; i < x + 6; i += 1) off += out[(j * W + i) * 4 + 2]! - room(i, j)[2];
      worst = Math.max(worst, Math.abs(off) / 36);
    }
    expect(worst).toBeLessThan(25);
  });

  it('leaves a brick wall to its pattern', () => {
    const image = picture(260, 260, 8, (x, y) => {
      const row = Math.floor(y / 20), u = x + (row % 2) * 23;
      return y % 20 < 3 || u % 46 < 3 ? [190, 184, 172] : [150 + 9 * ((row * 7 + Math.floor(u / 46) * 5) % 5), 82, 62];
    });
    const state = hole(260, 260, 80, 85, 180, 185);
    const plain = fillTexture(image, state)!;
    expect(fillContentAware(image, state)!.every((value, n) => value === plain[n])).toBe(true);
  });
});
