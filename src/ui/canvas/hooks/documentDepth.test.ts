import { describe, expect, it, vi } from 'vitest';

import { MAX_ARCHIVE_ENTRY_EXPANDED_BYTES } from '@/lib/platform/archiveLimits';
import { deepRasterAssetByteLength } from '@/lib/project/deepRasterArchive';
import { createRasterLayer } from '@/model/Layer';
import openSource from '@/lib/image/open?raw';

import { deepSaveOptions } from './documentDepth';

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

it('opens in 16 bits only what one project file entry can hold in 16 bits', () => {
  expect(openSource).toContain('const MAX_DEEP_LAYER_BYTES = 512 * 1024 * 1024 - 16;');
  expect(MAX_ARCHIVE_ENTRY_EXPANDED_BYTES).toBe(512 * 1024 * 1024);
  expect(deepRasterAssetByteLength(1, 1)).toBe(8 + 16);
});
