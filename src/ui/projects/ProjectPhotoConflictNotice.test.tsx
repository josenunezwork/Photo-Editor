// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import type { LinkedReadResult } from '@/lib/library/linkedSource';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { makeSingleLayerDocument } from '@/test/factories';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { clearProjectDocumentLinks, getProjectDocumentLink, projectDocumentLink, rememberProjectDocumentLink } from './projectDocumentLinkage';
import { ProjectPhotoConflictNotice, reloadLatest } from './ProjectPhotoConflictNotice';
import { PROJECT_LINKED_COPY as COPY } from './projectLinkedCopy';

const mocks = vi.hoisted(() => ({
  loadProjectStrict: vi.fn(),
  readLinkedFile: vi.fn<() => Promise<LinkedReadResult>>(),
}));
vi.mock('@/lib/library/libraryDb', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/library/libraryDb')>(), loadProjectStrict: mocks.loadProjectStrict,
}));
vi.mock('@/lib/library/linkedSource', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/library/linkedSource')>(),
  linkedFileHandle: () => undefined, readLinkedFile: mocks.readLinkedFile,
}));

const snapshotPhoto: LibraryDocumentRef = {
  id: 'photo', title: 'Photo', width: 2, height: 2, layerCount: 1, addedAt: 1, thumbnail: null,
  source: { kind: 'snapshot', fidelity: 'editable', tileDocumentId: 'head' },
};
const folderPhoto: LibraryDocumentRef = { ...snapshotPhoto, source: { kind: 'folder', grantId: 'a'.repeat(32), path: 'p.png' } };
const project: LibraryProject = { id: 'project', name: 'Photos', createdAt: 1, updatedAt: 2, documents: [folderPhoto] };

let editorState: ReturnType<typeof useEditorStore.getState>;
let tabsState: ReturnType<typeof useDocumentTabsStore.getState>;
beforeEach(() => {
  editorState = useEditorStore.getState(); tabsState = useDocumentTabsStore.getState();
  mocks.loadProjectStrict.mockResolvedValue(project);
});
afterEach(() => {
  cleanup();
  clearProjectDocumentLinks();
  useEditorStore.setState(editorState, true); useDocumentTabsStore.setState(tabsState, true);
  vi.clearAllMocks();
});

function renderLinked() {
  const document = makeSingleLayerDocument();
  useEditorStore.setState({ document, hubOpen: false });
  useDocumentTabsStore.setState({ activeTabId: 'tab' });
  render(<ProjectPhotoConflictNotice editor actions={{} as CanvasActions} document={document} forced onSaveAsNew={vi.fn()}
    photo={folderPhoto} project={project} tabId="tab" />);
  return screen.getByRole('button', { name: COPY.reloadLatest });
}

/** Clicks Reload Latest. The read blurs focus to body, as a browser does to a natively disabled button or a permission prompt. */
async function clickReload(button: HTMLElement) {
  const read = mocks.readLinkedFile.getMockImplementation()!;
  mocks.readLinkedFile.mockImplementation(() => { (document.activeElement as HTMLElement | null)?.blur(); return read(); });
  button.focus();
  await act(async () => { fireEvent.click(button); });
  await waitFor(() => expect(mocks.readLinkedFile).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(button.getAttribute('aria-disabled')).not.toBe('true'));
}

it('tells the person their edits are still open next to Reload Latest and Save as New Version', () => {
  render(<ProjectPhotoConflictNotice actions={{} as CanvasActions} document={makeSingleLayerDocument()} forced onSaveAsNew={vi.fn()}
    photo={snapshotPhoto} project={project} tabId="tab" />);
  expect(screen.getByRole('alert').textContent).toBeTruthy();
  expect(screen.getByText(COPY.conflictEditsOpen)).toBeTruthy();
  expect(screen.getByRole('button', { name: COPY.reloadLatest })).toBeTruthy();
  expect(screen.getByRole('button', { name: COPY.saveAsNewVersion })).toBeTruthy();
});

it('speaks of edits, and offers a new version, only when the tab holds something the project does not', () => {
  const opened = makeSingleLayerDocument();
  useEditorStore.setState({ document: opened, dirty: false, hubOpen: false });
  useDocumentTabsStore.setState({ activeTabId: 'tab' });
  rememberProjectDocumentLink(opened.id, projectDocumentLink(project.id, snapshotPhoto, opened.revision, project.createdAt));
  const moved: LibraryDocumentRef = { ...snapshotPhoto, source: { kind: 'snapshot', fidelity: 'editable', tileDocumentId: 'newer' } };
  render(<ProjectPhotoConflictNotice actions={{} as CanvasActions} document={opened} onSaveAsNew={vi.fn()} photo={moved}
    project={{ ...project, documents: [moved] }} tabId="tab" />);
  expect(screen.getByText(COPY.conflictNothingUnsaved)).toBeTruthy();
  expect(screen.queryByRole('button', { name: COPY.saveAsNewVersion })).toBeNull();
  act(() => { useEditorStore.setState({ dirty: true }); });
  expect(screen.getByText(COPY.conflictEditsOpen)).toBeTruthy();
  expect(screen.getByRole('button', { name: COPY.saveAsNewVersion })).toBeTruthy();
});

