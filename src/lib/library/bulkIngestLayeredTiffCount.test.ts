import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { initializeCanvas } from 'ag-psd';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { loadProjectStrict, saveProject } from './libraryDb';
import { readSnapshot } from './bulkIngestRead';
import { replaceProjectImportUpgrades, undoProjectImportUpgrades } from './organization-lazy/projectImportUpgradeActions';
import { findImportUpgradeMatches } from './organization-lazy/projectImportUpgradeMatch';
import type { SavedIngestFileSnapshot } from './bulkIngest';
import type { LibraryDocumentRef } from './types';

// The compatibility corpus is procedural (scripts/bench/compat/makeCorpus.ts), not photo data.
const fixture = (name: string) => new Uint8Array(readFileSync(join(import.meta.dirname, '../../../tests/fixtures/compat', name)));
const layeredBytes = fixture('tiff-photoshop-layers.tif');

const THUMB = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==';

beforeAll(() => {
  globalThis.ImageData ??= class {
    readonly colorSpace = 'srgb';
    constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {}
  } as unknown as typeof ImageData;
  initializeCanvas(
    () => { throw new Error('Unexpected canvas request.'); },
    (width, height) => ({ colorSpace: 'srgb', data: new Uint8ClampedArray(width * height * 4), height, width } as ImageData),
  );
});

const handle = (name: string) => ({ kind: 'file', name }) as unknown as FileSystemFileHandle;

/** A linked row exactly as main wrote it for a layered TIFF before its layers were read: one layer. */
function oldLinkedRow(id: string, name: string, extras: Partial<LibraryDocumentRef> = {}): LibraryDocumentRef {
  return {
    id,
    title: 'poster',
    width: 240,
    height: 160,
    layerCount: 1,
    thumbnail: THUMB,
    source: { kind: 'handle', handle: handle(name) },
    addedAt: 10,
    rating: 4,
    ...extras,
  };
}

function incomingRow(): LibraryDocumentRef {
  return {
    id: 'in',
    title: 'poster',
    width: 480,
    height: 320,
    layerCount: 1,
    thumbnail: THUMB,
    source: { kind: 'snapshot', tileDocumentId: 'tile-in', fidelity: 'editable' },
    addedAt: 20,
    revisionAtAdd: 1,
    storageBytes: 480 * 320 * 4,
  };
}

/** Saves the linked file as the import does, but counts its layers with the real reader. */
async function savePort(file: File): Promise<SavedIngestFileSnapshot> {
  const snap = await readSnapshot(file, 'raster');
  return {
    receipt: { tileDocumentId: `tile-prior-${file.name}`, estimatedBytes: 100, fidelity: 'editable' } as SavedIngestFileSnapshot['receipt'],
    width: snap.document.width,
    height: snap.document.height,
    layerCount: snap.document.layers.length,
    revision: 1,
    thumbnail: THUMB,
  };
}

async function upgrade(existing: LibraryDocumentRef, bytes: Uint8Array<ArrayBuffer>, saved: (file: File) => Promise<SavedIngestFileSnapshot> = savePort) {
  await saveProject({ id: 'p', name: 'Linked', createdAt: 5, updatedAt: 20, documents: [existing, incomingRow()] });
  const pairs = await findImportUpgradeMatches({
    documents: (await loadProjectStrict('p'))!.documents,
    priorDocumentIds: new Set([existing.id]),
  });
  expect(pairs).toHaveLength(1);
  const result = await replaceProjectImportUpgrades({ projectId: 'p', projectCreatedAt: 5, pairs }, {
    ensureHandleReadable: async () => true,
    readHandleFile: async (h) => new File([bytes], h.name, { type: 'image/tiff' }),
    saveFileSnapshot: saved,
    verifySnapshotExists: async () => true,
    isPhotoOpenInCurrentTab: () => false,
    isCloudBacked: () => false,
    now: () => 100,
  });
  return { pairs, result, after: (await loadProjectStrict('p'))! };
}

