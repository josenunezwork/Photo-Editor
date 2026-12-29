import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CreativeMemoryEventV1, CreativeProjectExampleV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { sha256Blob } from '@/lib/automation/core/digest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { pngFixture, pngPolicyFixture } from '@/lib/referenceImages/testFixtures';
import {
  appendCreativeMemoryEventV1, clearCreativeAssignmentDataV1, deleteCreativeAssignmentDataV1,
  deleteCreativeExampleV1, loadCreativeExamplesV1, readCreativeExamplePreviewV1,
  revokeCreativeMemorySettlementV1, runCreativeExampleTransactionV1, saveCreativeExampleV1,
} from './creativeExampleDb';
import {
  clearCreativeExampleDataV1,
  creativeCompanionProjectIdV1,
  creativeContinuityProjectIdV1,
  deleteProjectWithTileIntegrity,
  loadProjectStrict,
  saveProject,
} from './libraryDb';
import { getProviderKey, setProviderKey } from './providerKeyStore';

const closeBitmap = vi.fn();
let preview: Blob;
let digest: string;
function example(id = 'example', projectId = 'project'): CreativeProjectExampleV1 {
  return { version: 'creative-project-example-v1', id, projectId, assignmentId: 'assignment',
    sourceDigest: 'a'.repeat(64), sourceGeneration: 1, candidateId: 'candidate',
    treatment: { templateId: 'temperature-v1', temperaturePermille: 180 }, previewDigest: digest, createdAt: 100 };
}
function event(id = 'event', exampleId = 'example'): CreativeMemoryEventV1 {
  return { version: 'creative-memory-event-v1', eventId: id, exampleId, settlementId: `settlement-${id}`,
    comparedProperty: 'temperature', verdict: 'support', sourceDigest: 'b'.repeat(64), createdAt: 100 };
}
async function project(id = 'project') {
  await saveProject({ id, name: 'Saved project', createdAt: 1, updatedAt: 1, documents: [] });
}
const rawRows = () => runCreativeExampleTransactionV1('readonly', (_projects, values) => values);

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
  vi.stubGlobal('createImageBitmap', vi.fn(async (blob: Blob) => {
    const data = new DataView(await blob.arrayBuffer());
    return { width: data.getUint32(16), height: data.getUint32(20), close: closeBitmap };
  }));
  closeBitmap.mockClear();
  preview = pngFixture();
  digest = await sha256Blob(preview);
  await project();
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('creative example persistence and settlement', () => {
  it('creates the complete v12 schema through the public creative-example entry', async () => {
    await saveCreativeExampleV1(example(), preview, event());

    expect(await currentLibrarySchema()).toEqual({
      version: 12,
      stores: ['creativeContinuity', 'creativeExamples', 'documentThumbnails', 'imageCohorts', 'imageCollectionItems', 'imageCollectionSources', 'imageCollectionSpool', 'imageCollections', 'imageMethods', 'projectFileHandles', 'projectPictures', 'projects', 'providerKeys', 'recentAssets'],
      creativeIndexes: ['assignmentId', 'projectId'],
      continuityIndexes: ['assignmentId', 'projectId'],
    });
    expect(await loadCreativeExamplesV1('project')).toMatchObject({ code: 'ready', examples: [{ example: example() }] });
  });

  it('atomically saves metadata, canonical preview and explicit settlement, then reloads without network', async () => {
    const network = vi.fn(() => { throw new Error('unexpected network'); });
    vi.stubGlobal('fetch', network);
    const saved = await saveCreativeExampleV1(example(), preview, event());
    expect(saved).toMatchObject({ code: 'saved', revision: 1, totals: { projectExamples: 1, projectEvents: 1, totalImageBytes: preview.size } });
    expect(await loadCreativeExamplesV1('project')).toMatchObject({ code: 'ready', examples: [{ example: example(), revision: 1 }], events: [event()] });
    const reloaded = await readCreativeExamplePreviewV1('project', 'example');
    expect(await reloaded?.arrayBuffer()).toEqual(await preview.arrayBuffer());
    expect(closeBitmap).toHaveBeenCalled();
    expect(network).not.toHaveBeenCalled();
    expect((await loadProjectStrict('project'))).toEqual({ id: 'project', name: 'Saved project', createdAt: 1, updatedAt: 1, documents: [] });
  });

  it('makes duplicate saves and settlements idempotent, and never resurrects an Undo-revoked choice', async () => {
    await saveCreativeExampleV1(example(), preview, event());
    expect((await saveCreativeExampleV1(example(), preview, event())).code).toBe('unchanged');
    expect((await appendCreativeMemoryEventV1('project', 'assignment', event())).code).toBe('unchanged');
    expect(await revokeCreativeMemorySettlementV1('project', 'assignment', event().settlementId)).toMatchObject({ code: 'revoked', revision: 2 });
    expect((await revokeCreativeMemorySettlementV1('project', 'assignment', event().settlementId)).code).toBe('unchanged');
    expect(await appendCreativeMemoryEventV1('project', 'assignment', event())).toEqual({ code: 'refused', reason: 'conflict' });
    expect(await loadCreativeExamplesV1('project')).toMatchObject({ events: [{ ...event(), verdict: 'revoked' }] });
  });

  it('keeps contradictions and independent photograph provenance without treating inspection as an event', async () => {
    await saveCreativeExampleV1(example(), preview);
    expect(await loadCreativeExamplesV1('project')).toMatchObject({ events: [] });
    await appendCreativeMemoryEventV1('project', 'assignment', event('one'));
    const contradiction = { ...event('two'), verdict: 'contradiction' as const, sourceDigest: 'c'.repeat(64) };
    await appendCreativeMemoryEventV1('project', 'another-assignment', contradiction);
    expect(await loadCreativeExamplesV1('project')).toMatchObject({ events: [event('one'), contradiction] });
    expect(await appendCreativeMemoryEventV1('project', 'assignment', { ...event('three'), settlementId: event('one').settlementId }))
      .toEqual({ code: 'refused', reason: 'conflict' });
    expect(await appendCreativeMemoryEventV1('project', 'assignment', event('four', 'missing')))
      .toEqual({ code: 'refused', reason: 'example-missing' });
  });

  it('fails closed on extra metadata, missing projects, preview digests and stale example identity', async () => {
    expect(await saveCreativeExampleV1({ ...example(), prompt: 'private text' } as CreativeProjectExampleV1, preview)).toEqual({ code: 'refused', reason: 'invalid' });
    expect(await saveCreativeExampleV1(example('example', 'missing'), preview)).toEqual({ code: 'refused', reason: 'project-missing' });
    expect(await saveCreativeExampleV1({ ...example(), previewDigest: 'd'.repeat(64) }, preview)).toEqual({ code: 'refused', reason: 'invalid-preview' });
    await saveCreativeExampleV1(example(), preview);
    expect(await saveCreativeExampleV1({ ...example(), sourceGeneration: 2 }, preview)).toEqual({ code: 'refused', reason: 'conflict' });
  });

  it('enforces encoded byte and header dimensions before decode, and releases a mismatched decode', async () => {
    const oversized = new Blob([new Uint8Array(1024 * 1024 + 1)], { type: 'image/png' });
    expect(await saveCreativeExampleV1(example(), oversized)).toEqual({ code: 'refused', reason: 'invalid-preview' });
    expect(await saveCreativeExampleV1(example(), pngPolicyFixture(513, 2))).toEqual({ code: 'refused', reason: 'invalid-preview' });
    expect(createImageBitmap).not.toHaveBeenCalled();
    vi.mocked(createImageBitmap).mockResolvedValueOnce({ width: 3, height: 2, close: closeBitmap } as unknown as ImageBitmap);
    expect(await saveCreativeExampleV1(example(), preview)).toEqual({ code: 'refused', reason: 'invalid-preview' });
    expect(closeBitmap).toHaveBeenCalledOnce();
    expect(await rawRows()).toEqual([]);
  });

  it('rolls back metadata and Blob together if the event write aborts the transaction', async () => {
    const original = IDBObjectStore.prototype.put;
    const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, value, key) {
      const request = original.call(this, value, key);
      if ((value as { kind?: unknown }).kind === 'event') this.transaction.abort();
      return request;
    });
    await expect(saveCreativeExampleV1(example(), preview, event())).rejects.toThrow();
    put.mockRestore();
    expect(await rawRows()).toEqual([]);
    expect((await saveCreativeExampleV1(example(), preview, event())).code).toBe('saved');
  });
});

