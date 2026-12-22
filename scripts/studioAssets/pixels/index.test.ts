import { describe, expect, it } from 'vitest';
import { AssetHold, markPhoto, trimAsset, type AssetHoldCode, type MarkOptions, type Raster } from './index';
import {
  chooseMark,
  validateArtwork,
  visibilityOptions,
  type ArtworkIdentity,
  type VisibilityOptions,
} from './visibility';
import { markPhoto as markPhoto2 } from './mark';
import type { Raster as Raster2 } from './contract';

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

describe('visibility', () => {
  const markPhoto = markPhoto2;
  type Raster = Raster2;
  const ids: [ArtworkIdentity, ArtworkIdentity] = [
    { variant: 'dark', name: 'operator-dark.png', sha256: 'd'.repeat(64) },
    { variant: 'light', name: 'operator-light.png', sha256: 'f'.repeat(64) },
  ];
  const options = { anchor: 'top-left' as const, inset: 0, opacity: 65 };
  const rule: VisibilityOptions = { minRatio: 1.6, regions: [
    { name: 'symbol', x: 0, y: 0, width: 16, height: 16 },
    { name: 'wordmark', x: 16, y: 0, width: 16, height: 16 },
  ] };
  function solid(width: number, height: number, gray: number): Raster {
    const data = new Uint8Array(width * height * 4);
    for (let i = 0; i < data.length; i += 4) data.set([gray, gray, gray, 255], i);
    return { width, height, data };
  }
  function art(gray: number): Raster {
    const image = solid(33, 16, gray);
    for (let y = 0; y < image.height; y++) image.data[(y * image.width + 32) * 4 + 3] = 0;
    return image;
  }
  const choose = (source: Raster, dark = art(0), light = art(255), opacity = 65) => chooseMark(source, dark, light, { ...options, opacity }, rule, ids);

  describe('supplied mark visibility', () => {
    it.each([[0, 'light'], [255, 'dark']] as const)('selects the qualifying supplied original over gray %i', (gray, variant) => {
      const source = solid(40, 24, gray), dark = art(0), light = art(255), before = source.data.slice();
      const evidence = choose(source, dark, light);
      expect(evidence.selectedArtwork?.variant).toBe(variant);
      expect(evidence.candidates.map(candidate => candidate.regions.map(region => region.corePixels))).toEqual([[256, 256], [256, 256]]);
      const result = markPhoto(source, variant === 'dark' ? dark : light, options);
      for (let y = 0; y < source.height; y++) for (let x = 0; x < source.width; x++) {
        const offset = (y * source.width + x) * 4;
        if (x >= 32 || y >= 16) expect(result.image.data.subarray(offset, offset + 4)).toEqual(before.subarray(offset, offset + 4));
      }
      expect(source.data).toEqual(before);
      const swapped = chooseMark(source, light, dark, options, rule, [ids[1], ids[0]]);
      expect(swapped.selectedArtwork).toEqual(evidence.selectedArtwork);
    });

    it('uses actual quantized output rather than unrounded compositing luminance', () => {
      const evidence = choose(solid(40, 24, 0));
      const byte = Math.round(255 * (1.055 * 0.65 ** (1 / 2.4) - 0.055));
      const quantizedLinear = ((byte / 255 + 0.055) / 1.055) ** 2.4;
      expect(evidence.candidates[1]!.score).toBeCloseTo((quantizedLinear + 0.05) / 0.05, 12);
      expect(evidence.candidates[1]!.score).not.toBeCloseTo((0.65 + 0.05) / 0.05, 6);
    });

    it('holds complementary disappearing whole regions, regardless of overall average', () => {
      const source = solid(40, 24, 0);
      for (let y = 0; y < 16; y++) for (let x = 16; x < 32; x++) source.data.set([255, 255, 255], (y * source.width + x) * 4);
      const evidence = choose(source);
      expect(evidence).toMatchObject({ selectedArtwork: null, reason: 'both-below-minimum' });
      expect(evidence.candidates.map(candidate => candidate.score)).toEqual([1, 1]);
    });

    it('ignores a tiny outlier but holds a region with 10 percent vanished support', () => {
      const source = solid(40, 24, 0), original = choose(source);
      source.data.set([255, 255, 255], 0);
      expect(choose(source).candidates[1]!.score).toBe(original.candidates[1]!.score);
      for (let i = 0; i < 26; i++) source.data.set([255, 255, 255], (Math.floor(i / 16) * source.width + i % 16) * 4);
      expect(choose(source)).toMatchObject({ selectedArtwork: null, reason: 'both-below-minimum' });
    });

    it('holds a qualifying absolute tie and ignores hidden RGB', () => {
      const dark = art(0), light = art(0);
      light.data.set([7, 80, 193, 0], 32 * 4);
      const evidence = choose(solid(40, 24, 255), dark, light);
      expect(evidence).toMatchObject({ selectedArtwork: null, reason: 'contrast-tie' });
      expect(evidence.candidates.every(candidate => candidate.eligible)).toBe(true);
      expect(evidence.candidates[0]!.score).toBe(evidence.candidates[1]!.score);
      expect(markPhoto(solid(40, 24, 255), dark, options).image).toEqual(markPhoto(solid(40, 24, 255), light, options).image);
    });

    it.each([
      [140, 239, 'contrast-tie', null, 0.02925779959915964],
      [143, 240, 'strongest-eligible-critical-region-score', 'dark', 0.031036496326343865],
    ] as const)('applies the absolute tie band on gray %i with light %i', (gray, lightGray, reason, selected, gap) => {
      const evidence = choose(solid(40, 24, gray), art(0), art(lightGray));
      expect(evidence.candidates.every(candidate => candidate.eligible)).toBe(true);
      expect(Math.abs(evidence.candidates[0]!.score! - evidence.candidates[1]!.score!)).toBeCloseTo(gap, 12);
      expect(evidence.reason).toBe(reason);
      expect(evidence.selectedArtwork?.variant ?? null).toBe(selected);
    });

    it('admits exact threshold equality and rejects a greater requested minimum', () => {
      const source = solid(40, 24, 0), score = choose(source).candidates[1]!.score!;
      expect(chooseMark(source, art(0), art(255), options, { ...rule, minRatio: score }, ids).selectedArtwork?.variant).toBe('light');
      expect(chooseMark(source, art(0), art(255), options, { ...rule, minRatio: score + 0.000001 }, ids).selectedArtwork).toBeNull();
    });

    it.each([0, 229])('holds all-transparent/translucent critical support at alpha %i', alpha => {
      const dark = art(0), light = art(255);
      for (let y = 0; y < 16; y++) for (let x = 16; x < 32; x++) {
        dark.data[(y * dark.width + x) * 4 + 3] = alpha;
        light.data[(y * light.width + x) * 4 + 3] = alpha;
      }
      expect(choose(solid(40, 24, 0), dark, light)).toMatchObject({ selectedArtwork: null, reason: 'insufficient-core-support' });
    });

    it('includes alpha 230 before opacity and requires 128 core pixels in each region', () => {
      const dark = art(0), light = art(255);
      for (let y = 0; y < 16; y++) for (let x = 16; x < 32; x++) {
        const alpha = y < 8 ? 230 : 229;
        dark.data[(y * dark.width + x) * 4 + 3] = alpha;
        light.data[(y * light.width + x) * 4 + 3] = alpha;
      }
      expect(choose(solid(40, 24, 0), dark, light).selectedArtwork?.variant).toBe('light');
      dark.data[(7 * dark.width + 31) * 4 + 3] = 229;
      light.data[(7 * light.width + 31) * 4 + 3] = 229;
      expect(choose(solid(40, 24, 0), dark, light).reason).toBe('insufficient-core-support');
    });

    it('holds low opacity and any transparent photo without assuming a backdrop', () => {
      expect(choose(solid(40, 24, 127), art(0), art(255), 1).selectedArtwork).toBeNull();
      const source = solid(40, 24, 0); source.data[source.data.length - 1] = 254;
      expect(choose(source)).toMatchObject({ reason: 'nonopaque-photo', selectedArtwork: null, candidates: [] });
      expect(choose(solid(10, 10, 0))).toMatchObject({ reason: 'placement-out-of-bounds', selectedArtwork: null });
    });

    it('reports the legacy coverage floor separately when regional contrast passes', () => {
      const source = solid(257, 100, 128), dark = solid(257, 100, 128), light = solid(257, 100, 128);
      for (let i = 3; i < dark.data.length; i += 4) { dark.data[i] = 1; light.data[i] = 1; }
      for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
        dark.data.set([0, 0, 0, 255], (y * dark.width + x) * 4);
        light.data.set([255, 255, 255, 255], (y * light.width + x) * 4);
      }
      const evidence = chooseMark(source, dark, light, options, { ...rule, regions: [rule.regions[0]!] }, ids);
      expect(evidence).toMatchObject({ reason: 'insufficient-visible-change', selectedArtwork: null });
      expect(evidence.candidates.every(candidate => candidate.score! >= rule.minRatio && candidate.visibleChangedPixels === 256)).toBe(true);
    });

    it('rejects geometry and alpha differences, including noncritical coverage', () => {
      expect(() => validateArtwork(art(0), solid(34, 16, 255), rule)).toThrow('logo-dimensions-mismatch');
      const light = art(255); light.data[32 * 4 + 3] = 255; light.data[3] = 0;
      expect(() => validateArtwork(art(0), light, rule)).toThrow('logo-alpha-grid-mismatch');
      expect(() => validateArtwork(art(0), art(255), { ...rule, regions: [{ name: 'outside', x: 30, y: 0, width: 4, height: 16 }] })).toThrow('critical-region-out-of-bounds');
    });

    it.each([
      { minRatio: NaN }, { minRatio: Infinity }, { minRatio: 1 }, { minRatio: 21.01 }, { extra: true },
      { regions: [] }, { regions: Array(9).fill(rule.regions[0]) },
      { regions: [rule.regions[0], rule.regions[0]] },
      { regions: [rule.regions[0], { ...rule.regions[1], x: 15 }] },
      { regions: [{ ...rule.regions[0], x: -1 }] }, { regions: [{ ...rule.regions[0], width: 0 }] },
      { regions: [{ ...rule.regions[0], y: 0.1 }] }, { regions: [{ ...rule.regions[0], name: '<script>' }] },
      { regions: [{ ...rule.regions[0], extra: 1 }] },
    ])('rejects invalid visibility configuration %j', change => {
      expect(() => visibilityOptions({ ...rule, ...change })).toThrow();
    });
  });
});
