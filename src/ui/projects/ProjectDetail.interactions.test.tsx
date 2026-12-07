// @vitest-environment jsdom
import { Fragment, StrictMode, useEffect } from 'react';
import { requestProjectVersionInspection } from './projectVersionInspectionRequest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { loadProjectContextV1, saveProjectContextRecordV1 } from '@/lib/library/creativeContinuityDb';
import { loadProjectStrict, mutateProject, saveProject } from '@/lib/library/libraryDb';
import type { BatchExportPlanEntry } from '@/lib/library/batchExport';
import * as batchExportSettings from '@/lib/library/batchExportSettings';
import * as photoNames from '@/lib/library/projectPhotoNames';
import { projectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import { useProjectContextHandoffStore } from '@/lib/shell/projectContextHandoff';
import type { IngestSummary } from '@/lib/library/bulkIngest';
import { browserStoragePersisted, estimateBrowserStorage, storageMeterMeta } from '@/lib/library/storageUsage';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { getHandleFromDataTransferItem, supportsDirectoryPicker } from '@/lib/platform/fsAccess';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { PROJECT_METHOD_JOB_KIND } from '@/lib/automation/project/jobs/projectMethodTypes';
import { publishAutomationJobCoordinator } from '@/automationRuntime/automationJobCoordinatorStore';
import { PROJECT_METHODS_COPY } from '@/ui/projects/project-methods-lazy/projectMethodsCopy';
import type { AutomationJobItem, AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useEditorStore } from '@/state/editorStore';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { getProjectSyncBackend, registerProjectSyncBackend, useLibraryStore } from '@/state/libraryStore';
import { CanvasActionsProvider, useCanvasActionsRegistry, type CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { HostedAccessGate } from '@/ui/hosted/HostedAccessGate';
import { TooltipProvider } from '@/ui/primitives';
import { registerExportDepartureGuard } from './exportDepartureGuard';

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

import { FIRST_RUN_EMPTY_COPY } from '@/lib/shell/firstRunEmptyCopy';
import { ingestFilesToProject } from '@/lib/library/bulkIngest';
import { readProjectGridView, writeProjectGridView } from './projectGridViewState';
import { sortDocuments } from './browserModel';
import { EMPTY_PROJECT_PHOTO_QUERY } from './projectPhotoQueryModel';
import { PROJECT_PHOTO_QUERY_COPY } from './projectPhotoQueryCopy';
import { PROJECT_BATCH_EXPORT_COPY } from './projectBatchExportCopy';
import { BATCH_EXPORT_REVIEW_COPY } from './batch-export-review-lazy/batchExportReviewCopy';
import * as batchExportDelivery from './batch-export-review-lazy/batchExportDelivery';
import { recordFix } from './projectMethodFixes';
import { PROJECT_VERSION_REVIEW_COPY } from './projectVersionReviewCopy';
import { PROJECT_GRID_COPY } from './projectGridCopy';
import { PRODUCT_FAMILY_COPY } from './families-lazy/productFamilyCopy';
import { PROJECT_OPEN_SESSION_COPY } from './projectOpenSessionCopy';
import { PROJECT_SOURCE_RECOVERY_COPY } from './projectSourceRecoveryCopy';
import { PROJECT_DETAIL_COPY, PROJECT_DOCUMENT_SELECTION_COPY, PROJECT_FOOTER_COPY as FOOTER_COPY, projectVersionDescription } from './projectDetailCopy';
import { PROJECT_INGEST_PREPARING, PROJECT_INGEST_STOPPING, projectIngestScanning } from './folderScanCopy';
import { ProjectDetail } from './ProjectDetail';
import { PROJECT_METHODS_LAUNCH, PROJECT_METHODS_LAUNCH_HINT, requestProjectMethodReview, rememberProjectMethodsFlow, takeProjectMethodReturn } from './projectMethodsRequest';
import { PROJECT_SELECTION_INSPECTOR_COPY } from './projectDocumentSelectionInspectorCopy';
import { discardProjectNotesDraft } from './projectNotesDraftSession';
import { PROJECT_CONTEXT_RETURN_COPY } from './projectContextReturnCopy';
import { refusedProjectControlName } from './refusedProjectControlCopy';
import type { ProjectMethodsDialogProps } from './project-methods-lazy/ProjectMethodsDialog';

import { PROJECT_METHOD_GROUP_DECISION_COPY as GROUP_COPY } from './project-methods-lazy/projectMethodGroupDecisionCopy';
import { HAND_BUILT_DEFAULTS, handBuiltMethodVersion } from './project-methods-lazy/projectMethodHandBuilt';
import * as selectionPort from './useProjectDocumentSelection';
import * as projectDocuments from '@/lib/library/projectDocuments';
import * as exportEncoder from '@/lib/export/encode';
import { createDocument } from '@/model/Document';
import { forgetProjectDocumentLink, projectDocumentLink, rememberProjectDocumentLink } from './projectDocumentLinkage';
import { createProjectMethodGroupDecisions } from './project-methods-lazy/projectMethodGroupDecisions';

let repeatReviewedExportIds = false;
let reviewedExportClaim: { kept: readonly string[]; originals: readonly string[] } | null = null;
let exportKeptFixture: { projectId: string; ids: readonly string[]; cards?: readonly string[] } | null = null;
vi.mock('@/ui/projects/project-methods-lazy/ProjectMethodsDialog', async importOriginal => {
  const actual = await importOriginal<typeof import('./project-methods-lazy/ProjectMethodsDialog')>();
  return {
    ...actual,
    ProjectMethodsDialog: (props: ProjectMethodsDialogProps) => {
      const fixture = exportKeptFixture;
      if (fixture?.projectId !== props.project.id) {
        const claim = reviewedExportClaim;
        return <><actual.ProjectMethodsDialog {...props} onExportReviewed={repeatReviewedExportIds && props.onExportReviewed ?
          (kept, originals, name, transparent) => props.onExportReviewed?.([...kept, ...kept], [...originals, ...originals], name, transparent)
          : props.onExportReviewed} />
          {claim ? <button type="button" onClick={() => props.onExportReviewed?.(claim.kept, claim.originals, 'White Catalogue', false)}>
            Submit export claim
          </button> : null}
        </>;
      }
      const slot = fixture.cards ? takeProjectMethodReturn(props.project.id, props.reviewJobId ?? null) : null;
      return <>
        {fixture.cards?.map(id => <div data-project-method-result={id} key={id} role="group" aria-label={`card ${id}`} tabIndex={0} />)}
        {fixture.cards ? <output data-testid="review-return">{props.reviewJobId}:{slot?.afterRefId ?? 'none'}</output> : null}
        <button type="button" onClick={() => props.onExportKept?.(fixture.ids, 'White Catalogue', false)}>
          {PROJECT_METHODS_COPY.exportKept}
        </button>
      </>;
    },
  };
});

/** Rename, colour, delete and the secondary actions live in the page's one Project options menu. */
async function chooseProjectOption(user: ReturnType<typeof userEvent.setup>, name: string): Promise<void> {
  await user.click(screen.getByRole('button', { name: 'Project options' }));
  await user.click(await screen.findByRole('menuitem', { name }));
}

const initialLibrary = useLibraryStore.getState();
const initialJobs = useAutomationJobsStore.getState();
const initialEditor = useEditorStore.getState();
const initialAsk = useAgentWorkspaceStore.getState();
const ingest = vi.mocked(ingestFilesToProject);
const getHandle = vi.mocked(getHandleFromDataTransferItem);

function deferredHandle() {
  let resolve!: (handle: FileSystemFileHandle | FileSystemDirectoryHandle | null) => void;
  const promise = new Promise<FileSystemFileHandle | FileSystemDirectoryHandle | null>((settle) => { resolve = settle; });
  return { promise, resolve };
}

function dropOnDetail(projectId: string): void {
  const target = document.querySelector(`[data-project-detail="${projectId}"]`);
  expect(target).not.toBeNull();
  fireEvent.drop(target as Element, {
    dataTransfer: {
      files: [new File(['pixels'], 'portrait.png', { type: 'image/png' })],
      items: [{ kind: 'file' }],
      types: ['Files'],
    },
  });
}

function versionedDocument(): LibraryDocumentRef {
  return {
    id: 'ref-1', title: 'Portrait', width: 8, height: 8, layerCount: 1,
    thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: 'head' },
    versions: [
      { id: 'version-1', tileDocumentId: 'tile-1', savedAt: 1_000, estimatedBytes: 64, revisionAtSave: 1, title: 'First state' },
      { id: 'version-2', tileDocumentId: 'tile-2', savedAt: 1_000, estimatedBytes: 64, revisionAtSave: 2, title: 'Second state' },
    ],
  };
}

function project(id = 'project-1', documents: LibraryDocumentRef[] = [versionedDocument()]): LibraryProject {
  return { id, name: 'Portrait project', createdAt: 1, updatedAt: 1, documents };
}

function InstallActions({ actions }: { actions: CanvasActions }) {
  const { setActions } = useCanvasActionsRegistry();
  useEffect(() => { setActions(actions); }, [actions, setActions]);
  return null;
}

function renderDetail(shown: LibraryProject, actions?: CanvasActions, strict = false, focusAfterCreation = false) {
  const Mode = strict ? StrictMode : Fragment;
  return render(
    <Mode><CanvasActionsProvider>
      {actions ? <InstallActions actions={actions} /> : null}
      <HostedAccessGate>
        <TooltipProvider>
          <ProjectDetail focusAfterCreation={focusAfterCreation} onBack={() => undefined} onDialogOpenChange={() => undefined} project={shown} />
        </TooltipProvider>
      </HostedAccessGate>
    </CanvasActionsProvider></Mode>,
  );
}

function RoutedProjectDetail() {
  const shown = useLibraryStore(state => state.projects.find(item => item.id === state.hubProjectId));
  const selectProject = useLibraryStore(state => state.selectHubProject);
  return shown ? <ProjectDetail onBack={() => selectProject(null)} onDialogOpenChange={() => undefined} project={shown} /> : null;
}

function controlledAnimationFrames() {
  const pending = new Map<number, FrameRequestCallback>();
  let nextId = 0;
  const request = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    const id = ++nextId;
    pending.set(id, callback);
    return id;
  });
  const cancel = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
    pending.delete(id);
  });
  return {
    flush: () => {
      const callbacks = [...pending.values()];
      pending.clear();
      act(() => {
        for (const callback of callbacks) callback(performance.now());
      });
    },
    pending: () => pending.size,
    restore: () => {
      request.mockRestore();
      cancel.mockRestore();
    },
  };
}

