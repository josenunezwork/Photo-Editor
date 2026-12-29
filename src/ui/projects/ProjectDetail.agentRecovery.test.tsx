// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadProjectStrict, saveProject } from '@/lib/library/libraryDb';
import type { LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { HostedAccessGate } from '@/ui/hosted/HostedAccessGate';
import { TooltipProvider } from '@/ui/primitives';
import { PROJECT_GRID_COPY } from './projectGridCopy';
import { ProjectDetail } from './ProjectDetail';
import { PROJECT_DETAIL_COPY, projectVersionDescription } from './projectDetailCopy';
import { PROJECT_LIFECYCLE_COPY } from './projectLifecycleCopy';
import { PROJECT_ARCHIVE_RECEIPT_COPY } from './projectArchiveReceiptCopy';
import { PROJECT_BACKUP_COPY } from './projectBackupCopy';

vi.mock('./SyncControls', () => ({
  CloudBackupSection: () => null, PlaceholderDownloadButton: () => null, ProjectCardSyncBadge: () => null,
}));
vi.mock('@/lib/library/projectDocuments', async (original) => ({
  ...(await original<typeof import('@/lib/library/projectDocuments')>()),
  snapshotBytesForRefs: vi.fn(async () => 0),
  loadProjectDocumentFittedComposite: vi.fn(async () => ({
    pixels: { width: 1, height: 1, data: new Uint8Array([12, 34, 56, 255]) },
    sourceWidth: 1,
    sourceHeight: 1,
  })),
}));
vi.mock('@/lib/library/storageUsage', async (original) => ({
  ...(await original<typeof import('@/lib/library/storageUsage')>()), estimateBrowserStorage: vi.fn(async () => null),
}));

/** Rename, colour, delete and the secondary actions live in the page's one Project options menu. */
async function chooseProjectOption(user: ReturnType<typeof userEvent.setup>, name: string): Promise<void> {
  await user.click(screen.getByRole('button', { name: 'Project options' }));
  await user.click(await screen.findByRole('menuitem', { name }));
}

const initialLibrary = useLibraryStore.getState();
const initialEditor = useEditorStore.getState();
const project: LibraryProject = {
  id: 'project-1', name: 'Portrait project', createdAt: 1, updatedAt: 20,
  documents: [{ id: 'ref-1', title: 'Portrait', width: 8, height: 8, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: 'head', fidelity: 'editable' }, storageBytes: 80, revisionAtAdd: 3,
    versions: [{ id: 'older', tileDocumentId: 'older-tile', savedAt: 10, estimatedBytes: 70, revisionAtSave: 2, fidelity: 'editable' }],
  }],
};

function mount(onBack = vi.fn()) {
  function Detail() {
    const current = useLibraryStore(state => state.projects.find(item => item.id === project.id));
    return current ? <ProjectDetail project={current} onBack={onBack} onDialogOpenChange={() => undefined} /> : null;
  }
  render(<CanvasActionsProvider><HostedAccessGate><TooltipProvider><Detail /></TooltipProvider></HostedAccessGate></CanvasActionsProvider>);
  return onBack;
}

beforeEach(async () => {
  localStorage.clear();
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  await saveProject(project);
  useEditorStore.setState({ hubOpen: true });
  useLibraryStore.setState({ projects: [project], hubSection: 'projects', hubProjectId: project.id, cullRequest: null, projectAutomationProjectId: null });
});
afterEach(() => {
  cleanup();
  useLibraryStore.setState(initialLibrary);
  useEditorStore.setState(initialEditor);
  vi.unstubAllGlobals();
});

