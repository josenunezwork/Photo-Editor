import { readFileSync } from 'node:fs';

import { expect, it } from 'vitest';

import { chainPage } from '@/lib/automation/program/chainPage';
import { KEPT } from '@/lib/automation/programBox/keptNames';

import { makeCommands } from './commands';
import type { KitFolder } from './folder';
import { FRONT, STEPS, TRIAL } from './lineFront';
import { photoChains, type ChainCommands } from './photoChain';
import type { Picture } from './pictures';

const W = 320, H = 240, LEFT = [60, 60, 140, 180] as const, RIGHT = [180, 60, 260, 180] as const;
const isIn = ([left, top, right, bottom]: readonly [number, number, number, number], p: number): boolean => { const x = p % W, y = Math.floor(p / W); return x >= left && x < right && y >= top && y < bottom; };
/** A blue and a red thing on gray. */
const photo = (): Picture => { const data = new Uint8ClampedArray(W * H * 4).fill(255); for (let p = 0; p < W * H; p += 1) data.set(isIn(LEFT, p) ? [40, 70, 170] : isIn(RIGHT, p) ? [170, 50, 40] : [200, 200, 196], p * 4); return { width: W, height: H, left: 0, top: 0, data }; };
const makeFunction = (async () => undefined).constructor as new (...text: string[]) => (...values: unknown[]) => Promise<unknown>;
type Made = readonly { readonly name: string; readonly width: number; readonly height: number; readonly bytes: Uint8Array }[];
/** Runs a program as the box does, with both things found. */
async function made(program: string): Promise<Made> {
  const results: Made[number][] = [], files = [LEFT, RIGHT].map((place) => { const data = new Uint8ClampedArray(W * H * 4).fill(255); for (let p = 0; p < W * H; p += 1) data.fill(isIn(place, p) ? 255 : 0, p * 4, p * 4 + 3); return { width: W, height: H, left: 0, top: 0, data }; });
  const read = (name: string): Promise<Picture | Uint8Array> => Promise.resolve(!name.startsWith(KEPT) ? photo() : name.endsWith('.json') ? new TextEncoder().encode(JSON.stringify({ is: 'picture', facts: { left: 0, top: 0, isMask: true, of: 'a.jpg' } })) : files[Number(/\d+/u.exec(name)![0]) - 1]!);
  const { names, namesFor, runLines } = makeCommands({ names: ['a.jpg', ...[1, 2].flatMap((n) => [`${KEPT}found${n.toString()}.json`, `${KEPT}found${n.toString()}.png`])], read, results, print: () => undefined, advance: null, letters: () => null, ask: () => Promise.reject(new Error('nobody is asked')) } as unknown as KitFolder), all = { ...names, ...await namesFor(program) };
  await new makeFunction(...Object.keys(all), `"use strict";{${program}\n}`)(...Object.values(all));
  await runLines();
  return results;
}
const at = ({ bytes, width }: Made[number], x: number, y: number): number[] => [...bytes.slice((y * width + x) * 4, (y * width + x) * 4 + 3)];
const isBlue = (rgb: readonly number[]): boolean => rgb[2]! > rgb[0]! + 60, isGreen = (rgb: readonly number[]): boolean => rgb[1]! > rgb[0]! + 25 && rgb[1]! > rgb[2]! + 10;

it('every step stands on a line, on what `await` gives, and in the guide; what is on trial is told to nobody', async () => {
  const guide = chainPage(['PAGE.md', 'PHOTO.md'].map((name) => readFileSync(`src/lib/automation/programBox/kit/${name}`, 'utf8').trim()).join('\n\n')).split('# When no line does it')[0]!;
  await made(`const given = await photo.light(0.1); for (const step of ${JSON.stringify(STEPS)}) for (const one of [photo, found[1], open(given), given]) if (typeof one[step] !== 'function') throw new Error(step);`);
  expect(STEPS.filter((step) => !guide.includes(`.${step}(`))).toEqual([]);
  expect(TRIAL.filter((step) => new RegExp(`[.\`]${step}\\(`, 'u').test(guide))).toEqual([]);
  expect(FRONT.version).toBe(1);
});

