import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { runImageMethodTransaction } from './imageMethodRows';
import {
  ProjectFromNewerVersionError,
  appendProjectDocument,
  claimTileDeletion,
  deleteProjectWithTileIntegrity,
  loadProjectStrict,
  loadProjects,
  loadProjectsStrict,
  loadTileMaintenanceRecords,
  reconcileTileIntegrity,
  readProjectIncarnationV1,
  removeProjectDocumentWithTileIntegrity,
  replaceProjectDocumentThumbnail,
  reserveProjectSyncOperationV2,
  saveProject,
} from './libraryDb';
import { TILE_EXPLICIT_DELETE_GRACE_MS, TILE_REPAIR_ORPHAN_GRACE_MS } from './tileIntegrity';
import type { LibraryProject } from './types';

const deletedSnapshots = vi.hoisted(() => [] as string[]);
vi.mock('./projectDocuments', async (importOriginal) => ({
  ...await importOriginal<typeof import('./projectDocuments')>(),
  // Records the physical snapshot deletions a removal drains at once, instead of performing them.
  withProjectSnapshotDeletionQueue: <T>(work: (deleteNow: (id: string) => Promise<void>) => Promise<T>) =>
    work(async (id) => { deletedSnapshots.push(id); }),
}));

function withProjectsStore<T>(work: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('gimpshop-library');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('projects', 'readwrite');
      const request = work(tx.objectStore('projects'));
      tx.oncomplete = () => { db.close(); resolve(request ? request.result : undefined); };
      tx.onerror = () => reject(tx.error);
    };
  });
}
const putRaw = (value: unknown) => withProjectsStore(store => { store.put(value as never); });
const getRaw = (id: string) => withProjectsStore<unknown>(store => store.get(id));

const photo = (id: string, tileDocumentId: string) => ({
  id, title: `${id}.png`, width: 10, height: 10, layerCount: 1, thumbnail: 'data:image/png;base64,AAAA',
  source: { kind: 'snapshot', tileDocumentId }, addedAt: 1,
});
const project = (id: string, documents: unknown[]) => ({ id, name: id, createdAt: 1, updatedAt: 2, documents }) as unknown as LibraryProject;

