import { describe, expect, it } from 'vitest';

import { colorsIn } from '@/lib/automation/programBox/kit/colorsIn';
import { Mask, maskOf } from '@/lib/automation/programBox/kit/maskOf';
import { fill, measure, turn, type Picture } from '@/lib/automation/programBox/kit/pictures';
import { MEASURES, MEASURES_ALSO } from './pixelMeasures';

const { averageColor, borderColor, brightness, colorDistance, difference, dominantColors, hex, medianColor, percentile, same, sharpness, stats, tilt, toHex, toLab } = MEASURES;

/** A picture of pixels [r, g, b] or [r, g, b, a], row after row. */
const picture = (width: number, pixels: readonly (readonly number[])[]): Picture => ({ width, height: pixels.length / width, left: 0, top: 0, data: Uint8ClampedArray.from(pixels.flatMap(([r, g, b, a = 255]) => [r!, g!, b!, a])) });
const drawn = (width: number, height: number, color: (x: number, y: number) => readonly number[]): Picture => picture(width, Array.from({ length: width * height }, (_, p) => color(p % width, Math.floor(p / width))));
const gray = (value: number): number[] => [value, value, value];
/** Four grays in a row: black, 64, 128 and white. */
const GRAYS = picture(4, [0, 64, 128, 255].map(gray)), RIGHT_HALF = [2, 0, 4, 1];
const covering = (photo: Picture, cover: readonly number[]): Mask => new Mask(photo, Uint8Array.from(cover));

describe('the names of what is measured', () => {
  it('are the words that are typed first, and each second name stands for one of them', () => {
    expect(Object.keys(MEASURES)).toEqual(['averageColor', 'medianColor', 'dominantColors', 'brightness', 'sharpness', 'tilt', 'borderColor', 'percentile', 'stats', 'colorDistance', 'hex', 'toHex', 'toLab', 'difference', 'same']);
    for (const [second, first] of Object.entries(MEASURES_ALSO)) expect([second, typeof MEASURES[first], second in MEASURES]).toEqual([second, 'function', false]);
    expect(MEASURES_ALSO).toEqual({
      mean: 'averageColor', meanColor: 'averageColor', average: 'averageColor', palette: 'dominantColors', dominantColor: 'dominantColors', mainColors: 'dominantColors', lightness: 'brightness', focus: 'sharpness',
      horizonAngle: 'tilt', skew: 'tilt', dominantLineAngle: 'tilt', edgeColor: 'borderColor', backgroundColor: 'borderColor', quantile: 'percentile', deltaE: 'colorDistance', colorDiff: 'colorDistance',
      rgb: 'hex', fromHex: 'hex', parseColor: 'hex', rgbToHex: 'toHex', rgbToLab: 'toLab', lab: 'toLab', diff: 'difference', compare: 'difference', equal: 'same',
    });
  });
  it('change nothing of what they are given', () => {
    const before = GRAYS.data.slice(), mask = covering(GRAYS, [0, 0, 255, 85]), cover = mask.data.slice();
    averageColor(GRAYS, mask); medianColor(GRAYS, mask); dominantColors(GRAYS, 2, mask); brightness(GRAYS, mask); percentile(GRAYS, 0.5, mask); stats(GRAYS, mask); borderColor(GRAYS); difference(GRAYS, GRAYS); tilt(GRAYS);
    expect([GRAYS.data, mask.data]).toEqual([before, cover]);
  });
});

