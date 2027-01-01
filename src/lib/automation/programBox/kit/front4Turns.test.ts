/** What cost front 4 a turn in the comparison of 84 wishes: the very ways those programs were written, each done now without being sent back. */
import { describe, expect, it } from 'vitest';

import { KEPT_LIST } from '@/lib/automation/programBox/keptNames';

import type { KitResult } from './folder';
import { at, isGreen, made, named, names, ran, shelfOf, type One, type Start } from './lines.harness';
import { fill, type Picture } from './pictures';
import { TABLE_FILE } from './setPlan';

const FOUR: Start = { front: 4 }, SHELF: Start = { front: 4, desk: false, files: { [KEPT_LIST]: [] } };
/** One program behind the other: what the first one kept lies on the shelf of the second. */
const then = async (first: string, second: string): Promise<KitResult[]> => [...await made(second, [], { ...SHELF, files: shelfOf(await made(first, [], SHELF)) })].filter(({ name }) => !name?.startsWith('~kept'));
/** What a program printed. */
async function printed(program: string, start: Start = FOUR): Promise<string> { const said: string[] = []; await ran(program, [], { ...start, print: (...all: readonly unknown[]) => { said.push(all.map(String).join(' ')); } }); return said.join('\n'); }
const pictureOf = (all: readonly KitResult[]): One => all.filter((one) => one.kind === 'picture').at(-1)!;

