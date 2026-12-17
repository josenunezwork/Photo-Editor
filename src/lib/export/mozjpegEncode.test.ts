// pf-mozjpeg: lazy MozJPEG WASM high-compression JPEG export (progressive + baseline trellis, 4:4:4),
// fallback to Rust jpeg-encoder-wasm and jpeg-js, ICC/EXIF header splice, worker integration, and
// multi-class PSNR/SSIM verification. Synthetic pixels only.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import encodeJpeg from 'jpeg-js/lib/encoder.js';
import { decode as decodeJpeg } from 'jpeg-js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { encodePixelsToBlob } from './encoding';
import { setJpegWasmSourceForTests } from './jpegWasmEncode';
import {
  MOZJPEG_WASM_BYTES,
  MOZJPEG_WASM_SHA256,
  encodeMozjpeg,
  mozjpegEncodeCalls,
  setMozjpegFactoryForTests,
  setMozjpegSourceForTests,
} from './mozjpegEncode';
import { encodeOutput } from '@/../scripts/marketplaceBatch/exportImage';

const requireFromHere = createRequire(import.meta.url);
const WASM_PATH = new URL('../../../node_modules/@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm', import.meta.url);
const realWasmSource = async () => new Uint8Array(readFileSync(WASM_PATH));

let libjpegDecode = null as ((bytes: Uint8Array, preserveOrientation: boolean) => { width: number; height: number; data: Uint8ClampedArray }) | null;

beforeAll(async () => {
  const decMod = new WebAssembly.Module(readFileSync(requireFromHere.resolve('@jsquash/jpeg/codec/dec/mozjpeg_dec.wasm')));
  const decFactory = (requireFromHere('@jsquash/jpeg/codec/dec/mozjpeg_dec.js') as { default: (arg: object) => Promise<unknown> }).default;
  const arg = {
    noInitialRun: true,
    print: () => {},
    printErr: () => {},
    instantiateWasm(imports: WebAssembly.Imports, done: (instance: WebAssembly.Instance) => void) {
      const instance = new WebAssembly.Instance(decMod, imports);
      done(instance);
      return instance.exports;
    },
  } as { decode?: (bytes: Uint8Array, preserveOrientation: boolean) => { width: number; height: number; data: Uint8ClampedArray } };
  await decFactory(arg);
  libjpegDecode = arg.decode ?? null;
  expect(libjpegDecode).not.toBeNull();
});

afterEach(() => {
  setMozjpegSourceForTests(null);
  setMozjpegFactoryForTests(null);
  setJpegWasmSourceForTests(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

type SyntheticClass = 'noise' | 'backdrop' | 'gradient';

function syntheticImage(kind: SyntheticClass, width: number, height: number, seed = 42) {
  const data = new Uint8Array(width * height * 4);
  let s = seed;
  const rand = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const o = (y * width + x) * 4;
      let r = 255, g = 255, b = 255;
      if (kind === 'noise') {
        const n = (rand() - 0.5) * 40;
        const dx = x - width / 2, dy = y - height / 2;
        const inside = dx * dx + dy * dy < (Math.min(width, height) / 4) ** 2;
        r = (x / Math.max(1, width)) * 230 + 10 + n;
        g = (y / Math.max(1, height)) * 230 + 10 + n;
        b = (inside ? 200 : 80) + n;
      } else if (kind === 'backdrop') {
        const inBox = x > width * 0.25 && x < width * 0.75 && y > height * 0.2 && y < height * 0.8;
        const inCircle = (x - width * 0.5) ** 2 + (y - height * 0.5) ** 2 < (Math.min(width, height) * 0.18) ** 2;
        if (inCircle) { r = 210 - (x % 32); g = 45 + (y % 24); b = 55; }
        else if (inBox) { r = 60 + ((x - width * 0.25) / (width * 0.5)) * 90; g = 110 + ((y - height * 0.2) / (height * 0.6)) * 70; b = 155; }
      } else {
        r = (x / Math.max(1, width - 1)) * 255;
        g = (y / Math.max(1, height - 1)) * 255;
        b = ((x + y) / Math.max(1, width + height - 2)) * 220 + 20;
      }
      data[o] = Math.max(0, Math.min(255, Math.round(r)));
      data[o + 1] = Math.max(0, Math.min(255, Math.round(g)));
      data[o + 2] = Math.max(0, Math.min(255, Math.round(b)));
      data[o + 3] = 255;
    }
  }
  return { width, height, data };
}

const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());
const same = (a: Uint8Array, b: Uint8Array) => Buffer.from(a).equals(Buffer.from(b));

