// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import type { LibraryProject } from '@/lib/library/types';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { recordProjectCollectionSave } from '@/ui/projects/projectCollectionSaveState';
import { clearProjectDocumentLinks, getProjectDocumentLink, projectDocumentLink, rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { PROJECT_LINKED_COPY } from '@/ui/projects/projectLinkedCopy';
import { OPEN_PROJECTS_FOR_STORAGE, STORAGE_FULL_OPERATION, StorageFullError } from '@/lib/platform/storageFullCopy';
import type { ProjectLookLabel } from '@/lib/library/libraryDb';
import { takeProjectMethodsRequest } from '@/ui/projects/projectMethodsRequest';
import { ProjectEditorPhotoConflictNotice, ProjectPhotoConflictCanvasContext } from '@/ui/projects/projectPhotoConflictPlacement';
import { AskProjectSave } from './AskProjectSave';
import { isInProjectGoThrough } from '@/ui/automation/agentRun/creative/partner/host/projectGoThroughSteps';
import { clearProjectGoThrough, rememberProjectGoThrough } from '@/ui/projects/projectGoThrough';
import * as shopReadyState from '@/lib/shell/shopReadyState';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { AskNextWords } from '@/ui/automation/agentRun/creative/partner/AskNextWords';
import { AskKeptSeatContext, type AskKeptOffers, type AskKeptSeat } from '@/ui/automation/agentRun/creative/partner/askKeptStep';
import { ASK_PROJECT_SAVE_COPY as COPY } from './askProjectSaveCopy';
import { PHOTO_WORK_WAIT_COPY } from './waitForRunningPhotoWork';

const mocks = vi.hoisted(() => ({
  assess: vi.fn(),
  save: vi.fn(),
  readProjectLookLabels: vi.fn<(projectIds: readonly string[]) => Promise<ReadonlyMap<string, readonly ProjectLookLabel[]>>>(),
  readHeldRun: vi.fn(),
  recordHeldFix: vi.fn(),
}));
vi.mock('@/ui/automation/agentRun/creative/partner/askSetHeldFix', () => ({ readAskSetHeldRun: mocks.readHeldRun, recordAskSetHeldFix: mocks.recordHeldFix }));
vi.mock('@/lib/library/projectDocuments', () => ({ assessProjectSnapshotCapacity: mocks.assess }));
vi.mock('@/ui/projects/saveProjectEdit', () => ({ saveProjectEdit: mocks.save }));
vi.mock('@/lib/library/libraryDb', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/library/libraryDb')>()),
  readProjectLookLabels: mocks.readProjectLookLabels,
}));
const actions = {} as CanvasActions;
const document = createBlankDocument(4000, 3000, 'Photo');
const handle = { kind: 'file', name: 'photo.jpg' } as FileSystemFileHandle;
const project: LibraryProject = { id: 'project', name: 'Shop', createdAt: 1, updatedAt: 1, documents: [{ id: 'photo', title: 'Photo', width: 4000, height: 3000, layerCount: 1, thumbnail: null, addedAt: 1, revisionAtAdd: 0, source: { kind: 'handle', handle } }] };
beforeEach(() => {
  vi.clearAllMocks();
  mocks.assess.mockResolvedValue({ decision: 'save-requested' });
  mocks.save.mockResolvedValue(project.documents[0]);
  mocks.readProjectLookLabels.mockResolvedValue(new Map());
  mocks.readHeldRun.mockResolvedValue(null);
  takeProjectMethodsRequest(project.id);
  useEditorStore.setState({ document, dirty: true, hubOpen: false });
  useLibraryStore.setState({ projects: [project] });
  rememberProjectDocumentLink(document.id, { projectId: project.id, refId: 'photo' });
});
afterEach(() => { cleanup(); clearProjectGoThrough(); clearProjectDocumentLinks(); useLibraryStore.setState({ projects: [] }); useEditorStore.setState({ document: null, dirty: false }); });

it('stays hidden on a clean untouched project photo until edits are kept', () => {
  const cleanDocument = createBlankDocument(4000, 3000, 'Clean Photo');
  useEditorStore.setState({ document: cleanDocument, dirty: false, hubOpen: false });
  rememberProjectDocumentLink(cleanDocument.id, projectDocumentLink(project.id, project.documents[0]!, cleanDocument.revision, project.createdAt));
  const { container } = render(<AskProjectSave actions={actions} active />);
  expect(container.querySelector('[data-ask-project-save]')).toBeNull();

  act(() => useEditorStore.setState({ dirty: true }));
  expect(screen.getByText(`Kept on this photo. Save it to “${project.name}” so the project shows it.`)).toBeTruthy();
  const saveButton = screen.getByRole('button', { name: COPY.saveToProject(project.name) });
  // On the last photo Save is on its own row under the sentence (never above Ask's header).
  expect(saveButton.parentElement).not.toBe(screen.getByText(COPY.keptDirty(project.name)).parentElement);
});

it('does not follow the person onto the project page', () => {
  const { container } = render(<AskProjectSave actions={actions} active />);
  expect(container.querySelector('[data-ask-project-save]')).not.toBeNull();
  act(() => useEditorStore.setState({ hubOpen: true }));
  expect(container.querySelector('[data-ask-project-save]')).toBeNull();
});

it('reads the restored editor savepoint while the tab still shows the previously kept edit', () => {
  const tabs = useDocumentTabsStore.getState();
  const original = createBlankDocument(4000, 3000, 'Original');
  const editor = useEditorStore.getState();
  editor.setDocument(original);
  rememberProjectDocumentLink(original.id, projectDocumentLink(project.id, project.documents[0]!, original.revision, project.createdAt));
  useEditorStore.getState().commitCompletedDocumentResourceCommand(
    'Crop', original, { ...original, width: 3800 }, () => {}, () => {},
  );
  const kept = useEditorStore.getState().captureDocumentSession();
  useDocumentTabsStore.setState({ activeTabId: 'savepoint', tabs: [{
    ...createEmptyDocumentTab('savepoint'), kind: 'document', dirty: true, session: kept,
  }] });
  try {
    render(<AskProjectSave actions={actions} active />);
    expect(screen.getByRole('button', { name: COPY.saveToProject(project.name) })).toBeTruthy();
    act(() => useEditorStore.getState().undo());
    expect(useEditorStore.getState().document).toBe(original);
    expect(screen.queryByRole('button', { name: COPY.saveToProject(project.name) })).toBeNull();
    expect(screen.queryByText(COPY.keptDirty(project.name))).toBeNull();
    // Redo brings the kept edit back, and with it the not-saved line and Save.
    act(() => useEditorStore.getState().redo());
    expect(screen.getByText(COPY.keptDirty(project.name))).toBeTruthy();
    expect(screen.getByRole('button', { name: COPY.saveToProject(project.name) })).toBeTruthy();
  } finally {
    useDocumentTabsStore.setState({ tabs: tabs.tabs, activeTabId: tabs.activeTabId });
  }
});

