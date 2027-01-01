import { describe, expect, it } from 'vitest';

import { footShadow, shadow } from './castShadow';
import { fallsAs, lightSide } from './lightSide';
import type { Picture } from './pictures';

type Rgb = readonly [number, number, number];
const painted = (width: number, height: number, at: (x: number, y: number) => Rgb | null): Picture => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { const rgb = at(x, y); if (rgb) data.set([...rgb, 255], (y * width + x) * 4); }
  return { width, height, left: 0, top: 0, data };
};
const lit = ([r, g, b]: Rgb, by: number): Rgb => [r * by, g * by, b * by];
const CLAY: Rgb = [220, 150, 110], WIDE = 200, HIGH = 300, /** Right beside the foot the line ends where the thing touches the floor. */ NEAR = 25;
/** A round pot: lighter toward the side that the light comes from, by so much. */
const pot = (toRight: number): Picture => painted(WIDE, HIGH, (x) => lit(CLAY, 0.7 + (x / WIDE - 0.5) * toRight));
const alphaIn = (shade: Picture) => (x: number, y: number): number => (x >= shade.left && y >= shade.top && x < shade.left + shade.width && y < shade.top + shade.height ? shade.data[((y - shade.top) * shade.width + x - shade.left) * 4 + 3]! : 0);
/** All that is dark on the left and on the right of the thing. */
function beside(shade: Picture): readonly [number, number] {
  const sums: [number, number] = [0, 0], alpha = alphaIn(shade);
  for (let y = shade.top; y < shade.top + shade.height; y += 1) for (let x = shade.left; x < shade.left + shade.width; x += 1) if (x < 0 || x >= WIDE) sums[x < 0 ? 0 : 1] += alpha(x, y);
  return sums;
}

describe('from where the light comes', () => {
  it('is read off the two sides of a thing, and is unknown where they are lit alike', () => {
    expect(lightSide(pot(-0.6))).toBeLessThan(-0.5);
    expect(lightSide(pot(0.6))).toBeGreaterThan(0.5);
    expect(lightSide(pot(0))).toBe(0);
  });

  it('goes by the outside of a bowl, not by the inside that one looks into, which is lit from over there', () => {
    const bowl = painted(300, 200, (x, y) => {
      const u = (x - 150) / 150, isIn = u * u + ((y - 60) / 60) ** 2 < 1, isOut = y >= 60 && Math.abs(x - 150) < 150 * Math.sqrt(1 - ((y - 60) / 145) ** 2);
      return isIn ? lit(CLAY, 0.7 - u * 0.4) : isOut ? lit(CLAY, 0.6 + u * 0.4) : null;
    });
    expect(lightSide(bowl)).toBeGreaterThan(0.5);
  });

  it('is not told by a side of another stuff, however much lighter that is', () => {
    expect(lightSide(painted(WIDE, HIGH, (x) => (x < 100 ? [190, 50, 40] : [245, 244, 240])))).toBe(0);
    expect(lightSide(painted(WIDE, HIGH, (x) => (x < 100 ? [240, 240, 238] : [30, 30, 32])))).toBe(0);
  });

  it('is told by the shadow of the photo: to which side it lies, or how far below a thing in the air', () => {
    const spot = (from: number, to: number, y0: number, y1: number): Picture => { const all = painted(400, 400, () => [0, 0, 0]); for (let p = 0; p < 160_000; p += 1) all.data[p * 4 + 3] = p % 400 >= from && p % 400 < to && p >= y0 * 400 && p < y1 * 400 ? 60 : 0; return all; };
    const thing = painted(400, 400, (x, y) => (x >= 150 && x < 250 && y >= 100 && y < 300 ? CLAY : null));
    expect(fallsAs(spot(250, 340, 280, 305), thing)).toEqual({ toRight: expect.closeTo(0.8, 1), above: 0 });
    expect(fallsAs(spot(60, 150, 280, 305), thing)).toEqual({ toRight: expect.closeTo(-0.8, 1), above: 0 });
    expect(fallsAs(spot(140, 260, 340, 360), thing)).toEqual({ toRight: 0, above: expect.closeTo(49.5, 1) });
  });
});

