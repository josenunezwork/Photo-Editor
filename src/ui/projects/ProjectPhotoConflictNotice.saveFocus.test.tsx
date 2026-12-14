// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { makeSingleLayerDocument } from '@/test/factories';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { EditorConflictRecovery } from './ProjectPhotoConflictNotice';
import { PROJECT_LINKED_COPY as COPY } from './projectLinkedCopy';

const mocks = vi.hoisted(() => ({
  stale: { value: true },
  saveProjectEdit: vi.fn<() => Promise<void>>(),
  assessProjectSnapshotCapacity: vi.fn(),
}));
vi.mock('./saveProjectEdit', async importOriginal => ({
  ...await importOriginal<typeof import('./saveProjectEdit')>(), saveProjectEdit: mocks.saveProjectEdit,
}));
vi.mock('@/lib/library/projectDocuments', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/library/projectDocuments')>(),
  assessProjectSnapshotCapacity: mocks.assessProjectSnapshotCapacity,
}));
vi.mock('./projectSnapshotModel', async importOriginal => ({
  ...await importOriginal<typeof import('./projectSnapshotModel')>(),
  editableSnapshotDecision: () => ({ kind: 'capture-editable' }),
}));
vi.mock('./projectDocumentLinkage', async importOriginal => ({
  ...await importOriginal<typeof import('./projectDocumentLinkage')>(),
  projectPhotoIsStale: () => mocks.stale.value,
}));

const photo: LibraryDocumentRef = {
  id: 'photo', title: 'Photo', width: 2, height: 2, layerCount: 1, addedAt: 1, thumbnail: null,
  source: { kind: 'snapshot', fidelity: 'editable', tileDocumentId: 'head' },
};
const project: LibraryProject = { id: 'project', name: 'Photos', createdAt: 1, updatedAt: 2, documents: [photo] };

let editorState: ReturnType<typeof useEditorStore.getState>;
let tabsState: ReturnType<typeof useDocumentTabsStore.getState>;
let workspace: HTMLDivElement;
beforeEach(() => {
  editorState = useEditorStore.getState(); tabsState = useDocumentTabsStore.getState();
  mocks.stale.value = true;
  mocks.assessProjectSnapshotCapacity.mockResolvedValue({ decision: 'save-requested' });
  workspace = document.createElement('div'); workspace.id = 'canvas-workspace'; workspace.tabIndex = -1;
  document.body.append(workspace);
});
afterEach(() => {
  cleanup(); workspace.remove();
  useEditorStore.setState(editorState, true); useDocumentTabsStore.setState(tabsState, true);
  vi.clearAllMocks();
});

function renderRecovery() {
  const doc = makeSingleLayerDocument();
  useEditorStore.setState({ document: doc, hubOpen: false });
  useDocumentTabsStore.setState({ activeTabId: 'tab' });
  const actions = { showToast: vi.fn() } as unknown as CanvasActions;
  const view = () => <EditorConflictRecovery actions={actions} document={doc} photo={photo} project={project} tabId="tab" />;
  const { rerender } = render(view());
  return { actions, rerender: () => rerender(view()), save: () => screen.getByRole('button', { name: COPY.saveAsNewVersion }) };
}

const nextFrame = () => act(() => new Promise<void>(resolve => { requestAnimationFrame(() => resolve()); }));

it('moves focus to the canvas when Save as New Version succeeds and the notice goes away', async () => {
  let finish!: () => void;
  mocks.saveProjectEdit.mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
  const { actions, rerender, save } = renderRecovery();
  const button = save();
  button.focus();
  await act(async () => { fireEvent.click(button); });
  await waitFor(() => expect(mocks.saveProjectEdit).toHaveBeenCalledTimes(1));
  // A second press while the first save holds the lease does nothing.
  await act(async () => { fireEvent.click(button); });
  expect(mocks.saveProjectEdit).toHaveBeenCalledTimes(1);
  // The saved photo is no longer stale, so the notice (and its focused Save button) unmounts.
  mocks.stale.value = false;
  await act(async () => { finish(); });
  rerender();
  expect(screen.queryByRole('button', { name: COPY.saveAsNewVersion })).toBeNull();
  expect(actions.showToast).toHaveBeenCalledWith(COPY.saved, 'success');
  await nextFrame();
  expect(document.activeElement?.id).toBe('canvas-workspace');
});

it('leaves focus that someone else claimed after the save', async () => {
  mocks.saveProjectEdit.mockResolvedValue(undefined);
  const other = document.createElement('button'); document.body.append(other);
  const { rerender, save } = renderRecovery();
  const button = save();
  button.focus();
  mocks.stale.value = false;
  await act(async () => { fireEvent.click(button); });
  rerender();
  other.focus();
  await nextFrame();
  expect(document.activeElement).toBe(other);
  other.remove();
});

it('keeps focus on Save as New Version when the save fails', async () => {
  mocks.saveProjectEdit.mockRejectedValue(new Error('disk full'));
  const { save } = renderRecovery();
  const button = save();
  button.focus();
  await act(async () => { fireEvent.click(button); });
  await waitFor(() => expect(screen.getByRole('status')).toBeTruthy());
  await nextFrame();
  expect(document.activeElement).toBe(button);
});
