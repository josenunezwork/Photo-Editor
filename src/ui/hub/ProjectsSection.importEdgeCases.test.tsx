// @vitest-environment jsdom
import { useEffect } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { IngestSummary } from '@/lib/library/bulkIngest';
import type { LibraryProject } from '@/lib/library/types';
import { getHandleFromDataTransferItem } from '@/lib/platform/fsAccess';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { CanvasActionsProvider, useCanvasActionsRegistry, type CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';
import { folderScanLimitNotice, PROJECT_FOLDER_SCAN_MAX_FILES } from '@/ui/projects/folderScanCopy';
import { projectCardStopLabel } from '@/ui/projects/projectCardCopy';

vi.mock('@/ui/projects/SyncControls', () => ({
  BrowserRefreshButton: () => null,
  RemoteProjectActions: () => null,
  ProjectCardSyncBadge: () => null,
}));

vi.mock('@/lib/library/storageUsage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/library/storageUsage')>()),
  browserStoragePersisted: vi.fn(async () => false),
}));

vi.mock('@/lib/platform/fsAccess', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/platform/fsAccess')>()),
  getHandleFromDataTransferItem: vi.fn(),
}));

vi.mock('@/lib/library/bulkIngest', () => ({
  ingestFilesToProject: vi.fn(),
  ingestSummaryToast: vi.fn((summary: IngestSummary) => (
    `Added ${summary.added} · Skipped ${summary.skipped.length}`
  )),
}));

import { ingestFilesToProject } from '@/lib/library/bulkIngest';
import { ProjectsSection } from './ProjectsSection';

const getHandle = vi.mocked(getHandleFromDataTransferItem);
const ingest = vi.mocked(ingestFilesToProject);
const originalLibrary = useLibraryStore.getState();
const originalEditor = useEditorStore.getState();

function makeProject(id: string, name: string): LibraryProject {
  return { id, name, createdAt: 1, updatedAt: 1, documents: [] };
}

function InstallActions({ actions }: { actions: CanvasActions }) {
  const { setActions } = useCanvasActionsRegistry();
  useEffect(() => { setActions(actions); }, [actions, setActions]);
  return null;
}

function renderProjects(actions?: CanvasActions): void {
  render(
    <CanvasActionsProvider>
      {actions ? <InstallActions actions={actions} /> : null}
      <TooltipProvider><ProjectsSection /></TooltipProvider>
    </CanvasActionsProvider>,
  );
}

function makeFileHandle(file: File): FileSystemFileHandle {
  return { kind: 'file', name: file.name, getFile: async () => file } as unknown as FileSystemFileHandle;
}

function makeDirHandle(name: string, files: readonly File[]): FileSystemDirectoryHandle {
  return {
    kind: 'directory',
    name,
    async *values() {
      for (const file of files) {
        yield makeFileHandle(file);
      }
    },
  } as unknown as FileSystemDirectoryHandle;
}

beforeEach(() => {
  getHandle.mockReset();
  ingest.mockReset();
  useEditorStore.setState({ hubOpen: true });
  useLibraryStore.setState({
    hydrated: true,
    hydrationStatus: 'ready',
    hydrationFailure: null,
    hubSection: 'projects',
    hubProjectId: null,
    projects: [makeProject('first', 'First project')],
    remoteProjects: [],
  });
});

afterEach(() => {
  cleanup();
  useLibraryStore.setState(originalLibrary);
  useEditorStore.setState(originalEditor);
});

