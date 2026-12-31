import { describe, expect, it } from 'vitest';

import { Mask } from '@/lib/automation/programBox/kit/maskOf';
import type { Picture } from '@/lib/automation/programBox/kit/pictures';

import { PATTERNS, PATTERNS_ALSO } from './pixelPatterns';

type Pixel = readonly [number, number, number, number];
const RED: Pixel = [255, 0, 0, 255], BLUE: Pixel = [0, 0, 255, 255], WHITE: Pixel = [255, 255, 255, 255], BLACK: Pixel = [0, 0, 0, 255], gray = (light: number): Pixel => [light, light, light, 255];
const pic = (width: number, height: number, pixels: readonly Pixel[], left = 0, top = 0): Picture => ({ width, height, left, top, data: new Uint8ClampedArray(pixels.flat()) });
const pixelsOf = ({ data }: Picture): number[][] => Array.from({ length: data.length / 4 }, (_, p) => [...data.subarray(p * 4, p * 4 + 4)]);

describe('bands, dots and squares', () => {
  it('lays bands level, upright and slanted, the first color at the upper left', () => {
    expect(pixelsOf(PATTERNS.stripes(2, 4, ['#ff0000', '#0000ff'], { size: 2 }))).toEqual([RED, RED, RED, RED, BLUE, BLUE, BLUE, BLUE]);
    expect(pixelsOf(PATTERNS.stripes(4, 2, ['#f00', [0, 0, 255]], { size: 2, angle: 90 }))).toEqual([RED, RED, BLUE, BLUE, RED, RED, BLUE, BLUE]);
    expect(pixelsOf(PATTERNS.stripes(3, 1, ['#f00', '#00f', 'transparent'], { size: 1, angle: 90 }))).toEqual([RED, BLUE, [0, 0, 0, 0]]);
    expect(pixelsOf(PATTERNS.stripes(1, 2, { colors: ['#f00', '#00f'], size: 1 }))).toEqual([RED, BLUE]);
    // Turned by 45 degrees a band of two pixels runs down to the right, and a pixel that the border halves is half of both.
    const slanted = pixelsOf(PATTERNS.stripes(4, 4, ['#ff0000', '#0000ff'], { size: 2, angle: 45 }));
    expect([slanted[4], slanted[9], slanted[2], slanted[7], slanted[0], slanted[5]]).toEqual([RED, RED, BLUE, BLUE, [128, 0, 127, 255], [128, 0, 127, 255]]);
  });
  it('refuses a list with one color, and a band without a width', () => {
    expect(() => PATTERNS.stripes(4, 4, ['#ff0000'])).toThrow("stripes(width, height, colors) needs a list of 2 to 64 colors, like ['#1d3557', '#f1faee'], not ['#ff0000'].");
    expect(() => PATTERNS.stripes(4, 4, ['#ff0000', '#00f'], { size: 0 })).toThrow('stripes(width, height, colors, {size}) goes from 1 to 30000, not 0. It is how wide one band is, in pixels.');
    expect(() => PATTERNS.stripes(4, 4, ['#ff0000', '#00f'], { width: 3 } as never)).toThrow('stripes(width, height, colors, {size, angle}) knows no width: take one of these or leave it out.');
    expect(() => PATTERNS.stripes(4, 4, ['#ff0000', 'blue'])).toThrow("'blue' is not a color here: write each of colors as '#rrggbb', '#rgb', [r, g, b] or [r, g, b, a] in bytes, or 'transparent'.");
  });
  it('draws a round dot by how much of each pixel it covers, and sets every second row off by half a step', () => {
    const one = pixelsOf(PATTERNS.dots(6, 6, { color: '#ff0000', ground: '#ffffff', size: 4, gap: 2, offset: false })), rim = [255, 21, 21, 255], corner = [255, 158, 158, 255];
    expect(one.slice(6, 12)).toEqual([WHITE, corner, rim, rim, corner, WHITE]);
    expect(one.slice(12, 18)).toEqual([WHITE, rim, RED, RED, rim, WHITE]);
    expect(one.slice(0, 6)).toEqual([WHITE, WHITE, WHITE, WHITE, WHITE, WHITE]);
    const field = PATTERNS.dots(24, 24, { color: '#000000', ground: 'transparent', size: 4, gap: 4 }), at = (x: number, y: number): number => field.data[(y * 24 + x) * 4 + 3]!;
    // Rows lie 8 × √3 / 2 apart: the first has its dots at 4, 12 and 20, the second, near 10.9 down, at 0, 8, 16 and 24.
    expect([at(4, 4), at(12, 4), at(8, 4), at(8, 10), at(16, 11), at(12, 11)]).toEqual([255, 255, 0, 255, 255, 0]);
    expect(() => PATTERNS.dots(6, 6, { offset: 'yes' as never })).toThrow("dots(width, height, {offset}) is true, with every second row set off by half a step, or false, not 'yes'.");
  });
  it('lays a board of squares whose colors take turns', () => {
    expect(pixelsOf(PATTERNS.checker(3, 2, ['#000000', '#ffffff'], 1))).toEqual([BLACK, WHITE, BLACK, WHITE, BLACK, WHITE]);
    expect(pixelsOf(PATTERNS.checker(4, 4, ['#f00', '#00f'], { size: 2 })).map(([red]) => red)).toEqual([255, 255, 0, 0, 255, 255, 0, 0, 0, 0, 255, 255, 0, 0, 255, 255]);
    expect(pixelsOf(PATTERNS.checker(8, 8)).slice(0, 2)).toEqual([WHITE, [204, 204, 204, 255]]);
    expect(pixelsOf(PATTERNS.checker(2, 1, { colors: ['#f00', '#00f'], size: 1 }))).toEqual([RED, BLUE]);
    expect(pixelsOf(PATTERNS.checker(2, 1, { size: 1 }))).toEqual([WHITE, [204, 204, 204, 255]]);
    expect(() => PATTERNS.checker(4, 4, ['#f00', '#00f'], 0)).toThrow('checker(width, height, colors, size) goes from 1 to 30000, not 0. It is how wide one square is, in pixels.');
  });
});

