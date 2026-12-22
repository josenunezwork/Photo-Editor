// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { IngestSummary } from '@/lib/library/bulkIngest';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { CanvasActionsProvider, type CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { HostedAccessGate } from '@/ui/hosted/HostedAccessGate';
import { TooltipProvider } from '@/ui/primitives';
import { PROJECT_IMPORT_RESULT_COPY as COPY } from './projectImportResultCopy';
import { writeProjectGridView } from './projectGridViewState';
import { NEW_PHOTOS_RING_MS } from './useProjectNewPhotos';
import {
  getHandle, ingest, InstallActions, installProjectDetailHarness, project, RoutedProjectDetail, versionedDocument,
} from './ProjectDetail.interactions.harness';

vi.mock('./SyncControls', () => ({
  CloudBackupSection: () => null,
  PlaceholderDownloadButton: () => null,
  ProjectCardSyncBadge: () => null,
}));
vi.mock('@/lib/library/projectDocuments', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/library/projectDocuments')>()),
  snapshotBytesForRefs: vi.fn(async () => 0),
}));
vi.mock('@/lib/library/storageUsage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/library/storageUsage')>()),
  browserStoragePersisted: vi.fn(async () => null),
  estimateBrowserStorage: vi.fn(async () => null),
}));
vi.mock('@/lib/platform/fsAccess', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/platform/fsAccess')>()),
  supportsFileSystemAccess: vi.fn(() => false),
  supportsDirectoryPicker: vi.fn(() => false),
  getHandleFromDataTransferItem: vi.fn(),
}));
vi.mock('@/lib/library/bulkIngest', () => ({
  isIngestableFileName: () => true,
  ingestFilesToProject: vi.fn(),
  ingestSummaryToast: (summary: IngestSummary) => `Added ${summary.added.toString()} photos.`,
}));

installProjectDetailHarness();

const photo = (id: string, addedAt: number): LibraryDocumentRef => ({ ...versionedDocument(), id, title: id, addedAt });
const target = (id: string) => document.querySelector<HTMLElement>(`[data-project-photo-target="${id}"]`);
const ringed = () => [...document.querySelectorAll<HTMLElement>('[data-doc-search-hit]')].map(tile => tile.dataset.projectDocTile).sort();

/** Starts a drop whose import adds `new-1` and `new-2` (the newer) once `finish` is called. */
async function startImport(existing = [photo('old-1', 1), photo('old-2', 2)]) {
  const showToast = vi.fn();
  getHandle.mockResolvedValue(null);
  let finish = null as ((stopped?: boolean) => void) | null;
  ingest.mockImplementationOnce((_sources, projectId, _deps, opts) => new Promise<IngestSummary>((resolve) => {
    finish = (stopped = false) => {
      const added = [photo('new-1', 100), photo('new-2', 101)];
      useLibraryStore.setState(state => ({ projects: state.projects.map(entry => (
        entry.id === projectId ? { ...entry, documents: [...entry.documents, ...added] } : entry)) }));
      opts?.onWritten?.(added.map(ref => ({ ref, fileName: `${ref.id}.png` })));
      resolve({ added: 2, skipped: [], total: stopped ? 5 : 2, stopped });
    };
  }));
  useLibraryStore.setState({ projects: [project('project-1', existing), project('project-2')], hubProjectId: 'project-1' });
  render(<CanvasActionsProvider><InstallActions actions={{ showToast } as unknown as CanvasActions} /><HostedAccessGate><TooltipProvider>
    <RoutedProjectDetail />
  </TooltipProvider></HostedAccessGate></CanvasActionsProvider>);
  fireEvent.drop(document.querySelector('[data-project-detail="project-1"]')!, {
    dataTransfer: { files: [new File(['a'], 'new-1.png'), new File(['b'], 'new-2.png')], items: [], types: ['Files'] },
  });
  await waitFor(() => expect(finish).not.toBeNull());
  return { showToast, finish: (stopped?: boolean) => act(async () => { finish!(stopped); }) };
}

