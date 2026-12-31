import { expect, it } from 'vitest';

import { makeCommands } from './commands';
import type { KitFolder } from './folder';
import type { Picture } from './pictures';
import type { Named } from './setting';
import { standSet, type NewFile } from './standSet';
import { together } from './together';
import type { Letters } from './lettering/lettering';

const { newFile } = makeCommands({ names: [], open: null, results: [], letters: () => null, print: () => undefined, read: () => Promise.resolve(null), readLayer: () => Promise.reject(new Error('none')) } as KitFolder).names as unknown as { newFile: NewFile };
type Rgb = readonly [number, number, number];
const RED: Rgb = [220, 20, 20], GREEN: Rgb = [20, 160, 20], BLUE: Rgb = [20, 20, 220];
/** A shape with clear pixels around it, and beside it a haze that nobody sees. */
const thing = (name: string, width: number, height: number, color: Rgb, isIn: (x: number, y: number) => boolean = () => true): Named => {
  const wide = width + 40, tall = height + 20, data = new Uint8ClampedArray(wide * tall * 4);
  for (let y = 0; y < tall; y += 1) for (let x = 0; x < wide; x += 1) { const u = x - 10, v = y - 10, inside = u >= 0 && v >= 0 && u < width && v < height && isIn(u, v); data.set([...color, inside ? 255 : u >= width ? 8 : 0], (y * wide + x) * 4); }
  return { width: wide, height: tall, left: 0, top: 0, data, name };
};
/** Every letter a black block, as wide as the letters are large. */
const letters: Letters = (text, { size }) => {
  const width = Math.ceil(size * (2 + text.length * 0.5)), height = Math.ceil(size * 2), data = new Uint8ClampedArray(width * height * 4);
  if (text.trim()) for (let y = Math.round(size * 0.55); y < size * 1.25; y += 1) for (let x = Math.round(size); x < size * (1 + text.length * 0.5); x += 1) data[(y * width + x) * 4 + 3] = 255;
  return { width, height, left: 0, top: 0, data };
};
/** Where a picture has about that color. */
const boxOf = ({ data, height, width }: Picture, [r, g, b]: Rgb): { left: number; top: number; right: number; bottom: number } => {
  let left = width, top = height, right = 0, bottom = 0;
  for (let y = 0, at = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, at += 4) if (data[at + 3]! > 200 && Math.abs(data[at]! - r) + Math.abs(data[at + 1]! - g) + Math.abs(data[at + 2]! - b) < 60) { left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = y + 1; }
  return { left, top, right, bottom };
};
const near = (one: number, other: number, by = 2): void => { expect(Math.abs(one - other), `${one.toString()} and ${other.toString()}`).toBeLessThanOrEqual(by); };
const box = thing('Box', 200, 200, RED), bottle = thing('Bottle', 90, 300, GREEN), ball = thing('Ball', 240, 240, BLUE, (x, y) => Math.hypot(x - 119.5, y - 119.5) < 120);

it('sets things on one line with even gaps between what one sees, whole and in the middle', () => {
  const made = together(letters, newFile, [box, bottle, ball], { size: [600, 340] }), [a, b, c] = [RED, GREEN, BLUE].map((color) => boxOf(made, color));
  near(a!.bottom, b!.bottom); near(b!.bottom, c!.bottom);
  near(b!.left - a!.right, c!.left - b!.right, 3);
  near(a!.left, 600 - c!.right, 3);
  expect(Math.min(a!.left, a!.top, b!.top, c!.top, 600 - c!.right, 340 - a!.bottom)).toBeGreaterThan(20);
  // What is long and thin stands taller than what is square, and not so tall that it is as heavy.
  expect(b!.bottom - b!.top).toBeGreaterThan((a!.bottom - a!.top) * 1.1);
});

it('keeps real heights true among each other, in any unit', () => {
  const made = together(letters, newFile, [box, bottle], { size: [600, 340], tall: ['100 mm', '30 cm'] }), a = boxOf(made, RED), b = boxOf(made, GREEN);
  near((b.bottom - b.top) / (a.bottom - a.top), 3, 0.1);
  const half = together(letters, newFile, [box, bottle], { size: [600, 340], tall: [null, 30] });
  expect(half.wrong.join(' ')).toContain('Box');
  expect(() => together(letters, newFile, [box, bottle], { tall: ['12 cm', 30] })).toThrow('unit');
});

