import {
  AGENT_RUN_ID_PATTERN,
  AGENT_TOOL_NAMES,
  MAX_AGENT_MUTATIONS,
  type AgentJournalEntryV1,
} from './agentRunProtocol';

/**
 * Run rewind planner: the pure proof that one terminal Interactive Agent Run
 * can be returned exactly to any checkpoint in its own proven mutation ledger,
 * by pressing native Undo once per mutation after that checkpoint, without
 * eating a single human edit.
 *
 * Checkpoints are indices into the existing ledger, not new snapshots: for a
 * proven ledger `m[0…N-1]`, checkpoint `i ∈ [0…N-1]` is "the document after the
 * first `i` mutations" and costs `N - i` presses. `i = 0` is the whole-run
 * rollback this module shipped in IMP15 lane A, and it is literally the same
 * code path — `planAgentRunRollbackV1(input)` is `planAgentRunRewindV1(input, 0)`
 * and its output is unchanged. `i = N` is the current state and refuses rather
 * than plan a zero-step no-op.
 *
 * This module is DOM-free, React-free, store-free, and I/O-free. It consumes
 * only plain data the workspace derives from the same bounded journal the run
 * receipt is built from, plus the document identity fence the workspace
 * witnesses at each proven commit (mirroring the epoch/generation identity
 * notions of `agentProcedureDocumentEpochV2.ts` and the exact-object fences of
 * `agentMutationCheckpoint.ts`). Every uncertain state resolves to a coded
 * refusal from the closed vocabulary below — never a guess, never a repair.
 *
 * ## What is persisted, and what is not (IMP18 lane D)
 * The live rewind proof still lives in in-tab component memory: the exact
 * document object, the epoch snapshot, and the native History stack are never
 * serializable. What IS persisted, in the local-only IndexedDB run-history row
 * and nowhere else (`agentRunRewindLedger.ts` owns the codec), is exactly:
 * a per-page-session nonce; the run's bounded document id; the integer
 * publication generation returned by `agentRunDocumentGeneration`; per
 * checkpoint an action id, a closed-vocabulary tool name, two revision
 * integers, and a locally minted `agent-history-<n>` command id; the undo-stack
 * depth observed after the run's first proven mutation; and the index this run
 * has already been rewound to.
 *
 * Nothing else. **Not** persisted: goal text, pixels, layer or file paths,
 * command labels, provider output, `intent`, `expectation`, receipts, or any
 * document object. Nothing here is placed in a provider request, a companion
 * POST, any fetch, or `AgentRunReceiptV1` — receipt redaction is untouched, and
 * no plan or outcome carries goal text, identifiers beyond the journal's
 * existing bounded fields, paths, pixels, or model narration.
 *
 * A rehydrated proof is deliberately WEAKER than a witnessed one and is typed
 * as such: it cannot compare object identity, so it stands on page-session
 * equality, generation equality, revision equality, and minted-command-id
 * equality instead. It is never silently upgraded to a witnessed proof.
 *
 * Deliberately out of scope (refuse rather than approximate):
 * - **cross-document rewind** — a different document id refuses outright;
 * - **rewind across a page reload** — `Command` is a closure over GPU
 *   resources and is never serialized, so a reloaded page has an empty undo
 *   stack and an empty command-id map; the persisted ledger refuses with
 *   `checkpoint-ledger-foreign-session` (new page session) or
 *   `checkpoint-ledger-unproven` (no live command matches), never acts;
 * - **rewind of a run whose native commands have left History** —
 *   `history-shallower-than-run`, unchanged;
 * - **rewind that would eat a foreign command** — anything committed after the
 *   run's last proven mutation still refuses the whole offer with
 *   `foreign-commands-after-run`, at every index including partial ones;
 * - **any capture, snapshot, or copy of pixels** — rewind adds no new bytes to
 *   the document model; it only presses native Undo.
 */

export const AGENT_RUN_ROLLBACK_VERSION = 'agent-run-rollback-v1' as const;

