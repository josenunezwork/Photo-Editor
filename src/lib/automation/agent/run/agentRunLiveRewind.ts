/**
 * CR4 (`.codex/cr4-undo-is-the-consent.md` § 3.10) — the live Instant rewind
 * proof.
 *
 * Ordinary run rollback is deliberately terminal-only: `agentRunRollback.ts`
 * refuses every non-terminal stage with `run-not-terminal`, and this module
 * does not weaken that by a boolean, an option, or a shared code path. It adds
 * a *separate, stricter* proof for the one posture that has earned it — a
 * paused Instant session with a durable restore point behind it — and it is
 * stricter on exactly the three axes the terminal planner cannot cover for a
 * live run:
 *
 *  1. **Command identity, not depth.** The terminal planner counts undo-stack
 *     depth and compares a document id. That is enough once nothing else can
 *     commit; it is not enough while a run is live, because a same-depth stack
 *     can hold different commands. Every command in the suffix must carry the
 *     provenance a commit witness wrote for *this* child window, and its
 *     opaque history id and action id must both match the mark being removed.
 *  2. **An empty redo stack.** The terminal planner has no redo notion at all.
 *     A non-empty redo stack means the operator has already been moving
 *     through History by hand, and an agent rewind on top of that would remove
 *     commands the person is in the middle of reasoning about.
 *  3. **Per-step re-admission.** The plan is display state. Execution asks
 *     again, for each single native undo, whether the exact command it is
 *     about to remove is still the one it proved — under the caller's shared
 *     automation execution gate, which this module cannot see and therefore
 *     demands as an input.
 *
 * Pure: DOM-free, React-free, store-free, I/O-free, clock-free. It consumes
 * the same plain data the workspace already derives for the terminal planner,
 * plus the marks the provenance writer produced. Every uncertain state is a
 * coded refusal from the closed vocabulary below — never a guess, never a
 * repair, and never a partial undo left half-applied.
 *
 * ## What this module cannot do
 * It cannot execute. `planAgentRunLiveRewindV1` returns an opaque, one-use
 * token, and the token is the only thing `admitAgentRunLiveRewindStepV1` will
 * act on. A caller cannot hand-build a successful proof: the token registry is
 * module-private, tokens are consumed on settlement, and a token minted for
 * one checkpoint index is meaningless at another.
 *
 * ## What a successful rewind means
 * Instant ends. A rewind is the operator saying the window was wrong, so the
 * session that produced it does not continue; a further Instant window needs
 * another restore point and another admission. Native Redo is untouched — the
 * removed commands are still on the redo stack, which is why an "undone"
 * taste verdict stays provisional until a divergent commit retires them
 * (§ 3.11).
 */
import { AGENT_RUN_ID_PATTERN, MAX_AGENT_MUTATIONS } from '@/lib/automation/agent/agentRunProtocol';
import { isPlainRecord } from '@/lib/automation/guards';

export const AGENT_RUN_LIVE_REWIND_VERSION = 'agent-run-live-rewind-v1' as const;

const MAX_REVISION = 2 ** 31 - 1;
const MAX_HISTORY_DEPTH = 2 ** 31 - 1;

export type AgentRunLiveRewindRefusalCodeV1 =
  | 'run-not-instant'
  | 'run-not-quiescent'
  | 'execution-owner-active'
  | 'document-drifted'
  | 'window-drifted'
  | 'redo-not-empty'
  | 'foreign-command-boundary'
  | 'command-not-witnessed'
  | 'action-id-mismatch'
  | 'checkpoint-not-reachable'
  | 'history-trimmed'
  | 'proof-malformed';

/**
 * Exhaustive local copy for every refusal; no fallback branch exists. The copy
 * never blames the operator and always names the recovery that still works —
 * native History is available in every one of these states.
 */
export const AGENT_RUN_LIVE_REWIND_REFUSAL_COPY: Readonly<
  Record<AgentRunLiveRewindRefusalCodeV1, string>
