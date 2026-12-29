import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/index';
import { AGENT_RUN_ID_PATTERN, AGENT_TOOL_NAMES, MAX_AGENT_MUTATIONS } from '@/lib/automation/agent/agentRunProtocol';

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
  | 'checkpoint-index-out-of-range'
  | 'rewind-target-is-current'
  | 'checkpoint-ledger-foreign-session'
  | 'checkpoint-ledger-unproven';

export interface AgentRunRollbackMutationV1 {
  readonly actionId: string;
  readonly revisionBefore: number;
  readonly revisionAfter: number;
  readonly tool: string;
  readonly sideEffect: 'mutation';
}

export interface AgentRunRollbackDocumentFenceV1 {
  readonly documentId: string;
  readonly epoch: number;
  readonly generation: number;
}

export interface AgentRunRollbackRunContextV1 {
  readonly fence: AgentRunRollbackDocumentFenceV1;
  readonly firstMutationActionId: string;
  readonly lastMutationActionId: string;
}

/**
 * The persisted checkpoint ledger for one finished Interactive Agent Run: the
 * codec, plus the rehydration proof that decides whether a ledger read back from
 * the local-only history database may stand in for the live witnessed rollback
 * context. Pure apart from one minted page-session nonce: no DOM, no React, no
 * storage, no I/O, no clock.
 *
 * ## Scope, stated honestly
 * A page reload cannot execute a rewind, and this module does not pretend
 * otherwise: `Command` is a closure over GPU resources (`src/state/history.ts`),
 * never serialized, and `sessionRecovery` restores no history stacks. The
 * ledger survives **workspace unmount, panel collapse, and document-tab switches
 * within one page session** — the case that actually loses the offer — and
 * refuses with a coded reason after a real reload.
 *
 * ## A rehydrated proof is strictly weaker, and says so
 * The live proof compares the exact document object by reference. That object
 * cannot be serialized, so a rehydrated proof stands on four persisted fences
 * instead, checked in this order:
 * 1. **page session** — a module-level nonce minted once per page session.
 *    `agentRunDocumentGeneration`'s publication map is module-level and
 *    restarts at `0` after a reload while `sessionRecovery` restores a document
 *    with the same id and revision, so a persisted generation of `0` would
 *    match a fresh generation `0`. The session fence refuses that collision
 *    outright, **before** any identity arithmetic.
 * 2. **document id** — a different document refuses; cross-document rewind
 *    stays out of scope.
 * 3. **generation** — the integer stand-in for object identity. A different
 *    object with the same id gets a NEW generation (ABA is deliberately a new
 *    publication), so equality proves the live document is the exact object the
 *    run edited without storing an object.
 * 4. **minted command ids** — the native commands the run pushed, identified by
 *    the module-private `agent-history-<n>` WeakMap of `agentRunDocumentWitness`.
 *    After a reload that map is empty, so no live command can match and the
 *    ledger refuses. Command *labels* are never persisted: they are user-facing
 *    copy and at least one call site interpolates a snapshot name into one.
 *
 * The publication **epoch** is deliberately NOT persisted. The epoch tracker is
 * per-instance and restarts at `0` on a fresh mount, so comparing a persisted
 * epoch against a fresh tracker's yields both false matches and false
 * mismatches; it is re-anchored from the live tracker at rehydration and
 * generation equality carries the ABA proof.
 *
 * ## What the row holds
 * A page-session nonce, a bounded document id, an integer generation, and per
 * checkpoint an action id, a closed-vocabulary tool name, two revision
 * integers, and a minted command id — plus two integers of depth bookkeeping.
 * No goal text, pixels, paths, command labels, provider output, `intent`,
 * `expectation`, or document object. Nothing here enters a provider request, a
 * companion POST, any fetch, or `AgentRunReceiptV1`.
 */

export const AGENT_RUN_REWIND_LEDGER_VERSION = 'agent-run-rewind-ledger-v1' as const;

/** `MAX_AGENT_MUTATIONS` mutations means checkpoints `0…N`, so at most five. */
export const MAX_AGENT_RUN_REWIND_CHECKPOINTS = MAX_AGENT_MUTATIONS + 1;