/** Revisions share the run protocol's bounded non-negative integer domain. */
const MAX_REVISION = 2 ** 31 - 1;
const MAX_HISTORY_DEPTH = 2 ** 31 - 1;

export type AgentRunRollbackRefusalCodeV1 =
  | 'no-proven-mutations'
  | 'document-identity-changed'
  | 'document-epoch-changed'
  | 'document-generation-changed'
  | 'revision-mismatch'
  | 'history-shallower-than-run'
  | 'foreign-commands-after-run'
  | 'journal-not-contiguous'
  | 'run-not-terminal'
  | 'run-fence-unproven'
  | 'ledger-malformed'
  // IMP18 lane D — step-level rewind.
  | 'checkpoint-index-out-of-range'
  | 'rewind-target-is-current'
  | 'checkpoint-ledger-foreign-session'
  | 'checkpoint-ledger-unproven';

/** Exhaustive local copy for every refusal; no fallback branch exists. */
export const AGENT_RUN_ROLLBACK_REFUSAL_COPY: Readonly<
  Record<AgentRunRollbackRefusalCodeV1, string>
> = Object.freeze({
  'no-proven-mutations':
    'This run committed no proven changes, so there is nothing to roll back.',
  'document-identity-changed':
    'The current document is not the document this run edited, so rollback is unavailable.',
  'document-epoch-changed':
    'The document was replaced or restored since this run’s last proven change, so rollback is unavailable. Use History to review changes.',
  'document-generation-changed':
    'The document object changed since this run’s last proven change, so rollback is unavailable. Use History to review changes.',
  'revision-mismatch':
    'The document moved past this run’s last proven change, so rollback is unavailable. Use History to review changes.',
  'history-shallower-than-run':
    'History no longer holds every command this run committed, so a full rollback cannot be proven.',
  'foreign-commands-after-run':
    'Edits were committed after this run’s last proven change. Rolling back would also undo them, so rollback is unavailable; use History instead.',
  'journal-not-contiguous':
    'This run’s change journal is not one contiguous chain of proven changes, so an exact rollback cannot be proven.',
  'run-not-terminal': 'Rollback becomes available after the run ends.',
  'run-fence-unproven':
    'This run’s document fence was never proven, so an exact rollback cannot be offered.',
  'ledger-malformed':
    'The rollback evidence for this run could not be read. Nothing was undone.',
  // IMP18 lane D — step-level rewind.
  'checkpoint-index-out-of-range':
    'That checkpoint is not one of this run’s proven changes, so nothing can be rewound to it. Use History to review changes.',
  'rewind-target-is-current':
    'The document is already at this checkpoint, so there is nothing to undo.',
  'checkpoint-ledger-foreign-session':
    'This run’s rewind evidence belongs to an earlier page session, so it cannot be proven here. Use History to review changes.',
  'checkpoint-ledger-unproven':
    'This run’s changes are no longer the ones History would undo, so a rewind cannot be proven. Use History to review changes.',
});

/** One proven committed mutation, derived from the bounded run journal. */
export interface AgentRunRollbackMutationV1 {
  readonly actionId: string;
  readonly revisionBefore: number;
  readonly revisionAfter: number;
  readonly tool: string;
  readonly sideEffect: 'mutation';
}

/**
 * The document identity fence, mirroring what the V2 procedure boundary and
 * the mutation checkpoint already fence on: the bounded document id, the
 * eagerly counted publication epoch (closes A→B→A), and the id-scoped
 * publication generation of `agentRunDocumentWitness`.
 */
export interface AgentRunRollbackDocumentFenceV1 {
  readonly documentId: string;
  readonly epoch: number;
  readonly generation: number;
}

/** The run-side fence and journal anchors, witnessed at proven commits. */
export interface AgentRunRollbackRunContextV1 {
  readonly fence: AgentRunRollbackDocumentFenceV1;
  readonly firstMutationActionId: string;
  readonly lastMutationActionId: string;
}

