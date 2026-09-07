import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sha256Blob } from '@/lib/automation/core/digest';
import type { CreativeProjectExampleV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { pngFixture } from '@/lib/referenceImages/testFixtures';
import { deleteCreativeExampleV1, saveCreativeExampleV1 } from './creativeExampleDb';
import { clearCreativeExampleDataV1, deleteCreativeAssignmentDataV1, deleteProjectWithTileIntegrity,
  loadProjectStrict, mutateProject, runCreativeExampleTransactionV1, saveProject } from './libraryDb';

const projectId = 'project';
const brief = { objective: 'Natural light', keep: ['Texture'], avoid: [], successChecks: [], updatedAt: 1 };
const row = (id: string, assignmentId: string | null = null, exampleId: string | null = null) => ({
  id: JSON.stringify(['context', projectId, id]), projectId, assignmentId, exampleId, revision: 1, payload: { note: id },
});
const snapshot = () => runCreativeExampleTransactionV1('readonly', (_projects, examples, _store, continuity) => ({ examples, continuity }));
const seed = (...rows: ReturnType<typeof row>[]) => runCreativeExampleTransactionV1('readwrite', (_projects, _examples, _store, _values, store) => { for (const value of rows) store.put(value); });
let preview: Blob;
let example: CreativeProjectExampleV1;

beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 2, height: 2, close: vi.fn() })));
  preview = pngFixture();
  example = { version: 'creative-project-example-v1', id: 'example', projectId, assignmentId: null,
    sourceDigest: 'a'.repeat(64), sourceGeneration: 1, candidateId: 'candidate',
    treatment: { templateId: 'temperature-v1', temperaturePermille: 180 }, previewDigest: await sha256Blob(preview), createdAt: 1 };
  await saveProject({ id: projectId, name: 'Saved project', createdAt: 1, updatedAt: 1, documents: [], brief });
  await saveCreativeExampleV1(example, preview);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('CP12 compatible cleanup without positive context influence', () => {
  it('erases both companion stores, preserves the saved brief and rotates content-free epochs', async () => {
    await seed(row('direction'));
    expect(await clearCreativeExampleDataV1()).toBe(true);
    const first = await snapshot();
    expect(first.examples).toEqual([{ id: 'lifecycle', kind: 'lifecycle', epoch: expect.any(String) }]);
    expect(first.continuity).toEqual([{ id: 'lifecycle', epoch: expect.any(String) }]);
    expect((await loadProjectStrict(projectId))?.brief).toEqual(brief);
    expect(await clearCreativeExampleDataV1()).toBe(true);
    const second = await snapshot();
    expect(second.examples).not.toEqual(first.examples);
    expect(second.continuity).not.toEqual(first.continuity);
  });

  it('does not report Erase complete or partially clear examples when sidecar cleanup aborts', async () => {
    await seed(row('direction'));
    const before = await snapshot();
    const clear = IDBObjectStore.prototype.clear;
    vi.spyOn(IDBObjectStore.prototype, 'clear').mockImplementation(function (this: IDBObjectStore) {
      const request = clear.call(this);
      if (this.name === 'creativeContinuity') this.transaction.abort();
      return request;
    });
    expect(await clearCreativeExampleDataV1()).toBe(false);
    expect(await snapshot()).toEqual(before);
  });

  it('deletes example-owned context but preserves independent written context with a missing reference', async () => {
    const direction = row('direction', null, 'example');
    const instruction = { ...row('instruction'), payload: { note: 'Natural light', reference: 'example' } };
    await seed(direction, instruction);
    expect(await deleteCreativeExampleV1(projectId, 'example')).toMatchObject({ code: 'deleted' });
    expect((await snapshot()).continuity).toEqual([instruction]);
    expect((await snapshot()).examples).toEqual([{ id: 'lifecycle', kind: 'lifecycle', epoch: expect.any(String) }]);
  });

  it('deletes project-owned sidecars by canonical primary key despite a damaged project index field', async () => {
    await seed({ ...row('direction'), projectId: 'wrong-index' });
    await deleteProjectWithTileIntegrity(projectId);
    expect(await loadProjectStrict(projectId)).toBeNull();
    expect((await snapshot()).continuity).toEqual([]);
  });

  it('removes Assignment-owned evidence while retaining explicitly project-owned context', async () => {
    const retained = row('direction');
    await seed(retained, row('comparison', 'assignment'));
    await deleteCreativeAssignmentDataV1('assignment');
    expect((await snapshot()).continuity).toEqual([retained]);
    expect((await snapshot()).examples).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: JSON.stringify(['assignment-deleted', 'assignment']) }),
      expect.objectContaining({ id: 'lifecycle' }),
    ]));
  });

  it('orders a synchronous read-tail action before an overlapping project write and observes that write afterward', async () => {
    const order: string[] = [];
    let pending: ReturnType<typeof mutateProject> | undefined;
    await runCreativeExampleTransactionV1('readonly', (projects) => {
      expect(projects.find(project => project.id === projectId)?.brief).toEqual(brief);
      pending = mutateProject(projectId, (project) => {
        order.push('durable-brief-write');
        return { ...project, brief: { ...brief, objective: 'Cool light', updatedAt: 2 } };
      });
      order.push('synchronous-final-action');
    });
    await pending;
    expect(order).toEqual(['synchronous-final-action', 'durable-brief-write']);
    expect((await loadProjectStrict(projectId))?.brief?.objective).toBe('Cool light');
  });
});
