import { expect, it, vi } from 'vitest';

import { blank } from '@/lib/automation/askChain/picture';
import type { ModelAsk } from '@/lib/automation/askChain/types';

import { isCutsOnly } from '@/lib/automation/programBox/isCutsOnly';

import { AGAIN } from './cutsOnly';
import { EDGES_PAGE, lastLook } from './edges';
import type { Doubt, Finished } from './look';

const BAGS = "const photo = await readPicture('a.png');\nconst left = await cutOut(photo, 'the left bag', seen(photo, [18, 209, 262, 640]));\nconst right = await cutOut(photo, 'the right bag, to recolor(it) later', seen(photo, [257, 84, 506, 586]));\nsavePicture(newGround(photo, [left, right], '#ffffff'), 'white.png');\nconst sides = [...new Set([left, right].flatMap((one) => one.cutOff ?? []))];\nconsole.log(sides);\nanswer({say: 'Both bags stand on white.', did: 'done'});";

it('knows a program that only cuts things out and lays them on a plain ground, whatever its words speak of', () => {
  expect([BAGS, BAGS.replace('newGround(photo, [left, right]', 'newGround(photo, arrange([left, right], {columns: 2})')].map(isCutsOnly)).toEqual([true, true]);
  const more = ["savePicture(recolor(photo, left, '#aa0000'), 'red.png');", 'photo.data[0] = 7;', "const done = await imagine(photo, 'a table');", 'const back = await clear(photo, left);', "const own = traced(photo, 'the bag', [[1, 1], [9, 1], [9, 9]]);", "const rough = await cutOut(photo, 'the bag', [1, 1, 9, 9], {rough: true});"].map((line) => `${BAGS}\n${line}`);
  expect([...more, BAGS.replace('newGround', 'withGround'), "savePicture(fixLight(await readPicture('a.png')), 'b.png');"].map(isCutsOnly)).toEqual(Array.from({ length: 8 }, () => false));
  // In a line, too, but not of what was found before: at that cut nobody has looked.
  expect(["photo.find('the jar with its lid', [10, 10, 90, 90]).ground('#ffffff', {size: '1:1'}).save('jar.png')", "found[1].ground('#ffffff')", "photo.find('the jar', [10, 10, 90, 90]).color('#1f4d3a').ground('#ffffff')", "photo.find('the jar', [10, 10, 90, 90]).color('#1f4d3a')", "found[1].join(photo.find('the lid', [1, 1, 9, 9])).ground('#ffffff')"].map(isCutsOnly)).toEqual([true, false, false, false, false]);
});

const wall = blank(400, 300); wall.data.fill(255);
const photo = blank(400, 300); photo.data.fill(120).forEach((_, n) => { if (n % 4 === 3) photo.data[n] = 255; });
for (let y = 100; y < 200; y += 1) for (let x = 150; x < 250; x += 1) { photo.data.set([20, 20, 20, 255], (y * 400 + x) * 4); wall.data.set([20, 20, 20, 255], (y * 400 + x) * 4); }
const finished = { name: 'white.png', now: wall, before: photo, given: null, known: '' } as unknown as Finished, place = { box: { left: 140, top: 90, right: 180, bottom: 130 }, before: null, now: blank(4, 4), signs: [] } as unknown as Doubt['place'];

it('follows no edge again that each cut was looked at along, and says of what is left whether the person can live with it', async () => {
  const small = vi.fn((_question: Omit<ModelAsk, 'model'>) => Promise.resolve('{"faults": []}'));
  const told = async (again: unknown, isCuts: boolean, flaw = 'plain'): Promise<readonly Doubt[] | null> => {
    const first = Promise.resolve({ name: 'white.png', doubts: [{ place, why: 'A strip of another bag.' }, { place: null, why: 'One bag is missing.', isMissed: true as const }], close: { places: [], isPair: true, ground: null } });
    const large = ({ page }: Omit<ModelAsk, 'model'>): Promise<string> => { expect(page.includes(AGAIN)).toBe(isCuts); return Promise.resolve(JSON.stringify(page.includes('"flaw"') ? { pieces: [{ see: 'A thin strip at the top.', flaw, again }] } : { steps: [{ see: 'Only one bag is there.', done: false, again: 'wish' }] })); };
    return (await lastLook('Both on white', finished, first, 1, small, large, isCuts)).doubts;
  };
  expect((await told('no', true))?.map(({ isSlight, why }) => [why, isSlight])).toEqual([['Only one bag is there.', undefined], ['A thin strip at the top.', true]]);
  expect(small.mock.calls.some(([{ page }]) => page === EDGES_PAGE)).toBe(false);
  // Only a named reason begins a new picture. A word that is none of them is told to the person, and so is what is hard to see.
  const slight = async (...given: Parameters<typeof told>): Promise<unknown> => (await told(...given))?.at(-1)?.isSlight;
  expect(await Promise.all(['part', 'other', 'ground', 'wish'].map((one) => slight(one, true)))).toEqual([undefined, undefined, undefined, undefined]);
  expect(await Promise.all([undefined, true, 'maybe'].map((one) => slight(one, true)))).toEqual([true, true, true]);
  // One that is hard to see begins nothing, whatever is said of it, and is told.
  expect((await told('part', true, 'slight'))?.map(({ isFaint, why }) => [why, isFaint])).toEqual([['Only one bag is there.', undefined], ['A thin strip at the top.', true]]);
});

it('begins no new picture of a cut-out for remarks that nobody has decided about, but never lets a missing thing pass for small', async () => {
  const first = (): Promise<never> => Promise.resolve({ name: 'white.png', doubts: [{ place, why: 'A strip of another bag.' }, { place: null, why: 'One bag is missing.', isMissed: true as const }], close: { places: [], isPair: true, ground: null } } as never);
  const end = async (isCuts: boolean): Promise<unknown> => (await lastLook('Both on white', finished, first(), 1, () => Promise.resolve('{"faults": []}'), () => Promise.resolve('no answer'), isCuts)).doubts?.map(({ isSlight, why }) => [why, isSlight]);
  expect(await end(true)).toEqual([['One bag is missing.', undefined], ['A strip of another bag.', true]]);
  expect(await end(false)).toEqual([['One bag is missing.', undefined], ['A strip of another bag.', undefined]]);
});

it('follows every edge where more was done than that, and no fault is small there', async () => {
  const pages: string[] = [], first = Promise.resolve({ name: 'white.png', doubts: [], close: { places: [], isPair: true, ground: null } });
  const end = await lastLook('In red', finished, first, 1, ({ page, pictures }) => { pages.push(page); return Promise.resolve(JSON.stringify(page === EDGES_PAGE ? { pieces: pictures.slice(2).map(() => ({ fault: 'rim', sure: 90, where: 'a line' })) } : { faults: [] })); }, ({ pictures }) => Promise.resolve(JSON.stringify({ pieces: pictures.slice(2).map(() => ({ see: 'A line.', flaw: 'plain', again: false })) })));
  expect([pages.includes(EDGES_PAGE), end.doubts!.length > 0, end.doubts!.some(({ isSlight }) => isSlight)]).toEqual([true, true, false]);
});
