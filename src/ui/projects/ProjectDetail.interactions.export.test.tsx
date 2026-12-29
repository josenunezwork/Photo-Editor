// @vitest-environment jsdom
import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BatchExportPlanEntry } from '@/lib/library/batchExport';
import * as batchExportSettings from '@/lib/library/batchExportSettings';
import * as batchExportNamePlanner from '@/lib/library/batchExportNamePlanner';
import { writeProjectExportSettings } from '@/lib/library/projectExportSettings';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { PROJECT_METHOD_JOB_KIND } from '@/lib/automation/project/jobs/projectMethodTypes';
import { PROJECT_METHODS_COPY } from '@/ui/projects/project-methods-lazy/projectMethodsCopy';
import type { AutomationJobItem, AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useEditorStore } from '@/state/editorStore';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { clearProjectChanges, newestProjectChange, newestTakenBackChange, recordedWrite, takeBackProjectChange } from '@/state/projectUndoStack';
import { getProjectSyncBackend, registerProjectSyncBackend, useLibraryStore } from '@/state/libraryStore';
import { CanvasActionsProvider, type CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { HostedAccessGate } from '@/ui/hosted/HostedAccessGate';
import { TooltipProvider } from '@/ui/primitives';
import { writeProjectGridView } from './projectGridViewState';
import { sortDocuments } from './browserModel';
import { PROJECT_BATCH_EXPORT_COPY } from './projectBatchExportCopy';
import { BATCH_EXPORT_REVIEW_COPY } from './batch-export-review-lazy/batchExportReviewCopy';
import * as batchExportDelivery from './batch-export-review-lazy/batchExportDelivery';
import { exportLeftOutText } from './batch-export-review-lazy/export-record/exportRecordCopy';
import { PROJECT_STATUS_BAND_COPY } from './catalogue-flow/projectStatusBandCopy';
import { recordFix } from './projectMethodFixRecords';
import { PROJECT_GRID_COPY } from './projectGridCopy';
import { PROJECT_OPEN_SESSION_COPY } from './projectOpenSessionCopy';
import { PROJECT_CARD_COPY } from './projectCardCopy';
import { PROJECT_DETAIL_COPY, PROJECT_DOCUMENT_SELECTION_COPY } from './projectDetailCopy';
import { PROJECT_BUSY_REFUSAL } from './refusedProjectControlCopy';
import { PROJECT_LOOKS_LAUNCH, PROJECT_METHODS_LAUNCH, PROJECT_METHODS_LAUNCH_HINT, rememberProjectMethodReturn, requestProjectInstructions, requestProjectMethodReview, requestProjectMethods, rememberProjectMethodsFlow, takeProjectMethodReturn } from './projectMethodsRequest';
import { PROJECT_CONTEXT_RETURN_COPY } from './projectContextReturnCopy';
import type { ProjectLooksDialogProps } from './project-methods-lazy/ProjectLooksDialog';
import { PROJECT_METHOD_FIX_COPY as FIX_COPY } from './project-methods-lazy/projectMethodFixCopy';
import { PROJECT_METHOD_GROUP_DECISION_COPY as GROUP_COPY } from './project-methods-lazy/projectMethodGroupDecisionCopy';
import { HAND_BUILT_DEFAULTS, handBuiltMethodVersion } from './project-methods-lazy/projectMethodHandBuilt';
import * as selectionPort from './useProjectDocumentSelection';
import { useProjectWaiting } from './useProjectWaiting';
import * as projectDocuments from '@/lib/library/projectDocuments';
import * as exportEncoder from '@/lib/export/exportFormats';
import { createDocument } from '@/model/Document';
import { forgetProjectDocumentLink, projectDocumentLink, rememberProjectDocumentLink } from './projectDocumentLinkage';
import { captureGroupDecision, createProjectMethodGroupDecisions } from './project-methods-lazy/projectMethodGroupDecisions';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installProjectDetailHarness, versionedDocument, project, InstallActions, renderDetail, RoutedProjectDetail } from './ProjectDetail.interactions.harness';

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

