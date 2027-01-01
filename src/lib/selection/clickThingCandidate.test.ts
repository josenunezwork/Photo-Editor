import { describe, expect, it } from 'vitest';

import { enhanceClickThing, type ClickCandidate } from './clickThingCandidate';
import { thingUnderClick } from './thingUnderClick';

function makePhoto(width: number, height: number, fill: (x: number, y: number) => readonly [number, number, number]) {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0, p = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1, p += 4) {
      const [r, g, b] = fill(x, y);
      data[p] = Math.max(0, Math.min(255, Math.round(r)));
      data[p + 1] = Math.max(0, Math.min(255, Math.round(g)));
      data[p + 2] = Math.max(0, Math.min(255, Math.round(b)));
      data[p + 3] = 255;
    }
  }
  return { width, height, data };
}

function cover(seed: Uint8Array, w: number, h: number, x0: number, y0: number, x1: number, y1: number): number {
  let on = 0, total = 0;
  for (let y = Math.floor(y0 * h); y <= Math.floor(y1 * h); y += 1) {
    for (let x = Math.floor(x0 * w); x <= Math.floor(x1 * w); x += 1) {
      total += 1;
      if (seed[y * w + x]! >= 128) on += 1;
    }
  }
  return on / Math.max(1, total);
}

describe('enhanceClickThing', () => {
  it('rescues a closed cup whose clicked interior matches the table color', () => {
    const w = 160, h = 120;
    const photo = makePhoto(w, h, (x, y) => {
      const d = Math.hypot(x - 110, y - 48);
      if (d <= 22 && d >= 14) return [242, 242, 240];
      if (d < 14) return [184, 134, 88];
      return [184, 134, 88];
    });
    const found = enhanceClickThing(photo, 110 / w, 48 / h, null);
    expect(found).not.toBeNull();
    expect(cover(found!.seed, found!.width, found!.height, 94 / w, 34 / h, 126 / w, 62 / h)).toBeGreaterThan(0.85);
    expect(cover(found!.seed, found!.width, found!.height, 10 / w, 10 / h, 50 / w, 90 / h)).toBeLessThan(0.05);
  });

  it('protects non-ground interior wax from false hole opening and attaches a thin handle', () => {
    const w = 160, h = 120;
    const photo = makePhoto(w, h, (x, y) => {
      const bg: readonly [number, number, number] = [235, 115, 145];
      const inBowl = Math.hypot((x - 112) / 16, (y - 60) / 13) <= 1;
      const inHandle = x >= 44 && x <= 97 && y >= 57 && y <= 63;
      if (inBowl || inHandle) return [215, 220, 225];
      return bg;
    });
    const seed = new Uint8Array(w * h);
    const holes = new Uint8Array(w * h);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        if (Math.hypot((x - 112) / 16, (y - 60) / 13) <= 1) seed[y * w + x] = 255;
        if (Math.hypot((x - 112) / 5, (y - 60) / 5) <= 1) { seed[y * w + x] = 0; holes[y * w + x] = 1; }
      }
    }
    const base: ClickCandidate = { width: w, height: h, onEdge: 0.95, seed, larger: null, holes };
    const found = enhanceClickThing(photo, 120 / w, 60 / h, base);
    expect(found).not.toBeNull();
    expect(found!.holes).toBeNull();
    expect(cover(found!.seed, found!.width, found!.height, 109 / w, 58 / h, 115 / w, 62 / h)).toBeGreaterThan(0.9);
    expect(cover(found!.seed, found!.width, found!.height, 52 / w, 59 / h, 90 / w, 61 / h)).toBeGreaterThan(0.8);
  });

  it('invalidates the shared cache after an interior edit on a power-of-two photo without touching column x = 0', () => {
    const w = 256, h = 256;
    const data = new Uint8Array(w * h * 4);
    for (let i = 0; i < data.length; i += 4) {
      data[i] = 235; data[i + 1] = 235; data[i + 2] = 235; data[i + 3] = 255;
    }
    const photo = { width: w, height: h, data };
    expect(thingUnderClick(photo, 0.5, 0.5)).toBeNull();
    expect(enhanceClickThing(photo, 0.5, 0.5, null)).toBeNull();

    // Paint an interior 100x100 red square leaving x = 0 untouched (stride-64/256 hashes only sampled x = 0).
    for (let y = 78; y < 178; y += 1) {
      for (let x = 78; x < 178; x += 1) {
        const p = (y * w + x) * 4;
        data[p] = 210; data[p + 1] = 35; data[p + 2] = 35;
      }
    }
    const raw = thingUnderClick(photo, 0.5, 0.5);
    expect(raw).not.toBeNull();
    const enhanced = enhanceClickThing(photo, 0.5, 0.5, raw);
    expect(enhanced).not.toBeNull();
    expect(cover(enhanced!.seed, enhanced!.width, enhanced!.height, 0.35, 0.35, 0.65, 0.65)).toBeGreaterThan(0.9);
  });

  it('preserves a sound smaller clicked cup on a colored tablecloth and offers cup+saucer as larger', () => {
    const w = 160, h = 120;
    const photo = makePhoto(w, h, (x, y) => {
      const shade = 0.85 + 0.3 * (x / w);
      const bg: readonly [number, number, number] = [30 * shade, 150 * shade, 140 * shade]; // teal tablecloth
      const dCup = Math.hypot(x - 80, y - 60);
      const dSaucer = Math.hypot((x - 80) / 42, (y - 60) / 34);
      if (dCup <= 16) return [185, 85, 35]; // terracotta cup
      if (dSaucer <= 1) return [225, 215, 200]; // cream saucer
      return bg;
    });
    const base = thingUnderClick(photo, 80 / w, 60 / h);
    expect(base).not.toBeNull();
    const baseArea = base!.seed.reduce((sum, v) => sum + Number(v >= 128), 0);
    const enhanced = enhanceClickThing(photo, 80 / w, 60 / h, base);
    expect(enhanced).not.toBeNull();
    const enhArea = enhanced!.seed.reduce((sum, v) => sum + Number(v >= 128), 0);
    // Click 1 stays on the cup instead of swallowing the saucer.
    expect(enhArea).toBeLessThan(baseArea * 1.3);
    expect(enhanced!.larger).not.toBeNull();
    const largerArea = enhanced!.larger!.reduce((sum, v) => sum + Number(v >= 128), 0);
    expect(largerArea).toBeGreaterThan(enhArea * 2);
  });

  it('leaves a thing alone that the photo cuts off at two sides', () => {
    const w = 160, h = 120;
    const photo = makePhoto(w, h, (x, y) => (x < 70 && y > 50 ? [150, 60, 40] : [225, 224, 220]));
    const seed = Uint8Array.from({ length: w * h }, (_, i) => (i % w < 70 && i >= 51 * w ? 255 : 0));
    const base: ClickCandidate = { width: w, height: h, onEdge: 0.95, seed, larger: null, holes: null };
    expect(enhanceClickThing(photo, 30 / w, 90 / h, base)?.seed).toEqual(seed);
  });

  it('finds nothing on bare, uneven ground', () => {
    const w = 160, h = 120;
    const photo = makePhoto(w, h, (x, y) => {
      const v = 170 + 14 * Math.sin(x * 0.21 + Math.sin(y * 0.13) * 2) + 10 * Math.sin(y * 0.31 + x * 0.07);
      return [v, v * 0.92, v * 0.8];
    });
    for (const [x, y] of [[0.5, 0.5], [0.3, 0.7], [0.75, 0.35]] as const) expect(enhanceClickThing(photo, x, y, null)).toBeNull();
  });
});
