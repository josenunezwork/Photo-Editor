import { readFileSync } from 'node:fs';

import { expect, it } from 'vitest';

import { chainPage } from '@/lib/automation/program/chainPage';
import { KEPT } from '@/lib/automation/programBox/keptNames';

import { makeCommands, type Answer } from './commands';
import type { KitFolder } from './folder';
import { unlikeColors } from './lineFacts';
import { FRONT, HANDED, STEPS, TAKES, TRIAL, type Facts } from './lineFront';
import { SECOND } from './lineNames';
import { photoChains, type ChainCommands } from './photoChain';
import type { Picture } from './pictures';

const W = 320, H = 240, LEFT = [60, 60, 140, 180] as const, RIGHT = [180, 60, 260, 180] as const;
const isIn = ([left, top, right, bottom]: readonly [number, number, number, number], p: number): boolean => { const x = p % W, y = Math.floor(p / W); return x >= left && x < right && y >= top && y < bottom; };
/** A blue and a red thing on gray. */
const photo = (): Picture => { const data = new Uint8ClampedArray(W * H * 4).fill(255); for (let p = 0; p < W * H; p += 1) data.set(isIn(LEFT, p) ? [40, 70, 170] : isIn(RIGHT, p) ? [170, 50, 40] : [200, 200, 196], p * 4); return { width: W, height: H, left: 0, top: 0, data }; };
const makeFunction = (async () => undefined).constructor as new (...text: string[]) => (...values: unknown[]) => Promise<unknown>;
type Made = readonly { readonly name: string; readonly width: number; readonly height: number; readonly bytes: Uint8Array }[];
/** Runs a program as the box does, with both things found; `said`: what the person is told. */
async function ran(program: string): Promise<{ readonly results: Made; readonly said: () => Answer | null }> {
  const results: Made[number][] = [], files = [LEFT, RIGHT].map((place) => { const data = new Uint8ClampedArray(W * H * 4).fill(255); for (let p = 0; p < W * H; p += 1) data.fill(isIn(place, p) ? 255 : 0, p * 4, p * 4 + 3); return { width: W, height: H, left: 0, top: 0, data }; });
  const read = (name: string): Promise<Picture | Uint8Array> => Promise.resolve(!name.startsWith(KEPT) ? photo() : name.endsWith('.json') ? new TextEncoder().encode(JSON.stringify({ is: 'picture', facts: { left: 0, top: 0, isMask: true, of: 'a.jpg' } })) : files[Number(/\d+/u.exec(name)![0]) - 1]!);
  const { names, namesFor, runLines, said } = makeCommands({ names: ['a.jpg', ...[1, 2].flatMap((n) => [`${KEPT}found${n.toString()}.json`, `${KEPT}found${n.toString()}.png`])], read, results, print: () => undefined, advance: null, letters: () => null, ask: () => Promise.reject(new Error('nobody is asked')) } as unknown as KitFolder), all = { ...names, ...await namesFor(program) };
  await new makeFunction(...Object.keys(all), `"use strict";{${program}\n}`)(...Object.values(all));
  await runLines();
  return { results, said };
}
const made = async (program: string): Promise<Made> => (await ran(program)).results;
const at = ({ bytes, width }: Made[number], x: number, y: number): number[] => [...bytes.slice((y * width + x) * 4, (y * width + x) * 4 + 3)];
const isBlue = (rgb: readonly number[]): boolean => rgb[2]! > rgb[0]! + 60, isGreen = (rgb: readonly number[]): boolean => rgb[1]! > rgb[0]! + 25 && rgb[1]! > rgb[2]! + 10;

it('every step stands on a line, on what `await` gives, and in the guide; what is on trial is told to nobody', async () => {
  const guide = chainPage(['PAGE.md', 'PHOTO.md'].map((name) => readFileSync(`src/lib/automation/programBox/kit/${name}`, 'utf8').trim()).join('\n\n')).split('# When no line does it')[0]!;
  await made(`const given = await photo.light(0.1); for (const step of ${JSON.stringify(STEPS)}) for (const one of [photo, found[1], open(given), given]) if (typeof one[step] !== 'function') throw new Error(step);`);
  expect(STEPS.filter((step) => !guide.includes(`.${step}(`))).toEqual([]);
  expect(TRIAL.filter((step) => new RegExp(`[.\`]${step}\\(`, 'u').test(guide))).toEqual([]);
});

it.each([['a box', '[60, 60, 140, 180]'], ['an outline', '[[60, 60], [140, 60], [140, 180], [60, 180]]'], ['a number', '1'], ['a find', 'found[1]'], ['a mask', 'await found[1].mask'], ['a line', "photo.find('the blue thing', [[60, 60], [140, 60], [140, 180], [60, 180]])"], ['a mask of its own', 'await photo.only((x) => x < 0.5).mask']])('%s goes wherever a place goes', async (_, place) => {
  for (const program of [`photo.only(${place}).light(-0.8)`, `const place = ${place}; photo.only([0, 0, 2, 2]).join(place).light(-0.8)`, `const place = ${place}; photo.find(found[1]).without(found[2]).only(place).light(-0.8)`]) {
    const [one] = await made(program);
    expect([at(one!, 100, 120)[2]! < 150, at(one!, 300, 20)]).toEqual([true, [200, 200, 196]]);
  }
  // What stays.
  const [dark] = await made(`const place = ${place}; photo.without(place).light(-0.8)`);
  expect(at(dark!, 100, 120)).toEqual([40, 70, 170]);
});

