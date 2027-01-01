import { expect, it } from 'vitest';

import { like } from './like';
import { change, cut, fill, type Picture } from './pictures';

/** An even ground that gets darker to the right, with grain; a red box with a soft shadow at its right side. */
function photoOf([r, g, b]: readonly [number, number, number], { isBusy = false } = {}): Picture {
  let seed = 11;
  const next = (): number => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
  return change(fill(400, 300, '#ffffff'), (_r, _g, _b, _a, x, y) => {
    if (x >= 150 && x < 230 && y >= 90 && y < 210) return [170, 40, 36, 255];
    const light = (1 - x / 4000) * (isBusy ? 0.55 + 0.45 * Math.sin(x / 13) * Math.cos(y / 17) : 1) * (x >= 230 && y >= 90 && y < 210 ? 1 - 0.35 * Math.max(0, 1 - (x - 230) / 60) : 1), grain = next() * 4;
    return [r * light + grain, g * light + grain, b * light + grain, 255];
  });
}
const at = ({ data, width }: Picture, x: number, y: number): number[] => { const sum = [0, 0, 0]; for (let v = -3; v <= 3; v += 1) for (let u = -3; u <= 3; u += 1) for (let c = 0; c < 3; c += 1) sum[c]! += data[((y + v) * width + x + u) * 4 + c]! / 49; return sum; };
const GRAY = [205, 206, 208] as const, CREAM = [232, 220, 200] as const, boxOf = (photo: Picture): Picture => cut(photo, { left: 150, top: 90, right: 230, bottom: 210 });

it('the ground becomes that of the other photo and keeps its shadow; the thing keeps its color', () => {
  const photo = photoOf(GRAY), made = like(photo, boxOf(photo), photoOf(CREAM)), ground = at(made, 60, 150), [r, g, b] = at(made, 190, 150) as [number, number, number];
  CREAM.forEach((one, c) => { expect(Math.abs(ground[c]! - one * 0.985)).toBeLessThan(4); });
  expect(at(made, 236, 150)[0]!).toBeLessThan(at(made, 340, 150)[0]! * 0.85);
  expect(made.took).toContain('ground');
  expect([r > 150, g < 60, b < 60]).toEqual([true, true, true]);
});

it('one photo in two lights gets all of the other light, however strong, and a thing that stayed as it was on a new ground does not', () => {
  const photo = photoOf(GRAY), tinted = (by: readonly number[]): Picture => change(photo, (r, g, b) => [r * by[0]!, g * by[1]!, b * by[2]!, 255]);
  for (const by of [[0.9, 0.75, 0.4], [1, 0.85, 0.3], [0.5, 0.7, 1]]) {
    const made = like(tinted(by), photo);
    expect([made.isSamePhoto, made.misfits]).toEqual([true, []]);
    // Near black a filter on the values of the file and a lamp are two things, so the red box may stay a little off.
    for (const [x, y, near] of [[60, 150, 6], [190, 150, 25]] as const) at(made, x, y).forEach((one, c) => { expect(Math.abs(one - at(photo, x, y)[c]!)).toBeLessThan(near); });
  }
  const yellow = photoOf([186, 155, 83]);
  expect(like(yellow, photo).isSamePhoto).toBe(false);
});

it('a ground of another color is not taken for another lamp, and what does not fit is said', () => {
  const photo = photoOf(GRAY), green = photoOf([190, 225, 200]), whole = like(photo, green);
  expect(whole.took).not.toContain('color');
  expect(whole.misfits.join(' ')).toMatch(/different colors.*with the thing named/u);
  const busy = like(photo, boxOf(photo), photoOf(CREAM, { isBusy: true }));
  expect([busy.took.includes('ground'), busy.near < 0.6, /not even/u.test(busy.misfits.join(' '))]).toEqual([false, true, true]);
  expect(() => like(photo, photoOf(CREAM), { ground: true })).toThrow(/needs the thing/u);
});

it('takes off a yellow lamp on boards, where the other photo is the same scene, and says it cannot where other boards lead', () => {
  const warm = [0.6, 0.51, 0.36], bytes = (one: number): number => Math.round(255 * (one <= 0.0031308 ? one * 12.92 : 1.055 * one ** (1 / 2.4) - 0.055));
  const scene = (turn: number, lamp: readonly number[], own = lamp, wide = 60): Parameters<typeof like>[1] & { left: number; top: number; width: number; height: number; data: Uint8ClampedArray<ArrayBuffer> } => {
    const data = new Uint8ClampedArray(240 * 160 * 4);
    for (let y = 0; y < 160; y += 1) for (let x = 0; x < 240; x += 1) {
      const isThing = x > 90 && x < 90 + wide && y > 50 && y < 120, board = Math.floor((y + turn * 9) / 20), light = 0.16 + 0.14 * Math.abs(Math.sin(board * 12.9 + turn)) + 0.05 * Math.sin(x / 9 + board * 2), color = isThing ? [0.5, 0.06, 0.05] : [light * 1.5, light, light * 0.6];
      data.set([...color.map((one, c) => bytes(one * (isThing ? own : lamp)[c]!)), 255], (y * 240 + x) * 4);
    }
    return { left: 0, top: 0, width: 240, height: 160, data };
  };
  const good = scene(0, [1, 1, 1]), made = like(scene(0, warm), good);
  expect([made.isSamePhoto, made.misfits]).toEqual([true, []]);
  expect(made.data.every((one, at) => Math.abs(one - good.data[at]!) <= 6)).toBe(true);
  // The one that leads has lost its last rows.
  const cropped = like(scene(0, warm), { ...good, height: 156, data: good.data.slice(0, 156 * 240 * 4) });
  expect([cropped.isSamePhoto, cropped.misfits]).toEqual([true, []]);
  // The boards are dyed and the thing before them is not: that was no lamp.
  const kept = like(scene(0, [1, 1, 1], [1, 1, 1], 36), scene(0, [0.55, 0.9, 0.5], [1, 1, 1], 36));
  expect([kept.isSamePhoto, kept.misfits.length]).toEqual([false, 1]);
  const other = like(scene(0, warm), scene(1, [1, 1, 1]));
  expect([other.isSamePhoto, other.misfits.length]).toEqual([false, 1]);
});
