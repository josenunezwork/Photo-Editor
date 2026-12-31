import { describe, expect, it } from 'vitest';

import { Mask, maskOf } from '@/lib/automation/programBox/kit/maskOf';
import type { Picture } from '@/lib/automation/programBox/kit/pictures';

import { EFFECTS, EFFECTS_ALSO } from './pixelEffects';

const { dropShadow, glow, gradientMap, halftone, outline, pixelate, posterize, vignette } = EFFECTS;

const picture = (pixels: readonly (readonly number[])[], width: number): Picture => ({ width, height: pixels.length / width, left: 0, top: 0, data: Uint8ClampedArray.from(pixels.flat()) });
const gray = (values: readonly number[], width = values.length): Picture => picture(values.map((value) => [value, value, value, 255]), width);
const even = (width: number, height: number, value: number): Picture => gray(Array.from({ length: width * height }, () => value), width);
/** One channel as rows of numbers, red when none is named. */
const rows = ({ data, height, width }: Picture, channel = 0): number[][] => Array.from({ length: height }, (_, y) => Array.from({ length: width }, (_, x) => data[(y * width + x) * 4 + channel]!));
const pixel = ({ data, width }: Picture, x: number, y: number): number[] => [...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)];
/** One solid red pixel that lies at [10, 20] of a canvas. */
const DOT: Picture = { width: 1, height: 1, left: 10, top: 20, data: Uint8ClampedArray.from([255, 0, 0, 255]) };

describe('halftone', () => {
  it('makes black all ink and white all paper', () => {
    expect(new Set(halftone(even(12, 12, 0), { cell: 4, angle: 30 }).data)).toEqual(new Set([17, 255]));
    expect(rows(halftone(even(12, 12, 255), { cell: 4, angle: 30, paper: '#f4ecd8' }), 2)).toEqual(rows(even(12, 12, 216)));
  });
  // A gray of 205 is 50 of 255 dark: the one dot of a cell of 4 has the radius 4 × √(50 / 255 / π) = 0.9993, and the middles of the four pixels around
  // it lie 0.7071 away, so 0.792 of each is ink.
  it('draws dots that are as large as the picture is dark there', () => {
    expect(rows(halftone(even(4, 4, 205), { cell: 4, angle: 0, ink: '#000000', paper: '#ffffff' }))).toEqual([[255, 255, 255, 255], [255, 53, 53, 255], [255, 53, 53, 255], [255, 255, 255, 255]]);
  });
  it('has 120 dots across a picture by itself, however large it is', () => {
    for (const [width, cell] of [[1200, 10], [600, 5]] as const) expect(halftone(even(width, 40, 120)).data).toEqual(halftone(even(width, 40, 120), { cell }).data);
  });
  it('leaves the ground clear between the dots when the paper is', () => {
    const made = halftone(even(4, 4, 205), { cell: 4, angle: 0, ink: '#000000', paper: 'transparent' });
    expect(rows(made, 3)).toEqual([[0, 0, 0, 0], [0, 202, 202, 0], [0, 202, 202, 0], [0, 0, 0, 0]]);
    expect(pixel(made, 1, 1).slice(0, 3)).toEqual([0, 0, 0]);
  });
  it('is all ink to the rim of a black thing that was cut out', () => {
    const made = halftone(picture(Array.from({ length: 144 }, (_, p) => [0, 0, 0, p % 12 < 6 ? 255 : 0]), 12), { cell: 4, angle: 30, ink: '#000000', paper: '#ffffff' });
    expect(rows(made).map((row) => row.slice(0, 6))).toEqual(Array.from({ length: 12 }, () => [0, 0, 0, 0, 0, 0]));
  });
  it('refuses a cell too small for a dot and an option it does not know', () => {
    expect(() => halftone(DOT, { cell: 1 })).toThrow('cell goes from 2 to 2000, not 1. It is the way from dot to dot in pixels');
    expect(() => halftone(DOT, { dots: 3 } as never)).toThrow('halftone(picture, {cell: 12, angle: 45}) knows no dots: it takes {cell, angle, ink, paper}.');
  });
});

