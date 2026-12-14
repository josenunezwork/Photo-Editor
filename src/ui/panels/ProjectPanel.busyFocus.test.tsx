// @vitest-environment jsdom
import { projectDeleteConfirmationBody } from '@/ui/projects/projectDeleteCopy';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import {
  PROJECT_BUSY_REFUSAL,
  PROJECT_NO_ACTIVE_DOCUMENT_REFUSAL,
  PROJECT_NO_DOCUMENTS_REFUSAL,
  PROJECT_PLACEHOLDER_REFUSAL,
} from '@/ui/projects/refusedProjectControlCopy';
import userEvent from '@testing-library/user-event';
import { useState, type ReactNode } from 'react';
import { LIBRARY_STORAGE_COPY } from '@/lib/library/storageUsage';
import { PROJECT_CLEANUP_COPY } from '@/ui/projects/projectCleanupCopy';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  actions: { current: null as unknown },
  addCurrentDocument: vi.fn(),
  assessCapacity: vi.fn(),
  downloadBlob: vi.fn(),
  ensureReadPermission: vi.fn(),
  getLink: vi.fn(),
  link: { current: undefined as undefined | { projectId: string; refId: string } },
  openProjectHub: vi.fn(),
  projectDocumentToFile: vi.fn(),
  readLinkedFile: vi.fn(),
  rememberLink: vi.fn(),
}));

function TestDialog({
  children,
  open,
  title,
}: {
  children: ReactNode;
  open: boolean;
  title: string;
}) {
  return open ? <div aria-label={title} role="dialog">{children}</div> : null;
}

function TestConfirmDialog({
  body,
  confirmLabel,
  onConfirm,
  onOpenChange,
  open,
  title,
}: {
  body: string;
  confirmLabel: string;
  onConfirm: () => void | Promise<void>;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  title: string;
}) {
  const [error, setError] = useState<string | null>(null);
  if (!open) {
    return null;
  }

  return (
    <div aria-label={title} role="alertdialog">
      <p>{body}</p>
      {error ? <p role="alert">{error}</p> : null}
      <button onClick={() => onOpenChange(false)} type="button">Cancel</button>
      <button
        onClick={() => {
          void Promise.resolve(onConfirm()).then(() => onOpenChange(false)).catch((failure: unknown) => {
            setError(failure instanceof Error ? failure.message : PROJECT_CLEANUP_COPY.deleteFailed);
          });
        }}
        type="button"
      >
        {confirmLabel}
      </button>
    </div>
  );
}

vi.mock('@/ui/primitives', () => ({
  ConfirmDialog: TestConfirmDialog,
  Dialog: TestDialog,
  DialogButtons: ({
    actionLabel,
    disabled,
    onCancel,
  }: {
    actionLabel: string;
    disabled?: boolean;
    onCancel: () => void;
  }) => (
    <div>
      <button onClick={onCancel} type="button">Cancel</button>
      <button disabled={disabled} type="submit">{actionLabel}</button>
    </div>
  ),
  Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({
  useCanvasActions: () => mocks.actions.current,
}));
vi.mock('@/lib/shell/projectHub', () => ({
  openProjectHub: mocks.openProjectHub,
}));
vi.mock('@/lib/export/encode', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/export/encode')>()),
  downloadBlob: mocks.downloadBlob,
}));
vi.mock('@/lib/platform/fsAccess', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/platform/fsAccess')>()),
  ensureReadPermission: mocks.ensureReadPermission,
}));
vi.mock('@/lib/library/linkedSource', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/library/linkedSource')>();
  mocks.readLinkedFile.mockImplementation(real.readLinkedFile);
  return { ...real, readLinkedFile: mocks.readLinkedFile };
});
vi.mock('@/lib/library/projectDocuments', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/library/projectDocuments')>()),
  assessProjectSnapshotCapacity: mocks.assessCapacity,
  projectDocumentToFile: mocks.projectDocumentToFile,
}));
vi.mock('@/ui/projects/addCurrentDocument', () => ({
  addCurrentDocument: mocks.addCurrentDocument,
}));
vi.mock('@/ui/projects/projectDocumentLinkage', async importOriginal => ({
  ...(await importOriginal<typeof import('@/ui/projects/projectDocumentLinkage')>()),
  getProjectDocumentLink: mocks.getLink,
  rememberProjectDocumentLink: mocks.rememberLink,
}));

