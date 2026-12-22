import { describe, expect, it, vi } from 'vitest';

import { MAX_ARCHIVE_ENTRY_EXPANDED_BYTES } from '@/lib/platform/archiveLimits';
import { deepRasterAssetByteLength, encodeDeepRasterAsset } from '@/lib/project/deepRasterArchive';
import { createRasterLayer } from '@/model/Layer';
import openSource from '@/lib/image/open?raw';

import { deepSaveOptions, readProjectLayerDepth } from './documentDepth';

const layer = createRasterLayer({ name: 'Photo', width: 2, height: 1 });
const reader = (values: readonly number[]) => ({ readLayerHalfPixels: () => ({ width: 2, height: 1, data: new Uint16Array(values) }) });

describe('what Save offers the project file', () => {
  it('offers nothing for an 8-bit document, so its file is written as it always was', () => {
    expect(deepSaveOptions(reader([1, 2, 3, 4, 5, 6, 7, 8]), {}, vi.fn())).toEqual({});
  });

  it('offers a 16-bit document’s own values, unless every one of them is an 8-bit code already', () => {
    const between = deepSaveOptions(reader([0x3c00, 0x3801, 0, 0x3c00, 0x3c00, 0, 0, 0x3c00]), { bitDepth: 16 }, vi.fn());
    expect(between.readLayerDeepPixels!(layer)).toMatchObject({ format: 'rgba16f-half', width: 2, height: 1 });
    const codes = deepSaveOptions(reader([0x3c00, 0, 0, 0x3c00, 0, 0x3c00, 0, 0]), { bitDepth: 16 }, vi.fn());
    expect(codes.readLayerDeepPixels!(layer)).toBeNull();
    // A half-clear alpha no 8-bit code gives is a value to keep too.
    const alpha = deepSaveOptions(reader([0, 0, 0, 0x3801, 0, 0, 0, 0]), { bitDepth: 16 }, vi.fn());
    expect(alpha.readLayerDeepPixels!(layer)).not.toBeNull();
  });
});

describe('which stored 16-bit values a layer opens with', () => {
  const open = (values: readonly number[], eightBit: readonly number[] | null, format: 'rgba16f-half' | 'rgba16-srgb' = 'rgba16f-half') => {
    const unusable = vi.fn();
    const files = { 'layers/a.deep.bin': encodeDeepRasterAsset({ format, width: 2, height: 1, data: new Uint16Array(values) }) };
    const deep = readProjectLayerDepth({ files }, { deepRasterAsset: 'layers/a.deep.bin' }, () => eightBit && { data: new Uint8Array(eightBit) }, unusable);
    return { deep, told: unusable.mock.calls.length };
  };
  // 0x3801 is a hair over half: sRGB code 188, alpha code 128.
  const half = [0x3801, 0x3c00, 0, 0x3c00, 0x3801, 0, 0x3c00, 0x3801];
  const codes = [188, 255, 0, 255, 188, 0, 255, 128];

  it('hands back the exact values when they show what the 8-bit pixels show, a rounding step apart at most', () => {
    expect(open(half, codes)).toEqual({ deep: { format: 'rgba16f-linear', width: 2, height: 1, data: new Uint16Array(half) }, told: 0 });
    expect(open(half, [187, 254, 1, 255, 189, 1, 254, 127]).told).toBe(0);
    // Values over 1 are saved as 255, and a brighter-than-white layer is still the same picture.
    expect(open([0x4000, 0x3c00, 0, 0x3c00, ...half.slice(4)], [255, 255, 0, 255, ...codes.slice(4)]).told).toBe(0);
    // Colour nobody can see is not a difference.
    expect(open([0x3c00, 0, 0, 0, ...half.slice(4)], [0, 9, 200, 0, ...codes.slice(4)]).told).toBe(0);
    expect(open([32_896, 0, 65_535, 65_535, 0, 0, 0, 0], [128, 0, 255, 255, 0, 0, 0, 0], 'rgba16-srgb').deep?.format).toBe('rgba16-srgb');
  });

  it.each([
    ['not a number', [0x7e00, 0x3c00, 0, 0x3c00]],
    ['infinite', [0x7c00, 0x3c00, 0, 0x3c00]],
    ['an alpha far over 1', [0x3801, 0x3c00, 0, 0x7bff]],
    ['a negative alpha', [0x3801, 0x3c00, 0, 0xbc00]],
    ['another colour', [0x3801, 0x3c00, 0x3801, 0x3c00]],
    ['another alpha', [0x3801, 0x3c00, 0, 0x3801]],
  ])('uses the 8-bit pixels and says so when a value is %s', (_name, first) => {
    expect(open([...first, ...half.slice(4)], codes)).toEqual({ deep: null, told: 1 });
  });

  it('uses the 8-bit pixels when they could not be read to compare', () => {
    expect(open(half, null)).toEqual({ deep: null, told: 1 });
  });
});

it('opens in 16 bits only what one project file entry can hold in 16 bits', () => {
  expect(openSource).toContain('const MAX_DEEP_LAYER_BYTES = 512 * 1024 * 1024 - 16;');
  expect(MAX_ARCHIVE_ENTRY_EXPANDED_BYTES).toBe(512 * 1024 * 1024);
  expect(deepRasterAssetByteLength(1, 1)).toBe(8 + 16);
});
