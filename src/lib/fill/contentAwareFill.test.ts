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

  it('lifts a translucent stain while keeping the underlying weave, and leaves an opaque dark object to texture fill', () => {
    const W = 220, H = 220, cx = 110, cy = 110, r = 28;
    const clean = picture(W, H, 4, (x, y) => {
      const stripe = 16 * Math.sin(x * 0.55) + 12 * Math.cos(y * 0.45);
      return [175 + stripe, 165 + stripe, 148 + stripe];
    });
    const state = new Uint8Array(W * H);
    const stained = { width: W, height: H, data: clean.data.slice() };
    const opaque = { width: W, height: H, data: clean.data.slice() };
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
      const d = Math.hypot(x - cx, y - cy) / r;
      if (d <= 1.2) state[y * W + x] = FILL_HOLE;
      if (d < 1) {
        const o = (y * W + x) * 4;
        const a = (d <= 0.65 ? 1 : (1 - d) / 0.35) * 0.65;
        stained.data[o] = Math.round(clean.data[o]! * (1 - a * 0.35));
        stained.data[o + 1] = Math.round(clean.data[o + 1]! * (1 - a * 0.55));
        stained.data[o + 2] = Math.round(clean.data[o + 2]! * (1 - a * 0.72));
        // Flat dark opaque disc that wipes out the weave underneath.
        opaque.data[o] = 28; opaque.data[o + 1] = 26; opaque.data[o + 2] = 24;
      }
    }
    const destained = fillContentAware(stained, state)!;
    const filledOpaque = fillContentAware(opaque, state)!;
    let stainErr = 0, opaqueLuma = 0, n = 0;
    for (let y = cy - 18; y <= cy + 18; y += 1) for (let x = cx - 18; x <= cx + 18; x += 1) {
      const o = (y * W + x) * 4;
      stainErr += (Math.abs(destained[o]! - clean.data[o]!) + Math.abs(destained[o + 1]! - clean.data[o + 1]!) + Math.abs(destained[o + 2]! - clean.data[o + 2]!)) / 3;
      opaqueLuma += (filledOpaque[o]! + filledOpaque[o + 1]! + filledOpaque[o + 2]!) / 3;
      n += 1;
    }
    expect(stainErr / n).toBeLessThan(6);
    // Opaque disc must not stay dark (must have been replaced by surround texture ~163).
    expect(opaqueLuma / n).toBeGreaterThan(135);
  });

  it('never leaves transparent hole pixels with dark hidden RGB unfilled as a stain', () => {
    const W = 200, H = 200, cx = 100, cy = 100, r = 24;
    const img = picture(W, H, 4, () => [180, 175, 165]);
    const state = new Uint8Array(W * H);
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
      if (Math.hypot(x - cx, y - cy) <= r) {
        state[y * W + x] = FILL_HOLE;
        const o = (y * W + x) * 4;
        // Transparent hole carrying dark hidden RGB that would fool an alpha-blind stain check.
        img.data[o] = 75; img.data[o + 1] = 45; img.data[o + 2] = 35; img.data[o + 3] = 0;
      }
    }
    const out = fillContentAware(img, state)!;
    const center = (cy * W + cx) * 4;
    // Texture fill must replace the dark hidden RGB with the bright surround (~175).
    expect((out[center]! + out[center + 1]! + out[center + 2]!) / 3).toBeGreaterThan(145);
  });

  it('erases a thin dark bar crossing the hole when skipBars is set for whole-stroke healing', () => {
    const W = 220, H = 220, cx = 110, cy = 110, r = 36;
    const img = picture(W, H, 4, (x) => (Math.abs(x - cx) <= 4 ? [18, 18, 20] : [182, 180, 174]));
    const state = new Uint8Array(W * H);
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
      if (Math.hypot(x - cx, y - cy) <= r) state[y * W + x] = FILL_HOLE;
    }
    const healed = fillContentAware(img, state, { skipBars: true })!;
    const center = (cy * W + cx) * 4;
    // Pole must be cleared to wall tone (~180), not rebuilt across the hole.
    expect((healed[center]! + healed[center + 1]! + healed[center + 2]!) / 3).toBeGreaterThan(150);
  });
});
