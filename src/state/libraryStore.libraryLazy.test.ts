import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const recordDiagnostic = vi.hoisted(() => vi.fn());

describe('Library hydration project-document boundary', () => {
  beforeEach(() => {
    vi.resetModules();
    recordDiagnostic.mockReset();
    vi.doMock('@/lib/platform/errorLog', async (importOriginal) => ({
      ...await importOriginal<typeof import('@/lib/platform/errorLog')>(),
      recordDiagnostic,
    }));
    vi.doMock('@/lib/library/libraryDb', async (importOriginal) => ({
      ...await importOriginal<typeof import('@/lib/library/libraryDb')>(),
      loadProjectsStrict: vi.fn().mockResolvedValue([]),
      loadRecentAssetsStrict: vi.fn().mockResolvedValue([]),
      loadPendingProjectSeriesCleanupV1: vi.fn().mockResolvedValue([]),
    }));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.doUnmock('@/lib/platform/errorLog');
    vi.doUnmock('@/lib/library/libraryDb');
    vi.doUnmock('@/lib/library/projectDocumentAccess');
  });

  it('publishes ready metadata and records a deferred diagnostic when the implementation load rejects', async () => {
    vi.doMock('@/lib/library/projectDocumentAccess', () => ({
      loadProjectDocuments: vi.fn().mockRejectedValue(new Error('snapshot chunk unavailable')),
    }));
    const { useLibraryStore } = await import('./libraryStore');

    await useLibraryStore.getState().hydrateLibrary();
    await vi.waitFor(() => expect(recordDiagnostic).toHaveBeenCalledTimes(1));

    expect(useLibraryStore.getState()).toMatchObject({
      hydrated: true,
      hydrationStatus: 'ready',
      projects: [],
      recentAssets: {},
    });
    expect(recordDiagnostic).toHaveBeenCalledWith({
      kind: 'notification',
      message: 'Project snapshot integrity maintenance was deferred: Error: snapshot chunk unavailable',
    });
  });

  it('runs full tile reconciliation after empty metadata hydration', async () => {
    const reconcileProjectDocumentTileIntegrity = vi.fn().mockResolvedValue({
      referencedTileIds: [], missingReferencedTileIds: [], orphanTileIds: [], corruptMaintenanceRecords: 0,
    });
    vi.doMock('@/lib/library/projectDocumentAccess', () => ({
      loadProjectDocuments: vi.fn().mockResolvedValue({ reconcileProjectDocumentTileIntegrity }),
    }));
    const { useLibraryStore } = await import('./libraryStore');

    await useLibraryStore.getState().hydrateLibrary();
    await vi.waitFor(() => expect(reconcileProjectDocumentTileIntegrity).toHaveBeenCalledTimes(1));

    expect(useLibraryStore.getState().hydrationStatus).toBe('ready');
    expect(recordDiagnostic).not.toHaveBeenCalled();
  });
});
