import { IDBDatabase, IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sha256Blob } from '@/lib/automation/core/digest';
import type { CreativeProjectExampleV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { pngFixture } from '@/lib/referenceImages/testFixtures';
import { appendCreativeMemoryEventV1, commitPreparedCreativeExampleSaveV1, loadCreativeExamplesV1, deleteCreativeExampleV1, prepareCreativeExampleSaveV1, revokeCreativeMemorySettlementV1, saveCreativeExampleV1 } from './creativeExampleDb';
import { clearCreativeExampleDataV1, readProjectIncarnationV1, loadProjectStrict, runCreativeExampleTransactionV1, mutateProject, saveProject } from './libraryDb';
import { deleteProjectContextRecordV1, forgetProjectContextV1, loadProjectContextV1, pushProjectDocumentVersionWithCurrentContextV1, readProjectContextV1, resolveProjectContextMaterialV1, withCurrentProjectContextV1, saveProjectDirectionWithExampleV1, saveProjectContextRecordV1, type ProjectContextTicketV1, type SaveProjectContextRecordV1 } from './creativeContinuityDb';

let example: CreativeProjectExampleV1;
const request = (id = 'direction'): SaveProjectContextRecordV1 => ({ projectId: 'project', id, assignmentId: null,
  expectedProjectRevision: 1, expectedRevision: null,
  payload: { version: 'project-context-payload-v1', scope: 'project', kind: 'direction', property: 'temperature',
    name: 'Warm daylight', reference: { exampleId: example.id, previewDigest: example.previewDigest } } });
beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 2, height: 2, close: vi.fn() })));
  const preview = pngFixture();
  example = { version: 'creative-project-example-v1', id: 'example', projectId: 'project', assignmentId: null,
    sourceDigest: 'a'.repeat(64), sourceGeneration: 1, candidateId: 'candidate',
    treatment: { templateId: 'temperature-v1', temperaturePermille: 180 }, previewDigest: await sha256Blob(preview), createdAt: 1 };
  await saveProject({ id: 'project', name: 'Project', createdAt: 1, updatedAt: 1, documents: [],
    brief: { objective: 'Natural light', keep: [], avoid: [], successChecks: [], updatedAt: 1 } });
  await saveCreativeExampleV1(example, preview);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('explicit canonical project context persistence', () => {
  it('reopens an explicit direction with its reference and revision, without inclusion or authority', async () => {
    expect(await saveProjectContextRecordV1(request())).toEqual({ code: 'saved', revision: 1, projectRevision: 2 });
    const reopened = await loadProjectContextV1('project');
    expect(reopened).toMatchObject({ code: 'ready', projectRevision: 2, records: [{ id: 'direction', revision: 1, disposition: 'usable', payload: request().payload }] });
    expect(reopened).not.toHaveProperty('manifest');
    expect(reopened).not.toHaveProperty('grant');
    expect(await saveProjectContextRecordV1({ ...request(), expectedRevision: 1, expectedProjectRevision: 2 })).toEqual({ code: 'unchanged', revision: 1, projectRevision: 2 });
  });

  it('serializes competing saves and bounds directions without replacing an existing record', async () => {
    const results = await Promise.all([saveProjectContextRecordV1(request('a')), saveProjectContextRecordV1(request('b'))]);
    expect(results.filter(result => result.code === 'saved')).toHaveLength(1);
    expect(results.filter(result => result.code === 'refused')).toEqual([{ code: 'refused', reason: 'stale' }]);
    expect(await saveProjectContextRecordV1({ ...request('c'), expectedProjectRevision: 2 })).toMatchObject({ code: 'saved' });
    expect(await saveProjectContextRecordV1({ ...request('d'), expectedProjectRevision: 3 })).toMatchObject({ code: 'saved' });
    expect(await saveProjectContextRecordV1({ ...request('e'), expectedProjectRevision: 4 })).toEqual({ code: 'refused', reason: 'quota' });
    expect(await loadProjectContextV1('project')).toMatchObject({ code: 'ready', projectRevision: 4 });
  });

  it('counts retained old and foreign context metadata against the same global quota', async () => {
    const padding = { id: JSON.stringify(['context', 'foreign', 'padding']), projectId: 'foreign', padding: '' };
    await runCreativeExampleTransactionV1('readwrite', (_projects, _examples, _store, _continuity, store) => { store.put(padding); });
    const before = await loadProjectContextV1('project');
    expect(before.code).toBe('ready');
    if (before.code !== 'ready') throw new Error('Expected checked context inventory');
    padding.padding = 'x'.repeat(1024 * 1024 - 150 - before.totals.totalMetadataBytes);
    await runCreativeExampleTransactionV1('readwrite', (_projects, _examples, _store, _continuity, store) => { store.put(padding); });
    expect(await saveProjectContextRecordV1(request())).toEqual({ code: 'refused', reason: 'quota' });
    expect(await loadProjectContextV1('project')).toMatchObject({ code: 'ready', projectRevision: 1, records: [] });
  });

  it('requires exact compared evidence and exposes Undo as revoked', async () => {
    const compared: SaveProjectContextRecordV1 = { ...request(), assignmentId: 'assignment', payload: {
      version: 'project-context-payload-v1', scope: 'project', kind: 'preference', origin: 'compared', property: 'temperature',
      reference: { exampleId: example.id, previewDigest: example.previewDigest }, eventId: 'event', settlementId: 'settlement', sourceDigest: 'b'.repeat(64),
    } };
    expect(await saveProjectContextRecordV1(compared)).toEqual({ code: 'refused', reason: 'provenance-unavailable' });
    await appendCreativeMemoryEventV1('project', 'assignment', { version: 'creative-memory-event-v1', eventId: 'event', exampleId: example.id,
      settlementId: 'settlement', comparedProperty: 'temperature', verdict: 'support', sourceDigest: 'b'.repeat(64), createdAt: 2 });
    expect(await saveProjectContextRecordV1(compared)).toMatchObject({ code: 'saved' });
    await revokeCreativeMemorySettlementV1('project', 'assignment', 'settlement');
    expect(await loadProjectContextV1('project')).toMatchObject({ code: 'ready', records: [{ disposition: 'revoked' }] });
  });

  it('keeps a written veto unresolved and retains its text when the referenced example is deleted', async () => {
    const written: SaveProjectContextRecordV1 = { ...request(), payload: { version: 'project-context-payload-v1', scope: 'project',
      kind: 'veto', origin: 'written', text: 'Keep the shadows natural', reference: { exampleId: example.id, previewDigest: example.previewDigest } } };
    expect(await saveProjectContextRecordV1(written)).toMatchObject({ code: 'saved' });
    expect(await loadProjectContextV1('project')).toMatchObject({ code: 'ready', records: [{ disposition: 'unresolved' }] });
    await deleteCreativeExampleV1('project', example.id);
    expect(await loadProjectContextV1('project')).toMatchObject({ code: 'ready', records: [{ disposition: 'missing-reference', payload: written.payload }] });
  });

  it('retains a content-free tombstone on Delete and refuses delayed recreation', async () => {
    await saveProjectContextRecordV1(request());
    expect(await deleteProjectContextRecordV1({ projectId: 'project', id: 'direction', expectedProjectRevision: 2, expectedRevision: 1 }))
      // The direction named an example that was already saved, so its bytes are not this record's to destroy.
      .toEqual({ code: 'deleted', projectRevision: 3, revision: 1, preview: 'retained-not-owned' });
    expect(await loadProjectContextV1('project')).toMatchObject({ code: 'ready', records: [] });
    expect(await saveProjectContextRecordV1({ ...request(), expectedProjectRevision: 3 })).toEqual({ code: 'refused', reason: 'record-revoked' });
    const values = await runCreativeExampleTransactionV1('readonly', (_projects, _examples, _store, continuity) => continuity);
    expect(JSON.stringify(values)).not.toContain('Warm daylight');
  });

  it('does not report saved on a quota-style transaction abort', async () => {
    const put = IDBObjectStore.prototype.put;
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) {
      const result = put.apply(this, args);
      if (this.name === 'creativeContinuity') this.transaction.abort();
      return result;
    });
    expect(await saveProjectContextRecordV1(request())).toEqual({ code: 'refused', reason: 'storage-unavailable' });
    expect(await loadProjectContextV1('project')).toMatchObject({ code: 'ready', records: [] });
  });

  it('erases saved context but preserves the explicit standing brief', async () => {
    await saveProjectContextRecordV1(request());
    expect(await clearCreativeExampleDataV1()).toBe(true);
    expect(await loadProjectContextV1('project')).toMatchObject({ code: 'ready', records: [], brief: { objective: 'Natural light' } });
    expect(await saveProjectContextRecordV1(request())).toEqual({ code: 'refused', reason: 'reference-unavailable' });
  });
});


