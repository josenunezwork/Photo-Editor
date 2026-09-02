import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { AUTOMATION_CORE_BUDGETS } from '@/lib/automation/core/budgets';

const KEY_STORE = 'keys';
const KEY_ID = 'creative-studio-row-hmac-v1';
const INTEGRITY_VERSION = 1;
const TAG = /^[a-f0-9]{64}$/u;

/**
 * The closed set of row families a tag may cover. `kind` is signed with the
 * statement, so a tag minted for one family can never verify under another —
 * that is what stops a row being lifted from one store into another store whose
 * reader has different expectations.
 *
 * The last three are DT4's durable, session-independent assets (ADR 0042).
 */
export type StudioStorageIntegrityKind =
  | 'session' | 'artifact' | 'reference' | 'preview'
  | 'brand-kit' | 'reference-asset' | 'taste-event';

export const STUDIO_STORAGE_INTEGRITY_KINDS: readonly StudioStorageIntegrityKind[] = Object.freeze([
  'session', 'artifact', 'reference', 'preview', 'brand-kit', 'reference-asset', 'taste-event',
]);

export interface StudioStorageIntegrity {
  readonly sign: (kind: StudioStorageIntegrityKind, statement: unknown) => Promise<string | null>;
  readonly verify: (kind: StudioStorageIntegrityKind, statement: unknown, tag: unknown) => Promise<boolean>;
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Creative Studio integrity request failed.'));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error('Creative Studio integrity transaction aborted.'));
    transaction.onerror = () => reject(transaction.error ?? new Error('Creative Studio integrity transaction failed.'));
  });
}

function openDatabase(factory: IDBFactory, name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(name, INTEGRITY_VERSION);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(KEY_STORE)) request.result.createObjectStore(KEY_STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Creative Studio integrity database failed to open.'));
    request.onblocked = () => reject(new Error('Creative Studio integrity database upgrade is blocked.'));
  });
}

function usableKey(value: unknown): value is CryptoKey {
  try {
    if (!value || typeof value !== 'object') return false;
    const key = value as CryptoKey;
    return key.type === 'secret' && key.extractable === false && key.algorithm.name === 'HMAC' && key.usages.includes('sign') && key.usages.includes('verify');
  } catch { return false; }
}

async function generateKey(): Promise<CryptoKey | null> {
  try {
    const key = await globalThis.crypto?.subtle?.generateKey({ name: 'HMAC', hash: 'SHA-256', length: 256 }, false, ['sign', 'verify']);
    return usableKey(key) ? key : null;
  } catch { return null; }
}

class LocalStudioStorageIntegrity implements StudioStorageIntegrity {
  private keyPromise: Promise<CryptoKey | null> | null = null;
  constructor(private readonly factory: IDBFactory | undefined, private readonly databaseName: string) {}

  private key(): Promise<CryptoKey | null> {
    this.keyPromise ??= this.loadOrCreateKey();
    return this.keyPromise;
  }

  private async loadOrCreateKey(): Promise<CryptoKey | null> {
    const generatedForMemory = async (): Promise<CryptoKey | null> => generateKey();
    if (!this.factory) return generatedForMemory();
    let database: IDBDatabase | null = null;
    try {
      database = await openDatabase(this.factory, this.databaseName);
      const read = database.transaction(KEY_STORE, 'readonly');
      const existing = await requestResult(read.objectStore(KEY_STORE).get(KEY_ID));
      await transactionDone(read);
      if (usableKey(existing)) return existing;
      const generated = await generateKey();
      if (!generated) return null;
      const write = database.transaction(KEY_STORE, 'readwrite');
      const add = write.objectStore(KEY_STORE).add(generated, KEY_ID);
      try {
        await requestResult(add);
        await transactionDone(write);
        return generated;
      } catch {
        try { write.abort(); } catch { /* already settled */ }
        const reread = database.transaction(KEY_STORE, 'readonly');
        const winner = await requestResult(reread.objectStore(KEY_STORE).get(KEY_ID));
        await transactionDone(reread);
        return usableKey(winner) ? winner : null;
      }
    } catch { return null; }
    finally { database?.close(); }
  }

  private message(kind: StudioStorageIntegrityKind, statement: unknown): Uint8Array<ArrayBuffer> | null {
    try {
      const canonical = canonicalStableJson({ version: 'creative-studio-storage-integrity-v1', kind, statement }, AUTOMATION_CORE_BUDGETS.parser);
      return new TextEncoder().encode(canonical);
    } catch { return null; }
  }

  async sign(kind: StudioStorageIntegrityKind, statement: unknown): Promise<string | null> {
    const [key, message] = await Promise.all([this.key(), Promise.resolve(this.message(kind, statement))]);
    if (!key || !message) return null;
    try {
      const signature = new Uint8Array(await globalThis.crypto.subtle.sign('HMAC', key, message));
      return [...signature].map((value) => value.toString(16).padStart(2, '0')).join('');
    } catch { return null; }
  }

  async verify(kind: StudioStorageIntegrityKind, statement: unknown, tag: unknown): Promise<boolean> {
    if (typeof tag !== 'string' || !TAG.test(tag)) return false;
    const expected = await this.sign(kind, statement);
    return expected === tag;
  }
}

export function createStudioStorageIntegrity(options: Readonly<{ databaseName: string; indexedDb?: IDBFactory }>): StudioStorageIntegrity {
  return new LocalStudioStorageIntegrity(options.indexedDb, `${options.databaseName}-integrity`);
}
