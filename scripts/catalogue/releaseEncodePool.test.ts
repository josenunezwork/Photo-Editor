import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { SRGB_PROFILE } from '@/lib/image/documentColorSettings';
import { MARKETPLACE_PROFILES, checkMarketplaceImage } from '@/lib/marketplace';
import { frameSubjectOnBackground } from '@/lib/selection/subjectBackgroundFill';
import { decodeSource } from '../graphicsPack/decode';
import { encodeOutput } from '../marketplaceBatch/exportImage';
import { refuseHeldOutPath } from './batchJournal';
import * as editorSession from './editorSession';
import * as framing from './presentationFrameProgram';
import * as encodePool from './releaseEncodePool';
import * as qualifyPool from './releaseQualifyWorkerPool';
import { runCatalogue } from './run';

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
  it('sizes from the cores left after the editor sessions, at least one, at most one per slot', () => {
    expect(encodePool.releaseEncodePoolSize(4, 18)).toBe(4);
    expect(encodePool.releaseEncodePoolSize(4, 6)).toBe(2);
    expect(encodePool.releaseEncodePoolSize(4, 4)).toBe(1);
    expect(encodePool.releaseEncodePoolSize(8, 2)).toBe(1);
    expect(encodePool.releaseEncodePoolSize(2, 18)).toBe(2);
  });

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

  it('returns the in-thread bytes for a 4000x3000 release candidate', async () => {
    const rgba = synthetic(4000, 3000, 'opaque');
    const pool = encodePool.startReleaseEncodePool(1);
    try {
      for (const { format, quality } of [OUTPUT_SETTINGS[0]!, OUTPUT_SETTINGS[4]!]) {
        const inline = encodeOutput(rgba, 4000, 3000, format, quality);
        const pooled = await pool.encodeOutput(rgba, 4000, 3000, format, quality);
        expect(equalBytes(pooled.bytes, inline.bytes), format).toBe(true);
        expect(pooled.encoder).toEqual(inline.encoder);
      }
      expect(pool.stats.pooled).toBe(2);
    } finally { await pool.close(); }
  }, 120_000);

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

  it('a worker that cannot start falls back to the in-thread bytes', async () => {
    const reasons: string[] = [];
    const pool = encodePool.startReleaseEncodePool(2, { workerSource: 'this is not javascript (', onFallback: reason => reasons.push(reason) });
    try {
      const rgba = synthetic(33, 21, 'opaque');
      const pooled = await pool.encodeOutput(rgba, 33, 21, 'jpeg', 88);
      expect(equalBytes(pooled.bytes, encodeOutput(rgba, 33, 21, 'jpeg', 88).bytes)).toBe(true);
      expect(pool.stats.pooled).toBe(0);
      expect(reasons.length).toBeGreaterThan(0);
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

  it('closes every worker (no open threads) and encodes in-thread after close', async () => {
    const pool = encodePool.startReleaseEncodePool(3);
    const rgba = synthetic(16, 16, 'opaque');
    await Promise.all([1, 2, 3].map(() => pool.encodeOutput(rgba, 16, 16, 'png', 95)));
    expect(pool.stats).toMatchObject({ size: 3, open: 3, pooled: 3 });
    await pool.close();
    await pool.close();
    // terminate() resolves after each thread's exit event, so no thread outlives close().
    expect(pool.stats.open).toBe(0);
    const after = await pool.encodeOutput(rgba, 16, 16, 'png', 95);
    expect(equalBytes(after.bytes, encodeOutput(rgba, 16, 16, 'png', 95).bytes)).toBe(true);
    expect(pool.stats).toEqual({ size: 3, open: 0, pooled: 3, fallbacks: 1 });
  }, 60_000);

  it('a crashed or unstartable worker leaves no thread running', async () => {
    const crash = `require('node:worker_threads').parentPort.on('message', () => { throw new Error('crash'); });`;
    for (const workerSource of [crash, 'this is not javascript (']) {
      const pool = encodePool.startReleaseEncodePool(2, { workerSource });
      const rgba = synthetic(8, 8, 'opaque');
      await pool.encodeOutput(rgba, 8, 8, 'png', 95);
      await pool.close();
      expect(pool.stats.open).toBe(0);
    }
  }, 60_000);
});

// --- run.ts reaches the pool -------------------------------------------------------------------------------------

const renderFrame: editorSession.CatalogueEditorSession['renderCandidate'] = async input => {
  const source = await decodeSource(Buffer.from(input.bytes));
  const subject = new Uint8Array(source.width * source.height);
  for (let y = 80; y < 240; y++) subject.fill(255, y * source.width + 80, y * source.width + 200);
  const renderedSizes: editorSession.RenderedSizePayload[] = [];
  for (const size of input.sizes) {
    const { continuation, evidence } = await framing.runPresentationFrame({
      source, sourceSha256: input.cacheKey, subject, ...size,
      margin: input.margin, background: [255, 255, 255], shadow: 'remove', toneSync: 'preserve', mark: input.markBinding,
      render(raster, plan) {
        const evidence = frameSubjectOnBackground({
          ...raster, rgba: raster.data, subjectAlpha: subject, shadow: 'none',
          targetSize: plan, targetFill: 1 - 2 * input.margin,
        });
        return { raster: { width: evidence.width, height: evidence.height, data: evidence.rgba }, evidence };
      },
    });
    const profile = MARKETPLACE_PROFILES.shopify;
    const checked = checkMarketplaceImage({
      output: { width: size.width, height: size.height, data: evidence.rgba }, alpha: evidence.alpha,
      resampledSource: evidence.resampledSource, profiles: [profile],
    });
    renderedSizes.push({
      ...size, continuation, rgba: evidence.rgba, canvasAlpha: evidence.alpha, shadowFootprint: evidence.shadowFootprint,
      marketplaceOutput: {
        profileId: profile.id, path: size.name, format: 'png', presetHash: input.cacheKey,
        metrics: checked.metrics, verdict: checked.verdicts[0]!,
      },
    });
  }
  return {
    width: source.width, height: source.height, sizes: renderedSizes, colorProfile: SRGB_PROFILE,
    segmentationStatus: 'ok', segmentationReason: null, cutoutMethod: 'alpha-input', sourceBorderContact: 0,
    sourceCutoutCoverage: null, sourceCutoutNormBbox: null, sourceEnvelope: null,
    timingsMs: { decodeMs: 0, cutoutMs: 0, gpuRefineMs: 0, toneMs: 0, compositeMs: 0 },
  };
};

function fakeSessions() {
  vi.spyOn(qualifyPool, 'startQualifyWorker').mockImplementation(() => ({ ...qualifyPool.inProcessQualifier, warm: async () => {} }));
  vi.spyOn(editorSession, 'verifyHeadlessEditorAvailable').mockResolvedValue();
  vi.spyOn(editorSession, 'startSupervisedCatalogueEditorSession').mockImplementation(async () => ({
    startupMs: 0,
    analyzeSource: async input => ({ width: 320, height: 320, originalWidth: 320, originalHeight: 320,
      colorProfile: SRGB_PROFILE, segmentationStatus: 'ok', segmentationReason: null,
      cutoutMethod: 'alpha-input', sourceBorderContact: 0, sourceEnvelope: null,
      toneSample: { id: input.fileName, subjectLuminance: 0.3, neutralPoint: [1, 1, 1],
        neutralSource: 'identity', p99ChannelLinear: 0.8, sampledPixels: 100 },
      timingsMs: { decodeMs: 0, cutoutMs: 0 } }),
    renderCandidate: renderFrame,
    close: async () => {},
  }) as editorSession.CatalogueEditorSession);
}

async function released(dir: string): Promise<Map<string, Buffer>> {
  const files = new Map<string, Buffer>();
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !/\.(png|jpe?g)$/.test(entry.name)) continue;
    const path = join(entry.parentPath, entry.name);
    files.set(relative(dir, path), await readFile(path));
  }
  return files;
}

