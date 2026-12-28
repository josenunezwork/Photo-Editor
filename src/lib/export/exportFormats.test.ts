import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';

import { extractImageDensityFromBytes } from '@/lib/image/density';

import { EXPORT_DELIVERY_COPY } from './exportDeliveryCopy';
import { setJpegWasmSourceForTests } from './jpegWasmEncode';
import {
  blobMatchesExportFormat,
  canonicalExportFileName,
  encodePixelsToBlob,
  exportExtension,
  exportFileNameDraft,
  exportMimeType,
  imageDataToMask,
  isAvifExportSupported,
  maskDataToPixels,
  saveTextFile,
  uint8ArrayToArrayBuffer,
  type EncodeOptions,
} from './exportFormats';

const TEST_JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x01, 0x02, 0xff, 0xd9]);
const TEST_PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89,
  0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44,
  0xae, 0x42, 0x60, 0x82,
]);

function byteSequenceOffset(haystack: Uint8Array, needle: Uint8Array, start = 0): number {
  outer: for (let offset = start; offset <= haystack.byteLength - needle.byteLength; offset += 1) {
    for (let index = 0; index < needle.byteLength; index += 1) {
      if (haystack[offset + index] !== needle[index]) {
        continue outer;
      }
    }
    return offset;
  }

  return -1;
}

function pdfObjectStream(bytes: Uint8Array, objectNumber: number): Uint8Array {
  const encoder = new TextEncoder();
  const objectOffset = byteSequenceOffset(bytes, encoder.encode(objectNumber.toString() + ' 0 obj\n'));
  expect(objectOffset).toBeGreaterThanOrEqual(0);
  const streamMarker = byteSequenceOffset(bytes, encoder.encode('stream\n'), objectOffset);
  expect(streamMarker).toBeGreaterThan(objectOffset);
  const dictionary = new TextDecoder('latin1').decode(bytes.subarray(objectOffset, streamMarker));
  const length = Number(/\/Length (\d+)/.exec(dictionary)?.[1] ?? -1);
  expect(length).toBeGreaterThanOrEqual(0);
  const dataOffset = streamMarker + encoder.encode('stream\n').byteLength;
  return bytes.slice(dataOffset, dataOffset + length);
}

interface MockCanvasRecord {
  alpha: boolean | undefined;
  canvas: OffscreenCanvas;
  context: OffscreenCanvasRenderingContext2D;
}

function installCanvasMocks(scaledPixels: Uint8ClampedArray, encodedBytes = TEST_JPEG): {
  convertCalls: Array<{ quality: number | undefined; type: string | undefined }>;
  records: MockCanvasRecord[];
} {
  const records: MockCanvasRecord[] = [];
  const convertCalls: Array<{ quality: number | undefined; type: string | undefined }> = [];

  class MockImageData {
    readonly colorSpace = 'srgb' as const;

    constructor(
      readonly data: Uint8ClampedArray,
      readonly width: number,
      readonly height: number,
    ) {}
  }

  class MockOffscreenCanvas {
    readonly context: OffscreenCanvasRenderingContext2D;

    constructor(readonly width: number, readonly height: number) {
      this.context = {
        drawImage: vi.fn(),
        getImageData: vi.fn(() => new MockImageData(scaledPixels, width, height) as unknown as ImageData),
        imageSmoothingEnabled: false,
        imageSmoothingQuality: 'low',
        putImageData: vi.fn(),
      } as unknown as OffscreenCanvasRenderingContext2D;
    }

    getContext(_contextId: '2d', options?: CanvasRenderingContext2DSettings): OffscreenCanvasRenderingContext2D {
      records.push({
        alpha: 'alpha' in (options ?? {}) ? Boolean(options?.alpha) : undefined,
        canvas: this as unknown as OffscreenCanvas,
        context: this.context,
      });
      return this.context;
    }

    async convertToBlob(options?: ImageEncodeOptions): Promise<Blob> {
      convertCalls.push({ quality: options?.quality, type: options?.type });
      return new Blob([encodedBytes], { type: options?.type ?? 'image/jpeg' });
    }
  }

  vi.stubGlobal('CompressionStream', undefined);
  vi.stubGlobal('ImageData', MockImageData);
  vi.stubGlobal('OffscreenCanvas', MockOffscreenCanvas);
  return { convertCalls, records };
}

describe('exportMimeType', () => {
  it('maps each export format to its canvas MIME type', () => {
    expect(exportMimeType('png')).toBe('image/png');
    expect(exportMimeType('jpeg')).toBe('image/jpeg');
    expect(exportMimeType('webp')).toBe('image/webp');
    expect(exportMimeType('avif')).toBe('image/avif');
    expect(exportMimeType('tiff')).toBe('image/tiff');
    expect(exportMimeType('bmp')).toBe('image/bmp');
    expect(exportMimeType('pdf')).toBe('application/pdf');
  });
});