describe('nobody has to write await', () => {
  const RESULT = "keep('result', photo.light(0.3)); keep('m', await found[2].mask); keep('much', 0.4); keep('box', [200, 200, 400, 500]);";
  it('a kept picture goes into px as it is, with a mask that waits, too', async () => {
    const all = await then(RESULT, "const m = px.soften(found[2].mask, 2); open(px.composite(kept('result'), photo, m)).save('back.png');");
    // The red thing is the photo's own again, and beside it the picture stays lighter.
    expect(at(pictureOf(all), 220, 120)).toEqual([170, 50, 40]);
    expect(at(pictureOf(all), 20, 20)[0]).toBeGreaterThan(205);
  });
  it('the program reads its size and its pixels at once', async () => {
    const all = await then(RESULT, "const base = kept('result'); const out = {width: base.width, height: base.height, left: 0, top: 0, data: new Uint8ClampedArray(base.data)}; out.data[0] = 7; const {width} = base; console.log(width, base.data.length); open(out).save('own.png');");
    expect(at(pictureOf(all), 0, 0)[0]).toBe(7);
  });
  it('what code writes into a kept picture is in it, and what is kept stays as it was', async () => {
    const all = await then(RESULT, "const base = kept('result'); base.data.fill(9); const other = kept('result'); open({...base}).save('a.png'); open(other).save('b.png');");
    const [a, b] = all.filter((one) => one.kind === 'picture') as [One, One];
    expect(at(a, 5, 5)).toEqual([9, 9, 9]);
    expect(at(b, 5, 5)[0]).toBeGreaterThan(205);
  });
  it('a kept number, box and mask are used where they stand', async () => {
    const all = await then(RESULT, "photo.only(kept('m')).light(kept('much')).save('a.png'); console.log(kept('box')[2] - kept('box').left, px.count(kept('m')));");
    expect(at(pictureOf(all), 20, 20)).toEqual([200, 200, 196]);
    expect(at(pictureOf(all), 220, 120)[0]).toBeGreaterThan(175);
  });
  it('a line goes into px, and what comes out goes on into steps, options, keep and open', async () => {
    const all = await made("const paper = px.averageColor(photos[0]); const m = px.grow(photo.only([60, 60, 140, 180]).mask, 2); keep('m', m); open(px.composite(photo.light(0.4), '#00ff00', m)).fit([320, 240], {keep: m}).save('a.png'); found[2].background(paper).save('b.png');", [], SHELF), [a, b] = all.filter((one) => one.name === 'a.png' || one.name === 'b.png') as [One, One];
    expect(at(a, 150, 120)).toEqual([0, 255, 0]);
    expect(at(b, 100, 100)[2]).toBeLessThan(185);
  });
  it('found[1] in px is the thing where a picture is wanted, and its mask where a mask is', async () => {
    expect(await printed('console.log(px.averageColor(found[1]), px.count(found[1]), px.averageColor(photo, found[2]), found[1].mask.box.right);')).toContain('#2846aa 9600 #aa3228 140');
  });
  it('px.invert of a thing is all but that thing, and of a whole photo its negative', async () => {
    const [ground] = await made("open(px.composite(photo, '#00ff00', px.invert(found[1]))).save('a.png');", [], FOUR) as [One];
    expect([at(ground, 100, 100), at(ground, 20, 20)]).toEqual([[40, 70, 170], [0, 255, 0]]);
    const [negative] = await made("open(px.invert(photo)).save('b.png');", [], FOUR) as [One];
    expect(at(negative, 20, 20)).toEqual([55, 55, 59]);
    const all = await made("keep('whole', photo); keep('blue', found[1]); open(px.composite(px.invert(kept('whole')), '#00ff00', px.invert(kept('blue')))).save('c.png');", [], SHELF), both = all.find((one) => one.name === 'c.png') as One;
    expect([at(both, 100, 100), at(both, 20, 20)]).toEqual([[215, 185, 85], [0, 255, 0]]);
  });
  it('whoever asks a line for its numbers at once hears how it is written', async () => {
    await expect(made('console.log(found[1].facts.color);', [], FOUR)).rejects.toThrow('Reading takes a moment: write “(await found[1].facts).color”.');
    await expect(made('const a = px.blur(photos[0], 3); console.log(a.width);', [], FOUR)).rejects.toThrow('write “await px.blur(…)”');
  });
  it('a name that nothing is kept under is said when it is asked for, and not before', async () => {
    await expect(made("if (false) kept('nothing').data; photo.light(0.2).save('a.png');", [], SHELF)).resolves.toHaveLength(1);
    await expect(made("px.blur(kept('nothing'), 2);", [], SHELF)).rejects.toThrow('Nothing is kept as “nothing”');
  });
  it('what this very program has kept is there at once, too, and goes on as the line it was', async () => {
    expect(await printed("keep('m', px.soften(await found[1].mask)); const lit = await found[1].light(0.3); keep('lit', lit); keep('n', [1, 2]); console.log(kept('m').width, kept('m').box.right > 139, kept('lit').height, kept('n')[1]);", SHELF)).toContain('320 true 240 2');
    const all = await made("const lit = await found[1].light(0.3); keep('lit', lit); kept('lit').recolor('#00aa00').save('a.png');", [], SHELF), one = all.find(({ name }: One) => name === 'a.png') as One;
    expect(isGreen(at(one, 100, 100))).toBe(true);
    expect(at(one, 20, 20)).toEqual([200, 200, 196]);
  });
  it('keep of several lines in one says how they are kept, and numbers on their way are waited for', async () => {
    await expect(made("keep('cuts', {a: found[1], b: found[2]});", [], SHELF)).rejects.toThrow('keep: “cuts” holds several things, and each is kept under a name of its own: for (const [name, one] of Object.entries(all)) keep(name, one).');
    const all = await made("keep('n', {of: px.averageColor(photo.light(0.2)), b: 3});", [], SHELF), file = all.find(({ name }: One) => name?.includes('n~')) as One;
    expect(JSON.parse(new TextDecoder().decode(file.bytes))).toMatchObject({ is: 'value', value: { b: 3 } });
    expect(new TextDecoder().decode(file.bytes)).toMatch(/"of":(?!\{\})/u);
  });
  it('a place that was named and never used is no fault of a program that did something else', async () => {
    expect(names(await made("const area = photo.only([10, 10, 50, 50]); keep('b', await photo.light(0.2));", [], SHELF)).some((name) => name.includes('b~'))).toBe(true);
    await expect(made('photo.only([10, 10, 50, 50]);', [], FOUR)).rejects.toThrow('does nothing with it');
  });
  it('under front 3 all of it is as it was', async () => {
    const files = shelfOf(await made(RESULT, [], { ...SHELF, front: 3 }));
    await expect(made("const base = kept('result'); console.log(base.width);", [], { ...SHELF, front: 3, files })).rejects.toThrow('Reading takes a moment: write “await kept(\'result\')”.');
  });
  it('under front 3 a command waits for a picture that is still being made and says so once; code that reads it, or lays it into a file, is stopped', async () => {
    const how = { ...SHELF, front: 3 as const, files: shelfOf(await made(RESULT, [], { ...SHELF, front: 3 })) }, small = "const base = kept('result'), small = resize(base, {width: 160}); savePicture(small, 'a.png');";
    const one = (await made(small, [], how)).find(({ name }: One) => name === 'a.png') as One;
    expect([(one as Sized).width, at(one, 2, 2)]).toEqual([160, at((await made("savePicture(resize(await kept('result'), {width: 160}), 'a.png');", [], how)).find(({ name }: One) => name === 'a.png') as One, 2, 2)]);
    expect((await printed(small, how)).split('waited for it')).toHaveLength(2);
    expect(await printed("savePicture(resize(await kept('result'), {width: 160}), 'a.png');", how)).not.toContain('waited for it');
    await expect(made("const small = resize(kept('result'), {width: 160}); console.log(small.width);", [], how)).rejects.toThrow('write “await resize(…)”');
    // A number that is on its way is none yet: nothing is reckoned or said with it.
    for (const use of ['Math.min(900, high)', 'high > 5', "'It is ' + high", '`${high}`']) await expect(made(`const high = tallest(kept('result')); const now = ${use}; savePicture(await kept('result'), 'a.png');`, [], how)).rejects.toThrow('write “await tallest(…)”');
    await expect(made("const doc = newFile({width: 20, height: 20}); doc.add(kept('result'), {name: 'a'}); savePicture(doc.draw(), 'a.png');", [], how)).rejects.toThrow('Reading takes a moment');
    await expect(made("savePicture(resize(kept('nothing'), {width: 160}), 'a.png');", [], how)).rejects.toThrow('nothing');
  });
});

