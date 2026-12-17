/**
 * Native browser HEIC decode gate (`createImageBitmap` + `OffscreenCanvas`) and WASM fallback behaviour.
 * Verifies that browsers with native HEIC decoding (Safari/WebKit) bypass `libheif.wasm` while preserving
 * embedded/nclx ICC metadata, that Chromium/Firefox fall straight to libheif without wasted retries, and
 * that module-load failures surface `HeicDecoderUnavailableError` when WASM is needed.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { writeSyntheticDng } from './rawDng.testFixture';

const fixture = (name: string) => new Uint8Array(readFileSync(resolve(import.meta.dirname, '../../../tests/fixtures/formats', name)));
const heicFile = (name: string, bytes: Uint8Array = fixture(name), type = 'image/heic') =>
  new File([bytes as Uint8Array<ArrayBuffer>], name, { type, lastModified: 11 });

/** The corpus HEIC with its `nclx` colour box rewritten in place. */
function heicWithNclx(colorPrimaries: number, transferCharacteristics: number): Uint8Array {
  const bytes = fixture('heic.heic');
  const at = bytes.findIndex((_, index) => String.fromCharCode(...bytes.subarray(index, index + 8)) === 'colrnclx');
  if (at <= 0) throw new Error('colr nclx box not found in corpus HEIC');
  new DataView(bytes.buffer).setUint16(at + 8, colorPrimaries, false);
  new DataView(bytes.buffer).setUint16(at + 10, transferCharacteristics, false);
  return bytes;
}

interface FakeBitmap {
  readonly width: number;
  readonly height: number;
  readonly close: ReturnType<typeof vi.fn>;
  readonly pixels: Uint8ClampedArray;
}

function makeNativeEnv(options: {
  width?: number;
  height?: number;
  pixelFill?: readonly [number, number, number, number];
  nullContext?: boolean;
  reject?: (source: Blob) => boolean;
  imageDecoderSupported?: boolean;
} = {}) {
  const width = options.width ?? 64;
  const height = options.height ?? 48;
  const fill = options.pixelFill ?? [12, 34, 56, 255];
  const bitmaps: FakeBitmap[] = [];
  const createBitmap = vi.fn(async (source: Blob, _opts?: ImageBitmapOptions): Promise<FakeBitmap> => {
    if (options.reject?.(source)) throw new DOMException('Cannot decode image', 'EncodingError');
    const pixels = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < pixels.length; i += 4) {
      pixels[i] = fill[0];
      pixels[i + 1] = fill[1];
      pixels[i + 2] = fill[2];
      pixels[i + 3] = fill[3];
    }
    const bitmap: FakeBitmap = { width, height, close: vi.fn(), pixels };
    bitmaps.push(bitmap);
    return bitmap;
  });

  const canvasContextOptions: unknown[] = [];
  class FakeOffscreenCanvas {
    private drawn: FakeBitmap | null = null;
    constructor(readonly width: number, readonly height: number) {}
    getContext(kind: string, opts?: unknown) {
      canvasContextOptions.push({ kind, opts });
      if (options.nullContext || kind !== '2d') return null;
      return {
        drawImage: (source: FakeBitmap) => { this.drawn = source; },
        getImageData: (_x: number, _y: number, w: number, h: number) => ({
          width: w,
          height: h,
          data: this.drawn ? new Uint8ClampedArray(this.drawn.pixels) : new Uint8ClampedArray(w * h * 4),
        }),
      };
    }
  }

  vi.stubGlobal('createImageBitmap', createBitmap);
  vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas);
  const isTypeSupported = options.imageDecoderSupported === undefined
    ? null
    : vi.fn(async () => options.imageDecoderSupported!);
  if (isTypeSupported) {
    vi.stubGlobal('ImageDecoder', { isTypeSupported });
  }
  return { createBitmap, bitmaps, canvasContextOptions, isTypeSupported };
}

