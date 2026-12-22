// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { chooseSelectOption } from '@/ui/automation/agentRun/chooseSelectOption';
import { IDBFactory } from 'fake-indexeddb';
import { loadProjectContextV1, saveProjectContextRecordV1 } from '@/lib/library/creativeContinuityDb';
import * as libraryDb from '@/lib/library/libraryDb';
import { saveProject } from '@/lib/library/libraryDb';
import { projectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import { useProjectContextHandoffStore } from '@/lib/shell/projectContextHandoff';
import type { IngestSummary } from '@/lib/library/bulkIngest';
import { browserStoragePersisted, estimateBrowserStorage, storageMeterMeta } from '@/lib/library/storageUsage';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { installPlatformHost, webPlatformHost } from '@/lib/platform/host/platformHost';
import { supportsDirectoryPicker } from '@/lib/platform/fsAccess';
import { useEditorStore } from '@/state/editorStore';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useLibraryStore } from '@/state/libraryStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { HostedAccessGate } from '@/ui/hosted/HostedAccessGate';
import { TooltipProvider } from '@/ui/primitives';
import { registerExportDepartureGuard } from './exportDepartureGuard';
import { FIRST_RUN_EMPTY_COPY } from '@/lib/shell/firstRunEmptyCopy';
import { readProjectGridView, writeProjectGridView } from './projectGridViewState';
import { PROJECT_PHOTO_QUERY_COPY } from './projectPhotoQueryCopy';
import { PROJECT_VERSION_REVIEW_COPY } from './projectVersionReviewCopy';
import { PROJECT_GRID_COPY } from './projectGridCopy';
import { PROJECT_OPEN_SESSION_COPY } from './projectOpenSessionCopy';
import { PROJECT_SOURCE_RECOVERY_COPY } from './projectSourceRecoveryCopy';
import { PROJECT_DETAIL_COPY, PROJECT_DOCUMENT_SELECTION_COPY, PROJECT_FOOTER_COPY as FOOTER_COPY, projectVersionDescription } from './projectDetailCopy';
import { PROJECT_INGEST_PREPARING, PROJECT_INGEST_STOPPING, projectIngestScanning } from './folderScanCopy';
import { ProjectDetail } from './ProjectDetail';
import { PROJECT_LOOKS_LAUNCH } from './projectMethodsRequest';
import { discardProjectBriefDraft, retainProjectBriefDraft } from './projectBriefDraftWrites';
import { PROJECT_CONTEXT_RETURN_COPY } from './projectContextReturnCopy';
import { HOT_FOLDER_COPY } from './hotFolderCopy';
import { SCHEDULE_RUN_COPY } from './scheduleRunCopy';
import { refusedProjectControlName } from './refusedProjectControlCopy';
import { describe, expect, it, vi } from 'vitest';
import { installProjectDetailHarness, deferredHandle, dropOnDetail, versionedDocument, project, renderDetail, RoutedProjectDetail, controlledAnimationFrames, ingest, getHandle } from './ProjectDetail.interactions.harness';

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

describe('Project Detail view controls', () => {
  it('opens rename when the focused photo title is activated by keyboard', async () => {
    const user = userEvent.setup();
    const photo = versionedDocument();
    renderDetail(project('project-1', [photo]));
    const title = document.querySelector<HTMLButtonElement>('[data-project-doc-title]')!;
    title.focus();
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('dialog', { name: /rename/i })).toBeTruthy();
  });

  it('names the Sort and Cull controls for photos in a photo project', () => {
    renderDetail(project());
    expect(screen.getByRole('combobox', { name: 'Sort photos' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cull photos' })).toBeTruthy();
    expect(screen.queryByRole('combobox', { name: 'Sort documents' })).toBeNull();
  });

  it('closes the Cull trigger tooltip while the culling overlay is open', async () => {
    const shown = project();
    renderDetail(shown);
    const trigger = document.querySelector<HTMLButtonElement>('[data-cull-open]')!;
    act(() => trigger.focus());
    const tooltip = await screen.findByRole('tooltip');
    expect(trigger.getAttribute('aria-describedby')).toBe(tooltip.id);

    act(() => useLibraryStore.getState().openCull(shown.id, 0, [shown.documents[0]!.id]));
    expect(trigger.hasAttribute('aria-describedby')).toBe(false);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('keeps thumbnail settings behind View and restores them on return', async () => {
    const user = userEvent.setup();
    const shown = project('project-1', [{ ...versionedDocument(), width: 4000, height: 3000 }]);
    const current = renderDetail(shown);
    expect(screen.queryByRole('group', { name: PROJECT_GRID_COPY.size })).toBeNull();
    expect(screen.queryByRole('switch', { name: PROJECT_GRID_COPY.square })).toBeNull();
    const viewButton = screen.getByRole('button', { name: PROJECT_GRID_COPY.view });
    await user.click(viewButton);
    const view = within(screen.getByRole('dialog', { name: PROJECT_GRID_COPY.view }));
    const size = within(view.getByRole('group', { name: PROJECT_GRID_COPY.size }));
    expect(size.getByRole('button', { name: 'Medium' }).getAttribute('aria-pressed')).toBe('true');
    await user.click(size.getByRole('button', { name: 'Large' }));
    await user.click(view.getByRole('switch', { name: PROJECT_GRID_COPY.square }));
    expect(readProjectGridView(shown.id)).toMatchObject({ size: 2, square: true });
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: PROJECT_GRID_COPY.view })).toBeNull();
    expect(document.activeElement).toBe(viewButton);

    current.unmount();
    renderDetail(shown);
    await user.click(screen.getByRole('button', { name: PROJECT_GRID_COPY.view }));
    const restored = within(screen.getByRole('dialog', { name: PROJECT_GRID_COPY.view }));
    expect(within(restored.getByRole('group', { name: PROJECT_GRID_COPY.size })).getByRole('button', { name: 'Large' }).getAttribute('aria-pressed')).toBe('true');
    expect((restored.getByRole('switch', { name: PROJECT_GRID_COPY.square }) as HTMLInputElement).checked).toBe(true);
  });

  it('sorts by Name, not Title, and still saves the sort as title', () => {
    const shown = project('project-1', [{ ...versionedDocument(), width: 4000, height: 3000 }]);
    renderDetail(shown);
    const trigger = screen.getByRole('combobox', { name: PROJECT_DETAIL_COPY.sortName(true) });
    act(() => { trigger.focus(); });
    fireEvent.keyDown(trigger, { key: 'Enter' });
    expect(screen.queryByRole('option', { name: 'Title' })).toBeNull();
    fireEvent.keyDown(trigger, { key: 'Escape' });
    chooseSelectOption(trigger, 'Name');
    expect(readProjectGridView(shown.id)).toMatchObject({ sort: 'title' });
  });

  it('shows the shortcut hints on hover, focus and activation', async () => {
    const user = userEvent.setup();
    renderDetail(project());
    const shortcuts = screen.getByRole('button', { name: PROJECT_GRID_COPY.shortcuts });
    const tips = () => screen.findByRole('tooltip', { name: PROJECT_GRID_COPY.keyboard.map(row => row.join(' ')).join(' ') });
    expect(screen.queryByRole('tooltip')).toBeNull();
    await user.hover(shortcuts);
    expect(await tips()).toBeTruthy();
    await user.click(screen.getByRole('textbox', { name: PROJECT_PHOTO_QUERY_COPY.titleLabel }));
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());

    // The hints button ends the grid toolbar, straight after Select Photos.
    act(() => { (shortcuts.previousElementSibling as HTMLElement).focus(); });
    await user.tab();
    expect(document.activeElement).toBe(shortcuts);
    expect(await tips()).toBeTruthy();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());

    await user.click(shortcuts);
    expect(await tips()).toBeTruthy();
  });
});

