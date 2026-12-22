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
const nextDoc = createBlankDocument(4000, 3000, 'Photo 2');
const project: LibraryProject = {
  id: 'project', name: 'Shop', createdAt: 1, updatedAt: 1,
  documents: [
    { id: 'photo', title: 'Photo', width: 4000, height: 3000, layerCount: 1, thumbnail: null, addedAt: 1, revisionAtAdd: 0, source: { kind: 'snapshot', tileDocumentId: 'tile-1', fidelity: 'editable' } },
    { id: 'photo-2', title: 'Photo 2', width: 4000, height: 3000, layerCount: 1, thumbnail: null, addedAt: -2, revisionAtAdd: 0, source: { kind: 'snapshot', tileDocumentId: 'tile-2', fidelity: 'editable' } },
  ],
};
const failedLine = COPY.nextNotOpened('Photo 2');
const open = vi.fn();
const actions = { openLibrarySnapshotInTab: open, switchDocumentTab: vi.fn() } as unknown as CanvasActions;
const opensNext = async () => { useEditorStore.setState({ document: nextDoc, dirty: false }); return { opened: true as const, fidelity: 'editable' as const }; };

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

const pressSaveNext = async () => {
  const view = render(<AskProjectSave actions={actions} active />);
  fireEvent.click(screen.getByRole('button', { name: COPY.saveAndNext }));
  return view;
};

it('says the next photo did not open and offers Open Next Photo, which retries without saving again', async () => {
  const { container } = await pressSaveNext();
  await screen.findByText(failedLine);
  expect(container.querySelector('[data-ask-save-next-failed]')).toBeTruthy();
  expect(mocks.save).toHaveBeenCalledOnce();
  expect(open).toHaveBeenCalledOnce();

  open.mockImplementation(opensNext);
  fireEvent.click(screen.getByRole('button', { name: COPY.openNext }));
  await waitFor(() => expect(screen.queryByText(failedLine)).toBeNull());
  expect(open).toHaveBeenCalledTimes(2);
  expect(mocks.save).toHaveBeenCalledOnce();
});

it('keeps the line when the retry also fails', async () => {
  await pressSaveNext();
  await screen.findByText(failedLine);
  fireEvent.click(screen.getByRole('button', { name: COPY.openNext }));
  await waitFor(() => expect(open).toHaveBeenCalledTimes(2));
  expect(screen.getByText(failedLine)).toBeTruthy();
  expect(screen.getByRole('button', { name: COPY.openNext }).getAttribute('aria-disabled')).toBeNull();
  expect(mocks.save).toHaveBeenCalledOnce();
});

it('shows the same line when opening throws', async () => {
  open.mockRejectedValue(new Error('boom'));
  await pressSaveNext();
  await screen.findByText(failedLine);
  expect(screen.getByRole('button', { name: COPY.openNext })).toBeTruthy();
});

it('shows only the failure copy when the save rejects', async () => {
  mocks.save.mockRejectedValue(new Error('nope'));
  const { container } = await pressSaveNext();
  await screen.findByText(PROJECT_LINKED_COPY.failed);
  expect(container.querySelector('[data-ask-save-next-failed]')).toBeNull();
  expect(screen.queryByRole('button', { name: COPY.openNext })).toBeNull();
  expect(open).not.toHaveBeenCalled();
});

it('makes no next attempt and shows no failure line when the hub opened mid-save', async () => {
  let finish!: () => void;
  mocks.save.mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
  const { container } = await pressSaveNext();
  await waitFor(() => expect(mocks.save).toHaveBeenCalled());
  act(() => useEditorStore.setState({ hubOpen: true }));
  await act(async () => finish());
  // The save finishes, and its line stays with the photo: nothing of it shows on the project page.
  await waitFor(() => expect(container.querySelector('[data-ask-project-save]')).toBeNull());
  expect(screen.queryByText(PROJECT_LINKED_COPY.saved)).toBeNull();
  expect(open).not.toHaveBeenCalled();
  expect(container.querySelector('[data-ask-save-next-failed]')).toBeNull();
});

it('labels the pressed Save & Next button Saving… while the primary keeps its idle label', async () => {
  let finish!: () => void;
  mocks.save.mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
  await pressSaveNext();
  await screen.findByRole('button', { name: COPY.savingNext });
  expect(screen.getByRole('button', { name: COPY.saveToProject(project.name) })).toBeTruthy();
  expect(screen.queryByText(COPY.saving)).toBeNull();
  await act(async () => finish());
  await screen.findByText(failedLine);
});

it('disables Open Next Photo while its own attempt runs, so one click opens once', async () => {
  await pressSaveNext();
  await screen.findByText(failedLine);
  let finish!: () => void;
  open.mockImplementation(() => new Promise(resolve => { finish = () => resolve({ opened: false }); }));
  const retry = screen.getByRole('button', { name: COPY.openNext }) as HTMLButtonElement;
  fireEvent.click(retry);
  await waitFor(() => expect(retry.getAttribute('aria-disabled')).toBe('true'));
  fireEvent.click(retry);
  expect(open).toHaveBeenCalledTimes(2);
  await act(async () => finish());
  await waitFor(() => expect(retry.getAttribute('aria-disabled')).toBeNull());
});
