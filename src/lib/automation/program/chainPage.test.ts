import { readFileSync } from 'node:fs';

import { expect, it } from 'vitest';

import { run } from '@/lib/automation/askRoad/kitRun.harness';
import { photoChains, type ChainCommands } from '@/lib/automation/programBox/kit/photoChain';
import { maskOf } from '@/lib/automation/programBox/kit/maskOf';
import { fit } from '@/lib/automation/programBox/kit/fit';
import { change, cut, fill, resize, type Picture } from '@/lib/automation/programBox/kit/pictures';
import { recolor } from '@/lib/automation/programBox/kit/recolor';
import type { ProgramBoxTools } from '@/lib/automation/programBox/programBoxRun';
import { fixLight } from '@/lib/automation/programBox/kit/fixLight';
import { seen } from '@/lib/automation/programBox/kit/photoTools';

import { CHAIN_EXAMPLES, chainPage, chainRest, MIXED_EXAMPLES, partsFor, SEVERAL_EXAMPLES } from './chainPage';

const KIT = 'src/lib/automation/programBox/kit/', page = ['PAGE.md', 'PHOTO.md'].map((name) => readFileSync(KIT + name, 'utf8').trim()).join('\n\n');
const makeFunction = (async () => undefined).constructor as new (...text: string[]) => (...values: unknown[]) => Promise<unknown>;

/** The real light and places; each other command leaves a photo as it is and notes that it was called. */
async function runLine(line: string, photos: readonly string[] = ['a.jpg'], more: object = {}): Promise<{ calls: string[]; saved: [string, Picture][]; said: string[] }> {
  const photo = fill(1280, 960, '#808080'), places = [[300, 200, 500, 500], ...[0, 1, 2, 3].map((n) => [560 + n * 60, 400, 600 + n * 60, 700])] as const, calls: string[] = [], saved: [string, Picture][] = [], said: string[] = [];
  for (const [left, top, right, bottom] of places) for (let y = top!; y < bottom!; y += 1) for (let x = left!; x < right!; x += 1) photo.data.set([64, 64, 64], (y * 1280 + x) * 4);
  const same = (name: string) => (of: Picture): Picture => { calls.push(name); return of; }, thing = (name: string) => (): Picture => { calls.push(name); return { ...fill(200, 300, '#404040'), left: 300, top: 200 }; };
  const kit = {
    files: { photos }, readPicture: (name: string) => Promise.resolve(name ? photo : null), savePicture: (picture: Picture, name: string) => { saved.push([name, picture]); }, seen,
    cutOut: () => Promise.resolve(thing('cutOut')()), traced: thing('traced'), partOf: thing('partOf'), recolor: (...given: Parameters<typeof recolor>) => { calls.push('recolor'); return 'data' in given[1] ? recolor(...given) : given[0]; }, blur: (of: Picture) => { calls.push('blur'); return { ...of, misfits: [] }; }, newGround: same('newGround'), clear: (of: Picture) => Promise.resolve(same('clear')(of)), printOn: (of: Picture, _: Picture, corners: readonly (readonly [number, number])[]) => { calls.push('printOn'); const [u, v] = [0, 1].map((c) => corners.reduce((sum, one) => sum + one[c]!, 0) / corners.length) as [number, number]; return change(of, (r, g, b, a, x, y) => (Math.hypot(x - u, y - v) < 40 ? [20, 60, 40, a] : [r, g, b, a])); }, write: same('write'), reword: same('reword'), turn: same('turn'), fixLight, cut,
    newFile: ({ height, width }: { width: number; height: number }) => ({ add: (_: Picture, { name }: { name: string }) => { calls.push(name); }, draw: () => fill(width, height, '#ffffff') }), change, fill, resize, found: photos.length > 1 ? undefined : { length: 4, ...Object.fromEntries([1, 2, 3, 4].map((n) => [n, { mask: Promise.resolve(maskOf(photo, places[n])) }])) }, fit, stand: (of: Picture) => of, shadow: (of: Picture) => of, tallest: () => 2000, ...more,
  } as unknown as ChainCommands, { end, names } = photoChains(kit, (sentence) => { said.push(sentence); });
  await new makeFunction(...Object.keys(names), `"use strict";${line}`)(...Object.values(names));
  await end(() => false);
  return { calls, saved, said };
}

it('every example of the page is a whole program: it saves what it made and says what it did', async () => {
  for (const [wish, line] of [...CHAIN_EXAMPLES, ...SEVERAL_EXAMPLES]) {
    const { saved, said } = await runLine(line, SEVERAL_EXAMPLES.some(([one]) => one === wish) ? ['a.jpg', 'b.jpg'] : ['a.jpg']);
    expect([wish, saved.length > 0, said.length > 0]).toEqual([wish, true, true]);
  }
});

