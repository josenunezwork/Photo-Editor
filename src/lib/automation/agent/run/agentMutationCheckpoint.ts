import type { Document } from '@/model/Document';
import type { Command, HistoryState } from '@/state/history';
import { automationExecutionGate, type AutomationExecutionGate } from '@/lib/automation/recipe/executionGate';
import { commandPublishedForDocument, useEditorStore, type ExpectedCommandUndoOutcome } from '@/state/editorStore';

/**
 * In-memory proof that the immediately preceding agent mutation can still be
 * reversed through the editor's ordinary undo path. This is deliberately not
 * serializable: document and command object identity are the proof.
 */
export interface AgentMutationCheckpoint {
  /**
   * Deliberately opaque in-memory capability. Its identity is resolved through
   * module-private WeakMaps; no document, command, history, digest, or IDs are
   * enumerable or serializable from this token.
   */
  readonly __agentMutationCheckpointOpaque?: never;
}

export interface AgentMutationCheckpointState {
  readonly document: Document | null;
  readonly history: HistoryState;
  readonly undo: () => void;
  /** The editor's Undo of one exact step. Plain `undo` first saves an open stroke or slider and then undoes that. */
  readonly undoExpectedCommand?: (command: Command, options: { readonly refusePendingEdits: true }) => ExpectedCommandUndoOutcome;
}

export interface AgentMutationCheckpointRuntime {
  readonly getState: () => AgentMutationCheckpointState;
  /** Defaults to the browser-safe shared Web Lock gate. */
  readonly executionGate?: Pick<AutomationExecutionGate, 'runExclusive'>;
  /**
   * Optional run-liveness proof. It is evaluated only after the lock is held
   * and immediately before native undo, closing the queued Stop race.
   */
  readonly assertActive?: () => boolean;
  /** Abort while queued; native undo is still guarded again inside the lock. */
  readonly signal?: AbortSignal;
  /** Local-only witness after native undo has proved the exact predecessor. */
  readonly onCheckedDocumentSuccessor?: (successor: Document) => void;
}

export type AgentMutationCheckpointCapture =
  | { readonly ok: true; readonly checkpoint: AgentMutationCheckpoint }
  | { readonly ok: false; readonly reason: AgentMutationCheckpointCaptureFailure };

export type AgentMutationCheckpointCaptureFailure =
  | 'missing-document'
  | 'document-identity-mismatch'
  | 'document-id-mismatch'
  | 'revision-order-invalid'
  | 'expected-command-mismatch'
  | 'history-transition-invalid'
  | 'top-history-command-missing'
  | 'invalid-action-digest';

/** A deliberately small receipt that may cross a provider/UI boundary safely. */
export type AgentMutationRevertReceipt =
  | {
    readonly outcome: 'reverted';
    readonly actionDigest: string;
    /** Restored document revision; safe numeric receipt metadata only. */
    readonly revisionAfter: number;
    readonly requiresVisualReview: true;
  }
  | {
    readonly outcome: 'not-reverted';
    readonly reason: AgentMutationRevertFailure;
    readonly requiresVisualReview: true;
  };

export type AgentMutationRevertFailure =
  | 'already-reverted'
  | 'checkpoint-no-longer-current'
  | 'history-no-longer-current'
  | 'run-no-longer-active'
  | 'execution-lock-unavailable'
  | 'undo-threw-or-state-uncertain'
  | 'undo-postcondition-failed';

type CheckpointStatus = 'active' | 'reverting' | 'reverted' | 'uncertain';

const checkpointStatus = new WeakMap<AgentMutationCheckpoint, CheckpointStatus>();
interface CheckpointProof {
  readonly actionDigest: string;
  readonly beforeDocument: Document;
  readonly afterDocument: Document;
  readonly documentMode: 'model' | 'resource';
  readonly command: Command;
  /** Immutable identity witnesses for the one command transition we observed. */
  readonly beforeUndoStack: readonly Command[];
  readonly afterUndoStack: readonly Command[];
}

const checkpointProof = new WeakMap<AgentMutationCheckpoint, CheckpointProof>();
const consumedSuccessorDirections = new WeakMap<AgentMutationCheckpoint, ReadonlySet<'forward' | 'revert'>>();
const publicationBoundCheckpoints = new WeakSet<AgentMutationCheckpoint>();

/**
 * Consumes the native checkpoint's private proof for one Autopilot settlement.
 * The caller supplies document identities only; live store and command proof
 * remain local to this module.
 */
