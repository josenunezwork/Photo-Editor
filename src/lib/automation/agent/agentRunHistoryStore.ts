/**
 * Agent Run history — a bounded, local-only IndexedDB ledger of finished runs.
 *
 * Each entry pairs the run's existing privacy-redacted receipt (stored as-is,
 * treated as opaque data by this module) with a bounded telemetry summary and
 * the terminal status, so a finished run stays browsable instead of
 * evaporating when the workspace unmounts.
 *
 * ## `goalText` retention (LOCAL-ONLY, user-authored)
 * The goal text the user typed is retained here purely so the user can
 * recognize their own past runs. It is:
 * - **never uploaded** — this database (`gimpshop-agent-run-history`) is
 *   client-only IndexedDB, exactly like the library databases; no code path
 *   sends it to the control plane or any provider;
 * - **never added to receipts or handoffs** — the receipt object is stored
 *   as-is and is never rewritten to include the goal text; exports of the
 *   receipt remain goal-free;
 * - **deletable** — `deleteEntry` and `clearAll` remove it permanently, and
 *   LRU eviction removes it automatically once the cap is reached.
 *
 * ## Fail-closed behavior
 * History being unavailable is never a run failure: open/upgrade errors,
 * blocked upgrades, and timeouts surface as `{ status: 'unavailable' }`
 * results instead of exceptions, and undecodable rows are counted by `list()`
 * rather than silently trusted (they are deleted, undecoded, once they age
 * past the LRU cap). Oversized entries are rejected outright — never
 * truncated.
 */
import {
  AutomationCoreValidationError,
  canonicalStableJson,
  readExactDataRecord,
  type CanonicalJsonBudget,
} from '../core/index';
import {
  AGENT_RUN_ID_PATTERN,
  AGENT_RUN_STATUS_CODE_PATTERN,
  safeAgentRunGoalTextV1,
} from './agentRunProtocol';
import type { AgentRunReceiptV1 } from './agentRunReceipt';
import {
  parseAgentRunTelemetrySummaryV1,
  type AgentRunTelemetrySummaryV1,
} from './agentRunTelemetry';

export const AGENT_RUN_HISTORY_DB_NAME = 'gimpshop-agent-run-history';
export const AGENT_RUN_HISTORY_DB_VERSION = 1;
export const AGENT_RUN_HISTORY_STORE = 'runs';

/** Newest-by-`endedAt` entries retained; older entries are evicted. */
export const MAX_AGENT_RUN_HISTORY_ENTRIES = 50;
/** Canonical-JSON byte bound per entry. Oversized entries are rejected, never truncated. */
export const MAX_AGENT_RUN_HISTORY_ENTRY_BYTES = 64 * 1024;
export const MAX_AGENT_RUN_HISTORY_GOAL_CHARS = 2_000;

const DEFAULT_OPEN_TIMEOUT_MS = 8_000;
const MAX_ENDED_AT_MS = 8.64e15; // ECMAScript maximum Date time value.
// Entry ids, status codes, and retained goal text reuse the protocol's own
// closed grammars (control, bidi, zero-width, and other invisible characters
// stay forbidden in goal text).
const ENTRY_ID = AGENT_RUN_ID_PATTERN;
const TERMINAL_STATUS = AGENT_RUN_STATUS_CODE_PATTERN;

/**
 * Structural bound applied to a whole entry before it is persisted and again
 * when it is read back. The byte cap is the contract; the node/string caps
 * keep canonicalization itself bounded on hostile stored data. Exported so
 * history UI can canonicalize a stored entry's receipt under the same bound.
 */
export const AGENT_RUN_HISTORY_ENTRY_CANONICAL_BUDGET: CanonicalJsonBudget = Object.freeze({
  maxDepth: 16,
  maxNodes: 4_096,
  maxStringCodeUnits: 65_536,
  maxUtf8Bytes: MAX_AGENT_RUN_HISTORY_ENTRY_BYTES,
});

export interface AgentRunHistoryEntryV1 {
  readonly schemaVersion: 1;
  readonly id: string;
  /** Milliseconds since the epoch when the run reached its terminal state. */
  readonly endedAt: number;
  /** Enum-driven local status code (mirrors the receipt's terminal status). */
  readonly terminalStatus: string;
  /** The existing privacy-redacted receipt, stored as-is and treated as opaque. */
  readonly receipt: AgentRunReceiptV1;
  /** LOCAL-ONLY user-authored goal text; see the module docs. May be empty. */
  readonly goalText: string;
  readonly telemetry: AgentRunTelemetrySummaryV1;
}

