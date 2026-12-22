import { ACTIVITY_COPY } from './automationJobsCopy';
import {
  CREATIVE_SERIES_JOB_KIND,
  PROJECT_LOOK_ROLLOUT_JOB_KIND,
  automationJobNeedsAttention,
  type AutomationJobArtifact,
  type AutomationJobRecord,
} from '@/lib/automation/project/jobs/index';

export interface AutomationJobProgress {
  completed: number;
  total: number;
}

export interface AutomationJobBatchProgress {
  completed: number;
  exported: number;
  processed: number;
  skipped: number;
  total: number;
}

export interface AutomationJobThroughput {
  elapsedMs: number;
  estimatedRemainingMs: number | null;
  targetsPerMinute: number | null;
}

export interface AutomationJobSection {
  id: 'attention' | 'running' | 'queued' | 'saved' | 'history';
  label: 'Needs You' | 'Running' | 'Queued' | 'Paused' | 'History';
  jobs: AutomationJobRecord[];
}

/** Interactive checkpoints remain inspectable without enabling background controls. */
export interface InteractiveAgentRunJobPresentation {
  readonly isInteractiveAgentRun: boolean;
  readonly recoveryCopy: string | null;
  /** Generic pause/resume/cancel calls must never target an interactive run. */
  readonly showGenericRunnerControls: boolean;
}

export interface AutomationJobModelActivity {
  activitySummary: string | null;
  planner: string;
  recipeSummary: string;
  replaySummary: string;
  safetyNotice: string;
}

export interface AutomationJobOutcomeSummary {
  /** A user-facing summary; technical identifiers deliberately stay elsewhere. */
  text: string;
  /** Metrics are final only when a terminal report supplied them. */
  hasMetrics: boolean;
}

/**
 * Safe, display-only projection of optional Project Mission provenance.
 *
 * The scope is revalidated against the current project before any field is
 * surfaced. In particular, this projection deliberately omits document IDs,
 * document names, paths, goal text, and planner/provider material. A title
 * predicate's literal is also redacted: Jobs is an operations surface, not a
 * place to repeat potentially sensitive metadata.
 */
export type AutomationJobMissionScopePresentation =
  | {
      readonly status: 'available';
      readonly targetCount: number;
      readonly representativeOrdinal: number;
      readonly ruleSummary: readonly string[];
    }
  | { readonly status: 'unavailable' };

/**
 * Mission Scope fingerprints are deliberately retained in the durable record
 * for local binding, but never surfaced through the generic technical-details
 * path: their unkeyed derivation can otherwise disclose low-entropy criteria.
 */
export type AutomationJobTechnicalCorrelation =
  | {
      readonly hidden: true;
      readonly message: 'Internal correlation hidden for Mission provenance.';
    }
  | {
      readonly hidden: false;
      readonly dedupeKey: string;
      readonly planFingerprint: string | null;
    };

/**
 * Project batches, creative series and look rollouts checkpoint target work
 * independently of coarse plan steps. Records without a summary retain their
 * step-only display.
 */
export function automationJobBatchProgress(
  job: Pick<AutomationJobRecord, 'batchSummary' | 'plan' | 'steps'>,
): AutomationJobBatchProgress | null {
  const summary = job.batchSummary;
  if (
    !summary ||
    (job.plan.kind !== 'project-batch-v1' &&
      job.plan.kind !== CREATIVE_SERIES_JOB_KIND &&
      job.plan.kind !== PROJECT_LOOK_ROLLOUT_JOB_KIND)
  ) return null;
  return {
    completed: summary.completed,
    exported: summary.exported,
    processed: summary.processed,
    skipped: summary.skipped,
    total: summary.total,
  };
}

/**
 * A project batch can be intentionally narrowed before it is queued. Its
 * project-document attachments are the durable, selected target set—not the
 * project’s current document count, which may have changed since approval.
 */
export function automationJobSelectedTargetCount(
  job: Pick<AutomationJobRecord, 'plan'>,
): number | null {
  if (job.plan.target.kind !== 'project') return null;
  return new Set(
    job.plan.attachments
      .filter((attachment) => attachment.kind === 'project-document')
      .map((attachment) => attachment.documentRefId),
  ).size;
}

/** Hides legacy short plan markers from Mission-scoped job names. */
export function automationJobDisplayName(
  job: Pick<AutomationJobRecord, 'plan'>,
): string {
  const name = job.plan.recipeSnapshot.name;
  if (
    job.plan.projectMissionScope === undefined ||
    !job.plan.recipeSnapshot.tags.includes('ai-treatment')
  )
    return name;
  return name.replace(/ · [0-9a-f]{8}$/u, '');
}

/**
 * R107 — the sentences a cancel request owns once it can lose its race.
 *
 * A cancel taken on a live batch is a durable write that queues behind the
 * runner's own IndexedDB transactions (measured at 14.1 s on the shipped
 * artifact), so the surface cannot report the outcome at press time. It
 * acknowledges the request instead, and the settled record supplies the truth
 * afterwards. `transition` refuses to settle a job that already carries a
 * cancel, so a request that lands while the job still runs always applies; one
 * that lands after the runner passed its last boundary never can, and says so
 * rather than refusing as an unexplained invalid transition.
 */
export const AUTOMATION_JOB_LATE_CANCEL_COPY = {
  finished:
    'This run finished before the cancel applied. Nothing was canceled.',
  stopped:
    'This run had already stopped before the cancel applied. Nothing was canceled.',
} as const;

/**
 * The durable sentence for a cancel request the runner outran.
 *
 * A terminal job carrying a cancel request is exactly that record: the request
 * was persisted (the existing control shape, so a v5 rollback still decodes the
 * row) after the job had already settled. A cancelled job never reaches here —
 * cancelling clears the control — so this is never a second reading of an
 * applied cancel.
 */
