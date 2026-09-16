/**
 * AX27 taste-ledger persistence — the only module in this lane that touches a
 * storage API.
 *
 * `localStorage` under one `gimpshop:`-prefixed key, not IndexedDB, per the
 * ADR 0014 precedent (`agentOperationPolicyStore.ts:1-15`): `isGimpshopKey`
 * in `src/lib/hosted/localPrivacy.ts:29-31` matches every key starting
 * `gimpshop:`, so Erase Local Data covers this ledger with zero edits to a
 * file outside this lane, and the cleanup cannot be forgotten the way a
 * hand-maintained `PRIVATE_DATABASES` append can. The document is at most 23
 * rows of five small integers; it does not need a database.
 *
 * ## What is stored, and what never is
 * Closed-vocabulary integers only — Keep/Undo tallies and Compare-Options
 * pick tallies per `AgentOperationClassV1`. No goal text, no timestamps, no
 * ids, no digests, no document/layer/run identity. Nothing here is readable
 * by any provider path and nothing derived from it may cross the wire.
 *
 * ## Reading never writes
 * A malformed stored value stays on disk so the operator can inspect it; it
 * surfaces as a coded `unreadable` state and only an explicit human reset
 * (`clearAgentTasteLedgerV1`) or Erase Local Data removes it. No read path —
 * including the record-through helpers refusing to touch a malformed
 * document — repairs, truncates, or rewrites the stored value.
 *
 * ## Fail closed, never fatal — and never silent
 * `localStorage.setItem` throws `QuotaExceededError`; the record count is
 * bounded (23 rows, counters saturate at 255) and every uncertain state
 * returns a coded refusal (`taste-storage-unavailable`,
 * `taste-storage-write-failed`, `taste-ledger-malformed`,
 * `taste-verdict-ignored`) whose documented fallback is the empty ledger —
 * today's behaviour. A dropped tally must never be silent, and a broken
 * store must never affect a run: every write is best-effort and no function
 * here ever throws.
 */
import {
  EMPTY_AGENT_TASTE_LEDGER_V1,
  EMPTY_AGENT_TASTE_LEDGER_V2,
  agentTasteDirectionV1,
  agentTasteDirectionV2,
  agentTasteStrengthLeanV1,
  agentTasteUsualStrengthPermilleV2,
  parseAgentTasteLedgerTextV1,
  readAgentTasteLedgerTextV2,
  recordAgentTasteStrengthPermilleV2,
  recordAgentTasteStrengthPickV1,
  recordAgentTasteVerdictV1,
  recordAgentTasteVerdictV2,
  resetAgentTasteStrengthV2,
  serializeAgentTasteLedgerV1,
  serializeAgentTasteLedgerV2,
  type AgentTasteDirectionV1,
  type AgentTasteLedgerV1,
  type AgentTasteLedgerV2,
  type AgentTasteStrengthLeanV1,
  type AgentTasteVerdictV1,
} from './agentTasteLedger';
import type { AgentOperationClassV1 } from './agentOperationAllowlist';
import type { AutomationLockManager } from '@/lib/automation/recipe/executionGate';
import { PROCESS_RESOURCE_NAMES, scopedResourceName } from '@/lib/platform/resourceScope';

/** `gimpshop:camelCase`, matching `agentOperationPolicyStore.ts` / `agentAssignmentStore.ts`. */
export const AGENT_TASTE_LEDGER_STORAGE_KEY = 'gimpshop:agentTasteLedger';

export type AgentTasteLedgerRefusalCodeV1 =
  /** No usable storage channel (blocked, absent, or its access threw). */
  | 'taste-storage-unavailable'
  /** The browser refused the write (quota, private mode, a dead channel). */
  | 'taste-storage-write-failed'
  /** The stored document failed to parse; it stays on disk untouched. */
  | 'taste-ledger-malformed'
  /** Unknown class or out-of-vocabulary scale: nothing recorded, nothing written. */
  | 'taste-verdict-ignored';

