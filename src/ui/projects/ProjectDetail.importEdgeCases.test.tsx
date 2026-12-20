// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { IngestSummary } from '@/lib/library/bulkIngest';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import {
  folderScanLimitNotice,
  PROJECT_FOLDER_SCAN_MAX_FILES,
  PROJECT_INGEST_BUSY,
} from './folderScanCopy';
import {
  getHandle,
  ingest,
  installProjectDetailHarness,
  project,
  renderDetail,
  RoutedProjectDetail,
} from './ProjectDetail.interactions.harness';
import { render } from '@testing-library/react';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { HostedAccessGate } from '@/ui/hosted/HostedAccessGate';
import { TooltipProvider } from '@/ui/primitives';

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
  isIngestableFileName: (name: string) => /\.(?:png|jpe?g)$/iu.test(name),
  ingestFilesToProject: vi.fn(async (sources: readonly unknown[]) => ({
    added: sources.length,
    skipped: [],
    total: sources.length,
    stopped: false,
  })),
  ingestSummaryToast: vi.fn(() => 'Added files.'),
}));

installProjectDetailHarness();

function makeFileHandle(file: File): FileSystemFileHandle {
  return { kind: 'file', name: file.name, getFile: async () => file } as unknown as FileSystemFileHandle;
}

function makeDirHandle(name: string, count: number): FileSystemDirectoryHandle {
  return {
    kind: 'directory',
    name,
    async *values() {
      for (let i = 0; i < count; i += 1) {
        const fileName = `${name}-${i.toString()}.png`;
        const file = new File(['x'], fileName, { type: 'image/png' });
        yield makeFileHandle(file);
      }
    },
  } as unknown as FileSystemDirectoryHandle;
}

describe('ProjectDetail drop — real defects exposed by edge cases', () => {
  // DEFECT (ProjectDetail.tsx:4762-4784):
  // `resolveDropSources` only falls back to `files` when `fileHandles.length === 0 && dirHandles.length === 0`.
  // In a mixed drop where one item resolves a FileSystemFileHandle and another item's
  // `getAsFileSystemHandle()` returns `null` (while `dataTransfer.files` contains both files),
  // every handleless file is silently dropped — neither imported nor listed in Import Results.
  it.fails('preserves handleless files in a mixed drop alongside a file handle instead of silently dropping them', async () => {
    const fileA = new File(['a'], 'a.png', { type: 'image/png' });
    const fileB = new File(['b'], 'b.png', { type: 'image/png' });
    const handleA = makeFileHandle(fileA);
    getHandle.mockResolvedValueOnce(handleA).mockResolvedValueOnce(null);

    renderDetail(project('project-1'), { showToast: vi.fn() } as unknown as CanvasActions);
    const target = document.querySelector('[data-project-detail="project-1"]')!;
    fireEvent.drop(target, {
      dataTransfer: {
        files: [fileA, fileB],
        items: [{ kind: 'file' }, { kind: 'file' }],
        types: ['Files'],
      },
    });

    await waitFor(() => expect(ingest).toHaveBeenCalledTimes(1));
    const passedSources = ingest.mock.calls[0]![0];
    expect(passedSources.map((source) => source.file.name)).toEqual(['a.png', 'b.png']);
  });

  // DEFECT (ProjectDetail.tsx:4796-4810):
  // When multiple folders are dropped onto ProjectDetail at once, each directory calls
  // `scanOpenableFilesInDirectory` with the full `maxFiles: PROJECT_FOLDER_SCAN_MAX_FILES` (5,000)
  // instead of the remaining budget `PROJECT_FOLDER_SCAN_MAX_FILES - scanned`. Dropping two
  // 2,600-image folders collects 5,200 sources (> 5,000 cap) and emits no scan-limit notice.
  it.fails('enforces the cumulative PROJECT_FOLDER_SCAN_MAX_FILES cap across multiple dropped folders', async () => {
    const dirA = makeDirHandle('dir-a', 2_600);
    const dirB = makeDirHandle('dir-b', 2_600);
    getHandle.mockResolvedValueOnce(dirA).mockResolvedValueOnce(dirB);
    const showToast = vi.fn();

    renderDetail(project('project-1'), { showToast } as unknown as CanvasActions);
    const target = document.querySelector('[data-project-detail="project-1"]')!;
    fireEvent.drop(target, {
      dataTransfer: {
        files: [new File([], 'dir-a'), new File([], 'dir-b')],
        items: [{ kind: 'file' }, { kind: 'file' }],
        types: ['Files'],
      },
    });

    await waitFor(() => expect(ingest).toHaveBeenCalledTimes(1));
    const passedSources = ingest.mock.calls[0]![0];
    expect(passedSources.length).toBeLessThanOrEqual(PROJECT_FOLDER_SCAN_MAX_FILES);
    expect(showToast).toHaveBeenCalledWith(folderScanLimitNotice('ingest', PROJECT_FOLDER_SCAN_MAX_FILES), 'info');
  });
});

