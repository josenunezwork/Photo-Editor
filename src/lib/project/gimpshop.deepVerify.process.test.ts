import { createHash } from 'node:crypto';

import { unzipSync } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';

/*
 * Review round 2: the V8 deep-asset budget must be checked against the archive the save really writes. The
 * writer and the reader share one mutable set of scaled-down limits here, so a save that the writer admits and
 * the reader refuses shows up at test sizes. Every save in this file is reopened through the real reader.
 */
const REAL = vi.hoisted(() => ({
  maxCompressedBytes: 512 * 1024 * 1024,
  maxEntries: 4_096,
  maxEntryExpandedBytes: 512 * 1024 * 1024,
  maxTotalExpandedBytes: 1024 * 1024 * 1024,
}));
const LIMITS = vi.hoisted(() => ({ ...REAL }));

vi.mock('@/lib/platform/archiveLimits', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/platform/archiveLimits')>();
  return {
    ...original,
    DEFAULT_ARCHIVE_LIMITS: LIMITS,
    assertArchiveCompressedSize: (byteLength: number, label: string, limits?: Partial<typeof LIMITS>) =>
      original.assertArchiveCompressedSize(byteLength, label, { ...LIMITS, ...limits }),
    limitedUnzipSync: (...args: Parameters<typeof original.limitedUnzipSync>) => {
      const [archive, label, limits, options] = args;
      return original.limitedUnzipSync(archive, label, { ...LIMITS, ...limits }, options);
    },
  };
});

const { createGimpshopArchive, parseGimpshopProject } = await import('./gimpshop');