export type AgentTasteLedgerLoadResolutionV1 =
  | Readonly<{
      readonly status: 'ready';
      readonly origin: 'stored' | 'absent';
      readonly ledger: AgentTasteLedgerV1;
    }>
  | Readonly<{ readonly status: 'unavailable'; readonly code: 'taste-storage-unavailable' }>
  | Readonly<{ readonly status: 'unreadable'; readonly code: 'taste-ledger-malformed' }>;

export type AgentTasteLedgerWriteResultV1 =
  | Readonly<{ readonly ok: true }>
  | Readonly<{
      readonly ok: false;
      readonly code: 'taste-storage-unavailable' | 'taste-storage-write-failed';
    }>;

export type AgentTasteLedgerRecordResultV1 =
  | Readonly<{ readonly ok: true; readonly ledger: AgentTasteLedgerV1 }>
  | Readonly<{ readonly ok: false; readonly code: AgentTasteLedgerRefusalCodeV1 }>;

/**
 * Resolves the ambient storage without ever throwing. A browser that blocks
 * storage entirely throws on property access, not only on `getItem`.
 */
function ambientStorage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function resolveStorage(storage?: Storage | null): Storage | null {
  return storage === undefined ? ambientStorage() : storage;
}

function refusal(code: AgentTasteLedgerRefusalCodeV1): Readonly<{ ok: false; code: AgentTasteLedgerRefusalCodeV1 }> {
  return Object.freeze({ ok: false as const, code });
}

/**
 * Loads the ledger. Nothing is ever written on this path, including on
 * failure; an absent key is not a degraded state — it is the baseline every
 * installation starts from.
 */
export function loadAgentTasteLedgerV1(
  storage?: Storage | null,
): AgentTasteLedgerLoadResolutionV1 {
  const target = resolveStorage(storage);
  if (!target) {
    return Object.freeze({ status: 'unavailable' as const, code: 'taste-storage-unavailable' as const });
  }
  let raw: string | null;
  try {
    raw = target.getItem(AGENT_TASTE_LEDGER_STORAGE_KEY);
  } catch {
    return Object.freeze({ status: 'unavailable' as const, code: 'taste-storage-unavailable' as const });
  }
  if (raw === null || raw === undefined) {
    return Object.freeze({
      status: 'ready' as const,
      origin: 'absent' as const,
      ledger: EMPTY_AGENT_TASTE_LEDGER_V1,
    });
  }
  const parsed = parseAgentTasteLedgerTextV1(raw);
  if (parsed === null) {
    return Object.freeze({ status: 'unreadable' as const, code: 'taste-ledger-malformed' as const });
  }
  return Object.freeze({ status: 'ready' as const, origin: 'stored' as const, ledger: parsed });
}

/** Persists a ledger. Quota, private mode, and a dead channel return codes, never throws. */
export function saveAgentTasteLedgerV1(
  ledger: AgentTasteLedgerV1,
  storage?: Storage | null,
): AgentTasteLedgerWriteResultV1 {
  const target = resolveStorage(storage);
  if (!target) return Object.freeze({ ok: false as const, code: 'taste-storage-unavailable' as const });
  let serialized: string;
  try {
    serialized = serializeAgentTasteLedgerV1(ledger);
  } catch {
    return Object.freeze({ ok: false as const, code: 'taste-storage-write-failed' as const });
  }
  try {
    target.setItem(AGENT_TASTE_LEDGER_STORAGE_KEY, serialized);
  } catch {
    return Object.freeze({ ok: false as const, code: 'taste-storage-write-failed' as const });
  }
  return Object.freeze({ ok: true as const });
}

/**
 * The reset half of inspect-and-reset, and the single overwrite path for a
 * malformed stored value: an explicit human gesture. It removes the key
 * rather than writing an empty document, so "no ledger" stays literally
 * absent. Erase Local Data is the second, independent path (the
 * `gimpshop:` prefix sweep).
 */
export function clearAgentTasteLedgerV1(
  storage?: Storage | null,
): AgentTasteLedgerWriteResultV1 {
  const target = resolveStorage(storage);
  if (!target) return Object.freeze({ ok: false as const, code: 'taste-storage-unavailable' as const });
  try {
    target.removeItem(AGENT_TASTE_LEDGER_STORAGE_KEY);
  } catch {
    return Object.freeze({ ok: false as const, code: 'taste-storage-write-failed' as const });
  }
  return Object.freeze({ ok: true as const });
}