describe('creative example quotas', () => {
  it('enforces the total metadata cap across private companion records', async () => {
    await saveCreativeExampleV1(example(), preview);
    await runCreativeExampleTransactionV1('readwrite', (_projects, values, store) => {
      let bytes = values.reduce<number>((sum, value) => sum + new TextEncoder().encode(JSON.stringify({ ...(value as object), blob: undefined })).length, 0);
      for (let index = 0; ; index++) {
        const assignmentId = `retired${index}${'x'.repeat(90)}`;
        const row = { id: JSON.stringify(['assignment-deleted', assignmentId]), kind: 'assignment-deleted', assignmentId };
        const size = new TextEncoder().encode(JSON.stringify(row)).length;
        if (bytes + size > 1024 * 1024) break;
        bytes += size;
        store.put(row);
      }
      expect(1024 * 1024 - bytes).toBeLessThan(400);
    });
    expect(await saveCreativeExampleV1(example('second'), preview)).toEqual({ code: 'refused', reason: 'quota' });
  });
  it('admits only the last available project slot under concurrent saves, without eviction', async () => {
    await saveCreativeExampleV1(example('one'), preview);
    await saveCreativeExampleV1(example('two'), preview);
    const results = await Promise.all([saveCreativeExampleV1(example('three'), preview), saveCreativeExampleV1(example('four'), preview)]);
    expect(results.map((result) => result.code).sort()).toEqual(['refused', 'saved']);
    expect(results.find((result) => result.code === 'refused')).toEqual({ code: 'refused', reason: 'quota' });
    expect(await loadCreativeExamplesV1('project')).toMatchObject({ totals: { projectExamples: 3 } });
  });

  it('refuses the 101st event without evicting active or revoked provenance', async () => {
    await saveCreativeExampleV1(example(), preview);
    for (let i = 0; i < 100; i++) expect((await appendCreativeMemoryEventV1('project', 'assignment', event(`event${i}`))).code).toBe('saved');
    expect(await appendCreativeMemoryEventV1('project', 'assignment', event('overflow'))).toEqual({ code: 'refused', reason: 'quota' });
    expect(await loadCreativeExamplesV1('project')).toMatchObject({ totals: { projectEvents: 100 } });
  });

  it('enforces the project metadata cap before the event count cap', async () => {
    await saveCreativeExampleV1(example(), preview);
    let count = 0;
    for (; count < 100; count++) {
      const next = event(`e${count}${'x'.repeat(90)}`);
      const result = await appendCreativeMemoryEventV1('project', `a${'y'.repeat(94)}`, { ...next, settlementId: `s${count}${'z'.repeat(90)}` });
      if (result.code === 'refused') { expect(result.reason).toBe('quota'); break; }
    }
    expect(count).toBeLessThan(100);
    expect(count).toBeGreaterThan(50);
  });

  it('counts image bytes globally across projects inside the same write transaction', async () => {
    const data = new Uint8Array(511 * 511 * 4);
    const png = encodeRgba8Png({ width: 511, height: 511, data }, { level: 0 });
    const large = new Blob([new Uint8Array(png)], { type: 'image/png' });
    const largeDigest = await sha256Blob(large);
    // Raw seed uses valid already-admitted row shapes to keep the quota test
    // focused on transaction accounting rather than repeating 32 PNG decodes.
    for (let i = 0; i < 12; i++) await project(`project${i}`);
    await runCreativeExampleTransactionV1('readwrite', (_projects, _values, store) => {
      for (let i = 0; i < 32; i++) {
        const record = { ...example(`e${i}`, `project${Math.floor(i / 3)}`), previewDigest: largeDigest };
        store.put({ id: JSON.stringify(['example', record.projectId, record.id]), kind: 'example', projectId: record.projectId,
          assignmentId: record.assignmentId, example: record, blob: large, width: 511, height: 511, revision: 1 });
      }
    });
    expect(large.size * 32).toBeLessThanOrEqual(32 * 1024 * 1024);
    expect(large.size * 33).toBeGreaterThan(32 * 1024 * 1024);
    expect(await saveCreativeExampleV1({ ...example('overflow', 'project11'), previewDigest: largeDigest }, large))
      .toEqual({ code: 'refused', reason: 'quota' });
  });
});

