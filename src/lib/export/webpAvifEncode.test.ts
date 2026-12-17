// pf-webpavif: the lazy libwebp/libavif module, its pins, its fallbacks, and the editor's Safari WebP path.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { encodePixelsToBlob, setWebpWasmEncoder } from './encoding';
import {
  AVIF_ENC_GLUE, AVIF_ENC_WASM, AVIF_ENC_WASM_BYTES, AVIF_ENC_WASM_SHA256, AVIF_MIN_SPEED, WEBP_ENC_WASM,
  WEBP_ENC_WASM_BYTES, WEBP_ENC_WASM_SHA256, avifOptionsFor, avifSpeed, createSyncCodec, encodeWebpWasm,
  setWebpWasmFactoryForTests, setWebpWasmSourceForTests, webpWasmEncodeCalls, type EmscriptenFactory, type SyncCodecHost,
} from './webpAvifEncode';

const requireHere = createRequire(import.meta.url);
const host = (warn: (line: string) => void = () => undefined): SyncCodecHost => ({
  readWasm: (specifier) => readFileSync(requireHere.resolve(specifier)),
  requireFactory: (specifier) => (requireHere(specifier) as { default: EmscriptenFactory }).default,
  sha256Hex: (bytes) => createHash('sha256').update(bytes).digest('hex'),
  warn,
});

function gradient(width: number, height: number, alphaAt = -1): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    const x = i % width, y = Math.floor(i / width);
    data[i * 4] = (x * 255 / width) | 0; data[i * 4 + 1] = (y * 255 / height) | 0;
    data[i * 4 + 2] = ((x ^ y) * 4) & 255; data[i * 4 + 3] = i === alphaAt ? 0 : 255;
  }
  return data;
}

const ascii = (bytes: Uint8Array, from: number, to: number): string => String.fromCharCode(...bytes.subarray(from, to));

function webpChunks(bytes: Uint8Array): string[] {
  const chunks: string[] = [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let at = 12; at + 8 <= bytes.length;) {
    chunks.push(ascii(bytes, at, at + 4));
    const length = view.getUint32(at + 4, true);
    at += 8 + length + (length % 2);
  }
  return chunks;
}

/** Safari's canvas: every requested type comes back as PNG. Chrome's: WebP as asked. */
function installCanvas(writes: 'png' | 'webp'): { calls: string[] } {
  const calls: string[] = [];
  class FakeImageData {
    data: Uint8ClampedArray; width: number; height: number;
    constructor(data: Uint8ClampedArray, width: number, height: number) { this.data = data; this.width = width; this.height = height; }
  }
  class FakeCanvas {
    width: number; height: number;
    constructor(width: number, height: number) { this.width = width; this.height = height; }
    getContext() { return { putImageData: () => undefined }; }
    convertToBlob(options?: { type?: string }) {
      calls.push(options?.type ?? '');
      return Promise.resolve(writes === 'png'
        ? new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], { type: 'image/png' })
        : new Blob([new Uint8Array([...'RIFF'].map((c) => c.charCodeAt(0)).concat([4, 0, 0, 0], [...'WEBP'].map((c) => c.charCodeAt(0))))], { type: 'image/webp' }));
    }
  }
  vi.stubGlobal('ImageData', FakeImageData);
  vi.stubGlobal('OffscreenCanvas', FakeCanvas);
  return { calls };
}

