// pf-pngwasm: browser PNG export and PNG Size Pack go through the pinned png-encoder WASM module, with pngWriter as
// the fallback and the reference. Synthetic pixels only.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';

import { encodePixelsToBlob } from './exportEncoders';
import { PNG_WASM_EXPORT_MODE, PNG_WASM_PACK_MODE, PNG_WASM_SHA256, encodePngWasm, pngWasmEncodeCalls, setPngWasmSourceForTests } from './pngWasmEncode';
import { encodeRgba8Png, encodeRgba8PngFastBytes } from './pngWriter';
import { processPack } from './pngSizePack/process';
import { decodePngPixels } from '@/lib/image/pngDecoder';

const WASM_PATH = new URL('../../../native/png-wasm/png_encoder.wasm', import.meta.url);
const realSource = async () => new Uint8Array(readFileSync(WASM_PATH));
const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());
const same = (a: Uint8Array, b: Uint8Array) => Buffer.from(a).equals(Buffer.from(b));

/** Textured product-like pixels with a full alpha range (straight alpha, including alpha 0 with colour). */
function synthetic(width: number, height: number, seed = 11) {
  const data = new Uint8Array(width * height * 4);
  let s = seed;
  const rand = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const o = (y * width + x) * 4;
    const disc = ((x - width / 2) / (width / 3)) ** 2 + ((y - height / 2) / (height / 3)) ** 2 < 1;
    data[o] = disc ? 180 + Math.round(rand() * 60) : 250;
    data[o + 1] = disc ? 60 + (x % 13) * 9 : 250;
    data[o + 2] = disc ? 40 + Math.round(rand() * 20) : 250;
    data[o + 3] = x < width / 8 ? (x * 37 + y) & 255 : 255;
  }
  return { width, height, data };
}

