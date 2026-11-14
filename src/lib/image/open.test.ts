import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ResourceManager } from '@/engine/ResourceManager';
import { uint8ArrayToArrayBuffer } from '@/lib/export/encode';
import { embedPngPixelDensity } from '@/lib/export/metadata';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeBlobToSrgbBitmap, decodeToDocument, decodeToLayer, imageColorProfileWarning, probePlacedImageSourceSize } from './open';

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

/**
 * Placement admits by probing the source size before any texture exists, and then
 * decodes the same file. Those were two separate `<img>` header loads of one file
 * per placed image; the probe token collapses them into one without letting a
 * caller-supplied number reach the decode geometry.
 */
describe('placed-image probe reuse', () => {
  function stubDecodeEnvironment() {
    let constructions = 0;

    vi.stubGlobal('Image', class CountingImageElement extends FakeImageElement {
      constructor() {
        super();
        constructions += 1;
      }
    });
    vi.stubGlobal('URL', { createObjectURL: () => 'blob:test', revokeObjectURL: vi.fn() });
    // Inert on the expected path — every arm below fits a 3 x 2 source into a
    // 2px limit, so the exact-PNG branch is never reached. It is stubbed so a
    // regression that mistakes the fitted size for the natural one fails on the
    // dimension assertion rather than on a missing global.
    vi.stubGlobal('ImageData', class {
      constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {}
    });
    const createBitmap = vi.fn(async () => ({ height: 1, width: 2 }));
    vi.stubGlobal('createImageBitmap', createBitmap);

    return { createBitmap, imageLoads: () => constructions };
  }

  /** 3 x 2 natural pixels, so a maxTextureSize of 2 fits it to 2 x 1. */
  function placedFile(name: string): File {
    return new File([uint8ArrayToArrayBuffer(minimalPng())], name, { type: 'image/png' });
  }

  it('decodes a placed file with a single header load when the admission probe is handed back', async () => {
    const { createBitmap, imageLoads } = stubDecodeEnvironment();
    const file = placedFile('placed.png');

    const probe = await probePlacedImageSourceSize(file, 2);

    expect(probe).toMatchObject({ file, width: 2, height: 1, source: { width: 3, height: 2 } });
    expect(imageLoads()).toBe(1);

    const { layer, warning } = await decodeToLayer(
      file, resourcesStub(), vi.fn(), { x: 0, y: 0 }, { maxTextureSize: 2, probe },
    );

    // The decode reused the admission probe rather than loading the header again,
    expect(imageLoads()).toBe(1);
    // and it still read the NATURAL size from the token, never the fitted one: the
    // resample target and the warning both stay 3 x 2 -> 2 x 1.
    expect(createBitmap).toHaveBeenCalledWith(expect.any(File), expect.objectContaining({ resizeWidth: 2, resizeHeight: 1 }));
    expect(warning).toContain('resized from 3 × 2 px to 2 × 1 px');
    expect(layer.size).toEqual({ w: 2, h: 1 });
  });

  it('re-probes when the token belongs to a different file', async () => {
    const { imageLoads } = stubDecodeEnvironment();
    const probe = await probePlacedImageSourceSize(placedFile('probed.png'), 2);

    expect(imageLoads()).toBe(1);

    await decodeToLayer(
      placedFile('unrelated.png'), resourcesStub(), vi.fn(), { x: 0, y: 0 }, { maxTextureSize: 2, probe },
    );

    // File identity is the whole safety argument for accepting dimensions from a
    // caller: a token for another file must not size this decode.
    expect(imageLoads()).toBe(2);
  });

  it('re-derives the texture fit from the live limit instead of the token', async () => {
    const { createBitmap, imageLoads } = stubDecodeEnvironment();
    const file = placedFile('unfitted.png');

    // Probed under a limit that needed no fit at all, then decoded under a smaller one.
    const probe = await probePlacedImageSourceSize(file, 1024);

    expect(probe).toMatchObject({ width: 3, height: 2, source: { width: 3, height: 2 } });

    const { warning } = await decodeToLayer(
      file, resourcesStub(), vi.fn(), { x: 0, y: 0 }, { maxTextureSize: 2, probe },
    );

    expect(imageLoads()).toBe(1);
    expect(createBitmap).toHaveBeenCalledWith(expect.any(File), expect.objectContaining({ resizeWidth: 2, resizeHeight: 1 }));
    expect(warning).toContain('resized from 3 × 2 px to 2 × 1 px');
  });
});

describe('colour-profile notice on open', () => {
  it('stays quiet for an sRGB or untagged photo', () => {
    expect(imageColorProfileWarning({ source: 'embedded', name: 'sRGB IEC61966-2.1' })).toBeNull();
    expect(imageColorProfileWarning({ source: 'embedded', name: 'sRGB built-in' })).toBeNull();
    expect(imageColorProfileWarning({ source: 'assumed', name: 'Display P3' })).toBeNull();
  });
  it('says in one plain sentence that a wider-gamut photo was converted', () => {
    expect(imageColorProfileWarning({ source: 'embedded', name: 'Display P3' })).toBe('This photo’s colours (Display P3) were converted to sRGB for editing.');
    expect(imageColorProfileWarning({ source: 'embedded', name: 'Adobe RGB (1998)' })).toContain('Adobe RGB (1998)');
  });
});