let repeatReviewedExportIds = false;
let reviewedExportClaim: { kept: readonly string[]; originals: readonly string[] } | null = null;
let exportKeptFixture: { projectId: string; ids: readonly string[]; cards?: readonly string[] } | null = null;
vi.mock('@/ui/projects/project-methods-lazy/ProjectLooksDialog', async importOriginal => {
  const actual = await importOriginal<typeof import('./project-methods-lazy/ProjectLooksDialog')>();
  return {
    ...actual,
    ProjectLooksDialog: (props: ProjectLooksDialogProps) => {
      const fixture = exportKeptFixture;
      if (fixture?.projectId !== props.project.id) {
        const claim = reviewedExportClaim;
        return <><actual.ProjectLooksDialog {...props} onExportReviewed={repeatReviewedExportIds && props.onExportReviewed ?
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

installProjectDetailHarness();


/** The header's Looks…; the band offers a second Looks… before any look, so tests of the header name it by its seat. */
const headerLooks = () => {
  const header = screen.getAllByRole('button', { name: PROJECT_LOOKS_LAUNCH }).find(button => button.hasAttribute('data-project-methods-open'));
  if (!header) throw new Error('no header Looks…');
  return header;
};

beforeEach(() => {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => undefined;
});

describe('Project Detail export naming snapshot', () => {
  const selectedIds = ['041-7', '042-7', 'unmatched'];
  const expectedNames = ['SKU-041_7.jpg', 'SKU-042_7.jpg', 'unmatched.jpg'];
  const copy = BATCH_EXPORT_REVIEW_COPY;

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
    writeProjectExportSettings(shown.id, { settings: {
      ...batchExportSettings.DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'sku',
    } });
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
      writeProjectExportSettings(shown.id, { settings: {
        ...batchExportSettings.DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'sku', includeExportListCsv: true,
      } });
      const run = vi.spyOn(batchExportDelivery, 'runConfiguredBatchExport').mockResolvedValue(null);
      const listItems = vi.spyOn(automationJobsDatabase, 'listItems');
      const libraryBefore = useLibraryStore.getState().projects;
      const editorBefore = useEditorStore.getState();
      try {
        renderDetail(shown, { showToast: vi.fn() } as unknown as CanvasActions);
        if (route !== 'look') selectCataloguePhotos();
        if (route === 'look') {
          exportKeptFixture = { projectId: shown.id, ids: selectedIds };
          await user.click(headerLooks());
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
          // The photo on another device is never exportable, so the sheet says it stays behind.
          expect(dialog.getByText('15 photos · 1 left out: on another device')).toBeTruthy();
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

  it('keeps a busy header Export focusable, names why, and refuses the review until work settles', async () => {
    const { shown } = catalogue();
    const user = userEvent.setup();
    type WorkPorts = Parameters<typeof selectionPort.useProjectDocumentSelection>[2];
    const ports = { current: null as WorkPorts | null };
    const useSelection = selectionPort.useProjectDocumentSelection;
    const spy = vi.spyOn(selectionPort, 'useProjectDocumentSelection').mockImplementation((...args) => {
      ports.current = args[2];
      return useSelection(...args);
    });
    try {
      renderDetail(shown, { showToast: vi.fn() } as unknown as CanvasActions);
      const exportPhotos = document.querySelector<HTMLButtonElement>('[data-project-export-photos]')!;
      expect(screen.getByRole('button', { name: PROJECT_DETAIL_COPY.exportPhotos })).toBe(exportPhotos);
      expect(exportPhotos.getAttribute('aria-disabled')).toBeNull();

      // Any document action holds the project busy through the same claim the selection uses.
      act(() => { expect(ports.current!.claim()).toBe(true); });
      expect(exportPhotos.disabled).toBe(false);
      expect(exportPhotos.getAttribute('aria-disabled')).toBe('true');
      expect(screen.getByRole('button', { name: name => name.endsWith(' — ' + PROJECT_BUSY_REFUSAL) })).toBe(exportPhotos);
      exportPhotos.focus();
      expect(document.activeElement).toBe(exportPhotos);
      await user.click(exportPhotos);
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
      expect(screen.queryByRole('dialog', { name: copy.projectTitle })).toBeNull();

      // Settled: the same button opens the review again, so the refusal above was not vacuous.
      act(() => ports.current!.release());
      expect(exportPhotos.getAttribute('aria-disabled')).toBeNull();
      expect(exportPhotos.getAttribute('aria-label')).toBe(PROJECT_DETAIL_COPY.exportPhotos);
      await user.click(exportPhotos);
      expect(await screen.findByRole('dialog', { name: copy.projectTitle })).toBeTruthy();
    } finally {
      spy.mockRestore();
    }
  });

  it('passes a docSort catalogue snapshot for Export Selected', async () => {
    const { shown, catalogueOrder } = catalogue();
    const planner = vi.spyOn(batchExportNamePlanner, 'planConfiguredBatchExportNames');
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
      const launch = await waitFor(() => headerLooks());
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
    const planner = vi.spyOn(batchExportNamePlanner, 'planConfiguredBatchExportNames');
    const user = userEvent.setup();
    try {
      renderDetail(shown, { showToast: vi.fn() } as unknown as CanvasActions);
      await user.click(headerLooks());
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
    const planner = vi.spyOn(batchExportNamePlanner, 'planConfiguredBatchExportNames');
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
  // The empty project's drop box is the one place to add photos, so Options has no copy of it.
  expect(screen.queryByRole('menuitem', { name: PROJECT_DETAIL_COPY.addFiles })).toBeNull();
  expect(screen.getByRole('menuitem', { name: PROJECT_DETAIL_COPY.addFolderName })).toBeTruthy();
  expect(screen.getByRole('menuitem', { name: new RegExp(PROJECT_DETAIL_COPY.backupProjectName.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'u') })).toBeTruthy();
  await user.keyboard('{Escape}');
  expect(document.querySelector('[data-project-documents-empty] [data-project-add-photos]')).not.toBeNull();
  emptyView.unmount();

  // Populated project with a previously opened photo shows Continue This Project and clean tile details.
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

  // Continue This Project is always the first ⋯ item, never a header button.
  expect(screen.queryByRole('button', { name: PROJECT_CONTEXT_RETURN_COPY.continue })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Project options' }));
  const firstOption = (await screen.findAllByRole('menuitem'))[0];
  expect(firstOption?.getAttribute('aria-label')).toBe(PROJECT_CONTEXT_RETURN_COPY.continue);
  expect(firstOption?.getAttribute('data-project-continue')).toBe('true');
  await user.keyboard('{Escape}');
  // Find Outliers is retired on this page: the first row and the need-you lines took its place.
  expect(screen.queryByRole('button', { name: 'Find Outliers…' })).toBeNull();

  // Tile details popover uses singular Rename Photo, dimensionText, Open in Editor, and omits Editable / Legacy snapshot.
  await user.click(screen.getByRole('button', { name: PROJECT_GRID_COPY.details(openedRef.title) }));
  const details = document.querySelector<HTMLElement>('[data-project-doc-details="opened-1"]')!;
  expect(within(details).getByRole('button', { name: PROJECT_GRID_COPY.renameOne })).toBeTruthy();
  expect(within(details).getByText('1000 × 1000 px · 1 layer')).toBeTruthy();
  expect(within(details).getByText(PROJECT_OPEN_SESSION_COPY.savedSource)).toBeTruthy();
  expect(details.textContent).not.toContain('Editable');
  expect(details.textContent).not.toContain('Legacy snapshot');
  expect(details.querySelector('[data-project-doc-fidelity]')).toBeNull();
  // One Escape closes the details; no tooltip repeating Rename Photo is open to take it first.
  await user.keyboard('{Escape}');
  await waitFor(() => expect(details.isConnected).toBe(false));

  // Hovering Make These Consistent opens its tooltip, and clicking immediately closes the tooltip when the modal opens.
  const methodsButton = headerLooks();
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
  const methodsButton = headerLooks();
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

it('opens the same Looks dialog from the band’s Looks… before any look, through the header’s handler', async () => {
  const user = userEvent.setup();
  const shown = project('methods-band-looks', ['b1', 'b2', 'b3'].map(id => ({ ...versionedDocument(), id, title: id, versions: [] })));
  useLibraryStore.setState({ projects: [shown] });
  renderDetail(shown);
  const band = screen.getAllByRole('button', { name: PROJECT_LOOKS_LAUNCH })
    .find(button => button.getAttribute('data-catalogue-band-primary') === 'open-looks');
  expect(band).toBeTruthy();
  await user.click(band!);
  expect(await screen.findByRole('dialog', { name: PROJECT_METHODS_COPY.title })).toBeTruthy();
});

it('opens the header\u2019s Looks dialog, not Make These Consistent, for a queued Looks request from Ask', async () => {
  const shown = project('methods-ask-looks', ['a1', 'a2', 'a3'].map(id => ({ ...versionedDocument(), id, title: id })));
  useLibraryStore.setState({ projects: [shown] });
  renderDetail(shown);
  act(() => requestProjectMethods(shown.id, { looks: true }));
  expect(await screen.findByRole('dialog', { name: PROJECT_METHODS_COPY.title })).toBeTruthy();
  expect(screen.queryByRole('dialog', { name: PROJECT_METHODS_LAUNCH })).toBeNull();
});

it('unfolds Instructions for Ask, with focus on its row, when Ask asks for them', async () => {
  const shown = project('ask-edit-instructions', [versionedDocument()]);
  useLibraryStore.setState({ projects: [shown] });
  requestProjectInstructions(shown.id);
  renderDetail(shown);
  const row = () => document.querySelector<HTMLElement>('[data-project-brief-toggle]')!;
  await waitFor(() => expect(row().getAttribute('aria-expanded')).toBe('true'));
  await waitFor(() => expect(document.activeElement).toBe(row()));
});

it('opens ProjectLooksDialog scoped to one photo on targetPhotoIds even if a Review return was queued', async () => {
  const shown = project('methods-target-photo', ['t1', 't2', 't3'].map(id => ({ ...versionedDocument(), id, title: id })));
  useLibraryStore.setState({ projects: [shown] });
  rememberProjectMethodReturn(shown.id, { jobId: 'older-review-job', afterRefId: 't2' });
  requestProjectMethods(shown.id, { targetPhotoIds: ['t2'] });
  renderDetail(shown);
  const dialog = await screen.findByRole('dialog', { name: PROJECT_METHODS_COPY.title });
  expect(await within(dialog).findByText(new RegExp(PROJECT_METHODS_COPY.runSelection(1).replace(/[()]/g, '\\$&')))).toBeTruthy();
});

it('sends one photo from its card through the export window, and its untouched file only after a yes to that', async () => {
  const untouched = new File([new Uint8Array([255, 216, 255, 225, 7])], 'lamp.jpg', { type: 'image/jpeg' });
  const handle = { kind: 'file', name: 'lamp.jpg', getFile: async () => untouched, queryPermission: async () => 'granted', requestPermission: async () => 'granted' } as unknown as FileSystemFileHandle;
  const lamp: LibraryDocumentRef = { ...versionedDocument(), id: 'lamp', title: 'lamp', versions: [], source: { kind: 'handle', handle } };
  const shown = project('one-photo', [lamp, { ...versionedDocument(), id: 'other', title: 'other', versions: [] }]);
  useLibraryStore.setState({ projects: [shown], hubProjectId: shown.id });
  useAutomationJobsStore.setState({ hydrationState: 'ready' });
  const download = vi.spyOn(exportEncoder, 'downloadBlob').mockReturnValue(undefined);
  const user = userEvent.setup();
  try {
    renderDetail(shown, { showToast: vi.fn() } as unknown as CanvasActions);
    const press = async (selector: string) => {
      if (!document.querySelector(selector)) await user.click(screen.getByRole('button', { name: PROJECT_GRID_COPY.details('lamp') }));
      await user.click(await waitFor(() => { const button = document.querySelector<HTMLElement>(selector); if (!button) throw new Error(selector); return button; }));
    };
    await press('[data-project-doc-export="lamp"]');
    const review = within(await screen.findByRole('dialog', { name: BATCH_EXPORT_REVIEW_COPY.projectTitle }));
    expect(review.getByRole('button', { name: BATCH_EXPORT_REVIEW_COPY.confirm(1) })).toBeTruthy();
    expect(download).not.toHaveBeenCalled();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: BATCH_EXPORT_REVIEW_COPY.projectTitle })).toBeNull());

    for (const answer of ['Cancel', 'Save Original File']) {
      await press('[data-project-doc-save-original="lamp"]');
      const ask = within(await screen.findByRole('dialog', { name: 'Save the original file?' }));
      expect(download).not.toHaveBeenCalled();
      await user.click(ask.getByRole('button', { name: answer }));
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Save the original file?' })).toBeNull());
    }
    await waitFor(() => expect(download).toHaveBeenCalledExactlyOnceWith(untouched, 'lamp.jpg'));
  } finally {
    download.mockRestore();
  }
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

  /** One finished run: `kept` was kept, every other photo is held for the person. */
  async function catalogueFixture(ids: readonly string[]) {
    const readOldOriginal = vi.fn().mockRejectedValue(new Error('Old original handle was read'));
    const docs = ids.map((id): LibraryDocumentRef => ({
      ...versionedDocument(), id, title: id + '.png',
      revisionAtAdd: id === 'kept' ? 2 : 1,
      source: { kind: 'snapshot', tileDocumentId: id === 'kept' ? 'kept-output' : `input-${id}` },
      ...(id === 'original' ? { originalHandle: { kind: 'file', name: 'old-original.png',
        // The project page looks at its size and date; nobody may read it.
        getFile: async () => ({ name: 'old-original.png', size: 1, lastModified: Date.now(), arrayBuffer: readOldOriginal, slice: readOldOriginal, stream: readOldOriginal }) } as unknown as FileSystemFileHandle } : {}),
      versions: id === 'kept' ? [{ id: 'prior', tileDocumentId: 'input-kept', savedAt: 1, estimatedBytes: 64, revisionAtSave: 1 }] : [],
    }));
    const shown = project('reviewed-catalogue', docs);
    const version = await handBuiltMethodVersion({ ...HAND_BUILT_DEFAULTS, name: 'White Catalogue', request: 'Center the product' });
    const job = {
      id: 'reviewed-job', status: 'succeeded', updatedAt: 200, createdAt: 100, outcome: { kind: 'succeeded', completedAt: 200 },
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
    return { shown, job, items, readOldOriginal };
  }

  async function reviewedCatalogue() {
    const { shown, job, items, readOldOriginal } = await catalogueFixture(['kept', 'original', 'omit', 'unresolved']);
    const showToast = vi.fn();
    renderDetail(shown, { showToast } as unknown as CanvasActions);
    act(() => requestProjectMethodReview(shown.id, job.id));
    const user = userEvent.setup();
    for (const kind of ['original', 'omit'] as const) {
      const photo = await screen.findByRole('heading', { name: kind + '.png' });
      const group = within(photo.closest('details')!);
      // A photo too small for the look leads with its size fixes, so leaving it out is in the group's More menu.
      if (kind === 'omit') {
        await user.click(group.getByRole('button', { name: /^More: / }));
        await user.click(await screen.findByRole('menuitem', { name: GROUP_COPY.omit(1) }));
      } else await user.click(group.getByRole('button', { name: GROUP_COPY.original(1) }));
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
      useEditorStore.setState({ document: { ...unsaved, revision: 1 }, dirty: false });
      rememberProjectDocumentLink(unsaved.id, projectDocumentLink(shown.id, shown.documents[1]!, 1, shown.createdAt));
      useEditorStore.setState({ document: unsaved, dirty: true });
      const tab = { id: 'dirty-export-tab', title: unsaved.name, kind: 'document' as const, dirty: true, memoryBytes: 0, session: null };
      useDocumentTabsStore.setState({ tabs: [tab], activeTabId: tab.id });
    });
    const history = useEditorStore.getState().history;
    const rate = async (after: number) => (await recordedWrite(shown.id, async () => null, () => ({ projectId: shown.id, createdAt: shown.createdAt,
      field: 'rating' as const, changes: [{ id: 'kept', before: null, after }] }))).change!;
    const rated = await act(() => rate(2)), undone = await act(() => rate(3));
    act(() => takeBackProjectChange(undone));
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
    expect(newestProjectChange(shown.id, shown.createdAt)).toBe(rated);
    expect(newestTakenBackChange(shown.id, shown.createdAt)).toBe(undone);
    act(() => clearProjectChanges(shown.id));
  });

  it.each([['delivers a Ready card’s', 'ready', 2], ['holds back a held photo’s undone', 'held', 1]] as const)(
    '%s Use the Original and drops a newer Leave It Out fix in the reviewed export', async (_name, state, sent) => {
      const run = observeSelectionRun();
      const { shown, items, user } = await reviewedCatalogue();
      const photo = (id: string) => shown.documents.find(ref => ref.id === id)!;
      const later = Date.now() + 60_000;
      const ledgerHead = (id: string) => ({ tileDocumentId: `input-${id}`, revisionAtAdd: 1, versionCount: 0 });
      // Only the ledger holds an answer about `unresolved`: how a Ready card saves it, and all an earlier Undo left of
      // one about a held photo. `original` has an older group decision that the newer fix replaces.
      if (state === 'ready') items[3] = { ...items[3]!, status: 'succeeded', methodResult: { candidateId: 'unresolved' } } as unknown as AutomationJobItem;
      expect(recordFix(shown, { jobId: 'reviewed-job', ordinal: 3, kind: 'original', recordedHead: ledgerHead('unresolved') },
        photo('unresolved'), undefined, later)).toBe(true);
      expect(recordFix(shown, { jobId: 'reviewed-job', ordinal: 1, kind: 'left-out', recordedHead: ledgerHead('original') },
        photo('original'), undefined, later)).toBe(true);
      await openExportReviewed();
      const dialog = within(await screen.findByRole('dialog', { name: copy.lookTitle }));
      await user.click(dialog.getByRole('button', { name: copy.confirm(sent) }));
      await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
      expect(JSON.stringify(run.mock.calls[0]).includes('input-unresolved')).toBe(state === 'ready');
      expect(JSON.stringify(run.mock.calls[0])).not.toContain('input-original');
    });

  /** What the page and Review save when the person answers about a held photo: the Fix ledger and Review's decision. */
  function answerHeld(shown: LibraryProject, jobId: string, ordinal: number, kind: 'original' | 'left-out') {
    const ref = shown.documents[ordinal]!;
    const head = { revisionAtAdd: 1, versionCount: 0 };
    expect(recordFix(shown, { jobId, ordinal, kind, recordedHead: { tileDocumentId: `input-${ref.id}`, ...head } }, ref)).toBe(true);
    expect(createProjectMethodGroupDecisions(shown).setGroupDecision(captureGroupDecision(jobId, 'margin-text', kind === 'original' ? 'original' : 'omit',
      [{ ordinal, documentRefId: ref.id, recordedHead: { headTileDocumentId: `input-${ref.id}`, ...head } }]))).toEqual({ ok: true });
  }

  it('sends the originals the person chose and never a photo they left out, in one click and as All photos', async () => {
    const run = vi.spyOn(batchExportDelivery, 'runConfiguredBatchExport').mockResolvedValue(null);
    const { shown, job, items } = await catalogueFixture(['kept', 'original', 'omit']);
    answerHeld(shown, job.id, 1, 'original');
    answerHeld(shown, job.id, 2, 'left-out');
    expect(items).toHaveLength(3);
    const user = userEvent.setup();
    renderDetail(shown, { showToast: vi.fn() } as unknown as CanvasActions);
    const quick = await waitFor(() => {
      const button = document.querySelector<HTMLButtonElement>('[data-catalogue-band-quick-export]');
      expect(button?.textContent).toBe(PROJECT_STATUS_BAND_COPY.exportNow(2));
      return button!;
    }, { timeout: 10_000 });
    expect(quick.getAttribute('aria-label')).not.toContain('need');
    await user.click(document.querySelector<HTMLButtonElement>('[data-catalogue-band-export-change]')!);
    const dialog = within(await screen.findByRole('dialog', { name: copy.projectTitle }));
    await user.click(dialog.getByRole('combobox', { name: copy.scopeLabel }));
    await user.click(await screen.findByRole('option', { name: copy.scopeOption(PROJECT_BATCH_EXPORT_COPY.photoScopes.all, 2) }));
    await user.click(dialog.getByRole('button', { name: copy.confirm(2) }));
    await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    expect(run.mock.calls[0]![0].refs.map(ref => ref.id)).toEqual(['kept', 'original']);
  });

  /** One of the band's export buttons, once the look records have been read. */
  const bandButton = (hook: string) => waitFor(() => {
    const button = document.querySelector<HTMLButtonElement>(`[data-catalogue-band-${hook}]`);
    expect(button).toBeTruthy();
    return button!;
  });

  /** Full Review on a run with a kept photo and two held ones, and the real buttons that answer for a held photo there. */
  async function openReview(status?: 'paused' | 'interrupted') {
    const run = vi.spyOn(batchExportDelivery, 'runConfiguredBatchExport').mockResolvedValue(null);
    const { shown, job } = await catalogueFixture(['kept', 'original', 'omit']);
    const setJob = (change: object) => useAutomationJobsStore.setState({ jobs: [{ ...job, ...change } as AutomationJobRecord], hydrationState: 'ready' });
    if (status) setJob({ status, outcome: null });
    const user = userEvent.setup();
    renderDetail(shown, { showToast: vi.fn() } as unknown as CanvasActions);
    act(() => requestProjectMethodReview(shown.id, job.id));
    const heading = () => screen.findByRole('heading', { name: 'original.png' });
    return {
      user,
      /** The run ends after everything answered so far. */
      finish: () => act(() => setJob({ updatedAt: 300, outcome: { kind: 'succeeded', completedAt: Date.now() + 1 } })),
      label: async () => (await heading()).closest('[data-project-method-result]')!.querySelector('[data-project-method-fix-recorded]')?.textContent,
      sent: async () => {
        await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
        return run.mock.calls[0]![0].refs.map(ref => ref.id);
      },
      fromMenu: async (choice: 'original' | 'left-out') => {
        const card = (await heading()).closest<HTMLElement>('[data-project-method-result]')!;
        await user.click(card.querySelector<HTMLButtonElement>('[data-project-method-fix-menu]')!);
        await user.click(await waitFor(() => {
          const item = document.querySelector<HTMLElement>(`[data-project-method-fix-choice="${choice}"]`);
          expect(item).toBeTruthy();
          return item!;
        }));
      },
      undo: async () => {
        const resolved = await waitFor(() => {
          const section = document.querySelector<HTMLElement>('[data-project-method-resolved]');
          expect(section).toBeTruthy();
          return section!;
        });
        fireEvent.click(within(resolved).getByRole('button', { name: GROUP_COPY.undo, hidden: true }));
        await waitFor(() => expect(document.querySelector('[data-project-method-resolved]')).toBeNull());
      },
      forGroup: async (kind: 'original' | 'omit') => {
        const group = within((await heading()).closest('details')!);
        await user.click(group.getByRole('button', { name: GROUP_COPY[kind](1) }));
        await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: GROUP_COPY[kind](1) }));
        await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      },
      pressExport: async () => {
        await user.keyboard('{Escape}');
        await user.click(await bandButton('quick-export'));
      },
    };
  }

  it.each(['undone', 'left out after that'] as const)('holds back a Use the Original that Full Review has %s', async change => {
    const review = await openReview();
    await review.fromMenu('original');
    await review.undo();
    if (change !== 'undone') await review.forGroup('omit');
    await review.pressExport();
    expect(await review.sent()).toEqual(['kept']);
  });

  it('waits for the person again after a Leave It Out from the menu is undone in Full Review', async () => {
    const review = await openReview();
    const leftOut = (...why: readonly ('need-you' | 'left-out')[]) => waitFor(() => expect(document.querySelector('[data-catalogue-band]')?.textContent)
      .toContain(exportLeftOutText(why.map((reason, index) => ({ id: String(index), title: '', why: reason })))!));
    await review.fromMenu('left-out');
    await leftOut('need-you', 'left-out');
    await review.undo();
    await leftOut('need-you', 'need-you');
    await review.user.keyboard('{Escape}');
  });

  it.each(['paused', 'interrupted'] as const)('sends an original chosen in Full Review while the run was %s, as its card says', async status => {
    const review = await openReview(status);
    await review.fromMenu('original');
    await waitFor(async () => expect(await review.label()).toBe(FIX_COPY.recorded.original));
    review.finish();
    await waitFor(() => expect(document.querySelector('[data-catalogue-band-quick-export]')?.textContent).toBe(PROJECT_STATUS_BAND_COPY.exportNow(2)));
    expect(await review.label()).toBe(FIX_COPY.recorded.original);
    await openExportReviewed();
    const dialog = within(await screen.findByRole('dialog', { name: copy.lookTitle }));
    await review.user.click(dialog.getByRole('button', { name: copy.confirm(2) }));
    expect(await review.sent()).toEqual(['kept', 'original']);
  });

  it('sends an original chosen in Full Review over an earlier Leave It Out', async () => {
    const review = await openReview();
    await review.fromMenu('left-out');
    await review.undo();
    await review.forGroup('original');
    await openExportReviewed();
    const dialog = within(await screen.findByRole('dialog', { name: copy.lookTitle }));
    await review.user.click(dialog.getByRole('button', { name: copy.confirm(2) }));
    expect(await review.sent()).toEqual(['kept', 'original']);
  });

  it('never sends a photo left out with Full Review’s own button, also as All photos', async () => {
    const review = await openReview();
    await review.forGroup('omit');
    await review.user.keyboard('{Escape}');
    await review.user.click(await bandButton('export-change'));
    const dialog = within(await screen.findByRole('dialog', { name: copy.projectTitle }));
    await review.user.click(dialog.getByRole('combobox', { name: copy.scopeLabel }));
    await review.user.click(await screen.findByRole('option', { name: copy.scopeOption(PROJECT_BATCH_EXPORT_COPY.photoScopes.all, 2) }));
    await review.user.click(dialog.getByRole('button', { name: copy.confirm(2) }));
    expect(await review.sent()).toEqual(['kept', 'omit']);
  });

  it('opens no sheet for a selection of nothing but photos left out, and says why', async () => {
    const { shown, job } = await catalogueFixture(['kept', 'original', 'omit']);
    answerHeld(shown, job.id, 2, 'left-out');
    const showToast = vi.fn();
    renderDetail(shown, { showToast } as unknown as CanvasActions);
    await waitFor(() => expect(document.querySelector('[data-catalogue-band]')?.textContent).toContain('left out'));
    fireEvent.click(document.querySelector('[data-project-photo-target="omit"]')!, { metaKey: true });
    fireEvent.click(await screen.findByRole('button', { name: PROJECT_DOCUMENT_SELECTION_COPY.export }));
    expect(showToast).toHaveBeenCalledExactlyOnceWith(PROJECT_BATCH_EXPORT_COPY.onlyLeftOut(1), 'info');
    expect(screen.queryByRole('dialog', { name: copy.title })).toBeNull();
  });

  it('counts the photos to export again after a Full Review group press and after its Undo', async () => {
    const review = await openReview();
    const count = (photos: number) => waitFor(() => expect(document.querySelector('[data-catalogue-band-quick-export]')?.textContent)
      .toBe(PROJECT_STATUS_BAND_COPY.exportNow(photos)));
    await count(1);
    await review.forGroup('original');
    await count(2);
    await review.undo();
    await count(1);
    // An open Review would leave the page behind it unclickable for the next test.
    await review.user.keyboard('{Escape}');
  });

  /** A Use the Original that an earlier version's Undo took back: Review's decision is gone, the Fix ledger's record stays. */
  async function undoneByAnEarlierVersion() {
    const run = vi.spyOn(batchExportDelivery, 'runConfiguredBatchExport').mockResolvedValue(null);
    const { shown, job, items } = await catalogueFixture(['kept', 'original']);
    answerHeld(shown, job.id, 1, 'original');
    const store = createProjectMethodGroupDecisions(shown);
    const read = store.load(job.id);
    expect(read.ok && store.undo({ jobId: job.id, entries: [...read.records.values()] })).toEqual({ ok: true });
    return { run, shown, job, items };
  }

  it('holds back an original that Full Review undid in an earlier version, and says it waits', async () => {
    const { run, shown, job } = await undoneByAnEarlierVersion();
    // The strip's and the hub card's own reading of the run: the photo needs the person, until they answer again.
    const inputs = { jobs: [job] };
    const strip = renderHook(() => useProjectWaiting(shown, inputs));
    await waitFor(() => expect(strip.result.current.waiting?.label).toBe(PROJECT_CARD_COPY.checks(1)));
    const user = userEvent.setup();
    renderDetail(shown, { showToast: vi.fn() } as unknown as CanvasActions);
    const quick = await bandButton('quick-export');
    await waitFor(() => expect(document.querySelector('[data-catalogue-band]')?.textContent).toContain(exportLeftOutText([{ id: 'original', title: '', why: 'need-you' }])!));
    await user.click(quick);
    await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    expect(run.mock.calls[0]![0].refs.map(ref => ref.id)).toEqual(['kept']);
  });

  it.each([
    ['still held, from Full Review', 'held', 'review'],
    ['made into a result by the same run since, from the page', 'result', 'page'],
    ['made into a result by the same run since, from Full Review', 'result', 'review'],
  ] as const)('never calls or sends such a photo as an original: %s', async (_name, state, from) => {
    const { run, shown, job, items } = await undoneByAnEarlierVersion();
    // Use a Smaller Size, Keep Size and the others make a result for a held photo in the run that held it.
    if (state === 'result') items[1] = { ...items[1]!, status: 'succeeded', endedAt: Date.now() + 1_000, methodResult: { candidateId: 'smaller' }, methodFailureJson: undefined } as unknown as AutomationJobItem;
    const user = userEvent.setup();
    renderDetail(shown, { showToast: vi.fn() } as unknown as CanvasActions);
    if (from === 'page') await user.click(await bandButton('quick-export'));
    else {
      act(() => requestProjectMethodReview(shown.id, job.id));
      const card = (await screen.findByRole('heading', { name: 'original.png' })).closest('[data-project-method-result]')!;
      expect(card.querySelector('[data-project-method-fix-menu]')).toBeTruthy();
      expect(card.querySelector('[data-project-method-fix-recorded]')).toBeNull();
      await openExportReviewed();
      await user.click(within(await screen.findByRole('dialog', { name: copy.lookTitle })).getByRole('button', { name: /^Export \d/ }));
    }
    await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    expect(run.mock.calls[0]![0].refs.map(ref => ref.id)).toEqual(['kept']);
  });

  it('holds back an original while a newer run’s result for it waits', async () => {
    const run = vi.spyOn(batchExportDelivery, 'runConfiguredBatchExport').mockResolvedValue(null);
    const { shown, job, items } = await catalogueFixture(['kept', 'original', 'omit']);
    answerHeld(shown, job.id, 1, 'original');
    const scope = job.plan.projectMethod!;
    const newer = { ...job, id: 'newer-job', createdAt: 500, updatedAt: 600,
      plan: { ...job.plan, projectMethod: { ...scope, targets: [scope.targets[1]!] } } } as AutomationJobRecord;
    vi.spyOn(automationJobsDatabase, 'listItems').mockImplementation(async id => ({ corruptCount: 0, items: id === newer.id
      ? [{ jobId: newer.id, ordinal: 0, documentRefId: 'original', status: 'succeeded', endedAt: Date.now() + 60_000, methodResult: { candidateId: 'newer' } } as unknown as AutomationJobItem]
      : items }));
    useAutomationJobsStore.setState({ jobs: [newer, job], hydrationState: 'ready' });
    const user = userEvent.setup();
    renderDetail(shown, { showToast: vi.fn() } as unknown as CanvasActions);
    await user.click(await bandButton('quick-export'));
    await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    expect(run.mock.calls[0]![0].refs.map(ref => ref.id)).toEqual(['kept']);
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

it('refuses Add for a photo a run opened behind the page, and offers the person\'s own open photo again after', async () => {
  const user = userEvent.setup();
  const shown = project('borrowed', [versionedDocument()]);
  useLibraryStore.setState({ projects: [shown] });
  const own = createDocument({ name: 'My photo', width: 8, height: 8 });
  act(() => { useEditorStore.getState().setDocument(own, { dirty: false }); });
  const add = vi.fn();
  useLibraryStore.setState({ addDocumentToProject: add });
  renderDetail(shown, { showToast: vi.fn() } as unknown as CanvasActions);
  await user.click(screen.getByRole('button', { name: 'Project options' }));
  const item = () => document.querySelector<HTMLElement>('[data-project-add-current]')!;
  expect(item().getAttribute('aria-disabled')).not.toBe('true');
  let token!: ReturnType<ReturnType<typeof useEditorStore.getState>['acquireDocumentIsolation']>;
  act(() => { token = useEditorStore.getState().acquireDocumentIsolation(own.id, { mode: 'permissive' }); });
  expect(item().getAttribute('aria-disabled')).toBe('true');
  expect(item().textContent).toContain(PROJECT_BUSY_REFUSAL);
  await user.click(item());
  expect(add).not.toHaveBeenCalled();
  act(() => { useEditorStore.getState().releaseDocumentIsolation(token, () => true); });
  expect(item().getAttribute('aria-disabled')).not.toBe('true');
});
