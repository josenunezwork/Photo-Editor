import { describe, expect, it } from 'vitest';

import { Mask, maskOf } from '@/lib/automation/programBox/kit/maskOf';
import { fill, measure, type Picture } from '@/lib/automation/programBox/kit/pictures';
import { MASKS, MASKS_ALSO } from './pixelMasks';

const { biggest, bounds, close, colorMask, components, count, coverage, fillHoles, grow, intersect, invert, mask, shrink, soften, subtract, threshold, union } = MASKS;

/** A picture of pixels [r, g, b] or [r, g, b, a], row after row. */
const picture = (width: number, pixels: readonly (readonly number[])[]): Picture => ({ width, height: pixels.length / width, left: 0, top: 0, data: Uint8ClampedArray.from(pixels.flatMap(([r, g, b, a = 255]) => [r!, g!, b!, a])) });
const gray = (value: number): number[] => [value, value, value];
const COVERS: Readonly<Record<string, number>> = { '.': 0, '#': 255, '+': 128, '-': 100 };
/** A mask drawn in letters: `#` is all there, `+` half, `-` less than half, `.` not. */
const drawn = (...rows: readonly string[]): Mask => new Mask(fill(rows[0]!.length, rows.length, '#336699'), Uint8Array.from(rows.join(''), (one) => COVERS[one]!));
const rows = ({ data, height, width }: Mask): string[] => Array.from({ length: height }, (_, y) => Array.from(data.subarray(y * width, (y + 1) * width), (one) => Object.keys(COVERS).find((key) => COVERS[key] === one) ?? `(${one.toString()})`).join(''));
const PHOTO = fill(8, 6, '#336699');
/** Two things: a square of four at the upper left, and five pixels to the lower right. */
const TWO = drawn('##......', '##......', '........', '....##..', '....##..', '....#...'), OVER = drawn('.#......', '.##.....', '........', '........', '....#+..', '........');

describe('the names of masks', () => {
  it('are the words that are typed first, and each second name stands for one of them', () => {
    expect(Object.keys(MASKS)).toEqual(['mask', 'threshold', 'colorMask', 'invert', 'union', 'intersect', 'subtract', 'bounds', 'count', 'coverage', 'components', 'grow', 'shrink', 'soften', 'close', 'fillHoles', 'biggest']);
    for (const [second, first] of Object.entries(MASKS_ALSO)) expect([second, typeof MASKS[first], second in MASKS]).toEqual([second, 'function', false]);
    expect(MASKS_ALSO).toEqual({
      polygonMask: 'mask', rectMask: 'mask', maskFrom: 'mask', binarize: 'threshold', selectColor: 'colorMask', maskByColor: 'colorMask', colorRange: 'colorMask', negate: 'invert', not: 'invert',
      or: 'union', add: 'union', and: 'intersect', minus: 'subtract', exclude: 'subtract', bbox: 'bounds', boundingBox: 'bounds', maskBox: 'bounds', box: 'bounds', area: 'count', pixels: 'count',
      share: 'coverage', fraction: 'coverage', blobs: 'components', regions: 'components', pieces: 'components', connected: 'components', dilate: 'grow', erode: 'shrink', feather: 'soften', largest: 'biggest',
    });
  });
  it('change nothing of what they are given', () => {
    const before = TWO.data.slice(), other = OVER.data.slice();
    union(TWO, OVER); intersect(TWO, OVER); subtract(TWO, OVER); invert(TWO); threshold(TWO, 0.5); components(TWO, 1).forEach((piece) => piece.mask); grow(TWO, 1); shrink(TWO, 1); soften(TWO, 2); close(TWO, 1); fillHoles(TWO); biggest(TWO);
    expect([TWO.data, OVER.data]).toEqual([before, other]);
  });
});

