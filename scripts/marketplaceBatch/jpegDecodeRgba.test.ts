import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import jpeg from 'jpeg-js';
import { decodeJpegRgba } from './jpegDecodeRgba';
import { decodeSource } from './decode';

const calls = vi.hoisted(() => ({ count: 0 }));
vi.mock('./jpegDecodeRgba', async importOriginal => {
  const real = await importOriginal<typeof import('./jpegDecodeRgba')>();
  return { ...real, decodeJpegRgba: (...args: Parameters<typeof real.decodeJpegRgba>) => { calls.count++; return real.decodeJpegRgba(...args); } };
});

/** Counts `new Uint8Array(length)` calls of exactly `length` while `run` executes. */
function countAllocations(length: number, run: () => void): number {
  const Original = globalThis.Uint8Array;
  let seen = 0;
  globalThis.Uint8Array = new Proxy(Original, { construct(target, args, nt) { if (args[0] === length) seen++; return Reflect.construct(target, args, nt); } });
  try { run(); } finally { globalThis.Uint8Array = Original; }
  return seen;
}

// jpeg-js is the reference: decodeJpegRgba must return its exact bytes, or throw where it throws.
function reference(bytes: Uint8Array, mb = 2048): { ok: true; width: number; height: number; data: Uint8Array } | { ok: false; error: string } {
  try { const r = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true, maxResolutionInMP: 100, maxMemoryUsageInMB: mb }); return { ok: true, width: r.width, height: r.height, data: r.data }; }
  catch (e) { return { ok: false, error: (e as Error).message }; }
}
function ours(bytes: Uint8Array, mb = 2048): ReturnType<typeof reference> {
  try { const r = decodeJpegRgba(bytes, { maxResolutionInMP: 100, maxMemoryUsageInMB: mb }); return { ok: true, width: r.width, height: r.height, data: r.data }; }
  catch (e) { return { ok: false, error: (e as Error).message }; }
}
function expectSame(bytes: Uint8Array, label: string, mb = 2048): void {
  const a = reference(bytes, mb), b = ours(bytes, mb);
  expect(b.ok, label).toBe(a.ok);
  if (a.ok && b.ok) {
    expect([b.width, b.height], label).toEqual([a.width, a.height]);
    expect(Buffer.compare(Buffer.from(b.data), Buffer.from(a.data)), label).toBe(0);
  } else if (!a.ok && !b.ok) expect(b.error, label).toBe(a.error);
}

/** Seeded generator (mulberry32) so the corpus is the same on every run. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// 146 tiny synthetic files made once with Pillow and libjpeg-turbo's cjpeg (seed 20261210): baseline and progressive,
// 4:4:4 / 4:2:2 / 4:2:0, 1x1 and odd sizes, greyscale, Adobe CMYK (transform 0) and YCCK (transform 2), RGB carrying an
// Adobe transform 0 / 1 marker, restart intervals (cjpeg -restart, also with 2x1 and progressive), and two truncated files.
const corpus = JSON.parse(readFileSync(new URL('./jpegDecodeRgba.corpus.json', import.meta.url), 'utf8')) as Record<string, string>;

describe('decodeJpegRgba matches jpeg-js byte for byte', () => {
  it('on the stored corpus of subsamplings, progressive, greyscale, CMYK/YCCK, Adobe transforms, restarts and truncations', () => {
    const names = Object.keys(corpus);
    expect(names.length).toBeGreaterThanOrEqual(140);
    let decoded = 0;
    for (const name of names) {
      const bytes = new Uint8Array(Buffer.from(corpus[name]!, 'base64'));
      expectSame(bytes, name);
      if (reference(bytes).ok) decoded++;
    }
    for (const kind of ['grey', 'cmyk', 'ycck', 'rgb-s0', 'rgb-s1', 'rgb-s2', 'prog', 'restart', 'adobe0', 'adobe1']) expect(names.some(n => n.includes(kind)), kind).toBe(true);
    expect(decoded).toBeGreaterThan(130);
  });

  it('on 160 seeded baseline JPEGs from the jpeg-js encoder, including 1x1 and odd sizes', () => {
    const next = rng(0xC0FFEE);
    for (let n = 0; n < 160; n++) {
      const w = n === 0 ? 1 : 1 + Math.floor(next() * 47), h = n === 0 ? 1 : 1 + Math.floor(next() * 47);
      const data = Buffer.alloc(w * h * 4);
      const fx = 1 + Math.floor(next() * 9), fy = 1 + Math.floor(next() * 9);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        for (let c = 0; c < 3; c++) data[i + c] = next() < 0.1 ? Math.floor(next() * 256) : (x * fx * 7 + y * fy * 5 + c * 60) & 255;
        data[i + 3] = 255;
      }
      const bytes = new Uint8Array(jpeg.encode({ data, width: w, height: h }, 10 + Math.floor(next() * 90)).data);
      expectSame(bytes, 'seeded ' + n);
    }
  });

  it('keeps the memory and resolution limits and the error text of jpeg-js', () => {
    const bytes = new Uint8Array(Buffer.from(corpus[Object.keys(corpus).find(n => n.includes('rgb-s0-base-40x9'))!]!, 'base64'));
    expectSame(bytes, 'under limit');
    const tight = ours(bytes, 0.0005);
    expect(tight.ok).toBe(false);
    expectSame(bytes, 'over memory limit', 0.0005);
    expect(() => decodeJpegRgba(bytes, { maxResolutionInMP: 0.0001 })).toThrow(/maxResolutionInMP/);
    expect(() => decodeJpegRgba(new Uint8Array([1, 2, 3]))).toThrow();
  });

  it('decodeSource reaches the vendored decoder and returns the same RGBA as jpeg-js', () => {
    // The default JPEG backend is mozjpeg WASM (jpegWasmDecode.ts); this checks the jpeg-js route it falls back to.
    vi.stubEnv('GIMPSHOP_JPEG_DECODER', 'js');
    const names = Object.keys(corpus).filter(n => /^\d+-(rgb-s[012]-(base|prog)|grey-base)-(17x15|33x20)$/.test(n));
    expect(names.length).toBeGreaterThanOrEqual(6);
    calls.count = 0;
    for (const name of names) {
      const bytes = new Uint8Array(Buffer.from(corpus[name]!, 'base64'));
      const ref = reference(bytes);
      const r = decodeSource(bytes);
      expect(r.ok, name).toBe(true);
      if (r.ok && ref.ok) expect(Buffer.compare(Buffer.from(r.source.rgba), Buffer.from(ref.data)), name).toBe(0);
    }
    expect(calls.count).toBe(names.length);
  });

  it('never allocates the width x height x 3 RGB copy that jpeg-js makes', () => {
    const w = 61, h = 47;
    const data = Buffer.alloc(w * h * 4, 117);
    const bytes = new Uint8Array(jpeg.encode({ data, width: w, height: h }, 80).data);
    expect(countAllocations(w * h * 3, () => { jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true }); })).toBe(1);
    expect(countAllocations(w * h * 3, () => { decodeJpegRgba(bytes); })).toBe(0);
    expect(countAllocations(w * h * 3, () => { expect(decodeSource(bytes).ok).toBe(true); })).toBe(0);
  });
});
