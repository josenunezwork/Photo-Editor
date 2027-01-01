/** A recipe of front 4 over a folder: one size for all photos, what is too small is made and told, and what the photo cuts off stands on the edge. */
import { expect, it } from 'vitest';

import { usualOf } from '@/lib/automation/lineRecipe/runLineRecipe';
import { signsOf, signForPerson } from '@/lib/automation/programBox/seenWords';

import { at, ran, type One } from './lines.harness';
import { fill, type Picture } from './pictures';

type Drawn = Extract<One, { kind: 'picture' }>;
/** A gray photo with a dark red block in it, in shares of the photo. */
const shot = (width: number, height: number, [left, top, right, bottom]: readonly [number, number, number, number]): Picture => { const all = fill(width, height, '#c8c8c4'); for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (x >= left * width && x < right * width && y >= top * height && y < bottom * height) all.data.set([140, 50, 40], (y * width + x) * 4); return { ...all, left: 0, top: 0 }; };
const whole = [0.3, 0.2, 0.7, 0.8] as const, atHips = [0.3, 0.2, 0.7, 1] as const, isRed = ([r, g]: readonly number[]): boolean => r! > g! + 50;
const run = async (step: string, photo: Picture, start: object = { isRecipe: true }, where: readonly number[] = whole): Promise<{ readonly one: Drawn; readonly signs: string[]; readonly said: string }> => {
  const printed: string[] = [], by = 1000 / ('isRecipe' in start ? Math.max(photo.width, photo.height) : Math.max(1000, photo.width, photo.height)), [l, t, r, b] = where.map((share, n) => Math.round(share * (n % 2 ? photo.height : photo.width) * by)), found = `[[${l}, ${t}], [${r}, ${t}], [${r}, ${b}], [${l}, ${b}]]`;
  const { results, said } = await ran(`photo.find('the block', ${found})${step}`, [], { front: 4, files: { 'a.jpg': photo }, print: (line: string) => { printed.push(line); }, ...start });
  return { one: results.find(({ kind }) => kind === 'picture') as Drawn, signs: signsOf(printed.join('\n')).map(signForPerson), said: said()?.say ?? '' };
};
const boxOf = (one: Drawn): number[] => { let [left, top, right, bottom] = [one.width, one.height, 0, 0]; for (let y = 0; y < one.height; y += 2) for (let x = 0; x < one.width; x += 2) if (isRed(at(one, x, y))) { left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x); bottom = Math.max(bottom, y); } return [left, top, right, bottom]; };

it('a shape is the same size on every photo of a folder, and one said in pixels is that', async () => {
  const photos = [shot(600, 800, whole), shot(500, 400, whole), shot(750, 1000, whole)];
  for (const [size, start, wide, high] of [["'4:5'", {}, 1000, 1250], ["'1:1'", {}, 1000, 1000], ["'4:5'", { usual: { width: 600, height: 700 } }, 600, 750], ['[500, 400]', {}, 500, 400]] as const) for (const photo of photos) {
    const { one } = await run(`.background('#f4efe6', {size: ${size}, fills: 0.6})`, photo, { isRecipe: true, ...start });
    expect([size, photo.width, one.width, one.height]).toEqual([size, photo.width, wide, high]);
  }
  for (const photo of photos.slice(0, 2)) { const { one } = await run(".fit('1:1')", photo, { isRecipe: true, usual: { width: 640, height: 640 } }); expect([photo.width, one.width, one.height]).toEqual([photo.width, 640, 640]); }
  // A line that somebody writes for one photo counts on that photo, as before.
  const { one } = await run(".background('#f4efe6', {size: '4:5', fills: 0.6})", photos[2]!, {});
  expect([one.width, one.height]).toEqual([800, 1000]);
});