it('hides the save control once an editable project save receipt matches the current tab', () => {
  const snapshotDoc = createBlankDocument(4000, 3000, 'Snapshot Photo');
  const snapshotProject: LibraryProject = {
    ...project,
    documents: [{ ...project.documents[0]!, source: { kind: 'snapshot', tileDocumentId: 'head', fidelity: 'editable' } }],
  };
  useLibraryStore.setState({ projects: [snapshotProject] });
  useEditorStore.setState({ document: snapshotDoc, dirty: true, hubOpen: false });
  rememberProjectDocumentLink(snapshotDoc.id, { projectId: snapshotProject.id, refId: 'photo' });
  const { container } = render(<AskProjectSave actions={actions} active />);
  expect(screen.getByRole('button', { name: COPY.saveToProject(project.name) })).toBeTruthy();

  act(() => {
    recordProjectCollectionSave(snapshotDoc, {
      projectId: snapshotProject.id,
      projectName: snapshotProject.name,
      refId: 'photo',
      tileDocumentId: 'head',
      fidelity: 'editable',
      savedAt: 1,
    });
  });
  expect(container.querySelector('[data-ask-project-save]')).toBeNull();
});

it('saves the exact kept document through the project save path only after the person chooses Save', async () => {
  render(<AskProjectSave actions={actions} active />);
  expect(mocks.assess).not.toHaveBeenCalled();
  expect(screen.getByText(COPY.keptDirty(project.name))).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: COPY.saveToProject(project.name) }));
  await screen.findByText(PROJECT_LINKED_COPY.saved);
  expect(mocks.save).toHaveBeenCalledWith('project', project.documents[0], document, actions, 'editable', { assertMaySave: expect.any(Function) });
  const fence = mocks.save.mock.calls[0]![5].assertMaySave as () => boolean;
  expect(fence()).toBe(true);
  act(() => useEditorStore.setState({ hubOpen: true }));
  expect(fence()).toBe(false);
});

it('offers the same Save to Project control for a saved snapshot photo', () => {
  useLibraryStore.setState({ projects: [{ ...project, documents: [{ ...project.documents[0]!, source: { kind: 'snapshot', tileDocumentId: 'head', fidelity: 'editable' } }] }] });
  render(<AskProjectSave actions={actions} active />);
  expect(screen.getByRole('button', { name: COPY.saveToProject(project.name) })).toBeTruthy();
});

it('offers explicit conflict actions and saves against the head shown when the person chooses a new version', async () => {
  const tabs = useDocumentTabsStore.getState();
  const previous = project.documents[0];
  rememberProjectDocumentLink(document.id, projectDocumentLink(project.id, previous, document.revision, project.createdAt));
  const newer: LibraryProject['documents'][number] = { ...previous, revisionAtAdd: 3,
    source: { kind: 'snapshot', tileDocumentId: 'other-tab' } };
  useLibraryStore.setState({ projects: [{ ...project, updatedAt: 2, documents: [newer] }] });
  useDocumentTabsStore.setState({ activeTabId: 'live-tab' });
  try {
    render(<AskProjectSave actions={actions} active />);
    expect(await screen.findByText(PROJECT_LINKED_COPY.stalePhoto)).toBeTruthy();
    expect(screen.getByRole('button', { name: PROJECT_LINKED_COPY.reloadLatest })).toBeTruthy();
    expect(mocks.save).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: PROJECT_LINKED_COPY.saveAsNewVersion }));
    await screen.findByText(PROJECT_LINKED_COPY.saved);
    expect(mocks.save).toHaveBeenCalledWith(project.id, newer, document, actions, 'editable',
      { assertMaySave: expect.any(Function), expectedHead: { tileDocumentId: 'other-tab', revisionAtAdd: 3 } });
  } finally {
    useDocumentTabsStore.setState(tabs, true);
  }
});

it('directs Ask to the one canvas notice when both are visible', async () => {
  const tabs = useDocumentTabsStore.getState();
  const previous = project.documents[0];
  rememberProjectDocumentLink(document.id, projectDocumentLink(project.id, previous, document.revision, project.createdAt));
  const newer: LibraryProject['documents'][number] = { ...previous, source: { kind: 'snapshot', tileDocumentId: 'other-tab' } };
  useLibraryStore.setState({ projects: [{ ...project, documents: [newer] }] });
  useDocumentTabsStore.setState({ activeTabId: 'live-tab' });
  try {
    render(<ProjectPhotoConflictCanvasContext.Provider value>
      <ProjectEditorPhotoConflictNotice actions={actions} /><AskProjectSave actions={actions} active />
    </ProjectPhotoConflictCanvasContext.Provider>);
    expect(await screen.findAllByText(PROJECT_LINKED_COPY.stalePhoto)).toHaveLength(1);
    fireEvent.click(await screen.findByRole('button', { name: PROJECT_LINKED_COPY.reviewSaveConflict }));
    expect(globalThis.document.activeElement).toBe(screen.getByRole('button', { name: PROJECT_LINKED_COPY.reloadLatest }));
  } finally {
    useDocumentTabsStore.setState(tabs, true);
  }
});

it('shows recovery inside Ask when its save detects a conflict with no canvas alert mounted', async () => {
  const tabs = useDocumentTabsStore.getState();
  useDocumentTabsStore.setState({ activeTabId: 'live-tab' });
  mocks.save.mockRejectedValue(new Error(PROJECT_LINKED_COPY.stalePhoto));
  try {
    render(<ProjectPhotoConflictCanvasContext.Provider value>
      <ProjectEditorPhotoConflictNotice actions={actions} /><AskProjectSave actions={actions} active />
    </ProjectPhotoConflictCanvasContext.Provider>);
    const save = screen.getByRole('button', { name: COPY.saveToProject(project.name) });
    const ask = save.closest('section')!;
    fireEvent.click(save);
    await waitFor(() => expect(ask.querySelector('[role="alert"]')?.textContent).toBe(PROJECT_LINKED_COPY.stalePhoto));
    expect(screen.getByRole('button', { name: PROJECT_LINKED_COPY.reloadLatest })).toBeTruthy();
    expect(screen.getByRole('button', { name: PROJECT_LINKED_COPY.saveAsNewVersion })).toBeTruthy();
    expect(screen.queryByRole('button', { name: PROJECT_LINKED_COPY.reviewSaveConflict })).toBeNull();
  } finally {
    useDocumentTabsStore.setState(tabs, true);
  }
});