describe('creative example deletion and migration', () => {
  it('refuses influence from changed preview bytes and still permits deleting that corrupt target', async () => {
    await saveCreativeExampleV1(example(), preview, event());
    await runCreativeExampleTransactionV1('readwrite', (_projects, values, store) => {
      const row = values.find((value) => (value as { kind: string }).kind === 'example') as Record<string, unknown>;
      store.put({ ...row, blob: new Blob(['corrupt'], { type: 'image/png' }) });
    });
    expect(await loadCreativeExamplesV1('project')).toEqual({ code: 'refused', reason: 'preview-unavailable' });
    expect((await deleteCreativeExampleV1('project', 'example')).code).toBe('deleted');
    expect(await loadCreativeExamplesV1('project')).toMatchObject({ examples: [], events: [] });
  });

  it('rolls back project and companion deletion together on an aborted companion delete', async () => {
    await saveCreativeExampleV1(example(), preview, event());
    const original = IDBObjectStore.prototype.delete;
    const deletion = vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(function (this: IDBObjectStore, key) {
      const request = original.call(this, key);
      if (this.name === 'creativeExamples') this.transaction.abort();
      return request;
    });
    await expect(deleteProjectWithTileIntegrity('project')).rejects.toThrow();
    deletion.mockRestore();
    expect(await loadProjectStrict('project')).not.toBeNull();
    expect(await loadCreativeExamplesV1('project')).toMatchObject({ examples: [{ example: example() }], events: [event()] });
  });

  it('rolls back streamed companion deletes when the later project-row work throws', async () => {
    await saveCreativeExampleV1(example(), preview, event());
    await runCreativeExampleTransactionV1('readwrite', (_projects, _examples, _store, _continuity, continuityStore) => {
      continuityStore.put({
        id: JSON.stringify(['context', 'project', 'owned']),
        projectId: 'project',
      });
    });
    const raw = new DOMException('project delete failed', 'UnknownError');
    const original = IDBObjectStore.prototype.delete;
    const deletion = vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(function (this: IDBObjectStore, key) {
      if (this.name === 'projects' && key === 'project') throw raw;
      return original.call(this, key);
    });
    try {
      await expect(deleteProjectWithTileIntegrity('project')).rejects.toBe(raw);
    } finally {
      deletion.mockRestore();
    }

    expect(await loadProjectStrict('project')).not.toBeNull();
    const remaining = await runCreativeExampleTransactionV1(
      'readonly',
      (_projects, examples, _store, continuity) => ({ examples, continuity }),
    );
    expect(remaining.examples.some((row) => creativeCompanionProjectIdV1((row as { id: IDBValidKey }).id) === 'project')).toBe(true);
    expect(remaining.continuity.some((row) => creativeContinuityProjectIdV1((row as { id: IDBValidKey }).id) === 'project')).toBe(true);
  });

  it('a preview read completing after Delete cannot hand back the deleted Blob', async () => {
    await saveCreativeExampleV1(example(), preview);
    let finishDecode: ((value: ImageBitmap) => void) | undefined;
    let entered: (() => void) | undefined;
    const decoding = new Promise<void>((resolve) => { entered = resolve; });
    vi.mocked(createImageBitmap).mockImplementationOnce(() => { entered!(); return new Promise((resolve) => { finishDecode = resolve; }); });
    const reading = readCreativeExamplePreviewV1('project', 'example');
    await decoding;
    await deleteCreativeExampleV1('project', 'example');
    finishDecode!({ width: 2, height: 2, close: closeBitmap } as unknown as ImageBitmap);
    expect(await reading).toBeNull();
  });
  it('deletes an example, its Blob and events atomically while preserving other projects', async () => {
    await project('other');
    await saveCreativeExampleV1(example(), preview, event());
    await saveCreativeExampleV1(example('example', 'other'), preview);
    expect((await deleteCreativeExampleV1('project', 'example')).code).toBe('deleted');
    expect(await readCreativeExamplePreviewV1('project', 'example')).toBeNull();
    expect(await loadCreativeExamplesV1('project')).toMatchObject({ examples: [], events: [], totals: { projectExamples: 0, projectEvents: 0 } });
    expect(await readCreativeExamplePreviewV1('other', 'example')).not.toBeNull();
  });

  it('project deletion removes companions in the same transaction and cannot be followed by a stale save', async () => {
    await saveCreativeExampleV1(example(), preview, event());
    await deleteProjectWithTileIntegrity('project');
    expect(await loadProjectStrict('project')).toBeNull();
    expect((await rawRows()).filter((row) => (row as { projectId?: string }).projectId === 'project')).toEqual([]);
    expect(await saveCreativeExampleV1(example(), preview)).toEqual({ code: 'refused', reason: 'project-missing' });
  });

  it('streams a large project-owned cleanup while preserving unrelated keys and the global close flag', async () => {
    await saveCreativeExampleV1(example(), preview, event());
    await runCreativeExampleTransactionV1('readwrite', (_projects, _examples, store, _continuity, continuityStore) => {
      store.put({ id: 'lifecycle', kind: 'lifecycle', epoch: crypto.randomUUID(), memoryClosed: true });
      continuityStore.put({
        id: JSON.stringify(['context', 'project', 'owned']),
        projectId: 'project',
      });
      for (let index = 0; index < 512; index += 1) {
        store.put({
          id: JSON.stringify(['example', 'project', `owned-${index}`]),
          projectId: 'corrupt-index-project',
        });
        store.put({
          id: JSON.stringify(['example', 'other', `foreign-${index}`]),
          projectId: 'other',
        });
        continuityStore.put({
          id: JSON.stringify(['context', 'project', `owned-${index}`]),
          projectId: 'corrupt-index-project',
        });
        continuityStore.put({
          id: JSON.stringify(['context', 'other', `foreign-${index}`]),
          projectId: 'other',
        });
      }
    });
    const readKeys = IDBObjectStore.prototype.getAllKeys;
    const wholeStores: string[] = [];
    const getAllKeys = vi.spyOn(IDBObjectStore.prototype, 'getAllKeys').mockImplementation(function (this: IDBObjectStore, ...query) {
      if (this.name.startsWith('creative')) wholeStores.push(this.name);
      return readKeys.apply(this, query);
    });

    try {
      await deleteProjectWithTileIntegrity('project');
      expect(wholeStores).toEqual([]);
    } finally {
      getAllKeys.mockRestore();
    }

    const remaining = await runCreativeExampleTransactionV1(
      'readonly',
      (_projects, examples, _store, continuity) => ({ examples, continuity }),
    );
    expect(remaining.examples.filter((row) => (row as { projectId?: unknown }).projectId === 'other')).toHaveLength(512);
    expect(remaining.continuity.filter((row) => (row as { projectId?: unknown }).projectId === 'other')).toHaveLength(512);
    expect(remaining.examples.some((row) => creativeCompanionProjectIdV1((row as { id: IDBValidKey }).id) === 'project')).toBe(false);
    expect(remaining.continuity.some((row) => creativeContinuityProjectIdV1((row as { id: IDBValidKey }).id) === 'project')).toBe(false);
    expect(remaining.examples).toContainEqual(expect.objectContaining({ id: 'lifecycle', memoryClosed: true }));
  });

  it('Assignment deletion detaches explicitly saved project examples, deletes events and blocks late reuse', async () => {
    await saveCreativeExampleV1(example(), preview, event());
    await deleteCreativeAssignmentDataV1('assignment');
    expect(await loadCreativeExamplesV1('project')).toMatchObject({ examples: [{ example: { ...example(), assignmentId: null }, revision: 2 }], events: [] });
    expect(await saveCreativeExampleV1(example('late'), preview)).toEqual({ code: 'refused', reason: 'assignment-deleted' });
    expect(await appendCreativeMemoryEventV1('project', 'assignment', event())).toEqual({ code: 'refused', reason: 'assignment-deleted' });
    await appendCreativeMemoryEventV1('project', 'new-assignment', event('new'));
    await clearCreativeAssignmentDataV1();
    expect(await loadCreativeExamplesV1('project')).toMatchObject({ events: [] });
  });

  it('Erase clears all owned content and fences a decode already in flight, preserving projects and keys', async () => {
    await saveCreativeExampleV1(example(), preview, event());
    await setProviderKey('openai', 'opaque-private-token-kept-for-test');
    let finishDecode: ((value: ImageBitmap) => void) | undefined;
    let entered: (() => void) | undefined;
    const decoding = new Promise<void>((resolve) => { entered = resolve; });
    vi.mocked(createImageBitmap).mockImplementationOnce(() => { entered!(); return new Promise((resolve) => { finishDecode = resolve; }); });
    const pending = saveCreativeExampleV1(example('late'), preview);
    await decoding;
    expect(await clearCreativeExampleDataV1()).toBe(true);
    finishDecode!({ width: 2, height: 2, close: closeBitmap } as unknown as ImageBitmap);
    expect(await pending).toEqual({ code: 'refused', reason: 'stale' });
    expect(await loadCreativeExamplesV1('project')).toMatchObject({ examples: [], events: [], totals: { totalImageBytes: 0 } });
    expect(await loadProjectStrict('project')).not.toBeNull();
    expect(await getProviderKey('openai')).toBe('opaque-private-token-kept-for-test');
    expect(await rawRows()).toEqual([{ id: 'lifecycle', kind: 'lifecycle', epoch: expect.any(String) }]);
  });

  it('an erase fence write failure rolls back the clear and reports incomplete cleanup', async () => {
    await saveCreativeExampleV1(example(), preview, event());
    const original = IDBObjectStore.prototype.put;
    const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, value, key) {
      if ((value as { kind?: unknown }).kind === 'lifecycle') throw new Error('injected synchronous write failure');
      return original.call(this, value, key);
    });
    expect(await clearCreativeExampleDataV1()).toBe(false);
    put.mockRestore();
    expect(await loadCreativeExamplesV1('project')).toMatchObject({ examples: [{ example: example() }], events: [event()] });
  });

  it('refuses corrupt persisted records without deleting unrelated bytes or manufacturing influence', async () => {
    await saveCreativeExampleV1(example(), preview, event());
    await runCreativeExampleTransactionV1('readwrite', (_projects, values, store) => {
      const row = values.find((value) => (value as { kind: string }).kind === 'event') as Record<string, unknown>;
      store.put({ ...row, event: { ...event(), grant: 'unexpected' } });
    });
    expect(await loadCreativeExamplesV1('project')).toEqual({ code: 'refused', reason: 'corrupt-store' });
    expect(await saveCreativeExampleV1(example('later'), preview)).toEqual({ code: 'refused', reason: 'corrupt-store' });
    expect(await clearCreativeExampleDataV1()).toBe(true);
  });

  it('keeps a project usable beside another project\'s unreadable row, which stays stored and counted', async () => {
    await saveCreativeExampleV1(example(), preview, event());
    const before = await loadCreativeExamplesV1('project');
    const foreign = { id: JSON.stringify(['example', 'other', 'newer']), kind: 'example', projectId: 'other', assignmentId: null,
      revision: 1, shape: 2, blob: preview };
    await runCreativeExampleTransactionV1('readwrite', (_projects, _values, store) => { store.put(foreign); });
    const beside = await loadCreativeExamplesV1('project');
    if (before.code !== 'ready' || beside.code !== 'ready') throw new Error('Expected both reads to succeed');
    expect(beside.examples).toEqual(before.examples);
    expect(beside.totals.totalImageBytes).toBe(before.totals.totalImageBytes + preview.size);
    expect(beside.totals.totalMetadataBytes).toBeGreaterThan(before.totals.totalMetadataBytes);
    expect(await saveCreativeExampleV1(example('later'), preview)).toMatchObject({ code: 'saved' });
    expect(await loadCreativeExamplesV1('other')).toEqual({ code: 'refused', reason: 'corrupt-store' });
    expect(await runCreativeExampleTransactionV1('readonly', (_projects, values) =>
      values.some(value => (value as { id: string }).id === foreign.id))).toBe(true);
  });

  it('upgrades v3 additively and rollback can disable readers without downgrading or deleting old data', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open('gimpshop-library', 3);
      open.onupgradeneeded = () => {
        for (const name of ['projects', 'recentAssets', 'providerKeys']) open.result.createObjectStore(name, { keyPath: 'id' });
      };
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction('providerKeys', 'readwrite');
        tx.objectStore('providerKeys').put({ id: 'openai', key: 'legacy-private-token-preserved' });
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onabort = () => { db.close(); reject(tx.error); };
      };
      open.onerror = () => reject(open.error);
    });
    await project();
    expect(await getProviderKey('openai')).toBe('legacy-private-token-preserved');
    expect(await rawRows()).toEqual([]);
    // No destructive downgrade is attempted when the feature's readers stop.
    expect(await loadProjectStrict('project')).not.toBeNull();
  });
});

