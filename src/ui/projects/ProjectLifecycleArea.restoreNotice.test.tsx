// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useLibraryStore } from '@/state/libraryStore';
import { ProjectLifecycleList } from './ProjectLifecycleArea';
import { PROJECT_LIFECYCLE_COPY as COPY } from './projectLifecycleCopy';
afterEach(cleanup);
const make = (id: string, extra: object) => ({ id, name: id, documents: [], createdAt: 1, updatedAt: 1, ...extra });
const archived = (...ids: string[]) => ids.map(id => make(id, { archivedAt: 1 }));
/** A store whose archive call really removes the project from the archived view. */
const wire = (ids: string[], impl?: () => Promise<void>) => {
  useLibraryStore.setState({
    projects: archived(...ids),
    archiveProject: impl ?? (async (id: string) => { useLibraryStore.setState(s => ({ projects: s.projects.map(p => p.id === id ? { ...p, archivedAt: undefined } : p) })); }),
  } as never);
};
const status = (c: HTMLElement) => c.querySelector('[data-project-lifecycle-restored]');
it('unarchive shows the notice and moves focus to the next row', async () => {
  wire(['a', 'b']);
  const { container } = render(<ProjectLifecycleList view="archived" />);
  const first = screen.getAllByRole('button', { name: COPY.unarchive })[0]!;
  first.focus();
  fireEvent.click(first);
  await waitFor(() => expect(status(container)?.textContent).toBe(COPY.unarchivedNotice('a')));
  expect(status(container)?.getAttribute('role')).toBe('status');
  expect(document.activeElement).toBe(screen.getByRole('button', { name: COPY.unarchive }));
  expect((document.activeElement as HTMLElement).closest('li')?.textContent).toContain('b');
});
it('restore from deleted uses the deleted-view copy', async () => {
  useLibraryStore.setState({ projects: [make('x', { deletedAt: 1 })], restoreDeletedProject: async () => { useLibraryStore.setState({ projects: [] }); } } as never);
  const { container } = render(<ProjectLifecycleList view="deleted" />);
  fireEvent.click(screen.getByRole('button', { name: COPY.restore }));
  await waitFor(() => expect(status(container)?.textContent).toBe(COPY.restoredNotice('x')));
});
it('last row: notice sits above the empty state and takes focus', async () => {
  wire(['only']);
  const { container } = render(<ProjectLifecycleList view="archived" />);
  const btn = screen.getByRole('button', { name: COPY.unarchive });
  btn.focus(); fireEvent.click(btn);
  await waitFor(() => expect(status(container)).toBeTruthy());
  const empty = container.querySelector('[data-lifecycle-empty]')!;
  expect(status(container)!.compareDocumentPosition(empty) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(document.activeElement).toBe(status(container));
});
it('does not move focus when it was not in the removed row', async () => {
  wire(['a', 'b']);
  const { container } = render(<ProjectLifecycleList view="archived" />);
  const outside = document.createElement('button'); document.body.append(outside); outside.focus();
  fireEvent.click(screen.getAllByRole('button', { name: COPY.unarchive })[0]!);
  await waitFor(() => expect(status(container)).toBeTruthy());
  expect(document.activeElement).toBe(outside);
  outside.remove();
});
it('a rejected restore shows only the failure line', async () => {
  wire(['a'], vi.fn(async () => { throw new Error('no'); }));
  const { container } = render(<ProjectLifecycleList view="archived" />);
  fireEvent.click(screen.getByRole('button', { name: COPY.unarchive }));
  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(COPY.failure));
  expect(status(container)).toBeNull();
});
it('a view change clears the notice', async () => {
  wire(['a', 'b']);
  const { container, rerender } = render(<ProjectLifecycleList view="archived" />);
  fireEvent.click(screen.getAllByRole('button', { name: COPY.unarchive })[0]!);
  await waitFor(() => expect(status(container)).toBeTruthy());
  rerender(<ProjectLifecycleList view="deleted" />);
  await waitFor(() => expect(status(container)).toBeNull());
});
it('a restore finishing after a view switch shows no notice in the new view', async () => {
  let finish!: () => void;
  wire(['a'], () => new Promise<void>(resolve => { finish = resolve; }));
  const { container, rerender } = render(<ProjectLifecycleList view="archived" />);
  fireEvent.click(screen.getByRole('button', { name: COPY.unarchive }));
  rerender(<ProjectLifecycleList view="deleted" />);
  finish();
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(status(container)).toBeNull();
});
it('a restore finishing after leaving and returning to the same view shows no notice', async () => {
  let finish!: () => void;
  wire(['a'], () => new Promise<void>(resolve => { finish = resolve; }));
  const { container, rerender } = render(<ProjectLifecycleList view="archived" />);
  fireEvent.click(screen.getByRole('button', { name: COPY.unarchive }));
  rerender(<ProjectLifecycleList view="deleted" />);
  rerender(<ProjectLifecycleList view="archived" />);
  finish();
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(status(container)).toBeNull();
});
it('a second row’s Restore pressed while the first is running waits, then restores too', async () => {
  const finish: Record<string, () => void> = {};
  const restoreDeletedProject = vi.fn(async (id: string) => {
    await new Promise<void>(resolve => { finish[id] = resolve; });
    useLibraryStore.setState(s => ({ projects: s.projects.filter(p => p.id !== id) }));
  });
  useLibraryStore.setState({ projects: [make('a', { deletedAt: 2 }), make('b', { deletedAt: 1 })], restoreDeletedProject } as never);
  const { container } = render(<ProjectLifecycleList view="deleted" />);
  const [first, second] = screen.getAllByRole('button', { name: COPY.restore });
  fireEvent.click(first!);
  fireEvent.click(second!);
  fireEvent.click(second!);
  await waitFor(() => expect(finish.a).toBeDefined());
  expect(restoreDeletedProject.mock.calls).toEqual([['a']]);
  finish.a!();
  await waitFor(() => expect(finish.b).toBeDefined());
  finish.b!();
  await waitFor(() => expect(status(container)?.textContent).toBe(COPY.restoredNotice('b')));
  expect(restoreDeletedProject.mock.calls).toEqual([['a'], ['b']]);
  expect(useLibraryStore.getState().projects).toEqual([]);
});
/** Restores that finish only when told to, with a and b in Recently deleted and b's Restore waiting for a's. */
const queueSecond = () => {
  let finishFirst!: () => void;
  const restoreDeletedProject = vi.fn(async (id: string) => {
    if (id === 'a') await new Promise<void>(resolve => { finishFirst = resolve; });
  });
  useLibraryStore.setState({ projects: [make('a', { deletedAt: 2 }), make('b', { deletedAt: 1 })], restoreDeletedProject } as never);
  const view = render(<ProjectLifecycleList view="deleted" />);
  for (const button of screen.getAllByRole('button', { name: COPY.restore })) fireEvent.click(button);
  expect(restoreDeletedProject.mock.calls).toEqual([['a']]);
  const settle = async () => { await act(async () => { finishFirst(); await new Promise(resolve => setTimeout(resolve, 20)); }); };
  return { view, settle, calls: () => restoreDeletedProject.mock.calls };
};
it('a waiting Restore is dropped when the person leaves the list', async () => {
  const { view, settle, calls } = queueSecond();
  view.unmount();
  await settle();
  expect(calls()).toEqual([['a']]);
});
it('a waiting Restore is dropped when the list changes view', async () => {
  const { view, settle, calls } = queueSecond();
  view.rerender(<ProjectLifecycleList view="archived" />);
  await settle();
  expect(calls()).toEqual([['a']]);
});
it.each([
  ['is gone', []],
  ['was deleted again since', [make('b', { deletedAt: 9 })]],
  ['is another project under the same id', [make('b', { deletedAt: 1, createdAt: 5 })]],
])('a waiting Restore is dropped when its project %s', async (_case, rows) => {
  const { settle, calls } = queueSecond();
  act(() => { useLibraryStore.setState({ projects: [make('a', { deletedAt: 2 }), ...rows] } as never); });
  await settle();
  expect(calls()).toEqual([['a']]);
  expect(document.querySelector('section')?.getAttribute('aria-busy')).toBe('false');
});
it('says Archived when the project was archived before it was deleted', async () => {
  useLibraryStore.setState({ projects: [make('x', { deletedAt: 2, archivedAt: 1 })], restoreDeletedProject: async () => { useLibraryStore.setState({ projects: [] }); } } as never);
  const { container } = render(<ProjectLifecycleList view="deleted" />);
  fireEvent.click(screen.getByRole('button', { name: COPY.restore }));
  await waitFor(() => expect(status(container)?.textContent).toBe('“x” is restored and back in Archived.'));
});
