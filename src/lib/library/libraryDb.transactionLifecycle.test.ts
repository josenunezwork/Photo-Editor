// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
    listenerThrows?: boolean;
  }> = {},
): Readonly<{
  abort: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
  db: IDBDatabase;
  marker: ReturnType<typeof vi.fn>;
  run: () => Promise<unknown>;
  tx: IDBTransaction;
  finish: (kind: 'complete' | 'abort') => void;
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
    getAllKeys: vi.fn(() => requestResult<IDBValidKey[]>([])),
    put,
  } as unknown as IDBObjectStore;
  const projectPictures = {
    get: vi.fn(() => requestResult(undefined)),
    getAllKeys: vi.fn(() => requestResult<IDBValidKey[]>([])),
    index: vi.fn(() => ({ getAllKeys: vi.fn(() => requestResult<IDBValidKey[]>([])) })),
    put: vi.fn(() => requestResult<IDBValidKey>('project')),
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
    projectPictures,
    creativeExamples: examples,
    creativeContinuity: continuity,
    imageMethods: { getAll: vi.fn(() => requestResult<unknown[]>([])) } as unknown as IDBObjectStore,
  };
  const abort = vi.fn(() => {
    if (options.abortThrows) throw new DOMException('already inactive', 'InvalidStateError');
  });
  const events = new EventTarget();
  const tx = {
    addEventListener: vi.fn((...args: Parameters<EventTarget['addEventListener']>) => {
      if (options.listenerThrows) throw new Error('Notifications unavailable');
      events.addEventListener(...args);
    }),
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
      }, 'not-the-person');
    }
    return runCreativeExampleTransactionV1('readwrite', (_projects, _rows, store) => {
      marker();
      if (options.workError !== undefined) throw options.workError;
      store.put({ id: 'row' });
      return 'saved';
    });
  };
  const finish = (kind: 'complete' | 'abort') => {
    const event = new Event(kind);
    tx[kind === 'complete' ? 'oncomplete' : 'onabort']?.(event);
    events.dispatchEvent(event);
  };
  return { abort, close, db, marker, run, tx, finish, transaction };
}

describe('custom Library transaction lifecycle', () => {
  const postMessage = vi.fn();
  beforeEach(() => {
    postMessage.mockClear();
    vi.stubGlobal('BroadcastChannel', class {
      postMessage = postMessage;
      close() {}
    });
  });
  afterEach(() => vi.unstubAllGlobals());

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
          ? mutateProject('project', (value) => value, 'not-the-person')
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
      expect(postMessage).not.toHaveBeenCalled();

      harness.finish('complete');
      await pending;
      expect(settled).toBe(true);
      expect(harness.close).toHaveBeenCalledTimes(1);
      if (path === 'creative companions') expect(postMessage).not.toHaveBeenCalled();
      else expect(postMessage).toHaveBeenCalledExactlyOnceWith({ kind: 'project-changed', projectId: 'project' });
    },
  );

  it.each<TransactionPath>(['project rows', 'project mutation'])('sends no hint when %s aborts', async path => {
    const harness = transactionHarness(path);
    const pending = expect(harness.run()).rejects.toThrow('Library transaction aborted.');
    await vi.waitFor(() => expect(harness.tx.addEventListener).toHaveBeenCalledTimes(1));
    harness.finish('abort');
    await pending;
    expect(postMessage).not.toHaveBeenCalled();
  });

  it.each<TransactionPath>(['project rows', 'project mutation'])('commits %s when hint registration throws', async path => {
    const harness = transactionHarness(path, { listenerThrows: true });
    const pending = harness.run();
    void pending.catch(() => {});
    await vi.waitFor(() => expect(harness.tx.addEventListener).toHaveBeenCalledTimes(1));
    harness.finish('complete');
    await expect(pending).resolves.toMatchObject(path === 'project rows' ? { id: 'project' } : { status: 'changed' });
    expect(harness.abort).not.toHaveBeenCalled();
    expect(postMessage).not.toHaveBeenCalled();
  });
});
