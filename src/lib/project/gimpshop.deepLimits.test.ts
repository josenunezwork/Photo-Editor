import { describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';

/*
 * The real reader limits are 512 MiB per entry and 1 GiB in total, which a 67 MP deep layer (or six 24 MP
 * ones) exceeds. Allocating that in a unit test is not practical, so both the writer and the reader see the
 * same scaled-down limits here: the shape of the bug (writer saves, reader refuses) is unchanged.
 */
const SMALL = vi.hoisted(() => ({
  maxCompressedBytes: 512 * 1024 * 1024,
  maxEntries: 4_096,
  maxEntryExpandedBytes: 64 * 1024,
  maxTotalExpandedBytes: 160 * 1024,
}));

vi.mock('@/lib/platform/archiveLimits', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/platform/archiveLimits')>();
  return {
    ...original,
    DEFAULT_ARCHIVE_LIMITS: Object.freeze({ ...SMALL }),
    limitedUnzipSync: (...args: Parameters<typeof original.limitedUnzipSync>) => {
      const [archive, label, limits, options] = args;
      return original.limitedUnzipSync(archive, label, { ...SMALL, ...limits }, options);
    },
  };
});

const { createGimpshopArchive, parseGimpshopProject } = await import('./gimpshop');
const { createDeepRasterCollector } = await import('./deepRasterArchive');

function docWith(layers: Array<{ id: string; w: number; h: number }>) {
  const raster = layers.map(({ id, w, h }) => createRasterLayer({ id, name: id, width: w, height: h }));
  const width = Math.max(...layers.map(l => l.w));
  const height = Math.max(...layers.map(l => l.h));
  return createDocument({ id: 'doc', name: 'Doc', width, height, layers: raster, activeLayerId: raster[0]!.id });
}

async function save(layers: Array<{ id: string; w: number; h: number }>, skipped?: string[]) {
  return createGimpshopArchive({
    document: docWith(layers),
    viewport: { zoom: 1, panX: 0, panY: 0 },
    readLayerPixels: (layer) => ({ width: layer.size.w, height: layer.size.h, data: new Uint8Array(layer.size.w * layer.size.h * 4).fill(90) }),
    readLayerDeepPixels: (layer) => ({ format: 'rgba16f-half', width: layer.size.w, height: layer.size.h, data: new Uint16Array(layer.size.w * layer.size.h * 4).fill(0x3c00) }),
    readMaskPixels: () => null,
    ...(skipped ? { onDeepRasterSkipped: (ids: readonly string[]) => { skipped.push(...ids); } } : {}),
  });
}

const open = (bytes: Uint8Array) => parseGimpshopProject(new File([bytes as Uint8Array<ArrayBuffer>], 'big.gimpshop'));

describe('V8 deep raster assets stay inside the reader archive limits (review F1)', () => {
  it('a deep layer over the per-entry limit saves as a project that still opens (8-bit fallback)', async () => {
    // 96 x 96 x 8 B = 72 KiB > 64 KiB per-entry limit.
    const skipped: string[] = [];
    const parsed = await open(await save([{ id: 'big', w: 96, h: 96 }], skipped));
    expect(parsed.manifest.layers[0]?.rasterAsset).toBe('layers/big.png');
    expect(parsed.manifest.layers[0]?.deepRasterAsset).toBeUndefined();
    expect(parsed.manifest.version).toBe(2);
    expect(skipped).toEqual(['big']);
  });

  it('deep layers that together exceed the total limit keep as many as fit and the project still opens', async () => {
    // Each 72 x 72 x 8 B = 40.5 KiB fits the per-entry limit; five (202.5 KiB) exceed the 160 KiB total.
    const layers = ['a', 'b', 'c', 'd', 'e'].map(id => ({ id, w: 72, h: 72 }));
    const skipped: string[] = [];
    const parsed = await open(await save(layers, skipped));
    const kept = parsed.manifest.layers.filter(layer => layer.deepRasterAsset !== undefined).map(layer => layer.id);
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.length).toBeLessThan(5);
    expect([...kept, ...skipped].sort()).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(parsed.manifest.version).toBe(8);
    for (const layer of parsed.manifest.layers) expect(layer.rasterAsset).toBe(`layers/${layer.id}.png`);
  });

  it('never reads a layer over the entry limit, and saves in 8 bits a layer there is no memory for', async () => {
    const reads: string[] = [];
    const skipped: string[][] = [];
    const archive = await createGimpshopArchive({
      document: docWith([{ id: 'huge', w: 96, h: 96 }, { id: 'starved', w: 32, h: 32 }, { id: 'kept', w: 32, h: 32 }]),
      viewport: { zoom: 1, panX: 0, panY: 0 },
      readLayerPixels: (layer) => ({ width: layer.size.w, height: layer.size.h, data: new Uint8Array(layer.size.w * layer.size.h * 4).fill(90) }),
      readLayerDeepPixels: (layer) => {
        reads.push(layer.id);
        if (layer.id === 'starved') throw new RangeError('Array buffer allocation failed');
        return { format: 'rgba16f-half', width: 32, height: 32, data: new Uint16Array(32 * 32 * 4) };
      },
      readMaskPixels: () => null,
      onDeepRasterSkipped: (ids) => { skipped.push([...ids]); },
    });
    expect(reads).toEqual(['starved', 'kept']);
    expect(skipped).toEqual([['huge', 'starved']]);
    expect((await open(archive)).manifest.layers.map((layer) => layer.deepRasterAsset)).toEqual([undefined, undefined, 'layers/kept.deep.bin']);
  });

  it('holds no more than one file of 16-bit values while it reads a photo with many layers', () => {
    const limits = { ...SMALL, maxCompressedBytes: 100_000 };
    const layers = [40, 72, 32, 72, 40, 40, 32, 72].map((size, index) => createRasterLayer({ id: `l${index}`, name: 'L', width: size, height: size }));
    const collect = () => {
      const skipped: string[] = [];
      const collector = createDeepRasterCollector(({ size }) => ({ format: 'rgba16f-half', width: size.w, height: size.h, data: new Uint16Array(size.w * size.h * 4) }),
        limits, (ids) => { skipped.push(...ids); });
      layers.forEach((layer, index) => {
        collector.add(layer, index);
        expect(collector.candidates.reduce((sum, { pixels }) => sum + pixels.data.byteLength, 0)).toBeLessThanOrEqual(limits.maxCompressedBytes);
      });
      collector.report();
      return { skipped, kept: collector.candidates.map(({ layerId }) => layerId) };
    };
    const first = collect();
    // The largest give way, the same ones each time, and every layer is accounted for once.
    expect(first).toEqual({ skipped: ['l1', 'l3'], kept: ['l0', 'l2', 'l4', 'l5', 'l6', 'l7'] });
    expect(collect()).toEqual(first);
  });

  it('a deep layer inside the limits is kept', async () => {
    const parsed = await open(await save([{ id: 'small', w: 32, h: 32 }]));
    expect(parsed.manifest.layers[0]?.deepRasterAsset).toBe('layers/small.deep.bin');
    expect(parsed.manifest.version).toBe(8);
  });
});
