// @vitest-environment jsdom
import { useEffect } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { LibraryProject } from '@/lib/library/types';
import type { IngestSummary } from '@/lib/library/bulkIngest';
import { getHandleFromDataTransferItem } from '@/lib/platform/fsAccess';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { CanvasActionsProvider, useCanvasActionsRegistry, type CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

vi.mock('@/ui/projects/SyncControls', () => ({
  BrowserRefreshButton: () => null,
  RemoteProjectActions: () => null,
  ProjectCardSyncBadge: () => null,
}));

vi.mock('@/lib/library/storageUsage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/library/storageUsage')>()),
  browserStoragePersisted: vi.fn(async () => false),
  requestBrowserStoragePersistence: vi.fn(async () => false),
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
import {
  browserStoragePersisted,
  LIBRARY_STORAGE_COPY,
  requestBrowserStoragePersistence,
} from '@/lib/library/storageUsage';
import {
  askToKeepProjectsAfterSave,
  resetKeepProjectsAskForTests,
} from '@/lib/library/storagePersistence';
import { ProjectsSection } from './ProjectsSection';
import { PROJECTS_SECTION_COPY } from './projectsSectionCopy';

const getHandle = vi.mocked(getHandleFromDataTransferItem);
const ingest = vi.mocked(ingestFilesToProject);
const persistedMock = vi.mocked(browserStoragePersisted);
const requestMock = vi.mocked(requestBrowserStoragePersistence);
const originalLibrary = useLibraryStore.getState();
const originalEditor = useEditorStore.getState();

function project(id: string, name: string): LibraryProject {
  return { id, name, createdAt: 1, updatedAt: 1, documents: [] };
}

function deferredHandle() {
  let resolve!: (handle: FileSystemFileHandle | FileSystemDirectoryHandle | null) => void;
  const promise = new Promise<FileSystemFileHandle | FileSystemDirectoryHandle | null>((settle) => { resolve = settle; });
  return { promise, resolve };
}

