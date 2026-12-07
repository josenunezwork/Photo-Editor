// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useLibraryStore } from '@/state/libraryStore';
import { useEditorStore } from '@/state/editorStore';
import { ProjectDeletionNotice, ProjectLifecycleList, ProjectLifecycleNavigation } from './ProjectLifecycleArea';
import { PROJECT_LIFECYCLE_COPY as COPY } from './projectLifecycleCopy';
afterEach(cleanup);
const project = { id: 'deleted', name: 'Campaign', documents: [], createdAt: 1, updatedAt: 1, deletedAt: 1 };
it('names the active project view separately from the Hub section switch', () => {
  const onChange = vi.fn();
  render(<><button>Projects</button><ProjectLifecycleNavigation view="archived" onChange={onChange} /></>);
  expect(screen.getAllByRole('button', { name: 'Projects' })).toHaveLength(1);
  const active = screen.getByRole('button', { name: COPY.active });
  fireEvent.click(active);
  expect(onChange).toHaveBeenCalledWith('active');
  expect(screen.getByRole('button', { name: COPY.archived }).getAttribute('aria-current')).toBe('page');
});
it('keeps permanent removal behind its irreversible confirmation', async () => {
  const remove = vi.fn(async () => {});
  useLibraryStore.setState({ projects: [project], permanentlyDeleteProject: remove });
  render(<ProjectLifecycleList view="deleted" />);
  fireEvent.click(screen.getByRole('button', { name: COPY.permanent }));
  expect(remove).not.toHaveBeenCalled();
  expect(screen.getByText(COPY.permanentBody(project.name))).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: COPY.permanentConfirm }));
  await waitFor(() => expect(remove).toHaveBeenCalledWith(project.id, project.deletedAt));
});
it('offers immediate Undo and Cmd+Z without taking text-field Undo', async () => {
  const restore = vi.fn(async () => {});
  useEditorStore.setState({ hubOpen: true });
  useLibraryStore.setState({ projects: [project], lastDeletedProjectId: project.id, restoreDeletedProject: restore });
  render(<><ProjectDeletionNotice /><input aria-label="Notes" /></>);
  expect(screen.getByText(COPY.deletedNotice + ' ·')).toBeTruthy();
  fireEvent.keyDown(screen.getByLabelText('Notes'), { key: 'z', metaKey: true });
  expect(restore).not.toHaveBeenCalled();
  fireEvent.keyDown(document.body, { key: 'z', metaKey: true });
  await waitFor(() => expect(restore).toHaveBeenCalledWith(project.id));
});
it('unarchives a project from the Archived view', async () => {
  const archive = vi.fn(async () => {});
  useLibraryStore.setState({ projects: [{ ...project, deletedAt: undefined, archivedAt: 1 }], archiveProject: archive });
  render(<ProjectLifecycleList view="archived" />);
  fireEvent.click(screen.getByRole('button', { name: COPY.unarchive }));
  await waitFor(() => expect(archive).toHaveBeenCalledWith(project.id, false));
});
it('shows the shared empty state, without its box or the long retention paragraph, when a view has no projects', () => {
  useLibraryStore.setState({ projects: [] });
  const { container } = render(<ProjectLifecycleList view="archived" />);
  expect(screen.getByRole('heading', { name: COPY.emptyArchived })).toBeTruthy();
  expect(screen.getByText(COPY.emptyArchivedDescription)).toBeTruthy();
  expect(screen.queryByText(COPY.archivedDescription)).toBeNull();
  expect(container.querySelector('[data-lifecycle-empty="archived"] .border')).toBeNull();
});