> = Object.freeze({
  'run-not-instant':
    'Rewinding agent edits during a run is available only while Instant is on. Use History to review changes.',
  'run-not-quiescent':
    'This run is still working. Pause or stop it, then review the rewind again.',
  'execution-owner-active':
    'Another run or procedure currently owns execution. Wait for it to settle, then review the rewind again.',
  'document-drifted':
    'The document moved since these edits were made, so an exact rewind cannot be proven. Use History to review changes.',
  'window-drifted':
    'These edits belong to an earlier Instant window, so they can no longer be rewound as a group. Use History to review changes.',
  'redo-not-empty':
    'History has changes ahead of this point. Settle them with Redo or a new edit, then review the rewind again.',
  'foreign-command-boundary':
    'A hand edit was made after this point — agent rewind ends there. Native History is still available.',
  'command-not-witnessed':
    'One of these History entries was never witnessed as an agent edit, so it cannot be rewound as one. Use History to review changes.',
  'action-id-mismatch':
    'History no longer holds the exact changes this run committed, so a rewind cannot be proven. Use History to review changes.',
  'checkpoint-not-reachable':
    'That point is not one of this window’s agent edits, so nothing can be rewound to it. Use History to review changes.',
  'history-trimmed':
    'History no longer holds every change this window committed, so a rewind cannot be proven.',
  'proof-malformed':
    'The rewind evidence for this window could not be read. Nothing was undone.',
});

/** One marked, still-applied agent edit in this window, in commit order. */
export interface AgentRunLiveRewindMarkV1 {
  readonly actionId: string;
  /** The opaque `agent-history-<n>` id written when the command was marked. */
  readonly historyCommandId: string;
  readonly revisionBefore: number;
  readonly revisionAfter: number;
}

/** The child-window fence witnessed at admission and at every proven commit. */
export interface AgentRunLiveRewindFenceV1 {
  readonly childRunId: string;
  readonly documentEpoch: number;
  readonly documentGeneration: number;
  readonly documentId: string;
  readonly parentSessionId: string;
  readonly windowIndex: number;
}

/** What is true of the live document and window right now, read at plan time. */
export interface AgentRunLiveRewindCurrentStateV1 {
  readonly childRunId: string;
  readonly documentEpoch: number;
  readonly documentGeneration: number;
  readonly documentId: string;
  readonly revision: number;
  readonly windowIndex: number;
}

/**
 * One observed command at the top of the undo stack.
 *
 * `provenance` is `null` for a command no commit witness ever marked — a hand
 * edit, another automation's edit, or an agent edit from a previous page
 * session whose WeakMap died with the reload. All three are the same answer:
 * this is not ours to undo.
 */
export interface AgentRunLiveRewindObservedCommandV1 {
  readonly historyCommandId: string | null;
  readonly provenance: Readonly<{
    readonly actionId: string;
    readonly childRunId: string;
    readonly parentSessionId: string;
    readonly windowIndex: number;
  }> | null;
}

/**
 * The bounded view of native History the caller supplies. `topCommands` is the
 * `marks.length` topmost undo-stack commands in stack order (oldest first), so
 * it aligns index-for-index with `marks`.
 */
export interface AgentRunLiveRewindHistoryViewV1 {
  readonly redoDepth: number;
  readonly topCommands: readonly AgentRunLiveRewindObservedCommandV1[];
  readonly undoDepth: number;
}

export interface AgentRunLiveRewindInputV1 {
  readonly current: AgentRunLiveRewindCurrentStateV1;
  readonly executionOwnerActive: boolean;
  readonly fence: AgentRunLiveRewindFenceV1;
  readonly history: AgentRunLiveRewindHistoryViewV1;
  readonly marks: readonly AgentRunLiveRewindMarkV1[];
  readonly posture: 'ask' | 'instant';
  /**
   * True only when the parent session is paused and no request, controller,
   * proposal, or mutation owner is active. The workspace computes it; this
   * module refuses without it rather than inferring quiescence from a stage.
   */
  readonly quiescent: boolean;
}

/** Opaque, one-use evidence that the live proof succeeded. */
export type AgentRunLiveRewindTokenV1 = string & {
  readonly __agentRunLiveRewindProof: unique symbol;
};