describe('the colors of a picture', () => {
  it('averageColor is the mean of what is painted, each pixel by its cover, and of a mask what lies under it', () => {
    // (0 + 64 + 128 + 255) / 4 = 111.75, and 112 is 70 in sixteens.
    expect(averageColor(GRAYS)).toBe('#707070');
    expect(averageColor(GRAYS)).toBe(measure(GRAYS).color);
    // (128 + 255) / 2 = 191.5.
    expect([averageColor(GRAYS, RIGHT_HALF), averageColor(GRAYS, { mask: RIGHT_HALF }), averageColor(GRAYS, [0, 0, 4, 1])]).toEqual(['#c0c0c0', '#c0c0c0', '#707070']);
    // Red covers 255 and blue 85: 255 · 255 / 340 = 191.25 of red and 255 · 85 / 340 = 63.75 of blue.
    expect(averageColor(picture(2, [[255, 0, 0, 255], [0, 0, 255, 85]]))).toBe('#bf0040');
    // 128 under 255 and white under 85: (128 · 255 + 255 · 85) / 340 = 159.75.
    expect(averageColor(GRAYS, covering(GRAYS, [0, 0, 255, 85]))).toBe('#a0a0a0');
    expect(averageColor({ width: 2, height: 1, data: [1, 0, 0, 1, 0, 0, 1, 1] })).toBe('#800080');
  });
  it('averageColor refuses an option it does not know, and a mask with nothing under it', () => {
    expect(() => averageColor(GRAYS, { where: RIGHT_HALF })).toThrow('“where” is no option of averageColor: it knows mask, as in averageColor(picture, mask).');
    expect(() => averageColor(GRAYS, covering(GRAYS, [0, 0, 0, 0]))).toThrow('averageColor: nothing is painted under that mask, so there is nothing to measure. count(mask) says how many pixels a mask holds: look there first.');
    expect(() => averageColor(fill(2, 2, 'transparent'))).toThrow('nothing is painted in this picture');
    expect(() => averageColor(GRAYS, Promise.resolve(RIGHT_HALF))).toThrow('put `await` before it');
  });

  it('medianColor is the middle one of each of red, green and blue, which a shine and a shadow do not move', () => {
    const jar = picture(5, [[200, 40, 40], [200, 40, 40], [200, 40, 40], [255, 255, 255], [0, 0, 0]]);
    expect([medianColor(jar), averageColor(jar)]).toEqual(['#c82828', '#ab4b4b']);
    // Of an even number it is the upper one of the two in the middle, as the kit reads the middle of a list.
    expect([medianColor(GRAYS), medianColor(GRAYS, [0, 0, 2, 1])]).toEqual(['#808080', '#404040']);
  });
  it('medianColor refuses what is no picture', () => {
    expect(() => medianColor('photo.jpg' as unknown as Picture)).toThrow('This is no picture, but the text “photo.jpg”');
  });

  /** Six rows of red, three of blue and one of white. */
  const FLAG = drawn(10, 10, (_, y) => (y < 6 ? [255, 0, 0] : y < 9 ? [0, 0, 255] : [255, 255, 255]));
  it('dominantColors tells the main colors as the kit tells them, the largest first', () => {
    const all = [{ color: '#ff0000', name: 'red', share: 0.6 }, { color: '#0000ff', name: 'blue', share: 0.3 }, { color: '#ffffff', name: 'white', share: 0.1 }];
    expect(dominantColors(FLAG)).toEqual(all);
    expect(dominantColors(FLAG)).toEqual(colorsIn(FLAG).colors);
    expect([dominantColors(FLAG, 2), dominantColors(FLAG, { many: 1 })]).toEqual([all.slice(0, 2), all.slice(0, 1)]);
    const below = [{ color: '#0000ff', name: 'blue', share: 0.75 }, { color: '#ffffff', name: 'white', share: 0.25 }];
    expect([dominantColors(FLAG, [0, 6, 10, 10]), dominantColors(FLAG, 5, [0, 6, 10, 10]), dominantColors(FLAG, { mask: [0, 6, 10, 10] })]).toEqual([below, below, below]);
    expect(dominantColors(fill(4, 4, 'transparent'))).toEqual([]);
    expect(dominantColors(picture(3, [[255, 0, 0], [0, 0, 255], [0, 0, 255]]))).toEqual([{ color: '#0000ff', name: 'blue', share: 0.67 }, { color: '#ff0000', name: 'red', share: 0.33 }]);
  });
  it('dominantColors takes two colors that look nearly alike for one', () => {
    const reds = drawn(10, 10, (_, y) => (y < 6 ? [200, 30, 30] : [200, 60, 30]));
    expect(colorsIn(reds).colors).toHaveLength(2);
    expect(colorDistance([200, 30, 30], [200, 60, 30])).toBeLessThan(20);
    expect(dominantColors(reds)).toEqual([{ color: '#c81e1e', name: 'red', share: 1 }]);
  });
  it('dominantColors tells a thing from a ground that is nearly as light, and the shades of one cloth as one color', () => {
    // A cream mug on light blue, 19 apart: hardly a pixel lies between the two.
    const mug = drawn(60, 60, (x, y) => { const grain = (x * 7 + y * 13) % 5 - 2; return (Math.hypot(x - 30, y - 30) < 15 ? [202, 192, 175] : [162, 189, 206]).map((one) => one + grain); }), told = dominantColors(mug);
    expect(told).toHaveLength(2);
    expect(told[1]!.name).toBe('beige');
    expect(told[1]!.share).toBeGreaterThan(0.17);
    // The same red from its shade to its lit side.
    expect(dominantColors(drawn(60, 60, (x) => [228, 98, 96].map((one) => one * (0.72 + x / 210))))).toHaveLength(1);
  });
  it('dominantColors refuses more colors than a picture is told in, and half a color', () => {
    expect(() => dominantColors(FLAG, 7)).toThrow('many goes from 1 to 6, not 7. A picture is told in 6 main colors at most.');
    expect(() => dominantColors(FLAG, 2.5)).toThrow('many is a whole number from 1 to 6, not 2.5.');
  });

  it('borderColor is the typical color along the four edges, and the share of them that has it', () => {
    // A white frame one pixel wide around red, and one of its twenty pixels black.
    const framed = drawn(6, 6, (x, y) => (x === 2 && y === 0 ? [0, 0, 0] : x === 0 || y === 0 || x === 5 || y === 5 ? [255, 255, 255] : [255, 0, 0]));
    expect(borderColor(framed)).toEqual({ color: '#ffffff', even: 0.95 });
    // Two pixels wide it holds twelve of the red ones as well: 19 of 32 are white.
    expect([borderColor(framed, 2), borderColor(framed, { width: 2 })]).toEqual([{ color: '#ffffff', even: 0.59375 }, { color: '#ffffff', even: 0.59375 }]);
    expect(borderColor(fill(40, 30, '#336699'))).toEqual({ color: '#336699', even: 1 });
  });
  it('borderColor refuses a frame wider than half the picture, and edges that are clear', () => {
    expect(() => borderColor(fill(6, 6, '#ffffff'), 9)).toThrow('width goes from 1 to 3, not 9. It is how wide the frame along the edges is, in pixels.');
    expect(() => borderColor(fill(4, 4, 'transparent'))).toThrow('borderColor: the edges of this picture are clear, so they have no color.');
  });
});

