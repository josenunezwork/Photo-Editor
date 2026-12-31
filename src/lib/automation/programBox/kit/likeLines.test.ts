import { expect, it } from 'vitest';

import { makeCommands } from './commands';
import { flat } from './flat';
import type { KitFolder } from './folder';
import { like } from './like';
import { maskOf } from './maskOf';
import { photoChains, type ChainCommands } from './photoChain';
import { seen } from './photoTools';
import { change, cut, fill, type Picture } from './pictures';
import { recolor } from './recolor';

const photoOf = ([r, g, b]: readonly [number, number, number]): Picture => change(fill(400, 300, '#ffffff'), (_r, _g, _b, _a, x, y) => { const light = 1 - x / 4000; return x >= 150 && x < 230 && y >= 90 && y < 210 ? [170, 40, 36, 255] : [r * light, g * light, b * light, 255]; });
const FILES: Readonly<Record<string, Picture>> = { 'a.jpg': photoOf([205, 206, 208]), 'b.jpg': photoOf([232, 220, 200]) }, BOX = '[150, 90, 230, 210]', makeFunction = (async () => undefined).constructor as new (...text: string[]) => (...values: unknown[]) => Promise<unknown>;
async function runLine(line: string): Promise<{ readonly saved: Record<string, Picture>; readonly said: string }> {
  const saved: Record<string, Picture> = {}, said: string[] = [], kit = {
    files: { photos: Object.keys(FILES) }, readPicture: (name: string) => Promise.resolve({ ...FILES[name]! }), savePicture: (picture: Picture, name: string) => { saved[name] = picture; }, seen, like, laidFlat: flat, recolor, cut,
    cutOut: (photo: Picture, what: string, place: unknown) => Promise.resolve(maskOf(photo, place).cut(what)), traced: (photo: Picture, what: string, place: unknown) => maskOf(photo, place).cut(what),
  } as unknown as ChainCommands, { end, names } = photoChains(kit, (sentence) => { said.push(sentence); });
  await new makeFunction(...Object.keys(names), `"use strict";${line}`)(...Object.values(names));
  await end(() => false);
  return { saved, said: said.join(' ') };
}
const at = ({ data, width }: Picture, x: number, y: number): number[] => [...data.slice((y * width + x) * 4, (y * width + x) * 4 + 3)];

it('a photo follows another one in a line; how much is named, its parts are handed out, and the one that leads is not saved', async () => {
  const { said, saved } = await runLine(`open('a.jpg').find('the box', ${BOX}).like('b.jpg')`), made = saved['a-new.jpg']!;
  expect(Object.keys(saved)).toEqual(['a-new.jpg']);
  expect(said).toMatch(/ground of b\.jpg now/u);
  at(FILES['b.jpg']!, 40, 150).forEach((one, c) => { expect(Math.abs(at(made, 40, 150)[c]! - one)).toBeLessThan(5); });
  const { saved: none } = await runLine("open('a.jpg').like('b.jpg', {light: 0, color: 0})"), { saved: own } = await runLine(`const it = open('a.jpg').find('the box', ${BOX}).like('b.jpg'), {ground} = await it.parts; open(ground).save('bare.png')`);
  expect(at(none['a-new.jpg']!, 40, 150)).toEqual(at(FILES['a.jpg']!, 40, 150));
  expect(at(own['bare.png']!, 190, 150)[0]!).toBeGreaterThan(215);
  await expect(runLine("open('a.jpg').like('b.jpg', {light: -1})")).rejects.toThrow(/how much of it, from 0/u);
});

it('with commands it is saved, too, when it could only come near, and the writer reads what did not fit and what to do', async () => {
  const busy = change(FILES['b.jpg']!, (r, g, b, a, x, y) => { const by = 0.55 + 0.45 * Math.sin(x / 13) * Math.cos(y / 17); return [r * by, g * by, b * by, a]; }), files: Record<string, Picture> = { 'a.jpg': FILES['a.jpg']!, 'b.jpg': busy }, results: { readonly name: string }[] = [], told: string[] = [];
  const { names, namesFor, runLines } = makeCommands({ names: Object.keys(files), read: (name: string) => Promise.resolve({ ...files[name]! }), results, print: (line: string) => { told.push(line); }, advance: null, letters: () => null, ask: () => Promise.reject(new Error('nobody is asked')) } as unknown as KitFolder), program = "open('a.jpg').like('b.jpg')", all = { ...names, ...await namesFor(program) };
  await new makeFunction(...Object.keys(all), program)(...Object.values(all));
  await runLines();
  expect(results.map(({ name }) => name)).toEqual(['a-new.jpg']);
  expect(told.join(' ')).toMatch(/no even ground.*each take a number/su);
});

it('steps on a place that lies flat go back into the photo, by a line, by code and in a surface of its own', async () => {
  const corners = '[[142, 72], [246, 84], [246, 222], [138, 218]]', was = FILES['a.jpg']!;
  for (const work of [`(p) => p.find('the box', ${BOX}).color('#2f6b46', {finish: 'matte'})`, `(p) => { p.find('the box', ${BOX}).color('#2f6b46', {finish: {shine: 0.5, wide: 1.3}}); }`, '(p) => p.own((picture) => ({...picture, data: picture.data.map((one, n) => n % 4 === 3 ? one : 90)}))']) {
    const { saved, said } = await runLine(`open('a.jpg').laidFlat(${corners}, ${work})`), made = saved['a-new.jpg']!;
    expect(at(made, 190, 150)).not.toEqual(at(was, 190, 150));
    expect([at(made, 40, 150), at(made, 390, 20)]).toEqual([at(was, 40, 150), at(was, 390, 20)]);
    expect(said).toMatch(/now/u);
  }
  await expect(runLine(`open('a.jpg').laidFlat(${corners})`)).rejects.toThrow(/f\.back\(edited\)/u);
  await expect(runLine(`open('a.jpg').find('the box', ${BOX}).color('#2f6b46', {finish: 'shiny'})`)).rejects.toThrow(/surface of your own/u);
});

it('without work the parts of a flat place come back', async () => {
  const photo = FILES['a.jpg']!, parts = await flat(photo, [[150, 90], [230, 90], [230, 210], [150, 210]], undefined);
  if (!('back' in parts)) throw new Error('no parts');
  const [x, y] = parts.at([190, 150]) as number[], made = parts.back(change(parts.picture, (r, g, b, a, u, v) => (Math.hypot(u - x!, v - y!) < 12 ? [20, 90, 200, a] : [r, g, b, a])));
  expect([at(made, 190, 150)[2]! > 150, at(made, 155, 95), at(made, 40, 40)]).toEqual([true, at(photo, 155, 95), at(photo, 40, 40)]);
});
