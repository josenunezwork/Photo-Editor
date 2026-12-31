import { describe, expect, it } from 'vitest';

import { Mask } from '@/lib/automation/programBox/kit/maskOf';
import { fill, type Picture } from '@/lib/automation/programBox/kit/pictures';

import { MASKS } from './pixelMasks';
import { MEASURES } from './pixelMeasures';
import { OVER } from './pixelOver';
import { SEEING } from './pixelSeeing';
import { SHAPES } from './pixelShapes';

const { crop, flip, flipHorizontal, flipVertical, pad, resize, rotate, shift, tile, trim } = SHAPES;
const picture = (width: number, height: number, pixels: readonly (readonly number[])[], left = 0, top = 0): Picture => ({ width, height, left, top, data: Uint8ClampedArray.from(pixels.flat()) });
/** Its pixels in rows, each as one word. */
const NAMES: Readonly<Record<string, string>> = { '255,0,0,255': 'R', '0,255,0,255': 'G', '0,0,255,255': 'B', '255,255,255,255': 'W', '0,0,0,255': 'K', '0,0,0,0': '.' };
const rows = ({ data, height, width }: Picture): string[] => Array.from({ length: height }, (_, y) => Array.from({ length: width }, (_x, x) => { const pixel = data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4).join(','); return NAMES[pixel] ?? `(${pixel})`; }).join(''));
const sizeOf = ({ height, left, top, width }: Picture): number[] => [width, height, left, top];
const R = [255, 0, 0, 255], G = [0, 255, 0, 255], B = [0, 0, 255, 255], W = [255, 255, 255, 255], K = [0, 0, 0, 255], CLEAR = [0, 0, 0, 0];
const rgb = (): Picture => picture(3, 1, [R, G, B]);

describe('resize', () => {
  it('makes small by the average of all that a new pixel covers, and large without a new color', () => {
    const halves = picture(4, 4, Array.from({ length: 16 }, (_, p) => (p % 4 < 2 ? K : W)));
    expect([...resize(halves, 1).data]).toEqual([128, 128, 128, 255]);
    expect([...resize(picture(1, 1, [[200, 100, 50, 255]]), { width: 3 }).data]).toEqual(Array.from({ length: 9 }, () => [200, 100, 50, 255]).flat());
    expect(rows(resize(fill(4, 2, '#ff0000'), 8, 4))).toEqual(['RRRRRRRR', 'RRRRRRRR', 'RRRRRRRR', 'RRRRRRRR']);
  });

  it('keeps the shape with one side, and with both fits inside, covers or stretches', () => {
    const wide = { ...fill(4, 2, '#0000ff'), left: 5, top: 6 };
    expect(sizeOf(resize(wide, 2))).toEqual([2, 1, 5, 6]);
    expect(sizeOf(resize(wide, null, 4))).toEqual([8, 4, 5, 6]);
    expect(sizeOf(resize(wide, { height: 1 }))).toEqual([2, 1, 5, 6]);
    expect(sizeOf(resize(wide, 2, 2))).toEqual([2, 1, 5, 6]);
    expect(sizeOf(resize(wide, 2, 2, { fit: 'cover' }))).toEqual([2, 2, 5, 6]);
    expect(sizeOf(resize(wide, 2, { height: 2, fit: 'stretch' }))).toEqual([2, 2, 5, 6]);
    expect(rows(resize(wide, { width: 2, height: 2, fit: 'cover' }))).toEqual(['BB', 'BB']);
  });

  it('refuses a share, a word and an option it does not know', () => {
    expect(() => resize(rgb(), 0.5)).toThrow('width goes from 1 to 30000, not 0.5. It is in pixels, no share.');
    expect(() => resize(rgb(), { width: 2, mode: 'cover' } as never)).toThrow('resize takes {width, height, fit}, not mode. A size is in pixels: resize(picture, {width: 800}).');
    expect(() => resize(rgb(), '50%' as never)).toThrow("a size is {width, height, fit}, or a width and a height in pixels. Not '50%'.");
    expect(() => resize(rgb(), 2, 2, 'cover' as never)).toThrow("after a width and a height comes {fit}, as in resize(picture, 800, 600, {fit: 'cover'}). Not 'cover'.");
    expect(() => resize(rgb(), 2, { width: 3 })).toThrow('width is given twice, as 2 and as 3.');
    expect(() => resize(rgb(), { width: 2 }, 2)).toThrow('the size is given once, as {width, height, fit} or as a width and a height with {fit} after them.');
    expect(() => resize(rgb(), { width: 2, height: 2, fit: 'contain' as 'cover' })).toThrow("fit is 'inside', 'cover' or 'stretch', not 'contain'.");
    expect(() => resize(rgb(), {})).toThrow('resize needs a width, a height or both, in pixels.');
  });
});