describe('exportExtension', () => {
  it('uses the short jpg extension for JPEG and the format name otherwise', () => {
    expect(exportExtension('png')).toBe('png');
    expect(exportExtension('jpeg')).toBe('jpg');
    expect(exportExtension('webp')).toBe('webp');
    expect(exportExtension('avif')).toBe('avif');
    expect(exportExtension('tiff')).toBe('tif');
    expect(exportExtension('bmp')).toBe('bmp');
    expect(exportExtension('pdf')).toBe('pdf');
  });
});

describe('canonicalExportFileName', () => {
  it('uses the same JPEG and TIFF extension spelling as Canvas downloads', () => {
    expect(canonicalExportFileName('pack.jpeg', 'jpeg')).toBe('pack.jpg');
    expect(canonicalExportFileName('pack.tiff', 'tiff')).toBe('pack.tif');
    expect(canonicalExportFileName('pack.BMP', 'png')).toBe('pack.png');
    expect(canonicalExportFileName('pack.PDF', 'pdf')).toBe('pack.pdf');
  });
});

describe('blobMatchesExportFormat', () => {
  const blob = (format: Parameters<typeof blobMatchesExportFormat>[1], bytes: number[]) => new Blob([new Uint8Array(bytes)], { type: exportMimeType(format) });

  it('validates MIME and magic bytes instead of accepting silent PNG fallbacks', async () => {
    await expect(blobMatchesExportFormat(blob('jpeg', [0xff, 0xd8, 0xff, 0xe0]), 'jpeg')).resolves.toBe(true);
    await expect(blobMatchesExportFormat(blob('tiff', [0x49, 0x49, 0x2a, 0x00]), 'tiff')).resolves.toBe(true);
    await expect(blobMatchesExportFormat(blob('bmp', [0x42, 0x4d, 0x36, 0x00]), 'bmp')).resolves.toBe(true);
    await expect(blobMatchesExportFormat(blob('pdf', [0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]), 'pdf')).resolves.toBe(true);
    await expect(blobMatchesExportFormat(blob('webp', [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), 'webp')).resolves.toBe(false);
    await expect(blobMatchesExportFormat(new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' }), 'avif')).resolves.toBe(false);
  });

  it('encodes an RGBA buffer into a PDF blob with a soft mask', async () => {
    const blob = await encodePixelsToBlob({
      data: Uint8Array.from([12, 34, 56, 128]),
      height: 1,
      width: 1,
    }, { format: 'pdf' });

    expect(blob.type).toBe('application/pdf');
    await expect(blobMatchesExportFormat(blob, 'pdf')).resolves.toBe(true);
    expect(await blob.text()).toContain('/SMask 6 0 R');
  });
});

describe('async encoding facade', () => {
  it('captures dimensions and supported option properties before the implementation chunk loads', async () => {
    const pixels = {
      data: Uint8Array.from([12, 34, 56, 255]),
      height: 1,
      width: 1,
    };
    let selectedFormat: EncodeOptions['format'] = 'png';
    const options = Object.create({
      get format(): EncodeOptions['format'] {
        return selectedFormat;
      },
    }) as EncodeOptions;
    Object.defineProperty(options, 'scale', { enumerable: false, value: 1 });
    const encoded = encodePixelsToBlob(pixels, options);

    pixels.width = 2;
    pixels.data = new Uint8Array(8);
    selectedFormat = 'bmp';

    await expect(encoded).resolves.toMatchObject({ type: 'image/png' });
  });
});

describe('export scale validation', () => {
  const twoByTwo = () => ({ data: new Uint8Array(16).fill(255), height: 2, width: 2 });

  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])('refuses scale %s instead of exporting a 1x1 or broken image', async (scale) => {
    await expect(encodePixelsToBlob(twoByTwo(), { format: 'png', scale })).rejects.toThrow(/positive export size/i);
  });
});

describe('isAvifExportSupported', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('retains one cached browser probe behind the implementation boundary', async () => {
    let canvasCount = 0;
    class MockOffscreenCanvas {
      constructor(readonly width: number, readonly height: number) {
        canvasCount += 1;
      }

      getContext(): OffscreenCanvasRenderingContext2D {
        return {} as OffscreenCanvasRenderingContext2D;
      }

      async convertToBlob(): Promise<Blob> {
        return new Blob([], { type: 'image/avif' });
      }
    }
    vi.stubGlobal('OffscreenCanvas', MockOffscreenCanvas);

    await expect(isAvifExportSupported()).resolves.toBe(true);
    await expect(isAvifExportSupported()).resolves.toBe(true);
    expect(canvasCount).toBe(1);
  });
});