type RecordStep = (ledger: AgentTasteLedgerV1) => AgentTasteLedgerV1;

/**
 * Shared read-modify-write for the two record-through helpers. Refuses —
 * with a code, writing nothing — when storage is unusable, when the stored
 * document is malformed (it stays on disk for the operator), and when the
 * pure record dropped the input as out-of-vocabulary.
 */
function recordDurably(step: RecordStep, storage?: Storage | null): AgentTasteLedgerRecordResultV1 {
  const target = resolveStorage(storage);
  if (!target) return refusal('taste-storage-unavailable');
  const resolution = loadAgentTasteLedgerV1(target);
  if (resolution.status === 'unavailable') return refusal('taste-storage-unavailable');
  if (resolution.status === 'unreadable') return refusal('taste-ledger-malformed');
  const next = step(resolution.ledger);
  // The pure record returns the SAME reference when it drops an
  // out-of-vocabulary input, so identity distinguishes "recorded" from
  // "ignored" without a second validation pass.
  if (next === resolution.ledger) return refusal('taste-verdict-ignored');
  const written = saveAgentTasteLedgerV1(next, target);
  if (!written.ok) return refusal(written.code);
  return Object.freeze({ ok: true as const, ledger: next });
}

/**
 * Records one Keep or one proven Undo straight through to storage. Intended
 * as the wiring lane's one-line fire-and-forget call: it never throws, and
 * every non-recorded outcome is a coded refusal.
 */
export function recordAgentTasteVerdictDurablyV1(
  operationClass: unknown,
  verdict: AgentTasteVerdictV1,
  storage?: Storage | null,
): AgentTasteLedgerRecordResultV1 {
  return recordDurably(
    (ledger) => recordAgentTasteVerdictV1(ledger, operationClass, verdict),
    storage,
  );
}

/** Records one Compare-Options pick straight through to storage. */
export function recordAgentTasteStrengthPickDurablyV1(
  operationClass: unknown,
  scalePercent: unknown,
  storage?: Storage | null,
): AgentTasteLedgerRecordResultV1 {
  return recordDurably(
    (ledger) => recordAgentTasteStrengthPickV1(ledger, operationClass, scalePercent),
    storage,
  );
}

export interface AgentTasteInspectionRowV1 {
  readonly operationClass: AgentOperationClassV1;
  readonly kept: number;
  readonly undone: number;
  readonly picks50: number;
  readonly picks100: number;
  readonly picks150: number;
  readonly direction: AgentTasteDirectionV1;
  readonly strengthLean: AgentTasteStrengthLeanV1;
}

export type AgentTasteLedgerInspectionV1 =
  | Readonly<{ readonly status: 'empty'; readonly rows: readonly AgentTasteInspectionRowV1[] }>
  | Readonly<{ readonly status: 'ready'; readonly rows: readonly AgentTasteInspectionRowV1[] }>
  | Readonly<{
      readonly status: 'unavailable';
      readonly code: 'taste-storage-unavailable';
      readonly rows: readonly AgentTasteInspectionRowV1[];
    }>
  | Readonly<{
      readonly status: 'unreadable';
      readonly code: 'taste-ledger-malformed';
      readonly rows: readonly AgentTasteInspectionRowV1[];
    }>;

/**
 * The inspect half of inspect-and-reset: everything the ledger holds about
 * this device, as data — only the rows with a nonzero counter, each with its
 * derived direction and lean words. A wrong prior degrades silently unless
 * the person can see it; this is the seeing. Read-only: performs zero
 * writes, and an `empty` result is the calm baseline, not a failure.
 */
