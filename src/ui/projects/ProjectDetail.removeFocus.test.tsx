// @vitest-environment jsdom
// Removing one photo hands focus to the photo that takes its place, not to the canvas behind the page.
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { HostedAccessGate } from '@/ui/hosted/HostedAccessGate';
import { TooltipProvider } from '@/ui/primitives';
import { PROJECT_DOCUMENT_SELECTION_COPY } from './projectDetailCopy';
import { PROJECT_LIFECYCLE_COPY } from './projectLifecycleCopy';
import { PROJECT_GRID_COPY } from './projectGridCopy';
import { describe, expect, it, vi } from 'vitest';
import { installProjectDetailHarness, project, RoutedProjectDetail } from './ProjectDetail.interactions.harness';

vi.mock('./SyncControls', () => ({
  CloudBackupSection: () => null,
  PlaceholderDownloadButton: () => null,
  ProjectCardSyncBadge: () => null,
}));

vi.mock('@/lib/library/projectDocuments', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/library/projectDocuments')>()),
  snapshotBytesForRefs: vi.fn(async () => 0),
}));

vi.mock('@/lib/library/storageUsage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/library/storageUsage')>()),
  browserStoragePersisted: vi.fn(async () => null),
  estimateBrowserStorage: vi.fn(async () => null),
}));

vi.mock('@/lib/platform/fsAccess', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/platform/fsAccess')>()),
  supportsFileSystemAccess: vi.fn(() => false),
  supportsDirectoryPicker: vi.fn(() => false),
  getHandleFromDataTransferItem: vi.fn(),
}));

vi.mock('@/lib/library/bulkIngest', () => ({
  isIngestableFileName: (name: string) => name.endsWith('.png'),
  ingestFilesToProject: vi.fn(async () => ({ added: 1, skipped: [], total: 1, stopped: false })),
  ingestSummaryToast: vi.fn(() => 'Added one file.'),
}));

installProjectDetailHarness();

const photo = (id: string, title: string, addedAt: number): LibraryDocumentRef => ({
  id, title, width: 8, height: 8, layerCount: 1, thumbnail: null, addedAt,
  source: { kind: 'snapshot', tileDocumentId: `head-${id}` },
});

const TITLES: Record<string, string> = { 'ref-a': 'Alpha', 'ref-b': 'Bravo', 'ref-c': 'Charlie' };
const tileOrder = () => [...document.querySelectorAll<HTMLElement>('[data-project-doc-tile]')].map(tile => tile.dataset.projectDocTile ?? '');
const focusedTile = () => document.activeElement?.closest('[data-project-doc-tile]')?.getAttribute('data-project-doc-tile');

/** Removes the photo at `position` in the grid's on-screen order and returns that order. */
async function removeAndConfirm(position: 'middle' | 'last') {
  const documents = [photo('ref-a', 'Alpha', 1), photo('ref-b', 'Bravo', 2), photo('ref-c', 'Charlie', 3)];
  const shown = project('project-1', documents);
  const remove = vi.fn(async (_projectId: string, refId: string) => {
    const remaining = { ...shown, documents: documents.filter(ref => ref.id !== refId) };
    useLibraryStore.setState({ projects: [remaining] });
    return { status: 'changed' as const, project: remaining };
  });
  useLibraryStore.setState({ projects: [shown], removeDocumentFromProject: remove } as unknown as Partial<ReturnType<typeof useLibraryStore.getState>>);
  const user = userEvent.setup();
  render(<CanvasActionsProvider><HostedAccessGate><TooltipProvider><RoutedProjectDetail /></TooltipProvider></HostedAccessGate></CanvasActionsProvider>);
  await waitFor(() => expect(tileOrder()).toHaveLength(3));
  const order = tileOrder();
  const removedId = order[position === 'middle' ? 1 : 2]!;
  const removedTitle = TITLES[removedId]!;
  await user.click(screen.getByRole('button', { name: PROJECT_GRID_COPY.details(removedTitle) }));
  await user.click(screen.getByRole('button', { name: `Remove ${removedTitle} from project` }));
  const dialog = await screen.findByRole('alertdialog', { name: PROJECT_DOCUMENT_SELECTION_COPY.removeOneTitle });
  await user.click(within(dialog).getByRole('button', { name: PROJECT_DOCUMENT_SELECTION_COPY.removeOneTitle }));
  await waitFor(() => expect(remove).toHaveBeenCalledWith('project-1', removedId));
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  await waitFor(() => expect(document.querySelector(`[data-project-doc-tile="${removedId}"]`)).toBeNull());
  return order;
}

describe('Remove one photo focus', () => {
  it('hands focus to the next photo after removing the middle one', async () => {
    const order = await removeAndConfirm('middle');
    await waitFor(() => expect(focusedTile()).toBe(order[2]));
    expect(document.activeElement).not.toBe(document.body);
  });

  it('hands focus to the previous photo after removing the last one', async () => {
    const order = await removeAndConfirm('last');
    await waitFor(() => expect(focusedTile()).toBe(order[1]));
  });
});

it('hands focus to the project list, not the canvas behind it, after Delete Project', async () => {
  const shown = project('project-1', [photo('ref-a', 'Alpha', 1)]);
  const deleteProject = vi.fn(async () => { useLibraryStore.setState({ projects: [{ ...shown, deletedAt: 5 }], hubProjectId: null }); });
  useLibraryStore.setState({ projects: [shown], deleteProject } as unknown as Partial<ReturnType<typeof useLibraryStore.getState>>);
  function Hub() {
    const id = useLibraryStore(state => state.hubProjectId);
    return <><section id="canvas-workspace" tabIndex={-1} />{id ? <RoutedProjectDetail /> : <button data-project-card="other" type="button">Other</button>}</>;
  }
  const user = userEvent.setup();
  render(<CanvasActionsProvider><HostedAccessGate><TooltipProvider><Hub /></TooltipProvider></HostedAccessGate></CanvasActionsProvider>);
  await user.click(await screen.findByRole('button', { name: /^Project options/ }));
  await user.click(await screen.findByRole('menuitem', { name: PROJECT_LIFECYCLE_COPY.deleteProject }));
  const dialog = await screen.findByRole('alertdialog', { name: PROJECT_LIFECYCLE_COPY.deleteTitle });
  await user.click(within(dialog).getByRole('button', { name: PROJECT_LIFECYCLE_COPY.deleteConfirm }));
  await waitFor(() => expect(deleteProject).toHaveBeenCalledWith('project-1'));
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Other' })));
});

it('says that a linked photo’s own file stays on the device', async () => {
  const linked: LibraryDocumentRef = { ...photo('ref-a', 'Alpha', 1), source: { kind: 'handle', handle: { kind: 'file', name: 'alpha.jpg' } as FileSystemFileHandle } };
  useLibraryStore.setState({ projects: [project('project-1', [linked])] });
  const user = userEvent.setup();
  render(<CanvasActionsProvider><HostedAccessGate><TooltipProvider><RoutedProjectDetail /></TooltipProvider></HostedAccessGate></CanvasActionsProvider>);
  await user.click(await screen.findByRole('button', { name: PROJECT_GRID_COPY.details('Alpha') }));
  await user.click(screen.getByRole('button', { name: 'Remove Alpha from project' }));
  const dialog = await screen.findByRole('alertdialog', { name: PROJECT_DOCUMENT_SELECTION_COPY.removeOneTitle });
  expect(dialog.textContent).toContain('The linked file stays on your device. Any edits and saved versions this project has of it are deleted.');
  expect(dialog.textContent).not.toContain('The copy stored in this project is deleted');
});
