import type { CreativeAssignmentRefusalV1, SeriesDraftManifestV1, SeriesDraftTargetV1, SeriesKeepReviewV1, SeriesPreparationGroupV1, SeriesPreparationStateV1, SeriesPublicationJournalV1, SeriesPublicationTargetV1, SeriesSourceHeadV1, SeriesTargetColorIntentV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { digestSeriesDraftManifestV1, verifySeriesDraftManifestV1, verifySeriesPublicationJournalV1 } from '@/lib/automation/agent/creativePartner/assignmentCanonical';
import { parseSeriesPreparationScopeV1, parseSeriesTargetColorIntentV1 } from '@/lib/automation/agent/creativePartner/assignmentValidation';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Text } from '@/lib/automation/core/digest';
import { createSeriesWorkBudgetV1, chargeSeriesWorkV1, remainingSeriesWorkMillisecondsV1, reserveSeriesWorkV1 } from '@/lib/automation/agent/creativePartner/series/seriesBudget';
import { createSeriesPreparationV1, reduceSeriesPreparationV1, type SeriesPreparationEventV1 } from '@/lib/automation/agent/creativePartner/series/seriesPreparation';
import { projectSeriesTemplateValuesV1, seriesGroupsMatchScopeV1 } from '@/lib/automation/agent/creativePartner/series/seriesIntent';
import { createSeriesArtifactRegistryV1 } from '@/lib/automation/agent/creativePartner/series/seriesArtifactRegistry';
import { createSeriesKeepReviewOwnerV1 } from '@/lib/automation/agent/creativePartner/series/seriesKeepReview';
import { seriesDraftPayloadProjectV1, type SeriesDraftPayloadV1, type SeriesDraftRecordV1 } from '@/lib/automation/agent/creativePartner/series/seriesPersistence';
import { createSeriesPutBackOwnerV1, type SeriesPutBackJournalV1 } from '@/lib/automation/agent/creativePartner/series/seriesPutBack';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { awaitSeriesRunnerHold } from '@/lib/automation/recipe/bridge';
import { loadProjectStrict, readProjectIncarnationV1, restoreProjectDocumentVersion } from '@/lib/library/libraryDb';
import { readProjectContextV1, pushProjectDocumentVersionWithCurrentContextV1, type ProjectContextSelectionV1 } from '@/lib/library/creativeContinuityDb';
import type { LibraryProject } from '@/lib/library/types';
import type { AuthoritativeSavedProjectDocumentSnapshot, ProjectDocumentSnapshotInput } from '@/lib/library/projectDocuments';
import type { ProjectSeriesMeasurementsV1 } from '@/lib/automation/agent/project/projectSeriesMeasurements';
import { createSeriesNativeHostV1, type SeriesNativeResultV1 } from '@/ui/canvas/creativePartner/series/seriesNativeHost';
import type { CreativePartnerKeptGraphSnapshotV1 } from '@/ui/canvas/agent/creativePartnerCandidateAdapter';