export function automationJobLateCancelNotice(
  job: Pick<AutomationJobRecord, 'control' | 'status'>,
): string | null {
  if (job.control.kind !== 'cancel') return null;
  if (job.status === 'succeeded') return AUTOMATION_JOB_LATE_CANCEL_COPY.finished;
  if (job.status === 'failed') return AUTOMATION_JOB_LATE_CANCEL_COPY.stopped;
  return null;
}

export function automationJobControlError(
  status: 'missing' | 'corrupt' | 'fenced' | 'invalid-transition',
): string {
  if (status === 'missing')
    return 'This run no longer exists. Refresh Activity.';
  if (status === 'corrupt')
    return 'This run cannot be safely changed because its local record is unreadable.';
  if (status === 'fenced')
    return 'Another runner now owns this run. Refresh Activity before trying again.';
  return 'That action is no longer safe for this run. Review its current state.';
}

/**
 * When a run ended, or last changed while it has not. Pinning or acknowledging rewrites `updatedAt`, so reading
 * that here would make an old finished run look like the newest one.
 */
export function automationJobEndedAt(job: Pick<AutomationJobRecord, 'outcome' | 'updatedAt'>): number {
  return job.outcome?.completedAt ?? job.updatedAt;
}

/**
 * The time a row shows, and the word that says what happened then (none for an ended run). `updatedAt` moves on every
 * photo, pin and acknowledgement, so a run that has not ended reads its attempts, the only durable clock.
 */
export function automationJobRowTime(
  job: Pick<AutomationJobRecord, 'status' | 'outcome' | 'updatedAt' | 'createdAt' | 'attempts'>,
): { at: number; word: string | null } {
  switch (job.status) {
    case 'running': return { at: job.attempts[0]?.startedAt ?? job.createdAt, word: ACTIVITY_COPY.rowTime.running };
    case 'queued': return { at: job.createdAt, word: ACTIVITY_COPY.rowTime.queued };
    case 'paused':
    case 'interrupted': return { at: job.attempts.at(-1)?.endedAt ?? job.updatedAt, word: ACTIVITY_COPY.rowTime[job.status] };
    default: return { at: automationJobEndedAt(job), word: null };
  }
}

/** Queue ordering is execution ordering: oldest submitted job is next. */
export function automationJobSections(
  jobs: readonly AutomationJobRecord[],
): AutomationJobSection[] {
  const fifo = (left: AutomationJobRecord, right: AutomationJobRecord) =>
    left.createdAt - right.createdAt || left.id.localeCompare(right.id);
  const newest = (left: AutomationJobRecord, right: AutomationJobRecord) =>
    right.updatedAt - left.updatedAt || left.id.localeCompare(right.id);
  const attention = jobs.filter(automationJobNeedsAttention).sort(newest);
  const running = jobs.filter((job) => job.status === 'running').sort(fifo);
  const queued = jobs.filter((job) => job.status === 'queued').sort(fifo);
  // Paused and safely interrupted work remains operational even after its
  // warning acknowledgement; History is terminal-only.
  const saved = jobs
    .filter(
      (job) =>
        (job.status === 'paused' || job.status === 'interrupted') &&
        !automationJobNeedsAttention(job),
    )
    .sort(newest);
  const history = jobs
    .filter(
      (job) =>
        job.status !== 'running' &&
        job.status !== 'queued' &&
        job.status !== 'paused' &&
        job.status !== 'interrupted' &&
        !automationJobNeedsAttention(job),
    )
    .sort((left, right) => automationJobEndedAt(right) - automationJobEndedAt(left) || newest(left, right));
  return [
    { id: 'attention', label: 'Needs You', jobs: attention },
    { id: 'running', label: 'Running', jobs: running },
    { id: 'queued', label: 'Queued', jobs: queued },
    { id: 'saved', label: 'Paused', jobs: saved },
    { id: 'history', label: 'History', jobs: history },
  ];
}

export interface AutomationJobStatCounts {
  readonly processed: number;
  readonly skipped: number;
  readonly needsCheck: number;
  /** Photos the run left to the person that they have since resolved; absent when there are none. */
  readonly resolved?: number;
  readonly exported: number;
}

/**
 * The stat row's numbers, read from the same counts the card's words use, so the two never disagree: a failed or
 * cancelled batch with a report reads the report's metrics (as `automationJobOutcomeSummary` does); otherwise the
 * batch summary, then the report (as `automationJobOutcomeLabel` does), with "needs a check" split out of skipped.
 * `openChecks` is how many of those checks are still open (`useLookRunOpenChecks`); without it all of them are.
 */
export function automationJobStatCounts(
  job: Pick<AutomationJobRecord, 'status' | 'artifacts' | 'batchSummary'>,
  openChecks?: number,
): AutomationJobStatCounts | null {
  if (job.status === 'queued') return null;
  const report = job.artifacts.find((artifact): artifact is Extract<AutomationJobArtifact, { kind: 'report' }> =>
    artifact.kind === 'report' && Boolean(artifact.metrics));
  const metrics = report?.metrics;
  if ((job.status === 'failed' || job.status === 'cancelled') && metrics)
    return { processed: metrics.processed, skipped: metrics.skipped, needsCheck: 0, exported: metrics.exported };
  const counts = job.batchSummary ?? metrics;
  if (!counts) return null;
  const recorded = 'needsCheck' in counts ? counts.needsCheck ?? 0 : 0;
  const needsCheck = Math.min(recorded, openChecks ?? recorded);
  const resolved = recorded - needsCheck;
  return { processed: counts.processed, skipped: counts.skipped - recorded, needsCheck,
    ...(resolved > 0 ? { resolved } : {}), exported: counts.exported };
}
