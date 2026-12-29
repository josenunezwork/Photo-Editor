import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { listProjectMethods, saveProjectRecipeMethod } from '@/lib/automation/generalImage/methodLibrary';
import { sampleTestProof, sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { GENERAL_IMAGE_METHOD_LIMITS, type GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import { editMethodVersion } from '@/lib/automation/generalImage/methodVersionModel';
import { runImageMethodTransaction } from '@/lib/library/imageMethodRows';
import { clearCreativeExampleDataV1, deleteProject, loadProjectStrict, readProjectLookLabels, removeDeletedLooksWithoutProject, saveProject } from '@/lib/library/libraryDb';
import { forgetProjectContextV1 } from '@/lib/library/creativeContinuityDb';
import { readSavedProjectMethods, savedLookDeleted } from '@/ui/projects/project-methods-lazy/projectMethodSavedLooks';
import { deleteLookPermanently, deleteSavedLook, deleteUnreadableLook, MAX_DELETED_LOOKS, readDeletedLooks, restoreDeletedLook } from './lookTrash';

// The stored records behind Delete, Undo, Restore and Delete Permanently for a saved look.

beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  for (const id of ['project', 'other']) await saveProject({ id, name: id, createdAt: 1, updatedAt: 1, documents: [] });
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const raw = (project = 'project') => runImageMethodTransaction(project, 'readonly', (_incarnation, rows) => rows as readonly Record<string, unknown>[], 'recipe', 'role', 'deleted');
const familyOf = (row: Record<string, unknown>) => (JSON.parse(row.id as string) as string[])[0]!;
const bytesOf = async (family: string, project?: string) => (await raw(project)).filter(row => familyOf(row) === family).map(row => JSON.stringify(row)).sort();
const epoch = async () => (await raw()).find(row => familyOf(row) === 'image-method-fence')?.epoch;
async function ready(project = 'project') {
  const list = await listProjectMethods(project);
  if (list.status !== 'ready') throw new Error(list.status);
  return list;
}
async function save(version: GeneralImageMethodVersion, fence?: { incarnation: string; epoch: string }, project = 'project') {
  const { context, proof } = await sampleTestProof(version);
  return saveProjectRecipeMethod(project, fence ?? (await ready(project)).fence, context, proof, () => true, { savedAt: 1234, sourceProjectName: 'Shop' });
}
async function twoVersions() {
  const v1 = await sampleTestVersion();
  const v2 = (await editMethodVersion(v1, [v1], { parameters: { margin: 0.105 } }))!;
  expect(await save(v1)).toEqual({ status: 'saved' });
  expect(await save(v2)).toEqual({ status: 'saved' });
  return [v1, v2] as const;
}
async function remove(versions: readonly GeneralImageMethodVersion[]) {
  const result = await deleteSavedLook('project', versions);
  if (result.status !== 'deleted') throw new Error(result.status);
  return { methodId: versions[0]!.methodId, deletionId: result.deletionId };
}
/** Deleted rows as a full Recently deleted holds them, copied from one real deletion. */
async function copyDeletion(count: number, at = 5) {
  const [row] = (await raw()).filter(item => familyOf(item) === 'image-method-deleted');
  await runImageMethodTransaction('project', 'readwrite', (_incarnation, _rows, store) => {
    for (let n = 0; n < count; n++) store.put({ ...row, id: JSON.stringify(['image-method-deleted', 'project', (JSON.parse(row!.id as string) as string[])[2], `copy-${n}`]), deletedAt: at });
  });
}

it('moves every version into one row and puts the same rows back, byte for byte', async () => {
  const versions = await twoVersions();
  const before = await bytesOf('image-method');
  expect(before).toHaveLength(2);
  const look = await remove(versions);
  expect(await bytesOf('image-method')).toEqual([]);
  const stored = (await raw()).filter(row => familyOf(row) === 'image-method-deleted');
  expect(stored).toHaveLength(1);
  expect(Object.keys(stored[0]!)).toEqual(['id', 'projectId', 'deletedAt', 'rows']);
  expect((stored[0]!.rows as unknown[]).map(row => JSON.stringify(row)).sort()).toEqual(before);
  expect(await readDeletedLooks('project')).toEqual([expect.objectContaining({ ...look, name: versions[1].definition.name, versions: 2 })]);
  expect(await readDeletedLooks('other')).toEqual([]);

  expect(await restoreDeletedLook('project', look)).toBe('restored');
  expect(await bytesOf('image-method')).toEqual(before);
  expect(await bytesOf('image-method-deleted')).toEqual([]);
  expect((await ready()).methods.map(version => version.version).sort()).toEqual([1, 2]);
});

it('is not a saved look anywhere while it is deleted, so nothing can run it', async () => {
  const versions = await twoVersions();
  expect((await readProjectLookLabels(['project'])).get('project')).toHaveLength(1);
  const look = await remove(versions);
  // Runs ask `savedLookDeleted`; schedules and watched folders look the id up in `readSavedProjectMethods`.
  expect(await savedLookDeleted('project', look.methodId)).toBe(true);
  expect(await readSavedProjectMethods('project')).toEqual({ methods: [] });
  expect((await readProjectLookLabels(['project'])).size).toBe(0);
  await restoreDeletedLook('project', look);
  expect(await savedLookDeleted('project', look.methodId)).toBe(false);
  expect((await readSavedProjectMethods('project'))?.methods[0]?.versions).toHaveLength(2);
});

it('names the earlier versions this editor no longer runs, once the look was tried again', async () => {
  const [v1, v2] = await twoVersions();
  expect((await readProjectLookLabels(['project'])).get('project')![0]).not.toHaveProperty('outdatedDigests');
  await runImageMethodTransaction('project', 'readwrite', (_incarnation, rows, store) => {
    const row = structuredClone(rows.find(item => (item as { id: string }).id.includes(v1.contentDigest))) as unknown as { version: { definition: { artifact: { helpers: { implementationDigest: string }[] } } } };
    for (const helper of row.version.definition.artifact.helpers) helper.implementationDigest = '0'.repeat(64);
    store.put(row);
  });
  expect((await readProjectLookLabels(['project'])).get('project')).toEqual([expect.objectContaining({ stale: false, contentDigest: v2.contentDigest, outdatedDigests: [v1.contentDigest] })]);
});

it('refuses a save prepared before the delete, also after Undo', async () => {
  const versions = await twoVersions();
  const { fence } = await ready();
  const v3 = (await editMethodVersion(versions[1], versions, { parameters: { margin: 0.11 } }))!;
  const look = await remove(versions);
  const deleted = await epoch();
  expect(deleted).not.toBe(fence.epoch);
  expect(await save(v3, fence)).toEqual({ status: 'stale' });
  await restoreDeletedLook('project', look);
  expect(await epoch()).not.toBe(deleted);
  expect(await save(v3, fence)).toEqual({ status: 'stale' });
  // Read again, the restored look takes its next version.
  expect(await save(v3)).toEqual({ status: 'saved' });
});

it('never expires, like a deleted project', async () => {
  const look = await remove(await twoVersions());
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 20 * 365 * 86_400_000 });
  await ready();
  expect(await readDeletedLooks('project')).toHaveLength(1);
  expect(await restoreDeletedLook('project', look)).toBe('restored');
});

