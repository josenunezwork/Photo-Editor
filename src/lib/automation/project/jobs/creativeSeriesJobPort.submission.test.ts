import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { digestCreativeSeriesIntentV1, digestCreativeSeriesManifestV1 } from '@/lib/automation/agent/creative/creativeSeriesManifest';
import type { CreativeSeriesIntentV1, CreativeSeriesManifestV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { createCreativeSeriesArtifactRegistryV1, createCreativeSeriesSubmissionCoreV1, type CreativeSeriesLiveExecutionV1, type CreativeSeriesSubmissionDepsV1 } from './creativeSeriesJobPort';
import { AutomationJobsDatabase } from './database';
import { CREATIVE_SERIES_RUNTIME_COPY } from './creativeSeriesRuntimeCopy';
import { decodeAutomationJobPlan } from './types';
import type { ProjectLookRolloutTargetPortV1 } from './projectLookRolloutPlan';

async function fixture() {
  const indexedDb = new IDBFactory(); const database = new AutomationJobsDatabase({ indexedDb, databaseName: 'series', now: () => 10 });
  const project: LibraryProject = { id: 'project', name: 'Series', createdAt: 1, updatedAt: 2, documents: ['canary', 'target'].map(id => ({ id, title: id, width: 1, height: 1, layerCount: 1, thumbnail: null, addedAt: 1, revisionAtAdd: 3, source: { kind: 'snapshot', tileDocumentId: `${id}-head` } })) };
  const intent: CreativeSeriesIntentV1 = { version: 'creative-series-intent-v1', id: 'intent', projectId: 'project', revision: 1, canaryRefId: 'canary', groups: [{ id: 'group', anchorRefId: 'canary', targetRefIds: ['canary', 'target'] }], excludedRefIds: [], preserveMoodRefIds: [], neutralPatches: [] };
  const manifest: CreativeSeriesManifestV1 = { version: 'creative-series-manifest-v1', id: 'manifest', assignmentId: 'assignment', assignmentDigest: 'assignment-digest', projectId: 'project', projectUpdatedAt: 2, canaryRefId: 'canary', intentDigest: (await digestCreativeSeriesIntentV1(intent))!, targets: [
    { documentRefId: 'canary', headTileId: 'canary-head', snapshotRevision: 3, groupId: 'group', anchorRefId: 'canary', disposition: 'no-op' },
    { documentRefId: 'target', headTileId: 'target-head', snapshotRevision: 3, groupId: 'group', anchorRefId: 'canary', disposition: 'candidate', exposureMilliEv: 50, temperatureOffsetPermille: 0, candidateDigest: 'c'.repeat(64), proofDigest: 'd'.repeat(64), previewDigest: 'e'.repeat(64) },
  ] };
  const pixels = new Uint8Array([91, 101, 111, 255]); const registry = createCreativeSeriesArtifactRegistryV1();
  const token = registry.retain({ request: { projectId: 'project', head: { documentRefId: 'target', headTileId: 'target-head', snapshotRevision: 3, groupId: 'group', anchorRefId: 'canary' }, exposureMilliEv: 50, temperatureOffsetPermille: 0, purpose: 'candidate' }, width: 1, height: 1, sourcePixelDigest: 'a'.repeat(64), outputPixelDigest: await sha256Bytes(pixels, { domain: 'creative-series-output-rgba-v1' }), candidateDigest: 'c'.repeat(64), proofDigest: 'd'.repeat(64), previewDigest: 'e'.repeat(64), previewUrl: 'blob:preview' }, () => undefined)!;
  const holder: { execution?: CreativeSeriesLiveExecutionV1; jobId?: string } = {};
  const deps: CreativeSeriesSubmissionDepsV1 = { readProject: async () => project, assignmentCurrent: async () => true, isOpen: () => false, submit: input => database.submit({ ...input, id: 'job' }), register: (id, execution) => { holder.execution = execution; holder.jobId = id; return true; }, readComposite: async () => ({ width: 1, height: 1, data: pixels }), deleteSnapshot: vi.fn(async () => undefined), now: () => 10 };
  const input = { intent, manifest, acceptance: { manifestDigest: (await digestCreativeSeriesManifestV1(manifest, intent))!, selectedTargetIds: ['target'], selectedCount: 1 }, artifacts: new Map([['target', token]]) };
  const basePort: ProjectLookRolloutTargetPortV1 = { readTargetRef: () => null, mintTargetRestorePoint: async () => ({ status: 'refused', reason: 'unused' }), commitHead: vi.fn(async () => ({ status: 'committed' as const, projectUpdatedAt: 5 })), captureEditableSnapshot: async () => ({ tileDocumentId: 'saved', estimatedBytes: 4, fidelity: 'editable' }), createVersionId: () => 'version', now: () => 10 };
  return { database, project, input, token, registry, holder, deps, pixels, basePort, core: createCreativeSeriesSubmissionCoreV1(registry, deps) };
}
const signal = () => new AbortController().signal;
describe('checked series submission and execution evidence', () => {
  it('persists the inert complete manifest and registers permission only after durable creation', async () => {
    const f = await fixture(); expect(await f.core.submit(f.input, signal())).toEqual({ status: 'submitted', jobId: 'job' });
    const job = (await f.database.load('job')).job!;
    expect(job.plan.kind).toBe('creative-series-adaptation-v1'); expect(job.plan.executionAuthority).toBe('none');
    expect(JSON.parse(job.plan.creativeSeries!.manifestJson).targets).toHaveLength(2);
    const prepared = await f.holder.execution!.prepareTarget(job.plan, f.project, [], 'target', f.basePort);
    expect(prepared?.executable.recipe.steps.map(step => step.type)).toEqual(['minted-adjustment-add', 'minted-adjustment-add']);
    expect(await prepared?.port.captureEditableSnapshot()).toMatchObject({ tileDocumentId: 'saved' });
    expect(await f.holder.execution!.prepareTarget(job.plan, f.project, [], 'target', f.basePort)).toBeNull();
    expect(await f.core.submit(f.input, signal())).toEqual({ status: 'refused' });
  });
  it('refuses forged tokens, mismatched displayed counts, and same-digest changed manifests', async () => {
    for (const change of ['token', 'count', 'head'] as const) {
      const f = await fixture();
      if (change === 'token') f.input.artifacts.set('target', {});
      if (change === 'count') f.input.acceptance.selectedCount = 2;
      if (change === 'head') Object.assign(f.input.manifest.targets[0]!, { headTileId: 'different' });
      expect(await f.core.submit(f.input, signal())).toEqual({ status: 'refused' }); expect(f.holder.execution).toBeUndefined();
    }
  });
  it('binds the whole persisted plan and all canary/excluded source heads at execution', async () => {
    for (const change of ['plan', 'canary', 'release'] as const) {
      const f = await fixture(); await f.core.submit(f.input, signal()); const plan = (await f.database.load('job')).job!.plan;
      if (change === 'plan') plan.recipeSnapshot.name = 'Changed';
      if (change === 'canary') f.project.documents[0]!.revisionAtAdd = 4;
      if (change === 'release') f.registry.release(f.token);
      expect(await f.holder.execution!.prepareTarget(plan, f.project, [], 'target', f.basePort)).toBeNull(); expect(f.holder.execution!.hasLiveGrant()).toBe(false);
    }
  });
  it('refuses a native saved output pixel mismatch, deletes only the uninstalled capture and revokes', async () => {
    const f = await fixture(); await f.core.submit(f.input, signal());
    const prepared = await f.holder.execution!.prepareTarget((await f.database.load('job')).job!.plan, f.project, [], 'target', f.basePort);
    f.pixels[0] = 92;
    await expect(prepared!.port.captureEditableSnapshot()).rejects.toThrow(CREATIVE_SERIES_RUNTIME_COPY.outputChanged); expect(f.deps.deleteSnapshot).toHaveBeenCalledWith('saved'); expect(f.basePort.commitHead).not.toHaveBeenCalled(); expect(f.holder.execution!.hasLiveGrant()).toBe(false);
  });
  it('does not reconstruct permission on reload, duplicate submit, unmount, expiry or an abort', async () => {
    const f = await fixture(); await f.core.submit(f.input, signal());
    const next = createCreativeSeriesSubmissionCoreV1(f.registry, f.deps);
    expect(await next.submit(f.input, signal())).toEqual({ status: 'refused' });
    f.core.dispose(); expect(f.holder.execution!.hasLiveGrant()).toBe(false);
    const g = await fixture(); const controller = new AbortController(); await g.core.submit(g.input, controller.signal); controller.abort(); expect(g.holder.execution!.hasLiveGrant()).toBe(false);
    const h = await fixture(); let now = 10; const core = createCreativeSeriesSubmissionCoreV1(h.registry, { ...h.deps, now: () => now }); await core.submit(h.input, signal()); now += 30 * 60 * 1000; expect(h.holder.execution!.hasLiveGrant()).toBe(false);
  });
  it('requires bounded exact stored evidence on only the distinct series kind', async () => {
    const f = await fixture(); await f.core.submit(f.input, signal()); const plan = (await f.database.load('job')).job!.plan;
    expect(decodeAutomationJobPlan(plan)).not.toBeNull();
    expect(decodeAutomationJobPlan({ ...plan, creativeSeries: { ...plan.creativeSeries, extra: 1 } })).toBeNull();
    expect(decodeAutomationJobPlan({ ...plan, creativeSeries: { ...plan.creativeSeries, manifestJson: 'x'.repeat(65537) } })).toBeNull();
    expect(decodeAutomationJobPlan({ ...plan, kind: 'project-look-rollout-v1' })).toBeNull();
    expect(decodeAutomationJobPlan({ ...plan, executionAuthority: undefined })).toBeNull();
  });
});
