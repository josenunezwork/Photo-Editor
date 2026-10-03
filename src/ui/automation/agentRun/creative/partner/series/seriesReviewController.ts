import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { projectSavedSeriesReviews, type SavedSeriesReviewView } from '@/ui/automation/agentRun/creative/partner/activity/activityProjection';
import type { createCreativePartnerSeriesRuntimeV1, CreativePartnerSeriesSnapshotV1, SeriesPreparationConfigurationV1 } from '@/automationRuntime/creativePartnerSeriesRuntime';
import type { SeriesPreparationGroupV1, SeriesTargetColorIntentV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { loadProjectStrict } from '@/lib/library/libraryDb';
import { loadProjectContextV1, type ProjectContextSelectionV1, type ProjectContextSnapshotV1 } from '@/lib/library/creativeContinuityDb';
import type { LibraryProject } from '@/lib/library/types';
import { ASK_REFUSAL_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { SERIES_COPY as COPY } from './seriesCopy';
import { projectSeriesComparisonIds, projectSeriesTargets, type SeriesComparisonSequence, type SeriesFilter, type SeriesTargetPresentation, type SeriesTargetView } from './seriesView';

type Runtime = ReturnType<typeof createCreativePartnerSeriesRuntimeV1>;
export type SeriesLiveReviewAdmission = 'opened' | 'busy' | 'unavailable';
export interface SeriesReviewControllerView {
  readonly phase: 'loading' | 'setup' | 'review' | 'activity' | 'saved-review' | 'unavailable';
  readonly projectName: string;
  readonly exampleName: string;
  readonly targets: readonly SeriesTargetView[];
  readonly presentations: readonly SeriesTargetPresentation[];
  readonly groups: readonly SeriesPreparationGroupV1[];
  readonly confirmedGroupIds: readonly string[];
  readonly selectedIds: readonly string[];
  readonly consideredIds: readonly string[];
  readonly filter: SeriesFilter;
  readonly snapshot: CreativePartnerSeriesSnapshotV1;
  readonly inspectedId: string | null;
  readonly comparison: SeriesComparisonSequence | null;
  readonly comparisonInspecting: boolean;
  readonly message: string | null;
  readonly contextIncluded: boolean;
  readonly canPrepare: boolean;
  readonly reviewingRemaining: boolean;
  readonly otherSeries: readonly CreativePartnerSeriesSnapshotV1[];
  readonly canReviewSelection: boolean;
  readonly canKeep: boolean;
  readonly neutralPatch: Extract<SeriesTargetColorIntentV1, { kind: 'neutral-patch' }> | null;
  readonly neutralConfirmed: boolean;
  readonly reliableSamples: number | null;
  readonly fullSourcePreviewUrl: string | null;
  readonly canPutBack: boolean;
  readonly putBackTargetId: string | null;
  readonly savedReviews: readonly SavedSeriesReviewView[];
  readonly savedReview: SavedSeriesReviewView | null;
  readonly savedStatus: 'idle' | 'loading' | 'ready' | 'unavailable';
  readonly unknownSavedRecords: number;
}
export interface SeriesReviewControllerDeps {
  readonly runtime: Runtime;
  readonly projectId: string;
  readonly exampleRefId: string;
  /** Explicit project context chosen by the existing Context surface, if supplied. */
  readonly contextSelection?: ProjectContextSelectionV1;
  readonly readProject?: (id: string) => Promise<LibraryProject | null>;
  readonly readSaved?: typeof automationJobsDatabase.listSeriesDraftRecordsV1;
  readonly readContext?: (id: string) => Promise<ProjectContextSnapshotV1>;
  /** Live, account-bound Cloud-backup authority supplied by the owning UI. */
  readonly isAccountBoundBackup: (projectId: string) => boolean;
}

/** UI subscription/choices only. The application retains the CP14 runtime across navigation. */
export function createSeriesReviewController(deps: SeriesReviewControllerDeps) {
  let disposed = false; let generation = 0; let loading = true; let unavailable = false;
  let project: LibraryProject | null = null; let context: ProjectContextSelectionV1 | null = null;
  const originalRuntime = deps.runtime;
  let runtime = originalRuntime;
  let snapshot = runtime.getSnapshot();
  let pendingRemaining: Runtime | null = null;
  let phase: SeriesReviewControllerView['phase'] = 'loading';
  let included: string[] = []; let excluded: string[] = [];
  let groups: SeriesPreparationGroupV1[] = []; let confirmed: string[] = [];
  let selected: string[] = []; let filter: SeriesFilter = 'all'; let inspectedId: string | null = null;
  let comparison: SeriesComparisonSequence | null = null;
  let comparisonInspecting = false;
  let message: string | null = null;
  let neutralPatch: Extract<SeriesTargetColorIntentV1, { kind: 'neutral-patch' }> | null = null; let neutralConfirmed = false;
  let colorIntents = new Map<string, SeriesTargetColorIntentV1>();
  let putBackTargetId: string | null = null; let putBackReviewDigest: string | null = null;
  let savedReviews: readonly SavedSeriesReviewView[] = []; let savedReviewId: string | null = null;
  let savedStatus: SeriesReviewControllerView['savedStatus'] = 'idle'; let unknownSavedRecords = 0; let savedGeneration = 0;
  type Choices = { included: string[]; excluded: string[]; groups: SeriesPreparationGroupV1[]; confirmed: string[]; selected: string[]; colorIntents: ReadonlyMap<string, SeriesTargetColorIntentV1> };
  const savedChoices = new Map<Runtime, Choices>();
  const captureChoices = (): Choices => ({ included: [...included], excluded: [...excluded], groups: [...groups], confirmed: [...confirmed], selected: [...selected], colorIntents: new Map(colorIntents) });
  const restoreChoices = (choices: Choices) => { included = [...choices.included]; excluded = [...choices.excluded]; groups = [...choices.groups]; confirmed = [...choices.confirmed]; selected = [...choices.selected]; colorIntents = new Map(choices.colorIntents); };
  const listeners = new Set<() => void>();
  const matchingReview = () => !!snapshot.review && !!snapshot.manifest && selected.length > 0
    && snapshot.review.manifestId === snapshot.manifest.manifestId && snapshot.review.manifestDigest === snapshot.manifest.manifestDigest
    && selected.length === snapshot.review.selectedRefIds.length && selected.every((id, index) => id === snapshot.review!.selectedRefIds[index]);
  const inspectedMatches = (patch: Extract<SeriesTargetColorIntentV1, { kind: 'neutral-patch' }>) => {
    const inspection = snapshot.sourceInspection;
    return !!inspection && inspection.sourceDigest === patch.sourceDigest && inspection.head.documentRefId === patch.sourceHead.documentRefId
      && inspection.head.headTileDocumentId === patch.sourceHead.headTileDocumentId && inspection.head.headRevisionAtAdd === patch.sourceHead.headRevisionAtAdd
      && inspection.head.versionCount === patch.sourceHead.versionCount;
  };
  const configuration = (): SeriesPreparationConfigurationV1 | null => context ? { projectId: deps.projectId, exampleRefId: deps.exampleRefId,
    targetRefIds: [...included], excludedRefIds: [...excluded], groups: groups.map(group => ({ ...group, targetRefIds: [...group.targetRefIds] })), contextSelection: context,
    colorIntents: included.flatMap(documentRefId => { const intent = colorIntents.get(documentRefId); return intent ? [{ documentRefId, intent }] : []; }) } : null;
  const emptyInitialSetup = () => {
    const live = runtime.getSnapshot();
    return !disposed && runtime === originalRuntime && project === null && context === null
      && pendingRemaining === null && savedChoices.size === 0 && included.length === 0 && excluded.length === 0
      && groups.length === 0 && confirmed.length === 0 && selected.length === 0 && colorIntents.size === 0
      && inspectedId === null && neutralPatch === null && !neutralConfirmed
      && putBackTargetId === null && putBackReviewDigest === null && savedReviewId === null
      && savedReviews.length === 0 && savedStatus === 'idle'
      && !live.busy && !live.stopRequested && live.refusal === null && live.preparation === null
      && live.manifest === null && live.journal === null && live.review === null && live.sourceInspection === null
      && live.putBackReview === null && live.putBackJournals.length === 0
      && Object.keys(live.previewUrls).length === 0 && live.remainingRefIds.length === 0;
  };
  const canRecoverInitialSetup = (expectedRuntime: Runtime = originalRuntime) => expectedRuntime === originalRuntime
    && !loading && unavailable && phase === 'unavailable' && emptyInitialSetup();
  const editable = () => !disposed && !loading && !unavailable && !snapshot.busy && phase === 'setup';
  const build = (): SeriesReviewControllerView => {
    const showingPrepared = phase !== 'setup' && !!snapshot.preparation;
    const displayedGroups = showingPrepared && snapshot.manifest ? snapshot.manifest.groups : groups;
    const presentations: SeriesTargetPresentation[] = (project?.documents ?? []).filter(ref => ref.id !== deps.exampleRefId).map(ref => {
      const group = displayedGroups.find(item => item.targetRefIds.includes(ref.id));
      const outside = !included.includes(ref.id);
      return { documentRefId: ref.id, name: ref.title, sourceLabel: COPY.savedSource, thumbnailUrl: ref.thumbnail,
        groupId: group?.groupId ?? null, exampleName: project?.documents.find(item => item.id === group?.anchorRefId)?.title ?? null,
        changeSummary: colorIntents.get(ref.id)?.kind === 'neutral-patch' ? COPY.neutralReady : null, preserveColorMood: colorIntents.get(ref.id)?.kind === 'preserve-mood',
        ...(ref.source.kind !== 'snapshot' ? { outsideScope: { status: 'unavailable' as const, reason: COPY.localSnapshotRequired } }
          : outside ? { outsideScope: { status: 'excluded' as const, reason: COPY.outsideReviewedSet } } : {}) };
    });
    const targets: readonly SeriesTargetView[] = showingPrepared && snapshot.preparation
      ? projectSeriesTargets(snapshot.preparation, presentations, selected, snapshot.journal ? { journal: snapshot.journal, live: true, putBackJournals: snapshot.putBackJournals } : undefined)
      : presentations.map(item => ({ ...item, status: item.outsideScope?.status ?? (excluded.includes(item.documentRefId) ? 'excluded' : 'not-started'),
        reason: item.outsideScope?.reason ?? null, selected: false, canSelect: false, canInspect: false }));
    const inspectedTarget = snapshot.manifest?.targets.find(target => target.documentRefId === inspectedId);
    const source = snapshot.sourceInspection;
    const fullSourcePreviewUrl = source && inspectedTarget?.sourceHead && inspectedTarget.evidence
      && source.documentRefId === inspectedId && source.sourceDigest === inspectedTarget.evidence.sourceDigest
      && source.head.headTileDocumentId === inspectedTarget.sourceHead.headTileDocumentId
      && source.head.headRevisionAtAdd === inspectedTarget.sourceHead.headRevisionAtAdd && source.head.versionCount === inspectedTarget.sourceHead.versionCount
      ? source.previewUrl : null;
    const measured = neutralPatch && inspectedMatches(neutralPatch) ? runtime.assessNeutral(neutralPatch.rect) : null;
    return Object.freeze({ neutralPatch: neutralPatch && inspectedMatches(neutralPatch) ? neutralPatch : null,
      neutralConfirmed, reliableSamples: measured?.reliableSamples ?? null, fullSourcePreviewUrl, phase, projectName: project?.name ?? '', exampleName: project?.documents.find(ref => ref.id === deps.exampleRefId)?.title ?? '',
      putBackTargetId, canPutBack: !snapshot.busy && !!putBackTargetId && snapshot.putBackReview?.documentRefId === putBackTargetId
        && snapshot.putBackReview.reviewDigest === putBackReviewDigest && snapshot.putBackReview.status === 'not-dispatched',
      savedReviews, savedReview: savedReviews.find(item => item.seriesId === savedReviewId) ?? null, savedStatus, unknownSavedRecords,
      targets, presentations, groups: displayedGroups, confirmedGroupIds: [...confirmed], selectedIds: [...selected], consideredIds: [...included], filter, snapshot, inspectedId, comparison, comparisonInspecting,
      message: message ?? (snapshot.refusal ? ASK_REFUSAL_COPY[snapshot.refusal] : null), contextIncluded: !!context && (context.records.length > 0 || context.briefRevision !== null),
      reviewingRemaining: pendingRemaining !== null, otherSeries: [...savedChoices.keys()].filter(value => value !== runtime).map(value => value.getSnapshot()),
      canPrepare: editable() && !neutralPatch && (!pendingRemaining || included.every(id => snapshot.remainingRefIds.includes(id))) && included.length > 0 && included.length <= 23 && included.some(id => !excluded.includes(id))
        && groups.length > 0 && groups.every(group => confirmed.includes(group.groupId) && group.targetRefIds.includes(group.anchorRefId) && !excluded.includes(group.anchorRefId)) && !!context,
      canReviewSelection: !snapshot.busy && !snapshot.journal && !!snapshot.manifest && selected.length > 0 && selected.every(id => targets.some(target => target.documentRefId === id && target.canSelect)),
      canKeep: !snapshot.busy && !snapshot.journal && matchingReview() && selected.every(id => targets.some(target => target.documentRefId === id && target.canSelect)),
    });
  };
  let view = build();
  const emit = () => { if (disposed) return; view = build(); for (const listener of listeners) listener(); };
  const retireComparison = () => { comparison = null; inspectedId = null; };
  const comparisonMatches = (identity: object, id: string) => !disposed && phase === 'review' && !!comparison
    && comparison === identity && comparison.targetRefIds[comparison.index] === id && inspectedId === id
    && comparison.filter === filter && comparison.seriesId === snapshot.preparation?.scope.seriesId
    && !!snapshot.manifest && comparison.manifestId === snapshot.manifest.manifestId && comparison.manifestDigest === snapshot.manifest.manifestDigest;
  const inspectTarget = async (id: string) => {
    const config = configuration();
    if (disposed || snapshot.busy || comparisonInspecting || !config || !view.targets.some(target => target.documentRefId === id && target.canInspect)) return;
    const ownedComparison = comparison; const ownedRuntime = runtime;
    comparisonInspecting = true; inspectedId = id;
    try {
      emit();
      if (!ownedComparison || !comparisonMatches(ownedComparison, id) || runtime !== ownedRuntime || snapshot.busy) return;
      const accepted = await ownedRuntime.inspectSource(config, id);
      if (!accepted && comparisonMatches(ownedComparison, id) && !snapshot.sourceInspection && snapshot.refusal === null) retireComparison();
    }
    finally { comparisonInspecting = false; emit(); }
  };
  const select = (id: string, value: boolean) => {
    if (disposed || snapshot.busy || comparisonInspecting || !view.targets.some(target => target.documentRefId === id && target.canSelect)) return;
    selected = value ? [...new Set([...selected, id])] : selected.filter(ref => ref !== id); emit();
  };
  const invalidateChoices = () => { confirmed = []; selected = []; inspectedId = null; message = null; };
  const normalizedGroups = (next: readonly SeriesPreparationGroupV1[]): SeriesPreparationGroupV1[] => next
    .map(group => ({ ...group, targetRefIds: included.filter(id => group.targetRefIds.includes(id)) }))
    .filter(group => group.targetRefIds.length > 0)
    .sort((left, right) => included.indexOf(left.targetRefIds[0]!) - included.indexOf(right.targetRefIds[0]!));
  const onRuntimeChange = () => {
    const previous = snapshot;
    snapshot = runtime.getSnapshot();
    // Native disposal exposes source retirement, not a disposal flag. Inspection owns
    // its temporary empty slot; later empty-slot updates conservatively end navigation.
    if (snapshot.manifest !== previous.manifest || snapshot.preparation?.scope.seriesId !== previous.preparation?.scope.seriesId
      || snapshot.stopRequested && !previous.stopRequested
      || !comparisonInspecting && !snapshot.sourceInspection) retireComparison();
    if (neutralPatch && !inspectedMatches(neutralPatch)) { neutralPatch = null; neutralConfirmed = false; }
    if (snapshot.manifest?.manifestDigest !== previous.manifest?.manifestDigest || snapshot.preparation?.scope.seriesId !== previous.preparation?.scope.seriesId) {
      selected = []; inspectedId = null;
    }
    emit();
  };
  let unsubscribe = runtime.subscribe(onRuntimeChange);
  const switchRuntime = (next: Runtime) => {
    if (next === runtime) return;
    retireComparison();
    if (!pendingRemaining) savedChoices.set(runtime, captureChoices());
    putBackTargetId = null; putBackReviewDigest = null;
    unsubscribe(); runtime = next; snapshot = runtime.getSnapshot();
    const choices = savedChoices.get(next); if (choices) restoreChoices(choices);
    pendingRemaining = null; inspectedId = null; phase = 'review';
    unsubscribe = runtime.subscribe(onRuntimeChange);
  };
  const load = async (recovering = false) => {
    if (disposed || recovering && !canRecoverInitialSetup()) return;
    const ownedGeneration = ++generation;
    retireComparison();
    loading = true; phase = 'loading'; message = null; emit();
    try {
      const [loaded, savedContext] = await Promise.all([(deps.readProject ?? loadProjectStrict)(deps.projectId), (deps.readContext ?? loadProjectContextV1)(deps.projectId)]);
      if (disposed || ownedGeneration !== generation || recovering && !emptyInitialSetup()) return;
      const example = loaded?.documents.find(ref => ref.id === deps.exampleRefId);
      if (!loaded || deps.isAccountBoundBackup(deps.projectId) || example?.source.kind !== 'snapshot' || savedContext.code !== 'ready' || savedContext.paused) {
        if (recovering && !emptyInitialSetup()) return;
        unavailable = true; message = COPY.localSnapshotRequired; phase = 'unavailable'; return;
      }
      if (recovering && !emptyInitialSetup()) return;
      project = loaded;
      context = deps.contextSelection ?? { projectId: loaded.id, expectedProjectRevision: savedContext.projectRevision, records: [], briefRevision: null };
      const candidates = loaded.documents.filter(ref => ref.id !== deps.exampleRefId);
      included = candidates.slice(0, 23).map(ref => ref.id); excluded = [];
      const anchor = candidates.find(ref => included.includes(ref.id) && ref.source.kind === 'snapshot');
      groups = included.length && anchor ? [{ groupId: 'lighting-group-1', anchorRefId: anchor.id, targetRefIds: [...included] }] : [];
      confirmed = []; unavailable = false; phase = snapshot.preparation ? 'review' : 'setup';
    } catch { if (!disposed && ownedGeneration === generation && (!recovering || emptyInitialSetup())) { unavailable = true; phase = 'unavailable'; message = COPY.projectUnavailable; } }
    finally { if (!disposed && ownedGeneration === generation) {
      loading = false;
      if (recovering && phase === 'loading') { unavailable = true; phase = 'unavailable'; message = COPY.projectUnavailable; }
      emit();
    } }
  };
  const refreshSaved = async () => {
    if (disposed || !project) return;
    const ownedGeneration = ++savedGeneration; savedStatus = 'loading'; emit();
    try {
      const result = await (deps.readSaved ?? (id => automationJobsDatabase.listSeriesDraftRecordsV1(id)))(deps.projectId);
      if (disposed || ownedGeneration !== savedGeneration) return;
      if (result.status !== 'ready') { savedStatus = 'unavailable'; savedReviews = []; return; }
      const recovered = await projectSavedSeriesReviews(result.records,
        { title: COPY.title, project: project.name, direction: null, updatedAt: 0 }, view.presentations);
      if (disposed || ownedGeneration !== savedGeneration) return;
      savedReviews = recovered; unknownSavedRecords = result.unknownRecords; savedStatus = 'ready';
    } catch { if (!disposed && ownedGeneration === savedGeneration) { savedStatus = 'unavailable'; savedReviews = []; } }
    finally { if (!disposed && ownedGeneration === savedGeneration) emit(); }
  };
  return {
    getView: () => view,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    load: () => load(),
    canRecoverInitialSetup,
    retryProjectRead: () => load(true),
    showActivity() { if (!loading && !unavailable) { retireComparison(); phase = 'activity'; savedReviewId = null; emit(); void refreshSaved(); } },
    refreshSaved,
    showLiveReview(seriesId: string): SeriesLiveReviewAdmission {
      if (disposed || loading || unavailable) return 'unavailable';
      const current = runtime.getSnapshot();
      const destination = current.preparation?.scope.seriesId === seriesId ? runtime
        : [...savedChoices.keys()].find(value => value.getSnapshot().preparation?.scope.seriesId === seriesId);
      if (!destination) return 'unavailable';
      if (destination !== runtime && current.busy) return 'busy';
      switchRuntime(destination);
      if (pendingRemaining) {
        const choices = savedChoices.get(pendingRemaining);
        if (choices) restoreChoices(choices);
        pendingRemaining = null;
      }
      savedReviewId = null; phase = 'review'; emit();
      return !disposed && runtime === destination && phase === 'review'
        && runtime.getSnapshot().preparation?.scope.seriesId === seriesId ? 'opened' : 'unavailable';
    },
    showReview(seriesId?: string) {
      if (disposed || loading || unavailable) return;
      if (seriesId && snapshot.preparation?.scope.seriesId !== seriesId) {
        const previous = [...savedChoices.keys()].find(value => value.getSnapshot().preparation?.scope.seriesId === seriesId);
        if (!previous) {
          if (savedReviews.some(item => item.seriesId === seriesId)) { retireComparison(); savedReviewId = seriesId; phase = 'saved-review'; filter = 'all'; emit(); }
          return;
        }
        if (snapshot.busy) return;
        switchRuntime(previous);
      }
      if (pendingRemaining) { const choices = savedChoices.get(pendingRemaining); if (choices) restoreChoices(choices); pendingRemaining = null; }
      phase = snapshot.preparation ? 'review' : 'setup'; emit();
    },
    reviewRemaining() {
      if (disposed || snapshot.busy || !snapshot.remainingRefIds.length || pendingRemaining) return;
      retireComparison();
      savedChoices.set(runtime, captureChoices()); pendingRemaining = runtime;
      included = [...snapshot.remainingRefIds]; excluded = []; selected = []; confirmed = []; inspectedId = null;
      groups = normalizedGroups((snapshot.manifest?.groups ?? groups).map(group => ({ ...group, targetRefIds: group.targetRefIds.filter(id => included.includes(id)) })));
      phase = 'setup'; message = COPY.remainingChooseAnchor; emit();
    },
    editScope() { if (!snapshot.preparation && !snapshot.busy && !disposed) { phase = 'setup'; message = null; emit(); } },
    setFilter(value: SeriesFilter) { if (value !== filter) retireComparison(); filter = value; emit(); },
    retireComparison() { if (!comparison) return; retireComparison(); emit(); },
    async inspect(id: string | null) {
      if (disposed) return;
      if (id === null) { retireComparison(); runtime.closeSourceInspection(); emit(); return; }
      const manifest = snapshot.manifest;
      if (snapshot.busy || comparisonInspecting || phase !== 'review' || !manifest || !configuration()) return;
      const targetRefIds = projectSeriesComparisonIds(manifest, view.targets, filter);
      const index = targetRefIds.indexOf(id); if (index < 0) return;
      comparison = Object.freeze({ identity: {}, seriesId: manifest.scope.seriesId, manifestId: manifest.manifestId,
        manifestDigest: manifest.manifestDigest, filter, targetRefIds: Object.freeze(targetRefIds), index });
      await inspectTarget(id);
    },
    async traverseComparison(identity: object, fromId: string, direction: -1 | 1) {
      if (!comparisonMatches(identity, fromId) || snapshot.busy || comparisonInspecting || !comparison || direction !== -1 && direction !== 1) return;
      const index = comparison.index + direction;
      const id = comparison.targetRefIds[index];
      if (!id || !view.targets.some(target => target.documentRefId === id && target.canInspect)) return;
      comparison = Object.freeze({ ...comparison, index });
      await inspectTarget(id);
    },
    selectComparison(identity: object, id: string, value: boolean) {
      if (comparisonMatches(identity, id)) select(id, value);
    },
    closeComparison(identity: object, id: string) {
      if (!comparisonMatches(identity, id)) return false;
      retireComparison(); runtime.closeSourceInspection(); emit(); return true;
    },
    async chooseNeutral(id: string) {
      const config = configuration();
      if (!editable() || !config || !included.includes(id) || excluded.includes(id) || project?.documents.find(ref => ref.id === id)?.source.kind !== 'snapshot') return false;
      neutralPatch = null; neutralConfirmed = false; inspectedId = null;
      const accepted = await runtime.inspectSource(config, id);
      const inspection = snapshot.sourceInspection;
      if (disposed || !accepted || !inspection || inspection.documentRefId !== id) return false;
      const previous = colorIntents.get(id);
      neutralPatch = previous?.kind === 'neutral-patch' && inspectedMatches(previous) ? previous : { kind: 'neutral-patch', sourceHead: inspection.head, sourceDigest: inspection.sourceDigest,
        rect: { x: 0, y: 0, width: Math.min(32, inspection.width), height: Math.min(32, inspection.height) } };
      emit(); return true;
    },
    changeNeutral(rect: Readonly<{ x: number; y: number; width: number; height: number }>) {
      if (!editable() || !neutralPatch || !inspectedMatches(neutralPatch)) return;
      neutralPatch = { ...neutralPatch, rect: { ...rect } }; neutralConfirmed = false; emit();
    },
    confirmNeutral(value: boolean) { if (editable() && neutralPatch && inspectedMatches(neutralPatch)) { neutralConfirmed = value; emit(); } },
    acceptNeutral() {
      if (!editable() || !neutralPatch || !neutralConfirmed || !inspectedMatches(neutralPatch) || (runtime.assessNeutral(neutralPatch.rect)?.reliableSamples ?? 0) < 256) return false;
      colorIntents.set(neutralPatch.sourceHead.documentRefId, neutralPatch); neutralPatch = null; neutralConfirmed = false;
      runtime.closeSourceInspection(); invalidateChoices(); emit(); return true;
    },
    closeNeutral() { neutralPatch = null; neutralConfirmed = false; runtime.closeSourceInspection(); emit(); },
    preserveMood(id: string, value: boolean) {
      if (!editable() || !included.includes(id) || excluded.includes(id)) return;
      colorIntents.set(id, { kind: value ? 'preserve-mood' : 'match-kept' });
      if (neutralPatch?.sourceHead.documentRefId === id) { neutralPatch = null; neutralConfirmed = false; runtime.closeSourceInspection(); }
      invalidateChoices(); emit();
    },
    include(id: string, value: boolean) {
      if (!editable() || !project?.documents.some(ref => ref.id === id && ref.id !== deps.exampleRefId)) return;
      if (pendingRemaining && value && !snapshot.remainingRefIds.includes(id)) { message = COPY.remainingUnavailable; emit(); return; }
      if (value && !included.includes(id)) {
        if (included.length >= 23) { message = COPY.scopeLimit; emit(); return; }
        included = project.documents.filter(ref => ref.id === id || included.includes(ref.id)).map(ref => ref.id);
        const first = groups[0];
        groups = first ? normalizedGroups([{ ...first, targetRefIds: [...first.targetRefIds, id] }, ...groups.slice(1)])
          : [{ groupId: 'lighting-group-1', anchorRefId: id, targetRefIds: [id] }];
      } else if (!value && included.includes(id)) {
        if (groups.some(group => group.anchorRefId === id && group.targetRefIds.some(ref => ref !== id))) { message = COPY.chooseAnchorFirst; emit(); return; }
        included = included.filter(ref => ref !== id); colorIntents.delete(id); excluded = excluded.filter(ref => ref !== id); groups = normalizedGroups(groups);
      }
      invalidateChoices(); emit();
    },
    exclude(id: string, value: boolean) {
      if (!editable() || !included.includes(id)) return;
      if (value && groups.some(group => group.anchorRefId === id)) { message = COPY.chooseAnchorFirst; emit(); return; }
      excluded = value ? [...new Set([...excluded, id])] : excluded.filter(ref => ref !== id); invalidateChoices(); emit();
    },
    move(id: string, groupId: string) {
      if (!editable() || !included.includes(id) || !groups.some(group => group.groupId === groupId)) return;
      if (groups.some(group => group.anchorRefId === id && group.groupId !== groupId && group.targetRefIds.length > 1)) { message = COPY.chooseAnchorFirst; emit(); return; }
      groups = normalizedGroups(groups.map(group => ({ ...group, targetRefIds: group.groupId === groupId ? [...group.targetRefIds.filter(ref => ref !== id), id] : group.targetRefIds.filter(ref => ref !== id) })));
      invalidateChoices(); emit();
    },
    addGroup(id: string) {
      if (!editable() || groups.length >= 3 || !included.includes(id) || excluded.includes(id)) return;
      if (groups.some(group => group.anchorRefId === id && group.targetRefIds.length > 1)) { message = COPY.chooseAnchorFirst; emit(); return; }
      const nextId = ['lighting-group-1', 'lighting-group-2', 'lighting-group-3'].find(value => !groups.some(group => group.groupId === value))!;
      groups = normalizedGroups([...groups.map(group => ({ ...group, targetRefIds: group.targetRefIds.filter(ref => ref !== id) })), { groupId: nextId, anchorRefId: id, targetRefIds: [id] }]);
      invalidateChoices(); emit();
    },
    useExample(id: string, groupId: string) {
      if (!editable() || excluded.includes(id) || project?.documents.find(ref => ref.id === id)?.source.kind !== 'snapshot') return;
      groups = groups.map(group => group.groupId === groupId && group.targetRefIds.includes(id) ? { ...group, anchorRefId: id } : group);
      invalidateChoices(); emit();
    },
    confirmGroup(id: string, value: boolean) {
      if (!editable() || !groups.some(group => group.groupId === id)) return;
      confirmed = value ? [...new Set([...confirmed, id])] : confirmed.filter(ref => ref !== id); emit();
    },
    select,
    async prepare() {
      if (disposed || !view.canPrepare || !context) return false;
      const nextConfiguration = configuration(); if (!nextConfiguration) return false;
      phase = 'review'; message = null; selected = []; emit();
      if (pendingRemaining) {
        const child = pendingRemaining.createRemaining(nextConfiguration);
        if (!child) { message = COPY.remainingUnavailable; phase = 'setup'; emit(); return false; }
        const newChoices = captureChoices(); switchRuntime(child); restoreChoices(newChoices); emit();
      }
      return runtime.prepare(nextConfiguration);
    },
    async preparePutBack(id: string) {
      if (disposed || snapshot.busy || !view.targets.some(target => target.documentRefId === id && target.status === 'saved')) return false;
      putBackTargetId = null; putBackReviewDigest = null; emit();
      const accepted = await runtime.preparePutBack(id);
      if (disposed || !accepted || snapshot.putBackReview?.documentRefId !== id) return false;
      putBackTargetId = id; putBackReviewDigest = snapshot.putBackReview.reviewDigest; emit(); return true;
    },
    cancelPutBack() { putBackTargetId = null; putBackReviewDigest = null; emit(); },
    async putBack() { if (disposed || !view.canPutBack) return false; putBackTargetId = null; putBackReviewDigest = null; return runtime.putBack(); },
    async reviewSelection() { if (disposed || !view.canReviewSelection) return false; return runtime.prepareKeep([...selected]); },
    async keep() { if (disposed || !view.canKeep) return false; return runtime.keep(); },
    stop(seriesId?: string) {
      if (disposed) return;
      const target = typeof seriesId === 'string' && snapshot.preparation?.scope.seriesId !== seriesId
        ? [...savedChoices.keys()].find(value => value.getSnapshot().preparation?.scope.seriesId === seriesId) : runtime;
      if (target === runtime) retireComparison();
      target?.stop();
    },
    dispose() {
      retireComparison(); disposed = true;
      view = Object.freeze({ ...view, comparison: null, inspectedId: null });
      generation++; savedGeneration++; unsubscribe(); savedChoices.clear(); listeners.clear();
    },
  };
}
export type SeriesReviewController = ReturnType<typeof createSeriesReviewController>;
