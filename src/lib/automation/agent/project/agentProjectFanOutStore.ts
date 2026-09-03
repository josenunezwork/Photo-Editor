/**
 * AX17 — isolated persistence for the project fan-out ledger.
 *
 * This database is local-only traversal metadata. It stores no brief text,
 * pixels, handles, consent, allowlist, proposal, provider response, or key.
 * Erase Local Data deletes the exact database name through PRIVATE_DATABASES.
 *
 * Writes use optimistic CAS on `recordDigest`, never a lease. Every public
 * read re-parses the exact-key digest-sealed record; corrupt data is surfaced
 * and is never repaired into an empty or successful traversal.
 */
import {
  canonicalStableJson,
  createAutomationIdbEnvelope,
  idbRequestResult,
  readExactDataRecord,
  type AutomationIdbEnvelope,
  type CanonicalJsonBudget,
} from '@/lib/automation/core/index';
import {
  AGENT_PROJECT_FANOUT_ID_PATTERN,
  fanOutLedgerProblem,
  parseAgentProjectFanOutRecordV1,
  validateAgentProjectFanOutTransitionV1,
  type AgentProjectFanOutRecordV1,
} from './agentProjectFanOutLedger';

export const AGENT_PROJECT_FANOUT_DB_NAME = 'gimpshop-agent-project-fanout';
export const AGENT_PROJECT_FANOUT_DB_VERSION = 1;
export const AGENT_PROJECT_FANOUT_STORE = 'fanOuts';
export const MAX_AGENT_PROJECT_FANOUTS = 20;

const RAW_RECORD_KEYS = Object.freeze([
  'version', 'id', 'plan', 'canaryDecision', 'lifecycle', 'items', 'updatedAt', 'authority', 'recordDigest',
]);

export interface AgentProjectFanOutStoreOptions {
  readonly databaseName?: string;
  readonly indexedDb?: IDBFactory;
  readonly openDatabase?: (name: string, version: number) => IDBOpenDBRequest;
  readonly openTimeoutMs?: number;
}

export type AgentProjectFanOutStoreUnavailableV1 = Readonly<{
  readonly status: 'unavailable';
  readonly reason: string;
}>;

export type AgentProjectFanOutStoreLoadResultV1 =
  | Readonly<{ readonly status: 'loaded'; readonly record: AgentProjectFanOutRecordV1 }>
  | Readonly<{ readonly status: 'not-found' }>
  | Readonly<{ readonly status: 'corrupt'; readonly reason: string }>
  | AgentProjectFanOutStoreUnavailableV1;

export type AgentProjectFanOutStoreListResultV1 =
  | Readonly<{ readonly status: 'listed'; readonly records: readonly AgentProjectFanOutRecordV1[] }>
  | Readonly<{ readonly status: 'corrupt'; readonly reason: string }>
  | AgentProjectFanOutStoreUnavailableV1;

export type AgentProjectFanOutStoreCreateResultV1 =
  | Readonly<{ readonly status: 'stored'; readonly record: AgentProjectFanOutRecordV1; readonly evictedIds: readonly string[] }>
  | Readonly<{ readonly status: 'duplicate' }>
  | Readonly<{ readonly status: 'invalid' }>
  | Readonly<{ readonly status: 'at-capacity' }>
  | Readonly<{ readonly status: 'corrupt'; readonly reason: string }>
  | AgentProjectFanOutStoreUnavailableV1;

export type AgentProjectFanOutStoreUpdateResultV1 =
  | Readonly<{ readonly status: 'updated'; readonly record: AgentProjectFanOutRecordV1 }>
  | Readonly<{ readonly status: 'not-found' }>
  | Readonly<{ readonly status: 'conflict' }>
  | Readonly<{ readonly status: 'invalid' }>
  | Readonly<{ readonly status: 'invalid-transition' }>
  | Readonly<{ readonly status: 'corrupt'; readonly reason: string }>
  | AgentProjectFanOutStoreUnavailableV1;

export type AgentProjectFanOutStoreDeleteResultV1 =
  | Readonly<{ readonly status: 'deleted' }>
  | Readonly<{ readonly status: 'not-found' }>
  | AgentProjectFanOutStoreUnavailableV1;

