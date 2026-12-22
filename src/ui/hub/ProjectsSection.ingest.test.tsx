// @vitest-environment jsdom
import { useEffect } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import * as libraryDb from '@/lib/library/libraryDb';
import type { LibraryProject } from '@/lib/library/types';
import type { IngestSummary } from '@/lib/library/bulkIngest';
import { getHandleFromDataTransferItem } from '@/lib/platform/fsAccess';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { CanvasActionsProvider, useCanvasActionsRegistry, type CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { HostedAccessGate } from '@/ui/hosted/HostedAccessGate';
import { TooltipProvider } from '@/ui/primitives';
import { projectCardProgressCopy, projectCardStopLabel } from '@/ui/projects/projectCardCopy';
import { folderScanDepthNotice, folderScanUnreadableSubfoldersNotice, projectIngestScanning } from '@/ui/projects/folderScanCopy';

vi.mock('@/ui/projects/SyncControls', () => ({
  BrowserRefreshButton: () => null,
  RemoteProjectActions: () => null,
  ProjectCardSyncBadge: () => null,
  CloudBackupSection: () => null,
  PlaceholderDownloadButton: () => null,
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
  ingestSummaryToast: vi.fn(() => 'Added files.'),
}));

import { ingestFilesToProject } from '@/lib/library/bulkIngest';
import { ProjectsSection } from './ProjectsSection';

const getHandle = vi.mocked(getHandleFromDataTransferItem);
const ingest = vi.mocked(ingestFilesToProject);
const originalLibrary = useLibraryStore.getState();

function project(id: string, name: string): LibraryProject {
  return { id, name, createdAt: 1, updatedAt: 1, documents: [] };
}

function deferredHandle() {
  let resolve!: (handle: FileSystemFileHandle | FileSystemDirectoryHandle | null) => void;
  const promise = new Promise<FileSystemFileHandle | FileSystemDirectoryHandle | null>((settle) => { resolve = settle; });
  return { promise, resolve };
}

function deferredIngest() {
  let resolve!: (summary: IngestSummary) => void;
  const promise = new Promise<IngestSummary>((settle) => { resolve = settle; });
  return { promise, resolve };
}

function summary(stopped = false): IngestSummary {
  return { added: 1, skipped: [], total: 1, stopped };
}

function dropFile(projectId: string, name: string, withHandle = true): void {
  const card = document.querySelector(`[data-project-card-wrap="${projectId}"]`);
  expect(card).not.toBeNull();
  fireEvent.drop(card as Element, {
    dataTransfer: {
      files: [new File(['pixels'], name, { type: 'image/png' })],
      items: withHandle ? [{ kind: 'file' }] : [],
      types: ['Files'],
    },
  });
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
      <HostedAccessGate><TooltipProvider><ProjectsSection /></TooltipProvider></HostedAccessGate>
    </CanvasActionsProvider>,
  );
}

beforeEach(() => {
  getHandle.mockReset();
  ingest.mockReset();
  useLibraryStore.setState({
    hydrated: true,
    hydrationStatus: 'ready',
    hydrationFailure: null,
    hubProjectId: null,
    projects: [project('first', 'First project'), project('second', 'Second project')],
    remoteProjects: [],
  });
});

afterEach(() => {
  cleanup();
  useLibraryStore.setState(originalLibrary);
});