describe('process-local context tickets and the synchronous final fence', () => {
  it('binds exact inspected revisions and refuses a reconstructed ticket', async () => {
    await saveProjectContextRecordV1(request());
    const read = await readProjectContextV1({ projectId: 'project', expectedProjectRevision: 2,
      records: [{ id: 'direction', revision: 1 }], briefRevision: 1 });
    expect(read.status).toBe('current');
    if (read.status !== 'current') throw new Error('Expected current context');
    expect(read.manifest.dependencies.map(row => row.kind)).toEqual(['direction', 'project-brief']);
    const action = vi.fn(() => 'native-result');
    expect(await withCurrentProjectContextV1({} as ProjectContextTicketV1, 'a'.repeat(64), action)).toEqual({ status: 'unavailable', reason: 'invalid' });
    expect(action).not.toHaveBeenCalled();
    expect(await withCurrentProjectContextV1(read.ticket, 'f'.repeat(64), action)).toEqual({ status: 'unavailable', reason: 'invalid' });
    expect(action).not.toHaveBeenCalled();
    expect(await withCurrentProjectContextV1(read.ticket, read.manifest.manifestDigest, action)).toEqual({ status: 'action-ran', value: 'native-result', storage: 'completed' });
    expect(await readProjectContextV1({ projectId: 'project', expectedProjectRevision: 2,
      records: [{ id: 'direction', revision: 2 }], briefRevision: null })).toMatchObject({ status: 'stale' });
  });

  it('blocks an old ticket after Delete without calling its native tail', async () => {
    await saveProjectContextRecordV1(request());
    const read = await readProjectContextV1({ projectId: 'project', expectedProjectRevision: 2, records: [{ id: 'direction', revision: 1 }], briefRevision: null });
    if (read.status !== 'current') throw new Error('Expected current context');
    await deleteProjectContextRecordV1({ projectId: 'project', id: 'direction', expectedProjectRevision: 2, expectedRevision: 1 });
    const action = vi.fn(() => 'native-result');
    expect(await withCurrentProjectContextV1(read.ticket, read.manifest.manifestDigest, action)).toMatchObject({ status: 'stale' });
    expect(action).not.toHaveBeenCalled();
  });

  it('binds both Erase epochs even when an explicit saved brief remains byte-identical', async () => {
    const read = await readProjectContextV1({ projectId: 'project', expectedProjectRevision: 1, records: [], briefRevision: 1 });
    if (read.status !== 'current') throw new Error('Expected current context');
    await clearCreativeExampleDataV1();
    const action = vi.fn(() => 'native-result');
    expect(await withCurrentProjectContextV1(read.ticket, read.manifest.manifestDigest, action)).toMatchObject({ status: 'stale' });
    expect(action).not.toHaveBeenCalled();
    const fresh = await readProjectContextV1({ projectId: 'project', expectedProjectRevision: 1, records: [], briefRevision: 1 });
    if (fresh.status !== 'current') throw new Error('Expected fresh explicit inclusion');
    expect(fresh.manifest.lifecycleDigest).not.toBe(read.manifest.lifecycleDigest);
  });

  it('orders the synchronous action before a competing included-brief edit', async () => {
    const read = await readProjectContextV1({ projectId: 'project', expectedProjectRevision: 1, records: [], briefRevision: 1 });
    if (read.status !== 'current') throw new Error('Expected current context');
    const order: string[] = [];
    let write: Promise<unknown> | undefined;
    expect(await withCurrentProjectContextV1(read.ticket, read.manifest.manifestDigest, () => {
      write = mutateProject('project', project => {
        order.push('brief-write');
        return { ...project, brief: { objective: 'Cool light', keep: [], avoid: [], successChecks: [], updatedAt: 2 } };
      }, 'not-the-person');
      order.push('native-tail');
      return 'native-result';
    })).toMatchObject({ status: 'action-ran' });
    await write;
    expect(order).toEqual(['native-tail', 'brief-write']);
    expect(await withCurrentProjectContextV1(read.ticket, read.manifest.manifestDigest, () => 'unexpected')).toMatchObject({ status: 'stale' });
  });

  it('preserves an already returned native receipt if the read transaction subsequently aborts', async () => {
    const read = await readProjectContextV1({ projectId: 'project', expectedProjectRevision: 1, records: [], briefRevision: 1 });
    if (read.status !== 'current') throw new Error('Expected current context');
    const transaction = IDBDatabase.prototype.transaction;
    let active: IDBTransaction | undefined;
    vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (this: IDBDatabase, ...args: Parameters<IDBDatabase['transaction']>) {
      const tx = transaction.apply(this, args);
      if (tx.objectStoreNames.contains('creativeContinuity')) active = tx;
      return tx;
    });
    expect(await withCurrentProjectContextV1(read.ticket, read.manifest.manifestDigest, () => {
      active?.abort(); return { native: 'proven' };
    })).toEqual({ status: 'action-ran', value: { native: 'proven' }, storage: 'failed-after-action' });
  });

  it.each(['promise', 'thenable'] as const)('reports an invoked ordinary %s tail without claiming no side effect', async kind => {
    const read = await readProjectContextV1({ projectId: 'project', expectedProjectRevision: 1, records: [], briefRevision: 1 });
    if (read.status !== 'current') throw new Error('Expected current context');
    const started = vi.fn();
    const action = (): unknown => { started(); return kind === 'promise' ? Promise.resolve('late') : { then: () => undefined }; };
    // An unknown runtime return cannot prove the synchronous host contract statically.
    expect(await withCurrentProjectContextV1(read.ticket, read.manifest.manifestDigest, action)).toEqual({ status: 'action-result-unavailable', reason: 'async-action' });
    expect(started).toHaveBeenCalledOnce();
  });

  it('refuses async callbacks and reports a thrown tail without promising no dispatch', async () => {
    const read = await readProjectContextV1({ projectId: 'project', expectedProjectRevision: 1, records: [], briefRevision: 1 });
    if (read.status !== 'current') throw new Error('Expected current context');
    const action = vi.fn();
    // @ts-expect-error -- The host tail must not return a Promise, even if incorrectly supplied at runtime.
    expect(await withCurrentProjectContextV1(read.ticket, read.manifest.manifestDigest, async () => { action(); return 'late'; })).toEqual({ status: 'unavailable', reason: 'invalid' });
    expect(action).not.toHaveBeenCalled();
    expect(await withCurrentProjectContextV1(read.ticket, read.manifest.manifestDigest, () => { throw new Error('Native result lost'); })).toEqual({ status: 'action-result-unavailable', reason: 'threw' });
  });
});