/** The current document identity and revision, read at plan time. */
export interface AgentRunRollbackCurrentStateV1 {
  readonly fence: AgentRunRollbackDocumentFenceV1;
  readonly revision: number;
}

/**
 * A bounded description of the current native History stack, supplied by the
 * caller; the planner never reads a store. `commandsAboveFirstRunMutation`
 * counts undoable commands stacked above the run's first proven mutation and
 * may be negative when history retention trimmed the run's own commands.
 */
export interface AgentRunRollbackHistoryViewV1 {
  readonly totalDepth: number;
  readonly undoableCommandCount: number;
  readonly commandsAboveFirstRunMutation: number;
}

export const AGENT_RUN_ROLLBACK_STAGES = [
  'idle',
  'preparing-preview',
  'awaiting-consent',
  'requesting',
  'executing',
  'paused',
  'finished',
  'stopped',
] as const;
export type AgentRunRollbackStageV1 = (typeof AGENT_RUN_ROLLBACK_STAGES)[number];
const TERMINAL_STAGES: readonly AgentRunRollbackStageV1[] = Object.freeze([
  'finished',
  'stopped',
]);

export interface AgentRunRollbackInputV1 {
  readonly ledger: readonly AgentRunRollbackMutationV1[];
  /** `null` means the run's fence was never proven; the plan refuses. */
  readonly run: AgentRunRollbackRunContextV1 | null;
  readonly current: AgentRunRollbackCurrentStateV1;
  readonly runStage: AgentRunRollbackStageV1;
  readonly history: AgentRunRollbackHistoryViewV1;
}

/**
 * `mutationCount` and `actionIds` describe exactly the proven mutations this
 * plan would remove — the ledger suffix above the target checkpoint — so the
 * confirmation copy can never overstate what a press does. At checkpoint `0`
 * that suffix is the whole run, so the whole-run rollback plan is byte-for-byte
 * what it was before IMP18 lane D. The plan carries no checkpoint index: the
 * caller holds the index it asked for and the executing port re-plans with that
 * same index, so a plan can never be executed at a different granularity than
 * the one it was reviewed at.
 */
export type AgentRunRollbackPlanV1 =
  | Readonly<{
      status: 'available';
      undoSteps: number;
      fromRevision: number;
      toRevision: number;
      mutationCount: number;
      actionIds: readonly string[];
    }>
  | Readonly<{ status: 'unavailable'; reason: AgentRunRollbackRefusalCodeV1 }>;

/**
 * Extracts the committed-mutation ledger from the bounded run journal: every
 * non-skipped mutation receipt with a proven `ok` outcome, in journal order.
 * Entries for `gimpshop.revert_last_agent_change` are intentionally retained
 * so the planner can refuse them explicitly (an in-run revert consumed a
 * native command instead of adding one, so undo counting no longer maps 1:1).
 */
export function deriveAgentRunRollbackLedgerV1(
  journal: readonly AgentJournalEntryV1[],
): readonly AgentRunRollbackMutationV1[] {
  const ledger: AgentRunRollbackMutationV1[] = [];
  for (const entry of journal) {
    if (entry.sideEffect !== 'mutation' || entry.outcome !== 'ok') continue;
    ledger.push(
      Object.freeze({
        actionId: entry.actionId,
        revisionBefore: entry.revisionBefore,
        revisionAfter: entry.revisionAfter,
        tool: entry.tool,
        sideEffect: 'mutation' as const,
      }),
    );
  }
  return Object.freeze(ledger);
}

