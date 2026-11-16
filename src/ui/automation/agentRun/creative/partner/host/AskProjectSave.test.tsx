// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import type { LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { clearProjectDocumentLinks, rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { AskProjectSave } from './AskProjectSave';
import { ASK_PROJECT_SAVE_COPY as COPY } from './askProjectSaveCopy';

const mocks = vi.hoisted(() => ({ assess: vi.fn(), capture: vi.fn(), save: vi.fn(), add: vi.fn(), thumbnail: vi.fn() }));
vi.mock('@/lib/library/projectDocuments', () => ({ assessProjectSnapshotCapacity: mocks.assess }));
const actions = { captureLibrarySnapshot: mocks.capture, snapshotComposite: mocks.thumbnail } as unknown as CanvasActions;
const document = createBlankDocument(4000, 3000, 'Photo');
const project: LibraryProject = { id: 'project', name: 'Shop', createdAt: 1, updatedAt: 1, documents: [{ id: 'photo', title: 'Photo', width: 4000, height: 3000, layerCount: 1, thumbnail: null, addedAt: 1, revisionAtAdd: 0, source: { kind: 'snapshot', tileDocumentId: 'before', fidelity: 'editable' } }] };
const originalSave = useLibraryStore.getState().pushDocumentVersionModeV1;
const originalAdd = useLibraryStore.getState().addDocumentToProject;
beforeEach(() => {
  vi.clearAllMocks();
  mocks.assess.mockResolvedValue({ decision: 'save-requested' });
  mocks.capture.mockResolvedValue({ tileDocumentId: 'saved', estimatedBytes: 32, fidelity: 'editable' });
  mocks.thumbnail.mockResolvedValue({ dataUrl: 'data:image/png;base64,YQ==' });
  mocks.save.mockResolvedValue({ status: 'changed', project: { ...project, documents: [{ ...project.documents[0], source: { kind: 'snapshot', tileDocumentId: 'saved', fidelity: 'editable' } }] } });
  useEditorStore.setState({ document, hubOpen: false });
  useLibraryStore.setState({ projects: [project], pushDocumentVersionModeV1: mocks.save, addDocumentToProject: mocks.add });
  mocks.add.mockImplementation(async (_id, copy) => { useLibraryStore.setState({ projects: [{ ...project, documents: [...useLibraryStore.getState().projects[0]!.documents, copy] }] }); });
  rememberProjectDocumentLink(document.id, { projectId: project.id, refId: 'photo' });
});
afterEach(() => { cleanup(); clearProjectDocumentLinks(); useLibraryStore.setState({ projects: [], pushDocumentVersionModeV1: originalSave, addDocumentToProject: originalAdd }); useEditorStore.setState({ document: null }); });

it('saves the exact kept document only after the person chooses Save and retains editable fidelity', async () => {
  render(<AskProjectSave actions={actions} active />);
  expect(mocks.assess).not.toHaveBeenCalled();
  expect(mocks.capture).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: COPY.save }));
  await screen.findByText(COPY.saved);
  expect(mocks.capture).toHaveBeenCalledWith('editable', { documentId: document.id, expectedDocument: document, expectedRevision: document.revision });
  expect(mocks.save).toHaveBeenCalledWith('project', 'photo', expect.objectContaining({ tileDocumentId: 'saved', fidelity: 'editable' }), expect.any(String), expect.objectContaining({ mode: 'archive-head', expectedHeadTileDocumentId: 'before', expectedVersionCount: 0, assertMaySave: expect.any(Function) }));
  const fence = mocks.save.mock.calls[0]![4].assertMaySave as () => boolean;
  expect(fence()).toBe(true);
  act(() => useEditorStore.setState({ document: { ...document, revision: 1 } }));
  expect(fence()).toBe(false);
});

it('does not attach a snapshot after the photo changes during capture', async () => {
  let finish!: (value: { tileDocumentId: string; estimatedBytes: number }) => void;
  mocks.capture.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  render(<AskProjectSave actions={actions} active />);
  fireEvent.click(screen.getByRole('button', { name: COPY.save }));
  await waitFor(() => expect(mocks.capture).toHaveBeenCalledOnce());
  act(() => useEditorStore.setState({ document: { ...document, revision: 2 } }));
  await act(async () => finish({ tileDocumentId: 'stale', estimatedBytes: 32 }));
  expect(mocks.save).not.toHaveBeenCalled();
});

it('does not attach after leaving Ask', async () => {
  let finish!: (value: { tileDocumentId: string; estimatedBytes: number }) => void;
  mocks.capture.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const view = render(<AskProjectSave actions={actions} active />);
  fireEvent.click(screen.getByRole('button', { name: COPY.save }));
  await waitFor(() => expect(mocks.capture).toHaveBeenCalledOnce());
  view.rerender(<AskProjectSave actions={actions} active={false} />);
  await act(async () => finish({ tileDocumentId: 'stale', estimatedBytes: 32 }));
  expect(mocks.save).not.toHaveBeenCalled();
});

it('saves a linked original as an editable sibling without replacing the file reference', async () => {
  const linked = { ...project.documents[0]!, source: { kind: 'handle' as const, handle: {} as FileSystemFileHandle } };
  useLibraryStore.setState({ projects: [{ ...project, documents: [linked] }] });
  render(<AskProjectSave actions={actions} active />);
  fireEvent.click(screen.getByRole('button', { name: COPY.saveCopy }));
  await screen.findByText(COPY.copySaved);
  expect(mocks.save).not.toHaveBeenCalled();
  expect(mocks.add).toHaveBeenCalledWith(project.id, expect.objectContaining({ title: COPY.copyTitle(document.name), source: { kind: 'snapshot', tileDocumentId: 'saved', fidelity: 'editable' } }));
  expect(useLibraryStore.getState().projects[0]!.documents[0]).toBe(linked);
  expect(screen.getByRole('button', { name: COPY.save })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: COPY.save }));
  await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
  expect(mocks.save.mock.calls[0]![2].title).toBe(COPY.copyTitle(document.name));
});

it('refuses to attach after the project head changes during capture', async () => {
  let finish!: (value: { tileDocumentId: string; estimatedBytes: number }) => void;
  mocks.capture.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  render(<AskProjectSave actions={actions} active />);
  fireEvent.click(screen.getByRole('button', { name: COPY.save }));
  await waitFor(() => expect(mocks.capture).toHaveBeenCalledOnce());
  act(() => useLibraryStore.setState({ projects: [{ ...project, documents: [{ ...project.documents[0]!, title: 'Changed' }] }] }));
  await act(async () => finish({ tileDocumentId: 'stale', estimatedBytes: 32 }));
  expect(mocks.save).not.toHaveBeenCalled();
  await screen.findByText(COPY.changed);
});

it('refuses a full version shelf without deleting earlier versions', async () => {
  mocks.save.mockResolvedValue({ status: 'refused', reason: 'version-slots-full' });
  render(<AskProjectSave actions={actions} active />);
  fireEvent.click(screen.getByRole('button', { name: COPY.save }));
  await screen.findByText(COPY.full);
});

it('does not silently flatten a photo to fit storage', async () => {
  mocks.assess.mockResolvedValue({ decision: 'offer-flattened' });
  render(<AskProjectSave actions={actions} active />);
  fireEvent.click(screen.getByRole('button', { name: COPY.save }));
  await screen.findByText(COPY.editableRequired);
  expect(mocks.capture).not.toHaveBeenCalled();
  expect(mocks.save).not.toHaveBeenCalled();
});
