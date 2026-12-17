// pf-webpavif: lossy WebP and AVIF from the CLI through the shared lazy module, each read back by two independent
// decoders; PNG/JPEG `encodeOutput` bytes stay as main writes them. Synthetic pixels only.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { afterEach, describe, expect, it } from 'vitest';

import { createSyncCodec, type EmscriptenFactory, type SyncCodecHost } from '@/lib/export/webpAvifEncode';
import { loadColourWasm } from './colourWasm';
import { COLOUR_WASM_SHA256 } from './decode';
import { encodeModernOutput, encodeOutput, setModernCodecForTests } from './exportImage';

const requireHere = createRequire(import.meta.url);
const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/** Flat backdrop, a hard-edged product block, a soft gradient and seeded noise: the three synthetic classes in one. */
function synthetic(width: number, height: number): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  let seed = 0x2545f491;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4;
      seed = (seed * 1103515245 + 12345) >>> 0;
      const noise = (seed >>> 24) % 17 - 8;
      const block = x > width / 4 && x < width / 2 && y > height / 4 && y < (3 * height) / 4;
      const base = block ? [180, 40, 60] : x >= (3 * width) / 4 ? [(x * 255) / width, (y * 255) / height, 128] : [245, 245, 245];
      for (let c = 0; c < 3; c += 1) data[at + c] = Math.max(0, Math.min(255, Math.round(base[c]! + (x >= width / 2 ? noise : 0))));
      data[at + 3] = 255;
    }
  }
  return data;
}

function psnr(a: Uint8Array, b: Uint8Array): number {
  let sum = 0, n = 0;
  for (let i = 0; i < a.length; i += 4) for (let c = 0; c < 3; c += 1) { const d = a[i + c]! - b[i + c]!; sum += d * d; n += 1; }
  return sum === 0 ? Infinity : 10 * Math.log10((255 * 255) / (sum / n));
}

/** jSquash's libwebp / libavif decoders, instantiated synchronously from the pinned package files. */
function jsquashDecoder(glue: string, wasm: string, bitDepthArg: boolean): (bytes: Uint8Array) => { width: number; height: number; data: Uint8ClampedArray } | null {
  const module = new WebAssembly.Module(readFileSync(requireHere.resolve(wasm)));
  const arg: { noInitialRun: boolean; instantiateWasm: (imports: WebAssembly.Imports, done: (i: WebAssembly.Instance) => void) => WebAssembly.Exports;
    decode?: (data: BufferSource, bitDepth?: number) => { width: number; height: number; data: Uint8ClampedArray } | null } = {
    noInitialRun: true,
    instantiateWasm: (imports, done) => { const instance = new WebAssembly.Instance(module, imports); done(instance); return instance.exports; },
  };
  void (requireHere(glue) as { default: (a: object) => Promise<unknown> }).default(arg).catch(() => undefined);
  return (bytes) => (bitDepthArg ? arg.decode!(bytes, 8) : arg.decode!(bytes));
}