beforeEach(() => {
  publishAutomationJobCoordinator({
    submitProjectBatch: vi.fn(), runAiTreatmentCanary: vi.fn(), requestJobControl: vi.fn(),
    setJobPinned: vi.fn(), setJobNotBefore: vi.fn(), markJobReviewed: vi.fn(), submitProjectMethod: vi.fn(),
    runner: { capability: { available: true, mode: 'test-fifo' }, latestPumpFailure: null },
  });
  discardProjectNotesDraft('project-1');
  discardProjectNotesDraft('project-2');
  localStorage.clear();
  Element.prototype.scrollIntoView = vi.fn();
  ingest.mockClear();
  getHandle.mockReset();
  vi.mocked(supportsDirectoryPicker).mockReturnValue(false);
  useEditorStore.setState({ hubOpen: true });
  useLibraryStore.setState({ projects: [project()], hubSection: 'projects', hubProjectId: 'project-1', cullRequest: null, projectAutomationProjectId: null });
});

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
    expect(screen.queryByRole('slider', { name: PROJECT_GRID_COPY.size })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: PROJECT_GRID_COPY.square })).toBeNull();
    const viewButton = screen.getByRole('button', { name: PROJECT_GRID_COPY.view });
    await user.click(viewButton);
    const view = within(screen.getByRole('dialog', { name: PROJECT_GRID_COPY.view }));
    fireEvent.change(view.getByRole('slider', { name: PROJECT_GRID_COPY.size }), { target: { value: '2' } });
    await user.click(view.getByRole('checkbox', { name: PROJECT_GRID_COPY.square }));
    expect(readProjectGridView(shown.id)).toMatchObject({ size: 2, square: true });
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: PROJECT_GRID_COPY.view })).toBeNull();
    expect(document.activeElement).toBe(viewButton);

    current.unmount();
    renderDetail(shown);
    await user.click(screen.getByRole('button', { name: PROJECT_GRID_COPY.view }));
    const restored = within(screen.getByRole('dialog', { name: PROJECT_GRID_COPY.view }));
    expect((restored.getByRole('slider', { name: PROJECT_GRID_COPY.size }) as HTMLInputElement).value).toBe('2');
    expect((restored.getByRole('checkbox', { name: PROJECT_GRID_COPY.square }) as HTMLInputElement).checked).toBe(true);
  });

  it('shows the shortcut hints on hover, focus and activation', async () => {
    const user = userEvent.setup();
    renderDetail(project());
    const shortcuts = screen.getByRole('button', { name: PROJECT_GRID_COPY.shortcuts });
    const tips = () => screen.findByRole('tooltip', { name: PROJECT_GRID_COPY.keyboard });
    expect(screen.queryByText(PROJECT_GRID_COPY.keyboard)).toBeNull();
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
    for (const label of [FOOTER_COPY.layers, FOOTER_COPY.megapixels, FOOTER_COPY.created, FOOTER_COPY.lastOpened, FOOTER_COPY.timesOpened]) {
      expect(footer.getByText(label)).toBeTruthy();
    }
    expect(await footer.findByText(FOOTER_COPY.storageUsage(meter.usageLabel, meter.quotaLabel))).toBeTruthy();
    expect(footer.getByText(FOOTER_COPY.browserStorage)).toBeTruthy();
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
    { usageBytes: 100, quotaBytes: 1000, persisted: false },
  ])('surfaces storage when usage is $usageBytes of $quotaBytes and persistence is $persisted', async ({ usageBytes, quotaBytes, persisted }) => {
    vi.mocked(estimateBrowserStorage).mockResolvedValueOnce({ usageBytes, quotaBytes });
    vi.mocked(browserStoragePersisted).mockResolvedValueOnce(persisted);
    renderDetail(project());
    const footer = within(screen.getByRole('region', { name: FOOTER_COPY.region }));
    expect(await footer.findByRole('group', { name: storageMeterMeta(usageBytes, quotaBytes).ariaLabel })).toBeTruthy();
    expect(footer.getByRole('button', { name: FOOTER_COPY.details }).getAttribute('aria-expanded')).toBe('false');
    expect(Boolean(footer.queryByText(FOOTER_COPY.storageEviction))).toBe(!persisted);
  });

  it('shows the eviction notice when a storage estimate is unavailable', async () => {
    vi.mocked(browserStoragePersisted).mockResolvedValueOnce(false);
    renderDetail(project());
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
      fireEvent.click(screen.getByRole('button', { name: 'Back to all projects' }));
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
    await chooseProjectOption(user, PROJECT_DETAIL_COPY.addFiles);
    fireEvent.change(input, { target: { files: [new File(['pixels'], 'portrait.png', { type: 'image/png' })] } });
    await waitFor(() => expect(ingest).toHaveBeenCalledTimes(1));

    const options = ingest.mock.calls[0]?.[3];
    expect(options?.signal?.aborted).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(options?.signal?.aborted).toBe(true);
    expect(document.querySelector('[data-ingest-progress]')?.textContent).toContain(PROJECT_INGEST_STOPPING);
    expect(screen.getByRole('button', { name: 'Stop' }).hasAttribute('disabled')).toBe(true);

    await act(async () => resolveIngest({ added: 1, skipped: [], total: 1, stopped: true }));
    expect(document.querySelector('[data-ingest-progress]')).toBeNull();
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

afterEach(() => {
  cleanup();
  publishAutomationJobCoordinator(null);
  discardProjectNotesDraft('project-1');
  discardProjectNotesDraft('project-2');
  useLibraryStore.setState(initialLibrary);
  useAutomationJobsStore.setState(initialJobs);
  useEditorStore.setState(initialEditor);
  useAgentWorkspaceStore.setState(initialAsk);
});

describe('Project Detail notes recovery', () => {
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
    expect(screen.getByRole('alertdialog', { name: PROJECT_DOCUMENT_SELECTION_COPY.removeOneTitle }).textContent).toContain(PROJECT_DOCUMENT_SELECTION_COPY.removeOneBody('Portrait', 'Portrait project'));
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
  it('ignores a file change without a chooser opening and admits one after Add Files', async () => {
    const user = userEvent.setup();
    renderDetail(project('project-1', []));
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(['pixels'], 'portrait.png', { type: 'image/png' });

    fireEvent.change(input, { target: { files: [file] } });
    expect(ingest).not.toHaveBeenCalled();

    await chooseProjectOption(user, PROJECT_DETAIL_COPY.addFiles);
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => expect(ingest).toHaveBeenCalledTimes(1));
    expect(ingest.mock.calls[0]?.[1]).toBe('project-1');
  });

  it('keeps a project-scoped Add Photos action one click away in the Add menu once the project has photos', async () => {
    const user = userEvent.setup();
    renderDetail(project('project-1', [versionedDocument()]));
    expect(screen.queryByRole('button', { name: FIRST_RUN_EMPTY_COPY.addPhotos })).toBeNull();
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
    await chooseProjectOption(user, PROJECT_DETAIL_COPY.addFiles);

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
  it('draws the grid toolbar as ghost controls with no box at rest and the count beside the title', () => {
    const refs = Array.from({ length: 3 }, (_, index) => ({ ...versionedDocument(), id: `ref-${index + 1}` }));
    const { container } = renderDetail(project('ghost-toolbar', refs));
    const toolbar = container.querySelector<HTMLElement>('[data-project-grid-toolbar]')!;
    const controls = Array.from(toolbar.querySelectorAll<HTMLElement>('button, input, [role="combobox"]'));
    expect(controls.length).toBeGreaterThanOrEqual(8);
    for (const control of controls) {
      // The Sort trigger is the shared Select, whose field fill is overridden to transparent here.
      // The search field is the one visible field here, so its quiet fill stays.
      const classes = control.className.split(/\s+/u).filter(name => !(name === 'bg-input' && (control.classList.contains('!bg-transparent') || control.hasAttribute('data-project-photo-title'))));
      expect(classes.filter(name => ['bg-input', 'bg-action', 'border-border', 'bg-panel-raised'].includes(name)), control.outerHTML.slice(0, 80)).toEqual([]);
    }
    expect(container.querySelectorAll('.bg-action')).toHaveLength(1);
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

  it.each([0, 1, 2, 3])('offers the right title-row actions for %i photos', (count) => {
    const refs = Array.from({ length: count }, (_, index) => ({ ...versionedDocument(), id: `ref-${index + 1}` }));
    const { container } = renderDetail(project(`title-row-${count}`, refs));
    const title = screen.getByRole('textbox', { name: 'Project title' });
    // A populated project folds Add Photos… and Add Folder… into one Add menu; an empty one keeps Add Photos… as its primary.
    const add = screen.getByRole('button', { name: count ? PROJECT_DETAIL_COPY.add : FIRST_RUN_EMPTY_COPY.addPhotos });
    const options = screen.getByRole('button', { name: 'Project options' });
    const back = screen.getByRole('button', { name: 'Back to all projects' });
    const resume = screen.queryByRole('button', { name: PROJECT_CONTEXT_RETURN_COPY.continue });
    const exportPhotos = container.querySelector<HTMLButtonElement>('[data-project-export-photos]');
    const methods = container.querySelector<HTMLButtonElement>('[data-project-methods-open]');
    // Agentic builds end the row with the image engine status; it is not one of the project's own actions.
    const row = Array.from(title.parentElement!.querySelectorAll('button, input')).filter(
      element => [back, title, add, resume, exportPhotos, methods, options].includes(element as HTMLButtonElement),
    );

    expect(row).toEqual(count ? [back, title, add, exportPhotos, methods, options] : [back, title, add, options]);
    expect(resume).toBeNull();
    expect(container.querySelector('[data-project-automation-open]')).toBeNull();
    expect(row.filter(element => element.classList.contains('bg-action'))).toEqual([count ? methods : add]);
    if (count > 0 && count < 3) {
      expect(methods?.getAttribute('aria-label')).toBe(refusedProjectControlName(PROJECT_METHODS_LAUNCH, PROJECT_DETAIL_COPY.methodsNeedsPhotos));
      expect(methods?.getAttribute('aria-disabled')).toBe('true');
      expect(methods?.disabled).toBe(false);
      fireEvent.keyDown(methods!, { key: 'Enter' });
      fireEvent.click(methods!);
      expect(screen.queryByRole('dialog')).toBeNull();
    }
    if (count === 3) expect(screen.getByRole('button', { name: PROJECT_METHODS_LAUNCH }).getAttribute('aria-disabled')).toBeNull();
  });

  it('opens recipes from the menu with only the selected photos', async () => {
    const user = userEvent.setup();
    const shown = project('recipe-selection', [versionedDocument(), { ...versionedDocument(), id: 'ref-2' }]);
    renderDetail(shown);
    await user.click(document.querySelector<HTMLButtonElement>('[data-project-photo-target="ref-2"]')!);
    await user.click(screen.getByRole('button', { name: 'Project options' }));
    const run = await screen.findByRole('menuitem', { name: PROJECT_DETAIL_COPY.runRecipe });
    expect(run.getAttribute('data-project-automation-open')).toBe('true');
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
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Back to all projects' }));
    } finally {
      view.unmount();
      workspace.remove();
      frames.restore();
    }
  });

  it('moves from the restored Projects rail into a newly created project', () => {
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
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Back to all projects' }));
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
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Back to all projects' }));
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
});


describe('photo manager grid', () => {
  it('selects through the whole photo and moves selection with arrows, rates and flags with Cull keys', async () => {
    const second = { ...versionedDocument(), id: 'ref-2', title: 'Second photo' };
    const shown = project('project-1', [versionedDocument(), second]);
    useLibraryStore.setState({ projects: [shown] });
    const rating = vi.fn(async () => ({ status: 'changed' as const, project: shown }));
    const flag = vi.fn(async () => ({ status: 'changed' as const, project: shown }));
    useLibraryStore.setState({ setDocumentRating: rating, setDocumentFlag: flag });
    renderDetail(shown);
    const first = document.querySelector<HTMLButtonElement>('[data-project-photo-target="ref-1"]')!;
    expect(first).not.toBeNull();
    fireEvent.click(first);
    expect(first.getAttribute('aria-pressed')).toBe('true');
    fireEvent.keyDown(first, { key: 'ArrowRight' });
    const next = document.querySelector<HTMLButtonElement>('[data-project-photo-target="ref-2"]')!;
    expect(document.activeElement).toBe(next);
    fireEvent.keyDown(next, { key: '5' });
    await waitFor(() => expect(rating).toHaveBeenCalledWith('project-1', 'ref-2', 5));
    await waitFor(() => expect(next.disabled).toBe(false));
    fireEvent.keyDown(next, { key: 'p' });
    await waitFor(() => expect(flag).toHaveBeenCalledWith('project-1', 'ref-2', 'pick'));
    await waitFor(() => expect(next.disabled).toBe(false));
    fireEvent.keyDown(next, { key: 'x' });
    await waitFor(() => expect(flag).toHaveBeenCalledWith('project-1', 'ref-2', 'reject'));
  });

  it('flags the whole selection in one batched write and Undo in the grid takes it back in one step', async () => {
    const { markedProject, unmarkedProject } = await import('@/lib/library/projectReviewMarks');
    const second = { ...versionedDocument(), id: 'ref-2', title: 'Second photo' };
    const shown = project('project-1', [versionedDocument(), second]);
    const flag = vi.fn();
    const setDocumentsMark = vi.fn(async (_id: string, ids: readonly string[], mark: Parameters<typeof markedProject>[2]) => {
      const marked = markedProject(useLibraryStore.getState().projects[0]!, ids, mark)!;
      useLibraryStore.setState({ projects: [marked.project] });
      return { result: { status: 'changed' as const, project: marked.project }, receipt: marked.receipt };
    });
    const undoDocumentsMark = vi.fn(async (receipt: Parameters<typeof unmarkedProject>[1]) => {
      const restored = unmarkedProject(useLibraryStore.getState().projects[0]!, receipt)!;
      useLibraryStore.setState({ projects: [restored] });
      return { status: 'changed' as const, project: restored };
    });
    useLibraryStore.setState({ projects: [shown], setDocumentFlag: flag, setDocumentsMark, undoDocumentsMark });
    writeProjectGridView('project-1', { selected: ['ref-1', 'ref-2'], selectionMode: true });
    const user = userEvent.setup();
    renderDetail(shown);
    await user.click(screen.getByRole('button', { name: PROJECT_DOCUMENT_SELECTION_COPY.moreLabel }));
    (await screen.findByRole('menuitem', { name: PROJECT_DOCUMENT_SELECTION_COPY.flagSubmenu })).focus();
    await user.keyboard('{ArrowRight}');
    await user.click(await screen.findByRole('menuitem', { name: PROJECT_DOCUMENT_SELECTION_COPY.pick }));
    await waitFor(() => expect(setDocumentsMark).toHaveBeenCalledWith('project-1', ['ref-1', 'ref-2'], { field: 'flag', value: 'pick' }));
    expect(setDocumentsMark).toHaveBeenCalledTimes(1);
    expect(flag).not.toHaveBeenCalled();
    expect(await screen.findByRole('button', { name: PROJECT_DOCUMENT_SELECTION_COPY.undoMarks })).toBeTruthy();

    const tile = document.querySelector<HTMLButtonElement>('[data-project-photo-target="ref-1"]')!;
    await waitFor(() => expect(tile.disabled).toBe(false));
    fireEvent.keyDown(tile, { key: 'z', metaKey: true });
    await waitFor(() => expect(undoDocumentsMark).toHaveBeenCalledTimes(1));
    expect(useLibraryStore.getState().projects[0]!.documents.every(ref => ref.flag === undefined)).toBe(true);
    expect(await screen.findByText(PROJECT_DOCUMENT_SELECTION_COPY.marksUndone)).toBeTruthy();
    expect(screen.queryByRole('button', { name: PROJECT_DOCUMENT_SELECTION_COPY.undoMarks })).toBeNull();
  });

  it('rates through the nonmodal photo details without treating it as a blocking dialog', async () => {
    const shown = project();
    const rating = vi.fn(async () => ({ status: 'changed' as const, project: shown }));
    useLibraryStore.setState({ setDocumentRating: rating });
    renderDetail(shown);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: PROJECT_GRID_COPY.details('Portrait') }));
    await user.click(screen.getByRole('button', { name: 'Rate Portrait 4 stars' }));
    await waitFor(() => expect(rating).toHaveBeenCalledWith('project-1', 'ref-1', 4));
  });

  it('includes selected photos hidden by a filter in an F2 bulk rename', async () => {
    const shown = project('project-1', [versionedDocument(), { ...versionedDocument(), id: 'ref-2', title: 'Second photo' }]);
    useLibraryStore.setState({ projects: [shown] });
    writeProjectGridView('project-1', { selected: ['ref-1', 'ref-2'], query: { ...EMPTY_PROJECT_PHOTO_QUERY, title: 'Port' } });
    renderDetail(shown);
    fireEvent.keyDown(document.querySelector('[data-project-photo-target]')!, { key: 'F2' });
    expect((await screen.findByRole('textbox', { name: PROJECT_GRID_COPY.pattern }) as HTMLInputElement).value).toBe('Photo {n}');
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
  });

  describe('batch rename Undo across project visits', () => {
    const firstTitles = ['Locker', 'Blue locker', 'Mailbox'];
    const renamedTitles = ['Survey frame 1', 'Survey frame 2', 'Survey frame 3'];
    const makeProject = (id: string) => project(id, firstTitles.map((title, index) => ({
      id: `ref-${index + 1}`, title, width: 1000, height: 1000, layerCount: 1, thumbnail: null, addedAt: 1,
      source: { kind: 'placeholder', reason: 'remote-handle' },
    })));
    const titles = async (id: string) => (await loadProjectStrict(id))?.documents.map(ref => ref.title);
    const visit = (id: string | null) => act(() => useLibraryStore.getState().selectHubProject(id));
    const undoButton = () => screen.queryByRole('button', { name: PROJECT_GRID_COPY.undo });
    const openProject = async (shown: LibraryProject, ...otherProjects: LibraryProject[]) => {
      const projects = await Promise.all([shown, ...otherProjects].map(item => saveProject(item)));
      useLibraryStore.setState({ projects, hubProjectId: shown.id });
      render(<CanvasActionsProvider><HostedAccessGate><TooltipProvider><RoutedProjectDetail /></TooltipProvider></HostedAccessGate></CanvasActionsProvider>);
    };
    const renameBatch = async (user: ReturnType<typeof userEvent.setup>) => {
      const selection = PROJECT_DOCUMENT_SELECTION_COPY;
      await user.click(screen.getByRole('button', { name: selection.selectPhotos }));
      await user.click(screen.getByRole('button', { name: selection.moreLabel }));
      await user.click(await screen.findByRole('menuitem', { name: selection.selectShown }));
      await user.click(screen.getByRole('button', { name: selection.moreLabel }));
      await user.click(await screen.findByRole('menuitem', { name: PROJECT_GRID_COPY.renameMenu }));
      const input = screen.getByRole('textbox', { name: PROJECT_GRID_COPY.pattern });
      fireEvent.change(input, { target: { value: 'Survey frame {n}' } });
      await user.click(screen.getByRole('button', { name: PROJECT_GRID_COPY.save }));
    };

    beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()));
    afterEach(() => vi.unstubAllGlobals());

    it('reopens with Undo for the same project and restores the whole batch in one keyboard action', async () => {
      const user = userEvent.setup();
      const shown = makeProject('rename-return');
      const other = makeProject('rename-other');
      await openProject(shown, other);
      await renameBatch(user);
      expect(await screen.findByRole('button', { name: PROJECT_GRID_COPY.undo })).toBeTruthy();
      expect(await titles(shown.id)).toEqual(renamedTitles);

      await user.click(document.querySelector<HTMLButtonElement>('[data-project-detail-back]')!);
      expect(document.querySelector('[data-project-detail]')).toBeNull();
      const rated = await mutateProject(shown.id, current => ({
        ...current, documents: current.documents.map(ref => ref.id === 'ref-1' ? { ...ref, rating: 5 } : ref),
      }));
      expect(rated.status).toBe('changed');
      visit(other.id);
      expect(undoButton()).toBeNull();
      expect(await titles(other.id)).toEqual(firstTitles);
      visit(null);
      visit(shown.id);
      expect(undoButton()).toBeTruthy();
      const tile = document.querySelector<HTMLButtonElement>('[data-project-photo-target="ref-1"]')!;
      await user.click(tile);
      await user.keyboard('{Meta>}z{/Meta}');
      await waitFor(() => expect(undoButton()).toBeNull());
      expect(await titles(shown.id)).toEqual(firstTitles);
      expect((await loadProjectStrict(shown.id))?.documents[0]?.rating).toBe(5);
      visit(null);
      visit(shown.id);
      expect(undoButton()).toBeNull();
    });

    it('refuses the whole Undo when a photo title changed while the project was closed', async () => {
      const user = userEvent.setup();
      const shown = makeProject('rename-conflict');
      await openProject(shown);
      await renameBatch(user);
      expect(await screen.findByRole('button', { name: PROJECT_GRID_COPY.undo })).toBeTruthy();
      visit(null);
      const updated = await mutateProject(shown.id, current => ({
        ...current, documents: current.documents.map(ref => ref.id === 'ref-2' ? { ...ref, title: 'Another name' } : ref),
      }));
      expect(updated.status).toBe('changed');
      visit(shown.id);
      await user.click(screen.getByRole('button', { name: PROJECT_GRID_COPY.undo }));
      expect(await screen.findByText(PROJECT_GRID_COPY.conflict)).toBeTruthy();
      expect(await titles(shown.id)).toEqual([renamedTitles[0], 'Another name', renamedTitles[2]]);
      expect(undoButton()).toBeNull();
    });

    it('keeps Undo for a rename that finishes after leaving the detail view', async () => {
      const user = userEvent.setup();
      const shown = makeProject('rename-pending');
      await openProject(shown);
      let finishRename!: () => void;
      const pending = new Promise<void>(resolve => { finishRename = resolve; });
      const apply = photoNames.renameProjectPhotos;
      const delayed = vi.spyOn(photoNames, 'renameProjectPhotos').mockImplementationOnce(async (request, undo) => {
        await pending;
        return apply(request, undo);
      });
      try {
        await renameBatch(user);
        expect(delayed).toHaveBeenCalledTimes(1);
        visit(null);
        visit(shown.id);
        await act(async () => { finishRename(); await delayed.mock.results[0]?.value; });
        expect(await titles(shown.id)).toEqual(renamedTitles);
        await user.click(screen.getByRole('button', { name: PROJECT_GRID_COPY.undo }));
        await waitFor(() => expect(undoButton()).toBeNull());
        expect(await titles(shown.id)).toEqual(firstTitles);
      } finally {
        delayed.mockRestore();
      }
    });
  });

  it('opens with a photo double click or Enter, while a single click only selects', async () => {
    const open = vi.fn(async () => ({ opened: false, reason: 'Test declined opening' }));
    const actions = { canAddDocumentTab: true, openLibrarySnapshotInTab: open, showToast: vi.fn() } as unknown as CanvasActions;
    renderDetail(project(), actions);
    const target = document.querySelector<HTMLButtonElement>('[data-project-photo-target="ref-1"]')!;
    expect(target).not.toBeNull();
    fireEvent.click(target);
    expect(open).not.toHaveBeenCalled();
    fireEvent.doubleClick(target);
    await waitFor(() => expect(open).toHaveBeenCalledWith('head', 'Portrait', { preserveHubOnOpen: true }));
    await waitFor(() => expect(target.disabled).toBe(false));
    fireEvent.keyDown(target, { key: 'Enter' });
    await waitFor(() => expect(open).toHaveBeenCalledTimes(2));
  });

  it('opens rename with F2 or the name, and toggles a fitted quick look with Space', async () => {
    renderDetail(project());
    const target = document.querySelector<HTMLButtonElement>('[data-project-photo-target="ref-1"]')!;
    expect(target).not.toBeNull();
    fireEvent.keyDown(target, { key: 'F2' });
    expect(await screen.findByRole('dialog', { name: PROJECT_GRID_COPY.rename })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.doubleClick(document.querySelector('[data-project-doc-title]')!);
    expect(await screen.findByRole('dialog', { name: PROJECT_GRID_COPY.rename })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.keyDown(target, { key: ' ' });
    expect(await screen.findByRole('dialog', { name: PROJECT_GRID_COPY.quickLook })).toBeTruthy();
    expect(screen.getByRole('button', { name: PROJECT_GRID_COPY.cancel })).toBe(document.activeElement);
    await userEvent.keyboard('[Space]');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('keeps filters, sort and selection across an editor visit and remount', async () => {
    const shown = project();
    const view = renderDetail(shown);
    const target = document.querySelector<HTMLButtonElement>('[data-project-photo-target="ref-1"]')!;
    expect(target).not.toBeNull();
    fireEvent.click(target);
    fireEvent.change(document.querySelector('[data-project-photo-title]')!, { target: { value: 'Port' } });
    view.unmount();
    renderDetail(shown);
    expect((document.querySelector('[data-project-photo-title]') as HTMLInputElement).value).toBe('Port');
    expect(document.querySelector('[data-project-photo-target]')?.getAttribute('aria-pressed')).toBe('true');
  });

  it('selects contiguous ranges with Shift-click and Shift-Arrow, and toggles individual photos with Cmd/Ctrl-click', () => {
    const docs = Array.from({ length: 6 }, (_, index) => ({
      ...versionedDocument(),
      id: `ref-${(index + 1).toString()}`,
      title: `Photo ${(index + 1).toString()}`,
      addedAt: 100 - index,
    }));
    const shown = project('project-1', docs);
    useLibraryStore.setState({ projects: [shown] });
    renderDetail(shown);

    const pressedIds = () =>
      Array.from(document.querySelectorAll<HTMLButtonElement>('[data-project-photo-target][aria-pressed="true"]')).map(
        button => button.dataset.projectPhotoTarget,
      );

    const tile = (id: string) => document.querySelector<HTMLButtonElement>(`[data-project-photo-target="${id}"]`)!;

    fireEvent.click(tile('ref-1'));
    expect(pressedIds()).toEqual(['ref-1']);

    fireEvent.click(tile('ref-5'), { shiftKey: true });
    expect(pressedIds()).toEqual(['ref-1', 'ref-2', 'ref-3', 'ref-4', 'ref-5']);

    fireEvent.click(tile('ref-3'), { shiftKey: true });
    expect(pressedIds()).toEqual(['ref-1', 'ref-2', 'ref-3']);

    fireEvent.click(tile('ref-2'), { metaKey: true });
    expect(pressedIds()).toEqual(['ref-1', 'ref-3']);

    fireEvent.click(tile('ref-5'), { ctrlKey: true });
    expect(pressedIds()).toEqual(['ref-1', 'ref-3', 'ref-5']);

    fireEvent.click(tile('ref-6'), { shiftKey: true });
    expect(pressedIds()).toEqual(['ref-1', 'ref-3', 'ref-5', 'ref-6']);

    fireEvent.click(tile('ref-2'));
    expect(pressedIds()).toEqual(['ref-2']);
    fireEvent.keyDown(tile('ref-2'), { key: 'ArrowRight', shiftKey: true });
    expect(pressedIds()).toEqual(['ref-2', 'ref-3']);
  });

  it('keeps browsing photos with Arrow keys while Quick Look is open and restores focus to the current photo on Space or Escape', async () => {
    const docs = [1, 2, 3].map(n => ({
      ...versionedDocument(),
      id: `ref-${n.toString()}`,
      title: `Catalogue Photo ${n.toString()}`,
      addedAt: 100 - n,
    }));
    const shown = project('project-1', docs);
    useLibraryStore.setState({ projects: [shown] });
    renderDetail(shown);

    const tile = (id: string) => document.querySelector<HTMLButtonElement>(`[data-project-photo-target="${id}"]`)!;
    tile('ref-1').focus();
    fireEvent.keyDown(tile('ref-1'), { key: ' ' });

    const dialog = await screen.findByRole('dialog', { name: PROJECT_GRID_COPY.quickLook });
    expect(dialog.textContent).toContain('Catalogue Photo 1');
    expect(document.querySelector('[data-quick-look-counter]')?.textContent).toBe(
      PROJECT_GRID_COPY.quickLookPosition(1, 3),
    );

    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(dialog.textContent).toContain('Catalogue Photo 2');
    expect(document.querySelector('[data-quick-look-counter]')?.textContent).toBe(
      PROJECT_GRID_COPY.quickLookPosition(2, 3),
    );
    expect(tile('ref-1').getAttribute('aria-pressed')).toBe('false');
    expect(tile('ref-2').getAttribute('aria-pressed')).toBe('false');

    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(dialog.textContent).toContain('Catalogue Photo 3');
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(dialog.textContent).toContain('Catalogue Photo 2');

    fireEvent.keyDown(window, { key: ' ' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: PROJECT_GRID_COPY.quickLook })).toBeNull());
    expect(document.activeElement).toBe(tile('ref-2'));
    expect(tile('ref-2').tabIndex).toBe(0);
    expect(tile('ref-2').getAttribute('aria-pressed')).toBe('false');

    fireEvent.keyDown(tile('ref-2'), { key: ' ' });
    expect(await screen.findByRole('dialog', { name: PROJECT_GRID_COPY.quickLook })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: PROJECT_GRID_COPY.quickLookNext }));
    expect(document.querySelector('[data-quick-look-counter]')?.textContent).toBe(
      PROJECT_GRID_COPY.quickLookPosition(3, 3),
    );
    fireEvent.keyDown(document.activeElement ?? window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: PROJECT_GRID_COPY.quickLook })).toBeNull());
    expect(document.activeElement).toBe(tile('ref-3'));
    expect(tile('ref-3').tabIndex).toBe(0);
    expect(tile('ref-3').getAttribute('aria-pressed')).toBe('false');
  });

  it('preserves a 10-photo range selection when opening, browsing, and closing Quick Look', async () => {
    const docs = Array.from({ length: 20 }, (_, index) => ({
      ...versionedDocument(),
      id: `ref-${(index + 1).toString()}`,
      title: `Product ${(index + 1).toString()}`,
      addedAt: 200 - index,
    }));
    const shown = project('project-1', docs);
    useLibraryStore.setState({ projects: [shown] });
    renderDetail(shown);

    const tile = (id: string) => document.querySelector<HTMLButtonElement>(`[data-project-photo-target="${id}"]`)!;
    const pressedIds = () =>
      Array.from(document.querySelectorAll<HTMLButtonElement>('[data-project-photo-target][aria-pressed="true"]')).map(
        button => button.dataset.projectPhotoTarget,
      );
    const expectedRange = Array.from({ length: 10 }, (_, index) => `ref-${(index + 11).toString()}`);

    fireEvent.click(tile('ref-11'));
    fireEvent.click(tile('ref-20'), { shiftKey: true });
    expect(pressedIds()).toEqual(expectedRange);

    tile('ref-20').focus();
    fireEvent.keyDown(tile('ref-20'), { key: ' ' });
    const dialog = await screen.findByRole('dialog', { name: PROJECT_GRID_COPY.quickLook });
    expect(dialog.textContent).toContain('Product 20');
    expect(pressedIds()).toEqual(expectedRange);

    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(dialog.textContent).toContain('Product 19');
    expect(pressedIds()).toEqual(expectedRange);

    fireEvent.keyDown(document.activeElement ?? window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: PROJECT_GRID_COPY.quickLook })).toBeNull());
    expect(pressedIds()).toEqual(expectedRange);
    expect(document.activeElement).toBe(tile('ref-19'));
    expect(tile('ref-19').tabIndex).toBe(0);
  });

  it('offers photo selection mode for a photo-only project and keeps document wording for mixed projects', () => {
    const photo = { ...versionedDocument(), capture: { orientation: 1 } };
    const shown = project('project-1', [photo]);
    const view = renderDetail(shown);
    const search = screen.getByRole('textbox', { name: PROJECT_PHOTO_QUERY_COPY.titleLabel });
    expect(search.getAttribute('placeholder')).toBe(PROJECT_PHOTO_QUERY_COPY.photoTitlePlaceholder);
    const checkbox = PROJECT_DOCUMENT_SELECTION_COPY.checkbox(photo.title);
    expect(screen.queryByRole('checkbox', { name: checkbox })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: PROJECT_DOCUMENT_SELECTION_COPY.selectPhotos }));
    expect(screen.getByRole('checkbox', { name: checkbox })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: PROJECT_DOCUMENT_SELECTION_COPY.finish }));
    expect(screen.queryByRole('checkbox', { name: checkbox })).toBeNull();

    view.unmount();
    renderDetail(project('project-2', [photo, { ...versionedDocument(), id: 'ref-2', title: 'Artwork.psd', layerCount: 2 }]));
    expect(screen.getByRole('textbox', { name: PROJECT_PHOTO_QUERY_COPY.titleLabel }).getAttribute('placeholder'))
      .toBe(PROJECT_PHOTO_QUERY_COPY.titlePlaceholder);
    expect(screen.getByRole('button', { name: PROJECT_DOCUMENT_SELECTION_COPY.select })).toBeTruthy();
  });

  it('shows the selection bar on the first modifier click and keeps its controls keyboard accessible', async () => {
    const docs = Array.from({ length: 5 }, (_, index) => ({
      ...versionedDocument(),
      id: `ref-${(index + 1).toString()}`,
      title: `Photo ${(index + 1).toString()}`,
      addedAt: 100 - index,
    }));
    const shown = project('project-1', docs);
    useLibraryStore.setState({ projects: [shown] });
    renderDetail(shown);

    const tile = (id: string) => document.querySelector<HTMLButtonElement>(`[data-project-photo-target="${id}"]`)!;
    const pressedIds = () =>
      Array.from(document.querySelectorAll<HTMLButtonElement>('[data-project-photo-target][aria-pressed="true"]')).map(
        button => button.dataset.projectPhotoTarget,
      );

    expect(screen.queryByRole('region', { name: PROJECT_DOCUMENT_SELECTION_COPY.select })).toBeNull();
    fireEvent.click(tile('ref-3'), { ctrlKey: true });
    const bar = screen.getByRole('region', { name: PROJECT_DOCUMENT_SELECTION_COPY.select });
    expect(within(bar).getByText(PROJECT_DOCUMENT_SELECTION_COPY.selected(1, 0))).toBeTruthy();
    fireEvent.click(tile('ref-3'), { metaKey: true });
    expect(screen.queryByRole('region', { name: PROJECT_DOCUMENT_SELECTION_COPY.select })).toBeNull();

    fireEvent.click(tile('ref-1'), { metaKey: true });
    fireEvent.click(tile('ref-2'), { shiftKey: true });
    expect(pressedIds()).toEqual(['ref-1', 'ref-2']);
    expect(screen.getByRole('button', { name: PROJECT_DOCUMENT_SELECTION_COPY.selectPhotos }).getAttribute('aria-pressed')).toBe('false');

    const rangeBar = screen.getByRole('region', { name: PROJECT_DOCUMENT_SELECTION_COPY.select });
    const grid = document.querySelector('[data-project-doc-grid]')!;
    expect(grid.compareDocumentPosition(rangeBar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Select Shown, Reveal Hidden and Make These Consistent live in the bar's More menu.
    const user = userEvent.setup();
    const more = within(rangeBar).getByRole('button', { name: PROJECT_DOCUMENT_SELECTION_COPY.moreLabel });
    await user.click(more);
    const consistency = await screen.findByRole('menuitem', { name: PROJECT_METHODS_LAUNCH });
    const reason = screen.getByText(PROJECT_DOCUMENT_SELECTION_COPY.consistencySelectionMinimum);
    expect(consistency.getAttribute('aria-disabled')).toBe('true');
    expect(consistency.getAttribute('aria-describedby')).toBe(reason.id);
    expect(consistency.contains(reason)).toBe(true);
    fireEvent.click(consistency);
    expect(screen.queryByRole('dialog', { name: PROJECT_METHODS_LAUNCH })).toBeNull();
    expect(within(rangeBar).getByText(PROJECT_DOCUMENT_SELECTION_COPY.selected(2, 0))).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: PROJECT_DOCUMENT_SELECTION_COPY.reveal })).toBeNull();

    const selectShown = screen.getByRole('menuitem', { name: PROJECT_DOCUMENT_SELECTION_COPY.selectShown });
    expect(selectShown.getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(selectShown);
    expect(pressedIds()).toEqual(['ref-1', 'ref-2', 'ref-3', 'ref-4', 'ref-5']);
    await user.click(more);
    expect((await screen.findByRole('menuitem', { name: PROJECT_METHODS_LAUNCH })).getAttribute('aria-disabled')).toBeNull();
    expect(screen.queryByText(PROJECT_DOCUMENT_SELECTION_COPY.consistencySelectionMinimum)).toBeNull();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());

    fireEvent.change(document.querySelector('[data-project-photo-title]')!, { target: { value: 'No matching photo' } });
    expect(within(rangeBar).getByText(PROJECT_DOCUMENT_SELECTION_COPY.selected(5, 5))).toBeTruthy();
    await user.click(more);
    expect((await screen.findByRole('menuitem', { name: PROJECT_DOCUMENT_SELECTION_COPY.selectShown })).getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByRole('menuitem', { name: PROJECT_DOCUMENT_SELECTION_COPY.reveal })).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());

    within(rangeBar).getByRole('button', { name: PROJECT_SELECTION_INSPECTOR_COPY.title }).focus();
    await user.keyboard('{Enter}');
    const inspector = await screen.findByRole('region', { name: PROJECT_SELECTION_INSPECTOR_COPY.title });
    expect(document.activeElement).toBe(inspector);
    await user.tab();
    expect(document.activeElement).toBe(within(inspector).getByRole('button', { name: PROJECT_SELECTION_INSPECTOR_COPY.previous }));
  });

  it.each([1, 3])('seats Ask beside the project grid with exactly %i selected photos', (count) => {
    const docs = Array.from({ length: 4 }, (_, index) => ({
      ...versionedDocument(), id: `ref-${index + 1}`, title: `Photo ${index + 1}`, addedAt: 100 - index,
    }));
    const shown = project('project-1', docs);
    useLibraryStore.setState({ projects: [shown] });
    useEditorStore.setState({ document: null });
    renderDetail(shown);

    const tile = (id: string) => document.querySelector<HTMLButtonElement>(`[data-project-photo-target="${id}"]`)!;
    fireEvent.click(tile('ref-1'));
    if (count > 1) fireEvent.click(tile(`ref-${count}`), { shiftKey: true });
    const bar = screen.getByRole('region', { name: PROJECT_DOCUMENT_SELECTION_COPY.select });
    fireEvent.click(within(bar).getByRole('button', { name: ASK_ENTRY_COPY.label }));

    expect(useEditorStore.getState()).toMatchObject({ hubOpen: true, document: null });
    expect(useAgentWorkspaceStore.getState()).toMatchObject({ open: true, surface: 'ask', hubAskProjectId: shown.id, projectScopeId: shown.id });
    expect(projectPhotoSelection(shown.id)).toEqual(docs.slice(0, count).map(doc => doc.id));
  });

  it('respects active size filters and search in Group by product and keeps Select and Cull scoped to visible photos', async () => {
    const { markedProject } = await import('@/lib/library/projectReviewMarks');
    const docs: LibraryDocumentRef[] = [
      { ...versionedDocument(), id: 'd-small-1', title: '01-custom-door-engraving-silver.jpg', width: 640, height: 640, thumbnail: null, addedAt: 106 },
      { ...versionedDocument(), id: 'l-small-1', title: '01-61362GY-A_f1.jpg', width: 320, height: 320, thumbnail: null, addedAt: 105 },
      { ...versionedDocument(), id: 'd-small-2', title: '28-custom-door-engraving-green.jpg', width: 640, height: 640, thumbnail: null, addedAt: 104 },
      { ...versionedDocument(), id: 'd-large-3', title: '31-custom-door-engraving-black.jpg', width: 1400, height: 1400, thumbnail: null, addedAt: 103 },
      { ...versionedDocument(), id: 'l-large-2', title: '02-62362TN-A_f.jpg', width: 1200, height: 1200, thumbnail: null, addedAt: 102 },
      { ...versionedDocument(), id: 'room-large', title: '67-band-room-installation.jpg', width: 1800, height: 1200, thumbnail: null, addedAt: 101 },
    ];
    const shown = project('project-1', docs);
    const setDocumentsMark = vi.fn(async (_id: string, ids: readonly string[], mark: Parameters<typeof markedProject>[2]) => {
      const marked = markedProject(useLibraryStore.getState().projects[0]!, ids, mark)!;
      useLibraryStore.setState({ projects: [marked.project] });
      return { result: { status: 'changed' as const, project: marked.project }, receipt: marked.receipt };
    });
    useLibraryStore.setState({ projects: [shown], cullRequest: null, setDocumentsMark });
    writeProjectGridView(shown.id, { groupByProduct: true, expanded: true });

    const user = userEvent.setup();
    renderDetail(shown);

    const familiesRegion = await screen.findByRole('region', { name: PRODUCT_FAMILY_COPY.regionLabel });
    expect(within(familiesRegion).getByText(PRODUCT_FAMILY_COPY.summary(2, 5, 1))).toBeTruthy();

    // Filter to "Smaller than 1000 px": large variants disappear, Door Engraving shrinks from 3 to 2 (so Make These Consistent hides),
    // and the 1 remaining locker photo moves to Not grouped instead of staying a 1-photo family.
    fireEvent.click(screen.getByRole('button', { name: PROJECT_PHOTO_QUERY_COPY.under1000 }));

    await waitFor(() => {
      expect(within(familiesRegion).getByText(PRODUCT_FAMILY_COPY.summary(1, 2, 1))).toBeTruthy();
    });
    expect(document.querySelector('[data-project-doc-tile="d-large-3"]')).toBeNull();
    expect(document.querySelector('[data-project-doc-tile="l-large-2"]')).toBeNull();
    expect(document.querySelector('[data-project-doc-tile="room-large"]')).toBeNull();
    expect(within(familiesRegion).queryByRole('region', { name: 'Models 61362 – 62362' })).toBeNull();

    const doorRow = within(familiesRegion).getByRole('region', { name: 'Door Engraving' });
    const notGroupedRow = within(familiesRegion).getByRole('region', { name: 'Not grouped' });
    expect(within(doorRow).queryByRole('button', { name: PRODUCT_FAMILY_COPY.makeFamilyConsistentLabel('Door Engraving') })).toBeNull();
    expect(notGroupedRow.textContent).toContain('01-61362GY-A_f1.jpg');

    // Cull opens on the 3 visible photos in displayed grouped order (Door Engraving pair, then Not grouped).
    await user.click(document.querySelector<HTMLButtonElement>('[data-cull-open="true"]')!);
    expect(useLibraryStore.getState().cullRequest).toMatchObject({
      projectId: shown.id,
      documentIds: ['d-small-1', 'd-small-2', 'l-small-1'],
    });
    useLibraryStore.setState({ cullRequest: null });

    // Select mode + Select Shown + selection Flag action operate only on what is visible, in grouped order.
    await user.click(screen.getByRole('button', { name: PROJECT_DOCUMENT_SELECTION_COPY.selectPhotos }));
    await user.click(screen.getByRole('button', { name: PROJECT_DOCUMENT_SELECTION_COPY.moreLabel }));
    await user.click(await screen.findByRole('menuitem', { name: PROJECT_DOCUMENT_SELECTION_COPY.selectShown }));
    const selectionBar = screen.getByRole('region', { name: PROJECT_DOCUMENT_SELECTION_COPY.select });
    expect(within(selectionBar).getByText(PROJECT_DOCUMENT_SELECTION_COPY.selected(3, 0))).toBeTruthy();
    await user.click(screen.getByRole('button', { name: PROJECT_DOCUMENT_SELECTION_COPY.moreLabel }));
    (await screen.findByRole('menuitem', { name: PROJECT_DOCUMENT_SELECTION_COPY.flagSubmenu })).focus();
    await user.keyboard('{ArrowRight}');
    await user.click(await screen.findByRole('menuitem', { name: PROJECT_DOCUMENT_SELECTION_COPY.pick }));
    await waitFor(() => {
      expect(setDocumentsMark).toHaveBeenCalledWith(shown.id, ['d-small-1', 'd-small-2', 'l-small-1'], { field: 'flag', value: 'pick' });
    });

    // Narrow further with search: only matching visible photos stay shown.
    fireEvent.change(document.querySelector('[data-project-photo-title]')!, { target: { value: 'door-engraving' } });
    await waitFor(() => {
      expect(within(familiesRegion).getByText(PRODUCT_FAMILY_COPY.summary(1, 2, 0))).toBeTruthy();
    });
    expect(document.querySelector('[data-project-doc-tile="l-small-1"]')).toBeNull();
  });

  it('makes a family override the grid’s most recent undoable action ahead of an earlier rating or flag', async () => {
    const { markedProject, unmarkedProject } = await import('@/lib/library/projectReviewMarks');
    const docs: LibraryDocumentRef[] = [
      { ...versionedDocument(), id: 'd-1', title: '01-custom-door-engraving-silver.jpg', width: 1000, height: 1000, thumbnail: null, addedAt: 102 },
      { ...versionedDocument(), id: 'd-2', title: '31-custom-door-engraving-black.jpg', width: 1000, height: 1000, thumbnail: null, addedAt: 101 },
    ];
    const shown = project('project-1', docs);
    const setDocumentsMark = vi.fn(async (_id: string, ids: readonly string[], mark: Parameters<typeof markedProject>[2]) => {
      const marked = markedProject(useLibraryStore.getState().projects[0]!, ids, mark)!;
      useLibraryStore.setState({ projects: [marked.project] });
      return { result: { status: 'changed' as const, project: marked.project }, receipt: marked.receipt };
    });
    const undoDocumentsMark = vi.fn(async (receipt: Parameters<typeof unmarkedProject>[1]) => {
      const restored = unmarkedProject(useLibraryStore.getState().projects[0]!, receipt)!;
      useLibraryStore.setState({ projects: [restored] });
      return { status: 'changed' as const, project: restored };
    });
    const setDocumentProductFamily = vi.fn(async (_id: string, refId: string, override: LibraryDocumentRef['productFamily'] | null) => {
      const current = useLibraryStore.getState().projects[0]!;
      const updated = {
        ...current,
        updatedAt: current.updatedAt + 1,
        documents: current.documents.map(doc => {
          if (doc.id !== refId) return doc;
          const copy: LibraryDocumentRef = { ...doc };
          if (override === null || override === undefined) delete copy.productFamily;
          else copy.productFamily = override;
          return copy;
        }),
      };
      useLibraryStore.setState({ projects: [updated] });
      return { status: 'changed' as const, project: updated };
    });
    useLibraryStore.setState({ projects: [shown], setDocumentsMark, undoDocumentsMark, setDocumentProductFamily });
    writeProjectGridView(shown.id, { groupByProduct: true, selected: ['d-1'], selectionMode: true });

    const user = userEvent.setup();
    function LiveDetail() {
      const current = useLibraryStore(state => state.projects[0]!);
      return (
        <CanvasActionsProvider>
          <HostedAccessGate>
            <TooltipProvider>
              <ProjectDetail onBack={() => undefined} onDialogOpenChange={() => undefined} project={current} />
            </TooltipProvider>
          </HostedAccessGate>
        </CanvasActionsProvider>
      );
    }
    render(<LiveDetail />);

    await screen.findByRole('region', { name: PRODUCT_FAMILY_COPY.regionLabel });
    await user.click(screen.getByRole('button', { name: PROJECT_DOCUMENT_SELECTION_COPY.moreLabel }));
    (await screen.findByRole('menuitem', { name: PROJECT_DOCUMENT_SELECTION_COPY.flagSubmenu })).focus();
    await user.keyboard('{ArrowRight}');
    await user.click(await screen.findByRole('menuitem', { name: PROJECT_DOCUMENT_SELECTION_COPY.pick }));
    await waitFor(() => expect(setDocumentsMark).toHaveBeenCalledTimes(1));
    expect(useLibraryStore.getState().projects[0]!.documents[0]!.flag).toBe('pick');

    await user.click(screen.getByRole('button', { name: PROJECT_GRID_COPY.details(docs[1]!.title) }));
    await user.click(await screen.findByRole('menuitem', { name: PRODUCT_FAMILY_COPY.notThisProduct }));
    await waitFor(() => expect(setDocumentProductFamily).toHaveBeenCalledWith(shown.id, 'd-2', { kind: 'loose' }));
    expect(useLibraryStore.getState().projects[0]!.documents[1]!.productFamily).toEqual({ kind: 'loose' });

    // First Cmd+Z undoes the family override, leaving the earlier pick flag intact.
    const tile = document.querySelector<HTMLButtonElement>('[data-project-photo-target="d-1"]')!;
    fireEvent.keyDown(tile, { key: 'z', metaKey: true });
    await waitFor(() => expect(setDocumentProductFamily).toHaveBeenLastCalledWith(shown.id, 'd-2', null));
    expect(undoDocumentsMark).not.toHaveBeenCalled();
    expect(useLibraryStore.getState().projects[0]!.documents[0]!.flag).toBe('pick');
    expect(useLibraryStore.getState().projects[0]!.documents[1]!.productFamily).toBeUndefined();

    // Second Cmd+Z now undoes the earlier pick flag.
    const regroupedTile = document.querySelector<HTMLButtonElement>('[data-project-photo-target="d-1"]')!;
    fireEvent.keyDown(regroupedTile, { key: 'z', metaKey: true });
    await waitFor(() => expect(undoDocumentsMark).toHaveBeenCalledTimes(1));
  });
});