describe('PNG export through the png-encoder WASM module', () => {
  afterEach(() => setPngWasmSourceForTests(null));

  it('pins the committed binary (the CLI loader digest is pinned in scripts/check-bundle-budget.lazyWasm.test.ts)', () => {
    expect(createHash('sha256').update(readFileSync(WASM_PATH)).digest('hex')).toBe(PNG_WASM_SHA256);
  });

  it('routes an Export PNG through encode_rgba8 and decodes to identical pixels as the JS writer', async () => {
    const image = synthetic(173, 91);
    const before = pngWasmEncodeCalls();
    const wasm = await bytesOf(await encodePixelsToBlob(image, { format: 'png', omitColorProfile: true }));
    // The production export path reached the WASM encoder (call count went up by one).
    expect(pngWasmEncodeCalls() - before).toBe(1);
    const js = encodeRgba8PngFastBytes(image);
    expect(same(wasm, js)).toBe(false); // a different encoder
    const decodedWasm = await decodePngPixels(wasm), decodedJs = await decodePngPixels(js);
    expect(decodedWasm.width).toBe(173);
    expect(Buffer.from(decodedWasm.data).equals(Buffer.from(image.data))).toBe(true);
    expect(Buffer.from(decodedWasm.data).equals(Buffer.from(decodedJs.data))).toBe(true);
  });

  it.each([
    ['a logo as a palette', 3, (i: number) => [i % 7 * 30, 10, 200, 255]],
    ['a logo on nothing as a palette, with the color under the clear places', 3, (i: number) => [i % 7 * 30, 10, 200, i % 5 * 60]],
    ['exactly 256 colors as a palette', 3, (i: number) => [i % 256, 0, 0, 255]],
    ['257 colors without alpha', 2, (i: number) => [i % 257 & 255, i % 257 >> 8, 0, 255]],
    ['many colors with a clear place with alpha', 6, (i: number) => [i & 255, i >> 8, 0, i === 700 ? 0 : 255]],
  ] as const)('writes %s and reads back every pixel, tagged as sRGB', async (_name, colorType, pixel) => {
    const image = { width: 40, height: 30, data: Uint8Array.from({ length: 40 * 30 * 4 }, (_, at) => pixel(at >> 2)[at % 4]!) };
    const png = await bytesOf(await encodePixelsToBlob(image, { format: 'png', resolution: 300 }));
    expect(png[25]).toBe(colorType);
    expect(same((await decodePngPixels(png)).data as Uint8Array, image.data)).toBe(true);
    // The profile has to stand before a palette.
    const text = new TextDecoder('latin1').decode(png), palette = text.indexOf('PLTE');
    expect(text.indexOf('iCCP')).toBeGreaterThan(0);
    if (palette > 0) expect(text.indexOf('iCCP')).toBeLessThan(palette);
  });

  it('writes the quick PNG of a copy with the same pixels', async () => {
    const image = synthetic(173, 91);
    const quick = await bytesOf(await encodePixelsToBlob(image, { format: 'png', quickPng: true }));
    expect(same(quick, await bytesOf(await encodePixelsToBlob(image, { format: 'png' })))).toBe(false);
    expect(same((await decodePngPixels(quick)).data as Uint8Array, image.data)).toBe(true);
  });

  it('falls back to the JS writer (same bytes as before) and latches when the digest does not match', async () => {
    const image = synthetic(40, 30);
    setPngWasmSourceForTests(realSource, '0'.repeat(64));
    expect(await encodePngWasm(image.data, 40, 30, PNG_WASM_EXPORT_MODE)).toBeNull();
    const bytes = await bytesOf(await encodePixelsToBlob(image, { format: 'png', omitColorProfile: true }));
    expect(same(bytes, encodeRgba8PngFastBytes(image))).toBe(true);
    // Latched: even a good source is not retried until the seam resets.
    expect(await encodePngWasm(image.data, 40, 30, PNG_WASM_EXPORT_MODE)).toBeNull();
  });

  it('falls back when the source cannot be fetched, and refuses bad sizes and modes', async () => {
    const image = synthetic(8, 8);
    setPngWasmSourceForTests(() => Promise.reject(new Error('offline')));
    expect(await encodePngWasm(image.data, 8, 8, PNG_WASM_EXPORT_MODE)).toBeNull();
    setPngWasmSourceForTests(realSource);
    expect(await encodePngWasm(image.data, 8, 7, PNG_WASM_EXPORT_MODE)).toBeNull(); // length mismatch
    expect(await encodePngWasm(image.data, 0, 8, PNG_WASM_EXPORT_MODE)).toBeNull();
    expect(await encodePngWasm(image.data, 8, 8, 0xff00)).toBeNull(); // unknown deflate level
    expect(await encodePngWasm(image.data, 8, 8, PNG_WASM_PACK_MODE)).not.toBeNull();
  });

  it('PNG Size Pack encodes through WASM and its rows decode to the same pixels as the JS path', async () => {
    const source = synthetic(24, 16).data.slice(); for (let i = 3; i < source.length; i += 4) source[i] = 255;
    const file = new File([new Uint8Array(encodeRgba8Png({ width: 24, height: 16, data: source }))], 'a.png');
    const run = async () => {
      const replies: Array<{ outcome?: { state: string; bytes?: Uint8Array } }> = [];
      await processPack({ files: [file], targets: [{ name: 't', width: 12, height: 8 }], generation: 1, srgb: true, task: 'process' } as never, (r) => replies.push(r as never));
      return replies.find((r) => r.outcome?.state === 'ready')!.outcome!.bytes!;
    };
    const before = pngWasmEncodeCalls();
    const viaWasm = await run();
    expect(pngWasmEncodeCalls() - before).toBe(1);
    setPngWasmSourceForTests(() => Promise.reject(new Error('off')));
    const viaJs = await run();
    expect(pngWasmEncodeCalls() - before).toBe(1); // the fallback did not touch WASM
    expect(Buffer.from((await decodePngPixels(viaWasm)).data).equals(Buffer.from((await decodePngPixels(viaJs)).data))).toBe(true);
  });
});
