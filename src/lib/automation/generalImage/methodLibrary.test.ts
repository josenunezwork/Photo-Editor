import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearCreativeExampleDataV1, deleteProject, saveProject } from '@/lib/library/libraryDb';
import { forgetProjectContextV1 } from '@/lib/library/creativeContinuityDb';
import { digestGeneralImageMethodDefinition } from './methodProtocol';
import { deleteProjectMethod, listProjectMethods, saveProjectMethod } from './methodLibrary';
import type { GeneralImageMethodDefinition, GeneralImageMethodVersion } from './methodTypes';

const definition: GeneralImageMethodDefinition = { schema: 'general-image-method-v1', name: 'Warmth', purpose: 'Warm a photo', appliesWhen: 'Warmer tone requested', excludes: '', guidance: 'Preserve alpha.', parameters: [], referenceSlots: [], artifact: { kind: 'python', program: 'def edit(images, context): pass' } };
let method: GeneralImageMethodVersion;
beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  await saveProject({ id: 'project', name: 'Project', createdAt: 1, updatedAt: 1, documents: [] });
  await saveProject({ id: 'other', name: 'Other', createdAt: 1, updatedAt: 1, documents: [] });
  method = { methodId: 'method-1', version: 1, parentDigest: null, contentDigest: await digestGeneralImageMethodDefinition(definition), definition, provenance: { model: 'test-sol', route: 'repair' } };
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('project image methods', () => {
  it('checks project identity, isolates projects and removes explicit records', async () => {
    const initial = await listProjectMethods('project');
    expect(initial.status).toBe('ready'); if (initial.status !== 'ready') return;
    expect(await saveProjectMethod('project', initial.fence, method, () => true, { basis: 'model', requirementCount: 1 })).toEqual({ status: 'saved' });
    expect(await listProjectMethods('project')).toMatchObject({ status: 'ready', methods: [method] });
    expect(await listProjectMethods('other')).toMatchObject({ status: 'ready', methods: [] });
    expect(await deleteProjectMethod('project', initial.fence, method.methodId, method.contentDigest)).toEqual({ status: 'deleted' });
  });
  it('rejects delayed saves after Forget and after Delete with the same project id recreated', async () => {
    const initial = await listProjectMethods('project');
    expect(initial.status).toBe('ready'); if (initial.status !== 'ready') return;
    expect(await saveProjectMethod('project', initial.fence, method, () => true, { basis: 'model', requirementCount: 1 })).toEqual({ status: 'saved' });
    expect(await forgetProjectContextV1({ projectId: 'project', expectedProjectRevision: 1 })).toMatchObject({ code: 'forgotten' });
    expect(await saveProjectMethod('project', initial.fence, method, () => true, { basis: 'model', requirementCount: 1 })).toEqual({ status: 'stale' });
    const fresh = await listProjectMethods('project');
    expect(fresh).toMatchObject({ status: 'ready', methods: [] }); if (fresh.status !== 'ready') return;
    await deleteProject('project');
    await saveProject({ id: 'project', name: 'New project', createdAt: 2, updatedAt: 2, documents: [] });
    expect(await saveProjectMethod('project', fresh.fence, method, () => true, { basis: 'model', requirementCount: 1 })).toEqual({ status: 'stale' });
    expect(await listProjectMethods('project')).toMatchObject({ status: 'ready', methods: [] });
  });
  it('erases methods and fences outstanding writes when local creative data is cleared', async () => {
    const initial = await listProjectMethods('project'); if (initial.status !== 'ready') throw new Error('missing project');
    expect(await saveProjectMethod('project', initial.fence, method, () => true, { basis: 'model', requirementCount: 1 })).toEqual({ status: 'saved' });
    expect(await clearCreativeExampleDataV1()).toBe(true);
    expect(await listProjectMethods('project')).toMatchObject({ status: 'ready', methods: [] });
    expect(await saveProjectMethod('project', initial.fence, method, () => true, { basis: 'model', requirementCount: 1 })).toEqual({ status: 'stale' });
  });
  it('rechecks task authorization inside the final write transaction', async () => {
    const initial = await listProjectMethods('project'); if (initial.status !== 'ready') throw new Error('missing project');
    expect(await saveProjectMethod('project', initial.fence, method, () => false, { basis: 'model', requirementCount: 1 })).toEqual({ status: 'stale' });
    expect(await listProjectMethods('project')).toMatchObject({ status: 'ready', methods: [] });
  });
  it('refuses changed source code under a previously calculated digest', async () => {
    const initial = await listProjectMethods('project'); if (initial.status !== 'ready') throw new Error('missing project');
    expect(await saveProjectMethod('project', initial.fence, { ...method, definition: { ...definition, guidance: 'Tampered.' } }, () => true, { basis: 'model', requirementCount: 1 })).toEqual({ status: 'invalid' });
  });
});
