import { describe, expect, it, onTestFinished } from 'vitest';

import { makeCommands } from '@/lib/automation/programBox/kit/commands';
import type { KitFolder } from '@/lib/automation/programBox/kit/folder';
import { Mask, maskOf } from '@/lib/automation/programBox/kit/maskOf';
import { fixLight } from '@/lib/automation/programBox/kit/ownPlaces';
import type { Picture } from '@/lib/automation/programBox/kit/pictures';
import { setFiltersWasmEnabled } from '@/lib/pixelOps/filtersWasm';
import { medianFilter } from '@/lib/pixelOps/median';

import { FILTERS, FILTERS_ALSO } from './pixelFilters';

const { adjust, autoLevels, blur, brightness, contrast, curves, denoise, grain, grayscale, levels, luminance, medianBlur, saturation, sharpen, warmth } = FILTERS;

const picture = (pixels: readonly (readonly number[])[], width: number): Picture => ({ width, height: pixels.length / width, left: 0, top: 0, data: Uint8ClampedArray.from(pixels.flat()) });
/** Grays, one number for each pixel. */
const gray = (values: readonly number[], width = values.length): Picture => picture(values.map((value) => [value, value, value, 255]), width);
const reds = ({ data }: Picture): number[] => Array.from({ length: data.length / 4 }, (_, p) => data[p * 4]!);
const pixel = ({ data }: Picture, p = 0): number[] => [...data.subarray(p * 4, p * 4 + 4)];
const SOME = picture([[200, 100, 50, 255], [30, 60, 90, 255], [255, 255, 255, 255], [128, 128, 128, 255], [224, 172, 138, 255], [0, 0, 0, 255]], 3);
const makeFunction = (async () => undefined).constructor as new (...text: string[]) => (...values: unknown[]) => Promise<unknown>;
/** What a line of a program gives when it is waited for, run to its end as the box runs it. */
async function stepOf(photo: Picture, line: string): Promise<Picture> {
  const kept: Picture[] = [], folder = { names: ['a.png'], read: () => Promise.resolve({ ...photo }), results: [], print: () => undefined, advance: null, letters: () => null, ask: () => Promise.reject(new Error('nobody is asked')) };
  const { names, namesFor, runLines } = makeCommands(folder as unknown as KitFolder), all = { ...names, ...await namesFor(line), kept: (one: Picture) => { kept.push(one); } };
  await new makeFunction(...Object.keys(all), `"use strict";{kept(await ${line});\n}`)(...Object.values(all));
  await runLines();
  return kept[0]!;
}

describe('blur', () => {
  // Three means of [1/6, 2/3, 1/6] in a row are [1, 12, 51, 88, 51, 12, 1] of 216.
  it('spreads one light pixel as a bell and leaves an even picture as it is', () => {
    expect(reds(blur(gray([0, 0, 0, 216, 0, 0, 0]), 1))).toEqual([1, 12, 51, 88, 51, 12, 1]);
    expect(reds(blur(gray(Array.from({ length: 12 }, () => 77), 4), 3))).toEqual(Array.from({ length: 12 }, () => 77));
  });
  it('gives a mask back as a mask and a grid as a grid, with the same numbers', () => {
    const cover = Uint8Array.from([0, 0, 0, 216, 0, 0, 0]), soft = blur(new Mask(gray([9, 9, 9, 9, 9, 9, 9]), cover), 1), grid = blur({ width: 7, height: 1, data: cover }, 1);
    expect(soft).toBeInstanceOf(Mask);
    expect([...soft.data]).toEqual([1, 12, 51, 88, 51, 12, 1]);
    expect(grid).not.toBeInstanceOf(Mask);
    expect([...grid.data]).toEqual([1, 12, 51, 88, 51, 12, 1]);
    expect([...cover]).toEqual([0, 0, 0, 216, 0, 0, 0]);
  });
  it('lets a clear pixel take color from its neighbor and give none', () => {
    const made = blur(picture([[255, 0, 0, 255], [0, 0, 0, 0], [0, 0, 0, 0]], 3), 1);
    expect([pixel(made, 0), pixel(made, 1), pixel(made, 2)]).toEqual([[255, 0, 0, 164], [255, 0, 0, 74], [255, 0, 0, 17]]);
  });
  it('works a wide softness out on a smaller copy, and still leaves an even picture and a straight slope as they are', () => {
    const slope = gray(Array.from({ length: 64 * 16 }, (_, p) => (p % 64) * 2), 64), made = reds(blur(slope, 6));
    for (let y = 0; y < 16; y += 1) expect(made.slice(y * 64 + 20, y * 64 + 44)).toEqual(Array.from({ length: 24 }, (_, x) => (x + 20) * 2));
    expect(new Set(reds(blur(gray(Array.from({ length: 64 * 16 }, () => 77), 64), 30)))).toEqual(new Set([77]));
  });
  it('takes its number under its name, gives a copy at 0 and carries the place of the picture over', () => {
    const given = { ...gray([0, 0, 0, 216, 0, 0, 0]), left: 12, top: -4 }, same = blur(given, 0);
    expect(blur(given, { by: 1 }).data).toEqual(blur(given, 1).data);
    expect(same.data).toEqual(given.data);
    expect(same.data).not.toBe(given.data);
    expect([same.left, same.top]).toEqual([12, -4]);
  });
  it('refuses a radius below 0 and options it has none of', () => {
    expect(() => blur(SOME, -1)).toThrow('blur(picture, by) goes from 0 to 1000, not -1. It is a radius in pixels');
    expect(() => (blur as (...all: unknown[]) => unknown)(SOME, 2, { keep: 1 })).toThrow('blur(picture, 8) knows no keep: it takes no options.');
  });
});