/** A thing on a ground that gets darker across the photo by far more than its grain, with a soft shadow at its foot. */
const studio = (): Picture => {
  const width = 120, height = 100, out = fill(width, height, '#000000');
  for (let y = 0, at = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, at += 4) {
    const isThing = x >= 40 && x < 80 && y >= 30 && y < 70, shadow = 14 * Math.max(0, 1 - Math.hypot((x - 60) / 34, (y - 72) / 18)), ground = 205 - x * 0.25 - shadow + (x * 7 + y * 5) % 4;
    out.data.set(isThing ? [190, 90, 60] : [ground, ground + 4, ground + 9], at);
  }
  return out;
};
describe('places', () => {
  it('takes in one function what another gives out: a box of bounds, of calmest and of a difference', () => {
    const photo = studio(), thing = MASKS.bounds(MASKS.mask(photo, [40, 30, 80, 70])), free = SEEING.calmest(photo, { width: 20, height: 10 }, { keep: thing });
    expect(sizeOf(crop(photo, thing))).toEqual([40, 40, 40, 30]);
    const badge = fill(20, 10, '#00ff00'), laid = OVER.composite(photo, badge, free), changed = MEASURES.difference(photo, laid).box!;
    expect([changed.left, changed.top, changed.right, changed.bottom]).toEqual([free.left, free.top, free.right, free.bottom]);
    expect(OVER.composite(photo, badge, { ...free, mode: 'multiply' }).data[(free.top * 120 + free.left) * 4]).toBe(0);
    expect(sizeOf(crop(photo, changed))).toEqual([20, 10, free.left, free.top]);
  });
});

describe('crop', () => {
  it('gives the part in a box of the picture\'s own pixels, cut to the picture, and the part knows where it lay', () => {
    expect(rows(crop(rgb(), [1, 0, 9, 9]))).toEqual(['GB']);
    const part = crop(picture(3, 1, [R, G, B], 10, 20), { left: 2, top: 0, right: 3, bottom: 1 });
    expect(rows(part)).toEqual(['B']);
    expect(sizeOf(part)).toEqual([1, 1, 12, 20]);
    expect(rows(crop(picture(2, 2, [R, G, B, W]), [-5, 1, 1, 2]))).toEqual(['B']);
  });

  it('refuses a box in another form, and one that holds nothing of the picture', () => {
    expect(() => crop(rgb(), { x: 0, y: 0, width: 1, height: 1 } as never)).toThrow('a box is [left, top, right, bottom] or {left, top, right, bottom}, in pixels from the upper left corner of the picture. Not {x, y, width, height}: right is left + width, and bottom is top + height.');
    expect(() => crop(rgb(), [5, 0, 9, 1])).toThrow('the box [5, 0, 9, 1] holds nothing of this picture, which goes from 0, 0 to 3, 1.');
    expect(() => crop(rgb(), [2, 0, 1, 1])).toThrow('Right lies past left, and bottom past top.');
    expect(() => (crop as (given: Picture) => Picture)(rgb())).toThrow('Without a box, trim(picture) cuts the clear edges off.');
  });
});

