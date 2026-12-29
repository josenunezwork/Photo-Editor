import { AUTOMATION_CORE_BUDGETS, digestCanonicalJson } from '@/lib/automation/core';
import {
  INTERACTIVE_RUN_CHECKPOINT_KIND,
  INTERACTIVE_RUN_CHECKPOINT_VERSION,
  MAX_INTERACTIVE_RUN_CHECKPOINT_BYTES,
  deriveInteractiveRunMutationAccountingV1,
  parseInteractiveRunCheckpointV1,
  type InteractiveRunCheckpointV1,
  type InteractiveRunJournalProjectionV1,
  type InteractiveRunMutationSettlementClass,
  type InteractiveRunReloadPhase,
} from './interactiveRunCheckpoint';

export interface TestInteractiveRunJournalProjectionInput {
  readonly sequence: number;
  readonly turn: number;
  readonly kind: InteractiveRunJournalProjectionV1['kind'];
  readonly operationCode: string;
  readonly outcome: InteractiveRunJournalProjectionV1['outcome'];
  readonly sideEffect: InteractiveRunJournalProjectionV1['sideEffect'];
  readonly revisionBefore: number;
  readonly revisionAfter: number;
  readonly summaryCode: string;
  readonly errorCode: string | null;
  readonly settlement: InteractiveRunMutationSettlementClass;
}

export interface TestInteractiveRunCheckpointInput {
  readonly digests: InteractiveRunCheckpointV1['digests'];
  readonly cursor: Readonly<{ readonly nextTurn: number; readonly nextPlanStep: number }>;
  readonly counters: Readonly<{
    readonly turns: number;
    readonly mutationAuthorityConsumed: number;
    readonly visualObservations: number;
    readonly externalEffectsInitiated: number;
  }>;
  readonly reloadPhase: InteractiveRunReloadPhase;
  readonly journal: readonly InteractiveRunJournalProjectionV1[];
}

const RECEIPT_BUDGET = Object.freeze({ maxDepth: 3, maxNodes: 32, maxStringCodeUnits: 512, maxUtf8Bytes: 2_048 });
const CHECKPOINT_BUDGET = Object.freeze({
  maxDepth: 6,
  maxNodes: 512,
  maxStringCodeUnits: 16_384,
  maxUtf8Bytes: MAX_INTERACTIVE_RUN_CHECKPOINT_BYTES,
});

/** Signs a raw receipt for parser/database/UI tests (does not validate semantics; the parser does). */
export async function signTestInteractiveRunJournalProjectionV1(
  input: TestInteractiveRunJournalProjectionInput,
): Promise<Readonly<InteractiveRunJournalProjectionV1>> {
  const receiptDigest = await digestCanonicalJson(input, RECEIPT_BUDGET, {
    domain: 'gimpshop/interactive-run-journal/v1',
  });
  return Object.freeze({ ...input, receiptDigest });
}

/** Builds a signed checkpoint and runs it through `parseInteractiveRunCheckpointV1`. */
export async function buildTestInteractiveRunCheckpointV1(
  input: TestInteractiveRunCheckpointInput,
): Promise<Readonly<InteractiveRunCheckpointV1> | null> {
  const { digests, cursor, counters, reloadPhase, journal } = input;
  const accounting = deriveInteractiveRunMutationAccountingV1(journal);
  const provenMutations = accounting?.provenMutationReceipts ?? 0;
  const uncertain = journal.some((entry) => entry.settlement === 'outcome-uncertain');
  const mutationDigests = journal
    .filter((entry) => entry.sideEffect === 'mutation')
    .map((entry) => entry.receiptDigest);
  const proofDigest = mutationDigests.length === 0
    ? null
    : await digestCanonicalJson(mutationDigests, AUTOMATION_CORE_BUDGETS.parser, {
      domain: 'gimpshop/interactive-run-mutation-settlement/v1',
    });
  const lastEntry = journal[journal.length - 1];
  const body = {
    version: INTERACTIVE_RUN_CHECKPOINT_VERSION,
    kind: INTERACTIVE_RUN_CHECKPOINT_KIND,
    digests,
    cursor: { nextTurn: cursor.nextTurn, nextPlanStep: cursor.nextPlanStep, nextJournalSequence: journal.length },
    counters: {
      turns: counters.turns,
      mutationAuthorityConsumed: counters.mutationAuthorityConsumed,
      provenMutations,
      visualObservations: counters.visualObservations,
      externalEffectsInitiated: counters.externalEffectsInitiated,
    },
    mutationSettlement: {
      proofClass: uncertain ? 'mutation-outcome-uncertain' : mutationDigests.length > 0 ? 'revision-chain-proven' : 'no-mutation-recorded',
      settledMutations: provenMutations,
      lastKnownRevision: lastEntry?.revisionAfter ?? null,
      proofDigest,
    },
    reload: { phase: reloadPhase, executionAuthority: 'none' as const, uncertainQuarantine: uncertain },
    journal,
  };
  let checkpointDigest: string;
  try {
    checkpointDigest = await digestCanonicalJson(body, CHECKPOINT_BUDGET, {
      domain: 'gimpshop/interactive-run-checkpoint/v1',
    });
  } catch {
    return null;
  }
  return parseInteractiveRunCheckpointV1({ ...body, checkpointDigest });
}
