import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ResourceManager } from '@/engine/ResourceManager';
import { uint8ArrayToArrayBuffer } from '@/lib/export/encode';
import { embedPngPixelDensity } from '@/lib/export/metadata';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeBlobToSrgbBitmap, decodeToDocument, decodeToLayer } from './open';

/** Real pixel payload: the production exact decoder now runs in the density test. */
function minimalPng(): Uint8Array {
  return encodeRgba8Png({ width: 3, height: 2, data: new Uint8Array(24) });
}

class FakeImageElement {
  decoding = '';
  naturalHeight = 2;
  naturalWidth = 3;
  onerror: (() => void) | null = null;
  onload: (() => void) | null = null;

  set src(_value: string) {
    queueMicrotask(() => this.onload?.());
  }
}

function resourcesStub(): ResourceManager {
  return {
    createLayerSourceTexture: vi.fn(),
    dispose: vi.fn(),
    disposeAll: vi.fn(),
  } as unknown as ResourceManager;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('file-open raster provenance', () => {
  it('keeps texture-limit resampling ahead of exact PNG decode', async () => {
    vi.stubGlobal('Image', FakeImageElement);
    vi.stubGlobal('ImageData', class {
      constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {}
    });
    vi.stubGlobal('URL', { createObjectURL: () => 'blob:test', revokeObjectURL: vi.fn() });
    const bitmap = { width: 2, height: 1 };
    const createBitmap = vi.fn(async () => bitmap);
    vi.stubGlobal('createImageBitmap', createBitmap);
    const upload = vi.fn();
    const result = await decodeToDocument(
      new File([uint8ArrayToArrayBuffer(minimalPng())], 'large.png', { type: 'image/png' }),
      resourcesStub(), upload, { maxTextureSize: 2 },
    );
    expect(result.document.width).toBe(2);
    expect(result.document.height).toBe(1);
    expect(createBitmap).toHaveBeenCalledWith(expect.any(File), expect.objectContaining({ resizeWidth: 2, resizeHeight: 1 }));
    expect(upload).toHaveBeenCalledWith(expect.any(String), bitmap);
  });

  it('normalizes archive-owned bitmaps into a closeable sRGB bitmap', async () => {
    class FakeBitmap {
      readonly close = vi.fn();

      constructor(readonly width: number, readonly height: number) {}
    }

    const decoded = new FakeBitmap(3, 2);
    const normalized = new FakeBitmap(3, 2);
    const createBitmap = vi.fn()
      .mockResolvedValueOnce(decoded)
      .mockResolvedValueOnce(normalized);
    vi.stubGlobal('ImageBitmap', FakeBitmap);
    vi.stubGlobal('createImageBitmap', createBitmap);
    const drawImage = vi.fn();
    const getContext = vi.fn(() => ({ drawImage }));
    const canvas = { getContext, height: 0, width: 0 };
    vi.stubGlobal('document', { createElement: vi.fn(() => canvas) });

    await expect(decodeBlobToSrgbBitmap(new Blob(['png']))).resolves.toBe(normalized);
    expect(createBitmap).toHaveBeenNthCalledWith(1, expect.any(Blob), expect.objectContaining({
      colorSpaceConversion: 'default',
      premultiplyAlpha: 'none',
    }));
    expect(getContext).toHaveBeenCalledWith('2d', { alpha: true, colorSpace: 'srgb' });
    expect(drawImage).toHaveBeenCalledWith(decoded, 0, 0, 3, 2);
    expect(decoded.close).toHaveBeenCalledOnce();
    expect(createBitmap).toHaveBeenNthCalledWith(2, canvas, expect.objectContaining({
      colorSpaceConversion: 'none',
      premultiplyAlpha: 'none',
    }));
  });

  it('normalizes browser-decoded profile output through an explicit sRGB surface', async () => {
    vi.stubGlobal('Image', FakeImageElement);
    const close = vi.fn();
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ close, height: 2, width: 3 })));
    vi.stubGlobal('URL', {
      createObjectURL: () => 'blob:test',
      revokeObjectURL: vi.fn(),
    });
    const drawImage = vi.fn();
    const getContext = vi.fn(() => ({ drawImage }));
    const canvas = { getContext, height: 0, width: 0 };
    vi.stubGlobal('document', { createElement: vi.fn(() => canvas) });
    const upload = vi.fn();

    await decodeToDocument(new File(['x'], 'profiled.png', { type: 'image/png' }), resourcesStub(), upload);

    expect(getContext).toHaveBeenCalledWith('2d', { alpha: true, colorSpace: 'srgb' });
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 3, 2);
    expect(close).toHaveBeenCalledOnce();
    expect(upload).toHaveBeenCalledWith(expect.any(String), canvas);
  });

  it('marks a document-opened file as embedded metadata without a live link', async () => {
    vi.stubGlobal('Image', FakeImageElement);
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ height: 2, width: 3 })));
    vi.stubGlobal('URL', {
      createObjectURL: () => 'blob:test',
      revokeObjectURL: vi.fn(),
    });
    const file = new File(['image bytes'], 'portrait.png', {
      lastModified: 1_725_000_000_000,
      type: 'image/png',
    });
    const result = await decodeToDocument(file, resourcesStub(), vi.fn());
    const provenance = result.document.layers[0]?.sourceProvenance;

    expect(provenance).toMatchObject({
      importMode: 'open',
      original: {
        name: 'portrait.png',
        type: 'image/png',
        byteSize: 11,
        lastModified: 1_725_000_000_000,
      },
      capabilities: {
        pixelStorage: 'embedded',
        originalFileBytes: 'not-retained',
        linkedFile: 'not-linked',
        refresh: 'reimport-required',
      },
    });
  });

  it('marks a placed file with place provenance and retains its placement offset', async () => {
    vi.stubGlobal('Image', FakeImageElement);
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ height: 2, width: 3 })));
    vi.stubGlobal('URL', {
      createObjectURL: () => 'blob:test',
      revokeObjectURL: vi.fn(),
    });
    const result = await decodeToLayer(
      new File(['x'], 'texture.webp', { type: 'image/webp' }),
      resourcesStub(),
      vi.fn(),
      { x: 12, y: 24 },
    );

    expect(result.layer.offset).toEqual({ x: 12, y: 24 });
    expect(result.layer.sourceProvenance).toMatchObject({
      importMode: 'place',
      original: { name: 'texture.webp', type: 'image/webp' },
      capabilities: { linkedFile: 'not-linked', refresh: 'reimport-required' },
    });
  });

  it('adopts the density an opened file declares and keeps the default when it declares none', async () => {
    const stubDecoders = () => {
      vi.stubGlobal('ImageData', class {
        constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {}
      });
      vi.stubGlobal('Image', FakeImageElement);
      vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ height: 2, width: 3 })));
      vi.stubGlobal('URL', { createObjectURL: () => 'blob:test', revokeObjectURL: vi.fn() });
    };

    stubDecoders();
    const scan = await decodeToDocument(
      new File([uint8ArrayToArrayBuffer(embedPngPixelDensity(minimalPng(), 300))], 'scan.png', { type: 'image/png' }),
      resourcesStub(),
      vi.fn(),
    );
    expect(scan.document.dpi).toBe(300);

    vi.unstubAllGlobals();
    stubDecoders();
    const untagged = await decodeToDocument(
      new File([uint8ArrayToArrayBuffer(minimalPng())], 'screenshot.png', { type: 'image/png' }),
      resourcesStub(),
      vi.fn(),
    );
    expect(untagged.document.dpi).toBe(72);
  });

  it('releases a newly allocated layer resource when upload fails', async () => {
    vi.stubGlobal('Image', FakeImageElement);
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ height: 2, width: 3 })));
    vi.stubGlobal('URL', {
      createObjectURL: () => 'blob:test',
      revokeObjectURL: vi.fn(),
    });
    const resources = resourcesStub();
    const uploadError = new Error('simulated upload failure');

    await expect(decodeToLayer(
      new File(['x'], 'broken.png', { type: 'image/png' }),
      resources,
      () => { throw uploadError; },
      { x: 0, y: 0 },
    )).rejects.toBe(uploadError);

    expect(resources.dispose).toHaveBeenCalledOnce();
  });
});
