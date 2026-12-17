// Every WASM decode makes exactly one full-size copy of the pixels: the glue's own copy out of the WASM heap, which is
// returned as the output buffer. No second copy at any size (above or below the instance reset threshold), for baseline,
// progressive and grey files, and the bytes equal the copy-every-frame path (main's behaviour before this change).
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import encodeJpegWasm, { init as initEncoder } from '@jsquash/jpeg/encode.js';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  JPEG_WASM_PACKAGE,
  JPEG_WASM_RESET_PIXELS,
  decodeJpegRgbaFast,
  jpegWasmFrames,
  setJpegWasmLargeFrameView,
  setJpegWasmResetPixels,
} from './jpegWasmDecode';

const require = createRequire(import.meta.url);
const SIZES = [[48, 32], [96, 64], [160, 120], [257, 131]] as const;

function scene(width: number, height: number, seed: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  let s = seed;
  for (let i = 0; i < out.length; i += 4) {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    const x = (i / 4) % width, y = Math.floor(i / 4 / width);
    out[i] = (x * 255) / width + ((s >>> 28) - 8); out[i + 1] = (x >> 3) % 2 === (y >> 3) % 2 ? 210 : 30; out[i + 2] = (y * 255) / height; out[i + 3] = 255;
  }
  return out;
}

interface Case { name: string; width: number; height: number; bytes: Uint8Array }
let cases = [] as Case[];
const previous = process.env.GIMPSHOP_JPEG_DECODER;

beforeAll(async () => {
  await initEncoder(new WebAssembly.Module(readFileSync(require.resolve(JPEG_WASM_PACKAGE + '/codec/enc/mozjpeg_enc.wasm'))));
  const encode = async (width: number, height: number, seed: number, options: Record<string, unknown>) =>
    new Uint8Array(await encodeJpegWasm({ width, height, data: scene(width, height, seed), colorSpace: 'srgb' } as unknown as ImageData, { quality: 88, auto_subsample: false, ...options }));
  cases = [];
  for (const [width, height] of SIZES) cases.push({ name: `baseline ${width}x${height}`, width, height, bytes: await encode(width, height, width, { progressive: false, chroma_subsample: 2 }) });
  cases.push({ name: 'progressive', width: 96, height: 64, bytes: await encode(96, 64, 5, { progressive: true, chroma_subsample: 2 }) });
  cases.push({ name: 'grey', width: 96, height: 64, bytes: await encode(96, 64, 6, { progressive: false, color_space: 1 }) });
  delete process.env.GIMPSHOP_JPEG_DECODER;
});

// The WASM frame path is what is measured, so the libjpeg-turbo add-on (jpegTurboNative.ts) is skipped even when built.
beforeEach(() => { process.env.GIMPSHOP_JPEG_DECODER = 'wasm'; });

afterEach(() => {
  vi.restoreAllMocks();
  setJpegWasmResetPixels(JPEG_WASM_RESET_PIXELS);
  setJpegWasmLargeFrameView(true);
  if (previous === undefined) delete process.env.GIMPSHOP_JPEG_DECODER;
  else process.env.GIMPSHOP_JPEG_DECODER = previous;
});

/** Decodes and counts our own full-size copies: `Uint8Array.prototype.set` calls carrying a whole frame. */
function decodeCounting(c: Case) {
  const frameBytes = c.width * c.height * 4;
  const set = vi.spyOn(Uint8Array.prototype, 'set');
  const before = { ...jpegWasmFrames };
  const out = decodeJpegRgbaFast(c.bytes);
  const fullSizeSets = set.mock.calls.filter(([source]) => (source as ArrayLike<number>).length >= frameBytes).length;
  set.mockRestore();
  expect(out.backend).toBe('wasm');
  return { out, fullSizeSets, copied: jpegWasmFrames.copied - before.copied, views: jpegWasmFrames.views - before.views };
}

describe('one full-size pixel copy per WASM decode', () => {
  it.each([
    ['under the reset threshold (default 24 MP)', JPEG_WASM_RESET_PIXELS],
    ['above the reset threshold', 1],
  ])('%s: the glue copy is the output, never copied again, bytes equal the copy path', (_label, threshold) => {
    for (const c of cases) {
      setJpegWasmResetPixels(threshold);
      setJpegWasmLargeFrameView(false);
      const reference = decodeCounting(c);
      expect(reference.copied, `${c.name} copy path`).toBe(1);
      expect(reference.fullSizeSets, `${c.name} copy path spy`).toBe(1);

      setJpegWasmLargeFrameView(true);
      const got = decodeCounting(c);
      // The glue's copy out of the heap is the one copy; ours would be the second.
      expect(got.fullSizeSets, `${c.name}: full-size copies after the glue's`).toBe(0);
      expect(got.copied, c.name).toBe(0);
      expect(got.views, c.name).toBe(1);

      expect(got.out.width).toBe(c.width);
      expect(got.out.height).toBe(c.height);
      expect(got.out.data).toBeInstanceOf(Uint8Array);
      expect(Buffer.from(got.out.data).equals(Buffer.from(reference.out.data)), c.name).toBe(true);
      // releaseReplacedRaster detaches only whole private ArrayBuffers.
      expect(got.out.data.buffer).toBeInstanceOf(ArrayBuffer);
      expect(got.out.data.byteOffset).toBe(0);
      expect(got.out.data.byteLength).toBe(got.out.data.buffer.byteLength);
    }
  });

  it('frames kept from a reused instance stay intact across later decodes', () => {
    const kept = cases.map((c) => ({ c, out: decodeCounting(c).out }));
    const snapshots = kept.map(({ out }) => Buffer.from(out.data));
    for (const c of [...cases].reverse()) decodeCounting(c);
    kept.forEach(({ c, out }, i) => expect(Buffer.from(out.data).equals(snapshots[i]!), c.name).toBe(true));
    const buffers = new Set(kept.map(({ out }) => out.data.buffer));
    expect(buffers.size).toBe(kept.length);
  });
});
