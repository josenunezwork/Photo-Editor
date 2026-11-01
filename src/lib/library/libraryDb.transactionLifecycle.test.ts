import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  mutateProject,
  runCreativeExampleTransactionV1,
  saveProject,
} from './libraryDb';
import type { LibraryProject } from './types';

type TransactionPath = 'project rows' | 'project mutation' | 'creative companions';

function project(): LibraryProject {
  return {
    id: 'project',
    name: 'Project',
    createdAt: 1,
    updatedAt: 2,
    documents: [],
  };
}

function requestResult<T>(result: T, error?: DOMException): IDBRequest<T> {
  const request = {
    error: error ?? null,
    onerror: null,
    onsuccess: null,
    result,
  } as unknown as IDBRequest<T>;
  queueMicrotask(() => {
    if (error) request.onerror?.(new Event('error'));
    else request.onsuccess?.(new Event('success'));
  });
  return request;
}

function stubOpenDatabase(db: IDBDatabase): void {
  const request = {
    onblocked: null,
    onerror: null,
    onsuccess: null,
    onupgradeneeded: null,
    result: db,
    transaction: null,
  } as unknown as IDBOpenDBRequest;
  vi.stubGlobal('indexedDB', {
    open: vi.fn(() => {
      queueMicrotask(() => request.onsuccess?.(new Event('success')));
      return request;
    }),
  });
}

function transactionHarness(
  path: TransactionPath,
  options: Readonly<{
    objectStoreError?: unknown;
    requestError?: DOMException;
    workError?: unknown;
    abortThrows?: boolean;
  }> = {},
): Readonly<{
  abort: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
  db: IDBDatabase;
  marker: ReturnType<typeof vi.fn>;
  run: () => Promise<unknown>;
  tx: IDBTransaction;
  transaction: ReturnType<typeof vi.fn>;
}> {
  const marker = vi.fn();
  const put = vi.fn(() => {
    marker();
    if (path === 'project rows' && options.workError !== undefined) throw options.workError;
    return {} as IDBRequest<IDBValidKey>;
  });
  const projects = {
    get: vi.fn(() => requestResult(project(), options.requestError)),
    getAll: vi.fn(() => requestResult(path === 'project rows' ? [] : [project()], options.requestError)),
    put,
  } as unknown as IDBObjectStore;
  const examples = {
    getAll: vi.fn(() => requestResult<unknown[]>([])),
    put,
  } as unknown as IDBObjectStore;
  const continuity = {
    getAll: vi.fn(() => requestResult<unknown[]>([])),
  } as unknown as IDBObjectStore;
  const stores: Record<string, IDBObjectStore> = {
    projects,
    creativeExamples: examples,
    creativeContinuity: continuity,
    imageMethods: { getAll: vi.fn(() => requestResult<unknown[]>([])) } as unknown as IDBObjectStore,
  };
  const abort = vi.fn(() => {
    if (options.abortThrows) throw new DOMException('already inactive', 'InvalidStateError');
  });
  const tx = {
    abort,
    error: null,
    objectStore: vi.fn((name: string) => {
      if (options.objectStoreError !== undefined) throw options.objectStoreError;
      return stores[name]!;
    }),
    onabort: null,
    oncomplete: null,
    onerror: null,
  } as unknown as IDBTransaction;
  const close = vi.fn();
  const transaction = vi.fn(() => tx);
  const db = { close, transaction } as unknown as IDBDatabase;
  stubOpenDatabase(db);

  const run = (): Promise<unknown> => {
    if (path === 'project rows') return saveProject(project());
    if (path === 'project mutation') {
      return mutateProject('project', (value) => {
        marker();
        if (options.workError !== undefined) throw options.workError;
        return { ...value, name: 'Changed' };
      });
    }
    return runCreativeExampleTransactionV1('readwrite', (_projects, _rows, store) => {
      marker();
      if (options.workError !== undefined) throw options.workError;
      store.put({ id: 'row' });
      return 'saved';
    });
  };
  return { abort, close, db, marker, run, tx, transaction };
}

describe('custom Library transaction lifecycle', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  it.each<TransactionPath>(['project rows', 'project mutation', 'creative companions'])(
    'closes %s after an exact transaction-constructor failure',
    async (path) => {
      const raw = new DOMException('missing store', 'NotFoundError');
      const close = vi.fn();
      const transaction = vi.fn(() => { throw raw; });
      stubOpenDatabase({ close, transaction } as unknown as IDBDatabase);

      const operation = path === 'project rows'
        ? saveProject(project())
        : path === 'project mutation'
          ? mutateProject('project', (value) => value)
          : runCreativeExampleTransactionV1('readonly', () => null);

      await expect(operation).rejects.toBe(raw);
      expect(transaction).toHaveBeenCalledTimes(1);
      expect(close).toHaveBeenCalledTimes(1);
    },
  );

  it.each<TransactionPath>(['project rows', 'project mutation', 'creative companions'])(
    'aborts and closes %s after an exact object-store failure',
    async (path) => {
      const raw = new DOMException('store unavailable', 'NotFoundError');
      const harness = transactionHarness(path, { objectStoreError: raw });

      await expect(harness.run()).rejects.toBe(raw);
      expect(harness.abort).toHaveBeenCalledTimes(1);
      expect(harness.close).toHaveBeenCalledTimes(1);
    },
  );

  it.each<TransactionPath>(['project rows', 'project mutation', 'creative companions'])(
    'preserves the raw request error and closes %s',
    async (path) => {
      const raw = new DOMException('read failed', 'UnknownError');
      const harness = transactionHarness(path, { requestError: raw });

      await expect(harness.run()).rejects.toBe(raw);
      expect(harness.abort).toHaveBeenCalledTimes(1);
      expect(harness.close).toHaveBeenCalledTimes(1);
    },
  );

  it.each<TransactionPath>(['project rows', 'project mutation', 'creative companions'])(
    'preserves the exact synchronous work failure for %s even when abort throws',
    async (path) => {
      const raw = { path, source: 'work' };
      const harness = transactionHarness(path, { workError: raw, abortThrows: true });

      await expect(harness.run()).rejects.toBe(raw);
      expect(harness.abort).toHaveBeenCalledTimes(1);
      expect(harness.close).toHaveBeenCalledTimes(1);
    },
  );

  it.each<TransactionPath>(['project rows', 'project mutation', 'creative companions'])(
    'publishes %s success only after transaction commit',
    async (path) => {
      const harness = transactionHarness(path);
      let settled = false;
      const pending = harness.run().then((value) => {
        settled = true;
        return value;
      });

      await vi.waitFor(() => expect(harness.marker).toHaveBeenCalled());
      expect(settled).toBe(false);
      expect(harness.close).not.toHaveBeenCalled();

      harness.tx.oncomplete?.(new Event('complete'));
      await pending;
      expect(settled).toBe(true);
      expect(harness.close).toHaveBeenCalledTimes(1);
    },
  );
});