it('says the linked file is gone when the read finds it missing, and keeps focus on Reload Latest', async () => {
  mocks.readLinkedFile.mockResolvedValue({ ok: false, reason: 'missing', error: new DOMException('gone', 'NotFoundError') });
  const button = renderLinked();
  await clickReload(button);
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe(COPY.reloadMissing));
  expect(document.activeElement).toBe(button);
});

it('says access was lost when the read is refused', async () => {
  mocks.readLinkedFile.mockResolvedValue({ ok: false, reason: 'no-access', error: new DOMException('refused', 'NotAllowedError') });
  const button = renderLinked();
  await clickReload(button);
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe(COPY.reloadNoAccess));
  expect(document.activeElement).toBe(button);
});

it.each(['cancelled', 'denied'] as const)('shows no failure when the read is %s', async reason => {
  mocks.readLinkedFile.mockResolvedValue({ ok: false, reason });
  const button = renderLinked();
  await clickReload(button);
  expect(screen.queryByRole('status')).toBeNull();
  expect(document.activeElement).toBe(button);
});

it('shows the general sentence for any other rejection', async () => {
  mocks.readLinkedFile.mockRejectedValue(new Error('disk'));
  const button = renderLinked();
  await clickReload(button);
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe(COPY.reloadFailed));
  expect(document.activeElement).toBe(button);
});

it('ignores clicks while a reload is running, without native disabled', async () => {
  let finish = (_: LinkedReadResult) => {};
  mocks.readLinkedFile.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const button = renderLinked();
  await act(async () => { fireEvent.click(button); });
  await waitFor(() => expect(mocks.readLinkedFile).toHaveBeenCalledTimes(1));
  expect(button.getAttribute('aria-disabled')).toBe('true');
  expect(button.hasAttribute('disabled')).toBe(false);
  await act(async () => { fireEvent.click(button); });
  expect(mocks.readLinkedFile).toHaveBeenCalledTimes(1);
  await act(async () => { finish({ ok: false, reason: 'cancelled' }); });
  await waitFor(() => expect(button.getAttribute('aria-disabled')).not.toBe('true'));
});

it('Reload Latest opens the peer tab’s newer snapshot in a new tab, updates its project link, and closes the stale tab', async () => {
  const staleDoc = makeSingleLayerDocument();
  const latestDoc = makeSingleLayerDocument();
  const movedPhoto: LibraryDocumentRef = {
    ...snapshotPhoto,
    source: { kind: 'snapshot', fidelity: 'editable', tileDocumentId: 'tile-from-peer' },
  };
  const movedProject: LibraryProject = { ...project, updatedAt: 5, documents: [movedPhoto] };
  mocks.loadProjectStrict.mockResolvedValue(movedProject);

  useEditorStore.setState({ document: staleDoc, hubOpen: false });
  useDocumentTabsStore.setState({
    tabs: [{ id: 'stale-tab', title: 'Photo', kind: 'document', dirty: false, memoryBytes: 0, session: { document: staleDoc } } as never],
    activeTabId: 'stale-tab',
  });

  const openLibrarySnapshotInTab = vi.fn(async (tileId: string, title: string) => {
    expect(tileId).toBe('tile-from-peer');
    useEditorStore.setState({ document: latestDoc });
    useDocumentTabsStore.setState((state) => ({
      tabs: [...state.tabs, { id: 'latest-tab', title, kind: 'document', dirty: false, memoryBytes: 0, session: { document: latestDoc } } as never],
      activeTabId: 'latest-tab',
    }));
    return { opened: true as const, fidelity: 'editable' as const };
  });
  const closeDocumentTab = vi.fn(async (tabId: string) => {
    const remaining = useDocumentTabsStore.getState().tabs.filter((tab) => tab.id !== tabId);
    useDocumentTabsStore.setState({ tabs: remaining, activeTabId: remaining[0]?.id ?? null });
  });
  const onReloaded = vi.fn();
  const actions = { openLibrarySnapshotInTab, closeDocumentTab } as unknown as CanvasActions;

  render(<ProjectPhotoConflictNotice editor actions={actions} document={staleDoc} forced onReloaded={onReloaded}
    onSaveAsNew={vi.fn()} photo={movedPhoto} project={movedProject} tabId="stale-tab" />);

  fireEvent.click(screen.getByRole('button', { name: COPY.reloadLatest }));

  await waitFor(() => expect(onReloaded).toHaveBeenCalledTimes(1));
  expect(closeDocumentTab).toHaveBeenCalledWith('stale-tab');
  expect(useDocumentTabsStore.getState().tabs.map((tab) => tab.id)).toEqual(['latest-tab']);
  expect(getProjectDocumentLink(latestDoc.id)).toMatchObject({
    projectId: movedProject.id,
    refId: movedPhoto.id,
    tileDocumentIdAtOpen: 'tile-from-peer',
  });
});

