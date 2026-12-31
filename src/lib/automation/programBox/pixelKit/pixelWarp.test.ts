import { describe, expect, it } from 'vitest';

import { Mask, maskOf } from '@/lib/automation/programBox/kit/maskOf';
import { fill, type Picture } from '@/lib/automation/programBox/kit/pictures';

import { WARP } from './pixelWarp';

const { corners, quadSize, unwarp, warp } = WARP;
type Point = [number, number];
const picture = (width: number, height: number, pixels: readonly (readonly number[])[], left = 0, top = 0): Picture => ({ width, height, left, top, data: Uint8ClampedArray.from(pixels.flat()) });
const at = ({ data, width }: Picture, x: number, y: number): number[] => [...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)];
const R = [255, 0, 0, 255], G = [0, 255, 0, 255], B = [0, 0, 255, 255], W = [255, 255, 255, 255], K = [0, 0, 0, 255], CLEAR = [0, 0, 0, 0];
const four = (): Picture => picture(2, 2, [R, G, B, W]);
/** A face that leans a little, and one whose right side is far away: less than half as long as its left. */
const FACE: Point[] = [[20, 10], [100, 18], [92, 80], [12, 70]], STEEP: Point[] = [[30, 20], [100, 35], [100, 60], [30, 80]];
/** Eight by eight: at the left the first column of four is white, at the right the first and the last row of four. */
const quarters = (): Picture => picture(8, 8, Array.from({ length: 64 }, (_, p) => (p % 8 < 4 ? (p % 4 === 0 ? W : K) : Math.floor(p / 8) % 4 % 3 === 0 ? W : K)));
const areaOf = (all: readonly Point[]): number => Math.abs(all.reduce((sum, [x, y], n) => { const [u, v] = all[(n + 1) % all.length]!; return sum + x * v - u * y; }, 0)) / 2;

