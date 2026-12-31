import { describe, expect, it } from 'vitest';

import { Mask, maskOf } from '@/lib/automation/programBox/kit/maskOf';
import type { Picture } from '@/lib/automation/programBox/kit/pictures';
import { SEEING, SEEING_ALSO } from './pixelSeeing';

type Paint = (x: number, y: number) => readonly number[];
/** A picture painted pixel by pixel: [r, g, b], or [r, g, b, a] for one that is partly clear. */
function painted(width: number, height: number, paint: Paint): Picture {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0, at = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, at += 4) { const [r, g, b, a = 255] = paint(x, y); data.set([r!, g!, b!, a], at); }
  return { width, height, left: 0, top: 0, data };
}
const gray = (value: number): readonly number[] => [value, value, value];
/** The same numbers each time, from -1 to 1. */
function throws(seed: number): () => number {
  let now = seed;
  return () => { now = (Math.imul(now, 1_103_515_245) + 12_345) & 0x7fffffff; return (now >>> 8) / 0x7fffff * 2 - 1; };
}
const BLACK = gray(0), WHITE = gray(255);
const flat = painted(16, 16, () => gray(120)), halves = painted(4, 4, (x) => (x < 2 ? BLACK : WHITE));
/** Four pixels in a row: two black, a middle gray, a white. */
const row = painted(4, 1, (x) => gray([0, 0, 128, 255][x]!));
const cover = (width: number, height: number, data: readonly number[]): Mask => new Mask(painted(width, height, () => BLACK), Uint8Array.from(data));

describe('colorAt', () => {
  const two = painted(2, 1, (x) => (x ? [100, 200, 50] : BLACK));
  it('reads a pixel at its middle and mixes two between them', () => {
    expect(SEEING.colorAt(two, 0.25, 0.5)).toEqual([0, 0, 0, 255]);
    expect(SEEING.colorAt(two, 0.5, 0.5)).toEqual([50, 100, 25, 255]);
    expect(SEEING.colorAt(two, 0.75, 0.5)).toEqual([100, 200, 50, 255]);
    expect(SEEING.colorAt(two, 1, 1)).toEqual([100, 200, 50, 255]);
  });
  it('takes no color from what is clear', () => {
    expect(SEEING.colorAt(painted(2, 1, (x) => (x ? [255, 0, 0, 255] : [0, 0, 0, 0])), 0.5, 0.5)).toEqual([255, 0, 0, 128]);
  });
  it('refuses a pixel where a share is meant', () => {
    expect(() => SEEING.colorAt(two, 12, 0.5)).toThrow('colorAt(picture, x, y): x goes from 0 to 1, not 12. It is a share of the width, no pixel: divide a place by the width of its picture.');
  });
});

describe('detail', () => {
  it('is 0 on an even ground and near 1 where black meets white', () => {
    expect(SEEING.detail(flat)).toBe(0);
    expect(SEEING.detail(painted(160, 160, (x) => (x < 80 ? BLACK : WHITE)), [70, 70, 90, 90])).toBeGreaterThan(0.75);
    expect(SEEING.detail(halves, [0, 0, 2, 4])).toBe(0);
    expect(SEEING.detail(halves, { left: 0, top: 0, right: 2, bottom: 4 })).toBe(0);
  });
  it('counts the plain ground around a thing as the calm it is, and a pattern all over as busy', () => {
    const isBusy = (x: number, y: number): readonly number[] => (Math.floor(x / 3) + Math.floor(y / 3)) % 2 ? BLACK : gray(200), product = painted(160, 160, (x, y) => (Math.hypot(x - 80, y - 80) < 30 ? isBusy(x, y) : gray(200)));
    expect(SEEING.detail(product)).toBeLessThan(0.35);
    expect(SEEING.detail(product, [60, 60, 100, 100])).toBeGreaterThan(0.5);
    expect(SEEING.detail(painted(160, 160, isBusy))).toBeGreaterThan(0.5);
  });
  it('refuses a box beside the picture', () => {
    expect(() => SEEING.detail(halves, [5, 0, 9, 4])).toThrow('detail(picture, box): the box [5, 0, 9, 4] holds nothing of this picture, which is 4 by 4 pixels. Places count its own pixels from its upper left corner, left before right and top before bottom.');
  });
});

