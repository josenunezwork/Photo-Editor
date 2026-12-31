import { expect, it } from 'vitest';

import type { Box, Pixels } from '@/lib/automation/askChain/types';
import { newMemory, type Memory, type Step } from '@/lib/automation/askRoad/passes';
import type { ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';

import { faultsIn } from './handOver';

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

it('asks for no finished picture of a logo that went onto the photos, and still for a cut-out that no program names', async () => {
  const files = ['mug.jpg', 'bowl.jpg', 'olmo.png'], old = picture(40, 30, () => table), clear: Pixels = { width: 40, height: 30, data: new Uint8ClampedArray(40 * 30 * 4).fill(90).map((one, at) => (at % 4 === 3 && at % 16 !== 3 ? 0 : one)) }, as = (name: string): object => ({ kind: 'picture', name, width: 40, height: 30, bytes: new Uint8Array(picture(40, 30, () => blue).data) });
  const missing = async (programs: string, given: readonly string[], ...results: object[]): Promise<string[]> => (await faultsIn({ answer: { did: 'done', say: '', value: null }, printed: '', results } as unknown as ProgramBoxOutcome, { wish: 'Our logo small on each photo, all on blue', files: given, photo: (name) => Promise.resolve(name.endsWith('.png') ? clear : old), lists: '', memory: newMemory(), programs })).faults.map(({ why }) => why).filter((why) => why.includes('no finished picture') || why.includes('are finished'));
  expect(await missing("photos.place('olmo.png')", files, as('mug-new.jpg'), as('bowl-new.jpg'))).toEqual([]);
  expect(await missing("photos.place('olmo.png')", files.slice(1), as('bowl-new.jpg'))).toEqual([]);
  expect(await missing("photos.place('olmo.png')", files, as('mug-new.jpg'))).toHaveLength(1);
  expect(await missing('photos.ground(blue)', files, as('mug-new.jpg'), as('bowl-new.jpg'))).toHaveLength(1);
  // Cut-outs alone are the things for sale.
  expect(await missing("open('cup.png'), open('jug.png')", ['cup.png', 'jug.png', 'pot.png'], as('cup-new.png'), as('jug-new.png'))).toHaveLength(1);
});

it('holds a picture against the format in numbers and the ground in numbers, and against no color in words', async () => {
  const cream = picture(40, 30, (x) => (x < 10 ? clay : [246, 244, 238])), of = async (wish: string): Promise<string[]> => (await faultsIn({ answer: { did: 'done', say: '', value: null }, printed: '', results: [{ kind: 'picture', name: 'mug-new.jpg', width: 40, height: 30, bytes: new Uint8Array(cream.data) }] } as unknown as ProgramBoxOutcome, { wish, files: ['mug.jpg'], photo: () => Promise.resolve(picture(40, 30, () => table)), lists: '', memory: newMemory() })).faults.map(({ why }) => why);
  expect(await of('The mug on an off white background.')).toEqual([]);
  expect(await of('The mug on white marble, we open 9:30.')).toEqual([]);
  expect(await of('The mug on a background in #ffffff.')).toEqual([expect.stringContaining('is not #ffffff')]);
  expect(await of('The mug on cream, 1:1.')).toEqual([expect.stringContaining('is not 1 to 1')]);
  expect(await of('The mug with a transparent background, 1200 x 1200.')).toHaveLength(2);
});

it('lets a file of the same pixels go that is lighter, or has the format or the name they asked for, and still holds back a photo that nobody changed', async () => {
  const old = picture(40, 30, () => table), of = async (wish: string, name: string, quality: number | null = null): Promise<[string[], boolean]> => {
    const { faults, finished } = await faultsIn({ answer: { did: 'done', say: '', value: null }, printed: '', results: [{ kind: 'picture', name, width: 40, height: 30, quality, bytes: new Uint8Array(old.data) }] } as unknown as ProgramBoxOutcome, { wish, files: ['mug.jpg'], photo: () => Promise.resolve(old), lists: '', memory: newMemory() });
    return [faults.map(({ why }) => why), finished[0]!.besides?.includes('only the file is another one') === true];
  };
  expect(await of('jpg, unter 500 KB, alle Pixel behalten', 'mug-new.jpg', 71)).toEqual([[], true]);
  expect(await of('The same as a PNG, please', 'mug-new.png')).toEqual([[], true]);
  expect(await of('Call it cup-front.jpg', 'cup-front.jpg')).toEqual([[], true]);
  for (const name of ['mug-new.jpg', 'mug-new.png', 'cup.jpg']) expect(await of('Make it a bit lighter', name)).toEqual([[expect.stringContaining('as it was')], false]);
});