export type AgentRunLiveRewindProofV1 =
  | Readonly<{
      status: 'available';
      actionIds: readonly string[];
      fromRevision: number;
      targetCheckpointIndex: number;
      toRevision: number;
      token: AgentRunLiveRewindTokenV1;
      undoSteps: number;
    }>
  | Readonly<{ status: 'unavailable'; reason: AgentRunLiveRewindRefusalCodeV1 }>;

interface LiveRewindProofRecord {
  readonly actionIds: readonly string[];
  readonly historyCommandIds: readonly string[];
  readonly targetCheckpointIndex: number;
  readonly toRevision: number;
  /** Remaining steps, counted down as each native undo is admitted. */
  stepsRemaining: number;
}

/**
 * Module-private. A caller can hold a token but can never read, forge, or
 * widen the proof behind it, and a settled token is gone: two confirmations of
 * one plan cannot both execute.
 */
const liveProofs = new Map<string, LiveRewindProofRecord>();
let nextProofNonce = 0;

function refuse(reason: AgentRunLiveRewindRefusalCodeV1): AgentRunLiveRewindProofV1 {
  return Object.freeze({ status: 'unavailable' as const, reason });
}

function isBoundedInt(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
}

function isRunId(value: unknown): value is string {
  return typeof value === 'string' && AGENT_RUN_ID_PATTERN.test(value);
}

function isOpaqueId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 128;
}

function isValidMark(value: unknown): value is AgentRunLiveRewindMarkV1 {
  if (!isPlainRecord(value) || Object.keys(value).length !== 4) return false;
  return isRunId(value.actionId)
    && isOpaqueId(value.historyCommandId)
    && isBoundedInt(value.revisionBefore, 0, MAX_REVISION)
    && isBoundedInt(value.revisionAfter, 0, MAX_REVISION);
}

function isValidObservedCommand(value: unknown): value is AgentRunLiveRewindObservedCommandV1 {
  if (!isPlainRecord(value) || Object.keys(value).length !== 2) return false;
  if (value.historyCommandId !== null && !isOpaqueId(value.historyCommandId)) return false;
  if (value.provenance === null) return true;
  const provenance: unknown = value.provenance;
  if (!isPlainRecord(provenance) || Object.keys(provenance).length !== 4) return false;
  return isRunId(provenance.actionId)
    && isOpaqueId(provenance.childRunId)
    && isOpaqueId(provenance.parentSessionId)
    && isBoundedInt(provenance.windowIndex, 0, MAX_HISTORY_DEPTH);
}

function isValidFence(value: unknown): value is AgentRunLiveRewindFenceV1 {
  if (!isPlainRecord(value) || Object.keys(value).length !== 6) return false;
  return isOpaqueId(value.childRunId)
    && isBoundedInt(value.documentEpoch, 0, Number.MAX_SAFE_INTEGER)
    && isBoundedInt(value.documentGeneration, 0, Number.MAX_SAFE_INTEGER)
    && isOpaqueId(value.documentId)
    && isOpaqueId(value.parentSessionId)
    && isBoundedInt(value.windowIndex, 0, MAX_HISTORY_DEPTH);
}

function isValidCurrent(value: unknown): value is AgentRunLiveRewindCurrentStateV1 {
  if (!isPlainRecord(value) || Object.keys(value).length !== 6) return false;
  return isOpaqueId(value.childRunId)
    && isBoundedInt(value.documentEpoch, 0, Number.MAX_SAFE_INTEGER)
    && isBoundedInt(value.documentGeneration, 0, Number.MAX_SAFE_INTEGER)
    && isOpaqueId(value.documentId)
    && isBoundedInt(value.revision, 0, MAX_REVISION)
    && isBoundedInt(value.windowIndex, 0, MAX_HISTORY_DEPTH);
}