describe('Project Detail footer', () => {
  it('keeps the stats and ordinary device storage behind Details and remembers both choices', async () => {
    const user = userEvent.setup();
    const estimate = { usageBytes: 1024, quotaBytes: 8192 };
    const meter = storageMeterMeta(estimate.usageBytes, estimate.quotaBytes);
    vi.mocked(estimateBrowserStorage).mockResolvedValueOnce(estimate);
    vi.mocked(browserStoragePersisted).mockResolvedValueOnce(true);
    const view = renderDetail(project());
    const footer = within(screen.getByRole('region', { name: FOOTER_COPY.region }));
    const details = footer.getByRole('button', { name: FOOTER_COPY.details });
    expect(footer.getByText(FOOTER_COPY.count(1, true), { exact: false })).toBeTruthy();
    expect(details.getAttribute('aria-expanded')).toBe('false');
    expect(footer.queryByText(FOOTER_COPY.layers)).toBeNull();
    expect(footer.queryByText(FOOTER_COPY.browserStorage)).toBeNull();

    await user.click(details);
    expect(details.getAttribute('aria-expanded')).toBe('true');
    for (const label of [FOOTER_COPY.megapixels, FOOTER_COPY.created]) {
      expect(footer.getByText(label)).toBeTruthy();
    }
    // One layer per photo, never opened: these rows would only say "1", "—" and "Never".
    for (const label of [FOOTER_COPY.layers, FOOTER_COPY.lastOpened, FOOTER_COPY.timesOpened]) {
      expect(footer.queryByText(label)).toBeNull();
    }
    expect(await footer.findByText(FOOTER_COPY.storageUsage(meter.usageLabel, meter.quotaLabel))).toBeTruthy();
    // Storage is one more figure in the same list, set like Megapixels and Created.
    const figure = (label: string) => footer.getByText(label).parentElement!;
    expect(figure(FOOTER_COPY.browserStorage).className).toBe(figure(FOOTER_COPY.created).className);
    expect(FOOTER_COPY.browserStorage).toBe('GIMPshop storage');
    expect(FOOTER_COPY.size('1.0 MB')).toBe('1.0 MB');
    expect(FOOTER_COPY.storageUsage('170 MB', '801 GB')).toBe('170 MB of 801 GB');
    expect(footer.getByText(FOOTER_COPY.projectStorageDetail)).toBeTruthy();
    expect(footer.queryByRole('group', { name: meter.ariaLabel })).toBeNull();
    view.unmount();

    const reopened = renderDetail(project('project-2'));
    const remembered = screen.getByRole('button', { name: FOOTER_COPY.details });
    expect(remembered.getAttribute('aria-expanded')).toBe('true');
    await user.click(remembered);
    reopened.unmount();
    renderDetail(project());
    expect(screen.getByRole('button', { name: FOOTER_COPY.details }).getAttribute('aria-expanded')).toBe('false');
  });

  it.each([
    { usageBytes: 800, quotaBytes: 1000, persisted: true },
    { usageBytes: 800, quotaBytes: 1000, persisted: false },
  ])('surfaces storage when usage is $usageBytes of $quotaBytes and persistence is $persisted', async ({ usageBytes, quotaBytes, persisted }) => {
    vi.mocked(estimateBrowserStorage).mockResolvedValueOnce({ usageBytes, quotaBytes });
    vi.mocked(browserStoragePersisted).mockResolvedValueOnce(persisted);
    renderDetail(project());
    const footer = within(screen.getByRole('region', { name: FOOTER_COPY.region }));
    expect(await footer.findByRole('group', { name: storageMeterMeta(usageBytes, quotaBytes).ariaLabel })).toBeTruthy();
    expect(footer.getByRole('button', { name: FOOTER_COPY.details }).getAttribute('aria-expanded')).toBe('false');
    await waitFor(() => expect(Boolean(footer.queryByText(FOOTER_COPY.storageEviction))).toBe(!persisted));
  });

  it('keeps storage and the eviction warning inside Details below 80% use, even when the browser did not grant persistence', async () => {
    const user = userEvent.setup();
    vi.mocked(estimateBrowserStorage).mockResolvedValueOnce({ usageBytes: 100, quotaBytes: 1000 });
    vi.mocked(browserStoragePersisted).mockResolvedValueOnce(false);
    renderDetail(project());
    const footer = within(screen.getByRole('region', { name: FOOTER_COPY.region }));
    const meter = storageMeterMeta(100, 1000);
    const details = footer.getByRole('button', { name: FOOTER_COPY.details });
    if (details.getAttribute('aria-expanded') === 'true') await user.click(details);
    // Give both storage reads time to land, then check nothing shows outside Details.
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(footer.queryByRole('group', { name: meter.ariaLabel })).toBeNull();
    expect(footer.queryByText(FOOTER_COPY.storageEviction)).toBeNull();
    await user.click(details);
    expect(await footer.findByText(FOOTER_COPY.storageEviction)).toBeTruthy();
    expect(footer.getByText(FOOTER_COPY.storageUsage(meter.usageLabel, meter.quotaLabel))).toBeTruthy();
    expect(footer.queryByRole('group', { name: meter.ariaLabel })).toBeNull();
  });

  it('says saved on this Mac and hides the eviction notice in the desktop app', async () => {
    installPlatformHost({ ...webPlatformHost, engine: {} as never });
    try {
      vi.mocked(estimateBrowserStorage).mockResolvedValueOnce({ usageBytes: 800, quotaBytes: 1000 });
      vi.mocked(browserStoragePersisted).mockResolvedValueOnce(false);
      renderDetail(project());
      expect(await screen.findByText(FOOTER_COPY.desktopStorage)).toBeTruthy();
      expect(screen.queryByText(FOOTER_COPY.storageEviction)).toBeNull();
      expect(screen.queryByText(FOOTER_COPY.browserStorage)).toBeNull();
    } finally {
      installPlatformHost(webPlatformHost);
    }
  });

  it('keeps the eviction notice inside Details when a storage estimate is unavailable', async () => {
    vi.mocked(browserStoragePersisted).mockResolvedValueOnce(false);
    renderDetail(project());
    const details = within(screen.getByRole('region', { name: FOOTER_COPY.region })).getByRole('button', { name: FOOTER_COPY.details });
    if (details.getAttribute('aria-expanded') !== 'true') await userEvent.setup().click(details);
    expect(await screen.findByText(FOOTER_COPY.storageEviction)).toBeTruthy();
    expect(screen.queryByText(FOOTER_COPY.browserStorage)).toBeNull();
  });
});

