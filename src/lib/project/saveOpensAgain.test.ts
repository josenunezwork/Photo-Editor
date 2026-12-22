import { initializeCanvas } from 'ag-psd';
import { unzipSync } from 'fflate';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer, type Layer } from '@/model/Layer';

/*
 * One rule for every file format: a save either refuses, or writes a file its own reader opens. The real limits are
 * hundreds of megabytes, so the writer and the reader share one scaled-down set here.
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
    assertArchiveCompressedSize: (size: number, label: string, limits?: Partial<typeof LIMITS>) =>
      original.assertArchiveCompressedSize(size, label, { ...LIMITS, ...limits }),
    assertPlannedArchiveReadable: (...[entries, label, limits, options]: Parameters<typeof original.assertPlannedArchiveReadable>) =>
      original.assertPlannedArchiveReadable(entries, label, { ...LIMITS, ...limits }, options),
    assertArchiveReadable: (...[archive, label, limits, options]: Parameters<typeof original.assertArchiveReadable>) =>
      original.assertArchiveReadable(archive, label, { ...LIMITS, ...limits }, options),
    limitedUnzipSync: (...[archive, label, limits, options]: Parameters<typeof original.limitedUnzipSync>) =>
      original.limitedUnzipSync(archive, label, { ...LIMITS, ...limits }, options),
  };
});

const { createGimpshopArchive, parseGimpshopProject } = await import('./gimpshop');
const { createFlattenedOpenRasterArchive, createOpenRasterArchive, parseOpenRasterArchive } = await import('./openRaster');
const { createPhotoshopDocument, MAX_PHOTOSHOP_DECODED_BYTES, parsePhotoshopBuffer } = await import('./photoshop');
const { DocumentFileRefusal } = await import('./documentFileRefusal');

beforeAll(() => {
  initializeCanvas(
    () => { throw new Error('Unexpected canvas request in raw-image-data PSD test.'); },
    (width, height) => ({ colorSpace: 'srgb', data: new Uint8ClampedArray(width * height * 4), height, width }) as ImageData,
  );
});
// The save time is part of the compressed manifest, so a real clock moves the file size by a byte.
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: 1_700_000_000_000 }); });
afterEach(() => {
  vi.useRealTimers();
  Object.assign(LIMITS, REAL);
});

const SIDE = 16;

function noise(layer: { readonly id: string }) {
  let seed = [...layer.id].reduce((sum, char) => sum * 31 + char.charCodeAt(0), 7) % 2_147_483_646 + 1;
  const data = new Uint8Array(SIDE * SIDE * 4);
  for (let index = 0; index < data.length; index += 1) {
    seed = (seed * 48_271) % 2_147_483_647;
    data[index] = seed & 0xff;
  }
  return { width: SIDE, height: SIDE, data };
}

function documentWith(layerCount: number, masked = false) {
  const layers = Array.from({ length: layerCount }, (_, index) => createRasterLayer({
    id: `layer-${index.toString()}`, name: `Layer ${index.toString()}`, width: SIDE, height: SIDE, hasMask: masked,
  }));
  return createDocument({ name: 'Shelf', width: SIDE, height: SIDE, layers });
}

function nestedDocument(depth: number) {
  const layers: Layer[] = [];
  for (let index = 0; index < depth; index += 1) {
    layers.push(createGroupLayer({ id: `group-${index.toString()}`, name: 'Group', width: SIDE, height: SIDE, parentId: index === 0 ? null : `group-${(index - 1).toString()}` }));
  }
  layers.push(createRasterLayer({ id: 'inner', name: 'Inner', width: SIDE, height: SIDE, parentId: `group-${(depth - 1).toString()}` }));
  return createDocument({ name: 'Nested', width: SIDE, height: SIDE, layers });
}

type Doc = ReturnType<typeof documentWith>;
const merged = () => noise({ id: 'merged' });
const saveProject = (document: Doc) => createGimpshopArchive({
  document, viewport: { zoom: 1, panX: 0, panY: 0 }, readLayerPixels: noise, readMaskPixels: noise,
});
const openProject = (bytes: Uint8Array) => parseGimpshopProject(new File([bytes as Uint8Array<ArrayBuffer>], 'shelf.gimpshop'));
const FORMATS = [
  { name: '.gimpshop', save: saveProject, open: async (bytes: Uint8Array) => (await openProject(bytes)).document.layers.length },
  {
    name: 'OpenRaster',
    save: async (document: Doc) => (await createOpenRasterArchive({ document, readLayerPixels: noise, readMergedPixels: merged })).archive,
    open: async (bytes: Uint8Array) => parseOpenRasterArchive(bytes).document.layers.length,
  },
  {
    name: 'flattened OpenRaster',
    save: async (document: Doc) => (await createFlattenedOpenRasterArchive({ document, readMergedPixels: merged })).archive,
    open: async (bytes: Uint8Array) => parseOpenRasterArchive(bytes).document.layers.length,
  },
];

async function refusalOf(run: () => Promise<unknown>): Promise<Error | null> {
  try {
    await run();
    return null;
  } catch (error) {
    expect(error).toBeInstanceOf(DocumentFileRefusal);
    return error as Error;
  }
}

describe.each(FORMATS)('$name: what is saved opens again', ({ save, open }) => {
  it('refuses at every limit exactly where the reader starts refusing', async () => {
    const document = documentWith(4, true);
    const bytes = await save(document);
    const sizes = Object.values(unzipSync(bytes)).map((entry) => entry.byteLength);
    const exact = {
      maxCompressedBytes: bytes.byteLength,
      maxEntries: sizes.length,
      maxEntryExpandedBytes: Math.max(...sizes),
      maxTotalExpandedBytes: sizes.reduce((sum, size) => sum + size, 0),
    };
    for (const key of Object.keys(exact) as (keyof typeof exact)[]) {
      Object.assign(LIMITS, REAL, { [key]: exact[key] });
      await expect(open(await save(document)), key).resolves.toBeGreaterThan(0);

      LIMITS[key] = exact[key] - 1;
      await expect(open(bytes), key).rejects.toThrow();
      const refused = await refusalOf(() => save(document));
      expect(refused?.message, key).toMatch(/^This (document|picture) is too large to (save as a project|export as an OpenRaster) file that opens again\. .*above the .*(limit|limit of [\d,]+)\. (Nothing was saved|No download was requested)\. /);
    }
  });

  it('either refuses or reopens for any number of layers', async () => {
    Object.assign(LIMITS, { maxCompressedBytes: 9_000, maxEntries: 9, maxTotalExpandedBytes: 9_000 });
    const outcomes = new Set<string>();
    for (let count = 1; count <= 12; count += 1) {
      const document = documentWith(count, count % 2 === 0);
      let bytes: Uint8Array | null = null;
      const refused = await refusalOf(async () => { bytes = await save(document); });
      if (!refused) await expect(open(bytes!)).resolves.toBeGreaterThan(0);
      outcomes.add(refused ? 'refused' : 'opened');
    }
    expect(outcomes).toContain('opened');
  });
});

describe('the way out a size refusal names', () => {
  it('names Image Size when merging could not help: one layer, or an already flattened file', async () => {
    LIMITS.maxCompressedBytes = 500;
    const [project, layered, flattened] = await Promise.all(FORMATS.map(({ save }) => refusalOf(() => save(documentWith(1)))));
    expect(project?.message).toMatch(/Make the document smaller with Image Size, or merge or delete some layers, then save again\.$/);
    expect(layered?.message).toMatch(/Make the document smaller with Image Size, or merge or delete some layers, then try again\.$/);
    expect(flattened?.message).toMatch(/Make the document smaller with Image Size, then try again\.$/);
    expect(flattened?.message).not.toMatch(/layer/);
  });
});

describe('.gimpshop details the reader refuses', () => {
  it('refuses to save a document whose description would not open, and names the way out', async () => {
    const document = documentWith(1);
    const twice = { ...document, layers: [document.layers[0]!, document.layers[0]!] };
    expect((await refusalOf(() => saveProject(twice)))?.message).toBe(
      'This document has details a project file could not be opened with again, so nothing was saved. Your edits are still open. Export an image to keep the picture.',
    );
  });
});

describe('group nesting', () => {
  const psd = (document: Doc) => createPhotoshopDocument({ document, readLayerPixels: noise, readMaskPixels: noise, readMergedPixels: merged }).data;

  it.each([
    { name: 'OpenRaster', save: FORMATS[1]!.save, open: FORMATS[1]!.open },
    { name: 'PSD', save: async (document: Doc) => psd(document), open: async (bytes: Uint8Array) => parsePhotoshopBuffer(bytes).document.layers.length },
  ])('$name opens at 64 levels and is refused at 65', async ({ save, open }) => {
    await expect(open(await save(nestedDocument(64)))).resolves.toBe(65);
    expect((await refusalOf(() => save(nestedDocument(65))))?.message).toMatch(/groups inside groups more than 64 deep.*No download was requested/);
  });
});

describe('PSD memory limits', () => {
  it('admits no export whose pixels would pass the import limit', () => {
    const reached = new Error('admitted');
    let seed = 11;
    const next = (max: number) => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed % max;
    };
    const verdicts = { admitted: 0, refused: 0 };
    for (let round = 0; round < 500; round += 1) {
      const side = () => 1 + next(9_000);
      const layers = Array.from({ length: 1 + next(5) }, (_, index) => createRasterLayer({
        id: `layer-${index.toString()}`, name: 'Layer', width: side(), height: side(), hasMask: next(2) === 0,
      }));
      const document = createDocument({ name: 'Sizes only', width: side(), height: side(), layers });
      let admitted = false;
      try {
        // The size check runs before the first readback, so no pixels are ever allocated.
        createPhotoshopDocument({ document, readLayerPixels: () => { throw reached; }, readMaskPixels: noise, readMergedPixels: merged });
      } catch (error) {
        admitted = error === reached;
      }
      verdicts[admitted ? 'admitted' : 'refused'] += 1;
      if (!admitted) continue;
      const decoded = document.width * document.height * 4
        + layers.reduce((sum, layer) => sum + layer.sourceSize.w * layer.sourceSize.h * 4 * (layer.hasMask ? 2 : 1), 0);
      expect(decoded).toBeLessThanOrEqual(MAX_PHOTOSHOP_DECODED_BYTES);
    }
    expect(verdicts.admitted).toBeGreaterThan(20);
    expect(verdicts.refused).toBeGreaterThan(20);
  });
});