it.each([['a box', '[60, 60, 140, 180]'], ['an outline', '[[60, 60], [140, 60], [140, 180], [60, 180]]'], ['a number', '1'], ['a find', 'found[1]'], ['a mask', 'await found[1].mask'], ['a line', "photo.find('the blue thing', [[60, 60], [140, 60], [140, 180], [60, 180]])"], ['a mask of its own', 'await photo.only((x) => x < 0.5).mask']])('%s goes wherever a place goes', async (_, place) => {
  for (const program of [`photo.only(${place}).light(-0.8)`, `const place = ${place}; photo.only([0, 0, 2, 2]).join(place).light(-0.8)`, `const place = ${place}; photo.find(found[1]).without(found[2]).only(place).light(-0.8)`]) {
    const [one] = await made(program);
    expect([at(one!, 100, 120)[2]! < 150, at(one!, 300, 20)]).toEqual([true, [200, 200, 196]]);
  }
  // What stays.
  const [dark] = await made(`const place = ${place}; photo.without(place).light(-0.8)`);
  expect(at(dark!, 100, 120)).toEqual([40, 70, 170]);
});

it('a list of places is one place, and a ring is an outline without its inner one', async () => {
  const isDark = (one: Made[number], x: number, y: number): boolean => at(one, x, y)[0]! < 170, [two] = await made('photo.only([[10, 10, 30, 30], {cx: 290, cy: 20, r: 12}]).light(-0.9)');
  expect([isDark(two!, 20, 20), isDark(two!, 290, 20), isDark(two!, 150, 20)]).toEqual([true, true, false]);
  const [ring] = await made("photo.find('the ring', [[60, 60], [140, 60], [140, 180], [60, 180]]).without([85, 85, 115, 155]).color('#2f8b46')"), [both] = await made("photo.find('both things', [[[60, 60], [140, 60], [140, 180], [60, 180]], [[180, 60], [260, 60], [260, 180], [180, 180]]]).ground('#ffffff', {shadow: false})");
  expect([isGreen(at(ring!, 72, 120)), isBlue(at(ring!, 100, 120)), at(both!, 220, 120), at(both!, 160, 120)]).toEqual([true, true, [170, 50, 40], [255, 255, 255]]);
});

it('a find is taken by a number everywhere, and what is named to stay stays', async () => {
  const [one] = await made('photo.only([0, 0, 320, 240]).away(1, {keep: 2})');
  expect([isBlue(at(one!, 100, 120)), at(one!, 220, 120)]).toEqual([false, [170, 50, 40]]);
  const [green] = await made("found[1].color('#2f8b46')");
  expect([isGreen(at(green!, 100, 120)), at(green!, 220, 120), at(green!, 20, 20)]).toEqual([true, [170, 50, 40], [200, 200, 196]]);
});

it('what has another color stays by itself, and with `all` it goes along', async () => {
  const stripe = "photo.change((r, g, b, a, x, y) => (x >= 90 && x < 110 && y >= 60 && y < 180 ? [170, 50, 40, a] : [r, g, b, a])).find(found[1])", isRed = ([r, g]: readonly number[]): boolean => r! > g! + 40;
  const [some] = await made(`${stripe}.color('#2f8b46')`), [whole] = await made(`${stripe}.color('#2f8b46', {all: true})`);
  const [left] = await made(`${stripe}.color('#2f8b46', {all: true, keep: [[90, 60], [110, 60], [110, 90], [90, 90]]})`);
  expect([isRed(at(left!, 100, 75)), isGreen(at(left!, 100, 120))]).toEqual([true, true]);
  expect([isRed(at(some!, 100, 120)), isGreen(at(some!, 70, 120)), isGreen(at(whole!, 100, 120)), isGreen(at(whole!, 70, 120))]).toEqual([true, true, true, true]);
});

