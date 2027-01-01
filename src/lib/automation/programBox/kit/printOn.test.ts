import { describe, expect, it } from 'vitest';

import { freeLogo } from './logoGround';
import { fill, type Picture } from './pictures';
import { printOn, type PrintOptions } from './printOn';
import type { Corner } from './straight';

const painted = (width: number, height: number, color: (x: number, y: number) => readonly number[]): Picture => {
  const out = fill(width, height, '#ffffff');
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) out.data.set(color(x, y), (y * width + x) * 4);
  return out;
};
const at = ({ data, width }: Picture, x: number, y: number): number[] => [...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)];
const GROUND = [235, 235, 235, 255], BOX = [170, 130, 95, 255], RED = [200, 30, 40, 255], isRed = ([r, g]: number[]): boolean => r! - g! > 90;
/** A red square in a wide margin of white. */
const logo = painted(200, 200, (x, y) => (x < 40 || y < 40 || x >= 160 || y >= 160 ? [255, 255, 255, 255] : RED));
const run = (photo: Picture, corners: readonly Corner[], how: PrintOptions, mark = logo): { made: Picture; said: string[] } => { const said: string[] = []; return { made: printOn(photo, mark, corners, how, (words) => { said.push(words); }), said }; };

describe('printOn', () => {
  it('lays a logo on a face in perspective, without its white ground, and changes nothing else', () => {
    // The right side is farther away.
    const inFace = (x: number, y: number): boolean => { const t = (x - 60) / 280; return t >= 0 && t <= 1 && y >= 40 + 40 * t && y <= 280 - 40 * t; };
    const photo = painted(400, 320, (x, y) => (inFace(x, y) ? BOX : GROUND)), before = photo.data.slice();
    const { made, said } = run(photo, [[63, 37], [337, 82], [343, 238], [57, 283]], { on: 'flat', width: 0.5 });
    expect(said).toEqual([]);
    expect(photo.data).toEqual(before);
    const tall = (x: number): number => Array.from({ length: 320 }, (_, y) => at(made, x, y)).filter(isRed).length, columns = Array.from({ length: 400 }, (_, x) => x).filter((x) => tall(x) > 20);
    expect(tall(columns[3]!)).toBeGreaterThan(tall(columns.at(-4)!) + 8);
    for (let y = 0; y < 320; y += 1) for (let x = 0; x < 400; x += 1) if (!inFace(x, y)) expect(at(made, x, y)).toEqual(GROUND);
    expect(at(made, columns[0]! - 8, 160)).toEqual(BOX);
  });

  it('bows a logo with the front of a round body', () => {
    const photo = painted(400, 400, (x, y) => { const s = (x - 200) / 100; return Math.abs(s) < 1 && y > 80 + 30 * Math.sqrt(1 - s * s) && y < 300 + 30 * Math.sqrt(1 - s * s) ? BOX : GROUND; });
    const { made } = run(photo, [[100, 80], [200, 113], [300, 80], [300, 300], [200, 327], [100, 300]], { on: 'round', width: 0.7 });
    const top = (x: number): number => Array.from({ length: 400 }, (_, y) => y).find((y) => isRed(at(made, x, y)))!;
    expect(top(200) - top(140)).toBeGreaterThan(3);
    expect(top(200) - top(140)).toBeLessThan(10);
    expect(Math.abs(top(140) - top(259))).toBeLessThanOrEqual(1);
  });

  it('does not lay a logo across a box and its lid', () => {
    const photo = painted(400, 320, (x, y) => (x < 60 || x >= 340 || y < 40 || y >= 280 ? GROUND : y < 150 ? BOX : [140, 104, 74, 255]));
    expect(() => run(photo, [[60, 40], [340, 40], [340, 280], [60, 280]], { on: 'flat' })).toThrow('runs across the logo');
    expect(run(photo, [[60, 150], [340, 150], [340, 280], [60, 280]], { on: 'flat', width: 0.3 }).said).toEqual([]);
  });

  it('lays a print without a word on its size as a medium one, as its guide promises', () => {
    const photo = fill(400, 300, '#aaaaaa'), corners: Corner[] = [[50, 30], [350, 30], [350, 270], [50, 270]], tall = painted(100, 200, () => RED);
    expect(run(photo, corners, { on: 'cloth' }, tall).made.data).toEqual(run(photo, corners, { on: 'cloth', size: 'medium' }, tall).made.data);
  });

  it('lets a shadow fall over the logo', () => {
    const photo = painted(300, 300, (x) => { const light = 180 - 90 * Math.min(1, Math.max(0, (x - 110) / 80)); return [light, light, light, 255]; }), { made } = run(photo, [[20, 20], [280, 20], [280, 280], [20, 280]], { on: 'cloth', width: 0.6 });
    expect(at(made, 110, 150)[0]! - at(made, 190, 150)[0]!).toBeGreaterThan(60);
  });

  it('says when a face is not there, and when something lies in the place', () => {
    const plain = fill(300, 300, '#808080'), corners: Corner[] = [[20, 20], [280, 20], [280, 280], [20, 280]];
    expect(() => run(plain, corners, { on: 'flat' })).toThrow('are not where you say');
    const { made } = run(plain, corners, { on: 'flat', width: 0.5, anyway: true });
    expect([isRed(at(made, Math.round((corners[0]![0] + corners[2]![0]) / 2), Math.round((corners[0]![1] + corners[2]![1]) / 2))), isRed(at(made, corners[0]![0] + 2, corners[0]![1] + 2))]).toEqual([true, false]);
    expect(run(fill(300, 300, '#c81e28'), corners, { on: 'cloth', anyway: true }).said).toEqual([]);
    expect(() => run(painted(300, 300, (x) => (x < 140 ? [128, 128, 128, 255] : [40, 80, 200, 255])), corners, { on: 'cloth', width: 0.5 })).toThrow('something else');
  });

  it('prints a logo of nearly the color of the thing in a form that is seen, says so once, and leaves one that is seen as it is', () => {
    const corners: Corner[] = [[20, 20], [280, 20], [280, 280], [20, 280]], lightOf = (one: number[]): number => (one[0]! + one[1]! + one[2]!) / 3, navy = fill(300, 300, '#1c2433'), dark = painted(200, 200, (x, y) => (x < 40 || y < 40 || x >= 160 || y >= 160 || (x > 90 && x < 110) ? [255, 255, 255, 255] : [30, 38, 44, 255]));
    const one = run(navy, corners, { on: 'cloth', width: 0.5 }, dark);
    expect(one.said).toEqual([expect.stringMatching(/nearly the color.*printed in a light color\./u)]);
    expect([lightOf(at(one.made, 110, 150)) > 170, at(one.made, 5, 5)]).toEqual([true, [28, 36, 51, 255]]);
    // On a pale thing a pale one gets dark.
    expect(lightOf(at(run(fill(300, 300, '#f4f4f2'), corners, { on: 'cloth', width: 0.5 }, painted(200, 200, (x, y) => (x < 40 || y < 40 || x >= 160 || y >= 160 || (x > 90 && x < 110) ? [0, 0, 0, 0] : [236, 236, 232, 255]))).made, 110, 150))).toBeLessThan(90);
    // A label would be an empty patch in one color: it keeps its own and gets an edge.
    const label = run(navy, corners, { on: 'cloth', width: 0.5, ground: 'stays' }, painted(200, 120, (x, y) => (x > 60 && x < 140 && y > 50 && y < 70 ? [44, 52, 66, 255] : [26, 32, 44, 255]))), row = Array.from({ length: 300 }, (_, x) => lightOf(at(label.made, x, 150)));
    expect(label.said).toEqual([expect.stringContaining('with a thin light edge round it')]);
    expect([Math.max(...row) > 150, row[150]! < 70, row[5]! < 45]).toEqual([true, true, true]);
    expect(run(fill(300, 300, '#c8c8c0'), corners, { on: 'cloth', width: 0.5 }, dark).said).toEqual([]);
  });

  it('never paints over what is drawn inside a logo: the letters on a badge stay letters, in gold and dark on dark', () => {
    const corners: Corner[] = [[20, 20], [280, 20], [280, 280], [20, 280]], lightOf = (one: number[]): number => (one[0]! + one[1]! + one[2]!) / 3, ink = [26, 32, 44, 255], isBar = (x: number): boolean => x > 80 && x < 120 && Math.floor(x / 10) % 2 === 0;
    for (const letters of [[214, 170, 60, 255], [70, 78, 96, 255]]) {
      const badge = painted(200, 200, (x, y) => (Math.hypot(x - 100, y - 100) > 90 ? [0, 0, 0, 0] : isBar(x) && Math.abs(y - 100) < 9 ? letters : ink)), { made, said } = run(fill(300, 300, '#1c2433'), corners, { on: 'cloth', width: 0.6 }, badge), row = Array.from({ length: 60 }, (_, n) => lightOf(at(made, 120 + n, 150)));
      expect(said).toContainEqual(expect.stringContaining('edge round it'));
      expect([Math.max(...row) - Math.min(...row) > 25, lightOf(at(made, 150, 105)) < 80]).toEqual([true, true]);
    }
  });

  it('counts a word of size, and keeps a print on cloth on one side of a seam', () => {
    // A seam runs down the cloth at 260; the corners were read off across it.
    const cloth = painted(640, 480, (x, y) => (x < 60 || y < 60 || x > 580 || y > 420 ? GROUND : x > 257 && x < 263 ? [60, 60, 66, 255] : [150, 160, 175, 255])), corners: Corner[] = [[230, 120], [530, 120], [530, 360], [230, 360]];
    const spread = (size: 'small' | 'medium' | 'large'): readonly [number, number] => { const { made } = run(cloth, corners, { on: 'cloth', size }), red = Array.from({ length: 640 }, (_, x) => x).filter((x) => Array.from({ length: 480 }, (_, y) => at(made, x, y)).some(isRed)); return [red[0]!, red.at(-1)!]; };
    const small = spread('small'), medium = spread('medium'), large = spread('large');
    for (const [left, right] of [small, medium, large]) { expect(left).toBeGreaterThan(263); expect(right).toBeLessThan(580); }
    expect(medium[1] - medium[0]).toBeGreaterThan((small[1] - small[0]) * 1.4);
    expect(large[1] - large[0]).toBeGreaterThan((medium[1] - medium[0]) * 1.1);
  });
});