export interface SeriesPreparationConfigurationV1 {
  readonly projectId: string; readonly exampleRefId: string; readonly targetRefIds: readonly string[];
  readonly groups: readonly SeriesPreparationGroupV1[]; readonly excludedRefIds: readonly string[];
  readonly contextSelection: ProjectContextSelectionV1;
  readonly colorIntents?: readonly Readonly<{ documentRefId: string; intent: SeriesTargetColorIntentV1 }>[];
}
export interface SeriesSourceInspectionV1 { readonly documentRefId: string; readonly head: SeriesSourceHeadV1; readonly width: number; readonly height: number; readonly sourceDigest: string; readonly previewUrl: string }
export interface SeriesNeutralAssessmentV1 { readonly reliableSamples: number; readonly meanChroma: number; readonly meanLightness: number }
export interface CreativePartnerSeriesSnapshotV1 {
  readonly sourceInspection: SeriesSourceInspectionV1 | null;
  readonly putBackReview: SeriesPutBackJournalV1 | null; readonly putBackJournals: readonly SeriesPutBackJournalV1[];
  readonly preparation: SeriesPreparationStateV1 | null; readonly manifest: SeriesDraftManifestV1 | null;
  readonly journal: SeriesPublicationJournalV1 | null; readonly review: SeriesKeepReviewV1 | null;
  readonly previewUrls: Readonly<Record<string, string>>; readonly refusal: CreativeAssignmentRefusalV1 | null; readonly busy: boolean; readonly stopRequested: boolean; readonly remainingRefIds: readonly string[];
}
export interface CreativePartnerSeriesRuntimeV1 {
  getSnapshot(): CreativePartnerSeriesSnapshotV1; subscribe(listener: () => void): () => void;
  inspectSource(configuration: SeriesPreparationConfigurationV1, documentRefId: string): Promise<boolean>;
  assessNeutral(rect: Readonly<{ x: number; y: number; width: number; height: number }>): SeriesNeutralAssessmentV1 | null;
  closeSourceInspection(): void;
  prepare(configuration: SeriesPreparationConfigurationV1): Promise<boolean>;
  prepareKeep(selectedRefIds: readonly string[]): Promise<boolean>; keep(): Promise<boolean>;
  preparePutBack(documentRefId: string): Promise<boolean>; putBack(): Promise<boolean>;
  createRemaining(configuration: SeriesPreparationConfigurationV1): CreativePartnerSeriesRuntimeV1 | null;
  stop(): void; dispose(): void;
}
export interface CreativePartnerSeriesRuntimeDepsV1 {
  readKeptGraph(): CreativePartnerKeptGraphSnapshotV1 | null;
  isOpen(projectId: string, documentRefId: string): boolean;
  native: ReturnType<typeof createSeriesNativeHostV1>;
  createNative(): ReturnType<typeof createSeriesNativeHostV1>;
  readProject: typeof loadProjectStrict; readIncarnation: typeof readProjectIncarnationV1;
  readContext: typeof readProjectContextV1; publish: typeof pushProjectDocumentVersionWithCurrentContextV1;
  saveSnapshot(input: ProjectDocumentSnapshotInput, id: string): Promise<AuthoritativeSavedProjectDocumentSnapshot>;
  discardSnapshot: typeof import('@/lib/library/projectDocuments').discardFreshProjectDocumentSnapshotV1;
  read: typeof automationJobsDatabase.readSeriesDraftRecordV1; restore: (...args: Parameters<typeof restoreProjectDocumentVersion>) => ReturnType<typeof restoreProjectDocumentVersion>;
  put: typeof automationJobsDatabase.putSeriesDraftRecordV1;
  id(): string; now(): number;
  /** Current account's explicit Cloud-backup authority. Legacy project metadata is Local-only. */
  isAccountBoundBackup(projectId: string): boolean;
}
const headFor = (project: LibraryProject, id: string): SeriesSourceHeadV1 | null => {
  const ref = project.documents.find(value => value.id === id);
  return ref?.source.kind === 'snapshot' ? { documentRefId: id, headTileDocumentId: ref.source.tileDocumentId,
    headRevisionAtAdd: ref.revisionAtAdd ?? null, versionCount: ref.versions?.length ?? 0 } : null;
};
const sameHead = (left: SeriesSourceHeadV1 | null, right: SeriesSourceHeadV1) => !!left && left.headTileDocumentId === right.headTileDocumentId
  && left.headRevisionAtAdd === right.headRevisionAtAdd && left.versionCount === right.versionCount;

