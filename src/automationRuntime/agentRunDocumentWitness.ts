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
 *
 * The map is keyed by document **id** and holds its document **weakly**, which
 * is the only shape that satisfies both halves of the contract:
 *
 * - The per-id `generation` chain must outlive every document *object*. The
 *   persisted rewind ledger fences on generation equality (its codec sets that
 *   out under "A rehydrated proof is strictly weaker"; the module is left
 *   unnamed here on purpose, because naming it would pull this file into that
 *   cluster's containment allowlist), and a replaced object for the same id
 *   must read as a NEW publication. So the entry may be keyed on neither the
 *   object nor a lifecycle event: evicting it on tab close — or on the object's
 *   collection — would restart that id at `nextGeneration++`, a value that can
 *   be LOWER than one the same id already handed out, because the per-id branch
 *   below advances `current.generation` and never `nextGeneration`. A
 *   generation going backwards inside one page session is exactly the collision
 *   that fence exists to refuse, so a `WeakMap` keyed by the document — or a
 *   `FinalizationRegistry` that drops the entry — is wrong for the same reason.
 * - A document whose tab has closed must not be pinned for the life of the
 *   page session. Held strongly, the last-published `Document` of every id ever
 *   witnessed — its whole layer array, effects stacks, and the GPU-backed
 *   buffers those retain — stayed reachable until reload, because nothing ever
 *   deletes from this map.
 *
 * The identity test in `agentRunDocumentGeneration` is unchanged by the weak
 * hold: an object a caller can still hand us has by definition not been
 * collected, so `deref() === document` is true in exactly the cases
 * `=== document` was, and false (a new publication) in exactly the others.
 */
const documentPublication = new Map<string, { document: WeakRef<Document>; generation: number }>();
const commandIds = new WeakMap<Command, string>();
let nextGeneration = 0;
let nextCommand = 0;

export function agentRunDocumentGeneration(document: Document): number {
  const current = documentPublication.get(document.id);
  if (current && current.document.deref() === document) return current.generation;
  // A previously seen object becoming current after undo is intentionally a
  // new publication (ABA), rather than reusing its old WeakMap value.
  const generation = current ? current.generation + 1 : nextGeneration++;
  documentPublication.set(document.id, { document: new WeakRef(document), generation });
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

// ---------------------------------------------------------------------------
// CR4 § 3.11 — the verdict state machine
//
// The ledger's first production writer needs one thing the pure ledger cannot
// give it: a notion of *when* a verdict has actually settled. An observed Undo
// is not yet a preference, because native Redo can restore the edit and make
// the record false; a walked-away session is not a verdict at all.
//
// So this holds the in-between state, keyed on the exact `Command` object, and
// it RETURNS the durable writes rather than performing them. That separation is
// deliberate: the transition table is the part worth testing exhaustively, and
// it stays free of storage, locks, clocks and failure modes. The caller hands
// each returned write to the serialized adapter and may drop it on the floor
// without corrupting this state.
//
// Timers, Stop, unmount, reload and abandonment write nothing, and there is no
// code path here that can be reached by a clock.
// ---------------------------------------------------------------------------

export type AgentInstantVerdictStateV1 =
  | { readonly state: 'unresolved-applied' }
  | { readonly state: 'pending-undone'; readonly redoCommand: Command }
  | { readonly state: 'settled'; readonly verdict: 'kept' | 'undone' };

/** One durable row to write. The caller performs it; this module never does. */
export interface AgentInstantVerdictWriteV1 {
  readonly operationClass: AgentOperationClassV1;
  readonly verdict: 'kept' | 'undone';
}

export interface AgentInstantVerdictLedgerV1 {
  /** A witnessed Instant commit enters as unresolved. Writes nothing. */
  readonly noteWitnessedCommit: (command: Command) => void;
  /** Explicit Keep, or the next unrelated same-document commit. */
  readonly settleKept: () => readonly AgentInstantVerdictWriteV1[];
  /** Native Undo of an exact marked command. Provisional; writes nothing. */
  readonly observeUndo: (command: Command) => void;
  /** Native Redo of that exact command. Cancels the pending state. */
  readonly observeRedo: (command: Command) => void;
  /** A divergent commit retires the redo branch, making `undone` durable. */
  readonly settleUndoneOnDivergentCommit: () => readonly AgentInstantVerdictWriteV1[];
  /** Stop, unmount, pagehide, abandonment. Writes nothing, ever. */
  readonly discard: () => void;
  readonly stateOf: (command: Command) => AgentInstantVerdictStateV1 | null;
  readonly unresolvedCount: () => number;
}

/**
 * One parent Instant session's verdict ledger.
 *
 * A factory rather than a module singleton: two sessions must not be able to
 * settle each other's marks, and a discarded session must leave nothing behind
 * for the next one to find.
 */
export function createAgentInstantVerdictLedgerV1(): AgentInstantVerdictLedgerV1 {
  // Insertion-ordered, so writes come back in commit order rather than in a
  // hash order that would vary between runs.
  const tracked = new Map<Command, AgentInstantVerdictStateV1>();

  const classOf = (command: Command): AgentOperationClassV1 | null =>
    readAgentRunHistoryCommandProvenanceV1(command)?.operationClass ?? null;

  const drain = (
    from: AgentInstantVerdictStateV1['state'],
    verdict: 'kept' | 'undone',
  ): readonly AgentInstantVerdictWriteV1[] => {
    const writes: AgentInstantVerdictWriteV1[] = [];
    for (const [command, current] of tracked) {
      if (current.state !== from) continue;
      const operationClass = classOf(command);
      // A command whose mark has gone is not ours to have an opinion about.
      if (!operationClass) {
        tracked.delete(command);
        continue;
      }
      tracked.set(command, Object.freeze({ state: 'settled' as const, verdict }));
      writes.push(Object.freeze({ operationClass, verdict }));
    }
    return Object.freeze(writes);
  };

  return Object.freeze({
    noteWitnessedCommit: (command: Command) => {
      // Only a command a commit witness actually marked may be tracked; this
      // is what stops a hand edit from ever reaching the ledger.
      if (!classOf(command) || tracked.has(command)) return;
      tracked.set(command, Object.freeze({ state: 'unresolved-applied' as const }));
    },
    settleKept: () => drain('unresolved-applied', 'kept'),
    observeUndo: (command: Command) => {
      if (tracked.get(command)?.state !== 'unresolved-applied') return;
      // The undone command IS the redo command: it is what native Redo would
      // restore, and holding the object is how a later Redo is recognised as
      // *this* edit returning rather than a lookalike.
      tracked.set(command, Object.freeze({ state: 'pending-undone' as const, redoCommand: command }));
    },
    observeRedo: (command: Command) => {
      const current = tracked.get(command);
      if (current?.state !== 'pending-undone' || current.redoCommand !== command) return;
      tracked.set(command, Object.freeze({ state: 'unresolved-applied' as const }));
    },
    settleUndoneOnDivergentCommit: () => drain('pending-undone', 'undone'),
    discard: () => { tracked.clear(); },
    stateOf: (command: Command) => tracked.get(command) ?? null,
    unresolvedCount: () => [...tracked.values()]
      .filter((current) => current.state === 'unresolved-applied').length,
  });
}
