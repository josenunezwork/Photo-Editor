import type { AgentJournalEntryV1 } from '@/lib/automation/agent/agentRunProtocol';

import type { TimelineEntry } from './types';

/**
 * AX12 — the away digest: a catch-up over the run's own bounded journal.
 *
 * Pure: no React, no DOM, no clock, no I/O. **It is a projection, not state
 * and not authority.** It reads; it holds nothing; it decides nothing. The
 * only mutable thing in the whole feature is `watermarkTurn`, which is one
 * number in component state, never persisted, never sent anywhere, and never
 * an input to any policy, gate, or budget. Every count below restates journal
 * entries the run already produced and that remain fully visible in the step
 * journal underneath.
 *
 * `truncated` is mandatory and load-bearing. The journal is capped
 * (`MAX_AGENT_JOURNAL_ENTRIES`), so a long run drops its oldest steps — a
 * digest that silently summarised a truncated record would be the exact
 * defect this module exists to remove. When the journal is at capacity, the
 * digest carries a line saying the record holds only the most recent steps.
 *
 * `summaryCode` and `errorCode` are open `string`s on the in-memory journal
 * (the closed unions are enforced only at the wire parser), so they are
 * compared and looked up here, never used to index an exhaustive record: a
 * code this module does not know contributes to the generic outcome counts
 * and produces no sentence.
 */
export interface AgentRunAwayDigestInputV1 {
  /** The newest journal turn already seen; `0` means "seen nothing". */
  readonly watermarkTurn: number;
  readonly journal: readonly AgentJournalEntryV1[];
  /** Used only for its status codes — the newest failure receipt, if any. */
  readonly timeline: readonly TimelineEntry[];
  /** The journal's cap, so the truncation claim tracks the real constant. */
  readonly journalCapacity: number;
}

export interface AgentRunAwayDigestV1 {
  /** The watermark this digest was computed against. */
  readonly sinceTurn: number;
  /** First and newest journal turns past the watermark. */
  readonly firstTurn: number;
  readonly latestTurn: number;
  /** Distinct turns past the watermark. */
  readonly turns: number;
  /** Mutations with an `ok` outcome. */
  readonly appliedMutations: number;
  readonly failedSteps: number;
  readonly rejectedSteps: number;
  /** Visual observations, whatever their outcome. */
  readonly observations: number;
  /** Proven reverted repair attempts (`repair-attempt-reverted`). */
  readonly reverted: number;
  /**
   * The newest failed timeline receipt past the watermark, as its status
   * code — rendered through the pinned `statusMessage` table, never as a
   * sentence invented here.
   */
  readonly latestFailureCode: string | null;
  /** One closed sentence per non-zero count, truncation notice last. */
  readonly lines: readonly string[];
  /** True when the bounded journal is at capacity and has dropped steps. */
  readonly truncated: boolean;
}

/**
 * The digest for one snapshot, or `null` when nothing happened past the
 * watermark — a `null` renders nothing at all.
 */
export function agentRunAwayDigestV1(
  input: AgentRunAwayDigestInputV1,
): AgentRunAwayDigestV1 | null {
  const unseen = input.journal.filter(
    (entry) => entry.turn > input.watermarkTurn,
  );
  if (unseen.length === 0) return null;

  let firstTurn = Number.POSITIVE_INFINITY;
  let latestTurn = 0;
  const turns = new Set<number>();
  let appliedMutations = 0;
  let failedSteps = 0;
  let rejectedSteps = 0;
  let observations = 0;
  let reverted = 0;
  for (const entry of unseen) {
    turns.add(entry.turn);
    firstTurn = Math.min(firstTurn, entry.turn);
    latestTurn = Math.max(latestTurn, entry.turn);
    if (entry.sideEffect === 'mutation' && entry.outcome === 'ok')
      appliedMutations += 1;
    if (entry.outcome === 'failed') failedSteps += 1;
    if (entry.outcome === 'rejected') rejectedSteps += 1;
    if (entry.sideEffect === 'visual-observation') observations += 1;
    if (entry.summaryCode === 'repair-attempt-reverted') reverted += 1;
  }

  let latestFailureCode: string | null = null;
  for (const entry of input.timeline) {
    if (entry.outcome === 'failed' && entry.turn > input.watermarkTurn)
      latestFailureCode = entry.code;
  }

  const truncated = input.journal.length >= input.journalCapacity;
  const lines: string[] = [];
  if (appliedMutations > 0)
    lines.push(
      `${appliedMutations} ${
        appliedMutations === 1 ? 'edit' : 'edits'
      } applied to the document.`,
    );
  if (reverted > 0)
    lines.push(
      `${reverted} ${
        reverted === 1 ? 'attempt' : 'attempts'
      } proven undone, with the edit allowance returned.`,
    );
  if (failedSteps > 0)
    lines.push(`${failedSteps} ${failedSteps === 1 ? 'step' : 'steps'} failed.`);
  if (rejectedSteps > 0)
    lines.push(
      `${rejectedSteps} ${
        rejectedSteps === 1 ? 'step' : 'steps'
      } stopped safely.`,
    );
  if (observations > 0)
    lines.push(
      `${observations} visual ${
        observations === 1 ? 'check' : 'checks'
      } of the document.`,
    );
  // Derived from the computed flag, not recomputed, so the flag and the
  // rendered claim cannot disagree.
  if (truncated)
    lines.push(
      `This catch-up reads the run's bounded journal, which holds only the most recent ${input.journalCapacity} steps; older steps have left it.`,
    );

  return Object.freeze({
    sinceTurn: input.watermarkTurn,
    firstTurn,
    latestTurn,
    turns: turns.size,
    appliedMutations,
    failedSteps,
    rejectedSteps,
    observations,
    reverted,
    latestFailureCode,
    lines,
    truncated,
  });
}
