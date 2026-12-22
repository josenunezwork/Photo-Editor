// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useLibraryStore } from '@/state/libraryStore';
import { useEditorStore } from '@/state/editorStore';
import { ProjectDeletionNotice, ProjectLifecycleList, ProjectLifecycleNavigation } from './ProjectLifecycleArea';
import { PROJECT_LIFECYCLE_COPY as COPY } from './projectLifecycleCopy';
import { DANGER_GHOST, SECONDARY } from './projectButtonStyles';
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
it('offers immediate Undo and Cmd+Z without taking text-field Undo', async () => {
  const restore = vi.fn(async () => {});
  useEditorStore.setState({ hubOpen: true });
  useLibraryStore.setState({ projects: [project], lastDeletedProjectId: project.id, restoreDeletedProject: restore });
  render(<><ProjectDeletionNotice /><input aria-label="Notes" /></>);
  expect(screen.getByRole('status').textContent).toBe(COPY.deletedNotice(project.name));
  expect(screen.getByRole('status').textContent).not.toContain('·');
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
it('names the archived project, Undo unarchives it, and Cmd+Z follows the same rules', async () => {
  const archive = vi.fn(async () => {});
  const restore = vi.fn(async () => {});
  useEditorStore.setState({ hubOpen: true });
  const archived = { ...project, id: 'archived', name: 'Spring line', deletedAt: undefined, archivedAt: 2 };
  useLibraryStore.setState({ projects: [archived], lastDeletedProjectId: null, lastArchivedProjectId: archived.id, archiveProject: archive, restoreDeletedProject: restore });
  render(<><ProjectDeletionNotice /><input aria-label="Notes" /></>);
  expect(screen.getByRole('status').textContent).toBe(COPY.archivedNotice('Spring line'));
  expect(document.querySelector('[data-project-lifecycle-notice="archived"]')).not.toBeNull();
  fireEvent.click(screen.getByRole('button', { name: COPY.undo }));
  await waitFor(() => expect(archive).toHaveBeenCalledWith('archived', false));
  fireEvent.keyDown(screen.getByLabelText('Notes'), { key: 'z', metaKey: true });
  expect(archive).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(document.body, { key: 'z', metaKey: true });
  await waitFor(() => expect(archive).toHaveBeenCalledTimes(2));
  expect(restore).not.toHaveBeenCalled();
});
it('shows nothing once the archived project is back, deleted, or gone, and only the most recent action', () => {
  useEditorStore.setState({ hubOpen: true });
  const base = { ...project, id: 'a', name: 'Spring line', deletedAt: undefined };
  for (const projects of [[base], [{ ...base, archivedAt: 2, deletedAt: 3 }], []]) {
    useLibraryStore.setState({ projects, lastDeletedProjectId: null, lastArchivedProjectId: 'a' });
    const view = render(<ProjectDeletionNotice />);
    expect(screen.queryByRole('status')).toBeNull();
    view.unmount();
  }
  // Deleted wins when the store still names both (it never should).
  useLibraryStore.setState({ projects: [{ ...base, id: 'd', name: 'Gone', deletedAt: 4 }, { ...base, archivedAt: 2 }],
    lastDeletedProjectId: 'd', lastArchivedProjectId: 'a' });
  render(<ProjectDeletionNotice />);
  expect(screen.getAllByRole('status')).toHaveLength(1);
  expect(screen.getByRole('status').textContent).toBe(COPY.deletedNotice('Gone'));
});
it('Dismiss closes the Undo bar without touching the project, and moves focus on', async () => {
  const archive = vi.fn(async () => {});
  useEditorStore.setState({ hubOpen: true });
  const archived = { ...project, id: 'a', name: 'Spring line', deletedAt: undefined, archivedAt: 2 };
  useLibraryStore.setState({ projects: [archived], hubProjectId: null, lastDeletedProjectId: null, lastArchivedProjectId: 'a', archiveProject: archive });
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

it('offers a search field only once the list is long, and narrows it by any words of the name', () => {
  const rows = (count: number) => Array.from({ length: count }, (_, index) => ({ ...project, id: `p${index.toString()}`, name: `Shoot ${index.toString()} Café`, deletedAt: index + 1 }));
  useLibraryStore.setState({ projects: rows(8) });
  const short = render(<ProjectLifecycleList view="deleted" />);
  expect(screen.queryByRole('textbox', { name: COPY.find('deleted') })).toBeNull();
  short.unmount();
  useLibraryStore.setState({ projects: rows(12) });
  render(<ProjectLifecycleList view="deleted" />);
  const field = screen.getByRole<HTMLInputElement>('textbox', { name: COPY.find('deleted') });
  fireEvent.change(field, { target: { value: 'cafe 11' } });
  expect([...document.querySelectorAll('[data-project-row]')].map(row => row.getAttribute('data-project-row'))).toEqual(['p11']);
  expect(document.querySelector('[data-lifecycle-find-count]')?.textContent).toBe('1 of 12 shown');

  fireEvent.change(field, { target: { value: 'zebra' } });
  expect(screen.getByText(COPY.findEmpty('deleted', 'zebra')).textContent).toBe('No recently deleted projects match “zebra”.');
  expect(document.querySelector('[data-lifecycle-empty]')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: COPY.findClear }));
  expect(document.querySelectorAll('[data-project-row]')).toHaveLength(12);
  expect(document.activeElement).toBe(field);

  // The first Escape clears, the next leaves the field; neither reaches the Hub, which would close.
  const outside = vi.fn();
  window.addEventListener('keydown', outside);
  fireEvent.change(field, { target: { value: 'a' } });
  fireEvent.keyDown(field, { key: 'Escape' });
  expect(field.value).toBe('');
  expect(document.activeElement).toBe(field);
  fireEvent.keyDown(field, { key: 'Escape' });
  expect(document.activeElement).not.toBe(field);
  window.removeEventListener('keydown', outside);
  expect(outside).not.toHaveBeenCalled();
});
