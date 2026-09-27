// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { IngestSummary } from '@/lib/library/bulkIngest';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { getHandleFromDataTransferItem } from '@/lib/platform/fsAccess';
import { useLibraryStore } from '@/state/libraryStore';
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
  estimateBrowserStorage: vi.fn(async () => null),
}));

vi.mock('@/lib/platform/fsAccess', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/platform/fsAccess')>()),
  supportsFileSystemAccess: vi.fn(() => false),
  supportsDirectoryPicker: vi.fn(() => false),
  getHandleFromDataTransferItem: vi.fn(),
}));

vi.mock('@/lib/library/bulkIngest', () => ({
  ingestFilesToProject: vi.fn(async () => ({ added: 1, skipped: [], total: 1, stopped: false })),
  ingestSummaryToast: vi.fn(() => 'Added one file.'),
}));

import { ingestFilesToProject } from '@/lib/library/bulkIngest';
import { PROJECT_DETAIL_COPY, projectVersionDescription } from './projectDetailCopy';
import { PROJECT_INGEST_PREPARING, PROJECT_INGEST_STOPPING } from './folderScanCopy';
import { ProjectDetail } from './ProjectDetail';
import { discardProjectNotesDraft } from './projectNotesDraftSession';

const initialLibrary = useLibraryStore.getState();
const ingest = vi.mocked(ingestFilesToProject);
const getHandle = vi.mocked(getHandleFromDataTransferItem);

function deferredHandle() {
  let resolve!: (handle: FileSystemFileHandle | FileSystemDirectoryHandle | null) => void;
  const promise = new Promise<FileSystemFileHandle | FileSystemDirectoryHandle | null>((settle) => { resolve = settle; });
  return { promise, resolve };
}

function dropOnDetail(projectId: string): void {
  const target = document.querySelector(`[data-project-detail="${projectId}"]`);
  expect(target).not.toBeNull();
  fireEvent.drop(target as Element, {
    dataTransfer: {
      files: [new File(['pixels'], 'portrait.png', { type: 'image/png' })],
      items: [{ kind: 'file' }],
      types: ['Files'],
    },
  });
}

function versionedDocument(): LibraryDocumentRef {
  return {
    id: 'ref-1', title: 'Portrait', width: 8, height: 8, layerCount: 1,
    thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: 'head' },
    versions: [
      { id: 'version-1', tileDocumentId: 'tile-1', savedAt: 1_000, estimatedBytes: 64, revisionAtSave: 1, title: 'First state' },
      { id: 'version-2', tileDocumentId: 'tile-2', savedAt: 1_000, estimatedBytes: 64, revisionAtSave: 2, title: 'Second state' },
    ],
  };
}

function project(id = 'project-1', documents: LibraryDocumentRef[] = [versionedDocument()]): LibraryProject {
  return { id, name: 'Portrait project', createdAt: 1, updatedAt: 1, documents };
}

function renderDetail(shown: LibraryProject) {
  return render(
    <CanvasActionsProvider>
      <HostedAccessGate>
        <TooltipProvider>
          <ProjectDetail onBack={() => undefined} onDialogOpenChange={() => undefined} project={shown} />
        </TooltipProvider>
      </HostedAccessGate>
    </CanvasActionsProvider>,
  );
}

beforeEach(() => {
  discardProjectNotesDraft('project-1');
  discardProjectNotesDraft('project-2');
  ingest.mockClear();
  getHandle.mockReset();
  useLibraryStore.setState({ projects: [project()] });
});

