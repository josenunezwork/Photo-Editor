/*
 * The crash-recovery reader/writer pair, checked for symmetry.
 *
 * A tiled-v2 record is a structured clone of `Document` with no manifest and no
 * version (ADR 0039, ADR 0044), so the *reader* owns every default. The writer,
 * `cloneDocumentMetadata`, learns a new `Document` field for free — it spreads
 * `...document` — while the reader only defaults fields somebody remembered to
 * add. `annotations` is what that asymmetry cost: shipped to the writer on
 * 2026-08-11 as a one-line change, never added to the reader, so a checkpoint
 * written before that date restored a document with `annotations === undefined`
 * and every unguarded consumer threw.
 *
 * The load-bearing test here is the totality sweep: every `Document` field must
 * be either rejected by the admission guard or defaulted by the migration. It
 * derives its field list from `createDocument` at runtime, so the next additive
 * `Document` field is covered the moment it exists, with no list to maintain.
 */

import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { planDocumentGeometry } from '@/lib/document/documentGeometry';
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';

import { writeLegacyTileDocument } from './legacyTileStore.testFixture';
import { IndexedDbTileStore } from './tileStore';
import {
  clearRecoverySession,
  isTiledRecoverySession,
  loadRecoverySession,
  migrateRecoveryDocumentMetadata,
  saveTiledRecoverySession,
  type RecoveryDocumentMetadata,
} from './sessionRecovery';

/**
 * The only fields whose absence may reject a stored record outright.
 *
 * Every one predates the tiled-v2 format, so no build has ever written a record
 * without it and absence means a corrupt clone. **Do not extend this list.** A
 * field added to `Document` after the format shipped exists in nobody's older
 * checkpoints, so requiring it would silently destroy their crash protection —
 * such a field belongs in `migrateRecoveryDocumentMetadata`'s defaults instead.
 */
const ADMISSION_REQUIRED_FIELDS: ReadonlySet<string> = new Set<keyof Document>([
  'colorSettings',
  'height',
  'id',
  'layers',
  'width',
]);

function sampleDocument(): Document {
  return createDocument({
    name: 'Checkpoint',
    width: 4,
    height: 4,
    layers: [createRasterLayer({ name: 'Base', width: 4, height: 4 })],
  });
}

/** The literal payload shape `saveTiledRecoverySession` writes into the tile store. */
function storedPayload(tabId: string, document: Record<string, unknown>): Record<string, unknown> {
  return {
    kind: 'tiled-v2',
    tabId,
    tileDocumentId: tileDocumentId(tabId),
    name: 'Checkpoint',
    width: 4,
    height: 4,
    layerCount: 1,
    savedAt: 1,
    viewport: { zoom: 1, panX: 0, panY: 0 },
    document,
    layerResources: [],
    selectionResource: null,
  };
}

function tileDocumentId(tabId: string): string {
  return 'recovery-v2/' + encodeURIComponent(tabId);
}

/** Writes a record the running build would never write, exactly as an older build left it. */
async function writeStoredRecord(tabId: string, document: Record<string, unknown>): Promise<void> {
  const documentId = tileDocumentId(tabId);
  await writeLegacyTileDocument({
    documentId,
    estimatedBytes: 1,
    payload: storedPayload(tabId, document),
    resourceIds: [],
    savedAt: 1,
    sessionKey: tabId,
    version: 1,
  }, []);
}

function documentWithout(field: string): Record<string, unknown> {
  const document: Record<string, unknown> = { ...sampleDocument(), selection: null };
  delete document[field];
  return document;
}