describe('gradientMap', () => {
  // A fifth of the way from black to white lies two fifths of the way from the first of three colors to the second.
  it('lays the tones from dark to light onto the colors from first to last', () => {
    expect([...gradientMap(gray([0, 51, 255]), ['#000000', '#ff0000']).data]).toEqual([0, 0, 0, 255, 51, 0, 0, 255, 255, 0, 0, 255]);
    expect([...gradientMap(gray([51, 204]), ['#000', '#f00', '#fff']).data]).toEqual([102, 0, 0, 255, 255, 153, 153, 255]);
    expect([...gradientMap(gray([51]), ['#ff0000', 'transparent']).data]).toEqual([255, 0, 0, 204]);
  });
  it('refuses one color alone', () => {
    expect(() => gradientMap(DOT, ['#fff'])).toThrow("gradientMap(picture, ['#1b2a49', '#f2e9dc']) needs a list of two colors or more, from the darkest tone to the lightest.");
  });
});

describe('pixelate', () => {
  it('gives each block the mean color of what it covers, also a block that the edge cuts', () => {
    expect(rows(pixelate(gray([10, 20, 100, 100, 30, 40, 200, 200], 4), 2))).toEqual([[25, 25, 150, 150], [25, 25, 150, 150]]);
    expect(rows(pixelate(gray([10, 20, 60]), { size: 2 }))).toEqual([[15, 15, 60]]);
  });
  // A clear pixel has no color to give to the mean, but it covers half as much.
  it('weighs colors by how much they cover', () => {
    expect([...pixelate(picture([[255, 0, 0, 255], [0, 0, 255, 0]], 2), 2).data]).toEqual([255, 0, 0, 128, 255, 0, 0, 128]);
  });
  it('refuses a block of no size', () => {
    expect(() => pixelate(DOT, 0)).toThrow('pixelate(picture, size) goes from 1 to 10000, not 0. It is the side of a block in pixels');
  });
});

describe('posterize', () => {
  it('leaves so many steps for each channel, four when nothing is said', () => {
    expect(rows(posterize(gray([0, 63, 64, 127, 128, 191, 192, 255])))).toEqual([[0, 0, 85, 85, 170, 170, 255, 255]]);
    expect(rows(posterize(gray([0, 127, 128, 255]), 2))).toEqual([[0, 0, 255, 255]]);
    expect(pixel(posterize(picture([[10, 130, 250, 77]], 1), { levels: 2 }), 0, 0)).toEqual([0, 255, 255, 77]);
  });
  it('refuses fewer than two steps', () => {
    expect(() => posterize(DOT, 1)).toThrow('posterize(picture, levels) goes from 2 to 256, not 1. It is the number of steps for each channel');
  });
});

describe('vignette', () => {
  // The middle of a corner pixel of 3 by 3 lies two thirds of the way to the corner, where the smooth step from 0 to 1 is at 0.741; that of an
  // edge pixel lies 0.471 of the way, where it is at 0.457.
  it('darkens toward the corners by as much as its number says, and leaves the middle', () => {
    expect(rows(vignette(even(3, 3, 200), 1, { size: 1 }))).toEqual([[52, 109, 52], [109, 200, 109], [52, 109, 52]]);
    expect(rows(vignette(even(5, 5, 200), 0.5))).toEqual([[135, 183, 195, 183, 135], [183, 200, 200, 200, 183], [195, 200, 200, 200, 195], [183, 200, 200, 200, 183], [135, 183, 195, 183, 135]]);
    expect(vignette(even(3, 3, 200), 0).data).toEqual(even(3, 3, 200).data);
  });
  it('goes toward another color, or runs out into clear', () => {
    expect(pixel(vignette(even(3, 3, 0), { by: 1, size: 1, color: '#ffffff' }), 0, 0)).toEqual([189, 189, 189, 255]);
    const clear = vignette(even(3, 3, 200), 1, { size: 1, color: 'transparent' });
    expect(rows(clear, 3)).toEqual([[66, 138, 66], [138, 255, 138], [66, 138, 66]]);
    expect(rows(clear, 0)).toEqual(rows(even(3, 3, 200)));
  });
  it('refuses more than 1 and an option it does not know', () => {
    expect(() => vignette(DOT, 2)).toThrow('vignette(picture, by) goes from 0 to 1, not 2. 0.4 is clearly seen');
    expect(() => vignette(DOT, 0.4, { radius: 1 } as never)).toThrow('knows no radius: it takes {color, size}.');
  });
});

