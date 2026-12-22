import { describe, expect, it, afterEach, vi } from 'vitest';
import { accuracy } from './quality';
import {
  geometry,
  LIMIT,
  parseManifest,
  parseJson,
  POLICY,
  parsePolicy,
  policyFor,
  profileMode,
  profilesFor,
  scoreNumber,
  type Row,
  optimizesHuffman,
  sha256,
  json,
} from './contract';
import type { Raster } from '../graphicsPack/decode';
import jpeg from 'jpeg-js';
import * as exportImage from '../marketplaceBatch/exportImage';
import { mkdtemp, mkdir, writeFile, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { loadJpegWasmEncoder } from '../marketplaceBatch/jpegWasmEncoder';
import { inspectSource } from '../graphicsPack/decode';
import { runRow, sampling444 } from './row';
const image = (width: number, height: number): Raster => ({ format: 'png', width, height, data: new Uint8Array(width * height * 4).fill(255) });
const row: Row = { id: 'photo', name: 'photo', path: '/tmp/photo.png', sha256: 'a'.repeat(64), colorSpace: 'srgb', role: 'photo', maxBytes: 1000, rois: [] };
describe('frozen quality and closed input', () => {
  it('binds unchanged QC and explicit search modes while retaining exact exhaustive v1 identity', () => {
    expect(profilesFor(parsePolicy(POLICY))).toBe('all');
    for (const mode of ['first-passing', 'all'] as const) {
      const policy = policyFor(mode);
      expect(parsePolicy(JSON.parse(JSON.stringify(policy)))).toEqual(policy);
      expect(profilesFor(policy)).toBe(mode);
      for (const [key, value] of Object.entries(POLICY)) if (key !== 'version' && key !== 'codec') expect(Reflect.get(policy, key)).toEqual(value);
      for (const patch of [{ whole: 37 }, { qualities: [95, 92, 88] }, { profiles: 'skip-large' }, { version: 'web-delivery-v4' }, { extra: true }]) {
        expect(() => parsePolicy({ ...policy, ...patch })).toThrow('unsupported');
      }
    }
    expect(() => profileMode('')).toThrow('unknown-profile-mode');
    expect(() => geometry(8192, 976)).not.toThrow();
    expect(() => geometry(8191, 977)).toThrow('working-set');
  });
  it('serializes equality and empty edges without nonfinite JSON numbers', () => {
    const a = image(1, 1), result = accuracy(a, a, []);
    expect(result.whole).toBe('Infinity'); expect(result.edge).toBe('Infinity'); expect(result.failures).toEqual([]);
    expect(JSON.parse(JSON.stringify(result))).toEqual(result);
  });
  it('holds local damage diluted by a mostly white image even when whole-image PSNR passes', () => {
    const a = image(512, 512), b = image(512, 512);
    for (let y = 240; y < 248; y++) for (let x = 224; x < 232; x++) for (let c = 0; c < 3; c++) b.data[(y * 512 + x) * 4 + c] = 215;
    const q = accuracy(a, b, []);
    expect(scoreNumber(q.whole)).toBeGreaterThan(POLICY.whole); expect(q.maxError).toBeLessThan(POLICY.maxError);
    expect(q.failures).toContain('worst-tile-rgb'); expect(q.worstTile.x).toBe(224); expect(q.worstTile.y).toBe(240);
  });
  it('protects hidden RGB and alpha in exact regions', () => {
    const a = image(1, 1), b = image(1, 1); a.data[3] = b.data[3] = 0; b.data[0] = 254;
    expect(accuracy(a, b, [{ name: 'hidden', kind: 'exact', x: 0, y: 0, width: 1, height: 1 }]).failures).toContain('roi-exact: hidden');
  });
  it('rejects decoded duplicate keys, ambiguous paths/names, unknown fields, floats and overlarge banks', () => {
    expect(() => parseJson('{"name":1,"na\\u006de":2}')).toThrow('duplicate-json-key');
    const valid = { version: 1, kind: 'web-delivery-input', studio: null, rows: [row] };
    expect(parseManifest(valid).rows).toEqual([row]);
    for (const changed of [{ ...row, name: '../escape' }, { ...row, name: 'Photo' }, { ...row, name: 'con' }, { ...row, maxBytes: 1.5 },
      { ...row, path: '/tmp/../escape.png' }, { ...row, extra: true }, { ...row, rois: [{ name: 'r', kind: 'photo', x: 0.5, y: 0, width: 1, height: 1 }] }]) {
      expect(() => parseManifest({ ...valid, rows: [changed] })).toThrow();
    }
    expect(() => parseManifest({ ...valid, rows: [row, { ...row, id: 'two' }] })).toThrow('collision');
    expect(() => parseManifest({ ...valid, rows: Array(LIMIT.rows + 1).fill(row) })).toThrow('row-limit');
    expect(() => geometry(8192, 8192)).toThrow('ceiling'); expect(() => geometry(4000, 2000)).toThrow('working-set'); expect(() => geometry(1.1, 1)).toThrow('integer');
  });
});

describe('quality.jpegopt', () => {
  const roots: string[] = [];
  afterEach(async () => { vi.restoreAllMocks(); for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

  /** Deterministic synthetic pixels only: gradient + shapes + noise, or a flat product-like backdrop with one object. */
  function synthetic(kind: 'scene' | 'product', size: number): Uint8Array {
    const data = new Uint8Array(size * size * 4);
    let seed = 12345;
    const rand = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 0xffffffff;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const p = (y * size + x) * 4, dx = x - size / 2, dy = y - size / 2, inside = dx * dx + dy * dy < (size / 4) ** 2;
      let rgb: number[];
      if (kind === 'scene') {
        const noise = (rand() - 0.5) * 24;
        rgb = [x / size * 255 + noise, y / size * 255 + noise, inside ? 220 + noise : 90 + noise];
      } else {
        const shade = inside ? 40 + (dx + size) / size * 90 + (rand() - 0.5) * 6 : 250 - y / size * 4;
        rgb = [shade, shade * 0.9, shade * 0.8];
      }
      for (let c = 0; c < 3; c++) data[p + c] = Math.max(0, Math.min(255, Math.round(rgb[c]!)));
      data[p + 3] = 255;
    }
    return data;
  }
  const psnr = (a: Uint8Array, b: Uint8Array) => {
    let sum = 0, n = 0;
    for (let i = 0; i < a.length; i++) if (i % 4 !== 3) { const d = a[i]! - b[i]!; sum += d * d; n++; }
    return sum === 0 ? Infinity : 10 * Math.log10(255 * 255 / (sum / n));
  };
  /** Walk the JPEG segments: frame markers and, per SOS, its component ids, spectral selection and file offset. */
  function scanLayout(bytes: Uint8Array) {
    const buf = Buffer.from(bytes), frame: number[] = [], scans: { offset: number; ids: number[] }[] = [];
    for (let p = 2; p + 4 <= buf.length;) {
      const marker = buf[p + 1]!, length = buf.readUInt16BE(p + 2);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) frame.push(marker);
      if (marker === 0xda) {
        const n = buf[p + 4]!;
        scans.push({ offset: p, ids: Array.from({ length: n }, (_, i) => buf[p + 5 + i * 2]!) });
        // Skip entropy-coded data to the next real marker.
        p += length + 2;
        while (p + 1 < buf.length && !(buf[p] === 0xff && buf[p + 1] !== 0 && !(buf[p + 1]! >= 0xd0 && buf[p + 1]! <= 0xd7))) p++;
      } else p += length + 2;
    }
    return { frame, scans };
  }
  const decode = (bytes: Uint8Array) => jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true }).data;

  async function prepared(policy: ReturnType<typeof policyFor> | typeof POLICY, pixels: Uint8Array, size: number) {
    const root = await mkdtemp(join(process.env.WEB_DELIVERY_TEST_ROOT ?? await realpath(tmpdir()), 'jpegopt-test-'));
    roots.push(root);
    const png = encodeRgba8Png({ width: size, height: size, data: pixels }), path = join(root, 'photo.png');
    await writeFile(path, png);
    const folder = join(root, 'out'); await mkdir(folder);
    const row: Row = { id: 'photo', name: 'photo', path, sha256: sha256(png), colorSpace: 'srgb', role: 'photo', maxBytes: 1000, rois: [] };
    const result = await runRow(row, folder, 'prepare', policy);
    return { result, files: Object.fromEntries(await Promise.all(result.trials.filter(t => t.quality !== null).map(async t => [t.quality!, await readFile(join(folder, t.file))] as const))) };
  }

  describe('web-delivery-v3 optimised Huffman tables', () => {
    it('versions: v3 is new, v1 and v2 still parse, and only v3 selects the optimised encoder', () => {
      const v2 = policyFor('all', 'web-delivery-v2'), v3 = policyFor('all');
      expect(v3.version).toBe('web-delivery-v3');
      expect(v3.codec).toBe('jpeg-encoder-wasm@0.7.1-optimized-huffman');
      expect(v2.version).toBe('web-delivery-v2');
      expect(v2.codec).toBe('jpeg-js-0.4.4');
      for (const policy of [POLICY, v2, policyFor('first-passing', 'web-delivery-v2'), v3, policyFor('first-passing')]) {
        expect(parsePolicy(JSON.parse(json(policy)))).toEqual(policy);
      }
      expect(optimizesHuffman(POLICY)).toBe(false);
      expect(optimizesHuffman(v2)).toBe(false);
      expect(optimizesHuffman(v3)).toBe(true);
      expect(() => parsePolicy({ ...v3, codec: 'jpeg-js-0.4.4' })).toThrow('unsupported');
      expect(() => parsePolicy({ ...v3, version: 'web-delivery-v4' })).toThrow('unsupported');
    });

    it('runRow passes the flag for v3 only, writes sequential baseline 4:4:4 (one scan per component), and decodes to the same pixels as v2', async () => {
      const size = 256, table: string[] = ['image | q | v2 bytes | v3 bytes | saved | v2 dB | v3 dB | pixels identical'];
      for (const kind of ['scene', 'product'] as const) {
        const pixels = synthetic(kind, size);
        const spy = vi.spyOn(exportImage, 'encodeOutput');
        const old = await prepared(policyFor('all', 'web-delivery-v2'), pixels, size);
        const oldFlags = spy.mock.calls.map(call => call[6]?.optimizeHuffman === true);
        spy.mockClear();
        const v1 = await prepared(POLICY, pixels, size);
        expect(spy.mock.calls.map(call => call[6]?.optimizeHuffman === true)).toEqual([false, false, false, false]);
        spy.mockClear();
        const fresh = await prepared(policyFor('all'), pixels, size);
        const newFlags = spy.mock.calls.map(call => call[6]?.optimizeHuffman === true);
        expect(oldFlags).toEqual([false, false, false, false]);
        expect(newFlags).toEqual([true, true, true, true]);
        expect(spy).toHaveBeenCalledTimes(4);
        for (const quality of POLICY.qualities) {
          const before = old.files[quality]!, after = fresh.files[quality]!;
          expect(v1.files[quality]!.equals(before)).toBe(true);
          expect(inspectSource(after).format).toBe('jpeg');
          expect(sampling444(after)).toBe('4:4:4');
          // Sequential baseline frame (never SOF2), three non-interleaved scans of one component each.
          expect(scanLayout(after).frame).toEqual([0xc0]);
          expect(scanLayout(after).scans.map(scan => scan.ids)).toEqual([[1], [2], [3]]);
          const a = decode(before), b = decode(after), identical = Buffer.from(a).equals(Buffer.from(b));
          expect(identical).toBe(true);
          expect(after.length).toBeLessThan(before.length);
          expect(after.equals(before)).toBe(false);
          table.push(`${kind} ${size}px | ${quality} | ${before.length} | ${after.length} | ${((1 - after.length / before.length) * 100).toFixed(1)}% | ${psnr(pixels, a).toFixed(2)} | ${psnr(pixels, b).toFixed(2)} | ${identical}`);
        }
        spy.mockRestore();
      }
      console.log('\n' + table.join('\n'));
    });

    it('decoded pixels match the jpeg-js decode and the same quantised data with the old tables, via the encoder directly', () => {
      const wasm = loadJpegWasmEncoder();
      expect(wasm).not.toBeNull();
      const pixels = synthetic('scene', 128);
      for (const quality of POLICY.qualities) {
        const std = exportImage.encodeOutput(pixels, 128, 128, 'jpeg', quality, wasm).bytes;
        const opt = exportImage.encodeOutput(pixels, 128, 128, 'jpeg', quality, wasm, { optimizeHuffman: true }).bytes;
        expect(Buffer.from(decode(std)).equals(Buffer.from(decode(opt)))).toBe(true);
        expect(opt.length).toBeLessThan(std.length);
      }
      // The jpeg-js fallback has fixed tables: the option is ignored there and the bytes are the same.
      const a = exportImage.encodeOutput(pixels, 128, 128, 'jpeg', 92, null, { optimizeHuffman: true }).bytes;
      const b = exportImage.encodeOutput(pixels, 128, 128, 'jpeg', 92, null).bytes;
      expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
    });

    describe('inspectSource admission of the optimised-Huffman layout', () => {
      const real = () => {
        const wasm = loadJpegWasmEncoder();
        return Buffer.from(exportImage.encodeOutput(synthetic('scene', 64), 64, 64, 'jpeg', 92, wasm, { optimizeHuffman: true }).bytes);
      };
      const reject = (bytes: Buffer, message: string) => expect(() => inspectSource(bytes)).toThrow(message);

      it('accepts the real encoder output: three non-interleaved sequential baseline scans', () => {
        const bytes = real();
        expect(scanLayout(bytes).scans.map(scan => scan.ids)).toEqual([[1], [2], [3]]);
        expect(inspectSource(bytes)).toMatchObject({ format: 'jpeg', width: 64, height: 64 });
      });
      it('still accepts a single interleaved baseline scan', () => {
        const wasm = loadJpegWasmEncoder();
        const bytes = Buffer.from(exportImage.encodeOutput(synthetic('scene', 64), 64, 64, 'jpeg', 92, wasm).bytes);
        expect(scanLayout(bytes).scans).toHaveLength(1);
        expect(inspectSource(bytes).format).toBe('jpeg');
      });
      it('refuses a progressive frame', () => {
        const bytes = real(), at = bytes.indexOf(Buffer.from([0xff, 0xc0]));
        bytes[at + 1] = 0xc2;
        reject(bytes, 'jpeg-unsupported-marker');
      });
      it('refuses a scan with a spectral selection shorter than 0..63', () => {
        const bytes = real(), scan = scanLayout(bytes).scans[1]!;
        bytes[scan.offset + 5 + scan.ids.length * 2 + 1] = 62;
        reject(bytes, 'jpeg-invalid-scan');
      });
      it('refuses successive approximation', () => {
        const bytes = real(), scan = scanLayout(bytes).scans[0]!;
        bytes[scan.offset + 5 + scan.ids.length * 2 + 2] = 0x01;
        reject(bytes, 'jpeg-invalid-scan');
      });
      it('refuses a duplicated component', () => {
        const bytes = real(), scan = scanLayout(bytes).scans[2]!;
        bytes[scan.offset + 5] = 2;
        reject(bytes, 'jpeg-invalid-scan-component');
      });
      it('refuses a missing component', () => {
        const bytes = real(), third = scanLayout(bytes).scans[2]!.offset;
        reject(Buffer.concat([bytes.subarray(0, third), Buffer.from([0xff, 0xd9])]), 'jpeg-invalid-scan-component');
      });
    });
  });
});