afterEach(() => {
  Object.assign(LIMITS, REAL);
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

/** Reader-side helper: a save must reopen through the real archive reader under the same limits. */
async function reopen(bytes: Uint8Array) {
  return parseGimpshopProject(new File([bytes as Uint8Array<ArrayBuffer>], 'deep.gimpshop'));
}

function noisyHalfPixels(w: number, h: number, seed = 0x12345678): Uint16Array {
  const data = new Uint16Array(w * h * 4);
  let x = seed;
  for (let i = 0; i < data.length; i += 1) {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    data[i] = x & 0xffff;
  }
  return data;
}

const rgba8 = (layer: Layer) => ({ width: layer.size.w, height: layer.size.h, data: new Uint8Array(layer.size.w * layer.size.h * 4) });
const zeroDeep = (layer: Layer) => ({ format: 'rgba16f-half' as const, width: layer.size.w, height: layer.size.h, data: new Uint16Array(layer.size.w * layer.size.h * 4) });
const viewport = { zoom: 1, panX: 0, panY: 0 };

describe('V8 deep assets are budgeted on the archive the save writes (review round 2)', () => {
  it('an incompressible deep layer at the compressed-file limit is kept or skipped, and the save reopens (agy-neon F1)', async () => {
    Object.assign(LIMITS, { maxCompressedBytes: 24 * 1024 * 1024 + 5_500, maxEntryExpandedBytes: 48 * 1024 * 1024, maxTotalExpandedBytes: 48 * 1024 * 1024 });
    const w = 2048;
    const h = 1536;
    const layer = createRasterLayer({ id: 'photo', name: 'Photo', width: w, height: h });
    const doc = createDocument({ id: 'doc-1', name: 'Photo', width: w, height: h, layers: [layer], activeLayerId: layer.id });
    const deep = noisyHalfPixels(w, h);
    const skipped: string[] = [];
    const archive = await createGimpshopArchive({
      document: doc,
      viewport,
      readLayerPixels: () => ({ width: w, height: h, data: new Uint8Array(w * h * 4) }),
      readLayerDeepPixels: () => ({ format: 'rgba16f-half', width: w, height: h, data: deep }),
      readMaskPixels: () => null,
      encodePixels: async () => new Uint8Array(500),
      onDeepRasterSkipped: (ids) => { skipped.push(...ids); },
    });
    const parsed = await reopen(archive);
    expect(parsed.manifest.layers[0]?.rasterAsset).toBe('layers/photo.png');
    // Stored, the 24 MiB + 16 B asset plus a 500 B PNG and the manifest fit a 24 MiB + 5.5 KB file exactly.
    expect(parsed.manifest.layers[0]?.deepRasterAsset).toBe('layers/photo.deep.bin');
    expect(skipped).toEqual([]);
  }, 30_000);

  it('every incompressible deep layer around the compressed-file boundary either reopens with its deep asset or is reported skipped (opus F1)', async () => {
    const height = 64;
    const limit = 2 * 1024 * 1024;
    Object.assign(LIMITS, { maxCompressedBytes: limit });
    let kept = 0;
    let dropped = 0;
    // A deep row of width w costs w * 8 B; sweep widths whose deep entry lands within a few KB of the limit.
    const centre = Math.floor(limit / (height * 8));
    for (let width = centre - 16; width <= centre + 2; width += 2) {
      const layer = createRasterLayer({ id: 'noise', name: 'Noise', width, height });
      const doc = createDocument({ id: 'doc', name: 'Doc', width, height, layers: [layer], activeLayerId: layer.id });
      const skipped: string[] = [];
      const archive = await createGimpshopArchive({
        document: doc,
        viewport,
        readLayerPixels: rgba8,
        readLayerDeepPixels: (l) => ({ format: 'rgba16f-half', width: l.size.w, height: l.size.h, data: noisyHalfPixels(l.size.w, l.size.h, width) }),
        readMaskPixels: () => null,
        encodePixels: async () => new Uint8Array(64),
        onDeepRasterSkipped: (ids) => { skipped.push(...ids); },
      });
      expect(archive.byteLength).toBeLessThanOrEqual(limit);
      const parsed = await reopen(archive);
      if (parsed.manifest.layers[0]?.deepRasterAsset) {
        kept += 1;
        expect(skipped).toEqual([]);
      } else {
        dropped += 1;
        expect(skipped).toEqual(['noise']);
        expect(parsed.manifest.version).toBe(2);
      }
    }
    expect(kept).toBeGreaterThan(0);
    expect(dropped).toBeGreaterThan(0);
  }, 30_000);

  it('a manifest that crosses the pretty/compact cliff when deep fields are dropped still reopens (agy-neon F2a)', async () => {
    Object.assign(LIMITS, { maxEntryExpandedBytes: 16 * 1024 * 1024, maxTotalExpandedBytes: 16 * 1024 * 1024 + 512 * 1024 });
    const small = createRasterLayer({ id: 'small', name: 'Small', width: 384, height: 384 });
    const huge = createRasterLayer({ id: 'huge', name: 'Huge', width: 1536, height: 1536 });
    const annotations = Array.from({ length: 90_000 }, (_, i) => ({
      id: 'n' + i.toString(), x: i % 64, y: 7, text: 'a'.repeat(40), createdAt: 1_725_000_000_000 + i,
    }));
    const baseDoc = createDocument({ id: 'doc', name: 'Doc', width: 1536, height: 1536, layers: [small, huge], activeLayerId: small.id });
    const smallOnly = await createGimpshopArchive({
      document: { ...baseDoc, annotations },
      viewport,
      readLayerPixels: rgba8,
      readLayerDeepPixels: (l) => (l.id === 'small' ? zeroDeep(l) : null),
      readMaskPixels: () => null,
      encodePixels: async () => new Uint8Array(64),
    });
    await reopen(smallOnly);
    const gap = 16 * 1024 * 1024 - unzipSync(smallOnly)['manifest.json']!.byteLength;
    annotations[0]!.text += 'b'.repeat(gap - 40);

    const skipped: string[] = [];
    const archive = await createGimpshopArchive({
      document: { ...baseDoc, annotations },
      viewport,
      readLayerPixels: rgba8,
      readLayerDeepPixels: zeroDeep,
      readMaskPixels: () => null,
      encodePixels: async () => new Uint8Array(64),
      onDeepRasterSkipped: (ids) => { skipped.push(...ids); },
    });
    const parsed = await reopen(archive);
    expect(parsed.manifest.layers).toHaveLength(2);
    expect(skipped).toContain('huge');
  }, 60_000);

  it('offering deep candidates to a document whose 8-bit manifest just fits saves 8-bit instead of throwing (agy-neon F2b)', async () => {
    const huge = createRasterLayer({ id: 'huge', name: 'Huge', width: 1536, height: 1536 });
    const baseDoc = createDocument({ id: 'doc', name: 'Doc', width: 1536, height: 1536, layers: [huge], activeLayerId: huge.id });
    const pad = (n: number) => ({ ...baseDoc, annotations: [{ id: 'pad', x: 0, y: 0, text: 'x'.repeat(n), createdAt: 1 }] });
    const probe = await createGimpshopArchive({ document: pad(16 * 1024 * 1024 - 1_500), viewport, readLayerPixels: rgba8, readMaskPixels: () => null, encodePixels: async () => new Uint8Array(64) });
    const remaining = 16 * 1024 * 1024 - unzipSync(probe)['manifest.json']!.byteLength;
    const doc = pad(16 * 1024 * 1024 - 1_500 + remaining - 20);

    const plain = await createGimpshopArchive({ document: doc, viewport, readLayerPixels: rgba8, readMaskPixels: () => null, encodePixels: async () => new Uint8Array(64) });
    await reopen(plain);

    const skipped: string[] = [];
    const archive = await createGimpshopArchive({
      document: doc,
      viewport,
      readLayerPixels: rgba8,
      readLayerDeepPixels: zeroDeep,
      readMaskPixels: () => null,
      encodePixels: async () => new Uint8Array(64),
      onDeepRasterSkipped: (ids) => { skipped.push(...ids); },
    });
    const parsed = await reopen(archive);
    expect(parsed.manifest.layers[0]?.deepRasterAsset).toBeUndefined();
    expect(skipped).toEqual(['huge']);
  }, 60_000);

  it('deep entries are stored, so their size in the file is exact', async () => {
    const layer = createRasterLayer({ id: 'a', name: 'A', width: 64, height: 64 });
    const doc = createDocument({ id: 'doc', name: 'Doc', width: 64, height: 64, layers: [layer], activeLayerId: layer.id });
    const archive = await createGimpshopArchive({ document: doc, viewport, readLayerPixels: rgba8, readLayerDeepPixels: zeroDeep, readMaskPixels: () => null });
    const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
    const name = new TextEncoder().encode('layers/a.deep.bin');
    let found = false;
    for (let at = 0; at + 30 < archive.byteLength; at += 1) {
      if (view.getUint32(at, true) !== 0x04034b50) continue;
      const nameLength = view.getUint16(at + 26, true);
      const entryName = archive.subarray(at + 30, at + 30 + nameLength);
      if (entryName.length === name.length && entryName.every((b, i) => b === name[i])) {
        expect(view.getUint16(at + 8, true)).toBe(0); // STORE
        expect(view.getUint32(at + 18, true)).toBe(16 + 64 * 64 * 8);
        found = true;
        break;
      }
    }
    expect(found).toBe(true);
    await reopen(archive);
  });

  it('with the setting off, the save is byte-identical to the 8-bit writer on main', async () => {
    // Zip entries carry the local wall clock, so the digest holds only in the time zone it was recorded in.
    vi.stubEnv('TZ', 'America/Los_Angeles');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-17T00:00:00.000Z'));
    expect(new Date().getHours()).toBe(16);
    const a = createRasterLayer({ id: 'a', name: 'A', width: 16, height: 8 });
    const b = createRasterLayer({ id: 'b', name: 'B', width: 16, height: 8 });
    const doc = createDocument({ id: 'doc', name: 'Doc', width: 16, height: 8, layers: [a, b], activeLayerId: a.id });
    const encodePixels = async (pixels: { width: number; height: number }) => new Uint8Array([pixels.width, pixels.height, 7]);
    const omitted = await createGimpshopArchive({ document: doc, viewport, readLayerPixels: rgba8, readMaskPixels: () => null, encodePixels });
    const declined = await createGimpshopArchive({ document: doc, viewport, readLayerPixels: rgba8, readLayerDeepPixels: () => null, readMaskPixels: () => null, encodePixels });
    expect(declined).toEqual(omitted);
    // Digest of the same save made by origin/main's createGimpshopArchive (2510ef8b59) under the same clock and time zone.
    expect(createHash('sha256').update(omitted).digest('hex')).toBe(MAIN_DIGEST);
    await reopen(omitted);
  });
});

const MAIN_DIGEST = '609a0a3878c7c723019770d5b9e41825ea61d04913f9fff406df57862b14a967';