it('opens the requested photo versions after a project Ask navigation, including Strict Mode mount replay', async () => {
  const shown = project();
  useLibraryStore.setState({ projects: [shown] });
  useEditorStore.setState({ hubOpen: false, document: null });
  expect(requestProjectVersionInspection(shown.id, shown.documents[0]!.id)).toBe(true);
  renderDetail(shown, undefined, true);
  await waitFor(() => expect(document.querySelector('[data-doc-versions-popover="ref-1"]')).not.toBeNull());
  await act(async () => { await new Promise(resolve => window.requestAnimationFrame(resolve)); });
  expect(document.querySelector('[data-doc-versions-popover="ref-1"]')).not.toBeNull();
});

it('suppresses the duplicate Added toast when the import banner accepts the result', async () => {
  const shown = project('project-1', []);
  useLibraryStore.setState({ projects: [shown] });
  const showToast = vi.fn();
  const publish = vi.fn(() => true);
  const capture = vi.fn(() => ({
    visit: {},
    projectId: shown.id,
    projectCreatedAt: shown.createdAt,
    projectName: { text: shown.name, truncated: false },
    route: 'detail-drop' as const,
    consumed: false,
  }));
  ingest.mockResolvedValueOnce({ added: 2, skipped: [], total: 2, stopped: false });
  getHandle.mockResolvedValueOnce(null);
  render(
    <CanvasActionsProvider>
      <InstallActions actions={{ showToast } as unknown as CanvasActions} />
      <HostedAccessGate>
        <TooltipProvider>
          <ProjectDetail
            importResults={{ capture, publish }}
            onBack={() => undefined}
            onDialogOpenChange={() => undefined}
            project={shown}
          />
        </TooltipProvider>
      </HostedAccessGate>
    </CanvasActionsProvider>,
  );

  dropOnDetail('project-1');
  await waitFor(() => expect(publish).toHaveBeenCalledTimes(1));
  expect(showToast).not.toHaveBeenCalled();
});

