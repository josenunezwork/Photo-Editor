/**
 * Every giver against every taker. Whatever is a picture goes wherever a picture goes, whatever is a place wherever a place goes, in a photo and in a
 * layered file. A way in that is missing for one of them is a row that fails here.
 */
import { expect, it } from 'vitest';

import { at, isGreen, isRed, made, named, names } from './lines.harness';

const GREEN = '[40, 160, 70, 255]', PIXELS = `Array.from({length: 320 * 240 * 4}, (_, n) => ${GREEN}[n % 4])`, WAY_ON = /await|readPicture|open\(/u;
/** All green, however it came about. `isLater`: there is no picture yet before something is waited for. */
const PICTURES: readonly { readonly is: string; readonly gives: string; readonly before?: string; readonly isLater?: true; /** Of another size than the photo. */ readonly isOther?: true }[] = [
  { is: 'a line', gives: `photo.change(() => ${GREEN})`, isLater: true }, { is: 'what `await` gives of a line', gives: `await photo.change(() => ${GREEN})` },
  { is: 'a picture of the kit', gives: "fill(320, 240, '#28a046')" }, { is: 'a promise of one', gives: "(async () => fill(320, 240, '#28a046'))()", isLater: true },
  { is: 'a file by its name', gives: "'green.png'", isLater: true }, { is: 'a file that is open', gives: "open('green.png')", isLater: true }, { is: 'a file that was read', gives: "await readPicture('green.png')" },
  { is: 'a file saved by code', gives: "'own.png'", before: "savePicture(fill(320, 240, '#28a046'), 'own.png')", isLater: true }, { is: 'a file saved by a line', gives: "'own.png'", before: `photo.change(() => ${GREEN}).save('own.png')`, isLater: true },
  { is: 'a layer', isOther: true, gives: `(await openFile('a.psd')).one('Photo').setPicture(fill(120, 80, '#28a046')).picture()` },
  { is: 'a layered file that is drawn', gives: "(() => { const doc = newFile({width: 320, height: 240}); doc.add(fill(320, 240, '#28a046')); return doc.draw(); })()" },
  { is: 'a layered file that a line saved', isOther: true, gives: "await layers('a.psd').set({Paper: 'green.png', Photo: null, Bag: null}).save('green.psd', 'own.png')", isLater: true }, { is: 'such a line itself', isOther: true, gives: "layers('a.psd').set({Paper: 'green.png', Photo: null, Bag: null}).save('green.psd', 'own.png')", isLater: true },
  { is: 'a thing that was cut out', gives: "traced(await readPicture('green.png'), 'the thing', [[0, 0], [320, 0], [320, 240], [0, 240]])" }, { is: 'what a line is for, alone', gives: "await open('green.png').alone" },
  ...['Uint8ClampedArray.from(all)', 'Uint8Array.from(all)', 'all', 'Float32Array.from(all, (one) => one / 255)'].map((data) => ({ is: `pixels of one’s own, ${data}`, gives: `{width: 320, height: 240, data: ${data}}`, before: `const all = ${PIXELS}` })),
];
/** `own` is the giver; `spot` is green then. */
const INTO: readonly { readonly into: string; readonly program: string; readonly spot: readonly [number, number]; readonly file?: string; /** It is worked out at once, so what is not there yet is refused with the way on. */ readonly isAtOnce?: true; /** A line there would count for the whole photo as well. */ readonly isAlone?: true }[] = [
  { into: 'open', program: "open(own).save('out.png')", spot: [30, 30] }, { into: 'the ground', program: "found[1].ground(own, {shadow: false}).save('out.png')", spot: [300, 20] },
  { into: 'a print', program: "photo.print(own, [[60, 60], [140, 60], [140, 180], [60, 180]], {on: 'flat', size: 'large', at: [0.5, 0.5]}).save('out.png')", spot: [100, 120] }, { into: 'a picture laid on top', program: "photo.add(own, {at: 'middle', fills: 1}).save('out.png')", spot: [160, 120] },
  { into: 'a step of one’s own', program: "photo.own(() => own).save('out.png')", spot: [20, 20], isAlone: true }, { into: 'a place', program: "photo.only([0, 0, 40, 40]).own(() => own).save('out.png')", spot: [20, 20], isAlone: true },
  { into: 'a layer', program: "layers('a.psd').set({Photo: own}).save('out.psd', 'out.png')", spot: [70, 50] }, { into: 'a layer, by a function', program: "layers('a.psd').set({Photo: () => own}).save('out.psd', 'out.png')", spot: [70, 50] },
  { into: 'savePicture', program: "savePicture(own, 'out.png')", spot: [20, 20], isAtOnce: true }, { into: 'resize', program: "savePicture(await resize(own, {width: 160}), 'out.png')", spot: [20, 20], isAtOnce: true },
  { into: 'cut', program: "savePicture(await cut(own, {left: 2, top: 2, right: 60, bottom: 60}), 'out.png')", spot: [20, 20], isAtOnce: true }, { into: 'change', program: "savePicture(await change(own, (r, g, b, a) => [r, g, b, a]), 'out.png')", spot: [20, 20], isAtOnce: true },
  { into: 'a new layered file', program: "const doc = newFile({width: 320, height: 240}); doc.add(own); savePicture(doc.draw(), 'out.png')", spot: [60, 60], isAtOnce: true }, { into: 'setPicture', program: "const doc = await openFile('a.psd'); doc.one('Photo').setPicture(own); savePicture(doc.draw(), 'out.png')", spot: [60, 60], isAtOnce: true },
];
it.each(INTO.flatMap((into) => PICTURES.map((giver) => ({ ...into, ...giver }))).filter(({ into, isOther }) => !(isOther && into === 'a place')))('$is goes into $into', async ({ before, gives, into, is, isAlone, isAtOnce, isLater, program, spot }) => {
  let all;
  try { all = await made(`${before ?? ''}; const own = ${gives}; ${program}`, ['green.png']); } catch (error) {
    // Refused in words that say how it goes on, and never left out.
    expect([into, (isAtOnce && isLater) || (isAlone && is === 'a line'), (error as Error).message]).toEqual([into, true, expect.stringMatching(WAY_ON)]);
    return;
  }
  expect([into, isGreen(at(named(all, 'out.png'), ...spot))]).toEqual([into, true]);
  expect(names(all).filter((name) => /-new/u.test(name))).toEqual([]);
});

/** All of them the blue thing at the left. `isBare`: a box or a circle, which the model would have to cut out. */
const COVER = 'Array.from({length: 320 * 240}, (_, p) => (p % 320 >= 60 && p % 320 < 140 && p >= 320 * 60 && p < 320 * 180 ? 1 : 0))', PLACES: readonly { readonly is: string; readonly gives: string; readonly isBare?: true }[] = [
  { is: 'a box', gives: '[60, 60, 140, 180]', isBare: true }, { is: 'a circle', gives: '{cx: 100, cy: 120, r: 74}', isBare: true }, { is: 'an outline', gives: '[[60, 60], [140, 60], [140, 180], [60, 180]]' }, { is: 'a list', gives: '[[[60, 60], [140, 60], [140, 120], [60, 120]], [[60, 120], [140, 120], [140, 180], [60, 180]]]' },
  { is: 'a number', gives: '1' }, { is: 'a find', gives: 'found[1]' }, { is: 'a line', gives: "photo.find('the blue thing', [[60, 60], [140, 60], [140, 180], [60, 180]])" }, { is: 'a place of a line', gives: 'photo.only([60, 60, 140, 180])' },
  { is: 'a box that `seen` read', gives: 'seen(photo, [60, 60, 140, 180])', isBare: true }, { is: 'points that `seen` read, each by itself', gives: '[[60, 60], [140, 60], [140, 180], [60, 180]].map((one) => seen(photo, one))' }, { is: 'an outline that `seen` read of a picture', gives: "seen(await readPicture('a.jpg'), [[60, 60], [140, 60], [140, 180], [60, 180]])" },
  { is: 'the box that was measured', gives: '(await found[1].facts).box', isBare: true }, { is: 'what hangs together with a spot', gives: 'photo.find([100, 120], {apart: 20})' }, { is: 'a find that was mended', gives: 'found[1].smooth(2).fillHoles().biggest()' },
  { is: 'a mask', gives: 'await found[1].mask' }, { is: 'a mask of the kit', gives: 'maskOf(await readPicture("a.jpg"), [60, 60, 140, 180])' }, { is: 'a thing that was cut out', gives: "traced(await readPicture('a.jpg'), 'the thing', [[60, 60], [140, 60], [140, 180], [60, 180]])" },
  ...['Uint8Array.from(all, (one) => one * 255)', 'Uint8Array.from(all)', 'all', 'Float32Array.from(all)', 'all.map((one) => one * 255)', 'all.map((one) => one > 0)'].map((data) => ({ is: `a mask of one’s own, ${data}`, gives: `(() => { const all = ${COVER}; return {width: 320, height: 240, data: ${data}}; })()` })),
];
const PAINT = `.change(() => ${GREEN})`;
/** What it is at the blue thing, and at the red one beside it: is it green? */
const AT: readonly { readonly into: string; readonly program: string; readonly gets: readonly [blue: boolean, red: boolean]; readonly notBare?: true; /** Where the two are then, if not where they were. */ readonly spots?: readonly [readonly [number, number], readonly [number, number]] }[] = [
  { into: 'only', program: `photo.only(place)${PAINT}`, gets: [true, false] }, { into: 'find', program: `photo.find(place)${PAINT}`, gets: [true, false], notBare: true }, { into: 'find by its name', program: `photo.find('the thing', place)${PAINT}`, gets: [true, false], notBare: true },
  { into: 'join', program: `photo.only([0, 0, 4, 4]).join(place)${PAINT}`, gets: [true, false] }, { into: 'without', program: `photo.without(place)${PAINT}`, gets: [false, true] }, { into: 'part', program: `photo.part('#2846aa', place)${PAINT}`, gets: [true, false] },
  { into: 'the white of `light`', program: `open(await photo.change((r, g, b, a) => (b > r + 60 ? [180, 160, 130, a] : [r, g, b, a]))).light({white: place}).only(place)${PAINT}`, gets: [true, false] }, { into: 'away', program: `photo.away(place).own((p) => change(p, (r, g, b, a) => (b > r + 60 ? [r, g, b, a] : ${GREEN})))`, gets: [true, true] },
  { into: 'what stays in `color`', program: "found[1].join(found[2]).color('#28a046', {keep: place, all: true})", gets: [false, true], notBare: true }, { into: 'what stays in `away`', program: `photo.away(2, {keep: place}); photo.only(place)${PAINT}`, gets: [true, false] },
  { into: 'what stays in `blur`', program: `photo.blur(0.4, {keep: place}); photo.only(place)${PAINT}`, gets: [true, false] }, { into: 'what stays in `fit`', program: `photo.only(place)${PAINT}.fit([320, 240], {keep: place})`, gets: [true, false], spots: [[146, 120], [300, 120]] },
  { into: 'what stays in `write`', program: `photo.write('Sale', {keep: place, at: 'top'}); photo.only(place)${PAINT}`, gets: [true, false] },
  // Laid on what stays, the line says so: only then the place is painted.
  { into: 'what stays in `add`', program: `const it = await photo.add(fill(8, 8, '#1e3c96'), {at: [0.3125, 0.5], keep: place}); if (it.wrong.length) photo.only(place)${PAINT}`, gets: [true, false] },
];
it.each(AT.flatMap((into) => PLACES.map((giver) => ({ ...into, ...giver }))).filter(({ isBare, notBare }) => !(isBare && notBare)))('$is goes into $into', async ({ gets, gives, into, program, spots = [[100, 120], [220, 120]] }) => {
  // A bare place without words, and words with something that is no outline: that one the model cuts out in the box around it.
  if (into === 'find by its name' && !/^(?:\[|seen\(await)/u.test(gives)) { await expect(made(`const place = ${gives}; ${program}`)).rejects.toThrow('nobody is asked'); return; }
  if (into === 'find' && /^(?:\[|seen\(await)/u.test(gives)) { await expect(made(`const place = ${gives}; ${program}`)).rejects.toThrow('needs to know what is there'); return; }
  const [one] = await made(`const place = ${gives}; ${program}`);
  expect([into, isGreen(at(one!, ...spots[0])), isGreen(at(one!, ...spots[1]))]).toEqual([into, ...gets]);
});

it('a place that `seen` read is not reckoned a second time', async () => {
  for (const place of ['seen(large, [60, 60, 140, 180])', 'await seen(large, [60, 60, 140, 180])', 'seen(await large, [60, 60, 140, 180])']) {
    // Four times as large as it is looked at: a second time it would lie four times as far off.
    const all = await made(`const large = open(await resize(await photo, {width: 2560})); const place = ${place}; large.only(place)${PAINT}.save('out.png')`), one = named(all, 'out.png');
    expect([place, isGreen(at(one, 400, 400)), isGreen(at(one, 200, 200)), isGreen(at(one, 600, 800))]).toEqual([place, true, false, false]);
  }
});

it.each([['a box', '[10, 10, 70, 90]'], ['an outline', '[[10, 10], [70, 10], [70, 90], [10, 90]]'], ['a mask of the layer', '(await was.only([10, 10, 70, 90]).mask)'], ['a mask of one’s own', '{width: 120, height: 80, data: Array.from({length: 9600}, (_, p) => p % 120 < 60)}'], ['a line', 'was.only([10, 10, 70, 90])']])('%s goes into a layer that was taken out', async (_, place) => {
  const all = await made(`layers('a.psd').set({Photo: async (was) => was.only(${place})${PAINT}}).save('out.psd', 'out.png')`), one = named(all, 'out.png');
  expect([isGreen(at(one, 40, 50)), isGreen(at(one, 100, 50)), isRed(at(one, 160, 135))]).toEqual([true, false, true]);
});