it('a thing that is too small for its share is made as large as stays sharp and is one to look at, and in a line for one photo as large as asked, and told', async () => {
  const small = shot(300, 400, whole), step = ".background('#ffffff', {size: '1:1', fills: 0.8})", { one, signs } = await run(step, small), [, top, , bottom] = boxOf(one);
  expect([one.width, one.height, signs.length]).toEqual([1000, 1000, 1]);
  expect(signs[0]).toMatch(/^The block fills only 39 % of the picture and not 80 %: the photo has no more pixels of it, larger it would get soft\.$/u);
  expect(Math.abs(bottom! - top! - 240 * 1.6)).toBeLessThan(6);
  const alone = await run(step.replace("'1:1'", '[1000, 1000]'), shot(120, 160, whole), {}), [, high, , low] = boxOf(alone.one);
  expect(alone.signs).toEqual([expect.stringMatching(/is enlarged 3(?:\.0)? times/u), expect.stringContaining('of the picture and not 80 %')]);
  expect(Math.abs(low! - high! - 96 * 3)).toBeLessThan(8);
  expect((await run(step, shot(1200, 1600, whole))).signs).toEqual([]);
  // Nobody said how large: it is told all the same, for beside the others it is small.
  expect((await run(".background('#ffffff', {size: '1:1'})", small)).signs).toHaveLength(1);
});

it('what the photo cuts off at the bottom stands on the lower edge, wherever `at` would have it, and has no shadow around it', async () => {
  for (const step of [".background('#ffffff', {size: '4:5'})", ".background('#ffffff', {size: '4:5', at: [0.4, 0.8]})", ".background('#ffffff', {size: '4:5', fills: 0.5, shadow: 0.8})"]) for (const start of [{}, { isRecipe: true }]) {
    const { one } = await run(step, shot(900, 1200, atHips), start, atHips), [left, top, right, bottom] = boxOf(one);
    expect([step, bottom! >= one.height - 2]).toEqual([step, true]);
    let shade = 0;
    for (let y = 0; y < one.height; y += 3) for (let x = 0; x < one.width; x += 3) if (x < left! - 3 || x > right! + 3 || y < top! - 3) shade = Math.max(shade, 255 - at(one, x, y)[1]!);
    expect([step, shade]).toEqual([step, 0]);
  }
  const cut = shot(900, 1200, atHips), { one: same, said } = await run('.shadow()', cut, {}, atHips);
  expect([said, same.bytes.length === cut.data.length && same.bytes.every((value, n) => value === cut.data[n])]).toEqual([expect.stringContaining('no shadow of it on the ground is seen'), true]);
  // One that stands whole has its shadow.
  const { one } = await run(".background('#ffffff', {size: '4:5'})", shot(900, 1200, whole)), [, , , bottom] = boxOf(one);
  expect(at(one, Math.round(one.width / 2), bottom! + 5)[1]!).toBeLessThan(250);
});

it('what goes from one edge of the photo to the other does so in the new one, and a photo that is too small says so', async () => {
  const across = [0.3, 0, 0.7, 1] as const, { one, signs } = await run(".background('#ffffff', {size: '4:5'})", shot(300, 400, across), { isRecipe: true }, across), [, top, , bottom] = boxOf(one);
  expect([one.width, one.height, top! <= 2, bottom! >= one.height - 2, signs]).toEqual([1000, 1250, true, true, ['The block goes from one edge of the photo to the other, so it is enlarged 3.1 times and soft.']]);
  const fitted = await run(".fit('1:1')", shot(300, 300, whole));
  expect([fitted.one.width, fitted.one.height, fitted.signs]).toEqual([1000, 1000, ['The photo is too small for 1000 by 1000 pixels, so it is enlarged 3.3 times and soft.']]);
});

it('the size for a folder is one that three of four photos have', () => {
  const sizes = [600, 600, 2048, 600, 1200, 640, 300, 900].map((width) => ({ width, height: width }));
  expect([usualOf(sizes), usualOf(sizes.slice(0, 1)), usualOf([])]).toEqual([{ width: 600, height: 600 }, { width: 600, height: 600 }, null]);
});
