import type { InteractiveRunJobSnapshot } from '@/lib/automation/project/jobs/database';
import type { InteractiveRunCheckpointV1, InteractiveRunJournalProjectionV1 } from '@/lib/automation/project/jobs/interactiveRunCheckpoint';

export interface InteractiveRunCheckpointJournalRow {
  readonly sequence: number;
  readonly turn: number;
  readonly kind: InteractiveRunJournalProjectionV1['kind'];
  readonly operationCode: string;
  readonly outcome: InteractiveRunJournalProjectionV1['outcome'];
  readonly revisionBefore: number;
  readonly revisionAfter: number;
  readonly summaryCode: string;
  readonly errorCode: string | null;
  readonly settlement: InteractiveRunJournalProjectionV1['settlement'];
}

/** Captured redacted facts; no native job, source locator or execution capability is retained. */
export interface InteractiveRunCheckpointReviewSnapshot {
  readonly jobId: string;
  readonly updatedAt: number;
  readonly capturedAt: number;
  readonly checkpointDigest: string;
  readonly turns: number;
  readonly mutationAuthorityConsumed: number;
  readonly provenMutationReceipts: number;
  readonly visualObservations: number;
  readonly reloadPhase: InteractiveRunCheckpointV1['reload']['phase'];
  readonly uncertainQuarantine: boolean;
  readonly canOpenRecovery: boolean;
  readonly journal: readonly InteractiveRunCheckpointJournalRow[];
}

export function interactiveRunCheckpointCanOpenRecovery(run: InteractiveRunJobSnapshot): boolean {
  return run.job.plan.kind === 'interactive-agent-run-v1' && run.job.status === 'paused'
    && run.checkpoint.reload.phase !== 'recovery-required'
    && !run.checkpoint.reload.uncertainQuarantine
    && run.checkpoint.mutationSettlement.proofClass !== 'mutation-outcome-uncertain'
    && !run.checkpoint.journal.some((entry) => entry.settlement === 'outcome-uncertain');
}

export function interactiveRunCheckpointJournalNeedsReview(row: InteractiveRunCheckpointJournalRow): boolean {
  return row.outcome !== 'ok' || row.settlement === 'outcome-uncertain';
}

/** Projects an already validated pair without importing checkpoint parsing or Agent Run presentation. */
export function projectInteractiveRunCheckpointReview(
  run: InteractiveRunJobSnapshot,
  jobId: string,
  capturedAt: number,
): InteractiveRunCheckpointReviewSnapshot | null {
  if (run.job.id !== jobId || run.job.plan.kind !== 'interactive-agent-run-v1'
    || run.checkpoint.journal.length > 48) return null;
  const checkpoint = run.checkpoint;
  const journal = checkpoint.journal.map((entry) => Object.freeze({
    sequence: entry.sequence, turn: entry.turn, kind: entry.kind, operationCode: entry.operationCode,
    outcome: entry.outcome, revisionBefore: entry.revisionBefore,
    revisionAfter: entry.revisionAfter, summaryCode: entry.summaryCode, errorCode: entry.errorCode,
    settlement: entry.settlement,
  }));
  return Object.freeze({
    jobId, updatedAt: run.job.updatedAt, capturedAt, checkpointDigest: checkpoint.checkpointDigest,
    turns: checkpoint.counters.turns,
    mutationAuthorityConsumed: checkpoint.counters.mutationAuthorityConsumed,
    provenMutationReceipts: checkpoint.counters.provenMutations,
    visualObservations: checkpoint.counters.visualObservations,
    reloadPhase: checkpoint.reload.phase, uncertainQuarantine: checkpoint.reload.uncertainQuarantine,
    canOpenRecovery: interactiveRunCheckpointCanOpenRecovery(run), journal: Object.freeze(journal),
  });
}
