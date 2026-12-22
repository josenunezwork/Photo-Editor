// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import type { LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { clearProjectDocumentLinks, rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { PROJECT_LINKED_COPY } from '@/ui/projects/projectLinkedCopy';
import { AskProjectSave } from './AskProjectSave';
import { ASK_PROJECT_SAVE_COPY as COPY } from './askProjectSaveCopy';

const mocks = vi.hoisted(() => ({ assess: vi.fn(), save: vi.fn() }));
vi.mock('@/lib/library/projectDocuments', () => ({ assessProjectSnapshotCapacity: mocks.assess }));
vi.mock('@/ui/projects/saveProjectEdit', () => ({ saveProjectEdit: mocks.save }));
const document = createBlankDocument(4000, 3000, 'Photo');
const project: LibraryProject = {
  id: 'project', name: 'Shop', createdAt: 1, updatedAt: 1,
  documents: [
    { id: 'photo', title: 'Photo', width: 4000, height: 3000, layerCount: 1, thumbnail: null, addedAt: 1, revisionAtAdd: 0, source: { kind: 'snapshot', tileDocumentId: 'tile-1', fidelity: 'editable' } },
    { id: 'photo-2', title: 'Photo 2', width: 4000, height: 3000, layerCount: 1, thumbnail: null, addedAt: -2, revisionAtAdd: 0, source: { kind: 'snapshot', tileDocumentId: 'tile-2', fidelity: 'editable' } },
  ],
};
const open = vi.fn();
const actions = { openLibrarySnapshotInTab: open, switchDocumentTab: vi.fn() } as unknown as CanvasActions;
const activeElement = () => window.document.activeElement;
/** A successful save clears the editor's dirty flag, which unmounts the save buttons. */
const savesClean = async () => { useEditorStore.setState({ dirty: false }); return project.documents[0]; };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.assess.mockResolvedValue({ decision: 'save-requested' });
  mocks.save.mockImplementation(savesClean);
  open.mockResolvedValue({ opened: false });
  useEditorStore.setState({ document, dirty: true, hubOpen: false });
  useLibraryStore.setState({ projects: [project] });
  rememberProjectDocumentLink(document.id, { projectId: project.id, refId: 'photo' });
  vi.spyOn(useLibraryStore.getState(), 'touchProjectOpened').mockResolvedValue();
});
afterEach(() => { cleanup(); clearProjectDocumentLinks(); useLibraryStore.setState({ projects: [] }); useEditorStore.setState({ document: null, dirty: false, hubOpen: false }); });

it('keeps focus on the pressed Save button while it saves, then moves it to the Saved line', async () => {
  let finish!: () => void;
  mocks.save.mockImplementation(() => new Promise(resolve => { finish = () => { void savesClean().then(resolve); }; }));
  render(<AskProjectSave actions={actions} active />);
  const button = screen.getByRole('button', { name: COPY.saveToProject(project.name) });
  button.focus();
  fireEvent.click(button);
  await screen.findByRole('button', { name: COPY.saving });
  expect(activeElement()).toBe(button);
  expect(button.getAttribute('aria-disabled')).toBe('true');
  expect((button as HTMLButtonElement).disabled).toBe(false);
  await act(async () => finish());
  const status = await screen.findByText(PROJECT_LINKED_COPY.saved);
  expect(screen.queryByRole('button', { name: COPY.saveToProject(project.name) })).toBeNull();
  expect(activeElement()).toBe(status);
});

it('a second press while saving does not save twice', async () => {
  let finish!: () => void;
  mocks.save.mockImplementation(() => new Promise(resolve => { finish = () => { void savesClean().then(resolve); }; }));
  render(<AskProjectSave actions={actions} active />);
  const button = screen.getByRole('button', { name: COPY.saveToProject(project.name) });
  fireEvent.click(button);
  await screen.findByRole('button', { name: COPY.saving });
  fireEvent.click(screen.getByRole('button', { name: COPY.saving }));
  await act(async () => finish());
  await screen.findByText(PROJECT_LINKED_COPY.saved);
  expect(mocks.save).toHaveBeenCalledOnce();
});

it('a failed save keeps focus on the button, which stays', async () => {
  mocks.save.mockRejectedValue(new Error('nope'));
  render(<AskProjectSave actions={actions} active />);
  const button = screen.getByRole('button', { name: COPY.saveToProject(project.name) });
  button.focus();
  fireEvent.click(button);
  await screen.findByText(PROJECT_LINKED_COPY.failed);
  expect(screen.getByRole('button', { name: COPY.saveToProject(project.name) })).toBe(button);
  expect(activeElement()).toBe(button);
});

it('keeps focus where the user put it when they moved away during the save', async () => {
  let finish!: () => void;
  mocks.save.mockImplementation(() => new Promise(resolve => { finish = () => { void savesClean().then(resolve); }; }));
  const elsewhere = window.document.createElement('input');
  window.document.body.appendChild(elsewhere);
  render(<AskProjectSave actions={actions} active />);
  fireEvent.click(screen.getByRole('button', { name: COPY.saveToProject(project.name) }));
  await screen.findByRole('button', { name: COPY.saving });
  elsewhere.focus();
  await act(async () => finish());
  await screen.findByText(PROJECT_LINKED_COPY.saved);
  expect(activeElement()).toBe(elsewhere);
  elsewhere.remove();
});

it('moves focus to the line when Save & Next saved but the next photo did not open', async () => {
  render(<AskProjectSave actions={actions} active />);
  const button = screen.getByRole('button', { name: COPY.saveAndNext });
  button.focus();
  fireEvent.click(button);
  const status = await screen.findByText(COPY.nextNotOpened('Photo 2'));
  expect(activeElement()).toBe(status);
});

it('re-renders the line when an Open Next Photo retry fails, and keeps focus on the retry button', async () => {
  render(<AskProjectSave actions={actions} active />);
  fireEvent.click(screen.getByRole('button', { name: COPY.saveAndNext }));
  const first = await screen.findByText(COPY.nextNotOpened('Photo 2'));
  const retry = screen.getByRole('button', { name: COPY.openNext });
  retry.focus();
  fireEvent.click(retry);
  await waitFor(() => expect(open).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.getByText(COPY.nextNotOpened('Photo 2'))).not.toBe(first));
  expect(screen.getByText(COPY.nextNotOpened('Photo 2')).getAttribute('role')).toBe('status');
  expect(activeElement()).toBe(retry);
});