export function consumeAgentMutationCheckpointSuccessorV1(
  checkpoint: AgentMutationCheckpoint | null,
  input: Readonly<{ beforeDocument: Document; afterDocument: Document; direction: 'forward' | 'revert'; expectedActionDigest?: string }>,
): boolean {
  if (!checkpoint || !publicationBoundCheckpoints.has(checkpoint) || consumedSuccessorDirections.get(checkpoint)?.has(input.direction)) return false;
  const proof = checkpointProof.get(checkpoint);
  const live = useEditorStore.getState();
  if (!proof || live.document !== input.afterDocument || input.direction === 'forward' && input.expectedActionDigest !== proof.actionDigest) return false;
  if (input.direction === 'forward') {
    if (checkpointStatus.get(checkpoint) !== 'active' || input.beforeDocument !== proof.beforeDocument || input.afterDocument !== proof.afterDocument
      || !isCheckpointHistoryCurrent(live.history, proof) || commandPublishedForDocument(input.afterDocument) !== proof.command) return false;
  } else if (checkpointStatus.get(checkpoint) !== 'reverted' || input.beforeDocument !== proof.afterDocument
    || !isUndoDocumentProven(input.afterDocument, proof) || !isExactUndoPostcondition(live.history, proof)) return false;
  consumedSuccessorDirections.set(checkpoint, new Set([...(consumedSuccessorDirections.get(checkpoint) ?? []), input.direction]));
  return true;
}

/**
 * Narrow local-only successor proof for another in-process safety primitive.
 * It returns only a boolean and never exposes document, command, history, or
 * action identities from the private checkpoint proof.
 */
export function verifyAgentMutationCheckpointTransition(
  checkpoint: AgentMutationCheckpoint | null,
  beforeDocument: Document,
  afterDocument: Document,
  history: HistoryState,
): boolean {
  if (!checkpoint || checkpointStatus.get(checkpoint) !== 'active') return false;
  const proof = checkpointProof.get(checkpoint);
  return Boolean(proof
    && proof.beforeDocument === beforeDocument
    && proof.afterDocument === afterDocument
    && topUndoCommand(history) === proof.command
    && isCheckpointHistoryCurrent(history, proof));
}

/**
 * Captures only an already-confirmed commit. The caller must provide the exact
 * document objects observed before and after the commit, plus the state from
 * the same synchronous observation as the after document.
 */
export function captureAgentMutationCheckpoint(input: {
 readonly beforeDocument: Document;
  readonly afterDocument: Document;
  /** State observed immediately before the confirmed agent commit. */
  readonly beforeHistory: HistoryState;
  readonly state: Pick<AgentMutationCheckpointState, 'document' | 'history'>;
  /** The exact command object returned/witnessed by the executor. */
  readonly expectedCommand: Command;
  readonly actionDigest: string;
}): AgentMutationCheckpointCapture {
  if (!isSafeActionDigest(input.actionDigest)) {
    return { ok: false, reason: 'invalid-action-digest' };
  }
  if (input.state.document === null) {
    return { ok: false, reason: 'missing-document' };
  }
  if (input.beforeDocument.id !== input.afterDocument.id || input.state.document.id !== input.afterDocument.id) {
    return { ok: false, reason: 'document-id-mismatch' };
  }
  if (input.state.document !== input.afterDocument) {
    return { ok: false, reason: 'document-identity-mismatch' };
  }
  if (!Number.isSafeInteger(input.beforeDocument.revision)
    || !Number.isSafeInteger(input.afterDocument.revision)
    || input.afterDocument.revision !== input.beforeDocument.revision + 1) {
    return { ok: false, reason: 'revision-order-invalid' };
  }
  const command = topUndoCommand(input.state.history);
  if (!command) {
    return { ok: false, reason: 'top-history-command-missing' };
  }
  if (command !== input.expectedCommand) {
    return { ok: false, reason: 'expected-command-mismatch' };
  }
  const retainedUndoStack = retainedUndoStackAfterSinglePush(input.beforeHistory, input.state.history, command);
  if (retainedUndoStack === null) {
    return { ok: false, reason: 'history-transition-invalid' };
  }

  // A null-prototype empty token makes accidental JSON/spread/structured-clone
  // disclosure impossible. All meaningful state stays in the WeakMap below.
  const checkpoint = Object.freeze(Object.create(null)) as AgentMutationCheckpoint;
  const proof: CheckpointProof = Object.freeze({
    actionDigest: input.actionDigest,
    beforeDocument: input.beforeDocument,
    afterDocument: input.afterDocument,
    documentMode: documentsMatchExceptRevisionByIdentity(input.beforeDocument, input.afterDocument)
      ? 'resource'
      : 'model',
    command,
    // Preserve the retained steps, which are precisely what native undo must restore.
    beforeUndoStack: Object.freeze([...retainedUndoStack]),
    afterUndoStack: Object.freeze([...input.state.history.undoStack]),
  });
  checkpointStatus.set(checkpoint, 'active');
  checkpointProof.set(checkpoint, proof);
  return { ok: true, checkpoint };
}

