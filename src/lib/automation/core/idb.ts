/**
 * Shared IndexedDB envelope for the automation stores.
 *
 * One implementation of the open/blocked/timeout/versionchange and
 * transaction-completion semantics that the jobs ledger, procedure-skill
 * memory, and agent-run history stores previously each carried as private
 * copies. The envelope is configuration-driven: each store keeps its exact
 * public error copy, schema upgrade, and database identity. It owns no
 * policy, no schema, and no retention semantics — the layers above it
 * (Web Locks, fencing epochs, LRU caps, validation) are untouched.
 */

export const DEFAULT_IDB_OPEN_TIMEOUT_MS = 8_000;

export interface AutomationIdbMessages {
  /** IndexedDB is missing and no open seam was injected. */
  readonly unavailable: string;
  /** Fallback when the open request errors without an `error` value. */
  readonly openFailed: string;
  /** A version upgrade is blocked by another open connection. */
  readonly blocked: string;
  /** The open request neither succeeded, errored, nor blocked in time. */
  readonly timeout: string;
  /** Fallback when a transaction aborts without an `error` value. */
  readonly transactionAborted: string;
  /** Fallback when a transaction errors without an `error` value. */
  readonly transactionFailed: string;
}

export interface AutomationIdbEnvelopeConfig {
  readonly databaseName: string;
  readonly version: number;
  readonly indexedDb?: IDBFactory;
  /** Test seam for deterministic blocked/timeout behavior. */
  readonly openDatabase?: (name: string, version: number) => IDBOpenDBRequest;
  readonly openTimeoutMs?: number;
  /**
   * When set, a synchronous throw from the open call rejects with the thrown
   * Error (or an Error carrying this fallback message for non-Error values).
   * When absent, the thrown value propagates to the caller unchanged.
   */
  readonly syncOpenFailureFallback?: string;
  /** Store/index creation; `tx` is the upgrade transaction when one exists. */
  readonly upgrade: (db: IDBDatabase, tx: IDBTransaction | null) => void;
  readonly messages: AutomationIdbMessages;
}

export interface AutomationIdbEnvelope {
  open(): Promise<IDBDatabase>;
  transact<T>(
    stores: string | readonly string[],
    mode: IDBTransactionMode,
    work: (tx: IDBTransaction) => Promise<T>,
  ): Promise<T>;
}

/** Resolves a single IndexedDB request, mapping a null error to `failureMessage`. */
export function idbRequestResult<T>(request: IDBRequest<T>, failureMessage: string): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error(failureMessage));
  });
}

export function createAutomationIdbEnvelope(config: AutomationIdbEnvelopeConfig): AutomationIdbEnvelope {
  const open = (): Promise<IDBDatabase> =>
    new Promise((resolve, reject) => {
      const factory = config.indexedDb ?? globalThis.indexedDB;
      if (!config.openDatabase && !factory) {
        reject(new Error(config.messages.unavailable));
        return;
      }
      const openDatabase = config.openDatabase
        ?? ((name: string, version: number) => factory!.open(name, version));
      let request: IDBOpenDBRequest;
      try {
        request = openDatabase(config.databaseName, config.version);
      } catch (error) {
        // Without a fallback the raw value propagates (rejecting the promise),
        // matching stores that never guarded the synchronous open call.
        if (config.syncOpenFailureFallback === undefined) throw error;
        reject(error instanceof Error ? error : new Error(config.syncOpenFailureFallback));
        return;
      }
      let settled = false;
      const finish = (): void => {
        settled = true;
        if (timeout !== undefined) clearTimeout(timeout);
      };
      request.onupgradeneeded = () => {
        config.upgrade(request.result, request.transaction);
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
        reject(request.error ?? new Error(config.messages.openFailed));
      };
      request.onblocked = () => {
        if (settled) return;
        finish();
        reject(new Error(config.messages.blocked));
      };
      const timeout: ReturnType<typeof setTimeout> = setTimeout(() => {
        if (settled) return;
        finish();
        reject(new Error(config.messages.timeout));
      }, config.openTimeoutMs ?? DEFAULT_IDB_OPEN_TIMEOUT_MS);
    });

  const transact = async <T>(
    stores: string | readonly string[],
    mode: IDBTransactionMode,
    work: (tx: IDBTransaction) => Promise<T>,
  ): Promise<T> => {
    const db = await open();
    try {
      const tx = db.transaction(stores as string | string[], mode);
      const completion = new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error ?? new Error(config.messages.transactionAborted));
        tx.onerror = () => reject(tx.error ?? new Error(config.messages.transactionFailed));
      });
      try {
        const result = await work(tx);
        await completion;
        return result;
      } catch (error) {
        // Retain the terminal rejection before aborting, but do not await it:
        // injected or browser transactions can fail to dispatch a terminal event.
        void completion.catch(() => undefined);
        try {
          tx.abort();
        } catch {
          // A request/transaction error may already have completed the abort.
        }
        throw error;
      }
    } finally {
      db.close();
    }
  };

  return Object.freeze({ open, transact });
}