export type AgentProjectFanOutStoreClearResultV1 =
  | Readonly<{ readonly status: 'cleared'; readonly deleted: number }>
  | AgentProjectFanOutStoreUnavailableV1;

export interface AgentProjectFanOutStorePortV1 {
  load(id: string): Promise<AgentProjectFanOutStoreLoadResultV1>;
  list(): Promise<AgentProjectFanOutStoreListResultV1>;
  create(record: AgentProjectFanOutRecordV1): Promise<AgentProjectFanOutStoreCreateResultV1>;
  update(input: Readonly<{
    readonly id: string;
    readonly expectedRecordDigest: string;
    readonly next: AgentProjectFanOutRecordV1;
  }>): Promise<AgentProjectFanOutStoreUpdateResultV1>;
}

class CorruptFanOutRowError extends Error {}
class ConcurrentFanOutRowError extends Error {}

const ROW_COMPARE_BUDGET: CanonicalJsonBudget = Object.freeze({
  maxDepth: 5,
  maxNodes: 1_024,
  maxStringCodeUnits: 64 * 1_024,
  maxUtf8Bytes: 128 * 1_024,
});

function freeze<T>(value: T): T {
  return Object.freeze(value);
}

function unavailableReason(error: unknown): string {
  return error instanceof Error && error.message.length > 0
    ? error.message
    : 'Project fan-out storage is unavailable.';
}

function unavailable(error: unknown): AgentProjectFanOutStoreUnavailableV1 {
  return freeze({ status: 'unavailable' as const, reason: unavailableReason(error) });
}

function rawRecordMetadata(value: unknown): Readonly<{
  readonly id: string;
  readonly lifecycle: unknown;
  readonly updatedAt: number;
  readonly recordDigest: string;
}> | null {
  const record = readExactDataRecord(value, { required: RAW_RECORD_KEYS });
  if (!record
    || typeof record.id !== 'string'
    || !AGENT_PROJECT_FANOUT_ID_PATTERN.test(record.id)
    || typeof record.updatedAt !== 'number'
    || !Number.isSafeInteger(record.updatedAt)
    || typeof record.recordDigest !== 'string'
    || !/^[a-f0-9]{64}$/.test(record.recordDigest)) return null;
  return freeze({
    id: record.id,
    lifecycle: record.lifecycle,
    updatedAt: record.updatedAt,
    recordDigest: record.recordDigest,
  });
}

function rawRecordMatchesParsed(value: unknown, parsed: AgentProjectFanOutRecordV1): boolean {
  try {
    return canonicalStableJson(value, ROW_COMPARE_BUDGET)
      === canonicalStableJson(parsed, ROW_COMPARE_BUDGET);
  } catch {
    return false;
  }
}

function isFreshFanOutRecord(record: AgentProjectFanOutRecordV1): boolean {
  return record.lifecycle === 'active'
    && record.canaryDecision === 'pending'
    && record.items.every((item) => item.status === 'pending'
      && item.openedAt === null
      && item.endedAt === null
      && item.runKey === null
      && item.terminalStatus === null
      && item.skipReason === null);
}

export class AgentProjectFanOutStore implements AgentProjectFanOutStorePortV1 {
  private readonly envelope: AutomationIdbEnvelope;

  constructor(options: AgentProjectFanOutStoreOptions = {}) {
    this.envelope = createAutomationIdbEnvelope({
      databaseName: options.databaseName ?? AGENT_PROJECT_FANOUT_DB_NAME,
      version: AGENT_PROJECT_FANOUT_DB_VERSION,
      indexedDb: options.indexedDb,
      openDatabase: options.openDatabase,
      openTimeoutMs: options.openTimeoutMs,
      syncOpenFailureFallback: 'Failed to open the project fan-out database.',
      upgrade: (db) => {
        if (!db.objectStoreNames.contains(AGENT_PROJECT_FANOUT_STORE)) {
          const store = db.createObjectStore(AGENT_PROJECT_FANOUT_STORE, { keyPath: 'id' });
          store.createIndex('byUpdatedAt', 'updatedAt');
        }
      },
      messages: {
        unavailable: 'IndexedDB is unavailable; project fan-out cannot be persisted.',
        openFailed: 'Failed to open the project fan-out database.',
        blocked: 'Project fan-out database upgrade is blocked by another open connection.',
        timeout: 'Timed out opening the project fan-out database.',
        transactionAborted: 'Project fan-out transaction aborted.',
        transactionFailed: 'Project fan-out transaction failed.',
      },
    });
  }

