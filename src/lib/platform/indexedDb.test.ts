import { describe, expect, it, vi } from 'vitest';

import { createIndexedDbEnvelope, type IndexedDbEnvelopeConfig } from './indexedDb';

const messages = {
  unavailable: 'unavailable',
  openFailed: 'open failed',
  blocked: 'blocked',
  timeout: 'timeout',
  transactionAborted: 'transaction aborted',
  transactionFailed: 'transaction failed',
};

function makeEnvelope(db: IDBDatabase): ReturnType<typeof createIndexedDbEnvelope> {
  const request = { onsuccess: null, result: db } as unknown as IDBOpenDBRequest;
  return createIndexedDbEnvelope({
    databaseName: 'test',
    version: 1,
    openDatabase: () => {
      queueMicrotask(() => request.onsuccess?.(new Event('success')));
      return request;
    },
    upgrade: () => undefined,
    messages,
  } satisfies IndexedDbEnvelopeConfig);
}

function makeTransaction(overrides: Partial<IDBTransaction> = {}): IDBTransaction {
  return {
    abort: vi.fn(),
    error: null,
    objectStore: vi.fn(),
    onabort: null,
    oncomplete: null,
    onerror: null,
    ...overrides,
  } as unknown as IDBTransaction;
}

describe('createIndexedDbEnvelope', () => {
  it('closes exactly once when transaction construction throws synchronously', async () => {
    const raw = new DOMException('missing store', 'NotFoundError');
    const close = vi.fn();
    const db = { close, transaction: vi.fn(() => { throw raw; }) } as unknown as IDBDatabase;

    await expect(makeEnvelope(db).transact('missing', 'readonly', async () => 'unused')).rejects.toBe(raw);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('preserves a synchronous work error after observing completion and an abort that throws', async () => {
    const raw = new Error('store work failed');
    const close = vi.fn();
    const abort = vi.fn(() => { throw new DOMException('already inactive', 'InvalidStateError'); });
    const tx = makeTransaction({ abort, objectStore: vi.fn(() => ({}) as IDBObjectStore) });
    const db = { close, transaction: vi.fn(() => tx) } as unknown as IDBDatabase;

    await expect(makeEnvelope(db).transact('items', 'readwrite', async () => { throw raw; })).rejects.toBe(raw);
    expect(abort).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('returns the original work error when abort emits no terminal event', async () => {
    const raw = { source: 'work' };
    const close = vi.fn();
    const abort = vi.fn();
    const tx = makeTransaction({ abort, objectStore: vi.fn(() => ({}) as IDBObjectStore) });
    const db = { close, transaction: vi.fn(() => tx) } as unknown as IDBDatabase;

    await expect(makeEnvelope(db).transact('items', 'readwrite', async () => { throw raw; })).rejects.toBe(raw);
    expect(abort).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('preserves raw transaction errors and maps null transaction errors', async () => {
    const raw = new DOMException('transaction failed', 'AbortError');
    const close = vi.fn();
    const tx = makeTransaction({ error: raw });
    const db = { close, transaction: vi.fn(() => tx) } as unknown as IDBDatabase;
    const pending = makeEnvelope(db).transact('items', 'readonly', async () => {
      queueMicrotask(() => tx.onerror?.(new Event('error')));
      return 'value';
    });
    await expect(pending).rejects.toBe(raw);
    expect(close).toHaveBeenCalledTimes(1);

    const nullErrorTx = makeTransaction();
    const nullErrorDb = { close: vi.fn(), transaction: vi.fn(() => nullErrorTx) } as unknown as IDBDatabase;
    const fallback = makeEnvelope(nullErrorDb).transact('items', 'readonly', async () => {
      queueMicrotask(() => nullErrorTx.onabort?.(new Event('abort')));
      return 'value';
    });
    await expect(fallback).rejects.toThrow(messages.transactionAborted);
  });

  it('keeps the failing request\'s error when the transaction has not recorded one yet', async () => {
    const quota = new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    const tx = makeTransaction();
    const db = { close: vi.fn(), transaction: vi.fn(() => tx) } as unknown as IDBDatabase;
    const pending = makeEnvelope(db).transact('items', 'readwrite', async () => {
      queueMicrotask(() => tx.onerror?.({ target: { error: quota } } as unknown as Event));
      return 'value';
    });
    await expect(pending).rejects.toBe(quota);
  });

  it('closes a caller-owned open connection on versionchange', async () => {
    const close = vi.fn();
    const db = { close, onversionchange: null } as unknown as IDBDatabase;
    const opened = await makeEnvelope(db).open();
    opened.onversionchange?.(new Event('versionchange') as IDBVersionChangeEvent);
    expect(close).toHaveBeenCalledTimes(1);
  });
});

describe('idb request errors', () => {
  it('preserves the raw request error identity', async () => {
    const raw = new DOMException('request failed', 'ConstraintError');
    const request = { error: raw, onerror: null, onsuccess: null } as unknown as IDBRequest<never>;
    const { idbRequestResult } = await import('./indexedDb');
    const pending = idbRequestResult(request, 'fallback');
    request.onerror?.(new Event('error'));
    await expect(pending).rejects.toBe(raw);
  });
});