/** Structural admission for the whole input; anything else reads as malformed. */
function validateInputShape(input: AgentRunLiveRewindInputV1): boolean {
  const raw: unknown = input;
  if (!isPlainRecord(raw) || Object.keys(raw).length !== 7) return false;
  const { current, executionOwnerActive, fence, history, marks, posture, quiescent } =
    raw as Record<string, unknown>;
  if (typeof executionOwnerActive !== 'boolean' || typeof quiescent !== 'boolean') return false;
  if (posture !== 'ask' && posture !== 'instant') return false;
  if (!isValidFence(fence) || !isValidCurrent(current)) return false;
  if (!Array.isArray(marks) || marks.length > MAX_AGENT_MUTATIONS || !marks.every(isValidMark)) return false;
  const ids = new Set((marks as readonly AgentRunLiveRewindMarkV1[]).map((mark) => mark.actionId));
  if (ids.size !== marks.length) return false;
  if (!isPlainRecord(history) || Object.keys(history).length !== 3) return false;
  if (!isBoundedInt(history.redoDepth, 0, MAX_HISTORY_DEPTH)) return false;
  if (!isBoundedInt(history.undoDepth, 0, MAX_HISTORY_DEPTH)) return false;
  if (!Array.isArray(history.topCommands) || history.topCommands.length > MAX_AGENT_MUTATIONS) return false;
  return history.topCommands.every(isValidObservedCommand);
}

/**
 * Proves — or refuses — one live rewind of this Instant window to
 * `targetCheckpointIndex`.
 *
 * Checkpoint `i` is "the document after the first `i` marked edits of this
 * window", so the plan presses native Undo `marks.length - i` times. `i` equal
 * to the mark count is where the document already is and refuses rather than
 * offering a zero-step no-op.
 *
 * Deterministic and total: identical inputs produce identical frozen outputs
 * (bar the one-use token), and malformed input of any kind — including values
 * that lie about their static types — returns a coded refusal instead of
 * throwing.
 *
 * The check order below is the order of the cheapest, most conclusive facts
 * first, and every conjunct is independently falsifiable: neutralising any one
 * of them turns a refusal into an offer, which is what the acceptance tests
 * assert one at a time.
 */
export function planAgentRunLiveRewindV1(
  input: AgentRunLiveRewindInputV1,
  targetCheckpointIndex: number,
): AgentRunLiveRewindProofV1 {
  try {
    return planValidated(input, targetCheckpointIndex);
  } catch {
    return refuse('proof-malformed');
  }
}