it('fences publication after leaving Ask', async () => {
  let finish!: () => void;
  mocks.save.mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
  const view = render(<AskProjectSave actions={actions} active />);
  fireEvent.click(screen.getByRole('button', { name: COPY.saveToProject(project.name) }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
  const fence = mocks.save.mock.calls[0]![5].assertMaySave as () => boolean;
  view.rerender(<AskProjectSave actions={actions} active={false} />);
  expect(fence()).toBe(false);
  await act(async () => finish());
});

it('reports a full version shelf from the shared path', async () => {
  mocks.save.mockRejectedValue(new Error(PROJECT_LINKED_COPY.full));
  render(<AskProjectSave actions={actions} active />);
  fireEvent.click(screen.getByRole('button', { name: COPY.saveToProject(project.name) }));
  await screen.findByText(PROJECT_LINKED_COPY.full);
});

it('reports a moved photo or project from the shared path', async () => {
  mocks.save.mockRejectedValue(new Error(PROJECT_LINKED_COPY.changed));
  render(<AskProjectSave actions={actions} active />);
  fireEvent.click(screen.getByRole('button', { name: COPY.saveToProject(project.name) }));
  await screen.findByText(PROJECT_LINKED_COPY.changed);
});

it('does not silently flatten a photo to fit storage', async () => {
  mocks.assess.mockResolvedValue({ decision: 'offer-flattened' });
  render(<AskProjectSave actions={actions} active />);
  fireEvent.click(screen.getByRole('button', { name: COPY.saveToProject(project.name) }));
  await screen.findByText(COPY.editableRequired);
  expect(mocks.save).not.toHaveBeenCalled();
});

it('renders Save & Next Photo when a next photo exists, saves the current photo, and opens the next snapshot', async () => {
  const nextDoc = createBlankDocument(4000, 3000, 'Photo 2');
  const multiProject: LibraryProject = {
    ...project,
    documents: [
      { ...project.documents[0]!, source: { kind: 'snapshot', tileDocumentId: 'tile-1', fidelity: 'editable' } },
      { id: 'photo-2', title: 'Photo 2', width: 4000, height: 3000, layerCount: 1, thumbnail: null, addedAt: -2, revisionAtAdd: 0,
        source: { kind: 'snapshot', tileDocumentId: 'tile-2', fidelity: 'editable' } },
    ],
  };
  useLibraryStore.setState({ projects: [multiProject] });
  const openLibrarySnapshotInTab = vi.fn(async () => {
    useEditorStore.setState({ document: nextDoc, dirty: false });
    return { opened: true as const, fidelity: 'editable' as const };
  });
  const touchSpy = vi.spyOn(useLibraryStore.getState(), 'touchProjectOpened').mockResolvedValue();
  const nextActions = { openLibrarySnapshotInTab, switchDocumentTab: vi.fn() } as unknown as CanvasActions;

  try {
    render(<AskProjectSave actions={nextActions} active />);
    const nextButton = screen.getByRole('button', { name: COPY.saveAndNext });
    expect(nextButton.getAttribute('title')).toBe(COPY.saveAndNextTooltip);
    fireEvent.click(nextButton);
    await waitFor(() => expect(openLibrarySnapshotInTab).toHaveBeenCalledExactlyOnceWith('tile-2', 'Photo 2'));
    expect(mocks.save).toHaveBeenCalledWith('project', multiProject.documents[0], document, nextActions, 'editable', { assertMaySave: expect.any(Function) });
    expect(getProjectDocumentLink(nextDoc.id)).toMatchObject({ projectId: 'project', refId: 'photo-2' });
  } finally {
    touchSpy.mockRestore();
  }
});

it('omits Save & Next Photo on the last photo and does not open the next photo when save fails', async () => {
  const multiProject: LibraryProject = {
    ...project,
    documents: [
      { ...project.documents[0]!, source: { kind: 'snapshot', tileDocumentId: 'tile-1', fidelity: 'editable' } },
      { id: 'photo-2', title: 'Photo 2', width: 4000, height: 3000, layerCount: 1, thumbnail: null, addedAt: -2, revisionAtAdd: 0,
        source: { kind: 'snapshot', tileDocumentId: 'tile-2', fidelity: 'editable' } },
    ],
  };
  useLibraryStore.setState({ projects: [multiProject] });
  const openLibrarySnapshotInTab = vi.fn(async () => ({ opened: true as const, fidelity: 'editable' as const }));
  const nextActions = { openLibrarySnapshotInTab, switchDocumentTab: vi.fn() } as unknown as CanvasActions;

  mocks.save.mockRejectedValueOnce(new Error(PROJECT_LINKED_COPY.full));
  const rendered = render(<AskProjectSave actions={nextActions} active />);
  fireEvent.click(screen.getByRole('button', { name: COPY.saveAndNext }));
  await screen.findByText(PROJECT_LINKED_COPY.full);
  expect(openLibrarySnapshotInTab).not.toHaveBeenCalled();

  const lastDoc = createBlankDocument(4000, 3000, 'Photo 2');
  rememberProjectDocumentLink(lastDoc.id, { projectId: multiProject.id, refId: 'photo-2' });
  act(() => useEditorStore.setState({ document: lastDoc, dirty: true }));
  rendered.rerender(<AskProjectSave actions={nextActions} active />);
  expect(screen.getByRole('button', { name: COPY.saveToProject(multiProject.name) })).toBeTruthy();
  expect(screen.queryByRole('button', { name: COPY.saveAndNext })).toBeNull();
});

it('shows the storage-full message and an Open Projects action when saving fills storage', async () => {
  const storageError = new StorageFullError(STORAGE_FULL_OPERATION.savePhoto, 12 * 1024 * 1024);
  mocks.save.mockRejectedValueOnce(storageError);
  useLibraryStore.setState({ hubSection: 'recents', hubProjectId: 'project' });
  const { container } = render(<AskProjectSave actions={actions} active />);
  fireEvent.click(screen.getByRole('button', { name: COPY.saveToProject(project.name) }));

  await screen.findByText(storageError.message);
  expect(container.querySelector('[data-ask-save-storage-full]')).toBeTruthy();
  const openProjects = screen.getByRole('button', { name: OPEN_PROJECTS_FOR_STORAGE });
  fireEvent.click(openProjects);
  expect(useEditorStore.getState().hubOpen).toBe(true);
  expect(useLibraryStore.getState().hubSection).toBe('projects');
  expect(useLibraryStore.getState().hubProjectId).toBeNull();
});

it('does not offer Open Projects for ordinary save failures', async () => {
  mocks.save.mockRejectedValueOnce(new Error('unexpected failure'));
  render(<AskProjectSave actions={actions} active />);
  fireEvent.click(screen.getByRole('button', { name: COPY.saveToProject(project.name) }));

  await screen.findByText(PROJECT_LINKED_COPY.failed);
  expect(screen.queryByRole('button', { name: OPEN_PROJECTS_FOR_STORAGE })).toBeNull();
});

it('offers Apply a Look to This Photo… beside Saved to project. when the project has a non-stale Look and opens scoped to this photo', async () => {
  mocks.readProjectLookLabels.mockResolvedValue(new Map([
    [project.id, [{ methodId: 'look-1', name: 'White Catalogue', stale: false, contentDigest: 'd1' }]],
  ]));
  mocks.save.mockImplementation(async () => {
    useEditorStore.setState({ dirty: false });
    return project.documents[0];
  });
  rememberProjectDocumentLink(document.id, projectDocumentLink(project.id, project.documents[0]!, document.revision, project.createdAt));

  render(<AskProjectSave actions={actions} active />);
  fireEvent.click(screen.getByRole('button', { name: COPY.saveToProject(project.name) }));

  await screen.findByText(PROJECT_LINKED_COPY.saved);
  const applyButton = await screen.findByRole('button', { name: COPY.applyProjectLook });
  // The label names its scope: it opens Looks for this one photo, not the whole project.
  expect(applyButton.textContent).toBe('Apply a Look to This Photo…');
  expect(applyButton.getAttribute('aria-disabled')).toBeNull();

  fireEvent.click(applyButton);
  expect(useEditorStore.getState().hubOpen).toBe(true);
  expect(useLibraryStore.getState().hubSection).toBe('projects');
  expect(useLibraryStore.getState().hubProjectId).toBe(project.id);
  expect(takeProjectMethodsRequest(project.id)).toEqual({ projectId: project.id, targetPhotoIds: ['photo'] });
});

it('disables Apply a Look to This Photo… when unsaved edits remain and omits it when only stale Looks exist', async () => {
  mocks.readProjectLookLabels.mockResolvedValueOnce(new Map([
    [project.id, [{ methodId: 'look-1', name: 'White Catalogue', stale: false }]],
  ]));

  const view = render(<AskProjectSave actions={actions} active />);
  fireEvent.click(screen.getByRole('button', { name: COPY.saveToProject(project.name) }));
  await screen.findByText(PROJECT_LINKED_COPY.saved);

  const disabledApply = await screen.findByRole('button', { name: COPY.applyProjectLook });
  expect(disabledApply.getAttribute('aria-disabled')).toBe('true');
  expect(disabledApply.getAttribute('title')).toBe(COPY.saveBeforeApplyProjectLook);
  expect(COPY.saveBeforeApplyProjectLook).toBe('Save this photo to the project first.');
  fireEvent.click(disabledApply);
  expect(useEditorStore.getState().hubOpen).toBe(false);
  expect(takeProjectMethodsRequest(project.id)).toBeNull();

  view.unmount();
  mocks.readProjectLookLabels.mockResolvedValueOnce(new Map([
    [project.id, [{ methodId: 'look-stale', name: 'Old Look', stale: true }]],
  ]));
  mocks.save.mockImplementationOnce(async () => {
    useEditorStore.setState({ dirty: false });
    return project.documents[0];
  });
  render(<AskProjectSave actions={actions} active />);
  fireEvent.click(screen.getByRole('button', { name: COPY.saveToProject(project.name) }));
  await screen.findByText(PROJECT_LINKED_COPY.saved);
  await waitFor(() => expect(mocks.readProjectLookLabels).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole('button', { name: COPY.applyProjectLook })).toBeNull();
});

it('records a held photo saved from Ask as fixed with Ask under the head the save installed, and nothing when the save fails', async () => {
  const held = { jobId: 'job', ordinal: 2, recordedHead: { tileDocumentId: null, revisionAtAdd: 0, versionCount: 0 } };
  const installed = { ...project.documents[0]!, source: { kind: 'snapshot' as const, tileDocumentId: 'saved-head', fidelity: 'editable' as const } };
  // The store already shows a later write of the photo: the record must name what this save installed.
  const later = { ...installed, source: { kind: 'snapshot' as const, tileDocumentId: 'later-head', fidelity: 'editable' as const } };
  mocks.readHeldRun.mockResolvedValue(held);
  mocks.save.mockImplementationOnce(async () => {
    useLibraryStore.setState({ projects: [{ ...project, updatedAt: 3, documents: [later] }] });
    return installed;
  });
  render(<AskProjectSave actions={actions} active />);
  fireEvent.click(screen.getByRole('button', { name: COPY.saveToProject(project.name) }));
  await screen.findByText(PROJECT_LINKED_COPY.saved);
  expect(mocks.readHeldRun).toHaveBeenCalledWith(project, 'photo');
  expect(mocks.recordHeldFix).toHaveBeenCalledTimes(1);
  expect(mocks.recordHeldFix).toHaveBeenCalledWith(project, held, installed);
  cleanup();

  mocks.recordHeldFix.mockClear();
  useLibraryStore.setState({ projects: [project] });
  useEditorStore.setState({ document, dirty: true, hubOpen: false });
  mocks.save.mockRejectedValueOnce(new Error('refused'));
  render(<AskProjectSave actions={actions} active />);
  fireEvent.click(screen.getByRole('button', { name: COPY.saveToProject(project.name) }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2));
  await act(async () => { await Promise.resolve(); });
  expect(mocks.recordHeldFix).not.toHaveBeenCalled();
});

/** The kept row as Ask draws it: the seat the save line hands its buttons to, and the Next row that draws them. */
function SeatedRow({ children }: Readonly<{ children: ReactNode }>) {
  const [offers, setOffers] = useState<AskKeptOffers>({});
  const report = useCallback<AskKeptSeat['report']>((key, value) => setOffers(current => ({ ...current, [key]: value })), []);
  const seat = useMemo(() => ({ seated: true, report }), [report]);
  return <AskKeptSeatContext.Provider value={seat}>{children}
    <AskNextWords turnId="t" graph={{ operations: [] }} moment="kept" disabled={false} onSend={vi.fn()} onEdit={vi.fn()} onExport={vi.fn()} exportQuiet offers={offers} />
  </AskKeptSeatContext.Provider>;
}

it('under the kept row hands Save & Next Photo and Save to that one row, which saves through the same path', async () => {
  const nextDoc = createBlankDocument(4000, 3000, 'Photo 2');
  const multiProject: LibraryProject = {
    ...project,
    documents: [
      { ...project.documents[0]!, source: { kind: 'snapshot', tileDocumentId: 'tile-1', fidelity: 'editable' } },
      { id: 'photo-2', title: 'Photo 2', width: 4000, height: 3000, layerCount: 1, thumbnail: null, addedAt: -2, revisionAtAdd: 0,
        source: { kind: 'snapshot', tileDocumentId: 'tile-2', fidelity: 'editable' } },
    ],
  };
  useLibraryStore.setState({ projects: [multiProject] });
  const openLibrarySnapshotInTab = vi.fn(async () => {
    useEditorStore.setState({ document: nextDoc, dirty: false });
    return { opened: true as const, fidelity: 'editable' as const };
  });
  const touchSpy = vi.spyOn(useLibraryStore.getState(), 'touchProjectOpened').mockResolvedValue();
  const nextActions = { openLibrarySnapshotInTab, switchDocumentTab: vi.fn() } as unknown as CanvasActions;
  try {
    const { container } = render(<SeatedRow><AskProjectSave actions={nextActions} active /></SeatedRow>);
    // One sentence and one row: the save line draws no buttons of its own.
    expect(container.querySelector('[data-ask-project-save-line]')).toBeNull();
    expect(screen.getAllByText(COPY.keptDirty(project.name))).toHaveLength(1);
    const row = screen.getByRole('group', { name: 'Next steps' });
    expect([...row.querySelectorAll('button')].map(button => button.textContent)).toEqual([COPY.saveAndNext, COPY.save]);
    expect(container.querySelectorAll('.bg-ask-action')).toHaveLength(1);
    const nextButton = screen.getByRole('button', { name: COPY.saveAndNext });
    expect(nextButton.getAttribute('title')).toBe(COPY.saveAndNextTooltip);
    expect(screen.getByRole('button', { name: COPY.saveToProject(project.name) })).toBeTruthy();
    fireEvent.click(nextButton);
    await waitFor(() => expect(openLibrarySnapshotInTab).toHaveBeenCalledExactlyOnceWith('tile-2', 'Photo 2'));
    expect(mocks.save).toHaveBeenCalledExactlyOnceWith('project', multiProject.documents[0], document, nextActions, 'editable', { assertMaySave: expect.any(Function) });
  } finally {
    touchSpy.mockRestore();
  }
});

it('under the kept row, Save is the filled step on the last photo and saves once; outside the row it draws its own line', async () => {
  render(<SeatedRow><AskProjectSave actions={actions} active /></SeatedRow>);
  const saveButton = screen.getByRole('button', { name: COPY.saveToProject(project.name) });
  expect(saveButton.closest('[data-ask-next-words]')).not.toBeNull();
  fireEvent.click(saveButton);
  fireEvent.click(saveButton);
  await waitFor(() => expect(screen.getByText(PROJECT_LINKED_COPY.saved)).toBeTruthy());
  expect(mocks.save).toHaveBeenCalledTimes(1);
  cleanup();
  useEditorStore.setState({ document, dirty: true, hubOpen: false });
  render(<AskProjectSave actions={actions} active />);
  expect(screen.getByRole('button', { name: COPY.saveToProject(project.name) }).closest('[data-ask-project-save-line]')).not.toBeNull();
});

it('steps through a Make Shop-Ready go-through list, requests Make Shop-Ready on the next photo, and ends on the last one', async () => {
  const nextDoc = createBlankDocument(4000, 3000, 'Photo 3');
  const multiProject: LibraryProject = {
    ...project,
    documents: [
      { ...project.documents[0]!, source: { kind: 'snapshot', tileDocumentId: 'tile-1', fidelity: 'editable' } },
      { id: 'photo-2', title: 'Photo 2', width: 4000, height: 3000, layerCount: 3, thumbnail: null, addedAt: -1, revisionAtAdd: 0,
        source: { kind: 'snapshot', tileDocumentId: 'tile-2', fidelity: 'editable' } },
      { id: 'photo-3', title: 'Photo 3', width: 4000, height: 3000, layerCount: 1, thumbnail: null, addedAt: -2, revisionAtAdd: 0,
        source: { kind: 'snapshot', tileDocumentId: 'tile-3', fidelity: 'editable' } },
    ],
  };
  useLibraryStore.setState({ projects: [multiProject] });
  rememberProjectGoThrough(multiProject, [multiProject.documents[0]!, multiProject.documents[2]!]);
  const openLibrarySnapshotInTab = vi.fn(async () => {
    useEditorStore.setState({ document: nextDoc, dirty: false });
    return { opened: true as const, fidelity: 'editable' as const };
  });
  const touchSpy = vi.spyOn(useLibraryStore.getState(), 'touchProjectOpened').mockResolvedValue();
  const requestSpy = vi.spyOn(shopReadyState, 'requestShopReady');
  const nextActions = { openLibrarySnapshotInTab, switchDocumentTab: vi.fn() } as unknown as CanvasActions;

  try {
    const view = render(<AskProjectSave actions={nextActions} active />);
    fireEvent.click(screen.getByRole('button', { name: COPY.saveAndNext }));
    await waitFor(() => expect(openLibrarySnapshotInTab).toHaveBeenCalledExactlyOnceWith('tile-3', 'Photo 3'));
    expect(requestSpy).toHaveBeenCalledTimes(1);

    // On the last photo in the go-through list, only Save is offered, and saving ends the list.
    act(() => useEditorStore.setState({ document: nextDoc, dirty: true }));
    view.rerender(<AskProjectSave actions={nextActions} active />);
    expect(screen.queryByRole('button', { name: COPY.saveAndNext })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: COPY.saveToProject(multiProject.name) }));
    await screen.findByText(PROJECT_LINKED_COPY.saved);
    expect(isInProjectGoThrough(multiProject, 'photo-3')).toBe(false);
  } finally {
    requestSpy.mockRestore();
    touchSpy.mockRestore();
  }
});