it('two tabs: one deletion, one restore, and a removal elsewhere is already done', async () => {
  const versions = await twoVersions();
  const deletes = await Promise.all([deleteSavedLook('project', versions), deleteSavedLook('project', versions)]);
  expect(deletes.map(result => result.status).sort()).toEqual(['deleted', 'gone']);
  const [look] = (await readDeletedLooks('project'))!;
  expect(await readDeletedLooks('project')).toHaveLength(1);
  expect((await Promise.all([restoreDeletedLook('project', look!), restoreDeletedLook('project', look!)])).sort()).toEqual(['missing', 'restored']);
  expect((await ready()).methods).toHaveLength(2);
  // Permanent removal in a tab that still lists it does not touch the look restored in the other.
  expect(await deleteLookPermanently('project', look!)).toBe(true);
  expect((await ready()).methods).toHaveLength(2);
});

it('deletes nothing when the look has a version the person was not asked about', async () => {
  const [v1, v2] = await twoVersions();
  const before = await bytesOf('image-method');
  const fence = await epoch();
  expect(await deleteSavedLook('project', [v1])).toEqual({ status: 'changed' });
  expect(await bytesOf('image-method')).toEqual(before);
  expect(await epoch()).toBe(fence);
  expect(await deleteSavedLook('gone', [v1, v2])).toEqual({ status: 'failed' });
});

it('keeps both when the look was saved again since', async () => {
  const versions = await twoVersions();
  const look = await remove(versions);
  expect(await save(versions[0])).toEqual({ status: 'saved' });
  const [saved, deleted] = [await bytesOf('image-method'), await bytesOf('image-method-deleted')];
  expect(await restoreDeletedLook('project', look)).toBe('conflict');
  expect(await bytesOf('image-method')).toEqual(saved);
  expect(await bytesOf('image-method-deleted')).toEqual(deleted);
  // Deleting the newer one keeps the two deletions apart; the first one can then come back.
  await remove([versions[0]]);
  expect(await readDeletedLooks('project')).toHaveLength(2);
  expect(await restoreDeletedLook('project', look)).toBe('restored');
  expect((await ready()).methods).toHaveLength(2);
});