describe('independent CC6 durability regressions', () => {
  it('Undo during the first Save Example decode cannot resurrect its settlement', async () => {
    let finishDecode: ((value: ImageBitmap) => void) | undefined;
    let entered: (() => void) | undefined;
    const decoding = new Promise<void>((resolve) => { entered = resolve; });
    vi.mocked(createImageBitmap).mockImplementationOnce(() => {
      entered!();
      return new Promise((resolve) => { finishDecode = resolve; });
    });
    const pendingSave = saveCreativeExampleV1(example(), preview, event());
    await decoding;
    await revokeCreativeMemorySettlementV1('project', 'assignment', event().settlementId);
    finishDecode!({ width: 2, height: 2, close: closeBitmap } as unknown as ImageBitmap);
    await pendingSave;
    const loaded = await loadCreativeExamplesV1('project');
    expect(loaded.code).toBe('ready');
    if (loaded.code === 'ready') {
      expect(loaded.events.some((row) => row.settlementId === event().settlementId && row.verdict !== 'revoked')).toBe(false);
    }
  });

  it('Undo before a delayed new append blocks later support for the same settlement', async () => {
    await saveCreativeExampleV1(example(), preview);
    await revokeCreativeMemorySettlementV1('project', 'assignment', event().settlementId);
    await appendCreativeMemoryEventV1('project', 'assignment', event());
    const loaded = await loadCreativeExamplesV1('project');
    expect(loaded.code).toBe('ready');
    if (loaded.code === 'ready') {
      expect(loaded.events.some((row) => row.settlementId === event().settlementId && row.verdict !== 'revoked')).toBe(false);
    }
  });
});

