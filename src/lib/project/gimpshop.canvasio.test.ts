import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';

import type { ReadbackPixels } from '@/engine/Compositor';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { createDocument, type Document } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';
import { MAX_SAVED_SELECTIONS_PER_DOCUMENT, type SavedSelection } from '@/model/SavedSelection';

import { createGimpshopArchive, parseGimpshopProject } from './gimpshop';
import { buildPreparedProjectArchive, openProjectArchive } from './projectArchive';

function archiveFile(bytes: Uint8Array, name = 'project.gimpshop'): File {
  return {
    name,
    type: 'application/x-gimpshop',
    size: bytes.byteLength,
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  } as File;
}

function solidPixels(width: number, height: number, rgba: readonly [number, number, number, number]): ReadbackPixels {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = rgba[0];
    data[i + 1] = rgba[1];
    data[i + 2] = rgba[2];
    data[i + 3] = rgba[3];
  }
  return { width, height, data };
}

describe('.gimpshop and .gimpshoproj round-trip edge cases', () => {
  it.fails('.gimpshoproj archive written for handle filenames with leading-space dots or NUL can be reopened by openProjectArchive', async () => {
    // Defect: src/lib/project/projectArchive.ts:624-627 strips leading dots before trimming and does
    // not strip NUL, so `"  .."` becomes `".."` and `"photo\0.png"` retains `\0`. Writing succeeds,
    // then openProjectArchive -> safeArchiveEntryPath (projectArchive.ts:757-767) refuses the file.
    for (const oddFileName of ['  ..', ' . ', 'photo\u0000.png']) {
      const built = await buildPreparedProjectArchive(
        { name: 'Portable Test', createdAt: 1_700_000_000_000, updatedAt: 1_700_000_000_000 },
        (async function* () {
          yield {
            document: {
              id: 'doc-1',
              title: 'Odd file',
              width: 2,
              height: 2,
              layerCount: 1,
              addedAt: 1_700_000_000_000,
              sourceKind: 'handle' as const,
            },
            bytes: new Uint8Array([1, 2, 3, 4]),
            fileName: oddFileName,
          };
        })(),
      );
      const opened = await openProjectArchive(built.archive);
      expect(opened.manifest.documents).toHaveLength(1);
    }
  });

  it.fails('parseGimpshopProject rejects a raster layer whose manifest omits rasterAsset (null)', async () => {
    // Defect: src/lib/project/gimpshop.ts:1158-1166 checks `layer.hasMask && !layer.maskAsset`
    // but never checks `layer.type === 'raster' && !layer.rasterAsset`, letting a damaged raster
    // layer pass manifest validation with no pixel asset.
    const layer = createRasterLayer({ id: 'layer-1', name: 'Photo', width: 4, height: 4 });
    const doc = createDocument({ id: 'doc-1', name: 'Damaged', width: 4, height: 4, layers: [layer] });
    const archive = await createGimpshopArchive({
      document: doc,
      viewport: { zoom: 1, panX: 0, panY: 0 },
      readLayerPixels: () => solidPixels(4, 4, [10, 20, 30, 255]),
      readMaskPixels: () => null,
    });
    const parsed = await parseGimpshopProject(archiveFile(archive));
    const damagedManifest = {
      ...parsed.manifest,
      layers: parsed.manifest.layers.map((entry) => ({ ...entry, rasterAsset: null })),
    };
    const damagedZip = zipSync({ 'manifest.json': strToU8(JSON.stringify(damagedManifest)) });
    await expect(parseGimpshopProject(archiveFile(damagedZip))).rejects.toThrow();
  });

  it('round-trips a zero-layer empty document and re-saves identically', async () => {
    const emptyDoc = createDocument({
      id: 'doc-empty',
      name: 'Empty Canvas',
      width: 1,
      height: 1,
      dpi: 72,
      layers: [],
      activeLayerId: null,
    });
    const firstArchive = await createGimpshopArchive({
      document: emptyDoc,
      viewport: { zoom: 1, panX: 0, panY: 0 },
      readLayerPixels: () => null,
      readMaskPixels: () => null,
    });
    const first = await parseGimpshopProject(archiveFile(firstArchive));
    expect(first.document.layers).toEqual([]);
    expect(first.document.activeLayerId).toBeNull();
    expect(first.document.width).toBe(1);
    expect(first.document.height).toBe(1);

    const secondArchive = await createGimpshopArchive({
      document: first.document,
      viewport: first.viewport,
      readLayerPixels: () => null,
      readMaskPixels: () => null,
    });
    const second = await parseGimpshopProject(archiveFile(secondArchive));
    expect({ ...second.manifest, savedAt: '' }).toEqual({ ...first.manifest, savedAt: '' });
  });

  it('preserves straight-alpha RGB at alpha 0, 1, and 8 through the real default PNG writer', async () => {
    const layer = createRasterLayer({ id: 'l-alpha', name: 'Low Alpha', width: 3, height: 1 });
    const doc = createDocument({ id: 'doc-alpha', name: 'Alpha Test', width: 3, height: 1, layers: [layer] });
    const raw = new Uint8Array([
      200, 100, 37, 0,
      200, 100, 37, 1,
      123, 234, 45, 8,
    ]);
    const archive = await createGimpshopArchive({
      document: doc,
      viewport: { zoom: 1, panX: 0, panY: 0 },
      readLayerPixels: () => ({ width: 3, height: 1, data: raw }),
      readMaskPixels: () => null,
    });
    const parsed = await parseGimpshopProject(archiveFile(archive));
    const decoded = await decodePngPixels(parsed.files[parsed.manifest.layers[0]!.rasterAsset!]!);
    expect(decoded.width).toBe(3);
    expect(decoded.height).toBe(1);
    expect(Array.from(decoded.data)).toEqual(Array.from(raw));
  });

  it('preserves zero-opacity layers, negative offsets, odd Unicode names, and caps saved selections cleanly', async () => {
    const group = createGroupLayer({
      id: 'g-1',
      name: '  Café / <Group> "1" 🎨  ',
      width: 10,
      height: 10,
      opacity: 0,
      visible: false,
    });
    const layer = createRasterLayer({
      id: 'l-1',
      name: 'Layer <A> & "B"',
      width: 1,
      height: 1,
      offset: { x: -250, y: -120 },
      opacity: 0,
      parentId: 'g-1',
    });
    const doc: Document = createDocument({
      id: 'doc-odd',
      name: 'Café / 100% <test> "quoted" 🎨',
      width: 10,
      height: 10,
      layers: [group, layer],
      activeLayerId: layer.id,
    });
    const extraSelections: SavedSelection[] = Array.from(
      { length: MAX_SAVED_SELECTIONS_PER_DOCUMENT + 2 },
      (_, index) => ({
        id: `sel-${index.toString()}`,
        name: `Selection #${index.toString()} <&>`,
        width: 10,
        height: 10,
        feather: 0,
        bounds: { x: 0, y: 0, w: 2, h: 2 },
        encoding: 'raw8' as const,
        data: new Uint8Array([255, 128, 64, 0]),
      }),
    );

    const archive = await createGimpshopArchive({
      document: doc,
      viewport: { zoom: 0.5, panX: -50, panY: 25 },
      readLayerPixels: () => solidPixels(1, 1, [255, 0, 128, 255]),
      readMaskPixels: () => null,
      savedSelections: extraSelections,
    });
    const parsed = await parseGimpshopProject(archiveFile(archive));
    expect(parsed.document.name).toBe('Café / 100% <test> "quoted" 🎨');
    expect(parsed.document.layers[0]!.opacity).toBe(0);
    expect(parsed.document.layers[0]!.visible).toBe(false);
    expect(parsed.document.layers[1]!.offset).toEqual({ x: -250, y: -120 });
    expect(parsed.document.layers[1]!.opacity).toBe(0);
    expect(parsed.savedSelections).toHaveLength(MAX_SAVED_SELECTIONS_PER_DOCUMENT);
    expect(parsed.savedSelections[0]!.name).toBe('Selection #0 <&>');
  });

  it('rejects a corrupt manifest.json with product prose instead of a raw JSON SyntaxError', async () => {
    const brokenZip = zipSync({ 'manifest.json': strToU8('{ not valid json') });
    await expect(parseGimpshopProject(archiveFile(brokenZip))).rejects.toThrow('damaged manifest.json');
  });
});