describe('the light of a picture', () => {
  it('brightness is the mean lightness from 0 to 1, as `measure` gives it, and white is 1', () => {
    expect(brightness(GRAYS)).toBe(111.75 / 255);
    expect(brightness(GRAYS)).toBeCloseTo(measure(GRAYS).brightness!, 12);
    expect([brightness(fill(3, 3, '#ffffff')), brightness(fill(3, 3, '#000000'))]).toEqual([1, 0]);
    expect([brightness(GRAYS, RIGHT_HALF), brightness(GRAYS, [0, 0, 4, 1])]).toEqual([191.5 / 255, 111.75 / 255]);
    // Green counts most and blue least: 0.7152 and 0.0722 of all.
    expect([brightness(fill(2, 2, '#00ff00')), brightness(fill(2, 2, '#0000ff'))]).toEqual([0.7152, 0.0722]);
  });
  it('brightness refuses a mask of another size', () => {
    expect(() => brightness(GRAYS, covering(fill(2, 2, '#000000'), [255, 255, 255, 255]))).toThrow('brightness: the mask is 2 by 2 pixels and the picture 4 by 1. A mask goes with a picture of its own size: make it of this one, as mask(picture, …) does.');
  });

  it('percentile is the lightness below which a share of the pixels lies; of a mask, its value', () => {
    expect([0, 0.25, 0.5, 0.75, 1].map((share) => percentile(GRAYS, share))).toEqual([0, 64 / 255, 128 / 255, 1, 1]);
    expect([percentile(GRAYS, 50), percentile(GRAYS, { share: 0.5 }), percentile(GRAYS, 0.5, RIGHT_HALF), percentile(GRAYS, 0, { mask: RIGHT_HALF })]).toEqual([128 / 255, 128 / 255, 1, 128 / 255]);
    const mask = covering(GRAYS, [0, 100, 128, 255]);
    expect([percentile(mask, 0), percentile(mask, 0.5), percentile(mask, 1)]).toEqual([0, 128 / 255, 1]);
    expect([percentile(mask, 0.25, covering(GRAYS, [0, 255, 255, 0])), percentile({ width: 2, height: 1, data: [0.2, 1] }, 0)]).toEqual([100 / 255, 51 / 255]);
  });
  it('percentile refuses to guess the share', () => {
    expect(() => percentile(GRAYS)).toThrow('share goes from 0 to 1, not undefined. It is a share of the pixels: 0.5 is the middle one, 0.95 nearly the lightest; a number above 1 is read as a percent.');
    expect(() => percentile(GRAYS, 0.5, covering(GRAYS, [0, 0, 0, 0]))).toThrow('percentile: nothing is painted under that mask');
  });

  it('stats gives the darkest, the lightest, the mean and the middle lightness, and the mean color', () => {
    expect(stats(GRAYS)).toEqual({ min: 0, max: 1, mean: 111.75 / 255, median: 128 / 255, color: '#707070' });
    expect(stats(GRAYS, RIGHT_HALF)).toEqual({ min: 128 / 255, max: 1, mean: 191.5 / 255, median: 1, color: '#c0c0c0' });
    // 10 · 0.2126 + 20 · 0.7152 + 30 · 0.0722 = 18.596 of 255: a picture of one color has one lightness.
    const flat = picture(3, Array.from({ length: 6 }, () => [10, 20, 30])), light = 185_960 / 2_550_000;
    expect(stats(flat)).toEqual({ min: light, max: light, mean: light, median: light, color: '#0a141e' });
    expect([stats(GRAYS).mean, stats(GRAYS).median, stats(GRAYS).color]).toEqual([brightness(GRAYS), percentile(GRAYS, 0.5), averageColor(GRAYS)]);
  });
  it('stats refuses a picture in which nothing is painted', () => {
    expect(() => stats(fill(2, 2, 'transparent'))).toThrow('stats: nothing is painted in this picture, so there is nothing to measure. bounds(picture) says where a picture is painted: look there first.');
  });
});

