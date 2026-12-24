import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';
import { describe, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { crc32, decodeSource, inspectSource, type Raster } from './decode';
import { parseManifest, sha256, type Target } from './contract';
import { checkPixels, decodedOutput, planFit, render } from './render';

const target = (width: number, height: number): Target => ({ id: 'delivery', width, height, background: 'white' });
function raster(width = 12, height = 8): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set([200, 100, 37, 255], i);
  return { width, height, data, format: 'png' };
}
const png = (image = raster()): Buffer => Buffer.from(encodeRgba8Png(image));
function chunk(type: string, data: Uint8Array): Buffer {
  const out = Buffer.alloc(data.length + 12); out.writeUInt32BE(data.length); out.write(type, 4); out.set(data, 8);
  out.writeUInt32BE(crc32(out.subarray(4, -4)), out.length - 4); return out;
}
const insert = (type: string, data = new Uint8Array()): Buffer => Buffer.concat([png().subarray(0, 33), chunk(type, data), png().subarray(33)]);
const jpg = (): Buffer => Buffer.from(jpeg.encode(raster(), 95).data);

describe('strict source admission before decoding', () => {
  it('decodes PNG straight low-alpha bytes and ordinary native JPEG', async () => {
    const source = raster(); source.data.set([200, 100, 37, 1], 0);
    expect((await decodeSource(png(source))).data).toEqual(source.data);
    expect(await decodeSource(jpg())).toMatchObject({ width: 12, height: 8, format: 'jpeg' });
  });
  it.each(['iCCP', 'gAMA', 'cHRM', 'cICP', 'eXIf', 'acTL', 'fcTL', 'fdAT', 'tEXt', 'iTXt', 'zTXt', 'tIME'])('refuses PNG %s metadata', type => {
    expect(() => inspectSource(insert(type))).toThrow(/unsupported/u);
  });
  it('admits explicit sRGB and rejects malformed chunks, CRC, palette and depth', async () => {
    expect(inspectSource(insert('sRGB', Uint8Array.of(0)))).toMatchObject({ width: 12 });
    expect(() => inspectSource(insert('sRGB', Uint8Array.of(4)))).toThrow();
    const badCrc = png(); badCrc[29] = badCrc[29]! ^ 1;
    expect(() => inspectSource(badCrc)).toThrow(/checksum/u);
    expect(() => inspectSource(png().subarray(0, -1))).toThrow();
    expect(() => inspectSource(Buffer.concat([png(), Buffer.from([0])]))).toThrow();
    expect(() => inspectSource(insert('tRNS', Uint8Array.of(0)))).toThrow();
    const wrongDepth = png(); wrongDepth[24] = 16; wrongDepth.writeUInt32BE(crc32(wrongDepth.subarray(12, 29)), 29);
    expect(() => inspectSource(wrongDepth)).toThrow(/8-bit/u);
    const badData = Buffer.concat([png().subarray(0, 33), chunk('IDAT', Uint8Array.of(1, 2, 3)), chunk('IEND', new Uint8Array())]);
    await expect(decodeSource(badData)).rejects.toThrow();
  });
  it.each([0xe1, 0xe2, 0xee])('refuses JPEG metadata marker %s anywhere in the stream', marker => {
    const app = Buffer.from([255, marker, 0, 6, 69, 120, 105, 102]);
    const bytes = jpg();
    expect(() => inspectSource(Buffer.concat([bytes.subarray(0, 2), app, bytes.subarray(2)]))).toThrow(/metadata/u);
    expect(() => inspectSource(Buffer.concat([bytes.subarray(0, -2), app, bytes.subarray(-2)]))).toThrow(/metadata/u);
  });
  it('rejects JPEG truncation, trailing data and impossible dimensions before allocation', () => {
    expect(() => inspectSource(jpg().subarray(0, -2))).toThrow();
    expect(() => inspectSource(Buffer.concat([jpg(), Buffer.from([0])]))).toThrow();
    const huge = png(); huge.writeUInt32BE(9000, 16); huge.writeUInt32BE(crc32(huge.subarray(12, 29)), 29);
    expect(() => inspectSource(huge)).toThrow(/dimensions/u);
    const hugeJpeg = jpg(); const sof = hugeJpeg.indexOf(Buffer.from([255, 0xc0])); hugeJpeg.writeUInt16BE(9000, sof + 7);
    expect(() => inspectSource(hugeJpeg)).toThrow(/dimensions/u);
  });
  it('rejects progressive, malformed baseline scan fields and repeated scans', () => {
    const bytes = jpg(), sof = bytes.indexOf(Buffer.from([255, 0xc0])), sos = bytes.indexOf(Buffer.from([255, 0xda]));
    const progressive = Buffer.from(bytes); progressive[sof + 1] = 0xc2;
    expect(() => inspectSource(progressive)).toThrow(/unsupported/u);
    const malformed = Buffer.from(bytes); malformed[sos + 2 + bytes.readUInt16BE(sos + 2) - 3] = 255;
    expect(() => inspectSource(malformed)).toThrow(/scan/u);
    expect(() => inspectSource(Buffer.concat([bytes.subarray(0, -2), bytes.subarray(sos)]))).toThrow(/scan/u);
  });
  it('requires exactly one JFIF declaration for a colour JPEG', () => {
    const bytes = jpg(), next = 4 + bytes.readUInt16BE(4);
    expect(() => inspectSource(Buffer.concat([bytes.subarray(0, 2), bytes.subarray(next)]))).toThrow(/jfif/u);
    expect(() => inspectSource(Buffer.concat([bytes.subarray(0, next), bytes.subarray(2)]))).toThrow(/metadata/u);
  });
});

