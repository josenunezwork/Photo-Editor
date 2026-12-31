import { describe, expect, it } from 'vitest';

import { laidOver, pastedIn } from '@/lib/automation/programBox/kit/linePieces';
import { Mask } from '@/lib/automation/programBox/kit/maskOf';
import type { Picture } from '@/lib/automation/programBox/kit/pictures';

import { OVER } from './pixelOver';

const { applyMask, composite, fade, multiply, opacity, screen } = OVER;
const picture = (width: number, height: number, bytes: readonly number[], left = 0, top = 0): Picture => ({ width, height, left, top, data: Uint8ClampedArray.from(bytes) });
const bytes = ({ data }: Picture): number[] => [...data];
const RED = [255, 0, 0, 255], BLUE = [0, 0, 255, 255], CLEAR = [0, 0, 0, 0];
/** A gray of 100 beside a gray of 200. */
const grays = (): Picture => picture(2, 1, [100, 100, 100, 255, 200, 200, 200, 255]);
/** One number for each of the two grays: all of the first, a fifth of the second. */
const fifth = (): Mask => new Mask(grays(), Uint8Array.from([255, 51]));
const blues = (left = 0, top = 0): Picture => picture(3, 2, Array.from({ length: 6 }, () => BLUE).flat(), left, top);

