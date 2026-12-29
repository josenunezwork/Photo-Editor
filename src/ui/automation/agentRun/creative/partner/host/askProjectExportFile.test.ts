import { expect, it, vi } from 'vitest';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { QUICK_EXPORT_PRESETS } from '@/lib/export/quickPresets';
import { askProjectExportFile } from './askProjectExportFile';

const mocks = vi.hoisted(() => ({ source: vi.fn(), encode: vi.fn(), decode: vi.fn() }));
vi.mock('@/ui/projects/projectEditExport', () => ({ projectEditExportFile: mocks.source }));
vi.mock('@/lib/export/exportFormats', () => ({ encodePixelsToBlob: mocks.encode }));
vi.mock('@/lib/image/pngDecoder', () => ({ canDecodePngWithoutColorConversion: () => true, decodePngPixels: mocks.decode }));
it.each(['shop', 'web'])('encodes the chosen edited source as a real %s preset JPEG with sRGB tagging enabled', async id => {
  const source = { type: 'image/png', arrayBuffer: async () => new ArrayBuffer(8) };
  mocks.source.mockResolvedValue(source);
  mocks.decode.mockResolvedValue({ width: 4000, height: 3000, data: new Uint8Array(0) });
  mocks.encode.mockResolvedValue(new Blob(['jpeg'], { type: 'image/jpeg' }));
  const preset = QUICK_EXPORT_PRESETS.find(item => item.id === id)!;
  const ref = { id: 'r', title: 'Product.png' } as LibraryDocumentRef;
  const actions = {} as CanvasActions;
  const file = await askProjectExportFile('p', ref, 'edited', preset, actions);
  expect(mocks.source).toHaveBeenLastCalledWith('p', ref, 'edited', actions, expect.any(Function), { untouched: true });
  expect(mocks.encode).toHaveBeenLastCalledWith(expect.objectContaining({ width: 4000, height: 3000 }), expect.objectContaining({
    format: 'jpeg', metadataPolicy: 'strip-all', flattenAlpha: true, matte: [255, 255, 255],
    ...(id === 'shop' ? { squareSize: 2000 } : { resize: { mode: 'long-edge', value: 2048 } }),
  }));
  expect(mocks.encode.mock.lastCall?.[1].omitColorProfile).toBeUndefined();
  expect(file).toMatchObject({ name: 'Product.jpg', type: 'image/jpeg' });
});