describe('full-frame delivery geometry and pixel proof', () => {
  it('preserves native RGB exactly and pads wrong aspect without squeezing', () => {
    const source = raster(); const delivery = target(12, 13), plan = planFit(source, delivery);
    expect(plan.transform).toMatchObject({ scale: 1, translateX: 0, translateY: 2, placedBox: { left: 0, right: 12, top: 2, bottom: 10 } });
    const pixels = render(source, plan);
    expect(pixels.slice(12 * 2 * 4, 12 * 10 * 4)).toEqual(source.data);
    expect(pixels.slice(0, 12 * 2 * 4).every(n => n === 255)).toBe(true);
    expect(checkPixels(png({ ...source, width: 12, height: 13, data: pixels }), pixels, source, delivery, plan)).toMatchObject({ paddingPixels: 60, oracleMaxError: 0 });
  });
  it('uses one exact fractional scale and preserves source edges', () => {
    const source = raster(13, 7), delivery = target(8, 8), plan = planFit(source, delivery);
    expect(plan.transform.scale).toBe(8 / 13);
    expect(plan.transform.placedBox.bottom - plan.transform.placedBox.top).toBeCloseTo(56 / 13);
    const pixels = render(source, plan);
    expect(checkPixels(png({ ...source, width: 8, height: 8, data: pixels }), pixels, source, delivery, plan).oracleMaxError).toBeLessThanOrEqual(1);
  });
  it('antialiases in linear light and explicitly flattens low alpha on white', () => {
    const source = raster(2, 2);
    source.data.set([0, 0, 0, 255, 255, 255, 255, 255, 0, 0, 0, 255, 255, 255, 255, 255]);
    expect(Array.from(render(source, planFit(source, target(1, 1))))).toEqual([188, 188, 188, 255]);
    source.data.set([200, 100, 37, 1, 20, 240, 80, 2, 0, 0, 255, 128, 255, 0, 0, 0]);
    const plan = planFit(source, target(2, 2)), pixels = render(source, plan);
    expect(Array.from(pixels)).toEqual([255, 255, 255, 255, 254, 255, 254, 255, 187, 187, 255, 255, 255, 255, 255, 255]);
    expect(checkPixels(png({ ...source, data: pixels }), pixels, source, target(2, 2), plan).oracleMaxError).toBe(0);
  });
  it('shrinks fine detail with clamped linear-light Lanczos-3 and matches the independent oracle', () => {
    const source = raster(32, 8);
    source.data.fill(255);
    for (let y = 0; y < 8; y++) for (let x = 13; x < 20; x++) source.data.set([30, 30, 30, 255], (y * 32 + x) * 4);
    const delivery = target(8, 2), plan = planFit(source, delivery), pixels = render(source, plan);
    const row = Array.from({ length: 8 }, (_, x) => pixels[x * 4]);
    expect(row.slice(3, 5)).toEqual([137, 42]);
    expect([row[0], row[1], row[6], row[7]]).toEqual([255, 255, 255, 255]);
    expect(checkPixels(png({ ...source, width: 8, height: 2, data: pixels }), pixels, source, delivery, plan).oracleMaxError).toBe(0);
  });
  it('withholds upscaling, subpixel panoramas, and excessive scratch/work', () => {
    expect(() => planFit(raster(2, 2), target(3, 3))).toThrow(/upscale/u);
    expect(() => planFit({ format: 'png', width: 8192, height: 1 }, target(32, 4096))).toThrow(/one-pixel/u);
    expect(() => planFit({ format: 'png', width: 4000, height: 4000 }, target(1, 4096))).toThrow(/limit/u);
  });
  it('refuses an encoded mismatch and a corrupted output', () => {
    const source = raster(), delivery = target(12, 8), plan = planFit(source, delivery), pixels = render(source, plan);
    const wrong = pixels.slice(); wrong[0] = 1;
    expect(() => checkPixels(png({ ...source, data: wrong }), pixels, source, delivery, plan)).toThrow(/encoded-pixel/u);
    expect(() => checkPixels(png(raster(2, 2)), pixels, source, delivery, plan)).toThrow(/dimension/u);
  });
  it('refuses oversized output headers before the independent decoder allocates', () => {
    const spy = vi.spyOn(PNG.sync, 'read').mockImplementation(() => { throw new Error('decoder-called-before-admission'); });
    try {
      expect(() => decodedOutput(png(raster(32, 32)), target(1, 1))).toThrow(/output-dimension-mismatch/u);
      expect(spy).not.toHaveBeenCalled();
    } finally { spy.mockRestore(); }
  });
  it('refuses surplus scanlines, broken zlib checksums and compressed tails before pngjs', () => {
    const raw = Buffer.from([0, 12, 34, 56, 255]);
    const valid = deflateSync(raw), badChecksum = Buffer.from(valid);
    badChecksum[badChecksum.length - 1] = badChecksum[badChecksum.length - 1]! ^ 1;
    const payloads = [deflateSync(Buffer.concat([raw, Buffer.alloc(200)])), badChecksum, Buffer.concat([valid, Buffer.of(1, 2, 3)])];
    const spy = vi.spyOn(PNG.sync, 'read');
    try {
      for (const payload of payloads) {
        const malformed = Buffer.concat([png(raster(1, 1)).subarray(0, 33), chunk('IDAT', payload), chunk('IEND', Buffer.alloc(0))]);
        expect(() => decodedOutput(malformed, target(1, 1))).toThrow();
      }
      expect(spy).not.toHaveBeenCalled();
    } finally { spy.mockRestore(); }
  });
});

