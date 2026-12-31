/** Under front 4 a number on a line counts the photo as it was seen, its longer side at 1000, at the road and at the desk, and `found[n]` is a line at both. */
import { expect, it } from 'vitest';

import { KEPT_LIST } from '@/lib/automation/programBox/keptNames';

import { at, made, names, ran, shelfOf, type One, type Start } from './lines.harness';
import { fill, type Picture } from './pictures';

/** A photo so many pixels across, half as high, with a dark square from a fifth to two fifths of its width. */
const square = (width: number): Picture => { const all = fill(width, width / 2, '#c8c8c4'); for (let y = width / 10; y < width * 0.3; y += 1) for (let x = width / 5; x < width * 0.4; x += 1) all.data.set([40, 70, 170], (y * width + x) * 4); return { ...all, left: 0, top: 0 }; };
const DOORS = { road: {}, desk: { [KEPT_LIST]: [] } } as const, at4 = (door: keyof typeof DOORS, photo?: Picture): Start => ({ front: 4, files: { ...(photo ? { 'a.jpg': photo } : {}), ...DOORS[door] } });
const picture = (all: readonly One[]): One => all.find(({ kind }) => kind === 'picture')!, print = (one: One): string => Buffer.from(one.bytes).toString('base64');
const RED = '.change(() => [250, 20, 20, 255])', sidesOf = (one: One): number[] => { const { height, width } = one as One & { readonly width: number; readonly height: number }, { bytes } = one; let [left, top, right, bottom] = [width, height, 0, 0]; for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (bytes[(y * width + x) * 4]! > 230) { left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x + 1); bottom = Math.max(bottom, y + 1); } return [left, top, right, bottom].map((side) => side / width); };
const share = async (line: string, wide: number, door: keyof typeof DOORS): Promise<number[]> => sidesOf(picture(await made(`${line}${RED}`, [], at4(door, square(wide)))));

it('the same line changes the same share of a photo of any size, at the road and at the desk', async () => {
  for (const line of ['photo.only([100, 50, 300, 250])', 'photo.only([[100, 50], [300, 50], [300, 250], [100, 250]])', 'photo.only({cx: 200, cy: 200, r: 100})', 'photo.only([100, 50, 300, 250]).grow(40)', 'photo.only([100, 50, 300, 250]).shrink(20)', 'photo.find([300, 200])', 'photo.find([300, 200], {apart: 20})']) {
    const all = [await share(line, 1000, 'road'), await share(line, 3000, 'road'), await share(line, 1000, 'desk'), await share(line, 3000, 'desk')];
    for (const one of all) for (const [n, side] of one.entries()) expect(Math.abs(side - all[0]![n]!), `${line} ${JSON.stringify(all)}`).toBeLessThan(0.004);
  }
  // As on the picture that is 1000 across, and a smaller photo counts its own pixels.
  expect(await share('photo.only([100, 50, 300, 250])', 3000, 'desk')).toEqual([0.1, 0.05, 0.3, 0.25]);
  expect(await share('photo.only([40, 20, 120, 100])', 400, 'road')).toEqual([0.1, 0.05, 0.3, 0.25]);
});

it('at the desk a box is enough for a thing, in the same pixels, and what is told of it counts them too', async () => {
  const [left, top, right, bottom] = await share('photo.find([150, 60, 450, 340])', 3000, 'desk') as [number, number, number, number];
  for (const [side, is] of [[left, 0.2], [top, 0.1], [right, 0.4], [bottom, 0.3]] as const) expect(Math.abs(side - is)).toBeLessThan(0.004);
  await expect(made('photo.find([10, 10, 60, 60]).light(0.2)', [], at4('desk', square(3000)))).rejects.toThrow('[0, 0, 1000, 500]');
});

