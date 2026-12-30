import { readFileSync } from 'node:fs';

import { expect, it } from 'vitest';

import { run } from '@/lib/automation/askRoad/kitRun.harness';
import { photoChains, type ChainCommands } from '@/lib/automation/programBox/kit/photoChain';
import { cut, fill, type Picture } from '@/lib/automation/programBox/kit/pictures';
import type { ProgramBoxTools } from '@/lib/automation/programBox/programBoxRun';
import { fixLight } from '@/lib/automation/programBox/kit/fixLight';
import { seen } from '@/lib/automation/programBox/kit/photoTools';

import { CHAIN_EXAMPLES, chainPage } from './chainPage';

const KIT = 'src/lib/automation/programBox/kit/', page = ['PAGE.md', 'PHOTO.md'].map((name) => readFileSync(KIT + name, 'utf8').trim()).join('\n\n');
const makeFunction = (async () => undefined).constructor as new (...text: string[]) => (...values: unknown[]) => Promise<unknown>;

/** The real light and places; each other command leaves a photo as it is and notes that it was called. */
async function runLine(line: string, photos: readonly string[] = ['a.jpg'], more: object = {}): Promise<{ calls: string[]; saved: [string, Picture][]; said: string[] }> {
  const photo = fill(1280, 960, '#808080'), calls: string[] = [], saved: [string, Picture][] = [], said: string[] = [];
  const same = (name: string) => (of: Picture): Picture => { calls.push(name); return of; }, thing = (name: string) => (): Picture => { calls.push(name); return { ...fill(200, 300, '#404040'), left: 300, top: 200 }; };
  const kit = {
    files: { photos }, readPicture: (name: string) => Promise.resolve(name ? photo : null), savePicture: (picture: Picture, name: string) => { saved.push([name, picture]); }, answer: ({ say }: { say: string }) => { said.push(say); }, seen,
    cutOut: () => Promise.resolve(thing('cutOut')()), traced: thing('traced'), partOf: thing('partOf'), recolor: same('recolor'), newGround: same('newGround'), clear: (of: Picture) => Promise.resolve(same('clear')(of)), printOn: same('printOn'), write: same('write'), reword: same('reword'), turn: same('turn'), fixLight, cut,
    newFile: ({ height, width }: { width: number; height: number }) => ({ add: (_: Picture, { name }: { name: string }) => { calls.push(name); }, draw: () => fill(width, height, '#ffffff') }), fill, stand: (of: Picture) => of, shadow: (of: Picture) => of, tallest: () => 2000, ...more,
  } as unknown as ChainCommands, { end, names } = photoChains(kit);
  await new makeFunction(...Object.keys(names), `"use strict";${line}`)(...Object.values(names));
  await end(() => false);
  return { calls, saved, said };
}

it('every example of the page is a whole program: it saves what it made and says one answer', async () => {
  for (const [wish, line] of CHAIN_EXAMPLES) {
    const { saved, said } = await runLine(line, wish.startsWith('All') ? ['a.jpg', 'b.jpg'] : ['a.jpg']);
    expect([wish, saved.length > 0, said.length]).toEqual([wish, true, 1]);
  }
});

it('a line changes nothing outside of the place it is for', async () => {
  const { saved: [[, { data }]] } = await runLine('photo.only([100, 100, 200, 200]).light(-0.8)') as unknown as { saved: [[string, Picture]] };
  const at = (x: number, y: number): number => data[(y * 1280 + x) * 4]!;
  expect([at(199, 300), at(401, 300), at(300, 199), at(300, 401)]).toEqual([128, 128, 128, 128]);
  expect(at(300, 300)).toBeLessThan(110);
});

it('a logo that lies beside the photo is no photo of the wish', async () => {
  for (const line of ["photo.print('logo.png', [[100, 100], [200, 100], [200, 200], [100, 200]], {on: 'cloth'})", "photos.forEach((one) => one.print('logo.png', [[100, 100], [200, 100], [200, 200], [100, 200]]))"]) expect((await runLine(line, ['logo.png', 'bag.jpg'])).saved.map(([name]) => name)).toEqual(['bag-new.jpg']);
});

it('a thing that the photo ends at the bottom stands on that edge of a new picture', async () => {
  const stood = async (cutOff: readonly string[], then = ''): Promise<[Record<string, number>, string[]]> => {
    let where = {};
    const { calls } = await runLine("photo.find('the pouch', [10, 10, 90, 90]).ground('#f6c445', {width: 1600, height: 1600})" + then, ['a.jpg'], { cutOut: () => Promise.resolve({ ...fill(200, 300, '#404040'), cutOff }), stand: (of: Picture, how: object) => { where = how; return of; } });
    return [where, calls];
  };
  expect(await stood([])).toEqual([{ centerX: 800, foot: 1424, height: 1248 }, ['Ground', 'Shadow', 'Thing']]);
  expect((await stood(['bottom']))[0]).toEqual({ centerX: 800, foot: 1600, height: 1248 });
  // Room for words above it.
  expect((await stood([], ".write('New', {as: 'badge'})"))[0]).toEqual({ centerX: 800, foot: 1488, height: 1056 });
});