export function inspectAgentTasteLedgerV1(
  storage?: Storage | null,
): AgentTasteLedgerInspectionV1 {
  const resolution = loadAgentTasteLedgerV1(storage);
  if (resolution.status === 'unavailable') {
    return Object.freeze({
      status: 'unavailable' as const,
      code: 'taste-storage-unavailable' as const,
      rows: Object.freeze([]),
    });
  }
  if (resolution.status === 'unreadable') {
    return Object.freeze({
      status: 'unreadable' as const,
      code: 'taste-ledger-malformed' as const,
      rows: Object.freeze([]),
    });
  }
  const rows = Object.freeze(
    resolution.ledger.rows.map((row) =>
      Object.freeze({
        operationClass: row.operationClass,
        kept: row.kept,
        undone: row.undone,
        picks50: row.picks50,
        picks100: row.picks100,
        picks150: row.picks150,
        direction: agentTasteDirectionV1(resolution.ledger, row.operationClass),
        strengthLean: agentTasteStrengthLeanV1(resolution.ledger, row.operationClass),
      }),
    ),
  );
  if (rows.length === 0) return Object.freeze({ status: 'empty' as const, rows });
  return Object.freeze({ status: 'ready' as const, rows });
}

// ---------------------------------------------------------------------------
// V2 — per-mille strength persistence (CR3)
// ---------------------------------------------------------------------------

/**
 * V2 shares the ONE `gimpshop:agentTasteLedger` key: there is a single taste
 * document per device, and Erase Local Data still sweeps it through the
 * `gimpshop:` prefix with no edit outside this lane. A stored V1 document is
 * read and migrated IN MEMORY — `loadAgentTasteLedgerV2` performs no write on
 * any path, including migration — and the first explicit record or reset
 * writes V2 back to the same key.
 *
 * The V1 entry points above are deliberately left byte-unchanged. They keep
 * their exact-key strictness, which means a V1 reader sees a V2 document as
 * `taste-ledger-malformed`; that is the honest answer for a strict parser
 * facing a newer schema, and no production surface reads V1 today.
 */

export type AgentTasteLedgerV2LoadResolutionV1 =
  | Readonly<{
      readonly status: 'ready';
      readonly origin: 'stored-v2' | 'migrated-v1' | 'absent';
      readonly ledger: AgentTasteLedgerV2;
    }>
  | Readonly<{ readonly status: 'unavailable'; readonly code: 'taste-storage-unavailable' }>
  | Readonly<{ readonly status: 'unreadable'; readonly code: 'taste-ledger-malformed' }>;

export type AgentTasteLedgerRecordResultV2 =
  | Readonly<{ readonly ok: true; readonly ledger: AgentTasteLedgerV2 }>
  | Readonly<{ readonly ok: false; readonly code: AgentTasteLedgerRefusalCodeV1 }>;

/**
 * Loads the ledger as V2, accepting a stored V1 document. Nothing is ever
 * written on this path — a migration is a value, not a save.
 */
export function loadAgentTasteLedgerV2(
  storage?: Storage | null,
): AgentTasteLedgerV2LoadResolutionV1 {
  const target = resolveStorage(storage);
  if (!target) {
    return Object.freeze({ status: 'unavailable' as const, code: 'taste-storage-unavailable' as const });
  }
  let raw: string | null;
  try {
    raw = target.getItem(AGENT_TASTE_LEDGER_STORAGE_KEY);
  } catch {
    return Object.freeze({ status: 'unavailable' as const, code: 'taste-storage-unavailable' as const });
  }
  if (raw === null || raw === undefined) {
    return Object.freeze({
      status: 'ready' as const,
      origin: 'absent' as const,
      ledger: EMPTY_AGENT_TASTE_LEDGER_V2,
    });
  }
  const read = readAgentTasteLedgerTextV2(raw);
  if (read === null) {
    return Object.freeze({ status: 'unreadable' as const, code: 'taste-ledger-malformed' as const });
  }
  return Object.freeze({
    status: 'ready' as const,
    origin: read.origin === 'v2' ? ('stored-v2' as const) : ('migrated-v1' as const),
    ledger: read.ledger,
  });
}

