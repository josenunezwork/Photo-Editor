// @vitest-environment jsdom
/**
 * "Save version" writes durable metadata (`width`, `height`, `layerCount`,
 * `revisionAtAdd`) straight onto a `LibraryDocumentRef` whose pixels come from a
 * separate GPU capture. Both awaits in that path leave the editor interactive,
 * so the two halves can describe different revisions of the document.
 *
 * These are the interleaving cases the happy-path suite in `ProjectPanel.test.tsx`
 * cannot reach: the document moves *between* the panel reading it and the capture
 * finishing. Departure retires feedback and prevents filing fresh pixels
 * under stale metadata.
 */
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  actions: { current: null as unknown },
  assessCapacity: vi.fn(),
  link: { current: undefined as undefined | { projectId: string; refId: string } },
  openProjectHub: vi.fn(),
  projectDocumentToFile: vi.fn(),
}));

vi.mock('@/ui/primitives', async () => ({
  Dropdown: (await import('@/ui/primitives/Dropdown')).Dropdown,
  IconButton: (await import('@/ui/primitives/IconButton')).IconButton,
  ConfirmDialog: ({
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
  }) => open
    ? (
      <div aria-label={title} role="alertdialog">
        <p>{body}</p>
        <button onClick={() => onOpenChange(false)} type="button">Cancel</button>
        <button
          onClick={() => { void Promise.resolve(onConfirm()).then(() => onOpenChange(false)); }}
          type="button"
        >
          {confirmLabel}
        </button>
      </div>
    )
    : null,
  Dialog: ({
    children,
    description,
    open,
    role = 'dialog',
    title,
  }: {
    children: ReactNode;
    description?: ReactNode;
    open: boolean;
    role?: 'alertdialog' | 'dialog';
    title: string;
  }) =>
    open ? (
      <div aria-label={title} role={role}>
        {description ? <p>{description}</p> : null}
        {children}
      </div>
    ) : null,
  DialogButtons: ({ actionLabel, onCancel }: { actionLabel: string; onCancel: () => void }) => (
    <div>
      <button onClick={onCancel} type="button">Cancel</button>
      <button type="submit">{actionLabel}</button>
    </div>
  ),
  Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({
  useCanvasActions: () => mocks.actions.current,
  peekPublishedCanvasActions: () => mocks.actions.current,
}));
vi.mock('@/lib/shell/projectHub', () => ({
  openProjectHub: mocks.openProjectHub,
}));
vi.mock('@/lib/library/projectDocuments', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/library/projectDocuments')>()),
  assessProjectSnapshotCapacity: mocks.assessCapacity,
  projectDocumentToFile: mocks.projectDocumentToFile,
}));
vi.mock('@/ui/projects/projectDocumentLinkage', async importOriginal => {
  const actual = await importOriginal<typeof import('@/ui/projects/projectDocumentLinkage')>();
  return { ...actual, getProjectDocumentLink: (id: string) => actual.getProjectDocumentLink(id) ?? mocks.link.current };
});

import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import type { Document } from '@/model/Document';
import { createBlankDocument } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { ProjectEditorPhotoConflictNotice } from '@/ui/projects/projectPhotoConflictPlacement';
import { clearProjectDocumentLinks, projectDocumentLink, rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { ProjectPanel } from './ProjectPanel';
import { PROJECT_LINKED_COPY } from '@/ui/projects/projectLinkedCopy';
import { PROJECT_VERSION_SAVE_COPY } from '@/ui/projects/projectVersionSaveCopy';
import { readProjectCollectionSave } from '@/ui/projects/projectCollectionSaveState';
import { saveCurrentDocument } from '@/ui/projects/saveLinkedProjectDocument';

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
  pushDocumentVersion: useLibraryStore.getState().pushDocumentVersion,
  pushDocumentVersionIfCapacity: useLibraryStore.getState().pushDocumentVersionIfCapacity,
  removeDocumentFromProject: useLibraryStore.getState().removeDocumentFromProject,
  renameProject: useLibraryStore.getState().renameProject,
  setDocumentVersionPinned: useLibraryStore.getState().setDocumentVersionPinned,
  touchProjectOpened: useLibraryStore.getState().touchProjectOpened,
};