/** Captures the same proof only after the editor's private publication map binds it to its command. */
export function capturePublishedAgentMutationCheckpointV1(input: Parameters<typeof captureAgentMutationCheckpoint>[0]): AgentMutationCheckpointCapture {
  if (commandPublishedForDocument(input.afterDocument) !== input.expectedCommand) return { ok: false, reason: 'expected-command-mismatch' };
  const captured = captureAgentMutationCheckpoint(input);
  if (captured.ok) publicationBoundCheckpoints.add(captured.checkpoint);
  return captured;
}

/**
 * Reverts exactly one checkpointed mutation via the store's ordinary undo.
 * Any error after invoking undo is terminal for this checkpoint: retrying an
 * uncertain undo could accidentally reverse a later human edit.
 */
export async function revertAgentMutationCheckpoint(
  checkpoint: AgentMutationCheckpoint,
  runtime: AgentMutationCheckpointRuntime,
): Promise<AgentMutationRevertReceipt> {
  if (checkpointStatus.get(checkpoint) !== 'active') {
    return notReverted('already-reverted');
  }

  checkpointStatus.set(checkpoint, 'reverting');
  const gate = runtime.executionGate ?? automationExecutionGate;
  try {
    return await gate.runExclusive(() => revertWhileExclusive(checkpoint, runtime), { signal: runtime.signal });
  } catch {
    // The gate can reject before the callback. In either case the handle is no
    // longer retryable; a callback failure is intentionally reported as an
    // uncertain mutation rather than inviting a second undo.
    const status = checkpointStatus.get(checkpoint);
    checkpointStatus.set(checkpoint, 'uncertain');
    return notReverted(runtime.signal?.aborted === true ? 'run-no-longer-active' : status === 'reverting' ? 'execution-lock-unavailable' : 'undo-threw-or-state-uncertain');
  }
}

async function revertWhileExclusive(
  checkpoint: AgentMutationCheckpoint,
  runtime: AgentMutationCheckpointRuntime,
): Promise<AgentMutationRevertReceipt> {
  if (checkpointStatus.get(checkpoint) !== 'reverting') {
    return notReverted('already-reverted');
  }
  const proof = checkpointProof.get(checkpoint);
  if (!proof) {
    checkpointStatus.set(checkpoint, 'uncertain');
    return notReverted('checkpoint-no-longer-current');
  }
  const beforeUndo = runtime.getState();
  if (beforeUndo.document !== proof.afterDocument) {
    checkpointStatus.set(checkpoint, 'uncertain');
    return notReverted('checkpoint-no-longer-current');
  }
  if (!isCheckpointHistoryCurrent(beforeUndo.history, proof)) {
    checkpointStatus.set(checkpoint, 'uncertain');
    return notReverted('history-no-longer-current');
  }
  if (runtime.assertActive && !runtime.assertActive()) {
    checkpointStatus.set(checkpoint, 'uncertain');
    return notReverted('run-no-longer-active');
  }

  try {
    // Native store undo owns resource retention/movement between stacks. Do
    // not call command.undo directly, or a resource command would remain in
    // undo and become corruptible by a later redo/trim.
    if (beforeUndo.undoExpectedCommand) {
      const requested = beforeUndo.undoExpectedCommand(proof.command, { refusePendingEdits: true });
      // A step kept on disk is undone only once it is loaded; answering earlier would call it not reverted.
      const undone = requested.code === 'hydrating' ? await requested.settled : requested;
      if (undone.code === 'refused') {
        checkpointStatus.set(checkpoint, 'uncertain');
        return notReverted('history-no-longer-current');
      }
    } else beforeUndo.undo();
  } catch {
    checkpointStatus.set(checkpoint, 'uncertain');
    return notReverted('undo-threw-or-state-uncertain');
  }

  const afterUndo = runtime.getState();
  if (!isUndoDocumentProven(afterUndo.document, proof) || !isExactUndoPostcondition(afterUndo.history, proof)) {
    checkpointStatus.set(checkpoint, 'uncertain');
    return notReverted('undo-postcondition-failed');
  }

  checkpointStatus.set(checkpoint, 'reverted');
  try { runtime.onCheckedDocumentSuccessor?.(afterUndo.document); } catch { /* undo proof remains durable */ }
  return {
    outcome: 'reverted',
    actionDigest: proof.actionDigest,
    revisionAfter: afterUndo.document.revision,
    requiresVisualReview: true,
  };
}

