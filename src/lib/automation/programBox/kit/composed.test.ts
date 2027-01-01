/** Steps put together in ways nobody planned: a line in a layered file and back, own code that cuts, a second way after a first that failed. */
import { expect, it } from 'vitest';

import { at, isGreen, isRed, made, named, names, placeOf, type One } from './lines.harness';

it.each([
  ['a line', "layers('a.psd').set({Photo: photo.change(() => [40, 160, 70, 255])})"],
  ['a line that was waited for', "const own = await photo.change(() => [40, 160, 70, 255]); layers('a.psd').set({Photo: own})"],
  ['a picture', "layers('a.psd').set({Photo: fill(240, 160, '#28a046')})"],
  ['a picture that is still being made', "layers('a.psd').set({Photo: (async () => fill(240, 160, '#28a046'))()})"],
])('%s goes into a layered file where a file name goes, and is saved nowhere else', async (_, program) => {
  const all = await made(program), jpg = named(all, 'a-new.jpg');
  expect(names(all)).toEqual(['a-new.psd', 'a-new.jpg']);
  expect([isGreen(at(jpg, 70, 50)), at(jpg, 135, 50), isRed(at(jpg, 160, 135))]).toEqual([true, [255, 255, 255], true]);
  expect(placeOf(named(all, 'a-new.psd'), 'Photo')).toEqual([10, 10, 130, 90]);
});

it.each([
  ['by a line', "photo.change(() => [40, 160, 70, 255]).save('cup.png'); layers('a.psd').set({Photo: 'cup.png'})"],
  ['by code', "savePicture(fill(240, 160, '#28a046'), 'cup.png'); layers('a.psd').set({Photo: 'cup.png'})"],
])('a file saved %s earlier in the program is known by its name', async (_, program) => {
  const all = await made(program);
  expect(names(all).sort()).toEqual(['a-new.jpg', 'a-new.psd', 'cup.png']);
  expect(isGreen(at(named(all, 'a-new.jpg'), 70, 50))).toBe(true);
});

it('a layer is taken out as a line, changed, and lies where it lay', async () => {
  const bag = await made("layers('a.psd').set({Bag: (was) => was.color('#28a046')})"), jpg = named(bag, 'a-new.jpg');
  expect(names(bag)).toEqual(['a-new.psd', 'a-new.jpg']);
  expect([isGreen(at(jpg, 160, 135)), at(jpg, 141, 101), at(jpg, 70, 50)]).toEqual([true, [255, 255, 255], [80, 120, 180]]);
  expect(placeOf(named(bag, 'a-new.psd'), 'Bag')).toEqual([140, 100, 180, 170]);
  // Places in it are those of the whole file, as it was seen.
  const half = named(await made("layers('a.psd').set({Photo: (was) => was.only([10, 10, 70, 90]).light(-0.9)})"), 'a-new.jpg');
  expect([at(half, 40, 50)[2]! < 140, at(half, 100, 50)]).toEqual([true, [80, 120, 180]]);
  // By code of one's own, too.
  const own = named(await made("layers('a.psd').set({Bag: async (was) => change(await was, (r, g, b, a) => [40, 160, 70, a])})"), 'a-new.jpg');
  expect([at(own, 160, 135), at(own, 141, 101)]).toEqual([[40, 160, 70], [255, 255, 255]]);
});

it('a line that is only told of gets into a layered file, and one that is not good enough does not, and says why', async () => {
  expect(names(await made("layers('a.psd').set({Photo: found[1].ground('#ffffff', {size: [900, 900], fills: 0.9})})"))).toEqual(['a-new.psd', 'a-new.jpg']);
  await expect(made("layers('a.psd').set({Photo: found[1].ground('#ffffff', {clear: [80, 100, 100, 120]})})")).rejects.toThrow(/Nothing was saved: “Photo”[^]*made clear/u);
  await expect(made("layers('a.psd').set({Photo: 'none.jpg'})")).rejects.toThrow('There is no picture “none.jpg”');
});

