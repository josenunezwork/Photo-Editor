// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import type { LibraryProject } from '@/lib/library/types';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { recordProjectCollectionSave } from '@/ui/projects/projectCollectionSaveState';
import { clearProjectDocumentLinks, projectDocumentLink, rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { PROJECT_LINKED_COPY } from '@/ui/projects/projectLinkedCopy';
import { ProjectEditorPhotoConflictNotice, ProjectPhotoConflictCanvasContext } from '@/ui/projects/projectPhotoConflictPlacement';
import { AskProjectSave } from './AskProjectSave';
import { ASK_PROJECT_SAVE_COPY as COPY } from './askProjectSaveCopy';

const mocks = vi.hoisted(() => ({ assess: vi.fn(), save: vi.fn() }));
vi.mock('@/lib/library/projectDocuments', () => ({ assessProjectSnapshotCapacity: mocks.assess }));
vi.mock('@/ui/projects/saveProjectEdit', () => ({ saveProjectEdit: mocks.save }));
const actions = {} as CanvasActions;
const document = createBlankDocument(4000, 3000, 'Photo');
const handle = { kind: 'file', name: 'photo.jpg' } as FileSystemFileHandle;
const project: LibraryProject = { id: 'project', name: 'Shop', createdAt: 1, updatedAt: 1, documents: [{ id: 'photo', title: 'Photo', width: 4000, height: 3000, layerCount: 1, thumbnail: null, addedAt: 1, revisionAtAdd: 0, source: { kind: 'handle', handle } }] };
beforeEach(() => {
  vi.clearAllMocks();
  mocks.assess.mockResolvedValue({ decision: 'save-requested' });
  mocks.save.mockResolvedValue(project.documents[0]);
  useEditorStore.setState({ document, dirty: true, hubOpen: false });
  useLibraryStore.setState({ projects: [project] });
  rememberProjectDocumentLink(document.id, { projectId: project.id, refId: 'photo' });
});
afterEach(() => { cleanup(); clearProjectDocumentLinks(); useLibraryStore.setState({ projects: [] }); useEditorStore.setState({ document: null, dirty: false }); });

it('stays hidden on a clean untouched project photo until edits are kept', () => {
  const cleanDocument = createBlankDocument(4000, 3000, 'Clean Photo');
  useEditorStore.setState({ document: cleanDocument, dirty: false, hubOpen: false });
  rememberProjectDocumentLink(cleanDocument.id, projectDocumentLink(project.id, project.documents[0]!, cleanDocument.revision, project.createdAt));
  const { container } = render(<AskProjectSave actions={actions} active />);
  expect(container.querySelector('[data-ask-project-save]')).toBeNull();

  act(() => useEditorStore.setState({ dirty: true }));
  expect(screen.getByText(COPY.keptDirty(project.name))).toBeTruthy();
  const saveButton = screen.getByRole('button', { name: COPY.saveToProject(project.name) });
  expect(saveButton.className).toContain('bg-action');
  expect(saveButton.className).toContain('text-white');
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