describe('Project Detail import ownership', () => {
  it.each(['picker', 'drop'])('hands all 1,200 folder photos to project ingest via %s', async (route) => {
    const directory = {
      kind: 'directory',
      async *values() {
        for (let index = 0; index < 1_200; index += 1) {
          const name = `photo-${index.toString()}.png`;
          yield { kind: 'file', name, getFile: async () => new File(['pixels'], name) };
        }
      },
    } as unknown as FileSystemDirectoryHandle;
    const write = vi.fn(async (_projectId: string, _refs: readonly LibraryDocumentRef[]) => undefined);
    useLibraryStore.setState({ addDocumentsToProject: write });
    const realIngest = await vi.importActual<typeof import('@/lib/library/bulkIngest')>('@/lib/library/bulkIngest');
    ingest.mockImplementationOnce(realIngest.ingestFilesToProject);
    const decode = vi.spyOn(await import('@/lib/image/open'), 'openImageFile').mockResolvedValue({
      originalWidth: 4_000,
      originalHeight: 3_000,
      pixels: { width: 1, height: 1, data: new Uint8Array(4) },
    } as Awaited<ReturnType<typeof import('@/lib/image/open').openImageFile>>);
    vi.mocked(supportsDirectoryPicker).mockReturnValue(true);
    vi.stubGlobal('showDirectoryPicker', async () => directory);
    try {
      renderDetail(project('project-1', []));
      if (route === 'picker') {
        await userEvent.setup().click(screen.getByRole('button', { name: PROJECT_DETAIL_COPY.addFolder }));
      } else {
        getHandle.mockResolvedValueOnce(directory);
        dropOnDetail('project-1');
      }
      await waitFor(() => expect(ingest).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(document.querySelector('[data-ingest-progress]')).toBeNull());
      const sources = ingest.mock.calls[0]![0];
      expect(sources).toHaveLength(1_200);
      expect(sources[1_199]?.handle?.name).toBe('photo-1199.png');
      expect(write.mock.calls.every(([projectId]) => projectId === 'project-1')).toBe(true);
      const refs = write.mock.calls.flatMap(([, batch]) => batch);
      expect(refs).toHaveLength(1_200);
      expect(refs.at(-1)).toMatchObject({ title: 'photo-1199', source: { kind: 'handle', handle: sources[1_199]?.handle } });
    } finally {
      decode.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it('shows folder scan progress and stops before adding any files', async () => {
    let resumeRead!: () => void;
    const reading = new Promise<void>((resolve) => { resumeRead = resolve; });
    const closed = vi.fn();
    const read = vi.fn(async (index: number, name: string) => {
      if (index === 100) await reading;
      return new File(['pixels'], name);
    });
    getHandle.mockResolvedValueOnce({
      kind: 'directory',
      async *values() {
        try {
          for (let index = 0; index < 1_200; index += 1) {
            const name = `photo-${index.toString()}.png`;
            yield { kind: 'file', name, getFile: () => read(index, name) };
          }
        } finally {
          closed();
        }
      },
    } as unknown as FileSystemDirectoryHandle);
    renderDetail(project('project-1', []));

    dropOnDetail('project-1');
    try {
      await screen.findByText(projectIngestScanning(64));
      await waitFor(() => expect(read).toHaveBeenCalledTimes(101));
      fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    } finally {
      await act(async () => resumeRead());
    }

    expect(closed).toHaveBeenCalledOnce();
    expect(read).toHaveBeenCalledTimes(101);
    expect(ingest).not.toHaveBeenCalled();
    expect(document.querySelector('[data-ingest-progress]')).toBeNull();
  });

  it('routes the Back button through the export departure guard', () => {
    const guard = vi.fn();
    const unregister = registerExportDepartureGuard(guard);
    try {
      renderDetail(project('project-1', []));
      fireEvent.click(screen.getByRole('button', { name: 'All Projects' }));
      expect(guard).toHaveBeenCalledOnce();
    } finally {
      unregister();
    }
  });

  it('makes an unavailable saved source keyboard reachable without opening it', async () => {
    const ref: LibraryDocumentRef = { ...versionedDocument(), source: { kind: 'placeholder', reason: 'remote-pending' } };
    renderDetail(project('project-1', [ref]));
    fireEvent.click(screen.getByRole('button', { name: PROJECT_GRID_COPY.details('Portrait') }));
    const launcher = document.querySelector<HTMLButtonElement>('[data-project-doc-open="ref-1"]');
    if (!launcher) throw new Error('Missing saved-source launcher');
    expect(launcher.getAttribute('aria-label')).toContain(PROJECT_OPEN_SESSION_COPY.savedSourceLabel(ref.title));
    expect(launcher.getAttribute('aria-disabled')).toBe('true');
    expect(launcher.disabled).toBe(false);
    act(() => launcher.focus());
    expect(document.activeElement).toBe(launcher);
    expect((await screen.findByRole('tooltip')).textContent).toBe(PROJECT_SOURCE_RECOVERY_COPY.cloudCopy);
    const user = userEvent.setup();
    const before = useEditorStore.getState();
    const beforeTabs = useDocumentTabsStore.getState().tabs;
    await user.keyboard('{Enter} ');
    fireEvent.click(launcher);
    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useDocumentTabsStore.getState().tabs).toBe(beforeTabs);
  });

  it('keeps a started file write visible as stopping until it settles', async () => {
    let resolveIngest!: (summary: IngestSummary) => void;
    const pending = new Promise<IngestSummary>((resolve) => { resolveIngest = resolve; });
    ingest.mockReturnValueOnce(pending);
    const user = userEvent.setup();
    renderDetail(project('project-1', []));
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    await user.click(screen.getByRole('button', { name: FIRST_RUN_EMPTY_COPY.addPhotos }));
    fireEvent.change(input, { target: { files: [new File(['pixels'], 'portrait.png', { type: 'image/png' })] } });
    await waitFor(() => expect(ingest).toHaveBeenCalledTimes(1));

    const options = ingest.mock.calls[0]?.[3];
    expect(options?.signal?.aborted).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(options?.signal?.aborted).toBe(true);
    expect(document.querySelector('[data-ingest-progress]')?.textContent).toContain(PROJECT_INGEST_STOPPING);
    expect(screen.getByRole('button', { name: 'Stop' }).getAttribute('aria-disabled')).toBe('true');

    await act(async () => resolveIngest({ added: 1, skipped: [], total: 1, stopped: true }));
    expect(document.querySelector('[data-ingest-progress]')).toBeNull();
  });

  it('re-reads the project after an import that stopped with no photo counted as already in it', async () => {
    const read = vi.spyOn(libraryDb, 'loadProjectStrict').mockResolvedValue(null);
    ingest.mockResolvedValueOnce({ added: 0, skipped: [], total: 2, stopped: true });
    const user = userEvent.setup();
    renderDetail(project('project-1', []));
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    await user.click(screen.getByRole('button', { name: FIRST_RUN_EMPTY_COPY.addPhotos }));
    fireEvent.change(input, { target: { files: [new File(['pixels'], 'portrait.png', { type: 'image/png' })] } });
    await waitFor(() => expect(read).toHaveBeenCalledWith('project-1'));
    read.mockRestore();
  });

  it('keeps a newer preparation owned after Stop and ignores the older handle result', async () => {
    const oldHandle = deferredHandle();
    const newHandle = deferredHandle();
    getHandle.mockReturnValueOnce(oldHandle.promise).mockReturnValueOnce(newHandle.promise);
    renderDetail(project('project-1', []));

    dropOnDetail('project-1');
    expect(document.querySelector('[data-ingest-progress]')?.textContent).toContain(PROJECT_INGEST_PREPARING);
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(document.querySelector('[data-ingest-progress]')).toBeNull();

    dropOnDetail('project-1');
    await act(async () => oldHandle.resolve(null));
    expect(document.querySelector('[data-ingest-progress]')?.textContent).toContain(PROJECT_INGEST_PREPARING);
    expect(ingest).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    await act(async () => newHandle.resolve(null));
    expect(ingest).not.toHaveBeenCalled();
  });

  it('discards prepared drop sources after the shown project changes', async () => {
    const pending = deferredHandle();
    getHandle.mockReturnValue(pending.promise);
    const rendered = renderDetail(project('project-1', []));
    dropOnDetail('project-1');

    const next = project('project-2', []);
    act(() => { useLibraryStore.setState({ projects: [next] }); });
    rendered.rerender(
      <CanvasActionsProvider>
        <HostedAccessGate>
          <TooltipProvider>
            <ProjectDetail onBack={() => undefined} onDialogOpenChange={() => undefined} project={next} />
          </TooltipProvider>
        </HostedAccessGate>
      </CanvasActionsProvider>,
    );
    await act(async () => pending.resolve(null));

    expect(ingest).not.toHaveBeenCalled();
    expect(document.querySelector('[data-project-detail="project-2"] [data-ingest-progress]')).toBeNull();
  });
});


describe('Project Detail notes recovery', () => {
  it('shows the first line of closed Notes and Instructions, and hides it once each is open', () => {
    renderDetail({ ...project('project-1', []), notes: 'Reshoot the blue one\nthen export', brief: { objective: 'White background', keep: [], avoid: [], successChecks: [], updatedAt: 1 } });
    const notes = document.querySelector('[data-project-notes-toggle]')!;
    expect(notes.textContent).toBe('Notes');
    fireEvent.click(notes);
    expect(notes.textContent).toBe('NotesReshoot the blue one');
    const instructions = document.querySelector('[data-project-brief-toggle]')!;
    expect(instructions.textContent).toBe('Instructions for AskWhite background');
    fireEvent.click(instructions);
    expect(instructions.textContent).toBe('Instructions for Ask');
  });

  it('says on the closed Instructions row how many more there are, and that some words are not stored', () => {
    renderDetail({ ...project('project-1', []), brief: { objective: 'White background', keep: ['Labels'], avoid: ['Cropping'], successChecks: [], updatedAt: 1 } });
    const row = document.querySelector('[data-project-brief-toggle]')!;
    expect(row.textContent).toBe('Instructions for AskWhite background+2 more');
    const draft = { objective: 'x', keep: '', avoid: '', successChecks: '' };
    act(() => retainProjectBriefDraft('project-1', draft, 'saving'));
    expect(row.textContent).not.toContain(PROJECT_DETAIL_COPY.instructionsUnsaved);
    act(() => retainProjectBriefDraft('project-1', draft, 'blocked'));
    expect(row.textContent).toContain(PROJECT_DETAIL_COPY.instructionsUnsaved);
    act(() => discardProjectBriefDraft('project-1'));
    expect(row.textContent).not.toContain(PROJECT_DETAIL_COPY.instructionsUnsaved);
  });

  it('names the saved looks that can still be used in a row that opens Looks, and has no row without one', () => {
    const look = (name: string, stale = false) => ({ methodId: name, name, stale });
    const withLooks = (count: number, looks: readonly ReturnType<typeof look>[]) => (
      <CanvasActionsProvider><HostedAccessGate><TooltipProvider><ProjectDetail onBack={() => undefined} onDialogOpenChange={() => undefined}
        project={project('project-1', Array.from({ length: count }, (_, index) => ({ ...versionedDocument(), id: `photo-${index}` })))} waitingInputs={{ looks }} /></TooltipProvider></HostedAccessGate></CanvasActionsProvider>
    );
    const view = render(withLooks(1, [look('White Studio'), look('Grey Card'), look('Old One', true)]));
    const row = () => document.querySelector<HTMLButtonElement>('[data-project-saved-looks] button');
    expect(row()?.textContent).toBe('Saved LooksGrey Card, White Studio');
    // Looks needs three photos; the row says so rather than opening nothing.
    expect(row()?.getAttribute('aria-disabled')).toBe('true');
    expect(row()?.getAttribute('aria-label')).toContain(PROJECT_DETAIL_COPY.methodsNeedsPhotos);
    view.rerender(withLooks(3, [look('White Studio')]));
    expect(row()?.textContent).toBe('Saved LookWhite Studio');
    expect(row()?.getAttribute('aria-disabled')).toBeNull();
    view.rerender(withLooks(3, [look('Old One', true)]));
    expect(row()).toBeNull();
  });

  it('retains a failed edit in the textarea and retries the same bounded draft', async () => {
    const save = vi.fn()
      .mockRejectedValueOnce(new Error('Notes write failed.'))
      .mockImplementationOnce(async (projectId: string, notes: string) => {
        useLibraryStore.setState((state) => ({
          projects: state.projects.map((item) => item.id === projectId ? { ...item, notes } : item),
        }));
      });
    useLibraryStore.setState({ setProjectNotes: save, projects: [project('project-1', [])] });
    renderDetail(project('project-1', []));

    fireEvent.click(document.querySelector('[data-project-notes-toggle]') as Element);
    const notes = screen.getByRole('textbox', { name: 'Project notes' });
    fireEvent.change(notes, { target: { value: 'Keep this draft' } });
    // Saving is said in the header row, so nothing below the field moves while typing.
    const saving = document.querySelector('[data-project-notes-status]')!;
    expect(saving.textContent).toBe(PROJECT_DETAIL_COPY.notesSaving);
    expect(document.querySelector('[data-project-notes-toggle]')?.contains(saving)).toBe(true);
    fireEvent.blur(notes);
    await waitFor(() => expect(document.querySelector('[data-project-notes-status="failed"]')).not.toBeNull());

    expect((notes as HTMLTextAreaElement).value).toBe('Keep this draft');
    expect(document.querySelector('[data-project-notes-status="failed"]')?.textContent).toContain(PROJECT_DETAIL_COPY.notesFailed);
    expect(save).toHaveBeenCalledTimes(1);
    fireEvent.blur(notes);
    expect(save).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: PROJECT_DETAIL_COPY.notesRetry }));
    await waitFor(() => expect(document.querySelector('[data-project-notes-status]')).toBeNull());
    expect(save).toHaveBeenNthCalledWith(2, 'project-1', 'Keep this draft');
    expect(useLibraryStore.getState().projects[0]?.notes).toBe('Keep this draft');
  });
});

