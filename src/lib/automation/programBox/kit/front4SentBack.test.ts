/** What sent programs of front 4 back in the second comparison, on 84 wishes that no builder had seen: each way of writing it does its job now, or says how it is written. */
import { expect, it } from 'vitest';

import { at, isGreen, made, type One, type Start } from './lines.harness';
import { cut, fill, type Picture } from './pictures';

const FOUR: Start = { front: 4 }, refused = async (program: string, says: string | RegExp, start: Start = FOUR): Promise<void> => { await expect(made(program, [], start), program).rejects.toThrow(says); };
const picture = (all: readonly One[]): One => all.filter(({ kind }) => kind === 'picture').at(-1)!;
/** Nobody knows which file the found things are of. */
const UNKNOWN = { '~kept/found1.json': { is: 'value' } };
const logo: Picture = { ...cut(fill(40, 20, '#28a046'), { left: -20, top: -20, right: 60, bottom: 40 }), left: 0, top: 0 };

it('`photo` is the one photo beside a logo or a cut out thing, and with two photos it says what to write', async () => {
  for (const line of ["photo.light(0.3).save('a.png')", "photo.place(px.pad(px.resize(await open('logo.png'), 30), 4, '#ffffff'), {at: [20, 20, 60, 50]}).save('a.png')"]) {
    const all = await made(line, [], { ...FOUR, files: { ...UNKNOWN, 'logo.png': logo } });
    expect([all.length, (picture(all) as One & { width: number }).width], line).toEqual([1, 320]);
  }
  await refused('photo.light(0.3)', "There are 2 photos, and `photo` is none of them: name one, open('a.jpg'), or take `photos`, all of them.", { ...FOUR, files: { ...UNKNOWN, 'b.png': fill(320, 240, '#c8c8c4') } });
  await refused('photo.light(0.3)', "There are 2 photos: open('a.jpg') is one of them, and photos are all.", { front: 3, files: { ...UNKNOWN, 'logo.png': logo } });
});

it('a spot on a pattern is refused in the words of a line', async () => {
  const files = { 'a.jpg': { ...fill(320, 240, '#c8c8c4'), left: 0, top: 0, data: fill(320, 240, '#c8c8c4').data.map((one, n) => (n % 4 === 3 ? 255 : (Math.floor(n / 4) * 7919) % 255)) } };
  for (const line of ['photo.find([200, 120], {apart: 4}).light(0.3)', 'photo.find([200, 120]).light(0.3)']) {
    const why = await made(line, [], { ...FOUR, files }).then(() => 'none', (error: unknown) => (error as Error).message);
    expect(why, line).not.toMatch(/none|flood|cutOut/u);
    expect(why, line).toContain('photo.find(');
  }
});

it('imagine keeps one place as well as a list, and counts it as every place that is typed', async () => {
  const wide = { ...fill(2000, 1000, '#c8c8c4'), left: 0, top: 0 }, asked: { box: unknown }[] = [];
  const ask: Start['ask'] = (header) => { asked.push(header as never); return Promise.resolve({ header: { step: 'drawn' }, payload: fill(2000, 1000, '#28a046').data }) as never; };
  for (const keep of ['[100, 100, 300, 300]', '[[100, 100, 300, 300]]', '[[100, 100], [300, 100], [300, 300], [100, 300]]', '(await photo.only([100, 100, 300, 300]).mask).box', 'photo.only([100, 100, 300, 300])']) {
    const one = picture(await made(`open(await imagine(photo, 'a green table', {keep: ${keep}, at: [50, 50, 900, 450]})).save('a.png')`, [], { ...FOUR, ask, files: { 'a.jpg': wide } }));
    expect([at(one, 210, 210), at(one, 590, 590), at(one, 700, 400)], keep).toEqual([[200, 200, 196], [200, 200, 196], [40, 160, 70]]);
  }
  expect(asked[0]!.box).toEqual({ left: 100, top: 100, right: 1800, bottom: 900 });
});

