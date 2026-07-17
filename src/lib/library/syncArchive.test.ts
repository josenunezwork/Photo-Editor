import { describe, expect, it } from 'vitest';

import type { ReadbackPixels } from '@/engine/Compositor';
import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';
import type { PixelBuffer } from '@/lib/export/encode';
import { createGimpshopArchive, parseGimpshopProject } from '@/lib/project/gimpshop';

import type { LoadedProjectDocumentSnapshot } from './projectDocuments';
import {
  MAX_SYNC_OBJECT_BYTES,
  snapshotToSyncArchive,
  syncArchiveToSnapshot,
} from './syncArchive';

/**
 * Fake PNG codec used in place of the browser encoder/decoder. The "encoded"
 * bytes tag the dimensions in an 8-byte header so the matching decoder can
 * reconstruct an exact {@link PixelBuffer} — no canvas required in node.
 */
function fakeEncode(pixels: ReadbackPixels): Promise<Uint8Array> {
  const out = new Uint8Array(8 + pixels.data.byteLength);
  const view = new DataView(out.buffer);
  view.setUint32(0, pixels.width);
  view.setUint32(4, pixels.height);
  out.set(pixels.data, 8);
  return Promise.resolve(out);
}

function fakeDecode(bytes: Uint8Array): Promise<PixelBuffer> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(0);
  const height = view.getUint32(4);
  return Promise.resolve({ width, height, data: bytes.slice(8) });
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
    selection: createSelectionFromMask(4, 2, new Float32Array(8).fill(0.5), 1),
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
  it('preserves document geometry, layer ids, mask, composite, and manifest fields', async () => {
    const snapshot = twoLayerSnapshot();
    const archive = await snapshotToSyncArchive(snapshot, { encodePixels: fakeEncode });

    // The archive is a superset of a saved project: manifest fields survive.
    const parsed = await parseGimpshopProject(projectFile(archive));
    expect(parsed.compositeAsset).toBe('composite.png');
    expect(parsed.manifest.document.compositeAsset).toBe('composite.png');
    expect(parsed.manifest.document.selection).toMatchObject({ asset: 'selection.png', feather: 1 });
    expect(parsed.files['composite.png']).toBeInstanceOf(Uint8Array);

    const restored = await syncArchiveToSnapshot(archive, { decodePng: fakeDecode });

    expect(restored.document.width).toBe(4);
    expect(restored.document.height).toBe(2);
    expect(restored.document.layers.map((layer) => layer.id)).toEqual(['base', 'overlay']);
    expect([...restored.layerPixels.keys()].sort()).toEqual(['base', 'overlay']);
    expect([...restored.maskPixels.keys()]).toEqual(['overlay']);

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

    await expect(
      snapshotToSyncArchive(snapshot, { encodePixels: () => Promise.resolve(oversizedComposite) }),
    ).rejects.toThrow(new RegExp(`too large to back up.*${MAX_SYNC_OBJECT_BYTES.toString()}`, 's'));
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
});
