import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  appendProjectCollectionWithTileIntegrity, beginProjectSyncConsentV1, claimTileDeletion,
  deleteProjectWithTileIntegrity, loadProjectStrict, loadTileMaintenanceRecords,
  readProjectCollectionChoices, readProjectIncarnationV1, removeProjectDocument, saveProject, withLibraryThumbnailDataUrls,
} from './libraryDb';
import { parseLibraryThumbnailReference } from './documentThumbnailStore';
import type { ProjectCollectionAppendRequest } from './organization-lazy/projectCollectionAppendActions';
import { TILE_EXPLICIT_DELETE_GRACE_MS } from './tileIntegrity';
import type { LibraryDocumentRef, LibraryProject } from './types';

function ref(id: string): LibraryDocumentRef {
  return { id, title: id, width: 8, height: 6, layerCount: 2, thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: `tile-${id}`, fidelity: 'editable' },
    versions: [{ id: `version-${id}`, tileDocumentId: `old-${id}`, savedAt: 1, estimatedBytes: 4, revisionAtSave: 1 }] };
}
function project(id: string, documents: LibraryDocumentRef[]): LibraryProject {
  return { id, name: id, createdAt: 1, updatedAt: 2, documents };
}
const source = project('source', [ref('second'), ref('first')]);
const destination = project('destination', [ref('existing')]);

async function request(): Promise<ProjectCollectionAppendRequest> {
  const sourceIncarnation = await readProjectIncarnationV1(source.id);
  const incarnation = await readProjectIncarnationV1(destination.id);
  if (!sourceIncarnation || !incarnation) throw new Error('Expected durable project identities');
  return { sourceProjectId: source.id, sourceIncarnation,
    destination: { id: destination.id, name: destination.name, count: 1, createdAt: 1, updatedAt: 2,
      eligible: true, incarnation, documentIds: ['existing'] },
    members: [{ sourceId: 'first', destinationId: 'copied-first' }, { sourceId: 'second', destinationId: 'copied-second' }] };
}

async function seedStaleProject(value: LibraryProject): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const opening = indexedDB.open('gimpshop-library');
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const database = opening.result;
      const transaction = database.transaction('projects', 'readwrite');
      transaction.objectStore('projects').put(value);
      transaction.oncomplete = () => { database.close(); resolve(); };
      transaction.onabort = () => { database.close(); reject(transaction.error); };
    };
  });
}

describe('native collection append guards', () => {
  beforeEach(async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    await saveProject(source);
    await saveProject(destination);
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it('atomically appends the entire requested order and retains saved heads and versions', async () => {
    const result = await appendProjectCollectionWithTileIntegrity(await request());
    expect(result.status).toBe('added');
    const stored = await loadProjectStrict(destination.id);
    expect(stored?.documents).toEqual([destination.documents[0],
      { ...source.documents[1], id: 'copied-first' }, { ...source.documents[0], id: 'copied-second' }]);
    expect(await loadProjectStrict(source.id)).toEqual(source);
    expect(stored?.sync).toBeUndefined();
    expect(await loadTileMaintenanceRecords()).toEqual([]);
  });

  it('returns copies whose thumbnails name the destination, and stores those thumbnails there', async () => {
    const thumbnail = 'data:image/png;base64,AAAA';
    await saveProject({ ...source, documents: source.documents.map(doc => ({ ...doc, thumbnail })) });
    const result = await appendProjectCollectionWithTileIntegrity(await request());
    if (result.status !== 'added') throw new Error(`Expected added, got ${result.status}`);
    const copies = result.project.documents.slice(1);
    expect(copies.map(doc => parseLibraryThumbnailReference(doc.thumbnail)?.projectId)).toEqual(['destination', 'destination']);
    await deleteProjectWithTileIntegrity(source.id);
    const stored = await withLibraryThumbnailDataUrls((await loadProjectStrict(destination.id))!);
    expect(stored.documents.slice(1).map(doc => doc.thumbnail)).toEqual([thumbnail, thumbnail]);
  });

  it.each(['source', 'destination'] as const)('refuses a replaced %s incarnation', async id => {
    const captured = await request();
    const original = id === 'source' ? source : destination;
    await deleteProjectWithTileIntegrity(id);
    await saveProject(original);
    expect(await appendProjectCollectionWithTileIntegrity(captured)).toEqual({ status: 'refused', reason: `${id}-changed` });
    expect(await loadProjectStrict(destination.id)).toEqual(destination);
  });

  it('refuses destination membership drift even if timestamp and incarnation match', async () => {
    const captured = await request();
    const moved = { ...destination, documents: [ref('replacement')] };
    await saveProject(moved);
    expect(await appendProjectCollectionWithTileIntegrity(captured)).toEqual({ status: 'refused', reason: 'destination-changed' });
    expect(await loadProjectStrict(destination.id)).toEqual(moved);
  });

  it('refuses one missing member without appending the remaining member', async () => {
    const captured = await request();
    await saveProject({ ...source, documents: [source.documents[1]] });
    expect(await appendProjectCollectionWithTileIntegrity(captured)).toEqual({ status: 'refused', reason: 'members-changed' });
    expect(await loadProjectStrict(destination.id)).toEqual(destination);
  });

  it('refuses placeholders without narrowing the requested set', async () => {
    const captured = await request();
    await saveProject({ ...source, documents: [source.documents[0],
      { ...source.documents[1], source: { kind: 'placeholder', reason: 'remote-pending' } }] });
    expect(await appendProjectCollectionWithTileIntegrity(captured)).toEqual({ status: 'refused', reason: 'placeholder' });
    expect(await loadProjectStrict(destination.id)).toEqual(destination);
  });

  it('refuses IDs colliding anywhere in the Library', async () => {
    const captured = await request();
    await saveProject(project('unrelated', [ref('copied-second')]));
    expect(await appendProjectCollectionWithTileIntegrity(captured)).toEqual({ status: 'refused', reason: 'invalid-request' });
    expect(await loadProjectStrict(destination.id)).toEqual(destination);
  });

  it('rechecks durable Cloud sidecars even when destination sync metadata is absent', async () => {
    const captured = await request();
    await beginProjectSyncConsentV1('11111111-1111-4111-8111-111111111111', destination.id);
    await saveProject(destination);
    expect((await readProjectCollectionChoices(source.id)).find(choice => choice.id === destination.id)?.eligible).toBe(false);
    expect(await appendProjectCollectionWithTileIntegrity(captured)).toEqual({ status: 'refused', reason: 'cloud-history' });
    expect(await loadProjectStrict(destination.id)).toEqual(destination);
  });

  it('refuses a tile already claimed for deletion without publishing any destination references', async () => {
    const captured = await request();
    await removeProjectDocument(source.id, 'first', 100, 100);
    const claim = await claimTileDeletion('worker', 100 + TILE_EXPLICIT_DELETE_GRACE_MS);
    expect(claim?.tileDocumentId).toBe('old-first');
    expect(await loadTileMaintenanceRecords()).toContainEqual(expect.objectContaining({ tileDocumentId: 'old-first', phase: 'deleting' }));
    await expect(saveProject(source)).rejects.toThrow(/being deleted/);
    // A stale raw row can survive outside the guarded writer; append must still
    // refuse that row without spreading its deleting tile to another project.
    await seedStaleProject(source);
    expect(await appendProjectCollectionWithTileIntegrity(captured)).toEqual({ status: 'refused', reason: 'native-refused' });
    expect(await loadProjectStrict(destination.id)).toEqual(destination);
    expect((await loadTileMaintenanceRecords()).some(row => row.phase === 'deleting')).toBe(true);
  });
});
