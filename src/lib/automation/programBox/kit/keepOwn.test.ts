import { describe, expect, it } from 'vitest';

import { keepHues, keepOwn } from './keepOwn';
import type { Box, Picture } from './pictures';

const W = 320, H = 240, GREEN = [118, 124, 104], BEIGE = [182, 166, 148], COFFEE = [70, 42, 26], YELLOW = [222, 178, 60];
type Color = readonly number[];
/** One color in light that falls off to the right, with some weave in it. */
const photo = (colorAt: (x: number, y: number) => Color): Picture => {
  const data = new Uint8ClampedArray(W * H * 4).fill(255);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) data.set(colorAt(x, y).map((one) => one * (1.1 - (x / W) * 0.35) + ((x * 7 + y * 13) % 5) - 2), (y * W + x) * 4);
  return { width: W, height: H, data, left: 0, top: 0 };
};
const mask = (is: (x: number, y: number) => boolean): Uint8Array => Uint8Array.from({ length: W * H }, (_, p) => (is(p % W, Math.floor(p / W)) ? 255 : 0));
const inThing = (x: number, y: number): boolean => x >= 20 && x < 300 && y >= 20 && y < 220, box: Box = { left: 20, top: 20, right: 300, bottom: 220 };
const shareOf = (made: Uint8Array, is: (x: number, y: number) => boolean): number => { let all = 0, held = 0; for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) if (is(x, y)) { all += 1; held += made[y * W + x]! / 255; } return held / all; };

describe('what stays on a thing in a new color', () => {
  const inCup = (x: number, y: number): boolean => Math.hypot(x - 160, y - 120) < 50;
  it('ends where its own color ends, though it was drawn some pixels too wide', () => {
    const made = keepOwn(photo((x, y) => (inCup(x, y) ? COFFEE : YELLOW)), mask(inThing), mask((x, y) => Math.hypot(x - 160, y - 120) < 57), { left: 103, top: 63, right: 218, bottom: 178 });
    expect(shareOf(made, (x, y) => Math.hypot(x - 160, y - 120) < 47)).toBeGreaterThan(0.99);
    expect(shareOf(made, (x, y) => { const off = Math.hypot(x - 160, y - 120); return off > 53 && off < 57; })).toBeLessThan(0.05);
  });
  it('stays as it was named where the colors do not tell the two apart', () => {
    const named = mask(inCup);
    expect(keepOwn(photo(() => YELLOW), mask(inThing), named, { left: 110, top: 70, right: 211, bottom: 171 })).toEqual(named);
  });
  it('stays as it was named where only its light tells it apart: a cream wick on a cream candle', () => {
    const isWick = (x: number, y: number): boolean => Math.abs(x - 160) < 8 && y > 60 && y < 160, named = mask((x, y) => Math.abs(x - 160) < 10 && y > 58 && y < 162);
    expect(keepOwn(photo((x, y) => (isWick(x, y) ? [176, 167, 148] : [232, 224, 204])), mask(inThing), named, { left: 151, top: 59, right: 170, bottom: 162 })).toEqual(named);
  });
  it('ends at the edge where the wall mirrors in it, so that no color tells the two apart', () => {
    const inBowl = (x: number, y: number): boolean => ((x - 160) / 100) ** 2 + ((y - 120) / 40) ** 2 < 1, drawn = (x: number, y: number): boolean => ((x - 160) / 104) ** 2 + ((y - 120) / 44) ** 2 < 1;
    const made = keepOwn(photo((x, y) => (inBowl(x, y) ? [104, 98, 86] : [140, 132, 116])), mask(inThing), mask(drawn), { left: 56, top: 76, right: 265, bottom: 165 });
    expect(shareOf(made, (x, y) => ((x - 160) / 97) ** 2 + ((y - 120) / 37) ** 2 < 1)).toBeGreaterThan(0.99);
    expect(shareOf(made, (x, y) => drawn(x, y) && Math.abs(x - 160) < 60 && Math.abs(y - 120) > 41)).toBeLessThan(0.1);
  });
  it('is told by its hue alone, in light and in shade, though the color was named only roughly', () => {
    const inCloth = (x: number, y: number): boolean => x + y > 300 && x < 270, made = keepHues(photo((x, y) => (inCloth(x, y) ? BEIGE : GREEN)), mask(inThing), box, [[200, 183, 154]])!;
    expect(shareOf(made, (x, y) => inThing(x, y) && x + y > 306 && x < 264)).toBeGreaterThan(0.98);
    expect(shareOf(made, (x, y) => inThing(x, y) && (x + y < 294 || x > 276))).toBeLessThan(0.02);
  });
  it('tells nothing by a hue that is the thing\'s own', () => {
    expect(keepHues(photo(() => GREEN), mask(inThing), box, [[125, 131, 110]])).toBeNull();
    // White has no hue: a print in it is not told that way when it has to be sure.
    const printed = photo((x, y) => (y % 40 < 12 && x > 60 && x < 200 ? [250, 250, 248] : [42, 50, 69]));
    expect([keepHues(printed, mask(inThing), box, [[255, 255, 255]], true), keepHues(printed, mask(inThing), box, [[185, 125, 76]], true) === null]).toEqual([null, false]);
  });
});