describe('encodePixelsToBlob JPEG raster preparation', () => {
  // Without our own encoder a JPEG below 90 goes to the canvas, whose input can be looked at.
  beforeEach(() => { setJpegWasmSourceForTests(() => Promise.reject(new Error('off'))); });
  afterEach(() => {
    setJpegWasmSourceForTests(null);
    vi.unstubAllGlobals();
  });

  it('keeps full chroma resolution for high-quality JPEG exports', async () => {
    const subsampledFrame = Uint8Array.of(
      255, 216, 255, 192, 0, 17, 8, 0, 8, 0, 8, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 255, 217,
    );
    const { convertCalls } = installCanvasMocks(new Uint8ClampedArray(), subsampledFrame);
    setJpegWasmSourceForTests(null);
    const data = Uint8Array.from({ length: 8 * 8 * 4 }, (_, index) => index % 4 === 3 ? 255 : index % 251);
    const high = await encodePixelsToBlob({ data, width: 8, height: 8 }, { format: 'jpeg', quality: 0.90 });
    const bytes = new Uint8Array(await high.arrayBuffer());
    const frame = byteSequenceOffset(bytes, Uint8Array.of(255, 194, 0, 17));
    expect(frame).toBeGreaterThanOrEqual(0);
    expect([bytes[frame + 11], bytes[frame + 14], bytes[frame + 17]]).toEqual([0x11, 0x11, 0x11]);
    expect(convertCalls).toEqual([]);
  });

  it('hands an opaque RGBA subarray to ImageData without copying its backing buffer', async () => {
    const { records } = installCanvasMocks(new Uint8ClampedArray());
    const bytes = Uint8Array.from([19, 0, 0, 0, 20, 40, 60, 255, 30, 50, 70, 255, 42]);
    const source = bytes.subarray(4, 12);

    await encodePixelsToBlob({ data: source, width: 2, height: 1 }, { format: 'jpeg', quality: 0.89 });

    const putImageData = vi.mocked(records[0]!.context.putImageData);
    const prepared = putImageData.mock.calls[0]![0].data;
    expect(prepared.buffer).toBe(bytes.buffer);
    expect(prepared.byteOffset).toBe(4);
    expect([...prepared]).toEqual([...source]);
  });

  it('flattens only into owned storage when the source contains translucency', async () => {
    const { records } = installCanvasMocks(new Uint8ClampedArray());
    const source = Uint8Array.from([20, 40, 60, 255, 200, 100, 50, 128, 90, 80, 70, 255]);

    await encodePixelsToBlob({ data: source, width: 3, height: 1 }, { format: 'jpeg', matte: [0, 0, 0], quality: 0.89 });

    const putImageData = vi.mocked(records[0]!.context.putImageData);
    const prepared = putImageData.mock.calls[0]![0].data;
    expect([...prepared]).toEqual([20, 40, 60, 255, 147, 72, 34, 255, 90, 80, 70, 255]);
    expect([...source]).toEqual([20, 40, 60, 255, 200, 100, 50, 128, 90, 80, 70, 255]);
  });

  it('composites translucent edges in linear light and writes exact white where alpha is zero', async () => {
    const { records } = installCanvasMocks(new Uint8ClampedArray());
    await encodePixelsToBlob({
      width: 3, height: 1,
      data: Uint8Array.of(0, 0, 0, 128, 40, 90, 170, 0, 15, 25, 35, 255),
    }, { format: 'jpeg', quality: 0.89 });

    const prepared = vi.mocked(records[0]!.context.putImageData).mock.calls[0]![0];
    expect([...prepared.data]).toEqual([187, 187, 187, 255, 255, 255, 255, 255, 15, 25, 35, 255]);
  });
});

describe('encodePixelsToBlob PDF browser integration', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('flattens, scales, and JPEG-encodes an opaque PDF exactly once at the chosen quality', async () => {
    const mocks = installCanvasMocks(new Uint8ClampedArray(4 * 2 * 4));
    const blob = await encodePixelsToBlob({
      data: Uint8Array.from([
        200, 100, 50, 128,
        20, 40, 60, 255,
      ]),
      height: 1,
      width: 2,
    }, {
      flattenAlpha: true,
      format: 'pdf',
      matte: [0, 0, 0],
      quality: 0.8,
      scale: 2,
    });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const text = new TextDecoder('latin1').decode(bytes);

    expect(text).toContain('/MediaBox [0 0 4 2]');
    expect(text).toContain('/Filter /DCTDecode');
    expect(text).not.toContain('/SMask');
    expect(mocks.convertCalls).toEqual([{ quality: 0.8, type: 'image/jpeg' }]);
    expect(Array.from(pdfObjectStream(bytes, 5))).toEqual(Array.from(TEST_JPEG));
    const sourcePut = mocks.records[0]?.context.putImageData as ReturnType<typeof vi.fn> | undefined;
    const prepared = sourcePut?.mock.calls[0]?.[0] as ImageData | undefined;
    expect(Array.from(prepared?.data ?? []).slice(0, 4)).toEqual([147, 72, 34, 255]);
    expect(Array.from(prepared?.data ?? []).slice(-4)).toEqual([20, 40, 60, 255]);
    expect(mocks.records.map((record) => record.alpha)).toEqual([false]);
    expect(mocks.records.map((record) => [record.canvas.width, record.canvas.height])).toEqual([[4, 2]]);
  });

  it('scales transparent PDF pixels while preserving the exact soft-mask alpha bytes', async () => {
    const scaled = new Uint8ClampedArray([
      1, 2, 3, 255, 4, 5, 6, 192, 7, 8, 9, 128, 10, 11, 12, 64,
      13, 14, 15, 32, 16, 17, 18, 16, 19, 20, 21, 8, 22, 23, 24, 0,
    ]);
    const mocks = installCanvasMocks(scaled);
    const blob = await encodePixelsToBlob({
      data: Uint8Array.from([1, 2, 3, 255, 22, 23, 24, 0]),
      height: 1,
      width: 2,
    }, { format: 'pdf', scale: 2 });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const text = new TextDecoder('latin1').decode(bytes);

    expect(text).toContain('/MediaBox [0 0 4 2]');
    expect(text).toContain('/SMask 6 0 R');
    expect(text).not.toContain('/FlateDecode');
    expect(Array.from(pdfObjectStream(bytes, 6))).toEqual([255, 191, 64, 0, 255, 191, 64, 0]);
    expect(mocks.convertCalls).toEqual([]);
    expect(mocks.records).toEqual([]);
  });
});

