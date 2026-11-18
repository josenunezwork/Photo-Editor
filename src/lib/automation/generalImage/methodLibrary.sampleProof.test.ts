import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runImageMethodTransaction, saveProject } from '@/lib/library/libraryDb';
import { deleteProjectMethod, listProjectMethods, readProjectMethods, saveProjectMethod, saveProjectRecipeMethod } from './methodLibrary';
import { sampleTestProof, sampleTestVersion } from './methodSampleTestFixtures';
import { editMethodVersion, methodVersionView } from './methodVersionModel';
import { runMethodSampleTrial, type MethodSampleProof } from './methodSampleProof';
import type { GeneralImageMethodVersion } from './methodTypes';
import { METHOD_MODEL_COPY } from './methodModelCopy';

beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  await saveProject({ id: 'project', name: 'Project', createdAt: 1, updatedAt: 1, documents: [] });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
async function ready() { const result = await listProjectMethods('project'); if (result.status !== 'ready') throw new Error(JSON.stringify(result)); return result; }
const rows = () => runImageMethodTransaction('project', 'readonly', (_incarnation, values) => values);

it('saves the exact proven version, reads it back and reruns without issuing fresh save authority', async () => {
  const { context, proof, sources } = await sampleTestProof(await sampleTestVersion());
  const initial = await ready();
  expect(await saveProjectRecipeMethod('project', initial.fence, context, proof, () => true)).toEqual({ status: 'saved' });
  const loaded = await ready();
  expect(loaded.methods).toEqual([context.version]);
  expect(loaded.evidence[0]!.summary.sampleProof).toEqual(proof);
  expect(loaded.selectedEvidence).toEqual([]);
  const storedProof = loaded.evidence[0]!.summary.sampleProof!;
  expect(await saveProjectRecipeMethod('project', loaded.fence, context, storedProof, () => true)).toEqual({ status: 'invalid' });
  expect((await runMethodSampleTrial(loaded.methods[0]!, context.samples[0]!, sources[0]!))?.result.status).toBe('checks-passed');
});

it('storage-proof guard refuses a copied proof without writing a row', async () => {
  const { context, proof } = await sampleTestProof(await sampleTestVersion());
  const initial = await ready(), before = await rows();
  const copied: MethodSampleProof = JSON.parse(JSON.stringify(proof));
  expect(await saveProjectRecipeMethod('project', initial.fence, context, copied, () => true)).toEqual({ status: 'invalid' });
  expect(await rows()).toEqual(before);
});

it.each(['parameter', 'sample', 'version'] as const)('Save refuses stale %s proof and does not write', async change => {
  const { context, proof } = await sampleTestProof(await sampleTestVersion());
  const changed = change === 'parameter' ? { ...context, parameters: { margin: 0.15 } }
    : change === 'sample' ? { ...context, samples: [{ ...context.samples[0]!, revision: '2' }, ...context.samples.slice(1)] }
      : { ...context, version: { ...context.version, version: 2, parentDigest: context.version.contentDigest } };
  const initial = await ready(), before = await rows();
  expect(await saveProjectRecipeMethod('project', initial.fence, changed, proof, () => true)).toEqual({ status: 'invalid' });
  expect(await rows()).toEqual(before);
});

it('requires a local proof even if an old single-sample evidence envelope is supplied', async () => {
  const version = await sampleTestVersion(), initial = await ready();
  expect(await saveProjectMethod('project', initial.fence, version, () => true, { basis: 'human', requirementCount: 1 })).toEqual({ status: 'invalid' });
});