let pushDocumentVersionIfCapacity: ReturnType<typeof vi.fn>;

const HEAD_REF: LibraryDocumentRef = {
  addedAt: 10,
  height: 600,
  id: 'snapshot-ref',
  layerCount: 1,
  revisionAtAdd: 0,
  source: { fidelity: 'editable', kind: 'snapshot', tileDocumentId: 'tiles/snapshot-ref' },
  storageBytes: 1024,
  thumbnail: 'data:image/png;base64,AAAA',
  title: 'Hero retouch',
  width: 800,
};

const CAMPAIGN: LibraryProject = {
  createdAt: 1,
  documents: [HEAD_REF],
  id: 'project-1',
  name: 'Campaign',
  updatedAt: 2,
};

/** A user edit that lands mid-save: a different document value at a later revision. */
function resizedEdit(document: Document): Document {
  return { ...document, height: 1536, revision: document.revision + 1, width: 2048 };
}

function makeActions(capture: CanvasActions['captureLibrarySnapshot']): CanvasActions {
  return {
    canAddDocumentTab: true,
    captureLibrarySnapshot: capture,
    openFileByMode: vi.fn(async () => undefined),
    openLibrarySnapshotInTab: vi.fn(async () => ({ fidelity: 'editable' as const, opened: true as const })),
    showToast: vi.fn(),
  } as unknown as CanvasActions;
}

function errorToasts(actions: CanvasActions): unknown[][] {
  const showToast = actions.showToast as unknown as ReturnType<typeof vi.fn>;
  return showToast.mock.calls.filter((call: unknown[]) => call[1] === 'error');
}

beforeEach(() => {
  useEditorStore.setState({
    hubOpen: false,
    experienceMode: 'pro',
    zenMode: false,
    showPanels: true,
    collapsedPanels: { ...useEditorStore.getState().collapsedPanels, project: false },
  });
  pushDocumentVersionIfCapacity = vi.fn(async () => undefined);
  useLibraryStore.setState({
    addDocumentToProject: vi.fn(async () => undefined),
    hydrated: true,
    hydrateLibrary: vi.fn(async () => undefined),
    hydrationStatus: 'ready',
    pendingProjectCleanup: [],
    projectCleanupStatus: 'idle',
    projects: [CAMPAIGN],
    pushDocumentVersionIfCapacity,
  });
  mocks.assessCapacity.mockReset();
  mocks.assessCapacity.mockResolvedValue({ decision: 'save-requested' });
  mocks.link.current = { projectId: 'project-1', refId: 'snapshot-ref' };
});