describe('Project Detail confirmation recovery', () => {
  it('focuses removal results when the busy confirmation has focused the dialog surface', async () => {
    const copy = PROJECT_DOCUMENT_SELECTION_COPY;
    const shown = project();
    const remaining = project(shown.id, []);
    let finishRemoval!: () => void;
    const pendingRemoval = new Promise<void>(resolve => { finishRemoval = resolve; });
    const remove = vi.fn(async () => {
      await pendingRemoval;
      useLibraryStore.setState({ projects: [remaining] });
      return { status: 'changed' as const, project: remaining };
    });
    useLibraryStore.setState({ projects: [shown], removeDocumentFromProject: remove });
    writeProjectGridView(shown.id, { selected: ['ref-1'], selectionMode: false });
    const user = userEvent.setup();
    render(<CanvasActionsProvider><HostedAccessGate><TooltipProvider><RoutedProjectDetail /></TooltipProvider></HostedAccessGate></CanvasActionsProvider>);

    await user.click(screen.getByRole('button', { name: copy.moreLabel }));
    await user.click(await screen.findByRole('menuitem', { name: copy.remove }));
    const dialog = await screen.findByRole('alertdialog', { name: copy.removeOneTitle });
    const confirm = within(dialog).getByRole<HTMLButtonElement>('button', { name: copy.removeOneTitle });
    await user.click(confirm);
    await waitFor(() => expect(confirm.disabled).toBe(true));
    // Chromium parks focus here when the focused confirm button becomes disabled.
    dialog.focus();
    expect(document.activeElement).toBe(dialog);
    await act(async () => { finishRemoval(); });

    const heading = await screen.findByRole('heading', { name: copy.results });
    expect(screen.queryByRole('button', { name: copy.moreLabel })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(heading));
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: copy.dismiss }));
    await user.keyboard('{Enter}');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: FIRST_RUN_EMPTY_COPY.addPhotos }));
  });

  it('retains the exact document after rejected removal and retries it once', async () => {
    const remove = vi.fn().mockRejectedValueOnce(new Error('Removal write failed.')).mockResolvedValueOnce({ status: 'changed', project: project() });
    useLibraryStore.setState({ removeDocumentFromProject: remove });
    const user = userEvent.setup();
    renderDetail(project());

    await user.click(screen.getByRole('button', { name: PROJECT_GRID_COPY.details('Portrait') }));
    await user.click(screen.getByRole('button', { name: 'Remove Portrait from project' }));
    const confirm = await screen.findByRole('button', { name: PROJECT_DOCUMENT_SELECTION_COPY.removeOneTitle });
    await user.click(confirm);
    expect((await screen.findByRole('alert')).textContent).toContain(PROJECT_DETAIL_COPY.removeDocumentFailed);
    expect(screen.getByRole('alertdialog', { name: PROJECT_DOCUMENT_SELECTION_COPY.removeOneTitle }).textContent).toContain(PROJECT_DOCUMENT_SELECTION_COPY.removeOneBody(project().documents[0]!, { name: 'Portrait project' }));
    expect(remove).toHaveBeenNthCalledWith(1, 'project-1', 'ref-1');

    await user.click(screen.getByRole('button', { name: PROJECT_DOCUMENT_SELECTION_COPY.removeOneTitle }));
    await waitFor(() => expect(screen.queryByRole('alertdialog', { name: PROJECT_DOCUMENT_SELECTION_COPY.removeOneTitle })).toBeNull());
    expect(remove).toHaveBeenNthCalledWith(2, 'project-1', 'ref-1');
  });

  it('omits a badge for an unedited photo and explains how to save its first edit', async () => {
    const user = userEvent.setup();
    renderDetail(project('project-1', [{ ...versionedDocument(), versions: [] }]));
    expect(document.querySelector('[data-project-doc-meta]')?.textContent).not.toMatch(/\bV\d+\b/);
    await user.click(screen.getByRole('button', { name: PROJECT_GRID_COPY.details('Portrait') }));
    await user.click(screen.getByRole('button', { name: 'Versions of Portrait (0)' }));
    expect(screen.getByText(PROJECT_DETAIL_COPY.noEarlierVersions)).toBeTruthy();
    expect(document.querySelectorAll('[data-doc-version], [data-doc-version-original]')).toHaveLength(0);
  });

  it('counts the current head plus every earlier source that the Versions popover lists', async () => {
    const user = userEvent.setup();
    const ref = { ...versionedDocument(), originalHandle: { kind: 'file', name: 'photo.jpg' } as FileSystemFileHandle };
    renderDetail(project('project-1', [ref]));
    await user.click(screen.getByRole('button', { name: PROJECT_GRID_COPY.details('Portrait') }));
    await user.click(screen.getByRole('button', { name: 'Versions of Portrait (3)' }));
    const popover = document.querySelector('[data-doc-versions-popover]');
    const earlierSources = popover?.querySelectorAll('[data-doc-version], [data-doc-version-original]');
    expect(earlierSources).toHaveLength(3);
    expect(document.querySelector('[data-project-doc-meta]')?.textContent).toContain('V4');
  });

  it('shows Original and enables review after the first linked-photo edit', async () => {
    const user = userEvent.setup();
    const ref = { ...versionedDocument(), versions: [], originalHandle: { kind: 'file', name: 'photo.jpg' } as FileSystemFileHandle };
    renderDetail(project('project-1', [ref]));
    await user.click(screen.getByRole('button', { name: PROJECT_GRID_COPY.details('Portrait') }));
    await user.click(screen.getByRole('button', { name: 'Versions of Portrait (1)' }));
    expect(screen.getByText(PROJECT_VERSION_REVIEW_COPY.original, { exact: true })).toBeTruthy();
    expect(screen.getByText(PROJECT_VERSION_REVIEW_COPY.originalMeaning)).toBeTruthy();
    expect(screen.getByRole('button', { name: PROJECT_VERSION_REVIEW_COPY.launch })).not.toHaveProperty('disabled', true);
    expect(document.querySelector('[data-doc-versions-empty]')).toBeNull();
  });

  it('keeps the selected version identity and description after a list update and rejected restore', async () => {
    const restore = vi.fn().mockRejectedValueOnce(new Error('Restore write failed.')).mockResolvedValueOnce({ status: 'changed', project: project() });
    useLibraryStore.setState({ restoreDocumentVersion: restore });
    const user = userEvent.setup();
    const original = project();
    const rendered = renderDetail(original);
    await user.click(screen.getByRole('button', { name: PROJECT_GRID_COPY.details('Portrait') }));
    await user.click(screen.getByRole('button', { name: 'Versions of Portrait (2)' }));
    await user.click(screen.getByRole('button', { name: PROJECT_DETAIL_COPY.restoreVersion(projectVersionDescription(original.documents[0].versions![0], 1, 2)) }));

    const description = projectVersionDescription(original.documents[0].versions![0], 1, 2);
    const body = PROJECT_DETAIL_COPY.restoreVersionBody(description, 'Portrait');
    expect(screen.getByRole('alertdialog', { name: 'Restore Version' }).textContent).toContain(body);

    const updated = project('project-1', [{ ...original.documents[0], versions: [...original.documents[0].versions!].reverse() }]);
    useLibraryStore.setState({ projects: [updated] });
    rendered.rerender(
      <CanvasActionsProvider>
        <HostedAccessGate>
          <TooltipProvider>
            <ProjectDetail onBack={() => undefined} onDialogOpenChange={() => undefined} project={updated} />
          </TooltipProvider>
        </HostedAccessGate>
      </CanvasActionsProvider>,
    );
    expect(screen.getByRole('alertdialog', { name: 'Restore Version' }).textContent).toContain(body);

    await user.click(screen.getByRole('button', { name: 'Restore Version' }));
    expect((await screen.findByRole('alert')).textContent).toContain(PROJECT_DETAIL_COPY.restoreVersionUnconfirmed);
    expect(screen.getByRole('alert').textContent).not.toContain('Restore write failed.');
    expect(restore).toHaveBeenNthCalledWith(1, 'project-1', 'ref-1', 'version-1', expect.objectContaining({
      expectedProjectCreatedAt: original.createdAt, expectedVersionTileDocumentId: original.documents[0].versions![0].tileDocumentId,
    }), expect.any(Function));
    expect(screen.getByRole('alertdialog', { name: 'Restore Version' }).textContent).toContain(body);

    expect(screen.queryByRole('button', { name: PROJECT_DETAIL_COPY.restoreVersionTitle })).toBeNull();
    await user.click(screen.getByRole('button', { name: PROJECT_DETAIL_COPY.restoreVersionView }));
    expect(screen.queryByRole('alertdialog', { name: PROJECT_DETAIL_COPY.restoreVersionTitle })).toBeNull();
    expect(restore).toHaveBeenCalledTimes(1);
    const refreshedDescription = projectVersionDescription(updated.documents[0].versions![1], 2, 2);
    await user.click(screen.getByRole('button', { name: PROJECT_DETAIL_COPY.restoreVersion(refreshedDescription) }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('alertdialog', { name: PROJECT_DETAIL_COPY.restoreVersionTitle }).textContent)
      .toContain(PROJECT_DETAIL_COPY.restoreVersionBody(refreshedDescription, 'Portrait'));
    await user.click(screen.getByRole('button', { name: PROJECT_DETAIL_COPY.restoreVersionTitle }));
    await waitFor(() => expect(screen.queryByRole('alertdialog', { name: PROJECT_DETAIL_COPY.restoreVersionTitle })).toBeNull());
    expect(restore).toHaveBeenNthCalledWith(2, 'project-1', 'ref-1', 'version-1', expect.objectContaining({
      expectedProjectCreatedAt: original.createdAt, expectedVersionTileDocumentId: original.documents[0].versions![0].tileDocumentId,
    }), expect.any(Function));
  });
});

