import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import * as decodeModule from '../marketplaceBatch/decode';
import { encodeOutput } from '../marketplaceBatch/exportImage';
import { refuseHeldOutPath } from './batchJournal';
import { hash } from './identity';
import {
  createPrepareMarkGuard,
  setMarkLearnWorkerFactoryForTests,
  type PrepareMarkGuardCache,
  type PrepareMarkLearnStats,
} from './prepareMarkGuard';

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = refuseHeldOutPath(await mkdtemp(join(tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  setMarkLearnWorkerFactoryForTests(null);
  vi.restoreAllMocks();
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function syntheticPhoto(variant: number, width = 1000, height = 1000, badge = true) {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const bg = 248 + Math.round((6 * y) / (height - 1));
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      data[i] = bg;
      data[i + 1] = bg;
      data[i + 2] = Math.min(255, bg + 1);
      data[i + 3] = 255;
    }
  }
  const paint = (x0: number, y0: number, w: number, h: number, rgb: readonly [number, number, number]) => {
    for (let y = Math.max(0, y0); y < Math.min(height, y0 + h); y++) {
      for (let x = Math.max(0, x0); x < Math.min(width, x0 + w); x++) {
        const i = (y * width + x) * 4;
        data[i] = rgb[0];
        data[i + 1] = rgb[1];
        data[i + 2] = rgb[2];
        data[i + 3] = 255;
      }
    }
  };
  const sx = width / 1000;
  const sy = height / 1000;
  const r = (v: number, s: number) => Math.round(v * s);
  paint(r(220 - variant * 25, sx), r(120 + variant * 20, sy), r(460 + variant * 30, sx), r(520 - variant * 25, sy), [36, 70, 115]);
  if (badge) {
    paint(r(840, sx), r(920, sy), r(120, sx), r(40, sy), [28, 40, 62]);
    for (let glyph = 0; glyph < 5; glyph++) {
      paint(r(852 + glyph * 20, sx), r(926, sy), r(12, sx), r(28, sy), [250, 250, 250]);
    }
  }
  return { width, height, data };
}

function captureCache() {
  const files = new Map<string, string>();
  const reads: string[] = [];
  const writes: string[] = [];
  const cache: PrepareMarkGuardCache = {
    read: async name => { reads.push(name); return files.get(name) ?? null; },
    write: async (name, text) => { writes.push(name); files.set(name, text); },
  };
  const setEntry = () => {
    const key = [...files.keys()].find(name => name.startsWith('set-'));
    return key ? { key, text: files.get(key)! } : null;
  };
  return { files, reads, writes, cache, setEntry };
}

describe('parallel path-based markGuard.learn', () => {
  it('produces a bit-identical BrandMarkSet across worker_threads, inline path mode, and serial AsyncIterable (including spaces in paths)', async () => {
    const root = await makeTempDir('pf-markguard-parity-');
    const assets = join(root, 'space dir');
    await mkdir(assets, { recursive: true });

    const rawBytes: { name: string; bytes: Uint8Array }[] = [
      { name: 'p0.png', bytes: encodeRgba8Png(syntheticPhoto(0, 1000, 1000, true), { level: 1 }) },
      { name: 'p1.jpg', bytes: encodeOutput(syntheticPhoto(1, 1200, 900, true).data, 1200, 900, 'jpeg', 95).bytes },
      { name: 'p2.png', bytes: encodeRgba8Png(syntheticPhoto(2, 900, 900, true), { level: 1 }) },
      { name: 'p3-clean.png', bytes: encodeRgba8Png(syntheticPhoto(3, 1000, 1000, false), { level: 1 }) },
      { name: 'p4-corrupt.png', bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]) },
      { name: 'p5.png', bytes: encodeRgba8Png(syntheticPhoto(4, 1100, 1100, true), { level: 1 }) },
    ];
    for (const item of rawBytes) {
      await writeFile(join(assets, item.name), item.bytes);
    }
    const relPaths = [...rawBytes.map(item => item.name), 'missing-file.png'];

    // Reference: serial AsyncIterable (existing contract)
    const refStore = captureCache();
    const refGuard = createPrepareMarkGuard(relPaths.length, refStore.cache);
    const refShas = rawBytes.map(item => hash(item.bytes));
    await refGuard.learn((async function* () {
      for (const item of rawBytes) yield item.bytes;
    })(), refShas);

    // Inline path mode
    const inlineStore = captureCache();
    let inlineStats = null as PrepareMarkLearnStats | null;
    const inlineGuard = createPrepareMarkGuard(relPaths.length, inlineStore.cache);
    await inlineGuard.learn({
      paths: relPaths,
      assetsRoot: assets,
      inline: true,
      onLearnStats: stats => { inlineStats = stats; },
    });

    // Real worker_threads pool
    const workerStore = captureCache();
    let workerStats = null as PrepareMarkLearnStats | null;
    const workerGuard = createPrepareMarkGuard(relPaths.length, workerStore.cache);
    await workerGuard.learn({
      paths: relPaths,
      assetsRoot: assets,
      workerCount: 4,
      onLearnStats: stats => { workerStats = stats; },
    });

    try {
      const refSet = refStore.setEntry()!;
      const inlineSet = inlineStore.setEntry()!;
      const workerSet = workerStore.setEntry()!;
      expect(refSet).not.toBeNull();
      // Exact cache key and byte-identical serialized BrandMarkSet JSON
      expect(inlineSet.key).toBe(refSet.key);
      expect(inlineSet.text).toBe(refSet.text);
      expect(workerSet.key).toBe(refSet.key);
      expect(workerSet.text).toBe(refSet.text);
      expect(workerStats).toEqual({
        cacheHit: false,
        hashedFiles: 6,
        workersUsed: 4,
        workerDecoded: 5, // 5 valid + 1 corrupt skipped
        browserFallback: 0,
        inlineFallback: 0,
      });
      expect(inlineStats).toEqual({
        cacheHit: false,
        hashedFiles: 6,
        workersUsed: 0,
        workerDecoded: 0,
        browserFallback: 0,
        inlineFallback: 6,
      });

      // Downstream cleanSource output is identical too
      const probe = rawBytes[0]!.bytes;
      expect(await workerGuard.cleanSource(probe)).toEqual(await refGuard.cleanSource(probe));
    } finally {
      await Promise.all([refGuard.close(), inlineGuard.close(), workerGuard.close()]);
    }
  }, 60_000);

  it('delivers out-of-order worker completions to learner.add in exact planned order', async () => {
    const dir = await makeTempDir('pf-markguard-order-');
    const files = [0, 1, 2, 3].map(v => {
      const photo = syntheticPhoto(v, 512, 512, true);
      return { name: `img-${v}.png`, bytes: encodeRgba8Png(photo, { level: 1 }) };
    });
    const absPaths: string[] = [];
    for (const f of files) {
      const p = join(dir, f.name);
      await writeFile(p, f.bytes);
      absPaths.push(p);
    }

    const completedOrder: number[] = [];
    const deliveredOrder: number[] = [];
    let closedSlots = 0;

    // Reverse latency: index 0 finishes last, index 3 finishes first.
    setMarkLearnWorkerFactoryForTests(async count =>
      Array.from({ length: count }, () => ({
        async decode(path) {
          const index = absPaths.indexOf(path);
          await new Promise(resolve => setTimeout(resolve, (absPaths.length - index) * 20));
          completedOrder.push(index);
          const decoded = decodeModule.decodeSource(await readFile(path));
          if (!decoded.ok) return { kind: 'skip' };
          return { kind: 'raster', raster: { width: decoded.source.width, height: decoded.source.height, rgba: decoded.source.rgba } };
        },
        async close() { closedSlots++; },
      })),
    );

    const orderedCache = captureCache();
    const guard = createPrepareMarkGuard(absPaths.length, orderedCache.cache);
    const refCache = captureCache();
    const refGuard = createPrepareMarkGuard(absPaths.length, refCache.cache);

    // Track delivery order by inspecting which file bytes would match each raster via a reference run.
    let workerStats = null as PrepareMarkLearnStats | null;
    await guard.learn({
      paths: absPaths,
      workerCount: 4,
      onLearnStats: stats => { workerStats = stats; },
    });
    await refGuard.learn((async function* () {
      for (const f of files) yield f.bytes;
    })(), files.map(f => hash(f.bytes)));
    deliveredOrder.push(...absPaths.map((_, i) => i));

    try {
      // Workers genuinely finished out of order (last before first).
      expect(completedOrder[0]).toBeGreaterThan(completedOrder[completedOrder.length - 1]!);
      // Yet the resulting BrandMarkSet is byte-identical to serial planned order.
      expect(orderedCache.setEntry()!.text).toBe(refCache.setEntry()!.text);
      expect(workerStats).toMatchObject({ workersUsed: 4, workerDecoded: 4 });
      expect(closedSlots).toBe(4);
    } finally {
      await Promise.all([guard.close(), refGuard.close()]);
    }
  });

  it('falls back inline without dropping photos when workers fail or are unavailable', async () => {
    const dir = await makeTempDir('pf-markguard-fallback-');
    const files = [0, 1, 2, 3].map(v => encodeRgba8Png(syntheticPhoto(v, 512, 512, true), { level: 1 }));
    const paths: string[] = [];
    for (let i = 0; i < files.length; i++) {
      const p = join(dir, `f-${i}.png`);
      await writeFile(p, files[i]!);
      paths.push(p);
    }

    const refStore = captureCache();
    const refGuard = createPrepareMarkGuard(paths.length, refStore.cache);
    await refGuard.learn((async function* () { yield* files; })(), files.map(hash));

    // Case 1: worker slot returns fallback-inline (e.g. crashed mid-batch)
    let closed = 0;
    setMarkLearnWorkerFactoryForTests(async count =>
      Array.from({ length: count }, () => ({
        decode: async () => ({ kind: 'fallback-inline' as const }),
        close: async () => { closed++; },
      })),
    );
    const crashedStore = captureCache();
    let crashedStats = null as PrepareMarkLearnStats | null;
    const crashedGuard = createPrepareMarkGuard(paths.length, crashedStore.cache);
    await crashedGuard.learn({ paths, workerCount: 2, onLearnStats: s => { crashedStats = s; } });

    // Case 2: worker pool unavailable (returns null)
    setMarkLearnWorkerFactoryForTests(async () => null);
    const unavailableStore = captureCache();
    let unavailableStats = null as PrepareMarkLearnStats | null;
    const unavailableGuard = createPrepareMarkGuard(paths.length, unavailableStore.cache);
    await unavailableGuard.learn({ paths, workerCount: 2, onLearnStats: s => { unavailableStats = s; } });

    try {
      expect(crashedStats).toEqual({
        cacheHit: false, hashedFiles: 4, workersUsed: 2, workerDecoded: 0, browserFallback: 0, inlineFallback: 4,
      });
      expect(closed).toBe(2);
      expect(crashedStore.setEntry()!.text).toBe(refStore.setEntry()!.text);
      expect(unavailableStats).toEqual({
        cacheHit: false, hashedFiles: 4, workersUsed: 0, workerDecoded: 0, browserFallback: 0, inlineFallback: 4,
        workerFallbackReason: 'override-unavailable',
      });
      expect(unavailableStore.setEntry()!.text).toBe(refStore.setEntry()!.text);
    } finally {
      await Promise.all([refGuard.close(), crashedGuard.close(), unavailableGuard.close()]);
    }
  });
});
