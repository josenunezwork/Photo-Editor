import { initializeCanvas } from 'ag-psd';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  createPhotoshopDocument,
  MAX_PHOTOSHOP_FILE_BYTES,
  PHOTOSHOP_MIME_TYPE,
  PhotoshopLimitError,
} from '@/lib/project/photoshop';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { loadCullFilePreview } from './cullFilePreview';

beforeAll(() => {
  initializeCanvas(
    () => {
      throw new Error('Unexpected canvas request in raw-image-data PSD test.');
    },
    (width, height) => ({
      colorSpace: 'srgb',
      data: new Uint8ClampedArray(width * height * 4),
      height,
      width,
    } as ImageData),
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('loadCullFilePreview canvas cleanup', () => {
  it('zeroes the temporary full-resolution canvas and closes the bitmap on return', async () => {
    const bitmap = { width: 6000, height: 4000, close: vi.fn() };
    vi.stubGlobal('createImageBitmap', vi.fn(async () => bitmap));
    const canvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => ({
        drawImage: vi.fn(),
        getImageData: vi.fn(() => ({ data: new Uint8ClampedArray([10, 20, 30, 255]) })),
      })),
    };
    vi.stubGlobal('document', { createElement: vi.fn(() => canvas) });

    const preview = await loadCullFilePreview(new File(['img'], 'photo.jpg', { type: 'image/jpeg' }));

    expect(preview).toEqual({
      width: 6000,
      height: 4000,
      data: new Uint8Array([10, 20, 30, 255]),
      previewKind: 'raster',
    });
    expect(canvas.width).toBe(0);
    expect(canvas.height).toBe(0);
    expect(bitmap.close).toHaveBeenCalledOnce();
  });

  it('zeroes the canvas and closes the bitmap when 2D context is unavailable or readback throws', async () => {
    const bitmap = { width: 4000, height: 3000, close: vi.fn() };
    vi.stubGlobal('createImageBitmap', vi.fn(async () => bitmap));
    const missingCtxCanvas = { width: 0, height: 0, getContext: vi.fn(() => null) };
    vi.stubGlobal('document', { createElement: vi.fn(() => missingCtxCanvas) });

    await expect(loadCullFilePreview(new File(['img'], 'no-ctx.jpg', { type: 'image/jpeg' }))).resolves.toBeNull();
    expect(missingCtxCanvas.width).toBe(0);
    expect(missingCtxCanvas.height).toBe(0);
    expect(bitmap.close).toHaveBeenCalledTimes(1);

    const throwingCanvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => ({
        drawImage: vi.fn(),
        getImageData: vi.fn(() => { throw new Error('canvas OOM'); }),
      })),
    };
    vi.stubGlobal('document', { createElement: vi.fn(() => throwingCanvas) });

    await expect(loadCullFilePreview(new File(['img'], 'oom.jpg', { type: 'image/jpeg' }))).rejects.toThrow('canvas OOM');
    expect(throwingCanvas.width).toBe(0);
    expect(throwingCanvas.height).toBe(0);
    expect(bitmap.close).toHaveBeenCalledTimes(2);
  });
});

describe('loadCullFilePreview PSD/PSB summary decoding', () => {
  it('uses readPhotoshopHandleSummary for multi-layer PSDs without decoding layers and returns the exact composite', async () => {
    const bottom = createRasterLayer({ name: 'Bottom', width: 8, height: 6 });
    const top = createRasterLayer({ name: 'Top', width: 8, height: 6, visible: false });
    const doc = createDocument({ name: 'Product', width: 8, height: 6, layers: [bottom, top], activeLayerId: top.id });
    const compositeData = new Uint8Array(8 * 6 * 4);
    for (let i = 0; i < compositeData.length; i += 4) {
      compositeData[i] = (i * 5) & 255;
      compositeData[i + 1] = (i * 11 + 17) & 255;
      compositeData[i + 2] = (i * 3 + 91) & 255;
      compositeData[i + 3] = 255;
    }
    const merged = { width: 8, height: 6, data: compositeData };
    const psd = createPhotoshopDocument({
      document: doc,
      readLayerPixels: (layer) => (layer.id === top.id
        ? { width: 8, height: 6, data: new Uint8Array(8 * 6 * 4).fill(12) }
        : merged),
      readMergedPixels: () => merged,
    });
    const file = new File([psd.data as Uint8Array<ArrayBuffer>], 'multi.psd', { type: PHOTOSHOP_MIME_TYPE });

    const photoshop = await import('@/lib/project/photoshop');
    const summarySpy = vi.spyOn(photoshop, 'readPhotoshopHandleSummary');
    const parseFileSpy = vi.spyOn(photoshop, 'parsePhotoshopFile');
    const parseBufferSpy = vi.spyOn(photoshop, 'parsePhotoshopBuffer');

    const preview = await loadCullFilePreview(file);
    expect(summarySpy).toHaveBeenCalledOnce();
    expect(parseFileSpy).not.toHaveBeenCalled();
    expect(parseBufferSpy).not.toHaveBeenCalled();
    expect(preview).toEqual({
      width: 8,
      height: 6,
      data: compositeData,
      previewKind: 'saved-composite',
    });
  });

  it('rejects oversized >512 MB PSD/PSB files before arrayBuffer() is called', async () => {
    for (const name of ['oversized.psd', 'oversized.psb']) {
      const arrayBuffer = vi.fn(async () => { throw new Error(`arrayBuffer should not run for ${name}`); });
      const oversized = {
        name,
        size: MAX_PHOTOSHOP_FILE_BYTES + 1,
        type: '',
        arrayBuffer,
      } as unknown as File;

      await expect(loadCullFilePreview(oversized)).rejects.toThrow(PhotoshopLimitError);
      expect(arrayBuffer).not.toHaveBeenCalled();
    }
  });
});