it('Reload Latest rolls back the newly opened tab and keeps dirty edits if the user cancels closing the old tab', async () => {
  const dirtyDoc = makeSingleLayerDocument();
  const latestDoc = makeSingleLayerDocument();
  const movedPhoto: LibraryDocumentRef = {
    ...snapshotPhoto,
    source: { kind: 'snapshot', fidelity: 'editable', tileDocumentId: 'tile-from-peer' },
  };
  const movedProject: LibraryProject = { ...project, updatedAt: 6, documents: [movedPhoto] };
  mocks.loadProjectStrict.mockResolvedValue(movedProject);

  useEditorStore.setState({ document: dirtyDoc, dirty: true, hubOpen: false });
  useDocumentTabsStore.setState({
    tabs: [{ id: 'dirty-tab', title: 'Photo', kind: 'document', dirty: true, memoryBytes: 0, session: { document: dirtyDoc, dirty: true } } as never],
    activeTabId: 'dirty-tab',
  });

  const openLibrarySnapshotInTab = vi.fn(async (_tileId: string, title: string) => {
    useEditorStore.setState({ document: latestDoc, dirty: false });
    useDocumentTabsStore.setState((state) => ({
      tabs: [...state.tabs, { id: 'latest-tab', title, kind: 'document', dirty: false, memoryBytes: 0, session: { document: latestDoc, dirty: false } } as never],
      activeTabId: 'latest-tab',
    }));
    return { opened: true as const, fidelity: 'editable' as const };
  });
  const closeDocumentTab = vi.fn(async (tabId: string) => {
    // Simulate user cancelling the discard confirmation on dirty-tab; allow closing latest-tab on rollback.
    if (tabId === 'dirty-tab') return;
    const remaining = useDocumentTabsStore.getState().tabs.filter((tab) => tab.id !== tabId);
    useDocumentTabsStore.setState({ tabs: remaining, activeTabId: remaining[0]?.id ?? null });
    useEditorStore.setState({ document: dirtyDoc, dirty: true });
  });
  const actions = { openLibrarySnapshotInTab, closeDocumentTab } as unknown as CanvasActions;

  await expect(reloadLatest(actions, movedProject, movedPhoto.id, dirtyDoc, 'dirty-tab')).resolves.toBe(false);

  expect(closeDocumentTab).toHaveBeenNthCalledWith(1, 'dirty-tab');
  expect(closeDocumentTab).toHaveBeenNthCalledWith(2, 'latest-tab');
  expect(useDocumentTabsStore.getState().tabs.map((tab) => tab.id)).toEqual(['dirty-tab']);
  expect(useEditorStore.getState().document).toBe(dirtyDoc);
});

it('Reload Latest refuses and keeps the open document intact if another tab deleted the project', async () => {
  const openDoc = makeSingleLayerDocument();
  mocks.loadProjectStrict.mockResolvedValue({ ...project, deletedAt: 999 });
  useEditorStore.setState({ document: openDoc, hubOpen: false });
  useDocumentTabsStore.setState({
    tabs: [{ id: 'open-tab', title: 'Photo', kind: 'document', dirty: true, memoryBytes: 0, session: { document: openDoc } } as never],
    activeTabId: 'open-tab',
  });

  const actions = { openLibrarySnapshotInTab: vi.fn(), closeDocumentTab: vi.fn() } as unknown as CanvasActions;

  await expect(reloadLatest(actions, project, snapshotPhoto.id, openDoc, 'open-tab')).rejects.toThrow(COPY.reloadFailed);
  expect(actions.openLibrarySnapshotInTab).not.toHaveBeenCalled();
  expect(actions.closeDocumentTab).not.toHaveBeenCalled();
  expect(useEditorStore.getState().document).toBe(openDoc);
});