afterEach(() => {
  vi.doUnmock('./libheifWasm');
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('native HEIC decode gate', () => {
  it('uses createImageBitmap + OffscreenCanvas in Safari-like browsers without loading libheifWasm and preserves ICC metadata', async () => {
    const { decodeHeic: referenceDecode } = await import('./foreignImageDecode');
    const expectedP3 = (await referenceDecode(fixture('heic-display-p3.heic'))).iccProfile!;
    const expectedNclxP3 = (await referenceDecode(heicWithNclx(12, 13))).iccProfile!;

    vi.resetModules();
    const env = makeNativeEnv({ pixelFill: [90, 140, 210, 255] });
    const wasmLoaded = vi.fn();
    vi.doMock('./libheifWasm', () => ({
      default: () => {
        wasmLoaded();
        return Promise.reject(new Error('libheif.wasm should not be loaded on native path'));
      },
    }));

    const { decodeForeignImageForOpen, decodeForeignImageToSrgbPixels } = await import('./foreignImageDecode');

    const plainReply = await decodeForeignImageForOpen({ foreign: 'surface', file: heicFile('heic.heic') });
    if (!('pixels' in plainReply)) throw new Error('expected pixels reply');
    expect(wasmLoaded).not.toHaveBeenCalled();
    expect(plainReply.foreign).toEqual({ width: 64, height: 48, iccProfile: null });
    expect([...plainReply.pixels.data.subarray(0, 4)]).toEqual([90, 140, 210, 255]);
    expect(env.createBitmap).toHaveBeenCalledWith(expect.any(Blob), {
      colorSpaceConversion: 'default',
      imageOrientation: 'from-image',
      premultiplyAlpha: 'none',
    });
    expect(env.canvasContextOptions[0]).toEqual({ kind: '2d', opts: { colorSpace: 'srgb', alpha: true } });

    const p3Reply = await decodeForeignImageForOpen({ foreign: 'surface', file: heicFile('heic-display-p3.heic') });
    if (!('pixels' in p3Reply)) throw new Error('expected pixels reply for P3');
    expect(p3Reply.foreign.iccProfile).toEqual(expectedP3);

    const nclxReply = await decodeForeignImageForOpen({ foreign: 'pixels', file: heicFile('p3-nclx.heic', heicWithNclx(12, 13)) });
    if (!('pixels' in nclxReply)) throw new Error('expected pixels reply for nclx P3');
    expect(nclxReply.foreign.iccProfile).toEqual(expectedNclxP3);

    const directPixels = await decodeForeignImageToSrgbPixels(heicFile('heic-display-p3.heic'));
    expect(directPixels.width).toBe(64);
    expect(directPixels.height).toBe(48);
    expect([...directPixels.data.subarray(0, 4)]).toEqual([90, 140, 210, 255]);

    expect(wasmLoaded).not.toHaveBeenCalled();
    expect(env.bitmaps).toHaveLength(4);
    for (const bitmap of env.bitmaps) expect(bitmap.close).toHaveBeenCalledTimes(1);
  });

  it('skips createImageBitmap completely when ImageDecoder.isTypeSupported reports no HEIC support (Chromium)', async () => {
    const env = makeNativeEnv({ imageDecoderSupported: false });
    const { decodeForeignImageForOpen, decodeHeic } = await import('./foreignImageDecode');
    const expected = await decodeHeic(fixture('heic.heic'));

    const reply1 = await decodeForeignImageForOpen({ foreign: 'surface', file: heicFile('heic.heic') });
    if (!('pixels' in reply1)) throw new Error('expected pixels');
    expect(reply1.pixels.data).toEqual(expected.data);
    expect(env.createBitmap).not.toHaveBeenCalled();
    expect(env.isTypeSupported).toHaveBeenCalledWith('image/heic');

    const callsAfterFirst = env.isTypeSupported!.mock.calls.length;
    const reply2 = await decodeForeignImageForOpen({ foreign: 'surface', file: heicFile('heic.heic') });
    if (!('pixels' in reply2)) throw new Error('expected pixels');
    expect(env.createBitmap).not.toHaveBeenCalled();
    expect(env.isTypeSupported).toHaveBeenCalledTimes(callsAfterFirst);
  });

  it('falls back to libheif and latches native off after createImageBitmap rejects a valid HEIC (Firefox)', async () => {
    const env = makeNativeEnv({ reject: () => true });
    const { decodeForeignImageForOpen, decodeHeic } = await import('./foreignImageDecode');
    const expected = await decodeHeic(fixture('heic.heic'));

    const reply1 = await decodeForeignImageForOpen({ foreign: 'surface', file: heicFile('heic.heic') });
    if (!('pixels' in reply1)) throw new Error('expected pixels');
    expect(reply1.pixels.data).toEqual(expected.data);
    expect(env.createBitmap).toHaveBeenCalledTimes(1);

    // Second HEIC skips the failed native probe.
    const reply2 = await decodeForeignImageForOpen({ foreign: 'surface', file: heicFile('heic.heic') });
    if (!('pixels' in reply2)) throw new Error('expected pixels');
    expect(env.createBitmap).toHaveBeenCalledTimes(1);
  });

  it('does not disable native HEIC decode after a corrupt file fails both native and libheif', async () => {
    const corruptBytes = new Uint8Array([0, 0, 0, 16, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63, 0, 0, 0, 0, 0xff, 0xfe]);
    const env = makeNativeEnv({
      pixelFill: [5, 10, 15, 255],
      reject: (source) => source.size === corruptBytes.byteLength,
    });
    const { decodeForeignImageForOpen, ForeignImageDecodeError } = await import('./foreignImageDecode');

    await expect(decodeForeignImageForOpen({ foreign: 'surface', file: heicFile('bad.heic', corruptBytes) }))
      .rejects.toBeInstanceOf(ForeignImageDecodeError);

    // Next valid HEIC must still use the native path.
    const reply = await decodeForeignImageForOpen({ foreign: 'surface', file: heicFile('heic.heic') });
    if (!('pixels' in reply)) throw new Error('expected pixels');
    expect([...reply.pixels.data.subarray(0, 4)]).toEqual([5, 10, 15, 255]);
    expect(env.createBitmap).toHaveBeenCalledTimes(2);
  });

  it('skips native decode for png requests, closes and falls back on maxTextureSize overflow or missing 2D context, and refuses over-limit pixel counts', async () => {
    // 1) foreign: 'png' always takes libheif so original pixels + iCCP stay intact without double-conversion.
    {
      const env = makeNativeEnv();
      const { decodeForeignImageForOpen } = await import('./foreignImageDecode');
      const pngReply = await decodeForeignImageForOpen({ foreign: 'png', file: heicFile('heic-display-p3.heic') });
      expect('png' in pngReply).toBe(true);
      expect(env.createBitmap).not.toHaveBeenCalled();
    }

    // 2) maxTextureSize overflow closes the bitmap and falls back to the stand-in PNG route.
    vi.resetModules();
    {
      const env = makeNativeEnv({ width: 64, height: 48 });
      const { decodeForeignImageForOpen } = await import('./foreignImageDecode');
      const overReply = await decodeForeignImageForOpen({ foreign: 'surface', file: heicFile('heic.heic'), maxTextureSize: 32 });
      expect('png' in overReply).toBe(true);
      expect(env.bitmaps).toHaveLength(1);
      expect(env.bitmaps[0]!.close).toHaveBeenCalledTimes(1);
    }

    // 3) Null 2D context closes the bitmap and falls back to libheif.
    vi.resetModules();
    {
      const env = makeNativeEnv({ nullContext: true });
      const { decodeForeignImageForOpen } = await import('./foreignImageDecode');
      const fallbackReply = await decodeForeignImageForOpen({ foreign: 'surface', file: heicFile('heic.heic') });
      expect('pixels' in fallbackReply).toBe(true);
      expect(env.bitmaps).toHaveLength(1);
      expect(env.bitmaps[0]!.close).toHaveBeenCalledTimes(1);
    }

    // 4) Exceeding MAX_FOREIGN_PIXELS closes the bitmap and throws ForeignImageDecodeError.
    vi.resetModules();
    {
      const env = makeNativeEnv({ width: 10_000, height: 10_000 });
      const { decodeForeignImageForOpen, ForeignImageDecodeError } = await import('./foreignImageDecode');
      await expect(decodeForeignImageForOpen({ foreign: 'surface', file: heicFile('heic.heic') }))
        .rejects.toBeInstanceOf(ForeignImageDecodeError);
      expect(env.bitmaps).toHaveLength(1);
      expect(env.bitmaps[0]!.close).toHaveBeenCalledTimes(1);
    }
  });

  it('surfaces HeicDecoderUnavailableError when libheifWasm fails to load on the WASM path and recovers on retry', async () => {
    const env = makeNativeEnv({ imageDecoderSupported: false });
    const real = await vi.importActual<typeof import('./libheifWasm')>('./libheifWasm');
    let online = false;
    vi.resetModules();
    vi.doMock('./libheifWasm', () => ({
      default: () => (online ? real.default() : Promise.reject(new Error('libheif.wasm: HTTP 503'))),
    }));
    const { decodeForeignImageForOpen, HeicDecoderUnavailableError } = await import('./foreignImageDecode');

    await expect(decodeForeignImageForOpen({ foreign: 'surface', file: heicFile('heic.heic') }))
      .rejects.toBeInstanceOf(HeicDecoderUnavailableError);
    expect(env.createBitmap).not.toHaveBeenCalled();

    online = true;
    const recovered = await decodeForeignImageForOpen({ foreign: 'surface', file: heicFile('heic.heic') });
    expect('pixels' in recovered && recovered.pixels.width === 64 && recovered.pixels.height === 48).toBe(true);
  });

  it('extracts the exact same ICC/nclx profile as libheif from ISOBMFF colr boxes without loading WASM', async () => {
    const { decodeHeic, extractHeicColorProfile } = await import('./foreignImageDecode');
    for (const bytes of [
      fixture('heic.heic'),
      fixture('heic-display-p3.heic'),
      heicWithNclx(12, 13),
      heicWithNclx(9, 1),
      heicWithNclx(1, 13),
      heicWithNclx(2, 2),
      heicWithNclx(9, 16),
      heicWithNclx(12, 16),
    ]) {
      const ref = await decodeHeic(bytes);
      expect(extractHeicColorProfile(bytes)).toEqual(ref.iccProfile);
    }
    expect(extractHeicColorProfile(new Uint8Array(0))).toBeNull();
    expect(extractHeicColorProfile(new Uint8Array([0, 0, 0, 8, 0x6d, 0x65, 0x74, 0x61]))).toBeNull();
  });

  it('never intercepts camera RAW (DNG) files with the native HEIC path', async () => {
    const env = makeNativeEnv();
    const dngBytes = writeSyntheticDng({
      patches: [[200, 60, 40], [60, 160, 80], [50, 80, 190], [128, 128, 128]],
      columns: 2,
      patchSize: 16,
    }).bytes;
    const rawDecode = vi.fn(async () => ({ width: 32, height: 32, data: new Uint8Array(32 * 32 * 4).fill(42) }));
    vi.doMock('./rawImageDecode', () => ({ decodeRawImage: rawDecode }));
    try {
      const { decodeForeignImageForOpen } = await import('./foreignImageDecode');
      const reply = await decodeForeignImageForOpen({
        foreign: 'surface',
        file: new File([dngBytes as Uint8Array<ArrayBuffer>], 'shot.dng'),
      });
      expect('pixels' in reply && reply.pixels.width === 32).toBe(true);
      expect(rawDecode).toHaveBeenCalledTimes(1);
      expect(env.createBitmap).not.toHaveBeenCalled();
    } finally {
      vi.doUnmock('./rawImageDecode');
    }
  });
});