describe('a mask is made', () => {
  it('mask takes a box, an outline, a circle and a rule, in the pixels of the picture', () => {
    const box = ['........', '.###....', '.###....', '........', '........', '........'];
    expect([rows(mask(PHOTO, [1, 1, 4, 3])), rows(mask(PHOTO, { left: 1, top: 1, right: 4, bottom: 3 })), rows(mask(PHOTO, [[1, 1], [4, 1], [4, 3], [1, 3]]))]).toEqual([box, box, box]);
    // The middle of a pixel beside the middle one lies 1 from the middle of the circle, on its rim: half. One at a corner lies 1.414 from it: 0.086 of it is inside.
    expect([...mask(fill(5, 5, '#000000'), { cx: 2.5, cy: 2.5, r: 1 }).data]).toEqual([0, 0, 0, 0, 0, 0, 22, 128, 22, 0, 0, 128, 255, 128, 0, 0, 22, 128, 22, 0, 0, 0, 0, 0, 0]);
    const ramp = picture(4, [gray(0), gray(60), gray(120), gray(240), gray(0), gray(60), gray(120), gray(240)]);
    expect([...mask(ramp, (r: number, _g: number, _b: number, a: number, x: number, y: number) => (y === 0 ? r > 100 : x === 3 ? a / 255 : x / 6)).data]).toEqual([0, 0, 255, 255, 0, 43, 85, 255]);
    expect(rows(mask(PHOTO, [[0, 0, 2, 2], [[4, 3], [6, 3], [6, 5], [4, 5]]]))).toEqual(['##......', '##......', '........', '....##..', '....##..', '........']);
  });
  it('mask takes a mask, a grid and a picture of the same size as they are', () => {
    expect([rows(mask(PHOTO, TWO)), rows(mask(fill(2, 1, '#000000'), { width: 2, height: 1, data: [0, 1] })), rows(mask(fill(2, 1, '#000000'), picture(2, [[9, 9, 9, 255], [9, 9, 9, 0]])))]).toEqual([rows(TWO), ['.#'], ['#.']]);
  });
  it('mask refuses a box that is a corner and a size, a place outside the picture, and a rule that gives bytes', () => {
    expect(() => mask(PHOTO, [4, 1, 3, 2])).toThrow('mask: the box [4, 1, 3, 2] ends before it begins. A box is its two corners [left, top, right, bottom], not a corner and a size: [left, top, left + width, top + height].');
    expect(() => mask(PHOTO, [40, 10, 50, 20])).toThrow("mask: this box holds no pixel of the picture, which is 8 by 6, so the mask would be empty. Places count the picture's own pixels from its upper left corner.");
    expect(() => mask(PHOTO, { cx: 50, cy: 40, r: 3 })).toThrow('mask: this circle holds no pixel of the picture');
    expect(() => mask(PHOTO, { cx: 5, cy: 4 })).toThrow('A circle is {cx, cy, r}: its middle and how far it reaches, in pixels, as in mask(picture, {cx: 200, cy: 150, r: 80}); this is {cx, cy}.');
    expect(() => mask(PHOTO, (r: number) => r)).toThrow('The rule given to mask says how much of each pixel belongs, from 0 to 1 (true and false count as 1 and 0); at 0, 0 it gave 51. Divide what it gives by 255.');
    const many = Array.from({ length: 20_001 }, (_, n) => [n % 4, n % 3]);
    expect(() => mask(PHOTO, many)).toThrow('mask: this outline has 20001 points, and it takes 20000 at most.');
    expect(() => subtract(TWO, many)).toThrow('subtract: this outline has 20001 points');
    expect(() => mask(PHOTO, 'the jar')).toThrow('mask(picture, what): what is to be masked is a box [left, top, right, bottom], an outline [[x, y], [x, y], [x, y], …], a circle {cx, cy, r}, or a rule (r, g, b, a, x, y) => how much of that pixel belongs, 0 to 1; this is “the jar”.');
  });

  /** Black, 64, 128 and white. */
  const GRAYS = picture(4, [0, 64, 128, 255].map(gray));
  it('threshold keeps what is lighter than `at`, or what is not', () => {
    // 128 of 255 is a little more than half; 127.5 would be half.
    expect([rows(threshold(GRAYS)), rows(threshold(GRAYS, 0.5, { above: false })), rows(threshold(GRAYS, { at: 0.2 })), rows(threshold(GRAYS, { at: 0.6, above: false }))]).toEqual([['..##'], ['##..'], ['.###'], ['###.']]);
    // Above 1 it is in bytes, and what is just as light is not lighter.
    expect([rows(threshold(GRAYS, 128)), rows(threshold(GRAYS, 127)), rows(threshold(picture(2, [gray(51), gray(52)]), 0.2))]).toEqual([['...#'], ['..##'], ['.#']]);
    // What is clear is neither light nor dark.
    expect([rows(threshold(picture(2, [[255, 255, 255, 0], [255, 255, 255, 200]]))), rows(threshold(picture(2, [[0, 0, 0, 0], [0, 0, 0, 200]]), 0.5, { above: false }))]).toEqual([['.#'], ['.#']]);
  });
  it('threshold makes a soft mask hard, and takes a grid', () => {
    expect([rows(threshold(drawn('.-+#'))), rows(threshold(drawn('.-+#'), 0.3)), rows(threshold(drawn('.-+#'), 100, { above: false })), rows(threshold({ width: 3, height: 1, data: [10, 200, 130] }))]).toEqual([['..##'], ['.###'], ['##..'], ['.##']]);
  });
  it('threshold refuses a level that is none, and an option it does not know', () => {
    expect(() => threshold(GRAYS, 300)).toThrow('at goes from 0 to 1, or up to 255 when it is meant in bytes, not 300. 0.5 parts the light half from the dark.');
    expect(() => threshold(GRAYS, 0.5, { below: true })).toThrow('“below” is no option of threshold: it knows above, as in threshold(picture, 0.5, {above: false}).');
    expect(() => threshold(GRAYS, 0.5, { above: 'no' })).toThrow('above is true or false, not “no”');
  });

  it('colorMask keeps what has about a color, and lets it fade out a little farther', () => {
    // A gray that is lighter by 10, 30 and 45 lies 5, 15 and 22.5 from it as the kit counts: within 12, a quarter past it, and beyond one and a half times 12.
    const near = picture(5, [gray(100), gray(110), gray(130), gray(145), [100, 80, 100]]);
    expect([...colorMask(near, [100, 100, 100]).data]).toEqual([255, 255, 127, 0, 0]);
    expect([[...colorMask(near, '#646464', { apart: 24 }).data], [...colorMask(near, '#646464', 24).data]]).toEqual([[255, 255, 255, 255, 255], [255, 255, 255, 255, 255]]);
    // What covers half is there by half; what is clear has no color, and is what 'transparent' asks for.
    const seen = picture(3, [[100, 100, 100, 128], [100, 100, 100, 0], [100, 100, 100, 255]]);
    expect([[...colorMask(seen, '#646464').data], [...colorMask(seen, 'transparent').data]]).toEqual([[128, 0, 255], [127, 255, 0]]);
  });
  it('colorMask counts as the color step of the kit counts, pixel for pixel', () => {
    // The step reads its color as the middle one of the pixels round a spot: there they are all of one color here, and beside them they run away from it.
    const reds = picture(12, Array.from({ length: 144 }, (_, p) => { const x = p % 12, y = Math.floor(p / 12); return x < 5 && y < 5 ? [200, 30, 30] : [200 - x * 3, 30 + y * 4, 30 + (p % 7)]; }));
    const mine = colorMask(reds, [200, 30, 30], { apart: 20 }), kit = maskOf(reds).color([2, 2], { apart: 20, all: true });
    expect(new Set(mine.data).size).toBeGreaterThan(10);
    expect(mine.data).toEqual(kit.data);
  });
  it('colorMask refuses a color by its name, and a distance of nothing', () => {
    expect(() => colorMask(PHOTO, 'red')).toThrow("“red” is not a color here: write it as '#rrggbb', '#rgb' or [r, g, b] with numbers from 0 to 255.");
    expect(() => colorMask(PHOTO, '#ff0000', { apart: 0 })).toThrow('apart goes from 1 to 200, not 0. It is how far a color may lie from the one named and still be taken for it: 12 is near, 40 is loose.');
  });

  it('invert gives the other side of a mask, and the negative of a picture with its cover as it was', () => {
    expect([...invert(drawn('.-+#')).data]).toEqual([255, 155, 127, 0]);
    expect(rows(invert({ width: 3, height: 1, data: [0, 1, 0] }) as Mask)).toEqual(['#.#']);
    const cut = { ...picture(2, [[0, 64, 255, 255], [10, 20, 30, 40]]), left: 7, top: 9 }, made = invert(cut);
    expect([[...made.data], made.left, made.top]).toEqual([[255, 191, 0, 255, 245, 235, 225, 40], 7, 9]);
  });
  it('invert refuses what is neither', () => {
    expect(() => invert(5 as unknown as Mask)).toThrow('This is no picture, but 5.');
  });
});