describe('independent CC6 corrupt ownership cleanup', () => {
  it('project deletion removes an owned example even when its indexed projectId is corrupt', async () => {
    await saveCreativeExampleV1(example(), preview);
    await runCreativeExampleTransactionV1('readwrite', (_projects, values, store) => {
      const row = values.find((value) => (value as { kind?: string }).kind === 'example') as Record<string, unknown>;
      store.put({ ...row, projectId: 'corrupt-index-project' });
    });
    await deleteProjectWithTileIntegrity('project');
    expect(await loadProjectStrict('project')).toBeNull();
    const leftovers = await rawRows();
    expect(leftovers.some((value) => (value as { id?: string }).id === JSON.stringify(['example', 'project', 'example']))).toBe(false);
  });
});

describe('creative cleanup ownership and negative identities', () => {
  it('does not delete a foreign canonical key whose corrupt index points at the deleted project', async () => {
    await project('other');
    await saveCreativeExampleV1(example('foreign', 'other'), preview);
    await runCreativeExampleTransactionV1('readwrite', (_projects, values, store) => {
      const row = values.find((value) => (value as { kind?: string }).kind === 'example') as Record<string, unknown>;
      store.put({ ...row, projectId: 'project' });
    });
    await deleteProjectWithTileIntegrity('project');
    expect((await rawRows()).some((row) => (row as { id?: string }).id === JSON.stringify(['example', 'other', 'foreign']))).toBe(true);
  });

  it('keeps revocation idempotent and scoped to its project and Assignment without a fake event', async () => {
    expect(await revokeCreativeMemorySettlementV1('project', 'assignment', event().settlementId)).toMatchObject({ code: 'revoked' });
    expect(await revokeCreativeMemorySettlementV1('project', 'assignment', event().settlementId)).toMatchObject({ code: 'unchanged' });
    expect(await loadCreativeExamplesV1('project')).toMatchObject({ examples: [], events: [] });
    expect(await saveCreativeExampleV1(example(), preview, event())).toEqual({ code: 'refused', reason: 'conflict' });
    expect(await saveCreativeExampleV1({ ...example(), assignmentId: 'different' }, preview, event())).toMatchObject({ code: 'saved' });
  });

  it('rolls back Assignment cleanup if the negative identity cannot be persisted', async () => {
    await saveCreativeExampleV1(example(), preview, event());
    const original = IDBObjectStore.prototype.put;
    const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, value, key) {
      if ((value as { kind?: unknown }).kind === 'assignment-deleted') throw new Error('injected cleanup fence failure');
      return original.call(this, value, key);
    });
    await expect(deleteCreativeAssignmentDataV1('assignment')).rejects.toThrow('injected cleanup fence failure');
    put.mockRestore();
    expect(await loadCreativeExamplesV1('project')).toMatchObject({ examples: [{ example: example() }], events: [event()] });
  });

  it('cleans project-orphaned Assignment bytes while keeping explicitly project-owned examples', async () => {
    await saveCreativeExampleV1(example(), preview, event());
    await runCreativeExampleTransactionV1('readwrite', (_projects, values, store) => {
      const row = values.find((value) => (value as { kind?: string }).kind === 'example') as Record<string, unknown>;
      store.put({ ...row, id: JSON.stringify(['example', 'orphan', 'orphan']), projectId: 'orphan', example: example('orphan', 'orphan') });
    });
    await deleteCreativeAssignmentDataV1('assignment');
    expect(await loadCreativeExamplesV1('project')).toMatchObject({ examples: [{ example: { ...example(), assignmentId: null } }], events: [] });
    expect((await rawRows()).some((row) => (row as { projectId?: string }).projectId === 'orphan')).toBe(false);
  });
});

