import { describe, expect, it } from 'vitest';
import { PROMPT_OBJECT_MASK_SIZE } from './promptObjectModel';
import { keepMarkJoined, maskBounds, mergeRefineTiles, refineTiles, REFINE_MAX_TILES, resizeBinaryMask, snapMaskEdge } from './sam2EdgeRefine';

const M = PROMPT_OBJECT_MASK_SIZE;
type Inside = (x: number, y: number) => boolean;
const draw = (w: number, h: number, inside: Inside) => Uint8Array.from({ length: w * h }, (_, i) => (inside(i % w, Math.floor(i / w)) ? 255 : 0));
/** A tile answer that sees exactly `inside`, given in frame pixels. */
const answer = (rect: { x: number; y: number; width: number; height: number }, inside: Inside) => ({
  rect,
  plane: Float32Array.from({ length: M * M }, (_, i) => (inside(rect.x + (((i % M) + 0.5) * rect.width) / M, rect.y + ((Math.floor(i / M) + 0.5) * rect.height) / M) ? 8 : -8)),
});
const W = 256, H = 256, whole = { x: 0, y: 0, width: W, height: H };
const at = (mask: Uint8Array, x: number, y: number, w = W) => mask[y * w + x]!;

describe('a mark’s outline read again up close', () => {
  it('moves the edge to where a tile sees it, inside the band', () => {
    const shape = draw(W, H, x => x < 100);
    const merged = mergeRefineTiles(shape, W, H, [answer(whole, x => x < 106)], 10);
    expect([at(merged, 104, 128), at(merged, 108, 128)]).toEqual([255, 0]);
    expect(mergeRefineTiles(shape, W, H, [], 10)).toEqual(shape);
  });

  it('refuses a leak that runs past the band, and keeps the real correction elsewhere', () => {
    const shape = draw(W, H, x => x < 100);
    // The tile sees the edge at 104, and a piece of floor running far to the right at the bottom.
    const merged = mergeRefineTiles(shape, W, H, [answer(whole, (x, y) => x < 104 || y > 200)], 10);
    expect(at(merged, 102, 60)).toBe(255);
    for (const x of [102, 108, 130, 250]) expect(at(merged, x, 230)).toBe(0);
  });

  it('restores a stem that the closer look cut, even when an added cord joins the two parts', () => {
    const lamp: Inside = (x, y) => (y < 100 && x > 60 && x < 200) || (y >= 100 && y < 130 && x > 115 && x < 145) || (y >= 130 && x > 60 && x < 200);
    const mark = draw(W, H, lamp);
    const cut = draw(W, H, (x, y) => (lamp(x, y) && !(y >= 105 && y < 122)) || (x > 205 && x < 210) || (x >= 195 && x < 210 && (y === 90 || y === 140)));
    expect(at(cut, 130, 112)).toBe(0);
    keepMarkJoined(cut, mark, W, H, 10);
    expect(at(cut, 130, 112)).toBe(255);
    expect(at(cut, 207, 112)).toBe(255);
    // Two parts from the start stay two parts.
    const two = draw(W, H, (x, y) => lamp(x, y) && !(y >= 105 && y < 122)), same = two.slice();
    keepMarkJoined(two, two.slice(), W, H, 10);
    expect(two).toEqual(same);
  });

  it('settles a stepped edge on the photo’s own edge and leaves the rest of the mark alone', () => {
    const w = 1024, h = 300;
    const inside: Inside = (x, y) => ((x - 512) / 400) ** 2 + ((y - 150) / 120) ** 2 < 1;
    const rgba = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) rgba.fill(inside(i % w, Math.floor(i / w)) ? 200 : 60, i * 4, i * 4 + 4);
    // Four-pixel stairs, as an enlarged answer has.
    const stepped = draw(w, h, (x, y) => inside(Math.floor(x / 4) * 4, Math.floor(y / 4) * 4));
    const wrong = (mask: Uint8Array) => mask.reduce((n, v, i) => n + (v >= 128 === inside(i % w, Math.floor(i / w)) ? 0 : 1), 0);
    const settled = snapMaskEdge(stepped, rgba, w, h);
    expect(wrong(stepped)).toBeGreaterThan(1000);
    expect(wrong(settled)).toBeLessThan(wrong(stepped) / 4);
    expect([at(settled, 512, 150, w), at(settled, 5, 5, w)]).toEqual([255, 0]);
  });

  it('covers the whole edge with a bounded number of tiles, each asked about a point on the object', () => {
    const w = 3000, h = 2000;
    const mask = draw(w, h, (x, y) => ((x - 1500) / 1400) ** 2 + ((y - 1000) / 900) ** 2 < 1);
    const tiles = refineTiles(mask, w, h);
    expect(tiles.length).toBeGreaterThan(3);
    expect(tiles.length).toBeLessThanOrEqual(REFINE_MAX_TILES);
    for (const { point, rect } of tiles) {
      expect(at(mask, Math.floor(point.x), Math.floor(point.y), w)).toBe(255);
      expect(point.x).toBeGreaterThanOrEqual(rect.x);
      expect(rect.x + rect.width).toBeLessThanOrEqual(w);
    }
    for (let a = 0; a < 360; a += 3) {
      const x = 1500 + 1399 * Math.cos((a * Math.PI) / 180), y = 1000 + 899 * Math.sin((a * Math.PI) / 180);
      expect(tiles.some(({ rect }) => x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height)).toBe(true);
    }
    expect(refineTiles(new Uint8Array(100), 10, 10)).toEqual([]);
  });

  it('enlarges a mask in place and finds its box', () => {
    const big = resizeBinaryMask(draw(8, 8, (x, y) => x >= 2 && x < 6 && y >= 3 && y < 5), 8, 8, 80, 80);
    expect(maskBounds(big, 80, 80)).toEqual({ x: 20, y: 30, width: 40, height: 20 });
  });

  it('opens an enclosed background gap inside dark hair/leaves and protects a hard object with a pale trim', () => {
    const w = 160, h = 160;
    // 1) Ring of dark hair/foliage enclosing a clear background pocket that the coarse finder filled in.
    const hairRgba = new Uint8Array(w * h * 4);
    const coarseRing = draw(w, h, (x, y) => Math.hypot(x - 80, y - 80) < 42);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const d = Math.hypot(x - 80, y - 80);
        const onHair = d >= 14 && d <= 36;
        const p = (y * w + x) * 4;
        hairRgba[p] = onHair ? 42 : 194;
        hairRgba[p + 1] = onHair ? 28 : 128;
        hairRgba[p + 2] = onHair ? 22 : 96;
        hairRgba[p + 3] = 255;
      }
    }
    const hairOut = snapMaskEdge(coarseRing, hairRgba, w, h);
    expect(at(hairOut, 80, 80, w)).toBeLessThan(30); // enclosed terracotta pocket opened
    expect(at(hairOut, 80, 105, w)).toBeGreaterThan(220); // hair ring kept solid
    expect(at(hairOut, 80, 120, w)).toBeLessThan(30); // loose outer terracotta halo cleared

    // 2) Dark disc with its own 6-px pale trim against a slightly lighter pale wall: trim must stay solid.
    const trimRgba = new Uint8Array(w * h * 4);
    const coarseTrim = draw(w, h, (x, y) => Math.hypot(x - 80, y - 80) < 40.5);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const r = Math.hypot(x - 80, y - 80);
        const p = (y * w + x) * 4;
        const rgb = r > 40 ? [234, 230, 224] : r > 34 ? [226, 222, 214] : [45, 48, 56];
        trimRgba[p] = rgb[0]!; trimRgba[p + 1] = rgb[1]!; trimRgba[p + 2] = rgb[2]!; trimRgba[p + 3] = 255;
      }
    }
    const trimOut = snapMaskEdge(coarseTrim, trimRgba, w, h);
    expect(at(trimOut, 117, 80, w)).toBeGreaterThan(220); // 6-px pale trim preserved
    expect(at(trimOut, 124, 80, w)).toBe(0); // exterior wall stays 0
  });
});