describe('how crisp and how level a picture is', () => {
  /** Stripes four pixels wide with hard edges; and the same with each edge spread over three steps of 85. */
  const crisp = (x: number): number[] => gray(x % 8 < 4 ? 0 : 255), soft = (x: number): number[] => gray([0, 85, 170, 255, 255, 170, 85, 0][x % 8]!);
  it('sharpness is the share of a whole edge that its steepest step makes', () => {
    expect(sharpness(drawn(64, 64, crisp))).toBe(1);
    expect(sharpness(drawn(64, 64, soft))).toBeCloseTo(1 / 3, 12);
    expect(sharpness(fill(64, 64, '#808080'))).toBe(0);
    // A small picture with one edge says as much: hard it is 1, and spread over five steps of 51 it is a fifth.
    expect([sharpness(drawn(24, 24, (x) => gray(x < 12 ? 0 : 255))), sharpness(drawn(24, 24, (x) => gray(Math.min(255, Math.max(0, (x - 9) * 51)))))]).toEqual([1, 0.2]);
  });
  it('sharpness reads only what lies under a mask, and never the rim of what is clear', () => {
    const both = drawn(64, 64, (x) => (x < 32 ? crisp(x) : soft(x)));
    expect([sharpness(both), sharpness(both, [0, 0, 32, 64]), sharpness(both, { mask: [0, 0, 32, 64] })]).toEqual([1, 1, 1]);
    expect(sharpness(both, [32, 0, 64, 64])).toBeCloseTo(1 / 3, 12);
    // A soft thing that was cut out with a hard edge is still soft.
    expect(sharpness(drawn(64, 64, (x) => (x < 32 ? [0, 0, 0, 0] : soft(x))))).toBeCloseTo(1 / 3, 12);
    // No large square fits into a round thing: it is read in the small ones that do.
    const round = drawn(96, 96, soft);
    expect(sharpness(round, covering(round, Array.from({ length: 96 * 96 }, (_, p) => (Math.hypot(p % 96 - 47.5, Math.floor(p / 96) - 47.5) < 44 ? 255 : 0))))).toBeCloseTo(1 / 3, 12);
  });
  it('sharpness refuses a place too thin to read, and one with nothing in it', () => {
    expect(() => sharpness(drawn(64, 64, crisp), [0, 0, 8, 64])).toThrow('sharpness: what is to be measured is too thin: no square of 16 pixels lies wholly in it. Give a wider mask, as grow(mask, 16) makes one, or measure the whole picture.');
    expect(() => sharpness(drawn(64, 64, crisp), maskOf(fill(64, 64, '#000000')))).toThrow('nothing is painted under that mask');
  });

  /** Three dark lines with soft edges on a light ground, leaning by so many degrees clockwise. */
  it('tilt is 0 for a round thing, whose edges lean every way', () => {
    expect(tilt(drawn(200, 160, (x, y) => (Math.hypot((x - 90) / 1.3, y - 84) < 50 ? [180, 90, 60] : [200, 205, 210])))).toBe(0);
  });
  const leaning = (degrees: number): Picture => {
    const cos = Math.cos(degrees * Math.PI / 180), sin = Math.sin(degrees * Math.PI / 180), ink = (off: number, half: number): number => Math.min(1, Math.max(0, half + 0.5 - Math.abs(off)));
    return drawn(320, 240, (x, y) => { const off = (y - 120) * cos - (x - 160) * sin; return gray(235 - 205 * Math.max(ink(off, 4), ink(off - 60, 3), ink(off + 70, 3))); });
  };
  it('tilt is the lean of the long lines in degrees clockwise, and 0 where there are none', () => {
    expect(tilt(leaning(3))).toBeCloseTo(3, 1);
    expect(tilt(leaning(-5))).toBeCloseTo(-5, 1);
    expect(Object.is(tilt(leaning(0)), 0)).toBe(true);
    expect(Object.is(tilt(fill(40, 30, '#ffffff')), 0)).toBe(true);
    // A card that was cut out square says it by its own sides, however far it leans.
    expect(tilt(turn(fill(120, 80, '#c83c32'), 20))).toBeCloseTo(20, 0);
  });
  it('tilt refuses what is no picture', () => {
    expect(() => tilt(covering(GRAYS, [0, 0, 0, 0]) as unknown as Picture)).toThrow('This is no picture, but a mask');
  });
});