describe('calmest', () => {
  it('sees what is clear as empty, whatever lies hidden there', () => {
    const over = (hides: boolean): Picture => painted(160, 160, (x, y) => (x < 80 ? [120 + (x * 7 + y * 13) % 30, 90, 60] : [...gray(hides && (x + y) % 2 ? 255 : 0), 0]));
    expect(SEEING.calmest(over(true), 40)).toEqual(SEEING.calmest(over(false), 40));
    expect(SEEING.calmest(over(true), 40).left).toBeGreaterThanOrEqual(80);
    expect(SEEING.detail(over(true), [90, 10, 150, 150])).toBe(0);
  });
  /** Sixty wide: an even ground, and on the right third, in its upper half, a pattern of single pixels. */
  const scene = painted(60, 20, (x, y) => (x >= 40 && y < 10 && (x + y) % 2 ? BLACK : gray(200)));
  it('takes the upper left one of the places that are as calm', () => {
    expect(SEEING.calmest(scene, 8)).toEqual({ left: 1, top: 1, right: 9, bottom: 9 });
    expect(SEEING.calmest(scene, { width: 10, height: 4 }, { margin: 0 })).toEqual({ left: 0, top: 0, right: 10, bottom: 4 });
    // In the grain of a photo no place is calmer than another to the eye: the upper left one it is.
    const next = throws(4);
    expect(SEEING.calmest(painted(200, 100, () => gray(200 + next() * 3)), 30)).toEqual({ left: 3, top: 3, right: 33, bottom: 33 });
  });
  it('keeps off what is to be kept, by a box as by a mask, and leaves its margin to it', () => {
    const left = [0, 0, 20, 20];
    expect(SEEING.calmest(scene, 8, { keep: left })).toEqual({ left: 21, top: 1, right: 29, bottom: 9 });
    expect(SEEING.calmest(scene, 8, { keep: maskOf(scene, left) })).toEqual({ left: 21, top: 1, right: 29, bottom: 9 });
    expect(SEEING.calmest(scene, 8, { keep: [left, [20, 0, 30, 8]], margin: 0.1 })).toEqual({ left: 32, top: 2, right: 40, bottom: 10 });
  });
  it('tries the four corners alone when told so, and takes the calm one', () => {
    expect(SEEING.calmest(scene, 8, { keep: [0, 0, 20, 20], corners: true })).toEqual({ left: 51, top: 11, right: 59, bottom: 19 });
  });
  it('says what it has, what does not fit and where nothing is free', () => {
    expect(() => SEEING.calmest(scene, 8, { kep: [] } as never)).toThrow('calmest(picture, size, {keep, margin, corners}) has no option “kep”. It has: keep, margin, corners.');
    expect(() => SEEING.calmest(scene, 19)).toThrow('calmest(picture, size, {keep, margin, corners}): a box of 19 by 19 pixels with 1 pixels of room around it does not fit into this picture of 60 by 20. Take a smaller size or a smaller margin.');
    expect(() => SEEING.calmest(scene, 8, { keep: [0, 0, 60, 20], corners: true })).toThrow('is free of what is to be kept in no corner. Take a smaller size or a smaller margin, or leave corners out, and any place is tried, or keep less.');
    expect(() => SEEING.calmest(scene, '8' as never)).toThrow('size is {width, height} in pixels, or one number for a square, not the text “8”.');
  });
});