describe('freeLogo', () => {
  it('keeps white lettering in a solid sign and opens the hole of a ring', () => {
    const sign = painted(100, 100, (x, y) => (x < 10 || y < 10 || x >= 90 || y >= 90 || (x > 40 && x < 60 && y > 45 && y < 55) ? [255, 255, 255, 255] : RED));
    const ring = painted(100, 100, (x, y) => { const far = Math.hypot(x - 50, y - 50); return far < 40 && far > 30 ? RED : [255, 255, 255, 255]; });
    expect(at(freeLogo(sign), 50, 50)).toEqual([255, 255, 255, 255]);
    expect(at(freeLogo(sign), 2, 2)[3]).toBe(0);
    expect(at(freeLogo(ring), 50, 50)[3]).toBe(0);
    expect(at(freeLogo(ring, 'stays'), 50, 50)[3]).toBe(255);
    // Fat letters that stand on one line are letters, and no signs; a sign beside lower words stays one.
    const fat = (x: number, y: number): boolean => Math.hypot((x - 25) / 25, (y - 50) / 30) < 1 && Math.hypot((x - 25) / 10, (y - 50) / 14) >= 1;
    const word = painted(200, 100, (x, y) => (fat(x - 20, y) || fat(x - 75, y) || fat(x - 130, y) ? RED : [255, 255, 255, 255])), beside = painted(200, 100, (x, y) => (fat(x - 20, y) || (x > 90 && x < 190 && y > 55 && y < 80 && x % 12 < 6) ? RED : [255, 255, 255, 255]));
    expect([45, 100, 155].map((x) => at(freeLogo(word), x, 50)[3])).toEqual([0, 0, 0]);
    expect(at(freeLogo(beside), 45, 50)[3]).toBe(255);
    // Made smaller as a layer, it has a soft rim.
    const small = painted(100, 100, (x, y) => (Math.max(Math.abs(x - 49.5), Math.abs(y - 49.5)) > 49 ? [255, 255, 255, 90] : at(sign, x, y)));
    expect(at(freeLogo(small), 3, 3)[3]).toBe(0);
    const wide = painted(160, 160, (x, y) => (x < 30 || y < 30 || x >= 130 || y >= 130 ? [0, 0, 0, 0] : at(small, x - 30, y - 30)));
    expect(at(freeLogo(wide), 3, 3)[3]).toBe(0);
    expect(freeLogo(wide).data.some((one, n) => n % 4 === 3 && one > 0)).toBe(true);
    // A label keeps its paper: of a color, or white inside a frame.
    expect(at(freeLogo(painted(100, 100, (x) => (x > 40 && x < 60 ? RED : [243, 234, 215, 255]))), 2, 2)[3]).toBe(255);
    expect(at(freeLogo(painted(100, 100, (x, y) => (Math.max(Math.abs(x - 50), Math.abs(y - 50)) === 47 ? RED : [255, 255, 255, 255]))), 50, 50)[3]).toBe(255);
  });
});

it('prints at the edge of a cut-out in the same light, whatever color lies under what is clear', () => {
  const whole = fill(100, 100, '#1414e6'), corners: Corner[] = [[60, 40], [340, 40], [340, 280], [60, 280]];
  const [dark, bright] = [0, 255].map((under) => {
    const photo = painted(400, 320, (x, y) => (x < 60 || x >= 340 || y < 40 || y >= 280 ? [under, under, under, 0] : BOX)), { made } = run(photo, corners, { on: 'flat', width: 1, ground: 'stays' }, whole);
    expect(at(made, 5, 5)).toEqual([under, under, under, 0]);
    return Array.from({ length: 280 * 240 }, (_, n) => at(made, 60 + n % 280, 40 + Math.floor(n / 280)).join());
  });
  expect(dark!.filter((one, n) => one !== bright![n]).length).toBe(0);
});
