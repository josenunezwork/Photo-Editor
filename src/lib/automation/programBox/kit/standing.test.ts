import { expect, it } from 'vitest';

import { makeCommands } from './commands';
import type { KitFolder } from './folder';
import { cut, turn, type Picture } from './pictures';
import { stand } from './setting';
import { leanOf, rememberKept, standingSign, standingSignsOf } from './standing';

const painted = (width: number, height: number, at: (x: number, y: number) => readonly number[] | null): Picture => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { const one = at(x, y); if (one) data.set([...one, 255], (y * width + x) * 4); }
  return { width, height, left: 0, top: 0, data };
};
/** A jar seen a little from above: its base is a flat arc. */
const jar = (): Picture => painted(300, 220, (x, y) => (y <= 190 + 25 * Math.sqrt(Math.max(0, 1 - ((x - 150) / 150) ** 2)) ? [30, 30, 40] : null));
const boot = (): Picture => painted(300, 220, (x, y) => (y < (x < 110 ? 215 : x < 170 ? 190 : 205) ? [90, 50, 30] : null));
/** A wall, and from `edge` on a table. */
const room = (edge: number, end = 600): Picture => painted(800, 600, (_, y) => (y < edge ? [205, 200, 190] : y < end ? [140, 95, 60] : [60, 45, 35]));

it('tells the lean of a smooth base, also with a piece hidden, and nothing of a base that has none', () => {
  expect(leanOf(jar())).toBe(0);
  expect(leanOf(cut(turn(jar(), -7)))).toBeCloseTo(-7, 0);
  expect(leanOf(cut(turn(jar(), 7)))).toBeCloseTo(7, 0);
  // A finger hid a piece of the base.
  const held = cut(turn(jar(), -8)), bitten = { ...held, data: held.data.slice() };
  for (let y = held.height - 90; y < held.height; y += 1) for (let x = 100; x < 122; x += 1) bitten.data[(y * held.width + x) * 4 + 3] = 0;
  expect(leanOf(bitten)).toBeLessThan(-6);
  expect(leanOf(boot())).toBe(0);
});

it('names a thing that hangs in front of the wall, and none that stands on the table, also near its front edge', () => {
  const laid = (foot: number): Picture => stand(jar(), { centerX: 400, foot });
  expect(standingSign('Jar', laid(410), room(420))).toContain('hangs in front of the wall');
  expect(standingSign('Jar', laid(500), room(420))).toBeNull();
  expect(standingSign('Jar', laid(500), room(420, 510))).toBeNull();
  expect(standingSign('Jar', laid(500), room(0))).toBeNull();
});

it('says so with the saved picture, for what `stand` set down only', () => {
  const lines: string[] = [], { names } = makeCommands({ names: [], open: null, results: [], letters: () => null, print: (line: string) => { lines.push(line); }, read: () => Promise.resolve(null), readLayer: () => Promise.reject(new Error('none')) } as unknown as KitFolder);
  const { newFile, savePicture } = names as unknown as { newFile(size: object): { add(picture: Picture, how: object): unknown; draw(): Picture }; savePicture(picture: Picture, name: string): void };
  const save = (thing: Picture, name: string): void => { const doc = newFile({ width: 800, height: 600 }); doc.add(room(420), { name: 'Ground' }); doc.add(thing, { name: 'Jar' }); savePicture(doc.draw(), name); };
  const held = stand(cut(turn(jar(), -7)), { centerX: 400, foot: 520 });
  save({ ...held }, 'laid.png'); save(stand(jar(), { centerX: 400, foot: 520 }), 'good.png');
  expect(lines).toEqual([]);
  save(held, 'held.png');
  expect(lines).toEqual([expect.stringMatching(/^Careful: in held\.png “Jar” leans: .*turn\(it, 7\)/u)]);
});

it('names a kept thing that leans only where new ground came below it', () => {
  const thing = { ...cut(turn(jar(), -7)), left: 250, top: 200, name: 'the jar' }, before = room(420), other = { ...before, data: before.data.slice() };
  expect(standingSignsOf(rememberKept(before, other, [thing]))).toEqual([]);
  const now = room(300);
  expect(standingSignsOf(rememberKept(room(600), now, [thing]))).toHaveLength(1);
});