it('reclaims a prior project-saved tab with dirty=true when stepping past 24 open tabs', async () => {
  const docs = Array.from({ length: 25 }, (_, i) => ({
    id: `photo-${i}`,
    title: `Photo ${i}`,
    width: 1000,
    height: 1000,
    layerCount: 1,
    thumbnail: null,
    addedAt: -i,
    revisionAtAdd: 0,
    source: { kind: 'snapshot' as const, tileDocumentId: `tile-${i}`, fidelity: 'editable' as const },
  }));
  const bigProject: LibraryProject = { ...project, documents: docs };
  const liveDocs = docs.slice(0, 24).map((ref) => createBlankDocument(1000, 1000, ref.title));
  const tabs = liveDocs.map((doc, i) => {
    rememberProjectDocumentLink(doc.id, projectDocumentLink(bigProject.id, docs[i]!, doc.revision, bigProject.createdAt));
    // Project-saved tabs stay `dirty: true` with a matching ProjectCollectionSaveReceipt.
    if (i < 23) {
      recordProjectCollectionSave(doc, {
        projectId: bigProject.id,
        projectName: bigProject.name,
        refId: docs[i]!.id,
        tileDocumentId: docs[i]!.source.tileDocumentId,
        fidelity: 'editable',
        savedAt: 1,
      });
    }
    return { ...createEmptyDocumentTab(`tab-${i}`), kind: 'document' as const, dirty: true, session: { document: doc } as never };
  });
  const doc24 = createBlankDocument(1000, 1000, 'Photo 24');
  useLibraryStore.setState({ projects: [bigProject] });
  useDocumentTabsStore.setState({ activeTabId: 'tab-23', tabs });
  useEditorStore.setState({ document: liveDocs[23]!, dirty: true, hubOpen: false });
  rememberProjectGoThrough(bigProject, [docs[23]!, docs[24]!]);
  mocks.save.mockResolvedValue(docs[23]);

  const closeDocumentTab = vi.fn(async (id: string) => {
    useDocumentTabsStore.setState((state) => ({ tabs: state.tabs.filter((t) => t.id !== id) }));
    return true;
  });
  const openLibrarySnapshotInTab = vi.fn(async () => {
    useEditorStore.setState({ document: doc24, dirty: false });
    return { opened: true as const, fidelity: 'editable' as const };
  });
  const touchSpy = vi.spyOn(useLibraryStore.getState(), 'touchProjectOpened').mockResolvedValue();
  const requestSpy = vi.spyOn(shopReadyState, 'requestShopReady');
  const capActions = { closeDocumentTab, openLibrarySnapshotInTab, switchDocumentTab: vi.fn() } as unknown as CanvasActions;

  try {
    render(<AskProjectSave actions={capActions} active />);
    fireEvent.click(screen.getByRole('button', { name: COPY.saveAndNext }));
    await waitFor(() => expect(openLibrarySnapshotInTab).toHaveBeenCalledExactlyOnceWith('tile-24', 'Photo 24'));
    expect(closeDocumentTab).toHaveBeenCalledExactlyOnceWith('tab-0');
    expect(requestSpy).toHaveBeenCalledTimes(1);
  } finally {
    requestSpy.mockRestore();
    touchSpy.mockRestore();
    useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  }
});