describe('checked selected project context material', () => {
  it('resolves checked temperature and the exact included brief without carrying preview bytes', async () => {
    await saveProjectContextRecordV1(request());
    const read = await readProjectContextV1({ projectId: 'project', expectedProjectRevision: 2, records: [{ id: 'direction', revision: 1 }], briefRevision: 1 });
    if (read.status !== 'current') throw new Error('Expected current context');
    const resolved = await resolveProjectContextMaterialV1(read.ticket, read.manifest.manifestDigest);
    expect(resolved).toMatchObject({ status: 'current', material: { version: 'project-context-material-v1', manifestDigest: read.manifest.manifestDigest,
      standingBrief: { dependency: { kind: 'project-brief', id: 'project', revision: 1 }, brief: { objective: 'Natural light' } },
      entries: [{ dependency: { id: 'direction', revision: 1 }, payload: request().payload, temperaturePermille: 180 }] } });
    expect(JSON.stringify(resolved)).not.toContain('blob');
    expect(JSON.stringify(resolved)).not.toContain('data:image');
  });

  it('does not include ambient records or a standing brief that was not selected', async () => {
    await saveProjectContextRecordV1(request());
    const read = await readProjectContextV1({ projectId: 'project', expectedProjectRevision: 2, records: [], briefRevision: null });
    if (read.status !== 'current') throw new Error('Expected current context');
    expect(await resolveProjectContextMaterialV1(read.ticket, read.manifest.manifestDigest))
      .toMatchObject({ status: 'current', material: { standingBrief: null, entries: [] } });
  });

  it.each(['veto', 'unresolved-choice'] as const)('preserves written %s as unresolved material even when it references a temperature example', async kind => {
    const payload: SaveProjectContextRecordV1['payload'] = kind === 'veto'
      ? { version: 'project-context-payload-v1', scope: 'project', kind, origin: 'written', text: 'Use 400 warmth', reference: { exampleId: example.id, previewDigest: example.previewDigest } }
      : { version: 'project-context-payload-v1', scope: 'project', kind, text: 'Use 400 warmth', status: 'unresolved', reference: { exampleId: example.id, previewDigest: example.previewDigest } };
    await saveProjectContextRecordV1({ ...request(), payload });
    const read = await readProjectContextV1({ projectId: 'project', expectedProjectRevision: 2, records: [{ id: 'direction', revision: 1 }], briefRevision: null });
    if (read.status !== 'current') throw new Error('Expected current context');
    expect(await resolveProjectContextMaterialV1(read.ticket, read.manifest.manifestDigest))
      .toMatchObject({ status: 'current', material: { entries: [{ payload, temperaturePermille: null }] } });
  });

  it('retains unsupported checked treatment as explicit unresolved material', async () => {
    const unsupported: CreativeProjectExampleV1 = { ...example, id: 'exposure-example', treatment: { templateId: 'exposure-v1', exposureMilliEv: 100 } };
    await saveCreativeExampleV1(unsupported, pngFixture());
    await saveProjectContextRecordV1({ ...request(), payload: { ...request().payload, reference: { exampleId: unsupported.id, previewDigest: unsupported.previewDigest } } });
    const read = await readProjectContextV1({ projectId: 'project', expectedProjectRevision: 2, records: [{ id: 'direction', revision: 1 }], briefRevision: null });
    if (read.status !== 'current') throw new Error('Expected current context');
    expect(await resolveProjectContextMaterialV1(read.ticket, read.manifest.manifestDigest))
      .toMatchObject({ status: 'current', material: { entries: [{ dependency: { id: 'direction' }, temperaturePermille: null }] } });
  });

  it('refuses copied tickets, wrong digests and an erased ticket at the final read', async () => {
    const read = await readProjectContextV1({ projectId: 'project', expectedProjectRevision: 1, records: [], briefRevision: 1 });
    if (read.status !== 'current') throw new Error('Expected current context');
    expect(await resolveProjectContextMaterialV1({} as ProjectContextTicketV1, read.manifest.manifestDigest)).toEqual({ status: 'unavailable', reason: 'invalid' });
    expect(await resolveProjectContextMaterialV1(read.ticket, '0'.repeat(64))).toEqual({ status: 'unavailable', reason: 'invalid' });
    await clearCreativeExampleDataV1();
    expect(await resolveProjectContextMaterialV1(read.ticket, read.manifest.manifestDigest)).toEqual({ status: 'stale', reason: 'stale' });
  });

  it('reports revocation uncertainty if the final material read transaction aborts', async () => {
    const read = await readProjectContextV1({ projectId: 'project', expectedProjectRevision: 1, records: [], briefRevision: 1 });
    if (read.status !== 'current') throw new Error('Expected current context');
    const getAll = IDBObjectStore.prototype.getAll;
    vi.spyOn(IDBObjectStore.prototype, 'getAll').mockImplementation(function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['getAll']>) {
      const request = getAll.apply(this, args);
      if (this.name === 'creativeContinuity') request.addEventListener('success', () => queueMicrotask(() => this.transaction.abort()));
      return request;
    });
    expect(await resolveProjectContextMaterialV1(read.ticket, read.manifest.manifestDigest))
      .toEqual({ status: 'revocation-uncertain', reason: 'storage-unavailable' });
  });

  it('does not expose mutable private ticket payloads through returned material', async () => {
    await saveProjectContextRecordV1(request());
    const read = await readProjectContextV1({ projectId: 'project', expectedProjectRevision: 2, records: [{ id: 'direction', revision: 1 }], briefRevision: 1 });
    if (read.status !== 'current') throw new Error('Expected current context');
    const first = await resolveProjectContextMaterialV1(read.ticket, read.manifest.manifestDigest);
    if (first.status !== 'current') throw new Error('Expected material');
    try { Reflect.set(first.material.entries[0].payload, 'name', 'Changed by caller'); } catch { /* Frozen parser output is also isolated. */ }
    expect(await resolveProjectContextMaterialV1(read.ticket, read.manifest.manifestDigest))
      .toMatchObject({ status: 'current', material: { entries: [{ payload: { name: 'Warm daylight' } }] } });
  });
});