function deferredBoolean() {
  let resolve!: (value: boolean) => void;
  const promise = new Promise<boolean>((settle) => { resolve = settle; });
  return { promise, resolve };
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

function renderProjects(actions?: CanvasActions) {
  return render(
    <CanvasActionsProvider>
      {actions ? <InstallActions actions={actions} /> : null}
      <TooltipProvider><ProjectsSection /></TooltipProvider>
    </CanvasActionsProvider>,
  );
}

async function flushMicrotasks(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(() => {
  getHandle.mockReset();
  ingest.mockReset();
  persistedMock.mockReset();
  requestMock.mockReset();
  persistedMock.mockResolvedValue(false);
  requestMock.mockResolvedValue(false);
  useEditorStore.setState({ hubOpen: true });
  useLibraryStore.setState({
    hydrated: true,
    hydrationStatus: 'ready',
    hydrationFailure: null,
    hubSection: 'projects',
    hubProjectId: null,
    projects: [project('shoes', 'Shoes'), project('coats', 'Coats')],
    remoteProjects: [],
  });
});

afterEach(() => {
  cleanup();
  useLibraryStore.setState(originalLibrary);
  useEditorStore.setState(originalEditor);
});

describe('ProjectsSection leave and storage feedback', () => {
  it('(a) reports how many photos were added when leaving Projects stops a card import mid-write', async () => {
    const showToast = vi.fn();
    let seenSignal: AbortSignal | undefined;
    ingest.mockImplementationOnce((_sources, _projectId, _store, options) => {
      seenSignal = options?.signal;
      return new Promise<IngestSummary>((resolve) => {
        const finish = () => resolve({ added: 3, skipped: [], total: 10, stopped: true });
        if (options?.signal?.aborted) {
          finish();
        } else {
          options?.signal?.addEventListener('abort', finish, { once: true });
        }
      });
    });

    const { unmount } = renderProjects({ showToast } as unknown as CanvasActions);
    dropFile('shoes', 'one.png', false);
    await waitFor(() => expect(ingest).toHaveBeenCalledTimes(1));
    expect(seenSignal?.aborted).toBe(false);

    unmount();
    expect(seenSignal?.aborted).toBe(true);
    await flushMicrotasks();

    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledWith(
      'Import into “Shoes” stopped when you left Projects: 3 photos added.',
      'info',
    );
  });

  it('(b) reports the before-adding message when leaving Projects stops a card import while preparing', async () => {
    const showToast = vi.fn();
    const pending = deferredHandle();
    getHandle.mockReturnValueOnce(pending.promise);

    const { unmount } = renderProjects({ showToast } as unknown as CanvasActions);
    dropFile('shoes', 'one.png', true);
    expect(document.querySelector('[data-project-card-wrap="shoes"]')?.getAttribute('data-ingest-phase')).toBe('preparing');

    unmount();
    await act(async () => pending.resolve(null));
    await flushMicrotasks();

    expect(ingest).not.toHaveBeenCalled();
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledWith(
      'Import into “Shoes” stopped when you left Projects, before any photos were added.',
      'info',
    );
  });

  it('uses singular countNoun when 1 photo was added before leaving, and before-adding copy when 0 were added', async () => {
    const showToast = vi.fn();
    const runWithAdded = async (added: number) => {
      showToast.mockClear();
      ingest.mockImplementationOnce((_sources, _projectId, _store, options) => new Promise<IngestSummary>((resolve) => {
        options?.signal?.addEventListener('abort', () => resolve({ added, skipped: [], total: 5, stopped: true }), { once: true });
      }));
      const { unmount } = renderProjects({ showToast } as unknown as CanvasActions);
      dropFile('shoes', 'one.png', false);
      await waitFor(() => expect(ingest).toHaveBeenCalled());
      unmount();
      await flushMicrotasks();
    };

    await runWithAdded(1);
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledWith(
      'Import into “Shoes” stopped when you left Projects: 1 photo added.',
      'info',
    );

    await runWithAdded(0);
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledWith(
      'Import into “Shoes” stopped when you left Projects, before any photos were added.',
      'info',
    );
    expect(PROJECTS_SECTION_COPY.importStoppedOnLeave(undefined, 3)).toBe(
      'Import stopped when you left Projects: 3 photos added.',
    );
    expect(PROJECTS_SECTION_COPY.importStoppedOnLeave(undefined, 0)).toBe(
      'Import stopped when you left Projects, before any photos were added.',
    );
  });

  it('stays silent when a project is deleted mid-import even if the section then unmounts', async () => {
    const showToast = vi.fn();
    const pending = deferredHandle();
    getHandle.mockReturnValueOnce(pending.promise);

    const { unmount } = renderProjects({ showToast } as unknown as CanvasActions);
    dropFile('shoes', 'one.png', true);

    act(() => {
      useLibraryStore.setState({ projects: [project('coats', 'Coats')] });
    });
    unmount();
    await act(async () => pending.resolve(null));
    await flushMicrotasks();

    expect(showToast).not.toHaveBeenCalled();
  });

  it('(c) shows the refused Keep on This Device outcome visibly without sr-only', async () => {
    persistedMock.mockResolvedValue(false);
    requestMock.mockResolvedValue(false);
    const { container } = renderProjects();

    const region = container.querySelector('[data-project-storage-announcement]');
    expect(region).not.toBeNull();
    expect(region?.classList.contains('sr-only')).toBe(true);

    const keep = await screen.findByRole('button', { name: LIBRARY_STORAGE_COPY.keepLabel });
    await userEvent.click(keep);

    await waitFor(() => {
      expect(region?.textContent).toBe(LIBRARY_STORAGE_COPY.keepRefused);
    });
    expect(region?.classList.contains('sr-only')).toBe(false);
    expect(region?.className).toContain('text-[11px]');
    expect(region?.className).toContain('text-secondary');
  });

  it('clears the storage status before each request and ignores double-clicks while in flight', async () => {
    const first = deferredBoolean();
    const second = deferredBoolean();
    persistedMock.mockResolvedValue(false);
    requestMock.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { container } = renderProjects();

    const region = container.querySelector('[data-project-storage-announcement]')!;
    const keep = await screen.findByRole('button', { name: LIBRARY_STORAGE_COPY.keepLabel });

    // Double-click while the first request is in flight: only one call fires.
    fireEvent.click(keep);
    fireEvent.click(keep);
    expect(requestMock).toHaveBeenCalledTimes(1);

    await act(async () => first.resolve(false));
    await waitFor(() => expect(region.textContent).toBe(LIBRARY_STORAGE_COPY.keepRefused));

    // A second click clears the live region first so assistive technology re-announces the same refusal.
    fireEvent.click(keep);
    expect(requestMock).toHaveBeenCalledTimes(2);
    expect(region.textContent).toBe('');
    expect(region.classList.contains('sr-only')).toBe(true);

    await act(async () => second.resolve(false));
    await waitFor(() => expect(region.textContent).toBe(LIBRARY_STORAGE_COPY.keepRefused));
    expect(region.classList.contains('sr-only')).toBe(false);
  });

  it('(d) moves focus to the New Project button when Keep on This Device is granted', async () => {
    persistedMock.mockResolvedValue(false);
    requestMock.mockResolvedValue(true);
    const { container } = renderProjects();

    const keep = await screen.findByRole('button', { name: LIBRARY_STORAGE_COPY.keepLabel });
    await userEvent.click(keep);

    const createButton = container.querySelector<HTMLButtonElement>('[data-project-create]');
    expect(createButton).not.toBeNull();
    await waitFor(() => {
      expect(container.querySelector('[data-project-keep-on-device]')).toBeNull();
      expect(document.activeElement).toBe(createButton);
    });
    const region = container.querySelector('[data-project-storage-announcement]');
    expect(region?.textContent).toBe(LIBRARY_STORAGE_COPY.keepGranted);
    expect(region?.classList.contains('sr-only')).toBe(false);
  });

  it('leaves focus alone if the person already moved focus elsewhere before a grant settles', async () => {
    const pending = deferredBoolean();
    persistedMock.mockResolvedValue(false);
    requestMock.mockReturnValueOnce(pending.promise);
    const { container } = renderProjects();

    const keep = await screen.findByRole('button', { name: LIBRARY_STORAGE_COPY.keepLabel });
    fireEvent.click(keep);

    const importButton = container.querySelector<HTMLButtonElement>('[data-project-import-folder]')!;
    importButton.focus();
    expect(document.activeElement).toBe(importButton);

    await act(async () => pending.resolve(true));
    await waitFor(() => expect(container.querySelector('[data-project-keep-on-device]')).toBeNull());
    expect(document.activeElement).toBe(importButton);
  });

  it.fails('does not let a stale initial browserStoragePersisted(false) overwrite a grant received from askToKeepProjectsAfterSave', async () => {
    // Defect at src/ui/hub/ProjectsSection.tsx:1058-1063:
    // The mount effect reads browserStoragePersisted() and blindly calls setPersisted(value).
    // If onProjectsKeptAfterSave fires (setPersisted(true)) before that read resolves with a stale false,
    // the stale false overwrites persisted back to false and reverts the storage status to best-effort.
    resetKeepProjectsAskForTests();
    useLibraryStore.setState({ projects: [] });
    const staleCheck = deferredBoolean();
    persistedMock.mockReturnValueOnce(staleCheck.promise);
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 (Macintosh) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0 Safari/537.36',
      userActivation: { hasBeenActive: true },
      storage: {
        persisted: () => Promise.resolve(false),
        persist: () => Promise.resolve(true),
      },
    });
    try {
      const { container } = renderProjects();
      expect(container.textContent).toContain(LIBRARY_STORAGE_COPY.bestEffort);

      // A save grants persistence while ProjectsSection's initial persisted() check is still pending.
      await act(async () => {
        askToKeepProjectsAfterSave();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      // Confirm the grant listener took effect before the stale check resolves.
      expect(container.textContent).toContain(LIBRARY_STORAGE_COPY.persisted);

      // The slower initial persisted() check settles with its pre-grant `false`.
      await act(async () => staleCheck.resolve(false));
      await flushMicrotasks();

      expect(container.textContent).toContain(LIBRARY_STORAGE_COPY.persisted);
    } finally {
      vi.unstubAllGlobals();
      resetKeepProjectsAskForTests();
    }
  });
});