it('skips auto-running Make Shop-Ready on an unsaved open tab, never points back to the saved photo, and handles refused tab switches', async () => {
  const refB = { id: 'photo-b', title: 'Photo B', width: 1000, height: 1000, layerCount: 1, thumbnail: null, addedAt: 3, revisionAtAdd: 0,
    source: { kind: 'snapshot' as const, tileDocumentId: 'tile-b', fidelity: 'editable' as const } };
  const refA = { id: 'photo-a', title: 'Photo A', width: 1000, height: 1000, layerCount: 1, thumbnail: null, addedAt: 2, revisionAtAdd: 0,
    source: { kind: 'snapshot' as const, tileDocumentId: 'tile-a', fidelity: 'editable' as const } };
  const refC = { id: 'photo-c', title: 'Photo C', width: 1000, height: 1000, layerCount: 1, thumbnail: null, addedAt: 1, revisionAtAdd: 0,
    source: { kind: 'snapshot' as const, tileDocumentId: 'tile-c', fidelity: 'editable' as const } };
  const refDetour = { id: 'photo-x', title: 'Photo X', width: 1000, height: 1000, layerCount: 3, thumbnail: null, addedAt: 4, revisionAtAdd: 0,
    source: { kind: 'snapshot' as const, tileDocumentId: 'tile-x', fidelity: 'editable' as const } };
  const multiProject: LibraryProject = { ...project, documents: [refDetour, refB, refA, refC] };
  const docA = createBlankDocument(1000, 1000, 'Photo A');
  const docB = createBlankDocument(1000, 1000, 'Photo B');
  const docC = createBlankDocument(1000, 1000, 'Photo C');
  const docX = createBlankDocument(1000, 1000, 'Photo X');

  useLibraryStore.setState({ projects: [multiProject] });
  rememberProjectDocumentLink(docA.id, projectDocumentLink(multiProject.id, refA, docA.revision, multiProject.createdAt));
  rememberProjectDocumentLink(docB.id, projectDocumentLink(multiProject.id, refB, docB.revision, multiProject.createdAt));
  rememberProjectDocumentLink(docX.id, projectDocumentLink(multiProject.id, refDetour, docX.revision, multiProject.createdAt));
  useDocumentTabsStore.setState({
    activeTabId: 'tab-a',
    tabs: [
      { ...createEmptyDocumentTab('tab-b'), kind: 'document', dirty: true, session: { document: docB } as never },
      { ...createEmptyDocumentTab('tab-a'), kind: 'document', dirty: true, session: { document: docA } as never },
    ],
  });
  useEditorStore.setState({ document: docA, dirty: true, hubOpen: false });
  // Held list is [B, A, C] and B is already open with unsaved edits.
  rememberProjectGoThrough(multiProject, [refB, refA, refC]);
  mocks.save.mockImplementation(async (_projectId: string, savedRef: LibraryProject['documents'][number], savedDoc: typeof docA) => {
    if (savedRef.source.kind === 'snapshot') {
      recordProjectCollectionSave(savedDoc, {
        projectId: multiProject.id,
        projectName: multiProject.name,
        refId: savedRef.id,
        tileDocumentId: savedRef.source.tileDocumentId,
        fidelity: 'editable',
        savedAt: 1,
      });
    }
    return savedRef;
  });

  let allowSwitch = false;
  const switchDocumentTab = vi.fn(async (tabId: string) => {
    if (!allowSwitch) return;
    const target = useDocumentTabsStore.getState().tabs.find((t) => t.id === tabId);
    useDocumentTabsStore.setState({ activeTabId: tabId });
    useEditorStore.setState({ document: target?.session?.document ?? null, dirty: Boolean(target?.dirty) });
  });
  const openLibrarySnapshotInTab = vi.fn(async () => {
    useEditorStore.setState({ document: docC, dirty: false });
    return { opened: true as const, fidelity: 'editable' as const };
  });
  const touchSpy = vi.spyOn(useLibraryStore.getState(), 'touchProjectOpened').mockResolvedValue();
  const requestSpy = vi.spyOn(shopReadyState, 'requestShopReady');
  const stepActions = { openLibrarySnapshotInTab, switchDocumentTab } as unknown as CanvasActions;

  try {
    render(<AskProjectSave actions={stepActions} active />);
    // 1) Refused switch does not call requestShopReady and keeps A in goThrough for retry.
    fireEvent.click(screen.getByRole('button', { name: COPY.saveAndNext }));
    await screen.findByText(COPY.nextNotOpened('Photo B'));
    expect(requestSpy).not.toHaveBeenCalled();
    expect(isInProjectGoThrough(multiProject, 'photo-a')).toBe(true);

    // 2) Retrying when switch succeeds lands on unsaved B WITHOUT calling requestShopReady, and next is C (not A).
    allowSwitch = true;
    // Open an unsaved detour photo X outside [B, A, C] as well to verify detour preservation after B.
    act(() => {
      useDocumentTabsStore.setState((state) => ({
        tabs: [...state.tabs, { ...createEmptyDocumentTab('tab-x'), kind: 'document', dirty: true, session: { document: docX } as never }],
      }));
    });
    fireEvent.click(screen.getByRole('button', { name: COPY.openNext }));
    await waitFor(() => expect(useEditorStore.getState().document).toBe(docB));
    expect(requestSpy).not.toHaveBeenCalled();
    expect(isInProjectGoThrough(multiProject, 'photo-a')).toBe(false);

    // 3) Saving B detours to unsaved X outside [B, C] without wiping C or auto-running Make Shop-Ready; saving X resumes C with Make Shop-Ready.
    fireEvent.click(screen.getByRole('button', { name: COPY.saveAndNext }));
    await waitFor(() => expect(useEditorStore.getState().document).toBe(docX));
    expect(requestSpy).not.toHaveBeenCalled();
    expect(isInProjectGoThrough(multiProject, 'photo-c')).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: COPY.saveAndNext }));
    await waitFor(() => expect(openLibrarySnapshotInTab).toHaveBeenCalledExactlyOnceWith('tile-c', 'Photo C'));
    expect(requestSpy).toHaveBeenCalledTimes(1);
  } finally {
    requestSpy.mockRestore();
    touchSpy.mockRestore();
    useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  }
});