describe('composite', () => {
  it('lays the top on by its own alpha, and leaves what it was given as it was', () => {
    const base = grays(), top = picture(2, 1, [...RED, ...CLEAR]), made = composite(base, top);
    expect(bytes(made)).toEqual([...RED, 200, 200, 200, 255]);
    expect(bytes(composite(base, picture(2, 1, [0, 0, 0, 51, 0, 0, 0, 51])))).toEqual([80, 80, 80, 255, 160, 160, 160, 255]);
    expect(bytes(base)).toEqual(bytes(grays()));
    expect(bytes(top)).toEqual([...RED, ...CLEAR]);
    expect(made.data).not.toBe(base.data);
  });

  it('adds the alpha of two that are both clear in part, and mixes their colors by what is seen of each', () => {
    // 0.4 over 0.2 shows 0.52, of which the top has 0.4.
    expect(bytes(composite(picture(1, 1, [0, 0, 0, 51]), picture(1, 1, [255, 255, 255, 102])))).toEqual([196, 196, 196, 133]);
    expect(bytes(composite(picture(1, 1, CLEAR), picture(1, 1, [10, 20, 30, 128])))).toEqual([10, 20, 30, 128]);
  });

  it.each([
    ['multiply', [50, 100, 0, 255, 40, 40, 40, 255]],
    ['screen', [178, 255, 100, 255, 211, 211, 211, 255]],
    ['overlay', [100, 200, 0, 255, 167, 167, 167, 255]],
    ['darken', [100, 100, 0, 255, 51, 51, 51, 255]],
    ['lighten', [128, 255, 100, 255, 200, 200, 200, 255]],
    ['add', [228, 255, 100, 255, 251, 251, 251, 255]],
    ['difference', [28, 155, 100, 255, 149, 149, 149, 255]],
  ] as const)('mixes in the mode %s', (mode, wanted) => {
    expect(bytes(composite(grays(), picture(2, 1, [128, 255, 0, 255, 51, 51, 51, 255]), { mode }))).toEqual(wanted);
  });

  it('takes a color for the top, and a mask, a number or an opacity for how much of it', () => {
    expect(bytes(composite(grays(), '#000', fifth()))).toEqual([0, 0, 0, 255, 160, 160, 160, 255]);
    expect(bytes(composite(grays(), [0, 0, 0], 0.5))).toEqual([50, 50, 50, 255, 100, 100, 100, 255]);
    expect(bytes(composite(grays(), '#ff0000', { opacity: 0.25 }))).toEqual([139, 75, 75, 255, 214, 150, 150, 255]);
    expect(bytes(composite(grays(), '#000000', fifth(), { opacity: 0.5 }))).toEqual([50, 50, 50, 255, 180, 180, 180, 255]);
    expect(bytes(composite(grays(), '#000000', 0.5, { opacity: 0.5 }))).toEqual([75, 75, 75, 255, 150, 150, 150, 255]);
    expect(bytes(composite(grays(), [0, 0, 0, 51]))).toEqual([80, 80, 80, 255, 160, 160, 160, 255]);
    expect(bytes(composite(grays(), '#000', 0))).toEqual(bytes(grays()));
  });

  it('gives what the lines give on solid photos: a step through a mask, and a part put back in its place', () => {
    let seed = 11;
    const next = (): number => { seed = (seed * 16807) % 2147483647; return seed & 255; }, solidOf = (width: number, height: number): Picture => picture(width, height, Array.from({ length: width * height * 4 }, (_, n) => (n % 4 === 3 ? 255 : next())));
    const photo = solidOf(9, 7), made = solidOf(9, 7), cover = Uint8Array.from({ length: 63 }, next), part = solidOf(4, 3);
    expect(bytes(composite(photo, made, new Mask(photo, cover)))).toEqual(bytes(laidOver(photo, made, cover)));
    expect(bytes(composite(photo, part, { left: 3, top: 2 }))).toEqual(bytes(pastedIn(photo, part, { left: 3, top: 2 })));
  });

  it('lays a smaller top at left, top of the base, else where its own place says, and keeps the place of the base', () => {
    const last = [...Array.from({ length: 5 }, () => BLUE).flat(), ...RED], middle = [...Array.from({ length: 4 }, () => BLUE).flat(), ...RED, ...BLUE];
    expect(bytes(composite(blues(), picture(1, 1, RED), { left: 2, top: 1 }))).toEqual(last);
    expect(bytes(composite(blues(), picture(1, 1, RED, 1, 1)))).toEqual(middle);
    const moved = composite(blues(10, 20), picture(1, 1, RED, 11, 21));
    expect(bytes(moved)).toEqual(middle);
    expect([moved.left, moved.top]).toEqual([10, 20]);
    // A top of the size of the base lies on it, wherever it says it lies.
    expect(bytes(composite(grays(), picture(2, 1, [...RED, ...CLEAR], 40, 40)))).toEqual([...RED, 200, 200, 200, 255]);
  });

  it('cuts a top that reaches past the base at the edge of the base', () => {
    const two = picture(2, 1, [...RED, ...BLUE]);
    expect(bytes(composite(grays(), two, { left: 1 }))).toEqual([100, 100, 100, 255, ...RED]);
    expect(bytes(composite(grays(), two, { left: -1 }))).toEqual([...BLUE, 200, 200, 200, 255]);
    expect(bytes(composite(picture(1, 1, CLEAR), picture(3, 3, Array.from({ length: 9 }, (_, n) => [n, n, n, 255]).flat()), { left: -1, top: -1 }))).toEqual([4, 4, 4, 255]);
  });

  it('takes a mask of the size of the top, which goes where the top goes, and one of the size of the base, which stays', () => {
    const made = composite(blues(), picture(1, 1, RED), new Mask(picture(1, 1, RED), Uint8Array.from([51])), { left: 2, top: 1 });
    expect(bytes(made).slice(20)).toEqual([51, 0, 204, 255]);
    expect(bytes(made).slice(0, 20)).toEqual(bytes(blues()).slice(0, 20));
    expect(bytes(composite(blues(), picture(1, 1, RED), new Mask(blues(), Uint8Array.from([255, 255, 255, 255, 255, 51])), { left: 2, top: 1 }))).toEqual(bytes(made));
    expect(bytes(composite(blues(), picture(1, 1, RED), new Mask(blues(), Uint8Array.from([255, 255, 255, 255, 255, 0])), { left: 2, top: 1 }))).toEqual(bytes(blues()));
  });

  it('takes grids of a program\'s own code for a picture and for a mask', () => {
    const top = { width: 2, height: 1, data: [0, 0, 0, 255, 0, 0, 0, 255] }, shares = { width: 2, height: 1, data: [1, 0.2] };
    expect(bytes(composite(grays(), top as unknown as Picture, shares as unknown as Mask))).toEqual([0, 0, 0, 255, 160, 160, 160, 255]);
  });

  it('refuses what it does not know, with what is allowed', () => {
    expect(() => composite(grays(), '#fff', { mode: 'burn' as 'add' })).toThrow("mode is 'normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'add' or 'difference', not 'burn'.");
    expect(() => composite(grays(), '#fff', { alpha: 0.5 } as never)).toThrow('composite takes {opacity, mode, left, top} at the end, not alpha.');
    expect(() => composite(grays(), '#fff', { opacity: 50 })).toThrow('opacity goes from 0 to 1, not 50. It is a share');
    expect(() => composite(grays(), '#fff', 2)).toThrow('A number in the place of the mask goes from 0 to 1, not 2.');
    expect(() => composite(grays(), 'red')).toThrow("\"red\" is not a color here: write it as '#rrggbb'.");
    expect(() => composite(grays(), [255, 255, 255, 1])).toThrow("[255, 255, 255, 1] looks like shares from 0 to 1. Multiply them by 255, or write a color that dark as '#rrggbb'.");
    expect(() => composite(grays(), 'transparent')).toThrow('a clear top lays nothing over the base. To make a part of a picture clear, applyMask(picture, mask)');
    expect(() => composite(grays(), '#fff', { left: 1 })).toThrow('left and top place a picture, and a color covers the whole base. A mask says where the color goes.');
    expect(() => composite(grays(), picture(1, 1, RED), { left: 5 })).toThrow('the top would lie at left 5, top 0 of a base of 2 by 1, wholly beside it');
    expect(() => composite(grays(), '#fff', new Mask(picture(1, 1, RED), Uint8Array.from([255])))).toThrow('the mask is 1 by 1, and neither the base (2 by 1) nor the top (2 by 1) has that size.');
    expect(() => composite(grays(), '#fff', grays() as never)).toThrow('Not a picture: a mask has one number for each pixel, a picture has four.');
    expect(() => composite('photo.jpg' as never, '#fff')).toThrow('This is no picture, but the text');
  });
});