describe('edges', () => {
  const step = painted(4, 3, (x) => (x < 2 ? BLACK : WHITE));
  it('is full where black meets white and nothing beside it', () => {
    const found = SEEING.edges(step, { soft: 0 });
    expect(found).toBeInstanceOf(Mask);
    expect([...found.data]).toEqual([0, 255, 255, 0, 0, 255, 255, 0, 0, 255, 255, 0]);
  });
  it('is full on a hard step however soft it is asked for, and less to both sides of it', () => {
    const wide = painted(40, 3, (x) => (x < 20 ? BLACK : WHITE));
    for (const soft of [0, 1, 4]) { const { data } = SEEING.edges(wide, { soft }); expect(data[19]).toBe(255); expect(data[19 - 3 * soft - 2]).toBe(0); }
  });
  it('sees where red meets a green that is as light', () => {
    expect(SEEING.edges(painted(20, 3, (x) => (x < 10 ? [200, 0, 0] : [0, 102, 0]))).data[9]).toBeGreaterThan(150);
  });
  it('takes the outline of a thing on clear ground for an edge', () => {
    expect(SEEING.edges(painted(4, 1, (x) => (x < 2 ? [0, 0, 0, 0] : [0, 0, 0, 255])), { soft: 0 }).data[1]).toBe(255);
  });
  it('refuses half a pixel and an option it does not have', () => {
    expect(() => SEEING.edges(step, { soft: 1.5 })).toThrow('edges(picture, {soft}): soft is a whole number of pixels from 0 to 50, not 1.5. 0 takes every pixel as it is, 1 softens grain away first.');
    expect(() => SEEING.edges(step, 2 as never)).toThrow('edges(picture, {soft}) takes its options in braces, like {soft: …}, not 2.');
  });
});

describe('lines', () => {
  it('finds a level and an upright edge to the pixel', () => {
    expect(SEEING.lines(painted(40, 30, (_, y) => (y < 15 ? BLACK : WHITE)))).toEqual([{ from: [0, 15], to: [40, 15], angle: 0, length: 40 }]);
    expect(SEEING.lines(painted(30, 40, (x) => (x < 12 ? WHITE : BLACK)))).toEqual([{ from: [12, 0], to: [12, 40], angle: 90, length: 40 }]);
  });
  it('tells how a slanting edge leans, clockwise, also through grain', () => {
    const next = throws(11), slanting = (degrees: number): Picture => painted(300, 200, (x, y) => gray(110 + ((y - 99.5) * Math.cos(degrees * Math.PI / 180) - (x - 149.5) * Math.sin(degrees * Math.PI / 180) > 0 ? 60 : 0) + next() * 10));
    for (const degrees of [10, -35, 72]) {
      const [line, ...more] = SEEING.lines(slanting(degrees));
      expect(more).toEqual([]);
      expect(Math.abs(line!.angle - degrees)).toBeLessThan(0.2);
      expect(line!.from[0]).toBeLessThan(line!.to[0]);
    }
  });
  it('takes a thin stroke for one line along its middle, and the squares of a floor for lines although the light changes its way along them', () => {
    expect(SEEING.lines(painted(120, 60, (_, y) => (y === 20 ? BLACK : WHITE)))).toEqual([{ from: [0, 20.5], to: [120, 20.5], angle: 0, length: 120 }]);
    const floor = SEEING.lines(painted(128, 96, (x, y) => (((x >> 4) + (y >> 4)) % 2 ? gray(220) : gray(40))), { least: 0.7 }), level = floor.slice(0, 5);
    expect(level.map(({ angle, length }) => [angle, length])).toEqual(level.map(() => [0, 128]));
    expect(level.map(({ from }) => from[1]).sort((one, other) => one - other)).toEqual([16, 32, 48, 64, 80]);
    expect(floor.slice(5).map(({ angle, from }) => [angle, from[0]]).sort((one, other) => one[1]! - other[1]!)).toEqual([16, 32, 48, 64, 80, 96, 112].map((x) => [90, x]));
  });
  it('finds none in grain, and none that is shorter than asked for', () => {
    const next = throws(5);
    expect(SEEING.lines(painted(200, 150, () => gray(128 + next() * 20)))).toEqual([]);
    expect(SEEING.lines(painted(40, 30, (x, y) => (y < 15 && x < 20 ? BLACK : WHITE)), { least: 0.9 })).toEqual([]);
  });
  it('refuses a least that is no share', () => {
    expect(() => SEEING.lines(flat, { least: 30 })).toThrow('lines(picture, {least}): least goes from 0.02 to 1, not 30. It is the shortest line that counts, as a share of the longer side of the picture.');
  });
});