it('a mask is resized and cropped as its picture is, and stays the place that it was', async () => {
  const [half, part] = await made("const m = await found[1].mask, small = px.resize(await photo, 160); open(px.composite(small, '#00ff00', px.resize(m, 160))).save('half.png'); const box = [100, 40, 200, 200]; open(px.composite(px.crop(photo, box), '#00ff00', px.crop(m, box))).save('part.png'); if (!(px.resize(m, 160).box.right === 70 && px.crop(m, box).box.right === 40)) throw new Error('elsewhere');", [], FOUR) as [One, One];
  expect([at(half, 50, 60), at(half, 80, 60), at(part, 20, 80), at(part, 50, 80)]).toEqual([[0, 255, 0], [200, 200, 196], [0, 255, 0], [200, 200, 196]]);
});

it('a pair is a size for warp and unwarp, too', async () => {
  const [one, other] = await made("const c = [[60, 60], [140, 60], [140, 180], [60, 180]]; photo.own((p) => px.unwarp(p, c, [40, 60])).save('a.png'); open(px.warp(await photo, c, [200, 220])).save('b.png');", [], FOUR) as (One & { width: number; height: number })[];
  expect([one!.width, one!.height, other!.width, other!.height, at(one!, 20, 30)]).toEqual([40, 60, 200, 220, [40, 70, 170]]);
});

it('words on a whole photo keep off what is known to stand there; where nothing is known it is asked for', async () => {
  const [free, before] = await made("photo.text('Sale', {as: 'title', at: 'top'}).save('a.png'); open(await photo).save('b.png')", [], FOUR) as [One, One];
  for (const [x, y] of [[100, 120], [220, 120], [62, 62], [258, 62]] as const) expect(at(free, x, y)).toEqual(at(before, x, y));
  expect(await made("together([found[1], found[2]], {size: [600, 500]}).text('Winter', {as: 'title', at: 'top'}).save('a.png')", [], FOUR)).toHaveLength(1);
  await refused("open('b.png').text('Sale')", 'text needs `keep`', { ...FOUR, files: { 'b.png': fill(320, 240, '#c8c8c4') } });
});

it('a name that a line has not says where its job is done', async () => {
  await refused("open('a.jpg').found[1].cutout", "open('b.jpg').find('the vase')");
  await refused('photo.pixelate(12)', 'photo.own((picture, mask) => px.pixelate(picture, …))');
  await refused("photo.save('a.jpg', {maxBytes: 500000})", "photo.fit([2496, 1560], {weight: 480}).save('mug.jpg')");
  await refused("photo.save('a.jpg', {maxBytes: 500000})", "save takes no options, and not maxBytes. Like photo.light(0.4).save('mug.jpg').", { front: 3 });
});

it('a step said of a set is done to each photo of it, and say stands behind forEach', async () => {
  const SET: Start = { ...FOUR, files: { 'b.png': fill(320, 240, '#808080') } };
  const all = await made("photos.filter((one) => one.name !== 'c.jpg').grayscale().say('Both are gray now.')", [], SET);
  expect([all.length, ...all.map((one) => new Set(at(one, 100, 100)).size)]).toEqual([2, 1, 1]);
  expect(await made("photos.forEach((one) => one.light(0.2)).say('Both are lighter.')", [], SET)).toHaveLength(2);
  await refused('photos.light(0.2)', 'photos.each((one) => one.light(…))', { ...FOUR, files: Object.fromEntries(Array.from({ length: 9 }, (_, n) => [`${n.toString()}.png`, fill(20, 20, '#808080')])) });
});

