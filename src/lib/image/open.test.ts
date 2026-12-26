import { afterEach, describe, expect, it, vi } from 'vitest';

import { TextureLimitError } from '@/lib/platform/gpuTextureLimits';
import type { ResourceManager } from '@/engine/ResourceManager';
import { uint8ArrayToArrayBuffer } from '@/lib/export/exportFormats';
import { embedPngPixelDensity } from '@/lib/export/metadata';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { SRGB_PROFILE, TIFF_PROFILE_NOT_APPLIED, UNMANAGED_PROFILE } from './colorProfile';
import { imageImportNoteCopy, imageResizeWarning } from './imageOpenCopy';
import { decodeBlobToSrgbBitmap, decodeToDocument, decodeToLayer, imageColorProfileWarning, imageImportNotes, probePlacedImageSourceSize, releaseWarmedImageOpen, warmImageOpen } from './open';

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
  it.each([false, true])('refuses an injected 8192px limit before decoding or uploading an oversized automated source (progressive: %s)', async progressive => {
    const file = new File([uint8ArrayToArrayBuffer(minimalPng())], 'large.png', { type: 'image/png' });
    const decode = vi.fn();
    vi.stubGlobal('createImageBitmap', decode);
    const upload = vi.fn();
    const resources = resourcesStub();
    await expect(decodeToDocument(file, resources, upload, { maxTextureSize: 8192, allowTextureLimitResize: false,
      progressive, uploadPreviewToLayer: upload,
      probe: { file, width: 8192, height: 5461, source: { width: 8495, height: 5663 } },
    })).rejects.toThrow(TextureLimitError);
    expect(decode).not.toHaveBeenCalled();
    expect(upload).not.toHaveBeenCalled();
    expect(resources.createLayerSourceTexture).not.toHaveBeenCalled();
  });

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
    expect(result).toMatchObject({ resized: true, warning: imageResizeWarning('large', 3, 2, 2, 1) });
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
    expect(warning).toContain(imageResizeWarning('placed', 3, 2, 2, 1));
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
    expect(warning).toContain(imageResizeWarning('unfitted', 3, 2, 2, 1));
  });
});

describe('colour-profile notice on open', () => {
  it('stays quiet for an sRGB or untagged photo', () => {
    expect(imageColorProfileWarning({ source: 'embedded', name: 'sRGB IEC61966-2.1' })).toBeNull();
    expect(imageColorProfileWarning({ source: 'embedded', name: 'sRGB built-in' })).toBeNull();
    expect(imageColorProfileWarning({ source: 'assumed', name: 'Display P3' })).toBeNull();
    expect(imageColorProfileWarning(SRGB_PROFILE)).toBeNull();
    expect(imageColorProfileWarning(UNMANAGED_PROFILE)).toBeNull();
  });
  it('says in one plain sentence that a wider-gamut photo was converted', () => {
    expect(imageColorProfileWarning({ source: 'embedded', name: 'Display P3' })).toBe('This photo’s colors (Display P3) were converted to sRGB for editing.');
    expect(imageColorProfileWarning({ source: 'embedded', name: 'Adobe RGB (1998)' })).toContain('Adobe RGB (1998)');
  });
  it('warns in one plain sentence when a TIFF embedded profile could not be applied', () => {
    expect(imageColorProfileWarning({ source: 'unmanaged', name: TIFF_PROFILE_NOT_APPLIED }))
      .toBe('This photo’s embedded color profile could not be applied; its colors are shown as sRGB.');
  });
});