describe('encodePixelsToBlob lossless WebP', () => {
  const nativeLossless = Uint8Array.of(
    82, 73, 70, 70, 18, 0, 0, 0, 87, 69, 66, 80, 86, 80, 56, 76, 5, 0, 0, 0, 47, 1, 64, 0, 16, 0,
  );
  afterEach(() => vi.unstubAllGlobals());

  it('keeps straight RGBA out of the canvas at 100% and retains the browser path below 100%', async () => {
    const { convertCalls } = installCanvasMocks(new Uint8ClampedArray(), nativeLossless);
    const source = Uint8Array.of(201, 13, 237, 1, 108, 221, 70, 127, 251, 47, 88, 0, 89, 18, 129, 255);
    const pixels = { data: source, width: 2, height: 2 };
    const exact = await encodePixelsToBlob(pixels, { format: 'webp', quality: 1, omitColorProfile: true });

    expect(convertCalls).toEqual([]);
    expect(exact.type).toBe('image/webp');
    const bytes = new Uint8Array(await exact.arrayBuffer());
    // Decoded independently with libwebp: every RGB and alpha byte matches, including the hidden RGB.
    expect(createHash('sha256').update(bytes).digest('hex'))
      .toBe('ee8fc48c6301e0623d31e1b318f2b38f3c4a9338b6aeef419b8cdb6cf5621837');
    await encodePixelsToBlob(pixels, { format: 'webp', quality: 0.90 });
    expect(convertCalls).toEqual([{ quality: 0.90, type: 'image/webp' }]);
  });

  it.each([0.9, 1])('refuses a side WebP cannot hold at quality %s, instead of a cropped file', async (quality) => {
    const { convertCalls } = installCanvasMocks(new Uint8ClampedArray(), nativeLossless);
    const strip = (width: number) => ({ width, height: 1, data: new Uint8Array(width * 4).fill(255) });
    await expect(encodePixelsToBlob(strip(16_384), { format: 'webp', quality })).rejects.toThrow(
      'WebP can be at most 16,383 px on each side. Choose a smaller size, or save as PNG or JPEG.',
    );
    expect(convertCalls).toEqual([]);
    await expect(encodePixelsToBlob(strip(16_383), { format: 'webp', quality })).resolves.toBeInstanceOf(Blob);
  });

  it('keeps the browser stream for opaque lossless data and falls back from the wrong format', async () => {
    const source = { width: 2, height: 2, data: new Uint8Array(16).fill(255) };
    const options = { format: 'webp', quality: 1, omitColorProfile: true } as const;
    const { convertCalls } = installCanvasMocks(new Uint8ClampedArray(), nativeLossless);
    const native = await encodePixelsToBlob(source, options);
    expect(new Uint8Array(await native.arrayBuffer())).toEqual(nativeLossless);
    expect(convertCalls).toEqual([{ quality: 1, type: 'image/webp' }]);

    vi.unstubAllGlobals();
    installCanvasMocks(new Uint8ClampedArray(), TEST_PNG);
    const local = await encodePixelsToBlob(source, options);
    expect(await local.text()).toContain('WEBPVP8L');

    vi.unstubAllGlobals();
    const wrongDimensions = nativeLossless.slice();
    wrongDimensions[21] = 2;
    installCanvasMocks(new Uint8ClampedArray(), wrongDimensions);
    const fitted = await encodePixelsToBlob(source, options);
    expect(new Uint8Array(await fitted.arrayBuffer())).toEqual(new Uint8Array(await local.arrayBuffer()));
  });
});