it('does not restore a row that would make every saved look unreadable', async () => {
  const look = await remove(await twoVersions());
  await runImageMethodTransaction('project', 'readwrite', (_incarnation, rows, store) => {
    const row = rows[0] as { rows: { evidence: unknown }[] };
    store.put({ ...row, rows: row.rows.map((item, index) => index ? item : { ...item, evidence: { later: true } }) });
  }, 'deleted');
  const deleted = await bytesOf('image-method-deleted');
  expect(await restoreDeletedLook('project', look)).toBe('unreadable');
  expect((await ready()).methods).toEqual([]);
  expect(await bytesOf('image-method-deleted')).toEqual(deleted);
});

describe('a look this build cannot read', () => {
  /** Gives each named version's row a member this build does not know. */
  const spoil = (digests: readonly string[]) => runImageMethodTransaction('project', 'readwrite', (_incarnation, rows, store) => {
    for (const row of rows as Record<string, unknown>[]) if (digests.includes((row.version as { contentDigest?: string } | undefined)?.contentDigest ?? '')) store.put({ ...row, addedLater: true });
  });

  it('moves to Recently deleted as stored, touching no other look, and comes back or goes for good from there', async () => {
    const versions = await twoVersions();
    const fresh = await sampleTestVersion();
    const other = { ...fresh, methodId: 'another-look' };
    expect(await save(other)).toEqual({ status: 'saved' });
    await spoil(versions.map(version => version.contentDigest).filter(digest => digest !== other.contentDigest));
    const before = await bytesOf('image-method');
    const unreadable = before.filter(row => row.includes('"addedLater":true'));
    const removed = await deleteUnreadableLook('project', versions[0].methodId);
    if (removed.status !== 'deleted') throw new Error(removed.status);
    expect(await bytesOf('image-method')).toEqual(before.filter(row => !unreadable.includes(row)));
    const [trash] = (await raw()).filter(row => familyOf(row) === 'image-method-deleted');
    expect((trash!.rows as unknown[]).map(row => JSON.stringify(row)).sort()).toEqual(unreadable);
    const look = { methodId: versions[0].methodId, deletionId: removed.deletionId };
    expect(await readDeletedLooks('project')).toEqual([expect.objectContaining({ ...look, unreadable: true })]);
    expect(await restoreDeletedLook('project', look)).toBe('restored');
    expect(await bytesOf('image-method')).toEqual(before);

    const again = await deleteUnreadableLook('project', versions[0].methodId);
    if (again.status !== 'deleted') throw new Error(again.status);
    expect(await deleteLookPermanently('project', { ...look, deletionId: again.deletionId })).toBe(true);
    expect(await bytesOf('image-method')).toEqual(before.filter(row => !unreadable.includes(row)));
    expect(await deleteUnreadableLook('project', other.methodId)).toEqual({ status: 'gone' });
  });

  it('keeps the versions that can be read', async () => {
    const [v1, v2] = await twoVersions();
    await spoil([v2.contentDigest]);
    expect((await deleteUnreadableLook('project', v1.methodId)).status).toBe('deleted');
    expect((await ready()).methods.map(version => version.version)).toEqual([1]);
  });
});

describe('bound', () => {
  it('holds as many looks as the saved list does, refuses the next, and drops none to make room', async () => {
    const versions = await twoVersions();
    const look = await remove(versions);
    expect(MAX_DELETED_LOOKS).toBe(GENERAL_IMAGE_METHOD_LIMITS.projectMethods);
    await copyDeletion(MAX_DELETED_LOOKS - 1);
    expect(await save(versions[0])).toEqual({ status: 'saved' });
    expect(await deleteSavedLook('project', [versions[0]])).toEqual({ status: 'full' });
    expect((await ready()).methods).toHaveLength(1);
    expect(await readDeletedLooks('project')).toHaveLength(MAX_DELETED_LOOKS);
    expect(await deleteLookPermanently('project', look)).toBe(true);
    expect((await deleteSavedLook('project', [versions[0]])).status).toBe('deleted');
  });

  it('does not restore past the number of looks a project can save', async () => {
    const look = await remove(await twoVersions());
    await runImageMethodTransaction('project', 'readwrite', (_incarnation, _rows, store) => {
      for (let n = 0; n < GENERAL_IMAGE_METHOD_LIMITS.projectMethods; n++) store.put({ id: JSON.stringify(['image-method', 'project', `look-${n}`, 'digest']) });
    });
    expect(await restoreDeletedLook('project', look)).toBe('full');
    expect(await readDeletedLooks('project')).toHaveLength(1);
  });
});

