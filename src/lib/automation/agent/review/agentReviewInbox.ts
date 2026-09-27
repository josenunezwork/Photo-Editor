/**
 * Pure projection model for the local Review inbox.
 *
 * Producers own the underlying decisions and publish only bounded references to
 * them. This module stores nothing, imports no store, grants no authority, and
 * keeps every piece of operator copy behind a closed vocabulary.
 */

export type AgentReviewInboxSourceV1 =
  | 'run-decision'
  | 'run-repair'
  | 'assignment'
  | 'job'
  /**
   * CR8 — a SESSION notification, not waiting work. It is emitted when a live
   * job settles with something unmeasured or found, or when a person loads
   * such a digest; it is consumed by opening that job, and it does not
   * rehydrate after a reload. The durable digest stays in Jobs. A durable
   * "review until acknowledged" row needs a job-level aggregate and an
   * acknowledgement lifecycle, and is deliberately not built here.
   */
  | 'job-critic';

export type AgentReviewInboxWaitingOnV1 =
  | 'run-decision'
  | 'repair-offer'
  | 'assignment'
  | 'job-review'
  | 'job-critic';

/** What remains true if the operator leaves the item alone. */
export type AgentReviewInboxConsequenceV1 =
  | 'blocks-next-run'
  | 'edit-stays-applied'
  | 'work-stays-parked'
  | 'job-stays-in-attention'
  /** Nothing is waiting. Leaving this row alone changes nothing at all. */
  | 'job-result-unchanged';

export type AgentReviewInboxDestinationV1 =
  | Readonly<{ readonly kind: 'agent-run-decision' }>
  | Readonly<{
      readonly kind: 'automation-jobs-attention';
      readonly jobId: string;
    }>
  | Readonly<{
      readonly kind: 'assignment';
      readonly assignmentId: string;
    }>
  | Readonly<{
      readonly kind: 'automation-jobs-critic';
      readonly jobId: string;
    }>;

export interface AgentReviewInboxRowV1 {
  /** Stable, source-prefixed dedupe key. */
  readonly key: string;
  readonly source: AgentReviewInboxSourceV1;
  readonly waitingOn: AgentReviewInboxWaitingOnV1;
  /** LOCAL-ONLY display name for the work, document, or project. */
  readonly subject: string;
  /** Epoch milliseconds. The panel renders an age, never this timestamp. */
  readonly since: number;
  readonly consequence: AgentReviewInboxConsequenceV1;
  readonly destination: AgentReviewInboxDestinationV1;
}

export const MAX_AGENT_REVIEW_INBOX_ROWS = 50;

export interface AgentReviewInboxProjectionV1 {
  readonly rows: readonly AgentReviewInboxRowV1[];
  /** Rows beyond the visible cap, counted rather than silently discarded. */
  readonly overflow: number;
}

const WAITING_ON_LABELS: Readonly<
  Record<AgentReviewInboxWaitingOnV1, string>
> = {
  'run-decision': 'Run decision',
  'repair-offer': 'Repair offer',
  assignment: 'Assignment',
  'job-review': 'Job review',
  'job-critic': 'Local Pixel-Check Summary',
};

const CONSEQUENCE_BODIES: Readonly<
  Record<AgentReviewInboxConsequenceV1, string>
> = {
  'blocks-next-run':
    'Another run stays blocked until you keep or undo this edit.',
  'edit-stays-applied':
    'This edit stays applied until you revisit its repair offer.',
  'work-stays-parked':
    'This assignment stays parked; opening Agent Run does not continue it.',
  'job-stays-in-attention':
    'This job stays in Needs Attention until you review it in Jobs.',
  'job-result-unchanged':
    'Review is optional; the job result did not change.',
};

export function agentReviewInboxWaitingOnLabel(
  waitingOn: AgentReviewInboxWaitingOnV1,
): string {
  return WAITING_ON_LABELS[waitingOn];
}

export function agentReviewInboxConsequenceBody(
  consequence: AgentReviewInboxConsequenceV1,
): string {
  return CONSEQUENCE_BODIES[consequence];
}

/**
 * The row's headline sentence.
 *
 * Every source but `job-critic` names its subject bare, because the label
 * above it already says what is waiting. A `job-critic` row is NOT waiting
 * work, so its sentence says what is available rather than what is owed.
 */
export function agentReviewInboxSubjectLine(
  row: Pick<AgentReviewInboxRowV1, 'waitingOn' | 'subject'>,
): string {
  return row.waitingOn === 'job-critic'
    ? `Local pixel checks are available for “${row.subject}”.`
    : row.subject;
}

/** Compact elapsed age for a row. Future timestamps are treated as just now. */
export function agentReviewInboxAgeLabel(since: number, now: number): string {
  const minutes = Math.floor(Math.max(0, now - since) / 60_000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

/**
 * Last publish wins by key, then the oldest item wins the first visible slot.
 * Equal timestamps use the stable key as a deterministic tiebreak.
 */
export function agentReviewInboxProjection(
  published: readonly AgentReviewInboxRowV1[],
  now: number,
): AgentReviewInboxProjectionV1 {
  const byKey = new Map<string, AgentReviewInboxRowV1>();
  for (const row of published) {
    byKey.set(
      row.key,
      row.since > now ? { ...row, since: now } : row,
    );
  }

  const ordered = [...byKey.values()].sort(
    (left, right) =>
      left.since - right.since || left.key.localeCompare(right.key),
  );
  const overflow = Math.max(0, ordered.length - MAX_AGENT_REVIEW_INBOX_ROWS);

  return {
    rows: ordered.slice(0, MAX_AGENT_REVIEW_INBOX_ROWS),
    overflow,
  };
}
