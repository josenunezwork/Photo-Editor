// A WASM decode returns the glue's own RGBA buffer without a second copy (above the reset threshold since
// desk-decodeview, at every size since desk-decodeinto). The frame is bit-identical to the copy path, owns its whole
// buffer (releaseReplacedRaster can detach it) and stays valid after later decodes (it never aliases a reused WASM heap).
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import encodeJpegWasm, { init as initEncoder } from '@jsquash/jpeg/encode.js';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  JPEG_WASM_PACKAGE,
  JPEG_WASM_RESET_PIXELS,
  decodeJpegRgbaFast,
  jpegWasmFrames,
  jpegWasmInstances,
  setJpegWasmLargeFrameView,
  setJpegWasmResetPixels,
} from './jpegWasmDecode';

const require = createRequire(import.meta.url);
const SMALL = [96, 64] as const, LARGE = [160, 120] as const;
/** Lowered between SMALL and LARGE so tiny synthetic files exercise the large-frame path. */
const TEST_RESET_PIXELS = SMALL[0] * SMALL[1];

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

let small = null as Uint8Array | null, large = null as Uint8Array | null, large2 = null as Uint8Array | null;
const previous = process.env.GIMPSHOP_JPEG_DECODER;

beforeAll(async () => {
  await initEncoder(new WebAssembly.Module(readFileSync(require.resolve(JPEG_WASM_PACKAGE + '/codec/enc/mozjpeg_enc.wasm'))));
  const encode = async ([width, height]: readonly [number, number], seed: number) =>
    new Uint8Array(await encodeJpegWasm({ width, height, data: scene(width, height, seed), colorSpace: 'srgb' } as unknown as ImageData, { quality: 88, chroma_subsample: 2, auto_subsample: false }));
  small = await encode(SMALL, 7);
  large = await encode(LARGE, 9);
  large2 = await encode(LARGE, 13);
  delete process.env.GIMPSHOP_JPEG_DECODER;
});

// The WASM frame path is what is measured, so the libjpeg-turbo add-on (jpegTurboNative.ts) is skipped even when built.
beforeEach(() => { process.env.GIMPSHOP_JPEG_DECODER = 'wasm'; });

afterEach(() => {
  setJpegWasmResetPixels(JPEG_WASM_RESET_PIXELS);
  setJpegWasmLargeFrameView(true);
  if (previous === undefined) delete process.env.GIMPSHOP_JPEG_DECODER;
  else process.env.GIMPSHOP_JPEG_DECODER = previous;
});

function decode(bytes: Uint8Array) {
  const out = decodeJpegRgbaFast(bytes);
  expect(out.backend).toBe('wasm');
  return out;
}

describe('large WASM frames without a second copy', () => {
  it('returns a large frame over the glue buffer, bit-identical to the copy path', () => {
    setJpegWasmResetPixels(TEST_RESET_PIXELS);
    setJpegWasmLargeFrameView(false);
    const before = { ...jpegWasmFrames };
    const copied = decode(large!);
    expect(jpegWasmFrames.copied).toBe(before.copied + 1);
    expect(jpegWasmFrames.views).toBe(before.views);

    setJpegWasmLargeFrameView(true);
    const dropped = jpegWasmInstances.dropped;
    const viewed = decode(large!);
    expect(jpegWasmFrames.views).toBe(before.views + 1);
    expect(jpegWasmFrames.copied).toBe(before.copied + 1);
    expect(jpegWasmInstances.dropped).toBe(dropped + 1);

    expect(viewed.width).toBe(LARGE[0]);
    expect(viewed.height).toBe(LARGE[1]);
    expect(viewed.data).toBeInstanceOf(Uint8Array);
    expect(Buffer.from(viewed.data).equals(Buffer.from(copied.data))).toBe(true);
    // releaseReplacedRaster detaches only whole private ArrayBuffers.
    expect(viewed.data.buffer).toBeInstanceOf(ArrayBuffer);
    expect(viewed.data.byteOffset).toBe(0);
    expect(viewed.data.byteLength).toBe(viewed.data.buffer.byteLength);
  });

  it('a returned large frame stays valid after the next decodes', () => {
    setJpegWasmResetPixels(TEST_RESET_PIXELS);
    const views = jpegWasmFrames.views;
    const first = decode(large!);
    expect(jpegWasmFrames.views).toBe(views + 1);
    const snapshot = Buffer.from(first.data);
    const others = [decode(large2!), decode(small!), decode(small!), decode(large!)];
    expect(jpegWasmFrames.views).toBe(views + 5);
    expect(Buffer.from(first.data).equals(snapshot)).toBe(true);
    for (const other of others) expect(other.data.buffer).not.toBe(first.data.buffer);
    expect(Buffer.from(others[0]!.data).equals(snapshot)).toBe(false);
    expect(Buffer.from(others[3]!.data).equals(snapshot)).toBe(true);
  });

  it('small decodes on a kept instance also skip the second copy, each in its own buffer', () => {
    setJpegWasmResetPixels(TEST_RESET_PIXELS);
    decode(small!);
    const before = { ...jpegWasmFrames };
    const frames = Array.from({ length: 6 }, () => decode(small!));
    expect(jpegWasmFrames.views).toBe(before.views + 6);
    expect(jpegWasmFrames.copied).toBe(before.copied);
    expect(new Set(frames.map((frame) => frame.data.buffer)).size).toBe(6);
    for (const frame of frames) {
      expect(frame.data.byteOffset).toBe(0);
      expect(frame.data.byteLength).toBe(frame.data.buffer.byteLength);
    }
  });

  it('a large file under the default threshold also skips the second copy', () => {
    const before = { ...jpegWasmFrames };
    decode(large!);
    expect(jpegWasmFrames.views).toBe(before.views + 1);
    expect(jpegWasmFrames.copied).toBe(before.copied);
  });
});
