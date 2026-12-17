import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { loadProject } from '@/lib/library/libraryDb';
import type { LibraryDocumentRef } from '@/lib/library/types';

import { useLibraryStore } from './libraryStore';
import { newestProjectChange } from './projectChangeOrder';

vi.mock('@/lib/library/projectDocuments', () => ({
  deleteProjectDocumentSnapshot: vi.fn(async () => {}),
  reconcileProjectDocumentTileIntegrity: vi.fn(async () => ({
    report: { referencedTileIds: [], missingReferencedTileIds: [], orphanTileIds: [], corruptMaintenanceRecords: 0 },
    deletedTileIds: [],
  })),
}));

function ref(id: string): LibraryDocumentRef {
  return {
    id,
    title: `${id}.png`,
    width: 800,
    height: 600,
    layerCount: 1,
    thumbnail: null,
    source: { kind: 'snapshot', tileDocumentId: `tile-${id}` },
    addedAt: 10,
  };
}

async function projectWith(id: string): Promise<string> {
  const project = await useLibraryStore.getState().createProject('Marks');
  await useLibraryStore.getState().addDocumentToProject(project.id, ref(id));
  return project.id;
}

function cached(projectId: string, id: string): LibraryDocumentRef | undefined {
  return useLibraryStore.getState().projects.find((p) => p.id === projectId)?.documents.find((d) => d.id === id);
}

async function stored(projectId: string, id: string): Promise<LibraryDocumentRef | undefined> {
  return (await loadProject(projectId))?.documents.find((d) => d.id === id);
}

describe('single rating/flag writes return an undo receipt', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    useLibraryStore.setState({ hydrated: false, projects: [], recentAssets: {} });
  });

  it('a rating change returns a receipt that undo restores in the store and a fresh read', async () => {
    const projectId = await projectWith('a');
    const store = useLibraryStore.getState();
    await store.setDocumentRating(projectId, 'a', 2);

    const outcome = await store.setDocumentRating(projectId, 'a', 4);

    expect(outcome.status).toBe('changed');
    expect(outcome.receipt).toMatchObject({ projectId, field: 'rating', changes: [{ id: 'a', before: 2, after: 4 }] });
    expect(outcome.status === 'changed' && outcome.receipt?.createdAt).toBe(outcome.status === 'changed' ? outcome.project.createdAt : -1);

    const undone = await store.undoProjectChange(outcome.receipt!);
    expect(undone).toEqual({ status: 'done', restored: 1, changedSince: 0, missing: 0 });
    expect(cached(projectId, 'a')?.rating).toBe(2);
    expect((await stored(projectId, 'a'))?.rating).toBe(2);
  });

  it('puts every saved change in the undo order even when refreshing the page throws', async () => {
    const projectId = await projectWith('a');
    const { createdAt } = useLibraryStore.getState().projects[0]!;
    const store = useLibraryStore.getState();
    const unsubscribe = useLibraryStore.subscribe(() => { throw new Error('render failed'); });
    const writes: [string, () => Promise<unknown>][] = [
      ['rating', () => store.setDocumentRating(projectId, 'a', 2)],
      ['flag', () => store.setDocumentFlag(projectId, 'a', 'pick')],
      ['rating', () => store.setDocumentsMark(projectId, ['a'], { field: 'rating', value: 3 })],
      ['productFamily', () => store.setDocumentProductFamily(projectId, 'a', { kind: 'loose' })],
    ];
    for (const [field, write] of writes) {
      const before = newestProjectChange(projectId, createdAt);
      await expect(write()).rejects.toThrow('render failed');
      expect(newestProjectChange(projectId, createdAt)).not.toBe(before);
      expect(newestProjectChange(projectId, createdAt)).toMatchObject({ field });
    }
    unsubscribe();
  });

  it('undo keeps a rating that changed again since', async () => {
    const projectId = await projectWith('a');
    const store = useLibraryStore.getState();
    const first = await store.setDocumentRating(projectId, 'a', 4);
    expect(first.receipt).toMatchObject({ changes: [{ before: null, after: 4 }] });
    await store.setDocumentRating(projectId, 'a', 5);

    const undone = await store.undoProjectChange(first.receipt!);

    expect(undone).toEqual({ status: 'done', restored: 0, changedSince: 1, missing: 0 });
    expect(cached(projectId, 'a')?.rating).toBe(5);
    expect((await stored(projectId, 'a'))?.rating).toBe(5);
  });

  it('a flag change undoes to the earlier flag, and a cleared flag undoes to unset', async () => {
    const projectId = await projectWith('a');
    const store = useLibraryStore.getState();
    const pick = await store.setDocumentFlag(projectId, 'a', 'pick');
    expect(pick.receipt).toMatchObject({ field: 'flag', changes: [{ id: 'a', before: null, after: 'pick' }] });
    const reject = await store.setDocumentFlag(projectId, 'a', 'reject');
    expect(reject.receipt).toMatchObject({ field: 'flag', changes: [{ id: 'a', before: 'pick', after: 'reject' }] });

    await store.undoProjectChange(reject.receipt!);
    expect(cached(projectId, 'a')?.flag).toBe('pick');
    expect((await stored(projectId, 'a'))?.flag).toBe('pick');

    const cleared = await store.setDocumentFlag(projectId, 'a', null);
    expect(cleared.receipt).toMatchObject({ changes: [{ before: 'pick', after: null }] });
    expect('flag' in ((await stored(projectId, 'a')) ?? {})).toBe(false);
    await store.undoProjectChange(cleared.receipt!);
    expect((await stored(projectId, 'a'))?.flag).toBe('pick');

    // Undo of the first write (unset -> pick) restores the key's absence.
    const undoPick = await store.undoProjectChange(pick.receipt!);
    expect(undoPick.restored).toBe(1);
    const fresh = await stored(projectId, 'a');
    expect('flag' in (fresh ?? {})).toBe(false);
    expect('flag' in (cached(projectId, 'a') ?? {})).toBe(false);
  });

  it('a same-value write keeps its status and gives no receipt', async () => {
    const projectId = await projectWith('a');
    const store = useLibraryStore.getState();
    await store.setDocumentRating(projectId, 'a', 3);
    await store.setDocumentFlag(projectId, 'a', 'reject');

    const rating = await store.setDocumentRating(projectId, 'a', 3);
    const flag = await store.setDocumentFlag(projectId, 'a', 'reject');

    expect(rating.status).toBe('changed');
    expect(rating.receipt).toBeNull();
    expect(flag.status).toBe('changed');
    expect(flag.receipt).toBeNull();
  });

  it('missing projects and photos give no receipt', async () => {
    const projectId = await projectWith('a');
    const store = useLibraryStore.getState();
    const missingProject = await store.setDocumentRating('nope', 'a', 3);
    const missingPhoto = await store.setDocumentFlag(projectId, 'nope', 'pick');
    expect(missingProject.status).toBe('missing');
    expect(missingProject.receipt).toBeNull();
    expect(missingPhoto.status).toBe('no-op');
    expect(missingPhoto.receipt).toBeNull();
  });
});