describe('Library archive-head context transaction join', () => {
  it('archives the exact old head before a queued context erase and refuses reuse afterward', async () => {
    await saveProject({ id: 'project', name: 'Project', createdAt: 1, updatedAt: 1, documents: [{ id: 'doc', title: 'Photo',
      width: 2, height: 2, layerCount: 1, thumbnail: '', source: { kind: 'snapshot', tileDocumentId: 'old-head' }, addedAt: 1 }] });
    const incarnation = await readProjectIncarnationV1('project');
    if (!incarnation) throw new Error('Expected project identity');
    const read = await readProjectContextV1({ projectId: 'project', expectedProjectRevision: 1, records: [], briefRevision: null });
    if (read.status !== 'current') throw new Error('Expected context ticket');
    let erase: Promise<boolean> | undefined;
    const options = { expectedHeadTileDocumentId: 'old-head', expectedHeadRevisionAtAdd: null, expectedVersionCount: 0,
      expectedProjectUpdatedAt: 1, expectedProjectIncarnation: incarnation, contextTicket: read.ticket, expectedContextManifestDigest: read.manifest.manifestDigest,
      assertMaySave: () => { erase = clearCreativeExampleDataV1(); return true; } };
    const result = await pushProjectDocumentVersionWithCurrentContextV1('project', 'doc', { tileDocumentId: 'new-head', estimatedBytes: 16 }, 'version', 2, options);
    expect(result).toMatchObject({ status: 'changed', project: { documents: [{ source: { tileDocumentId: 'new-head' }, versions: [{ tileDocumentId: 'old-head' }] }] } });
    await erase;
    expect(await pushProjectDocumentVersionWithCurrentContextV1('project', 'doc', { tileDocumentId: 'late-head', estimatedBytes: 16 }, 'late-version', 3,
      { ...options, expectedHeadTileDocumentId: 'new-head', expectedVersionCount: 1, expectedProjectUpdatedAt: 2, assertMaySave: () => true }))
      .toEqual({ status: 'refused', reason: 'context-moved' });
    expect((await loadProjectStrict('project'))?.documents[0].source).toMatchObject({ tileDocumentId: 'new-head' });
  });

  it.each(['id', 'head', 'revision', 'versions'] as const)('compares the example %s inside the archive transaction even when project time is unchanged', async field => {
    await saveProject({ id: 'project', name: 'Project', createdAt: 1, updatedAt: 1, documents: ['target', 'example'].map(id => ({ id, title: id,
      width: 2, height: 2, layerCount: 1, thumbnail: '', source: { kind: 'snapshot' as const, tileDocumentId: `${id}-head` }, addedAt: 1 })) });
    const incarnation = await readProjectIncarnationV1('project');
    const read = await readProjectContextV1({ projectId: 'project', expectedProjectRevision: 1, records: [], briefRevision: null });
    if (!incarnation || read.status !== 'current') throw new Error('Expected current project');
    const expectedExampleHead = { documentRefId: field === 'id' ? 'missing' : 'example', headTileDocumentId: field === 'head' ? 'old-example' : 'example-head',
      revisionAtAdd: field === 'revision' ? 1 : null, versionCount: field === 'versions' ? 1 : 0 };
    const options = { expectedHeadTileDocumentId: 'target-head', expectedHeadRevisionAtAdd: null, expectedVersionCount: 0,
      expectedExampleHead, expectedProjectUpdatedAt: 1, expectedProjectIncarnation: incarnation, contextTicket: read.ticket,
      expectedContextManifestDigest: read.manifest.manifestDigest, assertMaySave: () => true };
    expect(await pushProjectDocumentVersionWithCurrentContextV1('project', 'target', { tileDocumentId: 'new-head', estimatedBytes: 16 }, 'version', 2, options))
      .toEqual({ status: 'refused', reason: 'source-moved' });
    expect((await loadProjectStrict('project'))?.documents[0].versions).toBeUndefined();
    expect(await pushProjectDocumentVersionWithCurrentContextV1('project', 'target', { tileDocumentId: 'new-head', estimatedBytes: 16 }, 'version', 2,
      { ...options, expectedExampleHead: { documentRefId: 'example', headTileDocumentId: 'example-head', revisionAtAdd: null, versionCount: 0 } }))
      .toMatchObject({ status: 'changed' });
  });

  it('refuses a changed source revision or project incarnation before archiving any version', async () => {
    await saveProject({ id: 'project', name: 'Project', createdAt: 1, updatedAt: 1, documents: [{ id: 'doc', title: 'Photo',
      width: 2, height: 2, layerCount: 1, thumbnail: '', source: { kind: 'snapshot', tileDocumentId: 'old-head' }, addedAt: 1, revisionAtAdd: 2 }] });
    const incarnation = await readProjectIncarnationV1('project');
    if (!incarnation) throw new Error('Expected project identity');
    const read = await readProjectContextV1({ projectId: 'project', expectedProjectRevision: 1, records: [], briefRevision: null });
    if (read.status !== 'current') throw new Error('Expected context ticket');
    const options = { expectedHeadTileDocumentId: 'old-head', expectedHeadRevisionAtAdd: 1, expectedVersionCount: 0,
      expectedProjectUpdatedAt: 1, expectedProjectIncarnation: incarnation, contextTicket: read.ticket, expectedContextManifestDigest: read.manifest.manifestDigest, assertMaySave: () => true };
    expect(await pushProjectDocumentVersionWithCurrentContextV1('project', 'doc', { tileDocumentId: 'new-head', estimatedBytes: 16 }, 'version', 2, options))
      .toEqual({ status: 'refused', reason: 'head-moved' });
    expect(await pushProjectDocumentVersionWithCurrentContextV1('project', 'doc', { tileDocumentId: 'new-head', estimatedBytes: 16 }, 'version', 2,
      { ...options, expectedHeadRevisionAtAdd: 2, expectedProjectIncarnation: crypto.randomUUID() })).toEqual({ status: 'refused', reason: 'context-moved' });
    expect((await loadProjectStrict('project'))?.documents[0].versions).toBeUndefined();
  });
});