describe('Project Detail import ownership', () => {
  it('keeps a started file write visible as stopping until it settles', async () => {
    let resolveIngest!: (summary: IngestSummary) => void;
    const pending = new Promise<IngestSummary>((resolve) => { resolveIngest = resolve; });
    ingest.mockReturnValueOnce(pending);
    const user = userEvent.setup();
    renderDetail(project('project-1', []));
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    await user.click(screen.getByRole('button', { name: 'Add files…' }));
    fireEvent.change(input, { target: { files: [new File(['pixels'], 'portrait.png', { type: 'image/png' })] } });
    await waitFor(() => expect(ingest).toHaveBeenCalledTimes(1));

    const options = ingest.mock.calls[0]?.[3];
    expect(options?.signal?.aborted).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(options?.signal?.aborted).toBe(true);
    expect(document.querySelector('[data-ingest-progress]')?.textContent).toContain(PROJECT_INGEST_STOPPING);
    expect(screen.getByRole('button', { name: 'Stop' }).hasAttribute('disabled')).toBe(true);

    await act(async () => resolveIngest({ added: 1, skipped: [], total: 1, stopped: true }));
    expect(document.querySelector('[data-ingest-progress]')).toBeNull();
  });

  it('keeps a newer preparation owned after Stop and ignores the older handle result', async () => {
    const oldHandle = deferredHandle();
    const newHandle = deferredHandle();
    getHandle.mockReturnValueOnce(oldHandle.promise).mockReturnValueOnce(newHandle.promise);
    renderDetail(project('project-1', []));

    dropOnDetail('project-1');
    expect(document.querySelector('[data-ingest-progress]')?.textContent).toContain(PROJECT_INGEST_PREPARING);
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(document.querySelector('[data-ingest-progress]')).toBeNull();

    dropOnDetail('project-1');
    await act(async () => oldHandle.resolve(null));
    expect(document.querySelector('[data-ingest-progress]')?.textContent).toContain(PROJECT_INGEST_PREPARING);
    expect(ingest).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    await act(async () => newHandle.resolve(null));
    expect(ingest).not.toHaveBeenCalled();
  });

  it('discards prepared drop sources after the shown project changes', async () => {
    const pending = deferredHandle();
    getHandle.mockReturnValue(pending.promise);
    const rendered = renderDetail(project('project-1', []));
    dropOnDetail('project-1');

    const next = project('project-2', []);
    act(() => { useLibraryStore.setState({ projects: [next] }); });
    rendered.rerender(
      <CanvasActionsProvider>
        <HostedAccessGate>
          <TooltipProvider>
            <ProjectDetail onBack={() => undefined} onDialogOpenChange={() => undefined} project={next} />
          </TooltipProvider>
        </HostedAccessGate>
      </CanvasActionsProvider>,
    );
    await act(async () => pending.resolve(null));

    expect(ingest).not.toHaveBeenCalled();
    expect(document.querySelector('[data-project-detail="project-2"] [data-ingest-progress]')).toBeNull();
  });
});

afterEach(() => {
  cleanup();
  discardProjectNotesDraft('project-1');
  discardProjectNotesDraft('project-2');
  useLibraryStore.setState(initialLibrary);
});

describe('Project Detail notes recovery', () => {
  it('retains a failed edit in the textarea and retries the same bounded draft', async () => {
    const save = vi.fn()
      .mockRejectedValueOnce(new Error('Notes write failed.'))
      .mockImplementationOnce(async (projectId: string, notes: string) => {
        useLibraryStore.setState((state) => ({
          projects: state.projects.map((item) => item.id === projectId ? { ...item, notes } : item),
        }));
      });
    useLibraryStore.setState({ setProjectNotes: save, projects: [project('project-1', [])] });
    renderDetail(project('project-1', []));

    fireEvent.click(document.querySelector('[data-project-notes-toggle]') as Element);
    const notes = screen.getByRole('textbox', { name: 'Project notes' });
    fireEvent.change(notes, { target: { value: 'Keep this draft' } });
    fireEvent.blur(notes);
    await waitFor(() => expect(document.querySelector('[data-project-notes-status="failed"]')).not.toBeNull());

    expect((notes as HTMLTextAreaElement).value).toBe('Keep this draft');
    expect(document.querySelector('[data-project-notes-status="failed"]')?.textContent).toContain(PROJECT_DETAIL_COPY.notesFailed);
    expect(save).toHaveBeenCalledTimes(1);
    fireEvent.blur(notes);
    expect(save).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: PROJECT_DETAIL_COPY.notesRetry }));
    await waitFor(() => expect(document.querySelector('[data-project-notes-status]')).toBeNull());
    expect(save).toHaveBeenNthCalledWith(2, 'project-1', 'Keep this draft');
    expect(useLibraryStore.getState().projects[0]?.notes).toBe('Keep this draft');
  });
});

