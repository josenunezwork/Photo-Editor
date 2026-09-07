import { IDBDatabase, IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sha256Blob } from '@/lib/automation/core/digest';
import type { CreativeProjectExampleV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { pngFixture } from '@/lib/referenceImages/testFixtures';
import { appendCreativeMemoryEventV1, loadCreativeExamplesV1, deleteCreativeExampleV1, revokeCreativeMemorySettlementV1, saveCreativeExampleV1 } from './creativeExampleDb';
import { clearCreativeExampleDataV1, readProjectIncarnationV1, loadProjectStrict, runCreativeExampleTransactionV1, mutateProject, saveProject } from './libraryDb';
import { deleteProjectContextRecordV1, loadProjectContextV1, pushProjectDocumentVersionWithCurrentContextV1, readProjectContextV1, resolveProjectContextMaterialV1, withCurrentProjectContextV1, saveProjectDirectionWithExampleV1, saveProjectContextRecordV1, type ProjectContextTicketV1, type SaveProjectContextRecordV1 } from './creativeContinuityDb';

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
      .toEqual({ code: 'deleted', projectRevision: 3, revision: 1 });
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
      });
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
