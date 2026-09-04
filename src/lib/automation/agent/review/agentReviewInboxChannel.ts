import type {
  AgentReviewInboxRowV1,
  AgentReviewInboxSourceV1,
} from './agentReviewInbox';

/**
 * In-memory publication channel for Review inbox references.
 *
 * The snapshot is a lower bound of what mounted producers currently know, never
 * a completeness claim. A producer replaces only its own source slice, so it
 * cannot erase a sibling. The merged array is cached and rebuilt only on a
 * publish; `useSyncExternalStore` requires that referential stability.
 */

const rowsBySource = new Map<
  AgentReviewInboxSourceV1,
  readonly AgentReviewInboxRowV1[]
>();
const subscribers = new Set<() => void>();
let mergedRows: readonly AgentReviewInboxRowV1[] = Object.freeze([]);

/** Subscribes a UI adapter without importing presentation code into automation. */
export function subscribeAgentReviewInboxRows(
  onStoreChange: () => void,
): () => void {
  subscribers.add(onStoreChange);
  return () => {
    subscribers.delete(onStoreChange);
  };
}

/** Replaces one producer's complete source slice. */
export function publishAgentReviewInboxRows(
  source: AgentReviewInboxSourceV1,
  rows: readonly AgentReviewInboxRowV1[],
): void {
  const ownedRows = structuredClone(rows);
  rowsBySource.set(source, ownedRows);
  mergedRows = Object.freeze(Array.from(rowsBySource.values()).flat());
  for (const notify of subscribers) notify();
}

/** Stable imperative snapshot for tests and non-React consumers. */
export function readAgentReviewInboxRows(): readonly AgentReviewInboxRowV1[] {
  return mergedRows;
}

/**
 * CR8 — the session-only `job-critic` slice.
 *
 * ## Why it is not durable
 *
 * Every other Review inbox source means a decision is waiting. A completed
 * target with an advisory finding is not waiting for anything, and a row
 * derived from the ledger on every boot would resurface forever with no way
 * to acknowledge it. So these rows live for the session only: they are noted
 * when a live job settles or when a person loads that job's digest, consumed
 * by opening that exact job, and gone after a reload. The durable digest stays
 * in Jobs, where it belongs.
 *
 * Keyed by `job-critic:<jobId>:<updatedAt>`, so a job that is written to again
 * can note a fresh row while an already-noted one is never duplicated.
 */
const criticNotificationsByKey = new Map<string, AgentReviewInboxRowV1>();

function publishCriticNotifications(): void {
  publishAgentReviewInboxRows('job-critic', [...criticNotificationsByKey.values()]);
}

export function automationJobCriticNotificationKeyV1(
  jobId: string,
  updatedAt: number,
): string {
  return `job-critic:${jobId}:${String(updatedAt)}`;
}

/** Notes one available pixel-check summary. Repeat calls with one key are one row. */
export function noteAutomationJobCriticNotificationV1(input: Readonly<{
  jobId: string;
  jobName: string;
  updatedAt: number;
}>): void {
  const key = automationJobCriticNotificationKeyV1(input.jobId, input.updatedAt);
  if (criticNotificationsByKey.has(key)) return;
  criticNotificationsByKey.set(key, {
    key,
    source: 'job-critic',
    waitingOn: 'job-critic',
    subject: input.jobName,
    since: input.updatedAt,
    consequence: 'job-result-unchanged',
    destination: { kind: 'automation-jobs-critic', jobId: input.jobId },
  });
  publishCriticNotifications();
}

/** Opening that job consumes every row it has noted, at any update time. */
export function consumeAutomationJobCriticNotificationsV1(jobId: string): void {
  let removed = false;
  for (const [key, row] of criticNotificationsByKey) {
    if (row.destination.kind === 'automation-jobs-critic' && row.destination.jobId === jobId) {
      criticNotificationsByKey.delete(key);
      removed = true;
    }
  }
  if (removed) publishCriticNotifications();
}

/** Test seam. There is no production path that clears the whole slice. */
export function clearAutomationJobCriticNotificationsForTests(): void {
  criticNotificationsByKey.clear();
  publishCriticNotifications();
}