it('waits for a running fill before saving the post-fill photo and opening the next photo', async () => {
  const nextDoc = createBlankDocument(4000, 3000, 'Photo 2');
  const multiProject: LibraryProject = {
    ...project,
    documents: [
      { ...project.documents[0]!, source: { kind: 'snapshot', tileDocumentId: 'tile-1', fidelity: 'editable' } },
      { id: 'photo-2', title: 'Photo 2', width: 4000, height: 3000, layerCount: 1, thumbnail: null, addedAt: -2, revisionAtAdd: 0,
        source: { kind: 'snapshot', tileDocumentId: 'tile-2', fidelity: 'editable' } },
    ],
  };
  useLibraryStore.setState({ projects: [multiProject] });
  const openLibrarySnapshotInTab = vi.fn(async () => {
    useEditorStore.setState({ document: nextDoc, dirty: false });
    return { opened: true as const, fidelity: 'editable' as const };
  });
  const touchSpy = vi.spyOn(useLibraryStore.getState(), 'touchProjectOpened').mockResolvedValue();
  const nextActions = { openLibrarySnapshotInTab, switchDocumentTab: vi.fn() } as unknown as CanvasActions;

  try {
    const { container } = render(<>
      <section id="canvas-workspace" aria-busy="true" />
      <div data-ask-take-out="filling" />
      <AskProjectSave actions={nextActions} active />
    </>);
    fireEvent.click(screen.getByRole('button', { name: COPY.saveAndNext }));

    // Must wait instead of saving the pre-fill document or trying to switch while busy.
    expect(await screen.findByText(PHOTO_WORK_WAIT_COPY.waitingForFill)).toBeTruthy();
    expect(mocks.save).not.toHaveBeenCalled();
    expect(openLibrarySnapshotInTab).not.toHaveBeenCalled();

    // Finish the fill: commit a new document revision and clear the busy markers.
    const postFillDoc = { ...document, revision: document.revision + 1 };
    const fillCmd = { id: 'fill-2', label: 'Content-aware fill', do: () => {}, undo: () => {} };
    act(() => {
      useEditorStore.setState((state) => ({
        document: postFillDoc,
        dirty: true,
        history: { ...state.history, undoStack: [...state.history.undoStack, fillCmd] },
      }));
      container.querySelector('#canvas-workspace')!.setAttribute('aria-busy', 'false');
      container.querySelector('[data-ask-take-out]')!.setAttribute('data-ask-take-out', 'aim');
    });

    await waitFor(() => expect(openLibrarySnapshotInTab).toHaveBeenCalledExactlyOnceWith('tile-2', 'Photo 2'));
    expect(mocks.save).toHaveBeenCalledExactlyOnceWith(
      'project', multiProject.documents[0], postFillDoc, nextActions, 'editable', { assertMaySave: expect.any(Function) },
    );
  } finally {
    touchSpy.mockRestore();
  }
});