describe('encodePixelsToBlob metadata integration', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('embeds PNG iTXt and JPEG XMP after the browser encoder returns', async () => {
    installCanvasMocks(new Uint8ClampedArray(4), TEST_PNG);
    const png = await encodePixelsToBlob({
      data: Uint8Array.from([1, 2, 3, 255]),
      height: 1,
      width: 1,
    }, { format: 'png', metadata: { author: 'José' } });
    expect(await png.text()).toContain('Author\0\0\0\0\0José');

    vi.unstubAllGlobals();
    installCanvasMocks(new Uint8ClampedArray(4));
    const jpeg = await encodePixelsToBlob({
      data: Uint8Array.from([1, 2, 3, 255]),
      height: 1,
      width: 1,
    }, { format: 'jpeg', metadata: { copyright: '© 2026' }, quality: 0.75 });
    expect(await jpeg.text()).toContain('http://ns.adobe.com/xap/1.0/\0');
    expect(await jpeg.text()).toContain('© 2026');
  });

  it('embeds TIFF XMP and PDF Info through their native writers', async () => {
    const pixels = { data: Uint8Array.from([10, 20, 30, 255]), height: 1, width: 1 };
    const tiff = await encodePixelsToBlob(pixels, { format: 'tiff', metadata: { author: 'José' } });
    expect(await tiff.text()).toContain('José');

    // Object 6 is the embedded sRGB profile, so the Info dictionary is object 7.
    const pdf = await encodePixelsToBlob(pixels, { format: 'pdf', metadata: { author: 'José' } });
    expect(await pdf.text()).toMatch(/\/Info 7 0 R/);
    expect(await pdf.text()).toMatch(/\/Author <FEFF/);
  });

  it('fails before browser encoding for non-empty unsupported metadata but accepts blank fields', async () => {
    const pixels = { data: Uint8Array.from([10, 20, 30, 255]), height: 1, width: 1 };
    for (const format of ['webp', 'avif', 'bmp'] as const) {
      await expect(encodePixelsToBlob(pixels, { format, metadata: { author: 'Jane' } }))
        .rejects.toThrow(/does not carry copyright metadata/i);
    }

    const baseline = await encodePixelsToBlob(pixels, { format: 'bmp' });
    const blank = await encodePixelsToBlob(pixels, { format: 'bmp', metadata: { author: ' ' } });
    expect(Array.from(new Uint8Array(await blank.arrayBuffer()))).toEqual(
      Array.from(new Uint8Array(await baseline.arrayBuffer())),
    );
  });
});

describe('encodePixelsToBlob density integration', () => {
  const pixels = { data: Uint8Array.from([10, 20, 30, 255]), height: 1, width: 1 };

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reaches every flat writer that can carry a density', async () => {
    const bmp = new Uint8Array(await (await encodePixelsToBlob(pixels, { format: 'bmp', resolution: 300 })).arrayBuffer());
    expect(new DataView(bmp.buffer).getInt32(38, true)).toBe(11_811);

    const tiff = new Uint8Array(await (await encodePixelsToBlob(pixels, { format: 'tiff', resolution: 300 })).arrayBuffer());
    expect(extractImageDensityFromBytes(tiff)).toBe(300);

    const pdf = await (await encodePixelsToBlob(pixels, { format: 'pdf', resolution: 300 })).text();
    expect(pdf).toContain('/MediaBox [0 0 0.24 0.24]');
    expect(pdf).toContain('/ICCBased');
  });

  it('stamps PNG and JPEG after the browser encoder returns', async () => {
    installCanvasMocks(new Uint8ClampedArray(4), TEST_PNG);
    const png = new Uint8Array(await (await encodePixelsToBlob(pixels, { format: 'png', resolution: 300 })).arrayBuffer());
    expect(extractImageDensityFromBytes(png)).toBe(300);

    vi.unstubAllGlobals();
    installCanvasMocks(new Uint8ClampedArray(4));
    const jpeg = new Uint8Array(await (await encodePixelsToBlob(pixels, { format: 'jpeg', resolution: 300 })).arrayBuffer());
    expect(extractImageDensityFromBytes(jpeg)).toBe(300);
  });

  it('leaves formats that cannot carry a density byte-identical', async () => {
    const webp = new Uint8Array(30);
    webp.set(new TextEncoder().encode('RIFF')); webp[4] = 22; webp.set(new TextEncoder().encode('WEBPVP8X'), 8); webp[16] = 10;
    installCanvasMocks(new Uint8ClampedArray(4), webp);
    const baseline = await encodePixelsToBlob(pixels, { format: 'webp' });
    const withDensity = await encodePixelsToBlob(pixels, { format: 'webp', resolution: 300 });
    expect(Array.from(new Uint8Array(await withDensity.arrayBuffer())))
      .toEqual(Array.from(new Uint8Array(await baseline.arrayBuffer())));
  });

  it('keeps the pixel grid and the density independent when scaling', async () => {
    // Halving the pixels halves the printed page; the density is unchanged,
    // matching how resampling behaves elsewhere in the editor.
    const wide = { data: new Uint8Array(4 * 4 * 4).fill(0xff), height: 4, width: 4 };
    const full = await (await encodePixelsToBlob(wide, { format: 'pdf', resolution: 288 })).text();
    expect(full).toContain('/MediaBox [0 0 1 1]');

    const tiff = new Uint8Array(await (await encodePixelsToBlob(wide, { format: 'tiff', resolution: 288 })).arrayBuffer());
    expect(extractImageDensityFromBytes(tiff)).toBe(288);
  });
});