describe('explicit bounded manifest', () => {
  const base = () => ({ schemaVersion: 1, assets: [{ id: 'Master', path: 'art.png', sha256: sha256(png()), approved: true, colorSpace: 'srgb' }], targets: [target(12, 8)] });
  it('requires white, approval, source hashes and known fields', () => {
    expect(parseManifest(base()).targets).toHaveLength(1);
    expect(() => parseManifest({ ...base(), crop: true })).toThrow();
    expect(() => parseManifest({ ...base(), targets: [{ ...target(12, 8), background: 'transparent' }] })).toThrow(/white/u);
    expect(() => parseManifest({ ...base(), assets: [{ ...base().assets[0], approved: false }] })).toThrow();
    expect(() => parseManifest({ ...base(), targets: [target(5000, 1)] })).toThrow(/dimensions/u);
    expect(() => parseManifest({ ...base(), targets: [target(12, 8), target(12, 8)] })).toThrow(/duplicate/u);
  });
});
import { deflateSync } from 'node:zlib';
import { mkdtemp, open, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createOutput, writeExclusive } from './files';

describe('files', () => {
  it('cleans its failed exclusive write without deleting an existing collision', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'graphics-pack-write-')));
    try {
      await writeFile(join(root, 'source'), 'source stays');
      const handle = await open(join(root, 'source'), 'r');
      const prototype = Object.getPrototypeOf(handle) as { writeFile: typeof handle.writeFile };
      await handle.close();
      const folder = await createOutput(join(root, 'output'), 1024);
      const spy = vi.spyOn(prototype, 'writeFile').mockRejectedValueOnce(new Error('injected write failure'));
      try { await expect(writeExclusive(folder, 'case.pending', 'bytes')).rejects.toThrow('injected write failure'); }
      finally { spy.mockRestore(); }
      expect(await readdir(folder.path)).toEqual([]);
      await writeExclusive(folder, 'case.png', 'first');
      await expect(writeExclusive(folder, 'case.png', 'second')).rejects.toThrow();
      expect(await readFile(join(folder.path, 'case.png'), 'utf8')).toBe('first');
      expect(await readFile(join(root, 'source'), 'utf8')).toBe('source stays');
    } finally { await rm(root, { recursive: true, force: true }); }
  });
});