it('saves when what was running ends without a change and without a notice', async () => {
  const { container } = render(<>
    <section id="canvas-workspace" aria-busy="true" />
    <AskProjectSave actions={{} as CanvasActions} active />
  </>);
  fireEvent.click(screen.getByRole('button', { name: COPY.saveToProject(project.name) }));
  expect(await screen.findByText(PHOTO_WORK_WAIT_COPY.waitingForEdit)).toBeTruthy();
  expect(mocks.save).not.toHaveBeenCalled();
  act(() => container.querySelector('#canvas-workspace')!.setAttribute('aria-busy', 'false'));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
});

it('stays on the photo and says why without saving when a running fill is canceled or fails', async () => {
  const multiProject: LibraryProject = {
    ...project,
    documents: [
      { ...project.documents[0]!, source: { kind: 'snapshot', tileDocumentId: 'tile-1', fidelity: 'editable' } },
      { id: 'photo-2', title: 'Photo 2', width: 4000, height: 3000, layerCount: 1, thumbnail: null, addedAt: -2, revisionAtAdd: 0,
        source: { kind: 'snapshot', tileDocumentId: 'tile-2', fidelity: 'editable' } },
    ],
  };
  useLibraryStore.setState({ projects: [multiProject] });
  const openLibrarySnapshotInTab = vi.fn(async () => ({ opened: true as const, fidelity: 'editable' as const }));
  const nextActions = { openLibrarySnapshotInTab, switchDocumentTab: vi.fn() } as unknown as CanvasActions;

  // 1) Canceled via Ask Cancel (stage -> rests)
  const view = render(<>
    <section id="canvas-workspace" aria-busy="true" />
    <div data-ask-take-out="filling" />
    <AskProjectSave actions={nextActions} active />
  </>);
  fireEvent.click(screen.getByRole('button', { name: COPY.saveAndNext }));
  expect(await screen.findByText(PHOTO_WORK_WAIT_COPY.waitingForFill)).toBeTruthy();

  act(() => {
    view.container.querySelector('#canvas-workspace')!.setAttribute('aria-busy', 'false');
    view.container.querySelector('[data-ask-take-out]')!.setAttribute('data-ask-take-out', 'rests');
  });
  expect(await screen.findByText(PHOTO_WORK_WAIT_COPY.fillCanceled)).toBeTruthy();
  expect(mocks.save).not.toHaveBeenCalled();
  expect(openLibrarySnapshotInTab).not.toHaveBeenCalled();

  // 2) Failed with an editor error toast (stage -> refused, no new edit)
  act(() => {
    view.container.querySelector('#canvas-workspace')!.setAttribute('aria-busy', 'true');
    view.container.querySelector('[data-ask-take-out]')!.setAttribute('data-ask-take-out', 'filling');
  });
  fireEvent.click(screen.getByRole('button', { name: COPY.saveAndNext }));
  expect(await screen.findByText(PHOTO_WORK_WAIT_COPY.waitingForFill)).toBeTruthy();

  const card = globalThis.document.createElement('div');
  card.setAttribute('data-notification-tone', 'error');
  card.setAttribute('aria-labelledby', 'fill-err-msg');
  const span = globalThis.document.createElement('span');
  span.id = 'fill-err-msg';
  span.textContent = 'The fill could not load.';
  card.append(span);
  view.container.append(card);
  act(() => {
    view.container.querySelector('#canvas-workspace')!.setAttribute('aria-busy', 'false');
    view.container.querySelector('[data-ask-take-out]')!.setAttribute('data-ask-take-out', 'refused');
  });
  expect(await screen.findByText('Not saved. The fill could not load.')).toBeTruthy();
  expect(mocks.save).not.toHaveBeenCalled();
  expect(openLibrarySnapshotInTab).not.toHaveBeenCalled();
});