describe('Project Detail fallback picker intent', () => {
  it('ignores a file change without a chooser opening and admits one after Add Photos…', async () => {
    const user = userEvent.setup();
    renderDetail(project('project-1', []));
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(['pixels'], 'portrait.png', { type: 'image/png' });

    fireEvent.change(input, { target: { files: [file] } });
    expect(ingest).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: FIRST_RUN_EMPTY_COPY.addPhotos }));
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => expect(ingest).toHaveBeenCalledTimes(1));
    expect(ingest.mock.calls[0]?.[1]).toBe('project-1');
  });

  it('keeps a project-scoped Add Photos action one click away in the Add menu once the project has photos', async () => {
    const user = userEvent.setup();
    renderDetail(project('project-1', [versionedDocument()]));
    // The empty project's drop-box button is gone; only the 1–2 photo hint line's quiet Add Photos… remains on the page.
    expect(document.querySelector('[data-project-add-photos]')).toBeNull();
    expect(screen.getAllByRole('button', { name: FIRST_RUN_EMPTY_COPY.addPhotos })).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: PROJECT_DETAIL_COPY.add }));
    const addPhotos = await screen.findByRole('menuitem', { name: FIRST_RUN_EMPTY_COPY.addPhotos });
    expect(addPhotos.getAttribute('data-project-add-photos')).toBe('true');
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(['pixels'], 'next-batch.png', { type: 'image/png' });

    await user.click(addPhotos);
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => expect(ingest).toHaveBeenCalledTimes(1));
    expect(ingest.mock.calls[0]?.[1]).toBe('project-1');
  });

  it('rejects a late file selection after the shown project changes', async () => {
    const user = userEvent.setup();
    const rendered = renderDetail(project('project-1', []));
    await user.click(screen.getByRole('button', { name: FIRST_RUN_EMPTY_COPY.addPhotos }));

    const next = project('project-2', []);
    act(() => { useLibraryStore.setState({ projects: [next] }); });
    rendered.rerender(
      <CanvasActionsProvider>
        <HostedAccessGate>
          <TooltipProvider>
            <ProjectDetail onBack={() => undefined} onDialogOpenChange={() => undefined} project={next} />
          </TooltipProvider>
        </HostedAccessGate>
      </CanvasActionsProvider>,
    );
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(['pixels'], 'old.png', { type: 'image/png' })] } });
    expect(ingest).not.toHaveBeenCalled();
  });
});