describe('histogram', () => {
  it('counts light, a color and the hues in shares that add up to 1', () => {
    expect(SEEING.histogram(row, { bins: 4 })).toEqual([0.5, 0, 0.25, 0.25]);
    expect(SEEING.histogram(row)).toHaveLength(32);
    const colors = painted(4, 1, (x) => [[255, 0, 0], [0, 255, 0], [0, 0, 255], [128, 128, 128]][x]!), third = 1 / 3;
    expect(SEEING.histogram(colors, { bins: 2, of: 'red' })).toEqual([0.5, 0.5]);
    // The gray has no hue and is not counted.
    expect(SEEING.histogram(colors, { bins: 6, of: 'hue' })).toEqual([third, 0, third, 0, third, 0]);
  });
  it('counts what a mask covers, a pixel that is covered by a fifth as a fifth', () => {
    expect(SEEING.histogram(row, { bins: 2, mask: cover(4, 1, [255, 0, 0, 51]) })).toEqual([5 / 6, 1 / 6]);
    expect(SEEING.histogram(row, { bins: 2, mask: { width: 4, height: 1, data: [1, 0, 0, 1] } })).toEqual([0.5, 0.5]);
    expect(SEEING.histogram(row, { bins: 2, mask: [2, 0, 4, 1] })).toEqual([0, 1]);
  });
  it('says what it counts, and that grays have no hue', () => {
    expect(() => SEEING.histogram(row, { of: 'hue' })).toThrow("histogram(picture, {mask, bins, of}): nothing there has a color, it is all gray, so its hues cannot be counted. Ask for of: 'light'.");
    expect(() => SEEING.histogram(row, { of: 'lightness' as never })).toThrow("histogram(picture, {mask, bins, of}): of is 'light', 'red', 'green', 'blue' or 'hue', not the text “lightness”.");
    expect(() => SEEING.histogram(row, { bins: 2.5 })).toThrow('histogram(picture, {mask, bins, of}): bins is a whole number from 1 to 256, not 2.5.');
    expect(() => SEEING.histogram(row, cover(4, 1, [255, 0, 0, 255]) as never)).toThrow('histogram(picture, {mask, bins, of}) takes its options in braces, like {mask: …}, not a mask.');
  });
});

describe('clipped', () => {
  it('takes no options, nor do the others that measure under a mask, and says so', () => {
    for (const measure of [SEEING.clipped, SEEING.colorCast, SEEING.noiseLevel, SEEING.evenness]) expect(() => measure(flat, null, { bins: 4 } as never)).toThrow('knows no bins: it takes no options.');
    expect(() => SEEING.detail(flat, [0, 0, 8, 8], { bins: 4 } as never)).toThrow('knows no bins: it takes no options.');
    expect(() => SEEING.alike(flat, flat, { bins: 4 } as never)).toThrow('knows no bins: it takes no options.');
  });
  it('gives the shares that are sunk in black and burnt out to white', () => {
    expect(SEEING.clipped(row)).toEqual({ dark: 0.5, bright: 0.25 });
    expect(SEEING.clipped(row, [2, 0, 4, 1])).toEqual({ dark: 0, bright: 0.5 });
    expect(SEEING.clipped({ width: 2, height: 1, data: [0, 0, 0, 1, 1, 1, 1, 1] } as never)).toEqual({ dark: 0.5, bright: 0.5 });
  });
  it('refuses a mask of another picture, and one that covers nothing', () => {
    expect(() => SEEING.clipped(row, cover(2, 1, [255, 255]))).toThrow('clipped(picture, mask): this mask is 2 by 1 pixels and the picture 4 by 1. A mask belongs to the picture it was made of: make it of this picture, or bring both to one size first.');
    expect(() => SEEING.clipped(row, cover(4, 1, [0, 0, 0, 0]))).toThrow('clipped(picture, mask): nothing of the picture is painted there, so there is nothing to measure. Give a mask that covers a part of it, or leave the mask out for all of it.');
  });
});

