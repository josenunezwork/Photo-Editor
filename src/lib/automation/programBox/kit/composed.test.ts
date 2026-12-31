/** Steps put together in ways nobody planned: a line in a layered file and back, own code that cuts, a second way after a first that failed. */
import { writePsdUint8Array, type Layer as PsdLayer } from 'ag-psd';
import { expect, it } from 'vitest';

import { KEPT } from '@/lib/automation/programBox/keptNames';

import { makeCommands } from './commands';
import { splitPsd } from './container';
import type { KitFolder } from './folder';
import { Doc } from './kit';
import { fill, type Picture } from './pictures';

const W = 320, H = 240, LEFT = [60, 60, 140, 180] as const, RIGHT = [180, 60, 260, 180] as const;
type Four = readonly [number, number, number, number];
const isIn = ([left, top, right, bottom]: Four, p: number): boolean => { const x = p % W, y = Math.floor(p / W); return x >= left && x < right && y >= top && y < bottom; };
/** A blue and a red thing on gray. */
const photo = (): Picture => { const data = new Uint8ClampedArray(W * H * 4).fill(255); for (let p = 0; p < W * H; p += 1) data.set(isIn(LEFT, p) ? [40, 70, 170] : isIn(RIGHT, p) ? [170, 50, 40] : [200, 200, 196], p * 4); return { width: W, height: H, left: 0, top: 0, data }; };
const block = (name: string, id: number, [left, top, right, bottom]: Four, color: string, clear = 0): PsdLayer => {
  const width = right - left, height = bottom - top, { data } = fill(width, height, color);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (x + y < clear || width - x + height - y < clear) data[(y * width + x) * 4 + 3] = 0;
  return { name, id, left, top, imageData: { width, height, data } };
};
/** A photo that fills its place, and a bag that was cut out. */
const LAYERED = writePsdUint8Array({ width: 200, height: 200, children: [block('Paper', 1, [0, 0, 200, 200], '#ffffff'), block('Photo', 2, [10, 10, 130, 90], '#5078b4'), block('Bag', 3, [140, 100, 180, 170], '#b43c32', 26)] }, { noBackground: true });
const makeFunction = (async () => undefined).constructor as new (...text: string[]) => (...values: unknown[]) => Promise<unknown>;
/** Runs a program to its end as the box does (desktop/src/codeBox/worker.ts), with both things of the photo found. */
async function made(program: string): Promise<KitFolder['results']> {
  const files = [LEFT, RIGHT].map((place) => { const data = new Uint8ClampedArray(W * H * 4).fill(255); for (let p = 0; p < W * H; p += 1) data.fill(isIn(place, p) ? 255 : 0, p * 4, p * 4 + 3); return { width: W, height: H, left: 0, top: 0, data }; });
  const read = (name: string): Promise<Picture | Uint8Array> => Promise.resolve(name === 'a.psd' ? new Uint8Array(LAYERED) : !name.startsWith(KEPT) ? photo() : name.endsWith('.json') ? new TextEncoder().encode(JSON.stringify({ is: 'picture', facts: { left: 0, top: 0, isMask: true, of: 'a.jpg' } })) : files[Number(/\d+/u.exec(name)![0]) - 1]!);
  const folder = { names: ['a.jpg', 'a.psd', ...[1, 2].flatMap((n) => [`${KEPT}found${n.toString()}.json`, `${KEPT}found${n.toString()}.png`])], open: null, read, results: [], print: () => undefined, advance: null, letters: () => null, ask: () => Promise.reject(new Error('nobody is asked')) } as unknown as KitFolder;
  const { names, namesFor, runLines, unfinished } = makeCommands(folder), all = { ...names, ...await namesFor(program) };
  await new makeFunction(...Object.keys(all), `"use strict";${program}\n`)(...Object.values(all));
  await runLines();
  while (unfinished.atWork.size) await Promise.allSettled(unfinished.atWork);
  const mistake = unfinished.mistake();
  if (mistake) throw mistake.error;
  return folder.results;
}
type One = KitFolder['results'][number];
const named = (all: readonly One[], name: string): One => all.find((one) => 'name' in one && one.name === name)!;
const names = (all: readonly One[]): string[] => all.map((one) => ('name' in one ? one.name ?? '' : ''));
const at = (one: One, x: number, y: number): number[] => { const { bytes, width } = one as Extract<One, { kind: 'picture' }>; return [...bytes.slice((y * width + x) * 4, (y * width + x) * 4 + 3)]; };
const isGreen = ([r, g, b]: readonly number[]): boolean => g! > r! + 25 && g! > b! + 10, isRed = ([r, g]: readonly number[]): boolean => r! > g! + 60;
/** Where a layer of the saved file lies. */
const placeOf = (one: One, name: string): number[] => { const { bottom, left, right, top } = new Doc(splitPsd(new Uint8Array(one.bytes)), null, {} as KitFolder).one(name); return [left, top, right, bottom]; };

