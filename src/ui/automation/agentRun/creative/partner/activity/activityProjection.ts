import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import type { AutomationJobItem, AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { ACTIVITY_COPY as COPY, activityOutcomeCopy, activityProgressCopy } from './activityCopy';

export type ActivitySection = 'attention' | 'current' | 'parked' | 'completed';
export type ActivityReviewTarget = Readonly<{ kind: 'assignment' | 'job' | 'series'; id: string }>;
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
  readonly origin: 'live' | 'metadata';
  readonly status: string;
  readonly progress: string | null;
  readonly detail: string | null;
  readonly partial: boolean;
  readonly snapshotsAvailable: boolean;
  readonly canStop: boolean;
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
    origin: 'live', status: uncertain ? COPY.unknown : view.publication === 'committed' ? COPY.kept
      : view.currentDraft ? (view.publicationReview ? COPY.draft : COPY.developingDraft) : busy ? COPY.working : view.execution === 'paused' ? COPY.paused : COPY.stopped,
    progress: null, detail: null, partial, snapshotsAvailable: true, canStop: view.actions.stop.enabled,
  };
}

/** A missing item list is unknown, never an empty successful batch. No snapshot hydration. */
export function projectJobActivity(job: AutomationJobRecord, items: readonly AutomationJobItem[] | null,
  identity: ActivityIdentity, snapshotsAvailable = false): ActivityCardView {
  const targets = items?.filter(item => item.jobId === job.id) ?? [];
  const expected = job.batchSummary?.total ?? (items ? targets.length : null);
  const missing = expected !== null && targets.length !== expected;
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
    detail: activityOutcomeCopy(saved, uncertain, pending, skipped), partial, snapshotsAvailable,
    // A persisted running flag is not a live capability; the Jobs host owns its controls.
    canStop: false,
  };
}

export function groupActivityCards(cards: readonly ActivityCardView[]): Readonly<Record<ActivitySection, readonly ActivityCardView[]>> {
  const result: Record<ActivitySection, ActivityCardView[]> = { attention: [], current: [], parked: [], completed: [] };
  for (const card of cards) result[card.section].push(card);
  for (const section of Object.values(result)) section.sort((a, b) => b.updatedAt - a.updatedAt || a.key.localeCompare(b.key));
  return result;
}
