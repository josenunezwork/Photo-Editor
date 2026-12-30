import { describe, expect, it } from 'vitest';
import { outlineAtFullSize } from './outlineAtFullSize';

const SIDE = 480, GRID = 96;
type Inside = (x: number, y: number) => boolean;
const disc: Inside = (x, y) => Math.hypot(x - 240, y - 240) < 130;
const cable: Inside = (x, y) => Math.abs(x - 240) < 6 && y > 60 && y < 420;

function photoOf(inside: Inside, ground: number, thing: readonly [number, number, number]) {
  const rgba = new Uint8Array(SIDE * SIDE * 4);
  for (let y = 0; y < SIDE; y++) for (let x = 0; x < SIDE; x++) rgba.set(inside(x + 0.5, y + 0.5) ? [...thing, 255] : [ground, ground, ground, 255], (y * SIDE + x) * 4);
  return { width: SIDE, height: SIDE, rgba };
}
/** The outline as a finder's small grid gives it: in steps, and a little to one side. */
function steppedOutline(inside: Inside, aside = 1) {
  const cell = SIDE / GRID;
  return Uint8Array.from({ length: SIDE * SIDE }, (_, i) => inside((Math.floor(i % SIDE / cell) + 0.5) * cell + aside, (Math.floor(i / SIDE / cell) + 0.5) * cell) ? 255 : 0);
}
const wrong = (mask: Uint8Array, inside: Inside) => mask.reduce((sum, v, i) => sum + (v >= 128 !== inside(i % SIDE + 0.5, Math.floor(i / SIDE) + 0.5) ? 1 : 0), 0);

describe('outlineAtFullSize', () => {
  it('lays a stepped outline on the edge of the photo', () => {
    const stepped = steppedOutline(disc), drawn = outlineAtFullSize(photoOf(disc, 150, [60, 90, 160]), stepped, GRID)!;
    expect(wrong(stepped, disc)).toBeGreaterThan(900);
    expect(wrong(drawn, disc)).toBeLessThan(wrong(stepped, disc) / 4);
  });

  it('keeps the width of a thin part', () => {
    const mask = Uint8Array.from({ length: SIDE * SIDE }, (_, i) => cable(i % SIDE + 0.5, Math.floor(i / SIDE) + 0.5) ? 255 : 0);
    const drawn = outlineAtFullSize(photoOf(cable, 150, [240, 240, 235]), mask, GRID)!;
    for (let y = 100; y < 380; y += 20) expect(drawn.subarray(y * SIDE, (y + 1) * SIDE).reduce((sum, v) => sum + v, 0) / 255).toBeGreaterThan(10);
  });

  it('keeps the corners of a product that the photo cuts off', () => {
    const post: Inside = (x, y) => Math.abs(x - 240) < 80 && y > 200;
    const mask = Uint8Array.from({ length: SIDE * SIDE }, (_, i) => post(i % SIDE + 0.5, Math.floor(i / SIDE) + 0.5) ? 255 : 0);
    const drawn = outlineAtFullSize(photoOf(post, 150, [60, 90, 160]), mask, GRID)!, last = drawn.subarray((SIDE - 1) * SIDE);
    expect(last.reduce((sum, v) => sum + v, 0) / 255).toBeGreaterThan(157);
  });

  it('draws the hard side and keeps the soft side of one thing', () => {
    // Out of focus on the right: the edge fades over 40 pixels, in the photo and in the cut-out.
    const cover = (x: number, y: number) => y < 120 || y > 360 || x < 120 ? 0 : Math.max(0, Math.min(1, (360 - x) / 40 + 0.5));
    const photo = photoOf(() => false, 150, [0, 0, 0]), stepped = new Uint8Array(SIDE * SIDE);
    for (let y = 0; y < SIDE; y++) for (let x = 0; x < SIDE; x++) {
      const i = y * SIDE + x, part = cover(x + 0.5, y + 0.5);
      photo.rgba.set([60, 90, 160].map(v => 150 + (v - 150) * part), i * 4);
      stepped[i] = Math.round(255 * cover((Math.floor((x + 2) / 5) + 0.5) * 5, y + 0.5));
    }
    const drawn = outlineAtFullSize(photo, stepped, GRID)!, off = (mask: Uint8Array, from: number, to: number) => {
      let sum = 0;
      for (let y = 170; y < 310; y++) for (let x = from; x < to; x++) sum += Math.abs(mask[y * SIDE + x]! / 255 - cover(x + 0.5, y + 0.5));
      return sum / 140;
    };
    expect(off(drawn, 100, 140)).toBeLessThan(off(stepped, 100, 140) / 2);
    expect(off(drawn, 320, 400)).toBeCloseTo(off(stepped, 320, 400), 1);
  });

  it('leaves a cut-out with its own transparency as it is', () => {
    const photo = photoOf(disc, 0, [60, 90, 160]);
    for (let i = 0; i < SIDE * SIDE; i++) if (!disc(i % SIDE + 0.5, Math.floor(i / SIDE) + 0.5)) photo.rgba[i * 4 + 3] = 0;
    expect(outlineAtFullSize(photo, steppedOutline(disc), GRID)).toBeNull();
  });

  it('leaves a photo on white as it is, and an outline far from any edge near where it was', () => {
    expect(outlineAtFullSize(photoOf(disc, 255, [60, 90, 160]), steppedOutline(disc), GRID)).toBeNull();
    const plain = outlineAtFullSize(photoOf(() => false, 150, [0, 0, 0]), steppedOutline(disc, 0), GRID)!;
    expect(wrong(plain, disc)).toBeLessThanOrEqual(wrong(steppedOutline(disc, 0), disc));
  });
});

it('keeps a thin dark border of a pale thing, and takes no specks of a rough ground along', () => {
  const w = 1000, h = 700, r = 220, far = (x: number, y: number): number => Math.hypot(x + 0.5 - w / 2, y + 0.5 - h / 2) - r;
  const radius = (border: number, rough: number): number => {
    const rgba = new Uint8Array(w * h * 4), mask = new Uint8Array(w * h);
    for (let p = 0; p < mask.length; p += 1) {
      const x = p % w, y = (p - x) / w, d = far(x, y), speck = ((x * 7919 + y * 104_729) % 13) / 12 - 0.5, c = d < -border ? [245, 245, 242] : d < 0 ? [30, 40, 90] : [205, 205, 208].map((v) => v - 40 * rough + rough * 80 * speck);
      rgba.set([...c, 255], p * 4); mask[p] = Math.min(1, Math.max(0, 0.5 - d + (rough ? 3 : 0))) * 255;
    }
    return Math.sqrt(outlineAtFullSize({ width: w, height: h, rgba }, mask)!.reduce((sum, v) => sum + v / 255, 0) / Math.PI);
  };
  for (const border of [2, 3, 4]) expect(Math.abs(radius(border, 0) - r)).toBeLessThan(0.5);
  expect(Math.abs(radius(0, 1) - r)).toBeLessThan(1);
});