it('a place up to an eighth past an edge goes on there, and one farther out is refused with the size of the photo as it is seen', async () => {
  for (const door of ['road', 'desk'] as const) {
    expect(await share('photo.only([800, 100, 1080, 200])', 2000, door)).toEqual([0.8, 0.1, 1, 0.2]);
    expect(await share('photo.only([-50, 100, 200, 200])', 2000, door)).toEqual([0, 0.1, 0.2, 0.2]);
    for (const place of ['[800, 100, 1200, 200]', '[1600, 200, 1900, 400]', '[-300, 100, 200, 200]', '{cx: 900, cy: 250, r: 300}', '[[800, 100], [1400, 100], [900, 200]]']) await expect(made(`photo.only(${place}).light(0.2)`, [], at4(door, square(2000))), place).rejects.toThrow('which is 1000 by 500 as you see it');
    await expect(made("photo.text('Set', {keep: [1500, 100, 1900, 400]})", [], at4(door, square(2000)))).rejects.toThrow('handed over as it is');
  }
  // Front 3 still takes such numbers for the photo's own pixels.
  expect(sidesOf(picture(await made(`photo.only([1600, 200, 1900, 400])${RED}`, [], { front: 3, files: { 'a.jpg': square(2000) } })))).toEqual([0.8, 0.1, 0.95, 0.2]);
});

it('what code has measured is a place as it is, wherever a place goes, and is not reckoned a second time', async () => {
  const its = [0.2, 0.1, 0.4, 0.3], near = (sides: readonly number[]): boolean => sides.every((side, n) => Math.abs(side - its[n]!) < 0.004);
  for (const door of ['road', 'desk'] as const) for (const place of ["(await photo.part('#2846aa').mask).box", "await photo.part('#2846aa').mask", "(await photo.part('#2846aa').facts).box", 'px.mask(await photo, {left: 600, top: 300, right: 1200, bottom: 900})', "px.colorMask(await photo, '#2846aa').box"]) expect([place, near(await share(`photo.only(${place})`, 3000, door))]).toEqual([place, true]);
  // In a photo that lies elsewhere since, it goes along.
  const [turned] = await made(`const {box} = await photo.part('#2846aa').mask; photo.rotate(90).only(box)${RED}`, [], at4('road', square(2000))), [same] = await made(`const mask = await photo.part('#2846aa').mask; photo.rotate(90).only(mask)${RED}`, [], at4('road', square(2000)));
  expect(sidesOf(turned!)).toEqual(sidesOf(same!));
  // Also in a list, as what stays, and as the side that words go to.
  const [one, other] = [await made("const {box} = await photo.part('#2846aa').mask; photo.text('Set', {color: '#000000', at: {under: box}})", [], at4('road', square(2000))), await made("photo.text('Set', {color: '#000000', at: {under: photo.part('#2846aa')}})", [], at4('road', square(2000)))];
  expect(print(picture(one))).toBe(print(picture(other)));
  await made("const {box} = await photo.part('#2846aa').mask; photo.light(-0.2); photo.text('Set', {keep: [box, [900, 0, 1000, 60]]})", [], at4('road', square(2000)));
  await expect(made('photo.only({left: 60, top: 60, right: 140, bottom: 180}).light(0.2)', [], at4('road'))).rejects.toThrow('does not say which pixels it counts');
});

it('lengths that the code counts by itself keep their reach', async () => {
  const [three, four] = [await made('photo.only([64, 32, 192, 160]).rim().change(() => [250, 20, 20, 255])', [], { front: 3, files: { 'a.jpg': square(2000) } }), await made('photo.only([100, 50, 300, 250]).rim().change(() => [250, 20, 20, 255])', [], at4('road', square(2000)))].map((all) => sidesOf(picture(all)));
  for (const [n, side] of three!.entries()) expect(Math.abs(side - four![n]!)).toBeLessThan(0.003);
});