const MAX_REVISION = 2 ** 31 - 1;
const MAX_HISTORY_DEPTH = 2 ** 31 - 1;
/** The minted-id grammar of `agentRunDocumentWitness`: `agent-history-<n>`. */
const UNDO_COMMAND_ID = /^agent-history-[1-9][0-9]{0,15}$/;
/** A UUID or hex nonce; bounded on both ends so a hostile row cannot grow. */
const PAGE_SESSION_ID = /^[A-Za-z0-9-]{16,256}$/;

/** One proven mutation, plus the native command it pushed. */
export interface AgentRunRewindCheckpointV1 {
  readonly actionId: string;
  readonly tool: string;
  readonly revisionBefore: number;
  readonly revisionAfter: number;
  readonly undoCommandId: string;
}

export interface AgentRunRewindLedgerV1 {
  readonly version: typeof AGENT_RUN_REWIND_LEDGER_VERSION;
  readonly pageSessionId: string;
  readonly documentId: string;
  readonly generation: number;
  readonly checkpoints: readonly AgentRunRewindCheckpointV1[];
  readonly undoDepthAfterFirstMutation: number;
  /**
   * `null` until a rewind is proven; then the index it settled at, which is by
   * construction the number of checkpoints that remain
   * ({@link truncateAgentRunRewindLedgerV1} keeps exactly `m[0…index-1]`). The
   * decoder enforces that equality, so a row edited out of band — or a
   * `setRewindLedger` write that raced a second truncation — cannot claim a
   * rewind to 2 while offering four checkpoints.
   */
  readonly rewoundToIndex: number | null;
}

/** What the caller re-reads live, at rehydration time, exactly once. */
export interface AgentRunRewindObservationV1 {
  readonly pageSessionId: string | null;
  readonly documentId: string | null;
  /** `agentRunDocumentGeneration(document)` — calling it is a write. */
  readonly generation: number | null;
  /** The live epoch tracker's count; re-anchored, never compared to a stored one. */
  readonly epoch: number;
  /**
   * Minted ids for the live undo stack's topmost commands, oldest first, at
   * most one per persisted checkpoint. A short list is a mismatch, never padded.
   */
  readonly topUndoCommandIds: readonly string[];
}

export type AgentRunRewindRehydrationV1 =
  | Readonly<{
      ok: true;
      ledger: readonly AgentRunRollbackMutationV1[];
      run: AgentRunRollbackRunContextV1;
      undoDepthAfterFirstMutation: number;
    }>
  | Readonly<{ ok: false; reason: AgentRunRollbackRefusalCodeV1 }>;

function isBoundedInt(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
}

/** `typeof` first: a regex coerces, and a coerced match is a silent guess. */
function isPattern(value: unknown, pattern: RegExp): value is string {
  return typeof value === 'string' && pattern.test(value);
}

function mintNonce(): string | null {
  try {
    if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
    const bytes = new Uint8Array(24);
    globalThis.crypto.getRandomValues(bytes);
    let output = '';
    for (let index = 0; index < bytes.length; index += 1)
      output += bytes[index]!.toString(16).padStart(2, '0');
    return output;
  } catch {
    return null;
  }
}

let sessionId: string | null | undefined;

/**
 * The page-session nonce, minted once per module instance. `null` means the
 * platform gave no usable randomness — the caller must then refuse to persist
 * rather than fall back to a guessable or constant id.
 */
export function agentRunRewindPageSessionIdV1(): string | null {
  if (sessionId === undefined) sessionId = mintNonce();
  return sessionId;
}

export interface AgentRunRewindLedgerBuildInputV1 {
  readonly pageSessionId: string | null;
  readonly documentId: string;
  readonly generation: number;
  readonly checkpoints: readonly AgentRunRewindCheckpointV1[];
  readonly undoDepthAfterFirstMutation: number;
}

function validCheckpoints(value: readonly AgentRunRewindCheckpointV1[]): boolean {
  if (value.length === 0 || value.length > MAX_AGENT_MUTATIONS) return false;
  const actionIds = new Set<string>();
  const commandIds = new Set<string>();
  for (let index = 0; index < value.length; index += 1) {
    const entry = value[index]!;
    if (
      !isPattern(entry.actionId, AGENT_RUN_ID_PATTERN) ||
      !isPattern(entry.undoCommandId, UNDO_COMMAND_ID) ||
      typeof entry.tool !== 'string' ||
      !(AGENT_TOOL_NAMES as readonly string[]).includes(entry.tool) ||
      !isBoundedInt(entry.revisionBefore, 0, MAX_REVISION) ||
      !isBoundedInt(entry.revisionAfter, 0, MAX_REVISION) ||
      entry.revisionAfter !== entry.revisionBefore + 1
    )
      return false;
    if (index > 0 && value[index - 1]!.revisionAfter !== entry.revisionBefore) return false;
    actionIds.add(entry.actionId);
    commandIds.add(entry.undoCommandId);
  }
  return actionIds.size === value.length && commandIds.size === value.length;
}

