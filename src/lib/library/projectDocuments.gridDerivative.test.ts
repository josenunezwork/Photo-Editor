import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const deleteGridDerivative = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('./projectGridDerivativeStore', () => ({ deleteGridDerivative }));

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('a deleted snapshot takes its kept grid preview with it', () => {
  it('on the strict delete', async () => {
    const { deleteProjectDocumentSnapshotStrict } = await import('./projectDocuments');
    await deleteProjectDocumentSnapshotStrict('gone');
    expect(deleteGridDerivative).toHaveBeenCalledWith('gone');
  });

  it('on a project deletion drain', async () => {
    const { withProjectSnapshotDeletionQueue } = await import('./projectDocuments');
    await withProjectSnapshotDeletionQueue(async (deleteNow) => { await deleteNow('drained'); });
    expect(deleteGridDerivative).toHaveBeenCalledWith('drained');
  });
});