describe('jpegAdmission', () => {
  const native = (): Buffer => Buffer.from(jpeg.encode({ width: 8, height: 8, data: Buffer.from(Array.from({ length: 64 }, () => [10, 80, 170, 255]).flat()) }, 90).data);

  type Segment = { marker: number; start: number; end: number };
  function segments(bytes: Buffer): Segment[] {
    const result: Segment[] = [];
    for (let offset = 2; offset < bytes.length;) {
      const marker = bytes[offset + 1]!;
      if (marker === 0xda || marker === 0xd9) break;
      const end = offset + 2 + bytes.readUInt16BE(offset + 2);
      result.push({ marker, start: offset, end });
      offset = end;
    }
    return result;
  }
  function replace(bytes: Buffer, segment: Segment, payload: Buffer): Buffer {
    const head = Buffer.from([255, segment.marker, 0, 0]);
    head.writeUInt16BE(payload.length + 2, 2);
    return Buffer.concat([bytes.subarray(0, segment.start), head, payload, bytes.subarray(segment.end)]);
  }
  function combined(): Buffer {
    const bytes = native(), dqt = segments(bytes).filter(s => s.marker === 0xdb);
    if (dqt.length === 1) return bytes;
    if (dqt.length !== 2 || dqt[0]!.end !== dqt[1]!.start) throw new Error('unexpected fixture DQT');
    const first = dqt[0]!, second = dqt[1]!;
    return replace(bytes, { ...first, end: second.end }, Buffer.concat([bytes.subarray(first.start + 4, first.end), bytes.subarray(second.start + 4, second.end)]));
  }

  describe('baseline JPEG table admission', () => {
    it('decodes a native JPEG and a valid compound multi-table JPEG unchanged', async () => {
      const original = native(), compound = combined();
      expect(segments(compound).filter(s => s.marker === 0xdb)).toHaveLength(1);
      const [a, b] = await Promise.all([decodeSource(original), decodeSource(compound)]);
      expect(a).toMatchObject({ format: 'jpeg', width: 8, height: 8 });
      expect(b.data).toEqual(a.data);
    });
    it('rejects zero in either table and admits restoration', async () => {
      const original = combined(), dqt = segments(original).find(s => s.marker === 0xdb)!;
      for (const index of [dqt.start + 5, dqt.start + 70]) {
        const damaged = Buffer.from(original), old = damaged[index]!;
        damaged[index] = 0;
        expect(() => inspectSource(damaged)).toThrow(/quantization/u);
        damaged[index] = old;
        expect((await decodeSource(damaged)).data).toEqual((await decodeSource(original)).data);
      }
    });
    it.each([0x10, 0x04, 0xff])('rejects unsupported DQT precision or destination %i', spec => {
      const bytes = combined(), dqt = segments(bytes).find(s => s.marker === 0xdb)!;
      bytes[dqt.start + 4] = spec;
      expect(() => inspectSource(bytes)).toThrow(/quantization/u);
    });
    it('rejects truncated and extra compound definitions', () => {
      const bytes = combined(), dqt = segments(bytes).find(s => s.marker === 0xdb)!;
      const payload = bytes.subarray(dqt.start + 4, dqt.end);
      expect(() => inspectSource(replace(bytes, dqt, payload.subarray(0, -1)))).toThrow(/quantization/u);
      expect(() => inspectSource(replace(bytes, dqt, Buffer.concat([payload, Buffer.of(0)])))).toThrow(/quantization/u);
    });
    it('rejects absent quantization references and invalid or absent Huffman references', () => {
      const bytes = native(), parts = segments(bytes), sof = parts.find(s => s.marker === 0xc0)!;
      const missingQuant = Buffer.from(bytes); missingQuant[sof.start + 12] = 3;
      expect(() => inspectSource(missingQuant)).toThrow(/quantization/u);
      const invalidQuant = Buffer.from(bytes); invalidQuant[sof.start + 12] = 4;
      expect(() => inspectSource(invalidQuant)).toThrow(/components/u);
      const sos = bytes.indexOf(Buffer.from([255, 0xda]));
      for (const selector of [0x20, 0x02]) {
        const bad = Buffer.from(bytes); bad[sos + 6] = selector;
        expect(() => inspectSource(bad)).toThrow(/huffman/u);
      }
      const huffman = parts.find(s => s.marker === 0xc4)!;
      expect(() => inspectSource(Buffer.concat([bytes.subarray(0, huffman.start), bytes.subarray(huffman.end)]))).toThrow(/huffman/u);
    });
    it('rejects malformed Huffman definitions and table redefinition after a scan', () => {
      const bytes = native(), dht = segments(bytes).find(s => s.marker === 0xc4)!, dqt = segments(bytes).find(s => s.marker === 0xdb)!;
      const invalid = Buffer.from(bytes); invalid[dht.start + 4] = 0x12;
      expect(() => inspectSource(invalid)).toThrow(/huffman/u);
      const invalidClass = Buffer.from(bytes); invalidClass[dht.start + 4] = 0x20;
      expect(() => inspectSource(invalidClass)).toThrow(/huffman/u);
      const invalidSymbol = Buffer.from(bytes); invalidSymbol[dht.start + 21] = 12;
      expect(() => inspectSource(invalidSymbol)).toThrow(/huffman/u);
      const badCounts = Buffer.from(bytes); badCounts[dht.start + 5] = 255;
      expect(() => inspectSource(badCounts)).toThrow(/huffman/u);
      expect(() => inspectSource(Buffer.concat([bytes.subarray(0, -2), bytes.subarray(dqt.start, dqt.end), bytes.subarray(-2)]))).toThrow(/table-after-scan/u);
    });
    it('rejects an invalid unreferenced Huffman class despite complete valid referenced tables', () => {
      const bytes = native(), sof = segments(bytes).find(s => s.marker === 0xc0)!;
      const definition = Buffer.from([255, 0xc4, 0, 20, 0x20, 1, ...Array<number>(15).fill(0), 0]);
      const malformed = Buffer.concat([bytes.subarray(0, sof.start), definition, bytes.subarray(sof.start)]);
      expect(() => inspectSource(malformed)).toThrow(/huffman/u);
    });
  });
});
