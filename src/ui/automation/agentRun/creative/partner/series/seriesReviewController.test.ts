import { describe, expect, it, vi } from 'vitest';
import type { CreativePartnerSeriesRuntimeV1, CreativePartnerSeriesSnapshotV1, SeriesSourceInspectionV1 } from '@/automationRuntime/creativePartnerSeriesRuntime';
import { seriesDraftManifestFixtureV1, seriesPreparationStateFixtureV1, seriesPublicationJournalFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { LibraryProject } from '@/lib/library/types';
import type { ProjectContextSnapshotV1 } from '@/lib/library/creativeContinuityDb';
import { createSeriesReviewController, type SeriesReviewControllerDeps } from './seriesReviewController';
import { SERIES_COPY as COPY } from './seriesCopy';
function fixture(count = 3, overrides: Partial<SeriesReviewControllerDeps> = {}) {
  let snapshot: CreativePartnerSeriesSnapshotV1 = { preparation: null, manifest: null, journal: null, review: null, previewUrls: {}, refusal: null, busy: false, stopRequested: false, remainingRefIds: [], putBackReview: null, putBackJournals: [], sourceInspection: null };
  const listeners = new Set<() => void>();
  const emit = (patch: Partial<CreativePartnerSeriesSnapshotV1>) => { snapshot = { ...snapshot, ...patch }; for (const listener of listeners) listener(); };
  const inspected = (documentRefId: string, versionCount = 0): SeriesSourceInspectionV1 => ({ documentRefId,
    head: { documentRefId, headTileDocumentId: `tile-${documentRefId}`, headRevisionAtAdd: null, versionCount },
    width: 64, height: 48, sourceDigest: `${documentRefId}-digest`, previewUrl: `blob:${documentRefId}` });
  const runtime: CreativePartnerSeriesRuntimeV1 = { getSnapshot: () => snapshot, subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    inspectSource: vi.fn(async (_configuration, documentRefId) => { emit({ sourceInspection: inspected(documentRefId) }); return true; }),
    assessNeutral: vi.fn(() => ({ reliableSamples: 512, meanChroma: 0.03, meanLightness: 0.5 })),
    closeSourceInspection: vi.fn(() => emit({ sourceInspection: null })),
    prepare: vi.fn(async () => true), prepareKeep: vi.fn(async () => true), keep: vi.fn(async () => true), preparePutBack: vi.fn(async () => true), putBack: vi.fn(async () => true), createRemaining: vi.fn(() => null), stop: vi.fn(), dispose: vi.fn() };
  const project: LibraryProject = { id: 'project-1', name: 'Portraits', createdAt: 1, updatedAt: 2,
    documents: ['example-1', ...Array.from({ length: count }, (_, index) => `target-${index + 1}`)].map(id => ({ id, title: id, width: 32, height: 32, layerCount: 1,
      thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: `tile-${id}`, fidelity: 'editable' } })) };
  const context: ProjectContextSnapshotV1 = { code: 'ready', projectId: project.id, projectRevision: 7, records: [], brief: null, paused: false,
    totals: { projectExamples: 0, projectEvents: 0, projectMetadataBytes: 0, totalImageBytes: 0, totalMetadataBytes: 0 } };
  const readProject = vi.fn(async () => project), readContext = vi.fn(async () => context);
  const controller = createSeriesReviewController({ runtime, projectId: project.id, exampleRefId: 'example-1', isAccountBoundBackup: () => false, readProject, readContext, readSaved: async () => ({ status: 'ready', records: [], unknownRecords: 0 }), ...overrides });
  return { controller, runtime, project, context, readProject, readContext, inspected, update: emit };
}
describe('Series UI controller intent boundaries', () => {
  it('loads metadata without native work and retains exact exclusions through a reviewed preparation', async () => {
    const input = fixture(); await input.controller.load();
    expect(input.runtime.prepare).not.toHaveBeenCalled();
    expect(input.controller.getView().canPrepare).toBe(false);
    input.controller.exclude('target-2', true);
    input.controller.confirmGroup('lighting-group-1', true);
    expect(input.controller.getView().canPrepare).toBe(true);
    await input.controller.prepare();
    expect(input.runtime.prepare).toHaveBeenCalledExactlyOnceWith({ projectId: 'project-1', exampleRefId: 'example-1', targetRefIds: ['target-1', 'target-2', 'target-3'],
      excludedRefIds: ['target-2'], groups: [{ groupId: 'lighting-group-1', anchorRefId: 'target-1', targetRefIds: ['target-1', 'target-2', 'target-3'] }],
      contextSelection: { projectId: 'project-1', expectedProjectRevision: 7, records: [], briefRevision: null }, colorIntents: [] });
    expect(input.runtime.keep).not.toHaveBeenCalled();
  });
  it('reviews a neutral area on the exact inspected source, prepares nothing, and carries per-target color intents', async () => {
    const input = fixture(); await input.controller.load();
    expect(await input.controller.chooseNeutral('target-1')).toBe(true);
    expect(input.runtime.inspectSource).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ projectId: 'project-1', exampleRefId: 'example-1' }), 'target-1');
    // Inspecting a source is not a preparation and creates no draft or version.
    expect(input.runtime.prepare).not.toHaveBeenCalled(); expect(input.runtime.keep).not.toHaveBeenCalled();
    const opened = input.controller.getView();
    expect(opened.neutralPatch).toEqual({ kind: 'neutral-patch', sourceHead: input.inspected('target-1').head, sourceDigest: 'target-1-digest', rect: { x: 0, y: 0, width: 32, height: 32 } });
    expect(opened.fullSourcePreviewUrl).toBeNull();
    expect(opened.reliableSamples).toBe(512);
    // A reviewed area under edit is not yet a choice, so it cannot start a preparation.
    input.controller.confirmGroup('lighting-group-1', true);
    expect(input.controller.getView().canPrepare).toBe(false);
    expect(input.controller.acceptNeutral()).toBe(false);
    input.controller.confirmNeutral(true);
    input.controller.changeNeutral({ x: 4, y: 6, width: 40, height: 30 });
    expect(input.controller.getView().neutralConfirmed).toBe(false);
    vi.mocked(input.runtime.assessNeutral).mockReturnValue({ reliableSamples: 255, meanChroma: 0.03, meanLightness: 0.5 });
    input.controller.confirmNeutral(true);
    expect(input.controller.getView().reliableSamples).toBe(255);
    expect(input.controller.acceptNeutral()).toBe(false);
    vi.mocked(input.runtime.assessNeutral).mockReturnValue({ reliableSamples: 256, meanChroma: 0.03, meanLightness: 0.5 });
    input.controller.confirmNeutral(true);
    expect(input.controller.getView().reliableSamples).toBe(256);
    expect(input.controller.acceptNeutral()).toBe(true);
    expect(input.runtime.closeSourceInspection).toHaveBeenCalled();
    expect(input.controller.getView().neutralPatch).toBeNull();
    expect(input.controller.getView().targets.find(target => target.documentRefId === 'target-1')?.changeSummary).toBe(COPY.neutralReady);
    input.controller.preserveMood('target-2', true);
    expect(input.controller.getView().targets.find(target => target.documentRefId === 'target-2')?.preserveColorMood).toBe(true);
    input.controller.preserveMood('target-3', true); input.controller.preserveMood('target-3', false);
    input.controller.confirmGroup('lighting-group-1', true);
    expect(await input.controller.prepare()).toBe(true);
    expect(vi.mocked(input.runtime.prepare).mock.calls[0]![0].colorIntents).toEqual([
      { documentRefId: 'target-1', intent: { kind: 'neutral-patch', sourceHead: input.inspected('target-1').head, sourceDigest: 'target-1-digest', rect: { x: 4, y: 6, width: 40, height: 30 } } },
      { documentRefId: 'target-2', intent: { kind: 'preserve-mood' } },
      { documentRefId: 'target-3', intent: { kind: 'match-kept' } },
    ]);
  });

  it('withdraws a reviewed area whose inspected source changed and keeps an accepted intent through Cancel', async () => {
    const input = fixture(); await input.controller.load();
    expect(await input.controller.chooseNeutral('target-1')).toBe(true);
    input.controller.changeNeutral({ x: 2, y: 3, width: 33, height: 34 });
    input.controller.confirmNeutral(true);
    expect(input.controller.acceptNeutral()).toBe(true);
    // Reopening the same current source restores the accepted rectangle; Cancel keeps the choice.
    expect(await input.controller.chooseNeutral('target-1')).toBe(true);
    expect(input.controller.getView().neutralPatch?.rect).toEqual({ x: 2, y: 3, width: 33, height: 34 });
    expect(input.controller.getView().neutralConfirmed).toBe(false);
    input.controller.closeNeutral();
    expect(input.controller.getView().neutralPatch).toBeNull();
    // A source head that moves under a reviewed area withdraws it; nothing may be accepted.
    expect(await input.controller.chooseNeutral('target-2')).toBe(true);
    input.controller.confirmNeutral(true);
    input.update({ sourceInspection: { ...input.inspected('target-2', 1) } });
    expect(input.controller.getView().neutralPatch).toBeNull();
    expect(input.controller.acceptNeutral()).toBe(false);
    input.controller.closeNeutral(); input.controller.confirmGroup('lighting-group-1', true);
    expect(await input.controller.prepare()).toBe(true);
    expect(vi.mocked(input.runtime.prepare).mock.calls[0]![0].colorIntents).toEqual([
      { documentRefId: 'target-1', intent: { kind: 'neutral-patch', sourceHead: input.inspected('target-1').head, sourceDigest: 'target-1-digest', rect: { x: 2, y: 3, width: 33, height: 34 } } },
    ]);
    // Dropping a photo from the considered set drops its color intent with it.
    input.controller.editScope();
    input.controller.useExample('target-2', 'lighting-group-1');
    input.controller.include('target-1', false);
    expect(input.controller.getView().consideredIds).not.toContain('target-1');
    input.controller.confirmGroup('lighting-group-1', true);
    expect(await input.controller.prepare()).toBe(true);
    expect(vi.mocked(input.runtime.prepare).mock.calls[1]![0].colorIntents).toEqual([]);
  });

  it('requires a saved replacement anchor before moving/excluding it and invalidates confirmed groups', async () => {
    const input = fixture(); await input.controller.load(); input.controller.confirmGroup('lighting-group-1', true);
    input.controller.exclude('target-1', true);
    expect(input.controller.getView().message).toBe(COPY.chooseAnchorFirst);
    expect(input.controller.getView().targets.find(target => target.documentRefId === 'target-1')?.status).toBe('not-started');
    input.controller.useExample('target-2', 'lighting-group-1');
    expect(input.controller.getView().confirmedGroupIds).toEqual([]);
    input.controller.addGroup('target-1');
    expect(input.controller.getView().groups.map(group => group.targetRefIds)).toEqual([['target-1'], ['target-2', 'target-3']]);
    expect(input.runtime.prepare).not.toHaveBeenCalled();
  });
  it('names overflow and never backfills another target after removal', async () => {
    const input = fixture(25); await input.controller.load();
    expect(input.controller.getView().targets).toHaveLength(25);
    expect(input.controller.getView().consideredIds).toHaveLength(23);
    input.controller.include('target-24', true);
    expect(input.controller.getView().message).toBe(COPY.scopeLimit);
    input.controller.include('target-23', false);
    expect(input.controller.getView().consideredIds).toHaveLength(22);
    expect(input.controller.getView().consideredIds).not.toContain('target-24');
    input.controller.include('target-24', true);
    const considered = input.controller.getView().consideredIds;
    expect(considered[considered.length - 1]).toBe('target-24');
  });
  it('opens a fresh remaining scope with explicit anchors and keeps the original runtime separately reviewable', async () => {
    const input = fixture(2); const child = fixture(1); await input.controller.load();
    const initial = seriesPreparationStateFixtureV1(); const journal = await seriesPublicationJournalFixtureV1();
    input.update({ preparation: { ...initial, status: 'stopped', targets: [
      { documentRefId: 'target-1', phase: 'ready', evidence: journal.manifest.targets[0]!.evidence! },
      { documentRefId: 'target-2', phase: 'not-started' },
    ] }, manifest: journal.manifest, remainingRefIds: ['target-2'] });
    input.controller.showReview(); input.controller.select('target-1', true);
    const original = input.runtime.getSnapshot();
    vi.mocked(input.runtime.createRemaining).mockReturnValue(child.runtime);
    input.controller.reviewRemaining();
    expect(input.controller.getView().consideredIds).toEqual(['target-2']);
    input.controller.include('target-1', true);
    expect(input.controller.getView().consideredIds).toEqual(['target-2']);
    expect(input.controller.getView().canPrepare).toBe(false);
    input.controller.useExample('target-2', 'group-1');
    input.controller.confirmGroup('group-1', true);
    expect(input.controller.getView().canPrepare).toBe(true);
    await input.controller.prepare();
    const config = vi.mocked(input.runtime.createRemaining).mock.calls[0]![0];
    expect(config.targetRefIds).toEqual(['target-2']);
    expect(config.groups).toEqual([{ groupId: 'group-1', anchorRefId: 'target-2', targetRefIds: ['target-2'] }]);
    expect(child.runtime.prepare).toHaveBeenCalledExactlyOnceWith(config);
    expect(input.runtime.getSnapshot()).toBe(original);
    expect(input.controller.getView().otherSeries).toEqual([original]);
    input.controller.showReview(initial.scope.seriesId);
    expect(input.controller.getView().selectedIds).toEqual(['target-1']);
    input.controller.dispose();
    expect(child.runtime.dispose).not.toHaveBeenCalled(); expect(input.runtime.dispose).not.toHaveBeenCalled();
  });
  it('requires the exact current ordered review before forwarding Keep, and navigation/disposal do not end the runtime', async () => {
    const input = fixture(2); await input.controller.load();
    const journal = await seriesPublicationJournalFixtureV1();
    const initial = seriesPreparationStateFixtureV1(); const manifest = journal.manifest;
    input.update({ preparation: { ...initial, status: 'settled', targets: manifest.targets.map(target => ({ documentRefId: target.documentRefId, phase: 'ready', evidence: target.evidence! })) }, manifest });
    input.controller.showReview(); input.controller.select('target-2', true); input.controller.select('target-1', true);
    await input.controller.keep(); expect(input.runtime.keep).not.toHaveBeenCalled();
    await input.controller.reviewSelection(); expect(input.runtime.prepareKeep).toHaveBeenCalledExactlyOnceWith(['target-2', 'target-1']);
    input.update({ review: journal.review });
    expect(input.controller.getView().canKeep).toBe(false);
    input.update({ review: { ...journal.review, selectedRefIds: ['target-2', 'target-1'] } });
    expect(input.controller.getView().canKeep).toBe(true);
    input.controller.showActivity(); input.controller.showReview();
    expect(input.controller.getView().selectedIds).toEqual(['target-2', 'target-1']);
    await input.controller.keep(); expect(input.runtime.keep).toHaveBeenCalledOnce();
    input.update({ journal });
    expect(input.controller.getView().canReviewSelection).toBe(false);
    expect(input.controller.getView().canKeep).toBe(false);
    await input.controller.reviewSelection(); expect(input.runtime.prepareKeep).toHaveBeenCalledOnce();
    input.update({ manifest: { ...seriesDraftManifestFixtureV1(), manifestDigest: 'changed' } });
    expect(input.controller.getView().selectedIds).toEqual([]);
    input.controller.dispose(); expect(input.runtime.dispose).not.toHaveBeenCalled(); expect(input.runtime.stop).not.toHaveBeenCalled();
  });
});


