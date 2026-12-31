import { describe, expect, it } from 'vitest';

import { fill, type Picture } from '@/lib/automation/programBox/kit/pictures';

import { pixelKit, pixelNames } from './pixelKit';

const px = pixelKit(() => null) as unknown as Readonly<Record<string, (...given: readonly unknown[]) => unknown>>;
const pic = (width: number, pixels: readonly (readonly number[])[], left = 0, top = 0): Picture => ({ width, height: pixels.length / width, left, top, data: Uint8ClampedArray.from(pixels.flat()) });
const at = ({ data, width }: Picture, x: number, y: number): number[] => [...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)];
const colorsOf = (of: Picture): number => new Set(Array.from({ length: of.width * of.height }, (_, p) => at(of, p % of.width, Math.floor(p / of.width)).join())).size;
const RED = [200, 40, 40, 255], BLUE = [40, 60, 200, 255], GRAY = [128, 128, 128, 255], CLEAR = [0, 0, 0, 0];
const RAMP = pic(64, Array.from({ length: 64 * 8 }, (_, p) => [(p % 64) * 4, (p % 64) * 4, (p % 64) * 4, 255]), 5, 6);

describe('a second word does what it says', () => {
  it('dominantColor gives the first of the main colors', () => {
    const photo = pic(4, [...Array.from({ length: 12 }, () => BLUE), ...Array.from({ length: 4 }, () => RED)]);
    expect(px['dominantColor']!(photo)).toEqual((px['dominantColors']!(photo) as unknown[])[0]);
    expect(px['dominantColor']!(photo)).toMatchObject({ share: 0.75 });
    expect(() => px['dominantColor']!(pic(2, [CLEAR, CLEAR]))).toThrow('nothing is painted there');
  });
  it('getPixel and pick count pixels', () => {
    const photo = pic(2, [RED, BLUE, GRAY, CLEAR]);
    expect(px['getPixel']!(photo, 1, 0)).toEqual(BLUE);
    expect(px['pick']!(photo, 0, 1)).toEqual(GRAY);
    expect(() => px['getPixel']!(photo, 2, 0)).toThrow('x is a whole number of pixels from 0 to 1 in this picture, not 2.');
    expect(() => px['getPixel']!(photo, 0.5, 0)).toThrow('colorAt(picture, 0.5, 0.5) takes shares of it.');
  });
  it('overlay and add lay on in their own mode, and add puts masks together', () => {
    const base = fill(2, 2, '#606060'), top = fill(2, 2, '#c08040');
    expect(px['overlay']!(base, top)).toEqual(px['composite']!(base, top, { mode: 'overlay' }));
    expect(px['overlay']!(base, top, 0.5)).toEqual(px['composite']!(base, top, 0.5, { mode: 'overlay' }));
    expect(px['overlay']!(base, top, { opacity: 0.3 })).toEqual(px['composite']!(base, top, { opacity: 0.3, mode: 'overlay' }));
    expect(() => px['overlay']!(base, top, { mode: 'screen' })).toThrow("px.composite(base, top, {mode: 'screen'})");
    expect(at(px['add']!(base, top) as Picture, 0, 0)).toEqual([255, 224, 160, 255]);
    const one = px['mask']!(base, [0, 0, 1, 1]), other = px['mask']!(base, [1, 1, 2, 2]);
    expect(px['add']!(one, other)).toEqual(px['union']!(one, other));
  });
  it('lab makes a color, and a color to rgb gives its three numbers', () => {
    expect(px['lab']!(50, 40, 20)).toBe(px['fromLab']!(50, 40, 20));
    expect(px['hslToRgb']!(0, 1, 0.5)).toEqual([255, 0, 0]);
    expect(px['labToRgb']!(100, 0, 0)).toEqual([255, 255, 255]);
  });
  it('polaroid has the wide lower border', () => {
    expect(px['polaroid']!(fill(100, 50, '#336699'))).toMatchObject({ width: 108, height: 70 });
    expect(px['polaroid']!(fill(100, 50, '#336699'), 10)).toMatchObject({ width: 120, height: 100 });
    expect(px['polaroid']!(fill(100, 50, '#336699'), { width: 10, bottom: 30 })).toMatchObject({ height: 90 });
  });
  it('highPass is the fine picture alone', () => {
    expect(px['highPass']!(RAMP, 2)).toEqual((px['splitDetail']!(RAMP, 2) as { fine: Picture }).fine);
  });
  it('quantize leaves so many colors, and dither mixes them in dots', () => {
    const flat = px['quantize']!(RAMP, 4) as Picture, dots = px['dither']!(RAMP, { colors: 2 }) as Picture;
    expect(flat).toMatchObject({ width: 64, height: 8, left: 5, top: 6 });
    expect(colorsOf(flat)).toBe(4);
    expect(px['limitColors']!(RAMP, 4)).toEqual(flat);
    expect(colorsOf(dots)).toBe(2);
    // Between its two colors the dots of a row change more often than the one step of a flat picture.
    expect(Array.from({ length: 63 }, (_, x) => Number(at(dots, x, 4)[0] !== at(dots, x + 1, 4)[0])).reduce((sum, one) => sum + one, 0)).toBeGreaterThan(3);
    expect(() => px['quantize']!(RAMP, 1)).toThrow('colors goes from 2 to 256, not 1.');
    expect(() => px['dither']!(RAMP, { many: 3 })).toThrow('knows no many');
  });
  it('scale is a factor, transparency takes away, and straighten turns back what leans', () => {
    expect(px['scale']!(RAMP, 0.5)).toMatchObject({ width: 32, height: 4 });
    expect(px['scale']!(RAMP, { width: 16 })).toMatchObject({ width: 16, height: 2 });
    expect(() => px['scale']!(RAMP, 800)).toThrow('A width in pixels goes to resize(picture, 800).');
    expect(at(px['transparency']!(fill(1, 1, '#336699'), 0.2) as Picture, 0, 0)[3]).toBe(204);
    const photo = fill(9, 5, '#336699');
    expect(px['straighten']!(photo)).toMatchObject({ width: 9, height: 5 });
    expect(px['straighten']!(photo, [[0, 0], [4, 0], [4, 4], [0, 4]], { width: 4, height: 4 })).toMatchObject({ width: 4, height: 4 });
  });
  it('is on no list, and a word that had another sense is gone', () => {
    const first = pixelNames(() => null);
    for (const name of ['dominantColor', 'getPixel', 'pick', 'overlay', 'add', 'polaroid', 'highPass', 'quantize', 'palettize', 'limitColors', 'dither', 'scale', 'straighten', 'hslToRgb', 'labToRgb', 'transparency', 'pill']) { expect(px[name], name).toBeTypeOf('function'); expect(first, name).not.toContain(name); }
    for (const gone of ['maskOut', 'flatten', 'pixels', 'grid', 'ssim', 'perceptualHash', 'minAreaRect', 'textOnPath']) expect(() => px[gone], gone).toThrow(`px has no “${gone}”.`);
    expect(() => px['quantise']).toThrow('Nearest: px.quantize.');
  });
});