it('shows per-photo look state pills, compact dimensions, full filename text, auto-square, and the direct By Product toggle', async () => {
  const docs: LibraryDocumentRef[] = [
    {
      ...versionedDocument(),
      id: 'p-kept',
      title: '63-S-54368TN-standard-metal-locker_f2',
      width: 1000,
      height: 1000,
      source: { kind: 'snapshot', tileDocumentId: 'head-kept', fidelity: 'editable' },
    },
    {
      ...versionedDocument(),
      id: 'p-ready',
      title: '63-S-54368TN-standard-metal-locker_f3',
      width: 1000,
      height: 1000,
      versions: [],
      source: { kind: 'snapshot', tileDocumentId: 'head-ready', fidelity: 'editable' },
    },
    {
      ...versionedDocument(),
      id: 'p-check',
      title: '67-band-room-installation',
      width: 525,
      height: 639,
      versions: [],
      source: { kind: 'snapshot', tileDocumentId: 'head-check', fidelity: 'editable' },
    },
  ];
  const shown = project('project-1', docs);
  const job = {
    id: 'look-job-1',
    status: 'succeeded',
    updatedAt: 200,
    plan: {
      kind: PROJECT_METHOD_JOB_KIND,
      recipeId: 'look-1',
      recipeVersion: 1,
      target: { kind: 'project', projectId: shown.id },
      projectMethod: {
        projectCreatedAt: shown.createdAt,
        targets: docs.map(doc => ({ documentRefId: doc.id })),
      },
    },
  } as unknown as AutomationJobRecord;
  const items = [
    { ordinal: 0, documentRefId: 'p-kept', status: 'succeeded', startedAt: 150, methodKeep: { state: 'kept', publication: { headTileDocumentId: 'head-kept' } } },
    { ordinal: 1, documentRefId: 'p-ready', status: 'succeeded', startedAt: 150, methodResult: { resultId: 'res-ready' } },
    { ordinal: 2, documentRefId: 'p-check', status: 'skipped', startedAt: 150, error: { code: 'needs-check', message: 'Needs review' } },
  ] as unknown as AutomationJobItem[];
  const listItemsSpy = vi.spyOn(automationJobsDatabase, 'listItems').mockResolvedValue({ items, corruptCount: 0 });
  useAutomationJobsStore.setState({ jobs: [job] });
  useLibraryStore.setState({ projects: [shown] });

  try {
    const view = renderDetail(shown);
    await waitFor(() => {
      expect(document.querySelector('[data-project-doc-tile="p-kept"] [data-project-look-state="kept"]')?.textContent).toBe(PROJECT_GRID_COPY.lookStates.kept);
      expect(document.querySelector('[data-project-doc-tile="p-ready"] [data-project-look-state="ready"]')?.textContent).toBe(PROJECT_GRID_COPY.lookStates.ready);
      expect(document.querySelector('[data-project-doc-tile="p-check"] [data-project-look-state="needs-check"]')?.textContent).toBe(PROJECT_GRID_COPY.lookStates['needs-check']);
    });

    // Look-kept tile replaces V<n> with the Kept pill while showing compact pixel dimensions.
    expect(document.querySelector('[data-project-doc-meta="p-kept"]')?.textContent).toBe('1000 × 1000 px');
    expect(document.querySelector('[data-project-doc-meta="p-check"]')?.textContent).toBe('525 × 639 px');
    const keptTitle = document.querySelector<HTMLButtonElement>('[data-project-doc-title="p-kept"]')!;
    // The name is shortened once, by width (a truncating head and a fixed tail), never cut in the text itself.
    expect(keptTitle.textContent).toBe(docs[0]!.title);
    expect(keptTitle.textContent).toContain('_f2');

    // Auto-square defaults to true when >= 60% of project photos are square (2 of 3 = 66.7%).
    const firstTileFrame = document.querySelector<HTMLElement>('[data-project-doc-tile="p-kept"] > div')!;
    expect(firstTileFrame.style.aspectRatio).toBe('1 / 1');

    // Direct By Product toggle sits in the filter bar beside View.
    const byProduct = screen.getByRole('button', { name: PROJECT_GRID_COPY.byProduct });
    expect(byProduct.getAttribute('data-project-group-toggle')).toBe('true');
    expect(byProduct.getAttribute('aria-pressed')).toBe('false');

    // Explicit user preference overrides auto-square.
    view.unmount();
    writeProjectGridView(shown.id, { square: false });
    renderDetail(shown);
    const overriddenFrame = document.querySelector<HTMLElement>('[data-project-doc-tile="p-kept"] > div')!;
    expect(overriddenFrame.style.aspectRatio).toBe('');
  } finally {
    listItemsSpy.mockRestore();
    useAutomationJobsStore.setState({ jobs: [] });
  }
});