describe('atomic Save Direction with a new example', () => {
  function newDirection(): { savedExample: CreativeProjectExampleV1; input: SaveProjectContextRecordV1 } {
    const savedExample = { ...example, id: 'new-example', candidateId: 'new-candidate' };
    return { savedExample, input: { ...request('new-direction'), payload: {
      version: 'project-context-payload-v1', scope: 'project', kind: 'direction', name: 'Quiet warmth', property: 'temperature',
      reference: { exampleId: savedExample.id, previewDigest: savedExample.previewDigest },
    } } };
  }

  it('commits the checked preview and named record in one transaction', async () => {
    const { input, savedExample } = newDirection();
    expect(await saveProjectDirectionWithExampleV1(input, savedExample, pngFixture())).toEqual({ code: 'saved', revision: 1, projectRevision: 2 });
    expect(await loadProjectContextV1('project')).toMatchObject({ code: 'ready', records: [{ id: 'new-direction', disposition: 'usable', payload: input.payload }] });
    const examples = await loadCreativeExamplesV1('project');
    if (examples.code !== 'ready') throw new Error('Expected examples');
    expect(examples.examples.map(row => row.example.id)).toContain('new-example');
    expect(await saveProjectDirectionWithExampleV1({ ...input, expectedProjectRevision: 2, expectedRevision: 1 }, savedExample, pngFixture()))
      .toEqual({ code: 'unchanged', revision: 1, projectRevision: 2 });
  });

  it('leaves no orphan preview when the context write aborts', async () => {
    const { input, savedExample } = newDirection();
    const put = IDBObjectStore.prototype.put;
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) {
      const result = put.apply(this, args);
      if (this.name === 'creativeContinuity') this.transaction.abort();
      return result;
    });
    expect(await saveProjectDirectionWithExampleV1(input, savedExample, pngFixture())).toEqual({ code: 'refused', reason: 'storage-unavailable' });
    const examples = await loadCreativeExamplesV1('project');
    if (examples.code !== 'ready') throw new Error('Expected examples');
    expect(examples.examples.map(row => row.example.id)).toEqual(['example']);
    expect(await loadProjectContextV1('project')).toMatchObject({ code: 'ready', records: [] });
  });

  it('refuses stale context before writing its prepared preview', async () => {
    const { input, savedExample } = newDirection();
    expect(await saveProjectDirectionWithExampleV1({ ...input, expectedProjectRevision: 8 }, savedExample, pngFixture()))
      .toEqual({ code: 'refused', reason: 'stale' });
    const examples = await loadCreativeExamplesV1('project');
    if (examples.code !== 'ready') throw new Error('Expected examples');
    expect(examples.examples).toHaveLength(1);
  });
});


describe('CP12 explicit preview ownership and honest direction deletion', () => {
  const ownedDirection = (id = 'owned-direction', exampleId = 'owned-example'): SaveProjectContextRecordV1 => ({
    projectId: 'project', id, assignmentId: null, expectedProjectRevision: 1, expectedRevision: null,
    payload: { version: 'project-context-payload-v1', scope: 'project', kind: 'direction', property: 'temperature',
      name: 'Quiet warmth', reference: { exampleId, previewDigest: example.previewDigest } },
  });
  const ownedExample = (id = 'owned-example'): CreativeProjectExampleV1 => ({ ...example, id, candidateId: `candidate-${id}` });
  const exampleIds = async (projectId = 'project') => {
    const loaded = await loadCreativeExamplesV1(projectId);
    if (loaded.code !== 'ready') throw new Error(`Expected examples for ${projectId}`);
    return loaded.examples.map(row => row.example.id).sort();
  };

  it('deletes a direction and the preview it exclusively created in one transaction', async () => {
    expect(await saveProjectDirectionWithExampleV1(ownedDirection(), ownedExample(), pngFixture())).toMatchObject({ code: 'saved' });
    expect(await exampleIds()).toEqual(['example', 'owned-example']);
    expect(await deleteProjectContextRecordV1({ projectId: 'project', id: 'owned-direction', expectedProjectRevision: 2, expectedRevision: 1 }))
      .toEqual({ code: 'deleted', projectRevision: 3, revision: 1, preview: 'deleted' });
    expect(await exampleIds()).toEqual(['example']);
    expect(await loadProjectContextV1('project')).toMatchObject({ code: 'ready', records: [] });
  });

  it('does not delete a preview the direction only named', async () => {
    expect(await saveProjectContextRecordV1(request())).toMatchObject({ code: 'saved' });
    expect(await deleteProjectContextRecordV1({ projectId: 'project', id: 'direction', expectedProjectRevision: 2, expectedRevision: 1 }))
      .toMatchObject({ code: 'deleted', preview: 'retained-not-owned' });
    expect(await exampleIds()).toEqual(['example']);
  });

  it('preserves an owned preview a second saved record independently references', async () => {
    await saveProjectDirectionWithExampleV1(ownedDirection(), ownedExample(), pngFixture());
    expect(await saveProjectContextRecordV1({ projectId: 'project', id: 'written', assignmentId: null,
      expectedProjectRevision: 2, expectedRevision: null,
      payload: { version: 'project-context-payload-v1', scope: 'project', kind: 'veto', origin: 'written',
        text: 'Keep the shadows natural', reference: { exampleId: 'owned-example', previewDigest: example.previewDigest } } })).toMatchObject({ code: 'saved' });
    expect(await deleteProjectContextRecordV1({ projectId: 'project', id: 'owned-direction', expectedProjectRevision: 3, expectedRevision: 1 }))
      .toMatchObject({ code: 'deleted', preview: 'retained-shared' });
    expect(await exampleIds()).toEqual(['example', 'owned-example']);
    expect(await loadProjectContextV1('project')).toMatchObject({ code: 'ready', records: [{ id: 'written' }] });
  });

  it('preserves an owned preview a witnessed comparison depends on', async () => {
    await saveProjectDirectionWithExampleV1(ownedDirection(), ownedExample(), pngFixture());
    expect(await appendCreativeMemoryEventV1('project', 'assignment', { version: 'creative-memory-event-v1', eventId: 'event',
      exampleId: 'owned-example', settlementId: 'settlement', comparedProperty: 'temperature', verdict: 'support',
      sourceDigest: 'b'.repeat(64), createdAt: 2 })).toMatchObject({ code: 'saved' });
    expect(await deleteProjectContextRecordV1({ projectId: 'project', id: 'owned-direction', expectedProjectRevision: 2, expectedRevision: 1 }))
      .toMatchObject({ code: 'deleted', preview: 'retained-shared' });
    expect(await exampleIds()).toEqual(['example', 'owned-example']);
  });

  it('lets an explicit standalone Save Example revoke the exclusive claim', async () => {
    await saveProjectDirectionWithExampleV1(ownedDirection(), ownedExample(), pngFixture());
    expect(await saveCreativeExampleV1(ownedExample(), pngFixture())).toMatchObject({ code: 'unchanged' });
    expect(await deleteProjectContextRecordV1({ projectId: 'project', id: 'owned-direction', expectedProjectRevision: 2, expectedRevision: 1 }))
      .toMatchObject({ code: 'deleted', preview: 'retained-shared' });
    expect(await exampleIds()).toEqual(['example', 'owned-example']);
  });

  it('does not claim ownership of an example that was already saved independently', async () => {
    await saveCreativeExampleV1(ownedExample(), pngFixture());
    await saveProjectDirectionWithExampleV1(ownedDirection(), ownedExample(), pngFixture());
    expect(await deleteProjectContextRecordV1({ projectId: 'project', id: 'owned-direction', expectedProjectRevision: 2, expectedRevision: 1 }))
      .toMatchObject({ code: 'deleted', preview: 'retained-not-owned' });
    expect(await exampleIds()).toEqual(['example', 'owned-example']);
  });

  it('charges the ownership claim against the same combined project and global budget', async () => {
    await saveProject({ id: 'other', name: 'Other', createdAt: 1, updatedAt: 1, documents: [] });
    const before = await loadProjectContextV1('other');
    if (before.code !== 'ready') throw new Error('Expected the other project inventory');
    await saveProjectDirectionWithExampleV1(ownedDirection(), ownedExample(), pngFixture());
    const after = await loadProjectContextV1('other');
    if (after.code !== 'ready') throw new Error('Expected the other project inventory');
    // Another project's ownership claim is still global metadata, and it is not this project's metadata.
    expect(after.totals.totalMetadataBytes).toBeGreaterThan(before.totals.totalMetadataBytes);
    expect(after.totals.projectMetadataBytes).toBe(before.totals.projectMetadataBytes);
    const owner = await loadProjectContextV1('project');
    if (owner.code !== 'ready') throw new Error('Expected the owning project inventory');
    expect(owner.totals.projectMetadataBytes).toBeGreaterThan(before.totals.projectMetadataBytes);
  });

  it('refuses a saved record that tries to occupy a reserved storage identity', async () => {
    for (const id of ['state', 'lifecycle', 'owned-preview:example']) {
      expect(await saveProjectContextRecordV1({ ...request(), id })).toEqual({ code: 'refused', reason: 'invalid' });
    }
  });
});


