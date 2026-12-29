import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';

const store = vi.hoisted(() => ({ held: 0, deleted: [] as string[] }));
vi.mock('./projectGridDerivativeStore', () => ({
  deleteGridDerivative: async (id: string) => { store.deleted.push(id); },
  clearGridDerivatives: async () => { const held = store.held; store.held = 0; return held; },
}));
const estimate = vi.hoisted(() => vi.fn());
vi.mock('./storageUsage', async (original) => ({ ...await original<object>(), estimateBrowserStorage: estimate }));

const GiB = 1024 * 1024 * 1024;

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  store.held = 0;
  store.deleted = [];
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function photo() {
  const layer = createRasterLayer({ name: 'p', width: 2, height: 2 });
  const document = createDocument({ name: 'p', width: 2, height: 2, layers: [layer], activeLayerId: layer.id });
  const composite = { width: 2, height: 2, data: new Uint8Array(16).map((_, index) => index * 13) };
  return { document, composite, readLayerPixels: () => composite, readMaskPixels: () => null };
}

describe('photos taken out by Undo', () => {
  /** One stored photo that Undo took out of its project, in a window that is not this one. */
  async function takenOut() {
    const { loadTileMaintenanceRecords, removeProjectDocumentsWithTileIntegrity, saveProject } = await import('./libraryDb');
    const documents = await import('./projectDocuments');
    estimate.mockResolvedValue({ quotaBytes: 10 * GiB, usageBytes: GiB });
    await documents.saveProjectDocumentSnapshotAtIdV1(photo(), 'library-doc-out');
    await saveProject({ id: 'p', name: 'p', createdAt: 1, updatedAt: 1, documents: [{ id: 'out', title: 'out', width: 2, height: 2, layerCount: 1,
      thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: 'library-doc-out' } }] });
    await removeProjectDocumentsWithTileIntegrity('p', ['out'], 2, Date.now(), undefined, 86_400_000);
    const stored = async () => Boolean((await documents.loadProjectDocumentSnapshotHeaders(['library-doc-out'])).get('library-doc-out'));
    expect(await stored()).toBe(true);
    return { ...documents, loadTileMaintenanceRecords, stored };
  }

  it('make room for a photo that would not fit', async () => {
    const { saveProjectDocumentSnapshotAtIdV1 } = await takenOut();
    estimate.mockImplementation(async () => ({ quotaBytes: 10 * GiB, usageBytes: store.deleted.includes('library-doc-out') ? GiB : 10 * GiB }));
    await expect(saveProjectDocumentSnapshotAtIdV1(photo(), 'library-doc-next')).resolves.toMatchObject({ tileDocumentId: 'library-doc-next' });
  });

  it('are refused as room, not asked for again and again, when they cannot be deleted', async () => {
    const { ProjectSnapshotCapacityError, assessProjectSnapshotCapacity, saveProjectDocumentSnapshotAtIdV1 } = await takenOut();
    estimate.mockResolvedValue({ quotaBytes: 10 * GiB, usageBytes: 10 * GiB });
    const { IndexedDbTileStore } = await import('@/lib/platform/tileStore');
    const remove = vi.spyOn(IndexedDbTileStore.prototype, 'deleteDocuments').mockRejectedValue(new Error('Busy.'));
    expect((await assessProjectSnapshotCapacity(photo().document, 'editable')).decision).toBe('blocked');
    await expect(saveProjectDocumentSnapshotAtIdV1(photo(), 'library-doc-next')).rejects.toBeInstanceOf(ProjectSnapshotCapacityError);
    expect(remove).toHaveBeenCalledTimes(2);
    remove.mockRestore();
  });

  it('go when the app starts, but not while another window can still bring them back', async () => {
    const { holdRedoPhotos, reconcileProjectDocumentTileIntegrity, stored } = await takenOut();
    const held: { name: string }[] = [];
    vi.stubGlobal('navigator', { locks: {
      query: async () => ({ held: [...held] }),
      request: async (name: string, ...rest: unknown[]) => {
        const lock = { name };
        held.push(lock);
        try { return await (rest.at(-1) as () => unknown)(); } finally { held.splice(held.indexOf(lock), 1); }
      },
    } });
    const otherWindowCloses = await holdRedoPhotos();
    await reconcileProjectDocumentTileIntegrity();
    expect(await stored()).toBe(true);
    otherWindowCloses();
    await vi.waitFor(() => expect(held).toEqual([]));
    await reconcileProjectDocumentTileIntegrity();
    expect(await stored()).toBe(false);
  });
});

describe('kept grid previews and photo storage', () => {
  it('give their space back before a photo save is refused for space', async () => {
    // Full until the previews (200 MB) are cleared.
    store.held = 200 * 1024 * 1024;
    estimate.mockImplementation(async () => ({ quotaBytes: 10 * GiB, usageBytes: store.held > 0 ? 10 * GiB : GiB }));
    const { saveProjectDocumentSnapshotAtIdV1 } = await import('./projectDocuments');

    await expect(saveProjectDocumentSnapshotAtIdV1(photo(), 'library-doc-saved')).resolves.toMatchObject({ tileDocumentId: 'library-doc-saved' });
    expect(store.held).toBe(0);
  });

  it('still refuse a save that is short of space with no previews kept', async () => {
    estimate.mockResolvedValue({ quotaBytes: 10 * GiB, usageBytes: 10 * GiB });
    const { ProjectSnapshotCapacityError, saveProjectDocumentSnapshotAtIdV1 } = await import('./projectDocuments');
    await expect(saveProjectDocumentSnapshotAtIdV1(photo(), 'library-doc-refused')).rejects.toBeInstanceOf(ProjectSnapshotCapacityError);
  });

  it('give their space back when the browser itself refuses the write for space', async () => {
    store.held = 50 * 1024 * 1024;
    estimate.mockResolvedValue({ quotaBytes: 10 * GiB, usageBytes: GiB });
    const { IndexedDbTileStore } = await import('@/lib/platform/tileStore');
    const original = IndexedDbTileStore.prototype.saveCasDocument;
    const save = vi.spyOn(IndexedDbTileStore.prototype, 'saveCasDocument')
      .mockImplementationOnce(async () => { throw new DOMException('full', 'QuotaExceededError'); })
      .mockImplementation(function (this: InstanceType<typeof IndexedDbTileStore>, ...args) { return original.apply(this, args); });
    const { saveProjectDocumentSnapshotAtIdV1 } = await import('./projectDocuments');

    await expect(saveProjectDocumentSnapshotAtIdV1(photo(), 'library-doc-retried')).resolves.toMatchObject({ tileDocumentId: 'library-doc-retried' });
    expect(save).toHaveBeenCalledTimes(2);
    expect(store.held).toBe(0);
    save.mockRestore();
  });

  it('are deleted with their snapshot, on the strict delete and in a project deletion drain', async () => {
    estimate.mockResolvedValue(null);
    const { deleteProjectDocumentSnapshotStrict, withProjectSnapshotDeletionQueue } = await import('./projectDocuments');
    await deleteProjectDocumentSnapshotStrict('gone');
    await withProjectSnapshotDeletionQueue(async (deleteNow) => { await deleteNow(['drained']); });
    expect(store.deleted).toEqual(['gone', 'drained']);
  });
});