  private transact<T>(
    mode: IDBTransactionMode,
    work: (store: IDBObjectStore) => Promise<T>,
  ): Promise<T> {
    return this.envelope.transact(AGENT_PROJECT_FANOUT_STORE, mode, (tx) =>
      work(tx.objectStore(AGENT_PROJECT_FANOUT_STORE)),
    );
  }

  async load(id: string): Promise<AgentProjectFanOutStoreLoadResultV1> {
    if (!AGENT_PROJECT_FANOUT_ID_PATTERN.test(id)) return freeze({ status: 'not-found' as const });
    let raw: unknown;
    try {
      raw = await this.transact('readonly', (store) =>
        idbRequestResult(store.get(id), 'Project fan-out read failed.'),
      );
    } catch (error) {
      return unavailable(error);
    }
    if (raw === undefined) return freeze({ status: 'not-found' as const });
    const record = await parseAgentProjectFanOutRecordV1(raw);
    return record
      ? freeze({ status: 'loaded' as const, record })
      : freeze({ status: 'corrupt' as const, reason: 'Stored project fan-out record is invalid.' });
  }

  async list(): Promise<AgentProjectFanOutStoreListResultV1> {
    let raw: unknown[];
    try {
      raw = await this.transact('readonly', (store) =>
        idbRequestResult(store.getAll(), 'Project fan-out list failed.'),
      );
    } catch (error) {
      return unavailable(error);
    }
    const records: AgentProjectFanOutRecordV1[] = [];
    for (const row of raw) {
      const record = await parseAgentProjectFanOutRecordV1(row);
      if (!record) {
        return freeze({ status: 'corrupt' as const, reason: 'Stored project fan-out ledger is malformed.' });
      }
      records.push(record);
    }
    records.sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
    return freeze({ status: 'listed' as const, records: freeze(records) });
  }

  async create(recordInput: AgentProjectFanOutRecordV1): Promise<AgentProjectFanOutStoreCreateResultV1> {
    const record = await parseAgentProjectFanOutRecordV1(recordInput);
    if (!record || fanOutLedgerProblem(record) !== null || !isFreshFanOutRecord(record)) {
      return freeze({ status: 'invalid' as const });
    }
    const preflight = await this.list();
    if (preflight.status === 'unavailable' || preflight.status === 'corrupt') return preflight;
    const verifiedById = new Map(preflight.records.map((candidate) => [candidate.id, candidate]));
    try {
      return await this.transact('readwrite', async (store) => {
        const existing = await idbRequestResult(store.get(record.id), 'Project fan-out duplicate check failed.');
        if (existing !== undefined) return freeze({ status: 'duplicate' as const });
        const rawRows = await idbRequestResult(store.getAll(), 'Project fan-out capacity check failed.');
        if (rawRows.length !== verifiedById.size) {
          throw new ConcurrentFanOutRowError('Project fan-out storage changed during the capacity check.');
        }
        const rows = rawRows.map((row) => {
          const metadata = rawRecordMetadata(row);
          if (!metadata) throw new CorruptFanOutRowError('Stored project fan-out ledger is malformed.');
          const verified = verifiedById.get(metadata.id);
          if (!verified || metadata.recordDigest !== verified.recordDigest) {
            throw new ConcurrentFanOutRowError('Project fan-out storage changed during the capacity check.');
          }
          if (!rawRecordMatchesParsed(row, verified)) {
            throw new CorruptFanOutRowError('Stored project fan-out ledger is malformed.');
          }
          return verified;
        });
        const evictedIds: string[] = [];
        while (rows.length >= MAX_AGENT_PROJECT_FANOUTS) {
          let oldestClosed = -1;
          for (let index = 0; index < rows.length; index += 1) {
            const candidate = rows[index]!;
            if (candidate.lifecycle !== 'closed') continue;
            if (oldestClosed === -1
              || candidate.updatedAt < rows[oldestClosed]!.updatedAt
              || (candidate.updatedAt === rows[oldestClosed]!.updatedAt
                && candidate.id.localeCompare(rows[oldestClosed]!.id) < 0)) oldestClosed = index;
          }
          if (oldestClosed === -1) return freeze({ status: 'at-capacity' as const });
          const [evicted] = rows.splice(oldestClosed, 1);
          await idbRequestResult(store.delete(evicted!.id), 'Project fan-out eviction failed.');
          evictedIds.push(evicted!.id);
        }
        await idbRequestResult(store.add(record), 'Project fan-out write failed.');
        return freeze({
          status: 'stored' as const,
          record,
          evictedIds: freeze(evictedIds),
        });
      });
    } catch (error) {
      if (error instanceof CorruptFanOutRowError) {
        return freeze({ status: 'corrupt' as const, reason: error.message });
      }
      if (error instanceof ConcurrentFanOutRowError) return unavailable(error);
      return unavailable(error);
    }
  }