function topUndoCommand(history: HistoryState): Command | null {
  return history.undoStack[history.undoStack.length - 1] ?? null;
}

function topRedoCommand(history: HistoryState): Command | null {
  return history.redoStack[history.redoStack.length - 1] ?? null;
}

function retainedUndoStackAfterSinglePush(
  before: HistoryState,
  after: HistoryState,
  expectedCommand: Command,
): readonly Command[] | null {
  if (after.undoStack.length < 1 || after.redoStack.length !== 0 || topUndoCommand(after) !== expectedCommand) {
    return null;
  }
  const retained = after.undoStack.slice(0, -1);
  // A push may drop older steps, not only the oldest: when memory is full it drops heavy ones and keeps the
  // cheap ones below them. What stays must be earlier steps in their order; anything else is fail-closed.
  const previousTop = topUndoCommand(before);
  const mergedIntoPreviousTop = expectedCommand.coalesceKey !== undefined && previousTop?.coalesceKey === expectedCommand.coalesceKey;
  if (mergedIntoPreviousTop || before.undoStack.includes(expectedCommand)) return null;
  let next = 0;
  for (const earlier of before.undoStack) if (earlier === retained[next]) next += 1;
  return next === retained.length ? retained : null;
}

/**
 * A stack can be reconstructed by unrelated store work, so compare its command
 * identities rather than its array identity. This detects both a new command
 * above the checkpoint and a replaced command below it before native undo runs.
 */
function isCheckpointHistoryCurrent(history: HistoryState, checkpoint: CheckpointProof): boolean {
  return history.redoStack.length === 0
    && sameCommandSequence(history.undoStack, checkpoint.afterUndoStack)
    && topUndoCommand(history) === checkpoint.command;
}

function isExactUndoPostcondition(history: HistoryState, checkpoint: CheckpointProof): boolean {
  return sameCommandSequence(history.undoStack, checkpoint.beforeUndoStack)
    && history.redoStack.length === 1
    && topRedoCommand(history) === checkpoint.command;
}

function sameCommandSequence(left: readonly Command[], right: readonly Command[]): boolean {
  return left.length === right.length && left.every((command, index) => command === right[index]);
}

function isUndoDocumentProven(document: Document | null, proof: CheckpointProof): document is Document {
  if (proof.documentMode === 'model') {
    return document === proof.beforeDocument;
  }
  // A completed document-resource command restores the exact pre-commit
  // document object. A resource-only command instead bumps the current
  // document on undo. Both forms have already been fenced by the exact
  // command/history witnesses above; accepting either proof keeps us from
  // inferring an undo revision convention that the command itself did not
  // promise. In particular, never accept a same-id/revision clone here.
  return document === proof.beforeDocument || (document !== null
    && document.revision === proof.afterDocument.revision + 1
    && documentsMatchExceptRevisionByIdentity(proof.beforeDocument, document));
}

/**
 * Resource commands restore GPU/resource bytes out of model and deliberately
 * bump the document revision on both redo and undo. They may therefore never
 * return the old document object. The surrounding model must otherwise be the
 * exact same own-property graph by reference; structural commands use model
 * mode and retain the stronger object-identity requirement above.
 */
function documentsMatchExceptRevisionByIdentity(left: Document, right: Document): boolean {
  const leftKeys = Reflect.ownKeys(left).filter((key) => key !== 'revision');
  const rightKeys = Reflect.ownKeys(right).filter((key) => key !== 'revision');
  if (leftKeys.length !== rightKeys.length || !hasOwnDataProperty(left, 'revision') || !hasOwnDataProperty(right, 'revision')) {
    return false;
  }
  for (const key of leftKeys) {
    if (!rightKeys.includes(key)) return false;
    const leftDescriptor = Object.getOwnPropertyDescriptor(left, key);
    const rightDescriptor = Object.getOwnPropertyDescriptor(right, key);
    if (!leftDescriptor || !rightDescriptor || !('value' in leftDescriptor) || !('value' in rightDescriptor)
      || leftDescriptor.value !== rightDescriptor.value) {
      return false;
    }
  }
  return true;
}

function hasOwnDataProperty(value: object, key: PropertyKey): boolean {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor !== undefined && 'value' in descriptor;
}

function isSafeActionDigest(value: string): boolean {
  // A digest is safe to hand to a provider because it cannot encode document
  // names, paths, or history labels. Require a conventional hash-like token.
  return /^[a-f0-9]{64}$/.test(value);
}

function notReverted(reason: AgentMutationRevertFailure): AgentMutationRevertReceipt {
  return { outcome: 'not-reverted', reason, requiresVisualReview: true };
}