it('a place stays good behind a new size, a turn and a color, and the parts of a new ground can be taken and given back', async () => {
  const [large] = await made("found[1].ground('#ffffff', {width: 600, height: 600, shadow: false}).color('#2f8b46')");
  expect([large!.width, large!.height, isGreen(at(large!, 300, 300)), at(large!, 5, 5)]).toEqual([600, 600, true, [255, 255, 255]]);
  const [low] = await made("found[1].ground('#ffffff', {width: 600, height: 600, shadow: false, fills: 0.25, at: [0.25, 0.5]})");
  expect([isBlue(at(low!, 150, 280)), at(low!, 300, 300), at(low!, 150, 320)]).toEqual([true, [255, 255, 255], [255, 255, 255]]);
  const [own] = await made("const {shadow} = await found[1].ground('#ffffff').parts; found[1].ground((x, y) => mix('#ffe000', '#ff0000', y), {shadow: open(shadow).color ? shadow : false})");
  expect([at(own!, 5, 5)[1]! > 200, at(own!, 5, 230)[1]! < 20, isBlue(at(own!, 100, 120))]).toEqual([true, true, true]);
});

it('a line that failed its check is not saved, says what is wrong, and hands the picture over all the same', async () => {
  const saved: string[] = [], given: unknown[] = [], { found } = { found: Object.assign([], { length: 3, 1: { mask: Promise.resolve(null) } }) };
  const stub = { files: { photos: ['a.jpg'] }, readPicture: () => Promise.resolve(photo()), savePicture: (_: Picture, name: string) => { saved.push(name); }, seen: (_: Picture, place: unknown) => place, traced: () => { const all = photo(), data = new Uint8ClampedArray(80 * 120 * 4); for (let y = 0; y < 120; y += 1) data.set(all.data.subarray(((y + 60) * W + 60) * 4, ((y + 60) * W + 140) * 4), y * 80 * 4); return { width: 80, height: 120, left: 60, top: 60, data, cutOff: [] }; }, recolor: (of: Picture) => of, found } as unknown as ChainCommands;
  const begin = (): ReturnType<typeof photoChains> => photoChains(stub, () => undefined), line = (names: ReturnType<typeof photoChains>['names']) => names.photo.find('the blue thing', [[60, 60], [140, 60], [140, 180], [60, 180]]).color('#2f8b46');
  const one = begin();
  line(one.names);
  await expect(one.end(() => false)).rejects.toThrow(/measured, and it is not good enough to be saved: \S+/u);
  const other = begin(), taken = await line(other.names);
  given.push(taken.width, taken.wrong.length > 0);
  await other.end(() => false);
  expect([saved, given]).toEqual([[], [W, true]]);
});

it.each([
  ['photo.color("#2f8b46")', "photo.find('the jar'"], ['photo.only([10, 10, 60, 60]).color("#2f8b46")', '.part('], ['photo.grow(2)', 'found[2]'], ['photo.away()', 'photo.away([['], ["photo.write('Sale')", '{keep: ['], ['photo.light({white: [1, 2]})', '[left, top, right, bottom]'],
  ["found[1].color('#2f8b46', {keep: [70, 70, 90, 90]})", "find('the label'"], ['found[7].color("#2f8b46")', 'find('], ['found[1]', '.ground('], ["found[1].find('x', 4)", '[[x, y]'], ['photo.ground("#ffffff")', "photo.find('the jar"], ['found[1].ground(() => 3)', "'#rrggbb'"], ['photo.own(() => 3)', 'give a picture back'],
])('%s is refused with the next step', async (program, next) => { await expect(made(program.startsWith('found[1]') && program === 'found[1]' ? "photo.find('the thing', [[60, 60], [140, 60], [140, 180]])" : program)).rejects.toThrow(next); });