it('a list of places is one place, and a ring is an outline without its inner one', async () => {
  const isDark = (one: Made[number], x: number, y: number): boolean => at(one, x, y)[0]! < 170, [two] = await made('photo.only([[10, 10, 30, 30], {cx: 290, cy: 20, r: 12}]).light(-0.9)');
  expect([isDark(two!, 20, 20), isDark(two!, 290, 20), isDark(two!, 150, 20)]).toEqual([true, true, false]);
  const [ring] = await made("photo.find('the ring', [[60, 60], [140, 60], [140, 180], [60, 180]]).without([85, 85, 115, 155]).color('#2f8b46')"), [both] = await made("photo.find('both things', [[[60, 60], [140, 60], [140, 180], [60, 180]], [[180, 60], [260, 60], [260, 180], [180, 180]]]).ground('#ffffff', {shadow: false})");
  expect([isGreen(at(ring!, 72, 120)), isBlue(at(ring!, 100, 120)), at(both!, 220, 120), at(both!, 160, 120)]).toEqual([true, true, [170, 50, 40], [255, 255, 255]]);
});

it('a find is taken by a number everywhere, and what is named to stay stays', async () => {
  const [one] = await made('photo.only([0, 0, 320, 240]).away(1, {keep: 2})');
  expect([isBlue(at(one!, 100, 120)), at(one!, 220, 120)]).toEqual([false, [170, 50, 40]]);
  const [green] = await made("found[1].color('#2f8b46')");
  expect([isGreen(at(green!, 100, 120)), at(green!, 220, 120), at(green!, 20, 20)]).toEqual([true, [170, 50, 40], [200, 200, 196]]);
});

it('what has another color stays by itself, and with `all` it goes along', async () => {
  const stripe = 'photo.change((r, g, b, a, x, y) => (x >= 90 / 320 && x < 110 / 320 && y >= 0.25 && y < 0.75 ? [170, 50, 40, a] : [r, g, b, a])).find(found[1])', isRed = ([r, g]: readonly number[]): boolean => r! > g! + 40;
  const [some] = await made(`${stripe}.color('#2f8b46')`), [whole] = await made(`${stripe}.color('#2f8b46', {all: true})`);
  const [left] = await made(`${stripe}.color('#2f8b46', {all: true, keep: [[90, 60], [110, 60], [110, 90], [90, 90]]})`);
  expect([isRed(at(left!, 100, 75)), isGreen(at(left!, 100, 120))]).toEqual([true, true]);
  expect([isRed(at(some!, 100, 120)), isGreen(at(some!, 70, 120)), isGreen(at(whole!, 100, 120)), isGreen(at(whole!, 70, 120))]).toEqual([true, true, true, true]);
});

it('a place stays good behind a new size, a turn and a color, and the parts of a new ground can be taken and given back', async () => {
  const [large] = await made("found[1].ground('#ffffff', {size: [600, 600], shadow: false}).color('#2f8b46')");
  expect([large!.width, large!.height, isGreen(at(large!, 300, 300)), at(large!, 5, 5)]).toEqual([600, 600, true, [255, 255, 255]]);
  const [low] = await made("found[1].ground('#ffffff', {size: [600, 600], shadow: false, fills: 0.25, at: [0.25, 0.5]})");
  expect([isBlue(at(low!, 150, 280)), at(low!, 300, 300), at(low!, 150, 320)]).toEqual([true, [255, 255, 255], [255, 255, 255]]);
  const [own] = await made("const {shadow} = await found[1].ground('#ffffff').parts; found[1].ground((x, y) => mix('#ffe000', '#ff0000', y), {shadow: open(shadow).color ? shadow : false})");
  expect([at(own!, 5, 5)[1]! > 200, at(own!, 5, 230)[1]! < 20, isBlue(at(own!, 100, 120))]).toEqual([true, true, true]);
});

it('a line that failed its check is not saved, says what is wrong, and hands the picture over all the same', async () => {
  const saved: string[] = [], given: unknown[] = [], { found } = { found: Object.assign([], { length: 1, 1: { mask: Promise.resolve(null) } }) };
  const stub = { files: { photos: ['a.jpg'] }, readPicture: () => Promise.resolve(photo()), savePicture: (_: Picture, name: string) => { saved.push(name); }, seen: (_: Picture, place: unknown) => place, traced: () => { const all = photo(), data = new Uint8ClampedArray(80 * 120 * 4); for (let y = 0; y < 120; y += 1) data.set(all.data.subarray(((y + 60) * W + 60) * 4, ((y + 60) * W + 140) * 4), y * 80 * 4); return { width: 80, height: 120, left: 60, top: 60, data, cutOff: [] }; }, recolor: (of: Picture) => of, found } as unknown as ChainCommands;
  const begin = (): ReturnType<typeof photoChains> => photoChains(stub, () => undefined), line = (names: ReturnType<typeof photoChains>['names']) => names.photo.find('the blue thing', [[60, 60], [140, 60], [140, 180], [60, 180]]).color('#2f8b46');
  const one = begin();
  line(one.names);
  await expect(one.end(() => false)).rejects.toThrow(/measured, and it is not good enough to be saved: \S+/u);
  const other = begin(), taken = await line(other.names);
  given.push(taken.width, taken.wrong.length > 0);
  await other.end(() => false);
  expect([saved, given]).toEqual([[], [W, true]]);
});

it.each([
  ['photo.color("#2f8b46")', "photo.find('the jar'"], ['photo.only([10, 10, 60, 60]).color("#2f8b46")', '.part('], ['photo.grow(2)', 'found[2]'], ['photo.away()', 'photo.away([['], ["photo.write('Sale')", '{keep: ['], ['photo.light({white: [1, 2]})', '[left, top, right, bottom]'],
  ["found[1].color('#2f8b46', {keep: [70, 70, 90, 90]})", "find('the label'"], ['found[7].color("#2f8b46")', 'find('], ['found[1]', '.ground('], ["found[1].find('x', 4)", 'found[4] is not there'], ['photo.ground("#ffffff")', "photo.find('the jar"], ['found[1].ground(() => 3)', "'#rrggbb'"], ['photo.own(() => 3)', 'give a picture back'],
])('%s is refused with the next step', async (program, next) => { await expect(made(program.startsWith('found[1]') && program === 'found[1]' ? "photo.find('the thing', [[60, 60], [140, 60], [140, 180]])" : program)).rejects.toThrow(next); });