describe('hover warmup and progressive document open', () => {
  it.each([
    { width: 4, height: 3 },
    { width: 3, height: 4 },
  ])('reuses the browser size ($width × $height) when opening a small EXIF WebP', async size => {
    const imageLoads = vi.fn();
    vi.stubGlobal('Image', class extends FakeImageElement {
      override naturalWidth = size.width;
      override naturalHeight = size.height;

      override set src(value: string) {
        imageLoads();
        super.src = value;
      }
    });
    const bitmap = { ...size, close: vi.fn() };
    vi.stubGlobal('createImageBitmap', vi.fn(async () => bitmap));
    // A lossless 4 × 3 WebP with orientation 6 in the trailing EXIF chunk.
    const bytes = Buffer.from('UklGRlIAAABXRUJQVlA4WAoAAAAIAAAAAwAAAgAAVlA4TBEAAAAvA4AAAAdQxuKVpP+BiOh/AABFWElGGgAAAE1NACoAAAAIAAEBEgADAAAAAQAGAAAAAAAA', 'base64');
    const file = new File([bytes], 'turned.webp', { type: 'image/webp' });
    const upload = vi.fn();
    const uploadPreview = vi.fn();

    const opened = await decodeToDocument(file, resourcesStub(), upload, {
      progressive: true, uploadPreviewToLayer: uploadPreview,
    });

    expect(opened.document).toMatchObject(size);
    expect(opened.document.layers[0]?.size).toEqual({ w: size.width, h: size.height });
    expect(imageLoads).toHaveBeenCalledOnce();
    expect(uploadPreview).not.toHaveBeenCalled();
    expect(upload).toHaveBeenCalledWith(opened.document.layers[0]!.id, bitmap);
  });

  function jpegWithDimensions(width: number, height: number): Uint8Array {
    const bytes = new Uint8Array(15);
    const view = new DataView(bytes.buffer);
    bytes[0] = 0xff;
    bytes[1] = 0xd8;
    bytes[2] = 0xff;
    bytes[3] = 0xc0;
    view.setUint16(4, 9, false);
    bytes[6] = 8;
    view.setUint16(7, height, false);
    view.setUint16(9, width, false);
    bytes[11] = 3;
    bytes[13] = 0xff;
    bytes[14] = 0xda;
    return bytes;
  }

  it('consumes a warmed file open once without decoding a second time', async () => {
    const bitmap = { width: 640, height: 400 };
    const createBitmap = vi.fn(async () => bitmap);
    vi.stubGlobal('createImageBitmap', createBitmap);

    const file = new File([uint8ArrayToArrayBuffer(jpegWithDimensions(640, 400))], 'sample.jpg', {
      type: 'image/jpeg',
    });
    warmImageOpen(file);
    warmImageOpen(file);

    const upload = vi.fn();
    const opened = await decodeToDocument(file, resourcesStub(), upload, { maxTextureSize: 16_384 });
    expect(opened.document.width).toBe(640);
    expect(opened.document.height).toBe(400);
    expect(createBitmap).toHaveBeenCalledTimes(1);
    expect(upload).toHaveBeenCalledWith(expect.any(String), bitmap);
  });

  it('closes an unconsumed warmed bitmap when released and decodes fresh if opened later', async () => {
    class FakeBitmap {
      readonly close = vi.fn();
      constructor(readonly width: number, readonly height: number) {}
    }
    const first = new FakeBitmap(640, 400);
    const second = new FakeBitmap(640, 400);
    const createBitmap = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    vi.stubGlobal('ImageBitmap', FakeBitmap);
    vi.stubGlobal('createImageBitmap', createBitmap);

    const file = new File([uint8ArrayToArrayBuffer(jpegWithDimensions(640, 400))], 'sample.jpg', {
      type: 'image/jpeg',
    });
    warmImageOpen(file);
    releaseWarmedImageOpen(file);
    await vi.waitFor(() => expect(first.close).toHaveBeenCalledOnce());

    const upload = vi.fn();
    await decodeToDocument(file, resourcesStub(), upload, { maxTextureSize: 16_384 });
    expect(createBitmap).toHaveBeenCalledTimes(2);
    expect(upload).toHaveBeenCalledWith(expect.any(String), second);
  });

  it('publishes a 2048px preview at full document geometry first and resolves full resolution afterwards', async () => {
    const previewBitmap = { width: 2048, height: 1536, close: vi.fn() };
    const fullBitmap = { width: 8000, height: 6000, close: vi.fn() };
    const createBitmap = vi.fn()
      .mockResolvedValueOnce(previewBitmap)
      .mockResolvedValueOnce(fullBitmap);
    vi.stubGlobal('createImageBitmap', createBitmap);

    const file = new File([uint8ArrayToArrayBuffer(jpegWithDimensions(8000, 6000))], 'mountain.jpg', {
      type: 'image/jpeg',
    });
    const uploadFull = vi.fn();
    const uploadPreview = vi.fn();
    const result = await decodeToDocument(file, resourcesStub(), uploadFull, {
      maxTextureSize: 16_384,
      progressive: true,
      uploadPreviewToLayer: uploadPreview,
    });

    expect(result.document.width).toBe(8000);
    expect(result.document.height).toBe(6000);
    expect(uploadPreview).toHaveBeenCalledWith(result.document.layers[0]!.id, previewBitmap, 8000, 6000);
    expect(uploadFull).not.toHaveBeenCalled();
    expect(createBitmap).toHaveBeenCalledTimes(1);
    expect(createBitmap).toHaveBeenNthCalledWith(1, file, expect.objectContaining({
      resizeWidth: 2048,
      resizeHeight: 1536,
      resizeQuality: 'low',
    }));

    const full = await result.fullResolutionReady;
    expect(full).not.toBeNull();
    expect(full?.width).toBe(8000);
    expect(full?.height).toBe(6000);
    expect(full?.bitmap).toBe(fullBitmap);
    expect(createBitmap).toHaveBeenCalledTimes(2);
  });
});

