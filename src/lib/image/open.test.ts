import { afterEach, describe, expect, it, vi } from 'vitest';

import { TextureLimitError } from '@/lib/platform/gpuTextureLimits';
import type { ResourceManager } from '@/engine/ResourceManager';
import { uint8ArrayToArrayBuffer } from '@/lib/export/exportFormats';
import { embedPngPixelDensity } from '@/lib/export/metadata';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { SRGB_PROFILE, TIFF_PROFILE_NOT_APPLIED, UNMANAGED_PROFILE, summarizeIccProfile } from './colorProfile';
import { withoutRepeatedDepthNote } from './depthNoteOnce';
import { imageImportNoteCopy, imageResizeWarning } from './imageOpenCopy';
import { jpegCutAt } from './jpegWithoutEnd';
import { openedImageNotes } from './openDiagnosis';
import { rememberReducedBits, unseenLosses } from '@/lib/project/layersLeftOut';
import { createDocument } from '@/model/Document';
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
  it('does not claim a conversion for a damaged profile, which the browser leaves out', () => {
    const profile = (stated: number) => { const bytes = new Uint8Array(200); new DataView(bytes.buffer).setUint32(0, stated); bytes.set([0x61, 0x63, 0x73, 0x70], 36); return summarizeIccProfile(bytes); };
    const notApplied = 'This photo’s embedded color profile could not be applied; its colors are shown as sRGB.';
    expect([summarizeIccProfile(new Uint8Array(200)), profile(201)].map(imageColorProfileWarning)).toEqual([notApplied, notApplied]);
    expect(imageColorProfileWarning(profile(200))).toContain('were converted to sRGB');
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

  /** The real decode worker, run in this thread under the browser's rule: once it has ended, the bitmaps it drew are empty. */
  async function decodeWorkerHere(): Promise<{ running: boolean; replies: number }> {
    const state = { running: false, replies: 0 };
    const drawn: { readable: boolean }[] = [];
    class FakeBitmap {
      readable = true;
      constructor(readonly width: number, readonly height: number) {}
      close() { this.readable = false; }
    }
    const end = () => {
      state.running = false;
      for (const bitmap of drawn) bitmap.readable = false;
    };
    vi.stubGlobal('ImageBitmap', FakeBitmap);
    vi.stubGlobal('createImageBitmap', async () => new FakeBitmap(1, 1));
    vi.stubGlobal('OffscreenCanvas', class {
      constructor(readonly width: number, readonly height: number) {}
      getContext() { return { drawImage: () => undefined }; }
      transferToImageBitmap() {
        const bitmap = new FakeBitmap(this.width, this.height);
        drawn.push(bitmap);
        return bitmap;
      }
    });
    vi.stubGlobal('close', end);
    await import('./decode.worker');
    const inWorker = globalThis as unknown as { onmessage(event: { data: unknown }): void };
    vi.stubGlobal('Worker', class {
      onmessage: ((event: { data: unknown }) => void) | null = null;
      constructor() {
        state.running = true;
        vi.stubGlobal('postMessage', (data: unknown) => { state.replies += 1; this.onmessage?.({ data }); });
      }
      postMessage(data: unknown) { inWorker.onmessage({ data }); }
      terminate() { end(); }
    });
    return state;
  }

  it('keeps the full-size photo readable until it is on the canvas, and no worker after that', async () => {
    const worker = await decodeWorkerHere();
    const file = new File([uint8ArrayToArrayBuffer(jpegWithDimensions(8000, 6000))], 'mountain.jpg', { type: 'image/jpeg' });
    const { fullResolutionReady } = await decodeToDocument(file, resourcesStub(), vi.fn(), {
      progressive: true,
      uploadPreviewToLayer: (_, preview) => { expect(preview).toMatchObject({ width: 2048, readable: true }); },
    });

    const full = await fullResolutionReady;
    expect(full?.bitmap).toMatchObject({ width: 8000, height: 6000, readable: true });
    full!.close();
    expect(worker.running).toBe(false);
  });

  it('opens a photo that was decoded long before the click', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const worker = await decodeWorkerHere();
      const file = new File([uint8ArrayToArrayBuffer(jpegWithDimensions(640, 400))], 'sample.jpg', { type: 'image/jpeg' });
      warmImageOpen(file);
      await vi.waitFor(() => expect(worker.replies).toBe(1));
      await vi.advanceTimersByTimeAsync(10 * 60_000);

      const upload = vi.fn((_: string, photo: TexImageSource) => { expect(photo).toMatchObject({ readable: true }); });
      await decodeToDocument(file, resourcesStub(), upload, { maxTextureSize: 16_384 });
      expect(upload).toHaveBeenCalledOnce();
      expect(worker.running).toBe(false);
    } finally {
      vi.useRealTimers();
    }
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

  it('finds the brighter picture of an HDR photo wherever a camera marks it, and nothing in a photo without one', async () => {
    const notes = (content: string) => {
      const bytes = Uint8Array.from(content, (letter) => letter.charCodeAt(0));
      const file = { name: 'a', size: bytes.length, slice: (from?: number, to?: number) => ({ arrayBuffer: async () => bytes.slice(from, to).buffer }) };
      return openedImageNotes(file as unknown as File);
    };
    const [jpeg, avif, pixels] = ['\xff\xd8\xff\xe1', '\0\0\0\x10ftypavif\0\0\0\0', 'x'.repeat(600_000)];
    const android = `${jpeg}<x hdrgm:Version="1.0"/>`, iphone = `${jpeg}MPF\0${pixels}<x HDRGainMap:HDRGainMapVersion="1"/>`;
    for (const hdr of [android, iphone, `${avif}infe\x02\0\0\0\0\x03\0\0tmap`]) expect(await notes(hdr)).toEqual([imageImportNoteCopy.hdrLeftOut]);
    for (const plain of [jpeg + pixels, `${avif}mdat\0\0\x01\0tmap`]) expect(await notes(plain)).toEqual([]);
  });

  it('says each note on depth or brightness once a session, and every other note each time', async () => {
    const { firstFrameOnly, hdrLeftOut, keptAt16Bit, rawDeveloped, reducedTo8Bit } = imageImportNoteCopy;
    const all = [reducedTo8Bit(16, false), reducedTo8Bit(32, true), rawDeveloped, keptAt16Bit, hdrLeftOut, firstFrameOnly('a')].join(' ');
    expect(withoutRepeatedDepthNote(all)).toBe(all);
    expect(withoutRepeatedDepthNote(all)).toBe(firstFrameOnly('a'));

    // Dotted filenames survive first-picture note extraction, and truncated GIFs omit an inaccurate frame total.
    const gifFrame = [0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x4c, 1, 0];
    const gifHead = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 0, 1, 0, 0, 0, 0];
    const fullGif = new Uint8Array([...gifHead, ...gifFrame, ...gifFrame, 0x3b]);
    const truncatedGif = new Uint8Array([...gifHead, ...gifFrame, ...gifFrame]);
    const asFile = (name: string, bytes: Uint8Array) => ({
      name, size: bytes.length, slice: (from?: number, to?: number) => ({ arrayBuffer: async () => bytes.slice(from, to).buffer }),
    }) as unknown as File;
    const fullNotes = await openedImageNotes(asFile('anim.v1.gif', fullGif));
    expect(fullNotes).toEqual([firstFrameOnly('anim.v1.gif', 2)]);
    expect(await openedImageNotes(asFile('huge.gif', truncatedGif))).toEqual([firstFrameOnly('huge.gif')]);
    const doc = createDocument({ id: 'gif-note-doc', name: 'anim.v1.gif', width: 1, height: 1, layers: [], activeLayerId: null });
    rememberReducedBits(doc, null, fullNotes);
    expect(unseenLosses.get('gif-note-doc')?.firstPictureNote).toBe(firstFrameOnly('anim.v1.gif', 2));
    unseenLosses.delete('gif-note-doc');
  });
});

