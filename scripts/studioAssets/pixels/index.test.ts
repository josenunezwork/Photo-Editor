import { describe, expect, it } from 'vitest';
import { AssetHold, markPhoto, trimAsset, type AssetHoldCode, type MarkOptions, type Raster } from './index';

function solid(width: number, height: number, rgba = [0, 0, 0, 255]): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set(rgba, i);
  return { width, height, data };
}
function put(image: Raster, x: number, y: number, rgba: number[]): void {
  image.data.set(rgba, (y * image.width + x) * 4);
}
function pixel(image: Raster, x: number, y: number): number[] {
  return Array.from(image.data.subarray((y * image.width + x) * 4, (y * image.width + x + 1) * 4));
}
function hold(fn: () => unknown, code: AssetHoldCode): void {
  expect(fn).toThrow(AssetHold);
  try { fn(); } catch (error) { expect(error).toMatchObject({ name: 'AssetHold', code }); }
}
const native: MarkOptions = { anchor: 'top-left', inset: 0, opacity: 100 };

describe('straight RGBA trim', () => {
  it('retains alpha1 fringe and interior hidden RGB; discards exterior hidden RGB honestly', () => {
    const source = solid(7, 6, [12, 34, 56, 0]);
    put(source, 2, 1, [250, 30, 90, 1]); put(source, 4, 3, [9, 88, 220, 255]);
    const before = source.data.slice();
    const result = trimAsset(source, { padding: 1, canvas: { width: 8, height: 6 } });
    expect(result.sourceBox).toEqual({ x: 2, y: 1, width: 3, height: 3 });
    expect(result.placement).toEqual({ x: 2, y: 1, width: 3, height: 3 });
    expect(result.discardedTransparentPixels).toBe(33);
    expect(result.discardedHiddenRgbPixels).toBe(33);
    for (let y = 0; y < 6; y++) for (let x = 0; x < 8; x++) {
      expect(pixel(result.image, x, y)).toEqual(x >= 2 && x <= 4 && y >= 1 && y <= 3
        ? pixel(source, x, y) : [0, 0, 0, 0]);
    }
    expect(source.data).toEqual(before);
    expect(result.image.data.buffer).not.toBe(source.data.buffer);
  });

  it('maps a source offset into exact symmetric default padding with no resampling', () => {
    const source = solid(9, 7, [0, 0, 0, 0]);
    put(source, 6, 2, [11, 22, 33, 1]); put(source, 7, 4, [222, 111, 55, 254]);
    put(source, 6, 3, [99, 88, 77, 0]);
    const result = trimAsset(source, { padding: 2 });
    expect(result.image).toMatchObject({ width: 6, height: 7 });
    expect(result.sourceBox).toEqual({ x: 6, y: 2, width: 2, height: 3 });
    expect(result.placement).toEqual({ x: 2, y: 2, width: 2, height: 3 });
    for (let y = 0; y < 7; y++) for (let x = 0; x < 6; x++) {
      expect(pixel(result.image, x, y)).toEqual(x >= 2 && x < 4 && y >= 2 && y < 5
        ? pixel(source, x + 4, y) : [0, 0, 0, 0]);
    }
    expect(result.discardedHiddenRgbPixels).toBe(0);
  });

  it.each([[4, 4, 1, 1], [5, 5, 2, 2], [4, 5, 1, 2], [5, 4, 2, 1]])(
    'locks artboard parity %ix%i to offset %i,%i', (width, height, x, y) => {
      const result = trimAsset(solid(1, 1, [123, 45, 67, 1]), { padding: 1, canvas: { width, height } });
      expect(result.placement).toEqual({ x, y, width: 1, height: 1 });
      expect(pixel(result.image, x, y)).toEqual([123, 45, 67, 1]);
    });

  it('keeps content on every source edge and distinguishes transparent RGB from alpha', () => {
    const source = solid(3, 3, [255, 255, 255, 0]);
    put(source, 0, 0, [17, 18, 19, 1]); put(source, 2, 2, [0, 0, 0, 1]);
    const result = trimAsset(source, { padding: 0 });
    expect(result.image.data).toEqual(source.data);
    expect(result.discardedTransparentPixels).toBe(0);
    expect(result.discardedHiddenRgbPixels).toBe(0);
  });

  it('holds empty, opaque and impossible artboards instead of inferring a background', () => {
    hold(() => trimAsset(solid(2, 3, [200, 1, 200, 0]), { padding: 0 }), 'empty-asset');
    hold(() => trimAsset(solid(2, 3), { padding: 0 }), 'opaque-asset');
    const source = solid(2, 3, [1, 2, 3, 254]);
    hold(() => trimAsset(source, { padding: 2, canvas: { width: 5, height: 7 } }), 'canvas-too-small');
    hold(() => trimAsset(source, { padding: 2, canvas: { width: 6, height: 6 } }), 'canvas-too-small');
  });
});