describe('Project Detail confirmation recovery', () => {
  it('retains the exact document after rejected removal and retries it once', async () => {
    const remove = vi.fn().mockRejectedValueOnce(new Error('Removal write failed.')).mockResolvedValueOnce(undefined);
    useLibraryStore.setState({ removeDocumentFromProject: remove });
    const user = userEvent.setup();
    renderDetail(project());

    await user.click(screen.getByRole('button', { name: 'Remove Portrait from project' }));
    const confirm = await screen.findByRole('button', { name: 'Remove Document' });
    await user.click(confirm);
    expect((await screen.findByRole('alert')).textContent).toContain('Removal write failed.');
    expect(screen.getByRole('alertdialog', { name: 'Remove Document' }).textContent).toContain('Portrait');
    expect(remove).toHaveBeenNthCalledWith(1, 'project-1', 'ref-1');

    await user.click(screen.getByRole('button', { name: 'Remove Document' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog', { name: 'Remove Document' })).toBeNull());
    expect(remove).toHaveBeenNthCalledWith(2, 'project-1', 'ref-1');
  });

  it('keeps the selected version identity and description after a list update and rejected restore', async () => {
    const restore = vi.fn().mockRejectedValueOnce(new Error('Restore write failed.')).mockResolvedValueOnce(undefined);
    useLibraryStore.setState({ restoreDocumentVersion: restore });
    const user = userEvent.setup();
    const original = project();
    const rendered = renderDetail(original);
    await user.click(screen.getByRole('button', { name: 'Versions of Portrait (2)' }));
    await user.click(screen.getByRole('button', { name: /Restore Version 1 of 2 · “First state”/ }));

    const description = projectVersionDescription(original.documents[0].versions![0], 1, 2);
    const body = PROJECT_DETAIL_COPY.restoreVersionBody(description, 'Portrait');
    expect(screen.getByRole('alertdialog', { name: 'Restore Version' }).textContent).toContain(body);

    const updated = project('project-1', [{ ...original.documents[0], versions: [...original.documents[0].versions!].reverse() }]);
    useLibraryStore.setState({ projects: [updated] });
    rendered.rerender(
      <CanvasActionsProvider>
        <HostedAccessGate>
          <TooltipProvider>
            <ProjectDetail onBack={() => undefined} onDialogOpenChange={() => undefined} project={updated} />
          </TooltipProvider>
        </HostedAccessGate>
      </CanvasActionsProvider>,
    );
    expect(screen.getByRole('alertdialog', { name: 'Restore Version' }).textContent).toContain(body);

    await user.click(screen.getByRole('button', { name: 'Restore Version' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Restore write failed.');
    expect(restore).toHaveBeenNthCalledWith(1, 'project-1', 'ref-1', 'version-1');
    expect(screen.getByRole('alertdialog', { name: 'Restore Version' }).textContent).toContain(body);

    await user.click(screen.getByRole('button', { name: 'Restore Version' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog', { name: 'Restore Version' })).toBeNull());
    expect(restore).toHaveBeenNthCalledWith(2, 'project-1', 'ref-1', 'version-1');
  });
});

describe('Project Detail fallback picker intent', () => {
  it('ignores a file change without a chooser opening and admits one after Add Files', async () => {
    const user = userEvent.setup();
    renderDetail(project('project-1', []));
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(['pixels'], 'portrait.png', { type: 'image/png' });

    fireEvent.change(input, { target: { files: [file] } });
    expect(ingest).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Add files…' }));
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => expect(ingest).toHaveBeenCalledTimes(1));
    expect(ingest.mock.calls[0]?.[1]).toBe('project-1');
  });

  it('rejects a late file selection after the shown project changes', async () => {
    const user = userEvent.setup();
    const rendered = renderDetail(project('project-1', []));
    await user.click(screen.getByRole('button', { name: 'Add files…' }));

    const next = project('project-2', []);
    act(() => { useLibraryStore.setState({ projects: [next] }); });
    rendered.rerender(
      <CanvasActionsProvider>
        <HostedAccessGate>
          <TooltipProvider>
            <ProjectDetail onBack={() => undefined} onDialogOpenChange={() => undefined} project={next} />
          </TooltipProvider>
        </HostedAccessGate>
      </CanvasActionsProvider>,
    );
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(['pixels'], 'old.png', { type: 'image/png' })] } });
    expect(ingest).not.toHaveBeenCalled();
  });
});
