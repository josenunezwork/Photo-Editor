// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { LibraryProject } from '@/lib/library/types';
import { newestLibraryChange } from '@/state/projectUndoStack';
import { useLibraryStore } from '@/state/libraryStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';
import { resetProjectHubBrowseState } from './projectHubBrowseState';
import { ProjectsSection } from './ProjectsSection';

vi.mock('@/ui/projects/SyncControls', () => ({ BrowserRefreshButton: () => null, RemoteProjectActions: () => null, ProjectCardSyncBadge: () => null }));
vi.mock('@/ui/projects/ProjectDetail', () => ({ ProjectDetail: ({ project }: { project: LibraryProject }) => <h1>Page of {project.name}</h1> }));

const initial = useLibraryStore.getState();
const project = (id: string, name: string, updatedAt: number): LibraryProject => ({ id, name, createdAt: 1_000, updatedAt, documents: [] });

function seed(count: number) {
  const projects = Array.from({ length: count }, (_, index) => project(`p${index.toString()}`, `Shoot ${index.toString()}`, 10_000 - index));
  useLibraryStore.setState({ hydrated: true, hydrationStatus: 'ready', hydrationFailure: null, projects, remoteProjects: [], hubProjectId: null });
}
const show = () => render(<CanvasActionsProvider><TooltipProvider><ProjectsSection /></TooltipProvider></CanvasActionsProvider>);
const cards = () => [...document.querySelectorAll<HTMLElement>('[data-project-card-wrap]')].map(card => card.dataset.projectCardWrap);

beforeEach(() => { localStorage.clear(); resetProjectHubBrowseState(); });
afterEach(() => { cleanup(); useLibraryStore.setState(initial, true); vi.restoreAllMocks(); });

it('archives several at once through the store’s own archive, with a range by Shift', async () => {
  const user = userEvent.setup();
  seed(6);
  const archiveProject = vi.fn((id: string, archived: boolean) => {
    let changed!: LibraryProject;
    useLibraryStore.setState(state => ({
      projects: state.projects.map(entry => {
        if (entry.id !== id) return entry;
        changed = { ...entry, ...(archived ? { archivedAt: 5 } : { archivedAt: undefined }) };
        return changed;
      }),
    }));
    return Promise.resolve({ status: 'changed' as const, project: changed });
  });
  useLibraryStore.setState({ archiveProject });
  show();
  await user.click(await screen.findByRole('button', { name: 'Select' }, { timeout: 20_000 }));
  const card = (id: string) => document.querySelector<HTMLButtonElement>(`button[data-project-card="${id}"]`)!;
  await user.click(card('p1'));
  await user.keyboard('{Shift>}');
  await user.click(card('p3'));
  await user.keyboard('{/Shift}');
  expect(screen.getByText('3 projects selected')).toBeTruthy();
  expect(useLibraryStore.getState().hubProjectId).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Archive' }));
  await waitFor(() => expect(cards()).toEqual(['p0', 'p4', 'p5']));
  expect(archiveProject.mock.calls).toEqual([['p1', true], ['p2', true], ['p3', true]]);
  // The set is one step, for its notice and for Cmd+Z; the single-project bar must not offer to put back only the last.
  expect(newestLibraryChange()?.kept?.name).toBe('Archive Projects');
  expect(document.querySelector('[data-project-lifecycle-notice]')).toBeNull();
  await waitFor(() => expect(document.querySelector('[data-project-select-bar]')).toBeNull());
});
