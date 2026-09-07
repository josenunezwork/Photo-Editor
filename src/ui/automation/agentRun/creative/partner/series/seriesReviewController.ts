import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { projectSavedSeriesReviews, type SavedSeriesReviewView } from '@/ui/automation/agentRun/creative/partner/activity/activityProjection';
import type { createCreativePartnerSeriesRuntimeV1, CreativePartnerSeriesSnapshotV1, SeriesPreparationConfigurationV1 } from '@/automationRuntime/creativePartnerSeriesRuntime';
import type { SeriesPreparationGroupV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { loadProjectStrict } from '@/lib/library/libraryDb';
import { loadProjectContextV1, type ProjectContextSelectionV1, type ProjectContextSnapshotV1 } from '@/lib/library/creativeContinuityDb';
import type { LibraryProject } from '@/lib/library/types';
import { ASK_REFUSAL_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { SERIES_COPY as COPY } from './seriesCopy';
import { projectSeriesTargets, type SeriesFilter, type SeriesTargetPresentation, type SeriesTargetView } from './seriesView';

type Runtime = ReturnType<typeof createCreativePartnerSeriesRuntimeV1>;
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
  readonly message: string | null;
  readonly contextIncluded: boolean;
  readonly canPrepare: boolean;
  readonly reviewingRemaining: boolean;
  readonly otherSeries: readonly CreativePartnerSeriesSnapshotV1[];
  readonly canReviewSelection: boolean;
  readonly canKeep: boolean;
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
}

/** UI subscription/choices only. The application retains the CP14 runtime across navigation. */
export function createSeriesReviewController(deps: SeriesReviewControllerDeps) {
  let disposed = false; let generation = 0; let loading = true; let unavailable = false;
  let project: LibraryProject | null = null; let context: ProjectContextSelectionV1 | null = null;
  let runtime = deps.runtime;
  let snapshot = runtime.getSnapshot();
  let pendingRemaining: Runtime | null = null;
  let phase: SeriesReviewControllerView['phase'] = 'loading';
  let included: string[] = []; let excluded: string[] = [];
  let groups: SeriesPreparationGroupV1[] = []; let confirmed: string[] = [];
  let selected: string[] = []; let filter: SeriesFilter = 'all'; let inspectedId: string | null = null;
  let message: string | null = null;
  let putBackTargetId: string | null = null; let putBackReviewDigest: string | null = null;
  let savedReviews: readonly SavedSeriesReviewView[] = []; let savedReviewId: string | null = null;
  let savedStatus: SeriesReviewControllerView['savedStatus'] = 'idle'; let unknownSavedRecords = 0; let savedGeneration = 0;
  type Choices = { included: string[]; excluded: string[]; groups: SeriesPreparationGroupV1[]; confirmed: string[]; selected: string[] };
  const savedChoices = new Map<Runtime, Choices>();
  const captureChoices = (): Choices => ({ included: [...included], excluded: [...excluded], groups: [...groups], confirmed: [...confirmed], selected: [...selected] });
  const restoreChoices = (choices: Choices) => { included = [...choices.included]; excluded = [...choices.excluded]; groups = [...choices.groups]; confirmed = [...choices.confirmed]; selected = [...choices.selected]; };
  const listeners = new Set<() => void>();
  const matchingReview = () => !!snapshot.review && !!snapshot.manifest && selected.length > 0
    && snapshot.review.manifestId === snapshot.manifest.manifestId && snapshot.review.manifestDigest === snapshot.manifest.manifestDigest
    && selected.length === snapshot.review.selectedRefIds.length && selected.every((id, index) => id === snapshot.review!.selectedRefIds[index]);
  const editable = () => !disposed && !loading && !unavailable && !snapshot.busy && phase === 'setup';
  const build = (): SeriesReviewControllerView => {
    const showingPrepared = phase !== 'setup' && !!snapshot.preparation;
    const displayedGroups = showingPrepared && snapshot.manifest ? snapshot.manifest.groups : groups;
    const presentations: SeriesTargetPresentation[] = (project?.documents ?? []).filter(ref => ref.id !== deps.exampleRefId).map(ref => {
      const group = displayedGroups.find(item => item.targetRefIds.includes(ref.id));
      const outside = !included.includes(ref.id);
      return { documentRefId: ref.id, name: ref.title, sourceLabel: COPY.savedSource, thumbnailUrl: ref.thumbnail,
        groupId: group?.groupId ?? null, exampleName: project?.documents.find(item => item.id === group?.anchorRefId)?.title ?? null,
        changeSummary: null, preserveColorMood: false,
        ...(ref.source.kind !== 'snapshot' ? { outsideScope: { status: 'unavailable' as const, reason: COPY.localSnapshotRequired } }
          : outside ? { outsideScope: { status: 'excluded' as const, reason: COPY.outsideReviewedSet } } : {}) };
    });
    const targets: readonly SeriesTargetView[] = showingPrepared && snapshot.preparation
      ? projectSeriesTargets(snapshot.preparation, presentations, selected, snapshot.journal ? { journal: snapshot.journal, live: true, putBackJournals: snapshot.putBackJournals } : undefined)
      : presentations.map(item => ({ ...item, status: item.outsideScope?.status ?? (excluded.includes(item.documentRefId) ? 'excluded' : 'not-started'),
        reason: item.outsideScope?.reason ?? null, selected: false, canSelect: false, canInspect: false }));
    return Object.freeze({ phase, projectName: project?.name ?? '', exampleName: project?.documents.find(ref => ref.id === deps.exampleRefId)?.title ?? '',
      putBackTargetId, canPutBack: !snapshot.busy && !!putBackTargetId && snapshot.putBackReview?.documentRefId === putBackTargetId
        && snapshot.putBackReview.reviewDigest === putBackReviewDigest && snapshot.putBackReview.status === 'not-dispatched',
      savedReviews, savedReview: savedReviews.find(item => item.seriesId === savedReviewId) ?? null, savedStatus, unknownSavedRecords,
      targets, presentations, groups: displayedGroups, confirmedGroupIds: [...confirmed], selectedIds: [...selected], consideredIds: [...included], filter, snapshot, inspectedId,
      message: message ?? (snapshot.refusal ? ASK_REFUSAL_COPY[snapshot.refusal] : null), contextIncluded: !!context && (context.records.length > 0 || context.briefRevision !== null),
      reviewingRemaining: pendingRemaining !== null, otherSeries: [...savedChoices.keys()].filter(value => value !== runtime).map(value => value.getSnapshot()),
      canPrepare: editable() && (!pendingRemaining || included.every(id => snapshot.remainingRefIds.includes(id))) && included.length > 0 && included.length <= 23 && included.some(id => !excluded.includes(id))
        && groups.length > 0 && groups.every(group => confirmed.includes(group.groupId) && group.targetRefIds.includes(group.anchorRefId) && !excluded.includes(group.anchorRefId)) && !!context,
      canReviewSelection: !snapshot.busy && !snapshot.journal && !!snapshot.manifest && selected.length > 0 && selected.every(id => targets.some(target => target.documentRefId === id && target.canSelect)),
      canKeep: !snapshot.busy && !snapshot.journal && matchingReview() && selected.every(id => targets.some(target => target.documentRefId === id && target.canSelect)),
    });
  };
  let view = build();
  const emit = () => { if (disposed) return; view = build(); for (const listener of listeners) listener(); };
  const invalidateChoices = () => { confirmed = []; selected = []; inspectedId = null; message = null; };
  const normalizedGroups = (next: readonly SeriesPreparationGroupV1[]): SeriesPreparationGroupV1[] => next
    .map(group => ({ ...group, targetRefIds: included.filter(id => group.targetRefIds.includes(id)) }))
    .filter(group => group.targetRefIds.length > 0)
    .sort((left, right) => included.indexOf(left.targetRefIds[0]!) - included.indexOf(right.targetRefIds[0]!));
  const onRuntimeChange = () => {
    const previous = snapshot;
    snapshot = runtime.getSnapshot();
    if (snapshot.manifest?.manifestDigest !== previous.manifest?.manifestDigest || snapshot.preparation?.scope.seriesId !== previous.preparation?.scope.seriesId) {
      selected = []; inspectedId = null;
    }
    emit();
  };
  let unsubscribe = runtime.subscribe(onRuntimeChange);
  const switchRuntime = (next: Runtime) => {
    if (next === runtime) return;
    if (!pendingRemaining) savedChoices.set(runtime, captureChoices());
    putBackTargetId = null; putBackReviewDigest = null;
    unsubscribe(); runtime = next; snapshot = runtime.getSnapshot();
    const choices = savedChoices.get(next); if (choices) restoreChoices(choices);
    pendingRemaining = null; inspectedId = null; phase = 'review';
    unsubscribe = runtime.subscribe(onRuntimeChange);
  };
  const load = async () => {
    if (disposed) return;
    const ownedGeneration = ++generation;
    loading = true; phase = 'loading'; message = null; emit();
    try {
      const [loaded, savedContext] = await Promise.all([(deps.readProject ?? loadProjectStrict)(deps.projectId), (deps.readContext ?? loadProjectContextV1)(deps.projectId)]);
      if (disposed || ownedGeneration !== generation) return;
      const example = loaded?.documents.find(ref => ref.id === deps.exampleRefId);
      if (!loaded || loaded.sync?.enabled || example?.source.kind !== 'snapshot' || savedContext.code !== 'ready' || savedContext.paused) {
        unavailable = true; message = COPY.localSnapshotRequired; phase = 'unavailable'; return;
      }
      project = loaded;
      context = deps.contextSelection ?? { projectId: loaded.id, expectedProjectRevision: savedContext.projectRevision, records: [], briefRevision: null };
      const candidates = loaded.documents.filter(ref => ref.id !== deps.exampleRefId);
      included = candidates.slice(0, 23).map(ref => ref.id); excluded = [];
      const anchor = candidates.find(ref => included.includes(ref.id) && ref.source.kind === 'snapshot');
      groups = included.length && anchor ? [{ groupId: 'lighting-group-1', anchorRefId: anchor.id, targetRefIds: [...included] }] : [];
      confirmed = []; unavailable = false; phase = snapshot.preparation ? 'review' : 'setup';
    } catch { if (!disposed && ownedGeneration === generation) { unavailable = true; phase = 'unavailable'; message = COPY.projectUnavailable; } }
    finally { if (!disposed && ownedGeneration === generation) { loading = false; emit(); } }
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
    load,
    showActivity() { if (!loading && !unavailable) { phase = 'activity'; savedReviewId = null; emit(); void refreshSaved(); } },
    refreshSaved,
    showReview(seriesId?: string) {
      if (disposed || loading || unavailable) return;
      if (seriesId && snapshot.preparation?.scope.seriesId !== seriesId) {
        const previous = [...savedChoices.keys()].find(value => value.getSnapshot().preparation?.scope.seriesId === seriesId);
        if (!previous) {
          if (savedReviews.some(item => item.seriesId === seriesId)) { savedReviewId = seriesId; phase = 'saved-review'; filter = 'all'; emit(); }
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
      savedChoices.set(runtime, captureChoices()); pendingRemaining = runtime;
      included = [...snapshot.remainingRefIds]; excluded = []; selected = []; confirmed = []; inspectedId = null;
      groups = normalizedGroups((snapshot.manifest?.groups ?? groups).map(group => ({ ...group, targetRefIds: group.targetRefIds.filter(id => included.includes(id)) })));
      phase = 'setup'; message = COPY.remainingChooseAnchor; emit();
    },
    editScope() { if (!snapshot.preparation && !snapshot.busy && !disposed) { phase = 'setup'; message = null; emit(); } },
    setFilter(value: SeriesFilter) { filter = value; emit(); },
    inspect(id: string | null) { if (id === null || view.targets.some(target => target.documentRefId === id && target.canInspect)) { inspectedId = id; emit(); } },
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
        included = included.filter(ref => ref !== id); excluded = excluded.filter(ref => ref !== id); groups = normalizedGroups(groups);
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
    select(id: string, value: boolean) {
      if (disposed || snapshot.busy || !view.targets.some(target => target.documentRefId === id && target.canSelect)) return;
      selected = value ? [...new Set([...selected, id])] : selected.filter(ref => ref !== id); emit();
    },
    async prepare() {
      if (disposed || !view.canPrepare || !context) return false;
      const configuration: SeriesPreparationConfigurationV1 = { projectId: deps.projectId, exampleRefId: deps.exampleRefId,
        targetRefIds: [...included], excludedRefIds: [...excluded], groups: groups.map(group => ({ ...group, targetRefIds: [...group.targetRefIds] })), contextSelection: context };
      phase = 'review'; message = null; selected = []; emit();
      if (pendingRemaining) {
        const child = pendingRemaining.createRemaining(configuration);
        if (!child) { message = COPY.remainingUnavailable; phase = 'setup'; emit(); return false; }
        const newChoices = captureChoices(); switchRuntime(child); restoreChoices(newChoices); emit();
      }
      return runtime.prepare(configuration);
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
      target?.stop();
    },
    dispose() { disposed = true; generation++; savedGeneration++; unsubscribe(); savedChoices.clear(); listeners.clear(); },
  };
}
export type SeriesReviewController = ReturnType<typeof createSeriesReviewController>;
