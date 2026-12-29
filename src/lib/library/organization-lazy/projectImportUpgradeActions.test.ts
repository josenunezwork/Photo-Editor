import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  libraryThumbnailDataUrl,
  loadProjectStrict,
  loadTileMaintenanceRecords,
  MAX_DOCUMENT_VERSIONS,
  restoreProjectDocumentVersion,
  saveProject,
} from '@/lib/library/libraryDb';
import * as snapshots from '@/lib/library/projectDocuments';
import { projectPhotoLockKey } from '@/lib/library/projectPhotoOpenLock';
import { PROJECT_PHOTO_TAB_COPY } from '@/lib/library/projectPhotoTabCopy';
import type { LibraryDocumentRef, LibraryDocumentVersion, LibraryProject } from '@/lib/library/types';
import { PROCESS_RESOURCE_NAMES, scopedResourceName } from '@/lib/platform/resourceScope';
import { useLibraryStore } from '@/state/libraryStore';
import { clearProjectProductDetails, saveProjectProductListMatches } from './productListMatch';
import { PROJECT_IMPORT_UPGRADE_COPY as COPY } from './projectImportUpgradeCopy';
import {
  replaceProjectImportUpgrades,
  undoProjectImportUpgrades,
} from './projectImportUpgradeActions';
import { findImportUpgradeMatches } from './projectImportUpgradeMatch';

const THUMB_SMALL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==';
const THUMB_LARGE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYPgPAAEDAQAIicLsAAAASUVORK5CYII=';

function makeSnapshotPhoto(
  id: string,
  title: string,
  width: number,
  height: number,
  tileDocumentId: string,
  thumbnail: string | null = THUMB_SMALL,
  extras: Partial<LibraryDocumentRef> & Record<string, unknown> = {},
): LibraryDocumentRef {
  return {
    id,
    title,
    width,
    height,
    layerCount: 1,
    thumbnail,
    source: { kind: 'snapshot', tileDocumentId, fidelity: 'editable' },
    addedAt: 100,
    revisionAtAdd: 1,
    storageBytes: width * height * 4,
    ...extras,
  };
}