describe('trim', () => {
  it('cuts clear edges off, and moves the place with them', () => {
    const made = trim(picture(3, 2, [CLEAR, R, CLEAR, CLEAR, CLEAR, CLEAR], 4, 4));
    expect(rows(made)).toEqual(['R']);
    expect(sizeOf(made)).toEqual([1, 1, 5, 4]);
    expect(rows(trim(picture(2, 2, [R, G, B, W])))).toEqual(['RG', 'BW']);
  });

  it('cuts edges of one even color off: the color of its border, or the one that is named', () => {
    const nearly = [250, 251, 252, 255], framed = picture(4, 3, [W, nearly, W, W, W, R, B, W, W, W, nearly, W]);
    expect(rows(trim(framed))).toEqual(['RB']);
    expect(sizeOf(trim(framed))).toEqual([2, 1, 1, 1]);
    // With less room for the color, the two pixels that are not quite white hold their rows; the white columns at both ends still go.
    expect(sizeOf(trim(studio()))).toEqual([40, 40, 40, 30]);
    expect(rows(trim(framed, { apart: 2 }))).toEqual(['(250,251,252,255)W', 'RB', 'W(250,251,252,255)']);
    const bar = picture(3, 1, [K, [10, 10, 10, 255], R]);
    expect(rows(trim(bar, { color: '#000000' }))).toEqual(['R']);
    expect(rows(trim(bar, { color: [0, 0, 0], apart: 9 }))).toEqual(['(10,10,10,255)R']);
    expect(rows(trim(picture(3, 1, [CLEAR, W, R]), { color: '#fff' }))).toEqual(['R']);
    expect(rows(trim(picture(3, 1, [CLEAR, W, R]), { color: 'transparent' }))).toEqual(['WR']);
  });

  it('refuses a picture of which nothing would be left, and an option it does not know', () => {
    expect(() => trim(fill(3, 3, '#ffffff'))).toThrow('all of this picture is of the one color #ffffff, so nothing of it would be left. Give the color of its edge, as {color}, or a smaller apart than 10.');
    expect(() => trim(fill(3, 3, '#ffffff'), { color: [250, 250, 250], apart: 5 })).toThrow('all of this picture is of the one color #fafafa, so nothing of it would be left. Give another color, or a smaller apart than 5.');
    expect(() => trim(picture(2, 1, [CLEAR, CLEAR]))).toThrow('all of this picture is clear, so nothing of it would be left.');
    expect(() => trim(rgb(), '#fff' as never)).toThrow("trim takes {color, apart}, not '#fff'. A color goes in as trim(picture, {color: '#ffffff'}).");
    expect(() => trim(rgb(), { threshold: 10 } as never)).toThrow('trim takes {color, apart}, not threshold.');
    expect(() => trim(rgb(), { apart: 300 })).toThrow('apart goes from 0 to 255, not 300.');
  });
});

describe('pad', () => {
  it('gives room on all sides or on some, clear or of a color, and the picture stays where it lay', () => {
    const made = pad(picture(1, 1, [R], 3, 3), 1, '#00f');
    expect(rows(made)).toEqual(['BBB', 'BRB', 'BBB']);
    expect(sizeOf(made)).toEqual([3, 3, 2, 2]);
    const some = pad(picture(1, 1, [R]), { left: 2, bottom: 1 });
    expect(rows(some)).toEqual(['..R', '...']);
    expect(sizeOf(some)).toEqual([3, 2, -2, 0]);
    expect(rows(pad(picture(1, 1, [R]), { right: 1 }, [0, 255, 0]))).toEqual(['RG']);
    expect(rows(pad(rgb(), 0))).toEqual(['RGB']);
  });

  it('refuses room that is less than none, and a side it does not know', () => {
    expect(() => pad(rgb(), -1)).toThrow('pad(picture, by, color): by goes from 0 to 30000, not -1. It is the room on that side in pixels. crop takes room away.');
    expect(() => pad(rgb(), [1, 2] as never)).toThrow('by is one number of pixels for all four sides, or {left, top, right, bottom}. Not [1, 2].');
    expect(() => pad(rgb(), { all: 4 } as never)).toThrow('pad takes {left, top, right, bottom} for the room on each side, not all.');
    expect(() => pad(rgb(), 1, 'white')).toThrow("\"white\" is not a color here: write it as '#rrggbb'.");
  });
});

