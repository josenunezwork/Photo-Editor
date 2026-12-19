// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CONFIRMATION_FAILED } from '@/ui/primitives/confirmDialogCopy';
import { useLibraryStore } from '@/state/libraryStore';
import { useEditorStore } from '@/state/editorStore';
import { ProjectLifecycleList, ProjectLifecycleNavigation, ProjectLifecycleNotice } from './ProjectLifecycleArea';
import { PROJECT_LIFECYCLE_COPY as COPY } from './projectLifecycleCopy';

// A failed Restore, Unarchive or Undo keeps keyboard focus on the control that was clicked.
// Browsers drop focus to <body> when a focused button turns natively disabled; jsdom does not
// (and ignores blur() on a disabled button), so each test drops focus to <body> while the call is
// pending, as the browser would.
afterEach(cleanup);
const make = (id: string, extra: object) => ({ id, name: id, documents: [], createdAt: 1, updatedAt: 1, ...extra });
/** Focus a throwaway element and remove it: activeElement falls back to <body>. */
const dropFocus = () => { const temp = document.createElement('button'); document.body.append(temp); temp.focus(); temp.remove(); };
let fail!: () => void;
const pending = () => new Promise<void>((_, reject) => { fail = () => reject(new Error('no')); });
beforeEach(() => { useEditorStore.setState({ hubOpen: true }); });

it('a rejected restore keeps focus on that row\'s Restore and shows the alert', async () => {
  useLibraryStore.setState({ projects: [make('a', { deletedAt: 1 }), make('b', { deletedAt: 1 })], restoreDeletedProject: pending } as never);
  render(<ProjectLifecycleList view="deleted" />);
  const button = screen.getAllByRole('button', { name: COPY.restore })[1]!;
  button.focus(); fireEvent.click(button);
  expect(button.hasAttribute('disabled')).toBe(false);
  expect(button.getAttribute('aria-disabled')).toBe('true');
  dropFocus();
  expect(document.activeElement).toBe(document.body);
  fail();
  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(COPY.failure));
  expect(document.activeElement).toBe(button);
  expect(button.closest('[data-project-row]')?.getAttribute('data-project-row')).toBe('b');
  expect(button.getAttribute('aria-disabled')).toBe('false');
});

it('a rejected unarchive keeps focus on Unarchive', async () => {
  useLibraryStore.setState({ projects: [make('a', { archivedAt: 1 })], archiveProject: pending } as never);
  render(<ProjectLifecycleList view="archived" />);
  const button = screen.getByRole('button', { name: COPY.unarchive });
  button.focus(); fireEvent.click(button); dropFocus();
  fail();
  await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
  expect(document.activeElement).toBe(button);
});

it('a failure does not pull focus back when the person moved it elsewhere', async () => {
  useLibraryStore.setState({ projects: [make('a', { archivedAt: 1 })], archiveProject: pending } as never);
  render(<ProjectLifecycleList view="archived" />);
  const button = screen.getByRole('button', { name: COPY.unarchive });
  const outside = document.createElement('button'); document.body.append(outside);
  button.focus(); fireEvent.click(button); outside.focus();
  fail();
  await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
  expect(document.activeElement).toBe(outside);
  outside.remove();
});

it('busy row buttons ignore clicks: no second restore, no delete dialog', async () => {
  let calls = 0;
  useLibraryStore.setState({ projects: [make('a', { deletedAt: 1 }), make('b', { deletedAt: 1 })],
    restoreDeletedProject: () => { calls += 1; return pending(); } } as never);
  render(<ProjectLifecycleList view="deleted" />);
  const [first, second] = screen.getAllByRole('button', { name: COPY.restore });
  fireEvent.click(first!);
  fireEvent.click(second!);
  fireEvent.click(screen.getAllByRole('button', { name: COPY.permanent })[0]!);
  expect(calls).toBe(1);
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(screen.queryByText(COPY.permanentTitle)).toBeNull();
  fail();
  await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
});

