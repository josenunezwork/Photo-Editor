// @vitest-environment jsdom
import { cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ProjectMethodFixKind, ProjectPhotoResolvedLookState } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { ProjectPhotoLookState } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { PROJECT_METHOD_JOB_KIND } from '@/lib/automation/project/jobs/projectMethodTypes';
import { sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { saveProject } from '@/lib/library/libraryDb';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { askProjectRestState } from '@/ui/automation/agentRun/creative/partner/askProjectRestState';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { HostedAccessGate } from '@/ui/hosted/HostedAccessGate';
import { TooltipProvider } from '@/ui/primitives';
import { ProjectBatchExportReviewDialog } from './batch-export-review-lazy/ProjectBatchExportReviewDialog';
import { BATCH_EXPORT_REVIEW_COPY } from './batch-export-review-lazy/batchExportReviewCopy';
import { LookResultsReview } from './project-methods-lazy/LookResultsReview';
import { lookKeptCounts } from './project-methods-lazy/lookKeptCounts';
import { PROJECT_METHOD_PROOF_SHEET_COPY as PROOF_SHEET_COPY } from './project-methods-lazy/projectMethodProofSheetCopy';
import type { SavedProjectMethod } from './project-methods-lazy/projectMethodSavedLooks';
import { useProjectMethodCoverage } from './useProjectMethodCoverage';
import { withoutLeftOut } from './projectExportPlan';
import { askProjectStanding, resetAskProjectStanding } from './askProjectStanding';
import { ProjectDetail } from './ProjectDetail';
import type { ProjectWaiting } from './projectWaitingModel';

// One project page, every state a photo can be in: the band, the overview strip, Details, Ask and Review name the same
// counts, and the export sheet's own count is the photos it writes.

const mocks = vi.hoisted(() => ({ looks: null as unknown, job: null as unknown, waiting: null as unknown, items: [] as unknown[] }));
vi.mock('@/lib/automation/project/jobs/database', () => ({ automationJobsDatabase: {
  listItems: async () => ({ items: mocks.items, corruptCount: 0 }), list: async () => ({ jobs: useAutomationJobsStore.getState().jobs, corruptCount: 0 }), readMethodCandidate: async () => null,
} }));
vi.mock('@/automationRuntime/automationJobCoordinatorStore', async original => ({
  ...(await original<typeof import('@/automationRuntime/automationJobCoordinatorStore')>()),
  useAutomationJobCoordinator: () => ({ requestJobControl: vi.fn() }),
}));
vi.mock('./useProjectWaiting', async original => ({
  ...(await original<typeof import('./useProjectWaiting')>()),
  useProjectWaiting: () => ({ waiting: mocks.waiting, secondaryWaiting: null, dismissNewPhotos: () => undefined }),
}));
vi.mock('./useProjectPhotoLookStates', async original => ({
  ...(await original<typeof import('./useProjectPhotoLookStates')>()), useProjectPhotoLookSnapshot: () => mocks.looks,
}));
vi.mock('@/ui/projects/catalogue-flow/useProjectRunTileState', async original => ({
  ...(await original<typeof import('@/ui/projects/catalogue-flow/useProjectRunTileState')>()), projectResultRun: () => mocks.job,
}));
vi.mock('./SyncControls', () => ({
  CloudBackupSection: () => null, PlaceholderDownloadButton: () => null, ProjectCardSyncBadge: () => null,
}));
vi.mock('@/lib/library/projectDocuments', async original => ({
  ...(await original<typeof import('@/lib/library/projectDocuments')>()), snapshotBytesForRefs: vi.fn(async () => 0),
}));
vi.mock('@/lib/library/storageUsage', async original => ({
  ...(await original<typeof import('@/lib/library/storageUsage')>()), estimateBrowserStorage: vi.fn(async () => null),
}));

const PROJECT = 'project-kept-count';
const initialLibrary = useLibraryStore.getState();
const initialEditor = useEditorStore.getState();

const REVIEW_JOB = (count: number, versionJson: string) => ({ id: 'run', status: 'succeeded', lease: null, updatedAt: 1, createdAt: 1, control: { kind: 'none' }, attempts: [],
  plan: { kind: PROJECT_METHOD_JOB_KIND, target: { kind: 'project', projectId: PROJECT }, recipeId: 'look', projectMethod: { projectId: PROJECT, projectCreatedAt: 1, versionJson,
    targets: Array.from({ length: count }, (_, ordinal) => ({ documentRefId: `p${ordinal.toString()}`, ordinal })) } } }) as unknown as AutomationJobRecord;

interface Photo { readonly look: ProjectPhotoLookState; readonly fix?: ProjectMethodFixKind; readonly reject?: true }
const DRAFT: Photo = { look: 'ready' }, KEPT: Photo = { look: 'kept' }, CHECK: Photo = { look: 'needs-check' };
const KEPT_REJECTED: Photo = { look: 'kept', reject: true }, KEPT_LEFT_OUT: Photo = { look: 'kept', fix: 'left-out' };
const BY_HAND: Photo = { look: 'needs-check', fix: 'by-hand' }, WITH_ASK: Photo = { look: 'needs-check', fix: 'ask' };
const ORIGINAL: Photo = { look: 'needs-check', fix: 'original' }, LEFT_OUT: Photo = { look: 'needs-check', fix: 'left-out' };
const HAND_REJECTED: Photo = { ...BY_HAND, reject: true }, ORIGINAL_REJECTED: Photo = { ...ORIGINAL, reject: true };
const times = (count: number, photo: Photo) => Array.from({ length: count }, () => photo);

async function show(photos: readonly Photo[]) {
  const documents = photos.map((photo, index) => ({
    id: `p${index.toString()}`, title: `Photo ${index.toString()}`, width: 8, height: 8, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: `h${index.toString()}`, fidelity: 'editable' }, storageBytes: 80, revisionAtAdd: 1,
    ...(photo.reject ? { flag: 'reject' } : {}),
  }) as unknown as LibraryDocumentRef);
  const project: LibraryProject = { id: PROJECT, name: 'Counts', createdAt: 1, updatedAt: 20, documents };
  const id = (index: number) => documents[index]!.id;
  const states = new Map(photos.map((photo, index) => [id(index), photo.look] as const));
  // As the snapshot resolves them: an answer shows as fixed, and never hides a Keep.
  const resolvedStates = new Map<string, ProjectPhotoResolvedLookState>(photos.map((photo, index) =>
    [id(index), photo.fix && photo.look !== 'kept' ? 'fixed' : photo.look]));
  const fixKinds = new Map(photos.flatMap((photo, index) => photo.fix ? [[id(index), photo.fix] as const] : []));
  mocks.looks = { states, resolvedStates, fixKinds, status: 'ready' };
  mocks.job = { id: 'run', status: 'completed', updatedAt: 1, createdAt: 1, control: { kind: 'none' },
    plan: { recipeId: 'look', projectMethod: { projectId: PROJECT, targets: photos.map((_, ordinal) => ({ documentRefId: id(ordinal), ordinal })) } } };
  const ready = photos.filter(photo => photo.look === 'ready').length;
  mocks.waiting = { label: `${ready.toString()} ready to keep`, readyCount: ready, destination: { kind: 'review', jobId: 'run', section: 'ready' } } satisfies ProjectWaiting;
  await saveProject(project);
  useLibraryStore.setState({ projects: [project], hubSection: 'projects', hubProjectId: PROJECT, cullRequest: null, projectAutomationProjectId: null });
  render(<CanvasActionsProvider><HostedAccessGate><TooltipProvider>
    <ProjectDetail project={project} onBack={vi.fn()} onDialogOpenChange={() => undefined} />
  </TooltipProvider></HostedAccessGate></CanvasActionsProvider>);
  const text = (selector: string) => document.querySelector(selector)?.textContent ?? '';
  const band = () => document.querySelector<HTMLElement>('[data-project-detail] [data-catalogue-band]');
  await waitFor(() => { expect(text('[data-project-stage="checked"]')).toMatch(/\d/); }, { timeout: 5000 });
  const details = [...(band()?.querySelectorAll('button') ?? [])].find(item => /Details/.test(item.textContent ?? ''));
  if (details) fireEvent.click(details);
  await waitFor(() => { expect(document.querySelector('[data-run-details-counts]')).toBeTruthy(); }, { timeout: 5000 });
  const inputs = askProjectStanding(PROJECT)!.band!;
  const jobs = useAutomationJobsStore.getState();
  const number = (words: string) => Number(/\d+/.exec(words)?.[0] ?? NaN);
  const seen = { band: band()?.textContent ?? '', details: text('[data-run-details-counts]'), ask: askProjectRestState({ band: inputs }),
    edited: number(text('[data-project-stage="edited"]')), checked: number(text('[data-project-stage="checked"]')) };
  cleanup();

  mocks.items = photos.map((photo, ordinal) => ({ jobId: 'run', ordinal, attachmentId: `m:${ordinal.toString()}`, documentRefId: id(ordinal), startedAt: 1, endedAt: 2,
    exportCount: 0, skipReason: null, status: photo.look === 'needs-check' ? 'skipped' : 'succeeded', ...(photo.look === 'needs-check' ? {} : { methodResult: {} }),
    ...(photo.look === 'kept' ? { methodKeep: { state: 'kept', operationId: `keep-${ordinal.toString()}` } } : {}) }));
  useAutomationJobsStore.setState({ jobs: [REVIEW_JOB(photos.length, JSON.stringify(await sampleTestVersion()))] });
  const footer = document.body.appendChild(document.createElement('footer'));
  const review = render(<TooltipProvider><LookResultsReview actions={null} fixKinds={fixKinds} footerHost={footer} jobId="run" onDone={vi.fn()} project={project} /></TooltipProvider>);
  await waitFor(() => { expect(footer.querySelector('#method-review-keep-status')?.textContent).toMatch(/of [1-9]\d* kept|0 of 0/); });
  await waitFor(() => { expect(review.container.querySelector('[data-project-method-review]')).toBeTruthy(); });
  const reviewStatus = footer.querySelector('#method-review-keep-status')!.textContent!;
  const reviewSection = document.getElementById('method-review-kept')?.textContent ?? null;
  // Its own proof sheet, opened as a person opens it.
  let proof: { readonly kept: string; readonly counts: string } | null = null;
  const more = within(footer).queryByRole('button', { name: 'More review actions' });
  if (more) fireEvent.keyDown(more, { key: 'Enter' });
  const launch = screen.queryByRole('menuitem', { name: PROOF_SHEET_COPY.launch });
  if (launch) {
    fireEvent.click(launch);
    const counts = await waitFor(() => { const line = document.querySelector('[data-proof-sheet-legend]'); expect(line).toBeTruthy(); return line!.textContent!; });
    proof = { kept: /Kept results \(\d+\)/.exec(document.querySelector('[data-project-method-proof-sheet]')!.textContent!)![0], counts };
  }
  review.unmount();
  footer.remove();
  // The Looks list's line for that look, from the saved run through the hook the list reads.
  const saved = [{ methodId: 'look', name: 'Look', versions: [] }] as unknown as readonly SavedProjectMethod[];
  const list = renderHook(() => useProjectMethodCoverage(project, saved, true));
  await waitFor(() => { expect(list.result.current?.get('look')).toBeTruthy(); });
  const { keptPhotoIds, runPhotoIds } = list.result.current!.get('look')!;
  const looksList = lookKeptCounts({ documents, keptPhotoIds: keptPhotoIds!, runPhotoIds: runPhotoIds!, fixKinds });
  list.unmount();
  useAutomationJobsStore.setState(jobs);

  // The sheet as the page opens it: a photo left out is in none of its choices.
  const onConfirm = vi.fn();
  const request = withoutLeftOut({ documents, scope: 'All photos', lookStates: states, fixKinds, scopeOptions: [{ id: 'all', documents }] });
  const sheetShown = request.documents.length > 0;
  let withLook: { readonly said: number; readonly written: readonly string[] } | null = null;
  if (sheetShown) {
    render(<TooltipProvider><ProjectBatchExportReviewDialog {...request} onCancel={vi.fn()} onConfirm={onConfirm} open projectName="Counts" /></TooltipProvider>);
    const user = userEvent.setup();
    await user.click(screen.getByRole('combobox', { name: BATCH_EXPORT_REVIEW_COPY.scopeLabel }));
    const option = screen.queryByRole('option', { name: new RegExp(`^${BATCH_EXPORT_REVIEW_COPY.withLook} `) });
    if (option) {
      const said = number(option.textContent ?? '');
      await user.click(option);
      await user.click(document.querySelector<HTMLButtonElement>('[data-batch-export-confirm]')!);
      withLook = { said, written: (onConfirm.mock.calls[0]![0] as { documents: LibraryDocumentRef[] }).documents.map(ref => ref.id) };
    }
    expect(document.body.textContent).not.toMatch(/kept photos|kept look/i);
  }
  return { ...seen, inputs, reviewStatus, reviewSection, proof, looksList, withLook };
}

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  // What Radix's Select calls and jsdom lacks.
  Object.assign(Element.prototype, { hasPointerCapture: () => false, setPointerCapture: () => undefined, releasePointerCapture: () => undefined, scrollIntoView: () => undefined });
  useEditorStore.setState({ hubOpen: true });
});
afterEach(() => {
  cleanup();
  document.querySelector('footer')?.remove();
  useAutomationJobsStore.setState({ jobs: [] });
  resetAskProjectStanding();
  useLibraryStore.setState(initialLibrary);
  useEditorStore.setState(initialEditor);
  vi.unstubAllGlobals();
});