it('keeps what has a border of its own, and no glow that fades out on the thing itself', () => {
  const W = 240, H = 200, data = new Uint8ClampedArray(W * H * 4).fill(255), thing = new Uint8Array(W * H).fill(255), isCloth = (x: number, y: number): boolean => x >= 150 && x < 210 && y >= 40 && y < 150;
  // Brown light lies on the green on the left and fades out to all sides; on the right lies brown cloth.
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) { const by = isCloth(x, y) ? 1 : 0.85 * Math.max(0, 1 - Math.hypot(x - 65, y - 100) / 60); data.set([90, 120, 80].map((one, c) => Math.round(one + ([150, 105, 65][c]! - one) * by)), (y * W + x) * 4); }
  const kept = keepHues({ width: W, height: H, data, left: 0, top: 0 }, thing, { left: 0, top: 0, right: W, bottom: H }, [[150, 105, 65]])!;
  expect(kept[95 * W + 180]).toBe(255);
  expect(kept[100 * W + 65]).toBe(0);
});

it('gives the thing back what only has the glow of the wood beside it, and keeps the wood', () => {
  const W = 240, H = 200, WOOD = 150, data = new Uint8ClampedArray(W * H * 4).fill(255), thing = new Uint8Array(W * H).fill(255);
  // Wood on the right; on the green cloth its warm glow, strongest at the border and gone after some pixels.
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) { const glow = x < WOOD ? 0.35 * Math.max(0, 1 - (WOOD - x) / 14) : 0; data.set(x >= WOOD ? [205, 172, 130] : [118, 124, 100].map((one, c) => Math.round(one + ([150, 112, 68][c]! - one) * glow)), (y * W + x) * 4); }
  const kept = keepHues({ width: W, height: H, data, left: 0, top: 0 }, thing, { left: 0, top: 0, right: W, bottom: H }, [[200, 170, 130]])!, row = (x: number): number => kept[100 * W + x]!;
  expect([row(140), row(145), row(147)]).toEqual([0, 0, 0]);
  expect([row(153), row(200)]).toEqual([255, 255]);
});
it('gives the thing its own arm back in the sun, pale as the wall that was named, and a throw the rim that the thing shines on', () => {
  const W = 300, H = 200, data = new Uint8ClampedArray(W * H * 4).fill(255), thing = new Uint8Array(W * H).fill(255), GREEN = [118, 124, 100], SUN = [214, 214, 204], THROW = [226, 214, 196];
  // On the left the green cloth runs out into the sun, over sixty pixels; on the right lies a throw with an edge, greenish along it.
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) { const sun = Math.max(0, Math.min(1, (70 - x) / 60)), shine = x >= 200 ? 0.5 * Math.max(0, 1 - (x - 200) / 12) : 0; data.set((x >= 200 ? THROW.map((one, c) => one + ([206, 210, 186][c]! - one) * shine) : GREEN.map((one, c) => one + (SUN[c]! - one) * sun)).map(Math.round), (y * W + x) * 4); }
  const kept = keepHues({ width: W, height: H, data, left: 0, top: 0 }, thing, { left: 0, top: 0, right: W, bottom: H }, [[226, 214, 196], [232, 228, 222]])!, row = (x: number): number => kept[100 * W + x]!;
  expect([row(5), row(40), row(120), row(190)]).toEqual([0, 0, 0, 0]);
  expect([row(204), row(210), row(280)]).toEqual([255, 255, 255]);
});