describe('Project Detail title row and Options', () => {
  it('draws the grid toolbar as ghost controls with no box at rest and the count beside the title', async () => {
    const refs = Array.from({ length: 3 }, (_, index) => ({ ...versionedDocument(), id: `ref-${index + 1}` }));
    const { container } = renderDetail(project('ghost-toolbar', refs));
    const toolbar = container.querySelector<HTMLElement>('[data-project-grid-toolbar]')!;
    const controls = Array.from(toolbar.querySelectorAll<HTMLElement>('button, input, [role="combobox"]'));
    // Eight before By Product moved into the View popover.
    expect(controls.length).toBeGreaterThanOrEqual(7);
    for (const control of controls) {
      // The Sort trigger is the shared Select, whose field fill is overridden to transparent here.
      // The search field is the one visible field here, so its quiet fill stays.
      const classes = control.className.split(/\s+/u).filter(name => !(name === 'bg-input' && (control.classList.contains('!bg-transparent') || control.hasAttribute('data-project-photo-title'))));
      expect(classes.filter(name => ['bg-input', 'bg-action', 'border-border', 'bg-panel-raised'].includes(name)), control.outerHTML.slice(0, 80)).toEqual([]);
    }
    // One filled button on the page once the suggested look has said whether it applies.
    await waitFor(() => expect(container.querySelectorAll('.bg-action')).toHaveLength(1));
    expect(container.querySelector('[data-project-detail-count]')?.textContent).toBe('3 photos');
  });

  it('offers Add Folder after Add Photos in the Add menu on a populated project when folders can be picked', async () => {
    vi.mocked(supportsDirectoryPicker).mockReturnValue(true);
    const user = userEvent.setup();
    renderDetail(project());
    await user.click(screen.getByRole('button', { name: PROJECT_DETAIL_COPY.add }));
    const items = await screen.findAllByRole('menuitem');
    expect(items.map(item => item.getAttribute('aria-label'))).toEqual([FIRST_RUN_EMPTY_COPY.addPhotos, PROJECT_DETAIL_COPY.addFolder]);
    expect(items[1]?.getAttribute('data-project-ingest-add-folder')).toBe('true');
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Project options' }));
    expect(screen.queryByRole('menuitem', { name: PROJECT_DETAIL_COPY.addFolder })).toBeNull();
  });

  it('makes an empty project an obvious drop target, and says where a hovering drag will go', () => {
    const { container } = renderDetail(project('empty-drop', []));
    const empty = container.querySelector<HTMLElement>('[data-project-documents-empty]')!;
    expect(empty.textContent).toContain(PROJECT_DETAIL_COPY.emptyDropTitle);
    expect(empty.textContent).toContain(PROJECT_DETAIL_COPY.emptyDropBody);
    expect(empty.getAttribute('data-project-documents-empty-drop')).toBeNull();
    fireEvent.dragOver(container.querySelector('[data-project-detail="empty-drop"]')!, { dataTransfer: { types: ['Files'] } });
    // The empty box itself lights up and names the project; the pane's floating label would repeat it.
    expect(empty.getAttribute('data-project-documents-empty-drop')).toBe('true');
    expect(empty.textContent).toContain(PROJECT_DETAIL_COPY.dropToAdd('Portrait project'));
    expect(container.querySelector('[data-project-ingest-affordance]')?.textContent).toBe('');
  });

  it('places Add Photos and Add Folder inside the empty project drop box without duplicating them in the header', async () => {
    vi.mocked(supportsDirectoryPicker).mockReturnValue(true);
    const user = userEvent.setup();
    const { container } = renderDetail(project('empty-drop-buttons', []));
    const title = screen.getByRole('textbox', { name: 'Project title' });
    const headerRow = title.parentElement!;
    const empty = container.querySelector<HTMLElement>('[data-project-documents-empty="true"]')!;

    const addPhotos = within(empty).getByRole('button', { name: FIRST_RUN_EMPTY_COPY.addPhotos });
    const addFolder = within(empty).getByRole('button', { name: PROJECT_DETAIL_COPY.addFolder });
    expect(addPhotos.getAttribute('data-project-add-photos')).toBe('true');
    expect(addFolder.getAttribute('data-project-ingest-add-folder')).toBe('true');
    expect(screen.getAllByRole('button', { name: FIRST_RUN_EMPTY_COPY.addPhotos })).toEqual([addPhotos]);
    expect(screen.getAllByRole('button', { name: PROJECT_DETAIL_COPY.addFolder })).toEqual([addFolder]);
    expect(within(headerRow).queryByRole('button', { name: FIRST_RUN_EMPTY_COPY.addPhotos })).toBeNull();
    expect(within(headerRow).queryByRole('button', { name: PROJECT_DETAIL_COPY.addFolder })).toBeNull();
    expect(empty.textContent).not.toContain('above');

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    let opened = 0;
    input.click = () => { opened += 1; };
    await user.click(addPhotos);
    expect(opened).toBe(1);
  });

  it.each([0, 1, 2, 3])('offers the right title-row actions for %i photos', async (count) => {
    const refs = Array.from({ length: count }, (_, index) => ({ ...versionedDocument(), id: `ref-${index + 1}` }));
    const { container } = renderDetail(project(`title-row-${count}`, refs));
    const title = screen.getByRole('textbox', { name: 'Project title' });
    // A populated project folds Add Photos… and Add Folder… into one Add menu in the header;
    // an empty project places Add Photos… as its primary inside the centered drop box.
    const add = screen.getByRole('button', { name: count ? PROJECT_DETAIL_COPY.add : FIRST_RUN_EMPTY_COPY.addPhotos });
    const options = screen.getByRole('button', { name: 'Project options' });
    const back = screen.getByRole('button', { name: 'All Projects' });
    const resume = screen.queryByRole('button', { name: PROJECT_CONTEXT_RETURN_COPY.continue });
    const exportPhotos = container.querySelector<HTMLButtonElement>('[data-project-export-photos]');
    const methods = container.querySelector<HTMLButtonElement>('[data-project-methods-open]');
    // Agentic builds end the row with the image engine status; it is not one of the project's own actions.
    const row = Array.from(title.parentElement!.querySelectorAll('button, input')).filter(
      element => [back, title, add, resume, exportPhotos, methods, options].includes(element as HTMLButtonElement),
    );

    expect(row).toEqual(count ? [back, title, add, exportPhotos, methods, options] : [back, title, options]);
    if (count === 0) {
      expect(container.querySelector('[data-project-documents-empty="true"]')?.contains(add)).toBe(true);
    }
    expect(resume).toBeNull();
    expect(container.querySelector('[data-project-automation-open]')).toBeNull();
    // Three photos and no look: the band's own Looks… holds the filled button until the suggested look takes it, and
    // the header never flashes filled while the suggestion finds out whether it applies. Fewer photos: Looks… (or
    // empty drop box's Add Photos…) keeps it.
    const bandLooks = container.querySelector('[data-catalogue-band-primary="open-looks"]');
    expect(Array.from(container.querySelectorAll('.bg-action'))).toEqual(count === 3 ? [bandLooks] : [count ? methods : add]);
    if (count === 3) expect(bandLooks).not.toBeNull();
    if (count === 3) await waitFor(() => expect(container.querySelectorAll('.bg-action')).toHaveLength(1));
    if (count > 0 && count < 3) {
      expect(methods?.getAttribute('aria-label')).toBe(refusedProjectControlName(PROJECT_LOOKS_LAUNCH, PROJECT_DETAIL_COPY.methodsNeedsPhotos));
      expect(methods?.getAttribute('aria-disabled')).toBe('true');
      expect(methods?.disabled).toBe(false);
      fireEvent.keyDown(methods!, { key: 'Enter' });
      fireEvent.click(methods!);
      expect(screen.queryByRole('dialog')).toBeNull();
    }
    if (count === 3) {
      expect(methods?.getAttribute('aria-label')).toBe(PROJECT_LOOKS_LAUNCH);
      expect(methods?.getAttribute('aria-disabled')).toBeNull();
    }
  });

  it.each([0, 2])('keeps Watch Folder… and Schedule… with the other runs in ⋯, before Project Activity…, for %i photos and opens them from there', async (count) => {
    installPlatformHost({ ...webPlatformHost, folders: { pick: vi.fn() } as never, background: { hold: vi.fn(), release: vi.fn() } as never });
    try {
      const refs = Array.from({ length: count }, (_, index) => ({ ...versionedDocument(), id: `ref-${index + 1}` }));
      renderDetail(project(`unattended-menu-${count}`, refs));
      // Off and nothing waiting: neither shows in the header.
      expect(screen.queryByRole('button', { name: HOT_FOLDER_COPY.launch })).toBeNull();
      expect(screen.queryByRole('button', { name: SCHEDULE_RUN_COPY.launch })).toBeNull();
      const user = userEvent.setup();
      const options = screen.getByRole('button', { name: 'Project options' });
      await user.click(options);
      const watch = await screen.findByRole('menuitem', { name: HOT_FOLDER_COPY.launch });
      const schedule = screen.getByRole('menuitem', { name: SCHEDULE_RUN_COPY.launch });
      const history = screen.getByRole('menuitem', { name: PROJECT_DETAIL_COPY.recipeHistory });
      expect(watch.previousElementSibling?.hasAttribute('data-project-run-automation')).toBe(true);
      expect(watch.nextElementSibling).toBe(schedule);
      expect(schedule.nextElementSibling).toBe(history);
      expect(history.nextElementSibling?.getAttribute('role')).toBe('separator');
      await user.click(watch);
      expect((await screen.findByRole('dialog', { name: HOT_FOLDER_COPY.title })).textContent).toContain(HOT_FOLDER_COPY.title);
      await user.keyboard('{Escape}');
      await waitFor(() => expect(document.activeElement).toBe(options));
      await user.click(options);
      await user.click(await screen.findByRole('menuitem', { name: SCHEDULE_RUN_COPY.launch }));
      expect(await screen.findByRole('dialog', { name: SCHEDULE_RUN_COPY.title })).toBeTruthy();
      await user.keyboard('{Escape}');
      await waitFor(() => expect(document.activeElement).toBe(options));
    } finally {
      installPlatformHost(webPlatformHost);
    }
  });

  it('opens recipes from the menu with only the selected photos', async () => {
    const user = userEvent.setup();
    const shown = project('recipe-selection', [versionedDocument(), { ...versionedDocument(), id: 'ref-2' }]);
    renderDetail(shown);
    await user.click(document.querySelector<HTMLButtonElement>('[data-project-photo-target="ref-2"]')!);
    await user.click(screen.getByRole('button', { name: 'Project options' }));
    const run = await screen.findByRole('menuitem', { name: PROJECT_DETAIL_COPY.runRecipe });
    expect(run.getAttribute('data-project-automation-open')).toBe('true');
    // Both rows run saved steps on these photos; each says what it does with the results.
    const described = (item: HTMLElement) => document.getElementById(item.getAttribute('aria-describedby') ?? '')?.textContent;
    expect(described(run)).toBe('Saves a new version of each photo it changes, as it runs');
    expect(described(screen.getByRole('menuitem', { name: 'Run Automation…' }))).toBe('You review the results; no photo is saved until you export');
    await user.click(run);
    expect(useLibraryStore.getState().projectAutomationProjectId).toBe(shown.id);
    expect(projectPhotoSelection(shown.id)).toEqual(['ref-2']);
  });

  it('opens Recipe History for the project even when its photo grid is empty', async () => {
    const shown = project('recipe-history-project', []);
    renderDetail(shown);
    const user = userEvent.setup();
    const request = vi.fn();
    window.addEventListener('gimpshop:open-automation-jobs', request, { once: true });
    try {
      await user.click(screen.getByRole('button', { name: 'Project options' }));
      await user.click(screen.getByRole('menuitem', { name: PROJECT_DETAIL_COPY.recipeHistory }));
      expect(request).toHaveBeenCalledWith(expect.objectContaining({
        detail: { opener: 'recipe-history', projectId: shown.id },
      }));
      expect(useLibraryStore.getState().projectAutomationProjectId).toBeNull();
    } finally {
      window.removeEventListener('gimpshop:open-automation-jobs', request);
    }
  });

  it.each([false, true])('refuses the recipe menu action on an empty or ingesting project (ingesting: %s)', async (ingesting) => {
    const user = userEvent.setup();
    const pending = deferredHandle();
    getHandle.mockReturnValueOnce(pending.promise);
    renderDetail(project('project-1', ingesting ? [versionedDocument()] : []));
    if (ingesting) dropOnDetail('project-1');
    await user.click(screen.getByRole('button', { name: 'Project options' }));
    const reason = ingesting ? PROJECT_DETAIL_COPY.recipeIngestBusy : PROJECT_DETAIL_COPY.recipeNeedsPhotos;
    const run = screen.getByRole('menuitem', { name: refusedProjectControlName(PROJECT_DETAIL_COPY.runRecipe, reason) });
    expect(run.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(run);
    expect(useLibraryStore.getState().projectAutomationProjectId).toBeNull();
    if (ingesting) {
      await user.keyboard('{Escape}');
      fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
      await act(async () => pending.resolve(null));
    }
  });

  it('shows saved assistant context only for the project that has records and opens it for inspection', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    const user = userEvent.setup();
    const empty = project('empty-context', []);
    const saved = project('saved-context', []);
    try {
      await saveProject(empty);
      await saveProject(saved);
      const choice = 'Keep the neutral background';
      expect(await saveProjectContextRecordV1({
        id: 'choice', projectId: saved.id, assignmentId: null, expectedProjectRevision: 1, expectedRevision: null,
        payload: { version: 'project-context-payload-v1', kind: 'unresolved-choice', scope: 'project', text: choice, reference: null, status: 'unresolved' },
      })).toMatchObject({ code: 'saved' });
      const emptyView = renderDetail(empty);
      const loadContext = vi.spyOn(await import('@/lib/library/creativeContinuityDb'), 'loadProjectContextV1');
      await user.click(screen.getByRole('button', { name: 'Project options' }));
      await waitFor(() => expect(loadContext).toHaveBeenCalledWith(empty.id));
      await act(async () => { await loadContext.mock.results[0]?.value; });
      expect(screen.queryByText(PROJECT_CONTEXT_RETURN_COPY.title)).toBeNull();
      emptyView.unmount();

      renderDetail(saved);
      const pendingBefore = useProjectContextHandoffStore.getState().pending;
      expect(screen.queryByText(PROJECT_CONTEXT_RETURN_COPY.title)).toBeNull();
      await user.click(screen.getByRole('button', { name: 'Project options' }));
      await user.click(await screen.findByRole('menuitem', { name: PROJECT_CONTEXT_RETURN_COPY.title }));
      expect(await screen.findByText(new RegExp(choice, 'u'))).toBeTruthy();
      expect(await loadProjectContextV1(saved.id)).toMatchObject({ code: 'ready', records: [{ payload: { text: choice } }] });
      expect(useProjectContextHandoffStore.getState().pending).toBe(pendingBefore);
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    }
  });
});