describe('saveTextFile', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('downloads text through the hardened blob path with a deferred (not synchronous) revoke', async () => {
    vi.useFakeTimers();
    const createObjectURL = vi.fn((_blob: Blob) => 'blob:text-file');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
    const anchor = { click: vi.fn(), remove: vi.fn(), href: '', download: '', rel: '' };
    vi.stubGlobal('document', {
      createElement: vi.fn(() => anchor),
      body: { append: vi.fn() },
    });
    vi.stubGlobal('window', {
      setTimeout: (...args: Parameters<typeof globalThis.setTimeout>) => globalThis.setTimeout(...args),
      addEventListener: vi.fn(),
    });

    saveTextFile('notes.txt', 'hello world', 'application/json;charset=utf-8');

    expect(createObjectURL).toHaveBeenCalledOnce();
    const blob = createObjectURL.mock.calls[0]![0] as Blob;
    expect(blob.type).toBe('application/json;charset=utf-8');
    expect(await blob.text()).toBe('hello world');
    expect(anchor.download).toBe('notes.txt');
    expect(anchor.click).toHaveBeenCalledOnce();
    // Hardened behavior: the URL is not revoked synchronously (the Safari footgun) —
    // revocation is deferred to a timer so the download can commit first.
    expect(revokeObjectURL).not.toHaveBeenCalled();
    await vi.runAllTimersAsync();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:text-file');
  });

  it('defaults to a UTF-8 plain-text MIME type when none is given', () => {
    const createObjectURL = vi.fn((_blob: Blob) => 'blob:default');
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL: vi.fn() });
    const anchor = { click: vi.fn(), remove: vi.fn(), href: '', download: '', rel: '' };
    vi.stubGlobal('document', {
      createElement: vi.fn(() => anchor),
      body: { append: vi.fn() },
    });
    vi.stubGlobal('window', {
      setTimeout: (...args: Parameters<typeof globalThis.setTimeout>) => globalThis.setTimeout(...args),
      addEventListener: vi.fn(),
    });

    saveTextFile('plain.txt', 'body');

    const blob = createObjectURL.mock.calls[0]![0] as Blob;
    expect(blob.type).toBe('text/plain;charset=utf-8');
  });

  it('releases the temporary anchor and URL if the browser refuses download handoff', () => {
    const quota = new DOMException('Injected quota refusal.', 'QuotaExceededError');
    const revokeObjectURL = vi.fn();
    const anchor = { click: vi.fn(() => { throw quota; }), remove: vi.fn() };
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:refused'), revokeObjectURL });
    vi.stubGlobal('document', { createElement: () => anchor, body: { append: vi.fn() } });
    vi.stubGlobal('window', { setTimeout: vi.fn(), addEventListener: vi.fn() });

    expect(() => saveTextFile('notes.txt', 'body')).toThrow(quota);
    expect(anchor.remove).toHaveBeenCalledOnce();
    expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:refused');
  });
});

describe('maskDataToPixels', () => {
  it('expands a mask into a grayscale RGBA8 buffer with forced-opaque alpha', () => {
    // 0 -> 0, 0.5 -> round(127.5) = 128, 1 -> 255.
    const { width, height, data } = maskDataToPixels(2, 1, new Float32Array([0.5, 1]));

    expect(width).toBe(2);
    expect(height).toBe(1);
    // Pixel 0: gray 128 in R/G/B, alpha forced to 255.
    expect(Array.from(data.slice(0, 4))).toEqual([128, 128, 128, 255]);
    // Pixel 1: gray 255 in R/G/B, alpha forced to 255.
    expect(Array.from(data.slice(4, 8))).toEqual([255, 255, 255, 255]);
  });

  it('clamps out-of-range and NaN mask values into the 0..255 byte range', () => {
    // Negative clamps to 0, values above 1 clamp to 255, and NaN collapses to 0
    // (Math.max/min propagate NaN, then the Uint8Array store coerces NaN -> 0).
    const { data } = maskDataToPixels(4, 1, new Float32Array([-0.5, 2, Number.NaN, 0.25]));

    expect(data[0]).toBe(0); // <0 clamps to 0
    expect(data[4]).toBe(255); // >1 clamps to 255
    expect(data[8]).toBe(0); // NaN collapses to 0
    expect(data[12]).toBe(64); // round(0.25 * 255) = round(63.75) = 64

    // Every alpha lane stays fully opaque regardless of source value.
    for (let index = 3; index < data.length; index += 4) {
      expect(data[index]).toBe(255);
    }
  });
});