describe('masks as sets', () => {
  it('union, intersect and subtract do what their names say', () => {
    expect(rows(union(TWO, OVER))).toEqual(['##......', '###.....', '........', '....##..', '....##..', '....#...']);
    expect(rows(intersect(TWO, OVER))).toEqual(['.#......', '.#......', '........', '........', '....#+..', '........']);
    expect(rows(subtract(TWO, OVER))).toEqual(['#.......', '#.......', '........', '....##..', '.....(127)..', '....#...']);
    expect([rows(union([TWO, OVER])), rows(union(TWO, OVER, [6, 0, 8, 1]))]).toEqual([rows(union(TWO, OVER)), ['##....##', '###.....', '........', '....##..', '....##..', '....#...']]);
    expect([rows(intersect(TWO, OVER, [0, 0, 8, 1])), rows(subtract(TWO, OVER, [0, 0, 8, 4]))]).toEqual([['.#......', '........', '........', '........', '........', '........'], ['........', '........', '........', '........', '.....(127)..', '....#...']]);
  });
  it('union leaves no seam where two soft rims meet, and one mask alone comes back as a new one', () => {
    expect([...union(new Mask(fill(3, 1, '#000000'), Uint8Array.of(255, 110, 0)), new Mask(fill(3, 1, '#000000'), Uint8Array.of(0, 145, 255))).data]).toEqual([255, 255, 255]);
    const alone = union(TWO);
    expect([rows(alone), alone === TWO, alone.data === TWO.data, rows(intersect(TWO))]).toEqual([rows(TWO), false, false, rows(TWO)]);
  });
  it('subtract takes away however much, where the mask method refuses', () => {
    expect(() => TWO.without(TWO)).toThrow('took 100 % of the mask away');
    expect(count(subtract(TWO, TWO))).toBe(0);
  });
  it('a picture and a grid count where a mask does', () => {
    const dot = picture(3, [[0, 0, 0, 0], [0, 0, 0, 255], [0, 0, 0, 0]]);
    expect([rows(union(dot, { width: 3, height: 1, data: [255, 0, 0] })), rows(intersect({ width: 3, height: 1, data: [1, 1, 0] }, dot)), rows(subtract({ width: 3, height: 1, data: [1, 1, 1] }, dot))]).toEqual([['##.'], ['.#.'], ['#.#']]);
  });
  it('the sets refuse no mask at all, a mask of another size and what is none', () => {
    expect(() => union()).toThrow('union needs a mask, as in union(mask, other).');
    expect(() => subtract(TWO)).toThrow('subtract needs what is to go, too: subtract(mask, other).');
    expect(() => union(TWO, undefined)).toThrow('union: one of the masks is undefined. Each is a mask, as mask(picture, …) gives one, or a place in the picture.');
    expect(() => intersect(TWO, drawn('##', '##'))).toThrow('intersect: the mask is 2 by 2 pixels and the picture 8 by 6. A mask goes with a picture of its own size: make it of this one, as mask(picture, …) does.');
    expect(() => union(TWO, [OVER, drawn('##', '##')])).toThrow('union: the mask is 2 by 2 pixels and the picture 8 by 6.');
    expect(() => subtract(TWO, 'the jar')).toThrow('subtract: a mask is what mask(picture, …), threshold or colorMask gave, a grid {width, height, data}, a box [left, top, right, bottom], an outline [[x, y], [x, y], [x, y], …] or a thing that was cut out of the picture; this is “the jar”.');
  });
});