describe('blur at the edge of the picture', () => {
  /** The picture with itself mirrored on every side, `room` pixels wide. */
  const goingOn = (of: Picture, room: number): Picture => {
    const at = (n: number, many: number): number => { const m = ((n % (2 * many)) + 2 * many) % (2 * many); return m < many ? m : 2 * many - 1 - m; }, width = of.width + 2 * room, height = of.height + 2 * room, data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { const from = (at(y - room, of.height) * of.width + at(x - room, of.width)) * 4; data.set(of.data.subarray(from, from + 4), (y * width + x) * 4); }
    return { width, height, left: 0, top: 0, data };
  };
  it.each([[2, 24], [9, 72], [20, 144]])('goes on past the edge as a mirror shows it, by %s pixels', (by, room) => {
    const width = 61, height = 47, photo = gray(Array.from({ length: width * height }, (_, p) => (p % width) * 3 + ((p * 7919) % 5) * 10), width), made = reds(blur(photo, by)), large = reds(blur(goingOn(photo, room), by));
    let most = 0;
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) most = Math.max(most, Math.abs(made[y * width + x]! - large[(y + room) * (width + 2 * room) + x + room]!));
    expect(most).toBeLessThanOrEqual(1);
  });
});

describe('sharpen', () => {
  const SLOPE = [0, 0, 0, 54, 108, 162, 216, 216, 216];
  // With radius 1 the soft copy of 54 is 57.5 and that of 162 is 158.5: 0.4 moves each 2.8 steps away from it.
  it('makes a slope steeper and lets no pixel pass its lightest and darkest neighbor', () => {
    expect(reds(sharpen(gray(SLOPE), 0.4, { radius: 1 }))).toEqual([0, 0, 0, 51, 108, 165, 216, 216, 216]);
    expect(reds(sharpen(gray([100, 100, 100, 200, 200, 200]), 0.5))).toEqual([100, 100, 100, 200, 200, 200]);
    expect(reds(sharpen(gray(SLOPE), { by: 0.4, radius: 1 }))).toEqual([0, 0, 0, 51, 108, 165, 216, 216, 216]);
  });
  // At 2 it is an unsharp mask of four times the difference: 216 + 4 × 19.5 burns out, 216 + 4 × 3.5 is 230.
  it('runs over an edge from 0.5 on, as an unsharp mask does', () => {
    expect(reds(sharpen(gray(SLOPE), 2, { radius: 1 }))).toEqual([0, 0, 0, 40, 108, 176, 255, 230, 217]);
  });
  it('gives a thing no lighter rim where clear ground lies beside it, and changes nothing at 0', () => {
    const thing = picture([[100, 100, 100, 255], [100, 100, 100, 255], [0, 0, 0, 0]], 3);
    expect(sharpen(thing).data).toEqual(thing.data);
    expect(sharpen(gray(SLOPE), 0).data).toEqual(gray(SLOPE).data);
  });
  it('refuses an option it does not know', () => {
    expect(() => sharpen(SOME, 0.5, { amount: 2 } as never)).toThrow('sharpen(picture, 0.5, {radius: 1.5}) knows no amount: it takes {radius}.');
    expect(() => sharpen(SOME, 4)).toThrow('sharpen(picture, by) goes from 0 to 3, not 4. 0.5 is clearly crisp without halos, 1 is strong.');
  });
});

