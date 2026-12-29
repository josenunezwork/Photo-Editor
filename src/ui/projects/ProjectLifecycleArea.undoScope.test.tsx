// @vitest-environment jsdom
import { act, cleanup, fireEvent, render as renderBare, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { useLibraryStore } from '@/state/libraryStore';
import { useEditorStore } from '@/state/editorStore';
import { clearProjectChanges, newestLibraryChange, recordNewest } from '@/state/projectUndoStack';
import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import { beginFolderReading, beginPhotosArriving } from '@/lib/library/photosArriving';
import { ProjectDeletionNotice } from './ProjectLifecycleArea';

// The lifecycle Undo bar's Cmd+Z only acts on the project list. Any surface that owns Undo
// (photo grid, families grid, canvas, an open dialog, a text field) keeps its own Cmd+Z, and
// moving to another surface withdraws the offer.
afterEach(cleanup);
const render = (ui: ReactElement) => renderBare(ui, { wrapper: CanvasActionsProvider });
const undone = vi.fn(async (_step: ProjectChange) => ({ status: 'done' as const, restored: 1, changedSince: 0, missing: 0 }));
const archived = { id: 'a', name: 'Spring line', documents: [], createdAt: 1, updatedAt: 1, archivedAt: 2 };
const deleted = { id: 'd', name: 'Campaign', documents: [], createdAt: 1, updatedAt: 1, deletedAt: 2 };
const open = { id: 'b', name: 'Open project', documents: [], createdAt: 1, updatedAt: 1 };
beforeEach(() => {
  undone.mockClear(); clearProjectChanges();
  useEditorStore.setState({ hubOpen: true });
  useLibraryStore.setState({ projects: [archived, deleted, open], hubProjectId: null, hubSection: 'projects', undoProjectChange: undone });
});
const cmdZ = (target: Element | Document = document.body) => fireEvent.keyDown(target, { key: 'z', metaKey: true });
const kinds: readonly { kind: string; step: ProjectChange }[] = [
  { kind: 'archive', step: { projectId: 'a', createdAt: 1, field: 'archivedAt', changes: [{ id: 'a', before: null, after: 2 }] } },
  { kind: 'delete', step: { projectId: 'd', createdAt: 1, field: 'deletedAt', changes: [{ id: 'd', before: null, after: 2 }] } },
];

for (const { kind, step } of kinds) {
  it(`${kind}: Cmd+Z on a control that handles its own Undo runs that Undo, not the lifecycle Undo`, () => {
    recordNewest(step);
    const gridUndo = vi.fn();
    render(<><ProjectDeletionNotice /><button aria-label="photo" onKeyDown={e => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); gridUndo(); }
    }} /></>);
    cmdZ(screen.getByLabelText('photo'));
    expect(undone).not.toHaveBeenCalled();
    expect(gridUndo).toHaveBeenCalledTimes(1);
  });

  it(`${kind}: Cmd+Z does nothing to the project while a project is open`, () => {
    useLibraryStore.setState({ hubProjectId: 'b' });
    recordNewest(step);
    render(<ProjectDeletionNotice />);
    cmdZ();
    expect(undone).not.toHaveBeenCalled();
  });

  it(`${kind}: Cmd+Z inside a grid, canvas, menu, select or open dialog is left alone`, () => {
    recordNewest(step);
    render(<><ProjectDeletionNotice />
      <div role="grid"><button aria-label="cell" /></div>
      <div data-project-families-grid><button aria-label="family" /></div>
      <div data-project-doc-grid><button aria-label="doc" /></div>
      <canvas aria-label="canvas" tabIndex={0} />
      <div role="menu"><button aria-label="menu item" /></div>
      <select aria-label="pick"><option>x</option></select>
      <div contentEditable aria-label="editable" suppressContentEditableWarning /></>);
    for (const label of ['cell', 'family', 'doc', 'canvas', 'menu item', 'pick', 'editable']) cmdZ(screen.getByLabelText(label));
    expect(undone).not.toHaveBeenCalled();
    // A modal open elsewhere owns the keyboard even when focus fell to the body.
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog'); dialog.setAttribute('aria-modal', 'true');
    document.body.appendChild(dialog);
    cmdZ();
    dialog.remove();
    expect(undone).not.toHaveBeenCalled();
  });

  it(`${kind}: Cmd+Z on the project list still undoes`, async () => {
    recordNewest(step);
    render(<ProjectDeletionNotice />);
    cmdZ();
    await waitFor(() => expect(undone).toHaveBeenCalledWith(step));
  });

  it(`${kind}: opening a project, changing section or leaving the hub withdraws the offer`, () => {
    for (const leave of [
      () => useLibraryStore.getState().selectHubProject('b'),
      () => useLibraryStore.getState().setHubSection('recents'),
      () => useEditorStore.setState({ hubOpen: false }),
    ]) {
      useEditorStore.setState({ hubOpen: true });
      useLibraryStore.setState({ hubProjectId: null, hubSection: 'projects' });
      recordNewest(step);
      const view = render(<ProjectDeletionNotice />);
      expect(screen.getByRole('status')).toBeTruthy();
      act(() => leave());
      expect(newestLibraryChange()).toBeNull();
      expect(screen.queryByRole('status')).toBeNull();
      view.unmount();
    }
    // Back on the list later, Cmd+Z has nothing to undo.
    useEditorStore.setState({ hubOpen: true });
    useLibraryStore.setState({ hubProjectId: null, hubSection: 'projects' });
    render(<ProjectDeletionNotice />);
    cmdZ();
    expect(undone).not.toHaveBeenCalled();
  });
}

it.each([
  ['photos arrive in any project', () => { const arriving = beginPhotosArriving('b'); return () => arriving.finish(); }],
  ['a dropped folder is still read', beginFolderReading],
])('Cmd+Z while %s takes nothing back, and does again once that is over', async (_name, begin) => {
  recordNewest({ ...kinds[0]!.step });
  const end = begin();
  render(<ProjectDeletionNotice />);
  cmdZ();
  await act(async () => { await new Promise(resolve => setTimeout(resolve)); });
  expect(undone).not.toHaveBeenCalled();
  expect(newestLibraryChange()).not.toBeNull();
  await end();
  cmdZ();
  await waitFor(() => expect(undone).toHaveBeenCalledTimes(1));
});