describe('where a JPEG was cut', () => {
  const table = [0xff, 0xc4, 0x00, 0x04, 0x01, 0x02];
  const scan = [0xff, 0xda, 0x00, 0x03, 0x01];
  // An escaped 0xff and a restart mark belong to the picture data.
  const data = [0x11, 0xff, 0x00, 0x22, 0xff, 0xd0, 0x33];
  const cutAt = (...parts: number[][]) => jpegCutAt(Uint8Array.from([0xff, 0xd8, ...parts.flat()]));

  it('keeps all picture data, and leaves out a table or mark the cut goes through', () => {
    const read = 2 + table.length + scan.length + data.length;
    expect(cutAt(table, scan, data)).toBe(read);
    expect(cutAt(table, scan, data, [0xff])).toBe(read);
    expect(cutAt(table, scan, data, table.slice(0, 5))).toBe(read);
    expect(cutAt(table, scan, data, table, scan, data)).toBe(2 + 2 * (read - 2));
  });

  it('says nothing about a JPEG with its end, one cut before its picture, or another kind of file', () => {
    expect(cutAt(table, scan, data, [0xff, 0xd9], [1, 2, 3])).toBeNull();
    expect(cutAt(table)).toBeNull();
    expect(cutAt(table.slice(0, 5))).toBeNull();
    expect(jpegCutAt(minimalPng())).toBeNull();
  });
});