describe('adjust and its sliders', () => {
  it('gives the very picture that the step `light` of a line gives for the same number', async () => {
    const photo = picture(Array.from({ length: 48 * 36 }, (_, p) => [(p * 7) % 256, (p * 13 + 80) % 256, 255 - (p * 5) % 256, 255]), 48);
    expect((await stepOf(photo, 'photo.light(0.3)')).data).toEqual(adjust(photo, { light: 0.3 }).data);
    expect((await stepOf(photo, 'photo.light(-0.6)')).data).toEqual(brightness(photo, -0.6).data);
    expect((await stepOf(photo, 'photo.light({warmer: 0.4})')).data).toEqual(adjust(photo, { warmth: 0.4 }).data);
  });
  it('has the light and the warmth of the kit, which the step `light` of a line calls', () => {
    expect(adjust(SOME, { light: 0.3 }).data).toEqual(fixLight(SOME, { by: 0.3 }).data);
    expect(adjust(SOME, { light: -0.5 }).data).toEqual(fixLight(SOME, { by: -0.5 }).data);
    expect(adjust(SOME, { warmth: 0.4 }).data).toEqual(fixLight(SOME, { warmer: 0.4 }).data);
    expect(brightness(SOME, 0.3).data).toEqual(adjust(SOME, { light: 0.3 }).data);
    expect(warmth(SOME, -0.2).data).toEqual(adjust(SOME, { warmth: -0.2 }).data);
    expect(pixel(warmth(SOME, 0.8), 2)).toEqual([255, 255, 255, 255]);
  });
  // The middle is 3 times as steep at 1: a fifth of the way up becomes 0.2 / (3 - 0.4 × 2) = 0.0909, and at -1 it becomes 0.2 / (1/3 + 0.4 × 2/3) = 1/3.
  it('pulls tones apart around the middle and leaves black and white where they are', () => {
    expect(reds(contrast(gray([0, 51, 204, 255]), 1))).toEqual([0, 23, 232, 255]);
    expect(reds(contrast(gray([0, 51, 204, 255]), -1))).toEqual([0, 85, 170, 255]);
    expect(contrast(SOME, 0.3).data).toEqual(adjust(SOME, { contrast: 0.3 }).data);
  });
  // [100, 150, 200] is 142.98 light and half as strong as it could be: at 1 it gets 1.5 times as far from its gray.
  it('makes colors stronger around their own light, less so the strong ones and skin, and never past the end of a channel', () => {
    expect(pixel(saturation(picture([[100, 150, 200, 255]], 1), 1))).toEqual([79, 154, 229, 255]);
    expect(pixel(saturation(SOME, 1), 4)).toEqual([238, 169, 124, 255]);
    expect(pixel(saturation(picture([[250, 100, 100, 255]], 1), 1))).toEqual([255, 99, 99, 255]);
    expect([pixel(saturation(SOME, 1), 2), pixel(saturation(SOME, 1), 3)]).toEqual([[255, 255, 255, 255], [128, 128, 128, 255]]);
    expect(saturation(SOME, -1).data).toEqual(grayscale(SOME).data);
  });
  // A fifth of the way up is 0.8 away from white: 2 to the power of 0.8⁴ = 0.4096 is 1.328.
  it('opens or deepens the dark tones, and lifts or brings back the light ones, with black and white held', () => {
    expect(reds(adjust(gray([0, 51, 255]), { shadows: 1 }))).toEqual([0, 68, 255]);
    expect(reds(adjust(gray([0, 51, 255]), { shadows: -1 }))).toEqual([0, 38, 255]);
    expect(reds(adjust(gray([0, 204, 255]), { highlights: 1 }))).toEqual([0, 217, 255]);
    expect(reds(adjust(gray([0, 204, 255]), { highlights: -1 }))).toEqual([0, 187, 255]);
    expect(pixel(adjust(picture([[0, 0, 255, 255]], 1), { shadows: 1 }))).toEqual([0, 0, 255, 255]);
  });
  it('works several off in the order of the sliders, whatever order they are written in', () => {
    expect(adjust(SOME, { saturation: -1, contrast: 1 }).data).toEqual(saturation(contrast(SOME, 1), -1).data);
    expect(adjust(SOME, { highlights: -0.5, light: 0.2 }).data).toEqual(adjust(adjust(SOME, { light: 0.2 }), { highlights: -0.5 }).data);
  });
  it('changes nothing at 0 and without a slider, and still gives a new picture', () => {
    for (const made of [adjust(SOME, {}), adjust(SOME, { light: 0, contrast: 0, saturation: 0, warmth: 0, shadows: 0, highlights: 0 }), contrast(SOME, 0)]) { expect(made.data).toEqual(SOME.data); expect(made.data).not.toBe(SOME.data); }
  });
  it('takes the other words that a slider has', () => {
    expect(adjust(SOME, { brightness: 0.3, vibrance: 0.5, temperature: 0.2 } as never).data).toEqual(adjust(SOME, { light: 0.3, saturation: 0.5, warmth: 0.2 }).data);
  });
  it('refuses a slider that there is none of, one out of its range, and one given twice', () => {
    expect(() => adjust(SOME, { sharpness: 1 } as never)).toThrow('adjust(picture, {light: 0.2, contrast: 0.1}) knows no sharpness: it takes {light, contrast, saturation, warmth, shadows, highlights}.');
    expect(() => adjust(SOME, { light: 2 })).toThrow('light goes from -1 to 1, not 2. It is a slider from -1 to 1, and 0 changes nothing: 0.3 is a little lighter');
    expect(() => saturation(SOME, 1.5)).toThrow('saturation(picture, by) goes from -1 to 1, not 1.5.');
    expect(() => adjust(SOME, { light: 0.1, exposure: 0.2 } as never)).toThrow('exposure is the slider light, which is given twice. Leave one out.');
  });
});

