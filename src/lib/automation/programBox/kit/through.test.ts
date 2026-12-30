import { describe, expect, it } from 'vitest';

import { change, fill, type Picture } from './pictures';
import type { Corner } from './straight';
import { openForm, through, type Form } from './through';

/** A photo with grain and stripes, so that any pixel that went there and back would show. */
function photoOf(width: number, height: number): Picture {
  let seed = 7;
  const next = (): number => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  return change(fill(width, height, '#ffffff'), (_r, _g, _b, _a, x, y) => { const light = 150 + 40 * Math.sin(x / 9) + (y % 24 < 3 ? -60 : 0) + 24 * next(); return [light, light * 0.9, light * 0.7, 255]; });
}
const FLAT: Corner[] = [[60, 40], [330, 80], [320, 250], [70, 280]], ROUND: Corner[] = [[100, 60], [200, 90], [300, 60], [290, 250], [200, 278], [110, 250]];
const apart = (one: Picture, other: Picture, isIn: (x: number, y: number) => boolean): number => { let most = 0; for (let y = 0; y < one.height; y += 1) for (let x = 0; x < one.width; x += 1) if (isIn(x, y)) for (let c = 0; c < 4; c += 1) most = Math.max(most, Math.abs(one.data[(y * one.width + x) * 4 + c]! - other.data[(y * one.width + x) * 4 + c]!)); return most; };

describe('through', () => {
  it.each<[string, Form]>([['a flat face', { flat: FLAT }], ['a round body', { round: ROUND }]])('brings only the edit back from %s, and every other pixel stays to the byte', (_name, form) => {
    const photo = photoOf(400, 320), before = photo.data.slice(), { at, back, from, picture } = openForm(photo, form), [x, y] = at([200, 170]) as [number, number];
    const made = back(change(picture, (r, g, b, a, px, py) => (Math.abs(px - x) < 20 && Math.abs(py - y) < 20 ? [200, 20, 30, a] : [r, g, b, a]))), [bx, by] = from([x, y]) as [number, number];
    expect(photo.data).toEqual(before);
    expect(Math.hypot(bx - 200, by - 170)).toBeLessThan(2);
    const [r, g] = made.data.subarray((170 * 400 + 200) * 4);
    expect(r! - g!).toBeGreaterThan(150);
    expect(apart(photo, made, (px, py) => Math.abs(px - 200) > 34 || Math.abs(py - 170) > 34)).toBe(0);
  });

  it('leaves the fine detail of the photo in where only the light is changed', () => {
    const photo = photoOf(400, 320), { back, picture } = openForm(photo, { flat: FLAT }), made = back(change(picture, (r, g, b, a) => [r + 20, g + 20, b + 20, a]));
    let off = 0, count = 0;
    for (let y = 120; y < 220; y += 1) for (let x = 120; x < 280; x += 1) { off += Math.abs(made.data[(y * 400 + x) * 4]! - photo.data[(y * 400 + x) * 4]! - 20); count += 1; }
    expect(off / count).toBeLessThan(1);
  });

  it('gives ground made anew in the form the grain of the photo', () => {
    let seed = 3;
    const next = (): number => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }, grain = (): number => (next() + next() + next() - 1.5) * 6;
    const photo = change(fill(400, 320, '#ffffff'), (_r, _g, _b, _a, x, y) => { const by = x >= 160 && x < 240 && y >= 130 && y < 200 ? 60 : 180, n = grain(); return [by + n, by + n, by + n, 255]; }), { at, back, picture } = openForm(photo, { flat: FLAT });
    const [l, t] = at([150, 120]) as [number, number], [r, b] = at([250, 210]) as [number, number], made = back(change(picture, (one, g, c, a, x, y) => { const n = grain(); return x > l && x < r && y > t && y < b ? [180 + n, 180 + n, 180 + n, a] : [one, g, c, a]; }));
    const spread = (of: Picture, x0: number, y0: number): number => { let sum = 0, squares = 0; for (let y = y0; y < y0 + 50; y += 1) for (let x = x0; x < x0 + 50; x += 1) { const one = of.data[(y * 400 + x) * 4]!; sum += one; squares += one * one; } return Math.sqrt(squares / 2500 - (sum / 2500) ** 2); };
    expect(spread(made, 175, 140) / spread(photo, 5, 5)).toBeGreaterThan(0.85);
  });

  it('gives places in the form as places in the photo, and says what went wrong', async () => {
    const photo = photoOf(400, 320), form: Form = { flat: FLAT };
    const place = await through(photo, form, (_front, at) => at([200, 170])) as number[];
    expect(Math.hypot(place[0]! - 200, place[1]! - 170)).toBeLessThan(2);
    await expect(through(photo, form, (front) => front)).rejects.toThrow('nothing is different');
    await expect(through(photo, form, () => undefined)).rejects.toThrow('write return');
    await expect(through(photo, form, () => fill(10, 10, '#ffffff'))).rejects.toThrow('whole working picture');
    await expect(through(photo, { even: true } as unknown as Form, (front) => front)).rejects.toThrow('a form is');
  });
});