describe('colorCast', () => {
  it('reads the tint off what is gray or white, as the white it makes, and says how much of the picture told it', () => {
    expect(SEEING.colorCast(painted(2, 2, () => [200, 180, 160]))).toEqual({ color: '#ffe6cc', strength: 0.2, grays: 1 });
    expect(SEEING.colorCast(painted(2, 2, (x) => (x ? [200, 180, 160] : [200, 20, 20])))).toEqual({ color: '#ffe6cc', strength: 0.2, grays: 0.5 });
    expect(SEEING.colorCast(painted(2, 2, () => gray(180)))).toEqual({ color: '#ffffff', strength: 0, grays: 1 });
    // A cream mug on blue paper is cream; on paper that is as warm it may be the light.
    expect(SEEING.colorCast(painted(4, 1, (x) => (x ? [140, 180, 210] : [202, 192, 175])))).toEqual({ color: '#ffffff', strength: 0, grays: 0.25 });
    expect(SEEING.colorCast(painted(4, 1, (x) => (x ? [210, 180, 140] : [202, 192, 175]))).strength).toBeGreaterThan(0.1);
  });
  it('finds no tint where nothing is gray: a red thing is red', () => {
    expect(SEEING.colorCast(painted(2, 2, () => [200, 20, 20]))).toEqual({ color: '#ffffff', strength: 0, grays: 0 });
  });
  it('refuses what is no picture', () => {
    expect(() => SEEING.colorCast('photo.jpg' as never)).toThrow('This is no picture, but the text “photo.jpg”');
  });
});

describe('noiseLevel', () => {
  it('takes the weave of a cloth for none, and grain on that cloth for grain', () => {
    const next = throws(3), weave = (x: number, y: number): number => 120 + 14 * Math.sin(x * 0.9) * Math.cos(y * 0.8), cloth = painted(96, 96, (x, y) => gray(weave(x, y))), grainy = painted(96, 96, (x, y) => gray(weave(x, y) + next() * 11));
    expect(SEEING.noiseLevel(cloth)).toBeLessThan(0.2);
    expect(SEEING.noiseLevel(grainy)).toBeGreaterThan(SEEING.noiseLevel(cloth) + 0.2);
  });
  it('is 0 for something drawn, and counts grain by how far it goes', () => {
    expect(SEEING.noiseLevel(flat)).toBe(0);
    // Five steps up and down from pixel to pixel: √(64 / 61) × 5 of the 12.75 that are as grainy as it gets.
    expect(SEEING.noiseLevel(painted(16, 16, (x, y) => gray((x + y) % 2 ? 105 : 95)))).toBe(0.402);
  });
  it('reads its even places, not the weave beside them', () => {
    const next = throws(3), half = painted(128, 64, (x, y) => gray(128 + (x < 64 ? 0 : 50 * Math.sin(x) * Math.sin(y)) + next() * 3));
    expect(SEEING.noiseLevel(half)).toBeGreaterThan(0.08);
    expect(SEEING.noiseLevel(half)).toBeLessThan(0.16);
  });
  it('refuses what is too small to tell', () => {
    expect(() => SEEING.noiseLevel(halves)).toThrow('noiseLevel(picture, mask): no place of 8 by 8 pixels is whole there, painted and neither burnt out nor sunk in black, so its grain cannot be read. Give a larger part of the picture.');
  });
});