it('a successful restore still moves focus to the neighbour row', async () => {
  useLibraryStore.setState({ projects: [make('a', { deletedAt: 1 }), make('b', { deletedAt: 1 })],
    restoreDeletedProject: async (id: string) => { useLibraryStore.setState(s => ({ projects: s.projects.filter(p => p.id !== id) })); } } as never);
  render(<ProjectLifecycleList view="deleted" />);
  const first = screen.getAllByRole('button', { name: COPY.restore })[0]!;
  first.focus(); fireEvent.click(first);
  await waitFor(() => expect(document.querySelector('[data-project-lifecycle-restored]')).toBeTruthy());
  expect((document.activeElement as HTMLElement).closest('[data-project-row]')?.getAttribute('data-project-row')).toBe('b');
});

it('a rejected Undo keeps focus on Undo and shows the alert', async () => {
  useLibraryStore.setState({ projects: [make('d', { deletedAt: 2 })], hubProjectId: null, lastDeletedProjectId: 'd',
    lastArchivedProjectId: null, restoreDeletedProject: pending } as never);
  render(<ProjectLifecycleNotice />);
  const undo = screen.getByRole('button', { name: COPY.undo });
  undo.focus(); fireEvent.click(undo);
  expect(undo.hasAttribute('disabled')).toBe(false);
  expect(undo.getAttribute('aria-disabled')).toBe('true');
  dropFocus();
  fail();
  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(COPY.failure));
  expect(document.activeElement).toBe(undo);
});

it('confirming Delete Permanently moves focus to the neighbour row, or to the scope navigation when the list empties', async () => {
  useLibraryStore.setState({
    projects: [make('a', { deletedAt: 2 }), make('b', { deletedAt: 1 })],
    permanentlyDeleteProject: async (id: string) => {
      useLibraryStore.setState(s => ({ projects: s.projects.filter(p => p.id !== id) }));
    },
  } as never);
  render(<>
    <ProjectLifecycleNavigation view="deleted" onChange={vi.fn()} />
    <ProjectLifecycleList view="deleted" />
  </>);

  const firstDelete = screen.getAllByRole('button', { name: COPY.permanent })[0]!;
  firstDelete.focus();
  fireEvent.click(firstDelete);
  const dialog = await screen.findByRole('alertdialog');
  fireEvent.click(within(dialog).getByRole('button', { name: COPY.permanentConfirm }));
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  await new Promise(resolve => requestAnimationFrame(() => resolve(null)));
  expect(document.activeElement).not.toBe(document.body);
  expect((document.activeElement as HTMLElement).closest('[data-project-row]')?.getAttribute('data-project-row')).toBe('b');

  // Deleting the last remaining row lands on the active scope navigation button.
  const lastDelete = screen.getByRole('button', { name: COPY.permanent });
  lastDelete.focus();
  fireEvent.click(lastDelete);
  const secondDialog = await screen.findByRole('alertdialog');
  fireEvent.click(within(secondDialog).getByRole('button', { name: COPY.permanentConfirm }));
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  await new Promise(resolve => requestAnimationFrame(() => resolve(null)));
  expect(document.activeElement).toBe(screen.getByRole('button', { name: COPY.deleted }));
});

it('a rejected permanent delete shows the project failure copy instead of the generic fallback', async () => {
  useLibraryStore.setState({
    projects: [make('a', { deletedAt: 2 })],
    permanentlyDeleteProject: async () => { throw new Error('disk full'); },
  } as never);
  render(<ProjectLifecycleList view="deleted" />);
  fireEvent.click(screen.getByRole('button', { name: COPY.permanent }));
  const dialog = await screen.findByRole('alertdialog');
  fireEvent.click(within(dialog).getByRole('button', { name: COPY.permanentConfirm }));
  await waitFor(() => expect(within(dialog).getByRole('alert').textContent).toBe(COPY.failure));
  expect(within(dialog).queryByText(CONFIRMATION_FAILED)).toBeNull();
});
