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
  markLearnWorkerCount,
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

/** Builds a minimal valid PNG header with bitDepth = 16 so CPU decodeSource returns `16-bit-unsupported`. */
function png16BitHeaderStub(width = 64, height = 64): Uint8Array {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13, false); // IHDR length
  bytes.set([0x49, 0x48, 0x44, 0x52], 12); // "IHDR"
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  bytes[24] = 16; // 16-bit depth -> triggers `16-bit-unsupported`
  bytes[25] = 6; // RGBA
  return bytes;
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

describe('markLearnWorkerCount', () => {
  it('bounds worker count by min(12, cores - 1), available memory (512 MiB/worker after headroom), and photo count', () => {
    const GIB = 1024 ** 3;
    expect(markLearnWorkerCount(0, { cores: 30, availableBytes: 32 * GIB })).toBe(0);
    expect(markLearnWorkerCount(1, { cores: 30, availableBytes: 32 * GIB })).toBe(1);
    expect(markLearnWorkerCount(300, { cores: 30, availableBytes: 32 * GIB })).toBe(12);
    expect(markLearnWorkerCount(300, { cores: 4, availableBytes: 32 * GIB })).toBe(3);
    expect(markLearnWorkerCount(300, { cores: 1, availableBytes: 32 * GIB })).toBe(1);
    expect(markLearnWorkerCount(5, { cores: 30, availableBytes: 32 * GIB })).toBe(5);
    // 2 GiB available -> 1.5 GiB usable -> 3 workers at 512 MiB each
    expect(markLearnWorkerCount(300, { cores: 30, availableBytes: 2 * GIB })).toBe(3);
    // Very low memory still allows at least 1 worker
    expect(markLearnWorkerCount(300, { cores: 30, availableBytes: 256 * 1024 ** 2 })).toBe(1);
    // Explicit override clamped to photoCount
    expect(markLearnWorkerCount(4, { requested: 8 })).toBe(4);
    expect(markLearnWorkerCount(20, { requested: 6 })).toBe(6);
  });
});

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

  it('checks the set cache first so hits never decode or spawn workers, and misses when content changes', async () => {
    const dir = await makeTempDir('pf-markguard-cache-');
    const paths: string[] = [];
    const shas: string[] = [];
    for (let v = 0; v < 4; v++) {
      const bytes = encodeRgba8Png(syntheticPhoto(v, 512, 512, true), { level: 1 });
      const p = join(dir, `img-${v}.png`);
      await writeFile(p, bytes);
      paths.push(p);
      shas.push(hash(bytes));
    }

    const store = captureCache();
    // Cold miss populates the cache.
    const first = createPrepareMarkGuard(paths.length, store.cache);
    let firstStats = null as PrepareMarkLearnStats | null;
    await first.learn({ paths, workerCount: 2, onLearnStats: s => { firstStats = s; } });
    await first.close();
    expect(firstStats).toMatchObject({ cacheHit: false, hashedFiles: 4, workersUsed: 2, workerDecoded: 4 });

    // Spy worker factory to prove ZERO worker spawns on both cache-hit forms.
    const spawnSpy = vi.fn(async () => null);
    setMarkLearnWorkerFactoryForTests(spawnSpy);
    const decodeSpy = vi.spyOn(decodeModule, 'decodeSource');

    // Hit 1: precomputed sourceSha256s -> checks cache BEFORE touching disk at all (hashedFiles = 0).
    const hitPrecomputed = createPrepareMarkGuard(paths.length, store.cache);
    let hitPrecomputedStats = null as PrepareMarkLearnStats | null;
    await hitPrecomputed.learn(
      { paths: paths.map(p => p + '.does-not-exist'), onLearnStats: s => { hitPrecomputedStats = s; } },
      shas,
    );
    await hitPrecomputed.close();
    expect(hitPrecomputedStats).toEqual({
      cacheHit: true, hashedFiles: 0, workersUsed: 0, workerDecoded: 0, browserFallback: 0, inlineFallback: 0,
    });
    expect(spawnSpy).not.toHaveBeenCalled();
    expect(decodeSpy).not.toHaveBeenCalled();

    // Hit 2: path-based without precomputed hashes -> hashes once, hits cache, spawns 0 workers, decodes 0 files.
    const hitPaths = createPrepareMarkGuard(paths.length, store.cache);
    let hitPathStats = null as PrepareMarkLearnStats | null;
    await hitPaths.learn({ paths, workerCount: 2, onLearnStats: s => { hitPathStats = s; } });
    await hitPaths.close();
    expect(hitPathStats).toEqual({
      cacheHit: true, hashedFiles: 4, workersUsed: 0, workerDecoded: 0, browserFallback: 0, inlineFallback: 0,
    });
    expect(spawnSpy).not.toHaveBeenCalled();
    expect(decodeSpy).not.toHaveBeenCalled();

    // Mutate one file -> cache misses and re-runs workers.
    setMarkLearnWorkerFactoryForTests(null);
    await writeFile(paths[3]!, encodeRgba8Png(syntheticPhoto(5, 512, 512, false), { level: 1 }));
    const afterChange = createPrepareMarkGuard(paths.length, store.cache);
    let missStats = null as PrepareMarkLearnStats | null;
    await afterChange.learn({ paths, workerCount: 2, onLearnStats: s => { missStats = s; } });
    await afterChange.close();
    expect(missStats).toMatchObject({ cacheHit: false, hashedFiles: 4, workersUsed: 2, workerDecoded: 4 });
  }, 60_000);

  it('routes requires-browser / 16-bit sources back to the coordinator single BrowserColorDecoder path in planned order', async () => {
    const dir = await makeTempDir('pf-markguard-browser-');
    const p0 = encodeRgba8Png(syntheticPhoto(0, 512, 512, true), { level: 1 });
    const p1 = encodeRgba8Png(syntheticPhoto(1, 512, 512, true), { level: 1 });
    const p2Raster = syntheticPhoto(2, 512, 512, true);
    const p2SixteenBitStub = png16BitHeaderStub(512, 512);
    const p3 = encodeRgba8Png(syntheticPhoto(3, 512, 512, false), { level: 1 });

    const files = [
      { name: 'a.png', bytes: p0 },
      { name: 'b.png', bytes: p1 },
      { name: 'c-16bit.png', bytes: p2SixteenBitStub },
      { name: 'd.png', bytes: p3 },
    ];
    const paths: string[] = [];
    for (const f of files) {
      const p = join(dir, f.name);
      await writeFile(p, f.bytes);
      paths.push(p);
    }

    const browserCalls: number[] = [];
    vi.spyOn(decodeModule, 'decodeSourceSrgb').mockImplementation(async bytes => {
      browserCalls.push(bytes.byteLength);
      return {
        ok: true,
        source: { format: 'png', width: p2Raster.width, height: p2Raster.height, rgba: p2Raster.data, orientation: 1, alphaInput: false },
      };
    });

    const refStore = captureCache();
    const refGuard = createPrepareMarkGuard(paths.length, refStore.cache);
    await refGuard.learn((async function* () {
      for (const f of files) yield f.bytes;
    })(), files.map(f => hash(f.bytes)));

    browserCalls.length = 0;
    const workerStore = captureCache();
    let stats = null as PrepareMarkLearnStats | null;
    const workerGuard = createPrepareMarkGuard(paths.length, workerStore.cache);
    await workerGuard.learn({ paths, workerCount: 3, onLearnStats: s => { stats = s; } });

    try {
      expect(stats).toEqual({
        cacheHit: false,
        hashedFiles: 4,
        workersUsed: 3,
        workerDecoded: 3,
        browserFallback: 1,
        inlineFallback: 0,
      });
      expect(browserCalls).toEqual([p2SixteenBitStub.byteLength]);
      expect(workerStore.setEntry()!.text).toBe(refStore.setEntry()!.text);
    } finally {
      await Promise.all([refGuard.close(), workerGuard.close()]);
    }
  }, 60_000);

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

  it('refuses held-out paths, skips out-of-root and oversized files, and propagates environment errors while closing workers', async () => {
    const dir = await makeTempDir('pf-markguard-guards-');
    const assets = join(dir, 'assets');
    await mkdir(assets);
    const outsidePath = join(dir, 'outside.png');
    await writeFile(outsidePath, encodeRgba8Png(syntheticPhoto(0, 256, 256, true), { level: 1 }));
    for (let v = 0; v < 3; v++) {
      await writeFile(join(assets, `ok-${v}.png`), encodeRgba8Png(syntheticPhoto(v, 256, 256, true), { level: 1 }));
    }
    await writeFile(join(assets, 'too-big.png'), new Uint8Array(2048));

    // Held-out paths are refused immediately even when cache would otherwise hit.
    const guardHeldOut = createPrepareMarkGuard(3, captureCache().cache);
    await expect(guardHeldOut.learn({ paths: ['holdout/a.png', 'b.png', 'c.png'] }, ['1', '2', '3']))
      .rejects.toThrow(/refuses held-out paths/u);
    await guardHeldOut.close();

    // Outside-root and oversized files are skipped without failing the batch.
    let skipStats = null as PrepareMarkLearnStats | null;
    const guardSkip = createPrepareMarkGuard(5, captureCache().cache);
    await guardSkip.learn({
      paths: ['ok-0.png', 'ok-1.png', 'ok-2.png', '../outside.png', 'too-big.png'],
      assetsRoot: assets,
      maxSourceBytes: 1500,
      inline: true,
      onLearnStats: s => { skipStats = s; },
    });
    await guardSkip.close();
    // Only the 3 small inside-assets PNGs fit under 1500 bytes (wait: 256x256 PNG is ~700 bytes, too-big is 2048).
    expect(skipStats?.hashedFiles).toBe(3);

    // Environment error from worker propagates and closes all worker slots.
    let closedOnError = 0;
    setMarkLearnWorkerFactoryForTests(async count =>
      Array.from({ length: count }, () => ({
        decode: async () => ({ kind: 'env-error' as const, code: 'EACCES', message: 'permission denied' }),
        close: async () => { closedOnError++; },
      })),
    );
    const guardErr = createPrepareMarkGuard(3);
    await expect(guardErr.learn({
      paths: ['ok-0.png', 'ok-1.png', 'ok-2.png'],
      assetsRoot: assets,
      workerCount: 2,
    })).rejects.toMatchObject({ code: 'EACCES', message: 'permission denied' });
    await guardErr.close();
    expect(closedOnError).toBe(2);
  });
});