describe('evenness', () => {
  const shown = (light: number): number => Math.round(255 * (1.055 * light ** (1 / 2.4) - 0.055));
  it('is 1 in the same light everywhere', () => {
    expect(SEEING.evenness(flat)).toEqual({ even: 1, darkest: { left: 0, top: 0, right: 2, bottom: 2 }, lightest: { left: 0, top: 0, right: 2, bottom: 2 }, ground: 1 });
  });
  it('is the light of the darkest part by that of the lightest: a half where the light doubles from left to right', () => {
    const { darkest, even, lightest } = SEEING.evenness(painted(8, 1, (x) => gray(shown(0.1 * 2 ** (x / 7)))));
    expect(even).toBeGreaterThan(0.49);
    expect(even).toBeLessThan(0.51);
    expect(darkest).toEqual({ left: 0, top: 0, right: 1, bottom: 1 });
    expect(lightest).toEqual({ left: 7, top: 0, right: 8, bottom: 1 });
  });
  it('reads the light that changes slowly, not the dark thing that stands in it', () => {
    const lit = (x: number, y: number): number => 0.8 * (1 - 0.35 * (((x - 100) / 100) ** 2 + ((y - 75) / 75) ** 2) / 2), bare = painted(200, 150, (x, y) => gray(shown(lit(x, y)))), withThing = painted(200, 150, (x, y) => gray(Math.hypot(x - 100, y - 80) < 35 ? 60 : shown(lit(x, y))));
    expect(Math.abs(SEEING.evenness(withThing).even - SEEING.evenness(bare).even)).toBeLessThan(0.02);
    expect(SEEING.evenness(bare).lightest).toEqual({ left: 100, top: 75, right: 125, bottom: 94 });
  });
  it('reads the light of the largest ground: a dark table under a wall is none of the wall', () => {
    const wall = (x: number): number => 0.35 + 0.45 * x / 200, room = painted(200, 150, (x, y) => gray(y < 110 ? shown(wall(x)) : 40)), { darkest, even, lightest } = SEEING.evenness(room);
    // From the middle of the first eighth of the wall to that of the last.
    expect(Math.abs(even - wall(12.5) / wall(187.5))).toBeLessThan(0.03);
    expect([darkest.right, darkest.bottom <= 113, lightest.left, lightest.bottom <= 113]).toEqual([25, true, 175, true]);
  });
  it('refuses a mask that covers nothing', () => {
    expect(() => SEEING.evenness(flat, maskOf(flat))).toThrow('evenness(picture, mask): nothing of the picture is painted there');
  });
});

describe('alike', () => {
  const blobs = painted(90, 60, (x, y) => (Math.hypot(x - 30, y - 30) < 18 ? [180, 40, 40] : Math.abs(x - 65) < 12 && y > 20 ? [40, 60, 160] : gray(230)));
  it('is 1 for the same picture and next to nothing for black against white', () => {
    expect(SEEING.alike(blobs, blobs)).toBe(1);
    // In every part: (0 + 6.5025) of (255² + 6.5025).
    expect(SEEING.alike(painted(40, 40, () => BLACK), painted(40, 40, () => WHITE))).toBe(0.0001);
  });
  it('holds two sizes of one picture for the same, and two grays ten steps apart for nearly so', () => {
    // (2 × 100 × 110 + 6.5025) of (100² + 110² + 6.5025).
    expect(SEEING.alike(painted(40, 40, () => gray(100)), painted(64, 64, () => gray(110)))).toBe(0.9955);
    const twice = painted(180, 120, (x, y) => { const at = ((y >> 1) * 90 + (x >> 1)) * 4; return [...blobs.data.subarray(at, at + 3)]; });
    expect(SEEING.alike(blobs, twice)).toBeGreaterThan(0.97);
    expect(SEEING.alike(blobs, painted(90, 60, (x, y) => { const at = (y * 90 + 89 - x) * 4; return [...blobs.data.subarray(at, at + 3)]; }))).toBeLessThan(0.5);
  });
  it('refuses to hold a picture against nothing', () => {
    expect(() => SEEING.alike(blobs, undefined as never)).toThrow('This is no picture, but undefined.');
  });
});

