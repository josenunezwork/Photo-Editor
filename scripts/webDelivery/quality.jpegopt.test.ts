import { mkdtemp, mkdir, writeFile, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import jpeg from 'jpeg-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import * as exportImage from '../marketplaceBatch/exportImage';
import { loadJpegWasmEncoder } from '../marketplaceBatch/jpegWasmEncoder';
import { inspectSource } from '../graphicsPack/decode';
import { optimizesHuffman, parsePolicy, policyFor, POLICY, sha256, json, type Row } from './contract';
import { runRow, sampling444 } from './row';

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

  it('runRow passes the flag for v3 only, writes one interleaved baseline 4:4:4 scan, and decodes to the same pixels as v2', async () => {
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
        // One SOS marker (a single interleaved scan) and no progressive frame (SOF2).
        const markers: number[] = [];
        for (let p = 2; p + 4 < after.length;) { markers.push(after[p + 1]!); if (after[p + 1] === 0xda) break; p += after.readUInt16BE(p + 2) + 2; }
        expect(markers).not.toContain(0xc2);
        expect(markers.filter(m => m === 0xda)).toHaveLength(1);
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
});
