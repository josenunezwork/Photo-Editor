import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it, vi } from 'vitest';

import type { ReadbackPixels } from '@/engine/Compositor';
import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';
import type { PixelBuffer } from '@/lib/export/exportFormats';
import { createGimpshopArchive, parseGimpshopProject } from '@/lib/project/gimpshop';

import type { LoadedProjectDocumentSnapshot } from './projectDocuments';
import {
  MAX_SYNC_OBJECT_BYTES,
  SyncArchiveTooLargeError,
  snapshotToSyncArchive,
  syncArchiveToSnapshot,
} from './syncArchive';

/**
 * Fake PNG codec used in place of the browser encoder/decoder. The "encoded"
 * bytes carry a real PNG IHDR followed by raw pixels so the matching decoder can
 * reconstruct an exact {@link PixelBuffer} — no canvas required in node.
 */
function fakeEncode(pixels: ReadbackPixels): Promise<Uint8Array> {
  const out = fakePngHeader(pixels.width, pixels.height, pixels.data.byteLength);
  out.set(pixels.data, 29);
  return Promise.resolve(out);
}

function fakePngHeader(width: number, height: number, payloadBytes = 0): Uint8Array {
  const out = new Uint8Array(29 + payloadBytes);
  const view = new DataView(out.buffer);
  out.set([137, 80, 78, 71, 13, 10, 26, 10]);
  view.setUint32(8, 13);
  out.set([73, 72, 68, 82], 12);
  view.setUint32(16, width);
  view.setUint32(20, height);
  out[24] = 8;
  out[25] = 6;
  return out;
}

function fakeDecode(bytes: Uint8Array): Promise<PixelBuffer> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  return Promise.resolve({ width, height, data: bytes.slice(29) });
}

function solidBuffer(width: number, height: number, seed: number): PixelBuffer {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 1) {
    data[i] = (seed + i) % 256;
  }
  return { width, height, data };
}

function projectFile(archive: Uint8Array): File {
  return {
    arrayBuffer: async () => archive.buffer.slice(archive.byteOffset, archive.byteOffset + archive.byteLength),
    size: archive.byteLength,
  } as File;
}

function twoLayerSnapshot(): LoadedProjectDocumentSnapshot {
  const base = createRasterLayer({ id: 'base', name: 'Base', width: 4, height: 2 });
  const overlay = createRasterLayer({ id: 'overlay', name: 'Overlay', width: 4, height: 2, hasMask: true });
  const document = {
    ...createDocument({ name: 'Backup subject', width: 4, height: 2, layers: [base, overlay] }),
    selection: createSelectionFromMask(
      4,
      2,
      new Float32Array([0, 0.5, 1, 0, 0, 0.25, 0.75, 0]),
      1.5,
    ),
  };

  return {
    document,
    composite: solidBuffer(4, 2, 10),
    layerPixels: new Map<string, PixelBuffer>([
      [base.id, solidBuffer(4, 2, 40)],
      [overlay.id, solidBuffer(4, 2, 90)],
    ]),
    maskPixels: new Map<string, PixelBuffer>([[overlay.id, solidBuffer(4, 2, 200)]]),
  };
}