it('opens the unified export dialog from Export Photos and Export Shown with project scope options', async () => {
  const user = userEvent.setup();
  const docs: LibraryDocumentRef[] = [
    { ...versionedDocument(), id: 'e1', title: 'locker-1', width: 1000, height: 1000 },
    { ...versionedDocument(), id: 'e2', title: 'locker-2', width: 1000, height: 1000, versions: [] },
  ];
  const shown = project('export-proj', docs);
  const actions = { showToast: vi.fn() } as unknown as CanvasActions;
  useLibraryStore.setState({ projects: [shown] });
  useAutomationJobsStore.setState({ hydrationState: 'ready' });
  renderDetail(shown, actions);

  await user.click(screen.getByRole('button', { name: PROJECT_DETAIL_COPY.exportPhotos }));
  const projectDialog = await screen.findByRole('dialog', { name: 'Export Photos' });
  expect(within(projectDialog).getByRole('combobox', { name: 'Photos to include' }).textContent).toContain('All photos (2)');
  await user.click(within(projectDialog).getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Export Photos' })).toBeNull());

  // Filtering and clicking Export Shown routes through the same batch export review dialog.
  fireEvent.change(document.querySelector('[data-project-photo-title]')!, { target: { value: 'locker-1' } });
  await user.click(document.querySelector<HTMLButtonElement>('[data-doc-batch-export]')!);
  const shownDialog = await screen.findByRole('dialog', { name: 'Export Selected Photos' });
  expect(within(shownDialog).getByRole('button', { name: 'Export 1 Photo' })).toBeTruthy();
});

it('defaults the header export to the visible picks', async () => {
  const user = userEvent.setup();
  const docs = [
    { ...versionedDocument(), id: 'picked', flag: 'pick' as const },
    { ...versionedDocument(), id: 'unpicked' },
  ];
  const shown = project('export-picks', docs);
  useLibraryStore.setState({ projects: [shown] });
  useAutomationJobsStore.setState({ hydrationState: 'ready' });
  renderDetail(shown, { showToast: vi.fn() } as unknown as CanvasActions);

  await user.click(screen.getByRole('button', { name: PROJECT_PHOTO_QUERY_COPY.filters }));
  await user.click(screen.getByRole('button', { name: PROJECT_PHOTO_QUERY_COPY.picks }));
  await user.click(screen.getByRole('button', { name: PROJECT_DETAIL_COPY.exportPhotos }));
  const dialog = within(await screen.findByRole('dialog', { name: BATCH_EXPORT_REVIEW_COPY.projectTitle }));
  const scope = dialog.getByRole('combobox', { name: BATCH_EXPORT_REVIEW_COPY.scopeLabel });
  expect(scope.textContent).toContain(BATCH_EXPORT_REVIEW_COPY.scopeOption(PROJECT_BATCH_EXPORT_COPY.shownPicks, 1));
  expect(dialog.getByRole('button', { name: BATCH_EXPORT_REVIEW_COPY.confirm(1) })).toBeTruthy();
  expect(dialog.queryByRole('button', { name: BATCH_EXPORT_REVIEW_COPY.confirm(2) })).toBeNull();
});

describe('Project Detail export naming snapshot', () => {
  const selectedIds = ['041-7', '042-7', 'unmatched'];
  const expectedNames = ['SKU-041_7.jpg', 'SKU-042_7.jpg', 'unmatched.jpg'];
  const copy = BATCH_EXPORT_REVIEW_COPY;

  beforeEach(() => {
    Element.prototype.hasPointerCapture ??= () => false;
    Element.prototype.releasePointerCapture ??= () => undefined;
  });

  function catalogue() {
    const skuDocs: LibraryDocumentRef[] = ['041', '042'].flatMap(code => Array.from({ length: 7 }, (_, index) => ({
      ...versionedDocument(), versions: [],
      id: `${code}-${index + 1}`,
      title: `photo-${code}-${index + 1}.jpg`,
      product: { sku: `SKU-${code}`, imagePosition: index + 1 },
    })));
    const unmatched = { ...versionedDocument(), id: 'unmatched', title: 'unmatched.jpg', versions: [] };
    const universe = [...skuDocs, unmatched];
    const placeholder: LibraryDocumentRef = {
      ...unmatched, id: 'placeholder', title: 'unavailable',
      source: { kind: 'placeholder', reason: 'remote-pending' },
    };
    const shown = project('export-catalogue', [placeholder, ...universe].reverse());
    writeProjectGridView(shown.id, { sort: 'title' });
    batchExportSettings.writeRememberedBatchExportSettings({
      ...batchExportSettings.DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'sku',
    });
    useLibraryStore.setState({ projects: [shown], hubProjectId: shown.id });
    useAutomationJobsStore.setState({ hydrationState: 'ready' });
    return { shown, universe, catalogueOrder: sortDocuments(universe, 'title') };
  }

  function selectCataloguePhotos() {
    for (const id of selectedIds) {
      fireEvent.click(document.querySelector(`[data-project-photo-target="${id}"]`)!, { metaKey: true });
    }
  }

  it.each(['project', 'selected', 'look'] as const)(
    'forwards the opt-in and scoped snapshot through %s export without changing the project',
    async route => {
      const { shown, catalogueOrder } = catalogue();
      const user = userEvent.setup();
      batchExportSettings.writeRememberedBatchExportSettings({
        ...batchExportSettings.DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'sku', includeExportListCsv: true,
      });
      const run = vi.spyOn(batchExportDelivery, 'runConfiguredBatchExport').mockResolvedValue(null);
      const listItems = vi.spyOn(automationJobsDatabase, 'listItems');
      const libraryBefore = useLibraryStore.getState().projects;
      const editorBefore = useEditorStore.getState();
      try {
        renderDetail(shown, { showToast: vi.fn() } as unknown as CanvasActions);
        if (route !== 'look') selectCataloguePhotos();
        if (route === 'look') {
          exportKeptFixture = { projectId: shown.id, ids: selectedIds };
          await user.click(screen.getByRole('button', { name: PROJECT_METHODS_LAUNCH }));
          await user.click(await screen.findByRole('button', { name: PROJECT_METHODS_COPY.exportKept }, { timeout: 30_000 }));
        } else {
          await user.click(screen.getByRole('button', {
            name: route === 'project' ? PROJECT_DETAIL_COPY.exportPhotos : PROJECT_DOCUMENT_SELECTION_COPY.export,
          }));
        }
        const dialog = within(await screen.findByRole('dialog', {
          name: route === 'project' ? copy.projectTitle : route === 'look' ? copy.lookTitle : copy.title,
        }));
        if (route === 'project') {
          await user.click(dialog.getByRole('combobox', { name: copy.scopeLabel }));
          await user.click(await screen.findByRole('option', {
            name: copy.scopeOption(PROJECT_BATCH_EXPORT_COPY.photoScopes.selected, 3),
          }));
        }
        const list = dialog.getByRole<HTMLInputElement>('checkbox', { name: name => name.startsWith(copy.includeExportListLabel) });
        const audit = dialog.getByRole<HTMLInputElement>('checkbox', { name: copy.includeExportAuditLabel });
        expect(list.checked).toBe(true);
        expect(audit.checked).toBe(false);
        const readsBefore = listItems.mock.calls.length;
        await user.click(audit);
        await user.click(dialog.getByRole('button', { name: copy.zip(3) }));
        const subjects = catalogueOrder.filter(doc => selectedIds.includes(doc.id));
        await waitFor(() => expect(run).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
          refs: subjects,
          names: subjects.map(({ id, title }, index) => ({ id, title, fileName: expectedNames[index] })),
          settings: expect.objectContaining({ includeExportAuditCsv: true, includeExportListCsv: true }),
          auditContext: expect.objectContaining({
            universe: (route === 'project' ? catalogueOrder : subjects).map(({ id, title, product }) => ({ id, title, product })),
            selectedIds: new Set(selectedIds),
            lookStates: new Map(),
            lookStatus: 'ready',
          }),
        })));
        expect(listItems).toHaveBeenCalledTimes(readsBefore);
        expect(useLibraryStore.getState().projects).toBe(libraryBefore);
        expect(useEditorStore.getState()).toBe(editorBefore);
      } finally {
        exportKeptFixture = null;
        listItems.mockRestore();
        run.mockRestore();
      }
    },
  );

  it('passes a docSort catalogue snapshot for Export Selected', async () => {
    const { shown, catalogueOrder } = catalogue();
    const planner = vi.spyOn(batchExportSettings, 'planConfiguredBatchExportNames');
    const user = userEvent.setup();
    try {
      renderDetail(shown, { showToast: vi.fn() } as unknown as CanvasActions);
      selectCataloguePhotos();
      await user.click(screen.getByRole('button', { name: PROJECT_DOCUMENT_SELECTION_COPY.export }));
      const dialog = within(await screen.findByRole('dialog', { name: copy.title }));

      expect(planner).toHaveBeenLastCalledWith(
        catalogueOrder.filter(doc => selectedIds.includes(doc.id)), shown.name,
        expect.objectContaining({ namingPattern: 'sku' }), undefined, catalogueOrder,
      );
      const names: BatchExportPlanEntry[] | undefined = planner.mock.results.at(-1)?.value;
      expect(names?.map(entry => entry.fileName)).toEqual(expectedNames);
      expect(dialog.getByText(copy.previewMore(expectedNames[0]!, 2))).toBeTruthy();
    } finally {
      planner.mockRestore();
    }
  });

  it('returns to an open Review after a cancelled export, on the card that had focus', async () => {
    const { shown } = catalogue();
    exportKeptFixture = { projectId: shown.id, ids: [...selectedIds], cards: ['r1', 'r2', 'r3'] };
    rememberProjectMethodsFlow(shown.id, { reviewJobId: 'job-1' });
    const user = userEvent.setup();
    try {
      renderDetail(shown, { showToast: vi.fn() } as unknown as CanvasActions);
      (await screen.findByRole('group', { name: 'card r2' })).focus();
      await user.click(await screen.findByRole('button', { name: PROJECT_METHODS_COPY.exportKept }));
      await screen.findByRole('dialog', { name: copy.lookTitle });
      await user.keyboard('{Escape}');
      const launch = await screen.findByRole('button', { name: PROJECT_METHODS_LAUNCH });
      await waitFor(() => expect(document.activeElement).toBe(launch));
      expect(document.getElementById(launch.getAttribute('aria-describedby') ?? '')?.textContent).toMatch(/^Review open: \d+ ready, \d+ kept$/);
      await user.keyboard('{Enter}');
      expect((await screen.findByTestId('review-return')).textContent).toBe('job-1:r1');
      expect(launch.getAttribute('aria-describedby')).toBeNull();
    } finally {
      exportKeptFixture = null;
      rememberProjectMethodsFlow(shown.id, null);
    }
  });

  it('passes the same docSort catalogue snapshot from Look Export Kept', async () => {
    const { shown, catalogueOrder } = catalogue();
    const kept = [...selectedIds].reverse().map(id => catalogueOrder.find(doc => doc.id === id)!);
    exportKeptFixture = { projectId: shown.id, ids: kept.map(doc => doc.id) };
    const planner = vi.spyOn(batchExportSettings, 'planConfiguredBatchExportNames');
    const user = userEvent.setup();
    try {
      renderDetail(shown, { showToast: vi.fn() } as unknown as CanvasActions);
      await user.click(screen.getByRole('button', { name: PROJECT_METHODS_LAUNCH }));
      await user.click(await screen.findByRole('button', { name: PROJECT_METHODS_COPY.exportKept }));
      const dialog = within(await screen.findByRole('dialog', { name: copy.lookTitle }));
      await user.click(dialog.getByRole('combobox', { name: copy.namingLabel }));
      await user.click(await screen.findByRole('option', { name: copy.namingPatterns.sku }));

      expect(planner).toHaveBeenLastCalledWith(kept, shown.name, expect.objectContaining({
        namingPattern: 'sku', sourceChoice: 'edited',
      }), undefined, catalogueOrder);
      const names: BatchExportPlanEntry[] | undefined = planner.mock.results.at(-1)?.value;
      expect(names?.map(entry => entry.fileName)).toEqual([...expectedNames].reverse());
      expect(dialog.queryByRole('combobox', { name: copy.sourceLabel })).toBeNull();
    } finally {
      exportKeptFixture = null;
      planner.mockRestore();
    }
  });

  it('retains the open review naming snapshot when the project changes', async () => {
    const { shown, universe, catalogueOrder } = catalogue();
    const planner = vi.spyOn(batchExportSettings, 'planConfiguredBatchExportNames');
    const user = userEvent.setup();
    try {
      render(
        <CanvasActionsProvider>
          <InstallActions actions={{ showToast: vi.fn() } as unknown as CanvasActions} />
          <HostedAccessGate><TooltipProvider><RoutedProjectDetail /></TooltipProvider></HostedAccessGate>
        </CanvasActionsProvider>,
      );
      selectCataloguePhotos();
      const openReview = async () => {
        await user.click(screen.getByRole('button', { name: PROJECT_DETAIL_COPY.exportPhotos }));
        return within(await screen.findByRole('dialog', { name: copy.projectTitle }));
      };
      const dialog = await openReview();
      await user.click(dialog.getByRole('combobox', { name: copy.scopeLabel }));
      await user.click(await screen.findByRole('option', {
        name: copy.scopeOption(PROJECT_BATCH_EXPORT_COPY.photoScopes.selected, 3),
      }));
      const subjects = catalogueOrder.filter(doc => selectedIds.includes(doc.id));
      const updated = universe.map(doc => doc.id === '041-1' ? { ...doc, title: 'z-front.jpg' } : doc);
      const updatedOrder = sortDocuments(updated, 'title');
      act(() => useLibraryStore.setState({ projects: [{ ...shown, documents: updated }] }));
      fireEvent.change(dialog.getByLabelText(copy.suffixLabel), { target: { value: 'web' } });
      expect(planner).toHaveBeenLastCalledWith(
        subjects, shown.name, expect.objectContaining({ customSuffix: 'web' }), undefined, catalogueOrder,
      );
      await user.click(dialog.getByRole('button', { name: copy.cancel }));
      await openReview();
      expect(planner).toHaveBeenLastCalledWith(
        updatedOrder, shown.name, expect.objectContaining({ namingPattern: 'sku' }), undefined, updatedOrder,
      );
    } finally {
      planner.mockRestore();
    }
  });
});

