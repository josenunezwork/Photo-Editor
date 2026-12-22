// Shared setup for the ProjectDetail.interactions*.test.tsx files (split so the files run in parallel).
import { Fragment, StrictMode, useEffect } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { getHandleFromDataTransferItem, supportsDirectoryPicker } from '@/lib/platform/fsAccess';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { publishAutomationJobCoordinator } from '@/automationRuntime/automationJobCoordinatorStore';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { CanvasActionsProvider, useCanvasActionsRegistry, type CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { HostedAccessGate } from '@/ui/hosted/HostedAccessGate';
import { TooltipProvider } from '@/ui/primitives';
import { ingestFilesToProject } from '@/lib/library/bulkIngest';
import { ProjectDetail } from './ProjectDetail';
import { discardProjectNotesDraft } from './projectNotesDraftSession';
import { afterEach, beforeEach, expect, vi } from 'vitest';

/** Rename, colour, delete and the secondary actions live in the page's one Project options menu. */
export async function chooseProjectOption(user: ReturnType<typeof userEvent.setup>, name: string): Promise<void> {
  await user.click(screen.getByRole('button', { name: 'Project options' }));
  await user.click(await screen.findByRole('menuitem', { name }));
}

const initialLibrary = useLibraryStore.getState();
const initialJobs = useAutomationJobsStore.getState();
const initialEditor = useEditorStore.getState();
const initialAsk = useAgentWorkspaceStore.getState();
export const ingest = vi.mocked(ingestFilesToProject);
export const getHandle = vi.mocked(getHandleFromDataTransferItem);

export function deferredHandle() {
  let resolve!: (handle: FileSystemFileHandle | FileSystemDirectoryHandle | null) => void;
  const promise = new Promise<FileSystemFileHandle | FileSystemDirectoryHandle | null>((settle) => { resolve = settle; });
  return { promise, resolve };
}

export function dropOnDetail(projectId: string): void {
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

export function versionedDocument(): LibraryDocumentRef {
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

export function project(id = 'project-1', documents: LibraryDocumentRef[] = [versionedDocument()]): LibraryProject {
  return { id, name: 'Portrait project', createdAt: 1, updatedAt: 1, documents };
}

export function InstallActions({ actions }: { actions: CanvasActions }) {
  const { setActions } = useCanvasActionsRegistry();
  useEffect(() => { setActions(actions); }, [actions, setActions]);
  return null;
}

export function renderDetail(shown: LibraryProject, actions?: CanvasActions, strict = false, focusAfterCreation = false) {
  return render(detailTree(shown, actions, strict, focusAfterCreation));
}

/** The page as `renderDetail` mounts it, for a `rerender` with a changed project. */
export function detailTree(shown: LibraryProject, actions?: CanvasActions, strict = false, focusAfterCreation = false) {
  const Mode = strict ? StrictMode : Fragment;
  return (
    <Mode><CanvasActionsProvider>
      {actions ? <InstallActions actions={actions} /> : null}
      <HostedAccessGate>
        <TooltipProvider>
          <ProjectDetail focusAfterCreation={focusAfterCreation} onBack={() => undefined} onDialogOpenChange={() => undefined} project={shown} />
        </TooltipProvider>
      </HostedAccessGate>
    </CanvasActionsProvider></Mode>
  );
}

export function RoutedProjectDetail() {
  const shown = useLibraryStore(state => state.projects.find(item => item.id === state.hubProjectId));
  const selectProject = useLibraryStore(state => state.selectHubProject);
  return shown ? <ProjectDetail onBack={() => selectProject(null)} onDialogOpenChange={() => undefined} project={shown} /> : null;
}

export function controlledAnimationFrames() {
  const pending = new Map<number, FrameRequestCallback>();
  let nextId = 0;
  const request = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    const id = ++nextId;
    pending.set(id, callback);
    return id;
  });
  const cancel = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
    pending.delete(id);
  });
  return {
    flush: () => {
      const callbacks = [...pending.values()];
      pending.clear();
      act(() => {
        for (const callback of callbacks) callback(performance.now());
      });
    },
    pending: () => pending.size,
    restore: () => {
      request.mockRestore();
      cancel.mockRestore();
    },
  };
}


/** Registers the per-test setup and teardown every Project Detail interaction file shares. */
export function installProjectDetailHarness(): void {
  beforeEach(() => {
    publishAutomationJobCoordinator({
      submitProjectBatch: vi.fn(), runAiTreatmentCanary: vi.fn(), requestJobControl: vi.fn(),
      setJobPinned: vi.fn(), setJobNotBefore: vi.fn(), markJobReviewed: vi.fn(), submitProjectMethod: vi.fn(),
      runner: { capability: { available: true, mode: 'test-fifo' }, latestPumpFailure: null },
    });
    discardProjectNotesDraft('project-1');
    discardProjectNotesDraft('project-2');
    localStorage.clear();
    Element.prototype.scrollIntoView = vi.fn();
    ingest.mockClear();
    getHandle.mockReset();
    vi.mocked(supportsDirectoryPicker).mockReturnValue(false);
    useEditorStore.setState({ hubOpen: true });
    useLibraryStore.setState({ projects: [project()], hubSection: 'projects', hubProjectId: 'project-1', cullRequest: null, projectAutomationProjectId: null });
  });
  afterEach(() => {
    cleanup();
    publishAutomationJobCoordinator(null);
    discardProjectNotesDraft('project-1');
    discardProjectNotesDraft('project-2');
    useLibraryStore.setState(initialLibrary);
    useAutomationJobsStore.setState(initialJobs);
    useEditorStore.setState(initialEditor);
    useAgentWorkspaceStore.setState(initialAsk);
  });
}