  async update(input: Readonly<{
    readonly id: string;
    readonly expectedRecordDigest: string;
    readonly next: AgentProjectFanOutRecordV1;
  }>): Promise<AgentProjectFanOutStoreUpdateResultV1> {
    const next = await parseAgentProjectFanOutRecordV1(input.next);
    if (!next || next.id !== input.id) return freeze({ status: 'invalid' as const });
    const loaded = await this.load(input.id);
    if (loaded.status === 'not-found' || loaded.status === 'corrupt' || loaded.status === 'unavailable') return loaded;
    if (loaded.record.recordDigest !== input.expectedRecordDigest) return freeze({ status: 'conflict' as const });
    if (validateAgentProjectFanOutTransitionV1(loaded.record, next) !== 'ok') {
      return freeze({ status: 'invalid-transition' as const });
    }
    try {
      return await this.transact('readwrite', async (store) => {
        const raw = await idbRequestResult(store.get(input.id), 'Project fan-out CAS read failed.');
        if (raw === undefined) return freeze({ status: 'not-found' as const });
        const metadata = rawRecordMetadata(raw);
        if (!metadata) throw new CorruptFanOutRowError('Stored project fan-out record is invalid.');
        if (metadata.recordDigest !== input.expectedRecordDigest) return freeze({ status: 'conflict' as const });
        if (!rawRecordMatchesParsed(raw, loaded.record)) {
          throw new CorruptFanOutRowError('Stored project fan-out record is invalid.');
        }
        await idbRequestResult(store.put(next), 'Project fan-out CAS write failed.');
        return freeze({ status: 'updated' as const, record: next });
      });
    } catch (error) {
      if (error instanceof CorruptFanOutRowError) {
        return freeze({ status: 'corrupt' as const, reason: error.message });
      }
      return unavailable(error);
    }
  }

  async delete(id: string): Promise<AgentProjectFanOutStoreDeleteResultV1> {
    if (!AGENT_PROJECT_FANOUT_ID_PATTERN.test(id)) return freeze({ status: 'not-found' as const });
    try {
      return await this.transact('readwrite', async (store) => {
        const existing = await idbRequestResult(store.get(id), 'Project fan-out delete lookup failed.');
        if (existing === undefined) return freeze({ status: 'not-found' as const });
        await idbRequestResult(store.delete(id), 'Project fan-out delete failed.');
        return freeze({ status: 'deleted' as const });
      });
    } catch (error) {
      return unavailable(error);
    }
  }

  async clearAll(): Promise<AgentProjectFanOutStoreClearResultV1> {
    try {
      return await this.transact('readwrite', async (store) => {
        const deleted = await idbRequestResult(store.count(), 'Project fan-out clear count failed.');
        await idbRequestResult(store.clear(), 'Project fan-out clear failed.');
        return freeze({ status: 'cleared' as const, deleted });
      });
    } catch (error) {
      return unavailable(error);
    }
  }
}

let sharedDefaultStore: AgentProjectFanOutStore | null = null;

export function defaultAgentProjectFanOutStore(): AgentProjectFanOutStore {
  sharedDefaultStore ??= new AgentProjectFanOutStore();
  return sharedDefaultStore;
}
