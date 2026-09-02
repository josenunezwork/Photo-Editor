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
  agentTasteDirectionV1,
  agentTasteStrengthLeanV1,
  parseAgentTasteLedgerTextV1,
  recordAgentTasteStrengthPickV1,
  recordAgentTasteVerdictV1,
  serializeAgentTasteLedgerV1,
  type AgentTasteDirectionV1,
  type AgentTasteLedgerV1,
  type AgentTasteStrengthLeanV1,
  type AgentTasteVerdictV1,
} from './agentTasteLedger';
import type { AgentOperationClassV1 } from './operation/agentOperationAllowlist';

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