it('the finished picture of a layered file goes on as a line', async () => {
  const all = await made("open(await layers('a.psd').set({Bag: null})).change((r, g, b, a) => [b, g, r, a]).save('other.png')");
  expect(names(all)).toEqual(['a-new.psd', 'a-new.jpg', 'other.png']);
  expect([at(named(all, 'other.png'), 70, 50), at(named(all, 'other.png'), 160, 135)]).toEqual([[180, 120, 80], [255, 255, 255]]);
});

it.each([
  ['a find', '.find(found[1])'], ['a number', '.find(1)'], ['a box', '.find("the blue thing", [[60, 60], [140, 60], [140, 180], [60, 180]])'], ['a mask', '.find(mask)'], ['what the line is for', ''],
])('behind a cut of one’s own %s lies where the thing lies now', async (_, find) => {
  for (const [work, x, y] of [
    ['(p) => cut(p, {left: 20, top: 30, right: 300, bottom: 220})', 80, 90],
    ['(p) => ({...change(cut(p, {left: 20, top: 30, right: 300, bottom: 220}), (r, g, b) => [r, g, b]), left: 0, top: 0})', 80, 90],
    ['async (p) => resize(cut(p, {left: 20, top: 30, right: 300, bottom: 220}), {width: 560})', 160, 180],
    ['(p) => turn(p, 180)', 220, 120],
  ] as const) {
    const [one] = await made(`const mask = await found[1].mask; ${find ? 'photo' : 'found[1]'}.own(${work})${find}.color('#28a046').save('b.png')`), other = x === 220 ? 100 : x === 80 ? 200 : 400;
    expect([work, isGreen(at(one!, x, y)), isRed(at(one!, other, y))]).toEqual([work, true, true]);
  }
});