describe('CP12 project Forget', () => {
  const secondProject = 'other-project';
  const directionFor = (projectId: string, id: string, exampleId: string, previewDigest: string): SaveProjectContextRecordV1 => ({
    projectId, id, assignmentId: null, expectedProjectRevision: 1, expectedRevision: null,
    payload: { version: 'project-context-payload-v1', scope: 'project', kind: 'direction', property: 'temperature',
      name: 'Quiet warmth', reference: { exampleId, previewDigest } },
  });
  const continuity = () => runCreativeExampleTransactionV1('readonly', (_projects, _examples, _store, rows) => rows);
  const companions = () => runCreativeExampleTransactionV1('readonly', (_projects, rows) => rows);

  async function seedSecondProject() {
    await saveProject({ id: secondProject, name: 'Other project', createdAt: 1, updatedAt: 1, documents: [],
      brief: { objective: 'Cool light', keep: [], avoid: [], successChecks: [], updatedAt: 1 } });
    const other: CreativeProjectExampleV1 = { ...example, id: 'other-example', projectId: secondProject, candidateId: 'other-candidate' };
    expect(await saveProjectDirectionWithExampleV1(directionFor(secondProject, 'other-direction', other.id, other.previewDigest), other, pngFixture()))
      .toMatchObject({ code: 'saved' });
  }

  it('removes only this project’s companion context and keeps a content-free fence', async () => {
    await saveProject({ id: 'project', name: 'Project', createdAt: 1, updatedAt: 1, documents: [{ id: 'doc', title: 'Photo',
      width: 2, height: 2, layerCount: 1, thumbnail: '', source: { kind: 'snapshot', tileDocumentId: 'head' }, addedAt: 1 }],
      brief: { objective: 'Natural light', keep: [], avoid: [], successChecks: [], updatedAt: 1 } });
    await seedSecondProject();
    await saveProjectContextRecordV1(request());
    expect(await forgetProjectContextV1({ projectId: 'project', expectedProjectRevision: 2 }))
      .toEqual({ code: 'forgotten', projectRevision: 3, fence: { epoch: expect.any(String), revision: 3 },
        removed: { records: 1, unreadableRecords: 0, previews: 1, events: 0, looks: 0, deletedLooks: 0, photoSets: 0 } });
    const forgotten = await loadProjectContextV1('project');
    expect(forgotten).toMatchObject({ code: 'ready', records: [], projectRevision: 3,
      brief: { objective: 'Natural light' }, fence: { revision: 3 } });
    // Photos, versions, the project record and the human-authored brief all survive.
    expect((await loadProjectStrict('project'))?.documents).toHaveLength(1);
    const fence = (await continuity()).filter(row => typeof row === 'object' && row !== null && (row as { projectId?: unknown }).projectId === 'project');
    expect(fence).toEqual([{ id: JSON.stringify(['context', 'project', 'lifecycle']), kind: 'context-lifecycle',
      projectId: 'project', epoch: expect.any(String), revision: 3 }]);
    expect(JSON.stringify(fence)).not.toContain('Warm daylight');
    // The other project keeps its saved direction, its preview and its own revision.
    expect(await loadProjectContextV1(secondProject)).toMatchObject({ code: 'ready', projectRevision: 2,
      records: [{ id: 'other-direction', disposition: 'usable' }] });
    const others = await loadCreativeExamplesV1(secondProject);
    expect(others).toMatchObject({ code: 'ready', examples: [{ example: { id: 'other-example' } }] });
  });

  it('keeps the project revision monotonic across later writes', async () => {
    await saveProjectContextRecordV1(request());
    await forgetProjectContextV1({ projectId: 'project', expectedProjectRevision: 2 });
    // An expectation captured before Forget can never match again.
    expect(await saveProjectContextRecordV1({ ...request('later'), expectedProjectRevision: 2 })).toEqual({ code: 'refused', reason: 'stale' });
    await saveCreativeExampleV1(example, pngFixture());
    expect(await saveProjectContextRecordV1({ ...request('later'), expectedProjectRevision: 3 })).toEqual({ code: 'saved', revision: 1, projectRevision: 4 });
    expect(await loadProjectContextV1('project')).toMatchObject({ code: 'ready', projectRevision: 4, fence: { revision: 3 } });
  });

  it('refuses a stale expectation and leaves no partial state when the write aborts', async () => {
    await saveProjectContextRecordV1(request());
    expect(await forgetProjectContextV1({ projectId: 'project', expectedProjectRevision: 1 })).toEqual({ code: 'refused', reason: 'stale' });
    expect(await forgetProjectContextV1({ projectId: 'missing', expectedProjectRevision: 2 })).toEqual({ code: 'refused', reason: 'project-missing' });
    const before = { continuity: await continuity(), companions: await companions() };
    const put = IDBObjectStore.prototype.put;
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) {
      const result = put.apply(this, args);
      if (this.name === 'creativeContinuity') this.transaction.abort();
      return result;
    });
    expect(await forgetProjectContextV1({ projectId: 'project', expectedProjectRevision: 2 })).toEqual({ code: 'refused', reason: 'storage-unavailable' });
    vi.restoreAllMocks();
    expect(await continuity()).toEqual(before.continuity);
    expect(await companions()).toEqual(before.companions);
    expect(await loadProjectContextV1('project')).toMatchObject({ code: 'ready', records: [{ id: 'direction' }] });
  });

  it('refuses a prepared example write that straddles Forget without rotating a global epoch', async () => {
    const fresh: CreativeProjectExampleV1 = { ...example, id: 'prepared-example', candidateId: 'prepared-candidate' };
    const before = (await companions()).find(row => typeof row === 'object' && row !== null && (row as { id?: unknown }).id === 'lifecycle');
    const prepared = await prepareCreativeExampleSaveV1(fresh, pngFixture());
    if (prepared.code !== 'ready') throw new Error('Expected a prepared example');
    expect(await forgetProjectContextV1({ projectId: 'project', expectedProjectRevision: 1 })).toMatchObject({ code: 'forgotten' });
    expect(await runCreativeExampleTransactionV1('readwrite', (projects, values, store, rows, contextStore) =>
      commitPreparedCreativeExampleSaveV1(prepared.ticket, projects, values, store, rows, contextStore)))
      .toEqual({ code: 'refused', reason: 'stale' });
    expect((await companions()).find(row => typeof row === 'object' && row !== null && (row as { id?: unknown }).id === 'lifecycle')).toEqual(before);
    expect(await loadCreativeExamplesV1('project')).toMatchObject({ code: 'ready', examples: [] });
  });

  it('stales the forgotten project’s pending ticket while another project’s ticket stays usable', async () => {
    await seedSecondProject();
    await saveProjectContextRecordV1(request());
    const forgotten = await readProjectContextV1({ projectId: 'project', expectedProjectRevision: 2,
      records: [{ id: 'direction', revision: 1 }], briefRevision: null });
    const retained = await readProjectContextV1({ projectId: secondProject, expectedProjectRevision: 2,
      records: [{ id: 'other-direction', revision: 1 }], briefRevision: 1 });
    if (forgotten.status !== 'current' || retained.status !== 'current') throw new Error('Expected two current tickets');
    expect(await forgetProjectContextV1({ projectId: 'project', expectedProjectRevision: 2 })).toMatchObject({ code: 'forgotten' });
    const forgottenTail = vi.fn(() => 'native-result');
    expect(await withCurrentProjectContextV1(forgotten.ticket, forgotten.manifest.manifestDigest, forgottenTail)).toMatchObject({ status: 'stale' });
    expect(forgottenTail).not.toHaveBeenCalled();
    // Forgetting one project must not withdraw an unrelated project's reviewed context.
    const retainedTail = vi.fn(() => 'native-result');
    expect(await withCurrentProjectContextV1(retained.ticket, retained.manifest.manifestDigest, retainedTail))
      .toEqual({ status: 'action-ran', value: 'native-result', storage: 'completed' });
    expect(await resolveProjectContextMaterialV1(retained.ticket, retained.manifest.manifestDigest)).toMatchObject({ status: 'current' });
  });

  it('refuses a final Keep bound to the forgotten project and keeps the other project’s Keep authority', async () => {
    const document = (id: string) => ({ id, title: 'Photo', width: 2, height: 2, layerCount: 1, thumbnail: '',
      source: { kind: 'snapshot' as const, tileDocumentId: `${id}-head` }, addedAt: 1 });
    await saveProject({ id: 'project', name: 'Project', createdAt: 1, updatedAt: 1, documents: [document('doc')] });
    await saveProject({ id: secondProject, name: 'Other project', createdAt: 1, updatedAt: 1, documents: [document('other-doc')] });
    const incarnations = { project: await readProjectIncarnationV1('project'), other: await readProjectIncarnationV1(secondProject) };
    const forgotten = await readProjectContextV1({ projectId: 'project', expectedProjectRevision: 1, records: [], briefRevision: null });
    const retained = await readProjectContextV1({ projectId: secondProject, expectedProjectRevision: 1, records: [], briefRevision: null });
    if (forgotten.status !== 'current' || retained.status !== 'current' || !incarnations.project || !incarnations.other) throw new Error('Expected two current tickets');
    expect(await forgetProjectContextV1({ projectId: 'project', expectedProjectRevision: 1 })).toMatchObject({ code: 'forgotten' });
    const options = (refId: string, incarnation: string, read: Extract<typeof forgotten, { status: 'current' }>) => ({
      expectedHeadTileDocumentId: `${refId}-head`, expectedHeadRevisionAtAdd: null, expectedVersionCount: 0,
      expectedProjectUpdatedAt: 1, expectedProjectIncarnation: incarnation, contextTicket: read.ticket,
      expectedContextManifestDigest: read.manifest.manifestDigest, assertMaySave: () => true });
    expect(await pushProjectDocumentVersionWithCurrentContextV1('project', 'doc', { tileDocumentId: 'new-head', estimatedBytes: 16 }, 'version', 2,
      options('doc', incarnations.project, forgotten))).toEqual({ status: 'refused', reason: 'context-moved' });
    expect((await loadProjectStrict('project'))?.documents[0].versions).toBeUndefined();
    expect(await pushProjectDocumentVersionWithCurrentContextV1(secondProject, 'other-doc', { tileDocumentId: 'other-new-head', estimatedBytes: 16 }, 'version', 2,
      options('other-doc', incarnations.other, retained))).toMatchObject({ status: 'changed' });
  });

  it('does not stale an unrelated project when combined usage changes', async () => {
    await seedSecondProject();
    const retained = await readProjectContextV1({ projectId: secondProject, expectedProjectRevision: 2,
      records: [{ id: 'other-direction', revision: 1 }], briefRevision: 1 });
    if (retained.status !== 'current') throw new Error('Expected a current ticket');
    // Both of these move the combined byte totals without touching this project.
    expect(await saveProjectContextRecordV1(request())).toMatchObject({ code: 'saved' });
    expect(await forgetProjectContextV1({ projectId: 'project', expectedProjectRevision: 2 })).toMatchObject({ code: 'forgotten' });
    const tail = vi.fn(() => 'native-result');
    expect(await withCurrentProjectContextV1(retained.ticket, retained.manifest.manifestDigest, tail))
      .toEqual({ status: 'action-ran', value: 'native-result', storage: 'completed' });
    expect(tail).toHaveBeenCalledOnce();
  });

  it('leaves the fence in place for Erase Local Data to clear with everything else', async () => {
    await saveProjectContextRecordV1(request());
    await forgetProjectContextV1({ projectId: 'project', expectedProjectRevision: 2 });
    expect(await clearCreativeExampleDataV1()).toBe(true);
    expect(await continuity()).toEqual([{ id: 'lifecycle', epoch: expect.any(String) }]);
    expect(await loadProjectContextV1('project')).toMatchObject({ code: 'ready', records: [], fence: null,
      brief: { objective: 'Natural light' } });
  });

  it('counts saved looks, Recently Deleted looks and photo sets before and after Forget without counting other projects or fences', async () => {
    await seedSecondProject();
    await saveProjectContextRecordV1(request());
    const d1 = 'a'.repeat(64), d2 = 'b'.repeat(64), d3 = 'c'.repeat(64), d4 = 'd'.repeat(64);
    await runCreativeExampleTransactionV1('readwrite', (_projects, _examples, _store, _continuity, _cStore, _methods, methodStore, _quota, _qStore, collections) => {
      // 2 versions of one look + 1 second look + 1 role look = 3 saved looks; 1 deleted look; 1 fence (not counted).
      methodStore.put({ id: JSON.stringify(['image-method', 'project', 'look-a', d1]), projectId: 'project' });
      methodStore.put({ id: JSON.stringify(['image-method', 'project', 'look-a', d2]), projectId: 'project' });
      methodStore.put({ id: JSON.stringify(['image-method', 'project', 'look-b', d3]), projectId: 'project' });
      methodStore.put({ id: JSON.stringify(['image-role-method', 'project', 'role-a', d4]), projectId: 'project' });
      methodStore.put({ id: JSON.stringify(['image-method-deleted', 'project', 'look-del', 'del-1']), deletedAt: 1, rows: [] });
      methodStore.put({ id: JSON.stringify(['image-method-fence', 'project']), epoch: crypto.randomUUID() });
      methodStore.put({ id: JSON.stringify(['image-method', secondProject, 'other-look', d1]), projectId: secondProject });
      // 2 photo sets for this project + 1 fence + 1 set for the other project.
      collections!.stores.headers.put({ id: JSON.stringify(['image-collection', 'project', 'set-1']), storageVersion: 1, data: { metadataReservedBytes: 0 } });
      collections!.stores.headers.put({ id: JSON.stringify(['image-collection', 'project', 'set-2']), storageVersion: 1, data: { metadataReservedBytes: 0 } });
      collections!.stores.headers.put({ id: JSON.stringify(['image-collection-fence', 'project']), epoch: crypto.randomUUID() });
      collections!.stores.headers.put({ id: JSON.stringify(['image-collection', secondProject, 'set-other']), storageVersion: 1, data: { metadataReservedBytes: 0 } });
    }, true);

    const before = await loadProjectContextV1('project');
    expect(before).toMatchObject({ code: 'ready', forgetScope: { looks: 3, deletedLooks: 1, photoSets: 2 } });

    expect(await forgetProjectContextV1({ projectId: 'project', expectedProjectRevision: 2 })).toEqual({
      code: 'forgotten', projectRevision: 3, fence: { epoch: expect.any(String), revision: 3 },
      removed: { records: 1, unreadableRecords: 0, previews: 1, events: 0, looks: 3, deletedLooks: 1, photoSets: 2 },
    });

    const after = await loadProjectContextV1('project');
    expect(after).toMatchObject({ code: 'ready', records: [], forgetScope: { looks: 0, deletedLooks: 0, photoSets: 0 } });
    const otherAfter = await loadProjectContextV1(secondProject);
    expect(otherAfter).toMatchObject({ code: 'ready', forgetScope: { looks: 1, deletedLooks: 0, photoSets: 1 } });
  });

  it('keeps readable records, Delete and Forget working beside an unreadable newer record without deleting it alone', async () => {
    const veto = (id: string, text: string, expectedProjectRevision: number): SaveProjectContextRecordV1 => ({
      projectId: 'project', id, assignmentId: null, expectedProjectRevision, expectedRevision: null,
      payload: { version: 'project-context-payload-v1', scope: 'project', kind: 'veto', origin: 'written', text, reference: null },
    });
    expect(await saveProjectContextRecordV1(veto('v1', 'Keep skin natural', 1))).toMatchObject({ code: 'saved', projectRevision: 2 });
    expect(await saveProjectContextRecordV1(veto('v2', 'No harsh contrast', 2))).toMatchObject({ code: 'saved', projectRevision: 3 });
    const futureRow = {
      id: JSON.stringify(['context', 'project', 'future-1']), kind: 'context-record', recordId: 'future-1',
      projectId: 'project', assignmentId: null, exampleId: null, revision: 1, createdAt: 1, updatedAt: 1,
      payload: { version: 'project-context-payload-v2', scope: 'project', kind: 'palette-guard', text: 'Newer format' },
    };
    await runCreativeExampleTransactionV1('readwrite', (_projects, _examples, _store, _continuity, store) => { store.put(futureRow); });

    const loaded = await loadProjectContextV1('project');
    expect(loaded).toMatchObject({ code: 'ready', projectRevision: 3, unreadableRecordIds: ['future-1'] });
    if (loaded.code !== 'ready') throw new Error('Expected ready inventory beside newer record');
    expect(loaded.records.map(row => row.id).sort()).toEqual(['v1', 'v2']);

    // An unreadable record is never deleted or overwritten by itself.
    expect(await deleteProjectContextRecordV1({ projectId: 'project', id: 'future-1', expectedProjectRevision: 3, expectedRevision: 1 }))
      .toEqual({ code: 'refused', reason: 'corrupt-store' });
    expect(await saveProjectContextRecordV1(veto('future-1', 'Overwrite attempt', 3))).toEqual({ code: 'refused', reason: 'corrupt-store' });

    // Deleting a readable record works and leaves the unreadable record untouched.
    expect(await deleteProjectContextRecordV1({ projectId: 'project', id: 'v1', expectedProjectRevision: 3, expectedRevision: 1 }))
      .toMatchObject({ code: 'deleted', projectRevision: 4 });
    expect((await continuity()).some(row => typeof row === 'object' && row !== null && (row as { id?: unknown }).id === futureRow.id)).toBe(true);
    const afterDelete = await loadProjectContextV1('project');
    expect(afterDelete).toMatchObject({ code: 'ready', projectRevision: 4, unreadableRecordIds: ['future-1'] });
    if (afterDelete.code !== 'ready') throw new Error('Expected ready inventory after readable delete');
    expect(afterDelete.records.map(row => row.id)).toEqual(['v2']);

    // Forget removes both remaining readable and unreadable records together.
    expect(await forgetProjectContextV1({ projectId: 'project', expectedProjectRevision: 4 })).toEqual({
      code: 'forgotten', projectRevision: 5, fence: { epoch: expect.any(String), revision: 5 },
      removed: { records: 1, unreadableRecords: 1, previews: 1, events: 0, looks: 0, deletedLooks: 0, photoSets: 0 },
    });
    expect(await loadProjectContextV1('project')).toMatchObject({ code: 'ready', records: [], unreadableRecordIds: [] });
  });

  it('passes corrupt-store through from Delete and Forget instead of reporting quota', async () => {
    expect(await saveProjectContextRecordV1(request())).toMatchObject({ code: 'saved', projectRevision: 2 });
    await runCreativeExampleTransactionV1('readwrite', (_projects, _examples, exampleStore) => {
      exampleStore.put({ id: 'lifecycle', kind: 'lifecycle', epoch: 12345 });
    });
    expect(await deleteProjectContextRecordV1({ projectId: 'project', id: 'direction', expectedProjectRevision: 2, expectedRevision: 1 }))
      .toEqual({ code: 'refused', reason: 'corrupt-store' });
    expect(await forgetProjectContextV1({ projectId: 'project', expectedProjectRevision: 2 }))
      .toEqual({ code: 'refused', reason: 'corrupt-store' });
  });
});