type Sized = Extract<One, { kind: 'picture' }>;
const sizeOf = (one: One): string => `${(one as Sized).width.toString()}x${(one as Sized).height.toString()}`;
const isBlue = ([r, , b]: readonly number[]): boolean => b! > r! + 60, isRed = ([r, , b]: readonly number[]): boolean => r! > b! + 60;
/** Around the pixels that are so. */
function around(one: One, is: (rgb: readonly number[]) => boolean): readonly [number, number, number, number] {
  const { height, width } = one as Sized;
  let [left, top, right, bottom] = [width, height, 0, 0];
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (is(at(one, x, y))) { left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1); }
  return [left, top, right, bottom];
}
const near = (one: readonly number[], other: readonly number[], by = 3): void => { one.forEach((value, n) => { expect(Math.abs(value - other[n]!), `${one.join(', ')} beside ${other.join(', ')}`).toBeLessThanOrEqual(by); }); };
const lone = (one: KitResult[]): One => pictureOf(one);
/** A photo of one blue thing, and the app's own cut of it. */
const single = (left: number, top: number, right: number, bottom: number, ground = '#c8c8c4'): Picture => { const all = fill(320, 240, ground); for (let y = top; y < bottom; y += 1) for (let x = left; x < right; x += 1) all.data.set([40, 70, 170], (y * 320 + x) * 4); return { ...all, left: 0, top: 0 }; };
const cutsBlue = (files: Readonly<Record<string, Picture>>): Start['ask'] => (header, own) => {
  const { box: { bottom, left, right, top }, of } = header as unknown as { readonly box: Readonly<Record<'bottom' | 'left' | 'right' | 'top', number>>; readonly of: { readonly file?: string; readonly own?: { readonly width: number } } }, from = of.file === undefined ? { data: own as unknown as Uint8ClampedArray, width: of.own!.width } : files[of.file]!, wide = right - left, payload = new Uint8ClampedArray(wide * (bottom - top) * 4);
  for (let y = top; y < bottom; y += 1) for (let x = left; x < right; x += 1) { const p = (y * from.width + x) * 4; if (from.data[p + 2]! > from.data[p]! + 60) payload.set(from.data.subarray(p, p + 4), ((y - top) * wide + x - left) * 4); }
  return Promise.resolve({ header: { left, top, width: wide, height: bottom - top, foot: bottom, step: 'cut' }, payload }) as never;
};
const SET = { 'a.jpg': single(60, 60, 140, 180), 'b.jpg': single(100, 40, 220, 200, '#b0b0ac') }, BOXES: Readonly<Record<string, readonly number[]>> = { 'a.jpg': [60, 60, 140, 180], 'b.jpg': [100, 40, 220, 200] };
/** Two photos of a set, with what the host measured of them. */
const OF_SET: Start = { front: 4, desk: false, ask: cutsBlue(SET), files: { ...SET, [TABLE_FILE]: { is: 'creative-gates-set-table', version: 1, counted: 'own', mostLarger: 2, steps: null, groups: null, rows: Object.entries(BOXES).map(([name, box]) => ({ name, width: 320, height: 240, box, fills: 0.5, foot: box[3]! / 240, ground: '#c8c8c4', brightness: 0.7, sharpness: 0.8, colors: [], kind: 'plain' })) } } };

