import type { Document } from '@/model/Document';
import { retainedUndoStackAfterSinglePush, type Command, type HistoryState } from '@/state/history';

/**
 * In-memory proof that one confirmed agent mutation landed as a single History step.
 * Deliberately not serializable: document and command object identity are the proof.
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

interface CheckpointProof {
  readonly beforeDocument: Document;
  readonly afterDocument: Document;
  readonly command: Command;
  /** Immutable identity witness for the one command transition we observed. */
  readonly afterUndoStack: readonly Command[];
}

const checkpointProof = new WeakMap<AgentMutationCheckpoint, CheckpointProof>();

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
  if (!checkpoint) return false;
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
  if (retainedUndoStackAfterSinglePush(input.beforeHistory, input.state.history, command) === null) {
    return { ok: false, reason: 'history-transition-invalid' };
  }

  // A null-prototype empty token makes accidental JSON/spread/structured-clone
  // disclosure impossible. All meaningful state stays in the WeakMap below.
  const checkpoint = Object.freeze(Object.create(null)) as AgentMutationCheckpoint;
  const proof: CheckpointProof = Object.freeze({
    beforeDocument: input.beforeDocument,
    afterDocument: input.afterDocument,
    command,
    afterUndoStack: Object.freeze([...input.state.history.undoStack]),
  });
  checkpointProof.set(checkpoint, proof);
  return { ok: true, checkpoint };
}

function topUndoCommand(history: HistoryState): Command | null {
  return history.undoStack[history.undoStack.length - 1] ?? null;
}

function isCheckpointHistoryCurrent(history: HistoryState, checkpoint: CheckpointProof): boolean {
  return history.redoStack.length === 0
    && sameCommandSequence(history.undoStack, checkpoint.afterUndoStack)
    && topUndoCommand(history) === checkpoint.command;
}

function sameCommandSequence(left: readonly Command[], right: readonly Command[]): boolean {
  return left.length === right.length && left.every((command, index) => command === right[index]);
}

function isSafeActionDigest(value: string): boolean {
  // A digest is safe to hand to a provider because it cannot encode document
  // names, paths, or history labels. Require a conventional hash-like token.
  return /^[a-f0-9]{64}$/.test(value);
}