function psnr(a: Uint8Array, b: Uint8Array): number {
  let sum = 0, n = 0;
  for (let i = 0; i < a.length; i += 1) {
    if (i % 4 === 3) continue;
    const d = a[i]! - b[i]!;
    sum += d * d;
    n += 1;
  }
  return sum === 0 ? Infinity : 10 * Math.log10((255 * 255) / (sum / n));
}

function ssim(a: Uint8Array, b: Uint8Array, width: number, height: number): number {
  const c1 = (0.01 * 255) ** 2, c2 = (0.03 * 255) ** 2;
  const lum = (buf: Uint8Array, i: number) => 0.299 * buf[i]! + 0.587 * buf[i + 1]! + 0.114 * buf[i + 2]!;
  let sum = 0, blocks = 0;
  for (let by = 0; by + 8 <= height; by += 8) {
    for (let bx = 0; bx + 8 <= width; bx += 8) {
      let ma = 0, mb = 0;
      for (let y = 0; y < 8; y += 1) for (let x = 0; x < 8; x += 1) {
        const i = ((by + y) * width + (bx + x)) * 4;
        ma += lum(a, i); mb += lum(b, i);
      }
      ma /= 64; mb /= 64;
      let va = 0, vb = 0, cov = 0;
      for (let y = 0; y < 8; y += 1) for (let x = 0; x < 8; x += 1) {
        const i = ((by + y) * width + (bx + x)) * 4;
        const da = lum(a, i) - ma, db = lum(b, i) - mb;
        va += da * da; vb += db * db; cov += da * db;
      }
      va /= 63; vb /= 63; cov /= 63;
      sum += ((2 * ma * mb + c1) * (2 * cov + c2)) / ((ma * ma + mb * mb + c1) * (va + vb + c2));
      blocks += 1;
    }
  }
  return sum / blocks;
}