describe('imageDataToMask', () => {
  it('round-trips through maskDataToPixels to a near-identical mask', () => {
    const source = new Float32Array([0, 0.25, 0.5, 0.75, 1, 0.123]);
    const pixels = maskDataToPixels(source.length, 1, source);

    // Rebuild a minimal ImageData-shaped object (Node test env has no ImageData).
    const imageData = {
      width: source.length,
      height: 1,
      data: pixels.data,
      colorSpace: 'srgb' as const,
    } as unknown as ImageData;

    const roundTripped = imageDataToMask(imageData);

    expect(roundTripped).toHaveLength(source.length);
    for (let index = 0; index < source.length; index += 1) {
      // 8-bit quantization error is at most 0.5/255; assert well within 1/255.
      expect(Math.abs(roundTripped[index]! - source[index]!)).toBeLessThanOrEqual(1 / 255);
    }
  });

  it('reads the red channel and ignores green/blue/alpha lanes', () => {
    const data = new Uint8ClampedArray([255, 0, 0, 0, 0, 255, 255, 255]);
    const imageData = { width: 2, height: 1, data, colorSpace: 'srgb' as const } as unknown as ImageData;

    const mask = imageDataToMask(imageData);

    expect(mask[0]).toBe(1); // red 255 -> 1 despite alpha 0
    expect(mask[1]).toBe(0); // red 0 -> 0 despite green/blue/alpha 255
  });
});

describe('uint8ArrayToArrayBuffer', () => {
  it('copies bytes into a fresh, exactly-sized ArrayBuffer', () => {
    const bytes = new Uint8Array([1, 2, 3, 4, 5]);
    const buffer = uint8ArrayToArrayBuffer(bytes);

    expect(buffer.byteLength).toBe(5);
    expect(Array.from(new Uint8Array(buffer))).toEqual([1, 2, 3, 4, 5]);
  });

  it('detaches from the source view so later mutations do not leak in', () => {
    const bytes = new Uint8Array([10, 20, 30]);
    const buffer = uint8ArrayToArrayBuffer(bytes);

    // Mutating the original must not affect the already-copied buffer.
    bytes[0] = 99;
    bytes[2] = 99;

    expect(Array.from(new Uint8Array(buffer))).toEqual([10, 20, 30]);
    // And it is genuinely a distinct backing store, not an aliased subarray.
    expect(buffer).not.toBe(bytes.buffer);
  });

  it('respects a byte offset when the source is a subarray view', () => {
    const backing = new Uint8Array([0, 0, 7, 8, 9, 0]);
    const view = backing.subarray(2, 5); // [7, 8, 9]
    const buffer = uint8ArrayToArrayBuffer(view);

    expect(buffer.byteLength).toBe(3);
    expect(Array.from(new Uint8Array(buffer))).toEqual([7, 8, 9]);
  });
});


describe('document export name', () => {
  it('retains imported photo names and replaces the extension', () => {
    expect(exportFileNameDraft('Morning foliage.jpeg', 'webp')).toBe('Morning foliage.webp');
    expect(exportFileNameDraft('Studio.product.jpg', 'jpeg')).toBe('Studio.product.jpg');
    expect(exportFileNameDraft('  ', 'png')).toBe('Untitled.png');
  });
});

