// @vitest-environment jsdom
import { chooseSelectOption } from '@/ui/automation/agentRun/chooseSelectOption';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SeriesPutBackJournalV1 } from '@/lib/automation/agent/creativePartner/series/seriesPutBack';
import type { CreativePartnerSeriesRuntimeV1, CreativePartnerSeriesSnapshotV1 } from '@/automationRuntime/creativePartnerSeriesRuntime';
import { seriesPreparationStateFixtureV1, seriesPublicationJournalFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { LibraryProject } from '@/lib/library/types';
import type { ProjectContextSnapshotV1 } from '@/lib/library/creativeContinuityDb';
import * as libraryDb from '@/lib/library/libraryDb';
import * as contextDb from '@/lib/library/creativeContinuityDb';
import { SeriesWorkspace, SeriesWorkspaceMount } from './SeriesWorkspace';
import { createSeriesReviewController, type SeriesReviewControllerDeps } from './seriesReviewController';
import { SERIES_COPY as COPY, seriesKeepCopy, seriesTargetLabel, seriesUnknownRecordsCopy } from './seriesCopy';
import { ACTIVITY_COPY } from '@/ui/automation/agentRun/creative/partner/activity/activityCopy';
import { HostedAccessContext, type HostedAccessContextValue } from '@/ui/hosted/HostedAccessContext';
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const projectPicker = () => screen.getByRole('combobox', { name: COPY.project });
const examplePicker = () => screen.getByRole('combobox', { name: COPY.example });
/** The launcher's project list has loaded when the picker stops refusing. */
const projectsLoaded = () => waitFor(() => {
  expect(screen.queryByText(COPY.loading)).toBeNull();
  expect(projectPicker().getAttribute('aria-disabled')).not.toBe('true');
});


const hostedAccess: HostedAccessContextValue = {
  billingBusy: null, config: { enabled: false, supabaseUrl: '', supabaseAnonKey: '', turnstileSiteKey: '', billingPriceLabel: '', supportEmail: null, privacyUrl: '', termsUrl: '' },
  deleteAccount: async () => false, deleteBusy: false, enabled: false, error: null, grant: null, userId: null, getSyncClient: null,
  openBillingPortal: async () => undefined, retryAccess: async () => undefined, signOutBusy: false, signOut: async () => undefined, startCheckout: async () => undefined, userEmail: null,
};
function renderWorkspaceMount(runtime: CreativePartnerSeriesRuntimeV1, onReturn = vi.fn()) {
  return render(<HostedAccessContext.Provider value={hostedAccess}><SeriesWorkspaceMount runtime={runtime} onReturn={onReturn} /></HostedAccessContext.Provider>);
}

async function setup(readSaved: SeriesReviewControllerDeps['readSaved'] = async () => ({ status: 'ready', records: [], unknownRecords: 0 })) {
  const journal = await seriesPublicationJournalFixtureV1();
  const preparation = seriesPreparationStateFixtureV1();
  let snapshot: CreativePartnerSeriesSnapshotV1 = { preparation: null, manifest: null, journal: null, review: null, previewUrls: {}, refusal: null, busy: false, stopRequested: false, remainingRefIds: [], putBackReview: null, putBackJournals: [], sourceInspection: null };
  const listeners = new Set<() => void>();
  const update = (patch: Partial<CreativePartnerSeriesSnapshotV1>) => { snapshot = { ...snapshot, ...patch }; for (const listener of listeners) listener(); };
  const runtime: CreativePartnerSeriesRuntimeV1 = {
    getSnapshot: () => snapshot, subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    inspectSource: vi.fn(async (_configuration, documentRefId) => { const target = journal.manifest.targets.find(item => item.documentRefId === documentRefId)!;
      update({ sourceInspection: { documentRefId, head: target.sourceHead!, sourceDigest: target.evidence!.sourceDigest, width: 32, height: 32, previewUrl: 'blob:full-source' } }); return true; }),
    assessNeutral: vi.fn(() => ({ reliableSamples: 512, meanChroma: 0.03, meanLightness: 0.5 })), closeSourceInspection: vi.fn(() => update({ sourceInspection: null })),
    prepare: vi.fn(async () => { update({ preparation: { ...preparation, status: 'settled', targets: journal.manifest.targets.map(target => ({ documentRefId: target.documentRefId, phase: 'ready', evidence: target.evidence! })) }, manifest: journal.manifest, previewUrls: { 'target-1': 'blob:draft-1', 'target-2': 'blob:draft-2' } }); return true; }),
    prepareKeep: vi.fn(async selectedRefIds => { update({ review: { ...journal.review, selectedRefIds } }); return true; }),
    keep: vi.fn(async () => { update({ journal: { ...journal, status: 'settled', targets: [{ ...journal.targets[0]!, status: 'committed', projectUpdatedAtAfter: 200, savedAt: 201 }] }, review: null }); return true; }),
    preparePutBack: vi.fn(async documentRefId => {
      const target = snapshot.journal!.targets.find(item => item.documentRefId === documentRefId)!;
      const source = snapshot.journal!.manifest.targets.find(item => item.documentRefId === documentRefId)!.sourceHead!;
      const review: SeriesPutBackJournalV1 = { version: 'series-put-back-journal-v1', operationId: 'restore-1', jobId: journal.jobId,
        manifestDigest: journal.manifest.manifestDigest, documentRefId, projectId: journal.manifest.scope.projectId,
        projectIncarnation: journal.manifest.projectIncarnation, publicationId: target.publicationId, versionId: target.versionId,
        expectedProjectUpdatedAt: 200, expectedHeadTileDocumentId: target.nextHeadTileDocumentId, expectedHeadRevisionAtAdd: 1,
        expectedVersionTileDocumentId: source.headTileDocumentId, expectedVersionRevisionAtSave: source.headRevisionAtAdd ?? 0,
        expectedVersionSavedAt: 201, archiveVersionId: 'outgoing-1', savedAt: 202, reviewDigest: 'review-digest', status: 'not-dispatched', reason: null, projectUpdatedAtAfter: null };
      update({ putBackReview: review }); return true;
    }),
    putBack: vi.fn(async () => { const review = snapshot.putBackReview!; update({ putBackReview: null,
      putBackJournals: [{ ...review, status: 'restored', projectUpdatedAtAfter: 203, reason: null }] }); return true; }), createRemaining: vi.fn(() => null), stop: vi.fn(() => update({ stopRequested: true })), dispose: vi.fn(),
  };
  const project: LibraryProject = { id: 'project-1', name: 'Portraits', createdAt: 1, updatedAt: 2, documents: ['example-1', 'target-1', 'target-2'].map(id => ({
    id, title: id, width: 32, height: 32, layerCount: 1, thumbnail: `blob:${id}`, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: `tile-${id}`, fidelity: 'editable' } })) };
  const context: ProjectContextSnapshotV1 = { code: 'ready', projectId: project.id, projectRevision: 1, records: [], brief: null, paused: false,
    totals: { projectExamples: 0, projectEvents: 0, projectMetadataBytes: 0, totalImageBytes: 0, totalMetadataBytes: 0 } };
  const controller = createSeriesReviewController({ runtime, projectId: project.id, exampleRefId: 'example-1', isAccountBoundBackup: () => false, readProject: async () => project, readContext: async () => context, readSaved });
  await controller.load();
  return { controller, runtime, update, project, context };
}

