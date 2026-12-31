import { encode } from 'jpeg-js';
import { describe, expect, it } from 'vitest';

import { qualityOf } from './fileWeight';
import { carryOn } from './carry';
import { carriedOver, fit, shapeOf } from './fit';
import { maskOf } from './maskOf';
import { blankPicture, fill, type Box, type Picture } from './pictures';

const RED: Box = { left: 210, top: 90, right: 290, bottom: 220 };
/** Ground that falls from light to dark, with grain, and red things on it. */
function photoOf(width: number, height: number, things: readonly Box[]): Picture {
  const photo = fill(width, height, '#c8c4be');
  let seed = 7;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const at = (y * width + x) * 4, isThing = things.some((one) => x >= one.left && x < one.right && y >= one.top && y < one.bottom);
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    const grain = (seed >> 12) % 9 - 4 - y * 0.05;
    for (let c = 0; c < 3; c += 1) photo.data[at + c] = (isThing ? [190, 40, 40][c]! : photo.data[at + c]!) + grain;
  }
  return photo;
}
const isRed = ({ data }: Picture, p: number): boolean => data[p * 4]! - data[p * 4 + 1]! > 90;
const redIn = (photo: Picture): number => { let sum = 0; for (let p = 0; p < photo.width * photo.height; p += 1) sum += Number(isRed(photo, p)); return sum; };
const grainOf = ({ data, width }: Picture, { bottom, left, right, top }: Box): { mean: number; rough: number } => { let sum = 0, squares = 0, count = 0; for (let y = top; y < bottom; y += 1) for (let x = left; x < right; x += 1) { const one = data[(y * width + x) * 4 + 1]!; sum += one; squares += one * one; count += 1; } return { mean: sum / count, rough: Math.sqrt(squares / count - (sum / count) ** 2) }; };

describe('fit', () => {
  const photo = photoOf(480, 320, [RED]), red = redIn(photo);
  it.each(['4:5', 'square', '9:16', '16:9'])('keeps the thing whole in %s, in the pixels it had', (shape) => {
    const made = fit(photo, shape);
    expect(made.width / made.height).toBeCloseTo(shapeOf(shape).ratio, 1);
    expect(redIn(made)).toBe(red);
    expect(made.wrong).toEqual([]);
  });
  it('goes on with the light and the grain of the ground', () => {
    const made = fit(photoOf(320, 320, [{ left: 110, top: 95, right: 210, bottom: 225 }]), '1:3'), top = Math.round(-made.came.top), old = grainOf(made, { left: 4, right: made.width - 4, top: top + 2, bottom: top + 22 }), fresh = grainOf(made, { left: 4, right: made.width - 4, top: top - 22, bottom: top - 2 });
    expect(top).toBeGreaterThan(40);
    expect(Math.abs(fresh.mean - old.mean)).toBeLessThan(2.5);
    expect(fresh.rough / old.rough).toBeGreaterThan(0.75);
    expect(fresh.rough / old.rough).toBeLessThan(1.3);
  });
  it('makes nothing up beside a thing that the photo cuts off', () => {
    const cutOff = photoOf(400, 400, [{ left: 150, top: 160, right: 250, bottom: 400 }]), made = fit(cutOff, '4:5');
    expect(made.came.top + made.height).toBeLessThanOrEqual(400.5);
    expect(redIn(made)).toBe(redIn(cutOff));
  });
  it('holds what it was told to keep, and maps its place', () => {
    const two = photoOf(600, 300, [{ left: 40, top: 100, right: 120, bottom: 200 }, { left: 460, top: 100, right: 540, bottom: 200 }]), keep = [450, 90, 550, 210], made = fit(two, [240, 300], { keep }), { box } = carriedOver(maskOf(two, keep), made, two);
    expect([made.width, made.height]).toEqual([240, 300]);
    expect(box.left).toBeGreaterThan(0);
    expect(box.right).toBeLessThan(made.width);
    expect(isRed(made, Math.round((box.top + box.bottom) / 2) * made.width + Math.round((box.left + box.right) / 2))).toBe(true);
  });
  it('is no larger than it is sharp, and says so', () => {
    const made = fit(photoOf(200, 200, [{ left: 30, top: 30, right: 170, bottom: 170 }]), [2000, 2000]);
    expect(made.width).toBeLessThan(700);
    expect(made.wrong.join(' ')).toContain('2000 by 2000');
  });
  it('is no heavier than asked', () => {
    const made = fit(photo, [600, 600], { weight: 60 });
    expect(encode({ width: made.width, height: made.height, data: made.data }, qualityOf(made)).data.length).toBeLessThan(60_000);
  });
  it('says what it takes', () => {
    expect(() => fit(photo, 'tall')).toThrow("a size is a shape like '4:5'");
    expect(() => fit(photo, '4:5', { size: 3 } as never)).toThrow('not size');
  });
});

it('carries a sky with streaks of cloud on without laying their streaks as stripes', () => {
  // Streaks along the edge, each some 24 pixels wide, over a ground with fine grain.
  const sky = photoOf(480, 400, []), rowOf = ({ data, width }: Picture, y: number): number => { let sum = 0; for (let x = 0; x < width; x += 1) sum += data[(y * width + x) * 4 + 1]!; return sum / width; };
  for (let y = 0; y < 400; y += 1) for (let x = 0; x < 480; x += 1) for (let c = 0; c < 3; c += 1) sky.data[(y * 480 + x) * 4 + c]! += 7 * Math.max(0, Math.sin(y / 8)) ** 2 * (y < 200 ? 1 : 0);
  const made = blankPicture(480, 800);
  made.data.set(sky.data, 400 * 480 * 4);
  carryOn(made, sky, 'top', { more: 400, bare: 200 }, { left: 0, top: 400 });
  let most = 0;
  for (let y = 60; y < 340; y += 1) most = Math.max(most, Math.abs(rowOf(made, y) - (rowOf(made, y - 24) + rowOf(made, y + 24)) / 2));
  expect(most).toBeLessThan(1.5);
});