it('behind a picture of another size of which nobody knows where things are, a place is refused with the way out', async () => {
  for (const step of [".find(found[1]).color('#28a046')", '.only([60, 60, 140, 180]).light(-0.5)', '.away([60, 60, 90, 90])', ".write('Sale', {keep: found[1]})"]) await expect(made(`photo.own((p) => fill(200, 200, '#aabbcc'))${step}`)).rejects.toThrow(/another size[^]*open\(await/u);
  await expect(made("found[1].own((p) => fill(200, 200, '#aabbcc')).light(0.3)")).rejects.toThrow(/another size/u);
  // All of it needs no place, and a line that begins anew counts in the new picture.
  expect(await made("photo.own((p) => fill(200, 200, '#aabbcc')).light(-0.3)")).toHaveLength(1);
  const [one] = await made("const own = await photo.own((p) => fill(200, 200, '#aabbcc')); open(own).only([0, 0, 100, 200]).change(() => [1, 2, 3, 255]).save('b.png')");
  expect([at(one!, 50, 100), at(one!, 150, 100)]).toEqual([[1, 2, 3], [170, 187, 204]]);
});

it('what a line saves is saved, whether the program waits for it or takes up its picture', async () => {
  for (const program of ["await open(await photo.light(0.4)).save('q.png')", "await open(fill(20, 20, '#aabbcc')).save('q.png')", "const own = await photo.light(0.4).save('q.png'); own.width"]) expect([program, names(await made(program))]).toEqual([program, ['q.png']]);
  const all = await made("const dark = await photo.change(() => [9, 9, 9, 255]).save('dark.png'); dark.change((r, g, b, a) => [r + 90, g, b, a]).save('red.png')");
  expect(names(all).sort()).toEqual(['dark.png', 'red.png']);
  expect([at(named(all, 'dark.png'), 5, 5), at(named(all, 'red.png'), 5, 5)]).toEqual([[9, 9, 9], [99, 9, 9]]);
  // Only as far as it was saved.
  expect(names(await made("const it = await photo.light(0.2).save('a.png').light(0.2); savePicture(it, 'b.png')")).sort()).toEqual(['a.png', 'b.png']);
});

it('a picture of its own that a program only opens is what it made, unless it made something else', async () => {
  expect(names(await made("const doc = newFile({width: 40, height: 30}); doc.add(fill(40, 30, '#28a046')); open(doc.draw());"))).toEqual(['a-new.jpg']);
  expect(names(await made('const tries = await Promise.all([0.2, 0.4].map((by) => photo.light(by))); open(tries[1]);'))).toEqual(['a-new.jpg']);
  expect(names(await made("const own = open(fill(40, 30, '#28a046')); savePicture(await photo.light(0.3), 'b.png')"))).toEqual(['b.png']);
});

it('a picture put together from several photos has a name of its own', async () => {
  const all = await made("open(await row([open('a.jpg').light(0.2), open('green.png').light(-0.2)], {align: 'bottom', gap: 10})).say('Side by side.')", ['green.png']);
  expect(all.map((one) => [one.name, (one as Extract<One, { kind: 'picture' }>).width])).toEqual([['picture-new.png', 650]]);
});

it('a mask gives how much of a pixel is in it by its number, too', async () => {
  const [one] = await made(`photo.only([60, 60, 140, 180]).own(({width, height, data}, mask) => { const out = data.slice(); for (let p = 0; p < width * height; p += 1) if (mask[p] > 128) out.set([40, 160, 70], p * 4); return {width, height, data: out}; })`);
  expect([isGreen(at(one!, 100, 120)), isGreen(at(one!, 220, 120))]).toEqual([true, false]);
});

it('after a line that failed and was caught the second way counts', async () => {
  const second = "photo.change(() => [40, 160, 70, 255]).save('b.png')";
  for (const first of ["await photo.find('the jar', [60, 60, 140, 180]).color('#28a046')", "await photo.find('the jar', [60, 60, 140, 180]).color('#28a046').save('b.png')", "const it = await photo.find('the jar', [60, 60, 140, 180]).ground('#ffffff'); savePicture(it, 'a.png')", "await layers('a.psd').set({Foto: 'a.jpg'})", "await layers('a.psd').set({Photo: photo.away()})"]) {
    const all = await made(`try { ${first} } catch { ${second} }`);
    expect([first, names(all)]).toEqual([first, ['b.png']]);
    expect(at(all[0]!, 5, 5)).toEqual([40, 160, 70]);
  }
  // Nobody caught it: it ends the program as before.
  await expect(made("await photo.find('the jar', [60, 60, 140, 180]).color('#28a046')")).rejects.toThrow();
  await expect(made("layers('a.psd').set({Foto: 'a.jpg'}); photo.light(0.4)")).rejects.toThrow('Foto');
});

it.each([
  ['found[1].vignette(0.4)', /line has no “vignette”[^]*only\([^]*own\(/u], ['photo.crop([10, 10, 60, 60])', /no “crop”[^]*fit\([^]*cut\(/u], ['photo.colour("#ffffff")', /no “colour”[^]*\.color\(/u], ['photo.ligth(0.3)', /no “ligth”[^]*\.light\(/u],
  ['(await photo.light(0.2)).sepia()', /no “sepia”[^]*change\(/u], ['photo.dodge(0.3)', /no “dodge”[^]*own\(/u], ["layers('a.psd').replace({Photo: 'a.jpg'})", /no “replace”[^]*set\(/u],
])('%s names what there is, the nearest call and the way for what there is not', async (program, says) => { await expect(made(program)).rejects.toThrow(says); });

it('a name that code only looks for is still simply missing', async () => {
  const [one] = await made("const it = await photo.light(0.2); savePicture(fill(['cutOff' in it, it.label === undefined, {...it}.width === it.width].filter(Boolean).length, 1, '#ffffff'), 'b.png')");
  expect((one as Extract<One, { kind: 'picture' }>).width).toBe(2);
});