it.each([
  ["found[1].ground('#ffffff', {width: 1200, height: 1200})", '{size: [1200, 1200]}'], ["found[1].ground('#ffffff', {sise: [1200, 1200]})", '{size, on, shadow, fills, at}'], ['photo.light(0.4, {keep: 1})', 'photo.without(found[2]).light(0.4)'], ["found[1].color('#2f8b46', '#ffffff', 3)", '2 values at most'],
  ["found[1].color('#2f8b46').turn(10)", ''], ['found[1].turn(10)', 'photo.turn(-3'], ["found[1].ground('#ffffff', {size: 'tall'})", "'4:5'"], ["photo.write('Sale', {keep: 1, size: [600, 600]})", '.fit([1200, 1200])'], ['photo.fit([]).light(0.1)', 'takes a size'], ["photo.fit(['square', 'wide']).light(0.1)", 'comes last'], ['photo.save(3)', 'takes names'], ['found[1].only([200, 60, 240, 180]).color("#2f8b46")', 'narrows what is there'],
])('%s: what a call does not know is refused, never left out in silence', async (program, next) => { if (next) await expect(made(program)).rejects.toThrow(next); else await expect(made(program)).resolves.toHaveLength(1); });

it('a line saves its picture as it is at each `save`, and what comes behind the last one as well', async () => {
  const all = await made("photo.light(-0.6).save('dark.jpg').find(1).color('#2f8b46').save('green.jpg', 'green.png')");
  expect(all.map(({ name }) => name)).toEqual(['dark.jpg', 'green.jpg', 'green.png']);
  expect([isGreen(at(all[0]!, 100, 120)), isGreen(at(all[1]!, 100, 120)), at(all[1]!, 20, 20)[0]! < 190]).toEqual([false, true, true]);
  expect((await made("photo.light(-0.6).save('dark.jpg').light(0.2)")).map(({ name }) => name)).toEqual(['dark.jpg', 'a-new.jpg']);
  expect((await made("photo.light(-0.3); found[1].color('#2f8b46').save('green.jpg'); found[2].color('#1d3f8a').save('blue.jpg'); photo.light(0.2)")).map(({ name }) => name)).toEqual(['green.jpg', 'blue.jpg', 'a-new.jpg']);
});

it('a rule for each pixel counts from 0 to 1 over what the line is for, as a rule for a color does', async () => {
  const [one] = await made('found[1].change((r, g, b, a, x) => (x < 0.5 ? [0, 255, 0, a] : [255, 0, 0, a]))'), [all] = await made('photo.change((r, g, b, a, x, y) => (y < 0.5 ? [0, 0, 0, a] : [r, g, b, a]))');
  expect([at(one!, 80, 120), at(one!, 120, 120), at(one!, 20, 120)]).toEqual([[0, 255, 0], [255, 0, 0], [200, 200, 196]]);
  expect([at(all!, 5, 118), at(all!, 5, 122)]).toEqual([[0, 0, 0], [200, 200, 196]]);
});

it('`only` stays inside the thing before it', async () => {
  const [half] = await made("found[1].only([0, 0, 320, 120]).color('#2f8b46')"), [soft] = await made('found[1].only((x, y) => y < 0.5).light(-0.9)');
  expect([isGreen(at(half!, 100, 80)), isBlue(at(half!, 100, 160)), at(half!, 20, 80)]).toEqual([true, true, [200, 200, 196]]);
  expect([at(soft!, 100, 80)[2]! < 120, at(soft!, 100, 160), at(soft!, 20, 80)]).toEqual([true, [40, 70, 170], [200, 200, 196]]);
});

it('what counts pixels counts those of the photo as it was seen, however large the file is', async () => {
  const wide = async (file: string): Promise<number> => { const [one] = await made(`open(resize(photo, {width: ${file}, height: ${(Number(file) * 0.75).toString()}, fit: 'stretch'})).only([60, 60, 140, 180]).grow(10).light(-0.9).save('b.png')`), y = Math.round(one!.height / 6); let dark = 0; for (let x = 0; x < one!.width / 2; x += 1) dark += Number(at(one!, x, y)[0]! < 170); return dark / one!.width; };
  // As seen both are 640 wide, and 80 and 20 of that are dark.
  expect(await wide('640')).toBeCloseTo(100 / 640, 2);
  expect(await wide('1280')).toBeCloseTo(100 / 640, 2);
});

it('a quarter turn keeps every pixel, and finds and places go along', async () => {
  const [one] = await made('photo.turn(90)'), [back] = await made("photo.turn(90).find(1).color('#2f8b46')");
  expect([one!.width, one!.height, one!.bytes.length]).toEqual([H, W, W * H * 4]);
  // Clockwise: x, y comes to lie at H - y, x.
  expect([isBlue(at(one!, H - 120, 100)), isGreen(at(back!, H - 120, 100)), at(back!, H - 120, 220)]).toEqual([true, true, [170, 50, 40]]);
});

it('`found` is a list for code from the first to the last, and what is made of them is saved', async () => {
  for (const program of ["found.forEach((one) => one.color('#2f8b46'))", "for (const one of found) one.color('#2f8b46')", "const [one, two] = found; one.color('#2f8b46'); two.color('#2f8b46')", "[...found].map((one) => one.color('#2f8b46'))", "for (let n = 1; n <= found.length; n += 1) found[n].color('#2f8b46')", "photo.find(1).color('#2f8b46').find(2).color('#2f8b46')", "const one = found[1], two = photo.find(found[2]); two.color('#2f8b46'); one.color('#2f8b46')"]) {
    const all = await made(program);
    expect([program, all.length, isGreen(at(all[0]!, 100, 120)), isGreen(at(all[0]!, 220, 120))]).toEqual([program, 1, true, true]);
  }
  expect(await made("if (found.at(-1) === undefined || found.length !== 2) throw new Error('no list'); found.map((one, n) => one.color('#2f8b46').save(`${n + 1}.jpg`))")).toMatchObject([{ name: '1.jpg' }, { name: '2.jpg' }]);
});

