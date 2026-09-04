/**
 * The gate in front of a job card's polite live region.
 *
 * ## Why this exists
 *
 * `automationJobLiveStatus` renders a sentence that changes on **every
 * completed target** — "Running. 412 of 1,000 targets completed. Active target
 * 413." A 1,000-target batch therefore queued up to a thousand polite
 * announcements, and because the region lives inside the job card, several
 * running jobs opened several simultaneous channels. A screen-reader user could
 * not hear anything else on the page, including a refusal or a consent prompt.
 *
 * The durable rule for a long asynchronous process is *announce milestones, not
 * ticks*: a status transition, the first completed unit, completion, failure,
 * and otherwise a coarse progress statement no more often than once per decile
 * **and** once per {@link AUTOMATION_JOB_PROGRESS_INTERVAL_MS}. Both conditions
 * must hold, so a fast job is bounded by the clock and a slow one by the
 * decile. This is the same shape as `AgentRunBudgetHud`'s `ANNOUNCED_PRESSURE`
 * gate: the region is always mounted and only its text changes, which is what
 * assistive technology reliably announces.
 *
 * Nothing is hidden by throttling. The per-target count stays *visible* in the
 * card's progress row; only the spoken channel is coarsened.
 *
 * ## Boundaries
 *
 * Pure: no DOM, no React, no clock — `nowMs` is supplied by the caller, so the
 * throttle is deterministic under test. It decides *whether* to announce and
 * who is speaking; the sentence itself still comes from
 * `automationJobLiveStatus`, so there is one copy owner, not two. It carries no
 * authority: narration cannot pause, cancel, resume, or review a job.
 */

import type { AutomationJobStatus } from '@/lib/automation/project/jobs/types';

export const AUTOMATION_JOB_NARRATION_VERSION = 'automation-job-narration-v1' as const;

/** Floor between two progress announcements for one job, in milliseconds. */
export const AUTOMATION_JOB_PROGRESS_INTERVAL_MS = 20_000;

/** Coarse progress step, in basis points: one decile. */
export const AUTOMATION_JOB_PROGRESS_STEP_BP = 1_000;

const PROGRESS_BP_MAX = 10_000;

const AUTOMATION_JOB_TERMINAL_STATUSES: ReadonlySet<AutomationJobStatus> = new Set([
  'succeeded', 'failed', 'cancelled',
]);

/** Why a snapshot spoke, or `null` when it stayed quiet. */
export type AutomationJobNarrationReasonV1 =
  | 'seed'
  | 'status'
  | 'first-completion'
  | 'progress';

/** What the caller carries between snapshots. Opaque; treat it as a token. */
export interface AutomationJobNarrationStateV1 {
  readonly announcedAtMs: number;
  /** Progress at the last announcement, in basis points; `-1` before seeding. */
  readonly progressBp: number;
  /** `null` until the first snapshot is observed. */
  readonly status: AutomationJobStatus | null;
}

/**
 * The starting token. The first snapshot against it **seeds without speaking**:
 * opening Jobs on five running batches must not read five statuses aloud. What
 * is on screen when the surface opens is the card's own content, which a screen
 * reader reaches by navigating; this channel is for what changes afterwards.
 */
export const AUTOMATION_JOB_NARRATION_IDLE_V1: AutomationJobNarrationStateV1 =
  Object.freeze({ announcedAtMs: 0, progressBp: -1, status: null });

/** The closed snapshot one decision is derived from. */
export interface AutomationJobNarrationSnapshotV1 {
  readonly completed: number;
  /**
   * The job's display name. Several cards may narrate into their own regions,
   * so an announcement that does not say whose it is cannot be acted on.
   */
  readonly jobName: string;
  /** The visible status sentence; this module never rewrites it. */
  readonly message: string;
  readonly nowMs: number;
  readonly status: AutomationJobStatus;
  readonly total: number;
  /**
   * CR8 — one aggregate pixel-check sentence, appended ONLY to a terminal
   * status transition. Per-target rows are never spoken: eight of them would
   * do to this channel exactly what per-target progress once did.
   */
  readonly criticSummary?: string | null;
}

export interface AutomationJobNarrationV1 {
  /** `null` means "stay quiet"; the region's text node must be left alone. */
  readonly message: string | null;
  readonly reason: AutomationJobNarrationReasonV1 | null;
  readonly state: AutomationJobNarrationStateV1;
}

/**
 * Progress in basis points, clamped to 0–10,000. A zero or negative total is
 * 0 rather than an error: a job with nothing to do has made no progress, and
 * narration is not the place to discover a malformed record.
 */
export function automationJobProgressBp(completed: number, total: number): number {
  if (!Number.isFinite(completed) || !Number.isFinite(total)) return 0;
  if (total <= 0) return 0;
  const raw = Math.round((completed / total) * PROGRESS_BP_MAX);
  return Math.min(Math.max(raw, 0), PROGRESS_BP_MAX);
}

/**
 * The next narration for one job, given what it last announced.
 *
 * Precedence, highest first: seed → status transition → first completed unit →
 * throttled progress. A status transition always speaks, because "failed",
 * "needs review" and "finished" are the facts a listener must not miss, and it
 * resets the progress clock so a transition is never immediately followed by a
 * progress line.
 */
export function nextAutomationJobNarrationV1(
  previous: AutomationJobNarrationStateV1,
  snapshot: AutomationJobNarrationSnapshotV1,
): AutomationJobNarrationV1 {
  const progressBp = automationJobProgressBp(snapshot.completed, snapshot.total);
  const criticSuffix = (reason: AutomationJobNarrationReasonV1): string =>
    reason === 'status' && AUTOMATION_JOB_TERMINAL_STATUSES.has(snapshot.status)
      && typeof snapshot.criticSummary === 'string' && snapshot.criticSummary.length > 0
      ? ` ${snapshot.criticSummary}`
      : '';
  const spoke = (reason: AutomationJobNarrationReasonV1): AutomationJobNarrationV1 =>
    Object.freeze({
      message: `${snapshot.jobName}: ${snapshot.message}${criticSuffix(reason)}`,
      reason,
      state: Object.freeze({
        announcedAtMs: snapshot.nowMs,
        progressBp,
        status: snapshot.status,
      }),
    });

  if (previous.status === null) {
    return Object.freeze({
      message: null,
      reason: 'seed',
      state: Object.freeze({
        announcedAtMs: snapshot.nowMs,
        progressBp,
        status: snapshot.status,
      }),
    });
  }

  if (previous.status !== snapshot.status) return spoke('status');

  // The first completed unit of a 1,000-target batch is 0.1% — under a decile,
  // and the single most reassuring event in the run. It is announced on its own
  // terms, once, rather than waiting for the coarse step to catch up.
  if (previous.progressBp === 0 && progressBp > 0) return spoke('first-completion');

  const steppedADecile = progressBp - previous.progressBp >= AUTOMATION_JOB_PROGRESS_STEP_BP;
  const intervalElapsed =
    snapshot.nowMs - previous.announcedAtMs >= AUTOMATION_JOB_PROGRESS_INTERVAL_MS;
  if (steppedADecile && intervalElapsed) return spoke('progress');

  return Object.freeze({ message: null, reason: null, state: previous });
}
