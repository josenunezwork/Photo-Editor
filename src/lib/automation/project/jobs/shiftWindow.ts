import type { AutomationJobRecord } from './types';

export const AGENT_SHIFT_MAX_ITEMS = 50;
export const AGENT_SHIFT_MAX_WINDOW_MS = 12 * 60 * 60 * 1_000;
export const AGENT_SHIFT_MAX_CONSECUTIVE_FAILURES = 3;
export const AGENT_SHIFT_NOT_BEFORE_HORIZON_MS = 7 * 24 * 60 * 60 * 1_000;

export type AgentShiftClosedReasonV1 =
  | 'items'
  | 'window'
  | 'failures'
  | 'operator';

export type AgentShiftVerdictV1 =
  | { readonly state: 'open' }
  | { readonly state: 'closed'; readonly reason: AgentShiftClosedReasonV1 };

export interface AgentShiftOpenInputV1 {
  readonly endsAt: number;
  readonly maxConsecutiveFailures: number;
  readonly maxItems: number;
}

interface AgentShiftSnapshotBaseV1 {
  readonly id: number;
  readonly openedAt: number;
  readonly endsAt: number;
  readonly maxItems: number;
  readonly maxConsecutiveFailures: number;
  readonly completed: number;
  readonly parked: number;
  readonly failed: number;
  readonly consecutiveFailures: number;
}

export type AgentShiftSnapshotV1 = AgentShiftSnapshotBaseV1 & (
  | { readonly state: 'open'; readonly reason: null }
  | { readonly state: 'closed'; readonly reason: AgentShiftClosedReasonV1 }
);

export type AgentShiftOutcomeV1 =
  | 'succeeded'
  | 'parked'
  | 'failed'
  | 'cancelled';

export type AgentShiftCandidateRunV1<Result> =
  | {
      readonly state: 'closed';
      readonly verdict: Extract<AgentShiftVerdictV1, { state: 'closed' }>;
    }
  | {
      readonly state: 'ran';
      readonly result: Result;
      /** Null means the candidate began before any shift was open. */
      readonly shiftId: number | null;
    };

export type AgentShiftPumpCandidateV1 =
  | { readonly status: 'idle' }
  | {
      readonly status: 'ran';
      readonly outcomeId: string;
      readonly outcome: AgentShiftOutcomeV1;
    };

let nextShiftId = 1;
let snapshot: AgentShiftSnapshotV1 | null = null;
const recordedOutcomes = new Set<string>();
const subscribers = new Set<() => void>();

function publish(next: AgentShiftSnapshotV1 | null): AgentShiftSnapshotV1 | null {
  snapshot = next;
  for (const notify of subscribers) notify();
  return snapshot;
}

function boundedInteger(value: number, maximum: number): number {
  if (!Number.isFinite(value)) return maximum;
  return Math.min(maximum, Math.max(1, Math.trunc(value)));
}

function assertNow(now: number): number {
  if (!Number.isFinite(now) || now < 0) {
    throw new RangeError('Agent shift time must be a non-negative finite number.');
  }
  return Math.trunc(now);
}

function closeIfNeeded(now: number): AgentShiftSnapshotV1 | null {
  if (!snapshot || snapshot.state === 'closed') return snapshot;
  const reason = snapshot.completed >= snapshot.maxItems
    ? 'items'
    : snapshot.consecutiveFailures >= snapshot.maxConsecutiveFailures
      ? 'failures'
      : now >= snapshot.endsAt
        ? 'window'
        : null;
  return reason ? publish({ ...snapshot, state: 'closed', reason }) : snapshot;
}

export function openAgentShiftV1(
  input: AgentShiftOpenInputV1,
  now: number,
): AgentShiftSnapshotV1 {
  const openedAt = assertNow(now);
  const requestedEnd = Number.isFinite(input.endsAt)
    ? Math.trunc(input.endsAt)
    : openedAt + AGENT_SHIFT_MAX_WINDOW_MS;
  recordedOutcomes.clear();
  publish({
    id: nextShiftId,
    state: 'open',
    reason: null,
    openedAt,
    endsAt: Math.min(
      openedAt + AGENT_SHIFT_MAX_WINDOW_MS,
      Math.max(openedAt, requestedEnd),
    ),
    maxItems: boundedInteger(input.maxItems, AGENT_SHIFT_MAX_ITEMS),
    maxConsecutiveFailures: boundedInteger(
      input.maxConsecutiveFailures,
      AGENT_SHIFT_MAX_CONSECUTIVE_FAILURES,
    ),
    completed: 0,
    parked: 0,
    failed: 0,
    consecutiveFailures: 0,
  });
  nextShiftId += 1;
  return closeIfNeeded(openedAt)!;
}

