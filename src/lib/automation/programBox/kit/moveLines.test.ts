import { expect, it } from 'vitest';

import { makeCommands } from './commands';
import type { KitFolder } from './folder';
import { moved } from './moved';
import { maskOf } from './maskOf';
import { change, fill, type Picture } from './pictures';

/** A red box on an even gray ground with a shadow at its right, and behind both a fine pattern in the upper part when `isBusy`. */
const photoOf = (isBusy = false): Picture => change(fill(480, 360, '#ffffff'), (_r, _g, _b, _a, x, y) => {
  if (x >= 200 && x < 270 && y >= 140 && y < 240) return [170, 40, 36, 255];
  const shade = x >= 270 && y >= 200 && y < 240 ? Math.max(0, 1 - (x - 270) / 60) * 0.4 : 0, by = (1 - x / 5000) * (1 - shade) * (isBusy && (x >> 4) % 2 ? 0.72 : 1);
  return [206 * by, 205 * by, 202 * by, 255];
}), makeFunction = (async () => undefined).constructor as new (...text: string[]) => (...values: unknown[]) => Promise<unknown>, BOX = '[[200, 140], [270, 140], [270, 240], [200, 240]]', IT = `photo.find('the box', ${BOX})`;
async function run(line: string, photo = photoOf()): Promise<{ readonly made: Picture; readonly said: string }> {
  const results: { readonly name: string; readonly picture?: Picture }[] = [], told: string[] = [];
  const { names, namesFor, runLines, said } = makeCommands({ names: ['a.png'], read: () => Promise.resolve({ ...photo }), results, print: (one: string) => { told.push(one); }, advance: null, letters: () => null, ask: () => Promise.reject(new Error('nobody is asked')) } as unknown as KitFolder), kept: Picture[] = [], all = { ...names, ...await namesFor(line), kept: (one: Picture) => { kept.push(one); } };
  await new makeFunction(...Object.keys(all), `"use strict";{${line}\n}`)(...Object.values(all));
  await runLines();
  return { made: kept[0]!, said: `${told.join(' ')} ${(said() as { readonly say?: string } | null)?.say ?? ''}` };
}
const at = ({ data, width }: Picture, x: number, y: number): number[] => [...data.slice((y * width + x) * 4, (y * width + x) * 4 + 3)], isRed = (one: readonly number[]): boolean => one[0]! > 120 && one[1]! < 90, near = (one: readonly number[], other: readonly number[], by = 5): void => { one.forEach((value, c) => { expect(Math.abs(value - other[c]!)).toBeLessThanOrEqual(by); }); };

it('a thing is moved with its shadow, and the ground is whole where both were', async () => {
  const was = photoOf(), { made } = await run(`kept(await ${IT}.move(-120, 30))`), x = 120, y = 30;
  expect([isRed(at(made, 235 - x, 190 + y)), isRed(at(made, 235, 190))]).toEqual([true, false]);
  near(at(made, 235, 190), [197, 196, 193], 7);
  near(at(made, 280, 220), [195, 194, 191], 9);
  expect(at(made, 278 - x, 220 + y)[1]!).toBeLessThan(at(was, 278 - x, 220 + y)[1]! - 30);
  expect(at(made, 460, 20)).toEqual(at(was, 460, 20));
});

it('larger it stays on its foot, and a second step begins at the first photo', async () => {
  const { made } = await run(`kept(await ${IT}.scale(1.4))`), box = maskOf(made, change(made, (r, g, b) => (r > 120 && g < 90 && b < 90 ? [0, 0, 0, 255] : [0, 0, 0, 0]))).box;
  expect([Math.abs(box.bottom - 240), Math.abs(box.top - 100), Math.abs(box.left - 186), Math.abs(box.right - 284)].every((one) => one <= 2)).toBe(true);
  const photo = photoOf(), thing = maskOf(photo, [200, 140, 270, 240]).cut('the box');
  let asked = 0;
  const ground = (): Picture => { asked += 1; return photoOf(); }, first = await moved(photo, thing, { scale: 0.5 }, ground), again = await moved(first, first.parts.thing, { scale: 2 }, ground);
  expect(asked).toBe(1);
  expect(at(again, 201, 141)).toEqual(at(photo, 201, 141));
});

it('what gets soft, a ground that is only filled softly and a cut that would show are told, and not saved', async () => {
  await expect(run(`${IT}.scale(2)`)).rejects.toThrow(/\.scale\(1\.6\)/u);
  await expect(run(`${IT}.scale(0.5)`, photoOf(true))).rejects.toThrow(/`imagine` fills it anew/u);
  const two = change(photoOf(true), (r, g, b, a, _x, y) => (y < 190 && !(r > 120 && g < 90) ? [r * 0.25, g * 0.4, b * 0.75, a] : [r, g, b, a]));
  await expect(run(`${IT}.move(-90, 0)`, two)).rejects.toThrow(/more than one kind of ground.*\.scale\(1\.2\)/u);
  await expect(run("photo.find('the wall', [[0, 100], [90, 100], [90, 200], [0, 200]]).move(60, 0)")).rejects.toThrow(/cut off by the photo at the left/u);
  await expect(run('photo.scale(1.2)')).rejects.toThrow(/scale needs a thing/u);
});