function planValidated(
  input: AgentRunLiveRewindInputV1,
  targetCheckpointIndex: number,
): AgentRunLiveRewindProofV1 {
  if (!validateInputShape(input)) return refuse('proof-malformed');
  const { current, executionOwnerActive, fence, history, marks, posture, quiescent } = input;

  // 1 — posture. Instant is the only posture that ever hid a review, so it is
  // the only one whose edits may be removed as a group while a run is live.
  if (posture !== 'instant') return refuse('run-not-instant');

  // 2 — quiescence, then the shared execution gate. Two separate facts: a
  // paused session can still be inside somebody else's atomic operation.
  if (!quiescent) return refuse('run-not-quiescent');
  if (executionOwnerActive) return refuse('execution-owner-active');

  // 3 — the window fence, before the document fence: a stale window is a more
  // specific answer than "the document moved", and it is the likelier one.
  if (current.childRunId !== fence.childRunId || current.windowIndex !== fence.windowIndex)
    return refuse('window-drifted');

  // 4 — the document fence. Epoch closes A→B→A; generation closes an ABA
  // object swap the id and revision would both survive.
  if (current.documentId !== fence.documentId) return refuse('document-drifted');
  if (current.documentEpoch !== fence.documentEpoch) return refuse('document-drifted');
  if (current.documentGeneration !== fence.documentGeneration) return refuse('document-drifted');

  // 5 — redo must be empty. The terminal planner has no redo notion at all;
  // this is the axis on which the live proof is strictly stronger.
  if (history.redoDepth !== 0) return refuse('redo-not-empty');

  // 6 — the target must name a real checkpoint that is not the current state.
  if (!isBoundedInt(targetCheckpointIndex, 0, MAX_AGENT_MUTATIONS))
    return refuse('checkpoint-not-reachable');
  if (marks.length === 0) return refuse('checkpoint-not-reachable');
  if (targetCheckpointIndex >= marks.length) return refuse('checkpoint-not-reachable');

  // 7 — History must still hold the whole window, and the caller's observed
  // window must be the same length as the marks it claims to describe.
  if (history.undoDepth < marks.length) return refuse('history-trimmed');
  if (history.topCommands.length !== marks.length) return refuse('history-trimmed');

  // 8 — the marks must be one contiguous ascending revision chain ending at
  // exactly where the document is now. A gap means something else committed.
  for (let index = 0; index < marks.length; index += 1) {
    const mark = marks[index]!;
    if (mark.revisionAfter !== mark.revisionBefore + 1) return refuse('document-drifted');
    if (index > 0 && marks[index - 1]!.revisionAfter !== mark.revisionBefore)
      return refuse('document-drifted');
  }
  if (current.revision !== marks[marks.length - 1]!.revisionAfter) return refuse('document-drifted');

  // 9 — per command, the three identity proofs, in order of what they mean:
  // "nothing foreign in the suffix", "each one was actually witnessed", and
  // "each one is the exact edit this mark describes".
  for (let index = 0; index < marks.length; index += 1) {
    const observed = history.topCommands[index]!;
    const mark = marks[index]!;
    const provenance = observed.provenance;
    if (
      !provenance
      || provenance.parentSessionId !== fence.parentSessionId
      || provenance.childRunId !== fence.childRunId
      || provenance.windowIndex !== fence.windowIndex
    )
      return refuse('foreign-command-boundary');
    if (observed.historyCommandId === null) return refuse('command-not-witnessed');
    if (observed.historyCommandId !== mark.historyCommandId) return refuse('command-not-witnessed');
    if (provenance.actionId !== mark.actionId) return refuse('action-id-mismatch');
  }

  const removed = marks.slice(targetCheckpointIndex);
  const toRevision = targetCheckpointIndex === 0
    ? marks[0]!.revisionBefore
    : marks[targetCheckpointIndex - 1]!.revisionAfter;
  const token = mintToken({
    // Newest first: execution removes the top of the stack downwards.
    actionIds: Object.freeze([...removed].reverse().map((mark) => mark.actionId)),
    historyCommandIds: Object.freeze([...removed].reverse().map((mark) => mark.historyCommandId)),
    stepsRemaining: removed.length,
    targetCheckpointIndex,
    toRevision,
  });

  return Object.freeze({
    status: 'available' as const,
    actionIds: Object.freeze(removed.map((mark) => mark.actionId)),
    fromRevision: marks[marks.length - 1]!.revisionAfter,
    targetCheckpointIndex,
    toRevision,
    token,
    undoSteps: removed.length,
  });
}

function mintToken(record: LiveRewindProofRecord): AgentRunLiveRewindTokenV1 {
  nextProofNonce += 1;
  const token = `agent-live-rewind-${nextProofNonce.toString()}`;
  liveProofs.set(token, { ...record });
  return token as AgentRunLiveRewindTokenV1;
}

export type AgentRunLiveRewindStepAdmissionV1 =
  | Readonly<{ status: 'undo'; remainingAfter: number }>
  | Readonly<{ status: 'refused'; reason: AgentRunLiveRewindRefusalCodeV1 }>;

/**
 * Re-admits ONE native undo, immediately before it is pressed.
 *
 * The rendered plan is display state, never execution authority: this asks
 * again, per step, whether the command about to be removed is still the exact
 * one that was proven, and it refuses without undoing rather than pressing on.
 * The caller owes the shared automation execution gate around every call —
 * `executionOwnerActive` is how it reports having lost it mid-sequence.
 */