afterEach(() => {
  setWebpWasmEncoder(null);
  setWebpWasmSourceForTests(null);
  setWebpWasmFactoryForTests(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('pinned binaries', () => {
  it.each([
    [WEBP_ENC_WASM, WEBP_ENC_WASM_SHA256, WEBP_ENC_WASM_BYTES],
    [AVIF_ENC_WASM, AVIF_ENC_WASM_SHA256, AVIF_ENC_WASM_BYTES],
  ])('%s matches its pinned SHA-256 and size', (specifier, sha, size) => {
    const bytes = readFileSync(requireHere.resolve(specifier));
    expect(bytes.byteLength).toBe(size);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(sha);
  });
});

describe('encodeWebpWasm (worker/browser loader)', () => {
  it('writes deterministic lossy VP8, the same bytes the CLI host writes', async () => {
    const pixels = gradient(64, 48);
    const first = await encodeWebpWasm(pixels, 64, 48, 80);
    const second = await encodeWebpWasm(pixels, 64, 48, 80);
    expect(first).not.toBeNull();
    expect([ascii(first!, 0, 4), ascii(first!, 8, 12)]).toEqual(['RIFF', 'WEBP']);
    expect(webpChunks(first!)).toEqual(['VP8 ']);
    expect(second).toEqual(first);
    expect(createSyncCodec('webp', host()).encode(pixels, 64, 48, 80)).toEqual(first);
  });

  it('keeps alpha in an ALPH chunk when a pixel is not opaque', async () => {
    const bytes = await encodeWebpWasm(gradient(32, 32, 5), 32, 32, 75);
    expect(webpChunks(bytes!)).toEqual(['VP8X', 'ALPH', 'VP8 ']);
  });

  it('refuses bad input without loading anything', async () => {
    expect(await encodeWebpWasm(new Uint8Array(15), 2, 2, 80)).toBeNull();
    expect(await encodeWebpWasm(gradient(2, 2), 2, 2, 101)).toBeNull();
    expect(await encodeWebpWasm(gradient(2, 2), 2, 2, 50.5)).toBeNull();
  });

  it('returns null and latches when the WASM cannot be fetched', async () => {
    let fetches = 0;
    setWebpWasmSourceForTests(() => { fetches += 1; return Promise.reject(new Error('offline')); });
    expect(await encodeWebpWasm(gradient(8, 8), 8, 8, 80)).toBeNull();
    expect(await encodeWebpWasm(gradient(8, 8), 8, 8, 80)).toBeNull();
    expect(fetches).toBe(1);
  });

  it('never compiles a binary whose digest does not match the pin', async () => {
    setWebpWasmSourceForTests(null, '0'.repeat(64));
    expect(await encodeWebpWasm(gradient(8, 8), 8, 8, 80)).toBeNull();
  });

  it('returns null and stops calling a codec that traps', async () => {
    let built = 0;
    setWebpWasmFactoryForTests(async (arg) => {
      built += 1;
      const mod = await (requireHere('@jsquash/webp/codec/enc/webp_enc_simd.js') as { default: EmscriptenFactory }).default(arg) as object;
      return Object.assign(mod, { encode: () => { throw new Error('RuntimeError: unreachable'); } });
    });
    const before = webpWasmEncodeCalls();
    expect(await encodeWebpWasm(gradient(8, 8), 8, 8, 80)).toBeNull();
    expect(await encodeWebpWasm(gradient(8, 8), 8, 8, 80)).toBeNull();
    expect(built).toBe(1);
    expect(webpWasmEncodeCalls() - before).toBe(1);
  });
});

describe('encodePixelsToBlob lossy WebP', () => {
  const image = () => ({ width: 24, height: 16, data: gradient(24, 16) });

  it('without a registered encoder, a PNG-only canvas still refuses WebP (main behaviour)', async () => {
    installCanvas('png');
    await expect(encodePixelsToBlob(image(), { format: 'webp', quality: 0.8, omitColorProfile: true }))
      .rejects.toThrow('This browser cannot save as WEBP. Choose PNG or JPEG.');
  });

  it('a PNG-only canvas (Safari) gets the libwebp bytes when the encoder is registered', async () => {
    const { calls } = installCanvas('png');
    setWebpWasmEncoder(encodeWebpWasm);
    const blob = await encodePixelsToBlob(image(), { format: 'webp', quality: 0.8, omitColorProfile: true });
    expect(calls).toEqual(['image/webp']);
    expect(blob.type).toBe('image/webp');
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(await encodeWebpWasm(image().data, 24, 16, 80));
  });

  it('the sRGB profile is spliced into the WASM bytes like canvas bytes', async () => {
    installCanvas('png');
    setWebpWasmEncoder(encodeWebpWasm);
    const bytes = new Uint8Array(await (await encodePixelsToBlob(image(), { format: 'webp', quality: 0.8 })).arrayBuffer());
    expect(webpChunks(bytes)).toEqual(['VP8X', 'ICCP', 'VP8 ']);
  });

  it('a failed load keeps the refusal, never a PNG under the WebP name', async () => {
    installCanvas('png');
    setWebpWasmEncoder(() => Promise.resolve(null));
    await expect(encodePixelsToBlob(image(), { format: 'webp', quality: 0.8, omitColorProfile: true }))
      .rejects.toThrow('This browser cannot save as WEBP.');
  });

  it('a canvas that writes WebP keeps its own bytes and never reaches the WASM encoder', async () => {
    installCanvas('webp');
    const wasm = vi.fn(encodeWebpWasm);
    setWebpWasmEncoder(wasm);
    const blob = await encodePixelsToBlob(image(), { format: 'webp', quality: 0.8, omitColorProfile: true });
    expect(ascii(new Uint8Array(await blob.arrayBuffer()), 0, 4)).toBe('RIFF');
    expect(blob.size).toBe(12);
    expect(wasm).not.toHaveBeenCalled();
  });

  it('AVIF on a PNG-only canvas is unchanged: still refused (AVIF is CLI-only for now)', async () => {
    installCanvas('png');
    setWebpWasmEncoder(encodeWebpWasm);
    await expect(encodePixelsToBlob(image(), { format: 'avif', quality: 0.8 })).rejects.toThrow('This browser cannot save as AVIF.');
  });
});

describe('createSyncCodec (CLI host)', () => {
  it('writes an AVIF (ftyp avif) at the capped speed and never runs slower than the floor', () => {
    const codec = createSyncCodec('avif', host());
    const bytes = codec.encode(gradient(40, 30), 40, 30, 60, 2);
    expect(ascii(bytes!, 4, 12)).toBe('ftypavif');
    expect(avifSpeed(2)).toBe(AVIF_MIN_SPEED);
    expect(avifSpeed(12)).toBe(10);
    expect(avifOptionsFor(60, 0).speed).toBe(AVIF_MIN_SPEED);
    expect(codec.encode(gradient(40, 30), 40, 30, 60, 2)).toEqual(codec.encode(gradient(40, 30), 40, 30, 60, 6));
  });

  it('a digest mismatch is one warning and null, with nothing instantiated', () => {
    const warnings: string[] = [];
    const required: string[] = [];
    const base = host((line) => warnings.push(line));
    const codec = createSyncCodec('avif', { ...base, requireFactory: (s) => { required.push(s); return base.requireFactory(s); } }, 'f'.repeat(64));
    expect(codec.encode(gradient(8, 8), 8, 8, 60)).toBeNull();
    expect(codec.encode(gradient(8, 8), 8, 8, 60)).toBeNull();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/^avif-wasm: unavailable \(sha256 /u);
    expect(required).toEqual([]);
    expect(AVIF_ENC_GLUE).toBe('@jsquash/avif/codec/enc/avif_enc.js');
  });
});