describe('outline', () => {
  it('gives a picture of the thing grown by the width, as the kit grows a mask, with room for it and its place moved with it', () => {
    const made = outline(DOT, { width: 2 }), room = { width: 7, height: 7, left: 0, top: 0, data: new Uint8ClampedArray(7 * 7 * 4) };
    expect([made.width, made.height, made.left, made.top]).toEqual([7, 7, 7, 17]);
    expect(rows(made, 3).flat()).toEqual([...maskOf(room, [3, 3, 4, 4]).grow(2).data]);
    expect(rows(made, 3)[3]).toEqual([0, 255, 255, 255, 255, 255, 0]);
    expect([pixel(made, 3, 3), pixel(made, 0, 0)]).toEqual([[255, 255, 255, 255], [0, 0, 0, 0]]);
  });
  it('takes a mask too, and paints in the color that is asked for', () => {
    const made = outline(maskOf(even(6, 6, 9), [2, 2, 4, 4]), { width: 1, color: '#00ff00' });
    expect([made.width, made.height, made.left, made.top]).toEqual([10, 10, -2, -2]);
    expect(rows(made, 3).slice(3, 7).map((row) => row.slice(3, 7))).toEqual([[127, 255, 255, 127], [255, 255, 255, 255], [255, 255, 255, 255], [127, 255, 255, 127]]);
    expect(pixel(made, 4, 4)).toEqual([0, 255, 0, 255]);
  });
  it('refuses a mask with nothing in it, and a color that paints nothing', () => {
    expect(() => outline(maskOf(DOT), { width: 3 })).toThrow('nothing is painted here, so there is nothing to lay it around.');
    expect(() => outline(DOT, { color: 'transparent' })).toThrow("The color of outline cannot be 'transparent', for nothing would be painted.");
    expect(() => outline(DOT, { size: 3 } as never)).toThrow('knows no size: it takes {color, width}.');
  });
});

describe('glow', () => {
  // A size of 2 is a blur of 1, the bell [1, 12, 51, 88, 51, 12, 1] of 216 across and down: 255 × 88 × 88 / 216² = 42.3 in the middle.
  it('gives a picture of the thing blurred by half its size, with room for it and its place moved with it', () => {
    const made = glow(DOT, { size: 2 });
    expect([made.width, made.height, made.left, made.top]).toEqual([7, 7, 7, 17]);
    expect(rows(made, 3)).toEqual([[0, 0, 0, 0, 0, 0, 0], [0, 1, 3, 6, 3, 1, 0], [0, 3, 14, 25, 14, 3, 0], [0, 6, 25, 42, 25, 6, 0], [0, 3, 14, 25, 14, 3, 0], [0, 1, 3, 6, 3, 1, 0], [0, 0, 0, 0, 0, 0, 0]]);
    expect(pixel(made, 3, 3)).toEqual([255, 255, 255, 42]);
  });
  // Three times 42.3 is 126.9: the fractions of the soft cover count before it is rounded.
  it('gets denser by `strength`, in the color that is asked for, and takes a mask or a grid of numbers', () => {
    expect(pixel(glow(DOT, { size: 2, strength: 3, color: '#ffcc00' }), 3, 3)).toEqual([255, 204, 0, 127]);
    const ofMask = glow(new Mask(DOT, Uint8Array.from([255])), { size: 2 }), ofGrid = glow({ width: 1, height: 1, data: Uint8Array.from([255]) }, { size: 2 });
    expect([rows(ofMask, 3), ofMask.left, ofMask.top]).toEqual([rows(glow(DOT, { size: 2 }), 3), 7, 17]);
    expect([rows(ofGrid, 3), ofGrid.left, ofGrid.top]).toEqual([rows(glow(DOT, { size: 2 }), 3), -3, -3]);
  });
  it('refuses a size of nothing', () => {
    expect(() => glow(DOT, { size: 0 })).toThrow('size goes from 1 to 1000, not 0. It is how far the light reaches in pixels.');
  });
});

