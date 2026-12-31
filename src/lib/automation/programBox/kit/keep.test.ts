import { expect, it } from 'vitest';

import { heldName, KEPT, KEPT_LIST, lineKeyIn, MOST_KEPT, nameOfOut } from '@/lib/automation/programBox/keptNames';

import { makeCommands } from './commands';
import type { KitFolder, KitResult } from './folder';
import type { Found } from './found';
import { keepFor } from './keep';
import { Mask } from './maskOf';
import type { Work } from './photoChain';
import { known } from './photoTools';

const photo = { width: 6, height: 4, left: 0, top: 0, data: new Uint8ClampedArray(96).fill(200) };
/** What left one box, handed to the next one as the desk does. */
function after(results: readonly KitResult[]): KitFolder {
  const files = new Map(results.map((one) => [`${KEPT}${nameOfOut(one.name)!}.${one.name.split('.').at(-1)!}`, one]));
  return { names: ['a.jpg', KEPT_LIST, ...files.keys()], open: null, results: [], readLayer: () => Promise.reject(new Error()), letters: () => null, print: () => undefined, read: (name) => { if (name === 'a.jpg') return Promise.resolve({ ...photo, data: photo.data.slice() }); const one = files.get(name)!; return Promise.resolve(one.kind === 'picture' ? { width: one.width, height: one.height, left: 0, top: 0, data: new Uint8ClampedArray(one.bytes) } : new Uint8Array(one.bytes)); } };
}
it('gives a cut-out back with its place and its foot, a mask as a mask, and values as they were', async () => {
  const one = after([]), { keep } = keepFor(one);
  keep('jar.png', { width: 2, height: 1, left: 3, top: 2, foot: 3, cutOff: ['left'], name: 'the jar', data: new Uint8ClampedArray([1, 2, 3, 0, 4, 5, 6, 255]) });
  keep('spots', [[1, 2], [3, 4]]);
  keep('m', new Mask(known({ ...photo }, { file: 'a.jpg' }), new Uint8Array(24).fill(90, 0, 5)));
  const { kept } = keepFor(after(one.results));
  expect(await kept('jar')).toMatchObject({ left: 3, top: 2, foot: 3, cutOff: ['left'], name: 'the jar', data: new Uint8ClampedArray([1, 2, 3, 0, 4, 5, 6, 255]) });
  expect(await kept('spots')).toEqual([[1, 2], [3, 4]]);
  const mask = await kept('m') as Mask;
  expect(mask).toBeInstanceOf(Mask);
  expect(mask.box).toEqual({ left: 0, top: 0, right: 5, bottom: 1 });
  await expect(kept('lid')).rejects.toThrow('Nothing is kept as “lid”. Kept are: “jar”, “spots”, “m”');
});
it('gives a mask back as it was kept, whatever its program writes into its own afterwards', async () => {
  const { keep, kept } = keepFor({ names: [], results: [], print: () => undefined, read: () => Promise.resolve(null) } as unknown as KitFolder);
  const mask = new Mask(photo, new Uint8Array(24).fill(200)), grid = { width: 6, height: 4, data: new Uint8Array(24).fill(200) };
  keep('mask', mask); keep('grid', grid); mask.data.fill(0); grid.data.fill(0);
  expect([(await kept('mask') as Mask).data[0], (await kept('grid') as Mask).data[0]]).toEqual([200, 200]);
});