/** Page/navigation lifetime only. Stored records are never hydrated into runnable work. */
type RuntimeInput = Pick<CreativePartnerSeriesRuntimeDepsV1, 'readKeptGraph' | 'isOpen'> & Partial<Omit<CreativePartnerSeriesRuntimeDepsV1, 'readKeptGraph' | 'isOpen'>>;
interface RemainingAdmission { configuration: SeriesPreparationConfigurationV1; previousAllowanceId: string; providerAllowanceId: string | null }
export function createCreativePartnerSeriesRuntimeV1(input: RuntimeInput): CreativePartnerSeriesRuntimeV1 { return createRuntime(input, null); }
function createRuntime(input: RuntimeInput, remaining: RemainingAdmission | null): CreativePartnerSeriesRuntimeV1 {
  const deps: CreativePartnerSeriesRuntimeDepsV1 = {
    native: input.native ?? (input.createNative ?? createSeriesNativeHostV1)(), createNative: createSeriesNativeHostV1, readProject: loadProjectStrict, readIncarnation: readProjectIncarnationV1,
    readContext: readProjectContextV1, publish: pushProjectDocumentVersionWithCurrentContextV1,
    saveSnapshot: async (snapshot, id) => {
      const { saveProjectDocumentSnapshotAtIdV1 } = await import('@/lib/library/projectDocuments');
      return saveProjectDocumentSnapshotAtIdV1(snapshot, id);
    },
    discardSnapshot: async receipt => {
      const { discardFreshProjectDocumentSnapshotV1 } = await import('@/lib/library/projectDocuments');
      return discardFreshProjectDocumentSnapshotV1(receipt);
    },
    read: id => automationJobsDatabase.readSeriesDraftRecordV1(id), restore: restoreProjectDocumentVersion,
    put: value => automationJobsDatabase.putSeriesDraftRecordV1(value), id: () => crypto.randomUUID(), now: () => Date.now(),
    isAccountBoundBackup: () => false, ...input,
  };
  let state: CreativePartnerSeriesSnapshotV1 = Object.freeze({ sourceInspection: null, putBackReview: null, putBackJournals: Object.freeze([]), preparation: null, manifest: null, journal: null, review: null, previewUrls: Object.freeze({}), refusal: null, busy: false, stopRequested: false, remainingRefIds: Object.freeze([]) });
  const children = new Set<CreativePartnerSeriesRuntimeV1>(); const failedWithoutPublication = new Set<string>();
  const listeners = new Set<() => void>(); const records = new Map<string, SeriesDraftRecordV1>();
  const artifacts = createSeriesArtifactRegistryV1(deps.native.evidence); const handles = new Map<string, object>();
  let disposed = false; let stopped = false; let abort: AbortController | null = null;
  let sourceToken: object | null = null; let inspectionEpoch = 0; let inspectionRunning = false;
  let putBackToken: object | null = null;
  let config: SeriesPreparationConfigurationV1 | null = null; let reviewToken: object | null = null;
  const emit = (patch: Partial<CreativePartnerSeriesSnapshotV1>) => {
    const next = { ...state, ...patch };
    const rebuildUnspent = (id: string) => next.preparation?.budget.targets.find(target => target.documentRefId === id)?.rebuildAttemptsSpent === 0;
    const neverPrepared = (id: string) => next.preparation?.targets.find(target => target.documentRefId === id)?.phase === 'not-started'
      || failedWithoutPublication.has(id);
    const eligible = next.busy || !next.manifest || next.journal && !['stopped', 'settled'].includes(next.journal.status) ? []
      : next.preparation?.scope.targetRefIds.filter(id => {
        if (next.journal) {
          const target = next.journal.targets.find(target => target.documentRefId === id);
          // A settled or stopped publication cannot consume work that never ran: targets that
          // were never started, and preparation failures proven undispatched, stay eligible.
          if (!target) return next.manifest?.targets.find(target => target.documentRefId === id)?.disposition === 'ready'
            ? rebuildUnspent(id) : neverPrepared(id);
          return target.status === 'not-dispatched' && rebuildUnspent(id);
        }
        return neverPrepared(id);
      }) ?? [];
    state = Object.freeze({ ...next, remainingRefIds: Object.freeze(eligible) });
    for (const listener of listeners) { try { listener(); } catch { /* Presentation cannot change settlement. */ } }
  };
  const closeSourceInspection = () => {
    inspectionEpoch++; if (inspectionRunning) abort?.abort();
    if (sourceToken) deps.native.preparation.releaseSource(sourceToken); sourceToken = null; emit({ sourceInspection: null });
  };
  const refuse = (reason: CreativeAssignmentRefusalV1) => { emit({ refusal: reason }); return false; };
  const persist = async (id: string, payload: SeriesDraftPayloadV1, projectIncarnation: string): Promise<boolean> => {
    const before = records.get(id);
    const projectId = seriesDraftPayloadProjectV1(payload);
    const result = await deps.put({ id, payload, projectId, projectIncarnation,
      expected: before ? { incarnation: before.incarnation, revision: before.revision } : null });
    if (result.status !== 'stored') return false;
    records.set(id, result.record); return true;
  };
  const current = async (manifest: SeriesDraftManifestV1): Promise<boolean> => {
    if (disposed || !config || await deps.readIncarnation(manifest.scope.projectId) !== manifest.projectIncarnation) return false;
    const project = await deps.readProject(manifest.scope.projectId);
    if (!project || deps.isAccountBoundBackup(manifest.scope.projectId) || project.updatedAt !== manifest.projectUpdatedAt
      || !sameHead(headFor(project, manifest.scope.exampleRefId), manifest.exampleSourceHead)) return false;
    if (manifest.targets.some(target => target.sourceHead && (!sameHead(headFor(project, target.documentRefId), target.sourceHead)
      || target.disposition === 'ready' && deps.isOpen(manifest.scope.projectId, target.documentRefId)))) return false;
    const context = await deps.readContext(config.contextSelection);
    return !disposed && context.status === 'current' && context.manifest.manifestDigest === manifest.context?.manifestDigest;
  };
  const putBackOwner = createSeriesPutBackOwnerV1({ database: { readSeriesDraftRecordV1: deps.read, putSeriesDraftRecordV1: deps.put },
    readProject: deps.readProject, readIncarnation: deps.readIncarnation, restore: deps.restore, isOpen: deps.isOpen, id: deps.id, now: deps.now });
  const reviewOwner = createSeriesKeepReviewOwnerV1({ registry: artifacts, isCurrent: current });
  const timed = async <T>(milliseconds: number, operation: (signal: AbortSignal) => Promise<T>, inspection = false): Promise<T> => {
    const controller = new AbortController(); abort = controller;
    if (disposed || !inspection && stopped) controller.abort();
    const timer = setTimeout(() => controller.abort(), milliseconds);
    try { return await operation(controller.signal); }
    finally { clearTimeout(timer); if (controller.signal.aborted && !inspection) stopped = true; if (abort === controller) abort = null; }
  };
  const elapsed = (started: number) => Math.max(0, Math.ceil(deps.now() - started));
  const updatePreparation = async (event: SeriesPreparationEventV1, incarnation: string): Promise<boolean> => {
    if (!state.preparation) return false;
    const next = reduceSeriesPreparationV1(state.preparation, event);
    if (!next || !await persist(next.scope.seriesId, next, incarnation)) return false;
    emit({ preparation: next }); return true;
  };
  const journalTarget = async (index: number, target: SeriesPublicationTargetV1, status: SeriesPublicationJournalV1['status']): Promise<boolean> => {
    if (!state.journal) return false;
    const next = await verifySeriesPublicationJournalV1({ ...state.journal, updatedAt: Math.max(state.journal.updatedAt, deps.now()), status,
      targets: state.journal.targets.map((value, position) => position === index ? target : value) });
    if (!next) return false;
    // Keep the actual observed outcome visible even when bookkeeping storage fails.
    emit({ journal: next });
    return persist(next.jobId, next, next.manifest.projectIncarnation);
  };
  return {
    getSnapshot: () => state,
    subscribe(listener) { if (disposed) return () => {}; listeners.add(listener); return () => { listeners.delete(listener); }; },
    closeSourceInspection,
    assessNeutral: rect => sourceToken ? deps.native.preparation.assessNeutral(sourceToken, rect) : null,
    async inspectSource(configuration, documentRefId) {
      if (disposed || state.busy) return refuse('busy');
      closeSourceInspection(); const ownedEpoch = inspectionEpoch; inspectionRunning = true; emit({ busy: true, refusal: null });
      try {
        const selected = JSON.parse(canonicalStableJson(configuration, { maxDepth: 8, maxNodes: 1024, maxStringCodeUnits: 16384, maxUtf8Bytes: 32768 })) as SeriesPreparationConfigurationV1;
        if (!Array.isArray(selected.targetRefIds) || selected.targetRefIds.length > 23 || ![selected.exampleRefId, ...selected.targetRefIds].includes(documentRefId)) return refuse('invalid-input');
        const project = await deps.readProject(selected.projectId); const incarnation = await deps.readIncarnation(selected.projectId);
        if (disposed || ownedEpoch !== inspectionEpoch) return false;
        const head = project && headFor(project, documentRefId);
        if (!project || !incarnation || !head) return refuse('needs-source');
        const result = await timed(60000, signal => deps.native.preparation.inspectSource({ projectId: project.id, projectIncarnation: incarnation, head }, signal, true), true);
        if (result.code !== 'inspected' || !result.preview) return !disposed && ownedEpoch === inspectionEpoch
          ? refuse(result.code === 'refused' ? result.reason : 'proof-unavailable') : false;
        if (disposed || ownedEpoch !== inspectionEpoch) { deps.native.preparation.releaseSource(result.preview.token); return false; }
        sourceToken = result.preview.token;
        emit({ sourceInspection: Object.freeze({ documentRefId, head: Object.freeze(head), width: result.preview.width, height: result.preview.height, sourceDigest: result.sourceDigest, previewUrl: result.preview.previewUrl }) });
        return true;
      } catch { return !disposed && ownedEpoch === inspectionEpoch ? refuse('proof-unavailable') : false; }
      finally { inspectionRunning = false; emit({ busy: false }); }
    },
    async prepare(configuration) {
      if (disposed || state.busy || state.preparation) return refuse('busy');
      closeSourceInspection(); emit({ busy: true, refusal: null }); stopped = false;
      const prepared = new Map<string, Extract<SeriesNativeResultV1, { code: 'prepared' }>>();
      try {
        config = JSON.parse(canonicalStableJson(configuration, { maxDepth: 8, maxNodes: 1024, maxStringCodeUnits: 16384, maxUtf8Bytes: 32768 })) as SeriesPreparationConfigurationV1;
        if (remaining && JSON.stringify(config) !== JSON.stringify(remaining.configuration)) return refuse('invalid-input');
        const kept = deps.readKeptGraph();
        if (!kept?.isCurrent()) return refuse('needs-source');
        const values = await projectSeriesTemplateValuesV1(kept.draft);
        if (!values || !kept.isCurrent()) return refuse('unsupported');
        const scope = parseSeriesPreparationScopeV1({ version: 'series-preparation-scope-v1', seriesId: deps.id(), assignmentId: kept.draft.assignmentId,
          scopeRevision: 1, projectId: config.projectId, exampleRefId: config.exampleRefId, targetRefIds: config.targetRefIds });
        if (!scope || !seriesGroupsMatchScopeV1(scope, config.groups, config.excludedRefIds) || config.contextSelection.projectId !== scope.projectId) return refuse('invalid-input');
        const colors = new Map<string, SeriesTargetColorIntentV1>();
        if (config.colorIntents !== undefined && (!Array.isArray(config.colorIntents) || config.colorIntents.length > 23)) return refuse('invalid-input');
        for (const entry of config.colorIntents ?? []) {
          const intent = parseSeriesTargetColorIntentV1(entry.intent);
          if (!intent || colors.has(entry.documentRefId) || !scope.targetRefIds.includes(entry.documentRefId)
            || intent.kind === 'neutral-patch' && intent.sourceHead.documentRefId !== entry.documentRefId) return refuse('invalid-input');
          colors.set(entry.documentRefId, intent);
        }
        const project = await deps.readProject(scope.projectId); const incarnation = await deps.readIncarnation(scope.projectId);
        const context = await deps.readContext(config.contextSelection);
        if (!project || !incarnation || deps.isAccountBoundBackup(scope.projectId) || context.status !== 'current') return refuse('stale-context');
        const exampleHead = headFor(project, scope.exampleRefId);
        if (!exampleHead) return refuse('needs-source');
        const inspection = await timed(60000, signal => deps.native.preparation.inspectSource({ projectId: scope.projectId, projectIncarnation: incarnation, head: exampleHead }, signal));
        if (inspection.code !== 'inspected' || inspection.sourceDigest !== kept.currentSource.sourceDigest || !kept.isCurrent() || stopped || disposed) return refuse('stale-source');
        const budget = createSeriesWorkBudgetV1(scope, { allowanceId: deps.id(), previousAllowanceId: remaining?.previousAllowanceId ?? null, providerAllowanceId: remaining?.providerAllowanceId ?? null });
        const preparation = budget && createSeriesPreparationV1(scope, budget);
        if (!preparation || !await persist(scope.seriesId, preparation, incarnation)) return refuse('capacity');
        emit({ preparation });
        const correlation = { seriesId: scope.seriesId, scopeRevision: scope.scopeRevision };
        const heads = new Map(scope.targetRefIds.map(id => [id, headFor(project, id)]));
        for (const id of config.excludedRefIds) {
          if (!await updatePreparation({ ...correlation, type: 'classify-target', documentRefId: id, outcome: { phase: 'excluded' } }, incarnation)) return refuse('recovery-required');
        }
        // Anchor first within each reviewed group; persisted target order always remains the scope order.
        for (const group of config.groups) {
          let anchor: ProjectSeriesMeasurementsV1 | null = null;
          for (const id of [group.anchorRefId, ...group.targetRefIds.filter(id => id !== group.anchorRefId)]) {
            if (disposed || stopped) break;
            if (config.excludedRefIds.includes(id)) continue;
            const head = heads.get(id);
            if (!head || head.versionCount >= 5 || deps.isOpen(scope.projectId, id) || id !== group.anchorRefId && !anchor) {
              const reason = !head ? 'needs-source' : head.versionCount >= 5 ? 'capacity' : deps.isOpen(scope.projectId, id) ? 'busy' : 'needs-clarification';
              if (!await updatePreparation({ ...correlation, type: 'classify-target', documentRefId: id,
                outcome: { phase: !head ? 'unavailable' : 'needs-decision', reason } }, incarnation)) return refuse('recovery-required');
              continue;
            }
            const attemptId = deps.id();
            if (!await updatePreparation({ ...correlation, type: 'begin-target', documentRefId: id, kind: 'initial', attemptId }, incarnation)) { stopped = true; break; }
            const start = deps.now();
            const result = await timed(remainingSeriesWorkMillisecondsV1(state.preparation!.budget, id), signal => deps.native.preparation.prepare({
              mode: 'initial', projectId: scope.projectId, projectIncarnation: incarnation, head, assignmentId: scope.assignmentId,
              draftId: deps.id(), intentRevision: kept.draft.intentRevision, values, colorIntent: colors.get(id) ?? { kind: 'match-kept' }, anchor: id === group.anchorRefId ? null : anchor,
            }, signal));
            const outcome = result.code === 'prepared' ? { phase: result.unchanged ? 'unchanged' as const : 'ready' as const, evidence: result.evidence }
              : { phase: 'failed' as const, reason: result.reason };
            if (!await updatePreparation({ ...correlation, type: 'settle-target', documentRefId: id, attemptId, elapsedMilliseconds: elapsed(start), outcome }, incarnation)) {
              if (result.code === 'prepared') deps.native.evidence.release(result.token);
              return refuse('recovery-required');
            }
            if (result.code === 'refused') failedWithoutPublication.add(id);
            if (result.code === 'prepared') { prepared.set(id, result); if (id === group.anchorRefId) anchor = result.measurements; }
          }
        }
        if (stopped || disposed) await updatePreparation({ ...correlation, type: 'stop' }, incarnation);
        const targets: SeriesDraftTargetV1[] = state.preparation!.targets.map(target => {
          const groupId = config!.groups.find(group => group.targetRefIds.includes(target.documentRefId))!.groupId;
          const sourceHead = heads.get(target.documentRefId) ?? null; const colorIntent = colors.get(target.documentRefId) ?? { kind: 'match-kept' as const };
          if ((target.phase === 'ready' || target.phase === 'unchanged') && sourceHead) return { documentRefId: target.documentRefId, groupId, disposition: target.phase, sourceHead, evidence: target.evidence, colorIntent };
          return { documentRefId: target.documentRefId, groupId, disposition: target.phase === 'preparing' ? 'failed' : target.phase === 'ready' || target.phase === 'unchanged' ? 'unavailable' : target.phase, sourceHead, evidence: null, colorIntent };
        });
        const templateDigest = await sha256Text(canonicalStableJson({ draft: kept.draft, publicationId: kept.publicationId, commandId: kept.commandId }, { maxDepth: 16, maxNodes: 4096, maxStringCodeUnits: 32768, maxUtf8Bytes: 131072 }));
        const candidate: SeriesDraftManifestV1 = { version: 'series-draft-manifest-v1', manifestId: deps.id(), scope, projectIncarnation: incarnation,
          projectUpdatedAt: project.updatedAt, exampleSourceHead: exampleHead, context: context.manifest, templateDigest, groups: config.groups, targets, manifestDigest: '0'.repeat(64) };
        const digest = await digestSeriesDraftManifestV1(candidate); const manifest = digest && await verifySeriesDraftManifestV1({ ...candidate, manifestDigest: digest });
        if (!manifest || disposed || !await current(manifest) || !await persist(manifest.manifestId, manifest, incarnation)) return refuse('stale-source');
        const previewUrls: Record<string, string> = {};
        for (const [id, result] of prepared) {
          const token = await artifacts.retain(manifest, id, result.draft, result.token);
          if (!token) return refuse('proof-unavailable');
          handles.set(id, token); previewUrls[id] = artifacts.read(token)!.previewUrl;
        }
        emit({ manifest, previewUrls: Object.freeze(previewUrls) }); return true;
      } catch { return refuse('recovery-required'); }
      finally {
        if (!state.manifest) for (const result of prepared.values()) deps.native.evidence.release(result.token);
        emit({ busy: false });
      }
    },
    async prepareKeep(selectedRefIds) {
      if (disposed || state.busy || state.journal || !state.manifest) return refuse('busy');
      stopped = false; reviewToken = null; emit({ review: null, busy: true, refusal: null, stopRequested: false });
      try {
        const selected = [...selectedRefIds]; const selectedHandles = selected.map(id => handles.get(id));
        if (selectedHandles.some(handle => !handle)) return refuse('invalid-input');
        if (stopped || disposed) return false;
        const result = await reviewOwner.prepare(state.manifest, deps.id(), selected, selectedHandles as object[]);
        if (stopped || disposed) return false;
        if (!result) return refuse('stale-source');
        reviewToken = result.token; emit({ review: result.review }); return true;
      } catch { return refuse('recovery-required'); }
      finally { emit({ busy: false }); }
    },
    async keep() {
      if (disposed || state.busy || state.journal || !reviewToken || !state.preparation || !config) return refuse('busy');
      closeSourceInspection();
      if (stopped || disposed || !reviewToken) return false;
      const token = reviewToken; reviewToken = null; emit({ busy: true, refusal: null, review: null, stopRequested: false });
      try {
        const claimed = await reviewOwner.claim(token);
        if (stopped || disposed) return false;
        if (!claimed) return refuse('stale-source');
        const { manifest, review } = claimed; const now = deps.now();
        const journal = await verifySeriesPublicationJournalV1({ version: 'series-publication-journal-v1', jobId: deps.id(), manifest, review,
          createdAt: now, updatedAt: now, status: 'running', targets: review.selectedRefIds.map(documentRefId => ({ documentRefId,
            // The preallocated head must be an identity the Library snapshot store will actually
            // accept at create-only staging (`saveProjectDocumentSnapshotAtIdV1`), so it uses the
            // same `library-doc-<uuid>` shape the store mints for itself. A prefix the identity
            // rule rejects makes every final Keep refuse with no version committed.
            publicationId: deps.id(), versionId: deps.id(), nextHeadTileDocumentId: `library-doc-${deps.id()}`, status: 'not-dispatched' })) });
        if (!journal || !await persist(journal.jobId, journal, manifest.projectIncarnation)) return refuse('capacity');
        emit({ journal }); let accountingFailed = false; let projectUpdatedAt = manifest.projectUpdatedAt;
        for (let index = 0; index < journal.targets.length; index++) {
          // R113 — the development-only bridge hold, read BEFORE the stop flag
          // so a Stop that lands while the runner is suspended is the first
          // thing it sees on release. Dead code in every production build.
          if (import.meta.env.DEV) await awaitSeriesRunnerHold();
          if (stopped || disposed) break;
          const intent = journal.targets[index]!; const artifact = claimed.artifacts[index]!;
          const target = manifest.targets.find(value => value.documentRefId === intent.documentRefId)!;
          if (!target.sourceHead) return refuse('stale-source');
          const reserved = reserveSeriesWorkV1(state.preparation.budget, intent.documentRefId, 'exact-rebuild');
          if (!reserved) { stopped = true; break; }
          const nextPreparation = { ...state.preparation, budget: reserved };
          if (!await persist(manifest.scope.seriesId, nextPreparation, manifest.projectIncarnation)) return refuse('recovery-required');
          emit({ preparation: nextPreparation });
          const started = deps.now();
          const rebuilt = await timed(remainingSeriesWorkMillisecondsV1(reserved, intent.documentRefId), signal => deps.native.publication.rebuild({
            mode: 'exact-rebuild', projectId: manifest.scope.projectId, projectIncarnation: manifest.projectIncarnation,
            head: target.sourceHead!, draft: artifact.draft, evidence: artifact.evidence,
          }, signal));
          const charged = chargeSeriesWorkV1(reserved, intent.documentRefId, elapsed(started));
          if (!charged || !await persist(manifest.scope.seriesId, { ...state.preparation, budget: charged }, manifest.projectIncarnation)) {
            if (rebuilt.code === 'prepared') deps.native.evidence.release(rebuilt.token);
            return refuse('recovery-required');
          }
          emit({ preparation: { ...state.preparation, budget: charged } });
          if (rebuilt.code !== 'prepared') {
            if (!await journalTarget(index, { ...intent, status: 'refused', reason: rebuilt.reason, publicationDisposition: 'not-committed' }, 'running')) return refuse('recovery-required');
            continue;
          }
          const tailStarted = deps.now();
          try {
            if (stopped || disposed) break;
            const context = await deps.readContext(config.contextSelection);
            if (context.status !== 'current' || context.manifest.manifestDigest !== manifest.context?.manifestDigest) {
              if (!await journalTarget(index, { ...intent, status: 'refused', reason: 'stale-context', publicationDisposition: 'not-committed' }, 'running')) return refuse('recovery-required');
              continue;
            }
            let saved: AuthoritativeSavedProjectDocumentSnapshot | null;
            let metadata: Pick<Parameters<typeof deps.publish>[2], 'width' | 'height' | 'layerCount' | 'revision' | 'title'> = {};
            try {
              saved = await timed(remainingSeriesWorkMillisecondsV1(charged, intent.documentRefId), signal => deps.native.publication.withSnapshot(rebuilt.token, signal,
                snapshot => {
                  metadata = { width: snapshot.document.width, height: snapshot.document.height, layerCount: snapshot.document.layers.length, revision: snapshot.document.revision, title: snapshot.document.name };
                  return deps.saveSnapshot(snapshot, intent.nextHeadTileDocumentId);
                }));
            } catch {
              if (!await journalTarget(index, { ...intent, status: 'refused', reason: 'publication-refused', publicationDisposition: 'not-committed' }, 'running')) return refuse('recovery-required');
              continue;
            }
            if (!saved || saved.tileDocumentId !== intent.nextHeadTileDocumentId || saved.fidelity !== 'editable' || stopped || disposed) {
              if (saved) await deps.discardSnapshot(saved);
              stopped = true; break;
            }
            if (!await journalTarget(index, { ...intent, status: 'dispatching', expectedProjectUpdatedAt: projectUpdatedAt, startedAt: deps.now() }, 'running')) {
              await deps.discardSnapshot(saved); return refuse('recovery-required');
            }
            let result: Awaited<ReturnType<typeof deps.publish>>; const savedAt = deps.now();
            try {
              result = await deps.publish(manifest.scope.projectId, intent.documentRefId, { ...saved, ...metadata }, intent.versionId, savedAt, {
                expectedHeadTileDocumentId: target.sourceHead.headTileDocumentId, expectedHeadRevisionAtAdd: target.sourceHead.headRevisionAtAdd,
                expectedVersionCount: target.sourceHead.versionCount, expectedProjectUpdatedAt: projectUpdatedAt, expectedProjectIncarnation: manifest.projectIncarnation,
                expectedExampleHead: { documentRefId: manifest.exampleSourceHead.documentRefId, headTileDocumentId: manifest.exampleSourceHead.headTileDocumentId,
                  revisionAtAdd: manifest.exampleSourceHead.headRevisionAtAdd, versionCount: manifest.exampleSourceHead.versionCount },
                contextTicket: context.ticket, expectedContextManifestDigest: manifest.context!.manifestDigest, assertMaySave: () => !disposed && !stopped && !deps.isOpen(manifest.scope.projectId, intent.documentRefId),
              });
            } catch {
              await journalTarget(index, { ...intent, status: 'uncertain', reason: 'recovery-required' }, 'uncertain');
              return refuse('recovery-required');
            }
            if (result.status === 'changed') {
              const committedRef = result.project.documents.find(ref => ref.id === intent.documentRefId);
              if (result.project.id !== manifest.scope.projectId || committedRef?.source.kind !== 'snapshot'
                || committedRef.source.tileDocumentId !== intent.nextHeadTileDocumentId
                || !committedRef.versions?.some(version => version.id === intent.versionId && version.tileDocumentId === target.sourceHead!.headTileDocumentId)
                || committedRef.versions.length !== target.sourceHead.versionCount + 1 || result.project.updatedAt <= projectUpdatedAt) {
                await journalTarget(index, { ...intent, status: 'uncertain', reason: 'recovery-required' }, 'uncertain');
                return refuse('recovery-required');
              }
              projectUpdatedAt = result.project.updatedAt;
              if (!await journalTarget(index, { ...intent, status: 'committed', projectUpdatedAtAfter: projectUpdatedAt, savedAt }, 'running')) return refuse('recovery-required');
            } else {
              const recorded = await journalTarget(index, { ...intent, status: 'refused', reason: 'publication-refused', publicationDisposition: 'not-committed' }, 'running');
              await deps.discardSnapshot(saved);
              if (!recorded) return refuse('recovery-required');
            }
          } finally {
            deps.native.evidence.release(rebuilt.token);
            try {
              const accounted = chargeSeriesWorkV1(state.preparation.budget, intent.documentRefId, elapsed(tailStarted));
              if (!accounted || !await persist(manifest.scope.seriesId, { ...state.preparation, budget: accounted }, manifest.projectIncarnation)) { accountingFailed = true; stopped = true; }
              else emit({ preparation: { ...state.preparation, budget: accounted } });
            } catch { accountingFailed = true; stopped = true; }
          }
        }
        if (accountingFailed) return refuse('recovery-required');
        const completedJournal = ((): SeriesPublicationJournalV1 | null => state.journal)();
        if (!completedJournal) return false;
        const terminal = completedJournal.targets.every(target => target.status === 'committed' || target.status === 'refused') ? 'settled' : 'stopped';
        const finished = await verifySeriesPublicationJournalV1({ ...completedJournal, status: terminal, updatedAt: Math.max(completedJournal.updatedAt, deps.now()) });
        if (!finished || !await persist(finished.jobId, finished, finished.manifest.projectIncarnation)) return refuse('recovery-required');
        emit({ journal: finished }); return true;
      } catch { return refuse('recovery-required'); }
      finally { emit({ busy: false }); }
    },
    async preparePutBack(documentRefId) {
      if (disposed || state.busy || !state.journal) return refuse('busy');
      stopped = false; putBackToken = null; emit({ busy: true, putBackReview: null, refusal: null, stopRequested: false });
      try {
        if (stopped || disposed) return false;
        const prepared = await putBackOwner.prepare(state.journal.jobId, documentRefId);
        if (stopped || disposed) return false;
        if (!prepared) return refuse('stale-source');
        putBackToken = prepared.token; emit({ putBackReview: prepared.review }); return true;
      } catch { return refuse('recovery-required'); }
      finally { emit({ busy: false }); }
    },
    async putBack() {
      if (disposed || state.busy || !putBackToken) return refuse('busy');
      const token = putBackToken; putBackToken = null; emit({ busy: true, putBackReview: null, refusal: null });
      try {
        const outcome = await putBackOwner.execute(token);
        if (!outcome) return refuse('stale-source');
        emit({ putBackJournals: Object.freeze([...state.putBackJournals, outcome.journal]) });
        return outcome.durable && outcome.journal.status === 'restored' || refuse(outcome.journal.status === 'refused' ? 'publication-refused' : 'recovery-required');
      } catch { return refuse('recovery-required'); }
      finally { emit({ busy: false }); }
    },
    createRemaining(configuration) {
      if (disposed || state.busy || children.size !== 0 || !state.preparation || !config || !state.remainingRefIds.length) return null;
      let owned: SeriesPreparationConfigurationV1;
      try { owned = JSON.parse(canonicalStableJson(configuration, { maxDepth: 8, maxNodes: 1024, maxStringCodeUnits: 16384, maxUtf8Bytes: 32768 })) as SeriesPreparationConfigurationV1; }
      catch { return null; }
      if (owned.projectId !== config.projectId || owned.exampleRefId !== config.exampleRefId
        || JSON.stringify(owned.contextSelection) !== JSON.stringify(config.contextSelection)
        || !Array.isArray(owned.targetRefIds) || !owned.targetRefIds.length
        || owned.targetRefIds.some(id => !state.remainingRefIds.includes(id))
        || !seriesGroupsMatchScopeV1({ ...state.preparation.scope, targetRefIds: owned.targetRefIds }, owned.groups, owned.excludedRefIds)) return null;
      const child = createRuntime({ ...input, native: deps.createNative() }, { configuration: owned,
        previousAllowanceId: state.preparation.budget.allowanceId, providerAllowanceId: state.preparation.budget.providerAllowanceId });
      children.add(child); return child;
    },
    stop() { stopped = true; abort?.abort(); putBackToken = null; putBackOwner.cancel(); reviewToken = null; reviewOwner.cancel(); emit({ review: null, putBackReview: null, stopRequested: true }); },
    dispose() {
      if (disposed) return; disposed = true; stopped = true; abort?.abort(); reviewToken = null;
      for (const child of children) child.dispose(); children.clear();
      closeSourceInspection(); putBackOwner.dispose(); reviewOwner.dispose(); artifacts.dispose(); deps.native.dispose(); listeners.clear();
    },
  };
}