describe('centroid, symmetry and longAxis', () => {
  const bar = cover(5, 1, [255, 255, 255, 0, 255]), box = maskOf(painted(20, 10, () => BLACK), [4, 3, 10, 5]);
  /** A rectangle of 2 × `half` by 2 × `high` in the middle of 200 by 200, turned clockwise. */
  const turned = (degrees: number, half: number, high: number): Mask => cover(200, 200, Array.from({ length: 40_000 }, (_, p) => { const x = p % 200 - 99.5, y = Math.floor(p / 200) - 99.5, turn = degrees * Math.PI / 180; return Math.abs(x * Math.cos(turn) + y * Math.sin(turn)) < half && Math.abs(y * Math.cos(turn) - x * Math.sin(turn)) < high ? 255 : 0; }));
  it('finds where the weight lies, a half-covered pixel as half', () => {
    expect(SEEING.centroid(bar)).toEqual([2.25, 0.5]);
    expect(SEEING.centroid(box)).toEqual([7, 4]);
    expect(SEEING.centroid({ width: 3, height: 1, data: [1, 0, 0.5] })).toEqual([1.17, 0.5]);
  });
  it('says how well a mask matches its mirror image', () => {
    // Mirrored at 2.5, three of its four pixels meet one of its own: 3 of 5.
    expect(SEEING.symmetry(bar)).toEqual({ across: 0.6, down: 1 });
    expect(SEEING.symmetry(box)).toEqual({ across: 1, down: 1 });
  });
  it('says how a mask leans and how long and wide it is that way', () => {
    expect(SEEING.longAxis(box)).toEqual({ angle: 0, length: 6, width: 2 });
    expect(SEEING.longAxis(maskOf(painted(20, 20, () => BLACK), [4, 3, 6, 15]))).toEqual({ angle: 90, length: 12, width: 2 });
    for (const degrees of [30, -40]) {
      const { angle, length, width } = SEEING.longAxis(turned(degrees, 60, 20));
      expect(Math.abs(angle - degrees)).toBeLessThan(0.2);
      expect(Math.abs(length - 120)).toBeLessThan(2);
      expect(Math.abs(width - 40)).toBeLessThan(2);
    }
  });
  it('reads a square by its sides, and gives a round thing no lean', () => {
    expect(SEEING.longAxis(maskOf(painted(20, 20, () => BLACK), [4, 4, 12, 12]))).toEqual({ angle: 0, length: 8, width: 8 });
    expect(Math.abs(SEEING.longAxis(turned(20, 40, 40)).angle - 20)).toBeLessThan(0.2);
    expect(SEEING.longAxis(turned(45, 40, 40)).angle).toBe(45);
    expect(SEEING.longAxis(cover(200, 200, Array.from({ length: 40_000 }, (_, p) => (Math.hypot(p % 200 - 99.5, Math.floor(p / 200) - 99.5) < 50 ? 255 : 0)))).angle).toBe(0);
  });
  it('refuses an empty mask, and a picture where a mask is meant', () => {
    const empty = cover(2, 2, [0, 0, 0, 0]), sentence = 'this mask is empty, so it has no middle and no shape. Ask how much it covers first, and go on only when that is more than nothing.';
    expect(() => SEEING.centroid(empty)).toThrow(`centroid(mask): ${sentence}`);
    expect(() => SEEING.symmetry(empty)).toThrow(`symmetry(mask): ${sentence}`);
    expect(() => SEEING.longAxis(empty)).toThrow(`longAxis(mask): ${sentence}`);
    expect(() => SEEING.centroid(flat)).toThrow('centroid(mask) takes a mask, or a grid {width, height, data} with one number for each pixel, not a picture.');
  });
});

it('changes nothing of what it is given, and knows every second name', () => {
  const before = halves.data.slice(), mask = cover(4, 4, Array.from({ length: 16 }, (_, p) => (p % 4 < 2 ? 255 : 0))), was = mask.data.slice();
  SEEING.detail(halves); SEEING.calmest(halves, 2, { keep: mask, margin: 0 }); SEEING.edges(halves); SEEING.lines(halves); SEEING.histogram(halves, { mask }); SEEING.clipped(halves, mask); SEEING.colorCast(halves, mask);
  SEEING.evenness(halves, mask); SEEING.alike(halves, halves); SEEING.centroid(mask); SEEING.symmetry(mask); SEEING.longAxis(mask);
  expect(halves.data).toEqual(before);
  expect(mask.data).toEqual(was);
  for (const first of Object.values(SEEING_ALSO)) expect(SEEING[first]).toBeTypeOf('function');
});
