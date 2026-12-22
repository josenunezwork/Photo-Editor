import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { encodeOutput } from '../marketplaceBatch/exportImage';
import * as encodePool from './releaseEncodePool';

afterEach(() => { vi.restoreAllMocks(); });

function synthetic(width: number, height: number, kind: 'opaque' | 'transparent' | 'mixed'): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  let seed = width * 7919 + height;
  for (let i = 0; i < data.length; i += 4) {
    seed = (seed * 1103515245 + 12345) >>> 0;
    const p = i / 4, x = p % width, y = Math.floor(p / width);
    data[i] = (x * 3 + (seed >>> 24)) & 0xff;
    data[i + 1] = (y * 5) & 0xff;
    data[i + 2] = (x ^ y) & 0xff;
    data[i + 3] = kind === 'opaque' ? 255 : kind === 'transparent' ? 0 : (seed >>> 16) & 0xff;
  }
  return data;
}

// run.ts calls encodeOutput with the spec's format and quality (spec.quality: any integer 1..100, ignored for PNG)
// and encodeRgba8Png for the mark-spill and branding-detail evidence PNGs.
const OUTPUT_SETTINGS: { format: 'png' | 'jpeg'; quality: number }[] = [
  { format: 'png', quality: 95 }, { format: 'jpeg', quality: 1 }, { format: 'jpeg', quality: 74 },
  { format: 'jpeg', quality: 85 }, { format: 'jpeg', quality: 95 }, { format: 'jpeg', quality: 100 },
];
const IMAGES = [
  { name: 'opaque 97x61', width: 97, height: 61, kind: 'opaque' as const },
  { name: 'transparent 64x64', width: 64, height: 64, kind: 'transparent' as const },
  { name: '1x257', width: 1, height: 257, kind: 'mixed' as const },
  { name: '257x1', width: 257, height: 1, kind: 'mixed' as const },
];

const equalBytes = (a: Uint8Array, b: Uint8Array) => Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;