describe('ProjectsSection card drop — real defects exposed by edge cases', () => {
  // DEFECT (ProjectsSection.tsx:743, 752):
  // When scanning a dropped directory onto a project card, line 743 records every nested file's
  // basename in `handledNames`. The plain-File fallback loop at line 752 then skips any loose file
  // whose name appears in `handledNames`, so dropping a folder containing `cover.png` together with
  // a separate loose `cover.png` (whose handle resolved null) silently drops the loose file.
  it.fails('does not silently drop a loose file that shares a basename with a file inside a co-dropped folder', async () => {
    const folderCover = new File(['from-folder'], 'cover.png', { type: 'image/png' });
    const looseCover = new File(['loose-different-photo'], 'cover.png', { type: 'image/png' });
    const dirHandle = makeDirHandle('shoot', [folderCover]);
    getHandle.mockResolvedValueOnce(dirHandle).mockResolvedValueOnce(null);
    ingest.mockResolvedValueOnce({ added: 2, skipped: [], total: 2, stopped: false });

    renderProjects({ showToast: vi.fn() } as unknown as CanvasActions);
    const card = document.querySelector('[data-project-card-wrap="first"]')!;
    fireEvent.drop(card, {
      dataTransfer: {
        files: [new File([], 'shoot'), looseCover],
        items: [{ kind: 'file' }, { kind: 'file' }],
        types: ['Files'],
      },
    });

    await waitFor(() => expect(ingest).toHaveBeenCalledTimes(1));
    const passedSources = ingest.mock.calls[0]![0];
    expect(passedSources).toHaveLength(2);
    expect(passedSources.map((s) => s.file)).toEqual([folderCover, looseCover]);
  });

  // DEFECT (ProjectsSection.tsx:722-745):
  // Dropping multiple folders onto a project card scans each directory independently with
  // `maxFiles: PROJECT_FOLDER_SCAN_MAX_FILES` (5,000) instead of enforcing a cumulative 5,000 cap.
  it.fails('enforces the cumulative PROJECT_FOLDER_SCAN_MAX_FILES cap when multiple folders are dropped onto a project card', async () => {
    const makeBatch = (prefix: string, count: number) => Array.from(
      { length: count },
      (_, i) => new File(['x'], `${prefix}-${i.toString()}.png`, { type: 'image/png' }),
    );
    const dirA = makeDirHandle('dir-a', makeBatch('a', 2_600));
    const dirB = makeDirHandle('dir-b', makeBatch('b', 2_600));
    getHandle.mockResolvedValueOnce(dirA).mockResolvedValueOnce(dirB);
    ingest.mockImplementationOnce(async (sources) => ({
      added: sources.length, skipped: [], total: sources.length, stopped: false,
    }));
    const showToast = vi.fn();

    renderProjects({ showToast } as unknown as CanvasActions);
    const card = document.querySelector('[data-project-card-wrap="first"]')!;
    fireEvent.drop(card, {
      dataTransfer: {
        files: [new File([], 'dir-a'), new File([], 'dir-b')],
        items: [{ kind: 'file' }, { kind: 'file' }],
        types: ['Files'],
      },
    });

    await waitFor(() => expect(ingest).toHaveBeenCalledTimes(1));
    expect(ingest.mock.calls[0]![0].length).toBeLessThanOrEqual(PROJECT_FOLDER_SCAN_MAX_FILES);
    expect(showToast).toHaveBeenCalledWith(folderScanLimitNotice('ingest', PROJECT_FOLDER_SCAN_MAX_FILES), 'info');
  });
});

describe('ProjectsSection card drop — unsupported folder and stop-then-rerun', () => {
  it('reports skipped camera RAW files (ignoring .DS_Store) when a folder has no supported photos', async () => {
    const dir = makeDirHandle('raw-only', [
      new File(['raw'], 'IMG_0001.CR2'),
      new File(['meta'], '.DS_Store'),
    ]);
    getHandle.mockResolvedValueOnce(dir);
    const showToast = vi.fn();

    renderProjects({ showToast } as unknown as CanvasActions);
    const card = document.querySelector('[data-project-card-wrap="first"]')!;
    fireEvent.drop(card, {
      dataTransfer: {
        files: [new File([], 'raw-only')],
        items: [{ kind: 'file' }],
        types: ['Files'],
      },
    });

    // No supported sources to hand to bulkIngest, so the Import Results banner reports the 1 skipped RAW file (not .DS_Store).
    expect(await screen.findByText(/No photos added to “First project” · 1 skipped/u)).toBeTruthy();
    expect(ingest).not.toHaveBeenCalled();
  });

  it('releases the card immediately when stopped during preparing so a second drop runs cleanly', async () => {
    let resolveFirstHandle = null as ((h: FileSystemFileHandle | null) => void) | null;
    getHandle
      .mockImplementationOnce(() => new Promise((resolve) => { resolveFirstHandle = resolve; }))
      .mockResolvedValueOnce(null);
    ingest.mockResolvedValueOnce({ added: 1, skipped: [], total: 1, stopped: false });
    const showToast = vi.fn();

    renderProjects({ showToast } as unknown as CanvasActions);
    const card = document.querySelector('[data-project-card-wrap="first"]')!;

    fireEvent.drop(card, {
      dataTransfer: {
        files: [new File(['a'], 'slow.png', { type: 'image/png' })],
        items: [{ kind: 'file' }],
        types: ['Files'],
      },
    });

    const stopButton = await screen.findByRole('button', { name: projectCardStopLabel('First project', 'preparing') });
    fireEvent.click(stopButton);

    // Card is immediately free for a second drop even before the first handle settles.
    fireEvent.drop(card, {
      dataTransfer: {
        files: [new File(['b'], 'second.png', { type: 'image/png' })],
        items: [{ kind: 'file' }],
        types: ['Files'],
      },
    });

    await waitFor(() => expect(ingest).toHaveBeenCalledTimes(1));
    expect(ingest.mock.calls[0]![0].map((s) => s.file.name)).toEqual(['second.png']);

    // Settling the aborted first handle afterwards must not trigger another ingest.
    resolveFirstHandle!(makeFileHandle(new File(['a'], 'slow.png', { type: 'image/png' })));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(ingest).toHaveBeenCalledTimes(1);
  });
});