it.each([
  ['a line', "layers('a.psd').set({Photo: photo.change(() => [40, 160, 70, 255])})"],
  ['a line that was waited for', "const own = await photo.change(() => [40, 160, 70, 255]); layers('a.psd').set({Photo: own})"],
  ['a picture', "layers('a.psd').set({Photo: fill(240, 160, '#28a046')})"],
  ['a picture that is still being made', "layers('a.psd').set({Photo: (async () => fill(240, 160, '#28a046'))()})"],
])('%s goes into a layered file where a file name goes, and is saved nowhere else', async (_, program) => {
  const all = await made(program), jpg = named(all, 'a-new.jpg');
  expect(names(all)).toEqual(['a-new.psd', 'a-new.jpg']);
  expect([isGreen(at(jpg, 70, 50)), at(jpg, 135, 50), isRed(at(jpg, 160, 135))]).toEqual([true, [255, 255, 255], true]);
  expect(placeOf(named(all, 'a-new.psd'), 'Photo')).toEqual([10, 10, 130, 90]);
});

it.each([
  ['by a line', "photo.change(() => [40, 160, 70, 255]).save('cup.png'); layers('a.psd').set({Photo: 'cup.png'})"],
  ['by code', "savePicture(fill(240, 160, '#28a046'), 'cup.png'); layers('a.psd').set({Photo: 'cup.png'})"],
])('a file saved %s earlier in the program is known by its name', async (_, program) => {
  const all = await made(program);
  expect(names(all).sort()).toEqual(['a-new.jpg', 'a-new.psd', 'cup.png']);
  expect(isGreen(at(named(all, 'a-new.jpg'), 70, 50))).toBe(true);
});

it('a layer is taken out as a line, changed, and lies where it lay', async () => {
  const bag = await made("layers('a.psd').set({Bag: (was) => was.color('#28a046')})"), jpg = named(bag, 'a-new.jpg');
  expect(names(bag)).toEqual(['a-new.psd', 'a-new.jpg']);
  expect([isGreen(at(jpg, 160, 135)), at(jpg, 141, 101), at(jpg, 70, 50)]).toEqual([true, [255, 255, 255], [80, 120, 180]]);
  expect(placeOf(named(bag, 'a-new.psd'), 'Bag')).toEqual([140, 100, 180, 170]);
  // Places in it are those of the whole file, as it was seen.
  const half = named(await made("layers('a.psd').set({Photo: (was) => was.only([10, 10, 70, 90]).light(-0.9)})"), 'a-new.jpg');
  expect([at(half, 40, 50)[2]! < 140, at(half, 100, 50)]).toEqual([true, [80, 120, 180]]);
  // By code of one's own, too.
  const own = named(await made("layers('a.psd').set({Bag: async (was) => change(await was, (r, g, b, a) => [40, 160, 70, a])})"), 'a-new.jpg');
  expect([at(own, 160, 135), at(own, 141, 101)]).toEqual([[40, 160, 70], [255, 255, 255]]);
});

it('a line that is not good enough does not get into a layered file, and says why', async () => {
  await expect(made("layers('a.psd').set({Photo: found[1].ground('#ffffff', {size: [3000, 3000], fills: 0.9})})")).rejects.toThrow(/Nothing was saved: “Photo”[^]*fills only/u);
  await expect(made("layers('a.psd').set({Photo: 'none.jpg'})")).rejects.toThrow('There is no picture “none.jpg”');
});

it('the finished picture of a layered file goes on as a line', async () => {
  const all = await made("open(await layers('a.psd').set({Bag: null})).change((r, g, b, a) => [b, g, r, a]).save('other.png')");
  expect(names(all)).toEqual(['a-new.psd', 'a-new.jpg', 'other.png']);
  expect([at(named(all, 'other.png'), 70, 50), at(named(all, 'other.png'), 160, 135)]).toEqual([[180, 120, 80], [255, 255, 255]]);
});

it.each([
  ['a find', '.find(found[1])'], ['a number', '.find(1)'], ['a box', '.find("the blue thing", [[60, 60], [140, 60], [140, 180], [60, 180]])'], ['a mask', '.find(mask)'], ['what the line is for', ''],
])('behind a cut of one’s own %s lies where the thing lies now', async (_, find) => {
  for (const [work, x, y] of [
    ['(p) => cut(p, {left: 20, top: 30, right: 300, bottom: 220})', 80, 90],
    ['(p) => ({...change(cut(p, {left: 20, top: 30, right: 300, bottom: 220}), (r, g, b) => [r, g, b]), left: 0, top: 0})', 80, 90],
    ['async (p) => resize(cut(p, {left: 20, top: 30, right: 300, bottom: 220}), {width: 560})', 160, 180],
    ['(p) => turn(p, 180)', 220, 120],
  ] as const) {
    const [one] = await made(`const mask = await found[1].mask; ${find ? 'photo' : 'found[1]'}.own(${work})${find}.color('#28a046').save('b.png')`), other = x === 220 ? 100 : x === 80 ? 200 : 400;
    expect([work, isGreen(at(one!, x, y)), isRed(at(one!, other, y))]).toEqual([work, true, true]);
  }
});