describe('warp', () => {
  it('sets a picture into corners that lie on whole pixels, to the pixel', () => {
    const made = warp(four(), [[1, 1], [3, 1], [3, 3], [1, 3]], { width: 4, height: 4 });
    expect([made.width, made.height]).toEqual([4, 4]);
    for (let y = 0; y < 4; y += 1) for (let x = 0; x < 4; x += 1) expect(at(made, x, y)).toEqual(x >= 1 && x <= 2 && y >= 1 && y <= 2 ? at(four(), x - 1, y - 1) : CLEAR);
    expect([...warp(four(), [[0, 0], [2, 0], [2, 2], [0, 2]]).data]).toEqual([...four().data]);
    expect([...warp(picture(1, 1, [R]), [[0, 0], [2, 0], [2, 2], [0, 2]]).data]).toEqual([R, R, R, R].flat());
  });

  it('is just large enough for the corners without a size, and takes size and place of a picture', () => {
    const made = warp(four(), [[1, 1], [3, 1], [3, 3], [1, 3]]);
    expect([made.width, made.height, made.left, made.top]).toEqual([3, 3, 0, 0]);
    expect(at(made, 2, 2)).toEqual(W);
    const onPhoto = warp(four(), [[1, 1], [3, 1], [3, 3], [1, 3]], { ...fill(6, 5, '#000000'), left: 7, top: 8 });
    expect([onPhoto.width, onPhoto.height, onPhoto.left, onPhoto.top]).toEqual([6, 5, 7, 8]);
    expect(at(onPhoto, 1, 1)).toEqual(R);
    expect(at(onPhoto, 5, 4)).toEqual(CLEAR);
  });

  it('gives a pixel at the rim as much alpha as the face covers of it', () => {
    // Half a pixel to the right: the first and the last column are half inside.
    const made = warp(picture(1, 1, [R]), [[0.5, 0], [2.5, 0], [2.5, 2], [0.5, 2]]);
    expect([...made.data]).toEqual([[255, 0, 0, 128], R, [255, 0, 0, 128], [255, 0, 0, 128], R, [255, 0, 0, 128]].flat());
  });

  it('fills a leaning face with smooth edges: all the alpha together is its area', () => {
    const made = warp(fill(40, 30, '#ff0000'), FACE, { width: 120, height: 90 });
    let sum = 0, soft = 0;
    for (let p = 3; p < made.data.length; p += 4) { sum += made.data[p]! / 255; soft += Number(made.data[p]! > 0 && made.data[p]! < 255); }
    expect(Math.abs(sum - areaOf(FACE)) / areaOf(FACE)).toBeLessThan(0.005);
    expect(soft).toBeGreaterThan(200);
    expect(at(made, 55, 45)).toEqual(R);
    expect(at(made, 12, 12)).toEqual(CLEAR);
    expect(at(made, 100, 75)).toEqual(CLEAR);
  });

  it('reads a picture that is set in smaller at more than one place for each pixel: much smaller by the average, and fine stripes turn to an even gray', () => {
    // A quarter of the size: of each four by four pixels, a quarter is white at the left and half at the right.
    expect([...warp(quarters(), [[0, 0], [2, 0], [2, 2], [0, 2]]).data].filter((_, n) => n % 4 === 0)).toEqual([64, 128, 64, 128]);
    const stripes = picture(76, 8, Array.from({ length: 76 * 8 }, (_, p) => (p % 76 % 2 ? W : K))), made = warp(stripes, [[0, 0], [40, 0], [40, 8], [0, 8]]);
    // Read at one place each, they would come out as broad bands from nearly black to nearly white.
    for (let x = 1; x < 39; x += 1) expect(Math.abs(at(made, x, 4)[0]! - 128)).toBeLessThan(20);
    // What is clear in part stays so by the same share: read at two by two places, and at three by three where the far side of a face is a third as long.
    const soft = (width: number, height: number): Picture => picture(width, height, Array.from({ length: width * height }, () => [10, 20, 30, 100]));
    const smaller = warp(soft(76, 8), [[0, 0], [40, 0], [40, 8], [0, 8]]), away = warp(soft(60, 60), [[0, 0], [60, 20], [60, 40], [0, 60]]);
    for (let x = 0; x < 40; x += 1) expect(at(smaller, x, 4)).toEqual([10, 20, 30, 100]);
    for (const x of [5, 30, 50, 58]) expect(at(away, x, 30)).toEqual([10, 20, 30, 100]);
  });

  it('refuses corners that are no face, and a size in another form', () => {
    const flat = fill(8, 8, '#808080');
    expect(() => warp(flat, [[0, 0], [4, 0], [0, 4], [4, 4]])).toThrow('these corners cross each other, lie in one line or hold no pixel between them, so there is no face. Give them clockwise from the top left: top left, top right, bottom right, bottom left.');
    expect(() => warp(flat, [[0, 0], [0, 4], [4, 4], [4, 0]])).toThrow('these corners go round against the clock, which shows a picture from behind.');
    expect(() => warp(flat, [[0, 0], [0, 4], [4, 4]])).toThrow('warp(picture, corners, size): corners are four points, [[x, y], [x, y], [x, y], [x, y]], clockwise from the top left: top left, top right, bottom right, bottom left, in pixels from -30000 to 30000. Not [[0, 0], [0, 4], [4, 4]].');
    expect(() => warp(flat, [[0, 0], [4, 0], [4, 4], [0, 4]], [4, 4] as never)).toThrow('size is {width, height} in pixels, or a picture whose size is taken. Not [4, 4].');
    expect(() => warp(flat, [[0, 0], [4, 0], [4, 4], [0, 4]], { width: 4, height: 4, left: 2 } as never)).toThrow('size takes {width, height}, not left. Or give a picture, whose size is taken.');
    expect(() => warp(flat, [[-9, -9], [-4, -9], [-4, -4], [-9, -4]])).toThrow('these corners all lie left of 0 or above it, where the new picture begins, so nothing would show.');
    expect(() => warp(flat, [[9, 9], [14, 9], [14, 14], [9, 14]], { width: 5, height: 5 })).toThrow('these corners lie wholly beside a picture of 5 by 5, so nothing would show.');
  });
});