/** A little-endian TIFF header: one IFD per page, each `[tag, type, count, value]` (SHORT=3, LONG=4), values inline. */
function syntheticTiff(pages: ReadonlyArray<ReadonlyArray<readonly [number, number, number, number]>>, { truncateAt }: { truncateAt?: number } = {}): Uint8Array {
  const ifdSize = (entries: number) => 2 + entries * 12 + 4;
  const bytes = new Uint8Array(8 + pages.reduce((sum, entries) => sum + ifdSize(entries.length), 0));
  const view = new DataView(bytes.buffer);
  bytes.set([0x49, 0x49, 0x2a, 0x00]);
  view.setUint32(4, 8, true);
  let at = 8;
  pages.forEach((entries, page) => {
    view.setUint16(at, entries.length, true);
    entries.forEach(([tag, type, count, value], index) => {
      const entry = at + 2 + index * 12;
      view.setUint16(entry, tag, true);
      view.setUint16(entry + 2, type, true);
      view.setUint32(entry + 4, count, true);
      if (type === 3) view.setUint16(entry + 8, value, true);
      else view.setUint32(entry + 8, value, true);
    });
    const next = at + ifdSize(entries.length);
    view.setUint32(at + 2 + entries.length * 12, page < pages.length - 1 ? next : 0, true);
    at = next;
  });
  return truncateAt === undefined ? bytes : bytes.slice(0, truncateAt);
}

const rgbPage = (bits = 8, extra: ReadonlyArray<readonly [number, number, number, number]> = []) => [
  [256, 3, 1, 3], [257, 3, 1, 2], [258, 3, 1, bits], [262, 3, 1, 2], ...extra,
] as const;

function pngHeader(bitDepth: number): Uint8Array {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  bytes.set([0, 0, 0, 3, 0, 0, 0, 2, bitDepth, 2], 16);
  return bytes;
}

