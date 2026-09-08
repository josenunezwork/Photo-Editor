import { describe, expect, it, vi } from 'vitest';
import { createDocument } from '@/model/Document';
import { createCreativeAssignmentDraftV1, digestProjectContextManifestV1 } from '@/lib/automation/agent/creativePartner/assignmentCanonical';
import { creativeAssignmentSourceFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { ProjectContextManifestV1, SeriesPublicationJournalV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { verifySeriesDraftRecordV1, seriesDraftPayloadMayReplaceV1, type SeriesDraftRecordV1 } from '@/lib/automation/agent/creativePartner/series/seriesPersistence';
import type { SeriesNativeArtifactEvidenceV1 } from '@/lib/automation/agent/creativePartner/series/seriesArtifactRegistry';
import type { ProjectContextTicketV1 } from '@/lib/library/creativeContinuityDb';
import { saveProjectDocumentSnapshotAtIdV1 } from '@/lib/library/projectDocuments';
import type { LibraryProject } from '@/lib/library/types';
import { holdSeriesRunner } from '@/lib/automation/recipe/bridge';
import { createCreativePartnerSeriesRuntimeV1, type CreativePartnerSeriesRuntimeDepsV1, type SeriesPreparationConfigurationV1 } from './creativePartnerSeriesRuntime';

async function fixture(targetCount = 3, excludedRefIds: readonly string[] = ['target-3'], anchorRefId = 'target-2') {
  let sequence = 0; let now = 100;
  const targetRefIds = Array.from({ length: targetCount }, (_, index) => `target-${index + 1}`);
  const draft = await createCreativeAssignmentDraftV1({ assignmentId: 'assignment-1', branchId: 'kept-1', parentBranchId: null, intentRevision: 1,
    graph: { version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), operations: [{ instanceId: 'kept-exposure', scope: { kind: 'whole-photo' }, kind: 'exposure', exposureMilliEv: 250 }], regions: [], protection: null } });
  if (!draft) throw new Error('Invalid draft fixture.');
  const project: LibraryProject = { id: 'project-1', name: 'Series', createdAt: 1, updatedAt: 10, documents: ['example-1', ...targetRefIds].map(id => ({
    id, title: id, width: 64, height: 32, layerCount: 1, thumbnail: null, source: { kind: 'snapshot', tileDocumentId: `library/${id}` }, addedAt: 1, revisionAtAdd: 1,
  })) };
  const manifestSeed: ProjectContextManifestV1 = { version: 'project-context-manifest-v1', projectId: project.id, projectRevision: 1,
    lifecycleDigest: 'b'.repeat(64), dependencies: [], manifestDigest: '0'.repeat(64) };
  const context: ProjectContextManifestV1 = { ...manifestSeed, manifestDigest: (await digestProjectContextManifestV1(manifestSeed))! };
  const configuration: SeriesPreparationConfigurationV1 = { projectId: project.id, exampleRefId: 'example-1', targetRefIds: [...targetRefIds], excludedRefIds: [...excludedRefIds],
    groups: [{ groupId: 'group-1', anchorRefId, targetRefIds: [...targetRefIds] }],
    contextSelection: { projectId: project.id, expectedProjectRevision: 1, records: [], briefRevision: null } };
  const rows = new Map<string, SeriesDraftRecordV1>(); const writes: SeriesDraftRecordV1[] = [];
  const tickets = new Map<object, SeriesNativeArtifactEvidenceV1>(); const snapshots = new Set<object>();
  const measures = { sampled: 2048, valid: 2048, medianLuminance: 0.3, probableMonochrome: false };
  const native: CreativePartnerSeriesRuntimeDepsV1['native'] = {
    preparation: { releaseSource: vi.fn(), assessNeutral: vi.fn(() => ({ reliableSamples: 1024, meanChroma: 4.5, meanLightness: 82 })),
      inspectSource: vi.fn<CreativePartnerSeriesRuntimeDepsV1['native']['preparation']['inspectSource']>(async (input, _signal, includePreview) => ({
        code: 'inspected' as const, sourceDigest: 'a'.repeat(64), measurements: measures,
        ...(includePreview ? { preview: { token: Object.freeze({}), width: 64, height: 32, sourceDigest: 'a'.repeat(64), previewUrl: `blob:inspected-${input.head.documentRefId}` } } : {}) })),
      prepare: vi.fn<CreativePartnerSeriesRuntimeDepsV1['native']['preparation']['prepare']>(async input => {
        const next = (await createCreativeAssignmentDraftV1({ assignmentId: input.assignmentId, branchId: input.draftId, parentBranchId: null, intentRevision: input.intentRevision,
          graph: { version: 'creative-assignment-graph-v1', sourceDigest: 'c'.repeat(64), operations: input.values.map(value => ({ ...value, instanceId: 'series-value', scope: { kind: 'whole-photo' } })), regions: [], protection: null } }))!;
        const token = {}; const evidence = { draftId: next.branchId, sourceDigest: next.sourceDigest, graphDigest: next.graphDigest, outputDigest: 'd'.repeat(64), proofDigest: 'e'.repeat(64) };
        tickets.set(token, { ...evidence, previewUrl: `blob:${next.branchId}`, previewBytes: 100 });
        return { code: 'prepared' as const, token, draft: next, evidence, measurements: measures, unchanged: false };
      }), release: token => { tickets.delete(token); },
    },
    publication: {
      rebuild: vi.fn<CreativePartnerSeriesRuntimeDepsV1['native']['publication']['rebuild']>(async input => {
        const token = {}; snapshots.add(token);
        return { code: 'prepared' as const, token, draft: input.draft, evidence: input.evidence, measurements: measures, unchanged: false };
      }),
      withSnapshot: async (token, _signal, save) => {
        if (!snapshots.delete(token)) return null;
        return save({ document: createDocument({ name: 'Prepared', width: 64, height: 32 }), fidelity: 'editable',
          composite: { width: 64, height: 32, data: new Uint8Array(64 * 32 * 4) }, readLayerPixels: () => null });
      },
    },
    evidence: { read: token => tickets.get(token) ?? null, release: token => { tickets.delete(token); snapshots.delete(token); } },
    dispose: vi.fn(() => { tickets.clear(); snapshots.clear(); }),
  };
  const put: CreativePartnerSeriesRuntimeDepsV1['put'] = vi.fn(async input => {
    const previous = rows.get(input.id);
    if (input.expected === null ? !!previous : !previous || previous.incarnation !== input.expected.incarnation || previous.revision !== input.expected.revision
      || !seriesDraftPayloadMayReplaceV1(previous.payload, input.payload)) return { status: 'refused' as const };
    const clean = await verifySeriesDraftRecordV1({ storageVersion: 1, id: input.id, projectId: input.projectId, projectIncarnation: input.projectIncarnation,
      payload: input.payload, incarnation: previous?.incarnation ?? `row-${++sequence}`, revision: (previous?.revision ?? -1) + 1, updatedAt: now++, retiredAt: null });
    if (!clean) return { status: 'refused' as const };
    rows.set(input.id, clean); writes.push(clean); return { status: 'stored' as const, record: clean };
  });
  const publish: CreativePartnerSeriesRuntimeDepsV1['publish'] = vi.fn<CreativePartnerSeriesRuntimeDepsV1['publish']>(async (_projectId, refId, next, versionId, savedAt, options) => {
    const ref = project.documents.find(ref => ref.id === refId)!;
    if (!options.assertMaySave() || options.expectedProjectUpdatedAt !== project.updatedAt || ref.source.kind !== 'snapshot' || ref.source.tileDocumentId !== options.expectedHeadTileDocumentId)
      return { status: 'refused', reason: 'head-moved' };
    const oldId = ref.source.tileDocumentId; ref.source = { kind: 'snapshot', tileDocumentId: next.tileDocumentId };
    ref.versions = [{ id: versionId, tileDocumentId: oldId, savedAt, estimatedBytes: 1, revisionAtSave: 1 }];
    project.updatedAt = Math.max(project.updatedAt + 1, savedAt);
    return { status: 'changed', project: structuredClone(project) };
  });
  const deps: CreativePartnerSeriesRuntimeDepsV1 = { readKeptGraph: () => ({ draft, currentSource: creativeAssignmentSourceFixtureV1(), publicationId: 'kept-publication', commandId: 'kept-command', isCurrent: () => true }),
    isOpen: vi.fn(() => false), native, createNative: () => native, readProject: async () => structuredClone(project), readIncarnation: async () => 'generation-1',
    readContext: vi.fn<CreativePartnerSeriesRuntimeDepsV1['readContext']>(async () => ({ status: 'current', manifest: context, ticket: {} as ProjectContextTicketV1 })),
    saveSnapshot: vi.fn<CreativePartnerSeriesRuntimeDepsV1['saveSnapshot']>(async (_snapshot, id) => ({ tileDocumentId: id, estimatedBytes: 100, fidelity: 'editable' })),
    discardSnapshot: vi.fn(async () => ({ status: 'deleted' as const })),
    read: async id => rows.get(id) ?? null, restore: vi.fn<CreativePartnerSeriesRuntimeDepsV1['restore']>(),
    publish, put, id: () => `id-${++sequence}`, now: () => now++, isAccountBoundBackup: () => false,
  };
  const runtime = createCreativePartnerSeriesRuntimeV1(deps);
  return { runtime, deps, native, configuration, project, rows, writes, tickets };
}

async function prepareReview(f: Awaited<ReturnType<typeof fixture>>) {
  expect(await f.runtime.prepare(f.configuration)).toBe(true);
  expect(await f.runtime.prepareKeep(['target-1', 'target-2'])).toBe(true);
}

describe('application-owned draft-first series runtime', () => {
  it('prepares anchors first, persists complete scope/exclusions, and never saves targets during Prepare', async () => {
    const f = await fixture(); const before = structuredClone(f.project);
    expect(await f.runtime.prepare(f.configuration)).toBe(true);
    expect(vi.mocked(f.native.preparation.prepare).mock.calls.map(([request]) => request.head.documentRefId)).toEqual(['target-2', 'target-1']);
    expect(f.runtime.getSnapshot().manifest?.targets.map(target => target.disposition)).toEqual(['ready', 'ready', 'excluded']);
    expect(f.deps.saveSnapshot).not.toHaveBeenCalled(); expect(f.deps.publish).not.toHaveBeenCalled();
    expect(f.project).toEqual(before); expect(f.writes.some(row => row.payload.version === 'series-publication-journal-v1')).toBe(false);
    f.runtime.dispose();
  });

  it('inspects an exact reviewed source without preparing, saving or persisting anything', async () => {
    const f = await fixture(); const before = structuredClone(f.project);
    expect(await f.runtime.inspectSource(f.configuration, 'target-9')).toBe(false);
    expect(f.runtime.getSnapshot().refusal).toBe('invalid-input');
    expect(f.native.preparation.inspectSource).not.toHaveBeenCalled();
    expect(await f.runtime.inspectSource(f.configuration, 'target-1')).toBe(true);
    expect(vi.mocked(f.native.preparation.inspectSource).mock.calls[0]![2]).toBe(true);
    const inspection = f.runtime.getSnapshot().sourceInspection!;
    expect(inspection).toEqual({ documentRefId: 'target-1', head: { documentRefId: 'target-1', headTileDocumentId: 'library/target-1', headRevisionAtAdd: 1, versionCount: 0 },
      width: 64, height: 32, sourceDigest: 'a'.repeat(64), previewUrl: 'blob:inspected-target-1' });
    // Inspection is not preparation: no draft, no snapshot, no Library version and no durable row.
    expect(f.runtime.getSnapshot().preparation).toBeNull(); expect(f.runtime.getSnapshot().manifest).toBeNull();
    expect(f.native.preparation.prepare).not.toHaveBeenCalled(); expect(f.native.publication.rebuild).not.toHaveBeenCalled();
    expect(f.deps.saveSnapshot).not.toHaveBeenCalled(); expect(f.deps.publish).not.toHaveBeenCalled();
    expect(f.deps.put).not.toHaveBeenCalled(); expect(f.rows.size).toBe(0); expect(f.project).toEqual(before);
    const rect = { x: 0, y: 0, width: 8, height: 8 };
    expect(f.runtime.assessNeutral(rect)).toEqual({ reliableSamples: 1024, meanChroma: 4.5, meanLightness: 82 });
    expect(vi.mocked(f.native.preparation.assessNeutral).mock.calls[0]![1]).toEqual(rect);
    f.runtime.closeSourceInspection();
    expect(f.native.preparation.releaseSource).toHaveBeenCalledOnce();
    expect(f.runtime.getSnapshot().sourceInspection).toBeNull();
    expect(f.runtime.assessNeutral(rect)).toBeNull();
    f.runtime.dispose();
  });

  it('forwards only an exactly bound color intent and records a stale refusal against its own target', async () => {
    const f = await fixture();
    const sourceHead = { documentRefId: 'target-1', headTileDocumentId: 'library/target-1', headRevisionAtAdd: 1, versionCount: 0 };
    const intent = { kind: 'neutral-patch' as const, sourceHead, sourceDigest: 'a'.repeat(64), rect: { x: 0, y: 0, width: 16, height: 16 } };
    expect(await f.runtime.prepare({ ...f.configuration, colorIntents: [{ documentRefId: 'target-2', intent }] })).toBe(false);
    expect(f.runtime.getSnapshot().refusal).toBe('invalid-input');
    expect(f.native.preparation.prepare).not.toHaveBeenCalled();
    const prepare = vi.mocked(f.native.preparation.prepare).getMockImplementation()!;
    // A source head that moved under the reviewed rectangle refuses that intent natively.
    vi.mocked(f.native.preparation.prepare).mockImplementation(async (input, signal) => input.mode === 'initial' && input.colorIntent?.kind === 'neutral-patch'
      ? { code: 'refused' as const, reason: 'stale-source' as const } : prepare(input, signal));
    expect(await f.runtime.prepare({ ...f.configuration, colorIntents: [{ documentRefId: 'target-1', intent }] })).toBe(true);
    expect(vi.mocked(f.native.preparation.prepare).mock.calls.map(([request]) => [request.head.documentRefId, request.mode === 'initial' ? request.colorIntent : null]))
      .toEqual([['target-2', { kind: 'match-kept' }], ['target-1', intent]]);
    const targets = f.runtime.getSnapshot().manifest!.targets;
    expect(targets.find(target => target.documentRefId === 'target-1')).toMatchObject({ disposition: 'failed', evidence: null, colorIntent: intent });
    expect(targets.find(target => target.documentRefId === 'target-2')).toMatchObject({ disposition: 'ready', colorIntent: { kind: 'match-kept' } });
    expect(f.deps.publish).not.toHaveBeenCalled(); expect(f.deps.saveSnapshot).not.toHaveBeenCalled();
    f.runtime.dispose();
  });

  it('requires exact ordered review, writes full journal before saves, rebuilds once, and advances only confirmed own project results', async () => {
    const f = await fixture(); await prepareReview(f);
    expect(await f.runtime.prepareKeep(['target-2', 'target-1'])).toBe(false);
    expect(await f.runtime.keep()).toBe(false);
    expect(await f.runtime.prepareKeep(['target-1', 'target-2'])).toBe(true);
    vi.mocked(f.deps.saveSnapshot).mockImplementation(async (_snapshot, id) => {
      const journal = f.runtime.getSnapshot().journal!;
      expect(journal.targets).toHaveLength(2); expect(journal.targets.every(target => !!target.nextHeadTileDocumentId)).toBe(true);
      expect(f.rows.get(journal.jobId)?.payload.version).toBe('series-publication-journal-v1');
      return { tileDocumentId: id, estimatedBytes: 100, fidelity: 'editable' };
    });
    expect(await f.runtime.keep()).toBe(true);
    expect(f.runtime.getSnapshot().journal?.status).toBe('settled');
    expect(f.runtime.getSnapshot().journal?.targets.map(target => target.status)).toEqual(['committed', 'committed']);
    expect(f.deps.publish).toHaveBeenCalledTimes(2); expect(f.native.publication.rebuild).toHaveBeenCalledTimes(2);
    const calls = vi.mocked(f.deps.publish).mock.calls;
    expect(calls[0]![5].expectedProjectUpdatedAt).toBe(10);
    const first = f.runtime.getSnapshot().journal!.targets[0]!;
    expect(first.status).toBe('committed');
    if (first.status === 'committed') expect(calls[1]![5].expectedProjectUpdatedAt).toBe(first.projectUpdatedAtAfter);
    expect(await f.runtime.keep()).toBe(false); expect(f.deps.publish).toHaveBeenCalledTimes(2);
    f.runtime.dispose();
  });

  it('preallocates a head identity the Library snapshot store will actually stage', async () => {
    const f = await fixture(); await prepareReview(f);
    const staged: string[] = [];
    vi.mocked(f.deps.saveSnapshot).mockImplementation(async (_snapshot, id) => {
      staged.push(id); return { tileDocumentId: id, estimatedBytes: 100, fidelity: 'editable' };
    });
    expect(await f.runtime.keep()).toBe(true);
    expect(staged).toEqual(f.runtime.getSnapshot().journal!.targets.map(target => target.nextHeadTileDocumentId));
    expect(staged).toHaveLength(2);
    const input = { document: createDocument({ name: 'Staged', width: 64, height: 32 }),
      composite: { width: 64, height: 32, data: new Uint8Array(64 * 32 * 4) }, readLayerPixels: () => null };
    for (const id of staged) {
      // The store's own create-only staging rule, not a copy of it. An identity it refuses
      // reaches storage only as a throw, so every final Keep would refuse with no version
      // committed; reaching the unavailable-storage refusal proves the identity was accepted.
      await expect(saveProjectDocumentSnapshotAtIdV1(input, id)).rejects.toThrow(/IndexedDB is unavailable/u);
    }
    f.runtime.dispose();
  });

  it('rejects unsaved kept example, stale context, and altered target heads before Keep', async () => {
    const f = await fixture(); vi.mocked(f.native.preparation.inspectSource).mockResolvedValue({ code: 'inspected', sourceDigest: 'f'.repeat(64), measurements: null });
    expect(await f.runtime.prepare(f.configuration)).toBe(false); expect(f.deps.saveSnapshot).not.toHaveBeenCalled();
    const next = await fixture(); await prepareReview(next);
    next.project.updatedAt++;
    expect(await next.runtime.keep()).toBe(false); expect(next.deps.publish).not.toHaveBeenCalled();
    const other = await fixture(); await prepareReview(other);
    vi.mocked(other.deps.readContext).mockResolvedValue({ status: 'stale', reason: 'stale' });
    expect(await other.runtime.keep()).toBe(false); expect(other.deps.publish).not.toHaveBeenCalled();
    f.runtime.dispose(); next.runtime.dispose(); other.runtime.dispose();
  });

  it('Stop during an in-flight transaction preserves its actual commit and prevents the next dispatch', async () => {
    const f = await fixture(); await prepareReview(f);
    const publish = vi.mocked(f.deps.publish).getMockImplementation()!;
    vi.mocked(f.deps.publish).mockImplementationOnce(async (...args) => {
      const committed = await publish(...args);
      f.runtime.stop();
      return committed;
    });
    expect(await f.runtime.keep()).toBe(true);
    expect(f.runtime.getSnapshot().stopRequested).toBe(true);
    expect(f.runtime.getSnapshot().journal?.status).toBe('stopped');
    expect(f.runtime.getSnapshot().journal?.targets.map(target => target.status)).toEqual(['committed', 'not-dispatched']);
    expect(f.deps.publish).toHaveBeenCalledTimes(1); f.runtime.dispose();
  });

  /**
   * R113 — the development-only bridge hold, read at every target boundary.
   * The case above proves Stop DURING a transaction; this one proves the state
   * the two `canvas-reply-project-rollout` Stop cases could never reach
   * deterministically on a loaded machine: Stop landing while the runner has
   * committed nothing at all, with every source still untouched.
   */
  it('a development-only hold suspends Keep before its first target, so a Stop taken while held commits nothing', async () => {
    const f = await fixture(); await prepareReview(f);
    const before = structuredClone(f.project);
    const release = holdSeriesRunner();
    try {
      const keeping = f.runtime.keep();
      // The journal is written before the target loop; reaching it proves the
      // runner is suspended AT the first target boundary, not short of it.
      await vi.waitFor(() => expect(f.runtime.getSnapshot().journal).not.toBeNull());
      expect(f.native.publication.rebuild).not.toHaveBeenCalled();
      expect(f.deps.publish).not.toHaveBeenCalled();
      f.runtime.stop();
      release();
      expect(await keeping).toBe(true);
      expect(f.native.publication.rebuild).not.toHaveBeenCalled();
      expect(f.deps.publish).not.toHaveBeenCalled();
      expect(f.runtime.getSnapshot().journal?.status).toBe('stopped');
      expect(f.runtime.getSnapshot().journal?.targets.map(target => target.status)).toEqual(['not-dispatched', 'not-dispatched']);
      expect(f.project.documents).toEqual(before.documents);
    } finally { release(); f.runtime.dispose(); }
  });

  it('uncertain publication blocks remaining work and cannot be retried by another Keep', async () => {
    const f = await fixture(); await prepareReview(f);
    vi.mocked(f.deps.publish).mockRejectedValueOnce(new Error('Transaction outcome unavailable.'));
    expect(await f.runtime.keep()).toBe(false);
    expect(f.runtime.getSnapshot().journal?.status).toBe('uncertain');
    expect(f.runtime.getSnapshot().journal?.targets.map(target => target.status)).toEqual(['uncertain', 'not-dispatched']);
    expect(await f.runtime.keep()).toBe(false); expect(f.deps.publish).toHaveBeenCalledTimes(1);
    expect(f.deps.discardSnapshot).not.toHaveBeenCalled();
    expect(f.runtime.getSnapshot().remainingRefIds).toEqual([]);
    const restored = createCreativePartnerSeriesRuntimeV1(f.deps);
    expect(restored.getSnapshot().journal).toBeNull(); expect(f.deps.publish).toHaveBeenCalledTimes(1);
    f.runtime.dispose(); restored.dispose();
  });


  it('Stop preserves ready drafts and gives one explicitly regrouped remaining scope a fresh local allowance', async () => {
    const f = await fixture(); const prepare = vi.mocked(f.native.preparation.prepare).getMockImplementation()!;
    vi.mocked(f.native.preparation.prepare).mockImplementationOnce(async (...args) => { const result = await prepare(...args); f.runtime.stop(); return result; });
    expect(await f.runtime.prepare(f.configuration)).toBe(true);
    const previous = structuredClone(f.runtime.getSnapshot().preparation!);
    expect(previous.status).toBe('stopped');
    expect(f.runtime.getSnapshot().remainingRefIds).toEqual(['target-1']);
    const configuration = { ...f.configuration, targetRefIds: ['target-1'], excludedRefIds: [],
      groups: [{ groupId: 'remaining-group', anchorRefId: 'target-1', targetRefIds: ['target-1'] }] };
    expect(f.runtime.createRemaining({ ...configuration, groups: f.configuration.groups })).toBeNull();
    const remaining = f.runtime.createRemaining(configuration)!;
    expect(remaining).not.toBeNull(); expect(f.runtime.createRemaining(configuration)).toBeNull();
    expect(await remaining.prepare(configuration)).toBe(true);
    expect(remaining.getSnapshot().preparation?.budget.previousAllowanceId).toBe(previous.budget.allowanceId);
    expect(remaining.getSnapshot().preparation?.budget.providerAllowanceId).toBe(previous.budget.providerAllowanceId);
    expect(remaining.getSnapshot().preparation?.scope.seriesId).not.toBe(previous.scope.seriesId);
    expect(f.runtime.getSnapshot().preparation).toEqual(previous);
    expect(f.rows.get(previous.scope.seriesId)?.payload).toEqual(previous);
    f.runtime.dispose(); expect(f.native.dispose).toHaveBeenCalledTimes(2);
  });

  it('keeps the CP0 nine-ready/one-failed/thirteen-not-started partition and admits the leftovers to one fresh local allowance', async () => {
    const f = await fixture(23, [], 'target-1');
    const prepare = vi.mocked(f.native.preparation.prepare).getMockImplementation()!;
    let attempts = 0;
    vi.mocked(f.native.preparation.prepare).mockImplementation(async (input, signal) => {
      attempts += 1;
      if (attempts < 10) return prepare(input, signal);
      f.runtime.stop();
      return { code: 'refused' as const, reason: 'proof-unavailable' as const };
    });
    expect(await f.runtime.prepare(f.configuration)).toBe(true);
    expect(attempts).toBe(10);
    const preparation = f.runtime.getSnapshot().preparation!;
    expect(preparation.status).toBe('stopped');
    const phases = preparation.targets.map(target => target.phase);
    expect(phases.filter(phase => phase === 'ready')).toHaveLength(9);
    expect(phases.filter(phase => phase === 'failed')).toHaveLength(1);
    expect(phases.filter(phase => phase === 'not-started')).toHaveLength(13);
    expect(preparation.targets.find(target => target.documentRefId === 'target-10')?.phase).toBe('failed');
    // Exactly ten deterministic attempts were charged; the thirteen untouched targets cost nothing and nothing was rebuilt.
    expect(preparation.budget.targets.filter(target => target.initialAttemptsSpent === 1).map(target => target.documentRefId))
      .toEqual(Array.from({ length: 10 }, (_, index) => `target-${index + 1}`));
    expect(preparation.budget.targets.filter(target => target.rebuildAttemptsSpent !== 0)).toEqual([]);
    // Stop published nothing at all.
    expect(f.deps.publish).not.toHaveBeenCalled(); expect(f.deps.saveSnapshot).not.toHaveBeenCalled();
    expect(f.runtime.getSnapshot().manifest!.targets.filter(target => target.disposition === 'ready')).toHaveLength(9);
    // Two of the nine checked drafts are saved; that is the only Library write in this trace.
    expect(await f.runtime.prepareKeep(['target-1', 'target-2'])).toBe(true);
    expect(await f.runtime.keep()).toBe(true);
    expect(f.deps.publish).toHaveBeenCalledTimes(2);
    const leftovers = Array.from({ length: 21 }, (_, index) => `target-${index + 3}`);
    expect(f.runtime.getSnapshot().remainingRefIds).toEqual(leftovers);
    const previous = structuredClone(f.runtime.getSnapshot().preparation!);
    const previousJournal = structuredClone(f.runtime.getSnapshot().journal!);
    const remainingConfiguration = { ...f.configuration, targetRefIds: leftovers, excludedRefIds: [],
      groups: [{ groupId: 'remaining-group', anchorRefId: 'target-3', targetRefIds: [...leftovers] }] };
    const child = f.runtime.createRemaining(remainingConfiguration)!;
    expect(child).not.toBeNull();
    vi.mocked(f.native.preparation.prepare).mockImplementation(prepare);
    expect(await child.prepare(remainingConfiguration)).toBe(true);
    const next = child.getSnapshot().preparation!;
    // A fresh review names its own local allowance and correlates, never renews, the provider one.
    expect(next.budget.allowanceId).not.toBe(previous.budget.allowanceId);
    expect(next.budget.previousAllowanceId).toBe(previous.budget.allowanceId);
    expect(next.budget.providerAllowanceId).toBe(previous.budget.providerAllowanceId);
    expect(next.scope.seriesId).not.toBe(previous.scope.seriesId);
    expect(next.scope.targetRefIds).toEqual(leftovers);
    expect(next.budget.targets.map(target => target.initialAttemptsSpent)).toEqual(leftovers.map(() => 1));
    // The earlier job, counters and journal stay exactly as reviewed.
    expect(f.runtime.getSnapshot().preparation).toEqual(previous);
    expect(f.runtime.getSnapshot().journal).toEqual(previousJournal);
    expect(f.rows.get(previous.scope.seriesId)?.payload).toEqual(previous);
    f.runtime.dispose();
  });

  it('leaves unselected ready drafts visible and admits them only through a new explicit remaining preparation', async () => {
    const f = await fixture(); expect(await f.runtime.prepare(f.configuration)).toBe(true);
    expect(await f.runtime.prepareKeep(['target-1'])).toBe(true); expect(await f.runtime.keep()).toBe(true);
    expect(f.runtime.getSnapshot().manifest?.targets[1]?.disposition).toBe('ready');
    expect(f.runtime.getSnapshot().remainingRefIds).toEqual(['target-2']);
    const configuration = { ...f.configuration, targetRefIds: ['target-2'], excludedRefIds: [],
      groups: [{ groupId: 'remaining-group', anchorRefId: 'target-2', targetRefIds: ['target-2'] }] };
    const child = f.runtime.createRemaining(configuration)!;
    expect(await child.prepare(configuration)).toBe(true); expect(await child.prepareKeep(['target-2'])).toBe(true);
    expect(await child.keep()).toBe(true); expect(f.deps.publish).toHaveBeenCalledTimes(2);
    expect(f.runtime.getSnapshot().journal?.targets).toHaveLength(1); f.runtime.dispose();
  });

  it('refuses publishing to a target opened after review', async () => {
    const f = await fixture(); await prepareReview(f);
    vi.mocked(f.deps.isOpen).mockImplementation((_projectId, refId) => refId === 'target-1');
    expect(await f.runtime.keep()).toBe(false); expect(f.deps.publish).not.toHaveBeenCalled(); f.runtime.dispose();
  });

  it('durable initial budget reservation failure prevents native dispatch', async () => {
    const f = await fixture(); vi.mocked(f.deps.put).mockResolvedValue({ status: 'refused' });
    expect(await f.runtime.prepare(f.configuration)).toBe(false);
    expect(f.native.preparation.prepare).not.toHaveBeenCalled(); expect(f.deps.saveSnapshot).not.toHaveBeenCalled(); f.runtime.dispose();
  });

  it('cleans only the exact fresh receipt after definite publication refusal', async () => {
    const f = await fixture(); await prepareReview(f);
    const receipts: Awaited<ReturnType<typeof f.deps.saveSnapshot>>[] = [];
    vi.mocked(f.deps.saveSnapshot).mockImplementation(async (_snapshot, id) => {
      const receipt = { tileDocumentId: id, estimatedBytes: 100, fidelity: 'editable' as const }; receipts.push(receipt); return receipt;
    });
    vi.mocked(f.deps.publish).mockResolvedValue({ status: 'refused', reason: 'head-moved' });
    expect(await f.runtime.keep()).toBe(true);
    expect(f.runtime.getSnapshot().journal?.targets.map(target => target.status)).toEqual(['refused', 'refused']);
    expect(f.deps.discardSnapshot).toHaveBeenCalledTimes(2);
    expect(vi.mocked(f.deps.discardSnapshot).mock.calls[0]![0]).toBe(receipts[0]);
    expect(f.runtime.getSnapshot().remainingRefIds).toEqual([]); f.runtime.dispose();
  });

  it('observed commit remains visible on journal failure but no later publication runs', async () => {
    const f = await fixture(); await prepareReview(f);
    const beforePut = vi.mocked(f.deps.put).getMockImplementation()!;
    // Capture the durable implementation before replacing it; stop exactly after native publication.
    let fail = false;
    const publish = vi.mocked(f.deps.publish).getMockImplementation()!;
    vi.mocked(f.deps.publish).mockImplementation(async (...args) => { const result = await publish(...args); fail = true; return result; });
    vi.mocked(f.deps.put).mockImplementation(async value => fail ? { status: 'refused' } : beforePut(value));
    expect(await f.runtime.keep()).toBe(false);
    expect(f.runtime.getSnapshot().journal?.targets[0]?.status).toBe('committed');
    expect(f.deps.publish).toHaveBeenCalledTimes(1);
    const durable = [...f.rows.values()].find(row => row.payload.version === 'series-publication-journal-v1')!.payload as SeriesPublicationJournalV1;
    expect(durable.targets[0]!.status).toBe('dispatching');
    expect(await f.runtime.keep()).toBe(false); f.runtime.dispose();
  });
});