describe('a shadow on the floor', () => {
  it('falls away from the light that is seen on the thing, unless it is told where to', () => {
    const [left, right] = beside(shadow(pot(-0.6))), [other, one] = beside(shadow(pot(0.6)));
    expect(right).toBeGreaterThan(left * 1.8);
    expect(other).toBeGreaterThan(one * 1.8);
    const even = beside(shadow(pot(0))), told = beside(shadow(pot(-0.6), { toRight: -0.8 }));
    expect(Math.abs(even[0] - even[1])).toBeLessThan(even[0] / 5);
    expect(told[0]).toBeGreaterThan(told[1] * 1.8);
  });

  it('is darkest at the foot and has no edge anywhere: not at its end, and no bar under the thing', () => {
    for (const shade of [shadow(pot(-0.6)), footShadow(pot(-0.6))]) {
      const alpha = alphaIn(shade), below = [0, 4, 10, 20, 35].map((far) => alpha(100, HIGH + far));
      expect(below).toEqual([...below].sort((a, b) => b - a));
      expect(below[0]).toBeGreaterThan(30);
      let steepest = 0;
      for (let y = shade.top; y < shade.top + shade.height; y += 1) for (let x = shade.left - 1; x < shade.left + shade.width; x += 1) if (x + 1 < -NEAR || x > WIDE + NEAR || y > HIGH + 6) steepest = Math.max(steepest, Math.abs(alpha(x + 1, y) - alpha(x, y)), Math.abs(alpha(x, y + 1) - alpha(x, y)));
      expect(steepest).toBeLessThan(9);
    }
  });

  it('is a pool and no streak where a thing is wider than its foot, and does not stand out before the front of a box', () => {
    const bowl = painted(300, 150, (x, y) => (y < 140 ? Math.abs(x - 150) < 150 * Math.sqrt(1 - (y / 165) ** 2) : Math.abs(x - 150) < 60) ? CLAY : null), box = painted(300, 150, () => CLAY);
    const [round, flat] = [bowl, box].map((one) => alphaIn(shadow(one, { toRight: 0.8 }))) as [ReturnType<typeof alphaIn>, ReturnType<typeof alphaIn>], beside = Array.from({ length: 200 }, (_, n) => round(320, 40 + n));
    expect(beside.filter((one) => one > Math.max(...beside) / 2).length).toBeGreaterThan(24);
    expect(flat(150, 158)).toBeLessThan(20);
  });

  /** Within so much of a line from one place to another. */
  const isOn = (x: number, y: number, [x0, y0, x1, y1]: readonly [number, number, number, number], thick: number): boolean => { const dx = x1 - x0, dy = y1 - y0, on = Math.min(1, Math.max(0, ((x - x0) * dx + (y - y0) * dy) / (dx * dx + dy * dy))); return Math.hypot(x - x0 - on * dx, y - y0 - on * dy) <= thick / 2; };
  const meanIn = (shade: Picture, x0: number, x1: number, y0: number, y1: number): number => { const alpha = alphaIn(shade); let sum = 0, count = 0; for (let y = Math.round(y0); y < y1; y += 1) for (let x = Math.round(x0); x < x1; x += 1) { sum += alpha(x, y); count += 1; } return sum / count; };

  it('begins at each of three leaning legs, the nearest of which ends lowest, in whatever size the stool comes', () => {
    for (const size of [0.4, 0.6, 0.87, 1, 1.13, 1.4]) {
      const stool = painted(Math.round(400 * size), Math.round(490 * size), (u, v) => { const x = (u + 0.5) / size, y = (v + 0.5) / size; return ((x - 200) / 180) ** 2 + ((y - 30) / 28) ** 2 < 1 || isOn(x, y, [80, 40, 20, 440], 18) || isOn(x, y, [320, 40, 380, 440], 18) || isOn(x, y, [200, 40, 200, 480], 18) ? CLAY : null; }), shade = shadow(stool, { toRight: 0 });
      for (const foot of [20, 380]) { const at = (from: number, to: number): number => meanIn(shade, (foot - 16) * size, (foot + 16) * size, from * size, to * size); expect(at(446, 454), `${size} ${foot}`).toBeGreaterThan(3 * at(466, 480)); }
    }
  });

  it('is thrown by what is there and not by a solid: thin inside a ring, and nothing stands out before a shoe on its heel and toe or a box on wheels', () => {
    const ring = shadow(painted(300, 300, (x, y) => (Math.abs(Math.hypot(x - 150, y - 150) - 135) < 13 ? CLAY : null)), { toRight: 0.8 }), inside = alphaIn(ring);
    expect(Math.max(...Array.from({ length: 70 }, (_, n) => inside(150, 200 + n)))).toBeLessThan(30);
    const shoe = painted(400, 260, (x, y) => ((x < 24 && y > 90) || (y < 90 && x < 120) || (x >= 60 && y > (x - 60) * 0.55 && y < 90 + Math.max(0, x - 90) * 1.1) || (x > 240 && y > 200) ? CLAY : null));
    expect(meanIn(shadow(shoe, { toRight: 0.8 }), 40, 380, 266, 280)).toBeLessThan(15);
    const box = painted(250, 275, (x, y) => (y < 225 || [35, 215].some((at) => Math.hypot(x - at, y - 250) < 25) ? CLAY : null));
    expect(meanIn(shadow(box, { toRight: 0.8 }), 70, 180, 281, 290)).toBeLessThan(20);
  });

  it('lies level with the place where a ring and each of two wheels touch the floor, and not higher up their round', () => {
    const isBand = (x: number, y: number, at: number): boolean => Math.abs(Math.hypot(x - at, y - 100) - 92) < 7;
    for (const [name, thing] of [['a ring', painted(200, 200, (x, y) => (isBand(x, y, 100) ? CLAY : null))], ['two wheels', painted(600, 200, (x, y) => (isBand(x, y, 100) || isBand(x, y, 500) || (Math.abs(y - 100) < 6 && x > 190 && x < 410) ? CLAY : null))]] as const) {
      const alpha = alphaIn(shadow(thing, { toRight: 0.8 })), rows = Array.from({ length: 140 }, (_, n) => alpha(thing.width - 45, 100 + n));
      expect(Math.abs(100 + rows.indexOf(Math.max(...rows)) - 199), name).toBeLessThan(10);
    }
  });

  it('has no ripples under the top of a table, which the points of the lamp would throw one by one', () => {
    const table = painted(640, 450, (x, y) => (y < 50 || [[10, 450], [610, 450], [120, 390], [500, 390]].some(([left, foot]) => x >= left! && x < left! + 28 && y < foot!) ? CLAY : null)), alpha = alphaIn(shadow(table, { toRight: 0.8 }));
    let ripples = 0;
    for (const x of [240, 300, 360, 420]) { const rows = Array.from({ length: 230 }, (_, n) => (alpha(x - 1, 300 + n) + alpha(x, 300 + n) + alpha(x + 1, 300 + n)) / 3); for (let y = 6; y < rows.length - 6; y += 1) if (rows[y]! > rows[y - 5]! + 0.7 && rows[y]! > rows[y + 5]! + 0.7 && rows[y] === Math.max(...rows.slice(y - 5, y + 6))) ripples += 1; }
    expect(ripples).toBeLessThan(3);
  });

  it('lets a book and a pen lie on the floor, and gives a box that is seen from its corner no more than the height of its sides', () => {
    const book = shadow(painted(540, 170, (x, y) => (y > (x < 370 ? 40 - x * 40 / 370 : (x - 370) * 80 / 170) && y < (x < 140 ? 68 + x * 102 / 140 : 170 - (x - 140) * 60 / 400) ? CLAY : null)), { toRight: 0.8 }), behind = alphaIn(book);
    for (let x = 20; x < 360; x += 10) for (let y = -60; y < 36 - x * 40 / 370; y += 2) expect(behind(x, y), `${x} ${y}`).toBeLessThan(4);
    expect(alphaIn(book)(300, 149)).toBeGreaterThan(20);
    const pen = shadow(painted(600, 166, (x, y) => (isOn(x, y, [8, 158, 592, 8], 16) ? CLAY : null)), { toRight: 0.8 });
    expect(meanIn(pen, 400, 590, 110, 160)).toBeLessThan(2);
    expect(Math.max(...Array.from({ length: 20 }, (_, n) => alphaIn(pen)(300, 84 + n)))).toBeGreaterThan(40);
    const box = shadow(painted(360, 730, (x, y) => (y > (x < 180 ? 30 - x / 6 : (x - 180) * 40 / 180) && y < (x < 170 ? 670 + x * 60 / 170 : 730 - (x - 170) * 55 / 190) ? CLAY : null)), { toRight: 0.8 });
    expect(meanIn(box, 365, 420, 640, 680)).toBeGreaterThan(30);
  });

  it('lies level and even below a thing in the air, whatever way its outline goes, for it has no foot there', () => {
    // A sole that comes down on the left, where its toe is round.
    const sole = painted(WIDE, HIGH, (x, y) => { const low = x < 70 ? 290 - (70 - x) ** 2 / 60 : 290 - (x - 70) * 0.9; return y < low && y > low - 90 ? CLAY : null; }), alpha = alphaIn(shadow(sole, { above: 70, toRight: 0 }));
    const at = (x: number): { readonly middle: number; readonly all: number } => { let sum = 0, all = 0; for (let y = 290; y < 450; y += 1) { sum += alpha(x, y) * y; all += alpha(x, y); } return { middle: sum / all, all }; }, toe = at(60), heel = at(140);
    expect(Math.abs(toe.middle - 360)).toBeLessThan(12);
    expect(Math.abs(toe.middle - heel.middle)).toBeLessThan(12);
    expect(heel.all).toBeGreaterThan(toe.all * 0.6);
  });

  it('lies apart below a thing in the air, and is softer there', () => {
    const above = alphaIn(shadow(pot(0), { above: 80 })), on = alphaIn(shadow(pot(0)));
    expect(above(100, HIGH + 60)).toBeGreaterThan(above(100, HIGH + 2));
    expect(on(100, HIGH)).toBeGreaterThan(above(100, HIGH + 60));
  });
});