/** macOS ImageIO through `sips`: an independent system decoder (skipped where it is absent). */
function sipsDecode(bytes: Uint8Array, extension: string): Uint8Array | null {
  if (process.platform !== 'darwin') return null;
  const dir = mkdtempSync(join(tmpdir(), 'pf-webpavif-'));
  try {
    writeFileSync(join(dir, `in.${extension}`), bytes);
    const run = spawnSync('/usr/bin/sips', ['-s', 'format', 'png', join(dir, `in.${extension}`), '--out', join(dir, 'out.png')], { encoding: 'utf8' });
    if (run.status !== 0) return null;
    return new Uint8Array(PNG.sync.read(readFileSync(join(dir, 'out.png'))).data);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const W = 160, H = 120;
const PIXELS = synthetic(W, H);

afterEach(() => { setModernCodecForTests('webp', undefined); setModernCodecForTests('avif', undefined); });

describe('encodeModernOutput', () => {
  it('WebP: libwebp bytes read back by image-webp (colour-wasm) and libwebp (jSquash) alike', () => {
    const out = encodeModernOutput(PIXELS, W, H, 'webp', 88)!;
    expect(out.format).toBe('webp');
    expect(out.encoder).toEqual({ name: '@jsquash/webp@1.5.0-libwebp-simd', quality: 88, subsampling: '4:2:0' });
    const imageWebp = loadColourWasm(COLOUR_WASM_SHA256)!.decodeWebp(out.bytes)!;
    const libwebp = jsquashDecoder('@jsquash/webp/codec/dec/webp_dec.js', '@jsquash/webp/codec/dec/webp_dec.wasm', false)(out.bytes)!;
    expect([imageWebp.width, imageWebp.height, libwebp.width, libwebp.height]).toEqual([W, H, W, H]);
    expect(psnr(imageWebp.rgba, new Uint8Array(libwebp.data.buffer))).toBeGreaterThan(45);
    expect(psnr(PIXELS, imageWebp.rgba)).toBeGreaterThan(30);
    expect(encodeModernOutput(PIXELS, W, H, 'webp', 88)!.bytes).toEqual(out.bytes);
  });

  it('AVIF: libavif bytes read back by libavif/dav1d (jSquash) and the system decoder', () => {
    const out = encodeModernOutput(PIXELS, W, H, 'avif', 60, { speed: 3 })!;
    expect(out.encoder).toEqual({ name: '@jsquash/avif@2.1.1-libavif-aom', quality: 60, subsampling: '4:4:4', speed: 6 });
    const dav1d = jsquashDecoder('@jsquash/avif/codec/dec/avif_dec.js', '@jsquash/avif/codec/dec/avif_dec.wasm', true)(out.bytes)!;
    expect([dav1d.width, dav1d.height]).toEqual([W, H]);
    const decoded = new Uint8Array(dav1d.data.buffer);
    expect(psnr(PIXELS, decoded)).toBeGreaterThan(30);
    const system = sipsDecode(out.bytes, 'avif');
    if (system) expect(psnr(decoded, system)).toBeGreaterThan(40);
  });

  it('AVIF keeps full chroma: one-pixel red/yellow columns survive (4:2:0 would average them to orange)', () => {
    const stripes = new Uint8Array(64 * 64 * 4);
    for (let i = 0; i < 64 * 64; i += 1) stripes.set(i % 2 ? [230, 30, 30, 255] : [240, 220, 30, 255], i * 4);
    const out = encodeModernOutput(stripes, 64, 64, 'avif', 80)!;
    const decoded = jsquashDecoder('@jsquash/avif/codec/dec/avif_dec.js', '@jsquash/avif/codec/dec/avif_dec.wasm', true)(out.bytes)!;
    expect(psnr(stripes, new Uint8Array(decoded.data.buffer))).toBeGreaterThan(30);
  });

  it('an unavailable codec (digest mismatch) returns null so the caller keeps PNG/JPEG', () => {
    const host: SyncCodecHost = {
      readWasm: (s) => readFileSync(requireHere.resolve(s)),
      requireFactory: (s) => (requireHere(s) as { default: EmscriptenFactory }).default,
      sha256Hex: sha,
    };
    setModernCodecForTests('webp', createSyncCodec('webp', host, '0'.repeat(64)));
    expect(encodeModernOutput(PIXELS, W, H, 'webp', 88)).toBeNull();
    setModernCodecForTests('avif', null);
    expect(encodeModernOutput(PIXELS, W, H, 'avif', 60)).toBeNull();
  });
});

describe('encodeOutput (PNG/JPEG) bytes are main\'s (hashes taken from 2c9759bcf5)', () => {
  it.each([
    ['png', 100, 'a370cf298bebba6c9bda30c4b26a47d31d359de63c18b28d815f54cd396975bf'],
    ['jpeg', 95, '248aeb72c886238b40119a9a8cb6bf6c1d0ff596d87af31950ea9fac62ad5f85'],
    ['jpeg', 74, '32f14dfc815e76915752bffaa9291a21afbd2fa49f5aeb436dbc3d3274d486d1'],
  ] as const)('%s q%d', (format, quality, expected) => {
    expect(sha(encodeOutput(PIXELS, W, H, format, quality).bytes)).toBe(expected);
  });
});
