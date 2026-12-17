// The WASM decoder's instance is dropped after a decode above the reset threshold, so its grown heap can be collected
// (the numbers are in scripts/bench/jpegWasmHeap/measure.ts). Pixels are identical across a re-instantiation; small
// files keep one instance for the process; and a dropped instance's memory is actually collectable (the emscripten
// glue's own globalThis.ImageData class would otherwise keep the first instance alive for the process).
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import encodeJpegWasm, { init as initEncoder } from '@jsquash/jpeg/encode.js';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  JPEG_WASM_PACKAGE,
  JPEG_WASM_RESET_PIXELS,
  decodeJpegRgbaFast,
  jpegWasmHeapBytes,
  jpegWasmInstances,
  setJpegWasmResetPixels,
} from './jpegWasmDecode';

const require = createRequire(import.meta.url);
const SMALL = [96, 64] as const, LARGE = [160, 120] as const;
/** The tests lower the threshold between SMALL and LARGE so tiny synthetic files exercise the reset. */
const TEST_RESET_PIXELS = SMALL[0] * SMALL[1];

function scene(width: number, height: number, seed: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  let s = seed;
  for (let i = 0; i < out.length; i += 4) {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    const x = (i / 4) % width, y = Math.floor(i / 4 / width);
    out[i] = (x * 255) / width + ((s >>> 28) - 8); out[i + 1] = (x >> 4) % 2 === (y >> 4) % 2 ? 220 : 40; out[i + 2] = (y * 255) / height; out[i + 3] = 255;
  }
  return out;
}

let small = null as Uint8Array | null, large = null as Uint8Array | null;
const previous = process.env.GIMPSHOP_JPEG_DECODER;

beforeAll(async () => {
  await initEncoder(new WebAssembly.Module(readFileSync(require.resolve(JPEG_WASM_PACKAGE + '/codec/enc/mozjpeg_enc.wasm'))));
  const encode = async ([width, height]: readonly [number, number], seed: number) =>
    new Uint8Array(await encodeJpegWasm({ width, height, data: scene(width, height, seed), colorSpace: 'srgb' } as unknown as ImageData, { quality: 88, chroma_subsample: 2, auto_subsample: false }));
  small = await encode(SMALL, 3);
  large = await encode(LARGE, 5);
  delete process.env.GIMPSHOP_JPEG_DECODER;
});

// The WASM instance is what is measured, so the libjpeg-turbo add-on (jpegTurboNative.ts) is skipped even when built.
beforeEach(() => { process.env.GIMPSHOP_JPEG_DECODER = 'wasm'; });

afterEach(() => {
  setJpegWasmResetPixels(JPEG_WASM_RESET_PIXELS);
  if (previous === undefined) delete process.env.GIMPSHOP_JPEG_DECODER;
  else process.env.GIMPSHOP_JPEG_DECODER = previous;
});

function decode(bytes: Uint8Array) {
  const out = decodeJpegRgbaFast(bytes);
  expect(out.backend).toBe('wasm');
  return out;
}

describe('WASM instance reset after a large decode', () => {
  it('keeps the default threshold between a 12 MP and a 64 MP photo', () => {
    expect(JPEG_WASM_RESET_PIXELS).toBeGreaterThanOrEqual(12_000_000);
    expect(JPEG_WASM_RESET_PIXELS).toBeLessThan(64_000_000);
  });

  it('a run of small files never re-instantiates', () => {
    setJpegWasmResetPixels(TEST_RESET_PIXELS);
    decode(small!);
    const before = { ...jpegWasmInstances };
    for (let i = 0; i < 10; i += 1) decode(small!);
    expect(jpegWasmInstances).toEqual(before);
    expect(jpegWasmHeapBytes()).toBeGreaterThan(0);
  });

  it('drops the instance after a large file and decodes bit-identically in the fresh one', () => {
    setJpegWasmResetPixels(Infinity);
    const keptLarge = decode(large!), keptSmall = decode(small!);
    setJpegWasmResetPixels(TEST_RESET_PIXELS);
    const before = { ...jpegWasmInstances };
    const first = decode(large!);
    // The drop happened (rule 12: the reset path ran), and nothing holds the old heap through this module.
    expect(jpegWasmInstances.dropped).toBe(before.dropped + 1);
    expect(jpegWasmHeapBytes()).toBe(0);
    const afterSmall = decode(small!);
    const second = decode(large!);
    // The small file instantiated the fresh instance; the second large file used it and dropped it again.
    expect(jpegWasmInstances).toEqual({ created: before.created + 1, dropped: before.dropped + 2 });
    for (const [a, b] of [[first, keptLarge], [second, keptLarge], [afterSmall, keptSmall]] as const) {
      expect([a.width, a.height]).toEqual([b.width, b.height]);
      expect(Buffer.from(a.data).equals(Buffer.from(b.data))).toBe(true);
    }
    // The returned pixels are the caller's own copy, untouched by the later decodes into other instances.
    expect(Buffer.from(first.data).equals(Buffer.from(keptLarge.data))).toBe(true);
    expect(first.data.buffer.byteLength).toBe(first.data.byteLength);
  });

  it('a dropped instance is garbage-collectable, the first one included', async () => {
    setFlagsFromString('--expose-gc');
    const gc = runInNewContext('gc') as () => void;
    const created: WeakRef<WebAssembly.Instance>[] = [];
    const Original = WebAssembly.Instance;
    const Tracking = function (module: WebAssembly.Module, imports?: WebAssembly.Imports) {
      const instance = new Original(module, imports);
      created.push(new WeakRef(instance));
      return instance;
    } as unknown as typeof WebAssembly.Instance;
    // A fresh copy of the module in a process without ImageData, as the CLI starts: its first instance is tracked too.
    const scope = globalThis as { ImageData?: unknown };
    const priorImageData = scope.ImageData;
    delete scope.ImageData;
    vi.resetModules();
    WebAssembly.Instance = Tracking;
    try {
      try {
        const fresh = await import('./jpegWasmDecode');
        fresh.setJpegWasmResetPixels(TEST_RESET_PIXELS);
        for (let i = 0; i < 3; i += 1) expect(fresh.decodeJpegRgbaFast(large!).backend).toBe('wasm');
        expect(fresh.jpegWasmInstances).toEqual({ created: 3, dropped: 3 });
      } finally {
        WebAssembly.Instance = Original;
        vi.resetModules();
      }
      expect(created).toHaveLength(3);
      // Whatever ImageData the fresh module left on globalThis stays there until the instances are counted.
      for (let i = 0; i < 4; i += 1) { gc(); await new Promise((done) => setTimeout(done, 20)); }
      expect(created.map((ref) => ref.deref() !== undefined)).toEqual([false, false, false]);
    } finally {
      if (priorImageData) scope.ImageData = priorImageData;
    }
  });
});