it('no part of a thing leaves the picture without a word, however small: it says which edge, how much, and the most that fits', async () => {
  // A thin handle at its right is hardly 1 % of the thing.
  const photo = change(photoOf(), (r, g, b, a, x, y) => (x >= 268 && x < 310 && y >= 180 && y < 184 ? [170, 40, 36, 255] : [r, g, b, a])), mask = maskOf(photo, [200, 140, 270, 240]).join(maskOf(photo, [268, 180, 310, 184])), thing = mask.cut('the box'), ground = (): Picture => photoOf();
  const { misfits } = await moved(photo, thing, { scale: 1.4, by: [150, 0] }, ground);
  expect(misfits.join()).toMatch(/[1-3] % of its width lies beyond the right edge.*\.scale\(1\.\d+\) is the most that fits/u);
  const most = Number(/\.scale\((1\.\d+)\)/u.exec(misfits.join())![1]);
  expect((await moved(photo, thing, { scale: most, by: [150, 0] }, ground)).misfits).toEqual([]);
  // What the photo itself cut off at one side is told at the others.
  expect((await moved(photo, { ...thing, cutOff: ['left'] }, { by: [-20, 200] }, ground)).misfits.join()).toMatch(/beyond the bottom edge/u);
});

it('a ground out of focus: the thing keeps every pixel, and nothing of its color runs into what is beside it', async () => {
  const was = photoOf(true), { made } = await run(`kept(await photo.blur(0.6, {keep: ${IT}}))`, was), { made: same } = await run(`kept(await photo.without(${IT}).blur(0.6))`, was);
  expect(at(made, 235, 190)).toEqual(at(was, 235, 190));
  const [r, g] = at(made, 196, 150);
  expect(r! - g!).toBeLessThan(6);
  expect(Math.abs(at(made, 40, 60)[1]! - at(made, 56, 60)[1]!)).toBeLessThan(Math.abs(at(was, 40, 60)[1]! - at(was, 56, 60)[1]!) / 2);
  near(at(same, 40, 60), at(made, 40, 60), 1);
});

it('a line that is for a thing makes that thing soft, as every other step does, says so, and leaves the rest', async () => {
  const was = change(photoOf(), (r, g, b, a, x, y) => (x >= 232 && x < 238 && y >= 140 && y < 240 ? [240, 240, 240, 255] : [r, g, b, a])), { made, said } = await run(`${IT}.blur(0.6).save('soft.png')`, was), soft = made ?? (await run(`kept(await ${IT}.blur(0.6))`, was)).made;
  expect(at(soft, 235, 190)[1]!).toBeLessThan(200);
  expect([at(soft, 40, 60), at(soft, 460, 300)]).toEqual([at(was, 40, 60), at(was, 460, 300)]);
  expect(said).toContain('itself is out of focus now');
});

it('warmer and cooler, of all or of one thing: white stays white, and the light as strong as it was', async () => {
  const was = change(photoOf(), (r, g, b, a, x) => (x < 40 ? [255, 255, 255, 255] : [r, g, b, a])), { made: warm } = await run('kept(await photo.light({warmer: 0.5}))', was), { made: cool } = await run(`kept(await photo.without(${IT}).light({warmer: -0.5}))`, was);
  expect(at(warm, 10, 10)).toEqual([255, 255, 255]);
  const [r, g, b] = at(warm, 100, 60), before = at(was, 100, 60);
  expect(r! - b!).toBeGreaterThan(before[0]! - before[2]! + 15);
  expect(Math.abs(0.2126 * r! + 0.7152 * g! + 0.0722 * b! - before[1]!)).toBeLessThan(5);
  expect(at(cool, 100, 60)[2]!).toBeGreaterThan(at(cool, 100, 60)[0]! + 8);
  expect(at(cool, 235, 190)).toEqual(at(was, 235, 190));
  await expect(run('photo.light({warm: 0.5})')).rejects.toThrow(/not warm/u);
});

it('loose hair before a smooth ground stays as the photo has it; before a ground full of detail that is told and not saved', async () => {
  const hair = (x: number, y: number): boolean => y >= 90 && y < 140 && x >= 200 && x < 270 && (x + (y >> 3)) % 9 === 0, withHair = (photo: Picture): Picture => change(photo, (r, g, b, a, x, y) => (hair(x, y) ? [60, 30, 26, 255] : [r, g, b, a]));
  const keep = `maskOf(photo, [200, 140, 270, 240]).data.map((one, p) => { const x = p % 480, y = Math.floor(p / 480); return one || (x >= 200 && x < 270 && y >= 90 && y < 140 ? 110 : 0); })`, line = (path: string): string => `const photo = await readPicture('a.png'), held = new (maskOf(photo, [0, 0, 9, 9]).constructor)(photo, ${keep}), made = blur(photo, 0.5, {keep: held}); ${path}`;
  const was = withHair(photoOf()), { made, said } = await run(line('kept(made)'), was);
  for (const [x, y] of [[204, 120], [240, 110], [230, 100], [228, 120]] as const) near(at(made, x, y), at(was, x, y), 14);
  expect(said).not.toMatch(/full of detail/u);
  // The free finder's mask is hard and cuts the hair off: it is found in the photo itself.
  const { made: cut } = await run(`kept(await photo.blur(0.5, {keep: ${IT}}))`, was);
  for (const [x, y] of [[210, 132], [237, 120], [228, 120]] as const) near(at(cut, x, y), at(was, x, y), 14);
  const grass = change(photoOf(), (r, g, b, a, x, y) => (((x * 7) ^ (y * 13)) % 5 < 2 && !(x >= 200 && x < 270 && y >= 140 && y < 240) ? [r * 0.6, g * 0.6, b * 0.5, a] : [r, g, b, a]));
  expect((await run(line('kept(made)'), withHair(grass))).said).toMatch(/full of detail.*\.ground/u);
});
