import { expect, it } from 'vitest';

import type { ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';

import { fewerThanAsked } from './fewerThanAsked';
import { neverSaved } from './neverSaved';
import { plainlyNot, plainlySaid } from './plainlyNot';
import { notInShape } from './shapeAsked';
import { leftOutSaid, wishWritten } from './wishWritten';

const made = (pictures: readonly (readonly [string, number, number])[], say = 'Here it is.', did = 'done'): ProgramBoxOutcome => ({ printed: '', answer: { did, say, value: null }, results: pictures.map(([name, width, height]) => ({ kind: 'picture', name, width, height })) }) as unknown as ProgramBoxOutcome;
const shape = (wish: string, ...sizes: readonly (readonly [number, number])[]): boolean => notInShape(wish, made(sizes.map(([w, h], n) => [`${n.toString()}.png`, w, h])).results) !== null;

it('holds a picture against the format that the wish names in numbers, in any language', () => {
  expect(shape('put the shoe on pale yellow, 1:1, keep the soft shadow', [1536, 1024])).toBe(true);
  expect([shape('fondo blanco puro y formato 3:4', [1200, 1200]), shape('Hochformat 4:5 bitte', [1000, 1250]), shape('1000x1000 px jpg, under 200 kb', [1000, 1000]), shape('1000x1000 px jpg', [1000, 800])]).toEqual([true, false, false, true]);
  // Each of several formats needs its picture, unless one of them is enough.
  expect([shape('for instagram 4:5 and a story 9:16', [1080, 1350]), shape('for instagram 4:5 and a story 9:16', [1080, 1350], [1080, 1920]), shape('4:5 or 1:1', [1000, 1000])]).toEqual([true, false, false]);
});

it('is silent about numbers that are no format of the picture', () => {
  for (const wish of ['Write 100 x 100 cm under the cloth', 'write “1:1 swap” on it', 'open from 9:30 on', 'from 1:1 back to how it was', 'a bit wider']) expect(shape(wish, [1536, 1024]), wish).toBe(false);
});

it('sends a program back that drew a picture, saved none and calls it done', () => {
  const drawn = 'const doc = newFile({width: 10, height: 10}); doc.add(lamp, {left: 0}); const picture = doc.draw();', none = made([]);
  expect(neverSaved(drawn, none)).toContain('savePicture');
  expect([neverSaved('const pic = await photo; answer({say: "Two."})', none), neverSaved(drawn, made([], 'Which lamp?', 'ask')), neverSaved(drawn, made([['a.png', 10, 10]]))]).toEqual([null, null, null]);
});

it('names the photos of which nothing came, where the wish is about all of them and the picture is one photo by itself', () => {
  const files = ['mug.jpg', 'bowl.jpg', 'vase.jpg'], sizeOf = (): { width: number; height: number } => ({ width: 1280, height: 1600 }), one = made([['mug-new.png', 1280, 1600]]), wish = 'give all three the blue background of the vase photo';
  expect(fewerThanAsked(wish, files, sizeOf, one)).toEqual(['bowl.jpg', 'vase.jpg']);
  // A sheet under the name of the first photo, a wish for one picture, and an answer that says what is missing.
  expect([fewerThanAsked(wish, files, sizeOf, made([['mug-new.png', 3000, 1000]])), fewerThanAsked('All three next to each other', files, sizeOf, one), fewerThanAsked(wish, files, sizeOf, made([['mug-new.png', 1280, 1600]], 'bowl and vase could not be cut out.'))]).toEqual([[], [], []]);
});

it('hears of words that say where or how the lettering goes and were written along', () => {
  expect(wishWritten('Write Long walks, happy dogs in the sky', "photo.write(['Long walks, happy dogs in the sky'], {at: 'top'})")?.why).toContain('“in the sky”');
  expect(wishWritten('Write 20% OFF big behind the bowl', "const a = words('20% OFF', {size: 130}); const b = words('big', {size: 60});")?.why).toContain('“big”');
  expect(wishWritten('Write 20% OFF big behind the bowl', "words('20% OFF big', {size: 170})")?.why).toContain('“big”');
  expect(wishWritten('Schreib Frohes Fest in der Mitte', "photo.write('Frohes Fest in der Mitte')")?.why).toContain('“in der Mitte”');
});

it('lets words stand that belong to the lettering', () => {
  for (const [wish, line] of [['Write Handmade in Portugal under the mug', 'Handmade in Portugal'], ['Write “Dancing in the sky” on it', 'Dancing in the sky'], ['Write Life at the top across the bottom', 'Life at the top'], ['Write Big on it', 'Big'], ['Write Think big, in white', 'Think big'], ['SUMMER SALE big at the top, white', 'SUMMER SALE']] as const) expect(wishWritten(wish, `photo.write(['${line}'])`), wish).toBeNull();
});

it('gives every door the same doubts, with a hint for the writer only', () => {
  const looks = plainlyNot({ wish: 'Write Sale in the sky, 1:1', files: ['a.jpg'], sizeOf: () => null, program: "photo.write('Sale in the sky')", outcome: made([['a.png', 1536, 1024]]) });
  expect(looks.map(({ doubts, name }) => [name, doubts?.length])).toEqual([['a.png', 1], ['a.png', 1]]);
  expect([plainlySaid(looks).includes('Write the words without it'), looks[1]!.doubts![0]!.why.includes('Write the words')]).toEqual([true, false]);
});

it('knows which words of the wish were left out on purpose, for whoever looks for them', () => {
  const wish = 'Write Long walks, happy dogs in the sky';
  expect(leftOutSaid(wish, "photo.text('Long walks, happy dogs', {at: 'top'})")).toMatch(/“in the sky”[^]*not missing/u);
  expect(leftOutSaid(wish, "photo.text(['Long walks,', 'happy dogs'])")).toContain('“in the sky”');
  expect(leftOutSaid('Write 20% OFF big behind the bowl', "words('20% OFF', {size: 130})")).toContain('“big”');
  // They stand on it, they belong to the title, or nothing is written at all.
  for (const [asked, program] of [[wish, "photo.text('Long walks, happy dogs in the sky')"], ['Write “Dancing in the sky” on it', "photo.text('Dancing')"], ['Write Handmade in Portugal under the mug', "photo.text('Handmade')"], ['Make the sky darker', 'photo.light(0.8)']] as const) expect(leftOutSaid(asked, program)).toBe('');
});