describe('colors as values', () => {
  it('colorDistance is 0 for the same color, about 2 where a difference is just seen, and 100 from black to white', () => {
    expect([colorDistance('#d0312d', [208, 49, 45]), colorDistance('#abc', '#aabbcc')]).toEqual([0, 0]);
    expect(colorDistance('#000000', '#ffffff')).toBeCloseTo(100, 4);
    // Two grays have no color to differ in: their lightness L is 53.585 and 55.538, and CIEDE2000 divides the 1.953 between them by 1.049 there.
    expect(colorDistance('#808080', '#858585')).toBeCloseTo(1.862, 3);
    expect(colorDistance('#808080', '#858585')).toBe(colorDistance([133, 133, 133, 255], '#808080'));
  });
  it('colorDistance refuses what has no color', () => {
    expect(() => colorDistance('#ffffff', 'transparent')).toThrow("'transparent' has no red, green and blue, so it is no color here: write one as '#rrggbb', '#rgb' or [r, g, b].");
    expect(() => colorDistance('#ffffff', Promise.resolve('#000000') as unknown as string)).toThrow('This color is a promise: put `await` before it.');
  });

  it('hex gives the three numbers of a color', () => {
    expect([hex('#102030'), hex('#Abc'), hex([1.4, 2.6, 3, 128]), hex(1, 2, 3), hex(Uint8ClampedArray.of(7, 8, 9, 255))]).toEqual([[16, 32, 48], [170, 187, 204], [1, 3, 3], [1, 2, 3], [7, 8, 9]]);
  });
  it('hex refuses a word, and a number that is no byte', () => {
    expect(() => hex('red')).toThrow("“red” is not a color here: write it as '#rrggbb', '#rgb' or [r, g, b] with numbers from 0 to 255.");
    expect(() => hex([300, 0, 0])).toThrow('[300, 0, 0] is not a color here');
  });

  it('toHex writes three numbers as a color', () => {
    expect([toHex([255, 128, 0]), toHex([15.5, 0, 255, 40]), toHex(1, 2, 3), toHex('#ABC')]).toEqual(['#ff8000', '#1000ff', '#010203', '#aabbcc']);
  });
  it('toHex refuses numbers that are missing', () => {
    expect(() => toHex([255, 128])).toThrow('[255, 128] is not a color here');
    expect(() => toHex(1, 2)).toThrow('[1, 2, undefined] is not a color here');
  });

  it('toLab gives lightness, green to red, and blue to yellow', () => {
    expect(toLab('#000000')).toEqual([0, 0, 0]);
    const [light, red, yellow] = toLab('#ffffff'), [l, a, b] = toLab('#ff0000'), again = toLab(255, 0, 0);
    expect([light.toFixed(3), Math.abs(red).toFixed(3), Math.abs(yellow).toFixed(3)]).toEqual(['100.000', '0.000', '0.000']);
    expect([l.toFixed(2), a.toFixed(2), b.toFixed(2), again]).toEqual(['53.24', '80.09', '67.20', [l, a, b]]);
  });
  it('toLab refuses what is no color', () => {
    expect(() => toLab({ r: 255, g: 0, b: 0 } as unknown as string)).toThrow("{r, g, b} is not a color here: write it as '#rrggbb', '#rgb' or [r, g, b] with numbers from 0 to 255.");
  });
});