it.each(['png', 'jpeg'] as const)('parallel Prepare encodes every %s candidate through the pool with the serial bytes', async format => {
  await mkdir('.tmp', { recursive: true });
  const root = refuseHeldOutPath(await mkdtemp('.tmp/release-encode-pool-'));
  try {
    const assets = join(root, 'assets');
    await mkdir(assets, { recursive: true });
    const names = Array.from({ length: 4 }, (_, i) => `encode-${i}.png`);
    for (const [index, name] of names.entries()) {
      const data = new Uint8Array(320 * 320 * 4).fill(255);
      for (let y = 80; y < 240; y++) for (let x = 80; x < 200; x++) data.set([40 + index * 10, 70, 90, 255], (y * 320 + x) * 4);
      await writeFile(join(assets, name), encodeRgba8Png({ width: 320, height: 320, data }));
    }
    await writeFile(join(root, 'listings.json'), JSON.stringify({ listings: names.map(path => ({ id: path, title: 'Product', images: [{ path }] })) }));
    await writeFile(join(root, 'spec.json'), JSON.stringify({
      version: 1, background: '#ffffff', sizes: [{ name: 'shop', width: 64, height: 64 }, { name: 'mini', width: 40, height: 48 }],
      format, quality: 90, framing: { rule: 'centre', margin: 0.075 }, mark: null,
      filename: '{sku}-{n}-{slug}.{ext}', blockingQc: [], stages: { separation: 'editor', tone: 'match' },
    }));
    const options = { listings: join(root, 'listings.json'), assets, spec: join(root, 'spec.json'),
      resume: false, dryRun: false, only: [], shard: null };
    vi.spyOn(performance, 'now').mockReturnValue(100);

    fakeSessions();
    const serialStart = vi.spyOn(encodePool, 'startReleaseEncodePool');
    const serial = (await runCatalogue({ ...options, out: join(root, 'serial'), concurrency: 1 }, () => {}))!;
    expect(serialStart).not.toHaveBeenCalled();
    vi.restoreAllMocks();
    vi.spyOn(performance, 'now').mockReturnValue(100);

    // Count pooled encodes per photo through run.ts's own release call site: the real pool, wrapped.
    fakeSessions();
    const start = encodePool.startReleaseEncodePool;
    const pools: encodePool.ReleaseEncodePool[] = [];
    const perPhoto = new Map<string, number>();
    vi.spyOn(encodePool, 'startReleaseEncodePool').mockImplementation((size, poolOptions) => {
      const pool = start(size, poolOptions);
      pools.push(pool);
      return { ...pool, get stats() { return pool.stats; }, encodeOutput: async (...args) => {
        const encoded = await pool.encodeOutput(...args);
        const key = String(args[0].byteLength) + ':' + String(pools.length);
        perPhoto.set(key, (perPhoto.get(key) ?? 0) + 1);
        return encoded;
      } };
    });
    const logs: string[] = [];
    const parallel = (await runCatalogue({ ...options, out: join(root, 'parallel'), concurrency: 2 }, line => logs.push(line)))!;
    expect(pools).toHaveLength(1);
    const outputs = parallel.rows.flatMap(row => row.outputs);
    expect(outputs).toHaveLength(names.length * 2);
    // Every candidate encode went to a worker (one per size per photo), none fell back, and the pool closed.
    expect(pools[0]!.stats).toMatchObject({ size: expect.any(Number), open: 0, pooled: names.length * 2, fallbacks: 0 });
    expect([...perPhoto.values()].reduce((a, b) => a + b, 0)).toBe(names.length * 2);
    expect(logs.filter(line => line.startsWith('Release encode'))).toEqual([]);
    expect(await pools[0]!.encodeOutput(new Uint8Array(4).fill(255), 1, 1, 'png', 95)).toBeTruthy();
    expect(pools[0]!.stats.fallbacks).toBe(1);

    // Same released bytes and the same recorded digests as the serial, in-thread run.
    expect(parallel.rows.map(row => row.outputs.map(output => [output.size, output.sha256, output.encoder])))
      .toEqual(serial.rows.map(row => row.outputs.map(output => [output.size, output.sha256, output.encoder])));
    const serialFiles = await released(join(root, 'serial', 'candidates'));
    const parallelFiles = await released(join(root, 'parallel', 'candidates'));
    expect(serialFiles.size).toBe(names.length * 2);
    expect([...parallelFiles.keys()].sort()).toEqual([...serialFiles.keys()].sort());
    for (const [path, bytes] of serialFiles) expect(parallelFiles.get(path)!.equals(bytes), path).toBe(true);
  } finally { vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }); }
}, 120_000);