afterEach(() => {
  cleanup();
  useEditorStore.setState({ document: null, dirty: false });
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

describe('ProjectPanel save-version document identity', () => {
  it('shows both conflict actions when editor Save is refused after a peer changed the head', async () => {
    const { IDBFactory } = await import('fake-indexeddb');
    const { loadProject, mutateProject, saveProject } = await import('@/lib/library/libraryDb');
    vi.stubGlobal('indexedDB', new IDBFactory());
    const open = createBlankDocument(2, 2, 'Hero retouch');
    useEditorStore.setState({ document: open, dirty: true });
    rememberProjectDocumentLink(open.id, projectDocumentLink(CAMPAIGN.id, HEAD_REF, open.revision, CAMPAIGN.createdAt));
    const tabs = useDocumentTabsStore.getState();
    useDocumentTabsStore.setState({ activeTabId: 'photo-tab' });
    try {
      await saveProject(CAMPAIGN);
      const peer = await mutateProject(CAMPAIGN.id, project => ({
        ...project, updatedAt: project.updatedAt + 1, documents: [{ ...project.documents[0]!, revisionAtAdd: 2 }],
      }), 'not-the-person', undefined, false);
      if (peer.status !== 'changed') throw new Error('Peer write did not commit');
      const capture: CanvasActions['captureLibrarySnapshot'] = vi.fn(async () =>
        ({ estimatedBytes: 16, fidelity: 'editable' as const, tileDocumentId: 'refused' }));
      const actions: CanvasActions = { ...makeActions(capture), saveProject: vi.fn(),
        snapshotComposite: vi.fn(async () => ({
          blob: new Blob(), dataUrl: HEAD_REF.thumbnail!, width: 2, height: 2, sourceWidth: 2, sourceHeight: 2,
        })) };
      render(<ProjectEditorPhotoConflictNotice actions={actions} />);
      expect(screen.queryByRole('alert')).toBeNull();
      await act(async () => { expect(await saveCurrentDocument({ ...actions, capturePhotoAtSave: vi.fn() })).toBe(false); });
      expect(await screen.findByRole('button', { name: PROJECT_LINKED_COPY.reloadLatest })).toBeTruthy();
      expect(screen.getByRole('alert').textContent).toBe(PROJECT_LINKED_COPY.stalePhoto);
      expect(screen.getByRole('button', { name: PROJECT_LINKED_COPY.saveAsNewVersion })).toBeTruthy();
      expect(actions.saveProject).not.toHaveBeenCalled();
      expect(await loadProject(CAMPAIGN.id)).toEqual(peer.project);
    } finally {
      clearProjectDocumentLinks();
      useDocumentTabsStore.setState(tabs, true);
    }
  });

  it('records a verified editable savepoint after the snapshot head is attached', async () => {
    const open = createBlankDocument(800, 600, 'Hero retouch');
    useEditorStore.setState({ document: open });
    rememberProjectDocumentLink(open.id, projectDocumentLink(CAMPAIGN.id, HEAD_REF, open.revision, CAMPAIGN.createdAt));
    const tileDocumentId = 'tiles/new-head';
    const savedProject = { ...CAMPAIGN, updatedAt: 3, documents: [{
      ...HEAD_REF, source: { kind: 'snapshot' as const, tileDocumentId, fidelity: 'editable' as const },
    }] };
    pushDocumentVersionIfCapacity.mockImplementation(async () => {
      useLibraryStore.setState({ projects: [savedProject] });
      return { status: 'changed', project: savedProject };
    });
    const capture = vi.fn(async () => ({ estimatedBytes: 4096, fidelity: 'editable', tileDocumentId })) as unknown as CanvasActions['captureLibrarySnapshot'];
    mocks.actions.current = makeActions(capture);
    render(<ProjectPanel />);
    await chooseFromMenu(userEvent.setup(), 'Save a new version of Hero retouch');
    await waitFor(() => expect(readProjectCollectionSave(open, [savedProject])).toMatchObject({ tileDocumentId }));
    clearProjectDocumentLinks();
  });

  it.each(['assessment', 'capture'] as const)('keeps a version save through a thumbnail refresh during %s', async (phase) => {
    const open = createBlankDocument(800, 600, 'Hero retouch');
    useEditorStore.setState({ document: open });
    let finishAssessment!: () => void;
    let finishCapture!: () => void;
    mocks.assessCapacity.mockImplementation(() => new Promise(resolve => {
      finishAssessment = () => resolve({ decision: 'save-requested' });
    }));
    const capture = vi.fn(() => new Promise(resolve => {
      finishCapture = () => resolve({ estimatedBytes: 4096, fidelity: 'editable', tileDocumentId: 'tiles/new-head' });
    })) as unknown as CanvasActions['captureLibrarySnapshot'];
    const actions = makeActions(capture);
    mocks.actions.current = actions;
    const { rerender } = render(<ProjectPanel />);
    await chooseFromMenu(userEvent.setup(), 'Save a new version of Hero retouch');
    if (phase === 'capture') {
      await act(async () => finishAssessment());
      await waitFor(() => expect(capture).toHaveBeenCalledOnce());
    }
    mocks.actions.current = { ...actions, documentTabs: [] };
    rerender(<ProjectPanel />);
    if (phase === 'assessment') {
      await act(async () => finishAssessment());
      await waitFor(() => expect(capture).toHaveBeenCalledOnce());
    }
    await act(async () => finishCapture());
    await waitFor(() => expect(pushDocumentVersionIfCapacity).toHaveBeenCalledOnce());
  });

  it('fences the editable capture on the exact document object and revision', async () => {
    const open = createBlankDocument(800, 600, 'Hero retouch');
    useEditorStore.setState({ document: open });
    const capture = vi.fn(async () => ({
      estimatedBytes: 4096,
      fidelity: 'editable' as const,
      tileDocumentId: 'tiles/new-head',
    })) as unknown as CanvasActions['captureLibrarySnapshot'];
    const actions = makeActions(capture);
    mocks.actions.current = actions;
    const user = userEvent.setup();
    render(<ProjectPanel />);

    await chooseFromMenu(user, 'Save a new version of Hero retouch');

    await waitFor(() => expect(capture).toHaveBeenCalledTimes(1));
    // A bare id string lets Canvas capture whatever the document has BECOME.
    expect(capture).toHaveBeenCalledWith('editable', {
      documentId: open.id,
      expectedDocument: open,
      expectedRevision: open.revision,
      ownedFresh: true,
    });
  });

  it('refuses to file stale metadata when the document moves during the editable capture', async () => {
    const open = createBlankDocument(800, 600, 'Hero retouch');
    useEditorStore.setState({ document: open });
    const capture = vi.fn(async () => {
      // The canvas stays interactive across the capture: the user resizes.
      useEditorStore.setState({ document: resizedEdit(open) });
      return { estimatedBytes: 4096, fidelity: 'editable' as const, tileDocumentId: 'tiles/new-head' };
    }) as unknown as CanvasActions['captureLibrarySnapshot'];
    const actions = makeActions(capture);
    mocks.actions.current = actions;
    const user = userEvent.setup();
    render(<ProjectPanel />);

    await chooseFromMenu(user, 'Save a new version of Hero retouch');

    await waitFor(() => expect(capture).toHaveBeenCalledOnce());
    expect(errorToasts(actions)).toHaveLength(0);
    expect(screen.queryByRole('button', { name: PROJECT_VERSION_SAVE_COPY.view })).toBeNull();
    // 2048x1536 pixels must never be filed as 800x600 at the superseded revision.
    expect(pushDocumentVersionIfCapacity).not.toHaveBeenCalled();
  });

  it('refuses to file stale metadata when the document moves during the flattened capture', async () => {
    const open = createBlankDocument(800, 600, 'Hero retouch');
    useEditorStore.setState({ document: open });
    mocks.assessCapacity.mockResolvedValue({ decision: 'offer-flattened' });
    const capture = vi.fn(async () => {
      useEditorStore.setState({ document: resizedEdit(open) });
      return { estimatedBytes: 2048, fidelity: 'flattened' as const, tileDocumentId: 'tiles/flat-head' };
    }) as unknown as CanvasActions['captureLibrarySnapshot'];
    const actions = makeActions(capture);
    mocks.actions.current = actions;
    const user = userEvent.setup();
    render(<ProjectPanel />);

    await chooseFromMenu(user, 'Save a new version of Hero retouch');
    const fallback = await screen.findByRole('alertdialog', { name: 'Save Flattened Version?' });
    await user.click(within(fallback).getByRole('button', { name: 'Save Flattened' }));

    await waitFor(() => expect(capture).toHaveBeenCalledTimes(1));
    expect(capture).toHaveBeenCalledWith('flattened', {
      documentId: open.id,
      expectedDocument: open,
      expectedRevision: open.revision,
      ownedFresh: true,
    });
    await waitFor(() => expect(capture).toHaveBeenCalledOnce());
    expect(errorToasts(actions)).toHaveLength(0);
    expect(screen.queryByRole('button', { name: PROJECT_VERSION_SAVE_COPY.view })).toBeNull();
    expect(pushDocumentVersionIfCapacity).not.toHaveBeenCalled();
  });

  it('still saves a flattened version, with matching metadata, when nothing moves', async () => {
    const open = createBlankDocument(800, 600, 'Hero retouch');
    useEditorStore.setState({ document: open });
    mocks.assessCapacity.mockResolvedValue({ decision: 'offer-flattened' });
    const capture = vi.fn(async () => ({
      estimatedBytes: 2048,
      fidelity: 'flattened' as const,
      tileDocumentId: 'tiles/flat-head',
    })) as unknown as CanvasActions['captureLibrarySnapshot'];
    const actions = makeActions(capture);
    mocks.actions.current = actions;
    const user = userEvent.setup();
    render(<ProjectPanel />);

    await chooseFromMenu(user, 'Save a new version of Hero retouch');
    const fallback = await screen.findByRole('alertdialog', { name: 'Save Flattened Version?' });
    await user.click(within(fallback).getByRole('button', { name: 'Save Flattened' }));

    await waitFor(() => expect(pushDocumentVersionIfCapacity).toHaveBeenCalledWith('project-1', 'snapshot-ref', {
      estimatedBytes: 2048,
      fidelity: 'flattened',
      height: 600,
      layerCount: 1,
      revision: open.revision,
      tileDocumentId: 'tiles/flat-head',
      width: 800,
    }, expect.objectContaining({ expectedHead: { tileDocumentId: 'tiles/snapshot-ref', revisionAtAdd: 0 } })));
    expect(errorToasts(actions)).toHaveLength(0);
  });

  it('refreshes the project item thumbnail to the newly saved head on Save Version', async () => {
    const open = createBlankDocument(800, 600, 'Hero retouch');
    useEditorStore.setState({ document: open });
    const nextThumb = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==';
    const snapshotComposite = vi.fn(async () => ({
      dataUrl: nextThumb,
      height: 144,
      width: 192,
    }));
    const capture = vi.fn(async () => ({
      estimatedBytes: 4096,
      fidelity: 'editable' as const,
      tileDocumentId: 'tiles/bw-head',
    })) as unknown as CanvasActions['captureLibrarySnapshot'];
    // Restore the real store pushDocumentVersion backed by fake-indexeddb to prove end-to-end ref update.
    const { IDBFactory } = await import('fake-indexeddb');
    const { saveProject } = await import('@/lib/library/libraryDb');
    vi.stubGlobal('indexedDB', new IDBFactory());
    await saveProject(CAMPAIGN);
    useLibraryStore.setState({
      projects: [CAMPAIGN],
      pushDocumentVersion: originalLibraryActions.pushDocumentVersion,
      pushDocumentVersionIfCapacity: originalLibraryActions.pushDocumentVersionIfCapacity,
    });
    const actions = { ...makeActions(capture), snapshotComposite } as unknown as CanvasActions;
    mocks.actions.current = actions;
    const user = userEvent.setup();
    const { container } = render(<ProjectPanel />);

    expect(container.querySelector('[data-project-document-thumbnail="snapshot-ref"]')?.getAttribute('src'))
      .toBe(HEAD_REF.thumbnail);

    await chooseFromMenu(user, 'Save a new version of Hero retouch');

    await waitFor(() => {
      const updated = useLibraryStore.getState().projects[0]?.documents[0];
      expect(updated?.source).toMatchObject({ kind: 'snapshot', tileDocumentId: 'tiles/bw-head' });
    });
    // The store holds a reference to the stored thumbnail, which resolves to the new head's.
    const { libraryThumbnailDataUrl } = await import('@/lib/library/libraryDb');
    expect(await libraryThumbnailDataUrl(useLibraryStore.getState().projects[0]?.documents[0]?.thumbnail ?? null)).toBe(nextThumb);
    expect(snapshotComposite).toHaveBeenCalledWith({
      documentId: open.id,
      expectedDocument: open,
      expectedRevision: open.revision,
      maxEdge: 512,
    });
    await waitFor(() => expect(container.querySelector('[data-project-document-thumbnail="snapshot-ref"]')?.getAttribute('src'))
      .toBe(nextThumb));
  });

  it('reclaims its own staged snapshot and reports the same-tab conflict after another write wins the head', async () => {
    const { IDBFactory, IDBKeyRange } = await import('fake-indexeddb');
    const { loadProject, saveProject } = await import('@/lib/library/libraryDb');
    const { loadProjectDocumentSnapshotHeader, saveProjectDocumentSnapshotAtIdV1 } = await import('@/lib/library/projectDocuments');
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
    const open = createBlankDocument(2, 2, 'Hero retouch');
    useEditorStore.setState({ document: open, dirty: true });
    rememberProjectDocumentLink(open.id, projectDocumentLink(CAMPAIGN.id, HEAD_REF, open.revision, CAMPAIGN.createdAt));
    const winner: LibraryDocumentRef = { ...HEAD_REF, source: { kind: 'snapshot', tileDocumentId: 'local-head' } };
    const capture = vi.fn(async () => {
      const pixels = { width: 2, height: 2, data: new Uint8Array(16).fill(255) };
      const staged = await saveProjectDocumentSnapshotAtIdV1({ document: open, composite: pixels,
        readLayerPixels: () => pixels, fidelity: 'editable' }, 'staged-edit');
      await saveProject({ ...CAMPAIGN, updatedAt: CAMPAIGN.updatedAt + 1, documents: [winner] });
      return staged;
    });
    await saveProject(CAMPAIGN);
    useLibraryStore.setState({ pushDocumentVersionIfCapacity: originalLibraryActions.pushDocumentVersionIfCapacity });
    const actions = makeActions(capture);
    mocks.actions.current = actions;
    const tabs = useDocumentTabsStore.getState();
    useDocumentTabsStore.setState({ activeTabId: 'photo-tab' });
    try {
      const user = userEvent.setup();
      render(<><main aria-label="Canvas"><ProjectEditorPhotoConflictNotice actions={actions} /></main><ProjectPanel /></>);
      await chooseFromMenu(user, 'Save a new version of Hero retouch');
      const canvas = within(screen.getByRole('main', { name: 'Canvas' }));
      expect(await canvas.findByRole('button', { name: PROJECT_LINKED_COPY.reloadLatest })).toBeTruthy();
      expect(canvas.getByRole('alert').textContent).toBe(PROJECT_LINKED_COPY.stalePhotoLocal);
      expect(screen.getAllByText(PROJECT_LINKED_COPY.stalePhotoLocal)).toHaveLength(1);
      const conflictLink = screen.getByRole<HTMLButtonElement>('button', { name: PROJECT_LINKED_COPY.reviewSaveConflict });
      await waitFor(() => expect(conflictLink.disabled).toBe(false));
      await user.click(conflictLink);
      expect(document.activeElement).toBe(canvas.getByRole('button', { name: PROJECT_LINKED_COPY.reloadLatest }));
      expect(canvas.getByRole('button', { name: PROJECT_LINKED_COPY.saveAsNewVersion })).toBeTruthy();
      expect((await loadProject(CAMPAIGN.id))?.documents[0].source).toEqual(winner.source);
      expect(await loadProjectDocumentSnapshotHeader('staged-edit')).toBeNull();
    } finally {
      clearProjectDocumentLinks();
      useDocumentTabsStore.setState(tabs, true);
    }
  });

  it('retains all six saved versions without dropping the oldest', async () => {
    const { IDBFactory } = await import('fake-indexeddb');
    const { loadProject, saveProject } = await import('@/lib/library/libraryDb');
    vi.stubGlobal('indexedDB', new IDBFactory());
    await saveProject(CAMPAIGN);
    useLibraryStore.setState({
      projects: [CAMPAIGN],
      pushDocumentVersion: originalLibraryActions.pushDocumentVersion,
      pushDocumentVersionIfCapacity: originalLibraryActions.pushDocumentVersionIfCapacity,
    });

    let step = 0;
    const capture = vi.fn(async () => {
      step += 1;
      return {
        estimatedBytes: 1024 + step,
        fidelity: 'editable' as const,
        tileDocumentId: `tiles/head-${step.toString()}`,
      };
    }) as unknown as CanvasActions['captureLibrarySnapshot'];
    mocks.actions.current = makeActions(capture);
    const user = userEvent.setup();
    render(<ProjectPanel />);

    for (let i = 1; i <= 6; i += 1) {
      const open = { ...createBlankDocument(800, 600, 'Hero retouch'), id: 'doc-six', revision: i };
      useEditorStore.setState({ document: open });
      mocks.link.current = { projectId: 'project-1', refId: 'snapshot-ref' };
      await chooseFromMenu(user, 'Save a new version of Hero retouch');
      await waitFor(() => {
        const ref = useLibraryStore.getState().projects[0]?.documents[0];
        expect(ref?.source).toMatchObject({ tileDocumentId: `tiles/head-${i.toString()}` });
      });
    }

    const stored = (await loadProject('project-1'))?.documents[0];
    expect(stored?.versions).toHaveLength(6);
    expect(stored?.versions?.[0]?.tileDocumentId).toBe('tiles/snapshot-ref');
  });

  it('warns before evicting at the retention cap and lets the user pin a version forever', async () => {
    const { IDBFactory } = await import('fake-indexeddb');
    const { MAX_DOCUMENT_VERSIONS, loadProject, saveProject } = await import('@/lib/library/libraryDb');
    vi.stubGlobal('indexedDB', new IDBFactory());
    const fullRef: LibraryDocumentRef = {
      ...HEAD_REF,
      versions: Array.from({ length: MAX_DOCUMENT_VERSIONS }, (_, index) => ({
        estimatedBytes: 2048,
        fidelity: 'editable' as const,
        height: 600,
        id: `ver-${index.toString()}`,
        layerCount: 1,
        revisionAtSave: index + 1,
        savedAt: 1_000 + index * 1_000,
        tileDocumentId: `tiles/ver-${index.toString()}`,
        title: index === 0 ? 'Original keeper' : `Edit ${index.toString()}`,
        width: 800,
      })),
    };
    const seeded: LibraryProject = { ...CAMPAIGN, documents: [fullRef] };
    await saveProject(seeded);
    useLibraryStore.setState({
      projects: [seeded],
      pushDocumentVersion: originalLibraryActions.pushDocumentVersion,
      pushDocumentVersionIfCapacity: originalLibraryActions.pushDocumentVersionIfCapacity,
      setDocumentVersionPinned: originalLibraryActions.setDocumentVersionPinned,
    });

    const open1 = { ...createBlankDocument(800, 600, 'Hero retouch'), id: 'doc-cap', revision: 50 };
    useEditorStore.setState({ document: open1 });
    mocks.link.current = { projectId: 'project-1', refId: 'snapshot-ref' };

    let captureCount = 0;
    const capture = vi.fn(async () => {
      captureCount += 1;
      return {
        estimatedBytes: 4096,
        fidelity: 'editable' as const,
        tileDocumentId: `tiles/cap-head-${captureCount.toString()}`,
      };
    }) as unknown as CanvasActions['captureLibrarySnapshot'];
    mocks.actions.current = makeActions(capture);
    const user = userEvent.setup();
    render(<ProjectPanel />);

    await chooseFromMenu(user, 'Save a new version of Hero retouch');

    // Must warn BEFORE capturing or dropping the oldest version.
    const dialog = await screen.findByRole('alertdialog', { name: 'Version Limit Reached' });
    expect(dialog.textContent).toContain('Original keeper');
    expect(capture).not.toHaveBeenCalled();

    // Choosing Keep Forever & Save pins ver-0 and saves the new version without dropping anything.
    await user.click(within(dialog).getByRole('button', { name: 'Keep Forever & Save' }));
    await waitFor(() => {
      const ref = useLibraryStore.getState().projects[0]?.documents[0];
      expect(ref?.source).toMatchObject({ tileDocumentId: 'tiles/cap-head-1' });
    });

    const afterPin = (await loadProject('project-1'))?.documents[0];
    expect(afterPin?.versions).toHaveLength(MAX_DOCUMENT_VERSIONS + 1);
    expect(afterPin?.versions?.find((v) => v.id === 'ver-0')?.pinned).toBe(true);

    // A subsequent save warns about the next unpinned version (Edit 1), never the pinned Original keeper!
    const open2 = { ...open1, revision: 51 };
    useEditorStore.setState({ document: open2 });
    // The item's name carries ", unavailable" until the document is savable, so finding it enabled is the wait.
    await chooseFromMenu(user, 'Save a new version of Hero retouch');

    const secondDialog = await screen.findByRole('alertdialog', { name: 'Version Limit Reached' });
    expect(secondDialog.textContent).toContain('Edit 1');
    expect(secondDialog.textContent).not.toContain('Original keeper');

    await user.click(within(secondDialog).getByRole('button', { name: 'Replace Oldest & Save' }));
    await waitFor(() => {
      const ref = useLibraryStore.getState().projects[0]?.documents[0];
      expect(ref?.source).toMatchObject({ tileDocumentId: 'tiles/cap-head-2' });
    });

    const afterReplace = (await loadProject('project-1'))?.documents[0];
    expect(afterReplace?.versions?.some((v) => v.id === 'ver-0' && v.pinned === true)).toBe(true);
    expect(afterReplace?.versions?.some((v) => v.id === 'ver-1')).toBe(false);
    expect(afterReplace?.versions).toHaveLength(MAX_DOCUMENT_VERSIONS + 1);
  });

  it('lets a blocked Save Version retry immediately after space is freed', async () => {
    const open = createBlankDocument(800, 600, 'Hero retouch');
    useEditorStore.setState({ document: open });
    mocks.assessCapacity
      .mockResolvedValueOnce({
        decision: 'blocked',
        estimatedBytes: 100 * 1024 * 1024,
        aggregateBytes: 500 * 1024 * 1024,
        transientLimitExceeded: false,
      })
      .mockResolvedValueOnce({
        decision: 'save-requested',
        estimatedBytes: 2048,
        aggregateBytes: 2048,
        transientLimitExceeded: false,
      });

    const capture = vi.fn(async () => ({
      estimatedBytes: 2048,
      fidelity: 'editable' as const,
      tileDocumentId: 'tiles/retried-head',
    })) as unknown as CanvasActions['captureLibrarySnapshot'];
    mocks.actions.current = makeActions(capture);
    const user = userEvent.setup();
    render(<ProjectPanel />);

    await chooseFromMenu(user, 'Save a new version of Hero retouch');

    const retryBtn = await screen.findByRole('button', { name: 'Try Again' });
    expect(capture).not.toHaveBeenCalled();

    // After freeing space elsewhere, clicking Try Again re-runs assessment and saves the version.
    await user.click(retryBtn);

    await waitFor(() => expect(capture).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(pushDocumentVersionIfCapacity).toHaveBeenCalledWith('project-1', 'snapshot-ref', expect.objectContaining({
      tileDocumentId: 'tiles/retried-head',
      fidelity: 'editable',
    }), expect.objectContaining({ expectedHead: { tileDocumentId: 'tiles/snapshot-ref', revisionAtAdd: 0 } })));
  });
});