describe('levels, autoLevels and curves', () => {
  it('sets the black and the white point and the middle, in shares or in bytes', () => {
    expect(reds(levels(gray([0, 51, 102, 204, 255]), { black: 0.2, white: 0.8 }))).toEqual([0, 0, 85, 255, 255]);
    expect(reds(levels(gray([0, 51, 102, 204, 255]), { black: 51, white: 204 }))).toEqual([0, 0, 85, 255, 255]);
    expect(levels(gray([0, 1, 128, 255]), { black: 1, white: 255 }).data).toEqual(levels(gray([0, 1, 128, 255]), { black: 1 / 255, white: 1 }).data);
    expect(reds(levels(gray([64]), { gamma: 2 }))).toEqual([128]);
    expect(levels(SOME).data).toEqual(SOME.data);
  });
  // Of 200 pixels a share of 0.005 is one: the one black and the one white pixel are let go, and 50 and 200 become the ends.
  it('pulls a picture out to its full range and lets the darkest and lightest share go', () => {
    expect(reds(autoLevels(gray([50, 100, 150, 200]), { clip: 0 }))).toEqual([0, 85, 170, 255]);
    const made = reds(autoLevels(gray([0, ...Array.from({ length: 99 }, () => 50), ...Array.from({ length: 99 }, () => 200), 255])));
    expect([made[0], made[1], made[100], made[199]]).toEqual([0, 0, 255, 255]);
  });
  it('leads the tones along a smooth line through points, from [0, 0] to [1, 1] where no end is given', () => {
    expect(reds(curves(gray([0, 51, 255]), [[0.2, 0.4]]))).toEqual([0, 102, 255]);
    expect(reds(curves(gray([0, 51, 255]), [[51, 102]]))).toEqual([0, 102, 255]);
    expect(reds(curves(gray([0, 51, 128, 255]), [[1, 0], [0, 1]]))).toEqual([255, 204, 127, 0]);
  });
  it('refuses a white below the black, a picture of one lightness and two points at one place', () => {
    expect(() => levels(SOME, { black: 0.8, white: 0.2 })).toThrow('white must lie above black, and here black is 0.8 and white 0.2. Give both as shares from 0 to 1, or both as bytes.');
    expect(() => levels(SOME, { middle: 1 } as never)).toThrow('knows no middle: it takes {black, white, gamma}.');
    expect(() => autoLevels(gray([9, 9]))).toThrow('this picture is of one lightness, 9 of 255, so nothing can be pulled apart. levels(picture, {black, white}) sets both ends by hand.');
    expect(() => curves(SOME, [[0.5, 0.1], [0.5, 0.9]])).toThrow('two points stand at the same `in`, so the line would have to jump. Give each `in` once.');
    expect(() => curves(SOME, [0.5, 0.6] as never)).toThrow('needs a list of points [in, out], each a share from 0 to 1.');
  });
});

