// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useLibraryStore } from '@/state/libraryStore';
import { useEditorStore } from '@/state/editorStore';
import { ProjectDeletionNotice } from './ProjectLifecycleArea';

// The lifecycle Undo bar's Cmd+Z only acts on the project list. Any surface that owns Undo
// (photo grid, families grid, canvas, an open dialog, a text field) keeps its own Cmd+Z, and
// moving to another surface withdraws the offer.
afterEach(cleanup);
const archive = vi.fn(async () => {});
const restore = vi.fn(async () => {});
const archived = { id: 'a', name: 'Spring line', documents: [], createdAt: 1, updatedAt: 1, archivedAt: 2 };
const deleted = { id: 'd', name: 'Campaign', documents: [], createdAt: 1, updatedAt: 1, deletedAt: 2 };
const open = { id: 'b', name: 'Open project', documents: [], createdAt: 1, updatedAt: 1 };
beforeEach(() => {
  archive.mockClear(); restore.mockClear();
  useEditorStore.setState({ hubOpen: true });
  useLibraryStore.setState({ projects: [archived, deleted, open], hubProjectId: null, hubSection: 'projects',
    lastDeletedProjectId: null, lastArchivedProjectId: null, archiveProject: archive, restoreDeletedProject: restore });
});
const cmdZ = (target: Element | Document = document.body) => fireEvent.keyDown(target, { key: 'z', metaKey: true });
const kinds = [
  { kind: 'archive', state: { lastArchivedProjectId: 'a' }, spy: archive },
  { kind: 'delete', state: { lastDeletedProjectId: 'd' }, spy: restore },
] as const;

for (const { kind, state, spy } of kinds) {
  it(`${kind}: Cmd+Z on a control that handles its own Undo runs that Undo, not the lifecycle Undo`, () => {
    useLibraryStore.setState(state);
    const gridUndo = vi.fn();
    render(<><ProjectDeletionNotice /><button aria-label="photo" onKeyDown={e => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); gridUndo(); }
    }} /></>);
    cmdZ(screen.getByLabelText('photo'));
    expect(spy).not.toHaveBeenCalled();
    expect(gridUndo).toHaveBeenCalledTimes(1);
  });

  it(`${kind}: Cmd+Z does nothing to the project while a project is open`, () => {
    useLibraryStore.setState({ ...state, hubProjectId: 'b' });
    render(<ProjectDeletionNotice />);
    cmdZ();
    expect(spy).not.toHaveBeenCalled();
  });

  it(`${kind}: Cmd+Z inside a grid, canvas, menu, select or open dialog is left alone`, () => {
    useLibraryStore.setState(state);
    render(<><ProjectDeletionNotice />
      <div role="grid"><button aria-label="cell" /></div>
      <div data-project-families-grid><button aria-label="family" /></div>
      <div data-project-doc-grid><button aria-label="doc" /></div>
      <canvas aria-label="canvas" tabIndex={0} />
      <div role="menu"><button aria-label="menu item" /></div>
      <select aria-label="pick"><option>x</option></select>
      <div contentEditable aria-label="editable" suppressContentEditableWarning /></>);
    for (const label of ['cell', 'family', 'doc', 'canvas', 'menu item', 'pick', 'editable']) cmdZ(screen.getByLabelText(label));
    expect(spy).not.toHaveBeenCalled();
    // A modal open elsewhere owns the keyboard even when focus fell to the body.
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog'); dialog.setAttribute('aria-modal', 'true');
    document.body.appendChild(dialog);
    cmdZ();
    dialog.remove();
    expect(spy).not.toHaveBeenCalled();
  });

  it(`${kind}: Cmd+Z on the project list still undoes`, async () => {
    useLibraryStore.setState(state);
    render(<ProjectDeletionNotice />);
    cmdZ();
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
  });

  it(`${kind}: opening a project, changing section or leaving the hub withdraws the offer`, () => {
    for (const leave of [
      () => useLibraryStore.getState().selectHubProject('b'),
      () => useLibraryStore.getState().setHubSection('recents'),
      () => useEditorStore.setState({ hubOpen: false }),
    ]) {
      useEditorStore.setState({ hubOpen: true });
      useLibraryStore.setState({ lastDeletedProjectId: null, lastArchivedProjectId: null, hubProjectId: null, hubSection: 'projects', ...state });
      const view = render(<ProjectDeletionNotice />);
      expect(screen.getByRole('status')).toBeTruthy();
      act(() => leave());
      expect(useLibraryStore.getState().lastArchivedProjectId).toBeNull();
      expect(useLibraryStore.getState().lastDeletedProjectId).toBeNull();
      expect(screen.queryByRole('status')).toBeNull();
      view.unmount();
    }
    // Back on the list later, Cmd+Z has nothing to undo.
    useEditorStore.setState({ hubOpen: true });
    useLibraryStore.setState({ hubProjectId: null, hubSection: 'projects' });
    render(<ProjectDeletionNotice />);
    cmdZ();
    expect(spy).not.toHaveBeenCalled();
  });

  it(`${kind}: leaving the hub withdraws the offer even while hidden on the matching lifecycle tab`, () => {
    const hiddenKind = kind === 'delete' ? 'deleted' : 'archived';
    useEditorStore.setState({ hubOpen: true });
    useLibraryStore.setState({ lastDeletedProjectId: null, lastArchivedProjectId: null, hubProjectId: null, hubSection: 'projects', ...state });
    const view = render(<ProjectDeletionNotice hiddenKind={hiddenKind} />);
    expect(screen.queryByRole('status')).toBeNull();
    act(() => useEditorStore.setState({ hubOpen: false }));
    expect(useLibraryStore.getState().lastArchivedProjectId).toBeNull();
    expect(useLibraryStore.getState().lastDeletedProjectId).toBeNull();
    // Returning to Active does not resurrect the bar or re-arm Cmd+Z.
    act(() => useEditorStore.setState({ hubOpen: true }));
    view.rerender(<ProjectDeletionNotice />);
    expect(screen.queryByRole('status')).toBeNull();
    cmdZ();
    expect(spy).not.toHaveBeenCalled();
  });
}