/** Persists a V2 ledger to the shared key. Never throws. */
export function saveAgentTasteLedgerV2(
  ledger: AgentTasteLedgerV2,
  storage?: Storage | null,
): AgentTasteLedgerWriteResultV1 {
  const target = resolveStorage(storage);
  if (!target) return Object.freeze({ ok: false as const, code: 'taste-storage-unavailable' as const });
  let serialized: string;
  try {
    serialized = serializeAgentTasteLedgerV2(ledger);
  } catch {
    return Object.freeze({ ok: false as const, code: 'taste-storage-write-failed' as const });
  }
  try {
    target.setItem(AGENT_TASTE_LEDGER_STORAGE_KEY, serialized);
  } catch {
    return Object.freeze({ ok: false as const, code: 'taste-storage-write-failed' as const });
  }
  return Object.freeze({ ok: true as const });
}

type RecordStepV2 = (ledger: AgentTasteLedgerV2) => AgentTasteLedgerV2;

/**
 * Shared read-migrate-modify-write. A malformed stored document still refuses
 * with a code and stays on disk; the pure record's same-reference return still
 * distinguishes "ignored" from "recorded" without a second validation pass.
 */
function recordDurablyV2(step: RecordStepV2, storage?: Storage | null): AgentTasteLedgerRecordResultV2 {
  const target = resolveStorage(storage);
  if (!target) return refusal('taste-storage-unavailable');
  const resolution = loadAgentTasteLedgerV2(target);
  if (resolution.status === 'unavailable') return refusal('taste-storage-unavailable');
  if (resolution.status === 'unreadable') return refusal('taste-ledger-malformed');
  const next = step(resolution.ledger);
  if (next === resolution.ledger) return refusal('taste-verdict-ignored');
  const written = saveAgentTasteLedgerV2(next, target);
  if (!written.ok) return refusal(written.code);
  return Object.freeze({ ok: true as const, ledger: next });
}

/**
 * Records one released strength, in per mille, straight through to storage.
 * The caller owes the precondition: exactly one call per exact released
 * proposal that produced a real commit with a valid witness. Best effort — a
 * storage failure returns a code and can never affect the run.
 */
export function recordAgentTasteStrengthPermilleDurablyV2(
  operationClass: unknown,
  strengthPermille: unknown,
  storage?: Storage | null,
): AgentTasteLedgerRecordResultV2 {
  return recordDurablyV2(
    (ledger) => recordAgentTasteStrengthPermilleV2(ledger, operationClass, strengthPermille),
    storage,
  );
}

/** Records one Keep or one proven Undo through the V2 row type. */
export function recordAgentTasteVerdictDurablyV2(
  operationClass: unknown,
  verdict: AgentTasteVerdictV1,
  storage?: Storage | null,
): AgentTasteLedgerRecordResultV2 {
  return recordDurablyV2(
    (ledger) => recordAgentTasteVerdictV2(ledger, operationClass, verdict),
    storage,
  );
}

/**
 * The explicit human reset for one class's strength aggregate. It writes by
 * gesture only, keeps that class's Keep/Undo evidence and every other class,
 * and does not remove the key.
 */
export function resetAgentTasteStrengthDurablyV2(
  operationClass: unknown,
  storage?: Storage | null,
): AgentTasteLedgerRecordResultV2 {
  return recordDurablyV2(
    (ledger) => resetAgentTasteStrengthV2(ledger, operationClass),
    storage,
  );
}

export type AgentTasteUsualStrengthResolutionV2 =
  | Readonly<{ readonly status: 'usual'; readonly strengthPermille: number }>
  /** Fewer than `AGENT_TASTE_MIN_SAMPLE_V1` samples, or no row at all. */
  | Readonly<{ readonly status: 'insufficient' }>
  | Readonly<{ readonly status: 'unavailable'; readonly code: 'taste-storage-unavailable' }>
  | Readonly<{ readonly status: 'unreadable'; readonly code: 'taste-ledger-malformed' }>;

/**
 * The read half of the rail's starting position. Read-only: it performs zero
 * writes on every branch, including migration. Every non-`usual` status has
 * the same documented fallback — the proposed 100% (1,000 per mille) and no
 * usual chip.
 */