/** Photos, then what the band, Details and Ask say, then Edited and Checked. */
it.each<[string, readonly Photo[], string, string, string, number, number]>([
  ['drafts', times(6, DRAFT), '6 drafts ready · not kept yet', '6 photos · 6 ready', '6 ready', 0, 0],
  ['drafts and kept', [...times(4, DRAFT), ...times(2, KEPT)], '4 drafts ready · 2 kept so far', '6 photos · 4 ready · 2 kept', '4 ready', 2, 2],
  ['one kept then rejected', [...times(3, DRAFT), KEPT, KEPT, KEPT_REJECTED], '3 drafts ready · 2 kept so far', '6 photos · 3 ready · 2 kept · 1 left out', '3 ready', 2, 2],
  ['every kept one rejected', [...times(4, DRAFT), KEPT_REJECTED, KEPT_REJECTED], '4 drafts ready · not kept yet', '6 photos · 4 ready · 2 left out', '4 ready', 0, 0],
  ['one finished by hand among drafts', [...times(4, DRAFT), KEPT, BY_HAND], '4 drafts ready · 2 kept so far', '6 photos · 4 ready · 2 kept', '4 ready', 2, 2],
  ['need you', times(6, CHECK), '6 need you', '6 photos · 6 need you', '6 need you', 0, 0],
  ['all kept', times(6, KEPT), 'All 6 settled', '6 photos · 6 kept', '6 photos kept', 6, 6],
  ['kept, by hand and with Ask', [...times(3, KEPT), BY_HAND, BY_HAND, WITH_ASK], 'All 6 settled', '6 photos · 6 kept', '6 photos kept', 6, 6],
  ['one kept then left out', [...times(5, KEPT), KEPT_LEFT_OUT], 'All 6 settled', '6 photos · 5 kept · 1 left out', '5 photos kept', 5, 5],
  ['a decision, then rejected', [...times(4, KEPT), HAND_REJECTED, ORIGINAL_REJECTED], 'All 6 settled', '6 photos · 4 kept · 2 left out', '4 photos kept', 4, 4],
  ['kept, one original, one left out', [...times(4, KEPT), ORIGINAL, LEFT_OUT], 'All 6 settled', '6 photos · 4 kept · 1 original · 1 left out', '4 photos kept', 4, 5],
  ['all originals', times(6, ORIGINAL), 'All 6 settled · 6 originals', '6 photos · 6 originals', 'All 6 settled · 6 originals', 0, 6],
  ['all left out', times(6, LEFT_OUT), 'All 6 settled · all left out', '6 photos · 6 left out', 'All 6 settled · all left out', 0, 0],
  ['all kept, then left out', times(6, KEPT_LEFT_OUT), 'All 6 settled · all left out', '6 photos · 6 left out', 'All 6 settled · all left out', 0, 0],
])('%s: every line agrees', async (_name, photos, band, details, ask, edited, checked) => {
  const seen = await show(photos);
  const { inputs } = seen;
  const flat = (words: string) => words.replace(/\s*·\s*/g, ' · ');
  for (const part of band.split(' · ')) expect(flat(seen.band)).toContain(part);
  expect(flat(seen.details)).toBe(details);
  expect(seen.ask.sentence.split('. ')[0]).toBe(ask);
  expect([seen.edited, seen.checked]).toEqual([edited, checked]);
  // The count behind the words: what the band calls kept is Edited, and with the originals it is Checked.
  expect([inputs.keptCount, inputs.keptCount + (inputs.originals ?? 0)]).toEqual([edited, checked]);
  // Review: the same kept and left out, over the run; its Kept section counts the cards it holds.
  const leftOut = Number(/(\d+) left out/.exec(details)?.[1] ?? 0);
  expect(seen.reviewStatus).toMatch(new RegExp(`^${edited.toString()} of \\d+ kept${leftOut ? ` · ${leftOut.toString()} left out` : ''}$`));
  const results = photos.filter(photo => photo.look === 'kept'), out = results.filter(photo => photo.reject ?? photo.fix === 'left-out').length;
  expect(seen.reviewSection).toBe(results.length === 0 ? null
    : `Kept results (${(results.length - out).toString()})${out ? ` · ${out.toString()} left out` : ''}`);
  // The Looks list names the same two counts, and the proof sheet the same results as Review's Kept section.
  expect(seen.looksList).toMatchObject({ kept: edited, leftOut });
  if (results.length) expect(seen.proof?.kept).toBe(`Kept results (${(results.length - out).toString()})`);
  if (seen.proof) expect(seen.proof.counts.includes('left out')).toBe(out > 0);
  // The sheet counts pictures with a look, a reject among them too, and writes exactly those: never one left out.
  const written = photos.flatMap((photo, index) => photo.look === 'kept' && photo.fix !== 'left-out' ? [`p${index.toString()}`] : []);
  expect(seen.withLook).toEqual(written.length ? { said: written.length, written } : null);
});