const noTools = { answer: () => Promise.reject(new Error('nobody is asked')) } as unknown as ProgramBoxTools;
const made = async (program: string): Promise<{ readonly width: number; readonly data: Uint8Array }> => { const [first] = (await run(program, noTools, ['a.jpg'])).results as unknown as [{ readonly width: number; readonly bytes: Uint8Array }]; return { width: first.width, data: first.bytes }; };

it('a thing keeps the color it was given when it comes on a new ground', async () => {
  const { data, width } = await made("photo.find('the square', [[20, 15], [60, 15], [60, 45], [20, 45]]).color('#2f6b46').ground('#ffffff', {on: false})"), at = (x: number, y: number): number[] => [...data.slice((y * width + x) * 4, (y * width + x) * 4 + 3)];
  expect(at(5, 5)).toEqual([255, 255, 255]);
  const [red, green] = at(40, 30) as [number, number];
  expect(green - red).toBeGreaterThan(25);
});

it('a turned photo keeps its shape and has no empty corners', async () => {
  const { data, width } = await made('photo.turn(5)'), height = data.length / 4 / width;
  expect(Math.abs(width / height - 80 / 60)).toBeLessThan(0.04);
  expect([width > 60, data.every((value, at) => at % 4 < 3 || value === 255)]).toEqual([true, true]);
});

it('`photo` is the photo for a command, too, where the program has read none', async () => {
  const { width } = await made("savePicture(cut(photo, {left: 0, top: 0, right: 30, bottom: 30}), 'b.png'); answer({say: 'x'})");
  expect(width).toBe(30);
  const { width: own } = await made("const photo = fill(12, 12, '#ffffff'); savePicture(photo, 'b.png'); answer({say: 'x'})");
  expect(own).toBe(12);
});

it('words stay off the thing that the line is for, and ask for `keep` where there is none', async () => {
  let keep: unknown;
  await runLine("photo.find('the vase', [10, 10, 90, 90]).write('New', {as: 'badge'})", ['a.jpg'], { write: (of: Picture, _: string, how: { keep: unknown }) => { ({ keep } = how); return of; } });
  expect(keep).toMatchObject([{ width: 200, left: 300 }]);
  await expect(runLine("photo.write('New', {as: 'badge'})")).rejects.toThrow('needs `keep`');
});

it('a line that does nothing, or names a photo among several by `photo`, stops and says what to write', async () => {
  await expect(runLine("photo.find('the jar', [10, 10, 90, 90])")).rejects.toThrow('does nothing with it');
  await expect(runLine('photo.light(0.4)', ['a.jpg', 'b.jpg'])).rejects.toThrow("open('a.jpg')");
  await expect(runLine('photo.color("#2f6b46")')).rejects.toThrow('needs to know of what');
});

it('a color is looked for on the thing that was found, else in its own place, else everywhere', async () => {
  const where: unknown[] = [], partOf = (of: Picture, place: unknown): Picture => { where.push(place); return { ...of, width: 1280 }; };
  for (const line of ["find('the shoe', [10, 10, 90, 90]).part('#3d6fa8')", "find('the shoe', [10, 10, 90, 90]).part('#3d6fa8', [10, 20, 30, 40])", "part('#3d6fa8')"]) await runLine(`photo.${line}.color('#b3272d')`, ['a.jpg'], { partOf });
  expect(where).toMatchObject([{ width: 200, left: 300 }, [20, 40, 60, 80], null]);
});

it('says what it changed, not what the words for the cut named besides', async () => {
  expect((await runLine("photo.find('the bag with its straps, and the tag', [10, 10, 90, 90]).color('#7a2433')")).said).toEqual(['The bag is #7a2433 now.']);
});

it('what stays is cut out by its name, a bare box is sent back, and an answer of the program stands', async () => {
  const { calls, saved, said } = await runLine("photo.only([0, 0, 640, 480]).color('#22335a', {keep: find('the box', [200, 200, 300, 300])})");
  expect([calls, saved.map(([name]) => name), said]).toEqual([['cutOut', 'recolor'], ['a-new.jpg'], ['It is #22335a now.']]);
  await expect(runLine("photo.only([0, 0, 640, 480]).color('#22335a', {keep: [200, 200, 300, 300]})")).rejects.toThrow("find('the label', [200, 200, 300, 300])");
  expect((await runLine("photo.away([10, 10, 20, 20], {keep: find('the cup', [30, 30, 60, 60])})")).calls).toEqual(['clear']);
});

it('the page keeps what the person may count on, word for word, and is the same for every wish', () => {
  const made = chainPage(page), rights = /^`answer\(\{say.*$/mu.exec(page)![0];
  expect(made).toContain(rights);
  expect(made.length).toBeLessThan(16_000);
});
