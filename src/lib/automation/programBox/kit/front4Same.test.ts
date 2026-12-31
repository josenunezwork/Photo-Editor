/** The same lines under both fronts: with its places and lengths counted in the unit of front 4 a line of front 3 gives the same picture, byte for byte. */
import { expect, it } from 'vitest';

import { made, type One } from './lines.harness';
import { fill, type Picture } from './pictures';

/** A photo so many pixels across, half as high, with a dark square from a fifth to two fifths of its width. */
const square = (width: number): Picture => { const all = fill(width, width / 2, '#c8c8c4'); for (let y = width / 10; y < width * 0.3; y += 1) for (let x = width / 5; x < width * 0.4; x += 1) all.data.set([40, 70, 170], (y * width + x) * 4); return { ...all, left: 0, top: 0 }; };
const picture = (all: readonly One[]): One => all.find(({ kind }) => kind === 'picture')!, print = (one: One): string => Buffer.from(one.bytes).toString('base64');

const BOX = 'photo.only([100, 50, 300, 250])';
it.each([
  `${BOX}.light(-0.4)`, `photo.only([100, 50, 300, 250], {soft: 25}).light(-0.4)`, `${BOX}.soften(20).light(-0.4)`, `${BOX}.smooth(10).light(-0.4)`, `${BOX}.join([600, 100, 800, 200]).withoutThin(10).light(-0.4)`, `${BOX}.rim(5).light(-0.4)`, "photo.part('#2846aa', [100, 50, 500, 350]).recolor('#2f8b46')",
  "photo.find('the square', [[200, 100], [400, 100], [400, 300], [200, 300]]).recolor('#2f8b46')", 'photo.light({white: [600, 100, 800, 200]})', 'photo.erase([[190, 90], [410, 90], [410, 310], [190, 310]])', "photo.text('Set', {keep: [200, 100, 400, 300]})", 'photo.blur(0.4, {keep: [200, 100, 400, 300]})', "photo.fit('square', {keep: [200, 100, 400, 300]})",
  "photo.print(fill(80, 40, '#c03030'), [[220, 120], [380, 130], [380, 270], [220, 260]], {on: 'flat'})", 'photo.laidFlat([[200, 100], [400, 100], [400, 300], [200, 300]], (front) => front.only([250, 150, 350, 250]).light(0.5))', 'photo.find([300, 200]).move(50, 25)', 'photo.rotate(90).only([200, 100, 400, 300]).light(-0.4)', "photo.place(fill(80, 40, '#c03030'), {keep: [600, 0, 1000, 200]})",
])('with its numbers counted anew a line of front 3 is the same under front 4: %s', async (line) => {
  const files = { 'a.jpg': square(1600) }, three = line.replaceAll(/\[[\d, [\]]+\]|\{soft: \d+\}|(?:soften|smooth|withoutThin|rim|move)\([\d, ]+\)/gu, (numbers) => numbers.replaceAll(/\d+/gu, (one) => String(Number(one) * 0.64)));
  const answer = async (program: string, front: 3 | 4): Promise<string> => { try { return print(picture(await made(program, [], { front, files }))); } catch (error) { return (error as Error).message; } };
  const [was, is] = [await answer(three, 3), await answer(line, 4)];
  // A refusal here would only show that both refuse.
  expect(was.length).toBeGreaterThan(5000);
  expect(is === was, is.slice(0, 300)).toBe(true);
});

it('what `at` gives on a piece that was laid flat is for code, and on a line of that piece the place that was read', async () => {
  const start = { front: 4, files: { 'a.jpg': square(1600) } } as const, face = '[[200, 100], [400, 100], [400, 300], [200, 300]]';
  const [read, typed] = [await made(`photo.laidFlat(${face}, (front, at) => front.only(at([250, 150, 350, 250])).light(0.5))`, [], start), await made(`photo.laidFlat(${face}, (front) => front.only([250, 150, 350, 250]).light(0.5))`, [], start)].map(picture);
  expect(print(read!) === print(typed!)).toBe(true);
});