it('gives a rough cut back with the places where it is not right yet', async () => {
  const one = after([]), wrong = [{ left: 1, top: 1, right: 3, bottom: 2, what: 'missing' as const, say: 'the photo has its edge farther out here' }];
  keepFor(one).keep('rough', new Mask(known({ ...photo }, { file: 'a.jpg' }), new Uint8Array(24).fill(255, 0, 9), wrong));
  expect((await keepFor(after(one.results)).kept('rough') as Mask).wrong).toEqual(wrong);
});
it('marks what is kept once a stand-in was handed out, and nothing before that', () => {
  const one = after([]);
  let isStandingIn = false;
  const { keep } = keepFor(one, () => isStandingIn);
  keep('before', 1);
  isStandingIn = true;
  keep('later', 2);
  expect(one.results.map((made) => (made.kind === 'file' ? new TextDecoder().decode(made.bytes) : ''))).toEqual(['{"is":"value","value":1}', '{"is":"value","value":2,"mayStandIn":true}']);
});
it('keeps lists and masks as they are meant, and says so where that cannot be', async () => {
  const one = after([]), { keep } = keepFor(one), size = { width: 2, height: 1 };
  keep('map', new Map([['a', new Set([1, 2])]]));
  keep('soft', { ...size, data: Float32Array.from([0.4, 200.6]) });
  expect(() => { keep('no', [1, NaN]); }).toThrow('holds NaN');
  expect(() => { keep('share', { ...size, data: Float32Array.from([0, 0.9]) }); }).toThrow('Multiply it by 255');
  const { kept } = keepFor(after(one.results));
  expect(await kept('map')).toEqual([['a', [1, 2]]]);
  expect((await kept('soft') as Mask).data).toEqual(new Uint8Array([0, 201]));
});
it('gives a mask back on the picture it was made of, and says it when that is another one by now', async () => {
  const said: string[] = [], made = { ...photo, data: photo.data.slice() }, one = after([]), first = keepFor(one);
  first.keep('work', made);
  first.keep('m', new Mask(made, new Uint8Array(24).fill(255, 0, 5)));
  expect(await keepFor(after(one.results)).kept('m')).toBeInstanceOf(Mask);
  const heard = (results: readonly KitResult[]): KitFolder => ({ ...after(results), print: (line) => { said.push(line); } }), later = after([]);
  keepFor(later).keep('work', { ...photo, data: new Uint8ClampedArray(96).fill(9) });
  expect(await keepFor(heard([...one.results, ...later.results])).kept('m')).toBeInstanceOf(Mask);
  expect(said.at(-1)).toContain('has changed since the mask');
  const small = after([]);
  keepFor(small).keep('work', { width: 3, height: 2, left: 0, top: 0, data: new Uint8ClampedArray(24).fill(9) });
  const alone = await keepFor(heard([...one.results, ...small.results])).kept('m') as Mask;
  expect([alone.width, alone.height, alone.data.length]).toEqual([6, 4, 24]);
  expect(said.at(-1)).toContain('has another size');
  expect(() => alone.smooth(4)).toThrow("maskOf(photo, await kept('m'))");
  const gone = await keepFor(heard(one.results.filter(({ name }) => !name.includes('work')))).kept('m') as Mask;
  expect(gone.data.length).toBe(24);
  expect(said.at(-1)).toContain('is no longer kept');
});
it('gives a mask of a kept crop back at the place of the crop, and one that was kept before its picture with its tools', async () => {
  const one = after([]), { keep } = keepFor(one), crop = { ...photo, left: 30, top: 15, data: photo.data.slice() };
  keep('m', new Mask(crop, new Uint8Array(24).fill(255)));
  keep('part', crop);
  const mask = await keepFor(after(one.results)).kept('m') as Mask;
  expect(mask).toBeInstanceOf(Mask);
  expect(mask.cut('the part')).toMatchObject({ left: 30, top: 15 });
});
it('names what cannot be kept, and gives a box back as `seen` gave it', async () => {
  const one = after([]), { keep } = keepFor(one), round: unknown[] = [];
  round.push(round);
  for (const wrong of [round, 10n, [() => 1]]) expect(() => { keep('v', wrong); }).toThrow('“v”');
  keep('box', [1, 2, 3, 4]);
  expect(await keepFor(after(one.results)).kept('box')).toMatchObject({ left: 1, bottom: 4 });
});
it('makes no set of files at the desk, where they would be lost without a word', () => {
  const { names } = makeCommands(after([]));
  expect(() => (names.variants as (...given: unknown[]) => unknown)('card.psd', 'list.csv')).toThrow('here pictures are only kept, so they would be lost');
  expect([...names.files as string[]]).toEqual(['a.jpg']);
});
it('takes a line at the desk: what was found by its number, and what it made is kept as the result', async () => {
  const one = after([]);
  keepFor(one).keep('found1', new Mask(known({ ...photo }, { file: 'a.jpg' }), new Uint8Array(24).fill(255, 0, 12)));
  const desk = after(one.results), { names, runLines, said } = makeCommands(desk), { photo: line, found, handedBack } = names as { photo: Work; found: Found[]; handedBack: (back: unknown) => Promise<void> };
  await handedBack(line.only(found[1]!).light(-0.8));
  await runLines();
  expect([...new Set(desk.results.map(({ name }) => nameOfOut(name)))].filter((name) => lineKeyIn(name!) === null)).toEqual(['result']);
  const [{ data }] = [await keepFor(after(desk.results)).kept('result') as { data: Uint8ClampedArray }];
  expect([data[0]! < 150, data[12 * 4]]).toEqual([true, 200]);
  // What is said is `finish`'s to say.
  expect(said()).toBeNull();
});