describe('native logo source-over', () => {
  // Independent scalar expectations are authored outside the implementation, with the exact sRGB transfer curve.
  it.each([
    [[0, 0, 0, 255], [255, 255, 255, 255], 50, [188, 188, 188, 255]],
    [[0, 0, 0, 255], [255, 255, 255, 128], 50, [137, 137, 137, 255]],
    [[20, 70, 160, 255], [230, 125, 15, 128], 37.5, [110, 84, 146, 255]],
    [[0, 0, 0, 255], [255, 255, 255, 1], 100, [13, 13, 13, 255]],
  ])('matches independent linear-light oracle %#', (base, logo, opacity, expected) => {
    const result = markPhoto(solid(1, 1, base), solid(1, 1, logo), { ...native, opacity });
    expect(Array.from(result.image.data)).toEqual(expected);
    expect(result.visibleChangedPixels).toBe(1);
  });

  it.each([
    ['top-left', 1, 1], ['top-right', 5, 1], ['bottom-left', 1, 4], ['bottom-right', 5, 4],
  ] as const)('places %s at exact inset and protects every pixel outside alpha coverage', (anchor, x, y) => {
    const source = solid(9, 7, [12, 43, 89, 255]);
    const logo = solid(3, 2, [255, 0, 255, 0]);
    put(logo, 0, 0, [220, 140, 10, 255]); put(logo, 2, 1, [255, 255, 255, 1]);
    const before = source.data.slice(), originalLogo = logo.data.slice();
    const result = markPhoto(source, logo, { anchor, inset: 1, opacity: 100 });
    expect(result.placement).toEqual({ x, y, width: 3, height: 2 });
    expect(pixel(result.image, x, y)).toEqual([220, 140, 10, 255]);
    for (let py = 0; py < 7; py++) for (let px = 0; px < 9; px++) {
      if ((px === x && py === y) || (px === x + 2 && py === y + 1)) continue;
      expect(pixel(result.image, px, py)).toEqual(pixel(source, px, py));
    }
    expect(source.data).toEqual(before); expect(logo.data).toEqual(originalLogo);
  });

  it('copies Node Buffer views instead of mutating their shared backing bytes', () => {
    const backing = Buffer.from([9, 9, 0, 0, 0, 255, 7, 7]);
    const source = { width: 1, height: 1, data: backing.subarray(2, 6) };
    const result = markPhoto(source, solid(1, 1, [255, 255, 255, 255]), native);
    result.image.data[0] = 20;
    expect(Array.from(backing)).toEqual([9, 9, 0, 0, 0, 255, 7, 7]);
  });

  it('allows exact edge contact but holds clipping of even transparent logo borders', () => {
    const source = solid(3, 2), logo = solid(3, 2, [255, 255, 255, 255]);
    expect(markPhoto(source, logo, native).placement).toEqual({ x: 0, y: 0, width: 3, height: 2 });
    const wide = solid(4, 2, [255, 0, 0, 0]); put(wide, 1, 0, [255, 255, 255, 255]);
    for (const anchor of ['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const) {
      hold(() => markPhoto(source, wide, { ...native, anchor }), 'placement-out-of-bounds');
      hold(() => markPhoto(source, logo, { ...native, anchor, inset: 1 }), 'placement-out-of-bounds');
    }
  });

  it('holds nonopaque photos even outside the mark, empty logos and rounded no-ops', () => {
    const source = solid(4, 4); put(source, 3, 3, [0, 0, 0, 254]);
    hold(() => markPhoto(source, solid(1, 1, [255, 255, 255, 255]), native), 'nonopaque-photo');
    hold(() => markPhoto(solid(1, 1), solid(1, 1, [255, 255, 255, 0]), native), 'empty-mark');
    hold(() => markPhoto(solid(1, 1, [200, 100, 50, 255]), solid(1, 1, [200, 100, 50, 128]),
      { ...native, opacity: 37.5 }), 'no-realized-change');
    hold(() => markPhoto(solid(1, 1, [254, 254, 254, 255]), solid(1, 1, [255, 255, 255, 1]),
      { ...native, opacity: 1 }), 'no-realized-change');
  });

  it('locks the visibility floor at eight channel levels over at least one percent of coverage', () => {
    hold(() => markPhoto(solid(1, 1), solid(1, 1, [7, 0, 0, 255]), native), 'insufficient-visible-change');
    expect(markPhoto(solid(1, 1), solid(1, 1, [8, 0, 0, 255]), native).visibleChangedPixels).toBe(1);
    const mostlySame = solid(101, 1); put(mostlySame, 0, 0, [255, 255, 255, 255]);
    hold(() => markPhoto(solid(101, 1), mostlySame, native), 'insufficient-visible-change');
    put(mostlySame, 100, 0, [255, 255, 255, 255]);
    expect(markPhoto(solid(101, 1), mostlySame, native).visibleChangedPixels).toBe(2);
    const transparent = solid(101, 1, [255, 0, 255, 0]); put(transparent, 100, 0, [255, 255, 255, 255]);
    expect(markPhoto(solid(101, 1), transparent, native).visibleChangedPixels).toBe(1);
  });
});

describe('structural failures and resource holds', () => {
  it.each([-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])('rejects malformed integer %s as hard', bad => {
    expect(() => trimAsset(solid(1, 1), { padding: bad })).toThrow(TypeError);
    expect(() => markPhoto(solid(1, 1), solid(1, 1), { ...native, inset: bad })).toThrow(TypeError);
    expect(() => trimAsset({ width: bad, height: 1, data: new Uint8Array() }, { padding: 0 })).toThrow(TypeError);
  });
  it.each([0, 0.9, 100.1, NaN, Infinity])('rejects opacity %s without a row hold', opacity => {
    expect(() => markPhoto(solid(1, 1), solid(1, 1), { ...native, opacity })).toThrow(TypeError);
  });
  it('rejects malformed buffers, runtime options and zero dimensions as systemic', () => {
    expect(() => trimAsset({ width: 1, height: 1, data: new Uint8Array(3) }, { padding: 0 })).toThrow(TypeError);
    expect(() => trimAsset({ width: 0, height: 1, data: new Uint8Array() }, { padding: 0 })).toThrow(TypeError);
    expect(() => trimAsset(solid(1, 1), { padding: 0, canvas: { width: 0, height: 2 } })).toThrow(TypeError);
    expect(() => markPhoto(solid(1, 1), solid(1, 1), { ...native, anchor: 'centre' } as unknown as MarkOptions)).toThrow(TypeError);
    expect(() => markPhoto(solid(1, 1), solid(1, 1), null as unknown as MarkOptions)).toThrow(TypeError);
    expect(() => trimAsset({ width: 1, height: 1, data: new Uint8Array(new SharedArrayBuffer(4)) }, { padding: 0 })).toThrow(TypeError);
  });
  it('bounds source, mark and output allocation independently', () => {
    const source = solid(1, 1, [1, 2, 3, 1]);
    hold(() => trimAsset(solid(8193, 1), { padding: 0 }), 'resource-limit');
    hold(() => trimAsset(source, { padding: 4096 }), 'resource-limit');
    hold(() => trimAsset(source, { padding: 0, canvas: { width: 4001, height: 4000 } }), 'resource-limit');
    hold(() => trimAsset(source, { padding: Number.MAX_SAFE_INTEGER }), 'resource-limit');
    hold(() => markPhoto(solid(1, 1), solid(1, 8193), native), 'resource-limit');
    hold(() => markPhoto(solid(1, 1), solid(1, 1), { ...native, inset: Number.MAX_SAFE_INTEGER }), 'placement-out-of-bounds');
  });
});