describe('project rows a newer version wrote', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    deletedSnapshots.length = 0;
  });

  it('keeps the tiles of a row with an unknown colour tag out of orphan cleanup', async () => {
    await saveProject(project('ok', [photo('d0', 'library/ok')]));
    const future = { ...project('future', [photo('d1', 'library/future')]), colorTag: 'future-colour' };
    await putRaw(future);
    expect((await loadProjects()).map(p => p.id)).toEqual(['ok']);
    const t0 = 10_000;
    expect((await reconcileTileIntegrity(['library/ok', 'library/future'], t0)).orphanTileIds).toEqual([]);
    expect((await reconcileTileIntegrity(['library/ok', 'library/future'], t0 + TILE_REPAIR_ORPHAN_GRACE_MS + 1)).orphanTileIds).toEqual([]);
    expect(await claimTileDeletion('worker', t0 + TILE_REPAIR_ORPHAN_GRACE_MS + 2)).toBeNull();
    expect(await getRaw('future')).toEqual(future);
  });

  it('protects every tile of a row whose photo has an unknown source kind, versions included', async () => {
    await saveProject(project('ok', []));
    const versioned = { ...photo('d1', 'library/head'), versions: [{ id: 'v1', tileDocumentId: 'library/version', createdAt: 1 }] };
    await putRaw(project('future2', [versioned, { ...photo('d2', 'x'), source: { kind: 'cloud-v9', ref: 'abc' } }]));
    const report = await reconcileTileIntegrity(['library/head', 'library/version'], 5);
    expect(report.orphanTileIds).toEqual([]);
    expect(report.referencedTileIds).toEqual(expect.arrayContaining(['library/head', 'library/version']));
  });

  it('does not release a tile it shares with the hidden row when a photo is removed here', async () => {
    await saveProject(project('ok', [photo('d0', 'library/shared'), photo('d9', 'library/own')]));
    await putRaw({ ...project('future', [photo('d1', 'library/shared')]), colorTag: 'future-colour' });
    const now = 50_000;
    const result = await removeProjectDocumentWithTileIntegrity('ok', 'd0', now, now);
    expect(result.status).toBe('changed');
    expect(deletedSnapshots).toEqual([]);
    expect((await loadTileMaintenanceRecords()).map(record => record.tileDocumentId)).not.toContain('library/shared');
    expect(await claimTileDeletion('worker', now + TILE_EXPLICIT_DELETE_GRACE_MS + TILE_REPAIR_ORPHAN_GRACE_MS)).toBeNull();
  });

  it('refuses to overwrite or delete the hidden row and leaves it as stored', async () => {
    await loadProjects(); // creates the database at this build's version
    const future = { ...project('future', [photo('d1', 'library/future')]), colorTag: 'future-colour' };
    await putRaw(future);
    await expect(saveProject(project('future', [photo('d2', 'library/other')]))).rejects.toBeInstanceOf(ProjectFromNewerVersionError);
    expect(await deleteProjectWithTileIntegrity('future').catch((error: unknown) => error)).not.toBeInstanceOf(Error);
    // Its cloud copy may be the only one that can be read, so it is not deleted as if nothing were here.
    expect(await reserveProjectSyncOperationV2('b67696d5-5f76-4c2c-86d9-f966bd73b26b', 'future', 'delete', 'c'.repeat(64), null))
      .toEqual({ status: 'conflict', reason: 'disabled' });
    expect(await getRaw('future')).toEqual(future);
  });

  it('opens a project with one unreadable photo and refuses every write that would rewrite that photo', async () => {
    await loadProjects();
    const newer = { ...photo('d2', 'library/newer'), source: { kind: 'cloud-v9', ref: 'abc' }, addedLater: { depth: 2 } };
    const stored = project('mixed', [photo('d1', 'library/one'), newer]);
    await putRaw(stored);
    const before = JSON.stringify(await getRaw('mixed'));

    const opened = (await loadProjectStrict('mixed'))!;
    expect(opened.documents.map(ref => ref.id)).toEqual(['d1']);
    expect(opened.unreadablePhotos).toEqual([{ index: 1, title: 'd2.png' }]);
    // Never this view of it, which lacks the photo.
    await expect(saveProject(opened)).rejects.toThrow();
    await expect(saveProject(project('mixed', [photo('d1', 'library/one')]))).rejects.toBeInstanceOf(ProjectFromNewerVersionError);
    await expect(appendProjectDocument('mixed', photo('d3', 'library/three') as never, 5, 'not-the-person')).rejects.toBeInstanceOf(ProjectFromNewerVersionError);
    await expect(removeProjectDocumentWithTileIntegrity('mixed', 'd1', 5, 5)).rejects.toBeInstanceOf(ProjectFromNewerVersionError);
    await expect(replaceProjectDocumentThumbnail('mixed', 'd1', () => true, 'data:image/png;base64,BBBB')).rejects.toBeInstanceOf(ProjectFromNewerVersionError);
    expect(JSON.stringify(await getRaw('mixed'))).toBe(before);
    expect(deletedSnapshots).toEqual([]);

    // Looks are rows of their own, so they still save.
    expect(await readProjectIncarnationV1('mixed')).toEqual(expect.any(String));
    await runImageMethodTransaction('mixed', 'readwrite', (_incarnation, _rows, store) => { store.put({ id: JSON.stringify(['image-method', 'mixed', 'look', 'digest']) }); });
    expect(JSON.stringify(await getRaw('mixed'))).toBe(before);

    // A refused delete takes nothing with it: the looks go only when the project does.
    const lookRows = () => runImageMethodTransaction('mixed', 'readonly', (_incarnation, rows) => rows.length);
    const looksBefore = await lookRows();
    expect(looksBefore).toBeGreaterThan(0);
    await expect(deleteProjectWithTileIntegrity('mixed')).rejects.toBeInstanceOf(ProjectFromNewerVersionError);
    expect(await lookRows()).toBe(looksBefore);
    expect(JSON.stringify(await getRaw('mixed'))).toBe(before);
  });

  it('names a project whose own row cannot be read instead of leaving it out', async () => {
    await saveProject(project('ok', []));
    const future = { ...project('future', [photo('d1', 'library/future')]), colorTag: 'future-colour' };
    await putRaw(future);
    let closed: readonly unknown[] = [];
    expect((await loadProjectsStrict(found => { closed = found; })).map(p => p.id)).toEqual(['ok']);
    expect(closed).toEqual([{ id: 'future', name: 'future', photoCount: 1, inTrash: false }]);
    expect(await getRaw('future')).toEqual(future);
  });

  it('names a database a newer version has raised, for reads and writes alike', async () => {
    await saveProject(project('ok', []));
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open('gimpshop-library', 999);
      open.onsuccess = () => { open.result.close(); resolve(); };
      open.onerror = () => reject(open.error);
    });
    await expect(loadProjectsStrict()).rejects.toBeInstanceOf(ProjectFromNewerVersionError);
    await expect(saveProject(project('ok', []))).rejects.toBeInstanceOf(ProjectFromNewerVersionError);
  });
});
