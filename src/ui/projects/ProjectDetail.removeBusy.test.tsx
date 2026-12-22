// @vitest-environment jsdom
// Other work can start after a Remove confirmation opened. It must not close as if the photo had gone.
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { HostedAccessGate } from '@/ui/hosted/HostedAccessGate';
import { TooltipProvider } from '@/ui/primitives';
import { installProjectDetailHarness, project, RoutedProjectDetail, versionedDocument } from './ProjectDetail.interactions.harness';
import { PROJECT_DOCUMENT_SELECTION_COPY as COPY } from './projectDetailCopy';
import { PROJECT_GRID_COPY } from './projectGridCopy';
import { writeProjectGridView } from './projectGridViewState';
import { PROJECT_PHOTO_QUERY_COPY } from './projectPhotoQueryCopy';
import { PROJECT_CHANGE_STILL_FINISHING } from './refusedProjectControlCopy';
import * as selectionPort from './useProjectDocumentSelection';

vi.mock('./SyncControls', () => ({
  CloudBackupSection: () => null,
  PlaceholderDownloadButton: () => null,
  ProjectCardSyncBadge: () => null,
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
afterEach(() => {
  vi.restoreAllMocks();
  writeProjectGridView('project-1', { selected: [], selectionMode: false });
});

type WorkPorts = Parameters<typeof selectionPort.useProjectDocumentSelection>[2];

/** Renders the page and returns the work reservation every document action takes, to hold and let go. */
function open(ref: LibraryDocumentRef = versionedDocument()) {
  const ports = { current: null as WorkPorts | null };
  const useSelection = selectionPort.useProjectDocumentSelection;
  vi.spyOn(selectionPort, 'useProjectDocumentSelection').mockImplementation((...args) => {
    ports.current = args[2];
    return useSelection(...args);
  });
  const emptied = project('project-1', []);
  const removeOne = vi.fn(async () => {
    useLibraryStore.setState({ projects: [emptied] });
    return { status: 'changed' as const, project: emptied };
  });
  const removeMany = vi.fn(async (_projectId: string, ids: readonly string[]) => {
    useLibraryStore.setState({ projects: [emptied] });
    return { status: 'changed' as const, project: emptied, removedIds: [...ids] };
  });
  useLibraryStore.setState({
    projects: [project('project-1', [ref])], hubProjectId: 'project-1', removeDocumentFromProject: removeOne, removeDocumentsFromProject: removeMany,
  } as unknown as Partial<ReturnType<typeof useLibraryStore.getState>>);
  render(<CanvasActionsProvider><HostedAccessGate><TooltipProvider><RoutedProjectDetail /></TooltipProvider></HostedAccessGate></CanvasActionsProvider>);
  return {
    removals: () => removeOne.mock.calls.length + removeMany.mock.calls.length,
    hold: () => act(() => { expect(ports.current!.claim()).toBe(true); }),
    letGo: () => act(() => { ports.current!.release(); }),
  };
}

describe('Project page: Remove confirmed while other work runs', () => {
  it('one photo: stays open, says why, and removes on the next press', async () => {
    const user = userEvent.setup();
    const page = open();
    await user.click(screen.getByRole('button', { name: PROJECT_GRID_COPY.details('Portrait') }));
    await user.click(screen.getByRole('button', { name: 'Remove Portrait from project' }));
    const dialog = await screen.findByRole('alertdialog', { name: COPY.removeOneTitle });
    page.hold();
    await user.click(within(dialog).getByRole('button', { name: COPY.removeOneTitle }));
    expect((await within(dialog).findByRole('alert')).textContent).toBe(PROJECT_CHANGE_STILL_FINISHING);
    expect(page.removals()).toBe(0);
    page.letGo();
    await user.click(within(dialog).getByRole('button', { name: COPY.removeOneTitle }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(page.removals()).toBe(1);
  });

  it('selected photos: says why, offers Cancel rather than a Stop for work it does not own, and removes once free', async () => {
    writeProjectGridView('project-1', { selected: ['ref-1'], selectionMode: false });
    const user = userEvent.setup();
    const page = open();
    await user.click(screen.getByRole('button', { name: COPY.moreLabel }));
    await user.click(await screen.findByRole('menuitem', { name: COPY.remove }));
    const dialog = await screen.findByRole('alertdialog', { name: COPY.removeOneTitle });
    page.hold();
    expect(within(dialog).getByText(PROJECT_CHANGE_STILL_FINISHING)).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'Stop' })).toBeNull();
    expect(within(dialog).getByRole<HTMLButtonElement>('button', { name: COPY.cancel }).disabled).toBe(false);
    page.letGo();
    expect(within(dialog).queryByText(PROJECT_CHANGE_STILL_FINISHING)).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: COPY.removeOneTitle }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(page.removals()).toBe(1);
  });

  it('all rejects: stays open, says why, and removes on the next press', async () => {
    const user = userEvent.setup();
    const page = open({ ...versionedDocument(), flag: 'reject' });
    act(() => { useLibraryStore.getState().closeCull({ projectId: 'project-1', kind: 'filter-flag', flag: 'reject' }); });
    await waitFor(() => expect(document.querySelector('[data-doc-batch-remove-rejects="true"]')).not.toBeNull());
    await user.click(document.querySelector<HTMLButtonElement>('[data-doc-batch-remove-rejects="true"]')!);
    const dialog = await screen.findByRole('alertdialog', { name: PROJECT_PHOTO_QUERY_COPY.removeRejects });
    page.hold();
    await user.click(within(dialog).getByRole('button', { name: PROJECT_PHOTO_QUERY_COPY.removeRejects }));
    expect((await within(dialog).findByRole('alert')).textContent).toBe(PROJECT_CHANGE_STILL_FINISHING);
    expect(page.removals()).toBe(0);
    page.letGo();
    await user.click(within(dialog).getByRole('button', { name: PROJECT_PHOTO_QUERY_COPY.removeRejects }));
    await waitFor(() => expect(page.removals()).toBe(1));
  });
});
