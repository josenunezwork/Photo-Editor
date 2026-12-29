/**
 * Small, schema-neutral IndexedDB connection and transaction envelope.
 *
 * `open()` transfers connection ownership to its caller. `transact()` retains
 * ownership and closes the connection after every terminal path.
 */

export const DEFAULT_IDB_OPEN_TIMEOUT_MS = 8_000;

export interface IndexedDbMessages {
  readonly unavailable: string;
  readonly openFailed: string;
  readonly blocked: string;
  readonly timeout: string;
  readonly transactionAborted: string;
  readonly transactionFailed: string;
}

export interface IndexedDbEnvelopeConfig {
  readonly databaseName: string;
  readonly version: number;
  readonly indexedDb?: IDBFactory;
  readonly openDatabase?: (name: string, version: number) => IDBOpenDBRequest;
  readonly openTimeoutMs?: number;
  readonly syncOpenFailureFallback?: string;
  readonly upgrade: (db: IDBDatabase, tx: IDBTransaction | null) => void;
  readonly messages: IndexedDbMessages;
  /** The error for a database a newer version of the app has already raised; without it callers get the browser's `VersionError`. */
  readonly newerVersion?: () => Error;
}

export interface IndexedDbEnvelope {
  /** Returns a caller-owned connection; callers must close it. */
  open(): Promise<IDBDatabase>;
  /** Opens and closes a connection after transaction completion or failure. */
  transact<T>(stores: string | readonly string[], mode: IDBTransactionMode, work: (tx: IDBTransaction) => Promise<T>): Promise<T>;
}

/** Resolves a single IndexedDB request, mapping a null error to `failureMessage`. */
export function idbRequestResult<T>(request: IDBRequest<T>, failureMessage: string): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error(failureMessage));
  });
}

/** Opens a database at whatever version it has. Null, with nothing created, when it does not exist. The caller closes it. */
export function openExistingDatabase(name: string): Promise<IDBDatabase | null> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name);
    let absent = false;
    request.onupgradeneeded = () => { absent = true; request.transaction?.abort(); };
    request.onsuccess = () => {
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
    request.onerror = () => absent ? resolve(null) : reject(request.error ?? new Error('The database could not be opened.'));
  });
}

function requestError(event: Event | undefined): DOMException | null {
  const target = event?.target as { error?: unknown } | null | undefined;
  return target?.error instanceof DOMException ? target.error : null;
}

export function createIndexedDbEnvelope(config: IndexedDbEnvelopeConfig): IndexedDbEnvelope {
  const open = (): Promise<IDBDatabase> => new Promise((resolve, reject) => {
    const factory = config.indexedDb ?? globalThis.indexedDB;
    if (!config.openDatabase && !factory) {
      reject(new Error(config.messages.unavailable));
      return;
    }
    const openDatabase = config.openDatabase ?? ((name: string, version: number) => factory!.open(name, version));
    let request: IDBOpenDBRequest;
    try {
      request = openDatabase(config.databaseName, config.version);
    } catch (error) {
      if (config.syncOpenFailureFallback === undefined) throw error;
      reject(error instanceof Error ? error : new Error(config.syncOpenFailureFallback));
      return;
    }
    let settled = false;
    const finish = (): void => {
      settled = true;
      if (timeout !== undefined) clearTimeout(timeout);
    };
    request.onupgradeneeded = () => config.upgrade(request.result, request.transaction);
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
      reject(request.error?.name === 'VersionError' && config.newerVersion ? config.newerVersion()
        : request.error ?? new Error(config.messages.openFailed));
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

  const transact = async <T>(stores: string | readonly string[], mode: IDBTransactionMode, work: (tx: IDBTransaction) => Promise<T>): Promise<T> => {
    const db = await open();
    try {
      const tx = db.transaction(stores as string | string[], mode);
      const completion = new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error ?? new Error(config.messages.transactionAborted));
        // A failed request reaches here before the transaction records its own
        // error, so keep the request's error: its name (QuotaExceededError, say)
        // is what callers branch on.
        tx.onerror = (event) => reject(tx.error ?? requestError(event) ?? new Error(config.messages.transactionFailed));
      });
      try {
        const result = await work(tx);
        await completion;
        return result;
      } catch (error) {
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
