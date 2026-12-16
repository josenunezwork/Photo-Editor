import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { inflateSync } from 'node:zlib';
import { unzipSync } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { encodeLocalMethodOutputs, encodeMaskRgbaPng } from '@/lib/automation/generalImage/methodOutputs';
import type { LocalMethodCandidate, LocalMethodReceipt } from '@/lib/automation/generalImage/methodLocalRunner';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import {
  loadPngWasmEncoder, PNG_WASM_FAST, PNG_WASM_MASK, PNG_WASM_RESULT, PNG_WASM_SHA256, PNG_WASM_URL, pngWasmMode,
  PngWasmEncodeError, wasmLocalMethodPngEncoders,
} from './pngWasmEncoder';

/** An independent PNG reader: node:zlib inflate plus the five PNG row filters, RGBA8 non-interlaced only. */
function decodePng(png: Uint8Array) {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  let offset = 8, width = 0, height = 0;
  const idat: Uint8Array[] = [];
  while (offset < png.length) {
    const length = view.getUint32(offset), type = String.fromCharCode(...png.subarray(offset + 4, offset + 8));
    const data = png.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = view.getUint32(offset + 8); height = view.getUint32(offset + 12);
      expect([data[8], data[9], data[12]]).toEqual([8, 6, 0]);
    } else if (type === 'IDAT') idat.push(data);
    offset += length + 12;
  }
  const raw = inflateSync(Buffer.concat(idat)), stride = width * 4, out = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!, src = y * (stride + 1) + 1, row = y * stride;
    if (filter > 4) throw new Error(`row ${y}: filter ${filter}`);
    for (let i = 0; i < stride; i++) {
      const a = i >= 4 ? out[row + i - 4]! : 0, b = y ? out[row - stride + i]! : 0, c = i >= 4 && y ? out[row - stride + i - 4]! : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      const pred = filter === 0 ? 0 : filter === 1 ? a : filter === 2 ? b : filter === 3 ? (a + b) >> 1
        : pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      out[row + i] = (raw[src + i]! + pred) & 255;
    }
  }
  return { width, height, data: out };
}

/** Byte equality without a per-element diff (vitest's toEqual on megabyte arrays is slow). */
function same(a: Uint8Array, b: Uint8Array) { return a.length === b.length && Buffer.compare(Buffer.from(a.buffer, a.byteOffset, a.length), Buffer.from(b.buffer, b.byteOffset, b.length)) === 0; }

function rng(seed: number) { let s = seed >>> 0; return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) >>> 24; }
type Kind = 'flat' | 'gradient' | 'noise' | 'blocks' | 'alpha';
function image(kind: Kind, width: number, height: number, seed: number) {
  const data = new Uint8Array(width * height * 4), next = rng(seed);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const o = (y * width + x) * 4;
    const v = kind === 'flat' ? [40, 120, 200, 255]
      : kind === 'gradient' ? [x * 255 / Math.max(1, width - 1), y * 255 / Math.max(1, height - 1), (x + y) & 255, 255]
        : kind === 'noise' ? [next(), next(), next(), next()]
          : kind === 'blocks' ? (((x >> 3) + (y >> 3)) & 1 ? [250, 10, 30, 255] : [5, 5, 5, 128])
            // Straight alpha: every third pixel is alpha 0 with non-zero colour, the rest alpha 1-254 or opaque.
            : [next() | 1, next() | 2, next() | 4, (x + y) % 3 === 0 ? 0 : (x + y) % 3 === 1 ? 1 + (next() % 254) : 255];
    data.set(v.map(Math.round), o);
  }
  return { width, height, data };
}

const encoder = loadPngWasmEncoder()!;
const SHAPES: ReadonlyArray<readonly [number, number]> = [[1, 1], [2, 3], [7, 5], [31, 17], [64, 64], [127, 33], [517, 389]];
const KINDS: readonly Kind[] = ['flat', 'gradient', 'noise', 'blocks', 'alpha'];
const MODES = { result: PNG_WASM_RESULT, fast: PNG_WASM_FAST, paeth: pngWasmMode(4, 0), z6: pngWasmMode(5, 6) };