describe('multiply and screen', () => {
  it('are composite in that mode, for two pictures of one size or a picture and a color', () => {
    const top = picture(2, 1, [128, 255, 0, 255, 51, 51, 51, 255]);
    expect(bytes(multiply(grays(), top))).toEqual([50, 100, 0, 255, 40, 40, 40, 255]);
    expect(bytes(screen(grays(), top))).toEqual([178, 255, 100, 255, 211, 211, 211, 255]);
    expect(bytes(multiply(grays(), '#804000'))).toEqual([50, 25, 0, 255, 100, 50, 0, 255]);
    expect(bytes(screen(grays(), '#000000'))).toEqual(bytes(grays()));
  });

  it('refuse two sizes, and anything after the two', () => {
    expect(() => multiply(grays(), picture(1, 1, RED))).toThrow("multiply(one, other) takes two pictures of one size, and these are 2 by 1 and 1 by 1. composite(one, other, {mode: 'multiply', left, top})");
    expect(() => (screen as (...given: unknown[]) => unknown)(grays(), grays(), 0.5)).toThrow("screen(one, other) takes two pictures of one size, and nothing after them. With a mask or an opacity: composite(one, other, mask, {mode: 'screen', opacity}).");
  });
});

describe('opacity, fade and applyMask', () => {
  it('multiply the alpha and leave the colors', () => {
    const soft = picture(2, 1, [1, 2, 3, 200, 4, 5, 6, 255]);
    expect(bytes(opacity(soft, 0.5))).toEqual([1, 2, 3, 100, 4, 5, 6, 128]);
    expect(bytes(fade(soft, 0.25))).toEqual([1, 2, 3, 150, 4, 5, 6, 191]);
    expect(bytes(opacity(soft, 1))).toEqual(bytes(soft));
    expect(bytes(fade(soft, 1))).toEqual([1, 2, 3, 0, 4, 5, 6, 0]);
    expect(bytes(applyMask(soft, new Mask(soft, Uint8Array.from([51, 0]))))).toEqual([1, 2, 3, 40, 4, 5, 6, 0]);
    expect(bytes(applyMask(soft, { width: 2, height: 1, data: [255, 128] } as unknown as Mask))).toEqual([1, 2, 3, 200, 4, 5, 6, 128]);
    expect(bytes(soft)).toEqual([1, 2, 3, 200, 4, 5, 6, 255]);
  });

  it('keep the place of the picture', () => {
    const placed = picture(1, 1, RED, 7, 9);
    for (const made of [opacity(placed, 0.5), fade(placed, 0.5), applyMask(placed, new Mask(placed, Uint8Array.from([255])))]) expect([made.left, made.top]).toEqual([7, 9]);
  });

  it('refuse a share that is none, and a mask of another size', () => {
    expect(() => opacity(grays(), 2)).toThrow('opacity(picture, share): share goes from 0 to 1, not 2. It is what stays of the alpha: 0.5 leaves half of it.');
    expect(() => fade(grays(), -1)).toThrow('fade(picture, by): by goes from 0 to 1, not -1. It is what goes of the alpha: 0.25 leaves three quarters of it.');
    expect(() => applyMask(grays(), new Mask(picture(1, 1, RED), Uint8Array.from([255])))).toThrow('applyMask(picture, mask): the mask is 1 by 1 and the picture 2 by 1. A mask is as large as the picture it was made with');
    expect(() => applyMask(grays(), 0.5 as never)).toThrow('applyMask(picture, mask): the second is a mask, or a grid with one number for each pixel. Not 0.5.');
  });
});