export function admitAgentRunLiveRewindStepV1(
  token: AgentRunLiveRewindTokenV1,
  observed: Readonly<{
    readonly executionOwnerActive: boolean;
    readonly redoDepthBeforeStep: number;
    readonly topCommand: AgentRunLiveRewindObservedCommandV1;
    readonly topCommandActionId: string | null;
  }>,
): AgentRunLiveRewindStepAdmissionV1 {
  const record = liveProofs.get(token);
  if (!record) return Object.freeze({ status: 'refused' as const, reason: 'proof-malformed' as const });
  if (record.stepsRemaining <= 0)
    return Object.freeze({ status: 'refused' as const, reason: 'checkpoint-not-reachable' as const });
  if (observed.executionOwnerActive)
    return Object.freeze({ status: 'refused' as const, reason: 'execution-owner-active' as const });

  const stepIndex = record.actionIds.length - record.stepsRemaining;
  const expectedCommandId = record.historyCommandIds[stepIndex];
  const expectedActionId = record.actionIds[stepIndex];
  if (expectedCommandId === undefined || expectedActionId === undefined)
    return Object.freeze({ status: 'refused' as const, reason: 'proof-malformed' as const });

  // Redo grows by one per undo this sequence performs, and by nothing else. A
  // larger stack means a foreign undo interleaved with ours.
  if (observed.redoDepthBeforeStep !== stepIndex)
    return Object.freeze({ status: 'refused' as const, reason: 'redo-not-empty' as const });
  if (!observed.topCommand.provenance)
    return Object.freeze({ status: 'refused' as const, reason: 'foreign-command-boundary' as const });
  if (observed.topCommand.historyCommandId !== expectedCommandId)
    return Object.freeze({ status: 'refused' as const, reason: 'command-not-witnessed' as const });
  if (observed.topCommandActionId !== expectedActionId)
    return Object.freeze({ status: 'refused' as const, reason: 'action-id-mismatch' as const });

  record.stepsRemaining -= 1;
  return Object.freeze({ status: 'undo' as const, remainingAfter: record.stepsRemaining });
}

export type AgentRunLiveRewindOutcomeV1 =
  | Readonly<{ status: 'rewound'; toRevision: number; undoSteps: number }>
  | Readonly<{
      status: 'rewind-unverified';
      observedRevision: number | null;
      reason: AgentRunLiveRewindRefusalCodeV1;
      undoStepsTaken: number;
    }>;

/**
 * Settles a finished attempt and retires the token, whatever happened.
 *
 * Success requires every planned step to have been admitted AND the document
 * to have come back to the exact planned revision under the same identity.
 * Anything else is a distinct needs-attention state, never a success and never
 * an automatic retry — a half-applied rewind is precisely the state a person
 * must be told about, because native History is now the only way out of it.
 */
export function settleAgentRunLiveRewindV1(
  token: AgentRunLiveRewindTokenV1,
  observed: Readonly<{
    readonly documentId: string | null;
    readonly expectedDocumentId: string;
    readonly revision: number | null;
    readonly undoStepsTaken: number;
  }>,
): AgentRunLiveRewindOutcomeV1 {
  const record = liveProofs.get(token);
  liveProofs.delete(token);
  if (!record) {
    return Object.freeze({
      status: 'rewind-unverified' as const,
      observedRevision: observed.revision,
      reason: 'proof-malformed' as const,
      undoStepsTaken: observed.undoStepsTaken,
    });
  }
  const unverified = (reason: AgentRunLiveRewindRefusalCodeV1) =>
    Object.freeze({
      status: 'rewind-unverified' as const,
      observedRevision: observed.revision,
      reason,
      undoStepsTaken: observed.undoStepsTaken,
    });
  if (record.stepsRemaining !== 0) return unverified('history-trimmed');
  if (observed.undoStepsTaken !== record.actionIds.length) return unverified('history-trimmed');
  if (observed.documentId === null || observed.documentId !== observed.expectedDocumentId)
    return unverified('document-drifted');
  if (observed.revision !== record.toRevision) return unverified('document-drifted');
  return Object.freeze({
    status: 'rewound' as const,
    toRevision: record.toRevision,
    undoSteps: record.actionIds.length,
  });
}

/**
 * Drops a proof without executing it — the operator cancelled the confirmation,
 * the session revoked, the document changed. Idempotent.
 */
export function discardAgentRunLiveRewindProofV1(token: AgentRunLiveRewindTokenV1): void {
  liveProofs.delete(token);
}
