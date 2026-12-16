import { describe, expect, it } from 'vitest';
import { zlibSync } from 'fflate';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { planFit as cliPlan } from '@/../scripts/graphicsPack/render';
import { canonicalHeader, decodeCanonical } from './admission';
import { planFit } from './plan';
import { dimensions, filenameFor, LIMITS, pendingOutcomes, targetReason, type Outcome } from './contract';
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
  it.each([[1022,1536,600,600], [1536,864,800,600], [1024,1536,600,800], [5,3,4,4], [12,8,6,6], [2800,2800,1920,1080], [2800,2800,1080,1920]])('matches exact scalar plan %s %s %s %s', (sw, sh, w, h) => {
    const source = { width: sw, height: sh, format: 'png' as const, hasAlpha: false, colorSpace: 'srgb' as const };
    const t = { name: 'size', width: w, height: h };
    expect(planFit(source, t)).toEqual(cliPlan(source, { id: 'size', width: w, height: h, background: 'white' }));
  });
  it('admits Full HD and legacy dimensions while preserving every other limit', () => {
    expect(LIMITS).toEqual({ sources: 24, targets: 8, sourceBytes: 32 * 1024 ** 2,
      sourceSide: 8192, sourcePixels: 8_000_000, targetSide: 4096, targetPixels: 2_073_600,
      scratchBytes: 256 * 1024 ** 2, weightBytes: 96 * 1024 ** 2,
      rowWork: 100_000_000, totalWork: 400_000_000, retainedBytes: 64 * 1024 ** 2 });
    for (const [width, height] of [[1920,1080], [1080,1920], [2000,1000], [600,800], [4096,1], [1,4096]]) {
      expect(() => dimensions(width, height, 'target')).not.toThrow();
      const t = { name: 'size', width, height };
      expect(targetReason(t, [t])).toBeUndefined();
    }
    for (const [width, height] of [[1921,1080], [1080,1921], [4097,1], [1,4097], [0,1], [-1,1], [1.5,1], [NaN,1], [Infinity,1]]) {
      expect(() => dimensions(width, height, 'target')).toThrow('target-dimensions-limit');
    }
    expect(() => dimensions(2000, 4000, 'source')).not.toThrow();
    expect(() => dimensions(8192, 1, 'source')).not.toThrow();
    expect(() => dimensions(2001, 4000, 'source')).toThrow('source-dimensions-limit');
    expect(() => dimensions(8193, 1, 'source')).toThrow('source-dimensions-limit');
    for (const name of ['', ' ', 'a'.repeat(81), 'a\u0001', 'a\u007f']) {
      expect(targetReason({ ...target, name }, [])).toBe('target-name');
    }
    expect(targetReason(target, [target, { ...target, name: ' SQUARE ', width: 5 }])).toBe('duplicate-target');
    expect(targetReason(target, [target, { ...target, name: 'other' }])).toBe('duplicate-target');
  });
  it.each([[1920,1080], [1080,1920]])('keeps no-upscale and dimension-derived allocations at %s × %s', (width, height) => {
    const t = { name: 'Full HD', width, height };
    expect(() => planFit({ width: width / 2, height: height / 2 }, t)).toThrow('upscale-required');
    const plan = planFit({ width: 2800, height: 2800 }, t);
    expect(plan.transform.scale).toBe(1080 / 2800);
    expect(plan.scratchBytes).toBe(204_000 + 32 * 2800 + 2800 * 2800 * 12 + 2_073_600 * 40 + 32 * 1024 ** 2);
    expect(plan.scratchBytes).toBeLessThan(LIMITS.scratchBytes);
    expect(plan.work).toBe(width === 1920 ? 29_361_801 : 29_381_401);
    expect(plan.work).toBeLessThan(LIMITS.rowWork);
  });
  it('retains work and memory refusals for legal target dimensions', () => {
    for (const [width, height] of [[2,4096], [1,2300], [1,4096]]) {
      expect(() => dimensions(width, height, 'target')).not.toThrow();
      expect(() => planFit({ width: 2800, height: 2800 }, { name: 'thin', width, height })).toThrow('resample-work-or-memory-limit');
    }
  });
  it('preserves source and target counts and the 192-outcome cross product', async () => {
    const files = Array.from({ length: 24 }, () => file(new Uint8Array()));
    const targets = Array.from({ length: 8 }, (_, i) => ({ name: `size-${i}`, width: i + 1, height: 1 }));
    expect(pendingOutcomes(files, targets)).toHaveLength(192);
    const request = { generation: 'counts', files, targets, srgb: true as const };
    await expect(processPack({ ...request, files: [...files, files[0]!] }, () => {})).rejects.toThrow('batch-limit');
    await expect(processPack({ ...request, targets: [...targets, target] }, () => {})).rejects.toThrow('batch-limit');
    const oversized = file(new Uint8Array(LIMITS.sourceBytes + 1));
    await processPack({ ...request, files: [oversized], targets: [target] }, reply => {
      if ('outcome' in reply) expect(reply.outcome.reason).toBe('source-bytes-limit');
    });
  });
  it('holds the sixth Full HD output within the unchanged retained and preview reservation', async () => {
    const png = encodeRgba8Png(pixels(1920, 1080)), rows: Outcome[] = [];
    const t = { name: 'Full HD', width: 1920, height: 1080 };
    await processPack({ generation: 'memory', files: Array.from({ length: 6 }, () => file(png)), targets: [t], srgb: true }, reply => {
      if ('outcome' in reply) rows.push({ ...reply.outcome, bytes: undefined });
    });
    expect(rows.map(row => row.state)).toEqual(['ready', 'ready', 'ready', 'ready', 'ready', 'held']);
    expect(rows[5]!.reason).toBe('retained-memory-limit');
    expect(5 * (5 * 2_073_600 + 65536) + 4 * 2_073_600).toBeLessThanOrEqual(LIMITS.retainedBytes);
    expect(6 * (5 * 2_073_600 + 65536) + 4 * 2_073_600).toBeGreaterThan(LIMITS.retainedBytes);
  });
  it('keeps undersized sources held in both Full HD orientations', async () => {
    const rows: Outcome[] = [];
    await processPack({ generation: 'upscale', files: [file(encodeRgba8Png(pixels()))], srgb: true,
      targets: [{ name: 'Full HD', width: 1920, height: 1080 }, { name: 'Story', width: 1080, height: 1920 }] }, reply => {
      if ('outcome' in reply) rows.push(reply.outcome);
    });
    expect(rows.map(row => row.state)).toEqual(['held', 'held']);
    expect(rows.map(row => row.reason)).toEqual(['upscale-required', 'upscale-required']);
  });
  it('holds Full HD when earlier admitted work exhausts the unchanged batch budget', async () => {
    const png = encodeRgba8Png(pixels(2800, 2800)), rows: Outcome[] = [];
    const targets = [1,2,3,4].map(height => ({ name: `thin-${height}`, width: 1, height }));
    targets.push({ name: 'Full HD', width: 1920, height: 1080 }, { name: 'Story', width: 1080, height: 1920 });
    await processPack({ generation: 'work', files: [file(png), file(png)], targets, srgb: true }, reply => {
      if ('outcome' in reply) rows.push({ ...reply.outcome, bytes: undefined });
    });
    expect(rows.slice(0, 6).every(row => row.state === 'ready')).toBe(true);
    expect(rows.slice(6).map(row => row.reason)).toEqual(Array(6).fill('batch-work-limit'));
    const admittedWork = targets.reduce((sum, t) => sum + planFit({ width: 2800, height: 2800 }, t).work, 0);
    expect(admittedWork).toBe(395_961_216);
    expect(admittedWork + planFit({ width: 2800, height: 2800 }, targets[4]!).work).toBeGreaterThan(LIMITS.totalWork);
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
  it('shrinks fine detail with clamped linear-light Lanczos-3 while keeping exact padding', async () => {
    const src = pixels(32, 8);
    for (let y = 0; y < 8; y++) for (let x = 13; x < 20; x++) {
      src.data.set([30, 30, 30, 255], (y * 32 + x) * 4);
    }
    const outcomes: Outcome[] = [];
    await processPack({ generation: 'sharp', files: [file(encodeRgba8Png(src), 'bar.png')], targets: [{ name: 'pad', width: 8, height: 6 }], srgb: true }, r => {
      if ('outcome' in r) outcomes.push(r.outcome);
    });
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]!.state).toBe('ready');
    const decoded = await decodeCanonical(outcomes[0]!.bytes!);
    expect({ width: decoded.width, height: decoded.height }).toEqual({ width: 8, height: 6 });
    // Top padding rows 0..1 are exact white; row 2..3 carry the 8x2 clamped Lanczos-3 bar without ringing.
    expect(Array.from(decoded.data.slice(0, 8 * 2 * 4)).every(v => v === 255)).toBe(true);
    const row2 = Array.from({ length: 8 }, (_, x) => decoded.data[(2 * 8 + x) * 4]);
    expect(row2.slice(3, 5)).toEqual([137, 42]);
    expect([row2[0], row2[1], row2[6], row2[7]]).toEqual([255, 255, 255, 255]);
  });
});
