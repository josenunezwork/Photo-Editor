import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  blobMatchesExportFormat,
  canonicalExportFileName,
  exportExtension,
  exportMimeType,
  imageDataToMask,
  maskDataToPixels,
  saveTextFile,
  uint8ArrayToArrayBuffer,
} from './encode';

describe('exportMimeType', () => {
  it('maps each export format to its canvas MIME type', () => {
    expect(exportMimeType('png')).toBe('image/png');
    expect(exportMimeType('jpeg')).toBe('image/jpeg');
    expect(exportMimeType('webp')).toBe('image/webp');
    expect(exportMimeType('avif')).toBe('image/avif');
    expect(exportMimeType('tiff')).toBe('image/tiff');
    expect(exportMimeType('bmp')).toBe('image/bmp');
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
  });
});

describe('canonicalExportFileName', () => {
  it('uses the same JPEG and TIFF extension spelling as Canvas downloads', () => {
    expect(canonicalExportFileName('pack.jpeg', 'jpeg')).toBe('pack.jpg');
    expect(canonicalExportFileName('pack.tiff', 'tiff')).toBe('pack.tif');
    expect(canonicalExportFileName('pack.BMP', 'png')).toBe('pack.png');
  });
});

describe('blobMatchesExportFormat', () => {
  const blob = (format: Parameters<typeof blobMatchesExportFormat>[1], bytes: number[]) => new Blob([new Uint8Array(bytes)], { type: exportMimeType(format) });

  it('validates MIME and magic bytes instead of accepting silent PNG fallbacks', async () => {
    await expect(blobMatchesExportFormat(blob('jpeg', [0xff, 0xd8, 0xff, 0xe0]), 'jpeg')).resolves.toBe(true);
    await expect(blobMatchesExportFormat(blob('tiff', [0x49, 0x49, 0x2a, 0x00]), 'tiff')).resolves.toBe(true);
    await expect(blobMatchesExportFormat(blob('bmp', [0x42, 0x4d, 0x36, 0x00]), 'bmp')).resolves.toBe(true);
    await expect(blobMatchesExportFormat(blob('webp', [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), 'webp')).resolves.toBe(false);
    await expect(blobMatchesExportFormat(new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' }), 'avif')).resolves.toBe(false);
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
