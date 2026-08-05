import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ResourceManager } from '@/engine/ResourceManager';
import { uint8ArrayToArrayBuffer } from '@/lib/export/encode';
import { embedPngPixelDensity } from '@/lib/export/metadata';
import { decodeBlobToSrgbBitmap, decodeToDocument, decodeToLayer } from './open';

/** A structurally valid 1x1 PNG: signature, IHDR, IEND. No image data needed. */
function minimalPng(): Uint8Array {
  return Uint8Array.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
    0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89,
    0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44,
    0xae, 0x42, 0x60, 0x82,
  ]);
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