export function resolveAgentTasteUsualStrengthV2(
  operationClass: string,
  storage?: Storage | null,
): AgentTasteUsualStrengthResolutionV2 {
  const resolution = loadAgentTasteLedgerV2(storage);
  if (resolution.status === 'unavailable') {
    return Object.freeze({ status: 'unavailable' as const, code: 'taste-storage-unavailable' as const });
  }
  if (resolution.status === 'unreadable') {
    return Object.freeze({ status: 'unreadable' as const, code: 'taste-ledger-malformed' as const });
  }
  const usual = agentTasteUsualStrengthPermilleV2(resolution.ledger, operationClass);
  if (usual === null) return Object.freeze({ status: 'insufficient' as const });
  return Object.freeze({ status: 'usual' as const, strengthPermille: usual });
}

export interface AgentTasteInspectionRowV2 {
  readonly operationClass: AgentOperationClassV1;
  readonly kept: number;
  readonly undone: number;
  readonly strengthSamples: number;
  readonly strengthSumPermille: number;
  readonly direction: AgentTasteDirectionV1;
  /** `null` below the reporting floor — silence, never a guess. */
  readonly usualStrengthPermille: number | null;
}

export type AgentTasteLedgerInspectionV2 =
  | Readonly<{ readonly status: 'empty'; readonly rows: readonly AgentTasteInspectionRowV2[] }>
  | Readonly<{ readonly status: 'ready'; readonly rows: readonly AgentTasteInspectionRowV2[] }>
  | Readonly<{
      readonly status: 'unavailable';
      readonly code: 'taste-storage-unavailable';
      readonly rows: readonly AgentTasteInspectionRowV2[];
    }>
  | Readonly<{
      readonly status: 'unreadable';
      readonly code: 'taste-ledger-malformed';
      readonly rows: readonly AgentTasteInspectionRowV2[];
    }>;

/** The inspect half of inspect-and-reset, over the V2 row type. Read-only. */
export function inspectAgentTasteLedgerV2(
  storage?: Storage | null,
): AgentTasteLedgerInspectionV2 {
  const resolution = loadAgentTasteLedgerV2(storage);
  if (resolution.status === 'unavailable') {
    return Object.freeze({
      status: 'unavailable' as const,
      code: 'taste-storage-unavailable' as const,
      rows: Object.freeze([]),
    });
  }
  if (resolution.status === 'unreadable') {
    return Object.freeze({
      status: 'unreadable' as const,
      code: 'taste-ledger-malformed' as const,
      rows: Object.freeze([]),
    });
  }
  const rows = Object.freeze(
    resolution.ledger.rows.map((row) =>
      Object.freeze({
        operationClass: row.operationClass,
        kept: row.kept,
        undone: row.undone,
        strengthSamples: row.strength.samples,
        strengthSumPermille: row.strength.sumPermille,
        direction: agentTasteDirectionV2(resolution.ledger, row.operationClass),
        usualStrengthPermille: agentTasteUsualStrengthPermilleV2(resolution.ledger, row.operationClass),
      }),
    ),
  );
  if (rows.length === 0) return Object.freeze({ status: 'empty' as const, rows });
  return Object.freeze({ status: 'ready' as const, rows });
}

// ---------------------------------------------------------------------------
// The serialized adapter for the ledger's FIRST production writer
// (`.codex/cr4-undo-is-the-consent.md` § 3.11)
//
// Every V1/V2 entry point above is a same-realm read-modify-write over one
// `localStorage` key. That was safe while nothing wrote it: the ledger had no
// production caller, so a lost update was hypothetical. CR4 makes it real —
// Keep and a proven Undo now write — and two tabs of the same document are an
// ordinary way to work here, so the interleaving `load → record → save` /
// `load → record → save` silently discards one person's verdict.
//
// So durable writes serialize on a named Web Lock, using the same
// `AutomationLockManager` shape the execution gate already established, and
// they re-read INSIDE the lock rather than merging a value that was read
// outside it.
//
// Fail closed, and say so. No Web Locks, an inaccessible `navigator`, a lock
// that could not be acquired inside the wait, a malformed stored document, or
// a quota error all return a coded refusal and write nothing. A dropped tally
// is a diagnostic, never a silent success and never an authority question: the
// documented fallback for every one of these is the empty ledger, which is
// exactly today's behaviour.
//
// The synchronous adapters above are deliberately untouched. They keep their
// current callers and tests until an owner retires them.
// ---------------------------------------------------------------------------

