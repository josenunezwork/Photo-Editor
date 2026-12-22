// @vitest-environment jsdom
import { useEffect } from 'react';
import { IDBFactory } from 'fake-indexeddb';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocumentTabTransitionObserver, DocumentTabTransitionOutcome } from '@/lib/document/documentTabTransitionOutcome';
import { loadProjectStrict, saveProject } from '@/lib/library/libraryDb';
import { openHubAskPhotoForEngine } from '@/lib/shell/askEntryRouting';
import { selectProjectReviewPhotos } from '@/lib/library/projectPhotoSelection';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { createBlankDocument } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { CanvasActionsProvider, useCanvasActionsRegistry, type CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { HostedAccessGate } from '@/ui/hosted/HostedAccessGate';
import { TooltipProvider } from '@/ui/primitives';
import { PRODUCT_FAMILY_COPY } from './families-lazy/productFamilyCopy';
import { clearProjectDocumentLinks, getProjectDocumentLink, rememberProjectDocumentLink } from './projectDocumentLinkage';
import { PROJECT_GRID_COPY } from './projectGridCopy';
import { writeProjectGridView } from './projectGridViewState';
import { PROJECT_DETAIL_COPY } from './projectDetailCopy';
import { PROJECT_OPEN_SESSION_COPY } from './projectOpenSessionCopy';
import { PROJECT_SNAPSHOT_OPEN_COPY } from './projectSnapshotOpenCopy';
import { ProjectDetail } from './ProjectDetail';

function InstallActions({ actions }: { actions: CanvasActions }) {
  const { setActions } = useCanvasActionsRegistry();
  useEffect(() => { setActions(actions); }, [actions, setActions]);
  return null;
}

/** The hub renders the Library's current project object, so the detail follows every head and open-time publish. */
function ShownProject() {
  const shown = useLibraryStore(state => state.projects.find(item => item.id === state.hubProjectId));
  return shown ? <ProjectDetail project={shown} onBack={vi.fn()} onDialogOpenChange={vi.fn()} /> : null;
}

function renderDetail(actions: CanvasActions) {
  return render(
    <CanvasActionsProvider>
      <InstallActions actions={actions} />
      <HostedAccessGate>
        <TooltipProvider>
          <ShownProject />
        </TooltipProvider>
      </HostedAccessGate>
    </CanvasActionsProvider>,
  );
}

const THUMB = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==';

function snapshot(id: string, title: string, tileDocumentId: string): LibraryDocumentRef {
  return {
    id, title, width: 400, height: 300, layerCount: 1, thumbnail: THUMB,
    source: { kind: 'snapshot', tileDocumentId, fidelity: 'editable' },
    addedAt: 100, revisionAtAdd: 1, storageBytes: 400 * 300 * 4,
  };
}

/**
 * Model the separate tab and document publications in useDocumentIO.switchDocumentTab.
 */
function nativeTabs(beforeTabPublication?: () => Promise<void>) {
  let seq = 0;
  const openedTiles: string[] = [];
  const openLibrarySnapshotInTab = vi.fn(async (tileDocumentId: string, title: string) => {
    openedTiles.push(tileDocumentId);
    seq += 1;
    const document = { ...createBlankDocument(400, 300, title), id: `doc-${seq.toString()}`, revision: 1 };
    const session = { ...useEditorStore.getState().captureDocumentSession(), document };
    const tab = { id: `tab-${seq.toString()}`, title, dirty: false, kind: 'document' as const, memoryBytes: 0, session };
    useDocumentTabsStore.setState(state => ({ tabs: [...state.tabs, tab], activeTabId: tab.id }));
    useEditorStore.setState(state => ({ document, documentReplacementEpoch: state.documentReplacementEpoch + 1 }));
    return { opened: true as const, fidelity: 'editable' as const };
  });
  const switchDocumentTab = vi.fn(async (tabId: string, observer?: DocumentTabTransitionObserver) => {
    let outcome: DocumentTabTransitionOutcome = { disposition: 'unconfirmed', code: 'failure' };
    try {
      const tabs = useDocumentTabsStore.getState();
      if (tabs.activeTabId === tabId) { outcome = { disposition: 'completed', code: 'none' }; return; }
      const target = tabs.tabs.find(tab => tab.id === tabId);
      const document = target?.session?.document;
      if (!document) { outcome = { disposition: 'refused', code: 'missing' }; return; }
      const epoch = useEditorStore.getState().documentReplacementEpoch + 1;
      observer?.({ phase: 'publication', owner: { tabId, document: new WeakRef(document), epoch } });
      await Promise.resolve();
      await beforeTabPublication?.();
      useDocumentTabsStore.setState({ activeTabId: tabId });
      useEditorStore.setState({ document, documentReplacementEpoch: epoch });
      outcome = { disposition: 'completed', code: 'none', owner: { tabId, document: new WeakRef(document), epoch } };
    } finally {
      observer?.({ phase: 'settled', outcome });
    }
  });
  const closeDocumentTab = vi.fn(async (tabId: string) => {
    const remaining = useDocumentTabsStore.getState().tabs.filter(tab => tab.id !== tabId);
    useDocumentTabsStore.setState({ tabs: remaining, activeTabId: remaining.at(-1)?.id ?? null });
  });
  const actions = {
    canAddDocumentTab: true,
    openLibrarySnapshotInTab,
    switchDocumentTab,
    closeDocumentTab,
    showToast: vi.fn(),
  } as unknown as CanvasActions;
  return { actions, openedTiles, openLibrarySnapshotInTab, switchDocumentTab };
}

function photoTarget(refId: string): HTMLButtonElement {
  return document.querySelector<HTMLButtonElement>(`[data-project-photo-target="${refId}"]`)!;
}

function backToProject() {
  act(() => { useEditorStore.setState({ hubOpen: true }); });
}

function editOpenPhoto() {
  const editor = useEditorStore.getState();
  const edited = { ...editor.document!, revision: 2 };
  const { activeTabId } = useDocumentTabsStore.getState();
  const session = { ...editor.captureDocumentSession(), document: edited, dirty: true };
  act(() => {
    useEditorStore.setState({ document: edited, dirty: true });
    useDocumentTabsStore.setState(state => ({ tabs: state.tabs.map(tab => tab.id === activeTabId
      ? { ...tab, dirty: true, session }
      : tab) }));
  });
  return edited;
}

async function storedProject(): Promise<LibraryProject> {
  const project: LibraryProject = {
    id: 'proj-reopen', name: 'Mailboxes', createdAt: 10, updatedAt: 20,
    documents: [snapshot('p1', 'Mailbox one', 'tile-p1'), snapshot('p2', 'Mailbox two', 'tile-p2')],
  };
  await saveProject(project);
  const stored = (await loadProjectStrict(project.id))!;
  useLibraryStore.setState({ projects: [stored], hubProjectId: project.id, hubSection: 'projects', cullRequest: null, projectAutomationProjectId: null });
  return stored;
}

describe('ProjectDetail reopening a photo that is already open', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('navigator', {});
    clearProjectDocumentLinks();
    useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
    useEditorStore.setState({ document: null, hubOpen: true, dirty: false });
  });

  afterEach(() => {
    cleanup();
    clearProjectDocumentLinks();
    useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
    useEditorStore.setState({ document: null, hubOpen: true, dirty: false });
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('double-clicking the tile again continues the edited tab instead of opening a duplicate from the saved head', async () => {
    await storedProject();
    const native = nativeTabs();
    renderDetail(native.actions);

    fireEvent.doubleClick(photoTarget('p1'));
    await waitFor(() => expect(getProjectDocumentLink('doc-1')?.refId).toBe('p1'));
    const edited = editOpenPhoto();
    native.actions.canAddDocumentTab = false;
    backToProject();

    fireEvent.doubleClick(photoTarget('p1'));

    await waitFor(() => expect(useEditorStore.getState().hubOpen).toBe(false));
    expect(native.openedTiles).toEqual(['tile-p1']);
    expect(useDocumentTabsStore.getState().tabs.map(tab => tab.id)).toEqual(['tab-1']);
    expect(useDocumentTabsStore.getState().activeTabId).toBe('tab-1');
    expect(useEditorStore.getState().document).toBe(edited);
  });

  it('Enter activates the inactive tab even if open tracking refreshes the Library while the switch settles', async () => {
    const project = await storedProject();
    const native = nativeTabs(async () => {
      const library = useLibraryStore.getState();
      const prior = library.projects.find(item => item.id === project.id)!.documents[0];
      await library.touchProjectOpened(project.id, 'p2');
      const next = useLibraryStore.getState().projects.find(item => item.id === project.id)!.documents[0];
      expect(next).not.toBe(prior);
    });
    renderDetail(native.actions);

    fireEvent.doubleClick(photoTarget('p1'));
    await waitFor(() => expect(getProjectDocumentLink('doc-1')?.refId).toBe('p1'));
    const first = useEditorStore.getState().document;
    backToProject();
    fireEvent.doubleClick(photoTarget('p2'));
    await waitFor(() => expect(getProjectDocumentLink('doc-2')?.refId).toBe('p2'));
    backToProject();

    photoTarget('p1').focus();
    fireEvent.keyDown(photoTarget('p1'), { key: 'Enter' });

    await waitFor(() => expect(useEditorStore.getState().hubOpen).toBe(false));
    expect(native.switchDocumentTab).toHaveBeenCalledWith('tab-1', expect.any(Function));
    expect(native.openedTiles).toEqual(['tile-p1', 'tile-p2']);
    expect(useDocumentTabsStore.getState().tabs.map(tab => tab.id)).toEqual(['tab-1', 'tab-2']);
    expect(useDocumentTabsStore.getState().activeTabId).toBe('tab-1');
    expect(useEditorStore.getState().document).toBe(first);
  });

  it('continues the edited tab its tile shows, without a chooser, when a saved-version copy is also open', async () => {
    await storedProject();
    const native = nativeTabs();
    renderDetail(native.actions);

    fireEvent.doubleClick(photoTarget('p1'));
    await waitFor(() => expect(getProjectDocumentLink('doc-1')?.refId).toBe('p1'));
    const edited = editOpenPhoto();
    backToProject();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: PROJECT_GRID_COPY.details('Mailbox one') }));
    await user.click(screen.getByRole('button', { name: PROJECT_OPEN_SESSION_COPY.savedVersionLabel('Mailbox one') }));
    await waitFor(() => expect(getProjectDocumentLink('doc-2')?.refId).toBe('p1'));
    backToProject();

    fireEvent.doubleClick(photoTarget('p1'));

    await waitFor(() => expect(useEditorStore.getState().hubOpen).toBe(false));
    expect(document.querySelector('[data-project-open-session-chooser]')).toBeNull();
    expect(native.switchDocumentTab).toHaveBeenCalledWith('tab-1', expect.any(Function));
    expect(native.openedTiles).toEqual(['tile-p1', 'tile-p1']);
    expect(useDocumentTabsStore.getState().activeTabId).toBe('tab-1');
    expect(useEditorStore.getState().document).toBe(edited);
  });

  it('opens the saved source when the only link belongs to a closed tab or another project', async () => {
    const project = await storedProject();
    const native = nativeTabs();
    renderDetail(native.actions);

    fireEvent.doubleClick(photoTarget('p1'));
    await waitFor(() => expect(getProjectDocumentLink('doc-1')?.refId).toBe('p1'));
    await act(async () => { await native.actions.closeDocumentTab('tab-1'); });
    backToProject();

    await act(async () => { await native.openLibrarySnapshotInTab('other-project-head', 'Mailbox one'); });
    act(() => { rememberProjectDocumentLink('doc-2', { projectId: `${project.id}-other`, refId: 'p1' }); });
    fireEvent.doubleClick(photoTarget('p1'));

    await waitFor(() => expect(useEditorStore.getState().hubOpen).toBe(false));
    expect(native.switchDocumentTab).not.toHaveBeenCalled();
    expect(native.openedTiles).toEqual(['tile-p1', 'other-project-head', 'tile-p1']);
    expect(getProjectDocumentLink('doc-3')?.projectId).toBe(project.id);
  });

  it('continues the existing tab when Open in Editor is chosen from a grouped photo menu', async () => {
    const project = await storedProject();
    writeProjectGridView(project.id, { groupByProduct: true });
    const native = nativeTabs();
    renderDetail(native.actions);
    await screen.findByRole('region', { name: PRODUCT_FAMILY_COPY.regionLabel });

    fireEvent.doubleClick(photoTarget('p1'));
    await waitFor(() => expect(getProjectDocumentLink('doc-1')?.refId).toBe('p1'));
    backToProject();
    fireEvent.doubleClick(photoTarget('p2'));
    await waitFor(() => expect(getProjectDocumentLink('doc-2')?.refId).toBe('p2'));
    backToProject();

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: PROJECT_GRID_COPY.details('Mailbox one') }));
    await user.click(await screen.findByRole('menuitem', { name: PROJECT_OPEN_SESSION_COPY.savedSource }));

    await waitFor(() => expect(useEditorStore.getState().hubOpen).toBe(false));
    expect(native.switchDocumentTab).toHaveBeenCalledExactlyOnceWith('tab-1', expect.any(Function));
    expect(native.openedTiles).toEqual(['tile-p1', 'tile-p2']);
  });

  it('Review and Send from Ask shows the photo\'s edited tab, with no tab to spare, instead of opening it again', async () => {
    const project = await storedProject();
    const native = nativeTabs();
    renderDetail(native.actions);

    fireEvent.doubleClick(photoTarget('p1'));
    await waitFor(() => expect(getProjectDocumentLink('doc-1')?.refId).toBe('p1'));
    const edited = editOpenPhoto();
    const history = useEditorStore.getState().history;
    const link = getProjectDocumentLink('doc-1');
    backToProject();
    fireEvent.doubleClick(photoTarget('p2'));
    await waitFor(() => expect(getProjectDocumentLink('doc-2')?.refId).toBe('p2'));
    native.actions.canAddDocumentTab = false;
    backToProject();

    act(() => { selectProjectReviewPhotos(project.id, ['p1']); });
    act(() => { expect(openHubAskPhotoForEngine(project.id, 'replace the background')).toBe(true); });

    await waitFor(() => expect(useEditorStore.getState().hubOpen).toBe(false));
    expect(native.openedTiles).toEqual(['tile-p1', 'tile-p2']);
    expect(useDocumentTabsStore.getState().tabs.map(tab => tab.id)).toEqual(['tab-1', 'tab-2']);
    expect(useDocumentTabsStore.getState().activeTabId).toBe('tab-1');
    expect(useEditorStore.getState().document).toBe(edited);
    expect(useEditorStore.getState().history).toBe(history);
    expect(getProjectDocumentLink('doc-1')).toBe(link);
    expect(native.actions.showToast).not.toHaveBeenCalled();
  });

  it('says why and stays on the project when Review and Send finds the tab but another action holds the tabs', async () => {
    const project = await storedProject();
    const native = nativeTabs();
    renderDetail(native.actions);

    fireEvent.doubleClick(photoTarget('p1'));
    await waitFor(() => expect(getProjectDocumentLink('doc-1')?.refId).toBe('p1'));
    backToProject();
    fireEvent.doubleClick(photoTarget('p2'));
    await waitFor(() => expect(getProjectDocumentLink('doc-2')?.refId).toBe('p2'));
    backToProject();
    native.switchDocumentTab.mockImplementationOnce(async (_tabId, observer) => {
      observer?.({ phase: 'settled', outcome: { disposition: 'refused', code: 'busy' } });
    });

    act(() => { selectProjectReviewPhotos(project.id, ['p1']); });
    act(() => { openHubAskPhotoForEngine(project.id, 'replace the background'); });

    await waitFor(() => expect(native.actions.showToast).toHaveBeenCalledExactlyOnceWith(PROJECT_OPEN_SESSION_COPY.busy, 'error'));
    expect(useEditorStore.getState().hubOpen).toBe(true);
    expect(native.openedTiles).toEqual(['tile-p1', 'tile-p2']);
  });

  it('Open Saved Version still opens the saved photo when its first try failed and is tried again', async () => {
    await storedProject();
    const native = nativeTabs();
    renderDetail(native.actions);

    fireEvent.doubleClick(photoTarget('p1'));
    await waitFor(() => expect(getProjectDocumentLink('doc-1')?.refId).toBe('p1'));
    editOpenPhoto();
    backToProject();
    native.openLibrarySnapshotInTab.mockResolvedValueOnce({ opened: false, reason: 'No room' } as never);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: PROJECT_GRID_COPY.details('Mailbox one') }));
    await user.click(screen.getByRole('button', { name: PROJECT_OPEN_SESSION_COPY.savedVersionLabel('Mailbox one') }));
    await user.click(await screen.findByRole('button', { name: new RegExp(PROJECT_DETAIL_COPY.openRetry) }));

    await waitFor(() => expect(getProjectDocumentLink('doc-2')?.refId).toBe('p1'));
    expect(native.switchDocumentTab).not.toHaveBeenCalled();
    expect(native.openedTiles).toEqual(['tile-p1', 'tile-p1']);
  });

  it('Open Selected shows the tab of a photo that is already open and does not open it twice', async () => {
    await storedProject();
    const native = nativeTabs();
    renderDetail(native.actions);

    fireEvent.doubleClick(photoTarget('p1'));
    await waitFor(() => expect(getProjectDocumentLink('doc-1')?.refId).toBe('p1'));
    const edited = editOpenPhoto();
    const link = getProjectDocumentLink('doc-1');
    backToProject();
    fireEvent.doubleClick(photoTarget('p2'));
    await waitFor(() => expect(getProjectDocumentLink('doc-2')?.refId).toBe('p2'));
    backToProject();

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Select Photos' }));
    await user.click(photoTarget('p1'));
    await user.click(await screen.findByRole('button', { name: /^More/ }));
    await user.click(await screen.findByRole('menuitem', { name: new RegExp(PROJECT_SNAPSHOT_OPEN_COPY.launch) }));
    await user.click(await screen.findByRole('button', { name: 'Open 1 Tab' }));
    await user.click(await screen.findByRole('button', { name: PROJECT_SNAPSHOT_OPEN_COPY.continue }));

    expect(useEditorStore.getState().hubOpen).toBe(false);
    expect(native.openedTiles).toEqual(['tile-p1', 'tile-p2']);
    expect(useDocumentTabsStore.getState().activeTabId).toBe('tab-1');
    expect(useEditorStore.getState().document).toBe(edited);
    expect(getProjectDocumentLink('doc-1')).toBe(link);
  });
});