describe('a mask is counted', () => {
  it('bounds gives the box around it, its size and its middle, and zeros when it is empty', () => {
    expect(bounds(TWO)).toEqual({ left: 0, top: 0, right: 6, bottom: 6, width: 6, height: 6, centerX: 3, centerY: 3 });
    expect(bounds(OVER)).toEqual({ left: 1, top: 0, right: 6, bottom: 5, width: 5, height: 5, centerX: 3.5, centerY: 2.5 });
    expect(bounds(drawn('....', '....'))).toEqual({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, centerX: 0, centerY: 0 });
    expect(Object.keys(bounds(TWO))).toEqual(['left', 'top', 'right', 'bottom', 'width', 'height', 'centerX', 'centerY']);
    // Of a picture, what is painted: wherever it lies on a canvas, the box counts its own pixels.
    const cut = { ...picture(4, Array.from({ length: 12 }, (_, p) => [0, 0, 0, p === 6 || p === 7 ? 200 : 0])), left: 30, top: 40 };
    expect([bounds(cut), bounds(fill(2, 2, 'transparent')).width, bounds({ width: 3, height: 2, data: [0, 0, 0, 0, 1, 0] }).centerX]).toEqual([{ left: 2, top: 1, right: 4, bottom: 2, width: 2, height: 1, centerX: 3, centerY: 1.5 }, 0, 1.5]);
  });
  it('bounds refuses a place that is no mask yet', () => {
    expect(() => bounds([0, 0, 2, 2] as unknown as Mask)).toThrow('bounds takes a mask, as mask(picture, …), threshold and colorMask give one, a grid {width, height, data} with one number for each pixel, or a picture, of which it takes what is painted; this is [0, 0, 2, 2]. mask(picture, place) makes a mask of a box or an outline.');
  });

  it('count gives its pixels, and coverage its share of the picture', () => {
    // Half a pixel more: 255 + 128 of 255 is 1.5, and 255 + 100 is 1.39.
    expect([count(TWO), count(drawn('#+..')), count(drawn('#-..')), count(drawn('....')), count(fill(3, 3, '#ff0000')), count(picture(2, [[0, 0, 0, 255], [0, 0, 0, 0]]))]).toEqual([9, 2, 1, 0, 9, 1]);
    expect([coverage(TWO), coverage(drawn('#+..')), coverage(drawn('....')), coverage(fill(3, 3, '#ff0000'))]).toEqual([9 / 48, 383 / 255 / 4, 0, 1]);
    const half = picture(2, [[0, 0, 0, 255], [0, 0, 0, 51]]);
    expect(coverage(half)).toBe(measure(half).filled);
  });
  it('count and coverage refuse what is no mask', () => {
    expect(() => count('x' as unknown as Mask)).toThrow('count takes a mask, as mask(picture, …), threshold and colorMask give one, a grid {width, height, data} with one number for each pixel, or a picture, of which it takes what is painted; this is “x”.');
    expect(() => coverage(Promise.resolve(TWO) as unknown as Mask)).toThrow('this is a promise: put `await` before it.');
  });

  it('components gives each piece that hangs together, the largest first', () => {
    const pieces = components(TWO, { min: 1 });
    expect(pieces).toEqual([{ box: { left: 4, top: 3, right: 6, bottom: 6 }, count: 5, center: [4.9, 4.3] }, { box: { left: 0, top: 0, right: 2, bottom: 2 }, count: 4, center: [1, 1] }]);
    expect(pieces.map((piece) => rows(piece.mask))).toEqual([['........', '........', '........', '....##..', '....##..', '....#...'], ['##......', '##......', '........', '........', '........', '........']]);
    expect([pieces[0]!.mask === pieces[0]!.mask, Object.keys(pieces[0]!), pieces[0]!.mask.data]).toEqual([true, ['box', 'count', 'center'], biggest(TWO).data]);
    // Pieces of fewer than 20 pixels are left out unless it is said otherwise.
    expect([components(TWO), components(TWO, 5).map((piece) => piece.count), components(TWO, { min: 0 }).length, components(drawn('....'))]).toEqual([[], [5], 2, []]);
  });
  it('components lets pixels that touch at a corner hang together, and a soft rim go with the piece next to it', () => {
    expect(components(drawn('#..', '.#.', '..#'), 1).map((piece) => piece.count)).toEqual([3]);
    const soft = components(drawn('##-.....', '##......', '........', '......-#'), 0);
    // 4 · 255 + 100 of 255 is 4.39 pixels; the weight of the smaller one lies at (6.5 · 100 + 7.5 · 255) / 355.
    expect(soft).toEqual([{ box: { left: 0, top: 0, right: 3, bottom: 2 }, count: 4, center: [1.13, 0.96] }, { box: { left: 6, top: 3, right: 8, bottom: 4 }, count: 1, center: [7.22, 3.5] }]);
    expect(soft.map((piece) => rows(piece.mask))).toEqual([['##-.....', '##......', '........', '........'], ['........', '........', '........', '......-#']]);
    expect(components(picture(3, [[0, 0, 0, 255], [0, 0, 0, 0], [0, 0, 0, 255]]), 1).map((piece) => piece.box.left)).toEqual([0, 2]);
  });
  it('components refuses an option it does not know, and fewer pixels than none', () => {
    expect(() => components(TWO, { least: 3 })).toThrow('“least” is no option of components: it knows min, as in components(mask, {min: 20}).');
    expect(() => components(TWO, -1)).toThrow('min goes from 0 to 1000000000, not -1. It is the fewest pixels a piece must have.');
  });
});

