// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveProject } from '@/lib/library/libraryDb';
import type { LibraryProject } from '@/lib/library/types';
import { beginHubKeep } from '@/lib/shell/agentWorkspaceLayout';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { HostedAccessGate } from '@/ui/hosted/HostedAccessGate';
import { TooltipProvider } from '@/ui/primitives';
import { catalogueKeepAllProgress } from './catalogue-flow/catalogueKeepAllState';
import type { CatalogueKeepAllResult } from './catalogue-flow/catalogueKeepAllReady';
import type { ProjectWaiting } from './projectWaitingModel';
import { ProjectDetail } from './ProjectDetail';
import { askProjectStanding } from './askProjectStanding';
import { PROJECT_BUSY_REFUSAL } from './refusedProjectControlCopy';

// The band's Keep All Ready shows its pace like an export, and says once how it ended: kept, or stopped at a count.

const mocks = vi.hoisted(() => ({
  showToast: vi.fn(),
  keep: null as null | {
    onProgress?: (done: number, total: number) => void;
    signal?: AbortSignal;
    resolve: (result: { requested: number; kept: number } | null) => void;
  },
  starts: 0,
}));
vi.mock('@/ui/canvas/CanvasActionsContext', async (original) => {
  const actual = await original<typeof import('@/ui/canvas/CanvasActionsContext')>();
  const actions = new Proxy({ showToast: mocks.showToast } as Record<string, unknown>, {
    get: (target, key) => (key in target ? target[key as string] : key === 'then' ? undefined : vi.fn()),
  });
  return { ...actual, useCanvasActions: () => actions };
});
vi.mock('./catalogue-flow/catalogueKeepAllReady', () => ({
  keepAllReadyOnPage: (_actions: unknown, _project: unknown, _jobId: string, options: {
    signal?: AbortSignal; onProgress?: (done: number, total: number) => void;
  }) => new Promise<CatalogueKeepAllResult | null>(resolve => {
    mocks.starts++;
    mocks.keep = { ...options, resolve };
  }),
}));
const readyRun: ProjectWaiting = { label: '300 ready to keep', readyCount: 300, destination: { kind: 'review', jobId: 'run', section: 'ready' } };
vi.mock('./useProjectWaiting', async (original) => ({
  ...(await original<typeof import('./useProjectWaiting')>()),
  useProjectWaiting: () => ({ waiting: readyRun, secondaryWaiting: null, dismissNewPhotos: () => undefined }),
}));
vi.mock('./SyncControls', () => ({
  CloudBackupSection: () => null, PlaceholderDownloadButton: () => null, ProjectCardSyncBadge: () => null,
}));
vi.mock('@/lib/library/projectDocuments', async (original) => ({
  ...(await original<typeof import('@/lib/library/projectDocuments')>()), snapshotBytesForRefs: vi.fn(async () => 0),
}));
vi.mock('@/lib/library/storageUsage', async (original) => ({
  ...(await original<typeof import('@/lib/library/storageUsage')>()), estimateBrowserStorage: vi.fn(async () => null),
}));

const project: LibraryProject = {
  id: 'project-keep-band', name: 'Keep band project', createdAt: 1, updatedAt: 20,
  documents: [{ id: 'r23', title: 'Photo', width: 8, height: 8, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: 'head', fidelity: 'editable' }, storageBytes: 80, revisionAtAdd: 1 }],
};
const initialLibrary = useLibraryStore.getState();
const initialEditor = useEditorStore.getState();
function mount() {
  function Detail() {
    const current = useLibraryStore(state => state.projects.find(item => item.id === project.id));
    return current ? <ProjectDetail project={current} onBack={vi.fn()} onDialogOpenChange={() => undefined} /> : null;
  }
  return render(<CanvasActionsProvider><HostedAccessGate><TooltipProvider><Detail /></TooltipProvider></HostedAccessGate></CanvasActionsProvider>);
}
const bandEl = () => document.querySelector<HTMLElement>('[data-project-detail] [data-catalogue-band]');
const band = () => bandEl()?.textContent ?? '';
const button = (name: RegExp) => [...(bandEl()?.querySelectorAll('button') ?? [])].find(item => name.test(item.textContent ?? ''));
let now = 0;