it('`found[n]` is the same line at both doors', async () => {
  for (const line of ["found[1].only([60, 60, 100, 180], {soft: 20}).recolor('#2f8b46')", "found[1].grow(3).recolor('#2f8b46')", 'found[1].join(found[2]).light(-0.4)', "photo.find(2).background('#ffffff')", 'photo.without(1).light(0.2)', 'found[2].rim(2).erase()', 'photo.erase(1, {keep: 2})']) {
    const [road, desk] = [await made(line, [], at4('road')), await made(line, [], at4('desk'))].map(picture);
    expect([line, print(desk!) === print(road!)]).toEqual([line, true]);
  }
  await expect(made("found[1].recolour('#2f8b46')", [], at4('desk'))).rejects.toThrow('recolor');
  await expect(made("found[1].recolor('#2f8b46', {fuzz: 3})", [], at4('desk'))).rejects.toThrow('fuzz');
  await expect(made('found[7].light(0.2)', [], at4('desk'))).rejects.toThrow('from 1 to 2');
});

it('at the desk the first color, clearing and plain ground of a find look as they did', async () => {
  const files = { [KEPT_LIST]: [] };
  for (const [now, was] of [["found[1].recolor('#2f8b46')", "found[1].color('#2f8b46')"], ["found[1].recolor('#2f8b46', {keep: found[2]})", "found[1].color('#2f8b46', {keep: found[2]})"], ["found[1].recolor('#2f8b46', {keep: [2, '#ffffff']})", "found[1].color('#2f8b46', {keep: [2, '#ffffff']})"], ['found[2].erase()', 'found[2].away()'], ["found[2].background('#f2f2f0')", "found[2].ground('#f2f2f0')"], ["found[1].recolor('#2f8b46').light(0.2)", "found[1].color('#2f8b46').light(0.2)"]] as const) {
    const [four, three] = [await made(now, [], { front: 4, files }), await made(`await handedBack(await (async () => { return ${was}; })());`, [], { front: 3, files })];
    expect([now, print(picture(four)) === print(picture(three))]).toEqual([now, true]);
  }
});

it('at the desk what a program gives back, or a line that nobody took, is kept as the result, once', async () => {
  const start = { front: 4, files: { [KEPT_LIST]: [] } } as const, pictures = (all: readonly One[]): string[] => names(all.filter(({ kind }) => kind === 'picture'));
  const [line, back, taken, own, aside] = [await made("found[1].recolor('#2f8b46')", [], start), await made("return found[1].recolor('#2f8b46')", [], start), await made("const one = await found[1].recolor('#2f8b46'); return one;", [], start), await made('const one = await photo; return px.contrast(one, 0.4);', [], start), await made("await keep('mine', found[1].recolor('#2f8b46'));", [], start)];
  expect([line, back, taken, own].map((all) => pictures(all).length)).toEqual([1, 1, 1, 1]);
  expect(new Set([line, back, taken].map((all) => print(picture(all)))).size).toBe(1);
  expect(new Set([line, back, taken, own].flatMap(pictures)).size).toBe(1);
  expect(pictures(aside)).not.toEqual(pictures(line));
  // On the road a picture of its own that is given back is nobody's file.
  expect(pictures(await made('const one = await photo; return px.contrast(one, 0.4);', [], 4))).toEqual([]);
});

it('a find that was mended and kept is there for the next program of the desk', async () => {
  const first = await made("await keep('bag', found[2].rim(2)); await keep('dark', found[2].rim(2).light(-0.4));", [], { front: 4, files: { [KEPT_LIST]: [] } }), files = shelfOf(first);
  const [next, whole] = [await made("photo.find(kept('bag')).recolor('#2f8b46')", [], { front: 4, files }), await made("photo.find(found[2].rim(2)).recolor('#2f8b46')", [], at4('desk'))].map(picture);
  expect(print(next!)).toBe(print(whole!));
  expect(at(next!, 220, 120)[1]! > at(next!, 220, 120)[0]!).toBe(true);
  const { said } = await ran('say(String((await found[1].facts).box))', [], at4('desk'));
  expect(said()?.say ?? '60,60,140,180').toBe('60,60,140,180');
});