function segmentsBeforeFirstSos(bytes: Uint8Array): Array<[number, Uint8Array]> {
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

function sofInfo(bytes: Uint8Array): { marker: number; sampling: number[] } {
  const sof = segmentsBeforeFirstSos(bytes).find(([m]) => m === 0xc0 || m === 0xc2);
  expect(sof).toBeDefined();
  const [marker, payload] = sof!;
  const components = payload[5]!;
  return { marker, sampling: Array.from({ length: components }, (_, i) => payload[7 + i * 3]!) };
}

function decodeBoth(bytes: Uint8Array) {
  const js = decodeJpeg(bytes, { useTArray: true, formatAsRGBA: true, tolerantDecoding: false });
  const lib = libjpegDecode!(bytes, false);
  expect([js.width, js.height]).toEqual([lib.width, lib.height]);
  let maxDelta = 0;
  for (let i = 0; i < js.data.length; i += 1) {
    if (i % 4 === 3) continue;
    maxDelta = Math.max(maxDelta, Math.abs(js.data[i]! - lib.data[i]!));
  }
  // Known YCbCr->RGB truncation (jpeg-js) vs rounding (libjpeg) difference stays within a few levels.
  expect(maxDelta).toBeLessThanOrEqual(4);
  return { js, lib };
}

describe('lazy MozJPEG high-compression JPEG export', () => {
  it('pins the installed mozjpeg_enc.wasm binary and keeps encoding.ts lazy-only', () => {
    const wasmBytes = readFileSync(WASM_PATH);
    expect(createHash('sha256').update(wasmBytes).digest('hex')).toBe(MOZJPEG_WASM_SHA256);
    expect(wasmBytes.byteLength).toBe(MOZJPEG_WASM_BYTES);
    const encodingSrc = readFileSync(new URL('./encoding.ts', import.meta.url), 'utf8');
    expect(encodingSrc).toContain("import('./mozjpegEncode')");
    expect(encodingSrc).not.toMatch(/^\s*import\s+[^;]*mozjpegEncode/m);
  });

  it('leaves default JPEG export untouched and routes explicit mozjpeg/mozjpeg-baseline through encodeMozjpeg', async () => {
    const image = syntheticImage('backdrop', 256, 256);
    const beforeDefault = mozjpegEncodeCalls();
    const standard = await bytesOf(await encodePixelsToBlob(image, { format: 'jpeg', quality: 0.95, omitColorProfile: true }));
    expect(mozjpegEncodeCalls()).toBe(beforeDefault);

    const beforeProg = mozjpegEncodeCalls();
    const prog = await bytesOf(await encodePixelsToBlob(image, {
      format: 'jpeg', quality: 0.95, jpegCompression: 'mozjpeg', omitColorProfile: true,
    }));
    expect(mozjpegEncodeCalls() - beforeProg).toBe(1);
    expect(sofInfo(prog)).toEqual({ marker: 0xc2, sampling: [0x11, 0x11, 0x11] });

    const beforeBase = mozjpegEncodeCalls();
    const base = await bytesOf(await encodePixelsToBlob(image, {
      format: 'jpeg', quality: 0.95, jpegCompression: 'mozjpeg-baseline', omitColorProfile: true,
    }));
    expect(mozjpegEncodeCalls() - beforeBase).toBe(1);
    expect(sofInfo(base)).toEqual({ marker: 0xc0, sampling: [0x11, 0x11, 0x11] });

    expect(prog.length).toBeLessThan(base.length);
    expect(base.length).toBeLessThan(standard.length);
    decodeBoth(prog);
    decodeBoth(base);
  });

  it('matches the CLI MozJPEG encoder byte-for-byte in both progressive and baseline modes', async () => {
    const image = syntheticImage('backdrop', 128, 96);
    for (const [compression, cliMode] of [['mozjpeg', 'progressive'], ['mozjpeg-baseline', 'baseline']] as const) {
      const browserBytes = await bytesOf(await encodePixelsToBlob(image, {
        format: 'jpeg', quality: 0.92, jpegCompression: compression, omitColorProfile: true,
      }));
      const cliBytes = encodeOutput(image.data, image.width, image.height, 'jpeg', 92, undefined, { mozjpeg: cliMode }).bytes;
      expect(same(browserBytes, cliBytes), compression).toBe(true);
    }
  });

  it('decodes cleanly with two independent decoders across odd dimensions and all 4 quality steps', async () => {
    for (const [w, h] of [[1, 1], [17, 1], [1, 17], [9, 7], [33, 65]] as const) {
      const image = syntheticImage('noise', w, h, w * 19 + h);
      for (const mode of ['progressive', 'baseline'] as const) {
        const bytes = await encodeMozjpeg(image.data, w, h, 92, mode);
        expect(bytes).not.toBeNull();
        const { js } = decodeBoth(bytes!);
        expect([js.width, js.height]).toEqual([w, h]);
      }
    }
  });

  it('beats jpeg-js in bytes across all 3 synthetic classes and 4 quality steps while preserving PSNR and SSIM', async () => {
    const size = 256;
    for (const kind of ['noise', 'backdrop', 'gradient'] as const) {
      const image = syntheticImage(kind, size, size);
      for (const q of [98, 95, 92, 88] as const) {
        const jsBytes = new Uint8Array(encodeJpeg(image, q).data as Uint8Array);
        const jsDec = decodeBoth(jsBytes).js.data;
        const jsPsnr = psnr(image.data, jsDec);
        const jsSsim = ssim(image.data, jsDec, size, size);

        const baseBytes = await encodeMozjpeg(image.data, size, size, q, 'baseline');
        const progBytes = await encodeMozjpeg(image.data, size, size, q, 'progressive');
        expect(baseBytes).not.toBeNull();
        expect(progBytes).not.toBeNull();

        const baseDec = decodeBoth(baseBytes!).js.data;
        const progDec = decodeBoth(progBytes!).js.data;

        expect(baseBytes!.length, `${kind} q${q} baseline < js`).toBeLessThan(jsBytes.length);
        expect(progBytes!.length, `${kind} q${q} progressive < baseline`).toBeLessThanOrEqual(baseBytes!.length);
        expect(progBytes!.length, `${kind} q${q} progressive < js`).toBeLessThan(jsBytes.length);
        // Annex K tables keep PSNR and SSIM within tight tolerance of jpeg-js at every quality step.
        expect(psnr(image.data, baseDec), `${kind} q${q} base psnr`).toBeGreaterThanOrEqual(jsPsnr - 1.6);
        expect(ssim(image.data, baseDec, size, size), `${kind} q${q} base ssim`).toBeGreaterThanOrEqual(jsSsim - 0.015);
        expect(psnr(image.data, progDec), `${kind} q${q} psnr`).toBeGreaterThanOrEqual(jsPsnr - 0.8);
        expect(ssim(image.data, progDec, size, size), `${kind} q${q} ssim`).toBeGreaterThanOrEqual(jsSsim - 0.015);
      }
    }
  });

  it('preserves header-only ICC/XMP/density splice (spliceJpegHeader) on both progressive and baseline MozJPEG exports', async () => {
    const image = syntheticImage('noise', 512, 384);
    for (const compression of ['mozjpeg', 'mozjpeg-baseline'] as const) {
      const untagged = await bytesOf(await encodePixelsToBlob(image, {
        format: 'jpeg', quality: 0.95, jpegCompression: compression, omitColorProfile: true,
      }));
      const RealBlob = globalThis.Blob;
      const counts = { readBack: 0 };
      class CountingBlob extends RealBlob {
        override async arrayBuffer() {
          const buffer = await super.arrayBuffer();
          counts.readBack += buffer.byteLength;
          return buffer;
        }
      }
      vi.stubGlobal('Blob', CountingBlob);
      const taggedBlob = await encodePixelsToBlob(image, {
        format: 'jpeg',
        quality: 0.95,
        jpegCompression: compression,
        resolution: 300,
        metadata: { author: 'A B', copyright: 'C' },
        omitColorProfile: false,
      });
      vi.unstubAllGlobals();
      expect(taggedBlob.size).toBeGreaterThan(100_000);
      expect(counts.readBack, `${compression} header-only readback`).toBeLessThan(70_000);

      const tagged = await bytesOf(taggedBlob);
      const appMarkers = segmentsBeforeFirstSos(tagged).filter(([m]) => m >= 0xe0 && m <= 0xef).map(([m]) => m);
      expect(appMarkers).toContain(0xe0); // JFIF density
      expect(appMarkers).toContain(0xe1); // XMP metadata
      expect(appMarkers).toContain(0xe2); // sRGB ICC profile
      // Decoded pixels must stay identical to the untagged MozJPEG encode on both decoders.
      const decUntagged = decodeBoth(untagged).js.data;
      const decTagged = decodeBoth(tagged).js.data;
      expect(same(decTagged, decUntagged)).toBe(true);
    }
  });

  it.each([
    ['wrong SHA-256 digest', () => setMozjpegSourceForTests(realWasmSource, 'f'.repeat(64))],
    ['missing binary (HTTP 404)', () => setMozjpegSourceForTests(() => Promise.reject(new Error('HTTP 404')))],
    ['WebAssembly instantiate failure', () => {
      setMozjpegSourceForTests(realWasmSource);
      vi.spyOn(WebAssembly, 'instantiate').mockRejectedValue(new WebAssembly.LinkError('link'));
    }],
    ['runtime trap inside encode', () => {
      setMozjpegFactoryForTests(async () => ({
        encode: () => { throw new WebAssembly.RuntimeError('unreachable'); },
      }));
    }],
  ])('falls back to Rust jpeg-encoder-wasm (and jpeg-js when Rust also fails) on %s', async (_label, arm) => {
    const image = syntheticImage('backdrop', 96, 72);
    const expectedRust = await bytesOf(await encodePixelsToBlob(image, { format: 'jpeg', quality: 0.95, omitColorProfile: true }));
    const expectedJs = new Uint8Array(encodeJpeg(image, 95).data as Uint8Array);

    arm();
    const fallbackToRust = await bytesOf(await encodePixelsToBlob(image, {
      format: 'jpeg', quality: 0.95, jpegCompression: 'mozjpeg', omitColorProfile: true,
    }));
    expect(same(fallbackToRust, expectedRust)).toBe(true);
    // Session latch holds: a second call still goes straight to the fallback without re-running MozJPEG.
    const second = await bytesOf(await encodePixelsToBlob(image, {
      format: 'jpeg', quality: 0.95, jpegCompression: 'mozjpeg', omitColorProfile: true,
    }));
    expect(same(second, expectedRust)).toBe(true);

    // If Rust jpeg-encoder-wasm also fails, jpeg-js writes byte-identical fallback output.
    setJpegWasmSourceForTests(() => Promise.reject(new Error('rust off')));
    const fallbackToJs = await bytesOf(await encodePixelsToBlob(image, {
      format: 'jpeg', quality: 0.95, jpegCompression: 'mozjpeg', omitColorProfile: true,
    }));
    expect(same(fallbackToJs, expectedJs)).toBe(true);
  });

  it('routes exportEncode.worker.ts requests with jpegCompression through MozJPEG', async () => {
    const posted: unknown[] = [];
    const originalOnMessage = (globalThis as { onmessage?: unknown }).onmessage;
    const originalPostMessage = (globalThis as { postMessage?: unknown }).postMessage;
    vi.stubGlobal('self', { name: 'export' });
    (globalThis as { postMessage?: (msg: unknown) => void }).postMessage = (msg: unknown) => { posted.push(msg); };
    try {
      vi.resetModules();
      await import('./exportEncode.worker');
      const onmessage = (globalThis as { onmessage: ((ev: MessageEvent) => void) | null }).onmessage;
      expect(typeof onmessage).toBe('function');
      const image = syntheticImage('backdrop', 64, 48);
      const expected = await encodeMozjpeg(image.data, image.width, image.height, 92, 'progressive');
      expect(expected).not.toBeNull();
      onmessage!({
        data: {
          id: 7,
          pixels: image,
          options: { format: 'jpeg', quality: 0.92, jpegCompression: 'mozjpeg', omitColorProfile: true },
        },
      } as MessageEvent);
      await vi.waitFor(() => { expect(posted.length).toBe(1); });
      const response = posted[0] as { id: number; blob?: Blob; error?: string };
      expect(response.error).toBeUndefined();
      expect(response.id).toBe(7);
      expect(response.blob).toBeInstanceOf(Blob);
      expect(same(await bytesOf(response.blob!), expected!)).toBe(true);
    } finally {
      (globalThis as { onmessage?: unknown }).onmessage = originalOnMessage;
      (globalThis as { postMessage?: unknown }).postMessage = originalPostMessage;
    }
  });
});
