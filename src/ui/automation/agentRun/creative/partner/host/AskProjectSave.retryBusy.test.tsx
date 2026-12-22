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

const mocks = vi.hoisted(() => ({ assess: vi.fn(), save: vi.fn() }));
vi.mock('@/lib/library/projectDocuments', () => ({ assessProjectSnapshotCapacity: mocks.assess }));
vi.mock('@/ui/projects/saveProjectEdit', () => ({ saveProjectEdit: mocks.save }));
const document = createBlankDocument(400, 300, 'Photo');
const nextDoc = createBlankDocument(400, 300, 'Photo 2');
const project: LibraryProject = {
  id: 'project', name: 'Shop', createdAt: 1, updatedAt: 1,
  documents: [
    { id: 'photo', title: 'Photo', width: 400, height: 300, layerCount: 1, thumbnail: null, addedAt: 1, revisionAtAdd: 0, source: { kind: 'snapshot', tileDocumentId: 'tile-1', fidelity: 'editable' } },
    { id: 'photo-2', title: 'Photo 2', width: 400, height: 300, layerCount: 1, thumbnail: null, addedAt: -2, revisionAtAdd: 0, source: { kind: 'snapshot', tileDocumentId: 'tile-2', fidelity: 'editable' } },
    { id: 'photo-3', title: 'Photo 3', width: 400, height: 300, layerCount: 1, thumbnail: null, addedAt: -3, revisionAtAdd: 0, source: { kind: 'snapshot', tileDocumentId: 'tile-3', fidelity: 'editable' } },
  ],
};
const open = vi.fn();
const actions = { openLibrarySnapshotInTab: open, switchDocumentTab: vi.fn() } as unknown as CanvasActions;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.assess.mockResolvedValue({ decision: 'save-requested' });
  mocks.save.mockResolvedValue(project.documents[0]);
  open.mockResolvedValue({ opened: false });
  useEditorStore.setState({ document, dirty: true, hubOpen: false });
  useLibraryStore.setState({ projects: [project] });
  rememberProjectDocumentLink(document.id, { projectId: project.id, refId: 'photo' });
  vi.spyOn(useLibraryStore.getState(), 'touchProjectOpened').mockResolvedValue();
});
afterEach(() => { cleanup(); clearProjectDocumentLinks(); useLibraryStore.setState({ projects: [] }); useEditorStore.setState({ document: null, dirty: false, hubOpen: false }); });

it('leaves Save and Save & Next enabled on the next photo after Open Next Photo succeeds', async () => {
  render(<AskProjectSave actions={actions} active />);
  fireEvent.click(screen.getByRole('button', { name: COPY.saveAndNext }));
  await screen.findByText(COPY.nextNotOpened('Photo 2'));

  open.mockImplementation(async () => { useEditorStore.setState({ document: nextDoc, dirty: false }); return { opened: true as const, fidelity: 'editable' as const }; });
  fireEvent.click(screen.getByRole('button', { name: COPY.openNext }));
  await waitFor(() => expect(open).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(useEditorStore.getState().document).toBe(nextDoc));

  act(() => useEditorStore.setState({ dirty: true })); // Keep an edit on the next photo.
  const saveButton = await screen.findByRole('button', { name: COPY.saveToProject(project.name) });
  expect(saveButton.getAttribute('aria-disabled')).toBeNull();
  expect(screen.getByRole('button', { name: COPY.saveAndNext }).getAttribute('aria-disabled')).toBeNull();
  expect(mocks.save).toHaveBeenCalledOnce();
});
