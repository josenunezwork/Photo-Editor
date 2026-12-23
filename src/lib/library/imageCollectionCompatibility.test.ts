import { runImageCollectionTransaction, readImageCollectionCompatibility } from './imageCollectionAccess';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearCreativeExampleDataV1, deleteProject, loadProjectStrict, openCreativeExampleDatabaseV1, saveProject } from './libraryDb';
import { forgetProjectContextV1 } from './creativeContinuityDb';
import { collectionHeaderKey, collectionItemKey, collectionSourceKey, collectionSpoolKey, IMAGE_COLLECTION_STORE_NAMES, imageCollectionUsage, IMAGE_COLLECTION_REFERENCE_STORAGE_TAG, IMAGE_COLLECTION_REFERENCE_SPOOL_TAG, type ImageCollectionRows } from './imageCollectionSchema';
import { sharedImageQuotaUsage } from './sharedImageQuota';

const project = (id = 'project') => ({ id, name: id, createdAt: 1, updatedAt: 1, documents: [] });
beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()));
afterEach(() => vi.unstubAllGlobals());
async function seedOwned(projectId: string) {
  await runImageCollectionTransaction(projectId, 'readwrite', ({ stores }) => {
    stores.headers.put({ id: collectionHeaderKey(projectId, 'collection'), storageVersion: 1, data: { metadataReservedBytes: 0, futureHistory: 'Retained outcome' } });
    stores.items.put({ id: collectionItemKey(projectId, 'collection', 'member'), storageVersion: 1, data: { active: false, reservedBytes: 0, deliveryState: 'awaiting-destination' } });
    stores.sources.put({ id: collectionSourceKey(projectId, 'collection', 'member'), storageVersion: 1, handle: null, data: { label: 'Local source', sourceRequired: true } });
    stores.spool.put({ id: collectionSpoolKey(projectId, 'collection', 'member'), storageVersion: 1,
      sourcePng: new Blob(['source']), resultPng: new Blob(['accepted']), previewPng: null, overlayPng: null });
  });
}

describe('Library v8 collection compatibility precursor', () => {
  it('adds empty stores to v7 without changing legacy project or provider bytes and requires a v8 rollback opener', async () => {
    const legacy = project(); const provider = { id: 'test-provider', opaque: 'private-test-value' };
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('gimpshop-library', 7);
      request.onupgradeneeded = () => {
        for (const name of ['projects', 'recentAssets', 'providerKeys', 'creativeExamples', 'creativeContinuity', 'imageMethods', 'imageCohorts']) request.result.createObjectStore(name, { keyPath: 'id' });
        request.transaction!.objectStore('projects').put(legacy); request.transaction!.objectStore('providerKeys').put(provider);
      };
      request.onerror = () => reject(request.error); request.onsuccess = () => { request.result.close(); resolve(); };
    });
    expect(await loadProjectStrict('project')).toEqual(legacy);
    const db = await openCreativeExampleDatabaseV1(); expect(db.version).toBe(11);
    expect(IMAGE_COLLECTION_STORE_NAMES.every(name => db.objectStoreNames.contains(name))).toBe(true); db.close();
    expect(await readImageCollectionCompatibility('project')).toEqual({ headers: [], items: [] });
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('gimpshop-library', 7);
      request.onerror = () => { expect(request.error?.name).toBe('VersionError'); resolve(); };
      request.onsuccess = () => { request.result.close(); reject(new Error('An old opener must not open v8.')); };
    });
  });

  it('retains unknown inert outcome metadata for compatible inspection without reading or restoring handles or pixel authority', async () => {
    await saveProject(project()); await seedOwned('project');
    const before = await readImageCollectionCompatibility('project');
    expect(before.headers).toHaveLength(1); expect(before.items).toHaveLength(1);
    expect(JSON.stringify(before)).toContain('Retained outcome'); expect(JSON.stringify(before)).not.toContain('Local source');
    expect(await readImageCollectionCompatibility('project')).toEqual(before);
  });

  it.each(['delete', 'forget', 'erase'] as const)('atomically removes collection handles/spool on %s while preserving unrelated projects when appropriate', async action => {
    await saveProject(project()); await saveProject(project('other')); await seedOwned('project'); await seedOwned('other');
    if (action === 'delete') await deleteProject('project');
    if (action === 'forget') expect(await forgetProjectContextV1({ projectId: 'project', expectedProjectRevision: 1 })).toMatchObject({ code: 'forgotten' });
    if (action === 'erase') expect(await clearCreativeExampleDataV1()).toBe(true);
    await runImageCollectionTransaction('other', 'readonly', view => {
      expect(view.rows.items.filter(value => typeof value === 'object' && value !== null && 'id' in value && String(value.id).includes('"project"'))).toHaveLength(0);
      expect(view.rows.sources.filter(value => typeof value === 'object' && value !== null && 'id' in value && String(value.id).includes('"project"'))).toHaveLength(0);
      expect(view.rows.spool).toHaveLength(action === 'erase' ? 0 : 1);
      const usage = sharedImageQuotaUsage(view.rows);
      expect(usage.committedBytes).toBeGreaterThanOrEqual(action === 'erase' ? 256 : 256 + 14);
    });
  });

  it('counts actual spool bytes and item reservations without treating collection metadata as free capacity', async () => {
    await saveProject(project()); await seedOwned('project');
    await runImageCollectionTransaction('project', 'readonly', view => {
      const usage = imageCollectionUsage(view.rows);
      expect(usage.committedBytes).toBe(14); expect(usage.metadataBytes).toBeGreaterThan(0);
      expect(sharedImageQuotaUsage(view.rows).committedBytes).toBe(256 + 14);
    });
  });

  it('rejects binary nested in a plain handle wrapper rather than excluding it from both quotas', async () => {
    await saveProject(project()); await seedOwned('project');
    await runImageCollectionTransaction('project', 'readwrite', ({ stores }) => {
      stores.sources.put({ id: collectionSourceKey('project', 'collection', 'member'), storageVersion: 1,
        handle: { kind: 'file', nested: new Blob(['hidden pixels']) }, data: { label: 'Invalid wrapper' } });
    });
    await runImageCollectionTransaction('project', 'readonly', view => { expect(() => imageCollectionUsage(view.rows)).toThrow(); });
  });
});