it('creates separately proven successor versions, preserves every old byte and respects the quota', async () => {
  const first = await sampleTestVersion(), history: GeneralImageMethodVersion[] = [];
  let version = first;
  for (let index = 0; index < 4; index++) {
    const { context, proof } = await sampleTestProof(version);
    const list = await ready(), before = await rows();
    expect(await saveProjectRecipeMethod('project', list.fence, context, proof, () => true)).toEqual({ status: index < 3 ? 'saved' : 'quota' });
    if (index < 3) {
      history.push(version);
      const after = await rows();
      expect(after.filter(row => before.some(b => JSON.stringify(b) === JSON.stringify(row)))).toHaveLength(before.length);
    }
    expect((await methodVersionView(context, proof, history)).canSave).toBe(false);
    expect((await methodVersionView(context, proof, history)).saved).toBe(index < 3);
    if (index === 3) expect((await methodVersionView(context, proof, history)).message).toBe(METHOD_MODEL_COPY.versionLimit);
    const next = await editMethodVersion(version, history, { parameters: { margin: 0.11 + index * 0.01 } });
    if (!next) throw new Error('Missing successor');
    expect(next.parentDigest).toBe(version.contentDigest);
    version = next;
  }
  expect((await ready()).methods.map(v => v.version).sort()).toEqual([1, 2, 3]);
  const { context } = await sampleTestProof(first);
  expect((await methodVersionView(context, null, history)).message).toBe(METHOD_MODEL_COPY.needsProof);
});

it('detects tampered stored trial identity and refuses a later write', async () => {
  const { context, proof } = await sampleTestProof(await sampleTestVersion());
  const initial = await ready();
  await saveProjectRecipeMethod('project', initial.fence, context, proof, () => true);
  await runImageMethodTransaction('project', 'readwrite', (_id, values, store) => {
    const row = structuredClone(values.find(v => (v as { version?: unknown }).version)) as { evidence: { sampleProof: MethodSampleProof } };
    Object.assign(row.evidence.sampleProof.trials[0]!.sample, { revision: 'changed' });
    store.put(row);
  });
  expect(await listProjectMethods('project')).toEqual({ status: 'corrupt' });
  expect(await saveProjectRecipeMethod('project', initial.fence, context, proof, () => true)).toEqual({ status: 'corrupt' });
});

it('rechecks authorization in the storage transaction', async () => {
  const { context, proof } = await sampleTestProof(await sampleTestVersion());
  const initial = await ready(), before = await rows();
  expect(await saveProjectRecipeMethod('project', initial.fence, context, proof, () => false)).toEqual({ status: 'stale' });
  expect(await rows()).toEqual(before);
});

it('refuses selection changes made while Save is awaiting digests', async () => {
  const { context, proof } = await sampleTestProof(await sampleTestVersion());
  const initial = await ready(), before = await rows();
  const pending = saveProjectRecipeMethod('project', initial.fence, context, proof, () => true);
  Object.assign(context.samples[0]!, { revision: '2' });
  expect(await pending).toEqual({ status: 'stale' });
  expect(await rows()).toEqual(before);
});

it('refuses a selection changed by the final authorization callback', async () => {
  const { context, proof } = await sampleTestProof(await sampleTestVersion());
  const initial = await ready(), before = await rows();
  expect(await saveProjectRecipeMethod('project', initial.fence, context, proof, () => {
    Object.assign(context.samples[0]!, { revision: '2' }); return true;
  })).toEqual({ status: 'stale' });
  expect(await rows()).toEqual(before);
});

it('stores additive source-project and bounded sample-preview metadata, refuses unsafe URLs, and deletes cleanly', async () => {
  const { context, proof } = await sampleTestProof(await sampleTestVersion());
  const initial = await ready(), before = await rows();
  const samplePreviewDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  expect(await saveProjectRecipeMethod('project', initial.fence, context, proof, () => true, {
    sourceProjectName: '   ',
  })).toEqual({ status: 'invalid' });
  expect(await saveProjectRecipeMethod('project', initial.fence, context, proof, () => true, {
    samplePreviewDataUrl: 'https://example.invalid/sample.png',
  })).toEqual({ status: 'invalid' });
  expect(await rows()).toEqual(before);

  expect(await saveProjectRecipeMethod('project', initial.fence, context, proof, () => true, {
    sourceProjectName: 'Mailboxes Catalogue',
    samplePreviewDataUrl,
  })).toEqual({ status: 'saved' });
  const loaded = await readProjectMethods('project');
  if (loaded.status !== 'ready') throw new Error(JSON.stringify(loaded));
  expect(loaded.recipeMeta).toEqual([{
    methodId: context.version.methodId,
    contentDigest: context.version.contentDigest,
    sourceProjectName: 'Mailboxes Catalogue',
    samplePreviewDataUrl,
  }]);
  expect(await deleteProjectMethod('project', loaded.fence, context.version.methodId, context.version.contentDigest)).toEqual({ status: 'deleted' });
});