describe('encodePixelsToBlob square export and codec truth', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const opaqueFourByTwo = () => ({
    width: 4,
    height: 2,
    data: Uint8Array.from({ length: 4 * 2 * 4 }, (_, index) => index % 4 === 3 ? 255 : 40),
  });

  it('leaves square bars transparent for a format that keeps alpha', async () => {
    const { decodePngPixels } = await import('@/lib/image/pngDecoder');
    const blob = await encodePixelsToBlob(opaqueFourByTwo(), { format: 'png', squareSize: 4, omitColorProfile: true });
    const decoded = await decodePngPixels(new Uint8Array(await blob.arrayBuffer()));
    expect([decoded.width, decoded.height]).toEqual([4, 4]);
    expect(decoded.data[3]).toBe(0);
    expect(decoded.data[(3 * 4 + 3) * 4 + 3]).toBe(0);
    expect([...decoded.data.subarray((1 * 4) * 4, (1 * 4) * 4 + 4)]).toEqual([40, 40, 40, 255]);
  });

  it('keeps white opaque square bars for a flattening format', async () => {
    const { decode: decodeJpeg } = await import('jpeg-js');
    const blob = await encodePixelsToBlob(opaqueFourByTwo(), { format: 'jpeg', squareSize: 4, quality: 1, omitColorProfile: true });
    const decoded = decodeJpeg(new Uint8Array(await blob.arrayBuffer()), { useTArray: true, formatAsRGBA: true });
    expect([decoded.width, decoded.height]).toEqual([4, 4]);
    expect(decoded.data[3]).toBe(255);
    expect(decoded.data[0]).toBeGreaterThan(240);
  });

  it('refuses a browser PNG fallback instead of saving it under the AVIF name', async () => {
    const { convertCalls } = installCanvasMocks(new Uint8ClampedArray(), TEST_PNG);
    vi.spyOn(OffscreenCanvas.prototype, 'convertToBlob').mockImplementation(async (options) => {
      convertCalls.push({ quality: options?.quality, type: options?.type });
      return new Blob([TEST_PNG], { type: 'image/png' });
    });
    await expect(encodePixelsToBlob(opaqueFourByTwo(), { format: 'avif' }))
      .rejects.toThrow('This browser cannot save as AVIF. Choose PNG or JPEG.');
    expect(convertCalls).toEqual([{ quality: 0.92, type: 'image/avif' }]);
  });

  it('gives red letters in a WebP to the encoder that keeps their color, a photo to the canvas, and both to the canvas without it', async () => {
    const webp = new Uint8Array([...'RIFF\0\0\0\0WEBP'].map((letter) => letter.charCodeAt(0)));
    const { convertCalls } = installCanvasMocks(new Uint8ClampedArray(), webp);
    const { setWebpEncoder } = await import('./exportEncoders');
    const encoder = vi.fn(async (..._given: unknown[]) => webp);
    setWebpEncoder(encoder);
    const picture = (letters: boolean) => ({ width: 64, height: 64, data: Uint8Array.from({ length: 64 * 64 * 4 }, (_, i) => {
      const x = (i >> 2) % 64;
      return letters && x % 5 === 0 ? [210, 0, 20, 255][i % 4]! : [250, 250 - x, 240, 255][i % 4]!;
    }) });
    const save = (letters: boolean) => encodePixelsToBlob(picture(letters), { format: 'webp', quality: 0.82, omitColorProfile: true });
    try {
      await save(false);
      expect(encoder).not.toHaveBeenCalled();
      await save(true);
      expect(encoder.mock.calls.map((given) => given.slice(1))).toEqual([[64, 64, 82, true]]);
      encoder.mockRejectedValue(new Error('no connection'));
      convertCalls.length = 0;
      await expect(blobMatchesExportFormat(await save(true), 'webp')).resolves.toBe(true);
      expect(convertCalls).toEqual([{ quality: 0.82, type: 'image/webp' }]);
    } finally {
      setWebpEncoder(null);
    }
  });

  it('rejects an oversized red-striped WebP before scanning pixels or calling the sharp-color encoder', async () => {
    const webp = new Uint8Array([...'RIFF\0\0\0\0WEBP'].map((letter) => letter.charCodeAt(0)));
    installCanvasMocks(new Uint8ClampedArray(), webp);
    const { setWebpEncoder } = await import('./exportEncoders');
    const encoder = vi.fn(async (..._given: unknown[]) => webp);
    setWebpEncoder(encoder);
    const width = 16_384;
    const height = 8;
    const data = new Uint8Array(width * height * 4);
    data.fill(255);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 2) {
        const at = (y * width + x) * 4;
        data[at] = 210;
        data[at + 1] = 0;
        data[at + 2] = 20;
      }
    }
    try {
      await expect(
        encodePixelsToBlob({ width, height, data }, { format: 'webp', quality: 0.82, omitColorProfile: true }),
      ).rejects.toThrow(EXPORT_DELIVERY_COPY.webpTooLarge);
      expect(encoder).not.toHaveBeenCalled();
    } finally {
      setWebpEncoder(null);
    }
  });

  it('writes a real WebP where the canvas hands back a PNG, once its encoder can be fetched', async () => {
    installCanvasMocks(new Uint8ClampedArray(), TEST_PNG);
    const { setWebpEncoder } = await import('./exportEncoders');
    const { encodeWebp } = await import('./webpEncode');
    const { readFile } = await import('node:fs/promises');
    vi.stubGlobal('fetch', vi.fn(async (url: URL) => new Response(await readFile(url))).mockRejectedValueOnce(new TypeError('Load failed')));
    setWebpEncoder(encodeWebp);
    try {
      const save = () => encodePixelsToBlob(opaqueFourByTwo(), { format: 'webp', quality: 0.82 });
      await expect(save()).rejects.toThrow(EXPORT_DELIVERY_COPY.webpNotLoaded);
      await expect(blobMatchesExportFormat(await save(), 'webp')).resolves.toBe(true);
    } finally {
      setWebpEncoder(null);
    }
  });
});

describe('an estimate from tiles alone', () => {
  it('skips encoding sample.visible when omitted for non-displayable formats', async () => {
    const { encodeExportSample } = await import('./previewEstimate');
    const encode = vi.fn(async (pixels: { width: number; height: number }) => new Blob([new Uint8Array(pixels.width * pixels.height)]));
    const atlas = { width: 16, height: 16, data: new Uint8Array(16 * 16 * 4) };
    const result = await encodeExportSample({ atlas, width: 64, height: 64 }, { format: 'pdf' }, encode);
    expect(encode).toHaveBeenCalledTimes(2);
    expect(result.blob.size).toBe(0);
    expect(result.estimate).toBeGreaterThan(0);
  });
});
