// w-jpegexportwasm: the q >= 0.90 JPEG export goes through the pinned jpeg-encoder WASM module, with jpeg-js as the
// fallback. Synthetic pixels only.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import encodeJpeg from 'jpeg-js/lib/encoder.js';
import { decode as decodeJpeg } from 'jpeg-js';

import { encodePixelsToBlob } from './exportEncoders';
import { JPEG_WASM_SHA256, encodeJpegWasm, jpegWasmEncodeCalls, setJpegWasmSourceForTests } from './jpegWasmEncode';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { JPEG_WASM_SHA256 as CLI_JPEG_WASM_SHA256 } from '@/../scripts/marketplaceBatch/jpegWasmEncoder';

const WASM_PATH = new URL('../../../native/jpeg-wasm/jpeg_encoder.wasm', import.meta.url);

/** Opaque product-like pixels: white ground, a coloured textured disc, hard dark strokes (chroma edges). */
function synthetic(width: number, height: number, seed = 7) {
  const data = new Uint8Array(width * height * 4);
  let s = seed;
  const rand = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const o = (y * width + x) * 4;
    const dx = (x - width * 0.45) / (width * 0.3), dy = (y - height * 0.5) / (height * 0.35);
    let r = 255, g = 255, b = 255;
    if (dx * dx + dy * dy < 1) {
      const tex = Math.sin(x * 0.4) * 20 + (rand() - 0.5) * 30;
      r = 200 + tex; g = 60 + tex; b = 40 + (x % 7) * 20;
    } else if (y > height * 0.85 && x % 9 < 2) {
      r = 20; g = 30; b = 220;
    }
    data[o] = Math.max(0, Math.min(255, Math.round(r)));
    data[o + 1] = Math.max(0, Math.min(255, Math.round(g)));
    data[o + 2] = Math.max(0, Math.min(255, Math.round(b)));
    data[o + 3] = 255;
  }
  return { width, height, data };
}

const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());
const same = (a: Uint8Array, b: Uint8Array) => Buffer.from(a).equals(Buffer.from(b));

/** Marker segments before the first SOS: [marker, payload]. */
function segments(bytes: Uint8Array): Array<[number, Uint8Array]> {
  const out: Array<[number, Uint8Array]> = [];
  for (let at = 2; at + 4 <= bytes.length;) {
    expect(bytes[at]).toBe(0xff);
    const marker = bytes[at + 1]!;
    const length = (bytes[at + 2]! << 8) | bytes[at + 3]!;
    out.push([marker, bytes.subarray(at + 4, at + 2 + length)]);
    if (marker === 0xda) break;
    at += 2 + length;
  }
  return out;
}

/** SOF0/SOF2 component sampling bytes (0x11 = 1x1). */
function sofSampling(bytes: Uint8Array): { marker: number; sampling: number[] } {
  const sof = segments(bytes).find(([marker]) => marker === 0xc0 || marker === 0xc2);
  expect(sof).toBeDefined();
  const [marker, payload] = sof!;
  const components = payload[5]!;
  return { marker, sampling: Array.from({ length: components }, (_, index) => payload[7 + index * 3]!) };
}

/** Max and mean absolute error per RGB channel of a decoded JPEG against the source. */
function errorVs(source: Uint8Array, jpegBytes: Uint8Array) {
  const decoded = decodeJpeg(jpegBytes, { useTArray: true, formatAsRGBA: true });
  const max = [0, 0, 0], sum = [0, 0, 0];
  const pixels = source.length / 4;
  for (let i = 0; i < pixels; i++) for (let c = 0; c < 3; c++) {
    const d = Math.abs(decoded.data[i * 4 + c]! - source[i * 4 + c]!);
    max[c] = Math.max(max[c]!, d); sum[c]! += d;
  }
  return { max, mean: sum.map((value) => value / pixels) };
}

const jpegJsBytes = (image: ReturnType<typeof synthetic>, quality: number) =>
  new Uint8Array(encodeJpeg(image, quality).data as Uint8Array);