describe('projectImportUpgradeActions', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('upgrades matching photos in place, keeps earlier heads restorable in Versions, preserves metadata, drops zero tiles, and undoes to the exact pre-replace state', async () => {
    const existing1 = makeSnapshotPhoto('ex-1', '61362GY', 320, 320, 'tile-320-1', THUMB_SMALL, {
      rating: 5,
      flag: 'pick',
      capture: { make: 'Nikon', model: 'Z8', capturedAt: 1700000000000 },
      colorLabel: 'blue',
      product: { sku: '61362GY', title: 'Single Tier Locker' },
      productFamily: { kind: 'family', id: 'stem:locker', label: 'Lockers' },
      sourceByteHash: '11'.repeat(32),
    });
    const bystander = makeSnapshotPhoto('keep-me', 'OTHER-SKU', 800, 800, 'tile-other', THUMB_SMALL);
    const incoming1 = makeSnapshotPhoto('in-1', '61362GY', 1200, 1200, 'tile-1200-1', THUMB_LARGE, {
      revisionAtAdd: 3,
      sourceByteHash: '22'.repeat(32),
    });

    const initial: LibraryProject = {
      id: 'proj-1',
      name: 'Shop Catalogue',
      createdAt: 50,
      updatedAt: 100,
      documents: [existing1, bystander, incoming1],
    };
    await saveProject(initial);
    const beforeReplace = (await loadProjectStrict('proj-1'))!;

    const pairs = await findImportUpgradeMatches({
      documents: beforeReplace.documents,
      priorDocumentIds: new Set(['ex-1', 'keep-me']),
      written: [{ id: 'in-1', fileName: '61362GY.jpg' }],
    });
    expect(pairs).toHaveLength(1);

    const committedProjects: LibraryProject[] = [];
    const runResult = await replaceProjectImportUpgrades(
      { projectId: 'proj-1', projectCreatedAt: 50, pairs },
      {
        verifySnapshotExists: async () => true,
        isPhotoOpenInCurrentTab: () => false,
        isCloudBacked: () => false,
        onProjectCommitted: project => { committedProjects.push(project); },
        now: () => 500,
      },
    );

    expect(runResult.replacedCount).toBe(1);
    expect(runResult.skipped).toEqual([]);
    expect(runResult.undoReceipt).not.toBeNull();
    expect(committedProjects).toHaveLength(1);

    const afterReplace = (await loadProjectStrict('proj-1'))!;
    expect(afterReplace.documents.map(doc => doc.id)).toEqual(['ex-1', 'keep-me']);

    const upgraded = afterReplace.documents[0]! as LibraryDocumentRef & Record<string, unknown>;
    expect(upgraded.width).toBe(1200);
    expect(upgraded.height).toBe(1200);
    expect(upgraded.source).toEqual({ kind: 'snapshot', tileDocumentId: 'tile-1200-1', fidelity: 'editable' });
    expect(upgraded.rating).toBe(5);
    expect(upgraded.flag).toBe('pick');
    expect(upgraded.capture).toEqual({ make: 'Nikon', model: 'Z8', capturedAt: 1700000000000 });
    expect(upgraded.colorLabel).toBe('blue');
    expect(upgraded.product).toEqual({ sku: '61362GY', title: 'Single Tier Locker' });
    expect(upgraded.productFamily).toEqual({ kind: 'family', id: 'stem:locker', label: 'Lockers' });
    expect(await libraryThumbnailDataUrl(upgraded.thumbnail)).toBe(THUMB_LARGE);

    expect(upgraded.versions).toHaveLength(1);
    expect(upgraded.sourceByteHash).toBe('22'.repeat(32));
    expect(upgraded.versions![0]).toMatchObject({
      tileDocumentId: 'tile-320-1',
      width: 320,
      height: 320,
      revisionAtSave: 1,
      sourceByteHash: '11'.repeat(32),
    });
    // Neither the incoming 1200 px snapshot nor the archived 320 px snapshot was scheduled for deletion.
    expect(await loadTileMaintenanceRecords()).toEqual([]);

    // Undo restores the exact prior head, versions, thumbnail bytes, and removed tile position.
    const undoResult = await undoProjectImportUpgrades(runResult.undoReceipt!, {
      isPhotoOpenInCurrentTab: () => false,
      isCloudBacked: () => false,
      now: () => 600,
    });
    expect(undoResult.status).toBe('undone');

    const afterUndo = (await loadProjectStrict('proj-1'))!;
    expect(afterUndo.documents.map(doc => doc.id)).toEqual(['ex-1', 'keep-me', 'in-1']);
    const restoredEx = afterUndo.documents[0]! as LibraryDocumentRef & Record<string, unknown>;
    const restoredIn = afterUndo.documents[2]!;
    expect(restoredEx.width).toBe(320);
    expect(restoredEx.height).toBe(320);
    expect(restoredEx.source).toEqual({ kind: 'snapshot', tileDocumentId: 'tile-320-1', fidelity: 'editable' });
    expect(restoredEx.versions).toBeUndefined();
    expect(restoredEx.rating).toBe(5);
    expect(restoredEx.flag).toBe('pick');
    expect(restoredEx.product).toEqual({ sku: '61362GY', title: 'Single Tier Locker' });
    expect(restoredEx.productFamily).toEqual({ kind: 'family', id: 'stem:locker', label: 'Lockers' });
    expect(restoredEx.sourceByteHash).toBe('11'.repeat(32));
    expect(await libraryThumbnailDataUrl(restoredEx.thumbnail)).toBe(THUMB_SMALL);

    expect(restoredIn.width).toBe(1200);
    expect(restoredIn.source).toEqual({ kind: 'snapshot', tileDocumentId: 'tile-1200-1', fidelity: 'editable' });
    expect(await libraryThumbnailDataUrl(restoredIn.thumbnail)).toBe(THUMB_LARGE);
    expect(await loadTileMaintenanceRecords()).toEqual([]);

    // Also verify the archived 320 px head is restorable through the standard Library version restore path.
    const secondRun = await replaceProjectImportUpgrades(
      { projectId: 'proj-1', projectCreatedAt: 50, pairs },
      {
        verifySnapshotExists: async () => true,
        isPhotoOpenInCurrentTab: () => false,
        isCloudBacked: () => false,
        now: () => 700,
      },
    );
    expect(secondRun.replacedCount).toBe(1);
    const reUpgraded = (await loadProjectStrict('proj-1'))!.documents[0]!;
    const archivedVersion = reUpgraded.versions![0]!;
    vi.spyOn(snapshots, 'loadProjectDocumentFittedComposite').mockResolvedValueOnce({
      pixels: { width: 1, height: 1, data: new Uint8Array([1, 2, 3, 255]) },
      sourceWidth: 1,
      sourceHeight: 1,
    });
    const restoredViaShelf = await restoreProjectDocumentVersion(
      'proj-1',
      'ex-1',
      archivedVersion.id,
      'archived-1200',
      800,
      {
        expectedProjectCreatedAt: 50,
        expectedHeadTileDocumentId: 'tile-1200-1',
        expectedHeadRevisionAtAdd: 3,
        expectedVersionTileDocumentId: 'tile-320-1',
        expectedVersionRevisionAtSave: 1,
        expectedVersionSavedAt: 700,
      },
    );
    expect(restoredViaShelf.status).toBe('changed');
    const afterShelfRestore = (await loadProjectStrict('proj-1'))!.documents[0]!;
    expect(afterShelfRestore.width).toBe(320);
    expect(afterShelfRestore.source).toEqual({ kind: 'snapshot', tileDocumentId: 'tile-320-1', fidelity: 'editable' });
  });

  it('never deletes the only copy of bytes when the incoming snapshot cannot be verified', async () => {
    const existing = makeSnapshotPhoto('ex-1', '61362GY', 320, 320, 'tile-320', THUMB_SMALL);
    const incoming = makeSnapshotPhoto('in-1', '61362GY', 1200, 1200, 'tile-1200-missing', THUMB_LARGE);
    await saveProject({
      id: 'proj-missing',
      name: 'Missing Tile Check',
      createdAt: 10,
      updatedAt: 20,
      documents: [existing, incoming],
    });
    const before = (await loadProjectStrict('proj-missing'))!;
    const pairs = await findImportUpgradeMatches({
      documents: before.documents,
      priorDocumentIds: new Set(['ex-1']),
    });

    const result = await replaceProjectImportUpgrades(
      { projectId: 'proj-missing', projectCreatedAt: 10, pairs },
      {
        verifySnapshotExists: async tileId => tileId !== 'tile-1200-missing',
        isPhotoOpenInCurrentTab: () => false,
        isCloudBacked: () => false,
      },
    );

    expect(result.replacedCount).toBe(0);
    expect(result.skipped).toEqual([{
      existingId: 'ex-1',
      incomingId: 'in-1',
      title: '61362GY',
      reason: COPY.refusal.missingBytes,
    }]);
    const after = (await loadProjectStrict('proj-missing'))!;
    expect(after.documents).toEqual(before.documents);
    expect(await loadTileMaintenanceRecords()).toEqual([]);
  });

  it('leaves both photos untouched when a write is refused for a full version shelf or storage pressure', async () => {
    const fullVersions: LibraryDocumentVersion[] = Array.from({ length: MAX_DOCUMENT_VERSIONS }, (_, i) => ({
      id: `v-${i}`,
      tileDocumentId: `tile-v-${i}`,
      savedAt: 10 + i,
      estimatedBytes: 100,
      revisionAtSave: i,
    }));
    const shelfFullExisting = makeSnapshotPhoto('ex-full', 'SKU-FULL', 320, 320, 'tile-full-head', THUMB_SMALL, {
      versions: fullVersions,
    });
    const shelfFullIncoming = makeSnapshotPhoto('in-full', 'SKU-FULL', 1200, 1200, 'tile-full-new', THUMB_LARGE);

    const quotaExisting: LibraryDocumentRef = {
      id: 'ex-quota',
      title: 'SKU-QUOTA',
      width: 320,
      height: 320,
      layerCount: 1,
      thumbnail: THUMB_SMALL,
      source: {
        kind: 'handle',
        handle: { kind: 'file', name: 'SKU-QUOTA.jpg' } as unknown as FileSystemFileHandle,
      },
      addedAt: 100,
    };
    const quotaIncoming = makeSnapshotPhoto('in-quota', 'SKU-QUOTA', 1200, 1200, 'tile-quota-new', THUMB_LARGE);

    await saveProject({
      id: 'proj-refused',
      name: 'Refused Writes',
      createdAt: 10,
      updatedAt: 20,
      documents: [shelfFullExisting, quotaExisting, shelfFullIncoming, quotaIncoming],
    });
    const before = (await loadProjectStrict('proj-refused'))!;
    const pairs = await findImportUpgradeMatches({
      documents: before.documents,
      priorDocumentIds: new Set(['ex-full', 'ex-quota']),
    });
    expect(pairs).toHaveLength(2);

    const discarded: string[] = [];
    const result = await replaceProjectImportUpgrades(
      { projectId: 'proj-refused', projectCreatedAt: 10, pairs },
      {
        verifySnapshotExists: async () => true,
        ensureHandleReadable: async () => true,
        readHandleFile: async () => new File([new Uint8Array([1, 2, 3])], 'SKU-QUOTA.jpg', { type: 'image/jpeg' }),
        saveFileSnapshot: async () => {
          throw new DOMException('Quota exceeded.', 'QuotaExceededError');
        },
        discardFreshSnapshot: async receipt => { discarded.push(receipt.tileDocumentId); },
        formatStorageFailure: async () => 'This browser has no room left to save more photos.',
        isPhotoOpenInCurrentTab: () => false,
        isCloudBacked: () => false,
      },
    );

    expect(result.replacedCount).toBe(0);
    expect(result.undoReceipt).toBeNull();
    expect(result.skipped).toEqual([
      {
        existingId: 'ex-full',
        incomingId: 'in-full',
        title: 'SKU-FULL',
        reason: COPY.refusal.versionsFull,
      },
      {
        existingId: 'ex-quota',
        incomingId: 'in-quota',
        title: 'SKU-QUOTA',
        reason: 'This browser has no room left to save more photos.',
      },
    ]);

    const after = (await loadProjectStrict('proj-refused'))!;
    expect(after.documents.map(doc => [doc.id, doc.width, doc.source.kind])).toEqual(
      before.documents.map(doc => [doc.id, doc.width, doc.source.kind]),
    );
    expect(after.documents[0]!.versions).toHaveLength(MAX_DOCUMENT_VERSIONS);
    expect(await loadTileMaintenanceRecords()).toEqual([]);
  });

  it('skips a photo open in another tab without overwriting it while upgrading unlocked pairs', async () => {
    const existingOpen = makeSnapshotPhoto('ex-open', 'LOCKED-SKU', 320, 320, 'tile-open-320', THUMB_SMALL, { rating: 4 });
    const existingFree = makeSnapshotPhoto('ex-free', 'FREE-SKU', 320, 320, 'tile-free-320', THUMB_SMALL, { rating: 3 });
    const incomingOpen = makeSnapshotPhoto('in-open', 'LOCKED-SKU', 1200, 1200, 'tile-open-1200', THUMB_LARGE);
    const incomingFree = makeSnapshotPhoto('in-free', 'FREE-SKU', 1200, 1200, 'tile-free-1200', THUMB_LARGE);

    await saveProject({
      id: 'proj-locks',
      name: 'Lock Check',
      createdAt: 10,
      updatedAt: 20,
      documents: [existingOpen, existingFree, incomingOpen, incomingFree],
    });
    const before = (await loadProjectStrict('proj-locks'))!;
    const pairs = await findImportUpgradeMatches({
      documents: before.documents,
      priorDocumentIds: new Set(['ex-open', 'ex-free']),
    });

    const foreignOpenLockName = `${scopedResourceName(PROCESS_RESOURCE_NAMES.projectPhotoOpen)}:${projectPhotoLockKey('proj-locks', 'ex-open')}`;
    const heldByThisTab = new Set<string>();
    vi.stubGlobal('navigator', {
      locks: {
        request: async (
          name: string,
          optionsOrCallback: unknown,
          maybeCallback?: (lock: { name: string }) => Promise<unknown>,
        ) => {
          const callback = (typeof optionsOrCallback === 'function' ? optionsOrCallback : maybeCallback)!;
          heldByThisTab.add(name);
          try {
            return await callback({ name });
          } finally {
            heldByThisTab.delete(name);
          }
        },
        query: async () => ({
          held: [
            ...[...heldByThisTab].map(name => ({ name, mode: 'exclusive' as const, clientId: 'this-tab' })),
            { name: foreignOpenLockName, mode: 'shared' as const, clientId: 'other-tab-client' },
          ],
          pending: [],
        }),
      },
    });

    const result = await replaceProjectImportUpgrades(
      { projectId: 'proj-locks', projectCreatedAt: 10, pairs },
      {
        verifySnapshotExists: async () => true,
        isPhotoOpenInCurrentTab: () => false,
        isCloudBacked: () => false,
      },
    );

    expect(result.replacedCount).toBe(1);
    expect(result.skipped).toEqual([{
      existingId: 'ex-open',
      incomingId: 'in-open',
      title: 'LOCKED-SKU',
      reason: PROJECT_PHOTO_TAB_COPY['open-in-other-tab'],
    }]);

    const after = (await loadProjectStrict('proj-locks'))!;
    expect(after.documents.map(doc => doc.id)).toEqual(['ex-open', 'ex-free', 'in-open']);
    expect(after.documents.find(doc => doc.id === 'ex-open')).toMatchObject({
      width: 320,
      rating: 4,
      source: { kind: 'snapshot', tileDocumentId: 'tile-open-320' },
    });
    expect(after.documents.find(doc => doc.id === 'ex-free')).toMatchObject({
      width: 1200,
      rating: 3,
      source: { kind: 'snapshot', tileDocumentId: 'tile-free-1200' },
    });
  });

  it('reads and preserves minimal legacy v1 photo records without optional fields unchanged', async () => {
    const legacyV1Unmatched: LibraryDocumentRef = {
      id: 'v1-keep',
      title: 'LEGACY-UNMATCHED',
      width: 640,
      height: 480,
      layerCount: 1,
      thumbnail: null,
      source: { kind: 'snapshot', tileDocumentId: 'tile-v1-keep' },
      addedAt: 1,
    };
    const legacyV1Matched: LibraryDocumentRef = {
      id: 'v1-upgrade',
      title: 'LEGACY-SKU',
      width: 320,
      height: 240,
      layerCount: 1,
      thumbnail: null,
      source: { kind: 'snapshot', tileDocumentId: 'tile-v1-320' },
      addedAt: 2,
    };
    const incoming = makeSnapshotPhoto('in-legacy', 'LEGACY-SKU', 1280, 960, 'tile-v1-1280', null);

    await saveProject({
      id: 'proj-v1',
      name: 'Legacy Project',
      createdAt: 1,
      updatedAt: 2,
      documents: [legacyV1Unmatched, legacyV1Matched, incoming],
    });
    const loadedBefore = (await loadProjectStrict('proj-v1'))!;
    expect(loadedBefore.documents[0]).toEqual(legacyV1Unmatched);

    const pairs = await findImportUpgradeMatches({
      documents: loadedBefore.documents,
      priorDocumentIds: new Set(['v1-keep', 'v1-upgrade']),
    });
    const result = await replaceProjectImportUpgrades(
      { projectId: 'proj-v1', projectCreatedAt: 1, pairs },
      {
        verifySnapshotExists: async () => true,
        isPhotoOpenInCurrentTab: () => false,
        isCloudBacked: () => false,
        now: () => 50,
      },
    );
    expect(result.replacedCount).toBe(1);

    const afterReplace = (await loadProjectStrict('proj-v1'))!;
    expect(afterReplace.documents[0]).toEqual(legacyV1Unmatched);

    const undoResult = await undoProjectImportUpgrades(result.undoReceipt!, {
      isPhotoOpenInCurrentTab: () => false,
      isCloudBacked: () => false,
      now: () => 60,
    });
    expect(undoResult.status).toBe('undone');
    const afterUndo = (await loadProjectStrict('proj-v1'))!;
    expect(afterUndo.documents[0]).toEqual(legacyV1Unmatched);
    expect(afterUndo.documents[1]).toEqual(legacyV1Matched);
  });

  it('archives a linked handle photo into Versions on upgrade and restores the original handle source on Undo', async () => {
    const existingHandle: LibraryDocumentRef = {
      id: 'ex-handle',
      title: 'HANDLE-SKU',
      width: 320,
      height: 320,
      layerCount: 1,
      thumbnail: THUMB_SMALL,
      source: { kind: 'handle', handle: { kind: 'file', name: 'HANDLE-SKU.jpg' } as unknown as FileSystemFileHandle },
      addedAt: 10,
      rating: 3,
    };
    const incomingHandle: LibraryDocumentRef = {
      id: 'in-handle',
      title: 'HANDLE-SKU',
      width: 1000,
      height: 1000,
      layerCount: 1,
      thumbnail: THUMB_LARGE,
      source: { kind: 'handle', handle: { kind: 'file', name: 'HANDLE-SKU.jpg' } as unknown as FileSystemFileHandle },
      addedAt: 20,
    };
    await saveProject({
      id: 'proj-handle',
      name: 'Linked Handles',
      createdAt: 5,
      updatedAt: 20,
      documents: [existingHandle, incomingHandle],
    });
    const loaded = (await loadProjectStrict('proj-handle'))!;
    const pairs = await findImportUpgradeMatches({
      documents: loaded.documents,
      priorDocumentIds: new Set(['ex-handle']),
    });

    let call = 0;
    const runResult = await replaceProjectImportUpgrades(
      { projectId: 'proj-handle', projectCreatedAt: 5, pairs },
      {
        ensureHandleReadable: async () => true,
        readHandleFile: async handle => new File([new Uint8Array([1])], handle.name, { type: 'image/jpeg' }),
        saveFileSnapshot: async () => {
          call += 1;
          return call === 1
            ? { receipt: { tileDocumentId: 'staged-320', estimatedBytes: 400, fidelity: 'editable' }, width: 320, height: 320, layerCount: 1, revision: 1, thumbnail: THUMB_SMALL }
            : { receipt: { tileDocumentId: 'staged-1000', estimatedBytes: 4000, fidelity: 'editable' }, width: 1000, height: 1000, layerCount: 1, revision: 1, thumbnail: THUMB_LARGE };
        },
        verifySnapshotExists: async () => true,
        isPhotoOpenInCurrentTab: () => false,
        isCloudBacked: () => false,
        now: () => 100,
      },
    );
    expect(runResult.replacedCount).toBe(1);

    const upgraded = (await loadProjectStrict('proj-handle'))!.documents[0]!;
    expect(upgraded.source).toEqual({ kind: 'snapshot', tileDocumentId: 'staged-1000', fidelity: 'editable' });
    expect(upgraded.originalHandle).toEqual({ kind: 'file', name: 'HANDLE-SKU.jpg' });
    expect(upgraded.versions).toHaveLength(1);
    expect(upgraded.versions![0]!.tileDocumentId).toBe('staged-320');
    expect(upgraded.rating).toBe(3);

    const undone = await undoProjectImportUpgrades(runResult.undoReceipt!, {
      isPhotoOpenInCurrentTab: () => false,
      isCloudBacked: () => false,
      now: () => 200,
    });
    expect(undone.status).toBe('undone');
    const afterUndo = (await loadProjectStrict('proj-handle'))!;
    expect(afterUndo.documents).toHaveLength(2);
    expect(afterUndo.documents[0]!.source).toEqual({ kind: 'handle', handle: { kind: 'file', name: 'HANDLE-SKU.jpg' } });
    expect(afterUndo.documents[0]!.originalHandle).toBeUndefined();
    expect(afterUndo.documents[0]!.versions).toBeUndefined();
    expect(afterUndo.documents[1]!.id).toBe('in-handle');
  });

  it('skips and names photos whose head or versions changed since replacing while undoing every other photo', async () => {
    const existing = [
      makeSnapshotPhoto('ex-1', 'SKU-CROP', 320, 320, 'tile-320-1', THUMB_SMALL),
      makeSnapshotPhoto('ex-2', 'SKU-PIN', 320, 320, 'tile-320-2', THUMB_SMALL),
      makeSnapshotPhoto('ex-3', 'SKU-OPEN', 320, 320, 'tile-320-3', THUMB_SMALL),
      makeSnapshotPhoto('ex-4', 'SKU-INTACT', 320, 320, 'tile-320-4', THUMB_SMALL),
    ];
    const incoming = [
      makeSnapshotPhoto('in-1', 'SKU-CROP', 1200, 1200, 'tile-1200-1', THUMB_LARGE),
      makeSnapshotPhoto('in-2', 'SKU-PIN', 1200, 1200, 'tile-1200-2', THUMB_LARGE),
      makeSnapshotPhoto('in-3', 'SKU-OPEN', 1200, 1200, 'tile-1200-3', THUMB_LARGE),
      makeSnapshotPhoto('in-4', 'SKU-INTACT', 1200, 1200, 'tile-1200-4', THUMB_LARGE),
    ];
    await saveProject({
      id: 'proj-partial-undo',
      name: 'Partial Undo',
      createdAt: 10,
      updatedAt: 20,
      documents: [...existing, ...incoming],
    });

    const loaded = (await loadProjectStrict('proj-partial-undo'))!;
    const pairs = await findImportUpgradeMatches({
      documents: loaded.documents,
      priorDocumentIds: new Set(existing.map(doc => doc.id)),
    });
    expect(pairs).toHaveLength(4);

    const runResult = await replaceProjectImportUpgrades(
      { projectId: 'proj-partial-undo', projectCreatedAt: 10, pairs },
      {
        verifySnapshotExists: async () => true,
        isPhotoOpenInCurrentTab: () => false,
        isCloudBacked: () => false,
        now: () => 100,
      },
    );
    expect(runResult.replacedCount).toBe(4);

    // Mutate 3 of the 4 photos after replacing:
    // 1. ex-1 gets a saved crop head.
    // 2. ex-2 has its archived version pinned.
    // 3. ex-3 is opened in the editor tab.
    const afterReplace = (await loadProjectStrict('proj-partial-undo'))!;
    await saveProject({
      ...afterReplace,
      updatedAt: 150,
      documents: afterReplace.documents.map(doc => {
        if (doc.id === 'ex-1') {
          return {
            ...doc,
            width: 900,
            height: 900,
            revisionAtAdd: 9,
            source: { kind: 'snapshot', tileDocumentId: 'tile-cropped-900', fidelity: 'editable' },
            versions: [
              ...(doc.versions ?? []),
              { id: 'ver-crop', tileDocumentId: 'tile-1200-1', savedAt: 140, estimatedBytes: 1000, revisionAtSave: 1 },
            ],
          };
        }
        if (doc.id === 'ex-2') {
          return {
            ...doc,
            versions: (doc.versions ?? []).map(version => ({ ...version, pinned: true })),
          };
        }
        return doc;
      }),
    });

    const undoResult = await undoProjectImportUpgrades(runResult.undoReceipt!, {
      isPhotoOpenInCurrentTab: (_projectId, refId) => refId === 'ex-3',
      isCloudBacked: () => false,
      now: () => 200,
    });
    expect(undoResult).toMatchObject({
      status: 'undone',
      restoredCount: 1,
      skippedTitles: ['SKU-CROP', 'SKU-PIN'],
      openTitles: ['SKU-OPEN'],
    });
    if (undoResult.status !== 'undone') throw new Error('Expected partial undo');

    const summary = COPY.undoneSummary(undoResult.restoredCount, undoResult.skippedTitles, false, undoResult.openTitles);
    expect(summary).toContain('2 photos were changed after the replace and were left as they are');
    expect(summary).toContain('1 photo is open in the editor and was left as it is (“SKU-OPEN”).');
    expect(summary).toContain('“SKU-CROP”');
    expect(summary).toContain('“SKU-PIN”');
    expect(summary).toContain('“SKU-OPEN”');

    const afterUndo = (await loadProjectStrict('proj-partial-undo'))!;
    // 4 existing + 1 restored incoming tile (in-4) = 5 documents; in-1..in-3 remain merged in ex-1..ex-3.
    expect(afterUndo.documents.map(doc => doc.id)).toEqual(['ex-1', 'ex-2', 'ex-3', 'ex-4', 'in-4']);
    expect(afterUndo.documents.find(doc => doc.id === 'ex-1')!.source)
      .toEqual({ kind: 'snapshot', tileDocumentId: 'tile-cropped-900', fidelity: 'editable' });
    expect(afterUndo.documents.find(doc => doc.id === 'ex-2')!.source)
      .toEqual({ kind: 'snapshot', tileDocumentId: 'tile-1200-2', fidelity: 'editable' });
    expect(afterUndo.documents.find(doc => doc.id === 'ex-3')!.source)
      .toEqual({ kind: 'snapshot', tileDocumentId: 'tile-1200-3', fidelity: 'editable' });
    expect(afterUndo.documents.find(doc => doc.id === 'ex-4')).toMatchObject({
      width: 320,
      height: 320,
      source: { kind: 'snapshot', tileDocumentId: 'tile-320-4', fidelity: 'editable' },
    });
    expect(afterUndo.documents.find(doc => doc.id === 'ex-4')!.versions).toBeUndefined();
    expect(afterUndo.documents.find(doc => doc.id === 'ex-4')!.replacedSource).toBeUndefined();
    expect(await loadTileMaintenanceRecords()).toEqual([]);
  });

  it('restores only the head, added version entry, and removed tile on Undo so later ratings, flags, renames, colour labels, and product details survive', async () => {
    const priorVersion: LibraryDocumentVersion = {
      id: 'v-earlier',
      tileDocumentId: 'tile-v0',
      savedAt: 5,
      estimatedBytes: 200,
      revisionAtSave: 0,
    };
    const existing = makeSnapshotPhoto('ex-meta', 'OLD-NAME', 320, 320, 'tile-320-meta', THUMB_SMALL, {
      rating: 2,
      versions: [priorVersion],
    });
    const incoming = makeSnapshotPhoto('in-meta', 'OLD-NAME', 1200, 1200, 'tile-1200-meta', THUMB_LARGE);

    await saveProject({
      id: 'proj-meta-undo',
      name: 'Metadata Survival',
      createdAt: 10,
      updatedAt: 20,
      documents: [existing, incoming],
    });

    const loaded = (await loadProjectStrict('proj-meta-undo'))!;
    const pairs = await findImportUpgradeMatches({
      documents: loaded.documents,
      priorDocumentIds: new Set(['ex-meta']),
    });
    const runResult = await replaceProjectImportUpgrades(
      { projectId: 'proj-meta-undo', projectCreatedAt: 10, pairs },
      {
        verifySnapshotExists: async () => true,
        isPhotoOpenInCurrentTab: () => false,
        isCloudBacked: () => false,
        now: () => 100,
      },
    );
    expect(runResult.replacedCount).toBe(1);
    // Ensure the receipt never retains a full copy of the prior existing record.
    expect('priorExistingRef' in runResult.undoReceipt!.entries[0]!).toBe(false);

    // Edit metadata (rating, flag, rename, colour label, product details) AFTER the replace.
    const afterReplace = (await loadProjectStrict('proj-meta-undo'))!;
    await saveProject({
      ...afterReplace,
      updatedAt: 140,
      documents: afterReplace.documents.map(doc =>
        doc.id === 'ex-meta'
          ? ({
              ...doc,
              title: 'RENAMED-AFTER-REPLACE',
              rating: 5,
              flag: 'pick' as const,
              colorLabel: 'green',
              product: { sku: 'NEW-SKU-99', title: 'Locker Unit 99' },
            } as LibraryDocumentRef)
          : doc),
    });

    const undoResult = await undoProjectImportUpgrades(runResult.undoReceipt!, {
      isPhotoOpenInCurrentTab: () => false,
      isCloudBacked: () => false,
      now: () => 200,
    });
    expect(undoResult).toMatchObject({
      status: 'undone',
      restoredCount: 1,
      skippedTitles: [],
    });

    const afterUndo = (await loadProjectStrict('proj-meta-undo'))!;
    expect(afterUndo.documents.map(doc => doc.id)).toEqual(['ex-meta', 'in-meta']);
    const restored = afterUndo.documents[0]! as LibraryDocumentRef & Record<string, unknown>;
    expect(restored.source).toEqual({ kind: 'snapshot', tileDocumentId: 'tile-320-meta', fidelity: 'editable' });
    expect(restored.width).toBe(320);
    expect(restored.height).toBe(320);
    expect(restored.versions).toEqual([priorVersion]);
    expect(restored.replacedSource).toBeUndefined();
    // Every later metadata edit survived Undo.
    expect(restored.title).toBe('RENAMED-AFTER-REPLACE');
    expect(restored.rating).toBe(5);
    expect(restored.flag).toBe('pick');
    expect(restored.colorLabel).toBe('green');
    expect(restored.product).toEqual({ sku: 'NEW-SKU-99', title: 'Locker Unit 99' });
    expect(await loadTileMaintenanceRecords()).toEqual([]);
  });

  it('recovers exact version shelf order, count, and pinned flags on Undo after an intervening Versions restore', async () => {
    const existing = makeSnapshotPhoto('ex-order', 'SKU-SHELF', 320, 320, 'tile-head-before-restore', THUMB_SMALL, {
      versions: [
        { id: 'ver-oldest', tileDocumentId: 'tile-oldest', savedAt: 10, estimatedBytes: 100, revisionAtSave: 1 },
        { id: 'ver-pinned', tileDocumentId: 'tile-pinned', savedAt: 20, estimatedBytes: 100, revisionAtSave: 2, pinned: true },
        { id: 'ver-recent', tileDocumentId: 'tile-recent', savedAt: 40, estimatedBytes: 100, revisionAtSave: 3 },
      ],
    });
    await saveProject({
      id: 'proj-shelf-order',
      name: 'Shelf Order',
      createdAt: 10,
      updatedAt: 50,
      documents: [existing],
    });

    // Restore ver-oldest at savedAt=60 so the first slot now holds ver-restored-out (savedAt=60) ahead of savedAt=20 and 40.
    vi.spyOn(snapshots, 'loadProjectDocumentFittedComposite').mockResolvedValueOnce({
      pixels: { width: 1, height: 1, data: new Uint8Array([1, 2, 3, 255]) },
      sourceWidth: 1,
      sourceHeight: 1,
    });
    const restoredStep = await restoreProjectDocumentVersion(
      'proj-shelf-order',
      'ex-order',
      'ver-oldest',
      'ver-restored-out',
      60,
    );
    expect(restoredStep.status).toBe('changed');

    const withIncoming = (await loadProjectStrict('proj-shelf-order'))!;
    const preReplaceRef = withIncoming.documents[0]!;
    const beforeSummary = (preReplaceRef.versions ?? []).map(version => ({
      id: version.id,
      pinned: Boolean(version.pinned),
    }));
    expect(beforeSummary).toEqual([
      { id: 'ver-restored-out', pinned: false },
      { id: 'ver-pinned', pinned: true },
      { id: 'ver-recent', pinned: false },
    ]);

    const incoming = makeSnapshotPhoto('in-order', 'SKU-SHELF', 1200, 1200, 'tile-1200-order', THUMB_LARGE);
    await saveProject({
      ...withIncoming,
      updatedAt: 70,
      documents: [...withIncoming.documents, incoming],
    });

    const loaded = (await loadProjectStrict('proj-shelf-order'))!;
    const pairs = await findImportUpgradeMatches({
      documents: loaded.documents,
      priorDocumentIds: new Set(['ex-order']),
    });
    expect(pairs).toHaveLength(1);

    const runResult = await replaceProjectImportUpgrades(
      { projectId: 'proj-shelf-order', projectCreatedAt: 10, pairs },
      {
        verifySnapshotExists: async () => true,
        isPhotoOpenInCurrentTab: () => false,
        isCloudBacked: () => false,
        now: () => 100,
      },
    );
    expect(runResult.replacedCount).toBe(1);

    // Confirm replace re-sorted chronologically so Undo genuinely has to restore the pre-replace shelf order.
    const afterReplaceRef = (await loadProjectStrict('proj-shelf-order'))!.documents[0]!;
    expect(afterReplaceRef.versions!.slice(0, 3).map(version => version.id)).toEqual([
      'ver-pinned',
      'ver-recent',
      'ver-restored-out',
    ]);

    const undoResult = await undoProjectImportUpgrades(runResult.undoReceipt!, {
      isPhotoOpenInCurrentTab: () => false,
      isCloudBacked: () => false,
      now: () => 200,
    });
    expect(undoResult).toMatchObject({ status: 'undone', restoredCount: 1, skippedTitles: [] });

    const afterUndoRef = (await loadProjectStrict('proj-shelf-order'))!.documents.find(doc => doc.id === 'ex-order')!;
    expect(afterUndoRef.versions).toHaveLength(beforeSummary.length);
    expect((afterUndoRef.versions ?? []).map(version => ({
      id: version.id,
      pinned: Boolean(version.pinned),
    }))).toEqual(beforeSummary);
    expect(await loadTileMaintenanceRecords()).toEqual([]);
  });

  it('skips a photo with more than 127 pinned versions with a plain reason and leaves both photos untouched without truncating priorVersionIds', async () => {
    const makePinnedVersions = (prefix: string, count: number): LibraryDocumentVersion[] =>
      Array.from({ length: count }, (_, index) => ({
        id: `${prefix}-pin-${index + 1}`,
        tileDocumentId: `${prefix}-tile-${index + 1}`,
        savedAt: index + 1,
        estimatedBytes: 64,
        revisionAtSave: 1,
        pinned: true,
      }));

    const overCapExisting = makeSnapshotPhoto('ex-128', 'SKU-OVER-128', 320, 320, 'tile-ex-128', THUMB_SMALL, {
      rating: 4,
      versions: makePinnedVersions('over', 128),
    });
    const exactCapExisting = makeSnapshotPhoto('ex-127', 'SKU-AT-127', 320, 320, 'tile-ex-127', THUMB_SMALL, {
      versions: makePinnedVersions('at', 127),
    });
    const overCapIncoming = makeSnapshotPhoto('in-128', 'SKU-OVER-128', 1200, 1200, 'tile-in-128', THUMB_LARGE);
    const exactCapIncoming = makeSnapshotPhoto('in-127', 'SKU-AT-127', 1200, 1200, 'tile-in-127', THUMB_LARGE);

    await saveProject({
      id: 'proj-pinned-cap',
      name: 'Pinned Version Cap',
      createdAt: 10,
      updatedAt: 20,
      documents: [overCapExisting, exactCapExisting, overCapIncoming, exactCapIncoming],
    });

    const before = (await loadProjectStrict('proj-pinned-cap'))!;
    const beforeOverExisting = structuredClone(before.documents.find(doc => doc.id === 'ex-128')!);
    const beforeOverIncoming = structuredClone(before.documents.find(doc => doc.id === 'in-128')!);

    const pairs = await findImportUpgradeMatches({
      documents: before.documents,
      priorDocumentIds: new Set(['ex-128', 'ex-127']),
    });
    expect(pairs).toHaveLength(2);

    const runResult = await replaceProjectImportUpgrades(
      { projectId: 'proj-pinned-cap', projectCreatedAt: 10, pairs },
      {
        verifySnapshotExists: async () => true,
        isPhotoOpenInCurrentTab: () => false,
        isCloudBacked: () => false,
        now: () => 500,
      },
    );

    expect(runResult.replacedCount).toBe(1);
    expect(runResult.skipped).toEqual([
      {
        existingId: 'ex-128',
        incomingId: 'in-128',
        title: 'SKU-OVER-128',
        reason: COPY.refusal.tooManyPinnedVersions,
      },
    ]);
    expect(COPY.replacedSummary(runResult.replacedCount, runResult.skipped, false))
      .toContain('This photo has too many pinned versions to replace safely');

    const after = (await loadProjectStrict('proj-pinned-cap'))!;
    expect(after.documents.map(doc => doc.id)).toEqual(['ex-128', 'ex-127', 'in-128']);
    expect(after.documents.find(doc => doc.id === 'ex-128')).toEqual(beforeOverExisting);
    expect(after.documents.find(doc => doc.id === 'in-128')).toEqual(beforeOverIncoming);

    // At 127 prior versions, archiving the pre-replace head reaches the exact 128 bound with zero truncation.
    const upgraded127 = after.documents.find(doc => doc.id === 'ex-127')!;
    expect(upgraded127.versions).toHaveLength(128);
    expect(upgraded127.replacedSource?.priorVersionIds).toHaveLength(128);
    expect(await loadTileMaintenanceRecords()).toEqual([]);
  });

  it('refuses replacing a photo already at the 128-epoch replacement limit with the plain too-many-versions reason instead of generic changed', async () => {
    const atEpoch128 = makeSnapshotPhoto('ex-ep-128', 'SKU-EPOCH-128', 800, 800, 'tile-ep-128', THUMB_SMALL, {
      versions: [{ id: 'ver-anchor-0', tileDocumentId: 'tile-v0', savedAt: 1, estimatedBytes: 64, revisionAtSave: 1 }],
      replacedSource: {
        tileDocumentId: 'tile-ep-128',
        archivedVersionId: 'ver-anchor-0',
        priorVersionIds: ['ver-anchor-0'],
        lineage: {
          activeEpoch: 128,
          maxEpoch: 128,
          epochs: [['ver-anchor-0', 0]],
        },
      },
    });
    const atEpoch127 = makeSnapshotPhoto('ex-ep-127', 'SKU-EPOCH-127', 800, 800, 'tile-ep-127', THUMB_SMALL, {
      versions: [{ id: 'ver-anchor-127', tileDocumentId: 'tile-v0-127', savedAt: 1, estimatedBytes: 64, revisionAtSave: 1 }],
      replacedSource: {
        tileDocumentId: 'tile-ep-127',
        archivedVersionId: 'ver-anchor-127',
        priorVersionIds: ['ver-anchor-127'],
        lineage: {
          activeEpoch: 127,
          maxEpoch: 127,
          epochs: [['ver-anchor-127', 0]],
        },
      },
    });
    const incoming128 = makeSnapshotPhoto('in-ep-128', 'SKU-EPOCH-128', 1600, 1600, 'tile-in-ep-128', THUMB_LARGE);
    const incoming127 = makeSnapshotPhoto('in-ep-127', 'SKU-EPOCH-127', 1600, 1600, 'tile-in-ep-127', THUMB_LARGE);

    await saveProject({
      id: 'proj-epoch-cap',
      name: 'Epoch Cap',
      createdAt: 10,
      updatedAt: 20,
      documents: [atEpoch128, atEpoch127, incoming128, incoming127],
    });

    const before = (await loadProjectStrict('proj-epoch-cap'))!;
    const beforeExisting128 = structuredClone(before.documents.find(doc => doc.id === 'ex-ep-128')!);
    const beforeIncoming128 = structuredClone(before.documents.find(doc => doc.id === 'in-ep-128')!);

    const pairs = await findImportUpgradeMatches({
      documents: before.documents,
      priorDocumentIds: new Set(['ex-ep-128', 'ex-ep-127']),
    });
    expect(pairs).toHaveLength(2);

    const runResult = await replaceProjectImportUpgrades(
      { projectId: 'proj-epoch-cap', projectCreatedAt: 10, pairs },
      {
        verifySnapshotExists: async () => true,
        isPhotoOpenInCurrentTab: () => false,
        isCloudBacked: () => false,
        now: () => 600,
      },
    );

    expect(runResult.replacedCount).toBe(1);
    expect(runResult.skipped).toEqual([
      {
        existingId: 'ex-ep-128',
        incomingId: 'in-ep-128',
        title: 'SKU-EPOCH-128',
        reason: COPY.refusal.tooManyPinnedVersions,
      },
    ]);

    const after = (await loadProjectStrict('proj-epoch-cap'))!;
    expect(after.documents.find(doc => doc.id === 'ex-ep-128')).toEqual(beforeExisting128);
    expect(after.documents.find(doc => doc.id === 'in-ep-128')).toEqual(beforeIncoming128);
    expect(after.documents.find(doc => doc.id === 'ex-ep-127')?.replacedSource?.lineage?.maxEpoch).toBe(128);
    expect(await loadTileMaintenanceRecords()).toEqual([]);
  });

  it('preserves product and productFamily on replace and leaves post-replace product list matches, Clear Product Details, and family overrides untouched on Undo Replace', async () => {
    const existingMatched = makeSnapshotPhoto('ex-clear', '3705D-GY', 320, 320, 'tile-320-clear', THUMB_SMALL, {
      product: { sku: '3705D-GY', handle: 'mailbox-3705d-gray', title: '4C Horizontal Mailbox - Gray', imagePosition: 1 },
      productFamily: { kind: 'family', id: 'stem:mailbox', label: 'Mailboxes' },
    });
    const existingUnmatched = makeSnapshotPhoto('ex-match', '3706D-TN', 320, 320, 'tile-320-match', THUMB_SMALL);
    const incomingClear = makeSnapshotPhoto('in-clear', '3705D-GY', 1000, 1000, 'tile-1000-clear', THUMB_LARGE, {
      revisionAtAdd: 2,
    });
    const incomingMatch = makeSnapshotPhoto('in-match', '3706D-TN', 1000, 1000, 'tile-1000-match', THUMB_LARGE, {
      revisionAtAdd: 2,
    });

    await saveProject({
      id: 'proj-product-compose',
      name: 'Mailboxes',
      createdAt: 40,
      updatedAt: 80,
      documents: [existingMatched, existingUnmatched, incomingClear, incomingMatch],
    });
    const before = (await loadProjectStrict('proj-product-compose'))!;
    useLibraryStore.setState({ projects: [before] });

    const pairs = await findImportUpgradeMatches({
      documents: before.documents,
      priorDocumentIds: new Set(['ex-clear', 'ex-match']),
    });
    expect(pairs).toHaveLength(2);

    const replaced = await replaceProjectImportUpgrades(
      { projectId: 'proj-product-compose', projectCreatedAt: 40, pairs },
      {
        verifySnapshotExists: async () => true,
        isPhotoOpenInCurrentTab: () => false,
        isCloudBacked: () => false,
        now: () => 200,
      },
    );
    expect(replaced.replacedCount).toBe(2);

    const afterReplace = (await loadProjectStrict('proj-product-compose'))!;
    expect(afterReplace.documents.find(doc => doc.id === 'ex-clear')!.product).toEqual({
      sku: '3705D-GY',
      handle: 'mailbox-3705d-gray',
      title: '4C Horizontal Mailbox - Gray',
      imagePosition: 1,
    });
    expect(afterReplace.documents.find(doc => doc.id === 'ex-clear')!.productFamily).toEqual({
      kind: 'family',
      id: 'stem:mailbox',
      label: 'Mailboxes',
    });

    // Clear Product Details on ex-clear, Match to a Product List on ex-match, and update productFamily on both.
    const cleared = await clearProjectProductDetails('proj-product-compose', ['ex-clear']);
    expect(cleared.result.status).toBe('changed');
    const matched = await saveProjectProductListMatches('proj-product-compose', 40, [
      {
        photoId: 'ex-match',
        product: { sku: '3706D-TN', title: '4C Horizontal Mailbox - Tan', imagePosition: 2 },
      },
    ]);
    expect(matched.result.status).toBe('changed');
    const familyUpdated = await useLibraryStore.getState().setDocumentsProductFamily('proj-product-compose', [
      { refId: 'ex-clear', productFamily: { kind: 'loose' } },
      { refId: 'ex-match', productFamily: { kind: 'family', id: 'manual:tan', label: 'Tan Units' } },
    ]);
    expect(familyUpdated.status).toBe('changed');

    // Undo Replace reverts heads and restores removed incoming tiles without touching product or productFamily.
    const undone = await undoProjectImportUpgrades(replaced.undoReceipt!, {
      isPhotoOpenInCurrentTab: () => false,
      isCloudBacked: () => false,
      now: () => 300,
    });
    expect(undone.status).toBe('undone');
    if (undone.status === 'undone') {
      expect(undone.restoredCount).toBe(2);
    }

    const afterUndo = (await loadProjectStrict('proj-product-compose'))!;
    const clearDoc = afterUndo.documents.find(doc => doc.id === 'ex-clear')!;
    const matchDoc = afterUndo.documents.find(doc => doc.id === 'ex-match')!;
    expect(clearDoc.width).toBe(320);
    expect(clearDoc.product).toBeUndefined();
    expect('product' in clearDoc).toBe(false);
    expect(clearDoc.productFamily).toEqual({ kind: 'loose' });
    expect(clearDoc.replacedSource).toBeUndefined();

    expect(matchDoc.width).toBe(320);
    expect(matchDoc.product).toEqual({ sku: '3706D-TN', title: '4C Horizontal Mailbox - Tan', imagePosition: 2 });
    expect(matchDoc.productFamily).toEqual({ kind: 'family', id: 'manual:tan', label: 'Tan Units' });
    expect(matchDoc.replacedSource).toBeUndefined();
  });

  it('stamps fresh hashes computed from the bytes actually read during handle replacement rather than stale cached hashes', async () => {
    const oldHandle = { kind: 'file', name: 'STALE-SKU.jpg' } as unknown as FileSystemFileHandle;
    const newHandle = { kind: 'file', name: 'STALE-SKU.png' } as unknown as FileSystemFileHandle;
    const staleOldHash = '11'.repeat(32);
    const staleNewHash = '22'.repeat(32);
    const freshOldBytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    const freshNewBytes = new Uint8Array([9, 10, 11, 12, 13, 14, 15, 16]);
    const freshOldFile = new File([freshOldBytes], 'STALE-SKU.jpg', { type: 'image/jpeg' });
    const freshNewFile = new File([freshNewBytes], 'STALE-SKU.png', { type: 'image/png' });
    const { sha256Blob } = await import('@/lib/automation/core/digest');
    const expectedOldHash = await sha256Blob(freshOldFile);
    const expectedNewHash = await sha256Blob(freshNewFile);

    const existing: LibraryDocumentRef = {
      id: 'ex-stale',
      title: 'STALE-SKU',
      width: 320,
      height: 320,
      layerCount: 1,
      thumbnail: THUMB_SMALL,
      source: { kind: 'handle', handle: oldHandle },
      addedAt: 100,
      sourceByteHash: staleOldHash,
    };
    const incoming: LibraryDocumentRef = {
      id: 'in-stale',
      title: 'STALE-SKU',
      width: 1200,
      height: 1200,
      layerCount: 1,
      thumbnail: THUMB_LARGE,
      source: { kind: 'handle', handle: newHandle },
      addedAt: 200,
      sourceByteHash: staleNewHash,
    };

    await saveProject({
      id: 'proj-stale-hash',
      name: 'Stale Hash Project',
      createdAt: 10,
      updatedAt: 20,
      documents: [existing, incoming],
    });
    const before = (await loadProjectStrict('proj-stale-hash'))!;
    const pairs = await findImportUpgradeMatches({
      documents: before.documents,
      priorDocumentIds: new Set(['ex-stale']),
    });
    expect(pairs).toHaveLength(1);

    const runResult = await replaceProjectImportUpgrades(
      { projectId: 'proj-stale-hash', projectCreatedAt: 10, pairs },
      {
        verifySnapshotExists: async () => true,
        ensureHandleReadable: async () => true,
        readHandleFile: async (handle) => (handle.name === 'STALE-SKU.jpg' ? freshOldFile : freshNewFile),
        saveFileSnapshot: async (file) => ({
          receipt: {
            tileDocumentId: file === freshOldFile ? 'tile-old-fresh' : 'tile-new-fresh',
            estimatedBytes: 1024,
            fidelity: 'editable',
          },
          width: file === freshOldFile ? 320 : 1200,
          height: file === freshOldFile ? 320 : 1200,
          layerCount: 1,
          revision: 1,
          thumbnail: file === freshOldFile ? THUMB_SMALL : THUMB_LARGE,
          sourceByteHash: file === freshOldFile ? expectedOldHash : expectedNewHash,
        }),
        isPhotoOpenInCurrentTab: () => false,
        isCloudBacked: () => false,
        now: () => 500,
      },
    );

    expect(runResult.replacedCount).toBe(1);
    const after = (await loadProjectStrict('proj-stale-hash'))!;
    const upgraded = after.documents[0]!;
    expect(upgraded.sourceByteHash).toBe(expectedNewHash);
    expect(upgraded.sourceByteHash).not.toBe(staleNewHash);
    expect(upgraded.versions?.[0]?.sourceByteHash).toBe(expectedOldHash);
    expect(upgraded.versions?.[0]?.sourceByteHash).not.toBe(staleOldHash);
  });

  it('reports open-in-editor truthfully during partial Undo and returns a remaining receipt for the open photo', async () => {
    const ex1 = makeSnapshotPhoto('ex-1', 'SKU-A', 320, 320, 'tile-a-320', THUMB_SMALL);
    const ex2 = makeSnapshotPhoto('ex-2', 'SKU-B', 320, 320, 'tile-b-320', THUMB_SMALL);
    const in1 = makeSnapshotPhoto('in-1', 'SKU-A', 1200, 1200, 'tile-a-1200', THUMB_LARGE);
    const in2 = makeSnapshotPhoto('in-2', 'SKU-B', 1200, 1200, 'tile-b-1200', THUMB_LARGE);
    await saveProject({
      id: 'proj-partial-undo',
      name: 'Partial Undo',
      createdAt: 10,
      updatedAt: 20,
      documents: [ex1, ex2, in1, in2],
    });
    const before = (await loadProjectStrict('proj-partial-undo'))!;
    const pairs = await findImportUpgradeMatches({
      documents: before.documents,
      priorDocumentIds: new Set(['ex-1', 'ex-2']),
      evaluateVisualMismatches: async candidates => new Map(candidates.map(p => [p.existingId, false])),
    });
    const replaced = await replaceProjectImportUpgrades(
      { projectId: 'proj-partial-undo', projectCreatedAt: 10, pairs },
      { verifySnapshotExists: async () => true, isPhotoOpenInCurrentTab: () => false, isCloudBacked: () => false, now: () => 200 },
    );
    expect(replaced.replacedCount).toBe(2);
    expect(replaced.undoReceipt).not.toBeNull();

    // Photo ex-2 is unchanged, merely open in the editor during Undo.
    const firstUndo = await undoProjectImportUpgrades(replaced.undoReceipt!, {
      isPhotoOpenInCurrentTab: (_projectId, refId) => refId === 'ex-2',
      isCloudBacked: () => false,
      now: () => 300,
    });
    expect(firstUndo.status).toBe('undone');
    if (firstUndo.status !== 'undone') return;
    expect(firstUndo.restoredCount).toBe(1);
    expect(firstUndo.skippedTitles).toEqual([]);
    expect(firstUndo.openTitles).toEqual(['SKU-B']);
    expect(firstUndo.remainingReceipt?.entries.map(entry => entry.existingId)).toEqual(['ex-2']);

    // Closing ex-2 and undoing the remaining receipt restores SKU-B as well.
    const secondUndo = await undoProjectImportUpgrades(firstUndo.remainingReceipt!, {
      isPhotoOpenInCurrentTab: () => false,
      isCloudBacked: () => false,
      now: () => 400,
    });
    expect(secondUndo.status).toBe('undone');
    if (secondUndo.status !== 'undone') return;
    expect(secondUndo.restoredCount).toBe(1);
    expect(secondUndo.skippedTitles).toEqual([]);
    expect(secondUndo.openTitles).toEqual([]);
    expect(secondUndo.remainingReceipt).toBeNull();

    const finalProject = (await loadProjectStrict('proj-partial-undo'))!;
    expect(finalProject.documents.map(doc => doc.id)).toEqual(['ex-1', 'ex-2', 'in-1', 'in-2']);
    expect(finalProject.documents[0]!.width).toBe(320);
    expect(finalProject.documents[1]!.width).toBe(320);
  });
});