it('Delete Permanently removes only that row', async () => {
  const versions = await twoVersions();
  const look = await remove(versions);
  await copyDeletion(1);
  expect(await save(versions[0])).toEqual({ status: 'saved' });
  const saved = await bytesOf('image-method');
  expect(await deleteLookPermanently('project', look)).toBe(true);
  expect((await readDeletedLooks('project'))?.map(item => item.deletionId)).toEqual(['copy-0']);
  expect(await bytesOf('image-method')).toEqual(saved);
});

it('goes with the project when it is deleted permanently, and with everything a full clear removes', async () => {
  await remove(await twoVersions());
  const other = await sampleTestVersion();
  expect(await save(other, undefined, 'other')).toEqual({ status: 'saved' });
  expect((await deleteSavedLook('other', [other])).status).toBe('deleted');
  await deleteProject('project');
  expect(await bytesOf('image-method-deleted')).toEqual([]);
  expect(await bytesOf('image-method-deleted', 'other')).toHaveLength(1);
  await clearCreativeExampleDataV1();
  expect(await bytesOf('image-method-deleted', 'other')).toEqual([]);
});

it('removes deleted looks an older build left behind with a project it deleted, and no others', async () => {
  await remove(await twoVersions());
  const other = await sampleTestVersion();
  expect(await save(other, undefined, 'other')).toEqual({ status: 'saved' });
  expect((await deleteSavedLook('other', [other])).status).toBe('deleted');
  await saveProject({ ...(await loadProjectStrict('other'))!, deletedAt: 5 });
  const [row] = await bytesOf('image-method-deleted');
  await runImageMethodTransaction('project', 'readwrite', (_incarnation, _rows, store) => {
    const orphan = JSON.parse(row!) as { id: string };
    store.put({ ...orphan, id: orphan.id.replace('"project"', '"gone"'), projectId: 'gone' });
    store.put({ id: JSON.stringify(['image-method', 'gone', 'look', 'digest']) });
  });
  expect(await bytesOf('image-method-deleted', 'gone')).toHaveLength(1);
  expect(await removeDeletedLooksWithoutProject()).toBe(1);
  expect(await bytesOf('image-method-deleted', 'gone')).toEqual([]);
  // Only this row family, and never a project that is stored: a live one, or one in Recently deleted.
  expect(await bytesOf('image-method', 'gone')).toHaveLength(1);
  expect(await bytesOf('image-method-deleted')).toEqual([row]);
  expect(await bytesOf('image-method-deleted', 'other')).toHaveLength(1);
  expect(await removeDeletedLooksWithoutProject()).toBe(0);
});

it('Forget takes the project\'s deleted looks and leaves the others', async () => {
  await remove(await twoVersions());
  const other = await sampleTestVersion();
  expect(await save(other, undefined, 'other')).toEqual({ status: 'saved' });
  expect((await deleteSavedLook('other', [other])).status).toBe('deleted');
  expect(await forgetProjectContextV1({ projectId: 'project', expectedProjectRevision: 1 })).toMatchObject({ code: 'forgotten' });
  expect(await bytesOf('image-method-deleted')).toEqual([]);
  expect(await bytesOf('image-method-deleted', 'other')).toHaveLength(1);
});

it('needs no migration: same database version and stores, and saved looks from before read and stay as they were', async () => {
  await twoVersions();
  const describeDb = () => new Promise<{ name: string; version: number; stores: string[] }>((resolve, reject) => {
    // Opened without a version, so it reports what is stored and upgrades nothing.
    const request = indexedDB.open('gimpshop-library');
    request.onerror = () => reject(request.error!);
    request.onsuccess = () => { const db = request.result; resolve({ name: db.name, version: db.version, stores: [...db.objectStoreNames] }); db.close(); };
  });
  const [database, rows, fence] = [await describeDb(), await bytesOf('image-method'), await epoch()];
  expect(database.stores).toContain('imageMethods');
  // A project with no deleted looks: reading writes nothing.
  expect(await readDeletedLooks('project')).toEqual([]);
  expect(await bytesOf('image-method')).toEqual(rows);
  expect(await epoch()).toBe(fence);
  await remove((await ready()).methods);
  expect(await describeDb()).toEqual(database);
});