describe('what an opened image lost on the way in', () => {
  async function openedWarning(bytes: Uint8Array, name: string, type: string, mode: 'open' | 'place' = 'open'): Promise<string | null> {
    const file = new File([uint8ArrayToArrayBuffer(bytes)], name, { type });
    const options = {
      probe: { file, width: 3, height: 2, source: { width: 3, height: 2 } },
      decodeSurface: async () => ({ bitmap: { width: 3, height: 2 } as unknown as ImageBitmap }),
    };
    if (mode === 'place') return (await decodeToLayer(file, resourcesStub(), vi.fn(), { x: 0, y: 0 }, options)).warning;
    return (await decodeToDocument(file, resourcesStub(), vi.fn(), options)).warning;
  }

  it('says once that only the first page of a multi-page TIFF opened', async () => {
    const warning = await openedWarning(syntheticTiff([rgbPage(), rgbPage(), rgbPage()]), 'scan.tif', 'image/tiff');
    expect(warning).toBe(imageImportNoteCopy.firstPageOnly('scan', 3));
    expect(warning).toBe('Only the first page of “scan” was opened; its other 2 pages were left out.');
  });

  it('does not count a reduced-resolution preview or mask as a page', () => {
    expect(imageImportNotes(syntheticTiff([rgbPage(), rgbPage(8, [[254, 4, 1, 1]])]), 'scan')).toEqual([]);
    expect(imageImportNotes(syntheticTiff([rgbPage(), rgbPage(8, [[254, 4, 1, 4]])]), 'scan')).toEqual([]);
    expect(imageImportNotes(syntheticTiff([rgbPage(), rgbPage(8, [[254, 4, 1, 1]]), rgbPage()]), 'scan'))
      .toEqual([imageImportNoteCopy.firstPageOnly('scan', 2)]);
  });

  it('says CMYK colors were approximated only when no color profile came with them', async () => {
    const cmyk = [[256, 3, 1, 3], [257, 3, 1, 2], [258, 3, 1, 8], [262, 3, 1, 5]] as const;
    expect(await openedWarning(syntheticTiff([cmyk]), 'print.tif', 'image/tiff')).toBe(imageImportNoteCopy.cmykApproximated);
    expect(imageImportNotes(syntheticTiff([[...cmyk, [34675, 7, 0, 0]]]), 'print')).toEqual([]);
  });

  it('says a 16-bit or 32-bit TIFF and a 16-bit PNG were reduced to 8 bits, for Open and Place alike', async () => {
    expect(await openedWarning(syntheticTiff([rgbPage(16)]), 'deep.tif', 'image/tiff')).toBe(imageImportNoteCopy.reducedTo8Bit(16, false));
    expect(imageImportNotes(syntheticTiff([rgbPage(32, [[339, 3, 1, 3]])]), 'hdr')).toEqual([imageImportNoteCopy.reducedTo8Bit(32, true)]);
    expect(await openedWarning(pngHeader(16), 'deep.png', 'image/png')).toBe(imageImportNoteCopy.reducedTo8Bit(16, false));
    expect(await openedWarning(pngHeader(16), 'deep.png', 'image/png', 'place')).toBe(imageImportNoteCopy.reducedTo8Bit(16, false));
    expect(imageImportNoteCopy.reducedTo8Bit(16, false)).toBe('This 16-bit image was reduced to 8 bits per channel for editing.');
  });

  it('stays quiet for an ordinary 8-bit TIFF or PNG and for a truncated or foreign header', async () => {
    expect(await openedWarning(syntheticTiff([rgbPage()]), 'plain.tif', 'image/tiff')).toBeNull();
    expect(await openedWarning(pngHeader(8), 'plain.png', 'image/png')).toBeNull();
    for (let cut = 0; cut < 40; cut += 1) {
      expect(() => imageImportNotes(syntheticTiff([rgbPage(16), rgbPage()], { truncateAt: cut }), 'x')).not.toThrow();
    }
    const loop = syntheticTiff([rgbPage(), rgbPage()]);
    new DataView(loop.buffer).setUint32(8 + 2 + 4 * 12 + 4 + 2 + 4 * 12, 8, true);
    expect(imageImportNotes(loop, 'loop')).toEqual([imageImportNoteCopy.firstPageOnly('loop', 2)]);
    expect(imageImportNotes(new Uint8Array([0xff, 0xd8, 0xff]), 'x')).toEqual([]);
  });

  it('notes Ultra HDR, Apple HDR secondary-JPEG MPF, and ISO 21496-1 tmap AVIF/HEIC gain maps without false positives', async () => {
    const { diagnoseImageFailure, openedImageNotes } = await import('./openDiagnosis');
    const makeSliceableFile = (bytes: Uint8Array, name: string, type: string) => {
      const made = new File([uint8ArrayToArrayBuffer(bytes)], name, { type });
      Object.defineProperty(made, 'slice', { value: (s?: number, e?: number) => ({ arrayBuffer: async () => bytes.slice(s, e).buffer }) });
      return made;
    };

    const xmp = new TextEncoder().encode('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta hdrgm:Version="1.0"/>');
    const len = xmp.length + 2;
    const jpeg = new Uint8Array(2 + 4 + xmp.length + 2);
    jpeg.set([0xff, 0xd8, 0xff, 0xe1, (len >> 8) & 0xff, len & 0xff], 0);
    jpeg.set(xmp, 6);
    jpeg.set([0xff, 0xd9], 6 + xmp.length);
    expect(await openedImageNotes(makeSliceableFile(jpeg, 'hdr.jpg', 'image/jpeg'))).toEqual([imageImportNoteCopy.gainMapLeftOut]);

    // Apple HDR JPEG: primary JPEG has MPF APP2 pointing to a trailing secondary JPEG with HDRGainMapVersion XMP.
    const secXmp = new TextEncoder().encode('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta HDRGainMapVersion="1"/>');
    const secLen = secXmp.length + 2;
    const secJpeg = new Uint8Array(2 + 4 + secXmp.length + 2);
    secJpeg.set([0xff, 0xd8, 0xff, 0xe1, (secLen >> 8) & 0xff, secLen & 0xff], 0);
    secJpeg.set(secXmp, 6);
    secJpeg.set([0xff, 0xd9], 6 + secXmp.length);
    // Primary: SOI(2) + APP2 MPF header(4 + 4='MPF\0' + TIFF(8 + 2 + 12 + 4 + 32 = 58) = 66) + SOS(4) + EOI(2) = 74 bytes.
    // TIFF starts at byte 10; secondary JPEG starts at byte 74 => relOffset = 64.
    const mpfBody = new Uint8Array(4 + 58);
    mpfBody.set([0x4d, 0x50, 0x46, 0x00], 0); // 'MPF\0'
    const mv = new DataView(mpfBody.buffer, 4);
    mpfBody.set([0x49, 0x49], 4); // 'II'
    mv.setUint16(2, 42, true);
    mv.setUint32(4, 8, true); // IFD at offset 8
    mv.setUint16(8, 1, true); // 1 entry
    mv.setUint16(10, 0xb002, true); // MPEntry
    mv.setUint16(12, 7, true); // UNDEFINED
    mv.setUint32(14, 32, true); // 2 entries * 16 bytes
    mv.setUint32(18, 26, true); // entries offset (8 + 2 + 12 + 4 = 26)
    mv.setUint32(22, 0, true); // next IFD
    // Entry 0 (primary) at offset 26; Entry 1 (gain map) at offset 42:
    mv.setUint32(42 + 4, secJpeg.length, true);
    mv.setUint32(42 + 8, 64, true); // tiffStart(10) + 64 = 74
    const mpfSegLen = mpfBody.length + 2;
    const appleJpeg = new Uint8Array(2 + 4 + mpfBody.length + 4 + 2 + secJpeg.length);
    appleJpeg.set([0xff, 0xd8, 0xff, 0xe2, (mpfSegLen >> 8) & 0xff, mpfSegLen & 0xff], 0);
    appleJpeg.set(mpfBody, 6);
    appleJpeg.set([0xff, 0xda, 0x00, 0x02, 0xff, 0xd9], 6 + mpfBody.length);
    appleJpeg.set(secJpeg, 6 + mpfBody.length + 6);
    expect(await openedImageNotes(makeSliceableFile(appleJpeg, 'apple-hdr.jpg', 'image/jpeg'))).toEqual([imageImportNoteCopy.gainMapLeftOut]);

    // ISO 21496-1 AVIF with `infe` v2 (`item_ID = 3`, `item_type = 'tmap'`).
    const ftyp = new Uint8Array([0, 0, 0, 16, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66, 0, 0, 0, 0]);
    const infeV2 = new Uint8Array([
      0, 0, 0, 21, 0x69, 0x6e, 0x66, 0x65, // size=21, 'infe'
      2, 0, 0, 0, // version=2, flags=0
      0, 3, // item_ID=3
      0, 0, // item_protection_index=0
      0x74, 0x6d, 0x61, 0x70, // 'tmap'
      0, // item_name='\0'
    ]);
    const avifTmap = new Uint8Array(ftyp.length + infeV2.length);
    avifTmap.set(ftyp, 0);
    avifTmap.set(infeV2, ftyp.length);
    expect(await openedImageNotes(makeSliceableFile(avifTmap, 'hdr.avif', 'image/avif'))).toEqual([imageImportNoteCopy.gainMapLeftOut]);

    // SDR AVIF with incidental `00 00 01 00 'tmap'` inside `mdat` must NOT trigger an HDR notice.
    const fakeMdat = new Uint8Array([0, 0, 0, 20, 0x6d, 0x64, 0x61, 0x74, 0, 0, 1, 0, 0x74, 0x6d, 0x61, 0x70, 0, 0, 0, 0]);
    const avifSdr = new Uint8Array(ftyp.length + fakeMdat.length);
    avifSdr.set(ftyp, 0);
    avifSdr.set(fakeMdat, ftyp.length);
    expect(await openedImageNotes(makeSliceableFile(avifSdr, 'sdr.avif', 'image/avif'))).toEqual([]);

    const cutJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
    const diagnosed = await diagnoseImageFailure(makeSliceableFile(cutJpeg, 'cut.jpg', 'image/jpeg'), new Error('decode failed'));
    expect(diagnosed.reason).toBe('damaged');
    expect(diagnosed.message).toContain('Copy or download it again');
  });
});