/** One name for the one key, so every writer on this device queues together. */
export const AGENT_TASTE_LEDGER_LOCK_NAME_V1 = PROCESS_RESOURCE_NAMES.agentTasteLedger;

/** How long a writer waits for its turn before refusing rather than hanging. */
export const AGENT_TASTE_LEDGER_LOCK_TIMEOUT_MS_V1 = 2_000;

export type AgentTasteLedgerSerializedRefusalCodeV1 =
  | AgentTasteLedgerRefusalCodeV1
  /** No usable Web Locks channel, or the lock could not be taken in time. */
  | 'taste-lock-unavailable';

export type AgentTasteLedgerSerializedResultV2 =
  | Readonly<{ readonly ok: true; readonly ledger: AgentTasteLedgerV2 }>
  | Readonly<{ readonly ok: false; readonly code: AgentTasteLedgerSerializedRefusalCodeV1 }>;

export interface AgentTasteLedgerSerializedOptionsV1 {
  /** Explicit `null` refuses rather than falling back to the ambient manager. */
  readonly lockManager?: AutomationLockManager | null;
  readonly lockTimeoutMs?: number;
  readonly storage?: Storage | null;
}

function ambientLockManager(): AutomationLockManager | null {
  try {
    if (typeof navigator === 'undefined' || !('locks' in navigator)) return null;
    const locks: unknown = navigator.locks;
    return locks && typeof (locks as AutomationLockManager).request === 'function'
      ? (locks as AutomationLockManager)
      : null;
  } catch {
    // Some privacy modes throw on the property access itself.
    return null;
  }
}

function lockRefusal(): AgentTasteLedgerSerializedResultV2 {
  return Object.freeze({ ok: false as const, code: 'taste-lock-unavailable' as const });
}

function timeoutSignal(ms: number): AbortSignal | undefined {
  try {
    return AbortSignal.timeout(ms);
  } catch {
    // Without a timeout the request would wait for a holder that may be gone.
    return undefined;
  }
}

/**
 * Records one Keep or one proven Undo through the V2 row type, serialized
 * across tabs.
 *
 * CR4 writes only `kept` and `undone`. The `strength` aggregate on the same
 * row belongs to CR3 and is never touched here — CR4 sets no starting
 * position, orders nothing, and stores no free text about a person.
 *
 * The caller owes the precondition this cannot check: exactly one call per
 * settled verdict on an exact marked command (`.codex/cr4-undo-is-the-consent.md`
 * § 3.11's state machine). Never
 * throws; every non-recorded outcome is a code.
 */
export async function recordAgentTasteVerdictSerializedV2(
  operationClass: unknown,
  verdict: AgentTasteVerdictV1,
  options: AgentTasteLedgerSerializedOptionsV1 = {},
): Promise<AgentTasteLedgerSerializedResultV2> {
  const lockManager = options.lockManager === undefined ? ambientLockManager() : options.lockManager;
  if (!lockManager) return lockRefusal();
  const signal = timeoutSignal(options.lockTimeoutMs ?? AGENT_TASTE_LEDGER_LOCK_TIMEOUT_MS_V1);

  try {
    return await lockManager.request(
      // An injected manager owns its resource boundary and retains the base contract.
      options.lockManager === undefined ? scopedResourceName(AGENT_TASTE_LEDGER_LOCK_NAME_V1) : AGENT_TASTE_LEDGER_LOCK_NAME_V1,
      signal === undefined ? { mode: 'exclusive' } : { mode: 'exclusive', signal },
      // The read happens HERE, inside the lock. Reading outside it and merging
      // inside would reintroduce exactly the lost update this exists to stop.
      () => recordAgentTasteVerdictDurablyV2(operationClass, verdict, options.storage),
    );
  } catch {
    // An aborted wait, a rejected request, or a callback that threw. None of
    // them is a write, and none of them may reach the run.
    return lockRefusal();
  }
}