describe('a step that needs a thing takes the one of its photo', () => {
  it('on each photo of a set', async () => {
    const all = await made("const ground = px.borderColor(photos[1]); photos.each((one) => one.background(ground)).say('One ground for both.'); ", [], OF_SET);
    expect(all).toHaveLength(2);
    for (const [n, one] of all.entries()) { near(at(one, 4, 4), [176, 176, 172], 1); near(around(one, isBlue), Object.values(BOXES)[n]!, 1); }
    const clear = await made("photos.each((one) => one.background('transparent', {shadow: false}).own((picture) => px.trim(picture)))", [], OF_SET);
    expect(clear.map(sizeOf)).toEqual(['80x120', '120x160']);
  });
  it('of what was kept, and by any name without a box', async () => {
    const kept = await then("keep('result', found[1].background('#ffffff', {shadow: false}));", "kept('result').move(100, 0).save('a.png');");
    near(around(lone(kept), isBlue), [160, 60, 240, 180], 1);
    const own = { ...SHELF, ask: cutsBlue(SET), files: { ...SHELF.files, 'a.jpg': SET['a.jpg'] } };
    near(around(lone(await made("open(px.blur(photo, 1)).find('the mug').background('#ffffff', {shadow: false, size: [240, 240], fills: 0.5}).save('a.png');", [], own)), isBlue), [80, 74, 160, 194], 14);
  });
  it('of several none is guessed: they are named with their numbers', async () => {
    await expect(made("photo.background('#ffffff')", [], FOUR)).rejects.toThrow('background needs one thing, and 2 stand here: found[1] (dark blue, at [60, 60, 140, 180]), found[2] (red, at [180, 60, 260, 180]). Name it: found[1].background(…); all of them as one: found[1].join(found[2]).background(…).');
    await expect(made("photo.find('the mug').light(0.2)", [], FOUR)).rejects.toThrow('Which one is meant? 2 things stand here');
    await expect(made('photo.shadow()', [], FOUR)).rejects.toThrow('shadow needs one thing, and 2 stand here');
  });
  it('front 3 still asks for the thing', async () => {
    await expect(made("photos.map((one) => one.ground('#ffffff'))", [], { ...OF_SET, front: 3 })).rejects.toThrow("ground needs a thing: photo.find('the jar with its lid', [left, top, right, bottom]).ground(…).");
  });
});

