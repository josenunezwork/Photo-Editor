import { expect, it } from 'vitest';

import type { Box, Pixels } from '@/lib/automation/askChain/types';
import { newMemory, type Memory, type Step } from '@/lib/automation/askRoad/passes';
import type { ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';

import { faultsIn, namedIn } from './handOver';

const AT: Box = { left: 40, top: 50, right: 90, bottom: 110 }, WIDE = 200, HIGH = 150;
const picture = (width: number, height: number, at: (x: number, y: number) => readonly number[]): Pixels => { const data = new Uint8ClampedArray(width * height * 4); for (let p = 0; p < width * height; p += 1) data.set([...at(p % width, Math.floor(p / width)), 255], p * 4); return { width, height, data }; };
const isMug = (x: number, y: number): boolean => x >= AT.left && x < AT.right && y >= AT.top && y < AT.bottom, clay = [170, 100, 70], blue = [60, 100, 170], table = [120, 110, 100];

it('asks whoever looks whether a color that changed elsewhere was asked for, and says where, and sends nothing back for it by itself', async () => {
  const photo = picture(WIDE, HIGH, (x, y) => (isMug(x, y) ? clay : table)), now = picture(WIDE, HIGH, (x, y) => (isMug(x, y) ? blue : x > 150 && y < 40 ? [40, 110, 160] : table));
  const memory: Memory = newMemory();
  memory.steps.set('cut', { state: 'done', tool: 'cutOut', key: 'cut', of: 'mug.png', words: 'the mug', made: { on: { width: WIDE, height: HIGH }, thing: { box: AT, pixels: picture(50, 60, () => clay), foot: 110, cutOff: [], exact: false } } } as unknown as Step);
  const outcome = { status: 'done', results: [{ kind: 'picture', name: 'mug-new.png', width: WIDE, height: HIGH, bytes: new Uint8Array(now.data.buffer) }] } as unknown as ProgramBoxOutcome;
  const { faults, finished } = await faultsIn(outcome, { wish: 'The mug in blue.', files: ['mug.png'], photo: () => Promise.resolve(photo), lists: '', memory });
  const [, left, top] = /changed its color, too\. It lies (\d+) to \d+ % from the left and (\d+) to/u.exec(finished[0]!.besides ?? '') ?? [];
  expect([Number(left) > 70, top, faults]).toEqual([true, '0', []]);
});

it('takes a photo of several that was right as it was, where the owner is told so, and never all of them', async () => {
  const files = ['sample-product-mug.jpg', 'sample-product-bowl.jpg', 'sample-product-vase.jpg'], old = picture(40, 30, (x) => (x < 10 ? clay : table)), now = picture(40, 30, (x) => (x < 10 ? clay : blue)), as = (name: string, one: Pixels): object => ({ kind: 'picture', name, width: 40, height: 30, bytes: new Uint8Array(one.data) });
  const faultsOf = async (say: string, ...results: object[]): Promise<string[]> => (await faultsIn({ answer: { did: 'done', say, value: null }, printed: '', results } as unknown as ProgramBoxOutcome, { wish: 'give all three the blue background of the vase photo', files, photo: () => Promise.resolve(old), lists: '', memory: newMemory() })).faults.map(({ never, why }) => `${never ? 'never ' : ''}${why}`);
  const mug = as('sample-product-mug-new.jpg', now), bowl = as('sample-product-bowl-new.jpg', now), vase = as('sample-product-vase-new.jpg', old), stays = 'Mug and bowl stand on blue now. The vase already had this background, so it was left as it is.';
  expect(await faultsOf(stays, mug, bowl, vase)).toEqual([]);
  expect(await faultsOf(stays, mug, bowl)).toEqual([]);
  // A photo that is not named, or only said to be done, is one that was forgotten.
  expect(await faultsOf('Mug, bowl and vase stand on blue now.', mug, bowl, vase)).toEqual([expect.stringMatching(/^never It is the given photo as it was/u)]);
  expect(await faultsOf('Mug and bowl stand on blue now.', mug, bowl)).toHaveLength(1);
  expect(await faultsOf('The mug, the bowl and the vase were left as they were.', as('sample-product-mug-new.jpg', old), as('sample-product-bowl-new.jpg', old), vase)).toHaveLength(3);
});

it('says of each picture that it is one of several, also where the others were handed in before; of the only one of three photos it says nothing', async () => {
  const files = ['mug.jpg', 'bowl.jpg', 'vase.jpg'], old = picture(40, 30, () => table), as = (name: string): object => ({ kind: 'picture', name, width: 40, height: 30, bytes: new Uint8Array(picture(40, 30, () => blue).data) });
  const told = async (results: object[], carried: object[] = []): Promise<boolean[]> => (await faultsIn({ answer: { did: 'done', say: '', value: null }, printed: '', results } as unknown as ProgramBoxOutcome, { wish: 'All on blue', files, photo: () => Promise.resolve(old), lists: '', memory: newMemory(), carried: carried as never })).finished.map(({ besides = '' }) => besides.includes(`one of ${(results.length + carried.length).toString()} finished pictures`));
  expect(await told([as('mug-new.jpg'), as('bowl-new.jpg')])).toEqual([true, true]);
  expect(await told([as('mug-new.jpg')], [as('bowl-new.jpg'), as('vase-new.jpg')])).toEqual([true]);
  expect(await told([as('mug-new.jpg')])).toEqual([false]);
});

const clearOf = (at: (p: number) => readonly number[]): Pixels => { const data = new Uint8ClampedArray(40 * 30 * 4); for (let p = 0; p < 1200; p += 1) if (p % 4 === 0) data.set([...at(p), 255], p * 4); return { width: 40, height: 30, data }; };
it('asks for no finished picture of a logo that a program lays onto the photos, and never passes over a cut-out that has none', async () => {
  const old = picture(40, 30, () => table), logo = clearOf(() => [28, 32, 44]), product = clearOf((p) => [p % 251, (p * 7) % 253, (p * 13) % 241]), as = (name: string): object => ({ kind: 'picture', name, width: 40, height: 30, bytes: new Uint8Array(picture(40, 30, () => blue).data) });
  const of = async (programs: string, clear: Pixels, made = ['mug-new.jpg', 'bowl-new.jpg'], files = ['mug.jpg', 'bowl.jpg', 'olmo.png']): Promise<readonly [number, readonly string[]]> => { const { faults, used } = await faultsIn({ answer: { did: 'done', say: '', value: null }, printed: '', results: made.map(as) } as unknown as ProgramBoxOutcome, { wish: 'Our logo on each photo, all on blue', files, photo: (name) => Promise.resolve(name.endsWith('.png') ? clear : old), lists: '', memory: newMemory(), programs }); return [faults.filter(({ why }) => /no finished picture|are finished/u.test(why)).length, used]; };
  expect(await of("photos.each((one) => one.place('olmo.png', {at: 'bottom right'}))", logo)).toEqual([0, []]);
  // Code of its own works with it: that it has no picture is told. A photographed thing is missed whatever was done with it, or told where it was laid onto another.
  expect(await of("const mark = await readPicture('olmo.png'); photo.change((r, g, b, a) => [mark.data[0], g, b, a]);", logo)).toEqual([0, ['olmo.png']]);
  expect(await of("const jug = await readPicture('olmo.png'); photo.change((r, g, b, a) => [jug.data[0], g, b, a]);", product)).toEqual([1, []]);
  expect(await of("photos.each((one) => one.place('olmo.png'))", product)).toEqual([0, ['olmo.png']]);
  for (const program of ["photos.ground('#3c64aa')", "for (const n of ['mug.jpg', 'bowl.jpg', 'olmo.png']) open(n).ground('#3c64aa').save();", "const jug = await open('olmo.png'); jug.ground('#3c64aa').save();", "const jug = await open('olmo.png');"]) expect([program, await of(program, logo)]).toEqual([program, [1, []]]);
  expect((await of("photos.place('olmo.png')", logo, ['mug-new.jpg']))[0]).toBe(1);
  // Cut-outs alone are the things for sale.
  expect((await of("open('cup.png').place('jug.png')", logo, ['cup-new.png', 'jug-new.png'], ['cup.png', 'jug.png', 'pot.png']))[0]).toBe(1);
});

it('holds a picture against a square, a white ground and a format that the wish names of the picture itself, and against no word that means something else', () => {
  const white = { ground: '#ffffff' }, square = { shape: [1, 1] };
  for (const wish of ['Make it square', 'Make them all square, please', 'a square picture of the mug', 'Crop the photo square and brighten it', 'Square, with the mug in the middle.']) expect([wish, namedIn(wish)]).toEqual([wish, square]);
  for (const wish of ['The mug on plain white', 'Put it on a pure white background', 'Make the background white.', 'The bag on white, please', 'white background, logo small bottom right']) expect([wish, namedIn(wish)]).toEqual([wish, white]);
  for (const wish of ['All six on an off white background.', 'On a warm white background', 'The background in off-white', 'The square box in green', 'Make the square box green', 'The mug on white marble', 'on a white table', 'We open 9:30, write that on it', 'Write 2 to 1 on the sign', 'The white candle in dark red', 'Put it in the square tin']) expect([wish, namedIn(wish)]).toEqual([wish, {}]);
  expect([namedIn('Crop it 5 to 4'), namedIn('a 2:1 format'), namedIn('with a transparent background')]).toEqual([{ shape: [5, 4] }, { shape: [2, 1] }, { ground: 'clear' }]);
});

it('sends back a picture that is not square or not on white where that was asked for, and tells whoever looks where it is so', async () => {
  const of = async (wish: string, now: Pixels): Promise<readonly [readonly string[], boolean]> => { const { faults, finished } = await faultsIn({ answer: { did: 'done', say: '', value: null }, printed: '', results: [{ kind: 'picture', name: 'mug-new.jpg', width: now.width, height: now.height, bytes: new Uint8Array(now.data) }] } as unknown as ProgramBoxOutcome, { wish, files: ['mug.jpg'], photo: () => Promise.resolve(picture(40, 30, () => table)), lists: '', memory: newMemory() }); return [faults.map(({ why }) => why), finished[0]!.besides?.includes('certain') === true]; };
  const on = (width: number, height: number, ground: readonly number[]): Pixels => picture(width, height, (x, y) => (x > 12 && x < 24 && y > 8 && y < 20 ? clay : ground)), pure = [255, 255, 255], cream = [246, 244, 238];
  expect(await of('Make it square', on(40, 30, table))).toEqual([[expect.stringContaining('is not 1 to 1')], false]);
  expect(await of('Make it square', on(40, 40, table))).toEqual([[], true]);
  expect(await of('The mug on plain white', on(40, 30, cream))).toEqual([[expect.stringContaining('is not #ffffff')], false]);
  expect(await of('The mug on plain white', on(40, 30, pure))).toEqual([[], true]);
  expect(await of('The mug on an off white background.', on(40, 30, cream))).toEqual([[], false]);
  expect((await of('The mug on cream, 1:1.', on(40, 30, cream)))[0]).toEqual([expect.stringContaining('is not 1 to 1')]);
});

it('holds back a photo that nobody changed, whatever its file is called and however it is pressed', async () => {
  const old = picture(40, 30, () => table), of = async (wish: string, name: string, quality: number | null): Promise<readonly (true | undefined)[]> => (await faultsIn({ answer: { did: 'done', say: 'The mug is blue now.', value: null }, printed: '', results: [{ kind: 'picture', name, width: 40, height: 30, quality, bytes: new Uint8Array(old.data) }] } as unknown as ProgramBoxOutcome, { wish, files: ['IMG_0042.jpg'], photo: () => Promise.resolve(old), lists: '', memory: newMemory() })).faults.map(({ never }) => never);
  for (const [name, quality] of [['mug.jpg', null], ['blue.jpg', null], ['IMG_0042-new.jpg', 90], ['mug.png', 60]] as const) expect([name, await of('The mug in blue, as png', name, quality)]).toEqual([name, [true]]);
});