async function startKeep() {
  mount();
  await waitFor(() => expect(button(/^Keep (All Ready|\d+)/)).toBeTruthy());
  fireEvent.click(button(/^Keep (All Ready|\d+)/)!);
  await waitFor(() => expect(mocks.keep).not.toBeNull());
  return mocks.keep!;
}
const report = async (ms: number, done: number) => { now = ms; mocks.keep!.onProgress?.(done, 300); await Promise.resolve(); };
const finish = async (result: { requested: number; kept: number } | null) => {
  mocks.keep!.resolve(result);
  await waitFor(() => expect(catalogueKeepAllProgress(project.id)).toBeNull());
};

beforeEach(async () => {
  now = 0;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  mocks.showToast.mockClear();
  mocks.keep = null;
  mocks.starts = 0;
  localStorage.clear();
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  await saveProject(project);
  useEditorStore.setState({ hubOpen: true });
  useLibraryStore.setState({ projects: [project], hubSection: 'projects', hubProjectId: project.id, cullRequest: null, projectAutomationProjectId: null });
});
afterEach(async () => {
  // A failed test must not leave its run open for the next one.
  mocks.keep?.resolve(null);
  await waitFor(() => expect(catalogueKeepAllProgress(project.id)).toBeNull());
  cleanup();
  useLibraryStore.setState(initialLibrary);
  useEditorStore.setState(initialEditor);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('ProjectDetail band Keep All Ready', () => {
  it('works out the time left, then shows the pace, and keeps it across a remount', async () => {
    await startKeep();
    await report(1_000, 0);
    await report(2_000, 2);
    await waitFor(() => expect(band()).toContain('Keeping 2 of 300 · Working out the time left…'));
    await report(6_000, 4);
    await waitFor(() => expect(band()).toContain('Keeping 4 of 300 · about 40 a minute · about 7 min left'));
    cleanup();
    mount();
    await waitFor(() => expect(band()).toContain('Keeping 4 of 300 · about 40 a minute · about 7 min left'));
    await finish({ requested: 300, kept: 300 });
  });

  it('says once that every photo was kept, also when the page remounted mid-run', async () => {
    await startKeep();
    cleanup();
    mount();
    await report(60_000, 300);
    await finish({ requested: 300, kept: 300 });
    expect(mocks.showToast).toHaveBeenCalledTimes(1);
    expect(mocks.showToast).toHaveBeenCalledWith('Kept 300 photos. Export when you are ready.', 'info');
    expect(mocks.starts).toBe(1);
  });

  it('starts nothing while Ask keeps photos behind the page, and says why', async () => {
    mount();
    await waitFor(() => expect(button(/^Keep (All Ready|\d+)/)).toBeTruthy());
    let end: () => void = () => undefined;
    act(() => { end = beginHubKeep(); });
    try {
      fireEvent.click(button(/^Keep (All Ready|\d+)/)!);
      expect(mocks.starts).toBe(0);
      // Ask's own Keep All Ready takes the same way in, past the band's disabled button.
      act(() => askProjectStanding(project.id)!.actions.onKeepReady?.('run', 300));
      expect(mocks.showToast).toHaveBeenCalledWith(PROJECT_BUSY_REFUSAL, 'info');
      expect(catalogueKeepAllProgress(project.id)).toBeNull();
      expect(mocks.starts).toBe(0);
    } finally { act(() => end()); }
  });

  it('says how many a Stop kept, from the last count', async () => {
    await startKeep();
    await report(9_000, 37);
    fireEvent.click(button(/^Stop$/)!);
    expect(mocks.keep!.signal?.aborted).toBe(true);
    await finish({ requested: 300, kept: 37 });
    expect(mocks.showToast).toHaveBeenCalledTimes(1);
    expect(mocks.showToast).toHaveBeenCalledWith('Stopped. Kept 37 of 300 photos; the rest are still ready to keep.', 'info');
  });

  it('says nothing was kept when Stop came before the first photo', async () => {
    await startKeep();
    fireEvent.click(button(/^Stop$/)!);
    await finish({ requested: 300, kept: 0 });
    expect(mocks.showToast).toHaveBeenCalledTimes(1);
    expect(mocks.showToast).toHaveBeenCalledWith('Stopped. No photos were kept.', 'info');
  });
});