describe('Project card import ownership', () => {
  it('imports a depth-three photo and says once that a deeper subfolder was skipped', async () => {
    const file = new File(['pixels'], 'nested.png');
    const handle = { kind: 'file', name: file.name, getFile: async () => file };
    const readSkipped = vi.fn();
    let directory = { kind: 'directory', name: 'seven', values: readSkipped };
    for (let depth = 6; depth >= 1; depth -= 1) {
      const child = directory;
      const entries = depth === 3 ? [handle, child] : [child];
      directory = {
        kind: 'directory', name: depth.toString(),
        values: vi.fn(async function* () { yield* entries; }),
      };
    }
    getHandle.mockResolvedValueOnce(directory as unknown as FileSystemDirectoryHandle);
    ingest.mockResolvedValueOnce(summary());
    const showToast = vi.fn();
    renderProjects({ showToast } as unknown as CanvasActions);

    dropFile('first', 'folder');

    await waitFor(() => expect(ingest).toHaveBeenCalledTimes(1));
    expect(ingest.mock.calls[0]?.[0]).toEqual([{ file, handle }]);
    expect(readSkipped).not.toHaveBeenCalled();
    await waitFor(() => expect(document.querySelectorAll('[data-project-import-why] li')).toHaveLength(1));
    expect(document.querySelector('[data-project-import-why]')?.textContent).toBe(folderScanDepthNotice(1, 6));
    expect(showToast).not.toHaveBeenCalled();
  });

  it('re-reads the project after an import that found photos already in it, so a record set upright shows', async () => {
    const stored = { ...project('first', 'First project'), updatedAt: 5, documents: [{
      id: 'd1', title: 'big', width: 1600, height: 2400, layerCount: 1, thumbnail: null, addedAt: 1,
      source: { kind: 'snapshot' as const, tileDocumentId: 'upright' },
    }] };
    const read = vi.spyOn(libraryDb, 'loadProjectStrict').mockResolvedValue(stored);
    getHandle.mockResolvedValue(null);
    ingest.mockResolvedValueOnce({ added: 0, skipped: [], total: 1, stopped: false, alreadyInProject: 1 });
    renderProjects({ showToast: vi.fn() } as unknown as CanvasActions);

    dropFile('first', 'big.jpg', false);

    await waitFor(() => expect(useLibraryStore.getState().projects.find((p) => p.id === 'first')?.documents[0])
      .toMatchObject({ width: 1600, height: 2400 }));
    expect(read).toHaveBeenCalledWith('first');

    read.mockClear();
    ingest.mockResolvedValueOnce(summary());
    dropFile('second', 'new.png', false);
    await waitFor(() => expect(ingest).toHaveBeenCalledTimes(2));
    await act(async () => { await Promise.resolve(); });
    expect(read).not.toHaveBeenCalled();
    read.mockRestore();
  });

  it.each([
    ['stopped', { stopped: true }],
    ['storage-full', { stopped: true, storageFull: 'Storage is full.' }],
  ])('re-reads the project after an import that ended %s with no photo counted as already in it', async (_name, extra) => {
    const read = vi.spyOn(libraryDb, 'loadProjectStrict').mockResolvedValue({ ...project('first', 'First project'), updatedAt: 5 });
    getHandle.mockResolvedValue(null);
    ingest.mockResolvedValueOnce({ added: 0, skipped: [], total: 2, ...extra } as IngestSummary);
    renderProjects({ showToast: vi.fn() } as unknown as CanvasActions);

    dropFile('first', 'big.jpg', false);

    await waitFor(() => expect(read).toHaveBeenCalledWith('first'));
    read.mockRestore();
  });

  it('adds all 1,200 folder photos dropped on an existing card', async () => {
    let resumeRead!: () => void;
    const reading = new Promise<void>((resolve) => { resumeRead = resolve; });
    const directory = {
      kind: 'directory',
      async *values() {
        for (let index = 0; index < 1_200; index += 1) {
          if (index === 100) await reading;
          const name = `photo-${index.toString()}.png`;
          yield { kind: 'file', name, getFile: async () => new File(['pixels'], name) };
        }
      },
    } as unknown as FileSystemDirectoryHandle;
    getHandle.mockResolvedValueOnce(directory);
    ingest.mockImplementationOnce(async (sources) => ({
      added: sources.length, skipped: [], total: sources.length, stopped: false,
    }));
    renderProjects();

    dropFile('first', 'photo-0.png');
    try {
      await screen.findByText(projectIngestScanning(64));
      expect(screen.getByRole('button', { name: projectCardStopLabel('First project', 'preparing') })).toBeTruthy();
      expect(ingest).not.toHaveBeenCalled();
    } finally {
      await act(async () => resumeRead());
    }

    await waitFor(() => expect(ingest).toHaveBeenCalledTimes(1));
    expect(ingest.mock.calls[0]?.[1]).toBe('first');
    expect(ingest.mock.calls[0]?.[0]).toHaveLength(1_200);
    expect(ingest.mock.calls[0]?.[0][1_199]?.handle?.name).toBe('photo-1199.png');
  });

  it('reserves one card before handle resolution and Stop discards its late selection', async () => {
    const pending = deferredHandle();
    getHandle.mockReturnValue(pending.promise);
    renderProjects();

    dropFile('first', 'one.png');
    expect(document.querySelector('[data-project-card-wrap="first"]')?.getAttribute('data-ingest-phase')).toBe('preparing');
    expect(screen.getByRole('button', { name: projectCardStopLabel('First project', 'preparing') })).toBeTruthy();
    dropFile('first', 'duplicate.png');
    expect(getHandle).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: projectCardStopLabel('First project', 'preparing') }));
    await act(async () => pending.resolve(null));
    expect(ingest).not.toHaveBeenCalled();
    expect(document.querySelector('[data-project-card-wrap="first"]')?.getAttribute('data-ingest-phase')).toBeNull();
  });

  it('invalidates pending source preparation when its project is removed', async () => {
    const pending = deferredHandle();
    getHandle.mockReturnValue(pending.promise);
    renderProjects();

    dropFile('first', 'one.png');
    act(() => {
      useLibraryStore.setState({ projects: [project('second', 'Second project')] });
    });
    await act(async () => pending.resolve(null));

    expect(ingest).not.toHaveBeenCalled();
    expect(document.querySelector('[data-project-card-wrap="first"]')).toBeNull();
  });

  it('keeps different cards independent while both source resolutions wait', async () => {
    const first = deferredHandle();
    const second = deferredHandle();
    getHandle.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    renderProjects();

    dropFile('first', 'one.png');
    dropFile('second', 'two.png');
    expect(getHandle).toHaveBeenCalledTimes(2);
    expect(document.querySelector('[data-project-card-wrap="first"]')?.getAttribute('data-ingest-phase')).toBe('preparing');
    expect(document.querySelector('[data-project-card-wrap="second"]')?.getAttribute('data-ingest-phase')).toBe('preparing');

    fireEvent.click(screen.getByRole('button', { name: projectCardStopLabel('First project', 'preparing') }));
    fireEvent.click(screen.getByRole('button', { name: projectCardStopLabel('Second project', 'preparing') }));
    await act(async () => { first.resolve(null); second.resolve(null); });
    expect(ingest).not.toHaveBeenCalled();
  });

  it('admits a replacement after Stop without letting the old preparation clear its progress', async () => {
    const oldHandle = deferredHandle();
    const newHandle = deferredHandle();
    const replacementWrite = deferredIngest();
    getHandle.mockReturnValueOnce(oldHandle.promise).mockReturnValueOnce(newHandle.promise);
    ingest.mockReturnValueOnce(replacementWrite.promise);
    renderProjects();

    dropFile('first', 'old.png');
    fireEvent.click(screen.getByRole('button', { name: projectCardStopLabel('First project', 'preparing') }));
    dropFile('first', 'new.png');
    await act(async () => oldHandle.resolve(null));
    expect(document.querySelector('[data-project-card-wrap="first"]')?.getAttribute('data-ingest-phase')).toBe('preparing');
    expect(ingest).not.toHaveBeenCalled();

    await act(async () => newHandle.resolve(null));
    await waitFor(() => expect(ingest).toHaveBeenCalledTimes(1));
    expect(ingest.mock.calls[0]?.[1]).toBe('first');
    expect(document.querySelector('[data-project-card-wrap="first"]')?.getAttribute('data-ingest-phase')).toBe('adding');
    await act(async () => replacementWrite.resolve(summary()));
    expect(document.querySelector('[data-project-card-wrap="first"]')?.getAttribute('data-ingest-phase')).toBeNull();
  });

  it('publishes known progress while a successful file add is pending', async () => {
    const write = deferredIngest();
    ingest.mockReturnValueOnce(write.promise);
    renderProjects();

    dropFile('first', 'one.png', false);
    await waitFor(() => expect(ingest).toHaveBeenCalledTimes(1));
    const progress = screen.getByRole('progressbar', { name: projectCardProgressCopy('First project', 0, 1).label });
    expect(progress.getAttribute('aria-valuenow')).toBe('0');
    const options = ingest.mock.calls[0]?.[3];
    expect(options?.signal?.aborted).toBe(false);

    act(() => options?.onProgress?.(1, 1, true));
    expect(progress.getAttribute('aria-valuenow')).toBe('1');
    expect(progress.getAttribute('aria-valuetext')).toBe(projectCardProgressCopy('First project', 1, 1).text);
    await act(async () => write.resolve(summary()));
    expect(document.querySelector('[data-project-card-wrap="first"]')?.getAttribute('data-ingest-phase')).toBeNull();
  });

  it('stops only the chosen card while another card completes its own write', async () => {
    const firstWrite = deferredIngest();
    const secondWrite = deferredIngest();
    ingest.mockImplementation((_sources, projectId) => projectId === 'first' ? firstWrite.promise : secondWrite.promise);
    renderProjects();

    dropFile('first', 'one.png', false);
    await waitFor(() => expect(ingest).toHaveBeenCalledTimes(1));
    dropFile('second', 'two.png', false);
    await waitFor(() => expect(ingest).toHaveBeenCalledTimes(2));
    const firstOptions = ingest.mock.calls.find((call) => call[1] === 'first')?.[3];
    const secondOptions = ingest.mock.calls.find((call) => call[1] === 'second')?.[3];
    expect(firstOptions?.signal?.aborted).toBe(false);
    expect(secondOptions?.signal?.aborted).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: projectCardStopLabel('First project', 'adding') }));
    expect(firstOptions?.signal?.aborted).toBe(true);
    expect(secondOptions?.signal?.aborted).toBe(false);
    await act(async () => secondWrite.resolve(summary()));
    expect(document.querySelector('[data-project-card-wrap="second"]')?.getAttribute('data-ingest-phase')).toBeNull();
    expect(document.querySelector('[data-project-card-wrap="first"]')?.getAttribute('data-ingest-phase')).toBe('stopping');

    await act(async () => firstWrite.resolve(summary(true)));
    expect(document.querySelector('[data-project-card-wrap="first"]')?.getAttribute('data-ingest-phase')).toBeNull();
  });

  it('holds the card in stopping state until the started file-boundary write settles', async () => {
    const write = deferredIngest();
    ingest.mockReturnValueOnce(write.promise);
    renderProjects();

    dropFile('first', 'one.png', false);
    await waitFor(() => expect(ingest).toHaveBeenCalledTimes(1));
    const options = ingest.mock.calls[0]?.[3];
    expect(options?.signal?.aborted).toBe(false);
    expect(document.querySelector('[data-project-card-wrap="first"]')?.getAttribute('data-ingest-phase')).toBe('adding');

    fireEvent.click(screen.getByRole('button', { name: projectCardStopLabel('First project', 'adding') }));
    expect(options?.signal?.aborted).toBe(true);
    expect(document.querySelector('[data-project-card-wrap="first"]')?.getAttribute('data-ingest-phase')).toBe('stopping');
    expect(screen.getByRole('button', { name: projectCardStopLabel('First project', 'stopping') }).getAttribute('aria-disabled')).toBe('true');

    await act(async () => write.resolve(summary(true)));
    expect(document.querySelector('[data-project-card-wrap="first"]')?.getAttribute('data-ingest-phase')).toBeNull();
  });

  it('speaks a card-drop failure by toast when another project is opened before it settles, and speaks only by banner when visible', async () => {
    const showToast = vi.fn();
    const actions = { showToast } as unknown as CanvasActions;
    useEditorStore.setState({ hubOpen: true });
    useLibraryStore.setState({ hubSection: 'projects', hubProjectId: null });

    // Case 1: Drop onto project A's card, open project B before it settles -> banner is filtered out, so toast MUST fire.
    const failingWrite = deferredIngest();
    ingest.mockReturnValueOnce(failingWrite.promise);
    renderProjects(actions);

    dropFile('first', 'corrupt.png', false);
    await waitFor(() => expect(ingest).toHaveBeenCalledTimes(1));

    // Switch to project B before project A's drop settles.
    act(() => {
      useLibraryStore.setState({ hubProjectId: 'second' });
    });

    await act(async () => failingWrite.resolve({
      added: 0,
      skipped: [{ name: 'corrupt.png', reason: 'Could not decode image.' }],
      total: 1,
      stopped: false,
    }));

    // Banner for project A is NOT on screen in project B's view, so toast MUST speak it once.
    expect(document.querySelector('[data-project-import-results]')).toBeNull();
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledWith('Added files.', 'error');

    // Case 2: Return to projects grid and drop onto project A's card while staying on grid -> banner speaks it, NO toast.
    showToast.mockClear();
    act(() => {
      useLibraryStore.setState({ hubProjectId: null });
    });
    const visibleWrite = deferredIngest();
    ingest.mockReturnValueOnce(visibleWrite.promise);
    dropFile('first', 'good.png', false);
    await waitFor(() => expect(ingest).toHaveBeenCalledTimes(2));
    await act(async () => visibleWrite.resolve(summary()));

    expect(document.querySelector('[data-project-import-results]')).not.toBeNull();
    expect(showToast).not.toHaveBeenCalled();
  });

  it('guards beforeunload while a card drop is resolving or adding and clears once settled', async () => {
    const fireBeforeUnload = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event;
    };
    const handle = deferredHandle();
    const write = deferredIngest();
    getHandle.mockReturnValueOnce(handle.promise);
    ingest.mockReturnValueOnce(write.promise);
    renderProjects();

    expect(fireBeforeUnload().defaultPrevented).toBe(false);

    dropFile('first', 'batch.png');
    await waitFor(() => expect(getHandle).toHaveBeenCalledTimes(1));
    expect(fireBeforeUnload().defaultPrevented).toBe(true);

    await act(async () => handle.resolve(null));
    await waitFor(() => expect(ingest).toHaveBeenCalledTimes(1));
    expect(fireBeforeUnload().defaultPrevented).toBe(true);

    await act(async () => write.resolve(summary()));
    await waitFor(() => expect(fireBeforeUnload().defaultPrevented).toBe(false));
  });

  it('isolates an unreadable file and subfolder in a dropped folder so readable photos still import', async () => {
    const first = new File(['pixels'], 'first.png');
    const second = new File(['pixels'], 'second.png');
    const firstHandle = { kind: 'file', name: first.name, getFile: async () => first };
    const secondHandle = { kind: 'file', name: second.name, getFile: async () => second };
    const badFileHandle = {
      kind: 'file',
      name: 'broken.png',
      getFile: async () => { throw Object.assign(new Error('Unreadable'), { name: 'NotReadableError' }); },
    };
    const lockedSub = {
      kind: 'directory',
      name: 'locked',
      values: vi.fn(() => ({
        [Symbol.asyncIterator]: () => ({
          next: () => Promise.reject(Object.assign(new Error('Denied'), { name: 'NotAllowedError' })),
        }),
      })),
    };
    const directory = {
      kind: 'directory',
      name: 'shoot',
      values: vi.fn(async function* () {
        yield firstHandle;
        yield badFileHandle;
        yield lockedSub;
        yield secondHandle;
      }),
    };
    getHandle.mockResolvedValueOnce(directory as unknown as FileSystemDirectoryHandle);
    ingest.mockResolvedValueOnce({ added: 2, skipped: [], total: 2, stopped: false });
    const showToast = vi.fn();
    useEditorStore.setState({ hubOpen: true });
    useLibraryStore.setState({ hubSection: 'projects', hubProjectId: null });
    renderProjects({ showToast } as unknown as CanvasActions);

    dropFile('first', 'shoot');

    await waitFor(() => expect(ingest).toHaveBeenCalledTimes(1));
    expect(ingest.mock.calls[0]?.[0]).toEqual([
      { file: first, handle: firstHandle },
      { file: second, handle: secondHandle },
    ]);
    await waitFor(() => {
      const notice = document.querySelector('[data-project-import-results]');
      expect(notice?.textContent).toContain('1 skipped');
      // One summary: what the scan could not open is in the result, not a toast of its own.
      expect(notice?.textContent).toContain(folderScanUnreadableSubfoldersNotice(1));
    });
    expect(showToast).not.toHaveBeenCalled();
  });

  it('leads from the summary on the projects list to the photos the drop added', async () => {
    getHandle.mockResolvedValue(null);
    ingest.mockImplementationOnce(async (_sources, projectId, _deps, options) => {
      const added = { id: 'new-photo', title: 'new', width: 10, height: 10, layerCount: 1, thumbnail: null, addedAt: 5,
        source: { kind: 'snapshot' as const, tileDocumentId: 'tiles' } };
      useLibraryStore.setState(state => ({ projects: state.projects.map(entry => (
        entry.id === projectId ? { ...entry, documents: [added] } : entry)) }));
      options?.onWritten?.([{ ref: added, fileName: 'new.png' }]);
      return summary();
    });
    useEditorStore.setState({ hubOpen: true });
    useLibraryStore.setState({ hubSection: 'projects', hubProjectId: null });
    renderProjects({ showToast: vi.fn() } as unknown as CanvasActions);

    dropFile('first', 'new.png', false);
    fireEvent.click(await screen.findByRole('button', { name: 'Show New Photos' }));

    expect(useLibraryStore.getState().hubProjectId).toBe('first');
    await waitFor(() => expect((document.activeElement as HTMLElement | null)?.dataset.projectPhotoTarget).toBe('new-photo'), { timeout: 20_000 });
  }, 30_000);

  it('reports skipped camera RAW files in a dropped folder, ignores .DS_Store, and forwards no-handle unsupported files', async () => {
    const first = new File(['pixels'], 'first.jpg');
    const second = new File(['pixels'], 'second.jpg');
    const firstHandle = { kind: 'file', name: first.name, getFile: async () => first };
    const secondHandle = { kind: 'file', name: second.name, getFile: async () => second };
    const rawHandle = { kind: 'file', name: 'shot.cr2', getFile: vi.fn() };
    const dsStoreHandle = { kind: 'file', name: '.DS_Store', getFile: vi.fn() };
    const directory = {
      kind: 'directory',
      name: 'shoot',
      values: vi.fn(async function* () {
        yield firstHandle;
        yield rawHandle;
        yield dsStoreHandle;
        yield secondHandle;
      }),
    };
    getHandle.mockResolvedValueOnce(directory as unknown as FileSystemDirectoryHandle);
    ingest.mockResolvedValueOnce({ added: 2, skipped: [], total: 2, stopped: false });
    useEditorStore.setState({ hubOpen: true });
    useLibraryStore.setState({ hubSection: 'projects', hubProjectId: null });
    renderProjects({ showToast: vi.fn() } as unknown as CanvasActions);

    dropFile('first', 'shoot');

    await waitFor(() => expect(ingest).toHaveBeenCalledTimes(1));
    expect(ingest.mock.calls[0]?.[0]).toEqual([
      { file: first, handle: firstHandle },
      { file: second, handle: secondHandle },
    ]);
    expect(rawHandle.getFile).not.toHaveBeenCalled();
    expect(dsStoreHandle.getFile).not.toHaveBeenCalled();
    await waitFor(() => {
      const notice = document.querySelector('[data-project-import-results]');
      expect(notice?.textContent).toContain('1 skipped');
    });

    // No-handle drop of an unsupported file reaches bulkIngest so Import Results reports it consistently with ProjectDetail.
    ingest.mockResolvedValueOnce({ added: 0, skipped: [{ name: 'only.cr2', reason: 'camera RAW' }], total: 1, stopped: false });
    dropFile('second', 'only.cr2', false);
    await waitFor(() => expect(ingest).toHaveBeenCalledTimes(2));
    expect(ingest.mock.calls[1]?.[0].map((source) => source.file.name)).toEqual(['only.cr2']);
  });

  it('keeps a handle-less loose photo when a card drop mixes a folder handle and fewer DataTransfer.files entries', async () => {
    const inside = new File(['pixels'], 'inside.jpg');
    const loose = new File(['pixels'], 'loose.jpg');
    const insideHandle = { kind: 'file', name: inside.name, getFile: async () => inside };
    const directory = {
      kind: 'directory',
      name: 'shoot',
      values: vi.fn(async function* () {
        yield insideHandle;
      }),
    };
    getHandle
      .mockResolvedValueOnce(directory as unknown as FileSystemDirectoryHandle)
      .mockResolvedValueOnce(null);
    ingest.mockResolvedValueOnce({ added: 2, skipped: [], total: 2, stopped: false });
    renderProjects({ showToast: vi.fn() } as unknown as CanvasActions);

    const card = document.querySelector('[data-project-card-wrap="first"]');
    expect(card).not.toBeNull();
    fireEvent.drop(card as Element, {
      dataTransfer: {
        files: [loose],
        items: [{ kind: 'file' }, { kind: 'file' }],
        types: ['Files'],
      },
    });

    await waitFor(() => expect(ingest).toHaveBeenCalledTimes(1));
    expect(ingest.mock.calls[0]?.[0].map((source) => source.file.name)).toEqual(['inside.jpg', 'loose.jpg']);
  });

  it('disarms beforeunload if a card drop fails or ProjectsSection unmounts mid-import', async () => {
    const fireBeforeUnload = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    let failWrite = null as ((reason: unknown) => void) | null;
    const failingWrite = new Promise<IngestSummary>((_resolve, reject) => { failWrite = reject; });
    getHandle.mockResolvedValueOnce(null);
    ingest.mockReturnValueOnce(failingWrite);
    renderProjects();

    dropFile('first', 'broken.png');
    await waitFor(() => expect(ingest).toHaveBeenCalledTimes(1));
    expect(fireBeforeUnload()).toBe(true);

    await act(async () => failWrite?.(new Error('Storage failed')));
    await waitFor(() => expect(fireBeforeUnload()).toBe(false));

    // Unmounting mid-resolve must also release the unload guard immediately.
    const hanging = deferredHandle();
    getHandle.mockReturnValueOnce(hanging.promise);
    dropFile('first', 'hanging.png');
    await waitFor(() => expect(fireBeforeUnload()).toBe(true));

    cleanup();
    expect(fireBeforeUnload()).toBe(false);
  });
});
