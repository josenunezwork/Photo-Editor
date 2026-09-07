import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sha256Blob } from '@/lib/automation/core/digest';
import type { CreativeProjectExampleV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { pngFixture } from '@/lib/referenceImages/testFixtures';
import { appendCreativeMemoryEventV1, deleteCreativeExampleV1, revokeCreativeMemorySettlementV1, saveCreativeExampleV1 } from './creativeExampleDb';
import { clearCreativeExampleDataV1, runCreativeExampleTransactionV1, saveProject } from './libraryDb';
import { deleteProjectContextRecordV1, loadProjectContextV1, saveProjectContextRecordV1, type SaveProjectContextRecordV1 } from './creativeContinuityDb';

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