export interface AgentRunHistoryAppendInputV1 {
  readonly id: string;
  readonly endedAt: number;
  readonly terminalStatus: string;
  readonly receipt: AgentRunReceiptV1;
  readonly goalText: string;
  readonly telemetry: AgentRunTelemetrySummaryV1;
}

export type AgentRunHistoryAppendResult =
  | {
      status: 'stored';
      entry: AgentRunHistoryEntryV1;
      /** Ids evicted by the LRU cap, oldest first. */
      evictedIds: readonly string[];
    }
  | { status: 'duplicate'; id: string }
  | { status: 'rejected-oversized'; maxBytes: number }
  | { status: 'invalid'; reason: string }
  | { status: 'unavailable'; reason: string };

export type AgentRunHistoryListResult =
  | {
      status: 'listed';
      /** Newest first by `endedAt` (id tiebreak). */
      entries: readonly AgentRunHistoryEntryV1[];
      corruptCount: number;
    }
  | { status: 'unavailable'; reason: string };

export type AgentRunHistoryDeleteResult =
  | { status: 'deleted' }
  | { status: 'missing' }
  | { status: 'unavailable'; reason: string };

export type AgentRunHistoryClearResult =
  | { status: 'cleared'; deleted: number }
  | { status: 'unavailable'; reason: string };

export interface AgentRunHistoryStoreOptions {
  databaseName?: string;
  indexedDb?: IDBFactory;
  openTimeoutMs?: number;
  /** Test seam for deterministic blocked/timeout behavior. */
  openDatabase?: (name: string, version: number) => IDBOpenDBRequest;
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error('Agent run history request failed.'));
  });
}

function unavailableReason(error: unknown): string {
  return error instanceof Error && error.message.length > 0
    ? error.message
    : 'Agent run history is unavailable.';
}

/**
 * Opaque receipt guard. Deep validation is owned by `agentRunReceipt.ts`;
 * this store only requires plain, canonicalizable data carrying a version
 * string, and stores the object as-is.
 */
function looksLikeOpaqueReceipt(value: unknown): value is AgentRunReceiptV1 {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const version = (value as { version?: unknown }).version;
  return typeof version === 'string' && version.length > 0;
}

function validateScalarFields(
  input: Readonly<{
    id: unknown;
    endedAt: unknown;
    terminalStatus: unknown;
    goalText: unknown;
  }>,
): string | null {
  if (typeof input.id !== 'string' || !ENTRY_ID.test(input.id)) {
    return 'entry id is invalid';
  }
  if (
    typeof input.endedAt !== 'number' ||
    !Number.isSafeInteger(input.endedAt) ||
    input.endedAt < 0 ||
    input.endedAt > MAX_ENDED_AT_MS
  ) {
    return 'endedAt must be a non-negative epoch-millisecond integer';
  }
  if (
    typeof input.terminalStatus !== 'string' ||
    !TERMINAL_STATUS.test(input.terminalStatus)
  ) {
    return 'terminalStatus must be a lowercase status code';
  }
  if (safeAgentRunGoalTextV1(input.goalText, 0, MAX_AGENT_RUN_HISTORY_GOAL_CHARS) === null) {
    return 'goalText must be bounded, NFKC-normalized text without control or invisible characters';
  }
  return null;
}

type EntryBuildResult =
  | { ok: true; entry: AgentRunHistoryEntryV1 }
  | { ok: false; result: AgentRunHistoryAppendResult };

function buildEntry(input: AgentRunHistoryAppendInputV1): EntryBuildResult {
  const scalarProblem = validateScalarFields(input);
  if (scalarProblem) return { ok: false, result: { status: 'invalid', reason: scalarProblem } };
  if (!looksLikeOpaqueReceipt(input.receipt)) {
    return { ok: false, result: { status: 'invalid', reason: 'receipt is not a versioned data object' } };
  }
  const telemetry = parseAgentRunTelemetrySummaryV1(input.telemetry);
  if (!telemetry) {
    return { ok: false, result: { status: 'invalid', reason: 'telemetry summary is invalid' } };
  }
  const entry: AgentRunHistoryEntryV1 = {
    schemaVersion: 1,
    id: input.id,
    endedAt: input.endedAt,
    terminalStatus: input.terminalStatus,
    receipt: input.receipt,
    goalText: input.goalText,
    telemetry,
  };
  try {
    canonicalStableJson(entry, AGENT_RUN_HISTORY_ENTRY_CANONICAL_BUDGET);
  } catch (error) {
    if (
      error instanceof AutomationCoreValidationError &&
      error.message.includes('exceeds')
    ) {
      return {
        ok: false,
        result: { status: 'rejected-oversized', maxBytes: MAX_AGENT_RUN_HISTORY_ENTRY_BYTES },
      };
    }
    return { ok: false, result: { status: 'invalid', reason: 'entry is not bounded plain data' } };
  }
  return { ok: true, entry };
}