describe('two pictures side by side', () => {
  /** The grays again, the second lighter by 8 and the third by 9. */
  const other = picture(4, [gray(0), gray(72), gray(137), gray(255)]);
  it('difference says where they differ by more than `apart`, as a share, a box and a mask', () => {
    const found = difference(GRAYS, other);
    expect([found.share, found.box, [...found.mask.data]]).toEqual([0.25, { left: 2, top: 0, right: 3, bottom: 1 }, [0, 0, 255, 0]]);
    expect([difference(GRAYS, other, 7).share, difference(GRAYS, other, { apart: 0 }).box]).toEqual([0.5, { left: 1, top: 0, right: 3, bottom: 1 }]);
    const nothing = { width: 0, height: 0, left: 0, top: 0, data: new Uint8ClampedArray(0) };
    expect(difference(nothing, nothing).share).toBe(0);
    const none = difference(GRAYS, other, 9);
    expect([none.share, none.box, none.mask.size]).toEqual([0, null, 0]);
  });
  it('difference takes what is clear in both for the same, and a color for as much as it covers', () => {
    const clear = picture(3, [[255, 0, 0, 0], [200, 0, 0, 255], [200, 0, 0, 51]]), dark = picture(3, [[0, 0, 255, 0], [200, 0, 0, 200], [100, 0, 0, 51]]);
    // The last differs by 100 of red, a fifth of which is seen: 20.
    expect([[...difference(clear, dark).mask.data], [...difference(clear, dark, 20).mask.data]]).toEqual([[0, 255, 255], [0, 255, 0]]);
  });
  it('difference refuses pictures of two sizes', () => {
    expect(() => difference(GRAYS, fill(4, 2, '#000000'))).toThrow("difference: the pictures are 4 by 1 and 4 by 2 pixels, and only pictures of one size are laid over each other. resize(other, {width: 4, height: 1, fit: 'stretch'}) gives it that size.");
  });

  it('same is true when they differ nowhere, and false for two sizes', () => {
    expect([same(GRAYS, picture(4, [0, 64, 128, 255].map(gray))), same(GRAYS, other), same(GRAYS, other, 9), same(GRAYS, other, { apart: 9 }), same(GRAYS, fill(4, 2, '#000000'))]).toEqual([true, false, true, true, false]);
  });
  it('same refuses a distance that no byte can have', () => {
    expect(() => same(GRAYS, other, 300)).toThrow('apart goes from 0 to 255, not 300. It is how far a byte of red, green, blue or cover may differ and still count as the same.');
  });
});