it('shows the reason when opening the next photo fails after saving', async () => {
  const multiProject: LibraryProject = {
    ...project,
    documents: [
      { ...project.documents[0]!, source: { kind: 'snapshot', tileDocumentId: 'tile-1', fidelity: 'editable' } },
      { id: 'photo-2', title: 'Photo 2', width: 4000, height: 3000, layerCount: 1, thumbnail: null, addedAt: -2, revisionAtAdd: 0,
        source: { kind: 'snapshot', tileDocumentId: 'tile-2', fidelity: 'editable' } },
    ],
  };
  useLibraryStore.setState({ projects: [multiProject] });
  const reason = 'This photo’s saved copy is not on this device.';
  const openLibrarySnapshotInTab = vi.fn(async () => ({ opened: false as const, reason }));
  const nextActions = { openLibrarySnapshotInTab, switchDocumentTab: vi.fn() } as unknown as CanvasActions;

  render(<AskProjectSave actions={nextActions} active />);
  fireEvent.click(screen.getByRole('button', { name: COPY.saveAndNext }));
  expect(await screen.findByText(`${COPY.nextNotOpened('Photo 2')} ${reason}`)).toBeTruthy();
});

it('never opens another file lying under the next photo’s name, and says that it was replaced', async () => {
  const other = new File(['another photo'], 'photo-2.jpg', { type: 'image/jpeg', lastModified: 2 });
  const handle = { kind: 'file', name: 'photo-2.jpg', queryPermission: async () => 'granted', getFile: async () => other } as unknown as FileSystemFileHandle;
  useLibraryStore.setState({ projects: [{ ...project, documents: [
    { ...project.documents[0]!, source: { kind: 'snapshot', tileDocumentId: 'tile-1', fidelity: 'editable' } },
    { id: 'photo-2', title: 'Photo 2', width: 4000, height: 3000, layerCount: 1, thumbnail: null, addedAt: -2, revisionAtAdd: 0,
      source: { kind: 'handle', handle }, linkedFile: { hash: 'a'.repeat(64), size: 999, modified: 1 } },
  ] }] });
  const openFileByMode = vi.fn();
  render(<AskProjectSave actions={{ openFileByMode, switchDocumentTab: vi.fn() } as unknown as CanvasActions} active />);
  fireEvent.click(screen.getByRole('button', { name: COPY.saveAndNext }));
  expect(await screen.findByText(/Its file was replaced after the photo was added/)).toBeTruthy();
  expect(openFileByMode).not.toHaveBeenCalled();
});