const exportJpeg = (image: ReturnType<typeof synthetic>, quality: number, extra: Record<string, unknown> = {}) =>
  encodePixelsToBlob(image, { format: 'jpeg', quality, omitColorProfile: true, ...extra });
const realSource = async () => new Uint8Array(readFileSync(WASM_PATH));

describe('full-quality JPEG export through the jpeg-encoder WASM module', () => {
  afterEach(() => {
    setJpegWasmSourceForTests(null);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('pins the same binary as the CLI loader', () => {
    const digest = createHash('sha256').update(readFileSync(WASM_PATH)).digest('hex');
    expect(digest).toBe(JPEG_WASM_SHA256);
    expect(CLI_JPEG_WASM_SHA256).toBe(JPEG_WASM_SHA256);
  });

  it('routes a q0.95 export through encode_rgba8 and writes a valid 4:4:4 JPEG within jpeg-js\'s own error budget', async () => {
    const image = synthetic(160, 120);
    const before = jpegWasmEncodeCalls();
    const wasm = await bytesOf(await exportJpeg(image, 0.95));
    // Rule 12: the production export path reached the WASM encoder.
    expect(jpegWasmEncodeCalls() - before).toBe(1);
    expect(wasm[0]).toBe(0xff); expect(wasm[1]).toBe(0xd8);
    expect(wasm[wasm.length - 2]).toBe(0xff); expect(wasm[wasm.length - 1]).toBe(0xd9);
    const { marker, sampling } = sofSampling(wasm);
    expect([0xc0, 0xc2]).toContain(marker);
    expect(sampling).toEqual([0x11, 0x11, 0x11]);
    const reference = jpegJsBytes(image, 95);
    expect(same(wasm, reference)).toBe(false); // a different encoder
    const ours = errorVs(image.data, wasm);
    const theirs = errorVs(image.data, reference);
    for (let c = 0; c < 3; c++) {
      expect(ours.max[c]).toBeLessThanOrEqual(theirs.max[c]! + 2);
      expect(ours.mean[c]).toBeLessThanOrEqual(theirs.mean[c]! * 1.1 + 0.05);
    }
  });

  it('writes the same metadata segments as the jpeg-js path (density, author, sRGB profile)', async () => {
    const image = synthetic(96, 64);
    const options = { resolution: 300, metadata: { author: 'A B', copyright: 'C' }, omitColorProfile: false };
    const wasm = await bytesOf(await exportJpeg(image, 0.95, options));
    setJpegWasmSourceForTests(() => Promise.reject(new Error('off')));
    const js = await bytesOf(await exportJpeg(image, 0.95, options));
    const app = (bytes: Uint8Array) => segments(bytes)
      .filter(([marker]) => marker >= 0xe0 && marker <= 0xef || marker === 0xfe)
      .map(([marker, payload]) => [marker, Buffer.from(payload).toString('hex')]);
    // jpeg-encoder writes JFIF 1.02, jpeg-js 1.01; density, units and every other segment are byte-equal.
    const wasmApp = app(wasm);
    expect(wasmApp[0]).toEqual([0xe0, '4a46494600010201012c012c0000']);
    expect(app(js)[0]).toEqual([0xe0, '4a46494600010101012c012c0000']);
    expect(wasmApp.length).toBeGreaterThanOrEqual(3);
    expect(wasmApp.slice(1)).toEqual(app(js).slice(1));
  });

  it('uses the CLI\'s mode: the same JPEG bytes as the CLI encoder for the same pixels', async () => {
    const image = synthetic(64, 48);
    const { instantiateJpegWasm, jpegWasmMode } = await import('@/../scripts/marketplaceBatch/jpegWasmEncoder');
    const cli = instantiateJpegWasm(new Uint8Array(readFileSync(WASM_PATH))).encodeRgba8(image.data, 64, 48, jpegWasmMode(95));
    expect(cli).not.toBeNull();
    expect(same(await bytesOf(await exportJpeg(image, 0.95)), cli!)).toBe(true);
  });

  it.each([
    ['a wrong-sha binary', () => setJpegWasmSourceForTests(realSource, 'f'.repeat(64))],
    ['a missing file', () => setJpegWasmSourceForTests(() => Promise.reject(new Error('HTTP 404')))],
    ['an instantiate failure', () => {
      setJpegWasmSourceForTests(realSource);
      vi.spyOn(WebAssembly, 'instantiate').mockRejectedValue(new WebAssembly.LinkError('link'));
    }],
    ['a trap in encode_rgba8', () => {
      setJpegWasmSourceForTests(realSource);
      const real = WebAssembly.instantiate.bind(WebAssembly) as (module: WebAssembly.Module, imports: object) => Promise<WebAssembly.Instance>;
      vi.spyOn(WebAssembly, 'instantiate').mockImplementation((async (module: WebAssembly.Module, imports: object) => {
        const exports = (await real(module, imports)).exports;
        return { exports: { ...exports, encode_rgba8: () => { throw new WebAssembly.RuntimeError('unreachable'); } } };
      }) as unknown as typeof WebAssembly.instantiate);
    }],
  ])('falls back to jpeg-js bytes identical to main\'s on %s', async (_label, arm) => {
    arm();
    const image = synthetic(80, 60);
    for (const quality of [0.9, 0.95, 1]) {
      const out = await bytesOf(await exportJpeg(image, quality));
      expect(same(out, jpegJsBytes(image, Math.round(quality * 100)))).toBe(true);
    }
  });

  it('latches to jpeg-js for the session after a trap: the same pixels give the same bytes on every export', async () => {
    const image = synthetic(40, 30);
    const real = WebAssembly.instantiate.bind(WebAssembly) as (module: WebAssembly.Module, imports: object) => Promise<WebAssembly.Instance>;
    let traps = 1;
    vi.spyOn(WebAssembly, 'instantiate').mockImplementation((async (module: WebAssembly.Module, imports: object) => {
      const exports = (await real(module, imports)).exports as Record<string, unknown>;
      if (traps-- <= 0) return { exports };
      return { exports: { ...exports, encode_rgba8: () => { throw new WebAssembly.RuntimeError('unreachable'); } } };
    }) as unknown as typeof WebAssembly.instantiate);
    setJpegWasmSourceForTests(realSource);
    const first = await bytesOf(await exportJpeg(image, 0.95));
    const second = await bytesOf(await exportJpeg(image, 0.95));
    // ADR 0011 rule 2: one path for the whole session.
    expect(same(second, first)).toBe(true);
    expect(same(second, jpegJsBytes(image, 95))).toBe(true);
    expect(await encodeJpegWasm(image.data, 40, 30, 95)).toBeNull();
  });

  it('latches to jpeg-js for the session after an instantiate failure: the same pixels give the same bytes', async () => {
    const image = synthetic(40, 30);
    const real = WebAssembly.instantiate.bind(WebAssembly) as (module: WebAssembly.Module, imports: object) => Promise<WebAssembly.Instance>;
    let fails = 1;
    vi.spyOn(WebAssembly, 'instantiate').mockImplementation((async (module: WebAssembly.Module, imports: object) => {
      if (fails-- > 0) throw new RangeError('WebAssembly.instantiate(): Out of memory');
      return real(module, imports);
    }) as unknown as typeof WebAssembly.instantiate);
    setJpegWasmSourceForTests(realSource);
    const first = await bytesOf(await exportJpeg(image, 0.95));
    const second = await bytesOf(await exportJpeg(image, 0.95));
    expect(same(first, jpegJsBytes(image, 95))).toBe(true);
    expect(same(second, first)).toBe(true);
  });

  it('keeps concurrent exports on one path when one of them traps: every export of the same pixels is byte-equal', async () => {
    const image = synthetic(40, 30);
    const real = WebAssembly.instantiate.bind(WebAssembly) as (module: WebAssembly.Module, imports: object) => Promise<WebAssembly.Instance>;
    let traps = 1;
    vi.spyOn(WebAssembly, 'instantiate').mockImplementation((async (module: WebAssembly.Module, imports: object) => {
      const exports = (await real(module, imports)).exports as Record<string, unknown>;
      if (traps-- <= 0) return { exports };
      return { exports: { ...exports, encode_rgba8: () => { throw new WebAssembly.RuntimeError('unreachable'); } } };
    }) as unknown as typeof WebAssembly.instantiate);
    setJpegWasmSourceForTests(realSource);
    const [x, y] = await Promise.all([exportJpeg(image, 0.95), exportJpeg(image, 0.95)]);
    const z = await exportJpeg(image, 0.95);
    const [bx, by, bz] = await Promise.all([bytesOf(x), bytesOf(y), bytesOf(z)]);
    expect(same(bx, by)).toBe(true);
    expect(same(by, bz)).toBe(true);
  });

  it.each([[1, 1], [1, 17], [17, 1], [9, 7], [8, 8], [33, 65]])(
    'parity with jpeg-js on transparent pixels at %ix%i (rule 6)',
    async (width, height) => {
      const image = synthetic(width, height, width * 31 + height);
      const alphas = [0, 1, 128, 255];
      for (let i = 0; i < width * height; i++) image.data[i * 4 + 3] = alphas[i % alphas.length]!;
      if (width * height === 1) image.data[3] = 0; // the 1x1 cell is fully transparent
      setJpegWasmSourceForTests(() => Promise.reject(new Error('off')));
      const js = await bytesOf(await exportJpeg(image, 0.95));
      setJpegWasmSourceForTests(null);
      const before = jpegWasmEncodeCalls();
      const wasm = await bytesOf(await exportJpeg(image, 0.95));
      expect(jpegWasmEncodeCalls() - before).toBe(1);
      expect(wasm[0]).toBe(0xff); expect(wasm[1]).toBe(0xd8);
      expect(wasm[wasm.length - 2]).toBe(0xff); expect(wasm[wasm.length - 1]).toBe(0xd9);
      const a = decodeJpeg(wasm, { useTArray: true, formatAsRGBA: true });
      const b = decodeJpeg(js, { useTArray: true, formatAsRGBA: true });
      expect([a.width, a.height]).toEqual([width, height]);
      expect([b.width, b.height]).toEqual([width, height]);
      let max = 0;
      for (let i = 0; i < a.data.length; i++) if (i % 4 !== 3) max = Math.max(max, Math.abs(a.data[i]! - b.data[i]!));
      expect(max).toBeLessThanOrEqual(10);
    },
  );

  it('leaves q0.89 JPEG, PNG and WebP exports on their own writers, byte-identical', async () => {
    const image = synthetic(32, 24);
    const before = jpegWasmEncodeCalls();
    class FakeCanvas {
      constructor(readonly width: number, readonly height: number) {}
      getContext() { return { putImageData: () => {} }; }
      convertToBlob({ type, quality }: { type: string; quality?: number }) {
        // The container signature the export checks, then a label naming the writer that ran.
        const magic = type === 'image/jpeg' ? '\xff\xd8\xff' : 'RIFF\0\0\0\0WEBP';
        return Promise.resolve(new Blob([Uint8Array.from(magic, (c) => c.charCodeAt(0)), `canvas ${type} ${String(quality)}`], { type }));
      }
    }
    vi.stubGlobal('OffscreenCanvas', FakeCanvas);
    vi.stubGlobal('ImageData', class { constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {} });
    const text = async (blob: Blob) => new TextDecoder('latin1').decode(await bytesOf(blob)).replace(/^(\xff\xd8\xff|RIFF\0{4}WEBP)/, '');
    expect(await text(await exportJpeg(image, 0.89))).toBe('canvas image/jpeg 0.89');
    expect(await text(await encodePixelsToBlob(image, { format: 'webp', quality: 0.8, omitColorProfile: true }))).toBe('canvas image/webp 0.8');
    const png = await bytesOf(await encodePixelsToBlob(image, { format: 'png', omitColorProfile: true }));
    // PNG now goes through the png-wasm module (pf-pngwasm): not the JS bytes, but the same pixels.
    expect(Buffer.from((await decodePngPixels(png)).data).equals(Buffer.from(image.data))).toBe(true);
    expect(jpegWasmEncodeCalls()).toBe(before);
  });
});
