// @vitest-environment jsdom
// Delete project refuses while the panel's document work (Export all, Open,
// Add current, Save version) is in flight, at the row button and again at the
// confirmation, so a running export never loses its project underneath it.
// Remove refuses the same way: the confirmation stays open instead of closing as if done.
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import {
  PROJECT_BUSY_REFUSAL,
  PROJECT_CHANGE_STILL_FINISHING,
} from '@/ui/projects/refusedProjectControlCopy';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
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

vi.mock('@/ui/primitives', async () => ({
  Dropdown: (await import('@/ui/primitives/Dropdown')).Dropdown,
  IconButton: (await import('@/ui/primitives/IconButton')).IconButton,
  // The real one: whether it stays open on a refusal is what these tests are about.
  ConfirmDialog: (await import('@/ui/primitives/ConfirmDialog')).ConfirmDialog,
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
import { claimProjectVersionWorkLease, releaseProjectVersionWorkLease } from '@/ui/projects/projectVersionWorkLease';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { PROJECT_DETAIL_COPY, PROJECT_DOCUMENT_SELECTION_COPY } from '@/ui/projects/projectDetailCopy';
import { ProjectPanel } from './ProjectPanel';

/** The row's secondary actions live in its "…" menu: open it, then choose the item. */
async function chooseFromMenu(user: ReturnType<typeof userEvent.setup>, name: string | RegExp, project = 'Campaign'): Promise<void> {
  await user.click(screen.getByRole('button', { name: 'More actions for ' + project }));
  await user.click(await screen.findByRole('menuitem', { name }));
}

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

describe('ProjectPanel Delete project while busy', () => {
  it('refuses Delete while Export all runs, keeps it focusable, and allows it once the export settles', async () => {
    const campaign = project({ documents: [snapshotRef(), snapshotRef({ id: 'second-ref', title: 'Second.psd' })] });
    const actions = makeActions();
    let settleFile: ((file: File) => void) | undefined;
    mocks.actions.current = actions;
    mocks.projectDocumentToFile.mockImplementation(() => new Promise<File>((resolve) => { settleFile = resolve; }));
    useLibraryStore.setState({ projects: [campaign] });
    const user = userEvent.setup();
    render(<ProjectPanel />);
    const trigger = screen.getByRole('button', { name: 'More actions for Campaign' });

    await chooseFromMenu(user, 'Export all photos in Campaign');
    await waitFor(() => expect(mocks.projectDocumentToFile).toHaveBeenCalledTimes(1));

    await user.click(trigger);
    const busyDelete = await screen.findByRole('menuitem', { name: 'Delete project Campaign, unavailable: ' + PROJECT_BUSY_REFUSAL });
    expect(busyDelete.getAttribute('aria-disabled')).toBe('true');
    await user.click(busyDelete);
    expect(screen.queryByRole('alertdialog', { name: 'Delete Project' })).toBeNull();
    expect(deleteProject).not.toHaveBeenCalled();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(window.document.activeElement).toBe(trigger));

    let pending = 2;
    while (pending > 0) {
      await waitFor(() => expect(settleFile).toBeDefined());
      const settle = settleFile;
      settleFile = undefined;
      act(() => settle?.(new File(['x'], 'out.png', { type: 'image/png' })));
      pending -= 1;
    }
    await chooseFromMenu(user, 'Delete project Campaign');
    expect(screen.getByRole('alertdialog', { name: 'Delete Project' })).toBeTruthy();
  });

  it('refuses at the confirmation when document work starts after the dialog opened', async () => {
    const campaign = project({ documents: [snapshotRef()] });
    const actions = makeActions();
    mocks.actions.current = actions;
    useLibraryStore.setState({ projects: [campaign] });
    const user = userEvent.setup();
    render(<ProjectPanel />);
    await chooseFromMenu(user, 'Delete project Campaign');
    const dialog = screen.getByRole('alertdialog', { name: 'Delete Project' });
    const lease = claimProjectVersionWorkLease();
    expect(lease).not.toBeNull();
    try {
      await user.click(within(dialog).getByRole('button', { name: 'Delete Project' }));
      expect((await within(dialog).findByRole('alert')).textContent).toBe(PROJECT_CHANGE_STILL_FINISHING);
      expect(screen.getByRole('alertdialog', { name: 'Delete Project' })).toBe(dialog);
      expect(deleteProject).not.toHaveBeenCalled();
    } finally {
      if (lease) act(() => releaseProjectVersionWorkLease(lease));
    }
    await user.click(within(dialog).getByRole('button', { name: 'Delete Project' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(deleteProject).toHaveBeenCalledWith('project-1');
  });
});

describe('ProjectPanel Remove Document while busy', () => {
  const openRemove = async (user: ReturnType<typeof userEvent.setup>) => {
    mocks.actions.current = makeActions();
    useLibraryStore.setState({ projects: [project({ documents: [snapshotRef()] })] });
    render(<ProjectPanel />);
    await user.click(screen.getByRole('button', { name: 'Remove Hero retouch.psd from Campaign' }));
    const dialog = screen.getByRole('alertdialog', { name: PROJECT_DOCUMENT_SELECTION_COPY.removeOneTitle });
    return { dialog, confirm: () => user.click(within(dialog).getByRole('button', { name: PROJECT_DOCUMENT_SELECTION_COPY.removeOneTitle })) };
  };

  it('stays open and says why when document work starts after the dialog opened, then removes on the next press', async () => {
    const { dialog, confirm } = await openRemove(userEvent.setup());
    const lease = claimProjectVersionWorkLease();
    expect(lease).not.toBeNull();
    try {
      await confirm();
      expect((await within(dialog).findByRole('alert')).textContent).toBe(PROJECT_CHANGE_STILL_FINISHING);
      expect(screen.getByRole('alertdialog', { name: PROJECT_DOCUMENT_SELECTION_COPY.removeOneTitle })).toBe(dialog);
      expect(removeDocumentFromProject).not.toHaveBeenCalled();
    } finally {
      if (lease) act(() => releaseProjectVersionWorkLease(lease));
    }
    await confirm();
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(removeDocumentFromProject).toHaveBeenCalledTimes(1);
    expect(removeDocumentFromProject).toHaveBeenCalledWith('project-1', 'snapshot-ref');
  });

  it('stays open and says so when the removal fails', async () => {
    const { dialog, confirm } = await openRemove(userEvent.setup());
    removeDocumentFromProject.mockRejectedValueOnce(new Error('disk'));
    await confirm();
    expect((await within(dialog).findByRole('alert')).textContent).toBe(PROJECT_DETAIL_COPY.removeDocumentFailed);
    expect(screen.getByRole('alertdialog', { name: PROJECT_DOCUMENT_SELECTION_COPY.removeOneTitle })).toBe(dialog);
  });

  it('says the stored copy is deleted for good and files on the computer are not', async () => {
    const { dialog } = await openRemove(userEvent.setup());
    expect(within(dialog).getByText(PROJECT_DOCUMENT_SELECTION_COPY.removeOneBody(snapshotRef(), { name: 'Campaign' }))).toBeTruthy();
  });

  it('describes the photo as it is now when a linked photo becomes a stored one while the confirmation is open', async () => {
    mocks.actions.current = makeActions();
    const linked = snapshotRef({ source: { kind: 'handle', handle: {} as FileSystemFileHandle } });
    useLibraryStore.setState({ projects: [project({ documents: [linked] })] });
    const user = userEvent.setup();
    render(<ProjectPanel />);
    await user.click(screen.getByRole('button', { name: 'Remove Hero retouch.psd from Campaign' }));
    const dialog = screen.getByRole('alertdialog', { name: PROJECT_DOCUMENT_SELECTION_COPY.removeOneTitle });
    expect(dialog.textContent).toContain('The linked file stays on your device.');
    act(() => { useLibraryStore.setState({ projects: [project({ documents: [snapshotRef()] })] }); });
    expect(dialog.textContent).toContain('The copy stored in this project is deleted');
    expect(dialog.textContent).not.toContain('The linked file stays on your device.');
  });

  it('hands focus to the project’s menu once the removed row is gone', async () => {
    const { confirm } = await openRemove(userEvent.setup());
    removeDocumentFromProject.mockImplementationOnce(async () => { useLibraryStore.setState({ projects: [project()] }); });
    await confirm();
    await waitFor(() => expect(window.document.activeElement).toBe(screen.getByRole('button', { name: 'More actions for Campaign' })));
  });
});