it('a line that lines came back to is still for its own thing', async () => {
  const [all] = await made("const blue = found[1].only([0, 0, 320, 120]); blue.light(-0.4); found[2].color('#2f8b46'); photo.turn(90); blue.change(() => [255, 255, 0, 255])");
  expect([at(all!, H - 80, 100), isBlue(at(all!, H - 160, 100)), isGreen(at(all!, H - 120, 220))]).toEqual([[255, 255, 0], true, true]);
});

it('a size is spelled one way, as a shape or in pixels, and the thing stays whole in it', async () => {
  const sizes = async (program: string): Promise<(readonly [string, number, number])[]> => (await made(program)).map(({ height, name, width }) => [name, width, height]);
  expect(await sizes("found[1].ground('#ffffff', {size: '1:1'})")).toEqual([['a-new.jpg', 320, 320]]);
  expect(await sizes("found[1].ground('#ffffff', {size: [500, 400]}); ")).toEqual([['a-new.jpg', 500, 400]]);
  expect(await sizes('photo.fit(400, 400)')).toEqual(await sizes('photo.fit([400, 400])'));
  expect(await sizes("photo.fit(['square', [400, 300]]).save('shop.png')")).toEqual([['shop-square.png', expect.any(Number), expect.any(Number)], ['shop-400x300.png', 400, 300]]);
  expect((await sizes("photo.fit(['square', [400, 300]]).save('one.png', 'two.png')")).map(([name, width]) => [name, width === 400])).toEqual([['one.png', false], ['two.png', true]]);
  const [green] = await made("found[1].fit([400, 400], {margin: 0.2}).color('#2f8b46')");
  expect([green!.width, green!.height]).toEqual([400, 400]);
  let blue = 0; for (let p = 0; p < 160_000; p += 1) blue += Number(isBlue([...green!.bytes.slice(p * 4, p * 4 + 3)]));
  expect(blue).toBeLessThan(200);
});

it('a thing that cannot be as large as was asked for is not handed out as if it were', async () => {
  await expect(made("found[1].ground('#ffffff', {size: [3000, 3000], fills: 0.9})")).rejects.toThrow(/fills only \d+ % of the picture and not 90 %[^]*fills: 0\.\d+/u);
  const [own] = await made("const it = await found[1].ground('#ffffff', {size: [3000, 3000], fills: 0.9}); savePicture(fill(it.wrong.length, 2, '#ffffff'), 'b.png')");
  expect(own!.width).toBe(1);
});

it('what goes leaves nothing standing, and what stands beside it stays', async () => {
  const [gone] = await made('found[1].away()');
  expect([isBlue(at(gone!, 100, 120)), at(gone!, 220, 120)]).toEqual([false, [170, 50, 40]]);
});

it('another format may say where the thing stands, so that words get room beside it', async () => {
  const [wide] = await made('found[1].fit([600, 240], {at: [0.8, 0.9], keep: [found[1], found[2]]})'), blue: number[] = [], [plain] = await made("open(change(photo, (r, g, b, a) => (r > g + 60 ? [200, 200, 196, a] : [r, g, b, a]))).fit([600, 240], {at: [0.8, 0.9]}).save('b.png')");
  expect([wide!.width, wide!.height]).toEqual([600, 240]);
  for (let x = 0; x < 600; x += 1) if (isBlue(at(plain!, x, 150))) blue.push(x);
  expect(Math.abs((blue[0]! + blue.at(-1)!) / 2 - 480)).toBeLessThan(15);
  await expect(made('photo.fit([600, 240], {at: 0.8})')).rejects.toThrow('like [0.8, 0.9]');
});

it('a line that code took up is not mixed into another one that it only waits for', async () => {
  const all = await made(`const three = await Promise.all([-0.2, -0.5, -0.8].map((by) => photo.light(by).change((r, g, b, a, x) => (x > 0.9 ? [255, 0, 0, a] : [r, g, b, a])))), {width, height} = three[0], doc = newFile({width: width * 3, height});
    three.forEach((one, n) => doc.add({...one, left: n * width, top: 0}));
    await photo.light(-0.5).save('best.jpg');
    open(doc.draw()).save('three.jpg');`);
  expect(all.map(({ name, width }) => [name, width])).toEqual([['best.jpg', W], ['three.jpg', W * 3]]);
  expect([at(all[0]!, 315, 20)[0]! < 200, at(all[1]!, 315, 20)]).toEqual([true, [255, 0, 0]]);
  expect(await made('await photo.light(-0.5)')).toHaveLength(1);
});

