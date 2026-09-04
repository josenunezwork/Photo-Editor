import type { Document } from '@/model/Document';
import type { HistoryState, Command } from '@/state/history';
import type { PlaceLinkedDocumentHistoryWitness } from '@/lib/automation/agent/execution/placeLinkedDocument';
import {
  parseAgentOperationClassV1,
  type AgentOperationClassV1,
} from '@/lib/automation/agent/operation/agentOperationAllowlist';

/**
 * Local session identity is deliberately independent of `revision`: undo can
 * return to a prior revision/object shape (ABA), but it must never revive an
 * old review.  This module has no persistence or provider surface.
 */
const documentPublication = new Map<string, { document: Document; generation: number }>();
const commandIds = new WeakMap<Command, string>();
let nextGeneration = 0;
let nextCommand = 0;

export function agentRunDocumentGeneration(document: Document): number {
  const current = documentPublication.get(document.id);
  if (current?.document === document) return current.generation;
  // A previously seen object becoming current after undo is intentionally a
  // new publication (ABA), rather than reusing its old WeakMap value.
  const generation = current ? current.generation + 1 : nextGeneration++;
  documentPublication.set(document.id, { document, generation });
  return generation;
}

/**
 * Mints a stable local id for one native history command. The map is a
 * WeakMap, so it is empty after a page reload and no restored command can be
 * matched — a fail-closed property IMP18 lane D's persisted rewind ledger
 * depends on. The id is local and opaque; command *labels* are never used, as
 * they are user-facing copy that can carry a document or snapshot name.
 */
export function agentRunHistoryCommandId(command: Command): string {
  return commandId(command);
}

function commandId(command: Command): string {
  const known = commandIds.get(command);
  if (known) return known;
  const id = `agent-history-${++nextCommand}`;
  commandIds.set(command, id);
  return id;
}

/** Read immediately after Canvas reports a successful embedded-copy commit. */
export function adjacentPlaceDocumentCompositeWitness(
  before: Readonly<{ document: Document; generation: number; revision: number }>,
  after: Readonly<{ document: Document; generation: number; revision: number }>,
  history: HistoryState,
): PlaceLinkedDocumentHistoryWitness | null {
  const command = history.undoStack[history.undoStack.length - 1];
  if (!command || command.label !== 'Place document composite') return null;
  if (after.document.id !== before.document.id || after.revision !== before.revision + 1) return null;
  if (after.generation !== before.generation + 1) return null;
  return Object.freeze({
    documentId: before.document.id,
    generationBefore: before.generation,
    generationAfter: after.generation,
    historyEntryId: commandId(command),
    revisionBefore: before.revision,
    revisionAfter: after.revision,
  });
}

// ---------------------------------------------------------------------------
// CR4 § 3.7 — explicit command provenance
//
// `agentRunHistoryCommandId` above mints an `agent-history-<n>` id for ANY
// Command handed to it, on read. That spelling is therefore an identity, not
// an origin: a hand command passed through it comes back looking exactly like
// an agent one, and rendering History through it would label every row.
//
// So origin is written, once, at the boundary where it is actually proven —
// immediately after the mutation checkpoint and commit witness agree about a
// newly published top command — and read through a function that mints
// nothing. A read from History cannot manufacture provenance.
//
// The map is a WeakMap, so it is empty after a reload and a restored command
// can never be matched. That is the same fail-closed property the rewind
// ledger depends on, and it is deliberate: an origin claim that outlives the
// session it was proven in is not evidence.
// ---------------------------------------------------------------------------

/**
 * The closed provenance one witnessed agent command carries.
 *
 * Deliberately absent: command labels, document or project names, goal text,
 * provider content, plan text, and every form of authority. Nothing here can
 * be turned back into a grant, and nothing here is serialized.
 */
export interface AgentRunCommandProvenanceV1 {
  readonly version: 1;
  readonly parentSessionId: string;
  readonly childRunId: string;
  readonly windowIndex: number;
  readonly actionId: string;
  readonly checkpointIndex: number;
  readonly operationClass: AgentOperationClassV1;
  readonly commitWitnessDigest: string;
}

const commandProvenance = new WeakMap<Command, AgentRunCommandProvenanceV1>();

function isBoundedIndex(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 2 ** 31 - 1;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 256;
}

/**
 * Marks one exact `Command` object as agent-authored and returns its opaque
 * local history id.
 *
 * The caller owes the precondition this cannot check: it runs immediately
 * after `agentMutationCheckpoint` and `agentCommitWitness` have proven this
 * exact newly published top command. Marking grants nothing and changes no
 * document state.
 *
 * A second, conflicting mark on the same command is REFUSED — it returns
 * `null` and leaves the first mark intact — because two different runs
 * claiming one command means at least one of them is wrong, and overwriting
 * would silently pick the wrong one. Re-marking with an identical provenance
 * is idempotent, so a retried publication is not an error.
 */
export function markAgentRunHistoryCommandV1(
  command: Command,
  provenance: AgentRunCommandProvenanceV1,
): string | null {
  if (provenance.version !== 1) return null;
  if (!isNonEmptyString(provenance.parentSessionId)) return null;
  if (!isNonEmptyString(provenance.childRunId)) return null;
  if (!isNonEmptyString(provenance.actionId)) return null;
  if (!isNonEmptyString(provenance.commitWitnessDigest)) return null;
  if (!isBoundedIndex(provenance.windowIndex)) return null;
  if (!isBoundedIndex(provenance.checkpointIndex)) return null;
  if (parseAgentOperationClassV1(provenance.operationClass) === null) return null;

  const frozen = Object.freeze({
    version: 1 as const,
    parentSessionId: provenance.parentSessionId,
    childRunId: provenance.childRunId,
    windowIndex: provenance.windowIndex,
    actionId: provenance.actionId,
    checkpointIndex: provenance.checkpointIndex,
    operationClass: provenance.operationClass,
    commitWitnessDigest: provenance.commitWitnessDigest,
  });
  const existing = commandProvenance.get(command);
  if (existing && !sameProvenance(existing, frozen)) return null;
  commandProvenance.set(command, frozen);
  return commandId(command);
}

function sameProvenance(a: AgentRunCommandProvenanceV1, b: AgentRunCommandProvenanceV1): boolean {
  return a.parentSessionId === b.parentSessionId
    && a.childRunId === b.childRunId
    && a.windowIndex === b.windowIndex
    && a.actionId === b.actionId
    && a.checkpointIndex === b.checkpointIndex
    && a.operationClass === b.operationClass
    && a.commitWitnessDigest === b.commitWitnessDigest;
}

/**
 * Reads one command's proven provenance, or `null`.
 *
 * Side-effect free by construction: it never calls the id mint, so reading
 * History cannot create the very identity a later reader would mistake for
 * evidence of origin. This is the ONLY function History rendering may use.
 */
export function readAgentRunHistoryCommandProvenanceV1(
  command: Command,
): AgentRunCommandProvenanceV1 | null {
  return commandProvenance.get(command) ?? null;
}

/**
 * The opaque local id of an ALREADY marked command, or `null`.
 *
 * Unlike `agentRunHistoryCommandId` this mints nothing, so a caller comparing
 * ids across a History stack cannot accidentally christen every hand command
 * it walks past.
 */
export function readAgentRunHistoryCommandIdV1(command: Command): string | null {
  if (!commandProvenance.has(command)) return null;
  return commandIds.get(command) ?? null;
}