describe('snapshot ⇄ sync archive round-trip', () => {
  it('restores the alpha sweep through the production writer and decoder without codec seams', async () => {
    const alphas = [0, 1, 2, 3, 5, 8, 13, 16, 32, 64, 100, 128, 200, 254, 255];
    const colors = [[200, 100, 37], [255, 128, 1], [17, 233, 91]];
    const data = Uint8Array.from(colors.flatMap((color) => alphas.flatMap((alpha) => [...color, alpha])));
    const pixels = { width: alphas.length, height: colors.length, data };
    const layer = createRasterLayer({ id: 'alpha-sweep', name: 'Soft', width: pixels.width, height: pixels.height, hasMask: true });
    const document = createDocument({ name: 'Fidelity', width: pixels.width, height: pixels.height, layers: [layer], activeLayerId: layer.id });
    const snapshot = { document, composite: pixels, layerPixels: new Map([[layer.id, pixels]]), maskPixels: new Map([[layer.id, pixels]]) };

    const restored = await syncArchiveToSnapshot(await snapshotToSyncArchive(snapshot));

    expect(restored.layerPixels.get(layer.id)).toEqual(pixels);
    expect(restored.maskPixels.get(layer.id)).toEqual(pixels);
    expect(restored.composite).toEqual(pixels);
  });

  it('preserves document geometry, layer ids, mask, composite, and manifest fields', async () => {
    const snapshot = twoLayerSnapshot();
    const archive = await snapshotToSyncArchive(snapshot);

    // The archive is a superset of a saved project: manifest fields survive.
    const parsed = await parseGimpshopProject(projectFile(archive));
    expect(parsed.compositeAsset).toBe('composite.png');
    expect(parsed.manifest.document.compositeAsset).toBe('composite.png');
    expect(parsed.manifest.document.selection).toMatchObject({ asset: 'selection.png', feather: 1.5 });
    expect(parsed.files['composite.png']).toBeInstanceOf(Uint8Array);

    const restored = await syncArchiveToSnapshot(archive);

    expect(restored.document.width).toBe(4);
    expect(restored.document.height).toBe(2);
    expect(restored.document.layers.map((layer) => layer.id)).toEqual(['base', 'overlay']);
    expect([...restored.layerPixels.keys()].sort()).toEqual(['base', 'overlay']);
    expect([...restored.maskPixels.keys()]).toEqual(['overlay']);

    expect(restored.document.selection).not.toBeNull();
    expect(restored.document.selection).toMatchObject({
      width: 4,
      height: 2,
      bounds: { x: 1, y: 0, w: 2, h: 2 },
      feather: 1.5,
    });
    const expectedSelectionMask = [
      0,
      128 / 255,
      1,
      0,
      0,
      64 / 255,
      191 / 255,
      0,
    ];
    const restoredSelectionMask = Array.from(restored.document.selection?.data ?? []);
    expect(restoredSelectionMask).toHaveLength(expectedSelectionMask.length);
    for (const [index, value] of expectedSelectionMask.entries()) {
      expect(restoredSelectionMask[index]).toBeCloseTo(value, 6);
    }

    // Exact pixel bytes survive the encode → zip → unzip → decode loop.
    expect(restored.composite).toEqual(snapshot.composite);
    expect(restored.layerPixels.get('base')).toEqual(snapshot.layerPixels.get('base'));
    expect(restored.layerPixels.get('overlay')).toEqual(snapshot.layerPixels.get('overlay'));
    expect(restored.maskPixels.get('overlay')).toEqual(snapshot.maskPixels.get('overlay'));
  });

  it('throws a descriptive, cap-naming error when the archive exceeds the object cap', async () => {
    const oversizedComposite = new Uint8Array(MAX_SYNC_OBJECT_BYTES + 1024);
    // Fill with high-entropy bytes so zip cannot compress below the cap.
    for (let offset = 0; offset < oversizedComposite.length; offset += 65_536) {
      crypto.getRandomValues(oversizedComposite.subarray(offset, Math.min(offset + 65_536, oversizedComposite.length)));
    }

    // A metadata-only document keeps encodePixels to the single composite call.
    const snapshot: LoadedProjectDocumentSnapshot = {
      document: createDocument({
        name: 'Too big',
        width: 4,
        height: 2,
        layers: [createGroupLayer({ id: 'group', name: 'Group', width: 4, height: 2 })],
      }),
      composite: solidBuffer(4, 2, 5),
      layerPixels: new Map(),
      maskPixels: new Map(),
    };

    const failure = await snapshotToSyncArchive(
      snapshot,
      { encodePixels: () => Promise.resolve(oversizedComposite) },
    ).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(SyncArchiveTooLargeError);
    expect(failure).toMatchObject({
      code: 'sync-archive-too-large',
      actualBytes: expect.any(Number),
      maxBytes: MAX_SYNC_OBJECT_BYTES,
    });
    expect((failure as SyncArchiveTooLargeError).actualBytes).toBeGreaterThan(MAX_SYNC_OBJECT_BYTES);
  });

  it('rejects a plain saved project that has no composite entry', async () => {
    const legacyArchive = await createGimpshopArchive({
      document: createDocument({
        name: 'Saved project',
        width: 4,
        height: 2,
        layers: [createGroupLayer({ id: 'group', name: 'Group', width: 4, height: 2 })],
      }),
      readLayerPixels: () => null,
      readMaskPixels: () => null,
      viewport: { zoom: 1, panX: 0, panY: 0 },
      encodePixels: fakeEncode,
    });

    await expect(syncArchiveToSnapshot(legacyArchive, { decodePng: fakeDecode })).rejects.toThrow(
      /not a backup-enabled archive/i,
    );
  });

  it('carries rich text runs through a backup archive and bumps its version', async () => {
    // Cloud backup routes through `createGimpshopArchive` / `parseGimpshopProject`,
    // so a text sidecar the writer spreads but the reader forgets would come
    // back stripped. This surface had zero text coverage before CS3a.
    const snapshot = twoLayerSnapshot();
    const headline = {
      align: 'left' as const, bold: false, color: '#101010', content: 'Launch the thing now',
      fontFamily: 'Inter', fontSize: 24, fontStretch: 100, fontWeight: 400, italic: false,
      letterSpacing: 0, lineHeight: 1.25, overflow: 'visible' as const, x: 1, y: 1,
      runs: [
        { start: 0, end: 6, style: { bold: true, fontSize: 48 } },
        { start: 11, end: 16, style: { color: '#ff0044' } },
      ],
    };
    snapshot.document.layers[0]!.text = headline;

    const archive = await snapshotToSyncArchive(snapshot, { encodePixels: fakeEncode });

    expect(JSON.parse(strFromU8(unzipSync(archive)['manifest.json']!)).version).toBe(3);

    const restored = await syncArchiveToSnapshot(archive, { decodePng: fakeDecode });

    expect(restored.document.layers[0]!.text).toEqual(headline);
  });

  it('backs up a single-style text layer at version 2 with no runs key', async () => {
    const snapshot = twoLayerSnapshot();
    snapshot.document.layers[0]!.text = {
      align: 'left', bold: false, color: '#101010', content: 'Plain headline',
      fontFamily: 'Inter', fontSize: 24, italic: false, letterSpacing: 0, lineHeight: 1.25, overflow: 'visible', x: 1, y: 1,
    };

    const archive = await snapshotToSyncArchive(snapshot, { encodePixels: fakeEncode });
    const manifestText = strFromU8(unzipSync(archive)['manifest.json']!);

    expect(JSON.parse(manifestText).version).toBe(2);
    expect(manifestText).not.toContain('"runs"');

    const restored = await syncArchiveToSnapshot(archive, { decodePng: fakeDecode });
    const text = restored.document.layers[0]!.text!;

    expect('runs' in text).toBe(false);
  });

  it('rejects a selection asset whose decoded dimensions do not match the manifest and document', async () => {
    const archive = await snapshotToSyncArchive(twoLayerSnapshot(), { encodePixels: fakeEncode });

    await expect(syncArchiveToSnapshot(archive, {
      decodePng: async (bytes) => {
        const pixels = await fakeDecode(bytes);

        // The selection's first grayscale sample is uniquely zero in this fixture.
        return pixels.data[0] === 0
          ? { ...pixels, width: 3 }
          : pixels;
      },
    })).rejects.toThrow(/selection asset dimensions.*manifest and document/i);
  });

  it('rejects an oversized selection IHDR before the decoder or selection buffers run', async () => {
    const files = unzipSync(await snapshotToSyncArchive(twoLayerSnapshot(), { encodePixels: fakeEncode }));
    const manifestBytes = files['manifest.json'];

    if (!manifestBytes) {
      throw new Error('Expected manifest fixture.');
    }

    const manifest = JSON.parse(strFromU8(manifestBytes)) as {
      document: { height: number; selection: { height: number; width: number }; width: number };
    };
    manifest.document.width = 4_096;
    manifest.document.height = 4_096;
    manifest.document.selection.width = 4_096;
    manifest.document.selection.height = 4_096;
    files['manifest.json'] = strToU8(JSON.stringify(manifest));
    files['selection.png'] = fakePngHeader(4_096, 4_096) as Uint8Array<ArrayBuffer>;

    let oversizedSelectionDecoded = false;
    await expect(syncArchiveToSnapshot(zipSync(files), {
      decodePng: async (bytes) => {
        if (new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(16) === 4_096) {
          oversizedSelectionDecoded = true;
        }
        return fakeDecode(bytes);
      },
    })).rejects.toThrow(/decoded selection memory.*maximum supported/i);
    expect(oversizedSelectionDecoded).toBe(false);
  });

  it('restores the selection of a photo larger than the general selection cap', async () => {
    // 3,000 x 3,000 needs 72 MB of selection memory; the backup writer has always accepted it.
    const side = 3_000;
    const layer = createRasterLayer({ id: 'photo', name: 'Photo', width: side, height: side });
    const mask = new Float32Array(side * side);
    mask[side + 1] = 1;
    const document = { ...createDocument({ name: 'Large', width: side, height: side, layers: [layer] }), selection: createSelectionFromMask(side, side, mask, 0) };
    const pixels = () => ({ width: side, height: side, data: new Uint8Array(side * side * 4) });
    const archive = await snapshotToSyncArchive({ document, composite: pixels(), layerPixels: new Map([['photo', pixels()]]), maskPixels: new Map() } as unknown as LoadedProjectDocumentSnapshot);

    const restored = await syncArchiveToSnapshot(archive);

    expect(restored.document.selection?.bounds).toEqual(document.selection.bounds);
    expect(restored.document.selection?.data[side + 1]).toBe(1);
  }, 60_000);

  it('packs the same photo into the same bytes at another time, when asked to', async () => {
    vi.useFakeTimers({ now: new Date(2026, 0, 1), toFake: ['Date'] });
    try {
      const snapshot = twoLayerSnapshot();
      const pack = (sameBytesEachTime: boolean) => snapshotToSyncArchive(snapshot, { encodePixels: fakeEncode, sameBytesEachTime });
      const [first, dated] = [await pack(true), await pack(false)];
      vi.setSystemTime(new Date(2026, 5, 1));
      expect(await pack(true)).toEqual(first);
      expect(await pack(false)).not.toEqual(dated);
      await expect(syncArchiveToSnapshot(first, { decodePng: fakeDecode })).resolves.toMatchObject({ layerPixels: expect.any(Map) });
    } finally { vi.useRealTimers(); }
  });

  it('backs up the 16 bits and named selections of a photo, and leaves them out before it refuses the photo', async () => {
    const { packDeepHalfPixelsAsRgba8, unpackDeepHalfPixelsFromRgba8 } = await import('./deepHalfPixelPack');
    const { createSavedSelection } = await import('@/model/SavedSelection');
    const baseSnapshot = twoLayerSnapshot();
    const halfData = new Uint16Array(4 * 2 * 4);
    for (let i = 0; i < halfData.length; i += 4) {
      halfData[i] = 0x3555;
      halfData[i + 1] = 0x3666;
      halfData[i + 2] = 0x3777;
      halfData[i + 3] = 0x3c00;
    }
    const packed = packDeepHalfPixelsAsRgba8({ width: 4, height: 2, data: halfData });
    const savedSel = createSavedSelection({
      id: 'sel-backup', name: 'Hero',
      selection: createSelectionFromMask(4, 2, new Float32Array(8).fill(1), 1),
    })!;
    const snapshot: LoadedProjectDocumentSnapshot = {
      ...baseSnapshot,
      document: { ...baseSnapshot.document, bitDepth: 16 },
      savedSelections: [savedSel],
      layerDeepPixels: new Map([
        ['base', packed],
        ['overlay', packed],
      ]),
    };

    const archive = await snapshotToSyncArchive(snapshot);
    const restored = await syncArchiveToSnapshot(archive);

    expect(restored.document.bitDepth).toBe(16);
    expect(restored.savedSelections?.map((entry) => entry.name)).toEqual(['Hero']);
    const restoredDeep = restored.layerDeepPixels?.get('base');
    expect(restoredDeep).toBeDefined();
    expect(unpackDeepHalfPixelsFromRgba8(restoredDeep!, 4, 2)?.data).toEqual(halfData);

    const without = async (left: Partial<LoadedProjectDocumentSnapshot>) => (await snapshotToSyncArchive({ ...snapshot, ...left })).byteLength;
    const inEightBits = await without({ layerDeepPixels: undefined });
    const plain = await without({ layerDeepPixels: undefined, savedSelections: undefined });
    // An archive carries the time it was made, so its size moves by a few bytes: the limits lie in the middle between two.
    const fitted = async (maxObjectBytes: number) => syncArchiveToSnapshot(await snapshotToSyncArchive(snapshot, { maxObjectBytes }));
    const smaller = await fitted((archive.byteLength + inEightBits) / 2);
    expect(smaller.document).not.toHaveProperty('bitDepth');
    expect(smaller.layerPixels).toEqual(restored.layerPixels);
    expect(smaller.savedSelections).toHaveLength(1);
    const smallest = await fitted((inEightBits + plain) / 2);
    expect(smallest.savedSelections).toBeUndefined();
    expect(smallest.layerPixels).toEqual(restored.layerPixels);
    await expect(fitted(plain / 2)).rejects.toBeInstanceOf(SyncArchiveTooLargeError);

    const unreadable = new Map(snapshot.layerDeepPixels);
    unreadable.get = () => { throw new Error('No memory for the 16-bit copy.'); };
    const withoutDepth = await syncArchiveToSnapshot(await snapshotToSyncArchive({ ...snapshot, layerDeepPixels: unreadable }));
    expect(withoutDepth.layerPixels).toEqual(restored.layerPixels);
    expect(withoutDepth.savedSelections).toHaveLength(1);
  });
});