it('behind a picture of another size of which nobody knows where things are, a place is refused with the way out', async () => {
  for (const step of [".find(found[1]).color('#28a046')", '.only([60, 60, 140, 180]).light(-0.5)', '.away([60, 60, 90, 90])', ".write('Sale', {keep: found[1]})"]) await expect(made(`photo.own((p) => fill(200, 200, '#aabbcc'))${step}`)).rejects.toThrow(/another size[^]*open\(await/u);
  await expect(made("found[1].own((p) => fill(200, 200, '#aabbcc')).light(0.3)")).rejects.toThrow(/another size/u);
  // All of it needs no place, and a line that begins anew counts in the new picture.
  expect(await made("photo.own((p) => fill(200, 200, '#aabbcc')).light(-0.3)")).toHaveLength(1);
  const [one] = await made("const own = await photo.own((p) => fill(200, 200, '#aabbcc')); open(own).only([0, 0, 100, 200]).change(() => [1, 2, 3, 255]).save('b.png')");
  expect([at(one!, 50, 100), at(one!, 150, 100)]).toEqual([[1, 2, 3], [170, 187, 204]]);
});

it('what a line saves is saved, whether the program waits for it or takes up its picture', async () => {
  for (const program of ["await open(await photo.light(0.4)).save('q.png')", "await open(fill(20, 20, '#aabbcc')).save('q.png')", "const own = await photo.light(0.4).save('q.png'); own.width"]) expect([program, names(await made(program))]).toEqual([program, ['q.png']]);
  const all = await made("const dark = await photo.change(() => [9, 9, 9, 255]).save('dark.png'); dark.change((r, g, b, a) => [r + 90, g, b, a]).save('red.png')");
  expect(names(all).sort()).toEqual(['dark.png', 'red.png']);
  expect([at(named(all, 'dark.png'), 5, 5), at(named(all, 'red.png'), 5, 5)]).toEqual([[9, 9, 9], [99, 9, 9]]);
  // Only as far as it was saved.
  expect(names(await made("const it = await photo.light(0.2).save('a.png').light(0.2); savePicture(it, 'b.png')")).sort()).toEqual(['a.png', 'b.png']);
});

it('after a line that failed and was caught the second way counts', async () => {
  const second = "photo.change(() => [40, 160, 70, 255]).save('b.png')";
  for (const first of ["await photo.find('the jar', [60, 60, 140, 180]).color('#28a046')", "await photo.find('the jar', [60, 60, 140, 180]).color('#28a046').save('b.png')", "const it = await photo.find('the jar', [60, 60, 140, 180]).ground('#ffffff'); savePicture(it, 'a.png')", "await found[1].ground('#ffffff', {size: [3000, 3000], fills: 0.9}).save('b.png')", "await layers('a.psd').set({Foto: 'a.jpg'})", "await layers('a.psd').set({Photo: photo.away()})"]) {
    const all = await made(`try { ${first} } catch { ${second} }`);
    expect([first, names(all)]).toEqual([first, ['b.png']]);
    expect(at(all[0]!, 5, 5)).toEqual([40, 160, 70]);
  }
  // Nobody caught it: it ends the program as before.
  await expect(made("await photo.find('the jar', [60, 60, 140, 180]).color('#28a046')")).rejects.toThrow();
  await expect(made("layers('a.psd').set({Foto: 'a.jpg'}); photo.light(0.4)")).rejects.toThrow('Foto');
});

it.each([
  ['found[1].vignette(0.4)', /line has no “vignette”[^]*only\([^]*own\(/u], ['photo.crop([10, 10, 60, 60])', /no “crop”[^]*fit\([^]*cut\(/u], ['photo.colour("#ffffff")', /no “colour”[^]*\.color\(/u], ['photo.ligth(0.3)', /no “ligth”[^]*\.light\(/u],
  ['(await photo.light(0.2)).sepia()', /no “sepia”[^]*change\(/u], ['photo.dodge(0.3)', /no “dodge”[^]*own\(/u], ["layers('a.psd').replace({Photo: 'a.jpg'})", /no “replace”[^]*set\(/u],
])('%s names what there is, the nearest call and the way for what there is not', async (program, says) => { await expect(made(program)).rejects.toThrow(says); });

it('a name that code only looks for is still simply missing', async () => {
  const [one] = await made("const it = await photo.light(0.2); savePicture(fill(['cutOff' in it, it.label === undefined, {...it}.width === it.width].filter(Boolean).length, 1, '#ffffff'), 'b.png')");
  expect((one as Extract<One, { kind: 'picture' }>).width).toBe(2);
});
