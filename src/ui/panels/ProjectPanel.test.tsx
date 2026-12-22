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
import { documentTabLimitMessage } from '@/lib/document/documentTabLimit';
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
  readProjectLookLabels: vi.fn(),
  rememberLink: vi.fn(),
}));

function TestDialog({
  children,
  footer,
  open,
  title,
}: {
  children: ReactNode;
  footer?: ReactNode;
  open: boolean;
  title: string;
}) {
  return open ? <div aria-label={title} role="dialog">{children}{footer}</div> : null;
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

vi.mock('@/ui/primitives', async () => ({
  Dropdown: (await import('@/ui/primitives/Dropdown')).Dropdown,
  IconButton: (await import('@/ui/primitives/IconButton')).IconButton,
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
vi.mock('@/lib/library/libraryDb', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/library/libraryDb')>()),
  readProjectLookLabels: mocks.readProjectLookLabels,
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
import { APPLY_PROJECT_LOOK_LABEL, APPLY_PROJECT_LOOK_UNSAVED, takeProjectMethodsRequest } from '@/ui/projects/projectMethodsRequest';
import { PROJECT_CREATE_COPY } from '@/ui/projects/projectCreateCopy';
import { PROJECT_DETAIL_COPY, PROJECT_DOCUMENT_SELECTION_COPY } from '@/ui/projects/projectDetailCopy';
import { PROJECT_RENAME_COPY } from '@/ui/projects/projectRenameCopy';
import { installPlatformHost, webPlatformHost, type PlatformFoldersSection } from '@/lib/platform/host/platformHost';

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
  mocks.readProjectLookLabels.mockReset();
  mocks.readProjectLookLabels.mockResolvedValue(new Map());
  takeProjectMethodsRequest('project-1');
  mocks.rememberLink.mockReset();
  mocks.rememberLink.mockImplementation((_documentId: string, link: { projectId: string; refId: string }) => {
    mocks.link.current = link;
  });
});

afterEach(() => {
  cleanup();
  installPlatformHost(webPlatformHost);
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

describe('ProjectPanel', () => {
  it('keeps the busy create launcher focusable and refuses keyboard or pointer resubmission', async () => {
    const user = userEvent.setup();
    render(<ProjectPanel />);
    const launcher = screen.getByRole('button', { name: PROJECT_CREATE_COPY.title });
    await user.click(launcher);
    const dialog = screen.getByRole('dialog', { name: PROJECT_CREATE_COPY.title });
    const input = within(dialog).getByLabelText(PROJECT_CREATE_COPY.name);
    await user.type(input, 'Retained draft');
    expect(launcher.getAttribute('aria-disabled')).toBe('true');
    expect(launcher.hasAttribute('disabled')).toBe(false);
    act(() => launcher.focus());
    expect(document.activeElement).toBe(launcher);
    await user.keyboard('{Enter} ');
    await user.click(launcher);
    expect(screen.getAllByRole('dialog', { name: PROJECT_CREATE_COPY.title })).toHaveLength(1);
    expect((input as HTMLInputElement).value).toBe('Retained draft');
    expect(createProject).not.toHaveBeenCalled();
  });

  it('retains the requested project names and reports unconfirmed storage writes', async () => {
    const campaign = project();
    useLibraryStore.setState({ projects: [campaign] });
    createProject.mockRejectedValue(new Error('Storage is unavailable.'));
    renameProject.mockRejectedValue(new Error('Storage is unavailable.'));
    const actions = makeActions();
    mocks.actions.current = actions;
    const user = userEvent.setup();
    render(<ProjectPanel />);

    await user.click(screen.getByRole('button', { name: 'New Project' }));
    const createDialog = screen.getByRole('dialog', { name: 'New Project' });
    await user.type(within(createDialog).getByPlaceholderText('Name this project'), 'Launch');
    await user.click(within(createDialog).getByRole('button', { name: PROJECT_CREATE_COPY.create }));
    await screen.findByText(PROJECT_CREATE_COPY.unconfirmed('Launch'));
    expect(within(createDialog).getByLabelText(PROJECT_CREATE_COPY.name).getAttribute('readonly')).not.toBeNull();
    expect(createProject).toHaveBeenCalledOnce();
    await user.click(within(createDialog).getByRole('button', { name: PROJECT_CREATE_COPY.close }));
    await chooseFromMenu(user, 'Rename project Campaign');
    const renameDialog = screen.getByRole('dialog', { name: 'Rename Project' });
    const renameInput = within(renameDialog).getByLabelText('Name');
    await user.clear(renameInput);
    await user.type(renameInput, 'New name');
    await user.click(within(renameDialog).getByRole('button', { name: 'Rename' }));
    await screen.findByText(PROJECT_RENAME_COPY.unconfirmedBody);
    expect((renameInput as HTMLInputElement).value).toBe('New name');
    expect(renameProject).toHaveBeenCalledOnce();
    expect(actions.showToast).not.toHaveBeenCalled();
  });

  it('hydrates from the loading empty state and replaces it with actionable empty copy', () => {
    useLibraryStore.setState({ hydrated: false, hydrationStatus: 'loading', projects: [] });
    render(<ProjectPanel />);

    expect(screen.getByText('Loading projects…')).not.toBeNull();
    expect(hydrateLibrary).toHaveBeenCalledTimes(1);

    act(() => useLibraryStore.setState({ hydrated: true, hydrationStatus: 'ready' }));

    expect(screen.queryByText('Loading projects…')).toBeNull();
    expect(screen.getByText('No projects yet. Create one to group related documents.')).not.toBeNull();
  });

  it('validates and trims create/rename names and dispatches browser and delete actions', async () => {
    const campaign = project();
    useLibraryStore.setState({ projects: [campaign] });
    const user = userEvent.setup();
    render(<ProjectPanel />);

    // H8-3: the caption used to promise "durable" over an origin the app never
    // asked the browser to keep. It now reads from the one shared sentence.
    expect(screen.getByText(LIBRARY_STORAGE_COPY.bestEffort)).not.toBeNull();
    // The storage sentence sits in a collapsed disclosure, not a prose wall beside New Project.
    const storage = screen.getByText(LIBRARY_STORAGE_COPY.bestEffort).closest('details');
    expect(storage?.open).toBe(false);
    expect(storage?.querySelector('summary')?.textContent).toBe('How local projects are stored');
    expect(screen.getByText('0 documents')).not.toBeNull();
    expect(screen.getByText('No documents yet. Open a document, then use “Add current document”.')).not.toBeNull();
    await userEvent.setup().click(screen.getByRole('button', { name: 'More actions for Campaign' }));
    expect((await screen.findByRole('menuitem', { name: 'Add current document to Campaign, unavailable: ' + PROJECT_NO_ACTIVE_DOCUMENT_REFUSAL })).getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByRole('menuitem', { name: 'Export all photos in Campaign, unavailable: ' + PROJECT_NO_DOCUMENTS_REFUSAL }).getAttribute('aria-disabled')).toBe('true');
    await userEvent.setup().keyboard('{Escape}');

    await user.click(screen.getByRole('button', { name: 'New Project' }));
    const createDialog = screen.getByRole('dialog', { name: 'New Project' });
    const createInput = within(createDialog).getByPlaceholderText('Name this project');
    const createButton = within(createDialog).getByRole('button', { name: PROJECT_CREATE_COPY.create });
    expect((createButton as HTMLButtonElement).disabled).toBe(true);
    await user.type(createInput, '  Launch  ');
    expect((createButton as HTMLButtonElement).disabled).toBe(false);
    await user.click(createButton);
    expect(createProject).toHaveBeenCalledWith('Launch');
    expect(screen.queryByRole('dialog', { name: 'New Project' })).toBeNull();

    await chooseFromMenu(user, 'Rename project Campaign');
    const renameDialog = screen.getByRole('dialog', { name: 'Rename Project' });
    const renameInput = renameDialog.querySelector<HTMLInputElement>('input[data-project-rename-name="true"]');
    expect(renameInput?.value).toBe('Campaign');
    // `autoFocus` puts the caret straight into this field, so it has to carry a
    // name: a bare <span> beside it is not a label.
    expect(within(renameDialog).getByLabelText('Name')).toBe(renameInput);
    const renameButton = within(renameDialog).getByRole('button', { name: 'Rename' });
    expect((renameButton as HTMLButtonElement).disabled).toBe(true);
    await user.clear(renameInput as HTMLInputElement);
    await user.type(renameInput as HTMLInputElement, '  New Campaign  ');
    await user.click(renameButton);
    expect(renameProject).toHaveBeenCalledWith('project-1', 'New Campaign');

    await user.click(screen.getByRole('button', { name: 'Open Campaign in the Projects browser' }));
    expect(mocks.openProjectHub).toHaveBeenCalledWith({ projectId: 'project-1', section: 'projects' });

    await chooseFromMenu(user, 'Delete project Campaign');
    const deleteDialog = screen.getByRole('alertdialog', { name: 'Delete Project' });
    expect(deleteDialog.textContent).toContain(projectDeleteConfirmationBody({ name: 'Campaign', documents: [] }));
    await user.click(within(deleteDialog).getByRole('button', { name: 'Delete Project' }));
    expect(deleteProject).toHaveBeenCalledWith('project-1');
  });

  it('renders safe local thumbnails and source-specific document states and removal consequences', async () => {
    const snapshot = snapshotRef();
    const handle = handleRef();
    const placeholder = placeholderRef();
    useLibraryStore.setState({
      projects: [project({
        documents: [snapshot, handle, placeholder],
        notes: '  Client   approved the hero treatment and requested final delivery.  ',
      })],
    });
    const user = userEvent.setup();
    const { container } = render(<ProjectPanel />);

    expect(screen.getByText('3 documents')).not.toBeNull();
    expect(screen.getByRole('img', { name: 'Notes: Client approved the hero treatment and requested final delivery.' })).not.toBeNull();
    expect(container.querySelector('[data-project-document-thumbnail="snapshot-ref"]')).not.toBeNull();
    expect(container.querySelector('[data-project-document-thumbnail="remote-ref"]')).toBeNull();
    expect(screen.getByText('800×600')).not.toBeNull();
    expect(screen.getByText('640×480 · linked file')).not.toBeNull();
    expect(screen.getByText('On another device')).not.toBeNull();
    // Open stays focusable while refused so its tooltip can still explain why (aria-disabled, not disabled).
    expect(screen.getByRole('button', { name: 'Open Remote concept — ' + PROJECT_PLACEHOLDER_REFUSAL }).getAttribute('aria-disabled')).toBe('true');

    await user.click(screen.getByRole('button', { name: 'Remove Hero retouch.psd from Campaign' }));
    const removeSnapshot = screen.getByRole('alertdialog', { name: 'Remove Photo' });
    expect(removeSnapshot.textContent).toContain(PROJECT_DOCUMENT_SELECTION_COPY.removeOneBody(snapshot, { name: 'Campaign' }));
    await user.click(within(removeSnapshot).getByRole('button', { name: 'Remove Photo' }));
    expect(removeDocumentFromProject).toHaveBeenCalledWith('project-1', 'snapshot-ref');

    await user.click(screen.getByRole('button', { name: 'Remove Linked source.png from Campaign' }));
    const removeHandle = screen.getByRole('alertdialog', { name: 'Remove Photo' });
    expect(removeHandle.textContent).toContain(PROJECT_DOCUMENT_SELECTION_COPY.removeOneBody(handle, { name: 'Campaign' }));
    expect(removeHandle.textContent).toContain('The linked file stays on your device.');
    await user.click(within(removeHandle).getByRole('button', { name: 'Remove Photo' }));
    expect(removeDocumentFromProject).toHaveBeenCalledWith('project-1', 'handle-ref');
  });

  it('disables all document actions while an editable snapshot is in flight and reports the landed ref', async () => {
    const campaign = project({ documents: [snapshotRef()] });
    const document = createBlankDocument(320, 200, 'Current edit');
    const actions = makeActions();
    let resolveAdd: ((ref: LibraryDocumentRef) => void) | undefined;
    mocks.actions.current = actions;
    mocks.addCurrentDocument.mockImplementation(() => new Promise<LibraryDocumentRef>((resolve) => {
      resolveAdd = resolve;
    }));
    useEditorStore.setState({ document });
    useLibraryStore.setState({ projects: [campaign] });
    const user = userEvent.setup();
    render(<ProjectPanel />);
    const trigger = screen.getByRole('button', { name: 'More actions for Campaign' });

    await chooseFromMenu(user, 'Add current document to Campaign');
    await waitFor(() => expect(mocks.addCurrentDocument).toHaveBeenCalledTimes(1));
    expect(mocks.addCurrentDocument).toHaveBeenCalledWith(expect.objectContaining({
      actions,
      addDocumentToProject,
      document,
      fidelity: 'editable',
      projectId: 'project-1',
    }));
    // Focus came back to the "…" trigger when the menu closed.
    await waitFor(() => expect(window.document.activeElement).toBe(trigger));
    await user.click(trigger);
    const add = await screen.findByRole('menuitem', { name: 'Add current document to Campaign, unavailable: ' + PROJECT_BUSY_REFUSAL });
    expect(add.getAttribute('aria-disabled')).toBe('true');
    await user.click(add);
    expect(mocks.addCurrentDocument).toHaveBeenCalledTimes(1);
    const refusedExport = screen.getByRole('menuitem', { name: 'Export all photos in Campaign, unavailable: ' + PROJECT_BUSY_REFUSAL });
    expect(refusedExport.getAttribute('aria-disabled')).toBe('true');
    await user.click(refusedExport);
    expect(mocks.downloadBlob).not.toHaveBeenCalled();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(window.document.activeElement).toBe(trigger));
    const refusedOpen = screen.getByRole('button', { name: 'Open Hero retouch.psd — ' + PROJECT_BUSY_REFUSAL });
    expect(refusedOpen.getAttribute('aria-disabled')).toBe('true');
    await user.click(refusedOpen);
    expect(actions.openLibrarySnapshotInTab).not.toHaveBeenCalled();

    act(() => resolveAdd?.(snapshotRef({ id: 'new-ref', title: 'Current edit' })));
    await user.click(trigger);
    expect((await screen.findByRole('menuitem', { name: 'Add current document to Campaign' })).getAttribute('aria-disabled')).toBeNull();
    await user.keyboard('{Escape}');
    expect(actions.showToast).toHaveBeenCalledWith('Added “Current edit” to Campaign.', 'success');
  });

  it('requires an explicit confirmation before the flattened snapshot fallback', async () => {
    const document = createBlankDocument(320, 200, 'Large edit');
    const actions = makeActions();
    mocks.actions.current = actions;
    mocks.assessCapacity.mockResolvedValue({ decision: 'offer-flattened' });
    mocks.addCurrentDocument.mockResolvedValue(snapshotRef({ title: 'Large edit' }));
    useEditorStore.setState({ document });
    useLibraryStore.setState({ projects: [project()] });
    const user = userEvent.setup();
    render(<ProjectPanel />);

    await chooseFromMenu(user, 'Add current document to Campaign');
    const fallback = await screen.findByRole('alertdialog', { name: 'Save Flattened Version?' });
    expect(mocks.addCurrentDocument).not.toHaveBeenCalled();
    expect(fallback.textContent).toContain('layers, masks, and effects won’t stay separately editable');

    await user.click(within(fallback).getByRole('button', { name: 'Save Flattened' }));
    await waitFor(() => expect(mocks.addCurrentDocument).toHaveBeenCalledWith(expect.objectContaining({
      fidelity: 'flattened',
      projectId: 'project-1',
    })));
  });

  it('refuses a new tab at the cap, then opens a snapshot, records linkage, and saves a version', async () => {
    const ref = snapshotRef();
    const campaign = project({ documents: [ref] });
    const cappedActions = makeActions({ canAddDocumentTab: false });
    mocks.actions.current = cappedActions;
    useLibraryStore.setState({ projects: [campaign] });
    const user = userEvent.setup();
    const view = render(<ProjectPanel />);

    await user.click(screen.getByRole('button', { name: 'Open Hero retouch.psd' }));
    expect(cappedActions.showToast).toHaveBeenCalledWith(documentTabLimitMessage(), 'error');
    expect(cappedActions.openLibrarySnapshotInTab).not.toHaveBeenCalled();

    const openedDocument = createBlankDocument(800, 600, 'Original camera filename');
    const actions = makeActions({
      openLibrarySnapshotInTab: vi.fn(async () => {
        useEditorStore.setState({ document: openedDocument });
        return { opened: true as const, fidelity: 'editable' as const };
      }),
    });
    mocks.actions.current = actions;
    view.rerender(<ProjectPanel />);
    await user.click(screen.getByRole('button', { name: 'Open Hero retouch.psd' }));

    await waitFor(() => expect(actions.openLibrarySnapshotInTab).toHaveBeenCalledWith('tiles/snapshot-ref', 'Hero retouch.psd'));
    expect(mocks.rememberLink).toHaveBeenCalledWith(openedDocument.id, { projectId: 'project-1', refId: 'snapshot-ref', revisionAtOpen: openedDocument.revision, tileDocumentIdAtOpen: 'tiles/snapshot-ref',
      projectCreatedAt: 1, head: { tileDocumentId: 'tiles/snapshot-ref', revisionAtAdd: null } });
    expect(touchProjectOpened).toHaveBeenCalledWith('project-1', 'snapshot-ref');

    await user.click(await screen.findByRole('button', { name: 'More actions for Campaign' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Save a new version of Hero retouch.psd' }));
    await waitFor(() => expect(pushDocumentVersionIfCapacity).toHaveBeenCalledWith(
      'project-1',
      'snapshot-ref',
      expect.objectContaining({
        estimatedBytes: 4096,
        layerCount: 1,
        revision: openedDocument.revision,
        tileDocumentId: 'tiles/new-head',
      }),
      expect.objectContaining({ expectedHead: { tileDocumentId: 'tiles/snapshot-ref', revisionAtAdd: null } }),
    ));
    // The Library display name is separate from the snapshot's original filename.
    expect(pushDocumentVersionIfCapacity.mock.calls[0][2]).not.toHaveProperty('title');
  });

  it('switches to an already open photo even when the tab cap prevents a new tab', async () => {
    const ref = snapshotRef();
    useLibraryStore.setState({ projects: [project({ documents: [ref] })] });
    const edited = createBlankDocument(800, 600, ref.title);
    const other = createBlankDocument(400, 300, 'Other photo');
    mocks.getLink.mockImplementation((documentId: string) => documentId === edited.id
      ? { projectId: 'project-1', refId: ref.id, revisionAtOpen: edited.revision - 1 }
      : undefined);
    const session = useEditorStore.getState().captureDocumentSession();
    useDocumentTabsStore.setState({
      tabs: [
        { id: 'tab-edited', title: edited.name, dirty: true, kind: 'document', memoryBytes: 0, session: { ...session, document: edited } },
        { id: 'tab-other', title: other.name, dirty: false, kind: 'document', memoryBytes: 0, session: { ...session, document: other } },
      ],
      activeTabId: 'tab-other',
    });
    useEditorStore.setState({ document: other });
    const switchDocumentTab = vi.fn(async () => {});
    const actions = makeActions({ canAddDocumentTab: false, switchDocumentTab });
    mocks.actions.current = actions;
    const user = userEvent.setup();
    render(<ProjectPanel />);

    await user.click(screen.getByRole('button', { name: `Open ${ref.title}` }));

    expect(switchDocumentTab).toHaveBeenCalledExactlyOnceWith('tab-edited');
    expect(actions.openLibrarySnapshotInTab).not.toHaveBeenCalled();
    expect(actions.showToast).not.toHaveBeenCalled();
  });

  it('exports each available project document through the shared resolver and download seam', async () => {
    const ref = snapshotRef({ title: 'Hero final.psd' });
    const campaign = project({ documents: [ref] });
    const file = new File(['png'], 'source.png', { type: 'image/png' });
    const actions = makeActions();
    mocks.actions.current = actions;
    mocks.projectDocumentToFile.mockResolvedValue(file);
    useLibraryStore.setState({ projects: [campaign] });
    const user = userEvent.setup();
    render(<ProjectPanel />);

    await chooseFromMenu(user, 'Export all photos in Campaign');

    await waitFor(() => expect(mocks.projectDocumentToFile).toHaveBeenCalledWith(ref));
    expect(mocks.downloadBlob).toHaveBeenCalledWith(file, 'Hero final.png');
    expect(actions.showToast).toHaveBeenCalledWith('Exported 1 document.', 'success');
  });

  it.each([[true, 1], [false, 0]] as const)('exports a linked file through readLinkedFile with one read check (granted %s)', async (granted, reads) => {
    const ref = handleRef();
    const source = ref.source as { handle: FileSystemFileHandle };
    useLibraryStore.setState({ projects: [project({ documents: [ref] })] });
    mocks.actions.current = makeActions();
    mocks.ensureReadPermission.mockResolvedValue(granted);
    mocks.readLinkedFile.mockClear();
    const user = userEvent.setup();
    render(<ProjectPanel />);

    await chooseFromMenu(user, 'Export all photos in Campaign');

    await waitFor(() => expect(mocks.readLinkedFile).toHaveBeenCalledExactlyOnceWith(ref.source, { prompt: true }));
    await waitFor(() => expect(source.handle.getFile).toHaveBeenCalledTimes(reads));
    expect(mocks.ensureReadPermission).toHaveBeenCalledExactlyOnceWith(source.handle);
    expect(mocks.downloadBlob).toHaveBeenCalledTimes(reads);
  });

  it.each([
    {
      name: 'NotFoundError',
      setup: (handle: FileSystemFileHandle) => {
        vi.mocked(handle.getFile).mockRejectedValueOnce(new DOMException('missing', 'NotFoundError'));
      },
      expected: PROJECT_DETAIL_COPY.openLinkedFileMissing,
    },
    {
      name: 'NotAllowedError',
      setup: (handle: FileSystemFileHandle) => {
        vi.mocked(handle.getFile).mockRejectedValueOnce(new DOMException('denied', 'NotAllowedError'));
      },
      expected: PROJECT_DETAIL_COPY.openLinkedPanelPermissionDenied,
    },
    {
      name: 'SecurityError',
      setup: (handle: FileSystemFileHandle) => {
        vi.mocked(handle.getFile).mockRejectedValueOnce(new DOMException('blocked', 'SecurityError'));
      },
      expected: PROJECT_DETAIL_COPY.openLinkedPanelPermissionDenied,
    },
    {
      name: 'denied permission prompt',
      setup: () => {
        mocks.ensureReadPermission.mockResolvedValueOnce(false);
      },
      expected: PROJECT_DETAIL_COPY.openLinkedPanelPermissionDenied,
    },
    {
      name: 'unexpected failure falls back to openDocumentFailed',
      setup: (handle: FileSystemFileHandle) => {
        vi.mocked(handle.getFile).mockRejectedValueOnce(new TypeError('unexpected'));
      },
      expected: PROJECT_DETAIL_COPY.openDocumentFailed,
    },
  ])('reports clear linked-file failure messages when opening from ProjectPanel ($name)', async ({ setup, expected }) => {
    const ref = handleRef();
    setup((ref.source as { handle: FileSystemFileHandle }).handle);
    useLibraryStore.setState({ projects: [project({ documents: [ref] })] });
    const actions = makeActions({ openFileByMode: vi.fn(async () => ({ opened: true as const })) });
    mocks.actions.current = actions;
    const user = userEvent.setup();
    render(<ProjectPanel />);

    await user.click(screen.getByRole('button', { name: `Open ${ref.title}` }));

    await waitFor(() => expect(actions.showToast).toHaveBeenCalledWith(expected, 'error'));
  });

  it('opens a desktop folder-linked photo in ProjectPanel and reports lost folder access on no-access', async () => {
    const grantId = 'grant-folder-1';
    const folderRef: LibraryDocumentRef = {
      addedAt: 12,
      height: 900,
      id: 'folder-ref',
      layerCount: 1,
      source: { kind: 'folder', grantId, path: 'shoot/shelf.jpg' },
      thumbnail: null,
      title: 'shelf.jpg',
      width: 1200,
    };
    const read = vi.fn(async () => ({ ok: true as const, value: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]) }));
    installPlatformHost({
      ...webPlatformHost,
      folders: {
        read,
        grants: async () => ({ ok: true as const, value: [{ id: grantId, name: 'Shoot' }] }),
      } as unknown as PlatformFoldersSection,
    });
    useLibraryStore.setState({ projects: [project({ documents: [folderRef] })] });
    const openedDoc = createBlankDocument(1200, 900, 'shelf.jpg');
    const openFileByMode = vi.fn(async (_file: File, _mode: string, _opts?: unknown, _handle?: FileSystemFileHandle) => {
      useEditorStore.setState({ document: openedDoc });
      return { opened: true as const };
    });
    const actions = makeActions({ openFileByMode });
    mocks.actions.current = actions;
    const user = userEvent.setup();
    const view = render(<ProjectPanel />);

    await user.click(screen.getByRole('button', { name: 'Open shelf.jpg' }));

    await waitFor(() => expect(openFileByMode).toHaveBeenCalledTimes(1));
    expect(openFileByMode.mock.calls[0]?.[0]?.name).toBe('shelf.jpg');
    expect(openFileByMode.mock.calls[0]?.[3]).toBeUndefined();
    expect(actions.showToast).not.toHaveBeenCalled();

    // When the folder grant is revoked, ProjectPanel reports lost folder access instead of openReplacedWhileOpening/openDocumentFailed.
    view.unmount();
    useEditorStore.setState({ document: null });
    mocks.link.current = undefined;
    installPlatformHost({
      ...webPlatformHost,
      folders: {
        read: vi.fn(async () => ({ ok: false as const, code: 'gone' as const })),
        grants: async () => ({ ok: true as const, value: [] }),
      } as unknown as PlatformFoldersSection,
    });
    const showToast = vi.fn();
    mocks.actions.current = makeActions({ openFileByMode: vi.fn(async () => ({ opened: true as const })), showToast });
    render(<ProjectPanel />);

    await user.click(screen.getByRole('button', { name: 'Open shelf.jpg' }));

    await waitFor(() => expect(showToast).toHaveBeenCalledWith(PROJECT_DETAIL_COPY.openLinkedFolderAccessLost, 'error'));
  });
});


describe('ProjectPanel deletion disposition', () => {
  it('retains the project and confirmation when deletion rejects', async () => {
    const user = userEvent.setup();
    useLibraryStore.setState({ projects: [project()] });
    deleteProject.mockRejectedValue(new Error(PROJECT_CLEANUP_COPY.deleteFailed));
    render(<ProjectPanel />);
    await chooseFromMenu(user, 'Delete project Campaign');
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete Project' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(PROJECT_CLEANUP_COPY.deleteFailed));
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    expect(useLibraryStore.getState().projects).toHaveLength(1);
  });

  it('closes the deletion dialog and presents persistent cleanup after a committed delete', async () => {
    const user = userEvent.setup();
    useLibraryStore.setState({ projects: [project()] });
    deleteProject.mockImplementation(async () => {
      useLibraryStore.setState({ projects: [], pendingProjectCleanup: [{ operationId: 'cleanup-1', projectId: 'project-1' }] });
    });
    render(<ProjectPanel />);
    await chooseFromMenu(user, 'Delete project Campaign');
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete Project' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(screen.getByRole('status').textContent).toBe(PROJECT_CLEANUP_COPY.pending(1));
    expect(screen.getByRole('button', { name: PROJECT_CLEANUP_COPY.retry })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('ProjectPanel apply project look action', () => {
  it('offers Apply a Look to This Photo… for a clean linked photo when the project has a non-stale Look and disables it while unsaved', async () => {
    const user = userEvent.setup();
    const ref = snapshotRef();
    const campaign = project({ documents: [ref] });
    const doc = createBlankDocument(800, 600, ref.title);
    mocks.link.current = { projectId: campaign.id, refId: ref.id };
    mocks.readProjectLookLabels.mockResolvedValue(new Map([
      [campaign.id, [{ methodId: 'look-1', name: 'White Catalogue', stale: false }]],
    ]));
    mocks.openProjectHub.mockImplementation((options?: { onApplied?: () => void }) => {
      options?.onApplied?.();
    });
    useLibraryStore.setState({ projects: [campaign] });
    useEditorStore.setState({ document: doc, dirty: true });
    mocks.actions.current = makeActions();

    render(<ProjectPanel />);
    await waitFor(() => expect(mocks.readProjectLookLabels).toHaveBeenCalledWith([campaign.id]));

    await user.click(screen.getByRole('button', { name: 'More actions for Campaign' }));
    const disabledItem = await screen.findByRole('menuitem', {
      name: `${APPLY_PROJECT_LOOK_LABEL}, unavailable: ${APPLY_PROJECT_LOOK_UNSAVED}`,
    });
    expect(disabledItem.getAttribute('aria-disabled')).toBe('true');
    await user.keyboard('{Escape}');

    act(() => useEditorStore.setState({ dirty: false }));
    await chooseFromMenu(user, APPLY_PROJECT_LOOK_LABEL);
    expect(mocks.openProjectHub).toHaveBeenCalledWith(expect.objectContaining({
      section: 'projects',
      projectId: campaign.id,
      onApplied: expect.any(Function),
    }));
    expect(takeProjectMethodsRequest(campaign.id)).toEqual({
      projectId: campaign.id,
      targetPhotoIds: [ref.id],
    });
  });

  it('hides Apply a Look to This Photo… when the project only has stale or no saved Looks', async () => {
    const user = userEvent.setup();
    const ref = snapshotRef();
    const campaign = project({ documents: [ref] });
    const doc = createBlankDocument(800, 600, ref.title);
    mocks.link.current = { projectId: campaign.id, refId: ref.id };
    mocks.readProjectLookLabels.mockResolvedValue(new Map([
      [campaign.id, [{ methodId: 'look-old', name: 'Stale Look', stale: true }]],
    ]));
    useLibraryStore.setState({ projects: [campaign] });
    useEditorStore.setState({ document: doc, dirty: false });
    mocks.actions.current = makeActions();

    render(<ProjectPanel />);
    await waitFor(() => expect(mocks.readProjectLookLabels).toHaveBeenCalledWith([campaign.id]));

    await user.click(screen.getByRole('button', { name: 'More actions for Campaign' }));
    expect(screen.queryByRole('menuitem', { name: new RegExp(APPLY_PROJECT_LOOK_LABEL) })).toBeNull();
  });
});
