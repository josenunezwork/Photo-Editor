import { IDBDatabase, IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

describe('creative companion first-use boundary', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.doUnmock('./creativeCompanionActions');
    vi.stubGlobal('indexedDB', new IDBFactory());
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.doUnmock('./creativeCompanionActions');
    vi.unstubAllGlobals();
  });

  it('resolves the optional implementation before opening an assignment-cleanup transaction', async () => {
    const entered = deferred<void>();
    const release = deferred<void>();
    vi.doMock('./creativeCompanionActions', async () => {
      entered.resolve();
      await release.promise;
      return vi.importActual<typeof import('./creativeCompanionActions')>('./creativeCompanionActions');
    });
    const library = await import('./libraryDb');
    const transaction = vi.spyOn(IDBDatabase.prototype, 'transaction');

    const clearing = library.clearCreativeAssignmentDataV1();
    await entered.promise;
    expect(transaction).not.toHaveBeenCalled();
    release.resolve();
    await expect(clearing).resolves.toBeUndefined();
    expect(transaction).toHaveBeenCalled();
  });

  it('rejects assignment cleanup without a transaction, clears the cache, and retries', async () => {
    let factories = 0;
    vi.doMock('./creativeCompanionActions', async () => {
      const actual = await vi.importActual<typeof import('./creativeCompanionActions')>('./creativeCompanionActions');
      return {
        ...actual,
        createCreativeCompanionActions: (ports: Parameters<typeof actual.createCreativeCompanionActions>[0]) => {
          factories += 1;
          if (factories === 1) throw new Error('companion chunk unavailable');
          return actual.createCreativeCompanionActions(ports);
        },
      };
    });
    const library = await import('./libraryDb');
    const transaction = vi.spyOn(IDBDatabase.prototype, 'transaction');

    await expect(library.deleteCreativeAssignmentDataV1('assignment')).rejects.toThrow('companion chunk unavailable');
    expect(transaction).not.toHaveBeenCalled();
    await expect(library.deleteCreativeAssignmentDataV1('assignment')).resolves.toBeUndefined();
    expect(factories).toBe(2);
    expect(transaction).toHaveBeenCalled();
  });

  it('returns false on factory failure without partial erase and recovers on retry', async () => {
    let factories = 0;
    vi.doMock('./creativeCompanionActions', async () => {
      const actual = await vi.importActual<typeof import('./creativeCompanionActions')>('./creativeCompanionActions');
      return {
        ...actual,
        createCreativeCompanionActions: (ports: Parameters<typeof actual.createCreativeCompanionActions>[0]) => {
          factories += 1;
          if (factories === 1) throw new Error('companion chunk unavailable');
          return actual.createCreativeCompanionActions(ports);
        },
      };
    });
    const library = await import('./libraryDb');
    const context = { id: JSON.stringify(['context', 'project', 'direction']), projectId: 'project', assignmentId: null };
    const example = { id: JSON.stringify(['event', 'project', 'event']), kind: 'event', projectId: 'project', assignmentId: 'assignment' };
    const method = { id: JSON.stringify(['image-method', 'project', 'look', 'digest']), projectId: 'project' };
    const journal = { id: ['project-method-journal-v1', 'project', 1, 'job', 0], jobId: 'job', ordinal: 0 };
    await library.runCreativeExampleTransactionV1('readwrite', (_projects, _values, store, _continuity, continuityStore, _methods, methodStore) => {
      store.put(example);
      continuityStore.put(context);
      methodStore.put(method);
      methodStore.put(journal);
    });
    const snapshot = () => library.runCreativeExampleTransactionV1(
      'readonly',
      (_projects, values, _store, continuity, _continuityStore, methods) => ({ values, continuity, methods }),
    );
    const before = await snapshot();
    const transaction = vi.spyOn(IDBDatabase.prototype, 'transaction');

    await expect(library.clearCreativeExampleDataV1()).resolves.toBe(false);
    expect(transaction).not.toHaveBeenCalled();
    expect(await snapshot()).toEqual(before);
    transaction.mockClear();

    await expect(library.clearCreativeExampleDataV1()).resolves.toBe(true);
    expect(factories).toBe(2);
    expect(transaction).toHaveBeenCalledTimes(1);
    await expect(snapshot()).resolves.toEqual({
      values: [{ id: 'lifecycle', kind: 'lifecycle', epoch: expect.any(String) }],
      continuity: [{ id: 'lifecycle', epoch: expect.any(String) }],
      methods: [journal],
    });
  });

  it('keeps no-IndexedDB cleanup paths import-free', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const optionalImport = vi.fn(() => { throw new Error('must not import'); });
    vi.doMock('./creativeCompanionActions', optionalImport);
    const library = await import('./libraryDb');

    await expect(library.deleteCreativeAssignmentDataV1('assignment')).resolves.toBeUndefined();
    await expect(library.clearCreativeAssignmentDataV1()).resolves.toBeUndefined();
    await expect(library.clearCreativeExampleDataV1()).resolves.toBe(true);
    expect(optionalImport).not.toHaveBeenCalled();
  });
});