describe('flip', () => {
  it('swaps left and right, or top and bottom', () => {
    const four = picture(2, 2, [R, G, B, W], 1, 2);
    expect(rows(flip(four))).toEqual(['GR', 'WB']);
    expect(rows(flip(four, 'horizontal'))).toEqual(['GR', 'WB']);
    expect(rows(flip(four, 'down'))).toEqual(['BW', 'RG']);
    expect(rows(flip(four, 'vertical'))).toEqual(['BW', 'RG']);
    expect(rows(flipHorizontal(four))).toEqual(['GR', 'WB']);
    expect(rows(flipVertical(four))).toEqual(['BW', 'RG']);
    expect(sizeOf(flip(four))).toEqual([2, 2, 1, 2]);
    expect(rows(four)).toEqual(['RG', 'BW']);
  });

  it('mirrors a mask together with the photo it belongs to, and a grid of a program\'s own', () => {
    const photo = rgb(), mask = new Mask(photo, Uint8Array.from([255, 100, 0])), made = flip(mask);
    expect(made).toBeInstanceOf(Mask);
    expect([...made.data]).toEqual([0, 100, 255]);
    expect([...mask.data]).toEqual([255, 100, 0]);
    // What it covered before, it covers after: the red pixel, which now lies at the right.
    expect(rows(flip(new Mask(photo, Uint8Array.from([255, 0, 0]))).cut())).toEqual(['R']);
    expect(flip({ width: 2, height: 2, data: [0, 50, 100, 150] } as unknown as Mask, 'down')).toEqual({ width: 2, height: 2, data: Uint8Array.from([100, 150, 0, 50]) });
  });

  it('refuses a way it does not know', () => {
    expect(() => flip(rgb(), 'x' as never)).toThrow("way is 'across' (left and right change places) or 'down' (top and bottom do); 'horizontal' and 'vertical' are taken for these. Not 'x'.");
  });
});

describe('rotate', () => {
  it('makes quarter turns to the pixel, clockwise', () => {
    const four = picture(2, 2, [R, G, B, W]);
    expect(rows(rotate(four, 90))).toEqual(['BR', 'WG']);
    expect(rows(rotate(four, -90))).toEqual(['GW', 'RB']);
    expect(rows(rotate(four, 270))).toEqual(['GW', 'RB']);
    expect(rows(rotate(four, 180))).toEqual(['WB', 'GR']);
    expect(rows(rotate(rgb(), 90))).toEqual(['R', 'G', 'B']);
    expect(rows(rotate(four, 0))).toEqual(['RG', 'BW']);
  });

  it('keeps the size about the middle when told, and shows a color where nothing lies', () => {
    expect(rows(rotate(rgb(), 90, { keepSize: true }))).toEqual(['.G.']);
    expect(rows(rotate(rgb(), 90, { keepSize: true, color: '#ffffff' }))).toEqual(['WGW']);
    expect(sizeOf(rotate(picture(3, 1, [R, G, B], 8, 9), 90, { keepSize: true }))).toEqual([3, 1, 8, 9]);
  });

  it('grows to hold all of a picture that is turned by another angle, about its middle', () => {
    const made = rotate(fill(10, 10, '#ff0000'), 45), at = (x: number, y: number): number[] => [...made.data.subarray((y * made.width + x) * 4, (y * made.width + x) * 4 + 4)];
    expect(sizeOf(made)).toEqual([18, 18, -4, -4]);
    expect(at(9, 9)).toEqual(R);
    expect(at(9, 5)).toEqual(R);
    expect(at(0, 0)).toEqual(CLEAR);
    // Its edges are soft: some pixels are there in part.
    expect(made.data.filter((value, n) => n % 4 === 3 && value > 0 && value < 255).length).toBeGreaterThan(20);
    const kept = rotate(fill(10, 10, '#ff0000'), 45, { keepSize: true, color: [0, 0, 255] });
    expect(sizeOf(kept)).toEqual([10, 10, 0, 0]);
    expect([...kept.data.subarray(0, 4)]).toEqual(B);
    expect([...kept.data.subarray((5 * 10 + 5) * 4, (5 * 10 + 5) * 4 + 4)]).toEqual(R);
  });

  it('refuses an angle past a whole turn, and an option it does not know', () => {
    expect(() => rotate(rgb(), 400)).toThrow('degrees goes from -360 to 360, not 400. It is clockwise, in degrees.');
    expect(() => rotate(rgb(), 10, { expand: true } as never)).toThrow('rotate takes {color, keepSize} at the end, not expand.');
    expect(() => rotate(rgb(), 10, { keepSize: 'yes' as never })).toThrow("keepSize is true or false, not 'yes'");
  });
});

