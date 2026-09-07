import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

beforeEach(() => { vi.resetModules(); vi.stubGlobal('indexedDB', new IDBFactory()); });
afterEach(() => { vi.doUnmock('./libraryMaintenance'); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('deferred Library maintenance residency', () => {
  it('does not import maintenance on an empty Hub or a project with no tile inventory', async () => {
    const imported = vi.fn(() => { throw new Error('Deferred maintenance must remain unloaded'); });
    vi.doMock('./libraryMaintenance', imported);
    const library = await import('./libraryDb');
    for (const populated of [false, true]) {
      if (populated) await library.saveProject({ id: 'project', name: 'Project', createdAt: 1, updatedAt: 1, documents: [] });
      expect(await library.loadPendingProjectSeriesCleanupV1()).toEqual([]);
      expect(await library.reconcileTileIntegrity([])).toEqual({ referencedTileIds: [], missingReferencedTileIds: [], orphanTileIds: [], corruptMaintenanceRecords: 0 });
      expect(await library.claimTileDeletion('empty-hub')).toBeNull();
    }
    expect(imported).not.toHaveBeenCalled();
  });

  it('loads maintenance when actual project references need reconciliation', async () => {
    const imported = vi.fn(async () => vi.importActual<typeof import('./libraryMaintenance')>('./libraryMaintenance'));
    vi.doMock('./libraryMaintenance', imported);
    const library = await import('./libraryDb');
    await library.saveProject({ id: 'project', name: 'Project', createdAt: 1, updatedAt: 1, documents: [{ id: 'photo', title: 'Photo', width: 2, height: 2,
      layerCount: 1, thumbnail: null, source: { kind: 'snapshot', tileDocumentId: 'missing' }, addedAt: 1 }] });
    expect(imported).not.toHaveBeenCalled();
    expect(await library.reconcileTileIntegrity([])).toMatchObject({ referencedTileIds: ['missing'], missingReferencedTileIds: ['missing'], orphanTileIds: [] });
    expect(imported).toHaveBeenCalledOnce();
    expect(await library.claimTileDeletion('maintenance')).toBeNull();
    expect(imported).toHaveBeenCalledOnce();
  });

  it('does not delete project metadata when the deferred module cannot load', async () => {
    vi.doMock('./libraryMaintenance', () => { throw new Error('Chunk unavailable'); });
    const library = await import('./libraryDb');
    const project = { id: 'project', name: 'Project', createdAt: 1, updatedAt: 1, documents: [] };
    await library.saveProject(project);
    await expect(library.deleteProjectWithTileIntegrity(project.id)).rejects.toThrow();
    expect(await library.loadProjectStrict(project.id)).toEqual(project);
    expect(await library.loadPendingProjectSeriesCleanupV1()).toEqual([]);
  });
});