describe('release encode pool', () => {

  it('returns the in-thread bytes for every image shape, format and quality run.ts asks for', async () => {
    const pool = encodePool.startReleaseEncodePool(2);
    try {
      for (const image of IMAGES) {
        const rgba = synthetic(image.width, image.height, image.kind);
        const before = rgba.slice();
        for (const { format, quality } of OUTPUT_SETTINGS) {
          const inline = encodeOutput(rgba, image.width, image.height, format, quality);
          const pooled = await pool.encodeOutput(rgba, image.width, image.height, format, quality);
          expect(pooled.format, `${image.name} ${format} q${quality}`).toBe(inline.format);
          expect(pooled.encoder).toEqual(inline.encoder);
          expect(JSON.stringify(pooled.encoder)).toBe(JSON.stringify(inline.encoder));
          expect(equalBytes(pooled.bytes, inline.bytes), `${image.name} ${format} q${quality}`).toBe(true);
        }
        const png = await pool.encodePng({ width: image.width, height: image.height, data: rgba });
        expect(equalBytes(png, encodeRgba8Png({ width: image.width, height: image.height, data: rgba })), image.name).toBe(true);
        // The caller's pixels are copied once for the worker, never detached or changed.
        expect(rgba.byteLength).toBe(before.byteLength);
        expect(equalBytes(rgba, before)).toBe(true);
      }
      // A Buffer view (as decoders hand out) stays intact too.
      const backing = Buffer.alloc(64 * 4 + 16, 7);
      const view = backing.subarray(8, 8 + 64 * 4);
      const viewPng = await pool.encodePng({ width: 8, height: 8, data: view });
      expect(equalBytes(viewPng, encodeRgba8Png({ width: 8, height: 8, data: view }))).toBe(true);
      expect(backing.byteLength).toBe(64 * 4 + 16);
      expect(pool.stats).toEqual({ size: 2, open: 2, pooled: IMAGES.length * (OUTPUT_SETTINGS.length + 1) + 1, fallbacks: 0 });
    } finally { await pool.close(); }
  }, 60_000);

  it('serves concurrent requests across workers and keeps each answer with its request', async () => {
    const pool = encodePool.startReleaseEncodePool(3);
    try {
      const inputs = Array.from({ length: 9 }, (_, i) => synthetic(40 + i, 30 + i, i % 2 ? 'opaque' : 'mixed'));
      const pooled = await Promise.all(inputs.map((rgba, i) => pool.encodeOutput(rgba, 40 + i, 30 + i, i % 3 ? 'jpeg' : 'png', 90)));
      for (const [i, rgba] of inputs.entries()) {
        expect(equalBytes(pooled[i]!.bytes, encodeOutput(rgba, 40 + i, 30 + i, i % 3 ? 'jpeg' : 'png', 90).bytes), String(i)).toBe(true);
      }
      expect(pool.stats).toEqual({ size: 3, open: 3, pooled: 9, fallbacks: 0 });
    } finally { await pool.close(); }
  }, 60_000);

  it('a worker crash falls back to the in-thread bytes and later encodes keep working', async () => {
    const reasons: string[] = [];
    const crash = `require('node:worker_threads').parentPort.on('message', () => { throw new Error('simulated encode worker crash'); });`;
    const pool = encodePool.startReleaseEncodePool(2, { workerSource: crash, onFallback: reason => reasons.push(reason) });
    try {
      const rgba = synthetic(50, 40, 'mixed');
      for (const { format, quality } of OUTPUT_SETTINGS) {
        const pooled = await pool.encodeOutput(rgba, 50, 40, format, quality);
        expect(equalBytes(pooled.bytes, encodeOutput(rgba, 50, 40, format, quality).bytes), `${format} q${quality}`).toBe(true);
      }
      expect(equalBytes(await pool.encodePng({ width: 50, height: 40, data: rgba }), encodeRgba8Png({ width: 50, height: 40, data: rgba }))).toBe(true);
      expect(pool.stats.pooled).toBe(0);
      expect(pool.stats.fallbacks).toBe(OUTPUT_SETTINGS.length + 1);
      expect(reasons.some(reason => reason.includes('simulated encode worker crash'))).toBe(true);
    } finally { await pool.close(); }
  }, 60_000);

  it('an encode the worker refuses falls back to the in-thread bytes; an inline error stays the inline error', async () => {
    const reasons: string[] = [];
    const refuse = `const { parentPort } = require('node:worker_threads');
      parentPort.on('message', job => parentPort.postMessage({ id: job.id, ok: false, error: 'simulated encode error' }));`;
    const refusing = encodePool.startReleaseEncodePool(1, { workerSource: refuse, onFallback: reason => reasons.push(reason) });
    try {
      const rgba = synthetic(20, 20, 'mixed');
      expect(equalBytes((await refusing.encodeOutput(rgba, 20, 20, 'png', 95)).bytes, encodeOutput(rgba, 20, 20, 'png', 95).bytes)).toBe(true);
      expect(equalBytes(await refusing.encodePng({ width: 20, height: 20, data: rgba }), encodeRgba8Png({ width: 20, height: 20, data: rgba }))).toBe(true);
      expect(refusing.stats).toEqual({ size: 1, open: 1, pooled: 0, fallbacks: 2 });
      expect(reasons).toEqual([expect.stringContaining('simulated encode error'), expect.stringContaining('simulated encode error')]);
    } finally { await refusing.close(); }

    // A real encode error (pixels that do not match the dimensions) reaches run.ts as the same error the inline call throws.
    const pool = encodePool.startReleaseEncodePool(1);
    try {
      const bad = new Uint8Array(10);
      let inlineError = '';
      try { encodeRgba8Png({ width: 4, height: 4, data: bad }); } catch (error) { inlineError = (error as Error).message; }
      expect(inlineError).not.toBe('');
      await expect(pool.encodePng({ width: 4, height: 4, data: bad })).rejects.toThrow(inlineError);
      await expect(pool.encodeOutput(bad, 4, 4, 'png', 95)).rejects.toThrow(inlineError);
      // The worker survives a refused encode.
      const rgba = synthetic(9, 9, 'opaque');
      expect(equalBytes((await pool.encodeOutput(rgba, 9, 9, 'jpeg', 90)).bytes, encodeOutput(rgba, 9, 9, 'jpeg', 90).bytes)).toBe(true);
      expect(pool.stats.pooled).toBe(1);
    } finally { await pool.close(); }
  }, 60_000);
});

// --- run.ts reaches the pool -------------------------------------------------------------------------------------
