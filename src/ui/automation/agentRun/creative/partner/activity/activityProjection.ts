import { projectRecoveredSeriesPutBackV1, type SeriesPutBackJournalV1 } from '@/lib/automation/agent/creativePartner/series/seriesPutBack';
import type { SeriesDraftRecordV1 } from '@/lib/automation/agent/creativePartner/series/seriesPersistence';
import { projectRecoveredSeriesJournalV1, projectRecoveredSeriesPreparationV1 } from '@/lib/automation/agent/creativePartner/series/seriesProjection';
import type { SeriesDraftManifestV1, SeriesPublicationJournalV1, SeriesPreparationStateV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { correlatedSeriesPutBack, countSeriesTargets, projectSavedSeriesManifestTargets, projectSeriesTargets, type SeriesTargetView, type SeriesPublicationPresentation, type SeriesTargetPresentation } from '@/ui/automation/agentRun/creative/partner/series/seriesView';
import { SERIES_COPY, seriesCountCopy } from '@/ui/automation/agentRun/creative/partner/series/seriesCopy';
import type { SeriesReviewControllerView } from '@/ui/automation/agentRun/creative/partner/series/seriesReviewController';
import { ASK_REFUSAL_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import type { AutomationJobItem, AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { GeneralImagePausedTurn } from '@/ui/automation/agentRun/generalImage/generalImageThreadSeat';
import { ACTIVITY_COPY as COPY, activityOutcomeCopy, activityProgressCopy } from './activityCopy';
import { exactTimeText } from '@/lib/shell/timeFormat';

export type ActivitySection = 'attention' | 'current' | 'parked' | 'completed';
export type ActivityReviewTarget = Readonly<{ kind: 'assignment' | 'job' | 'series' | 'engine'; id: string }>;
/** Display metadata supplied by the owning route; contains no execution capability. */
export interface ActivityIdentity {
  readonly title: string;
  readonly project: string | null;
  readonly direction: string | null;
  readonly updatedAt: number;
}
export interface ActivityCardView extends ActivityIdentity {
  readonly key: string;
  readonly review: ActivityReviewTarget;
  readonly section: ActivitySection;
  readonly origin: 'live' | 'metadata' | 'preparation';
  readonly status: string;
  readonly progress: string | null;
  readonly detail: string | null;
  readonly partial: boolean;
  readonly snapshotsAvailable: boolean;
  readonly canStop: boolean;
  /** The spend sentence the run's own result shows, copied as is and never recomputed; absent when it shows none. */
  readonly spend?: string | null;
}

export function projectAssignmentActivity(view: CreativeAssignmentViewV1, identity: ActivityIdentity): ActivityCardView {
  const uncertain = view.publication === 'uncertain';
  const partial = view.announcement?.code === 'partial'
    || !!view.brief?.clauses.some(clause => clause.assessment === 'unserved' || clause.assessment === 'contradicted');
  const busy = ['interpreting', 'proposing', 'rendering', 'evaluating', 'pause-requested', 'stopping'].includes(view.execution)
    || view.publication === 'committing';
  const attention = uncertain || partial || !!view.decision || view.sourceStatus !== 'current'
    || view.publication === 'refused';
  return {
    ...identity, key: `assignment:${view.assignmentId}`, review: { kind: 'assignment', id: view.assignmentId },
    section: attention ? 'attention' : busy ? 'current' : view.publication === 'committed' ? 'completed' : 'parked',
    origin: 'live', status: uncertain ? COPY.unknown : busy ? COPY.working : view.publication === 'committed' ? COPY.kept
      : view.execution === 'stopped' ? COPY.stopped
      : view.publication === 'refused' ? COPY.failed
      : view.execution === 'awaiting-choice' && view.decision !== null && view.publicationReview === null
        && view.decision.kind !== 'partial' && view.decision.kind !== 'keep-review' ? COPY.needsDecision
      : view.currentDraft ? (view.publicationReview ? COPY.draft : COPY.developingDraft)
      : view.execution === 'awaiting-choice' && view.decision !== null ? COPY.needsDecision
      : view.execution === 'paused' ? COPY.paused : COPY.stopped,
    progress: null, detail: busy && view.publication === 'committed' ? COPY.kept : null, partial, snapshotsAvailable: view.sourceStatus !== 'unavailable', canStop: view.actions.stop.enabled,
  };
}

/**
 * A paused engine request in Ask's thread: Needs You, with the panel's own paused sentence as its status and the
 * spend its result shows. Its one action opens the request where it waits; it has no Stop of its own here.
 */
export function projectPausedEngineActivity(turn: GeneralImagePausedTurn, updatedAt: number): ActivityCardView {
  return {
    title: turn.goal, project: null, direction: null, updatedAt, key: 'engine:paused', review: { kind: 'engine', id: 'paused' },
    section: 'attention', origin: 'live', status: turn.status, progress: null, detail: null, partial: false,
    snapshotsAvailable: true, canStop: false, spend: turn.spend,
  };
}

/** A missing item list is unknown, never an empty successful batch. No snapshot hydration. */
export function projectJobActivity(job: AutomationJobRecord, items: readonly AutomationJobItem[] | null,
  identity: ActivityIdentity, snapshotsAvailable = false): ActivityCardView {
  const targets = items?.filter(item => item.jobId === job.id) ?? [];
  const expected = job.batchSummary?.total ?? (items ? targets.length : null);
  const missing = expected !== null && (targets.length !== expected
    || new Set(targets.map(item => item.documentRefId)).size !== targets.length
    || new Set(targets.map(item => item.ordinal)).size !== targets.length);
  const uncertain = targets.filter(item => item.status === 'uncertain'
    || item.libraryReviewJournal?.state === 'uncertain' || item.libraryReviewJournal?.state === 'intent'
    || item.libraryVersion?.state === 'intent' || item.libraryVersion?.state === 'prepared').length;
  const saved = targets.filter(item => item.libraryVersion?.state === 'committed').length;
  const pending = targets.filter(item => item.status === 'pending').length;
  const skipped = targets.filter(item => item.status === 'skipped').length;
  const settled = targets.filter(item => item.status === 'succeeded' || item.status === 'skipped').length;
  const unreviewed = targets.some(item => item.status === 'succeeded' && !item.reviewDecision);
  const partial = job.status === 'failed' || job.status === 'cancelled' || skipped > 0 || missing;
  const attention = uncertain > 0 || missing || items === null || partial || unreviewed || job.status === 'interrupted';
  const section: ActivitySection = attention ? 'attention' : job.status === 'running' ? 'current'
    : job.status === 'succeeded' ? 'completed' : 'parked';
  return {
    ...identity, key: `job:${job.id}`, review: { kind: 'job', id: job.id }, section, origin: 'metadata',
    status: uncertain || missing || items === null ? COPY.unknown : job.status === 'failed' ? COPY.failed
      : job.status === 'running' ? COPY.working : job.status === 'queued' ? COPY.queued
      : job.status === 'paused' ? COPY.paused : job.status === 'cancelled' ? COPY.stopped
      : unreviewed ? COPY.unreviewed : saved > 0 ? COPY.saved
      : targets.some(item => item.libraryVersion?.state === 'put-back') ? COPY.putBack : COPY.noPublication,
    progress: expected === null ? null : activityProgressCopy(settled, expected),
    detail: activityOutcomeCopy(saved, uncertain, pending, skipped) || null, partial, snapshotsAvailable,
    // A persisted running flag is not a live capability; the Jobs host owns its controls.
    canStop: false,
  };
}


/** Uses the preparation ledger without decoding a single photo or treating a ready draft as saved. */
export function projectSeriesActivity(state: SeriesPreparationStateV1, identity: ActivityIdentity,
  presentation: readonly SeriesTargetPresentation[], publications?: SeriesPublicationPresentation,
  context: Readonly<{ live?: boolean; busy?: boolean; snapshotsAvailable?: boolean; canStop?: boolean; partialRequest?: boolean }> = {}): ActivityCardView {
  const targets = projectSeriesTargets(state, presentation, [], publications);
  const counts = countSeriesTargets(targets);
  const unknownCount = targets.filter(target => target.status === 'unknown').length;
  const unknown = unknownCount > 0;
  const partial = context.partialRequest === true || counts.attention > 0 || counts.unavailable > 0 || (state.status === 'stopped' && counts.pending > 0);
  const busy = context.live === true && context.busy === true || state.status === 'preparing' || state.status === 'stopping'
    || publications?.live === true && (publications.journal.status === 'running' || publications.journal.status === 'stopping');
  const attention = partial || counts.ready > 0;
  const complete = counts.total > 0 && counts.pending === 0 && counts.excluded < counts.total;
  return {
    ...identity, key: `series:${state.scope.seriesId}`, review: { kind: 'series', id: state.scope.seriesId },
    section: attention ? 'attention' : busy ? 'current' : complete ? 'completed' : 'parked',
    origin: context.live ? 'live' : 'preparation', status: unknown ? COPY.unknown
      : targets.some(target => target.status === 'failed' || target.status === 'save-refused' || target.status === 'put-back-refused') ? COPY.failed
      : targets.some(target => target.status === 'needs-decision') ? COPY.needsDecision
      : counts.unavailable > 0 ? COPY.unavailable
      : busy ? COPY.working : counts.ready > 0 ? COPY.draft : targets.some(target => target.status === 'put-back') ? COPY.putBack : counts.saved > 0 ? COPY.saved
      : counts.unchanged > 0 ? COPY.unchanged : COPY.stopped,
    progress: activityProgressCopy(counts.total - counts.pending - unknownCount, counts.total),
    // How many tries and seconds it took is how, not what: that stays in the Series review.
    detail: seriesCountCopy(counts.total, counts.selected, counts.attention, counts.unchanged, counts.excluded, counts.unavailable, counts.pending, counts.saved, counts.ready),
    partial, snapshotsAvailable: context.snapshotsAvailable === true,
    // Preparation metadata alone never proves that a live controller can accept Stop.
    canStop: context.live === true && context.canStop === true,
  };
}

export function groupActivityCards(cards: readonly ActivityCardView[]): Readonly<Record<ActivitySection, readonly ActivityCardView[]>> {
  const result: Record<ActivitySection, ActivityCardView[]> = { attention: [], current: [], parked: [], completed: [] };
  for (const card of cards) result[card.section].push(card);
  for (const section of Object.values(result)) section.sort((a, b) => b.updatedAt - a.updatedAt || a.key.localeCompare(b.key));
  return result;
}

export interface SavedSeriesReviewView {
  readonly seriesId: string;
  readonly targets: readonly SeriesTargetView[];
  readonly card: ActivityCardView;
}

/** Live identities take precedence; saved-only cards retain their inert provenance. */
export function projectSeriesActivities(view: Pick<SeriesReviewControllerView,
  'snapshot' | 'otherSeries' | 'projectName' | 'exampleName' | 'presentations'> | null,
savedReviews: readonly SavedSeriesReviewView[]): Readonly<{
  cards: readonly ActivityCardView[];
  reviewUnavailableReasonsByKey: Readonly<Record<string, string>>;
}> {
  const cards: ActivityCardView[] = [];
  const ids = new Set<string>();
  const reviewUnavailableReasonsByKey: Record<string, string> = {};
  if (view) for (const snapshot of [view.snapshot, ...view.otherSeries]) {
    const preparation = snapshot.preparation;
    if (!preparation || ids.has(preparation.scope.seriesId)) continue;
    ids.add(preparation.scope.seriesId);
    const card = projectSeriesActivity(preparation,
      { title: SERIES_COPY.title, project: view.projectName, direction: view.exampleName, updatedAt: snapshot.journal?.updatedAt ?? 0 },
      view.presentations, snapshot.journal ? { journal: snapshot.journal, live: true, putBackJournals: snapshot.putBackJournals } : undefined,
      { live: true, busy: snapshot.busy, canStop: snapshot.busy && !snapshot.stopRequested, snapshotsAvailable: Object.keys(snapshot.previewUrls).length > 0 });
    cards.push(card);
    if (view.snapshot.busy && preparation.scope.seriesId !== view.snapshot.preparation?.scope.seriesId) {
      reviewUnavailableReasonsByKey[card.key] = ASK_REFUSAL_COPY.busy;
    }
  }
  for (const entry of savedReviews) {
    if (ids.has(entry.seriesId)) continue;
    ids.add(entry.seriesId); cards.push(entry.card);
  }
  return { cards, reviewUnavailableReasonsByKey };
}

/** Inputs are the bounded, incarnation-verified metadata records returned by Jobs storage. */
export async function projectSavedSeriesReviews(records: readonly SeriesDraftRecordV1[], identity: ActivityIdentity,
  presentation: readonly SeriesTargetPresentation[]): Promise<readonly SavedSeriesReviewView[]> {
  type Group = { updatedAt: number; state: SeriesPreparationStateV1 | null; manifest: SeriesDraftManifestV1 | null; journal: SeriesPublicationJournalV1 | null };
  const groups = new Map<string, Group>();
  const restores: SeriesPutBackJournalV1[] = [];
  const restoreUpdatedAt = new Map<SeriesPutBackJournalV1, number>();
  for (const record of [...records].sort((a, b) => a.updatedAt - b.updatedAt)) {
    const value = record.payload;
    if (value.version === 'series-put-back-journal-v1') { const restored = await projectRecoveredSeriesPutBackV1(value); if (restored) { restores.push(restored); restoreUpdatedAt.set(restored, record.updatedAt); } continue; }
    const scope = value.version === 'series-publication-journal-v1' ? value.manifest.scope : value.scope;
    const group = groups.get(scope.seriesId) ?? { updatedAt: 0, state: null, manifest: null, journal: null };
    group.updatedAt = Math.max(group.updatedAt, record.updatedAt);
    if (value.version === 'series-preparation-state-v1') group.state = projectRecoveredSeriesPreparationV1(value);
    else if (value.version === 'series-draft-manifest-v1') group.manifest = value;
    else { group.journal = await projectRecoveredSeriesJournalV1(value); if (group.journal) group.manifest = group.journal.manifest; }
    groups.set(scope.seriesId, group);
  }
  const results: SavedSeriesReviewView[] = [...groups].flatMap(([seriesId, group]) => {
    // A journal embeds the exact complete manifest used for its selection.
    const manifest = group.journal?.manifest ?? group.manifest;
    const targets = manifest ? projectSavedSeriesManifestTargets(manifest, presentation, group.journal, restores)
      : group.state ? projectSeriesTargets(group.state, presentation.filter(item => group.state!.scope.targetRefIds.includes(item.documentRefId)), [])
        .map(target => ({ ...target, thumbnailUrl: null, selected: false, canInspect: false, canSelect: false })) : [];
    if (!targets.length) return [];
    const counts = countSeriesTargets(targets);
    const unknown = targets.filter(target => target.status === 'unknown').length;
    const partial = counts.attention > 0 || counts.unavailable > 0 || counts.pending > 0;
    const updatedAt = group.journal && manifest
      ? manifest.targets.reduce((latest, target) => {
        const restore = correlatedSeriesPutBack(
          group.journal!,
          target.documentRefId,
          restores,
        );
        return Math.max(latest, restore ? restoreUpdatedAt.get(restore) ?? latest : latest);
      }, group.updatedAt)
      : group.updatedAt;
    const savedAt = COPY.savedAt(exactTimeText(updatedAt));
    const card: ActivityCardView = { ...identity, title: COPY.savedSeries, updatedAt, key: `series:${seriesId}`, review: { kind: 'series', id: seriesId },
      origin: 'metadata', section: partial || counts.ready > 0 ? 'attention' : counts.saved + counts.unchanged > 0 ? 'completed' : 'parked',
      status: unknown ? COPY.unknown
        : targets.some(target => target.status === 'failed' || target.status === 'save-refused' || target.status === 'put-back-refused') ? COPY.failed
        : counts.attention ? COPY.needsDecision : counts.unavailable ? COPY.unavailable
        : counts.ready ? COPY.draft : targets.some(target => target.status === 'put-back') ? COPY.putBack : counts.saved ? COPY.saved : counts.unchanged ? COPY.unchanged : COPY.stopped,
      progress: activityProgressCopy(counts.total - counts.pending - unknown, counts.total),
      detail: `${savedAt} · ${seriesCountCopy(counts.total, 0, counts.attention, counts.unchanged, counts.excluded, counts.unavailable, counts.pending, counts.saved, counts.ready)}`,
      partial, snapshotsAvailable: false, canStop: false };
    return [{ seriesId, targets, card }];
  });
  for (const restore of restores) {
    if ([...groups.values()].some(group => group.journal?.jobId === restore.jobId && group.journal.manifest.manifestDigest === restore.manifestDigest)) continue;
    const metadata = presentation.find(item => item.documentRefId === restore.documentRefId);
    const status = restore.status === 'restored' ? 'put-back' : restore.status === 'refused' ? 'put-back-refused' : restore.status === 'not-dispatched' ? 'not-started' : 'unknown';
    const target: SeriesTargetView = { documentRefId: restore.documentRefId, name: metadata?.name ?? restore.documentRefId,
      sourceLabel: COPY.restoreMetadata, thumbnailUrl: null, groupId: null, exampleName: null, changeSummary: null, preserveColorMood: false,
      status, reason: null, selected: false, canSelect: false, canInspect: false };
    results.push({ seriesId: restore.operationId, targets: [target], card: { ...identity, title: COPY.restoreMetadata,
      key: `series:${restore.operationId}`, review: { kind: 'series', id: restore.operationId }, updatedAt: restore.savedAt,
      origin: 'metadata', section: status === 'put-back' ? 'completed' : 'attention', status: status === 'put-back' ? COPY.putBack : status === 'put-back-refused' ? COPY.failed : status === 'not-started' ? COPY.stopped : COPY.unknown,
      progress: null, detail: COPY.restoreOnly, partial: status !== 'put-back', snapshotsAvailable: false, canStop: false } });
  }
  return results;
}