describe('ProjectDetail drop — races, busy guard, and project switch', () => {
  it('refuses a second concurrent drop with PROJECT_INGEST_BUSY and accepts a new drop once the first finishes', async () => {
    let settleFirst = null as ((summary: IngestSummary) => void) | null;
    ingest.mockImplementationOnce(() => new Promise<IngestSummary>((resolve) => { settleFirst = resolve; }));
    getHandle.mockResolvedValue(null);
    const showToast = vi.fn();

    renderDetail(project('project-1'), { showToast } as unknown as CanvasActions);
    const target = document.querySelector('[data-project-detail="project-1"]')!;

    const drop = (name: string) => fireEvent.drop(target, {
      dataTransfer: { files: [new File(['x'], name, { type: 'image/png' })], items: [], types: ['Files'] },
    });

    drop('first.png');
    await waitFor(() => expect(settleFirst).not.toBeNull());

    // Racing second drop while first is still adding must show busy notice and not launch a second ingest.
    drop('second.png');
    expect(showToast).toHaveBeenCalledWith(PROJECT_INGEST_BUSY, 'info');
    expect(ingest).toHaveBeenCalledTimes(1);

    // Finish first drop, then drop again — second run must succeed cleanly.
    await act(async () => {
      settleFirst!({ added: 1, skipped: [], total: 1, stopped: false });
    });
    await waitFor(() => expect(screen.queryByRole('button', { name: /stop/i })).toBeNull());

    drop('third.png');
    await waitFor(() => expect(ingest).toHaveBeenCalledTimes(2));
    expect(ingest.mock.calls[1]![0].map((s) => s.file.name)).toEqual(['third.png']);
  });

  it('aborts an in-flight import when switching to another project and leaves the new project ready to import', async () => {
    let capturedSignal = null as AbortSignal | null;
    let settleFirst = null as ((summary: IngestSummary) => void) | null;
    ingest.mockImplementationOnce((_sources, _projectId, _deps, opts) => {
      capturedSignal = opts?.signal ?? null;
      return new Promise<IngestSummary>((resolve) => { settleFirst = resolve; });
    });
    getHandle.mockResolvedValue(null);

    const p1 = project('project-1');
    const p2 = project('project-2');
    useLibraryStore.setState({ projects: [p1, p2], hubProjectId: 'project-1' });

    render(
      <CanvasActionsProvider>
        <HostedAccessGate>
          <TooltipProvider>
            <RoutedProjectDetail />
          </TooltipProvider>
        </HostedAccessGate>
      </CanvasActionsProvider>,
    );

    const target1 = document.querySelector('[data-project-detail="project-1"]')!;
    fireEvent.drop(target1, {
      dataTransfer: { files: [new File(['x'], 'first.png', { type: 'image/png' })], items: [], types: ['Files'] },
    });
    await waitFor(() => expect(capturedSignal).not.toBeNull());
    expect(capturedSignal!.aborted).toBe(false);

    // Switch to project-2 mid-import.
    act(() => { useLibraryStore.getState().selectHubProject('project-2'); });
    expect(capturedSignal!.aborted).toBe(true);

    // Settle the aborted first ingest and verify project-2 can immediately accept a drop.
    await act(async () => {
      settleFirst!({ added: 0, skipped: [], total: 1, stopped: true });
    });

    const target2 = document.querySelector('[data-project-detail="project-2"]')!;
    fireEvent.drop(target2, {
      dataTransfer: { files: [new File(['y'], 'other.png', { type: 'image/png' })], items: [], types: ['Files'] },
    });
    await waitFor(() => expect(ingest).toHaveBeenCalledTimes(2));
    expect(ingest.mock.calls[1]![1]).toBe('project-2');
  });
});