it('a line changes nothing outside of the place it is for', async () => {
  const { saved: [[, { data }]] } = await runLine('photo.only([10, 10, 60, 60]).light(-0.8)') as unknown as { saved: [[string, Picture]] };
  const at = (x: number, y: number): number => data[(y * 1280 + x) * 4]!;
  expect([at(19, 70), at(121, 70), at(70, 19), at(70, 121)]).toEqual([128, 128, 128, 128]);
  expect(at(70, 70)).toBeLessThan(110);
});

it('a logo that lies beside the photo is no photo of the wish', async () => {
  for (const line of ["photo.print('logo.png', [[100, 100], [200, 100], [200, 200], [100, 200]], {on: 'cloth'})", "photos.forEach((one) => one.print('logo.png', [[100, 100], [200, 100], [200, 200], [100, 200]]))", "photo.add('logo.png', {at: 'top left'})"]) expect((await runLine(line, ['logo.png', 'bag.jpg'])).saved.map(([name]) => name)).toEqual(['bag-new.jpg']);
});

it('a thing that the photo ends at the bottom stands on that edge of a new picture', async () => {
  const stood = async (cutOff: readonly string[], then = ''): Promise<[Record<string, number>, string[]]> => {
    let where = {};
    const { calls } = await runLine("photo.find('the pouch', [10, 10, 90, 90]).ground('#f6c445', {size: [1600, 1600]})" + then, ['a.jpg'], { cutOut: () => Promise.resolve({ ...fill(200, 300, '#404040'), cutOff }), stand: (of: Picture, how: object) => { where = how; return of; } });
    return [where, calls];
  };
  expect(await stood([])).toEqual([{ centerX: 800, foot: 1424, height: 1248 }, ['ground', 'shadow', 'thing']]);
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

it('the page keeps what the person may count on, word for word, and is the same for every wish; only the kind of the files adds to it', () => {
  const made = chainPage(page), rights = /^`answer\(\{say.*$/mu.exec(page)![0], adds = (about: string): string => partsFor(page, { about });
  expect(made).toContain(rights);
  expect(made.length).toBeLessThan(18_000);
  // As the first look tells of them (kit/looks.ts): a logo beside a photo is no second photo.
  expect([adds('a.jpg: photo, 640 × 480'), adds('a.jpg: photo, 640 × 480\nlogo.png: a logo or a cut out thing, clear around it, 640 × 299'), adds('a.jpg: photo, 640 × 480\nb.jpg: photo, 640 × 480').slice(0, 18), adds('“menu.psd”').slice(0, 18)]).toEqual(['', '', '**Several photos**', '**A layered file**']);
  // What a stopped program used besides lines is explained then, and nothing else.
  expect(chainRest(page, 'photo.light(0.4)')).toBe('');
  expect(chainRest(page, "savePicture(widen(photo, 'left', 20), 'a.jpg')")).toContain('`widen(');
});

const pixel = ({ data, width }: { readonly width: number; readonly data: Uint8Array }, x: number, y: number): number[] => [...data.slice((y * width + x) * 4, (y * width + x) * 4 + 3)];
const all = async (program: string): Promise<{ readonly name: string; readonly width: number; readonly data: Uint8Array }[]> => (await run(program, noTools, ['a.jpg'])).results.map((one) => { const { bytes, name, width } = one as unknown as { readonly name: string; readonly width: number; readonly bytes: Uint8Array }; return { name, width, data: bytes }; });

it('several lines for one photo are several changes of one picture', async () => {
  const [one, ...others] = await all('photo.only([0, 0, 20, 60]).light(-0.8);\nphoto.only([60, 0, 80, 60]).light(-0.8);');
  expect(others).toEqual([]);
  const [left, middle, right] = [pixel(one!, 5, 5)[0]!, pixel(one!, 40, 5)[0]!, pixel(one!, 75, 5)[0]!];
  expect([left < middle - 20, right < middle - 20]).toEqual([true, true]);
});

it('lines with names of their own each begin with the photo, and hold what stands before them', async () => {
  const made = await all("photo.only([0, 0, 20, 60]).light(-0.8);\nfor (const [name, by] of [['one', 0.3], ['two', -0.3]]) photo.only([60, 0, 80, 60]).light(by).save(name + '.jpg');");
  expect(made.map(({ name }) => name)).toEqual(['one.jpg', 'two.jpg']);
  expect(made.map((one) => pixel(one, 5, 5)[0]! < pixel(one, 40, 5)[0]! - 20)).toEqual([true, true]);
  expect(pixel(made[0]!, 75, 5)[0]!).toBeGreaterThan(pixel(made[1]!, 75, 5)[0]!);
});

it('own code takes the picture of a line, and what it does not use is not saved', async () => {
  const made = await all("const tries = await Promise.all([-0.2, -0.5, -0.8].map((by) => photo.light(by)));\nconst dark = (one) => one.data[0];\ntries.sort((a, b) => dark(a) - dark(b))[0].say('The darkest of three.');");
  expect(made.map(({ name }) => name)).toEqual(['a-new.jpg']);
  const [darkest] = await all('photo.light(-0.8)');
  expect(pixel(made[0]!, 5, 5)).toEqual(pixel(darkest!, 5, 5));
});

it('`await` before a line that nobody takes up saves it all the same, and so does `return`', async () => {
  for (const program of ['await photo.light(-0.5);', 'return photo.light(-0.5);', 'return await photo.light(-0.5)']) expect((await all(program)).map(({ name }) => name)).toEqual(['a-new.jpg']);
});

it('a rule of its own says how much of a step each place takes, and a step of its own stands in the line', async () => {
  const [soft] = await all('photo.only((x) => x).light(-0.9)'), across = [2, 40, 77].map((x) => pixel(soft!, x, 2)[0]!), was = (await all('photo.only([0, 0, 1, 1]).light(-0.1)'))[0]!;
  expect(across[0]!).toBeGreaterThan(across[1]!);
  expect(across[1]!).toBeGreaterThan(across[2]!);
  expect(Math.abs(across[0]! - pixel(was, 2, 2)[0]!)).toBeLessThan(6);
  const [own] = await all("photo.only([0, 0, 40, 60]).change((r, g, b, a) => [b, g, r, a]).own((picture) => ({ ...picture, data: picture.data.map((value, at) => (at < 4 ? 9 : value)) })).say('Done.')");
  expect(pixel(own!, 0, 0)).toEqual([9, 9, 9]);
  await expect(all('photo.own(() => 4)')).rejects.toMatchObject({ detail: expect.stringContaining('has to give a picture back') as string });
});

/** A blue square of 40 by 30 on gray, off the middle, so that turning and setting move it. */
const NEWLY = "const at = await photo.find('the square', [[20, 15], [60, 15], [60, 45], [20, 45]]).mask;";
it('every example that mixes lines and own code runs as it stands', async () => {
  // No letters are drawn here: a plain piece stands for the word.
  for (const [wish, program] of MIXED_EXAMPLES) expect([wish, (await all(program.replace(/words\([^)]*\)/u, "fill(9, 4, '#3a3a3a')").replaceAll('found[1]', "photo.find('the square', [[20, 15], [60, 15], [60, 45], [20, 45]])"))).length]).toEqual([wish, 1]);
});

it('places and masks of the given photo stay good behind a turn and in a new size', async () => {
  const share = async (program: string): Promise<number> => { const [one] = await all(`${NEWLY} const was = ${program}; const m = await was.find(at).mask, n = await was.find('the square', [[20, 15], [60, 15], [60, 45], [20, 45]]).mask; let both = 0, any = 0; for (let p = 0; p < m.data.length; p += 1) { both += Math.min(m.data[p], n.data[p]); any += Math.max(m.data[p], n.data[p]); } open(fill(100, 1, '#000000')).own((one) => { for (let x = 0; x < Math.round(both / any * 100); x += 1) one.data[x * 4] = 255; return one; }).say('Done.')`); let many = 0; for (let x = 0; x < 100; x += 1) if (pixel(one!, x, 0)[0]! > 200) many += 1; return many; };
  expect(await share('photo.turn(12)')).toBeGreaterThan(90);
  expect(await share("photo.find(at).ground('#ffffff', {size: [200, 200]})")).toBeGreaterThan(90);
});

it('a ground and a new color may be a rule, and the parts of a new ground are handed back', async () => {
  const [half] = await all(`${NEWLY} photo.find(at).ground((x) => (x < 0.5 ? '#ff0000' : [0, 0, 255]), {shadow: false})`);
  expect([pixel(half!, 3, 3), pixel(half!, 76, 3)]).toEqual([[255, 0, 0], [0, 0, 255]]);
  const [dyed] = await all(`${NEWLY} photo.find(at).color((x, y) => mix('#c02020', '#20c020', y))`), [top, low] = [pixel(dyed!, 40, 17), pixel(dyed!, 40, 43)];
  expect([top[0]! > top[1]! + 40, low[1]! > low[0]! + 40]).toEqual([true, true]);
  const [own] = await all(`${NEWLY} const {thing, ground} = await photo.find(at).ground('#00ff00').parts, doc = newFile({width: 80, height: 60}); doc.add(ground); doc.add({...thing, left: 0, top: 0}); open(doc.draw()).say('Done.')`);
  expect(pixel(own!, 70, 50)).toEqual([0, 255, 0]);
  expect(pixel(own!, 10, 10)).not.toEqual([0, 255, 0]);
  await expect(all(`${NEWLY} photo.find(at).ground(() => 4)`)).rejects.toMatchObject({ detail: expect.stringContaining("'#rrggbb' or [r, g, b]") as string });
});
