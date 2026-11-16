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

vi.mock('@/ui/primitives', () => ({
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
  Dialog: ({ children, open, title }: { children: ReactNode; open: boolean; title: string }) =>
    open ? <div aria-label={title} role="dialog">{children}</div> : null,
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
}));
vi.mock('@/lib/shell/projectHub', () => ({
  openProjectHub: mocks.openProjectHub,
}));
vi.mock('@/lib/library/projectDocuments', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/library/projectDocuments')>()),
  assessProjectSnapshotCapacity: mocks.assessCapacity,
  projectDocumentToFile: mocks.projectDocumentToFile,
}));
vi.mock('@/ui/projects/projectDocumentLinkage', () => ({
  getProjectDocumentLink: () => mocks.link.current,
  rememberProjectDocumentLink: vi.fn(),
}));

import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import type { Document } from '@/model/Document';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { ProjectPanel } from './ProjectPanel';
import { PROJECT_VERSION_SAVE_COPY } from '@/ui/projects/projectVersionSaveCopy';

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

describe('ProjectPanel save-version document identity', () => {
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
    await userEvent.setup().click(screen.getByRole('button', { name: 'Save a new version of Hero retouch' }));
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

    await user.click(screen.getByRole('button', { name: 'Save a new version of Hero retouch' }));

    await waitFor(() => expect(capture).toHaveBeenCalledTimes(1));
    // A bare id string lets Canvas capture whatever the document has BECOME.
    expect(capture).toHaveBeenCalledWith('editable', {
      documentId: open.id,
      expectedDocument: open,
      expectedRevision: open.revision,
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

    await user.click(screen.getByRole('button', { name: 'Save a new version of Hero retouch' }));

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

    await user.click(screen.getByRole('button', { name: 'Save a new version of Hero retouch' }));
    const fallback = await screen.findByRole('alertdialog', { name: 'Save Flattened Snapshot?' });
    await user.click(within(fallback).getByRole('button', { name: 'Save Flattened Snapshot' }));

    await waitFor(() => expect(capture).toHaveBeenCalledTimes(1));
    expect(capture).toHaveBeenCalledWith('flattened', {
      documentId: open.id,
      expectedDocument: open,
      expectedRevision: open.revision,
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

    await user.click(screen.getByRole('button', { name: 'Save a new version of Hero retouch' }));
    const fallback = await screen.findByRole('alertdialog', { name: 'Save Flattened Snapshot?' });
    await user.click(within(fallback).getByRole('button', { name: 'Save Flattened Snapshot' }));

    await waitFor(() => expect(pushDocumentVersionIfCapacity).toHaveBeenCalledWith('project-1', 'snapshot-ref', {
      estimatedBytes: 2048,
      fidelity: 'flattened',
      height: 600,
      layerCount: 1,
      revision: open.revision,
      tileDocumentId: 'tiles/flat-head',
      title: 'Hero retouch',
      width: 800,
    }));
    expect(errorToasts(actions)).toHaveLength(0);
  });
});