it('a picture that is saved carries the name of its file to whoever hands it over, and two files are two pictures', () => {
  const results: KitFolder['results'] = [], { keep } = keepFor({ names: [], results, print: () => undefined, read: () => Promise.resolve(null) } as unknown as KitFolder), one = { width: 1, height: 1, data: new Uint8ClampedArray([1, 2, 3, 255]) };
  for (const file of ['shop/mug.jpg', 'mug.png', 'Mug.PNG', 'found2.jpg', 'result']) keep(file.split('/').at(-1)!, one, undefined, file);
  const said = results.flatMap((made) => (made.kind === 'file' ? [[nameOfOut(made.name), (JSON.parse(new TextDecoder().decode(made.bytes as Uint8Array)) as { facts: { savedAs?: string } }).facts.savedAs]] : []));
  expect(said).toEqual([['mug', 'shop/mug.jpg'], ['mug 2', 'mug.png'], ['Mug', 'Mug.PNG'], ['file found2', 'found2.jpg'], ['result', undefined]]);
});

it('refuses the keep that goes over half of what a box can hold, and names the largest things kept', async () => {
  const held = new Map([['lamp', 48e6], ['a sheet', 2e9], ['wall', MOST_KEPT - 2e9 - 48e6 - 200], ['spots', 80]]), folder = { ...after([]), names: ['a.jpg', KEPT_LIST, heldName(held)] }, { keep, kept } = keepFor(folder);
  keep('one', photo);
  expect(() => { keep('two', { ...photo }); }).toThrow("keep('two', …) would make 3.2 GB of kept things, and it may be 3.2 GB: half of the 6.4 GB that a box can hold. The largest kept now: “a sheet” 2.0 GB, “wall” 1.2 GB, “lamp” 48 MB; keep(name, null) lets one go. A smaller copy weighs less: resize(picture, {width: 2000}).");
  // Nothing of it left the box, and what lay there stays.
  expect(folder.results.map(({ name }) => nameOfOut(name))).toEqual(['one', 'one']);
  await expect(kept('two')).rejects.toThrow('Nothing is kept as “two”');
  expect(() => { keep('many', Array.from({ length: 40 }, (_, n) => n)); }).toThrow("keep('many', …) would make");
  // Kept again it weighs once; what is saved for the owner goes out all the same; and what is let go makes room.
  keep('one', photo);
  keep('saved', photo, undefined, 'shop/saved.jpg');
  keep('lamp', null);
  keep('two', { ...photo });
  expect(await kept('two')).toMatchObject({ width: 6 });
});