describe('unwarp', () => {
  it('lays the part between corners on whole pixels flat, to the pixel', () => {
    const nine = picture(3, 3, [R, R, R, R, G, B, R, W, [1, 2, 3, 255]]), made = unwarp(nine, [[1, 1], [3, 1], [3, 3], [1, 3]]);
    expect([made.width, made.height, made.left, made.top]).toEqual([2, 2, 0, 0]);
    expect([...made.data]).toEqual([G, B, W, [1, 2, 3, 255]].flat());
    expect([...unwarp(four(), [[0, 0], [2, 0], [2, 2], [0, 2]]).data]).toEqual([...four().data]);
    // A quarter turn: the corner that is named first becomes the top left.
    expect([...unwarp(four(), [[2, 0], [2, 2], [0, 2], [0, 0]]).data]).toEqual([G, W, R, B].flat());
  });

  it('gives the size that is asked for, and leaves clear what lies beside the picture', () => {
    const made = unwarp(fill(4, 4, '#0000ff'), [[0, 0], [4, 0], [4, 4], [0, 4]], { width: 2, height: 3 });
    expect([made.width, made.height]).toEqual([2, 3]);
    expect([...made.data]).toEqual(Array.from({ length: 6 }, () => B).flat());
    expect([...unwarp(picture(2, 2, [R, G, B, W]), [[1, 0], [3, 0], [3, 2], [1, 2]]).data]).toEqual([G, CLEAR, W, CLEAR].flat());
    // A quarter of its size is the average of each four by four pixels.
    expect([...unwarp(quarters(), [[0, 0], [8, 0], [8, 8], [0, 8]], { width: 2, height: 2 }).data].filter((_, n) => n % 4 === 0)).toEqual([64, 128, 64, 128]);
  });

  it.each([
    ['a face that leans a little', FACE, [[40, 30], [80, 28], [75, 62], [30, 58], [56, 45]]],
    ['a face with a far side', STEEP, [[45, 50], [70, 45], [88, 48]]],
  ] as const)('lays %s back where it was after it was laid flat, to within a pixel', (_name, face, marks) => {
    // Small bright squares on dark ground, inside the face.
    const corners = face.map(([x, y]): Point => [x, y]), photo = fill(120, 90, '#282828');
    for (const [mx, my] of marks) for (let y = my - 1; y <= my + 1; y += 1) for (let x = mx - 1; x <= mx + 1; x += 1) photo.data.set([250, 250, 250, 255], (y * photo.width + x) * 4);
    const flat = unwarp(photo, corners), back = warp(flat, corners, photo);
    expect([flat.width, flat.height]).toEqual([quadSize(corners).width, quadSize(corners).height]);
    expect([back.width, back.height]).toEqual([120, 90]);
    for (const [mx, my] of marks) {
      let weight = 0, x0 = 0, y0 = 0;
      for (let y = my - 6; y <= my + 6; y += 1) for (let x = mx - 6; x <= mx + 6; x += 1) { const light = at(back, x, y)[0]! - 40; weight += light; x0 += light * (x + 0.5); y0 += light * (y + 0.5); }
      expect(Math.hypot(x0 / weight - (mx + 0.5), y0 / weight - (my + 0.5))).toBeLessThan(0.1);
      // All of its light came back, in the same place.
      expect(Math.abs(weight - 9 * 210) / (9 * 210)).toBeLessThan(0.02);
    }
    // Away from the marks the ground is the ground, to the byte; outside of the face nothing is laid.
    expect(at(back, 60, 40)).toEqual([40, 40, 40, 255]);
    expect(at(back, 5, 5)).toEqual(CLEAR);
    expect(at(back, 110, 85)).toEqual(CLEAR);
  });

  it('brings a smooth picture back as it was, to a step or two of 255 in every pixel that lies all inside', () => {
    const photo = fill(120, 90, '#000000');
    for (let y = 0; y < 90; y += 1) for (let x = 0; x < 120; x += 1) photo.data.set([128 + 100 * Math.sin(x / 9) * Math.cos(y / 11), x * 2, y * 2, 255], (y * 120 + x) * 4);
    const was = [...photo.data], back = warp(unwarp(photo, FACE), FACE, photo);
    expect([...photo.data]).toEqual(was);
    let most = 0, inside = 0;
    for (let p = 0; p < 120 * 90; p += 1) if (back.data[p * 4 + 3] === 255) { inside += 1; for (let c = 0; c < 3; c += 1) most = Math.max(most, Math.abs(back.data[p * 4 + c]! - photo.data[p * 4 + c]!)); }
    expect(inside).toBeGreaterThan(areaOf(FACE) * 0.93);
    expect(most).toBeLessThanOrEqual(2);
  });

  it('refuses corners that lie beside the picture', () => {
    expect(() => unwarp(fill(10, 8, '#808080'), [[20, 20], [24, 20], [24, 24], [20, 24]])).toThrow('unwarp(picture, corners, size): these corners lie wholly beside the picture, which goes from 0, 0 to 10, 8, so the flat part would be clear all over.');
    expect(() => unwarp(fill(10, 8, '#808080'), [[0, 0], [4, 0], [4, 4], [0, 4]], { width: 0, height: 4 })).toThrow('unwarp(picture, corners, size): width of size goes from 1 to 30000, not 0. It is the size of the new picture in pixels.');
  });
});