describe('Project Detail saved recovery', () => {
  it('leaves the saved head unchanged on cancel, then restores the chosen version while retaining the outgoing head', async () => {
    const user = userEvent.setup();
    mount();
    const description = projectVersionDescription(project.documents[0].versions![0], 1, 1);
    if (screen.getByRole('button', { name: PROJECT_GRID_COPY.details('Portrait') }).getAttribute('aria-expanded') !== 'true') await user.click(screen.getByRole('button', { name: PROJECT_GRID_COPY.details('Portrait') }));
    await user.click(screen.getByRole('button', { name: 'Versions of Portrait (1)' }));
    await user.click(screen.getByRole('button', { name: PROJECT_DETAIL_COPY.restoreVersion(description) }));
    const dialog = screen.getByRole('alertdialog', { name: PROJECT_DETAIL_COPY.restoreVersionTitle });
    expect(dialog.textContent).toContain(PROJECT_DETAIL_COPY.restoreVersionBody(description, 'Portrait'));
    await user.click(within(dialog).getByRole('button', { name: PROJECT_DETAIL_COPY.restoreVersionCancel }));
    expect(await loadProjectStrict(project.id)).toEqual(project);

    if (screen.getByRole('button', { name: PROJECT_GRID_COPY.details('Portrait') }).getAttribute('aria-expanded') !== 'true') await user.click(screen.getByRole('button', { name: PROJECT_GRID_COPY.details('Portrait') }));
    await user.click(screen.getByRole('button', { name: 'Versions of Portrait (1)' }));
    await user.click(screen.getByRole('button', { name: PROJECT_DETAIL_COPY.restoreVersion(description) }));
    await user.click(within(screen.getByRole('alertdialog', { name: PROJECT_DETAIL_COPY.restoreVersionTitle })).getByRole('button', { name: PROJECT_DETAIL_COPY.restoreVersionTitle }));
    await waitFor(() => expect(screen.queryByRole('alertdialog', { name: PROJECT_DETAIL_COPY.restoreVersionTitle })).toBeNull());
    const saved = (await loadProjectStrict(project.id))!.documents[0];
    expect(saved.source).toEqual({ kind: 'snapshot', tileDocumentId: 'older-tile', fidelity: 'editable' });
    expect(saved.storageBytes).toBe(70);
    expect(saved.versions).toHaveLength(1);
    expect(saved.versions![0]).toMatchObject({ tileDocumentId: 'head', estimatedBytes: 80, revisionAtSave: 3 });
    expect(useLibraryStore.getState().projects[0].documents[0]).toEqual(saved);
  });

  it('refuses restoring a version whose stored picture is missing and leaves the photo unchanged', async () => {
    const projectDocuments = await import('@/lib/library/projectDocuments');
    vi.mocked(projectDocuments.loadProjectDocumentFittedComposite).mockResolvedValueOnce(null);
    const user = userEvent.setup();
    mount();
    const description = projectVersionDescription(project.documents[0].versions![0], 1, 1);
    if (screen.getByRole('button', { name: PROJECT_GRID_COPY.details('Portrait') }).getAttribute('aria-expanded') !== 'true') {
      await user.click(screen.getByRole('button', { name: PROJECT_GRID_COPY.details('Portrait') }));
    }
    await user.click(screen.getByRole('button', { name: 'Versions of Portrait (1)' }));
    await user.click(screen.getByRole('button', { name: PROJECT_DETAIL_COPY.restoreVersion(description) }));
    await user.click(within(screen.getByRole('alertdialog', { name: PROJECT_DETAIL_COPY.restoreVersionTitle })).getByRole('button', { name: PROJECT_DETAIL_COPY.restoreVersionTitle }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain(PROJECT_DETAIL_COPY.restoreVersionPictureMissing));
    expect(await loadProjectStrict(project.id)).toEqual(project);
  });

  it('shows the Versions button for a linked photo that still holds a stored edit after Undo of a Keep', async () => {
    const linkedHandle = { kind: 'file', name: 'portrait.jpg' } as FileSystemFileHandle;
    const linkedProject: LibraryProject = {
      ...project,
      documents: [{
        ...project.documents[0],
        source: { kind: 'handle', handle: linkedHandle },
      }],
    };
    await saveProject(linkedProject);
    useLibraryStore.setState({ projects: [linkedProject] });
    const user = userEvent.setup();
    mount();
    const description = projectVersionDescription(linkedProject.documents[0].versions![0], 1, 1);
    if (screen.getByRole('button', { name: PROJECT_GRID_COPY.details('Portrait') }).getAttribute('aria-expanded') !== 'true') {
      await user.click(screen.getByRole('button', { name: PROJECT_GRID_COPY.details('Portrait') }));
    }
    await user.click(screen.getByRole('button', { name: 'Versions of Portrait (1)' }));
    await user.click(screen.getByRole('button', { name: PROJECT_DETAIL_COPY.restoreVersion(description) }));
    await user.click(within(screen.getByRole('alertdialog', { name: PROJECT_DETAIL_COPY.restoreVersionTitle })).getByRole('button', { name: PROJECT_DETAIL_COPY.restoreVersionTitle }));
    await waitFor(() => expect(screen.queryByRole('alertdialog', { name: PROJECT_DETAIL_COPY.restoreVersionTitle })).toBeNull());
    const saved = (await loadProjectStrict(project.id))!.documents[0];
    expect(saved.source).toEqual({ kind: 'snapshot', tileDocumentId: 'older-tile', fidelity: 'editable' });
    expect(saved.originalHandle).toBeDefined();
    expect(saved.versions).toEqual([]);
  });

  it('requires confirmation before deleting the saved project and navigates back only after deletion', async () => {
    const user = userEvent.setup();
    const onBack = mount();
    await chooseProjectOption(user, PROJECT_LIFECYCLE_COPY.deleteProject);
    let dialog = screen.getByRole('alertdialog', { name: 'Delete Project' });
    expect(dialog.textContent).toContain('Portrait project');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(await loadProjectStrict(project.id)).toEqual(project);
    expect(onBack).not.toHaveBeenCalled();
    await chooseProjectOption(user, PROJECT_LIFECYCLE_COPY.deleteProject);
    dialog = screen.getByRole('alertdialog', { name: 'Delete Project' });
    await user.click(within(dialog).getByRole('button', { name: 'Delete Project' }));
    await waitFor(() => expect(onBack).toHaveBeenCalledTimes(1));
    // Deleting moves the project to Recently deleted: it stays stored, marked deleted, and leaves the active list.
    expect((await loadProjectStrict(project.id))?.deletedAt).toEqual(expect.any(Number));
    expect(useLibraryStore.getState().projects.filter(item => item.deletedAt === undefined)).toHaveLength(0);
  });

  it('retains an actionable archive receipt when snapshot pixels are missing and allows a fresh export', async () => {
    const user = userEvent.setup();
    mount();
    await chooseProjectOption(user, PROJECT_DETAIL_COPY.backupProjectName);
    const pressBackUp = async () => user.click(within(await screen.findByRole('dialog', { name: PROJECT_BACKUP_COPY.title }))
      .getByRole('button', { name: PROJECT_BACKUP_COPY.start }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await pressBackUp();
    let delivery = await screen.findByRole('alertdialog', { name: PROJECT_ARCHIVE_RECEIPT_COPY.emptyTitle });
    expect(delivery.textContent).toContain(PROJECT_ARCHIVE_RECEIPT_COPY.empty);
    expect(within(delivery).getByRole('region', { name: PROJECT_ARCHIVE_RECEIPT_COPY.skippedPhotos }).textContent).toContain('Portrait');
    expect(within(delivery).queryByRole('button', { name: PROJECT_ARCHIVE_RECEIPT_COPY.request })).toBeNull();
    await user.click(within(delivery).getByRole('button', { name: PROJECT_ARCHIVE_RECEIPT_COPY.close }));

    await user.click(screen.getByRole('button', { name: PROJECT_ARCHIVE_RECEIPT_COPY.view }));
    const details = await screen.findByRole('dialog', { name: PROJECT_ARCHIVE_RECEIPT_COPY.title });
    const excluded = await within(details).findByRole('region', { name: PROJECT_ARCHIVE_RECEIPT_COPY.excluded });
    expect(excluded.textContent).toContain('Portrait');
    expect(excluded.textContent).toContain(PROJECT_ARCHIVE_RECEIPT_COPY.excludedPixels);
    expect(details.textContent).toContain(PROJECT_ARCHIVE_RECEIPT_COPY.detached);
    await user.click(within(details).getByRole('button', { name: PROJECT_ARCHIVE_RECEIPT_COPY.exportAgain }));
    await pressBackUp();
    delivery = await screen.findByRole('alertdialog', { name: PROJECT_ARCHIVE_RECEIPT_COPY.emptyTitle });
    expect(within(delivery).getByRole('region', { name: PROJECT_ARCHIVE_RECEIPT_COPY.skippedPhotos }).textContent).toContain('Portrait');
    expect(await loadProjectStrict(project.id)).toEqual(project);
  });

});


describe('photo name persistence', () => {
  it('retains Undo after a confirmed rename even if refreshing the grid cache fails', async () => {
    const user = userEvent.setup();
    useLibraryStore.setState({ applySyncProjectPostimage: () => { throw new Error('Cache listener failed'); } });
    mount();
    await user.dblClick(document.querySelector('[data-project-doc-title]')!);
    const dialog = screen.getByRole('dialog', { name: PROJECT_GRID_COPY.renameOne });
    await user.clear(within(dialog).getByRole('textbox'));
    await user.type(within(dialog).getByRole('textbox'), 'Renamed');
    await user.click(within(dialog).getByRole('button', { name: PROJECT_GRID_COPY.save }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: PROJECT_GRID_COPY.renameOne })).toBeNull());
    expect((await loadProjectStrict(project.id))?.documents[0].title).toBe('Renamed');
    expect(screen.getByText(PROJECT_GRID_COPY.refresh)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: PROJECT_GRID_COPY.undo }));
    await waitFor(() => expect(screen.queryByRole('button', { name: PROJECT_GRID_COPY.undo })).toBeNull());
    expect((await loadProjectStrict(project.id))?.documents).toEqual(project.documents);
  });

  it('renames and undoes display names through the actual stored project', async () => {
    const user = userEvent.setup();
    mount();
    await user.dblClick(document.querySelector('[data-project-doc-title]')!);
    const dialog = screen.getByRole('dialog', { name: PROJECT_GRID_COPY.renameOne });
    await user.clear(within(dialog).getByRole('textbox'));
    await user.type(within(dialog).getByRole('textbox'), 'Spring 1');
    await user.click(within(dialog).getByRole('button', { name: PROJECT_GRID_COPY.save }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: PROJECT_GRID_COPY.renameOne })).toBeNull());
    expect((await loadProjectStrict(project.id))?.documents[0].title).toBe('Spring 1');
    await user.click(screen.getByRole('button', { name: PROJECT_GRID_COPY.undo }));
    await waitFor(() => expect(screen.queryByRole('button', { name: PROJECT_GRID_COPY.undo })).toBeNull());
    expect((await loadProjectStrict(project.id))?.documents).toEqual(project.documents);
  });
});
