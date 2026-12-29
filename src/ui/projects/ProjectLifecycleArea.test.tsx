// @vitest-environment jsdom
import { act, cleanup, fireEvent, render as renderBare, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { useLibraryStore } from '@/state/libraryStore';
import { clearProjectChanges, newestLibraryChange, recordNewest } from '@/state/projectUndoStack';
import type { LibraryProject } from '@/lib/library/types';
import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import { useEditorStore } from '@/state/editorStore';
import { ProjectDeletionNotice, ProjectLifecycleList } from './ProjectLifecycleArea';
import { PROJECT_LIFECYCLE_COPY as COPY } from './projectLifecycleCopy';
import { DANGER_GHOST, SECONDARY } from './projectButtonStyles';
afterEach(cleanup);
const render = (ui: ReactElement) => renderBare(ui, { wrapper: CanvasActionsProvider });
const project = { id: 'deleted', name: 'Campaign', documents: [], createdAt: 1, updatedAt: 1, deletedAt: 1 };
it('keeps permanent removal behind its irreversible confirmation', async () => {
  const remove = vi.fn(async () => {});
  useLibraryStore.setState({ projects: [project], permanentlyDeleteProject: remove });
  render(<ProjectLifecycleList view="deleted" />);
  // Delete Permanently… reads as the dangerous one beside a plain Restore.
  expect(screen.getByRole('button', { name: COPY.permanent }).className).toBe(DANGER_GHOST);
  expect(screen.getByRole('button', { name: COPY.restore }).className).toBe(SECONDARY);
  fireEvent.click(screen.getByRole('button', { name: COPY.permanent }));
  expect(remove).not.toHaveBeenCalled();
  expect(COPY.permanentBody(project.name)).toBe('Permanently delete “Campaign”? Everything saved in it is deleted, including photos, edits, saved versions, notes and saved looks. This cannot be undone. Photo files and exports on your computer, other projects and Cloud backups stay where they are.');
  expect(screen.getByText(COPY.permanentBody(project.name))).toBeTruthy();
  expect(screen.getByRole('list', { name: COPY.permanentTitle }).textContent).toContain('This cannot be undone');
  fireEvent.click(screen.getByRole('button', { name: COPY.permanentConfirm }));
  await waitFor(() => expect(remove).toHaveBeenCalledWith(project.id, project.deletedAt));
});
const DONE = { status: 'done' as const, restored: 1, changedSince: 0, missing: 0 };
const offer = ({ id, createdAt }: LibraryProject, field: 'archivedAt' | 'deletedAt') => { recordNewest({ projectId: id, createdAt, field, changes: [{ id, before: null, after: 2 }] }); };
beforeEach(() => clearProjectChanges());
it('offers immediate Undo and Cmd+Z without taking text-field Undo', async () => {
  const restore = vi.fn(async (_step: ProjectChange) => DONE);
  useEditorStore.setState({ hubOpen: true });
  useLibraryStore.setState({ projects: [project], undoProjectChange: restore });
  offer(project, 'deletedAt');
  render(<><ProjectDeletionNotice /><input aria-label="Notes" /></>);
  expect(screen.getByRole('status').textContent).toBe(COPY.deletedNotice(project.name));
  expect(screen.getByRole('status').textContent).not.toContain('·');
  fireEvent.keyDown(screen.getByLabelText('Notes'), { key: 'z', metaKey: true });
  expect(restore).not.toHaveBeenCalled();
  fireEvent.keyDown(document.body, { key: 'z', metaKey: true });
  await waitFor(() => expect(restore.mock.calls.map(([step]) => step.projectId)).toEqual([project.id]));
});
it('unarchives a project from the Archived view', async () => {
  const archive = vi.fn(async () => {});
  useLibraryStore.setState({ projects: [{ ...project, deletedAt: undefined, archivedAt: 1 }], archiveProject: archive });
  render(<ProjectLifecycleList view="archived" />);
  fireEvent.click(screen.getByRole('button', { name: COPY.unarchive }));
  await waitFor(() => expect(archive).toHaveBeenCalledWith(project.id, false));
});
it('names the archived project, Undo unarchives it, and Cmd+Z follows the same rules', async () => {
  const undo = vi.fn(async (_step: ProjectChange) => DONE);
  useEditorStore.setState({ hubOpen: true });
  const archived = { ...project, id: 'archived', name: 'Spring line', deletedAt: undefined, archivedAt: 2 };
  useLibraryStore.setState({ projects: [archived], undoProjectChange: undo });
  offer(archived, 'archivedAt');
  render(<><ProjectDeletionNotice /><input aria-label="Notes" /></>);
  expect(screen.getByRole('status').textContent).toBe(COPY.archivedNotice('Spring line'));
  expect(document.querySelector('[data-project-lifecycle-notice="archived"]')).not.toBeNull();
  fireEvent.click(screen.getByRole('button', { name: COPY.undo }));
  await waitFor(() => expect(newestLibraryChange()).toBeNull());
  expect(undo.mock.calls.map(([step]) => step.projectId)).toEqual(['archived']);
  act(() => offer(archived, 'archivedAt'));
  fireEvent.keyDown(screen.getByLabelText('Notes'), { key: 'z', metaKey: true });
  expect(undo).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(document.body, { key: 'z', metaKey: true });
  await waitFor(() => expect(undo).toHaveBeenCalledTimes(2));
});
it('shows nothing once the archived project is back, deleted, or gone, and only the most recent action', () => {
  useEditorStore.setState({ hubOpen: true });
  const base = { ...project, id: 'a', name: 'Spring line', deletedAt: undefined };
  for (const projects of [[base], [{ ...base, archivedAt: 2, deletedAt: 3 }], []]) {
    useLibraryStore.setState({ projects });
    offer(base, 'archivedAt');
    const view = render(<ProjectDeletionNotice />);
    expect(screen.queryByRole('status')).toBeNull();
    view.unmount();
  }
  useLibraryStore.setState({ projects: [{ ...base, id: 'd', name: 'Gone', deletedAt: 4 }, { ...base, archivedAt: 2 }] });
  offer(base, 'archivedAt');
  offer({ ...base, id: 'd' }, 'deletedAt');
  render(<ProjectDeletionNotice />);
  expect(screen.getAllByRole('status')).toHaveLength(1);
  expect(screen.getByRole('status').textContent).toBe(COPY.deletedNotice('Gone'));
});
it('Dismiss closes the Undo bar without touching the project, and moves focus on', async () => {
  const archive = vi.fn(async () => {});
  useEditorStore.setState({ hubOpen: true });
  const archived = { ...project, id: 'a', name: 'Spring line', deletedAt: undefined, archivedAt: 2 };
  useLibraryStore.setState({ projects: [archived], hubProjectId: null, archiveProject: archive });
  offer(archived, 'archivedAt');
  render(<><ProjectDeletionNotice floating /><button data-project-card="next" tabIndex={0}>Next</button></>);
  const dismiss = screen.getByRole('button', { name: COPY.dismissUndo });
  dismiss.focus();
  fireEvent.click(dismiss);
  expect(document.querySelector('[data-project-lifecycle-notice]')).toBeNull();
  expect(useLibraryStore.getState().projects).toEqual([archived]);
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Next' })));
  fireEvent.keyDown(document.body, { key: 'z', metaKey: true });
  expect(archive).not.toHaveBeenCalled();
});

it('says which project each row’s Restore and Delete Permanently act on', () => {
  useLibraryStore.setState({ projects: [project, { ...project, id: 'other', name: 'Spring line' }] });
  render(<ProjectLifecycleList view="deleted" />);
  const described = (name: string) => screen.getAllByRole('button', { name })
    .map(button => document.getElementById(button.getAttribute('aria-describedby') ?? '')?.textContent).sort();
  expect(described(COPY.restore)).toEqual(['Campaign', 'Spring line']);
  expect(described(COPY.permanent)).toEqual(['Campaign', 'Spring line']);
});