it('keeps labels inside the picture, and refuses those that have no room', () => {
  const given = [box, bottle, ball, box, bottle], made = together(letters, newFile, given, { size: [900, 700], labels: given.map((_, n) => `A label of ${'many '.repeat(n)}words`) }), { data, height, width } = made;
  const ink = boxOf(made, [28, 27, 26]);
  expect(Math.min(ink.left, width - ink.right, height - ink.bottom)).toBeGreaterThan(20);
  expect(data).toHaveLength(900 * 700 * 4);
  expect(() => together(letters, newFile, given, { size: [300, 200], labels: given.map(() => 'incomprehensibilities '.repeat(6)) })).toThrow('labels are too long');
  expect(() => together(letters, newFile, given, { labels: ['one'] })).toThrow('5');
});

it('refuses what is not cut out or not whole, and sets things cut off below on the lower edge', () => {
  const photo: Named = { width: 40, height: 40, left: 0, top: 0, data: new Uint8ClampedArray(6400).fill(255), name: 'Photo' }, bust: Named = { ...thing('Bust', 200, 200, RED), cutOff: ['bottom'] };
  expect(() => together(letters, newFile, [photo, box])).toThrow('cutOut');
  expect(() => standSet(newFile, [photo])).toThrow('cutOut');
  expect(() => together(letters, newFile, [bust, bottle])).toThrow('Bust');
  expect(() => standSet(newFile, [{ ...box, cutOff: ['left'] }])).toThrow('left');
  near(boxOf(together(letters, newFile, [bust, bust], { size: [600, 340] }), RED).bottom, 340, 0);
  near(boxOf(standSet(newFile, [bust], { size: [300, 300] })[0]!, RED).bottom, 300, 0);
});

it('makes a thing the same alone and in a set, all on one line and evenly large', () => {
  const size = [300, 300] as const, all = standSet(newFile, [box, bottle, ball], { size }), [alone] = standSet(newFile, [bottle], { size }), [a, b, c] = [RED, GREEN, BLUE].map((color, n) => boxOf(all[n]!, color));
  expect(alone!.data).toEqual(all[1]!.data);
  near(a!.bottom, b!.bottom); near(b!.bottom, c!.bottom);
  for (const one of [a!, b!, c!]) { near(one.left, 300 - one.right, 2); expect(Math.min(one.left, one.top)).toBeGreaterThanOrEqual(29); }
  // Weight makes a little of the size and no more: nothing stands lost in its square.
  for (const { bottom, left, right, top } of [a!, b!, c!]) expect(Math.max((right - left) / 240, (bottom - top) / 228)).toBeGreaterThan(0.8);
  const [ring] = standSet(newFile, [thing('the slim ring', 60, 120, RED)], { size }), hung = boxOf(ring!, RED);
  near(hung.top, 300 - hung.bottom);
});

it('enlarges what is small in its photo a little past sharp and no further, and says which', () => {
  const [small, large] = standSet(newFile, [thing('Pin', 40, 40, RED), box], { size: [300, 300] }), { bottom, top } = boxOf(small!, RED);
  expect(bottom - top).toBeLessThanOrEqual(125);
  expect(small!.wrong.join(' ')).toContain('Pin');
  expect(large!.wrong).toEqual([]);
});

it('says of a thing that hangs small on a line of its own that the line is where its middle is, and nothing where it has room', () => {
  const hung = (line?: number): string => standSet(newFile, [bottle], { size: [300, 300], on: 'wall', ...(line === undefined ? {} : { line }) })[0]!.wrong.join(' ');
  expect(hung(0.7)).toMatch(/only \d+ % as large.*where its middle hangs/u);
  expect([hung(), hung(0.52)]).toEqual(['', '']);
});

it('has to be told how tall unlike things are, and gives the picture and its parts all the same', () => {
  const unlike = together(letters, newFile, [box, bottle], { size: [600, 340] }), alike = together(letters, newFile, [box, bottle], { size: [600, 340], tall: 'alike' });
  expect(unlike.asks).toContain('tall: [');
  expect(unlike.sure).toBeLessThan(0.5);
  expect(alike.asks).toBeUndefined();
  expect(alike.data).toEqual(unlike.data);
  expect(alike.parts.things.map(({ name }) => name)).toEqual(['Box', 'Bottle']);
  expect(together(letters, newFile, [thing('the small mug', 100, 90, RED), thing('two mugs', 100, 90, BLUE)], { size: [600, 340] }).asks).toBeUndefined();
});
