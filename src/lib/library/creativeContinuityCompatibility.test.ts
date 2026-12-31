import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sha256Blob } from '@/lib/automation/core/digest';
import type { CreativeMemoryEventV1, CreativeProjectExampleV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { pngFixture } from '@/lib/referenceImages/testFixtures';
import { appendCreativeMemoryEventV1, loadCreativeExamplesV1, revokeCreativeMemorySettlementV1, saveCreativeExampleV1 } from './creativeExampleDb';
import { creativeContinuityProjectIdV1, deleteProjectWithTileIntegrity, loadProjectStrict, openCreativeExampleDatabaseV1,
  runCreativeExampleTransactionV1, saveProject } from './libraryDb';

const projectId = 'project';
let example: CreativeProjectExampleV1;
let preview: Blob;
const context = (id = 'direction', owner = projectId, padding = '') => ({
  id: JSON.stringify(['context', owner, id]), projectId: owner, assignmentId: null,
  exampleId: null, revision: 1, payload: { padding },
});
const event = (id: string): CreativeMemoryEventV1 => ({ version: 'creative-memory-event-v1',
  eventId: id, exampleId: 'example', settlementId: `settlement-${id}`, comparedProperty: 'temperature',
  verdict: 'support', sourceDigest: 'b'.repeat(64), createdAt: 1 });
const seed = (row: ReturnType<typeof context>) => runCreativeExampleTransactionV1('readwrite', (_projects, _examples, _store, _rows, store) => { store.put(row); });

async function currentLibrarySchema(): Promise<{ version: number; stores: string[]; creativeIndexes: string[]; continuityIndexes: string[] }> {
  const request = indexedDB.open('gimpshop-library');
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('schema open failed'));
  });
  const schema = {
    version: db.version,
    stores: [...db.objectStoreNames].sort(),
    creativeIndexes: [...db.transaction('creativeExamples', 'readonly').objectStore('creativeExamples').indexNames].sort(),
    continuityIndexes: [...db.transaction('creativeContinuity', 'readonly').objectStore('creativeContinuity').indexNames].sort(),
  };
  db.close();
  return schema;
}

beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 2, height: 2, close: vi.fn() })));
  preview = pngFixture();
  example = { version: 'creative-project-example-v1', id: 'example', projectId, assignmentId: 'assignment',
    sourceDigest: 'a'.repeat(64), sourceGeneration: 1, candidateId: 'candidate',
    treatment: { templateId: 'temperature-v1', temperaturePermille: 180 }, previewDigest: await sha256Blob(preview), createdAt: 1 };
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('CP12 schema-five rollback foundation', () => {
  it('creates the complete v12 schema through public continuity cross-store access', async () => {
    await seed(context());

    expect(await currentLibrarySchema()).toEqual({
      version: 12,
      stores: ['creativeContinuity', 'creativeExamples', 'documentThumbnails', 'imageCohorts', 'imageCollectionItems', 'imageCollectionSources', 'imageCollectionSpool', 'imageCollections', 'imageMethods', 'projectFileHandles', 'projectPictures', 'projects', 'providerKeys', 'recentAssets'],
      creativeIndexes: ['assignmentId', 'projectId'],
      continuityIndexes: ['assignmentId', 'projectId'],
    });
    expect(await runCreativeExampleTransactionV1('readonly', (_projects, _examples, _store, rows) => rows)).toEqual([context()]);
  });

  it('upgrades a populated v4 store without rewriting legacy data and rejects the old binary opener', async () => {
    const legacy = { id: projectId, name: 'Legacy project', createdAt: 1, updatedAt: 1, documents: [] };
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('gimpshop-library', 4);
      request.onupgradeneeded = () => { for (const name of ['projects', 'recentAssets', 'providerKeys', 'creativeExamples']) request.result.createObjectStore(name, { keyPath: 'id' }); };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction(['projects', 'creativeExamples'], 'readwrite');
        tx.objectStore('projects').put(legacy);
        tx.objectStore('creativeExamples').put({ id: 'lifecycle', kind: 'lifecycle', epoch: 'legacy-epoch' });
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onabort = () => { db.close(); reject(tx.error); };
      };
    });
    expect(await loadProjectStrict(projectId)).toEqual(legacy);
    const db = await openCreativeExampleDatabaseV1();
    expect(db.version).toBe(12);
    expect([...db.objectStoreNames]).toContain('creativeContinuity');
    db.close();
    expect(await runCreativeExampleTransactionV1('readonly', (_projects, rows, _store, continuity) => ({ rows, continuity })))
      .toEqual({ rows: [{ id: 'lifecycle', kind: 'lifecycle', epoch: 'legacy-epoch' }], continuity: [] });
    for (const oldVersion of [4, 5, 6]) await expect(new Promise((resolve, reject) => {
      const request = indexedDB.open('gimpshop-library', oldVersion);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => { request.result.close(); resolve(null); };
    })).rejects.toMatchObject({ name: 'VersionError' });
  });

  it('retains opaque future metadata while legacy readers work without activating context or network', async () => {
    await saveProject({ id: projectId, name: 'Project', createdAt: 1, updatedAt: 1, documents: [] });
    await saveCreativeExampleV1(example, preview);
    const row = context();
    await seed(row);
    const fetch = vi.fn(() => { throw new Error('Unexpected request'); });
    vi.stubGlobal('fetch', fetch);
    expect(await loadCreativeExamplesV1(projectId)).toMatchObject({ code: 'ready', examples: [{ example }] });
    expect(await runCreativeExampleTransactionV1('readonly', (_projects, _examples, _store, rows) => rows)).toEqual([row]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('shares the exact project byte cap with legacy event writes across racing transactions', async () => {
    await saveProject({ id: projectId, name: 'Project', createdAt: 1, updatedAt: 1, documents: [] });
    await saveCreativeExampleV1(example, preview);
    const row = context();
    await seed(row);
    const loaded = await loadCreativeExamplesV1(projectId);
    expect(loaded.code).toBe('ready');
    if (loaded.code !== 'ready') throw new Error('Missing baseline');
    const oneEventBytes = new TextEncoder().encode(JSON.stringify({
      id: JSON.stringify(['event', projectId, 'one']), kind: 'event', projectId, assignmentId: 'assignment', event: event('one'), revision: 1,
    })).length;
    await seed(context('direction', projectId, 'x'.repeat(64 * 1024 - loaded.totals.projectMetadataBytes - oneEventBytes)));
    const results = await Promise.all(['one', 'two'].map((id) => appendCreativeMemoryEventV1(projectId, 'assignment', event(id))));
    expect(results.map(result => result.code).sort()).toEqual(['refused', 'saved']);
    expect(results.find(result => result.code === 'refused')).toEqual({ code: 'refused', reason: 'quota' });
    expect(await loadCreativeExamplesV1(projectId)).toMatchObject({ code: 'ready', totals: { projectMetadataBytes: 64 * 1024, projectEvents: 1 } });
  });

  it('charges other projects context against the global budget before an old writer adds metadata', async () => {
    await saveProject({ id: projectId, name: 'Project', createdAt: 1, updatedAt: 1, documents: [] });
    await saveCreativeExampleV1(example, preview);
    for (let index = 0; index < 18; index += 1) {
      const owner = `other-${index}`;
      await saveProject({ id: owner, name: owner, createdAt: 1, updatedAt: 1, documents: [] });
      await seed(context('direction', owner, index < 17 ? 'x'.repeat(60_000) : ''));
    }
    const loaded = await loadCreativeExamplesV1(projectId);
    if (loaded.code !== 'ready') throw new Error('Missing global baseline');
    await seed(context('direction', 'other-17', 'x'.repeat(1024 * 1024 - loaded.totals.totalMetadataBytes)));
    expect(await loadCreativeExamplesV1(projectId)).toMatchObject({ code: 'ready', totals: { totalMetadataBytes: 1024 * 1024 } });
    expect(await appendCreativeMemoryEventV1(projectId, 'assignment', event('one'))).toEqual({ code: 'refused', reason: 'quota' });
    // Revocation can consume its pre-reserved negative fence at the same full
    // combined budget without deleting another project's saved context.
    expect(await revokeCreativeMemorySettlementV1(projectId, 'assignment', 'settlement-one')).toMatchObject({ code: 'revoked', memoryPaused: true });
    expect(await runCreativeExampleTransactionV1('readonly', (_projects, _examples, _store, rows) => rows.length)).toBe(18);
  });

  it('resolves, accounts for and deletes CP12 ownership rows through the unchanged rollback grammar', async () => {
    await saveProject({ id: projectId, name: 'Project', createdAt: 1, updatedAt: 1, documents: [] });
    await saveCreativeExampleV1(example, preview);
    const before = await loadCreativeExamplesV1(projectId);
    if (before.code !== 'ready') throw new Error('Missing baseline');
    const owned = { id: JSON.stringify(['context', projectId, 'owned-preview:example']), kind: 'context-owned-preview',
      projectId, assignmentId: null, recordId: 'direction', exampleId: 'example', exampleRevision: 1, previewDigest: 'a'.repeat(64) };
    const fence = { id: JSON.stringify(['context', projectId, 'lifecycle']), kind: 'context-lifecycle',
      projectId, epoch: '00000000-0000-4000-8000-000000000000', revision: 4 };
    // The rollback target keeps the same key grammar, so a v5 build without CP12's
    // writers still resolves these owners instead of poisoning the shared envelope.
    for (const row of [owned, fence]) expect(creativeContinuityProjectIdV1(row.id)).toBe(projectId);
    await seed(owned as unknown as ReturnType<typeof context>);
    await seed(fence as unknown as ReturnType<typeof context>);
    const after = await loadCreativeExamplesV1(projectId);
    expect(after).toMatchObject({ code: 'ready', examples: [{ example }] });
    if (after.code !== 'ready') throw new Error('Expected populated data to still open');
    expect(after.totals.projectMetadataBytes).toBeGreaterThan(before.totals.projectMetadataBytes);
    expect(after.totals.totalMetadataBytes).toBeGreaterThan(before.totals.totalMetadataBytes);
    await deleteProjectWithTileIntegrity(projectId);
    expect(await runCreativeExampleTransactionV1('readonly', (_projects, _examples, _store, rows) => rows)).toEqual([]);
  });

  it('does not count binary or cyclic sidecar payloads as empty JSON metadata', async () => {
    await saveProject({ id: projectId, name: 'Project', createdAt: 1, updatedAt: 1, documents: [] });
    await saveCreativeExampleV1(example, preview);
    for (const payload of [new Blob(['private']), new Date(0)]) {
      await runCreativeExampleTransactionV1('readwrite', (_projects, _examples, _store, _rows, store) => { store.put({ ...context(), payload }); });
      expect(await loadCreativeExamplesV1(projectId)).toEqual({ code: 'refused', reason: 'corrupt-store' });
    }
    const cycle: { child?: unknown } = {};
    cycle.child = cycle;
    await runCreativeExampleTransactionV1('readwrite', (_projects, _examples, _store, _rows, store) => { store.put({ ...context(), payload: cycle }); });
    expect(await loadCreativeExamplesV1(projectId)).toEqual({ code: 'refused', reason: 'corrupt-store' });
  });
});