export function endAgentShiftV1(): AgentShiftSnapshotV1 | null {
  if (!snapshot || snapshot.state === 'closed') return snapshot;
  return publish({ ...snapshot, state: 'closed', reason: 'operator' });
}

/** Explicitly restore the ordinary, no-shift queue behavior in this tab. */
export function clearAgentShiftV1(): void {
  recordedOutcomes.clear();
  publish(null);
}

export function readAgentShiftVerdictV1(now: number): AgentShiftVerdictV1 {
  const current = closeIfNeeded(assertNow(now));
  return current?.state === 'closed'
    ? { state: 'closed', reason: current.reason! }
    : { state: 'open' };
}

/**
 * Check the tab-local brake before a candidate acquires its lease, then await
 * the candidate whole. Ending a shift never becomes a mid-candidate stop.
 */
export async function runNextAgentShiftCandidateV1<Result>(
  runNext: () => Promise<Result>,
  now: number,
): Promise<AgentShiftCandidateRunV1<Result>> {
  const verdict = readAgentShiftVerdictV1(now);
  if (verdict.state === 'closed') return { state: 'closed', verdict };
  const shiftId = snapshot?.state === 'open' ? snapshot.id : null;
  return { state: 'ran', result: await runNext(), shiftId };
}

/** Record one exact post-run outcome; the captured shift id rejects stale attribution. */
export function recordAgentShiftOutcomeV1(
  shiftId: number | null,
  outcomeId: string,
  outcome: AgentShiftOutcomeV1,
  now: number,
): AgentShiftSnapshotV1 | null {
  const recordedAt = assertNow(now);
  if (!snapshot
    || shiftId === null
    || snapshot.id !== shiftId
    || outcomeId.length === 0
    || recordedOutcomes.has(outcomeId)) return snapshot;
  recordedOutcomes.add(outcomeId);
  const wasOpen = snapshot.state === 'open';
  publish({
    ...snapshot,
    completed: snapshot.completed + (outcome === 'succeeded' ? 1 : 0),
    parked: snapshot.parked + (outcome === 'parked' ? 1 : 0),
    failed: snapshot.failed + (outcome === 'failed' ? 1 : 0),
    consecutiveFailures: outcome === 'failed'
      ? snapshot.consecutiveFailures + 1
      : 0,
  });
  return wasOpen ? closeIfNeeded(recordedAt) : snapshot;
}

export function getAgentShiftSnapshotV1(): AgentShiftSnapshotV1 | null {
  return snapshot;
}

export function subscribeAgentShiftV1(notify: () => void): () => void {
  subscribers.add(notify);
  return () => subscribers.delete(notify);
}

export function classifyAgentShiftJobOutcomeV1(
  job: Pick<AutomationJobRecord, 'status' | 'steps' | 'batchSummary'>,
): AgentShiftOutcomeV1 | null {
  if (job.status === 'succeeded') return 'succeeded';
  if (job.status === 'failed') return 'failed';
  if (job.status === 'paused' || job.status === 'interrupted') return 'parked';
  if (job.status !== 'cancelled') return null;
  return job.steps.some((step) => step.status === 'uncertain')
    || job.batchSummary?.resumeSafety === 'uncertain'
    ? 'parked'
    : 'cancelled';
}

export async function runAgentShiftPumpV1(options: {
  readonly now: () => number;
  readonly runNext: () => Promise<AgentShiftPumpCandidateV1>;
}): Promise<{ readonly status: 'idle' | 'closed'; readonly ran: number }> {
  let ran = 0;
  while (true) {
    const candidate = await runNextAgentShiftCandidateV1(
      options.runNext,
      options.now(),
    );
    if (candidate.state === 'closed') return { status: 'closed', ran };
    if (candidate.result.status === 'idle') return { status: 'idle', ran };
    ran += 1;
    recordAgentShiftOutcomeV1(
      candidate.shiftId,
      candidate.result.outcomeId,
      candidate.result.outcome,
      options.now(),
    );
    if (readAgentShiftVerdictV1(options.now()).state === 'closed') {
      return { status: 'closed', ran };
    }
  }
}

export function resetAgentShiftWindowForTestsV1(): void {
  recordedOutcomes.clear();
  snapshot = null;
  nextShiftId = 1;
  subscribers.clear();
}