/** What a program made, and what it printed. */
async function told(program: string, start: Start = FOUR): Promise<{ readonly all: readonly One[]; readonly printed: string }> { const printed: string[] = [], all = await made(program, ['green.png'], { ...start, print: (...lines: readonly unknown[]) => { printed.push(lines.map(String).join(' ')); } }); return { all, printed: printed.join('\n') }; }
it.each([
  ["photo.write('Sale', {keep: [], at: 'top'})", "photo.text('Sale', {keep: [], at: 'top'})", '`.write` as `.text`'], ['found[1].away()', 'found[1].erase()', '`.away` as `.erase`'], ['found[1].remove()', 'found[1].erase()', '`.remove` as `.erase`'], ['found[1].delete()', 'found[1].erase()', '`.delete` as `.erase`'],
  ["found[1].color('#2f6b46')", "found[1].recolor('#2f6b46')", '`.color` as `.recolor`'], ["found[1].colour('#2f6b46')", "found[1].recolor('#2f6b46')", '`.colour` as `.recolor`'], ["found[1].ground('#ffffff')", "found[1].background('#ffffff')", '`.ground` as `.background`'], ["found[1].backdrop('#ffffff')", "found[1].background('#ffffff')", '`.backdrop` as `.background`'],
  ['photo.turn(90)', 'photo.rotate(90)', '`.turn` as `.rotate`'], ['found[1].soften(4).light(0.3)', 'found[1].feather(4).light(0.3)', '`.soften` as `.feather`'], ["found[1].like('green.png')", "found[1].match('green.png')", '`.like` as `.match`'], ["photo.add('green.png', {fills: 0.2})", "photo.place('green.png', {fills: 0.2})", '`.add` as `.place`'],
  ["open(await found[1].alone).save('a.png')", "open(await found[1].cutout).save('a.png')", '`.alone` as `.cutout`'], ['photo.mirror()', 'photo.flip()', '`.mirror` as `.flip`'], ["photos.slice(0, 1).write('Sale', {keep: []})", "photos.slice(0, 1).text('Sale', {keep: []})", '`.write` as `.text`'],
])('another word for one step does that step, and its writer is told the first one: %s', async (second, first, note) => {
  const [one, other] = [await told(second), await told(first)];
  expect(one.all.map(({ bytes }) => bytes)).toEqual(other.all.map(({ bytes }) => bytes));
  expect([one.printed, other.printed.includes('Taken')]).toEqual([expect.stringContaining(`Taken: ${note}. These are the first words of those steps.`), false]);
});
it('tells of a word only where a line was called by it, once, and never under front 3', async () => {
  const page = "const page = newFile({width: 320, height: 240}); page.add(await photo, {left: 0, top: 0}); open(page.draw()).place('green.png', {fills: 0.2}).recolor";
  expect((await told(`${page.replace('.recolor', ".save('a.png')")}`)).printed).not.toContain('Taken');
  expect((await told("found[1].color('#2f6b46'); found[2].color('#2f6b46')")).printed.match(/`\.color`/gu)).toHaveLength(1);
  expect((await told("found[1].color('#2f6b46')", { front: 3 })).printed).not.toContain('Taken');
  // Another sign, or two steps: these are still refused.
  for (const line of ['photo.darken(0.3)', 'photo.cooler(0.3)', 'photo.crop([1, 1, 90, 90])']) await refused(line, 'A line has no');
  await refused("recolor(await photo, found[1], '#2f6b46')", 'There is no command “recolor”');
});

it('an outline alone is the thing in it, and so is a box', async () => {
  const cutsAll: Start['ask'] = () => Promise.resolve({ header: { left: 60, top: 60, width: 80, height: 120, foot: 180, step: 'cut' }, payload: new Uint8ClampedArray(fill(80, 120, '#2846aa').data) }) as never;
  for (const place of ['[[60, 60], [140, 60], [140, 180], [60, 180]]', '[55, 55, 145, 185]']) { const one = picture(await made(`photo.find(${place}).recolor('#2f6b46')`, [], { ...FOUR, ask: cutsAll })); expect(isGreen(at(one, 100, 120)), place).toBe(true); expect(at(one, 220, 120), place).toEqual([170, 50, 40]); }
});