describe('where a finished import leaves the person', () => {
  it('focuses the first new photo, rings the new ones only, and drops the ring after a moment', async () => {
    const { showToast, finish } = await startImport();
    await finish();
    // Newest first is the default order, so the last photo added leads.
    await waitFor(() => expect(document.activeElement).toBe(target('new-2')));
    expect(ringed()).toEqual(['new-1', 'new-2']);
    expect(document.querySelectorAll('[data-project-detail] [aria-pressed="true"][data-project-photo-target]')).toHaveLength(0);
    expect(showToast.mock.calls).toEqual([['Added 2 photos.', 'success']]);
    await waitFor(() => expect(ringed()).toEqual([]), { timeout: NEW_PHOTOS_RING_MS + 1500 });
  });

  it('keeps what stands above the grid on screen when the first new photo leads the grid', async () => {
    const { finish } = await startImport([]);
    const scrolls = vi.mocked(Element.prototype.scrollIntoView);
    scrolls.mockClear();
    await finish();
    await waitFor(() => expect(document.activeElement).toBe(target('new-2')));
    // 'start' would put the suggested look, which sits above the first row, out of sight.
    expect(scrolls.mock.calls).toEqual([[{ block: 'nearest' }]]);
  });

  it('leaves a person who is working on the page where they are, and offers the way to the photos', async () => {
    const { showToast, finish } = await startImport();
    const old = target('old-1')!;
    fireEvent.pointerDown(old);
    old.focus();
    await finish();
    await waitFor(() => expect(showToast).toHaveBeenCalledTimes(1));
    expect(document.activeElement).toBe(target('old-1'));
    expect(ringed()).toEqual([]);
    const action = showToast.mock.calls[0]![2] as { label: string; run: () => void };
    expect(action.label).toBe(COPY.showNewPhotos);
    act(() => action.run());
    await waitFor(() => expect(document.activeElement).toBe(target('new-2')));
  });

  it('pressing Stop is part of the import: the page still goes to what was added', async () => {
    const { finish } = await startImport();
    const stop = screen.getByRole('button', { name: 'Stop' });
    fireEvent.pointerDown(stop);
    fireEvent.click(stop);
    await finish(true);
    await waitFor(() => expect(document.activeElement).toBe(target('new-2')));
  });

  it('leads to them in the By Product view of a project that held nothing before, and lets the hit go', async () => {
    writeProjectGridView('project-1', { groupByProduct: true });
    const { finish } = await startImport([]);
    await finish();
    await waitFor(() => expect(useLibraryStore.getState().hubSearchHitRefId).toBe('new-2'));
    await waitFor(() => expect(useLibraryStore.getState().hubSearchHitRefId).toBeNull(), { timeout: NEW_PHOTOS_RING_MS + 1500 });
  });

  it('clears a filter that hides the new photos only when the person asks to see them', async () => {
    const { showToast, finish } = await startImport([{ ...photo('old-1', 1), flag: 'pick' }]);
    fireEvent.change(document.querySelector('[data-project-photo-title]')!, { target: { value: 'old' } });
    await finish();
    await waitFor(() => expect(showToast).toHaveBeenCalledTimes(1));
    expect(target('new-2')).toBeNull();
    act(() => (showToast.mock.calls[0]![2] as { run: () => void }).run());
    await waitFor(() => expect(document.activeElement).toBe(target('new-2')));
  });

  it('says how far the import got when the person leaves the project', async () => {
    const { showToast, finish } = await startImport();
    act(() => { useLibraryStore.getState().selectHubProject('project-2'); });
    await finish(true);
    await waitFor(() => expect(showToast.mock.calls).toEqual([
      ['Import into “Portrait project” stopped when you left the project: 2 photos added.', 'info'],
    ]));
  });

  it('says nothing about an import into a project that was deleted', async () => {
    const { showToast, finish } = await startImport();
    act(() => { useLibraryStore.setState({ projects: [project('project-2')], hubProjectId: 'project-2' }); });
    await finish(true);
    expect(showToast).not.toHaveBeenCalled();
  });
});