function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

describe('unprepared Series metadata recovery', () => {
  it.each(['readProject', 'readContext'] as const)('retries failed %s once per explicit request without preparing native work', async (failedRead) => {
    const input = fixture();
    input[failedRead].mockRejectedValueOnce(new Error('storage unavailable'));
    await input.controller.load();
    expect(input.controller.canRecoverInitialSetup()).toBe(true);
    expect(input.controller.getView()).toMatchObject({ phase: 'unavailable', message: COPY.projectUnavailable });
    const pending = deferred<LibraryProject>();
    input.readProject.mockReturnValueOnce(pending.promise);
    const retry = input.controller.retryProjectRead();
    expect(input.controller.getView().phase).toBe('loading');
    expect(input.controller.canRecoverInitialSetup()).toBe(false);
    await input.controller.retryProjectRead();
    expect(input.readProject).toHaveBeenCalledTimes(2);
    pending.resolve(input.project); await retry;
    expect(input.controller.getView()).toMatchObject({ phase: 'setup', projectName: input.project.name, canPrepare: false });
    expect(input.controller.getView().confirmedGroupIds).toEqual([]);
    expect(input.runtime.prepare).not.toHaveBeenCalled();
    expect(input.runtime.keep).not.toHaveBeenCalled();
    expect(input.runtime.stop).not.toHaveBeenCalled();
    expect(input.runtime.dispose).not.toHaveBeenCalled();
  });

  it('ignores an older load completion after a newer generation fails, then admits a fresh retry', async () => {
    const input = fixture(), pending = deferred<LibraryProject>();
    input.readProject.mockReturnValueOnce(pending.promise).mockRejectedValueOnce(new Error('second read failed'));
    const old = input.controller.load();
    await input.controller.load();
    pending.resolve(input.project); await old;
    expect(input.controller.getView()).toMatchObject({ phase: 'unavailable', projectName: '', consideredIds: [] });
    expect(input.controller.canRecoverInitialSetup()).toBe(true);
    await input.controller.retryProjectRead();
    expect(input.controller.getView().phase).toBe('setup');
    expect(input.runtime.prepare).not.toHaveBeenCalled();
  });

  it('retires a disposed retry completion without publishing choices or ending its application runtime', async () => {
    const input = fixture(); input.readProject.mockRejectedValueOnce(new Error('unavailable'));
    await input.controller.load();
    const pending = deferred<LibraryProject>(); input.readProject.mockReturnValueOnce(pending.promise);
    const changed = vi.fn(); input.controller.subscribe(changed);
    const retry = input.controller.retryProjectRead();
    input.controller.dispose(); const view = input.controller.getView(), calls = changed.mock.calls.length;
    pending.resolve(input.project); await retry;
    expect(input.controller.getView()).toBe(view);
    expect(changed).toHaveBeenCalledTimes(calls);
    expect(input.controller.canRecoverInitialSetup()).toBe(false);
    expect(input.runtime.dispose).not.toHaveBeenCalled();
    expect(input.runtime.stop).not.toHaveBeenCalled();
  });

  it.each(['busy', 'stop', 'refusal', 'preparation', 'manifest', 'journal', 'review', 'preview', 'remaining', 'inspection', 'put-back-review', 'put-back-journal'] as const)('refuses launch recovery while native %s evidence exists', async kind => {
      const input = fixture(); input.readProject.mockRejectedValueOnce(new Error('unavailable'));
      await input.controller.load();
      const journal = await seriesPublicationJournalFixtureV1();
      const restore: NonNullable<CreativePartnerSeriesSnapshotV1['putBackReview']> = {
        version: 'series-put-back-journal-v1', operationId: 'restore-1', jobId: journal.jobId,
        manifestDigest: journal.manifest.manifestDigest, documentRefId: 'target-1', projectId: journal.manifest.scope.projectId,
        projectIncarnation: journal.manifest.projectIncarnation, publicationId: 'publication-1', versionId: 'version-1',
        expectedProjectUpdatedAt: 200, expectedHeadTileDocumentId: 'new-head', expectedHeadRevisionAtAdd: 1,
        expectedVersionTileDocumentId: 'old-head', expectedVersionRevisionAtSave: 0, expectedVersionSavedAt: 201,
        archiveVersionId: 'outgoing-1', savedAt: 202, reviewDigest: 'review-digest', status: 'not-dispatched',
        reason: null, projectUpdatedAtAfter: null,
      };
      const patch: Partial<CreativePartnerSeriesSnapshotV1> = kind === 'busy' ? { busy: true }
        : kind === 'stop' ? { stopRequested: true }
        : kind === 'refusal' ? { refusal: 'busy' }
        : kind === 'preparation' ? { preparation: seriesPreparationStateFixtureV1() }
        : kind === 'manifest' ? { manifest: journal.manifest }
        : kind === 'journal' ? { journal }
        : kind === 'review' ? { review: journal.review }
        : kind === 'preview' ? { previewUrls: { 'target-1': 'blob:retained' } }
        : kind === 'remaining' ? { remainingRefIds: ['target-1'] }
        : kind === 'inspection' ? { sourceInspection: input.inspected('target-1') }
        : kind === 'put-back-review' ? { putBackReview: restore }
        : { putBackJournals: [restore] };
      input.update(patch);
      expect(input.controller.canRecoverInitialSetup()).toBe(false);
      await input.controller.retryProjectRead();
      expect(input.readProject).toHaveBeenCalledTimes(1);
      expect(input.runtime.prepare).not.toHaveBeenCalled();
      expect(input.runtime.dispose).not.toHaveBeenCalled();
    });

  it('refuses a recovery completion if native preparation appears while metadata is pending', async () => {
    const input = fixture(); input.readProject.mockRejectedValueOnce(new Error('unavailable'));
    await input.controller.load();
    const pending = deferred<LibraryProject>(); input.readProject.mockReturnValueOnce(pending.promise);
    const retry = input.controller.retryProjectRead();
    const preparation = seriesPreparationStateFixtureV1(); input.update({ preparation });
    pending.resolve(input.project); await retry;
    expect(input.controller.getView()).toMatchObject({ phase: 'unavailable', projectName: '', consideredIds: [], snapshot: { preparation } });
    expect(input.controller.canRecoverInitialSetup()).toBe(false);
    expect(input.runtime.prepare).not.toHaveBeenCalled();
    expect(input.runtime.dispose).not.toHaveBeenCalled();
  });
});
