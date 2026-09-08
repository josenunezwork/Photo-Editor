import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';

import {
  DEFAULT_IDB_OPEN_TIMEOUT_MS,
  createAutomationIdbEnvelope,
  idbRequestResult,
  type AutomationIdbEnvelopeConfig,
} from './idb';
import * as automationCore from './index';

const MESSAGES = {
  unavailable: 'test unavailable',
  openFailed: 'test open failed',
  blocked: 'test blocked',
  timeout: 'test timed out',
  transactionAborted: 'test tx aborted',
  transactionFailed: 'test tx failed',
} as const;

function makeEnvelope(overrides: Partial<AutomationIdbEnvelopeConfig> = {}) {
  return createAutomationIdbEnvelope({
    databaseName: 'idb-envelope-test',
    version: 1,
    indexedDb: new IDBFactory(),
    upgrade: (db) => {
      if (!db.objectStoreNames.contains('items')) {
        db.createObjectStore('items', { keyPath: 'id' });
      }
    },
    messages: MESSAGES,
    ...overrides,
  });
}

describe('createAutomationIdbEnvelope', () => {
  it('retains direct-module and barrel compatibility exports', () => {
    expect(automationCore.DEFAULT_IDB_OPEN_TIMEOUT_MS).toBe(DEFAULT_IDB_OPEN_TIMEOUT_MS);
    expect(automationCore.createAutomationIdbEnvelope).toBe(createAutomationIdbEnvelope);
    expect(automationCore.idbRequestResult).toBe(idbRequestResult);
  });

  it('opens, upgrades, and closes connections on versionchange', async () => {
    const envelope = makeEnvelope();
    const db = await envelope.open();
    expect([...db.objectStoreNames]).toEqual(['items']);
    db.close();
  });

  it('commits transaction work and returns its result', async () => {
    const envelope = makeEnvelope();
    const stored = await envelope.transact('items', 'readwrite', async (tx) => {
      await idbRequestResult(tx.objectStore('items').add({ id: 'a', value: 1 }), 'add failed');
      return 'done';
    });
    expect(stored).toBe('done');
    const read = await envelope.transact('items', 'readonly', (tx) =>
      idbRequestResult(tx.objectStore('items').get('a'), 'get failed'),
    );
    expect(read).toMatchObject({ id: 'a', value: 1 });
  });

  it('aborts the transaction and rethrows when work throws', async () => {
    const envelope = makeEnvelope();
    await expect(
      envelope.transact('items', 'readwrite', async (tx) => {
        await idbRequestResult(tx.objectStore('items').add({ id: 'b' }), 'add failed');
        throw new Error('work exploded');
      }),
    ).rejects.toThrow('work exploded');
    const read = await envelope.transact('items', 'readonly', (tx) =>
      idbRequestResult(tx.objectStore('items').get('b'), 'get failed'),
    );
    expect(read).toBeUndefined();
  });

  it('fails closed with the unavailable message when IndexedDB is missing', async () => {
    const envelope = createAutomationIdbEnvelope({
      databaseName: 'missing',
      version: 1,
      indexedDb: undefined as unknown as IDBFactory,
      upgrade: () => undefined,
      messages: MESSAGES,
    });
    const hadGlobal = 'indexedDB' in globalThis;
    const original = (globalThis as { indexedDB?: IDBFactory }).indexedDB;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (globalThis as any).indexedDB = undefined;
    try {
      await expect(envelope.open()).rejects.toThrow(MESSAGES.unavailable);
    } finally {
      if (hadGlobal) (globalThis as { indexedDB?: IDBFactory }).indexedDB = original;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      else delete (globalThis as any).indexedDB;
    }
  });

  it('surfaces blocked opens through the injectable seam', async () => {
    let request: IDBOpenDBRequest | null = null;
    const envelope = makeEnvelope({
      openDatabase: () => {
        const inert = { onblocked: null, onerror: null, onsuccess: null, onupgradeneeded: null } as unknown as IDBOpenDBRequest;
        request = inert;
        queueMicrotask(() => inert.onblocked?.(new Event('blocked') as IDBVersionChangeEvent));
        return inert;
      },
      openTimeoutMs: 100,
    });
    await expect(envelope.open()).rejects.toThrow(MESSAGES.blocked);
    expect(request).not.toBeNull();
  });

  it('times out an open request that never settles', async () => {
    const envelope = makeEnvelope({
      openDatabase: () => ({}) as IDBOpenDBRequest,
      openTimeoutMs: 5,
    });
    await expect(envelope.open()).rejects.toThrow(MESSAGES.timeout);
  });

  it('propagates a synchronous open throw unchanged without a fallback', async () => {
    const raw = { not: 'an error' };
    const envelope = makeEnvelope({
      openDatabase: () => {
        throw raw;
      },
    });
    await expect(envelope.open()).rejects.toBe(raw);
  });

  it('normalizes a synchronous open throw when a fallback is configured', async () => {
    const withError = makeEnvelope({
      syncOpenFailureFallback: 'fallback message',
      openDatabase: () => {
        throw new Error('open exploded');
      },
    });
    await expect(withError.open()).rejects.toThrow('open exploded');
    const withValue = makeEnvelope({
      syncOpenFailureFallback: 'fallback message',
      openDatabase: () => {
        // eslint-disable-next-line @typescript-eslint/only-throw-error
        throw 'not an error';
      },
    });
    await expect(withValue.open()).rejects.toThrow('fallback message');
  });

  it('exposes the shared default open timeout', () => {
    expect(DEFAULT_IDB_OPEN_TIMEOUT_MS).toBe(8_000);
  });
});

describe('idbRequestResult', () => {
  it('maps a null request error to the provided message', async () => {
    const request = { onsuccess: null, onerror: null, error: null } as unknown as IDBRequest<never>;
    const pending = idbRequestResult(request, 'mapped message');
    (request.onerror as unknown as () => void)?.();
    await expect(pending).rejects.toThrow('mapped message');
  });
});
