/**
 * Agent Run's wire ceilings, kept in a dependency-free leaf.
 *
 * `agentRunProtocol.ts` is the hub of the whole agent tool graph: it statically
 * imports every per-tool parser, the tool surface, and the capability catalog.
 * Durable-storage validators outside the agent surface (the interactive-run
 * checkpoint in `project/jobs/`) need only these four integers, and importing
 * them from the hub pinned ~60 kB of agent-only parsers into the precached
 * automation chunks. Declaring them here keeps one source of truth while
 * leaving the parser graph reachable solely from Agent Run's on-demand segment.
 *
 * `agentRunProtocol.ts` re-exports every constant below, so existing importers
 * are unaffected and must not be migrated en masse — only modules that would
 * otherwise drag the hub across a chunk boundary should import from here.
 */

export const MAX_AGENT_TURNS = 32;
export const MAX_AGENT_MUTATIONS = 8;
// Visual observations are provider-cost capacity, not document authority.
// Their ceiling intentionally does not track the mutation ceiling (ADR 0025).
export const MAX_AGENT_VISUAL_OBSERVATIONS = 24;
export const MAX_AGENT_JOURNAL_ENTRIES = 48;

/**
 * ADR 0026's separate per-run refund cap. The live decision module owns the
 * decision; this dependency-free copy lets wire and durable-journal readers
 * prove that an asserted ninth refund never creates authority. Its equality
 * with `MAX_AGENT_REFUNDED_ATTEMPTS` is compile-pinned in the repair tests.
 */
export const MAX_AGENT_ACCOUNTED_REPAIR_REFUNDS = 8;

/** Minimal caller-normalized facts needed to account for proven repair pairs. */
export interface AgentRunMutationAccountingRowV1 {
  /** A mutation-side-effect row. Skipped rows set both this and `skipped`. */
  readonly mutation: boolean;
  readonly skipped: boolean;
  /** Exact successful mutation semantics, including settlement where present. */
  readonly provenSuccessfulMutation: boolean;
  readonly revert: boolean;
  readonly repairMarker: boolean;
  readonly uncertain: boolean;
  readonly turn: number;
  readonly revisionBefore: number;
  readonly revisionAfter: number;
}

export interface AgentRunMutationAccountingV1 {
  /** Every non-skipped mutation row; append-only audit evidence. */
  readonly mutationReceipts: number;
  /** Successful, settled mutation rows, including successful reverts. */
  readonly provenMutationReceipts: number;
  /** Exact paired repair reverts carrying system-produced proof vocabulary. */
  readonly provenRepairReverts: number;
  /** Failed attempts refunded under ADR 0026's separate per-run cap. */
  readonly repairRefunds: number;
  /** Exact-looking repair reverts with no refundable attempt in this journal. */
  readonly unpairedRepairReverts: number;
  /** Current authority use after strict, capped repair-pair relief. */
  readonly mutationAuthorityCurrent: number;
  /** Historical prefix peak; safe for append-only durable monotonicity. */
  readonly mutationAuthorityPeak: number;
}

/**
 * Derives ADR 0026 authority accounting from an append-only journal.
 *
 * Every mutation is charged first. An exact successful repair-revert row is
 * itself exempt only when it cancels the immediately prior standing successful
 * attempt. The first eight such pairs also refund the failed attempt; after
 * that cap, the attempt remains charged while its exact proven revert remains
 * exempt. Non-mutating rows may intervene; another non-skipped mutation clears
 * the candidate. Ordinary/operator, leading/truncated, failed, and ambiguous
 * reverts remain charged. A malformed repair marker returns `null` so
 * trust-boundary callers reject it rather than interpreting it.
 */
export function deriveAgentRunMutationAccountingV1(
  journal: readonly AgentRunMutationAccountingRowV1[],
): Readonly<AgentRunMutationAccountingV1> | null {
  let mutationReceipts = 0;
  let provenMutationReceipts = 0;
  let provenRepairReverts = 0;
  let repairRefunds = 0;
  let unpairedRepairReverts = 0;
  let mutationAuthorityCurrent = 0;
  let mutationAuthorityPeak = 0;
  let candidateRevisionAfter: number | null = null;
  let candidateTurn: number | null = null;

  for (let index = 0; index < journal.length; index += 1) {
    const entry = journal[index]!;
    if (
      entry.repairMarker &&
      !(
        entry.mutation &&
        !entry.skipped &&
        entry.provenSuccessfulMutation &&
        entry.revert &&
        (entry.revisionAfter === entry.revisionBefore - 1 ||
          entry.revisionAfter === entry.revisionBefore + 1)
      )
    )
      return null;
    if (!entry.mutation || entry.skipped) continue;

    mutationReceipts += 1;
    if (entry.provenSuccessfulMutation) provenMutationReceipts += 1;

    // Uncertainty can burn more authority than one journal row represents.
    // Charge the row here and let a durable caller preserve its separately
    // witnessed conservative floor; uncertainty can never become a pair.
    if (entry.uncertain) {
      mutationAuthorityCurrent += 1;
      mutationAuthorityPeak = Math.max(
        mutationAuthorityPeak,
        mutationAuthorityCurrent,
      );
      candidateRevisionAfter = null;
      candidateTurn = null;
      continue;
    }

    mutationAuthorityCurrent += 1;
    if (entry.provenSuccessfulMutation && !entry.revert) {
      candidateRevisionAfter = entry.revisionAfter;
      candidateTurn = entry.turn;
    } else if (entry.provenSuccessfulMutation && entry.revert) {
      const paired =
        entry.repairMarker &&
        candidateRevisionAfter === entry.revisionBefore &&
        candidateTurn === entry.turn;
      if (paired) {
        // §0: an exact system-proven repair revert is not itself authority.
        mutationAuthorityCurrent -= 1;
        provenRepairReverts += 1;
        // ADR 0026 separately caps returning the failed attempt's unit.
        if (repairRefunds < MAX_AGENT_ACCOUNTED_REPAIR_REFUNDS) {
          mutationAuthorityCurrent -= 1;
          repairRefunds += 1;
        }
      } else if (entry.repairMarker) {
        unpairedRepairReverts += 1;
      }
      candidateRevisionAfter = null;
      candidateTurn = null;
    } else {
      candidateRevisionAfter = null;
      candidateTurn = null;
    }
    mutationAuthorityPeak = Math.max(
      mutationAuthorityPeak,
      mutationAuthorityCurrent,
    );
  }

  return Object.freeze({
    mutationReceipts,
    provenMutationReceipts,
    provenRepairReverts,
    repairRefunds,
    unpairedRepairReverts,
    mutationAuthorityCurrent,
    mutationAuthorityPeak,
  });
}