it('the color of a part, a white place and a named thing are looked for in a find, a mask or a line as well', async () => {
  const same = async (step: (place: string) => string): Promise<void> => {
    const [plain] = await made(step('[180, 60, 260, 180]'));
    for (const place of ['found[2]', '2', 'await found[2].mask', 'photo.only([180, 60, 260, 180])']) expect((await made(step(place)))[0]!.bytes).toEqual(plain!.bytes);
  };
  await same((place) => `const place = ${place}; photo.part('#aa3228', place).change(() => [1, 2, 3, 255])`);
  await same((place) => `const place = ${place}; photo.change((r, g, b, a) => (r > 160 && b < 60 ? [180, 160, 130, a] : [r, g, b, a])).light({white: place})`);
  await expect(made("photo.find('the lid', found[2]).light(0.3)")).rejects.toThrow(/cutOut|outline/u);
});
it('what readPicture reads goes on like `photo`, and is a plain picture for code all the same', async () => {
  const all = await made('const photo = await readPicture("a.jpg"); photo.light(0.5); savePicture({...photo, data: photo.data.map((v) => v)}, "own.png");');
  expect(all.map(({ name }) => name).sort()).toEqual(['a-new.jpg', 'own.png']);
});
it('behind `only`, a picture of one’s own shows there and nowhere else', async () => {
  const [one] = await made('const dark = await photo.light(-0.8); photo.only([0, 0, 40, 40]).own(() => dark)'), [plain] = await made('photo.own((p) => p)');
  expect([at(one!, 10, 10)[0]! < at(plain!, 10, 10)[0]!, at(one!, 90, 60)]).toEqual([true, at(plain!, 90, 60)]);
  await expect(made('photo.only([0, 0, 40, 40]).own(() => fill(10, 10, "#ffffff"))')).rejects.toThrow(/has to be of its size/u);
});

const YELLOW = '.change(() => [255, 255, 0, 255])', BADGE = "fill(20, 20, '#28a046')", isYellow = (rgb: readonly number[]): boolean => rgb[0]! > 200 && rgb[1]! > 200 && rgb[2]! < 80;
const guideOfLines = (): string => chainPage(['PAGE.md', 'PHOTO.md'].map((name) => readFileSync(`src/lib/automation/programBox/kit/${name}`, 'utf8').trim()).join('\n\n')).split('# When no line does it')[0]!;
/** What a program measured, written down by itself. */
const written = async <T>(program: string): Promise<T> => JSON.parse(new TextDecoder().decode((await made(program))[0]!.bytes)) as T;

it.each([
  ["found[1].recolor('#2f8b46', {keep: 2})", "found[1].color('#2f8b46', {keep: 2})"], ["found[1].background('#ffffff', {shadow: false})", "found[1].ground('#ffffff', {shadow: false})"], ['photo.rotate(90)', 'photo.turn(90)'],
  ["photo.light(-0.5).export('dark.png')", "photo.light(-0.5).save('dark.png')"], ['found[1].feather(10).light(-0.8)', 'found[1].soften(10).light(-0.8)'], [`photo.place(${BADGE}, {at: 'top'})`, `photo.add(${BADGE}, {at: 'top'})`],
])('%s does what %s does: a second word is the first step', async (second, first) => {
  const [one, other] = [await made(second), await made(first)];
  expect([one.map(({ name }) => name), one[0]!.bytes]).toEqual([other.map(({ name }) => name), other[0]!.bytes]);
});

it('a second word takes what its first one takes, is refused in the words of the first, stands on what `await` gives, and is told to nobody', async () => {
  const guide = guideOfLines(), gives: readonly string[] = HANDED, steps = Object.entries(SECOND).filter(([, first]) => !gives.includes(first)).map(([second]) => second);
  expect(Object.keys(SECOND).filter((word) => new RegExp(`[.\`]${word}\\(`, 'u').test(guide))).toEqual([]);
  // On a line it is the very step of its first word, whatever that does.
  await made(`const given = await photo.light(0.1), line = found[1]; for (const word of ${JSON.stringify(steps)}) for (const one of [photo, found[1], open(given), given]) if (typeof one[word] !== 'function') throw new Error(word);
    for (const [second, first] of ${JSON.stringify(Object.entries(SECOND))}) if (typeof line[first] === 'function' && line[second] !== line[first]) throw new Error(second);
    if (!(found[1].cutout instanceof Promise) || 'cutout' in given) throw new Error('cutout');`);
  for (const [program, says] of [['found[1].erase({keeps: 1})', 'away takes {keep}, and not keeps'], ["photo.text('Sale')", 'write needs `keep`'], ["photo.replaceText('Old', 'New')", 'reword needs to know where'], ['found[1].rotate(10)', 'photo.turn(-3'], ["found[1].recolor('#2f8b46', '#ffffff', 3)", 'color takes 2 values at most']] as const) await expect(made(program)).rejects.toThrow(says);
});

it('the where-words of a mask stand on a line, and a place stays good behind them', async () => {
  const [soft] = await made(`found[1].soften(10)${YELLOW}`), [filled] = await made(`found[1].without([97, 117, 103, 123]).fillHoles()${YELLOW}`), [holed] = await made(`found[1].without([97, 117, 103, 123])${YELLOW}`);
  // Yellow in it, half of it on its rim, none a little way off.
  expect([isYellow(at(soft!, 100, 120)), at(soft!, 61, 120)[2]! > 30 && at(soft!, 61, 120)[2]! < 160, at(soft!, 48, 120)]).toEqual([true, true, [200, 200, 196]]);
  expect([isYellow(at(filled!, 100, 120)), isYellow(at(holed!, 100, 120))]).toEqual([true, false]);
  const [one] = await made(`found[1].join(found[2]).without([180, 60, 260, 100]).biggest()${YELLOW}`), [two] = await made(`found[1].join(found[2]).biggest(2)${YELLOW}`), [thick] = await made(`found[1].join([140, 118, 180, 122]).withoutThin(8)${YELLOW}`);
  expect([isYellow(at(one!, 100, 120)), isYellow(at(one!, 220, 150)), isYellow(at(two!, 220, 150)), isYellow(at(thick!, 100, 120)), isYellow(at(thick!, 160, 120))]).toEqual([true, false, true, true, false]);
  const [even] = await made(`found[1].smooth(4)${YELLOW}`), [lines] = await made(`open(change(photo, (r, g, b, a, x, y) => (x >= 16 && x < 50 && (y === 20 || y === 21 || y === 30 || y === 31) ? [20, 20, 20, a] : [r, g, b, a]))).only([10, 12, 56, 40]).letters()${YELLOW}`);
  expect([isBlue(at(even!, 60, 60)), isYellow(at(even!, 70, 70)), isYellow(at(lines!, 30, 20)), at(lines!, 30, 25), isYellow(at(lines!, 30, 30))]).toEqual([true, true, true, [200, 200, 196], true]);
  const [both] = await made(`found[1].smooth(4).fillHoles().biggest().join([180, 60, 260, 180]).only([0, 0, 320, 120])${YELLOW}`);
  expect([isYellow(at(both!, 100, 100)), isYellow(at(both!, 220, 100)), isBlue(at(both!, 100, 160))]).toEqual([true, true, true]);
  for (const [program, says] of [['photo.soften(4).light(0.1)', 'needs something to work on'], ['found[1].fillHoles(3).light(0.1)', 'fillHoles takes no value'], ['found[1].biggest(0).light(0.1)', 'biggest(many) goes from 1'], ['found[1].smooth(4, {soft: 2}).light(0.1)', 'smooth takes no options'], ['found[1].withoutThin(500).light(0.1)', 'thinner than that'], ['found[1].letters().light(0.1)', 'no letters or lines'], ['found[1].soften(4).turn(10)', 'photo.turn(-3']] as const) await expect(made(program)).rejects.toThrow(says);
});