describe('a linked layered TIFF row written before its layers were read', () => {
  beforeEach(() => { vi.stubGlobal('indexedDB', new IDBFactory()); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('is offered for upgrade exactly as before (the stored count is not rewritten first)', async () => {
    const { pairs } = await upgrade(oldLinkedRow('ex', 'poster.tif'), layeredBytes);
    expect(pairs[0]).toMatchObject({ existingId: 'ex', hasEdits: false });
  });

  it('archives the re-read file in Versions with its real layer count, and Undo restores the old row unchanged', async () => {
    let reads = 0;
    const counting = async (file: File) => { reads += 1; return savePort(file); };
    const old = oldLinkedRow('ex', 'poster.tif');
    const { result, after } = await upgrade(old, layeredBytes, counting);
    // The prior head was read by the real layered-TIFF reader (2 layers); the incoming one is a snapshot.
    expect(reads).toBe(1);
    expect(result.replacedCount).toBe(1);
    const upgraded = after.documents.find((doc) => doc.id === 'ex')!;
    expect(upgraded.versions).toHaveLength(1);
    expect(upgraded.versions![0]).toMatchObject({ tileDocumentId: 'tile-prior-poster.tif', layerCount: 2 });
    expect(after.updatedAt).toBeGreaterThan(20);

    const undone = await undoProjectImportUpgrades(result.undoReceipt!, {
      isPhotoOpenInCurrentTab: () => false,
      isCloudBacked: () => false,
      now: () => 200,
    });
    expect(undone.status).toBe('undone');
    const restored = (await loadProjectStrict('p'))!.documents.find((doc) => doc.id === 'ex')!;
    expect(restored).toMatchObject({ layerCount: 1, width: 240, height: 160, rating: 4, source: { kind: 'handle' } });
    expect(restored.versions).toBeUndefined();
  });

  it('a row that already records its layers (as new ingests write it) still upgrades; Has edits is a note only', async () => {
    const { pairs, result, after } = await upgrade(oldLinkedRow('ex', 'poster.tif', { layerCount: 2 }), layeredBytes);
    expect(pairs[0]).toMatchObject({ hasEdits: true });
    expect(result.skipped).toEqual([]);
    expect(result.replacedCount).toBe(1);
    expect(after.documents.find((doc) => doc.id === 'ex')!.versions![0]!.layerCount).toBe(2);
  });

  it('a flat linked row archives with the same version record as before', async () => {
    const flatSave = async (): Promise<SavedIngestFileSnapshot> => ({
      receipt: { tileDocumentId: 'tile-prior-flat', estimatedBytes: 100, fidelity: 'editable' } as SavedIngestFileSnapshot['receipt'],
      width: 240, height: 160, layerCount: 1, revision: 1, thumbnail: THUMB,
    });
    const { after } = await upgrade(oldLinkedRow('ex', 'scan.tif'), new Uint8Array([1]), flatSave);
    const version = after.documents.find((doc) => doc.id === 'ex')!.versions![0]!;
    expect({ ...version, id: 'v' }).toEqual({
      id: 'v', tileDocumentId: 'tile-prior-flat', savedAt: 100, estimatedBytes: 100, revisionAtSave: 1,
      fidelity: 'editable', title: 'poster', width: 240, height: 160, layerCount: 1,
      // SHA-256 of the one byte read from the linked file, stamped as main stamps it.
      sourceByteHash: '4bf5122f344554c53bde2ebb8cd2b7e3d1600ad631c385a5d7cce23c7785459a',
    });
  });

  it('a saved snapshot reporting no usable count keeps the row count', async () => {
    const bogus = async (file: File) => ({ ...await savePort(file), layerCount: 0 });
    const { after } = await upgrade(oldLinkedRow('ex', 'poster.tif'), layeredBytes, bogus);
    expect(after.documents.find((doc) => doc.id === 'ex')!.versions![0]!.layerCount).toBe(1);
  });
});