describe('SeriesWorkspace public controls against a controlled runtime', () => {
  it('runs explicit scope/group/preparation/subset/review/Keep/Activity intents without navigation authority', async () => {
    const input = await setup(); render(<SeriesWorkspace controller={input.controller} onReturn={vi.fn()} />);
    expect(input.runtime.prepare).not.toHaveBeenCalled();
    expect(screen.getByText(COPY.colorScope)).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: COPY.groupConfirm }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.prepare })); });
    expect(input.runtime.prepare).toHaveBeenCalledOnce();
    expect(screen.queryByRole('img', { name: seriesTargetLabel(COPY.draftPreview, 'target-1') })).toBeNull();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: seriesTargetLabel(COPY.inspect, 'target-1') })); });
    expect(screen.getByRole('img', { name: seriesTargetLabel(COPY.draftPreview, 'target-1') })).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: seriesTargetLabel(COPY.select, 'target-1') }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.reviewSelected })); });
    expect(input.runtime.prepareKeep).toHaveBeenCalledExactlyOnceWith(['target-1']);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: seriesKeepCopy(1) })); });
    expect(input.runtime.keep).toHaveBeenCalledOnce();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.openActivity })); });
    expect(screen.getByRole('heading', { name: ACTIVITY_COPY.title, level: 2 })).toBeTruthy();
    expect(screen.queryByText(ACTIVITY_COPY.history)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${ACTIVITY_COPY.openReview} ${COPY.title}$`) }));
    expect(screen.getByRole('heading', { name: COPY.title, level: 2 })).toBeTruthy();
    expect(input.runtime.stop).not.toHaveBeenCalled(); expect(input.runtime.dispose).not.toHaveBeenCalled();
  });
  it('requires explicit project and example choices and retains the controller through body switches', async () => {
    const input = await setup();
    vi.spyOn(libraryDb, 'loadProjectsStrict').mockResolvedValue([input.project]);
    vi.spyOn(libraryDb, 'loadProjectStrict').mockResolvedValue(input.project);
    vi.spyOn(contextDb, 'loadProjectContextV1').mockResolvedValue(input.context);
    const mounted = renderWorkspaceMount(input.runtime);
    await projectsLoaded();
    expect(projectPicker().textContent).toContain(COPY.chooseProject);
    expect((screen.getByRole('button', { name: COPY.openSeriesReview }) as HTMLButtonElement).disabled).toBe(true);
    chooseSelectOption(projectPicker(), input.project.name);
    expect(examplePicker().textContent).toContain(COPY.chooseExample);
    chooseSelectOption(examplePicker(), 'example-1');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.openSeriesReview })); });
    expect(screen.getByRole('heading', { name: COPY.scope })).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: COPY.groupConfirm }));
    mounted.unmount();
    renderWorkspaceMount(input.runtime);
    expect((screen.getByRole('checkbox', { name: COPY.groupConfirm }) as HTMLInputElement).checked).toBe(true);
    expect(input.runtime.prepare).not.toHaveBeenCalled(); expect(input.runtime.dispose).not.toHaveBeenCalled();
  });
  it('requires a separate exact Put Back review and keeps publication receipts unchanged after restore', async () => {
    const input = await setup(); render(<SeriesWorkspace controller={input.controller} onReturn={vi.fn()} />);
    fireEvent.click(screen.getByRole('checkbox', { name: COPY.groupConfirm }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.prepare })); });
    fireEvent.click(screen.getByRole('checkbox', { name: seriesTargetLabel(COPY.select, 'target-1') }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.reviewSelected })); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: seriesKeepCopy(1) })); });
    const publication = input.controller.getView().snapshot.journal;
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: seriesTargetLabel(COPY.reviewPutBack, 'target-1') })); });
    expect(input.runtime.putBack).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: COPY.cancelPutBack }));
    await input.controller.putBack(); expect(input.runtime.putBack).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: seriesTargetLabel(COPY.reviewPutBack, 'target-1') })); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.putBack })); });
    expect(input.runtime.putBack).toHaveBeenCalledOnce();
    expect(screen.getAllByText(COPY['put-back']).length).toBeGreaterThan(0);
    expect(input.controller.getView().snapshot.journal).toBe(publication);
    expect(screen.queryByRole('button', { name: seriesTargetLabel(COPY.reviewPutBack, 'target-1') })).toBeNull();
  });
  it('opens saved outcomes before preparing and never revives work from a saved running journal', async () => {
    const journal = await seriesPublicationJournalFixtureV1();
    const persisted = { ...journal, targets: journal.targets.map((target, index) => index === 0
      ? { ...target, status: 'dispatching' as const, expectedProjectUpdatedAt: journal.manifest.projectUpdatedAt, startedAt: journal.createdAt } : target) };
    const input = await setup(async () => ({ status: 'ready', unknownRecords: 2, records: [{ storageVersion: 1, id: 'saved', projectId: 'project-1',
      projectIncarnation: journal.manifest.projectIncarnation, incarnation: 'row', revision: 1, updatedAt: 3, retiredAt: null, payload: persisted }] }));
    render(<SeriesWorkspace controller={input.controller} onReturn={vi.fn()} />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.openActivity })); });
    expect(await screen.findByText(new RegExp(`^${ACTIVITY_COPY.unknown} · .+ photos? done$`))).toBeTruthy();
    expect(screen.getByText(seriesUnknownRecordsCopy(2))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${ACTIVITY_COPY.openReview} ${ACTIVITY_COPY.savedSeries}$`) }));
    expect(screen.getByText(COPY.recoveryScope)).toBeTruthy();
    expect(screen.getByRole('heading', { name: COPY.recovered })).toBeTruthy();
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: COPY.reviewSelected })).toBeNull();
    expect(input.runtime.prepare).not.toHaveBeenCalled(); expect(input.runtime.prepareKeep).not.toHaveBeenCalled();
    expect(input.runtime.keep).not.toHaveBeenCalled(); expect(input.runtime.stop).not.toHaveBeenCalled();
  });
  it('keeps the application runtime alive through view unmount and displays real Stop request state', async () => {
    const input = await setup(); const mounted = render(<SeriesWorkspace controller={input.controller} onReturn={vi.fn()} />);
    fireEvent.click(screen.getByRole('checkbox', { name: COPY.groupConfirm }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.prepare })); });
    act(() => input.update({ busy: true }));
    fireEvent.click(screen.getByRole('button', { name: COPY.stopPreparing }));
    expect(input.runtime.stop).toHaveBeenCalledOnce();
    expect((screen.getByRole('button', { name: COPY.stopping }) as HTMLButtonElement).disabled).toBe(true);
    mounted.unmount(); expect(input.runtime.dispose).not.toHaveBeenCalled();
    render(<SeriesWorkspace controller={input.controller} onReturn={vi.fn()} />);
    expect(screen.getByRole('button', { name: COPY.stopping })).toBeTruthy();
  });
});


