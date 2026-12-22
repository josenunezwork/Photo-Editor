// @vitest-environment jsdom
// Deleting a project or removing a photo in the Project panel leaves focus in the panel, not on the canvas.
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';
import { ProjectPanel } from './ProjectPanel';

const initial = useLibraryStore.getState();
afterEach(() => { cleanup(); useLibraryStore.setState(initial, true); });

const photo = (id: string): LibraryDocumentRef => ({
  id, title: id, width: 8, height: 8, layerCount: 1, thumbnail: null, addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: `tile-${id}` },
});
const project = (id: string, documents: LibraryDocumentRef[] = []): LibraryProject =>
  ({ id, name: id, documents, createdAt: 1, updatedAt: 1 });

function show(projects: LibraryProject[], actions: object) {
  useLibraryStore.setState({ projects, hydrated: true, hydrationStatus: 'ready', ...actions } as never);
  render(<CanvasActionsProvider><TooltipProvider><section id="canvas-workspace" tabIndex={-1} /><ProjectPanel /></TooltipProvider></CanvasActionsProvider>);
}

it('moves to the photo that takes the removed one\u2019s place, then to the project once it is empty', async () => {
  const remove = vi.fn(async (projectId: string, refId: string) => {
    useLibraryStore.setState(state => ({ projects: state.projects.map(item => item.id === projectId
      ? { ...item, documents: item.documents.filter(ref => ref.id !== refId) } : item) }));
  });
  show([project('Campaign', [photo('Alpha'), photo('Bravo')])], { removeDocumentFromProject: remove });
  const user = userEvent.setup();
  const removeOne = async (title: string) => {
    await user.click(screen.getByRole('button', { name: `Remove ${title} from Campaign` }));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Remove Photo' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  };
  await removeOne('Alpha');
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Remove Bravo from Campaign' })));
  await removeOne('Bravo');
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'More actions for Campaign' })));
});

it('moves to the next project after Delete Project, then to New Project when none is left', async () => {
  const deleteProject = vi.fn(async (id: string) => {
    useLibraryStore.setState(state => ({ projects: state.projects.map(item => item.id === id ? { ...item, deletedAt: 2 } : item) }));
  });
  show([project('One'), project('Two')], { deleteProject });
  const user = userEvent.setup();
  const deleteOne = async (name: string) => {
    await user.click(screen.getByRole('button', { name: `More actions for ${name}` }));
    await user.click(await screen.findByRole('menuitem', { name: `Delete project ${name}` }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByRole('list').textContent).toContain('Kept until you delete permanently');
    await user.click(within(dialog).getByRole('button', { name: 'Delete Project' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  };
  await deleteOne('One');
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'More actions for Two' })));
  await deleteOne('Two');
  await waitFor(() => expect(document.activeElement).toBe(document.querySelector('[data-project-create]')));
});