describe('numbers and words where a thing goes', () => {
  /** How far apart the two things stand, in pixels of the picture. */
  const gapOf = async (gap: string, size = '[2000, 1000]'): Promise<number> => { const one = lone(await made(`together([found[1], found[2]], {ground: '#ffffff', size: ${size}, gap: ${gap}}).save('a.png')`, [], FOUR)), [, , right] = around(one, isBlue), [left] = around(one, isRed); return left - right; };
  it('a gap above 1 is pixels as one sees them, below 1 a share of the shorter side', async () => {
    near([await gapOf('60'), await gapOf('0.12'), await gapOf('60', '[500, 250]')], [120, 120, 60], 5);
    await expect(gapOf('400')).rejects.toThrow('Above 1 it counts pixels as the picture is seen, its longer side 1000; a share of the shorter side is below 1.');
    await expect(made("together([found[1], found[2]], {gap: 60}).save('a.png')", [], { front: 3, desk: false })).rejects.toThrow();
  });
  it('things that are still being made go into together, and so does the color of an edge', async () => {
    const one = lone(await made("together([px.cut(found[1], [0, 0, 80, 60]), found[2]].slice(1).concat(found[1]), {ground: px.borderColor(photo)}).save('a.png')", [], FOUR));
    near(at(one, 3, 3), [200, 200, 196], 1);
  });
  it('a thing in a picture that was set together is where it stands there', async () => {
    const one = lone(await made("const lamp = found[2]; together([found[1], lamp], {ground: '#ffffff', size: [600, 300]}).only(lamp).light(-1).save('a.png')", [], FOUR)), plain = lone(await made("together([found[1], found[2]], {ground: '#ffffff', size: [600, 300]}).save('a.png')", [], FOUR)), [left, top, right, bottom] = around(plain, isRed);
    const x = (left + right) >> 1, y = (top + bottom) >> 1, sum = (all: readonly number[]): number => all.reduce((a, b) => a + b, 0);
    expect(sum(at(one, x, y))).toBeLessThan(0.7 * sum(at(plain, x, y)));
    near(around(one, isBlue), around(plain, isBlue), 1);
    await expect(made("together([found[1], found[2]], {ground: '#ffffff', size: [900, 500]}).label([{at: found[1], say: 'Mug'}, {at: found[2], say: 'Lamp'}], {keep: found[1]}).save('a.png')", [], FOUR)).resolves.toHaveLength(1);
  });
  it('the color of an edge is a color everywhere, with `color` and `even` beside it', async () => {
    const all = await made("const paper = px.borderColor(photo), {color, even} = paper; found[1].background(paper, {shadow: false}).save('a.png'); found[1].background((paper.hex ?? px.toHex(paper.rgb ?? paper))).save('b.png'); photo.text('Sale', {keep: found[1], at: 'top', color: paper}).save('c.png'); console.log(color, even, paper.color ?? 'none', `${paper}`, paper === color, px.hex(paper));", [], FOUR);
    expect(names([...all])).toEqual(['a.png', 'b.png', 'c.png']);
    near(at(named(all, 'a.png'), 220, 120), [200, 200, 196], 1);
    expect(await printed('const paper = px.borderColor(photo); console.log(paper.color, paper.even > 0.9, `${paper}`, JSON.stringify({paper}));')).toBe('#c8c8c4 true #c8c8c4 {"paper":"#c8c8c4"}');
    const [set] = await made('photos.same({ground: px.borderColor(photos[1])})', [], OF_SET), [layered] = await made("layers('a.psd').set({Bag: px.borderColor(photo)}).save('a.jpg')", [], FOUR);
    near(at(layered!, 160, 130), [200, 200, 196], 1);
    near(at(set!, 4, 4), [176, 176, 172], 1);
  });
  const placed = async (how: string): Promise<readonly number[]> => around(lone(await made(`found[1].background('#ffffff', {shadow: false, ${how}}).save('a.png')`, [], FOUR)), isBlue);
  it('three numbers are a color wherever a step takes one, and no color is taken for another in silence', async () => {
    const [ground] = await made('found[1].background([200, 30, 30]);', [], FOUR) as [One];
    expect(at(ground, 5, 5)).toEqual([200, 30, 30]);
    const [rim] = await made('found[1].outline(px.hex(px.averageColor(found[2])), 6);', [], FOUR) as [One];
    expect(at(rim, 57, 100)).toEqual([170, 50, 40]);
    const [both] = await made('together([found[1], found[2]], {ground: [200, 30, 30]});', [], FOUR) as [One];
    expect(at(both, 5, 5)).toEqual([200, 30, 30]);
    for (const one of await made('photos.same({ground: [200, 30, 30], size: [240, 240], fills: 0.4});', [], OF_SET)) expect(at(one, 5, 5)).toEqual([200, 30, 30]);
    await expect(made('found[1].glow([1, 2], 8);', [], FOUR)).rejects.toThrow('1,2');
    expect((await ran('photo.text([1, 2, 3], {keep: []});', [], FOUR)).said()?.say).toContain('1 2 3');
  });
  it('background takes a corner word, a spot as seen, and shares', async () => {
    const middle = ([left, , right]: readonly number[]): number => (left! + right!) / 2, corner = await placed("size: [400, 200], fills: 0.5, at: 'bottom right'"), low = await placed("size: [400, 200], fills: 0.5, at: 'bottom'"), spot = await placed('size: [400, 200], fills: 0.5, at: [100, 180]'), share = await placed('size: [400, 200], fills: 0.5, at: [0.25, 0.9]');
    expect([corner[2]! > 350, corner[2]! <= 400, corner[3]! > 180, corner[3]! <= 200]).toEqual([true, true, true, true]);
    near([middle(low)], [200]);
    near(spot, share, 1);
    near([middle(spot), spot[3]!], [100, 180]);
    await expect(placed("size: '3:1', fills: 0.5, at: [1100, 450]")).rejects.toThrow('background: at [1100, 450] lies outside of the new picture, which is 720 by 240 as it is seen');
    await expect(placed("at: 'the corner'")).rejects.toThrow("a word like 'bottom right', shares of the new picture from 0 to 1 like [0.5, 0.9], or a spot as the new picture is seen");
  });
  it('place and fit take the same, and place a box', async () => {
    const green = ([r, g, b]: readonly number[]): boolean => g! > r! + 60 && g! > b! + 60, of = async (line: string): Promise<readonly number[]> => around(lone(await made(`${line}.save('a.png')`, ['green.png'], FOUR)), green);
    near(await of("photo.place('green.png', {at: [200, 40], fills: 0.2})"), [176, 22, 224, 58], 2);
    near(await of("photo.place('green.png', {at: [20, 20, 60, 50]})"), [20, 20, 60, 50], 1);
    const [left, , right] = around(lone(await made("photo.fit([400, 200], {keep: found[1], at: 'bottom right'}).save('a.png')", [], FOUR)), isBlue);
    expect((left + right) / 2).toBeGreaterThan(230);
  });
  it('soften and feather without a number are a fine edge', async () => {
    const [soft, own] = await made("found[1].feather().light(0.6).save('a.png'); open(px.composite(photo, '#00ff00', px.soften(found[1].mask))).save('b.png');", [], FOUR) as [One, One];
    for (const one of [soft, own]) { expect(at(one, 100, 120)).not.toEqual([40, 70, 170]); near(at(one, 20, 20), [200, 200, 196], 1); }
    expect(at(own, 60, 120)[1]).toBeGreaterThan(90);
    expect(at(own, 60, 120)[1]).toBeLessThan(250);
    await expect(made('photo.only([60, 60, 140, 180]).soften().light(0.2)', [], { front: 3 })).rejects.toThrow();
  });
});