describe('stored recovery document field migration', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  // Derived from the constructor, not hand-listed: a new `Document` field joins
  // this sweep the moment `createDocument` returns it.
  const documentFields = Object.keys(sampleDocument());

  it('enumerates the whole document shape so no field can be added past this sweep', () => {
    expect(documentFields).toEqual(expect.arrayContaining(['annotations', 'guides', 'layoutFrames', 'lutAssets']));
    expect(documentFields.length).toBeGreaterThanOrEqual(15);
  });

  it.each(documentFields)('rejects or defaults a stored record written without %s', async (field) => {
    const tabId = 'tab-missing-' + field;
    await writeStoredRecord(tabId, documentWithout(field));

    const loaded = await loadRecoverySession(tabId);

    if (ADMISSION_REQUIRED_FIELDS.has(field)) {
      expect(loaded, field + ' predates the format, so a record without it must be refused').toBeNull();
      return;
    }

    if (!loaded || !isTiledRecoverySession(loaded)) {
      throw new Error(
        `A record without "${field}" was refused. Only fields that predate the tiled-v2 format may be `
        + 'required; anything added later must be defaulted by migrateRecoveryDocumentMetadata, or every '
        + 'checkpoint written before that field existed loses its crash protection.',
      );
    }

    const migrated = migrateRecoveryDocumentMetadata(loaded.document);
    expect(
      migrated[field as keyof typeof migrated],
      `migrateRecoveryDocumentMetadata leaves "${field}" undefined on a stored record that omits it. `
      + 'restoreTiledSession spreads this straight into the editor and never calls createDocument, so '
      + 'every consumer of that field throws on a recovered document.',
    ).toBeDefined();
  });

  it('restores a pre-annotations checkpoint into a document the unguarded consumers can read', async () => {
    const tabId = 'tab-pre-annotations';
    await writeStoredRecord(tabId, documentWithout('annotations'));
    const loaded = await loadRecoverySession(tabId);

    if (!loaded || !isTiledRecoverySession(loaded)) throw new Error('Expected the stale record to be admitted.');
    expect(loaded.document.annotations).toBeUndefined();

    const restored = { ...migrateRecoveryDocumentMetadata(loaded.document), selection: null };
    expect(restored.annotations).toEqual([]);
    // CanvasView's popover effect: the optional chain is on `document`, not on
    // `annotations`, so an undefined list throws on the first render after restore.
    expect(restored.annotations.some((annotation) => annotation.id === 'any')).toBe(false);
    // Canvas Size / Image Size / Rotate / Flip / Crop all run through here, and
    // `mappedAnnotations` calls `.flatMap` unconditionally.
    expect(planDocumentGeometry(restored, { kind: 'resize-canvas', width: 8, height: 8, anchor: 'top-left' }))
      .toMatchObject({ kind: 'planned' });
  });

  it('leaves a current record byte-identical through the migration', () => {
    const document: RecoveryDocumentMetadata = { ...sampleDocument(), selection: null };
    const annotated: RecoveryDocumentMetadata = {
      ...document,
      annotations: [{ id: 'ann-1', x: 1, y: 2, text: 'keep me', createdAt: 1 }],
      guides: [{ id: 'guide-1', orientation: 'horizontal', position: 2 }],
    };
    const migrated = migrateRecoveryDocumentMetadata(annotated);

    expect(migrated.annotations).toBe(annotated.annotations);
    expect(migrated.guides).toBe(annotated.guides);
    expect(migrated.lutAssets).toBe(annotated.lutAssets);
    expect(migrated.dpi).toBe(annotated.dpi);
    expect(migrated.name).toBe('Checkpoint');
    expect(migrated.revision).toBe(annotated.revision);
  });
});

describe('discarding a recovery checkpoint', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function saveCheckpoint(tabId: string): Promise<void> {
    await saveTiledRecoverySession({
      document: sampleDocument(),
      readLayerPixels: () => ({ width: 4, height: 4, data: new Uint8Array(64).fill(7) }),
      readMaskPixels: () => null,
      tabId,
      viewport: { zoom: 1, panX: 0, panY: 0 },
    });
  }

  it('still deletes the checkpoint when the first tile-store delete aborts', async () => {
    const tabId = 'tab-transient';
    await saveCheckpoint(tabId);
    await expect(loadRecoverySession(tabId)).resolves.toMatchObject({ kind: 'tiled-v2' });

    vi.spyOn(IndexedDbTileStore.prototype, 'deleteDocument')
      .mockRejectedValueOnce(new Error('injected transient recovery tile delete abort'));

    await expect(clearRecoverySession(tabId)).resolves.toBe(true);
    // The user asked for these pixels to be gone and nothing else ever revisits
    // a discard, so one aborted transaction must not be the end of the attempt.
    await expect(loadRecoverySession(tabId)).resolves.toBeNull();
  });

  it('reports an incomplete discard instead of swallowing a failed tile-store delete', async () => {
    const tabId = 'tab-stuck';
    await saveCheckpoint(tabId);

    const deleteDocument = vi.spyOn(IndexedDbTileStore.prototype, 'deleteDocument')
      .mockRejectedValue(new Error('injected persistent recovery tile delete failure'));

    await expect(clearRecoverySession(tabId)).resolves.toBe(false);

    deleteDocument.mockRestore();
    // The honest residual: the checkpoint really is still on disk. What changed
    // is that the caller can now tell, instead of being told the discard worked.
    await expect(loadRecoverySession(tabId)).resolves.toMatchObject({ kind: 'tiled-v2', tabId });
  });
});