import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { createBlankDocument } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { ProjectPanel } from './ProjectPanel';
import { PROJECT_CREATE_COPY } from '@/ui/projects/projectCreateCopy';
import { PROJECT_RENAME_COPY } from '@/ui/projects/projectRenameCopy';

const originalLibraryActions = {
  addDocumentToProject: useLibraryStore.getState().addDocumentToProject,
  createProject: useLibraryStore.getState().createProject,
  deleteProject: useLibraryStore.getState().deleteProject,
  hydrateLibrary: useLibraryStore.getState().hydrateLibrary,
  pushDocumentVersionIfCapacity: useLibraryStore.getState().pushDocumentVersionIfCapacity,
  removeDocumentFromProject: useLibraryStore.getState().removeDocumentFromProject,
  renameProject: useLibraryStore.getState().renameProject,
  touchProjectOpened: useLibraryStore.getState().touchProjectOpened,
};

let addDocumentToProject: ReturnType<typeof vi.fn>;
let createProject: ReturnType<typeof vi.fn>;
let deleteProject: ReturnType<typeof vi.fn>;
let hydrateLibrary: ReturnType<typeof vi.fn>;
let pushDocumentVersionIfCapacity: ReturnType<typeof vi.fn>;
let removeDocumentFromProject: ReturnType<typeof vi.fn>;
let renameProject: ReturnType<typeof vi.fn>;
let touchProjectOpened: ReturnType<typeof vi.fn>;

function snapshotRef(overrides: Partial<LibraryDocumentRef> = {}): LibraryDocumentRef {
  return {
    addedAt: 10,
    height: 600,
    id: 'snapshot-ref',
    layerCount: 3,
    source: { fidelity: 'editable', kind: 'snapshot', tileDocumentId: 'tiles/snapshot-ref' },
    thumbnail: 'data:image/png;base64,AAAA',
    title: 'Hero retouch.psd',
    width: 800,
    ...overrides,
  };
}

function handleRef(overrides: Partial<LibraryDocumentRef> = {}): LibraryDocumentRef {
  const handle = {
    getFile: vi.fn(async () => new File(['linked'], 'Linked source.png', { type: 'image/png' })),
  } as unknown as FileSystemFileHandle;
  return {
    addedAt: 11,
    height: 480,
    id: 'handle-ref',
    layerCount: 1,
    source: { handle, kind: 'handle' },
    thumbnail: null,
    title: 'Linked source.png',
    width: 640,
    ...overrides,
  };
}

function placeholderRef(overrides: Partial<LibraryDocumentRef> = {}): LibraryDocumentRef {
  return {
    addedAt: 12,
    height: 900,
    id: 'remote-ref',
    layerCount: 2,
    source: { kind: 'placeholder', reason: 'remote-pending' },
    thumbnail: 'https://remote.example/unsafe.png',
    title: 'Remote concept',
    width: 1200,
    ...overrides,
  };
}

function project(overrides: Partial<LibraryProject> = {}): LibraryProject {
  return {
    createdAt: 1,
    documents: [],
    id: 'project-1',
    name: 'Campaign',
    updatedAt: 2,
    ...overrides,
  };
}

function makeActions(overrides: Partial<CanvasActions> = {}): CanvasActions {
  return {
    canAddDocumentTab: true,
    captureLibrarySnapshot: vi.fn(async () => ({
      estimatedBytes: 4096,
      fidelity: 'editable' as const,
      tileDocumentId: 'tiles/new-head',
    })),
    openFileByMode: vi.fn(async () => undefined),
    openLibrarySnapshotInTab: vi.fn(async () => ({ opened: true as const, fidelity: 'editable' as const })),
    showToast: vi.fn(),
    ...overrides,
  } as unknown as CanvasActions;
}