describe('grayscale and luminance', () => {
  // 0.2126 × 200 + 0.7152 × 100 + 0.0722 × 50 = 117.65
  it('gives each pixel the gray that is as light as its color, as the kit weighs it, and keeps what is clear', () => {
    const made = grayscale(picture([[200, 100, 50, 128], [9, 9, 9, 0]], 2));
    expect([pixel(made, 0), pixel(made, 1)]).toEqual([[118, 118, 118, 128], [0, 0, 0, 0]]);
  });
  it('gives the lightness as a mask of the picture, clear counting as dark', () => {
    const mask = luminance(picture([[200, 100, 50, 255], [255, 255, 255, 255], [0, 0, 0, 255], [255, 255, 255, 0]], 2));
    expect(mask).toBeInstanceOf(Mask);
    expect([mask.width, mask.height, ...mask.data]).toEqual([2, 2, 118, 255, 0, 0]);
  });
  it('takes a grid of numbers that code of a program made, where a picture goes', () => {
    expect([...grayscale({ width: 1, height: 1, data: [200, 100, 50, 255] } as never).data]).toEqual([118, 118, 118, 255]);
    expect([...luminance({ width: 1, height: 1, data: [200, 100, 50, 255] } as never).data]).toEqual([118]);
  });
  it('refuses a number that it has no use for, and a mask in place of a picture', () => {
    expect(() => (grayscale as (...all: unknown[]) => unknown)(SOME, 0.5)).toThrow('grayscale(picture) takes no options, not 0.5.');
    expect(() => luminance(maskOf(SOME) as never)).toThrow('This is no picture, but a mask');
  });
});

describe('denoise', () => {
  it('takes no color from what is clear, whatever lies hidden there', () => {
    const over = (hidden: number): Picture => picture(Array.from({ length: 64 }, (_, p) => (p % 8 < 4 ? [100 + p % 3, 100, 100, 255] : [hidden, hidden, hidden, 0])), 8), seen = (made: Picture): number[] => [...made.data].filter((_, at) => at % 32 < 16);
    expect(seen(denoise(over(125), 1))).toEqual(seen(denoise(over(0), 1)));
    expect(Math.max(...seen(denoise(over(125), 1)).filter((value) => value < 255))).toBeLessThanOrEqual(102);
  });
  // The squares that hold the speck differ by 3.84 for each color, a seventh of what counts as grain at 0.2: the speck keeps a seventh of what it stood out by.
  it('takes a speck down to its surroundings and leaves an even picture and a hard edge as they are', () => {
    const calm = Array.from({ length: 81 }, () => 100), speck = calm.map((value, p) => (p === 40 ? 110 : value)), edge = Array.from({ length: 144 }, (_, p) => (p % 12 < 6 ? 50 : 200));
    expect(reds(denoise(gray(calm, 9), 1))).toEqual(calm);
    expect(reds(denoise(gray(speck, 9), 0.2))).toEqual(calm.map((value, p) => (p === 40 ? 102 : value)));
    expect(reds(denoise(gray(edge, 12), 0.2))).toEqual(edge);
    expect(reds(denoise(gray(speck, 9), 0))).toEqual(speck);
  });
  it('refuses more than 1', () => {
    expect(() => denoise(SOME, 2)).toThrow('denoise(picture, by) goes from 0 to 1, not 2. 0.2 is gentle, 0.5 usual, 1 leaves smooth planes.');
  });
});