describe('corners', () => {
  it('finds the four corners of a mask, clockwise from the top left', () => {
    const sheet = fill(10, 8, '#808080');
    expect(corners(maskOf(sheet, [2, 1, 7, 5]))).toEqual([[2, 1], [7, 1], [7, 5], [2, 5]]);
    expect(corners({ width: 4, height: 4, data: [0, 0, 0, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255, 255, 0] } as unknown as Mask)).toEqual([[1, 1], [3, 1], [3, 4], [1, 4]]);
    const found = corners(maskOf(fill(400, 300, '#808080'), [[100, 50], [300, 100], [250, 250], [50, 200]]));
    [[100, 50], [300, 100], [250, 250], [50, 200]].forEach(([x, y], n) => { expect(Math.hypot(found[n]![0] - x!, found[n]![1] - y!)).toBeLessThan(1); });
  });

  it('finds them in a picture that is painted in a part only', () => {
    const cutOut = picture(6, 7, Array.from({ length: 42 }, (_, p) => (p % 6 >= 2 && p % 6 < 5 && p >= 12 && p < 36 ? R : CLEAR)));
    expect(corners(cutOut)).toEqual([[2, 2], [5, 2], [5, 6], [2, 6]]);
  });

  it('refuses a shape that is round, empty or all of the picture', () => {
    const sheet = fill(60, 60, '#808080'), round = Array.from({ length: 40 }, (_, n) => [30 + 20 * Math.cos(n / 20 * Math.PI), 30 + 20 * Math.sin(n / 20 * Math.PI)]);
    expect(() => corners(maskOf(sheet, round))).toThrow('corners(maskOrPicture): this shape is empty or far from four-cornered: a face has four straight sides and fills what lies between them. Give its corners yourself, clockwise from the top left');
    expect(() => corners(maskOf(sheet))).toThrow('this shape is empty or far from four-cornered');
    expect(() => corners(sheet)).toThrow('this picture is painted all over, so it shows no shape but its own frame of 60 by 60. Give the mask of the face, or the face cut out on clear ground.');
  });
});

describe('quadSize', () => {
  it('is the longer one of each two sides that lie across from each other', () => {
    expect(quadSize([[0, 0], [4, 0], [4, 3], [0, 3]])).toEqual({ width: 4, height: 3 });
    // The top is 10 long and the bottom 6; both sides are the root of 4 and 36.
    expect(quadSize([[0, 0], [10, 0], [8, 6], [2, 6]])).toEqual({ width: 10, height: 6 });
    expect(quadSize([[3, 0], [6, 4], [3, 8], [0, 4]])).toEqual({ width: 5, height: 5 });
  });

  it('refuses what is not four corners in their order', () => {
    expect(() => quadSize([[0, 0], [1, 1]])).toThrow('quadSize(corners): corners are four points');
    expect(() => quadSize([[0, 0], [4, 0], [4, 4], [0, Number.NaN]])).toThrow('quadSize(corners): corners are four points');
    expect(() => quadSize([[0, 0], [0, 3], [4, 3], [4, 0]])).toThrow('quadSize(corners): these corners go round against the clock');
  });
});