describe('the rim of a mask', () => {
  it('grow and shrink move it out and in, as the mask methods do', () => {
    expect([rows(grow(drawn('...#...'), 1)), rows(grow(drawn('...#...'), 2)), rows(grow(drawn('...#...'), { by: 1 }))]).toEqual([['..###..'], ['.#####.'], ['..###..']]);
    expect([rows(shrink(drawn('.#####.'), 1)), rows(shrink(drawn('.#####.'), 2)), rows(shrink(drawn('.#####.'), { by: 2 }))]).toEqual([['..###..'], ['...#...'], ['...#...']]);
    // Beside it a pixel is all there; at a corner, 0.7 of the way to it, half of one.
    expect(rows(grow(drawn('.....', '.....', '..#..', '.....', '.....'), 1))).toEqual(['.....', '.(127)#(127).', '.###.', '.(127)#(127).', '.....']);
    expect([grow(TWO, 2).data, shrink(TWO, 1).data]).toEqual([TWO.grow(2).data, TWO.shrink(1).data]);
    expect(rows(grow(picture(5, [0, 0, 255, 0, 0].map((cover) => [0, 0, 0, cover])), 1))).toEqual(['.###.']);
  });
  it('grow and shrink refuse to move it by nothing, and an option they do not know', () => {
    expect(() => grow(TWO, 0)).toThrow('grow(px) goes from 0.1 to 500, not 0.');
    expect(() => grow(TWO, { radius: 2 })).toThrow('“radius” is no option of grow: it knows by, as in grow(mask, 3).');
    expect(() => shrink(TWO, undefined)).toThrow('shrink(px) goes from 0.1 to 500, not undefined.');
    expect(() => shrink(TWO, { px: 2 })).toThrow('“px” is no option of shrink: it knows by, as in shrink(mask, 3).');
  });

  it('soften lets it fade to both sides', () => {
    // A mean over three, twice: 255 / 3 = 85 in the middle, two thirds and one third of that beside it.
    expect([[...soften(drawn('...#...'), 2).data], [...soften(drawn('...#...'), { by: 2 }).data]]).toEqual([[0, 28, 57, 85, 57, 28, 0], [0, 28, 57, 85, 57, 28, 0]]);
    expect(soften(TWO, 3).data).toEqual(TWO.soften(3).data);
  });
  it('soften refuses less than a pixel', () => {
    expect(() => soften(TWO, 0.5)).toThrow('soften(px) goes from 1 to 200, not 0.5.');
  });

  it('close fills a gap that is narrower than twice what it grows by', () => {
    expect([rows(close(drawn('..##.##..'), 1)), rows(close(drawn('...#...#...'), 1)), rows(close(drawn('...#...#...'), { by: 2 }))]).toEqual([['..#####..'], ['...#...#...'], ['...#####...']]);
    // Where the picture ends there is no rim to move back.
    expect(rows(close(drawn('.##.##.'), 1))).toEqual(['#######']);
    expect(close(TWO, 1).data).toEqual(TWO.grow(1).shrink(1).data);
  });
  it('close refuses more than the rim of a mask can move', () => {
    expect(() => close(TWO, 900)).toThrow('grow(px) goes from 0.1 to 500, not 900.');
  });

  /** Twelve by twelve, all there but for one pixel and for four in a square. */
  const HOLED = drawn(...Array.from({ length: 12 }, (_, y) => Array.from({ length: 12 }, (__, x) => ((x === 3 && y === 3) || (x >= 7 && x <= 8 && y >= 6 && y <= 7) ? '.' : '#')).join('')));
  it('fillHoles fills the small ones, or those up to a size that is given', () => {
    // 139 pixels: a hole of one is less than a hundredth of that, one of four is more.
    expect([count(HOLED), count(fillHoles(HOLED)), count(fillHoles(HOLED, 4)), count(fillHoles(HOLED, Infinity)), count(fillHoles(HOLED, { most: 0 }))]).toEqual([139, 140, 144, 144, 139]);
    expect([fillHoles(HOLED).data[3 * 12 + 3], fillHoles(HOLED).data[6 * 12 + 7], fillHoles(HOLED).data]).toEqual([255, 0, HOLED.fillHoles().data]);
    // A place that is open to the edge is no hole.
    expect(rows(fillHoles(drawn('###', '#.#', '#.#'), Infinity))).toEqual(['###', '#.#', '#.#']);
  });
  it('fillHoles makes a thing solid that was only half covered in places, and leaves its outline as soft', () => {
    const wide = 40, soft = new Uint8Array(wide * wide);
    for (let y = 0, p = 0; y < wide; y += 1) for (let x = 0; x < wide; x += 1, p += 1) { const far = Math.hypot(x - 20, y - 20); soft[p] = far < 14 ? (Math.hypot(x - 20, y - 18) < 3 ? 150 : 255) : far < 16 ? 160 : 0; }
    const given = new Mask({ width: wide, height: wide, left: 0, top: 0, data: new Uint8ClampedArray(wide * wide * 4) }, soft), filled = fillHoles(given, Infinity).data;
    expect(filled[18 * wide + 20]).toBe(255);
    expect(filled[20 * wide + 5]).toBe(160);
    expect(filled[0]).toBe(0);
    // A pane of glass that is half covered on purpose is larger than what is filled by itself.
    expect(fillHoles(given, 5).data[18 * wide + 20]).toBe(150);
  });
  it('fillHoles refuses a size below nothing', () => {
    expect(() => fillHoles(HOLED, -1)).toThrow('fillHoles(most) goes from 0 to Infinity, not -1.');
  });

  it('biggest keeps the largest piece, or the largest few', () => {
    expect([rows(biggest(TWO)), rows(biggest(TWO, 2)), rows(biggest(TWO, { many: 1 }))]).toEqual([['........', '........', '........', '....##..', '....##..', '....#...'], rows(TWO), rows(biggest(TWO))]);
    expect(biggest(TWO).data).toEqual(TWO.biggest().data);
  });
  it('biggest refuses to keep none', () => {
    expect(() => biggest(TWO, 0)).toThrow('biggest(many) goes from 1 to 1000, not 0.');
  });
});