describe('Project Detail entry focus ownership', () => {
  it('moves from the canvas fallback into the project after creation', () => {
    const frames = controlledAnimationFrames();
    const workspace = document.createElement('section');
    workspace.id = 'canvas-workspace';
    workspace.tabIndex = -1;
    document.body.append(workspace);
    const view = renderDetail(project('project-1', []));
    try {
      workspace.append(view.container);
      workspace.focus();
      frames.flush();
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'All Projects' }));
    } finally {
      view.unmount();
      workspace.remove();
      frames.restore();
    }
  });

  it('moves from the restored Projects rail to Add Photos in a newly created project', () => {
    const frames = controlledAnimationFrames();
    const hub = document.createElement('section');
    hub.id = 'project-hub';
    const rail = document.createElement('button');
    rail.dataset.hubSectionFocus = 'projects';
    hub.append(rail);
    document.body.append(hub);
    const view = renderDetail(project('project-1', []), undefined, false, true);
    try {
      hub.append(view.container);
      rail.focus();
      frames.flush();
      // Its one next step, not the way out.
      expect(document.activeElement).toBe(document.querySelector('[data-project-add-photos]'));
    } finally {
      view.unmount();
      hub.remove();
      frames.restore();
    }
  });

  it('keeps the title out of entry focus and lets Tab reach its editable field', async () => {
    const user = userEvent.setup();
    const frames = controlledAnimationFrames();
    const view = renderDetail(project('project-1', []));
    try {
      const title = screen.getByRole('textbox', { name: 'Project title' });
      frames.flush();
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'All Projects' }));
      await user.tab();
      expect(document.activeElement).toBe(title);
      await user.keyboard(' updated');
      expect((title as HTMLInputElement).value).toContain('updated');
    } finally {
      view.unmount();
      frames.restore();
    }
  });

  it('preserves a connected Jobs launcher through a detail remount and its pending frame', () => {
    const frames = controlledAnimationFrames();
    const launcher = document.createElement('button');
    launcher.textContent = 'Jobs';
    document.body.append(launcher);
    let view = renderDetail(project('project-1', []));
    try {
      frames.flush();
      view.unmount();
      launcher.focus();
      view = renderDetail(project('project-1', []));
      expect(document.activeElement).toBe(launcher);
      frames.flush();
      expect(document.activeElement).toBe(launcher);
    } finally {
      view.unmount();
      launcher.remove();
      frames.restore();
    }
  });

  it('preserves focus inside a connected dialog while the detail frame settles', () => {
    const frames = controlledAnimationFrames();
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    const input = document.createElement('input');
    dialog.append(input);
    document.body.append(dialog);
    const view = renderDetail(project('project-1', []));
    try {
      input.focus();
      frames.flush();
      expect(document.activeElement).toBe(input);
    } finally {
      view.unmount();
      dialog.remove();
      frames.restore();
    }
  });

  it('preserves Jobs restoration that happens after detail mount but before its frame', () => {
    const frames = controlledAnimationFrames();
    const dialogInput = document.createElement('input');
    const launcher = document.createElement('button');
    launcher.textContent = 'Jobs';
    document.body.append(dialogInput, launcher);
    dialogInput.focus();
    const view = renderDetail(project('project-1', []));
    try {
      launcher.focus();
      frames.flush();
      expect(document.activeElement).toBe(launcher);
    } finally {
      view.unmount();
      dialogInput.remove();
      launcher.remove();
      frames.restore();
    }
  });

  it('does not take focus from a deliberately focused Hub rail', () => {
    const frames = controlledAnimationFrames();
    const rail = document.createElement('button');
    rail.textContent = 'Projects';
    document.body.append(rail);
    const view = renderDetail(project('project-1', []));
    try {
      rail.focus();
      frames.flush();
      expect(document.activeElement).toBe(rail);
    } finally {
      view.unmount();
      rail.remove();
      frames.restore();
    }
  });

  it('cancels pending entry focus when the detail unmounts', () => {
    const frames = controlledAnimationFrames();
    const view = renderDetail(project('project-1', []));
    try {
      expect(frames.pending()).toBeGreaterThan(0);
      view.unmount();
      expect(frames.pending()).toBe(0);
    } finally {
      view.unmount();
      frames.restore();
    }
  });

  it('guards beforeunload while a detail bulk import is active and clears once it settles', async () => {
    const fireBeforeUnload = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event;
    };
    const handle = deferredHandle();
    let finishIngest!: (result: IngestSummary) => void;
    const ingestDone = new Promise<IngestSummary>((resolve) => { finishIngest = resolve; });
    getHandle.mockReturnValueOnce(handle.promise);
    ingest.mockReturnValueOnce(ingestDone);

    renderDetail(project('project-1', []));
    expect(fireBeforeUnload().defaultPrevented).toBe(false);

    dropOnDetail('project-1');
    await waitFor(() => expect(getHandle).toHaveBeenCalledTimes(1));
    expect(fireBeforeUnload().defaultPrevented).toBe(true);

    await act(async () => handle.resolve(null));
    await waitFor(() => expect(ingest).toHaveBeenCalledTimes(1));
    expect(fireBeforeUnload().defaultPrevented).toBe(true);

    await act(async () => finishIngest({ added: 1, skipped: [], total: 1, stopped: false }));
    await waitFor(() => expect(fireBeforeUnload().defaultPrevented).toBe(false));
  });

  it('disarms beforeunload if a detail bulk import rejects or the detail view unmounts mid-import', async () => {
    const fireBeforeUnload = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    let failIngest!: (reason: unknown) => void;
    const failingIngest = new Promise<IngestSummary>((_resolve, reject) => { failIngest = reject; });
    getHandle.mockResolvedValueOnce(null);
    ingest.mockReturnValueOnce(failingIngest);

    const view = renderDetail(project('project-1', []));
    dropOnDetail('project-1');
    await waitFor(() => expect(ingest).toHaveBeenCalledTimes(1));
    expect(fireBeforeUnload()).toBe(true);

    await act(async () => failIngest(new Error('Disk error')));
    await waitFor(() => expect(fireBeforeUnload()).toBe(false));

    // Unmounting mid-import must also disarm beforeunload cleanly.
    const hangingHandle = deferredHandle();
    getHandle.mockReturnValueOnce(hangingHandle.promise);
    dropOnDetail('project-1');
    await waitFor(() => expect(fireBeforeUnload()).toBe(true));

    view.unmount();
    expect(fireBeforeUnload()).toBe(false);
  });
});