describe('dropShadow', () => {
  it('lays a shadow under the picture, moved right and down, and grows only as far as the shadow needs', () => {
    const made = dropShadow(DOT, { right: 2, down: 1, blur: 0, opacity: 0.5 });
    expect([made.width, made.height, made.left, made.top]).toEqual([3, 2, 10, 20]);
    expect([...made.data]).toEqual([255, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 128]);
    const back = dropShadow(DOT, { right: -2, down: -1, blur: 0, opacity: 1, color: '#0000ff' });
    expect([back.width, back.height, back.left, back.top]).toEqual([3, 2, 8, 19]);
    expect([pixel(back, 0, 0), pixel(back, 2, 1)]).toEqual([[0, 0, 255, 255], [255, 0, 0, 255]]);
  });
  // A blur of 2 is the same bell as in a glow of 2, one pixel lower; it reaches 3 pixels, so the picture grows by 2 above and by 4 below.
  it('softens the shadow by half its blur, and the picture lies over it', () => {
    const made = dropShadow(DOT, { blur: 2, down: 1, opacity: 1 });
    expect([made.width, made.height, made.left, made.top]).toEqual([7, 7, 7, 18]);
    expect(rows(made, 3)).toEqual([[0, 0, 0, 0, 0, 0, 0], [0, 1, 3, 6, 3, 1, 0], [0, 3, 14, 255, 14, 3, 0], [0, 6, 25, 42, 25, 6, 0], [0, 3, 14, 25, 14, 3, 0], [0, 1, 3, 6, 3, 1, 0], [0, 0, 0, 0, 0, 0, 0]]);
    expect([pixel(made, 3, 2), pixel(made, 3, 3)]).toEqual([[255, 0, 0, 255], [0, 0, 0, 42]]);
  });
  // A pixel that covers by 128 of 255 throws half of a shadow of 0.5, and half of that shows through it: 0.502 + 0.251 × 0.498 = 0.627 in all.
  it('shows the shadow through what covers only in part', () => {
    const made = dropShadow({ ...DOT, data: Uint8ClampedArray.from([255, 0, 0, 128]) }, { blur: 0, right: 0, down: 0, opacity: 0.5 });
    expect([...made.data]).toEqual([204, 0, 0, 160]);
  });
  it('refuses a picture with nothing in it, and numbers out of their range', () => {
    expect(() => dropShadow({ ...DOT, data: new Uint8ClampedArray(4) })).toThrow('this picture is clear all over, so nothing throws a shadow.');
    expect(() => dropShadow(DOT, { opacity: 3 })).toThrow('opacity goes from 0 to 1, not 3. 0.35 is a light shadow, 1 as dark as its color.');
    expect(() => dropShadow(DOT, { x: 3 } as never)).toThrow('knows no x: it takes {color, right, down, blur, opacity}.');
  });
});

describe('the names of the effects', () => {
  it('lead every second name to a first one, and no second name is a first one', () => {
    for (const [also, first] of Object.entries(EFFECTS_ALSO)) { expect(EFFECTS[first]).toBeTypeOf('function'); expect(also in EFFECTS).toBe(false); }
  });
});