/**
 * Builds the persistable ledger from live witnessed data, or `null` when any
 * part of it is not exactly the documented bounded shape — including a missing
 * page-session nonce, which is a refusal to persist rather than a weaker row.
 */
export function buildAgentRunRewindLedgerV1(
  input: AgentRunRewindLedgerBuildInputV1,
): AgentRunRewindLedgerV1 | null {
  try {
    if (!isPattern(input.pageSessionId, PAGE_SESSION_ID)) return null;
    if (!isPattern(input.documentId, AGENT_RUN_ID_PATTERN)) return null;
    if (!isBoundedInt(input.generation, 0, Number.MAX_SAFE_INTEGER)) return null;
    if (!isBoundedInt(input.undoDepthAfterFirstMutation, 0, MAX_HISTORY_DEPTH)) return null;
    if (!Array.isArray(input.checkpoints) || !validCheckpoints(input.checkpoints)) return null;
    return Object.freeze({
      version: AGENT_RUN_REWIND_LEDGER_VERSION,
      pageSessionId: input.pageSessionId,
      documentId: input.documentId,
      generation: input.generation,
      checkpoints: Object.freeze(
        input.checkpoints.map((entry) =>
          Object.freeze({
            actionId: entry.actionId,
            tool: entry.tool,
            revisionBefore: entry.revisionBefore,
            revisionAfter: entry.revisionAfter,
            undoCommandId: entry.undoCommandId,
          }),
        ),
      ),
      undoDepthAfterFirstMutation: input.undoDepthAfterFirstMutation,
      rewoundToIndex: null,
    });
  } catch {
    return null;
  }
}

/**
 * Strict decode of a stored row's `rewind` field. Anything that is not exactly
 * the documented plain-data shape reads as `null`; the row then simply offers
 * no rewind, which is the fail-closed outcome.
 */
export function parseAgentRunRewindLedgerV1(value: unknown): AgentRunRewindLedgerV1 | null {
  try {
    const record = readExactDataRecord(value, {
      required: [
        'version',
        'pageSessionId',
        'documentId',
        'generation',
        'checkpoints',
        'undoDepthAfterFirstMutation',
        'rewoundToIndex',
      ],
    });
    if (!record || record.version !== AGENT_RUN_REWIND_LEDGER_VERSION) return null;
    const rows = readDenseDataArray(record.checkpoints, MAX_AGENT_MUTATIONS);
    if (!rows) return null;
    const checkpoints: AgentRunRewindCheckpointV1[] = [];
    for (let index = 0; index < rows.length; index += 1) {
      const entry = readExactDataRecord(rows[index], {
        required: ['actionId', 'tool', 'revisionBefore', 'revisionAfter', 'undoCommandId'],
      });
      if (!entry) return null;
      checkpoints.push({
        actionId: entry.actionId as string,
        tool: entry.tool as string,
        revisionBefore: entry.revisionBefore as number,
        revisionAfter: entry.revisionAfter as number,
        undoCommandId: entry.undoCommandId as string,
      });
    }
    const rewoundToIndex = record.rewoundToIndex;
    if (rewoundToIndex !== null && !isBoundedInt(rewoundToIndex, 0, MAX_AGENT_MUTATIONS)) return null;
    const built = buildAgentRunRewindLedgerV1({
      pageSessionId: record.pageSessionId as string,
      documentId: record.documentId as string,
      generation: record.generation as number,
      checkpoints,
      undoDepthAfterFirstMutation: record.undoDepthAfterFirstMutation as number,
    });
    if (!built) return null;
    // A rewound ledger holds exactly the checkpoints that remain, so the index
    // it settled at IS their count. Any other pair is a row that was edited out
    // of band or a truncation that raced another; it refuses rather than being
    // offered as the full ledger it no longer is.
    if (rewoundToIndex !== null && rewoundToIndex !== built.checkpoints.length) return null;
    return Object.freeze({ ...built, rewoundToIndex: rewoundToIndex as number | null });
  } catch {
    return null;
  }
}