describe('imageCollectionSchema.reference', () => {
  function rows(reservedBytes: number, stored = false): ImageCollectionRows {
    return { headers: [{ id: collectionHeaderKey('project', 'collection'), storageVersion: 1, data: { metadataReservedBytes: 0,
      reference: { storageTag: IMAGE_COLLECTION_REFERENCE_STORAGE_TAG, revision: 1, state: stored ? 'ready' : 'reserved', reservedBytes } } }], items: [], sources: [],
      spool: stored ? [{ id: collectionSpoolKey('project', 'collection', '$reference'), storageVersion: 1, referenceEncoding: IMAGE_COLLECTION_REFERENCE_SPOOL_TAG,
        sourcePng: new Blob(['canonical']), resultPng: null, previewPng: new Blob(['thumb']), overlayPng: null }] : [] };
  }
  describe('shared reference Library accounting', () => {
    it('counts a parent reference reservation before its payload exists', () => {
      const value = rows(75_000_000); expect(imageCollectionUsage(value).reservedBytes).toBe(75_000_000);
      expect(imageCollectionUsage(value).committedBytes).toBe(0); expect(sharedImageQuotaUsage(value).reservedBytes).toBe(75_000_000);
    });
    it('counts the single retained reference PNG and thumbnail once after reservation consumption', () => {
      const value = rows(0, true); expect(imageCollectionUsage(value).committedBytes).toBe(14); expect(imageCollectionUsage(value).reservedBytes).toBe(0);
      expect(sharedImageQuotaUsage(value).committedBytes).toBe(256 + 14);
    });
    it('rejects malformed reference reservations rather than omitting them from shared quota', () => {
      for (const reserved of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1]) expect(() => imageCollectionUsage(rows(reserved))).toThrow();
      const value = rows(10); const header = value.headers[0] as { data: { reference: { storageTag: string } } }; header.data.reference.storageTag = 'unknown-reference';
      expect(() => imageCollectionUsage(value)).toThrow();
    });
    it('keeps source-only collection accounting unchanged when reference fields are absent', () => {
      const value: ImageCollectionRows = { headers: [{ id: collectionHeaderKey('project', 'collection'), storageVersion: 1, data: { metadataReservedBytes: 0 } }], items: [], sources: [], spool: [] };
      const before = JSON.stringify(value); expect(imageCollectionUsage(value).reservedBytes).toBe(0); expect(imageCollectionUsage(value).committedBytes).toBe(0); expect(JSON.stringify(value)).toBe(before);
    });
  });
});