describe('png-wasm encoder parity', () => {
  afterEach(() => vi.restoreAllMocks());

  it('loads the committed binary, whose sha256 is the pinned constant', () => {
    expect(encoder).not.toBeNull();
    expect(createHash('sha256').update(readFileSync(PNG_WASM_URL)).digest('hex')).toBe(PNG_WASM_SHA256);
  });

  it.each(KINDS)('%s images decode to the input pixels and to the JS encoder decode, in every mode', kind => {
    let cells = 0;
    for (const [w, h] of SHAPES) {
      const pixels = image(kind, w, h, w * 31 + h);
      const js = decodePng(encodeRgba8Png(pixels));
      expect(same(js.data, pixels.data)).toBe(true);
      for (const mode of Object.values(MODES)) {
        const png = encoder.encodeRgba8(pixels, mode)!;
        const decoded = decodePng(png);
        expect([decoded.width, decoded.height]).toEqual([w, h]);
        expect(same(decoded.data, pixels.data)).toBe(true);
        expect(same(decoded.data, js.data)).toBe(true);
        cells++;
      }
    }
    expect(cells).toBe(SHAPES.length * Object.keys(MODES).length);
  });

  it('keeps straight-alpha colour under alpha 0', () => {
    const pixels = image('alpha', 64, 64, 9);
    const decoded = decodePng(encoder.encodeRgba8(pixels, PNG_WASM_FAST)!).data;
    let hidden = 0;
    for (let i = 0; i < decoded.length; i += 4) if (pixels.data[i + 3] === 0) {
      hidden++;
      expect([decoded[i], decoded[i + 1], decoded[i + 2]]).toEqual([pixels.data[i], pixels.data[i + 1], pixels.data[i + 2]]);
      expect(decoded[i]! | decoded[i + 1]! | decoded[i + 2]!).not.toBe(0);
    }
    expect(hidden).toBeGreaterThan(1000);
  });

  it('decodes one 2000x1500 photo-like image exactly', () => {
    const pixels = image('noise', 2000, 1500, 77);
    for (let i = 0; i < pixels.data.length; i += 4) pixels.data[i + 3] = 255;
    expect(same(decodePng(encoder.encodeRgba8(pixels, PNG_WASM_RESULT)!).data, pixels.data)).toBe(true);
  });

  it('writes the mask route as the same pixels as encodeMaskRgbaPng', () => {
    for (const [w, h] of [...SHAPES, [2000, 1500] as const]) {
      const mask = new Uint8Array(w * h), next = rng(w + h);
      for (let i = 0; i < mask.length; i++) mask[i] = (i >> 5) & 1 ? next() : (i % w > w / 2 ? 255 : 0);
      const wasm = decodePng(encoder.encodeMask(mask, w, h)!), js = decodePng(encodeMaskRgbaPng(mask, w, h, 1));
      expect(same(wasm.data, js.data)).toBe(true);
      for (let i = 0; i < mask.length; i++) {
        if (wasm.data[i * 4] !== mask[i] || wasm.data[i * 4 + 3] !== 255) throw new Error(`mask pixel ${i} differs`);
      }
    }
  });

  it('returns null for a size mismatch instead of throwing', () => {
    expect(encoder.encodeRgba8({ width: 3, height: 3, data: new Uint8Array(35) }, PNG_WASM_FAST)).toBeNull();
    expect(encoder.encodeMask(new Uint8Array(8), 3, 3, PNG_WASM_MASK)).toBeNull();
  });

  it('gives the same Method save as the JS encoders, apart from PNG bytes, deterministically', async () => {
    const w = 211, h = 157, source = image('alpha', w, h, 3), preview = image('gradient', 240, 200, 4);
    const mask = new Uint8Array(w * h).map((_, i) => (i * 7) & 255);
    const candidate = { source: { width: w, height: h, rgba: source.data }, width: 240, height: 200, mask,
      transform: { scale: 1, translateX: 10, translateY: 20 }, effects: [],
      preview: { width: 240, height: 200, rgba: preview.data } } as unknown as LocalMethodCandidate;
    const method = { name: 'Synthetic' } as unknown as GeneralImageMethodDefinition;
    const receipt = { methodDigest: 'a'.repeat(64), failures: [], checks: [] } as unknown as LocalMethodReceipt;
    const js = await encodeLocalMethodOutputs(candidate, method, receipt);
    const wasm = await encodeLocalMethodOutputs(candidate, method, receipt, wasmLocalMethodPngEncoders(encoder));
    const again = await encodeLocalMethodOutputs(candidate, method, receipt, wasmLocalMethodPngEncoders(encoder));
    expect(again.map(o => o.sha256)).toEqual(wasm.map(o => o.sha256));
    const get = (outs: typeof js, name: string) => outs.find(o => o.name === name)!.bytes;
    expect(same(decodePng(get(wasm, 'result.png')).data, decodePng(get(js, 'result.png')).data)).toBe(true);
    const jsFiles = unzipSync(get(js, 'result.gimpshop')), wasmFiles = unzipSync(get(wasm, 'result.gimpshop'));
    expect(Object.keys(wasmFiles).sort()).toEqual(Object.keys(jsFiles).sort());
    let pngs = 0;
    for (const name of Object.keys(jsFiles)) {
      if (name.endsWith('.png')) { expect(same(decodePng(wasmFiles[name]!).data, decodePng(jsFiles[name]!).data)).toBe(true); pngs++; }
      else expect(same(wasmFiles[name]!, jsFiles[name]!)).toBe(true);
    }
    expect(pngs).toBe(3);
  });

  it('falls back (null plus one stderr line) when the binary is missing or does not match its hash', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const dir = mkdtempSync(join(tmpdir(), 'png-wasm-'));
    try {
      const copy = join(dir, 'png_encoder.wasm');
      copyFileSync(PNG_WASM_URL, copy);
      expect(loadPngWasmEncoder(pathToFileURL(copy), '0'.repeat(64))).toBeNull();
      expect(loadPngWasmEncoder(pathToFileURL(copy), '0'.repeat(64))).toBeNull();
      expect(loadPngWasmEncoder(pathToFileURL(join(dir, 'missing.wasm')))).toBeNull();
      expect(errors).toHaveBeenCalledTimes(2);
      expect(String(errors.mock.calls[0]![0])).toMatch(/^png-wasm: using the JS PNG encoder \(sha256 /);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('turns a wasm trap (allocation failure under panic=abort) into the JS fallback and drops the trapped instance', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const dir = mkdtempSync(join(tmpdir(), 'png-wasm-'));
    const RealInstance = WebAssembly.Instance, instances: WebAssembly.Instance[] = [];
    // Record every instance so the test can exhaust the first one's memory, the cheap way to make Rust's allocator
    // fail (the review reproduced the same `unreachable` trap with a 14000x14000 photo).
    WebAssembly.Instance = class extends RealInstance {
      constructor(module: WebAssembly.Module, imports?: WebAssembly.Imports) { super(module, imports); instances.push(this); }
    };
    try {
      const copy = join(dir, 'png_encoder.wasm');
      copyFileSync(PNG_WASM_URL, copy);
      const trapping = loadPngWasmEncoder(pathToFileURL(copy))!;
      // A flat image sizes the input buffer but leaves the output buffer small; noise of the same size then has to
      // grow the output buffer inside the wasm, which fails once every page is taken.
      const flat = image('flat', 128, 128, 1), noise = image('noise', 128, 128, 7);
      expect(same(trapping.encodeRgba8(flat, PNG_WASM_RESULT)!, encoder.encodeRgba8(flat, PNG_WASM_RESULT)!)).toBe(true);
      const memory = instances[0]!.exports.memory as WebAssembly.Memory;
      try { for (;;) memory.grow(1024); } catch { /* at the 4 GiB limit */ }
      try { for (;;) memory.grow(1); } catch { /* every page taken */ }
      // On the Method save route the trap surfaces as PngWasmEncodeError, the error methodWorker re-saves with JS.
      expect(() => wasmLocalMethodPngEncoders(trapping).result(noise)).toThrow(PngWasmEncodeError);
      expect(errors.mock.calls.map(call => String(call[0]))).toContainEqual(expect.stringMatching(/^png-wasm: the encoder trapped \(unreachable/));
      // The next photo runs on a fresh instance, byte-identical to a clean encoder.
      expect(same(trapping.encodeRgba8(noise, PNG_WASM_RESULT)!, encoder.encodeRgba8(noise, PNG_WASM_RESULT)!)).toBe(true);
      expect(instances).toHaveLength(2);
    } finally {
      WebAssembly.Instance = RealInstance;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('is never imported by src/, so it cannot enter an editor chunk', () => {
    // Test files are never bundled, so they may name the binary or the CLI loader; only shipped source counts.
    const hits = (pattern: string) => {
      try { return execFileSync('git', ['grep', '-lE', pattern, '--', 'src/', ':(exclude,glob)src/**/*.test.ts'], { encoding: 'utf8' }).trim(); } catch { return ''; }
    };
    // The saved-Look digest list in methodLocalCatalog.ts names the loader as a path string; an import is what counts.
    expect(hits(`(from|import\\() *['"][^'"]*pngWasmEncoder`)).toBe('');
    // Only the browser export loader (pf-pngwasm) names the binary, as a lazy URL asset; the CLI loader stays out of src/.
    expect(hits('png_encoder\\.wasm|png-wasm/')).toBe('src/lib/export/pngWasmEncode.ts');
    expect(hits('scripts/catalogue/pngWasmEncoder')).toBe('src/lib/automation/generalImage/methodLocalCatalog.ts');
  });
});