function decodeStoredEntry(value: unknown): AgentRunHistoryEntryV1 | null {
  try {
    const record = readExactDataRecord(value, {
      required: [
        'schemaVersion',
        'id',
        'endedAt',
        'terminalStatus',
        'receipt',
        'goalText',
        'telemetry',
      ],
    });
    if (!record || record.schemaVersion !== 1) return null;
    if (
      validateScalarFields({
        id: record.id,
        endedAt: record.endedAt,
        terminalStatus: record.terminalStatus,
        goalText: record.goalText,
      }) !== null
    )
      return null;
    if (!looksLikeOpaqueReceipt(record.receipt)) return null;
    const telemetry = parseAgentRunTelemetrySummaryV1(record.telemetry);
    if (!telemetry) return null;
    const entry: AgentRunHistoryEntryV1 = {
      schemaVersion: 1,
      id: record.id as string,
      endedAt: record.endedAt as number,
      terminalStatus: record.terminalStatus as string,
      receipt: record.receipt,
      goalText: record.goalText as string,
      telemetry,
    };
    // Re-apply the byte bound on read so a row edited out-of-band cannot
    // smuggle unbounded data back into the UI.
    canonicalStableJson(entry, AGENT_RUN_HISTORY_ENTRY_CANONICAL_BUDGET);
    return entry;
  } catch {
    return null;
  }
}

function newestFirst(left: AgentRunHistoryEntryV1, right: AgentRunHistoryEntryV1): number {
  return right.endedAt - left.endedAt || left.id.localeCompare(right.id);
}

/**
 * Enforces the LRU cap without decoding rows: only when the store holds more
 * than {@link MAX_AGENT_RUN_HISTORY_ENTRIES} rows, the `byEndedAt` index is
 * walked newest-first and everything past the cap is deleted in the same
 * transaction. Returns the evicted ids, oldest first.
 */
async function evictBeyondCap(store: IDBObjectStore): Promise<string[]> {
  const count = await requestResult(store.count());
  if (count <= MAX_AGENT_RUN_HISTORY_ENTRIES) return [];
  const evictedIds: string[] = [];
  await new Promise<void>((resolve, reject) => {
    const cursorRequest = store.index('byEndedAt').openCursor(null, 'prev');
    let retainedNewest = false;
    cursorRequest.onsuccess = () => {
      const cursor = cursorRequest.result;
      if (!cursor) {
        resolve();
        return;
      }
      if (!retainedNewest) {
        retainedNewest = true;
        cursor.advance(MAX_AGENT_RUN_HISTORY_ENTRIES);
        return;
      }
      if (typeof cursor.primaryKey === 'string') evictedIds.push(cursor.primaryKey);
      cursor.delete();
      cursor.continue();
    };
    cursorRequest.onerror = () =>
      reject(cursorRequest.error ?? new Error('Agent run history eviction failed.'));
  });
  return evictedIds.reverse();
}

export class AgentRunHistoryStore {
  private readonly options: AgentRunHistoryStoreOptions;

  constructor(options: AgentRunHistoryStoreOptions = {}) {
    this.options = options;
  }