describe('shift', () => {
  it('moves a picture inside its size: what leaves is gone, what comes in is clear', () => {
    expect(rows(shift(rgb(), 1, 0))).toEqual(['.RG']);
    expect(rows(shift(rgb(), -2))).toEqual(['B..']);
    const four = picture(2, 2, [R, G, B, W], 3, 4);
    expect(rows(shift(four, 1, -1))).toEqual(['.B', '..']);
    expect(rows(shift(four, 0, 1))).toEqual(['..', 'RG']);
    expect(sizeOf(shift(four, 1, 1))).toEqual([2, 2, 3, 4]);
  });

  it('moves a mask with its photo, and 0 comes in', () => {
    const made = shift(new Mask(rgb(), Uint8Array.from([255, 100, 50])), 1, 0);
    expect(made).toBeInstanceOf(Mask);
    expect([...made.data]).toEqual([0, 255, 100]);
    expect(rows(shift(new Mask(rgb(), Uint8Array.from([255, 0, 0])), 2, 0).cut())).toEqual(['R']);
  });

  it('refuses to move all of it out', () => {
    expect(() => shift(rgb(), 3, 0)).toThrow('shift(pictureOrMask, right, down): right goes from -2 to 2, not 3. It is in pixels, and the size stays');
    expect(() => shift(rgb(), 0, 1)).toThrow('shift(pictureOrMask, right, down): down goes from 0 to 0, not 1.');
  });
});

it('none of them changes the picture it is given', () => {
  const given = picture(3, 2, [R, G, B, W, K, CLEAR], 2, 3), was = [...given.data];
  for (const made of [resize(given, 6), crop(given, [0, 0, 2, 1]), trim(given), pad(given, 1, '#ff0000'), flip(given), rotate(given, 90), rotate(given, 30, { color: '#000000' }), shift(given, 1, 1), tile(given, 7, 5)]) expect(made.data).not.toBe(given.data);
  expect([...given.data]).toEqual(was);
  expect([given.left, given.top]).toEqual([2, 3]);
});

describe('tile', () => {
  it('fills a size with the picture from the top left, cut off at the right and at the bottom', () => {
    const two = picture(2, 1, [R, B], 6, 7);
    expect(rows(tile(two, 5, 2))).toEqual(['RBRBR', 'RBRBR']);
    expect(rows(tile(two, 5, 3, { gap: 1 }))).toEqual(['RB.RB', '.....', 'RB.RB']);
    expect(rows(tile(picture(2, 2, [R, G, B, W]), 3, 3))).toEqual(['RGR', 'BWB', 'RGR']);
    expect(sizeOf(tile(two, 1, 1))).toEqual([1, 1, 6, 7]);
  });

  it('refuses a size of nothing, and an option it does not know', () => {
    expect(() => tile(rgb(), 0, 5)).toThrow('tile(picture, width, height, {gap}): width goes from 1 to 30000, not 0. It is the size of the new picture in pixels.');
    expect(() => tile(rgb(), 5, 5, { spacing: 2 } as never)).toThrow('tile takes {gap} at the end, not spacing.');
    expect(() => tile(rgb(), 5, 5, { gap: -1 })).toThrow('gap goes from 0 to 30000, not -1. It is the clear room between two of them, in pixels.');
  });
});