function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
function chooseProject(project: LibraryProject) {
  chooseSelectOption(projectPicker(), project.name);
  // A refused project read leaves the example picker off (a native select took the change anyway; this one does not).
  if (examplePicker().getAttribute('aria-disabled') !== 'true') chooseSelectOption(examplePicker(), 'example-1');
  fireEvent.click(screen.getByRole('button', { name: COPY.openSeriesReview }));
}

describe('Series launcher recovery and departure', () => {
  it('retries an unavailable Library list and requires new explicit project and example choices', async () => {
    const input = await setup();
    const reads = vi.spyOn(libraryDb, 'loadProjectsStrict').mockRejectedValueOnce(new Error('Library unavailable')).mockResolvedValue([input.project]);
    vi.spyOn(libraryDb, 'loadProjectStrict').mockResolvedValue(input.project);
    vi.spyOn(contextDb, 'loadProjectContextV1').mockResolvedValue(input.context);
    renderWorkspaceMount(input.runtime);
    fireEvent.click(await screen.findByRole('button', { name: COPY.retryLibraryRead }));
    await projectsLoaded();
    expect(reads).toHaveBeenCalledTimes(2);
    expect(projectPicker().textContent).toContain(COPY.chooseProject);
    expect(examplePicker().textContent).toContain(COPY.chooseExample);
    expect((screen.getByRole('button', { name: COPY.openSeriesReview }) as HTMLButtonElement).disabled).toBe(true);
    expect(input.runtime.prepare).not.toHaveBeenCalled();
    expect(input.runtime.dispose).not.toHaveBeenCalled();
  });

  it('retries project metadata without rechoosing and Choose Another Project retires only an unprepared failed controller', async () => {
    const input = await setup();
    const reads = vi.spyOn(libraryDb, 'loadProjectsStrict').mockResolvedValue([input.project]);
    const projectReads = vi.spyOn(libraryDb, 'loadProjectStrict').mockRejectedValueOnce(new Error('project unavailable')).mockRejectedValueOnce(new Error('still unavailable')).mockResolvedValue(input.project);
    vi.spyOn(contextDb, 'loadProjectContextV1').mockResolvedValue(input.context);
    renderWorkspaceMount(input.runtime);
    await projectsLoaded();
    chooseProject(input.project); await act(async () => {});
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.retryProjectRead })); });
    expect(projectReads).toHaveBeenCalledTimes(2);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.chooseAnotherProject })); });
    await projectsLoaded();
    expect(reads).toHaveBeenCalledTimes(2);
    expect(projectPicker().textContent).toContain(COPY.chooseProject);
    expect((screen.getByRole('button', { name: COPY.openSeriesReview }) as HTMLButtonElement).disabled).toBe(true);
    chooseProject(input.project); await act(async () => {});
    expect(screen.getByRole('heading', { name: COPY.scope })).toBeTruthy();
    expect(input.runtime.prepare).not.toHaveBeenCalled();
    expect(input.runtime.stop).not.toHaveBeenCalled();
    expect(input.runtime.dispose).not.toHaveBeenCalled();
  });

  it('keeps a launcher read completion silent after Return and does not revive choices', async () => {
    const input = await setup(), pending = deferred<LibraryProject[]>(), onReturn = vi.fn();
    vi.spyOn(libraryDb, 'loadProjectsStrict').mockReturnValue(pending.promise);
    renderWorkspaceMount(input.runtime, onReturn);
    fireEvent.click(screen.getByRole('button', { name: COPY.cancel }));
    expect(onReturn).toHaveBeenCalledOnce();
    await act(async () => { pending.resolve([input.project]); });
    expect(projectPicker().getAttribute('aria-disabled')).toBe('true');
    expect((screen.getByRole('button', { name: COPY.openSeriesReview }) as HTMLButtonElement).disabled).toBe(true);
    expect(input.runtime.prepare).not.toHaveBeenCalled();
  });

  it('ignores an old launcher completion after departure to another runtime', async () => {
    const input = await setup(), next = await setup(), pending = deferred<LibraryProject[]>();
    const reads = vi.spyOn(libraryDb, 'loadProjectsStrict').mockReturnValueOnce(pending.promise).mockResolvedValue([]);
    const mounted = renderWorkspaceMount(input.runtime);
    mounted.rerender(<HostedAccessContext.Provider value={hostedAccess}><SeriesWorkspaceMount runtime={next.runtime} onReturn={vi.fn()} /></HostedAccessContext.Provider>);
    await screen.findByText(COPY.noProjects);
    await act(async () => { pending.resolve([input.project]); });
    expect(reads).toHaveBeenCalledTimes(2);
    expect(projectPicker().textContent).toContain(COPY.chooseProject);
    expect(screen.getByText(COPY.noProjects)).toBeTruthy();
    expect(input.runtime.dispose).not.toHaveBeenCalled();
    expect(next.runtime.dispose).not.toHaveBeenCalled();
  });
});
