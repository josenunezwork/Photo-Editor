import { readFileSync } from 'node:fs';

import { expect, it } from 'vitest';

import { chainPage } from '@/lib/automation/program/chainPage';

import { unlikeColors } from './lineFacts';
import { HANDED, type Facts } from './lineFront';
import { SECOND } from './lineNames';
import { at as atOf, isGreen, made as madeHere, ran as ranHere, type One } from './lines.harness';
import { photoChains, type ChainCommands } from './photoChain';
import { fill, type Picture } from './pictures';

/** The photo of the harness: a blue thing and a red one on gray, both found. */
const W = 320, H = 240;
type Made = readonly { readonly name: string; readonly width: number; readonly height: number; readonly bytes: Uint8Array }[];
const ran = ranHere as unknown as (program: string) => Promise<{ readonly results: Made; readonly said: Awaited<ReturnType<typeof ranHere>>['said'] }>, made = madeHere as unknown as (program: string) => Promise<Made>;
const at = (one: Made[number], x: number, y: number): number[] => atOf(one as unknown as One, x, y), photo = (): Picture => fill(W, H, '#c8c8c4');
const isBlue = (rgb: readonly number[]): boolean => rgb[2]! > rgb[0]! + 60;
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

/** A jar with a gray wall, a little dark inside, and a solid red print, on an even ground; and a mug on one that has a soft shadow beside it. */
const JAR = `const jar = open(change(photo, (r, g, b, a, x, y) => { const isIn = x >= 100 && x < 200 && y >= 60 && y < 200; if (!isIn) return [240, 236, 228, 255]; if (x < 103 || x >= 197) return [168, 166, 162, 255]; return x >= 130 && x < 160 && y >= 100 && y < 130 ? [190, 40, 40, 255] : [229, 226, 218, 255]; })).find('the jar', [[100, 60], [200, 60], [200, 200], [100, 200]]);`;
it('a new ground shows through what is said to be clear, also at another size, its print stays, and where nothing can be made clear the line says so', async () => {
  const [shut] = await made(`${JAR} jar.ground('#466e96', {shadow: false})`), [open] = await made(`${JAR} jar.ground('#466e96', {shadow: false, clear: [100, 60, 200, 200]})`), [large] = await made(`${JAR} jar.ground('#466e96', {shadow: false, size: [320, 240], fills: 0.8, clear: [100, 60, 200, 200]})`);
  const isThrough = ([r, , b]: readonly number[]): boolean => b! > r! + 40, isPrint = ([r, g]: readonly number[]): boolean => r! > g! + 90;
  expect([isThrough(at(shut!, 180, 80)), isThrough(at(open!, 180, 80)), isPrint(at(open!, 145, 115)), isThrough(at(large!, 190, 60)), isPrint(at(large!, 153, 99))]).toEqual([false, true, true, true, true]);
  await expect(made(`${JAR} jar.ground('#466e96', {clear: [10, 10, 40, 40]})`)).rejects.toThrow('Nothing could be made clear');
  await expect(made("found[1].ground('#ffffff', {clean: 1})")).rejects.toThrow('ground takes {size, on, shadow, fills, at, open}, and not clean');
});

it('a thing that stays where it stood keeps the shadow it has in the photo, and the person is told which shadow it is', async () => {
  const cast = "const mug = open(change(photo, (r, g, b, a, x, y) => { if (x >= 100 && x < 180 && y >= 60 && y < 180) return [40, 70, 170, 255]; const off = Math.hypot(Math.max(0, x - 200, 170 - x) / 40, (y - 176) / 14), dark = Math.max(0, 1 - off) * 70; return [214 - dark, 212 - dark, 208 - dark, 255]; })).find('the mug', [[100, 60], [180, 60], [180, 180], [100, 180]]);";
  const own = await ran(`${cast} mug.ground('#ffffff')`), floor = await ran(`${cast} mug.ground('#ffffff', {on: 'floor'})`);
  expect([own.said()!.say.includes('its shadow is the photo’s own') || own.said()!.say.includes('Its shadow is the photo’s own'), floor.said()!.say.includes('hadow')]).toEqual([true, false]);
  // Where the photo is dark beside it the new ground is, too, and nothing of the shadow lies where the photo has none.
  expect([at(own.results[0]!, 200, 176)[0]! < 215, at(own.results[0]!, 60, 176)]).toEqual([true, [255, 255, 255]]);
});