function refuse(reason: AgentRunRollbackRefusalCodeV1): AgentRunRollbackPlanV1 {
  return Object.freeze({ status: 'unavailable' as const, reason });
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isBoundedInt(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
}

function isValidFence(value: unknown): value is AgentRunRollbackDocumentFenceV1 {
  if (!isPlainRecord(value) || Object.keys(value).length !== 3) return false;
  return (
    typeof value.documentId === 'string' &&
    isBoundedInt(value.epoch, 0, Number.MAX_SAFE_INTEGER) &&
    isBoundedInt(value.generation, 0, Number.MAX_SAFE_INTEGER)
  );
}

function isValidLedgerEntry(value: unknown): value is AgentRunRollbackMutationV1 {
  if (!isPlainRecord(value) || Object.keys(value).length !== 5) return false;
  return (
    typeof value.actionId === 'string' &&
    AGENT_RUN_ID_PATTERN.test(value.actionId) &&
    isBoundedInt(value.revisionBefore, 0, MAX_REVISION) &&
    isBoundedInt(value.revisionAfter, 0, MAX_REVISION) &&
    typeof value.tool === 'string' &&
    (AGENT_TOOL_NAMES as readonly string[]).includes(value.tool) &&
    value.sideEffect === 'mutation'
  );
}

/**
 * Structural admission for the whole input. Anything that is not exactly the
 * documented plain-data shape reads as `ledger-malformed`; the semantic
 * refusals below assume this gate has passed.
 */
function validateInputShape(input: AgentRunRollbackInputV1): boolean {
  const raw: unknown = input;
  if (!isPlainRecord(raw) || Object.keys(raw).length !== 5) return false;
  const { ledger, run, current, runStage, history } = raw;
  if (!Array.isArray(ledger) || ledger.length > MAX_AGENT_MUTATIONS) return false;
  if (!ledger.every(isValidLedgerEntry)) return false;
  const actionIds = new Set((ledger as readonly AgentRunRollbackMutationV1[]).map((entry) => entry.actionId));
  if (actionIds.size !== ledger.length) return false;
  if (run !== null) {
    if (!isPlainRecord(run) || Object.keys(run).length !== 3) return false;
    if (
      !isValidFence(run.fence) ||
      typeof run.firstMutationActionId !== 'string' ||
      !AGENT_RUN_ID_PATTERN.test(run.firstMutationActionId) ||
      typeof run.lastMutationActionId !== 'string' ||
      !AGENT_RUN_ID_PATTERN.test(run.lastMutationActionId)
    )
      return false;
    if (run.fence.documentId.length === 0 || !AGENT_RUN_ID_PATTERN.test(run.fence.documentId)) return false;
  }
  if (!isPlainRecord(current) || Object.keys(current).length !== 2) return false;
  if (!isValidFence(current.fence) || !isBoundedInt(current.revision, -1, MAX_REVISION)) return false;
  if (typeof runStage !== 'string' || !(AGENT_RUN_ROLLBACK_STAGES as readonly string[]).includes(runStage))
    return false;
  if (!isPlainRecord(history) || Object.keys(history).length !== 3) return false;
  if (
    !isBoundedInt(history.totalDepth, 0, MAX_HISTORY_DEPTH) ||
    !isBoundedInt(history.undoableCommandCount, 0, MAX_HISTORY_DEPTH) ||
    !isBoundedInt(history.commandsAboveFirstRunMutation, -MAX_HISTORY_DEPTH, MAX_HISTORY_DEPTH)
  )
    return false;
  return history.undoableCommandCount <= history.totalDepth;
}

/**
 * Plans one rewind of a terminal run to `targetCheckpointIndex`, or refuses
 * with a coded reason. Checkpoint `i` is "the document after the first `i`
 * proven mutations"; the plan presses native Undo `N - i` times.
 *
 * Deterministic and total: identical inputs produce identical frozen outputs,
 * and malformed input of any kind — including values that lie about their
 * static types, and an index that is not a bounded integer — returns a coded
 * refusal instead of throwing.
 */
export function planAgentRunRewindV1(
  input: AgentRunRollbackInputV1,
  targetCheckpointIndex: number,
): AgentRunRollbackPlanV1 {
  try {
    return planValidated(input, targetCheckpointIndex);
  } catch {
    return refuse('ledger-malformed');
  }
}

/**
 * Plans one whole-run rollback, or refuses with a coded reason. This is
 * literally {@link planAgentRunRewindV1} at checkpoint `0` — one planner, one
 * port, one control — retained as the named whole-run entry point.
 */
export function planAgentRunRollbackV1(
  input: AgentRunRollbackInputV1,
): AgentRunRollbackPlanV1 {
  return planAgentRunRewindV1(input, 0);
}

function planValidated(
  input: AgentRunRollbackInputV1,
  targetCheckpointIndex: number,
): AgentRunRollbackPlanV1 {
  if (!validateInputShape(input)) return refuse('ledger-malformed');
  const { ledger, run, current, runStage, history } = input;

  // An index that is not a bounded integer is out of range, never coerced.
  if (!isBoundedInt(targetCheckpointIndex, 0, MAX_AGENT_MUTATIONS))
    return refuse('checkpoint-index-out-of-range');

  if (ledger.length === 0) return refuse('no-proven-mutations');
  if (targetCheckpointIndex > ledger.length) return refuse('checkpoint-index-out-of-range');
  // Checkpoint N is where the document already is; a zero-step "rewind" would
  // be an offer that does nothing, so it refuses with its own code instead.
  if (targetCheckpointIndex === ledger.length) return refuse('rewind-target-is-current');

  // The proven mutations must form one contiguous ascending revision chain,
  // each committing exactly one revision. An in-run revert consumed a native
  // command instead of pushing one, so its presence also breaks the 1:1
  // undo-step mapping regardless of its revision arithmetic.
  for (let index = 0; index < ledger.length; index += 1) {
    const entry = ledger[index]!;
    if (entry.tool === 'gimpshop.revert_last_agent_change')
      return refuse('journal-not-contiguous');
    if (entry.revisionAfter !== entry.revisionBefore + 1)
      return refuse('journal-not-contiguous');
    if (index > 0 && ledger[index - 1]!.revisionAfter !== entry.revisionBefore)
      return refuse('journal-not-contiguous');
  }

  if (run === null) return refuse('run-fence-unproven');

  const first = ledger[0]!;
  const last = ledger[ledger.length - 1]!;
  // A bounded journal may evict its oldest entries; a fence captured for a
  // different first or last mutation proves the visible ledger is not the
  // whole run, so an "exact" rollback would silently be a partial one.
  if (run.firstMutationActionId !== first.actionId || run.lastMutationActionId !== last.actionId)
    return refuse('journal-not-contiguous');

  if (!TERMINAL_STAGES.includes(runStage)) return refuse('run-not-terminal');

  if (current.fence.documentId !== run.fence.documentId)
    return refuse('document-identity-changed');
  if (current.revision !== last.revisionAfter) return refuse('revision-mismatch');

  // Two different depth numbers, deliberately NOT collapsed into one:
  //
  // - the run's own commands must ALL still be on the undo stack, and nothing
  //   foreign may sit above them, or the anchor/identity proof means nothing.
  //   Those checks stay against the full `runMutationCount` at every index,
  //   including partial ones. A rewind that reaches only part of the run still
  //   needs the whole run's commands accounted for to know what it is undoing.
  // - only the PRESS count is index-dependent: `undoSteps = N - i`.
  const runMutationCount = ledger.length;
  if (history.undoableCommandCount < runMutationCount)
    return refuse('history-shallower-than-run');
  if (history.commandsAboveFirstRunMutation > history.undoableCommandCount - 1)
    return refuse('history-shallower-than-run');
  if (history.commandsAboveFirstRunMutation < runMutationCount - 1)
    return refuse('history-shallower-than-run');
  // The single most important refusal: anything committed after the run's
  // last proven mutation would be silently eaten by an undo of any depth.
  if (history.commandsAboveFirstRunMutation > runMutationCount - 1)
    return refuse('foreign-commands-after-run');

  if (current.fence.epoch !== run.fence.epoch) return refuse('document-epoch-changed');
  if (current.fence.generation !== run.fence.generation)
    return refuse('document-generation-changed');

  const removed = ledger.slice(targetCheckpointIndex);
  const undoSteps = removed.length;
  const toRevision =
    targetCheckpointIndex === 0
      ? first.revisionBefore
      : ledger[targetCheckpointIndex - 1]!.revisionAfter;

  return Object.freeze({
    status: 'available' as const,
    undoSteps,
    fromRevision: last.revisionAfter,
    toRevision,
    mutationCount: undoSteps,
    actionIds: Object.freeze(removed.map((entry) => entry.actionId)),
  });
}

export type AgentRunRollbackUnverifiedCodeV1 =
  | 'undo-interrupted'
  | 'document-missing'
  | 'document-identity-changed'
  | 'revision-not-restored';

/** Needs-attention copy: an unverified rollback must never read as success. */
export const AGENT_RUN_ROLLBACK_UNVERIFIED_COPY: Readonly<
  Record<AgentRunRollbackUnverifiedCodeV1, string>
> = Object.freeze({
  'undo-interrupted':
    'Not every change could be proven undone. Review History before continuing.',
  'document-missing':
    'The document could not be read after the rollback. Review History before continuing.',
  'document-identity-changed':
    'A different document was observed after the rollback. Review History before continuing.',
  'revision-not-restored':
    'The document did not return to the expected revision. Review History and settle it with Undo or Redo.',
});

/** Click-time refusals the executing port can add on top of the plan set. */
export type AgentRunRollbackExecutionRefusalCodeV1 =
  | AgentRunRollbackRefusalCodeV1
  | 'execution-owner-active'
  | 'plan-divergence';

export const AGENT_RUN_ROLLBACK_EXECUTION_REFUSAL_COPY: Readonly<
  Record<AgentRunRollbackExecutionRefusalCodeV1, string>
> = Object.freeze({
  ...AGENT_RUN_ROLLBACK_REFUSAL_COPY,
  'execution-owner-active':
    'Another run or procedure currently owns execution. Wait for it to settle, then review the rollback again.',
  'plan-divergence':
    'The document or History changed between review and confirmation. Nothing was undone.',
});

export type AgentRunRollbackOutcomeV1 =
  | Readonly<{ status: 'rolled-back'; undoSteps: number; toRevision: number }>
  | Readonly<{
      status: 'rollback-unverified';
      code: AgentRunRollbackUnverifiedCodeV1;
      undoStepsTaken: number;
      observedRevision: number | null;
    }>
  | Readonly<{ status: 'refused'; reason: AgentRunRollbackExecutionRefusalCodeV1 }>;

/**
 * Classifies a finished rollback attempt from what the caller re-read after
 * executing. Success requires the exact planned step count, the fenced
 * document id, and the exact `toRevision`; every other observation is a
 * distinct needs-attention state, never a success and never a retry.
 */
export function settleAgentRunRollbackOutcomeV1(
  plan: Extract<AgentRunRollbackPlanV1, { status: 'available' }>,
  observed: Readonly<{
    undoStepsTaken: number;
    documentId: string | null;
    revision: number | null;
    expectedDocumentId: string;
  }>,
): Extract<AgentRunRollbackOutcomeV1, { status: 'rolled-back' | 'rollback-unverified' }> {
  const unverified = (code: AgentRunRollbackUnverifiedCodeV1) =>
    Object.freeze({
      status: 'rollback-unverified' as const,
      code,
      undoStepsTaken: observed.undoStepsTaken,
      observedRevision: observed.revision,
    });
  if (observed.undoStepsTaken !== plan.undoSteps) return unverified('undo-interrupted');
  if (observed.documentId === null || observed.revision === null)
    return unverified('document-missing');
  if (observed.documentId !== observed.expectedDocumentId)
    return unverified('document-identity-changed');
  if (observed.revision !== plan.toRevision) return unverified('revision-not-restored');
  return Object.freeze({
    status: 'rolled-back' as const,
    undoSteps: plan.undoSteps,
    toRevision: plan.toRevision,
  });
}
