import { describe, expect, it } from 'vitest';

import { mulberry32 } from '@/lib/patchMatch';

import { setBarsAside } from './bareBars';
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

  it('carries a floor line out of the photo where the photo ends at the hole, but not the side of a picture on the wall', () => {
    const W = 420, H = 340, floor = (x: number): number => 190 + 0.1 * x;
    const wall = (x: number): Color => [196 - 0.06 * x, 186 - 0.06 * x, 170 - 0.06 * x];
    const image = picture(W, H, 6, (x, y) => {
      if (x > 40 && x < 230 && y > 30 && y < 180) return x < 120 ? [150, 96, 60] : [70, 110, 128];
      if (y < floor(x)) return wall(x);
      const grain = 12 * Math.sin(y * 0.8 + 2 * Math.sin(x * 0.03));
      return [128 + grain, 84 + grain, 52 + grain];
    });
    /** How far the blue of a filled patch lies from what belongs there. */
    const off = (out: Uint8ClampedArray, x: number, y: number, blue: number): number => {
      let sum = 0;
      for (let j = y - 3; j <= y + 3; j += 1) for (let i = x - 3; i <= x + 3; i += 1) sum += out[(j * W + i) * 4 + 2]!;
      return Math.abs(sum / 49 - blue);
    };
    const right = fillContentAware(image, hole(W, H, 260, 130, W, 300))!;
    for (let x = 268; x < W - 4; x += 12) {
      expect(off(right, x, Math.round(floor(x)) - 9, wall(x)[2])).toBeLessThan(40);
      expect(off(right, x, Math.round(floor(x)) + 9, 52)).toBeLessThan(40);
    }
    const top = fillContentAware(image, hole(W, H, 20, 0, 150, 100))!;
    for (let x = 28; x < 146; x += 6) expect(off(top, x, 12, wall(x)[2])).toBeLessThan(40);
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

  it('takes a bare pole away under a healing ring, but not one with a crumb on it, nor a board between wall and floor', () => {
    const W = 220, H = 220, state = new Uint8Array(W * H);
    for (let i = 0; i < state.length; i += 1) if (Math.hypot(i % W - 110, Math.floor(i / W) - 110) < 40) state[i] = FILL_HOLE;
    /** How bright the middle of the ring is afterwards: the wall is 180, the pole 20. */
    const middle = (crumb: number, floor: number): number => {
      const image = picture(W, H, 5, (x, y) => (Math.hypot(x - 110, y - 110) < crumb ? [170, 40, 36] : Math.abs(x - 110) <= 5 ? [20, 20, 22] : x > 110 ? [floor, floor, floor] : [182, 180, 174]));
      const out = fillContentAware(image, setBarsAside(image, state))!;
      return [-3, 0, 3].reduce((sum, x) => sum + out[(110 * W + 110 + x) * 4 + 1]!, 0) / 3;
    };
    expect(middle(0, 180)).toBeGreaterThan(150);
    expect(middle(22, 180)).toBeLessThan(60);
    expect(middle(0, 100)).toBeLessThan(60);
  });
});