describe('shadows, words behind a thing and one thing that turns', () => {
  /** How dark it is on white beside what stands on it. */
  const dark = (one: One, [left, top, right, bottom]: readonly number[]): number => { let sum = 0; for (let y = top!; y < bottom!; y += 1) for (let x = left!; x < right!; x += 1) { const [r, g, b] = at(one, x, y); if (Math.abs(r! - b!) < 12) sum += 255 - (r! + g! + b!) / 3; } return sum; };
  const cast = async (how: string): Promise<One> => lone(await made(`found[1].background('#ffffff')${how}.save('a.png')`, [], FOUR));
  it('a shadow lies on the ground, however soft, and falls away from where the light comes; right and down make a drop shadow', async () => {
    const ground = await cast('.shadow({strength: 0.9, soft: 0.5})'), left = await cast(".shadow({strength: 0.9, soft: 0.2, from: 'left'})"), right = await cast(".shadow({strength: 0.9, soft: 0.2, from: 'right'})"), drop = await cast('.shadow({strength: 0.9, soft: 4, right: 20, down: 5})');
    // Beside its upper half nothing is dark, unless it is a drop shadow.
    expect([dark(ground, [142, 62, 200, 110]), dark(left, [142, 62, 200, 110])]).toEqual([0, 0]);
    expect(dark(drop, [142, 70, 158, 110])).toBeGreaterThan(10_000);
    expect(dark(ground, [40, 160, 200, 200])).toBeGreaterThan(5000);
    expect(dark(left, [142, 130, 220, 200])).toBeGreaterThan(2 * dark(left, [0, 130, 58, 200]));
    expect(dark(right, [0, 130, 58, 200])).toBeGreaterThan(2 * dark(right, [142, 130, 220, 200]));
    // The new ground says it in its own words, too.
    near([dark(lone(await made("found[1].background('#ffffff', {shadow: {strength: 0.9, soft: 0.2, from: 'left'}}).save('a.png')", [], FOUR)), [142, 130, 220, 200])], [dark(left, [142, 130, 220, 200])], 60);
  });
  it('a shadow behind a new ground takes the place of the one that the ground drew', async () => {
    const weak = await cast('.shadow({strength: 0.1})'), own = await cast(''), none = await cast('.shadow({strength: 0})'), all = [0, 0, 320, 240];
    expect(dark(own, all)).toBeGreaterThan(3 * dark(weak, all));
    expect(dark(none, all)).toBe(0);
  });
  it('words stand behind a thing, large, the thing before their lower part', async () => {
    const behind = lone(await made("found[1].background('#ffffff', {size: [400, 240], fills: 0.5, shadow: false}).text('SALE', {as: 'title', at: {behind: true}, color: '#a02020'}).save('a.png')", [], FOUR)), word = around(behind, isRed), thing = around(behind, isBlue);
    expect(word[2] - word[0]).toBeGreaterThan(0.6 * 400);
    expect(word[3]).toBeGreaterThan(thing[1]);
    expect(word[1]).toBeLessThan(thing[1]);
    // The ground is calm, so it stays as it is, also where the photo has it.
    expect(at(behind, 3, 3)).toEqual([255, 255, 255]);
    expect(at(lone(await made("found[1].text('SALE', {at: {behind: true}, color: '#1c2842'}).save('a.png')", [], FOUR)), 3, 20)).toEqual([200, 200, 196]);
    // Another thing that the words reach stands before them, too; one that a new ground has taken away does not.
    near(around(lone(await made("found[1].text('SALE', {at: {behind: true}, color: '#1c2842'}).save('a.png')", [], FOUR)), isRed), [180, 60, 260, 180], 1);
    const [, , wide] = around(lone(await made("found[1].background('#ffffff', {shadow: false}).text('SALE', {at: {behind: true}, color: '#a02020'}).save('a.png')", [], FOUR)), isRed);
    expect(wide).toBeGreaterThan(260);
    // Not a pixel of the thing is covered.
    near([thing[2] - thing[0], thing[3] - thing[1]], [80, 120], 2);
    await expect(made("found[1].text('A very long sentence that never fits behind one thing at all, not even small', {at: {behind: true}})", [], FOUR)).rejects.toThrow('or shorten the words.');
    await expect(made("photo.place('green.png', {at: {behind: true}})", ['green.png'], FOUR)).rejects.toThrow('place: at takes one side');
  });
  it('rotate behind a thing turns that one on its foot, and the rest stays', async () => {
    const one = lone(await made("found[1].rotate(16).save('a.png')", [], FOUR)), [left, top, right, bottom] = around(one, isBlue);
    expect(right - left).toBeGreaterThan(100);
    near([bottom], [180], 2);
    expect(top).toBeGreaterThan(40);
    near(around(one, isRed), [180, 60, 260, 180], 1);
    // Where it stood before there is the ground.
    near(at(one, 64, 64), [200, 200, 196], 8);
    const set = lone(await made("found[1].rotate(16).background('#a8d8c4', {on: 'floor', shadow: true}).shadow({strength: 0.6, soft: 10}).save('a.png')", [], FOUR));
    near(at(set, 10, 10), [168, 216, 196], 1);
    await expect(made('found[1].rotate(0, {level: true})', [], FOUR)).rejects.toThrow('photo.rotate(0, {level: true})');
    await expect(made('found[1].turn(16)', [], { front: 3 })).rejects.toThrow('turn turns the whole photo');
  });
  it('a thing that came out smaller than it was asked for is saved all the same; a refusal begins with its reason', async () => {
    expect(await made("found[1].background('#ffffff', {size: [1600, 800], fills: 0.6}).save('a.png')", [], FOUR)).toHaveLength(1);
    await expect(made("found[1].background('#ffffff', {size: [400, 400], at: [0.02, 0.9], fills: 0.6}).save('a.png')", [], FOUR)).rejects.toThrow(/^(?!Nothing|So ).*cut off there: another place in \{at\}, or a smaller \{fills\}\. So nothing of this line was saved\./u);
  });
  it('imagine leaves a find as it was, too', async () => {
    const all = await made("open(await imagine(photo, 'the same on a green table', {keep: found[1]})).save('a.png')", [], { ...FOUR, ask: () => Promise.resolve({ header: { step: 'drawn' }, payload: fill(320, 240, '#28a046').data }) as never });
    near(around(lone(all), isBlue), [60, 60, 140, 180], 1);
    expect(at(lone(all), 220, 120)).toEqual([40, 160, 70]);
  });
});