/**
 * The effective ledger after a proven rewind to `index`: the run's remaining
 * checkpoints are `m[0…index-1]`, and `undoDepthAfterFirstMutation` is
 * deliberately unchanged — the undo stack shrank by exactly the presses taken,
 * so the same base still yields the correct `commandsAboveFirstRunMutation`.
 * A rewind to `0` leaves nothing to offer and returns `null`.
 */
export function truncateAgentRunRewindLedgerV1(
  ledger: AgentRunRewindLedgerV1,
  index: number,
): AgentRunRewindLedgerV1 | null {
  if (!isBoundedInt(index, 0, ledger.checkpoints.length)) return null;
  if (index === 0) return null;
  if (index === ledger.checkpoints.length) return Object.freeze({ ...ledger, rewoundToIndex: index });
  return Object.freeze({
    ...ledger,
    checkpoints: Object.freeze(ledger.checkpoints.slice(0, index)),
    rewoundToIndex: index,
  });
}

/**
 * Proves a rehydrated ledger against one live observation, or refuses with a
 * coded reason from the planner's closed vocabulary.
 *
 * The page-session fence fires FIRST, before any id, generation, revision, or
 * command arithmetic: a persisted generation of `0` from an earlier page
 * session would otherwise match a fresh generation `0` on a document
 * `sessionRecovery` restored with the same id and revision.
 */
export function proveAgentRunRewindLedgerV1(
  ledger: AgentRunRewindLedgerV1,
  observed: AgentRunRewindObservationV1,
): AgentRunRewindRehydrationV1 {
  try {
    if (
      !isPattern(observed.pageSessionId, PAGE_SESSION_ID) ||
      observed.pageSessionId !== ledger.pageSessionId
    )
      return Object.freeze({ ok: false as const, reason: 'checkpoint-ledger-foreign-session' as const });
    if (ledger.checkpoints.length === 0)
      return Object.freeze({ ok: false as const, reason: 'no-proven-mutations' as const });
    if (typeof observed.documentId !== 'string' || observed.documentId !== ledger.documentId)
      return Object.freeze({ ok: false as const, reason: 'document-identity-changed' as const });
    if (!isBoundedInt(observed.generation, 0, Number.MAX_SAFE_INTEGER))
      return Object.freeze({ ok: false as const, reason: 'checkpoint-ledger-unproven' as const });
    if (observed.generation !== ledger.generation)
      return Object.freeze({ ok: false as const, reason: 'document-generation-changed' as const });
    if (!isBoundedInt(observed.epoch, 0, Number.MAX_SAFE_INTEGER))
      return Object.freeze({ ok: false as const, reason: 'checkpoint-ledger-unproven' as const });
    // The native commands the run pushed must still be the ones History would
    // undo, in order. After a page reload the minting WeakMap is empty, so no
    // live command can match and this is where a reloaded page refuses.
    if (
      !Array.isArray(observed.topUndoCommandIds) ||
      observed.topUndoCommandIds.length !== ledger.checkpoints.length
    )
      return Object.freeze({ ok: false as const, reason: 'checkpoint-ledger-unproven' as const });
    for (let index = 0; index < ledger.checkpoints.length; index += 1) {
      if (observed.topUndoCommandIds[index] !== ledger.checkpoints[index]!.undoCommandId)
        return Object.freeze({ ok: false as const, reason: 'checkpoint-ledger-unproven' as const });
    }
    const first = ledger.checkpoints[0]!;
    const last = ledger.checkpoints[ledger.checkpoints.length - 1]!;
    return Object.freeze({
      ok: true as const,
      ledger: Object.freeze(
        ledger.checkpoints.map((entry) =>
          Object.freeze({
            actionId: entry.actionId,
            revisionBefore: entry.revisionBefore,
            revisionAfter: entry.revisionAfter,
            tool: entry.tool,
            sideEffect: 'mutation' as const,
          }),
        ),
      ),
      run: Object.freeze({
        // The epoch is re-anchored from the live tracker, never restored.
        fence: Object.freeze({
          documentId: ledger.documentId,
          epoch: observed.epoch,
          generation: ledger.generation,
        }),
        firstMutationActionId: first.actionId,
        lastMutationActionId: last.actionId,
      }),
      undoDepthAfterFirstMutation: ledger.undoDepthAfterFirstMutation,
    });
  } catch {
    return Object.freeze({ ok: false as const, reason: 'ledger-malformed' as const });
  }
}