describe('paper and clouds', () => {
  it('gives a flat sheet without grain, and with grain the same sheet for the same seed, near its color everywhere', () => {
    expect(pixelsOf(PATTERNS.paper(2, 1, { grain: 0 }))).toEqual([[244, 236, 216, 255], [244, 236, 216, 255]]);
    const sheet = PATTERNS.paper(64, 48, { color: '#808080', grain: 1, seed: 3 }), lights = pixelsOf(sheet).map(([light]) => light!);
    expect(PATTERNS.paper(64, 48, { color: '#808080', grain: 1, seed: 3 }).data).toEqual(sheet.data);
    expect(PATTERNS.paper(64, 48, { color: '#808080', grain: 1, seed: 4 }).data).not.toEqual(sheet.data);
    expect(Math.min(...lights)).toBeGreaterThan(128 - 45);
    expect(Math.max(...lights)).toBeLessThan(128 + 45);
    expect(new Set(lights).size).toBeGreaterThan(8);
    expect(pixelsOf(sheet).every(([r, g, b, cover]) => r === g && g === b && cover === 255)).toBe(true);
    expect(() => PATTERNS.paper(4, 4, { grain: 2 })).toThrow('paper(width, height, {grain}) goes from 0 to 1, not 2. 0 is a flat sheet, 0.3 a fine paper, 1 a rough one.');
  });
  it('gives clouds as a mask that a larger field goes on with, soft from pixel to pixel', () => {
    const small = PATTERNS.noiseField(16, 12, { size: 8, seed: 2 }), large = PATTERNS.noiseField(40, 30, { size: 8, seed: 2 }), wide = PATTERNS.noiseField(96, 64, { size: 48 });
    expect(small).toBeInstanceOf(Mask);
    expect(small).toMatchObject({ width: 16, height: 12 });
    for (let y = 0; y < 12; y += 1) expect([...small.data.subarray(y * 16, y * 16 + 16)]).toEqual([...large.data.subarray(y * 40, y * 40 + 16)]);
    expect(PATTERNS.noiseField(16, 12, { size: 8, seed: 3 }).data).not.toEqual(small.data);
    let step = 0;
    for (let p = 1; p < wide.data.length; p += 1) if (p % 96) step = Math.max(step, Math.abs(wide.data[p]! - wide.data[p - 1]!));
    expect(step).toBeLessThan(40);
    expect(Math.max(...wide.data) - Math.min(...wide.data)).toBeGreaterThan(120);
    expect(() => PATTERNS.noiseField(8, 8, { size: 1 })).toThrow('noiseField(width, height, {size}) goes from 2 to 30000, not 1. It is how wide the largest clouds are, in pixels.');
  });
});