beforeEach(() => {
  useEditorStore.setState({
    hubOpen: false,
    experienceMode: 'pro',
    zenMode: false,
    showPanels: true,
    collapsedPanels: { ...useEditorStore.getState().collapsedPanels, project: false },
  });
  addDocumentToProject = vi.fn(async () => undefined);
  createProject = vi.fn(async (name: string) => project({ name }));
  deleteProject = vi.fn(async () => undefined);
  hydrateLibrary = vi.fn(async () => undefined);
  pushDocumentVersionIfCapacity = vi.fn(async () => undefined);
  removeDocumentFromProject = vi.fn(async () => undefined);
  renameProject = vi.fn(async () => undefined);
  touchProjectOpened = vi.fn(async () => undefined);
  useLibraryStore.setState({
    addDocumentToProject,
    createProject,
    deleteProject,
    hydrated: true,
    hydrationStatus: 'ready',
    pendingProjectCleanup: [],
    projectCleanupStatus: 'idle',
    hydrateLibrary,
    projects: [],
    pushDocumentVersionIfCapacity,
    removeDocumentFromProject,
    renameProject,
    touchProjectOpened,
  });
  useEditorStore.setState({ document: null });
  mocks.actions.current = null;
  mocks.addCurrentDocument.mockReset();
  mocks.assessCapacity.mockReset();
  mocks.assessCapacity.mockResolvedValue({ decision: 'save-requested' });
  mocks.downloadBlob.mockReset();
  mocks.ensureReadPermission.mockReset();
  mocks.ensureReadPermission.mockResolvedValue(true);
  mocks.getLink.mockReset();
  mocks.getLink.mockImplementation(() => mocks.link.current);
  mocks.link.current = undefined;
  mocks.openProjectHub.mockReset();
  mocks.projectDocumentToFile.mockReset();
  mocks.rememberLink.mockReset();
  mocks.rememberLink.mockImplementation((_documentId: string, link: { projectId: string; refId: string }) => {
    mocks.link.current = link;
  });
});

afterEach(() => {
  cleanup();
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  useEditorStore.setState({ document: null });
  useLibraryStore.setState({
    ...originalLibraryActions,
    hydrated: false,
    hydrationStatus: 'loading',
    projects: [],
  });
  mocks.actions.current = null;
  mocks.link.current = undefined;
  vi.clearAllMocks();
});

describe('ProjectPanel Remove from project while busy', () => {
  it('keeps Remove focusable and aria-disabled during document work, and a click opens no confirmation', async () => {
    const campaign = project({ documents: [snapshotRef()] });
    const actions = makeActions();
    let resolveAdd: ((ref: LibraryDocumentRef) => void) | undefined;
    mocks.actions.current = actions;
    mocks.addCurrentDocument.mockImplementation(() => new Promise<LibraryDocumentRef>((resolve) => { resolveAdd = resolve; }));
    useEditorStore.setState({ document: createBlankDocument(320, 200, 'Current edit') });
    useLibraryStore.setState({ projects: [campaign] });
    const user = userEvent.setup();
    render(<ProjectPanel />);
    const remove = screen.getByRole('button', { name: 'Remove Hero retouch.psd from Campaign' });
    await user.click(screen.getByRole('button', { name: 'Add current document to Campaign' }));
    await waitFor(() => expect(mocks.addCurrentDocument).toHaveBeenCalledTimes(1));
    remove.focus();
    const busyRemove = screen.getByRole('button', { name: 'Remove Hero retouch.psd from Campaign — ' + PROJECT_BUSY_REFUSAL }) as HTMLButtonElement;
    expect(busyRemove).toBe(remove);
    expect(window.document.activeElement).toBe(remove);
    expect(busyRemove.disabled).toBe(false);
    expect(busyRemove.getAttribute('aria-disabled')).toBe('true');
    await user.click(busyRemove);
    expect(screen.queryByRole('alertdialog', { name: 'Remove Document' })).toBeNull();
    expect(removeDocumentFromProject).not.toHaveBeenCalled();
    act(() => resolveAdd?.(snapshotRef({ id: 'new-ref', title: 'Current edit' })));
    await waitFor(() => expect(busyRemove.getAttribute('aria-disabled')).toBeNull());
  });
});