describe('bounded Undo fallback under quota pressure', () => {
  it('replaces a full project event history with a durable pause while retaining examples and other projects', async () => {
    await project('other');
    await saveCreativeExampleV1(example(), preview);
    await saveCreativeExampleV1(example('other', 'other'), preview, event('other', 'other'));
    for (let i = 0; i < 100; i++) await appendCreativeMemoryEventV1('project', 'assignment', event(`event${i}`));
    expect(await revokeCreativeMemorySettlementV1('project', 'assignment', 'not-persisted-yet'))
      .toMatchObject({ code: 'revoked', memoryPaused: true });
    expect(await loadCreativeExamplesV1('project')).toMatchObject({ memoryPaused: true, examples: [{ example: example() }], events: [] });
    expect(await appendCreativeMemoryEventV1('project', 'assignment', { ...event(), settlementId: 'not-persisted-yet' }))
      .toEqual({ code: 'refused', reason: 'memory-paused' });
    await deleteCreativeExampleV1('project', 'example');
    expect(await saveCreativeExampleV1(example('new'), preview, event('new', 'new')))
      .toEqual({ code: 'refused', reason: 'memory-paused' });
    expect(await loadCreativeExamplesV1('other')).toMatchObject({ memoryPaused: false, events: [event('other', 'other')] });
  });

  it.each(['first-save', 'append'] as const)('reserves a project pause at the global metadata cap for delayed %s', async (mode) => {
    if (mode === 'append') await saveCreativeExampleV1(example(), preview);
    await project('foreign');
    await saveCreativeExampleV1({ ...example('foreign', 'foreign'), assignmentId: 'foreign-assignment' }, preview, event('foreign', 'foreign'));
    const loaded = await loadCreativeExamplesV1('project');
    if (loaded.code !== 'ready') throw new Error('fixture unavailable');
    // Fill only bounded valid negative Assignment identities, leaving too little
    // for a settlement but retaining the normal writer's reserved pause bytes.
    let available = 1024 * 1024 - loaded.totals.totalMetadataBytes;
    await runCreativeExampleTransactionV1('readwrite', (_projects, _values, store) => {
      let i = 0;
      while (available > 120) {
        const base = `deleted-${i++}`;
        let id = base.padEnd(128, 'x');
        let row = { id: JSON.stringify(['assignment-deleted', id]), kind: 'assignment-deleted', assignmentId: id };
        while (JSON.stringify(row).length > available && id.length > base.length) {
          id = id.slice(0, -1);
          row = { id: JSON.stringify(['assignment-deleted', id]), kind: 'assignment-deleted', assignmentId: id };
        }
        const size = new TextEncoder().encode(JSON.stringify(row)).length;
        if (size > available) break;
        store.put(row); available -= size;
      }
    });
    expect(available).toBeLessThan(180);
    // Unrelated Library creation must neither spend creative budget nor turn
    // valid saved memory corrupt. It must not prevent a later Undo fence.
    for (let i = 0; i < 4; i++) await project(`unrelated-${i}`);
    expect(await loadCreativeExamplesV1('foreign')).toMatchObject({ code: 'ready', memoryPaused: false });
    let finishDecode: ((value: ImageBitmap) => void) | undefined;
    let entered: (() => void) | undefined;
    const decoding = new Promise<void>((resolve) => { entered = resolve; });
    const pending = mode === 'first-save' ? (() => {
      vi.mocked(createImageBitmap).mockImplementationOnce(() => {
        entered!(); return new Promise((resolve) => { finishDecode = resolve; });
      });
      return saveCreativeExampleV1(example(), preview, event());
    })() : null;
    if (pending) {
      await decoding;
      const beforePause = await rawRows();
      const original = IDBObjectStore.prototype.put;
      const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, value, key) {
        if ((value as { memoryClosed?: unknown }).memoryClosed === true) throw new Error('global pause write failed');
        return original.call(this, value, key);
      });
      await expect(revokeCreativeMemorySettlementV1('project', 'assignment', event().settlementId)).rejects.toThrow('global pause write failed');
      put.mockRestore();
      expect(await rawRows()).toEqual(beforePause);
    }
    expect(await revokeCreativeMemorySettlementV1('project', 'assignment', event().settlementId))
      .toMatchObject({ code: 'revoked', memoryPaused: true });
    if (pending) {
      finishDecode!({ width: 2, height: 2, close: closeBitmap } as unknown as ImageBitmap);
      expect(await pending).toEqual({ code: 'refused', reason: 'memory-paused' });
    } else {
      expect(await appendCreativeMemoryEventV1('project', 'assignment', event())).toEqual({ code: 'refused', reason: 'memory-paused' });
    }
    expect(await loadCreativeExamplesV1('project')).toMatchObject({ memoryPaused: true, events: [] });
    expect((await rawRows()).some((value) => (value as { id?: string }).id === JSON.stringify(['event', 'foreign', 'foreign']))).toBe(true);
    expect(await readCreativeExamplePreviewV1('foreign', 'foreign')).not.toBeNull();
    if (mode === 'first-save') {
      expect(await loadCreativeExamplesV1('foreign')).toMatchObject({ memoryPaused: true, events: [] });
      await deleteProjectWithTileIntegrity('unrelated-0');
      // Full-budget Assignment cleanup may truthfully refuse extra tombstone
      // bytes; use existing Assignment with removable event bytes instead.
      await deleteCreativeAssignmentDataV1('foreign-assignment');
      expect(await loadCreativeExamplesV1('foreign')).toMatchObject({ memoryPaused: true, examples: [{ example: { assignmentId: null } }] });
      await deleteCreativeExampleV1('foreign', 'foreign');
      expect(await loadCreativeExamplesV1('project')).toMatchObject({ memoryPaused: true });
      expect(await clearCreativeExampleDataV1()).toBe(true);
      expect(await loadCreativeExamplesV1('project')).toMatchObject({ memoryPaused: false });
    }
  });
});

describe('revocation lifetime', () => {
  it('does not resurrect an Undo after deleting and recreating the example', async () => {
    await saveCreativeExampleV1(example(), preview, event());
    await revokeCreativeMemorySettlementV1('project', 'assignment', event().settlementId);
    await deleteCreativeExampleV1('project', 'example');
    await saveCreativeExampleV1(example(), preview);
    expect(await appendCreativeMemoryEventV1('project', 'assignment', event()))
      .toEqual({ code: 'refused', reason: 'conflict' });
    expect(await loadCreativeExamplesV1('project')).toMatchObject({ events: [] });
  });

  it('rolls back the event verdict when the negative identity write fails', async () => {
    await saveCreativeExampleV1(example(), preview, event());
    const original = IDBObjectStore.prototype.put;
    const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, value, key) {
      if ((value as { kind?: unknown }).kind === 'settlement-revoked') throw new Error('negative identity failed');
      return original.call(this, value, key);
    });
    await expect(revokeCreativeMemorySettlementV1('project', 'assignment', event().settlementId)).rejects.toThrow('negative identity failed');
    put.mockRestore();
    expect(await loadCreativeExamplesV1('project')).toMatchObject({ events: [event()] });
  });
});