describe('a picture as a tile', () => {
  it('fades what lies past the right edge into the left one, so that the picture goes on in itself', () => {
    const made = PATTERNS.seamless(pic(4, 1, [gray(0), gray(100), gray(200), gray(40)], 6, 7), { overlap: 0.5 });
    expect(made).toMatchObject({ width: 2, height: 1, left: 6, top: 7 });
    expect(pixelsOf(made)).toEqual([gray(150), gray(85)]);
    expect(pixelsOf(PATTERNS.seamless(pic(1, 4, [gray(0), gray(100), gray(200), gray(40)]), { overlap: 0.5 }))).toEqual([gray(150), gray(85)]);
    expect(pixelsOf(PATTERNS.seamless(pic(2, 1, [RED, BLUE]), { overlap: 0 }))).toEqual([RED, BLUE]);
    // A ramp from 0 to 228 jumps by 228 where it repeats; made seamless, its last pixel and its first lie 6 apart.
    const ramp = pixelsOf(PATTERNS.seamless(pic(20, 1, Array.from({ length: 20 }, (_, x) => gray(x * 12))), { overlap: 0.25 })).map(([light]) => light);
    expect(ramp).toEqual([162, 138, 114, 90, 66, 60, 72, 84, 96, 108, 120, 132, 144, 156, 168]);
    expect(() => PATTERNS.seamless(pic(2, 1, [RED, BLUE]), { overlap: 0.8 })).toThrow('seamless(picture, {overlap}) goes from 0 to 0.5, not 0.8. It is the share of the width and of the height that is faded over.');
  });
  it('hangs a tile side by side and row under row, every second column lower when asked, larger, or turned', () => {
    expect(pixelsOf(PATTERNS.repeat(pic(2, 1, [RED, BLUE]), 5, 2))).toEqual([RED, BLUE, RED, BLUE, RED, RED, BLUE, RED, BLUE, RED]);
    expect(pixelsOf(PATTERNS.repeat(pic(1, 2, [RED, BLUE]), 3, 4, { drop: 0.5 }))).toEqual([RED, BLUE, RED, BLUE, RED, BLUE, RED, BLUE, RED, BLUE, RED, BLUE]);
    expect(pixelsOf(PATTERNS.repeat(pic(2, 1, [RED, BLUE]), 2, 4, { turn: 90 }))).toEqual([RED, RED, BLUE, BLUE, RED, RED, BLUE, BLUE]);
    expect(pixelsOf(PATTERNS.repeat(pic(1, 2, [RED, BLUE]), 4, 2, { turn: 90, drop: 0.5 }))).toEqual([BLUE, RED, BLUE, RED, RED, BLUE, RED, BLUE]);
    expect(pixelsOf(PATTERNS.repeat(pic(1, 1, [RED]), 2, 2, { scale: 2 }))).toEqual([RED, RED, RED, RED]);
    expect(pixelsOf(PATTERNS.repeat(pic(2, 1, [RED, BLUE]), { width: 3, height: 1 }))).toEqual([RED, BLUE, RED]);
    expect(pixelsOf(PATTERNS.repeat({ width: 1, height: 2, data: [1, 0, 0, 1, 0, 0, 1, 1] } as never, 1, 3))).toEqual([RED, BLUE, RED]);
    expect(() => PATTERNS.repeat(pic(2, 1, [RED, BLUE]), 4, 4, { scale: 20_000 } as never)).toThrow('repeat(picture, width, height, {scale}) goes from 0.01 to 100, not 20000. 1 is the tile as it is, 0.5 half as large.');
    expect(() => PATTERNS.repeat(pic(1, 1, [RED]), 2, 2, { drop: 2 })).toThrow('repeat(picture, width, height, {drop}) goes from 0 to 1, not 2. 0.5 hangs every second column half a tile lower.');
    const nothing = { width: 0, height: 0, left: 0, top: 0, data: new Uint8ClampedArray(0) };
    for (const make of [() => PATTERNS.repeat(nothing, 4, 4), () => PATTERNS.seamless(nothing)]) expect(make).toThrow('this picture is empty, 0 pixels');
  });
});

describe('every pattern', () => {
  it('leaves the tile it was given as it was, and has no second name that is a first name too', () => {
    const tile = pic(2, 2, [RED, BLUE, WHITE, BLACK]), before = tile.data.slice();
    PATTERNS.seamless(tile); PATTERNS.repeat(tile, 5, 5, { turn: 20, scale: 1.5 });
    expect(tile.data).toEqual(before);
    expect(Object.keys(PATTERNS_ALSO).filter((name) => name in PATTERNS)).toEqual([]);
  });
});
