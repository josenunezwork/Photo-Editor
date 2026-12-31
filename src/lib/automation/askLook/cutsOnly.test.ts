import { expect, it, vi } from 'vitest';

import { blank } from '@/lib/automation/askChain/picture';
import type { ModelAsk } from '@/lib/automation/askChain/types';

import { AGAIN, isCutsOnly } from './cutsOnly';
import { EDGES_PAGE, lastLook } from './edges';
import type { Doubt, Finished } from './look';

const BAGS = "const photo = await readPicture('a.png');\nconst left = await cutOut(photo, 'the left bag', seen(photo, [18, 209, 262, 640]));\nconst right = await cutOut(photo, 'the right bag, to recolor(it) later', seen(photo, [257, 84, 506, 586]));\nsavePicture(newGround(photo, [left, right], '#ffffff'), 'white.png');\nconst sides = [...new Set([left, right].flatMap((one) => one.cutOff ?? []))];\nconsole.log(sides);\nanswer({say: 'Both bags stand on white.', did: 'done'});";

it('knows a program that only cuts things out and lays them on a plain ground, whatever its words speak of', () => {
  expect([BAGS, BAGS.replace('newGround(photo, [left, right]', 'newGround(photo, arrange([left, right], {columns: 2})')].map(isCutsOnly)).toEqual([true, true]);
  const more = ["savePicture(recolor(photo, left, '#aa0000'), 'red.png');", 'photo.data[0] = 7;', "const done = await imagine(photo, 'a table');", 'const back = await clear(photo, left);', "const own = traced(photo, 'the bag', [[1, 1], [9, 1], [9, 9]]);", "const rough = await cutOut(photo, 'the bag', [1, 1, 9, 9], {rough: true});"].map((line) => `${BAGS}\n${line}`);
  expect([...more, BAGS.replace('newGround', 'withGround'), "savePicture(fixLight(await readPicture('a.png')), 'b.png');"].map(isCutsOnly)).toEqual(Array.from({ length: 8 }, () => false));
});

const wall = blank(400, 300); wall.data.fill(255);
const photo = blank(400, 300); photo.data.fill(120).forEach((_, n) => { if (n % 4 === 3) photo.data[n] = 255; });
for (let y = 100; y < 200; y += 1) for (let x = 150; x < 250; x += 1) { photo.data.set([20, 20, 20, 255], (y * 400 + x) * 4); wall.data.set([20, 20, 20, 255], (y * 400 + x) * 4); }
const finished = { name: 'white.png', now: wall, before: photo, given: null, known: '' } as unknown as Finished, place = { box: { left: 140, top: 90, right: 180, bottom: 130 }, before: null, now: blank(4, 4), signs: [] } as unknown as Doubt['place'];

it('follows no edge again that each cut was looked at along, and says of what is left whether the person can live with it', async () => {
  const small = vi.fn((_question: Omit<ModelAsk, 'model'>) => Promise.resolve('{"faults": []}'));
  const told = async (again: unknown, isCuts: boolean): Promise<readonly Doubt[] | null> => {
    const first = Promise.resolve({ name: 'white.png', doubts: [{ place, why: 'A strip of another bag.' }, { place: null, why: 'One bag is missing.', isMissed: true as const }], close: { places: [], isPair: true, ground: null } });
    const large = ({ page }: Omit<ModelAsk, 'model'>): Promise<string> => { expect(page.includes(AGAIN)).toBe(isCuts); return Promise.resolve(JSON.stringify(page.includes('"flaw"') ? { pieces: [{ see: 'A thin strip at the top.', flaw: 'plain', again }] } : { steps: [{ see: 'Only one bag is there.', done: false, again: true }] })); };
    return (await lastLook('Both on white', finished, first, 1, small, large, isCuts)).doubts;
  };
  expect((await told(false, true))?.map(({ isSlight, why }) => [why, isSlight])).toEqual([['Only one bag is there.', undefined], ['A thin strip at the top.', true]]);
  expect(small.mock.calls.some(([{ page }]) => page === EDGES_PAGE)).toBe(false);
  // Whoever does not say that they can live with it, cannot.
  expect((await told(true, true))?.some(({ isSlight }) => isSlight)).toBe(false);
  expect((await told(undefined, true))?.some(({ isSlight }) => isSlight)).toBe(false);
});

it('follows every edge where more was done than that, and no fault is small there', async () => {
  const pages: string[] = [], first = Promise.resolve({ name: 'white.png', doubts: [], close: { places: [], isPair: true, ground: null } });
  const end = await lastLook('In red', finished, first, 1, ({ page, pictures }) => { pages.push(page); return Promise.resolve(JSON.stringify(page === EDGES_PAGE ? { pieces: pictures.slice(2).map(() => ({ fault: 'rim', sure: 90, where: 'a line' })) } : { faults: [] })); }, ({ pictures }) => Promise.resolve(JSON.stringify({ pieces: pictures.slice(2).map(() => ({ see: 'A line.', flaw: 'plain', again: false })) })));
  expect([pages.includes(EDGES_PAGE), end.doubts!.length > 0, end.doubts!.some(({ isSlight }) => isSlight)]).toEqual([true, true, false]);
});