  private open(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const factory = this.options.indexedDb ?? globalThis.indexedDB;
      if (!this.options.openDatabase && !factory) {
        reject(new Error('IndexedDB is unavailable; agent run history cannot be persisted.'));
        return;
      }
      const open =
        this.options.openDatabase ??
        ((name: string, version: number) => factory.open(name, version));
      let request: IDBOpenDBRequest;
      try {
        request = open(
          this.options.databaseName ?? AGENT_RUN_HISTORY_DB_NAME,
          AGENT_RUN_HISTORY_DB_VERSION,
        );
      } catch (error) {
        reject(error instanceof Error ? error : new Error('Failed to open agent run history database.'));
        return;
      }
      let settled = false;
      let timeout: ReturnType<typeof setTimeout> | undefined;
      const finish = (): void => {
        settled = true;
        if (timeout !== undefined) clearTimeout(timeout);
      };
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(AGENT_RUN_HISTORY_STORE)) {
          const runs = db.createObjectStore(AGENT_RUN_HISTORY_STORE, { keyPath: 'id' });
          runs.createIndex('byEndedAt', 'endedAt');
        }
      };
      request.onsuccess = () => {
        if (settled) {
          request.result.close();
          return;
        }
        finish();
        request.result.onversionchange = () => request.result.close();
        resolve(request.result);
      };
      request.onerror = () => {
        if (settled) return;
        finish();
        reject(request.error ?? new Error('Failed to open agent run history database.'));
      };
      request.onblocked = () => {
        if (settled) return;
        finish();
        reject(new Error('Agent run history database upgrade blocked by another open connection.'));
      };
      timeout = setTimeout(() => {
        if (settled) return;
        finish();
        reject(new Error('Timed out opening agent run history database.'));
      }, this.options.openTimeoutMs ?? DEFAULT_OPEN_TIMEOUT_MS);
    });
  }

  private async transact<T>(
    mode: IDBTransactionMode,
    work: (store: IDBObjectStore) => Promise<T>,
  ): Promise<T> {
    const db = await this.open();
    const tx = db.transaction(AGENT_RUN_HISTORY_STORE, mode);
    const completion = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error('Agent run history transaction aborted.'));
      tx.onerror = () => reject(tx.error ?? new Error('Agent run history transaction failed.'));
    });
    try {
      const result = await work(tx.objectStore(AGENT_RUN_HISTORY_STORE));
      await completion;
      return result;
    } catch (error) {
      try {
        tx.abort();
      } catch {
        // A request/transaction error may already have completed the abort.
      }
      void completion.catch(() => undefined);
      throw error;
    } finally {
      db.close();
    }
  }

  /**
   * Persists one finished run and enforces the LRU cap in the same
   * transaction: the oldest rows (by `endedAt`, key tiebreak) beyond
   * {@link MAX_AGENT_RUN_HISTORY_ENTRIES} are evicted via the `byEndedAt`
   * index without decoding any stored row.
   */
  async append(input: AgentRunHistoryAppendInputV1): Promise<AgentRunHistoryAppendResult> {
    const built = buildEntry(input);
    if (!built.ok) return built.result;
    const entry = built.entry;
    try {
      return await this.transact('readwrite', async (store) => {
        const existing = await requestResult(store.get(entry.id));
        if (existing !== undefined) {
          return { status: 'duplicate', id: entry.id } satisfies AgentRunHistoryAppendResult;
        }
        await requestResult(store.add(entry));
        const evictedIds = await evictBeyondCap(store);
        return { status: 'stored', entry, evictedIds } satisfies AgentRunHistoryAppendResult;
      });
    } catch (error) {
      return { status: 'unavailable', reason: unavailableReason(error) };
    }
  }

  /** Lists retained runs newest-first. Undecodable rows are counted, not returned. */
  async list(): Promise<AgentRunHistoryListResult> {
    try {
      return await this.transact('readonly', async (store) => {
        const raw = await requestResult(store.getAll());
        const entries: AgentRunHistoryEntryV1[] = [];
        let corruptCount = 0;
        for (const row of raw) {
          const decoded = decodeStoredEntry(row);
          if (decoded) entries.push(decoded);
          else corruptCount += 1;
        }
        entries.sort(newestFirst);
        return { status: 'listed', entries, corruptCount } satisfies AgentRunHistoryListResult;
      });
    } catch (error) {
      return { status: 'unavailable', reason: unavailableReason(error) };
    }
  }

  /** Deletes one entry (including its retained `goalText`) permanently. */
  async deleteEntry(id: string): Promise<AgentRunHistoryDeleteResult> {
    if (typeof id !== 'string' || !ENTRY_ID.test(id)) return { status: 'missing' };
    try {
      return await this.transact('readwrite', async (store) => {
        const existing = await requestResult(store.get(id));
        if (existing === undefined) return { status: 'missing' } satisfies AgentRunHistoryDeleteResult;
        await requestResult(store.delete(id));
        return { status: 'deleted' } satisfies AgentRunHistoryDeleteResult;
      });
    } catch (error) {
      return { status: 'unavailable', reason: unavailableReason(error) };
    }
  }

  /** Deletes every retained run (including all `goalText`) permanently. */
  async clearAll(): Promise<AgentRunHistoryClearResult> {
    try {
      return await this.transact('readwrite', async (store) => {
        const count = await requestResult(store.count());
        await requestResult(store.clear());
        return { status: 'cleared', deleted: count } satisfies AgentRunHistoryClearResult;
      });
    } catch (error) {
      return { status: 'unavailable', reason: unavailableReason(error) };
    }
  }
}

let sharedDefaultStore: AgentRunHistoryStore | null = null;

/**
 * Lazy shared default-configuration store, so UI call sites reuse one
 * instance instead of each constructing their own.
 */
export function defaultAgentRunHistoryStore(): AgentRunHistoryStore {
  sharedDefaultStore ??= new AgentRunHistoryStore();
  return sharedDefaultStore;
}
