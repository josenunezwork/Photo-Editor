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

const clearOf = (at: (p: number) => readonly number[]): Pixels => { const data = new Uint8ClampedArray(40 * 30 * 4); for (let p = 0; p < 1200; p += 1) if (p % 4 === 0) data.set([...at(p), 255], p * 4); return { width: 40, height: 30, data }; };
it('sends nothing back for a logo that a program laid onto the photos, and sends back for a cut-out that it forgot, also where the line for it is commented out', async () => {
  const old = picture(40, 30, () => table), logo = clearOf(() => [28, 32, 44]), product = clearOf((p) => [p % 251, (p * 7) % 253, (p * 13) % 241]), as = (name: string): object => ({ kind: 'picture', name, width: 40, height: 30, bytes: new Uint8Array(picture(40, 30, () => blue).data) });
  const of = async (programs: string, clear: Pixels, made = ['mug-new.jpg', 'bowl-new.jpg'], files = ['mug.jpg', 'bowl.jpg', 'olmo.png']): Promise<number> => (await faultsIn({ answer: { did: 'done', say: '', value: null }, printed: '', results: made.map(as) } as unknown as ProgramBoxOutcome, { wish: 'Our logo on each photo, all on blue', files, photo: (name) => Promise.resolve(name.endsWith('.png') ? clear : old), lists: '', memory: newMemory(), programs })).faults.filter(({ why }) => /no finished picture|are finished/u.test(why)).length;
  expect(await of("photos.each((one) => one.place('olmo.png', {at: 'bottom right'}))", logo)).toBe(0);
  expect(await of("const mark = await readPicture('olmo.png'); photo.change((r, g, b, a) => [mark.data[0], g, b, a]);", logo)).toBe(0);
  expect(await of("const jug = await readPicture('olmo.png'); photo.change((r, g, b, a) => [jug.data[0], g, b, a]);", product)).toBe(1);
  for (const program of ["photos.ground('#3c64aa')", "// photo.place('olmo.png')\nphotos.ground('#3c64aa')", "/* one.place('olmo.png') */ photos.ground('#3c64aa')", "for (const n of ['mug.jpg', 'bowl.jpg', 'olmo.png']) open(n).ground('#3c64aa').save();", "const jug = await open('olmo.png'); jug.ground('#3c64aa').save();", "const jug = await readPicture('olmo.png'); savePicture(newGround(jug, jug, '#3c64aa'), 'x.png');", "const jug = await open('olmo.png');"]) expect([program, await of(program, logo)]).toEqual([program, 1]);
  expect(await of("photos.place('olmo.png')", logo, ['mug-new.jpg'])).toBe(1);
  // Cut-outs alone are the things for sale.
  expect(await of("open('cup.png').place('jug.png')", logo, ['cup-new.png', 'jug-new.png'], ['cup.png', 'jug.png', 'pot.png'])).toBe(1);
});

it('sends nothing back for what it reads out of a word of the wish, whatever came', async () => {
  const wishes = ['Change the mug to white', 'Recolor the mug from brown to white.', 'The mug in blue with white and gray stripes', 'Turn the mug to pure white, keep the table', 'Cambia la taza a blanco', 'Put our logo in a square, top left', 'The square box in green', 'The mug on white marble', 'On an off white background', 'We open 9:30, write that on it', 'Make the white background blue', 'A square of chocolate beside the mug', 'Make it square', 'The mug on plain white', 'Make the transparent bottle blue', 'Put a ribbon on it, red, #C81E28', 'Print SALE on white paper, #FF0000'];
  for (const wish of wishes) expect([wish, (await faultsIn({ answer: { did: 'done', say: '', value: null }, printed: '', results: [{ kind: 'picture', name: 'mug-new.jpg', width: 40, height: 30, bytes: new Uint8Array(picture(40, 30, (x) => (x < 20 ? clay : blue)).data) }] } as unknown as ProgramBoxOutcome, { wish, files: ['mug.jpg'], photo: () => Promise.resolve(picture(40, 30, () => table)), lists: '', memory: newMemory() })).faults]).toEqual([wish, []]);
});

it('gives whoever looks the measures of the sides and the edges, and never a word on whether they are right or to be passed over', async () => {
  const of = async (wish: string, now: Pixels): Promise<string> => (await faultsIn({ answer: { did: 'done', say: '', value: null }, printed: '', results: [{ kind: 'picture', name: 'mug-new.jpg', width: now.width, height: now.height, bytes: new Uint8Array(now.data) }] } as unknown as ProgramBoxOutcome, { wish, files: ['mug.jpg'], photo: () => Promise.resolve(picture(40, 30, () => table)), lists: '', memory: newMemory() })).finished[0]!.besides ?? '';
  const gray = await of('Make it square, on a cream background', picture(40, 40, () => [128, 128, 128])), half = await of('The mug on plain white', picture(40, 30, (x) => (x < 10 ? table : [255, 255, 255])));
  expect(gray).toMatch(/40 × 40 px, exactly square\. Along its four edges: 100 % exactly #808080\./u);
  expect(half).toMatch(/1\.33 times as wide as high\. Along its four edges: 6\d % exactly #ffffff, 3\d % exactly #786e64\. No part of it is see-through\. 3\d % of its edges are as they were in the photo\./u);
  // One speck of another white first: the color is the one that the edges have.
  expect(await of('The mug on white', picture(90, 90, (x, y) => (x + y ? [255, 255, 255] : [250, 250, 250])))).toContain('100 % about #ffffff');
  for (const said of [gray, half]) expect(said).not.toMatch(/\bno fault\b|say nothing|do not|never|\bright\b|asked for in so many words/iu);
});
