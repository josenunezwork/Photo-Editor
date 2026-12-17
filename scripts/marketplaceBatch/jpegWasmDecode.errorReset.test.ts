// A fatal libjpeg error (error_exit, e.g. a bogus Huffman table) throws out of the mozjpeg WASM glue and leaves that
// instance's stack/decoder state behind. Kept, the instance degrades: after ~70 such files a valid decode never returned,
// after 80 in a row valid files silently fell back to jpeg-js with different pixels. The instance is now dropped after
// any throw. These cases check the refusal is unchanged, valid pixels stay identical, and the heap stays bounded.
// Synthetic JPEG bytes only (made with the package's own encoder); no photos.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import encodeJpegWasm, { init as initEncoder } from '@jsquash/jpeg/encode.js';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { JPEG_WASM_PACKAGE, decodeJpegRgbaFast, jpegDecodeBackends, jpegWasmErrorDrops, jpegWasmHeapBytes } from './jpegWasmDecode';

const require = createRequire(import.meta.url);
const W = 96, H = 64;
const previous = process.env.GIMPSHOP_JPEG_DECODER;
let good = new Uint8Array(0);

beforeAll(async () => {
  await initEncoder(new WebAssembly.Module(readFileSync(require.resolve(JPEG_WASM_PACKAGE + '/codec/enc/mozjpeg_enc.wasm'))));
  const rgba = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < rgba.length; i += 4) { rgba[i] = i % 251; rgba[i + 1] = (i >> 3) % 253; rgba[i + 2] = 128; rgba[i + 3] = 255; }
  good = new Uint8Array(await encodeJpegWasm({ width: W, height: H, data: rgba, colorSpace: 'srgb' } as unknown as ImageData, { quality: 90, progressive: false }));
  // The WASM instance is what is tested, so the libjpeg-turbo add-on is skipped even when built.
  process.env.GIMPSHOP_JPEG_DECODER = 'wasm';
});

afterAll(() => {
  if (previous === undefined) delete process.env.GIMPSHOP_JPEG_DECODER;
  else process.env.GIMPSHOP_JPEG_DECODER = previous;
});

/** A copy whose first DHT claims more than 256 codes: libjpeg's JERR_BAD_HUFF_TABLE, an error_exit (not a warning). */
function bogusHuffman(bytes: Uint8Array): Uint8Array {
  const out = bytes.slice();
  for (let at = 2; at < out.length - 1; at++) if (out[at] === 0xff && out[at + 1] === 0xc4) { out.fill(0xff, at + 5, at + 5 + 16); return out; }
  throw new Error('no DHT');
}

it('80 error_exit files in a row: each is still refused, then a valid file decodes on WASM with the same pixels and heap', () => {
  const before = decodeJpegRgbaFast(good);
  expect(before.backend).toBe('wasm');
  const heap0 = jpegWasmHeapBytes();
  const bad = bogusHuffman(good);
  const drops0 = jpegWasmErrorDrops.dropped, fallbacks0 = jpegDecodeBackends.wasmFallbacks;
  const N = 80;
  let threw = 0;
  for (let n = 0; n < N; n++) { try { decodeJpegRgbaFast(bad); } catch { threw++; } }
  const after = decodeJpegRgbaFast(good);
  expect(threw).toBe(N);
  expect({ backend: after.backend, samePixels: Buffer.from(after.data).equals(Buffer.from(before.data)) }).toEqual({ backend: 'wasm', samePixels: true });
  expect(jpegDecodeBackends.wasmFallbacks - fallbacks0).toBe(N);
  expect(jpegWasmErrorDrops.dropped - drops0).toBe(N);
  expect(jpegWasmHeapBytes()).toBe(heap0);
});

it('100 error_exit files interleaved with valid ones: every valid decode stays on WASM with identical pixels', () => {
  const ref = decodeJpegRgbaFast(good);
  expect(ref.backend).toBe('wasm');
  const bad = bogusHuffman(good);
  const states = new Set<string>();
  for (let n = 1; n <= 100; n++) {
    expect(() => decodeJpegRgbaFast(bad)).toThrow();
    const after = decodeJpegRgbaFast(good);
    states.add(after.backend + (Buffer.from(after.data).equals(Buffer.from(ref.data)) ? ':same' : ':DIFF'));
  }
  expect([...states]).toEqual(['wasm:same']);
});