it('the where-words count as the line counts: the photo as it was seen, however large the file is', async () => {
  const soft = async (wide: number): Promise<number> => { const [one] = await made(`open(resize(photo, {width: ${wide.toString()}, height: ${(wide * 0.75).toString()}, fit: 'stretch'})).only([60, 60, 140, 180]).soften(20).light(-0.9).save('b.png')`), y = Math.round(one!.height * 3 / 16); let half = 0; for (let x = 0; x < one!.width; x += 1) half += Number(at(one!, x, y)[0]! > 125 && at(one!, x, y)[0]! < 190); return half / one!.width; };
  // Above the thing the row holds the two rims of the place, and nothing else that is half dark.
  const [small, large] = [await soft(640), await soft(960)];
  expect(small).toBeGreaterThan(20 / 640);
  expect(large).toBeCloseTo(small, 2);
});

it('a spot finds what hangs together with it, with `apart` as a mask floods from it, and its place stays good behind a turn', async () => {
  for (const find of ['find([100, 120])', 'photo.find([100, 120], {apart: 20})', "photo.find([100, 120], '#2846aa')"]) { const [one] = await made(`${find}${YELLOW}`); expect([find, isYellow(at(one!, 100, 120)), at(one!, 220, 120), at(one!, 20, 20)]).toEqual([find, true, [170, 50, 40], [200, 200, 196]]); }
  const [turned] = await made(`photo.turn(90).find([100, 120], {apart: 20})${YELLOW}`);
  expect([isYellow(at(turned!, H - 120, 100)), at(turned!, H - 120, 220)]).toEqual([true, [170, 50, 40]]);
  const [half] = await made(`photo.find([100, 120], {apart: 20}).only([0, 0, 320, 120])${YELLOW}`), [ground] = await made(`photo.find([20, 20], {apart: 12})${YELLOW}`);
  expect([isYellow(at(half!, 100, 80)), isBlue(at(half!, 100, 160)), isYellow(at(ground!, 20, 20)), isBlue(at(ground!, 100, 120))]).toEqual([true, true, true, true]);
  for (const [program, says] of [['photo.find([20, 20]).light(0.1)', /runs on into the ground[^]*In a line: photo\.find\('the jar/u], ['photo.find(found[1], {apart: 3}).light(0.1)', '`apart` goes with a spot'], ['photo.find([100, 120], {soft: 3}).light(0.1)', 'find takes no options, and not soft'], ['photo.find([100, 120], {apart: 900}).light(0.1)', 'apart goes from 1 to 200'], ['photo.find([60, 60, 140, 180]).light(0.1)', 'needs to know what is there'], ['photo.find([1, 2]).light(0.1)', 'photo.find(1).join(2)']] as const) await expect(made(program)).rejects.toThrow(says);
});

it('behind a place or a find, `reword` takes the old and the new words alone, and with a place it is as it was', async () => {
  const given: unknown[] = [], said: string[] = [], thing = (): Picture => ({ width: 80, height: 120, left: 60, top: 60, data: new Uint8ClampedArray(80 * 120 * 4).fill(255) });
  const stub = { files: { photos: ['a.jpg'] }, readPicture: () => Promise.resolve(photo()), savePicture: () => undefined, seen: (_: Picture, place: unknown) => place, traced: thing, reword: (of: Picture, place: unknown, old: string, now: string) => { given.push([place, old, now]); return of; } } as unknown as ChainCommands;
  const { end, names: { photo: line } } = photoChains(stub, (sentence) => { said.push(sentence); });
  line.only([70, 80, 130, 100]).reword('Old', 'New');
  line.find('the label', [[60, 60], [140, 60], [140, 180], [60, 180]]).reword('Old', '');
  line.reword([10, 10, 50, 30], 'Old', 'New');
  await end(() => false);
  expect([given, said]).toEqual([[[[70, 80, 130, 100], 'Old', 'New'], [[60, 60, 140, 180], 'Old', ''], [[10, 10, 50, 30], 'Old', 'New']], ['“Old” is “New” now. “Old” is gone. “Old” is “New” now.']]);
  await expect(made("photo.reword('Old', 'New')")).rejects.toThrow("photo.only([left, top, right, bottom]).reword('Amber Vanilla', 'Honey Oat')");
});

it('what was measured of a line comes back as facts, and its box and foot are a place on that line', async () => {
  const facts = (line: string): Promise<Facts> => written(`const f = await ${line}.facts; saveFile(JSON.stringify({...f, named: [f.box.left, f.box.top, f.box.right, f.box.bottom]}), 'f.json')`);
  expect(await facts('found[1]')).toMatchObject({ box: [60, 60, 140, 180], named: [60, 60, 140, 180], foot: 180, cutOff: [], filled: 1, color: '#2846aa', name: 'dark blue', colors: [{ color: '#2846aa', name: 'dark blue', share: 1 }], brightness: 0.278, light: { dark: 0.28, middle: 0.28, bright: 0.28 } });
  // All of the photo: largest first, and no two of them alike.
  const { colors, cutOff, light } = await facts('photo');
  expect([colors.map(({ color, share }) => [color, share]), cutOff, light.dark < light.middle]).toEqual([[['#c8c8c4', 0.75], ['#2846aa', 0.13], ['#aa3228', 0.13]], ['left', 'top', 'right', 'bottom'], true]);
  expect(unlikeColors([{ color: '#c8c8c4', name: 'light gray', share: 0.3 }, { color: '#2846aa', name: 'dark blue', share: 0.45 }, { color: '#bcbcb8', name: 'light gray', share: 0.25 }])).toEqual([{ color: '#c8c8c4', name: 'light gray', share: 0.55 }, { color: '#2846aa', name: 'dark blue', share: 0.45 }]);
  // As a place it counts the photo as it was seen, in a larger file and where the photo cuts it off, mirrored too.
  const large = await facts("open(resize(photo, {width: 960, height: 720, fit: 'stretch'})).find([200, 240], {apart: 20})");
  expect([large.box.map((one, n) => Math.abs(one - [120, 120, 280, 360][n]!) <= 1), large.color]).toEqual([[true, true, true, true], '#2846aa']);
  expect(await facts('photo.flip().only([0, 100, 100, 240])')).toMatchObject({ box: [0, 100, 100, 240], foot: 240, cutOff: ['left', 'bottom'] });
  const [back] = await made(`const line = found[1].ground('#ffffff', {size: [600, 600], shadow: false}), {box, foot} = await line.facts; line.only(box).only([0, foot - 20, 640, foot])${YELLOW}`);
  expect([isYellow(at(back!, 300, 390)), isBlue(at(back!, 300, 300)), at(back!, 5, 5)]).toEqual([true, true, [255, 255, 255]]);
});

it('the thing alone comes back clear around it and cut close, lies where it lay, and goes on as a line', async () => {
  const all = await made(`const a = await photo.only({cx: 100, cy: 120, r: 30}).alone, doc = newFile({width: 320, height: 240}); doc.add(fill(320, 240, '#ffffff')); doc.add(a);
    savePicture(a, 'a.png'); savePicture(doc.draw(), 'doc.png'); open(a).light(-0.5).save('dark.png');
    const green = await found[1].color('#2f8b46').alone, same = await found[1].cutout; savePicture(fill(green.data[1] > green.data[0] + 25 ? same.width : 1, same.height, '#ffffff'), 'n.png')`);
  const [a, doc, n, dark] = ['a.png', 'doc.png', 'n.png', 'dark.png'].map((name) => all.find((one) => one.name === name)!);
  expect([a!.width, a!.height, a!.bytes[3], a!.bytes[(30 * 60 + 30) * 4 + 3], [n!.width, n!.height], [dark!.width, dark!.height]]).toEqual([60, 60, 0, 255, [80, 120], [60, 60]]);
  expect([isBlue(at(doc!, 100, 120)), isBlue(at(doc!, 100, 95)), at(doc!, 72, 92), at(doc!, 20, 20)]).toEqual([true, true, [255, 255, 255], [255, 255, 255]]);
});

it('a picture is laid on top in the corner where the least is going on, off what is kept and what was found, and the line says where', async () => {
  const busy = 'open(change(photo, (r, g, b, a, x, y) => (y < 56 || x > 264 ? ((x * 7 + y * 13) % 5 < 2 ? [20, 20, 20, a] : [240, 240, 240, a]) : [r, g, b, a])))', corners = (one: Made[number]): boolean[] => [[30, 30], [290, 30], [30, 210], [290, 210]].map(([x, y]) => isGreen(at(one, x!, y!)));
  const laid = async (program: string): Promise<[boolean[], string | undefined]> => { const { results: [one], said } = await ran(program); return [corners(one!), said()?.say]; };
  expect(await laid(`photo.add(${BADGE})`)).toEqual([[false, true, false, false], 'The picture lies at the top right now.']);
  expect(await laid(`${busy}.add(${BADGE})`)).toEqual([[false, false, true, false], 'The picture lies at the bottom left now.']);
  expect((await laid(`${busy}.add(${BADGE}, {keep: [0, 180, 60, 240]})`))[0]![2]).toBe(false);
  // No corner is free of what was found: it is laid all the same, and not saved by itself.
  await expect(made(`found[1].add(${BADGE}, {fills: 0.2})`)).rejects.toThrow(/No corner is free[^]*\{fills: 0\.1\}[^]*\{at: /u);
  expect((await made(`const it = await photo.add(${BADGE}, {fills: 0.2}); savePicture(fill(it.wrong.length + 1, 1, '#ffffff'), 'n.png')`))[0]!.width).toBe(2);
  await expect(made(`photo.add(${BADGE}, {at: [0.3, 0.5], keep: found[1]})`)).rejects.toThrow('on what `keep` names');
  // Where they say, as large and as strong as they say; a place of the photo stays good behind it.
  const [half] = await made(`photo.add(${BADGE}, {at: 'bottom right', opacity: 0.5})`), [wide] = await made(`photo.add(fill(40, 20, '#28a046'), {at: [0.5, 0.1], fills: 0.5}).find(1).color('#2f8b46')`), [thing] = await made("photo.add(found[2], {at: 'top left', fills: 0.2})");
  expect([at(half!, 290, 210), at(half!, 266, 186)]).toEqual([[120, 180, 133], [200, 200, 196]]);
  expect([isGreen(at(wide!, 101, 24)), isGreen(at(wide!, 219, 24)), at(wide!, 99, 24), at(wide!, 221, 24), isGreen(at(wide!, 100, 120)), at(wide!, 220, 120)]).toEqual([true, true, [200, 200, 196], [200, 200, 196], true, [170, 50, 40]]);
  expect([at(thing!, 30, 40), at(thing!, 50, 40)]).toEqual([[170, 50, 40], [200, 200, 196]]);
  for (const [how, says] of [['{size: 3}', 'add takes {at, fills, opacity, keep}, and not size'], ["{at: 'center'}", "'bottom right', or [x, y]"], ['{at: [5, 5]}', 'x of at goes from 0 to 1'], ['{fills: 2}', 'fills goes from 0.01 to 1'], ['{opacity: 3}', 'opacity goes from 0 to 1'], ["{keep: '#ffffff'}", 'A color names none of these']] as const) await expect(made(`photo.add(${BADGE}, ${how})`)).rejects.toThrow(says);
  await expect(made('photo.add()')).rejects.toThrow('Here a picture is wanted');
});

it('the whole photo is mirrored, finds and places go along, and right behind a thing it is refused', async () => {
  const [across] = await made('photo.flip()'), [found] = await made("photo.flip().find(1).color('#2f8b46')"), [down] = await made(`photo.flip('down').only([60, 60, 140, 100])${YELLOW}`), [after] = await made("found[1].color('#2f8b46').flip()");
  // Across: what stood at x stands at W - 1 - x. Down: at H - 1 - y.
  expect([isBlue(at(across!, W - 1 - 100, 120)), at(across!, W - 1 - 220, 120), across!.bytes.length]).toEqual([true, [170, 50, 40], W * H * 4]);
  expect([isGreen(at(found!, W - 1 - 100, 120)), at(found!, W - 1 - 220, 120), isGreen(at(after!, W - 1 - 100, 120))]).toEqual([true, [170, 50, 40], true]);
  expect([isYellow(at(down!, 100, H - 1 - 80)), isBlue(at(down!, 100, H - 1 - 120))]).toEqual([true, true]);
  await expect(made('found[1].flip()')).rejects.toThrow('photo.flip(), and .find(');
  await expect(made("photo.flip('sideways')")).rejects.toThrow("'across'");
  await expect(made("photo.flip('down', {keep: 1})")).rejects.toThrow('flip takes no options');
});

it('`say`, `ask` and `refuse` tell the person without a line, as `answer` does', async () => {
  const told = async (program: string): Promise<unknown> => { const { results, said } = await ran(program); return [said(), results.length]; };
  for (const [word, did] of [['say', 'done'], ['ask', 'ask'], ['refuse', 'refuse']] as const) expect(await told(`${word}('The lid is missing in this photo.')`)).toEqual(await told(`answer({say: 'The lid is missing in this photo.', did: '${did}'})`));
  expect(await told("say('The lid is missing in this photo.')")).toEqual([{ did: 'done', say: 'The lid is missing in this photo.', value: null }, 0]);
  expect(await told("photo.light(0.2); say('A touch lighter.')")).toEqual([{ did: 'done', say: 'A touch lighter.', value: null }, 1]);
  await expect(ran("say('one'); ask('two')")).rejects.toThrow('has answered already');
  await expect(ran('refuse()')).rejects.toThrow('answer needs say');
});

/** Saved programs are written in these words. A line here is never changed or taken away; what version 2 adds gets a record of its own. */
const VERSION_1 = {
  steps: { find: 2, part: 2, only: 2, join: 1, without: 1, grow: 1, shrink: 1, rim: 1, color: 2, light: 1, ground: 2, away: 2, write: 2, print: 3, reword: 3, turn: 2, fit: 3, change: 1, own: 1, save: Infinity, say: 1 },
  options: { only: ['soft'], color: ['keep', 'all'], light: ['white'], ground: ['size', 'on', 'shadow', 'fills', 'at'], away: ['keep'], write: ['keep', 'as', 'at', 'was', 'color', 'shape', 'size'], print: ['on', 'size', 'at', 'keep'], turn: ['level'], fit: ['keep', 'at', 'margin', 'weight'] },
  names: ['photo', 'photos', 'found', 'find', 'open', 'mix', 'layers', 'readPicture'], given: ['mask', 'sure', 'parts'],
} as const;
/** Of version 2. Version 3 adds no name: a layer takes a picture, a line, or a function of its old picture (composed.test.ts). */
const ADDED = { steps: { blur: 2 }, options: { light: ['warmer'], blur: ['keep', 'depth'] } } as const;
it('what is frozen is not renamed, taken away and does not take less', async () => {
  expect(FRONT).toEqual({ version: 3, isFrozen: true });
  for (const [step, most] of Object.entries({ ...VERSION_1.steps, ...ADDED.steps })) { expect(STEPS).toContain(step); expect(TAKES[step as keyof typeof TAKES].most, step).toBeGreaterThanOrEqual(most); }
  for (const [step, options] of [...Object.entries(VERSION_1.options), ...Object.entries(ADDED.options)]) expect(TAKES[step as keyof typeof TAKES].how, step).toEqual(expect.arrayContaining([...options]));
  await made(`const there = {${VERSION_1.names.join(', ')}}; for (const [name, one] of Object.entries(there)) if (!one) throw new Error(name);
    for (const one of ${JSON.stringify(VERSION_1.given)}) if (!(found[1][one] instanceof Promise)) throw new Error(one);
    if ([typeof project, typeof brand, typeof recipe].some((one) => one !== 'undefined')) throw new Error('kept for later');
    photo.light(0.1);`);
});