it('removes empty/unopened traps, hides storage jargon in tile details, and force-closes Make These Consistent tooltip when open', async () => {
  const user = userEvent.setup();
  const emptyView = renderDetail(project('empty-clean', []));
  // Empty project hides the lonely Select Documents toggle and omits Add “No document”.
  expect(screen.queryByRole('button', { name: PROJECT_DOCUMENT_SELECTION_COPY.select })).toBeNull();
  expect(screen.queryByRole('button', { name: PROJECT_DOCUMENT_SELECTION_COPY.selectPhotos })).toBeNull();
  expect(screen.queryByRole('button', { name: PROJECT_CONTEXT_RETURN_COPY.continue })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Project options' }));
  expect(document.querySelector('[data-project-add-current]')).toBeNull();
  expect(screen.getByRole('menuitem', { name: PROJECT_DETAIL_COPY.addFiles })).toBeTruthy();
  expect(screen.getByRole('menuitem', { name: PROJECT_DETAIL_COPY.addFolderName })).toBeTruthy();
  expect(screen.getByRole('menuitem', { name: new RegExp(PROJECT_DETAIL_COPY.backupProjectName.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'u') })).toBeTruthy();
  await user.keyboard('{Escape}');
  emptyView.unmount();

  // Populated project with a previously opened photo shows Continue This Project, Check Set…, and clean tile details.
  const openedRef: LibraryDocumentRef = {
    ...versionedDocument(),
    id: 'opened-1',
    title: '61362GY-A_f1',
    width: 1000,
    height: 1000,
    lastOpenedAt: 500,
    source: { kind: 'snapshot', tileDocumentId: 'head-1', fidelity: 'editable' },
  };
  const shown = project('populated-clean', [openedRef, { ...versionedDocument(), id: 'p2', title: 'p2' }, { ...versionedDocument(), id: 'p3', title: 'p3' }]);
  useLibraryStore.setState({ projects: [shown] });
  renderDetail(shown);

  expect(screen.getByRole('button', { name: PROJECT_CONTEXT_RETURN_COPY.continue })).toBeTruthy();
  const checkButton = screen.getByRole('button', { name: PROJECT_DETAIL_COPY.check });
  await user.hover(checkButton);
  expect(await screen.findByRole('tooltip', { name: PROJECT_DETAIL_COPY.checkTooltip })).toBeTruthy();
  await user.unhover(checkButton);

  // Tile details popover uses singular Rename Photo, dimensionText, Open in Editor, and omits Editable / Legacy snapshot.
  await user.click(screen.getByRole('button', { name: PROJECT_GRID_COPY.details(openedRef.title) }));
  const details = document.querySelector<HTMLElement>('[data-project-doc-details="opened-1"]')!;
  expect(within(details).getByRole('button', { name: PROJECT_GRID_COPY.renameOne })).toBeTruthy();
  expect(within(details).getByText('1000 × 1000 px · 1 layer')).toBeTruthy();
  expect(within(details).getByText(PROJECT_OPEN_SESSION_COPY.savedSource)).toBeTruthy();
  expect(details.textContent).not.toContain('Editable');
  expect(details.textContent).not.toContain('Legacy snapshot');
  expect(details.querySelector('[data-project-doc-fidelity]')).toBeNull();
  await user.keyboard('{Escape}');

  // Hovering Make These Consistent opens its tooltip, and clicking immediately closes the tooltip when the modal opens.
  const methodsButton = screen.getByRole('button', { name: PROJECT_METHODS_LAUNCH });
  await user.hover(methodsButton);
  expect(await screen.findByRole('tooltip', { name: PROJECT_METHODS_LAUNCH_HINT })).toBeTruthy();
  await user.click(methodsButton);
  await waitFor(() => expect(screen.queryByRole('tooltip', { name: PROJECT_METHODS_LAUNCH_HINT })).toBeNull());
});

it('does not leave the Make These Consistent hint open over the grid after its dialog closes', async () => {
  const user = userEvent.setup();
  const shown = project('methods-hint-close', ['h1', 'h2', 'h3'].map(id => ({ ...versionedDocument(), id, title: id })));
  useLibraryStore.setState({ projects: [shown] });
  renderDetail(shown);
  const methodsButton = screen.getByRole('button', { name: PROJECT_METHODS_LAUNCH });
  await user.click(methodsButton);
  await screen.findByRole('dialog');
  await user.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  // Focus goes back to the button; that return must not open the hint, which would then sit over the photos.
  await waitFor(() => expect(document.activeElement).toBe(methodsButton));
  await new Promise(resolve => setTimeout(resolve, 400));
  expect(screen.queryByRole('tooltip', { name: PROJECT_METHODS_LAUNCH_HINT })).toBeNull();
  // A later hover still shows it.
  await user.unhover(methodsButton);
  await user.hover(methodsButton);
  expect(await screen.findByRole('tooltip', { name: PROJECT_METHODS_LAUNCH_HINT })).toBeTruthy();
});

describe('Project Detail reviewed selection export', () => {
  const copy = BATCH_EXPORT_REVIEW_COPY;
  const originalTabs = useDocumentTabsStore.getState();
  const originalSync = getProjectSyncBackend();

  function observeSelectionRun() {
    const run = vi.fn();
    const useSelection = selectionPort.useProjectDocumentSelection;
    vi.spyOn(selectionPort, 'useProjectDocumentSelection').mockImplementation((...args) => {
      const selection = useSelection(...args);
      return { ...selection, run: (...runArgs) => { run(...runArgs); return selection.run(...runArgs); } };
    });
    return run;
  }

  async function reviewedCatalogue() {
    const ids = ['kept', 'original', 'omit', 'unresolved'];
    const readOldOriginal = vi.fn().mockRejectedValue(new Error('Old original handle was read'));
    const docs = ids.map((id): LibraryDocumentRef => ({
      ...versionedDocument(), id, title: id + '.png',
      revisionAtAdd: id === 'kept' ? 2 : 1,
      source: { kind: 'snapshot', tileDocumentId: id === 'kept' ? 'kept-output' : `input-${id}` },
      ...(id === 'original' ? { originalHandle: { kind: 'file', name: 'old-original.png', getFile: readOldOriginal } as unknown as FileSystemFileHandle } : {}),
      versions: id === 'kept' ? [{ id: 'prior', tileDocumentId: 'input-kept', savedAt: 1, estimatedBytes: 64, revisionAtSave: 1 }] : [],
    }));
    const shown = project('reviewed-catalogue', docs);
    const version = await handBuiltMethodVersion({ ...HAND_BUILT_DEFAULTS, name: 'White Catalogue', request: 'Center the product' });
    const job = {
      id: 'reviewed-job', status: 'succeeded', updatedAt: 200, createdAt: 100,
      plan: {
        kind: PROJECT_METHOD_JOB_KIND,
        target: { kind: 'project', projectId: shown.id },
        projectMethod: {
          versionJson: JSON.stringify(version), projectCreatedAt: shown.createdAt,
          targets: ids.map(id => ({ documentRefId: id, headTileDocumentId: `input-${id}`, revisionAtAdd: 1, versionCount: 0 })),
        },
      },
    } as unknown as AutomationJobRecord;
    const items = ids.map((documentRefId, ordinal) => ({
      jobId: job.id, ordinal, documentRefId, status: ordinal === 0 ? 'succeeded' : 'skipped',
      ...(ordinal === 0 ? {
        methodResult: { candidateId: 'kept-candidate' },
        methodKeep: {
          operationId: 'keep-op', state: 'kept',
          publication: { operationId: 'keep-op', versionId: 'prior', headTileDocumentId: 'kept-output', priorHeadTileDocumentId: 'input-kept', documentRevision: 2 },
        },
      } : {
        methodFailureJson: JSON.stringify({ failures: [[null, 'not-separated', 'source-enlargement-required', 'mark-overlap'][ordinal]] }),
        error: { code: 'needs-check', message: 'Needs review' },
      }),
    })) as unknown as AutomationJobItem[];
    vi.spyOn(automationJobsDatabase, 'listItems').mockResolvedValue({ items, corruptCount: 0 });
    useLibraryStore.setState({ projects: [shown], hubProjectId: shown.id });
    useAutomationJobsStore.setState({ jobs: [job], hydrationState: 'ready' });
    const showToast = vi.fn();
    renderDetail(shown, { showToast } as unknown as CanvasActions);
    act(() => requestProjectMethodReview(shown.id, job.id));
    const user = userEvent.setup();
    for (const kind of ['original', 'omit'] as const) {
      const photo = await screen.findByRole('heading', { name: kind + '.png' });
      await user.click(within(photo.closest('details')!).getByRole('button', { name: GROUP_COPY[kind](1) }));
      const dialog = within(await screen.findByRole('alertdialog'));
      await user.click(dialog.getByRole('button', { name: GROUP_COPY[kind](1) }));
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    }
    return { shown, job, items, user, showToast, readOldOriginal };
  }

  afterEach(() => {
    reviewedExportClaim = null;
    repeatReviewedExportIds = false;
    useDocumentTabsStore.setState(originalTabs);
    registerProjectSyncBackend(originalSync);
    forgetProjectDocumentLink('unsaved-export-trap');
    vi.restoreAllMocks();
  });

  // Export Reviewed Selection lives in the Review footer's More menu.
  const openExportReviewed = async () => {
    fireEvent.keyDown(screen.getByRole('button', { name: 'More review actions' }), { key: 'Enter' });
    fireEvent.click(await screen.findByRole('menuitem', { name: GROUP_COPY.exportReviewed }));
  };

  it('exports one mixed selection through the real review and delivery ports', async () => {
    repeatReviewedExportIds = true;
    const run = vi.spyOn(batchExportDelivery, 'runConfiguredBatchExport');
    const loadHead = vi.spyOn(projectDocuments, 'loadProjectDocumentComposite').mockResolvedValue({
      width: 8, height: 8, data: new Uint8Array(8 * 8 * 4),
    });
    vi.spyOn(exportEncoder, 'encodePixelsToBlob').mockResolvedValue(new Blob(['export']));
    const write = vi.spyOn(exportEncoder, 'downloadBlob').mockImplementation(() => undefined);
    const mark = vi.spyOn(useLibraryStore.getState(), 'setDocumentsMark');
    const publish = vi.spyOn(automationJobsDatabase, 'writeMethodPublicationData');
    const jobWrite = vi.spyOn(automationJobsDatabase, 'writeMethodKeepJournal');
    const sync = vi.fn(async () => { throw new Error('Unexpected sync operation'); });
    registerProjectSyncBackend({ canMutateCloud: true, refresh: sync,
      enableBackup: sync, disableBackup: sync, backupNow: sync, downloadRemoteProject: sync,
      downloadRemoteDocument: sync, recoverRemoteDocument: sync, deleteRemoteProject: sync,
      deleteLocalAndCloudProject: sync, invalidateForAuthChange: sync,
    });
    const network = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Offline fixture'));
    const { shown, user, readOldOriginal } = await reviewedCatalogue();
    const before = useLibraryStore.getState().projects;
    const unsaved = { ...createDocument({ id: 'unsaved-export-trap', name: 'Unsaved trap', width: 8, height: 8 }), revision: 17 };
    act(() => {
      useEditorStore.setState({ document: unsaved, dirty: true });
      rememberProjectDocumentLink(unsaved.id, projectDocumentLink(shown.id, shown.documents[1]!, 1, shown.createdAt));
      const tab = { id: 'dirty-export-tab', title: unsaved.name, kind: 'document' as const, dirty: true, memoryBytes: 0, session: null };
      useDocumentTabsStore.setState({ tabs: [tab], activeTabId: tab.id });
    });
    const history = useEditorStore.getState().history;
    loadHead.mockClear();
    await openExportReviewed();
    const dialog = within(await screen.findByRole('dialog', { name: copy.lookTitle }));
    expect(dialog.queryByRole('combobox', { name: copy.sourceLabel })).toBeNull();
    expect(dialog.getByText(copy.unsavedPhotos(1))).toBeTruthy();
    await user.click(dialog.getByRole('button', { name: copy.confirm(2) }));
    await waitFor(() => expect(run).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      refs: shown.documents.slice(0, 2),
      settings: expect.objectContaining({ sourceChoice: 'edited' }),
    })));
    expect(run.mock.calls[0]![0].refs.map(ref => ref.source)).toEqual([
      { kind: 'snapshot', tileDocumentId: 'kept-output' }, { kind: 'snapshot', tileDocumentId: 'input-original' },
    ]);
    await waitFor(() => expect(write).toHaveBeenCalledTimes(2));
    expect(loadHead.mock.calls).toEqual([['kept-output'], ['input-original']]);
    expect(write.mock.calls.map(([, name]) => name)).toEqual(['kept.jpg', 'original.jpg']);
    expect(mark).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
    expect(jobWrite).not.toHaveBeenCalled();
    expect(network).not.toHaveBeenCalled();
    expect(sync).not.toHaveBeenCalled();
    expect(readOldOriginal).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history).toBe(history);
    expect(useLibraryStore.getState().projects).toBe(before);
  });

  it('delivers a Use the Original fix and drops a newer Leave It Out fix in the reviewed export', async () => {
    const run = observeSelectionRun();
    const { shown, user } = await reviewedCatalogue();
    const photo = (id: string) => shown.documents.find(ref => ref.id === id)!;
    const later = Date.now() + 60_000;
    const ledgerHead = (id: string) => ({ tileDocumentId: `input-${id}`, revisionAtAdd: 1, versionCount: 0 });
    // `unresolved` has no group decision; `original` has an older group decision that the newer fix replaces.
    expect(recordFix(shown, { jobId: 'reviewed-job', ordinal: 3, kind: 'original', recordedHead: ledgerHead('unresolved') },
      photo('unresolved'), undefined, later)).toBe(true);
    expect(recordFix(shown, { jobId: 'reviewed-job', ordinal: 1, kind: 'left-out', recordedHead: ledgerHead('original') },
      photo('original'), undefined, later)).toBe(true);
    await openExportReviewed();
    const dialog = within(await screen.findByRole('dialog', { name: copy.lookTitle }));
    await user.click(dialog.getByRole('button', { name: copy.confirm(2) }));
    await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    expect(JSON.stringify(run.mock.calls[0])).toContain('input-unresolved');
    expect(JSON.stringify(run.mock.calls[0])).not.toContain('input-original');
  });

  it.each(['omit', 'unresolved'])('refuses an injected %s export claim', async id => {
    reviewedExportClaim = { kept: ['kept'], originals: [id] };
    const delivery = vi.spyOn(batchExportDelivery, 'runConfiguredBatchExport').mockResolvedValue(null);
    const { showToast } = await reviewedCatalogue();
    fireEvent.click(screen.getByText('Submit export claim'));
    await waitFor(() => expect(showToast).toHaveBeenCalledWith(GROUP_COPY.exportChanged, 'error'));
    expect(screen.queryByRole('dialog', { name: copy.lookTitle })).toBeNull();
    expect(delivery).not.toHaveBeenCalled();
  });

  it.each(['kept', 'original'])('refuses a changed %s head before selection.run', async id => {
    const run = observeSelectionRun();
    const { shown, user, showToast } = await reviewedCatalogue();
    await openExportReviewed();
    const dialog = within(await screen.findByRole('dialog', { name: copy.lookTitle }));
    act(() => useLibraryStore.setState({ projects: [{ ...shown, documents: shown.documents.map(ref => ref.id === id
      ? { ...ref, source: { kind: 'snapshot', tileDocumentId: 'replaced-after-review' } } : ref) }] }));
    await user.click(dialog.getByRole('button', { name: copy.confirm(2) }));
    await waitFor(() => expect(showToast).toHaveBeenCalledWith(GROUP_COPY.exportChanged, 'error'));
    expect(run).not.toHaveBeenCalled();
  });

  it.each(['decision undone', 'membership swapped'])('refuses an export after %s while the dialog is open', async change => {
    const run = observeSelectionRun();
    const { shown, job, items, user, showToast } = await reviewedCatalogue();
    await openExportReviewed();
    const dialog = within(await screen.findByRole('dialog', { name: copy.lookTitle }));
    if (change === 'decision undone') {
      const store = createProjectMethodGroupDecisions(shown);
      const read = store.load(job.id);
      expect(read.ok && store.undo({ jobId: job.id, entries: [...read.records.values()].filter(record => record.kind === 'original') })).toEqual({ ok: true });
    } else {
      const original = items.findIndex(item => item.documentRefId === 'original');
      items[original] = { ...items[original]!, documentRefId: 'outside-selection' };
    }
    await user.click(dialog.getByRole('button', { name: copy.confirm(2) }));
    await waitFor(() => expect(showToast).toHaveBeenCalledWith(GROUP_COPY.exportChanged, 'error'));
    expect(run).not.toHaveBeenCalled();
  });
});
