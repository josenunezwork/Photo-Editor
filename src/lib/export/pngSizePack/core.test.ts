import { describe, expect, it } from 'vitest';
import { zlibSync } from 'fflate';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { planFit as cliPlan } from '@/../scripts/graphicsPack/render';
import { canonicalHeader, decodeCanonical } from './admission';
import { planFit } from './plan';
import { filenameFor, LIMITS, pendingOutcomes, targetReason } from './contract';
import { processPack } from './process';

const target = { name: 'square', width: 6, height: 6 };
const pixels = (width = 12, height = 8) => ({ width, height, data: new Uint8Array(width * height * 4).fill(255) });
function chunk(type: string, payload: Uint8Array): Uint8Array {
  const bytes = new Uint8Array(payload.length + 12), view = new DataView(bytes.buffer);
  view.setUint32(0, payload.length); bytes.set(new TextEncoder().encode(type), 4); bytes.set(payload, 8);
  let crc = 0xffffffff;
  for (const byte of bytes.subarray(4, bytes.length - 4)) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  view.setUint32(bytes.length - 4, (crc ^ 0xffffffff) >>> 0); return bytes;
}
const concat = (...parts: Uint8Array[]) => new Uint8Array(parts.flatMap(p => Array.from(p)));
const file = (bytes: Uint8Array, name = 'same.png') => new File([new Uint8Array(bytes)], name);
describe('canonical browser admission', () => {
  it('decodes exact opaque bytes', async () => { const p = pixels(); expect(await decodeCanonical(encodeRgba8Png(p))).toEqual(p); });
  it('rejects CRC, ancillary metadata, JPEG, trailing PNG bytes and alpha', async () => {
    const png = encodeRgba8Png(pixels());
    const bad = new Uint8Array(png); bad[29] ^= 1;
    expect(() => canonicalHeader(bad)).toThrow('invalid-crc');
    expect(() => canonicalHeader(concat(png.subarray(0, 33), chunk('tEXt', new Uint8Array([1])), png.subarray(33)))).toThrow('metadata-unsupported');
    expect(() => canonicalHeader(new Uint8Array([255, 216]))).toThrow('invalid-png');
    expect(() => canonicalHeader(concat(png, new Uint8Array([0])))).toThrow('invalid-png');
    const p = pixels(); p.data[3] = 254;
    await expect(decodeCanonical(encodeRgba8Png(p))).rejects.toThrow('alpha-unsupported');
  });
  it('rejects surplus decompressed scanlines and compressed trailing bytes', async () => {
    const png = encodeRgba8Png(pixels()); const end = png.subarray(png.length - 12);
    const raw = new Uint8Array((12 * 4 + 1) * 8 + 1);
    await expect(decodeCanonical(concat(png.subarray(0, 33), chunk('IDAT', zlibSync(raw)), end))).rejects.toThrow('invalid-stream');
    const length = new DataView(png.buffer, png.byteOffset).getUint32(33);
    await expect(decodeCanonical(concat(png.subarray(0, 33), chunk('IDAT', concat(png.subarray(41, 41 + length), new Uint8Array([1]))), end))).rejects.toThrow('invalid-stream');
  });
});
describe('scalar CLI parity and resource bounds', () => {
  it.each([[1022,1536,600,600], [1536,864,800,600], [1024,1536,600,800], [5,3,4,4], [12,8,6,6]])('matches exact scalar plan %s %s %s %s', (sw, sh, w, h) => {
    const source = { width: sw, height: sh, format: 'png' as const, hasAlpha: false, colorSpace: 'srgb' as const };
    const t = { name: 'size', width: w, height: h };
    expect(planFit(source, t)).toEqual(cliPlan(source, { id: 'size', width: w, height: h, background: 'white' }));
  });
  it('holds upscale, thin frame, source/target/work bounds and duplicate targets', () => {
    expect(() => planFit({ width: 2, height: 2 }, target)).toThrow('upscale-required');
    expect(() => planFit({ width: 8192, height: 1 }, target)).toThrow('projected-frame-below-one-pixel');
    expect(() => planFit({ width: 8193, height: 2 }, target)).toThrow('source-dimensions-limit');
    expect(() => planFit({ width: 2000, height: 2000 }, { ...target, width: 2000, height: 2000 })).toThrow('target-dimensions-limit');
    expect(() => planFit({ width: 2800, height: 2800 }, { ...target, width: 1, height: 4096 })).toThrow('resample-work-or-memory-limit');
    expect(targetReason(target, [target, target])).toBe('duplicate-target');
    expect(LIMITS.retainedBytes).toBe(64 * 1024 ** 2);
  });
  it('keeps duplicate names/content and every failed pair visible', async () => {
    const png = encodeRgba8Png(pixels()); const files = [file(png), file(png), file(new Uint8Array([255,216]), 'bad.jpg')];
    const replies: Parameters<Parameters<typeof processPack>[1]>[0][] = [];
    await processPack({ generation: 'one', files, targets: [target, { name: 'up', width: 30, height: 30 }], srgb: true }, r => replies.push(r));
    const rows = replies.flatMap(r => 'outcome' in r ? [r.outcome] : []);
    expect(rows).toHaveLength(6); expect(rows.filter(r => r.state === 'ready')).toHaveLength(2);
    expect(rows[2]!.duplicateOf).toBe(0); expect(rows[0]!.filename).not.toBe(rows[2]!.filename);
    expect(rows[4]!.reason).toBe('jpeg-missing-end-or-frame');
    expect(filenameFor(pendingOutcomes(files, [target])[0]!, 'a'.repeat(64))).toMatch(/^[a-z0-9-]+\.png$/);
  });
});