describe('medianBlur', () => {
  // Past an edge the edge itself counts: the corner of 10 sees 10 four times, 20 and 40 twice and 50 once, and the fifth of these nine is 20.
  it('gives each pixel the middle one of its neighbors', () => {
    expect(reds(medianBlur(gray([100, 100, 100, 100, 255, 100, 100, 100, 100], 3), 1))).toEqual(Array.from({ length: 9 }, () => 100));
    expect(reds(medianBlur(gray([10, 20, 30, 40, 50, 60, 70, 80, 90], 3), 1))).toEqual([20, 30, 30, 40, 50, 60, 70, 70, 80]);
    expect(reds(medianBlur(gray([0, 0, 255, 0, 0]), 1))).toEqual([0, 0, 0, 0, 0]);
  });
  // The box may not reach the app's filters, which load WebAssembly: its own median is held against theirs here.
  it('gives the same picture as the median filter of the app, also where parts are clear', () => {
    let seed = 7;
    const data = Uint8ClampedArray.from({ length: 23 * 17 * 4 }, (_, at) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; const value = (seed >>> 16) & 255; return at % 4 === 3 ? (value < 70 ? 0 : 255) : value; }), given = { width: 23, height: 17, left: 0, top: 0, data };
    setFiltersWasmEnabled(false);
    onTestFinished(() => { setFiltersWasmEnabled(true); });
    for (const radius of [1, 2, 5]) expect(medianBlur(given, radius).data).toEqual(medianFilter({ width: 23, height: 17, data }, { radius }).data);
  });
  it('refuses less than one pixel', () => {
    expect(() => medianBlur(SOME, 0)).toThrow('medianBlur(picture, by) goes from 1 to 50, not 0. It counts pixels to each side');
  });
});

describe('grain', () => {
  const FLAT = gray(Array.from({ length: 64 * 64 }, () => 128), 64);
  const spreadOf = (all: readonly number[]): number => { const mean = all.reduce((sum, one) => sum + one, 0) / all.length; return Math.sqrt(all.reduce((sum, one) => sum + (one - mean) ** 2, 0) / all.length); };
  const stepOf = (all: readonly number[]): number => all.reduce((sum, one, p) => sum + (p % 64 ? Math.abs(one - all[p - 1]!) : 0), 0) / all.length;
  it('leaves black, white and what is clear clean, and changes nothing at 0', () => {
    const given = picture([[0, 0, 0, 255], [255, 255, 255, 255], [128, 128, 128, 0]], 3);
    expect(grain(given, 1).data).toEqual(given.data);
    expect(grain(FLAT, 0).data).toEqual(FLAT.data);
  });
  // At 0.3 a middle tone moves by at most 0.3 × 80 = 24 steps, as two throws of a die do: about 9.8 steps on the whole.
  it('gives the same grain for the same seed, another for another, and as much as its number says', () => {
    const made = reds(grain(FLAT, 0.3));
    expect(reds(grain(FLAT, 0.3, { seed: 1 }))).toEqual(made);
    expect(reds(grain(FLAT, { by: 0.3, seed: 2 }))).not.toEqual(made);
    expect(Math.min(...made)).toBeGreaterThanOrEqual(128 - 24);
    expect(Math.max(...made)).toBeLessThanOrEqual(128 + 24);
    expect(spreadOf(made)).toBeGreaterThan(9);
    expect(spreadOf(made)).toBeLessThan(11);
    expect(Math.abs(made.reduce((sum, one) => sum + one, 0) / made.length - 128)).toBeLessThan(0.5);
  });
  it('makes larger grains by `size` and grains of many colors by `color`', () => {
    const fine = reds(grain(FLAT, 0.3)), coarse = reds(grain(FLAT, 0.3, { size: 4 })), tinted = grain(FLAT, 0.3, { color: true }).data, plain = grain(FLAT, 0.3).data;
    expect(stepOf(coarse)).toBeLessThan(stepOf(fine) / 2);
    expect(spreadOf(coarse)).toBeGreaterThan(9);
    expect(plain.every((value, at) => at % 4 === 3 || value === plain[at - at % 4])).toBe(true);
    expect(tinted.some((value, at) => at % 4 === 1 && value !== tinted[at - 1])).toBe(true);
  });
  it('refuses a seed that is no whole number and an option it does not know', () => {
    expect(() => grain(SOME, 0.2, { seed: 1.5 })).toThrow('seed is a whole number, not 1.5. The same seed gives the same grain.');
    expect(() => grain(SOME, 0.2, { amount: 3 } as never)).toThrow('knows no amount: it takes {size, seed, color}.');
  });
});

describe('the names of the filters', () => {
  it('lead every second name to a first one, and no second name is a first one', () => {
    for (const [also, first] of Object.entries(FILTERS_ALSO)) { expect(FILTERS[first]).toBeTypeOf('function'); expect(also in FILTERS).toBe(false); }
  });
});
