import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDocument } from '@/model/Document';
import { loadProjectStrict, saveProject, MAX_DOCUMENT_VERSIONS } from '@/lib/library/libraryDb';
import { type LibraryProject } from '@/lib/library/types';
import { saveCreativeSeriesCanaryV1 } from './creativeSeriesCanaryCapture';

function fixture(): LibraryProject {
  return {
    id: 'project', name: 'Series', createdAt: 100, updatedAt: 200,
    documents: [{ id: 'photo', title: 'Before', width: 2, height: 2, layerCount: 0,
      thumbnail: null, addedAt: 100, revisionAtAdd: 2, storageBytes: 100,
      source: { kind: 'snapshot', tileDocumentId: 'before', fidelity: 'editable' } }],
  };
}
function setup(project = fixture()) {
  const document = { ...createDocument({ id: 'doc', name: 'Kept', width: 2, height: 2 }), revision: 4 };
  const capture = vi.fn(async () => ({ tileDocumentId: 'kept', estimatedBytes: 200, fidelity: 'editable' as const }));
  return { request: { project, documentRefId: 'photo', document, runId: 'run', keptCanaryWitness: 'keep-4' },
    port: { capture, isCurrent: () => true } };
}

describe('explicit kept canary capture', () => {
  beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()));
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it('captures the exact kept revision and atomically preserves the previous head', async () => {
    const { request, port } = setup();
    await saveProject(request.project);
    const result = await saveCreativeSeriesCanaryV1(request, port);
    expect(port.capture).toHaveBeenCalledWith('editable', {
      documentId: 'doc', expectedDocument: request.document, expectedRevision: 4,
    });
    expect(result).toMatchObject({ status: 'saved', oldHeadTileDocumentId: 'before',
      newHeadTileDocumentId: 'kept', savedDocumentRevision: 4 });
    const stored = await loadProjectStrict('project');
    expect(stored?.documents[0]).toMatchObject({ title: 'Kept', revisionAtAdd: 4,
      source: { tileDocumentId: 'kept', fidelity: 'editable' },
      versions: [{ tileDocumentId: 'before', revisionAtSave: 2 }] });
    if (result.status === 'saved') expect(result.project).toEqual(stored);
  });

  it('refuses a missing Library anchor or expired Keep before capture', async () => {
    const { request, port } = setup();
    expect(await saveCreativeSeriesCanaryV1({ ...request, documentRefId: 'missing' }, port))
      .toEqual({ status: 'refused', reason: 'source-missing' });
    expect(await saveCreativeSeriesCanaryV1(request, { ...port, isCurrent: () => false }))
      .toEqual({ status: 'refused', reason: 'source-moved' });
    expect(port.capture).not.toHaveBeenCalled();
  });

  it('refuses Undo during capture without touching the Library head', async () => {
    const { request, port } = setup();
    await saveProject(request.project);
    let current = true;
    port.capture.mockImplementation(async () => { current = false; return { tileDocumentId: 'kept', estimatedBytes: 200, fidelity: 'editable' }; });
    expect(await saveCreativeSeriesCanaryV1(request, { ...port, isCurrent: () => current }))
      .toEqual({ status: 'refused', reason: 'source-moved' });
    expect(await loadProjectStrict('project')).toEqual(request.project);
  });

  it('checks live Keep inside the transaction after the post-capture check', async () => {
    const { request, port } = setup();
    await saveProject(request.project);
    let calls = 0;
    let current = true;
    const isCurrent = (): boolean => {
      calls++;
      if (calls === 2) queueMicrotask(() => { current = false; });
      return current;
    };
    expect(await saveCreativeSeriesCanaryV1(request, { ...port, isCurrent }))
      .toEqual({ status: 'refused', reason: 'source-moved' });
    expect(calls).toBe(3);
    expect(await loadProjectStrict('project')).toEqual(request.project);
  });

  it('reports committed evidence as uncertain when Keep moves after the write', async () => {
    const { request, port } = setup();
    await saveProject(request.project);
    let calls = 0;
    expect(await saveCreativeSeriesCanaryV1(request, { ...port, isCurrent: () => ++calls < 4 }))
      .toMatchObject({ status: 'uncertain', reason: 'source-moved-after-save', newHeadTileDocumentId: 'kept' });
    expect((await loadProjectStrict('project'))?.documents[0]?.source).toMatchObject({ tileDocumentId: 'kept' });
  });

  it('never overwrites a foreign head installed while capture awaits', async () => {
    const { request, port } = setup();
    await saveProject(request.project);
    const foreign = fixture();
    foreign.updatedAt++;
    foreign.documents[0]!.source = { kind: 'snapshot', tileDocumentId: 'foreign', fidelity: 'editable' };
    port.capture.mockImplementation(async () => {
      await saveProject(foreign);
      return { tileDocumentId: 'kept', estimatedBytes: 200, fidelity: 'editable' };
    });
    expect(await saveCreativeSeriesCanaryV1(request, port)).toEqual({ status: 'refused', reason: 'head-moved' });
    expect(await loadProjectStrict('project')).toEqual(foreign);
  });

  it('refuses capacity without evicting any saved version', async () => {
    const project = fixture();
    project.documents[0]!.versions = Array.from({ length: MAX_DOCUMENT_VERSIONS }, (_, i) => ({
      id: `v${i}`, tileDocumentId: `tile${i}`, savedAt: 100 + i, estimatedBytes: 10, revisionAtSave: i,
    }));
    const { request, port } = setup(project);
    await saveProject(project);
    expect(await saveCreativeSeriesCanaryV1(request, port)).toEqual({ status: 'refused', reason: 'version-slots-full' });
    expect(await loadProjectStrict('project')).toEqual(project);
  });

  it('propagates a capture failure and does not claim any saved head', async () => {
    const { request, port } = setup();
    await saveProject(request.project);
    port.capture.mockRejectedValue(new Error('capture failed'));
    await expect(saveCreativeSeriesCanaryV1(request, port)).rejects.toThrow('capture failed');
    expect(await loadProjectStrict('project')).toEqual(request.project);
  });
});
