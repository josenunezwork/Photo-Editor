import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { digestCreativeSeriesIntentV1, digestCreativeSeriesManifestV1 } from '@/lib/automation/agent/creative/creativeSeriesManifest';
import type { CreativeSeriesIntentV1, CreativeSeriesManifestV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { createCreativeSeriesArtifactRegistryV1, createCreativeSeriesSubmissionCoreV1, type CreativeSeriesLiveExecutionV1, type CreativeSeriesSubmissionDepsV1 } from './creativeSeriesJobPort';
import { AutomationJobsDatabase } from './database';
import { classifyCreativeSeriesRemainingV1 } from './creativeSeriesContinuation';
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
  const deps: CreativeSeriesSubmissionDepsV1 = { readProject: async () => project, assignmentCurrent: async () => true, isOpen: () => false, submit: input => database.submit({ ...input, id: 'job' }), interruptUnclaimed: (id, plan) => database.interruptUnclaimedCreativeSeries(id, plan), register: (id, execution) => { holder.execution = execution; holder.jobId = id; return true; }, readComposite: async () => ({ width: 1, height: 1, data: pixels }), deleteSnapshot: vi.fn(async () => undefined), now: () => 10, isAccountBoundBackup: () => false };
  const input = { intent, manifest, acceptance: { manifestDigest: (await digestCreativeSeriesManifestV1(manifest, intent))!, selectedTargetIds: ['target'], selectedCount: 1 }, artifacts: new Map([['target', token]]) };
  const basePort: ProjectLookRolloutTargetPortV1 = { readTargetRef: () => null, mintTargetRestorePoint: async request => ({ status: 'minted', preparation: { version: 1, state: 'prepared', projectId: request.target.projectId, documentRefId: request.target.documentRefId, priorTileId: request.target.expectedHeadTileDocumentId, versionId: request.versionId, versionCountAfter: 1, projectUpdatedAtAfter: 3, preparedAt: 3 } }), commitHead: vi.fn(async () => ({ status: 'committed' as const, projectUpdatedAt: 5 })), captureEditableSnapshot: async () => ({ tileDocumentId: 'saved', estimatedBytes: 4, fidelity: 'editable' }), createVersionId: () => 'version', now: () => 10 };
  return { database, project, input, token, registry, holder, deps, pixels, basePort, core: createCreativeSeriesSubmissionCoreV1(registry, deps) };
}
async function reserve(prepared: NonNullable<Awaited<ReturnType<CreativeSeriesLiveExecutionV1['prepareTarget']>>>) {
  const result = await prepared.port.mintTargetRestorePoint({ target: { projectId: 'project', documentRefId: 'target', expectedHeadTileDocumentId: 'target-head', expectedProjectUpdatedAt: 2 }, versionId: 'version' });
  if (result.status !== 'minted') throw new Error('fixture reservation'); return result.preparation;
}
const signal = () => new AbortController().signal;
describe('checked series submission and execution evidence', () => {
  it('interrupts an unclaimed queued job on Stop and leaves every photo pending', async () => {
    for (const stop of ['dispose', 'abort'] as const) {
      const f = await fixture(); const controller = new AbortController();
      expect(await f.core.submit(f.input, controller.signal)).toMatchObject({ status: 'submitted' });
      expect((await f.database.load('job')).job?.status).toBe('queued');
      if (stop === 'dispose') f.core.dispose(); else controller.abort();
      expect(f.holder.execution!.hasLiveGrant()).toBe(false);
      await vi.waitFor(async () => expect((await f.database.load('job')).job?.status).toBe('interrupted'));
      const job = (await f.database.load('job')).job!;
      expect(job.lease).toBeNull(); expect(job.attempts).toEqual([]);
      expect(await classifyCreativeSeriesRemainingV1({ job, items: (await f.database.listItems('job')).items, corruptCount: 0, project: f.project,
        assignment: { id: 'assignment', recordDigest: 'assignment-digest', scope: { kind: 'project', projectId: 'project' }, lifecycle: 'active' },
      }, 'fresh-after-stop', false)).toMatchObject({ status: 'ready', remainingTargetIds: ['target'] });
      expect((await f.database.listItems('job')).items).toEqual([expect.objectContaining({ status: 'pending' })]);
      expect((await f.database.listItems('job')).items.every(item => item.libraryVersion === undefined)).toBe(true);
      expect(f.basePort.commitHead).not.toHaveBeenCalled();
      expect(await f.core.submit(f.input, signal())).toEqual({ status: 'refused' });
    }
  });
  it('settles a queued creation that completes after its owner stopped', async () => {
    const f = await fixture(); let release!: () => void;
    const submitted = new Promise<void>(resolve => { release = resolve; });
    let created = false;
    const core = createCreativeSeriesSubmissionCoreV1(f.registry, { ...f.deps, submit: async input => {
      const result = await f.deps.submit(input); created = true; await submitted; return result;
    } });
    const pending = core.submit(f.input, signal());
    await vi.waitFor(() => expect(created).toBe(true)); core.dispose(); release();
    expect(await pending).toEqual({ status: 'uncertain' });
    await vi.waitFor(async () => expect((await f.database.load('job')).job?.status).toBe('interrupted'));
    expect(f.holder.execution).toBeUndefined();
  });
  it('never interrupts a claimed worker or a different exact plan through queued bookkeeping', async () => {
    const f = await fixture(); await f.core.submit(f.input, signal());
    const queued = (await f.database.load('job')).job!;
    expect(await f.database.interruptUnclaimedCreativeSeries('job', { ...queued.plan, recipeId: 'another-recipe' })).toMatchObject({ status: 'invalid-transition' });
    const claimed = await f.database.claim('job', 'worker', 10000); expect(claimed.status).toBe('claimed');
    if (claimed.status !== 'claimed') throw new Error('fixture claim');
    await f.database.beginItem('job', claimed.fence, 0);
    const before = (await f.database.load('job')).job!;
    f.core.dispose(); expect(f.holder.execution!.hasLiveGrant()).toBe(false);
    expect(await f.database.interruptUnclaimedCreativeSeries('job', queued.plan)).toMatchObject({ status: 'invalid-transition' });
    expect((await f.database.load('job')).job).toEqual(before);
    expect((await f.database.listItems('job')).items[0]?.status).toBe('running');
  });
  it('persists the inert complete manifest and registers permission only after durable creation', async () => {
    const f = await fixture(); expect(await f.core.submit(f.input, signal())).toEqual({ status: 'submitted', jobId: 'job' });
    const job = (await f.database.load('job')).job!;
    expect(job.plan.kind).toBe('creative-series-adaptation-v1'); expect(job.plan.executionAuthority).toBe('none');
    expect(JSON.parse(job.plan.creativeSeries!.manifestJson).targets).toHaveLength(2);
    const prepared = await f.holder.execution!.prepareTarget(job.plan, f.project, [], 'target', f.basePort);
    expect(prepared?.executable.recipe.steps.map(step => step.type)).toEqual(['minted-adjustment-add', 'minted-adjustment-add']);
    const reservation = await reserve(prepared!);
    const saved = await prepared!.port.captureEditableSnapshot(); expect(saved).toMatchObject({ tileDocumentId: 'saved' });
    expect(await prepared!.port.commitHead({ preparation: reservation, next: saved })).toMatchObject({ status: 'committed' });
    expect(f.core.isExecutingTarget()).toBe(true); prepared!.finish(); expect(f.core.isExecutingTarget()).toBe(false);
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
    await reserve(prepared!); f.pixels[0] = 92;
    await expect(prepared!.port.captureEditableSnapshot()).rejects.toThrow(CREATIVE_SERIES_RUNTIME_COPY.outputChanged); expect(f.deps.deleteSnapshot).toHaveBeenCalledWith('saved'); expect(f.basePort.commitHead).not.toHaveBeenCalled(); expect(f.holder.execution!.hasLiveGrant()).toBe(false);
  });
  it('owns callback capture scalars and rejects unverified, redirected and repeated commits', async () => {
    const f = await fixture(); const callbackOwned = { tileDocumentId: 'saved', estimatedBytes: 4, fidelity: 'editable' as const };
    const core = createCreativeSeriesSubmissionCoreV1(f.registry, { ...f.deps, readComposite: async () => { callbackOwned.tileDocumentId = 'unverified-other-tile'; return { width: 1, height: 1, data: f.pixels }; } });
    await core.submit(f.input, signal());
    const prepared = (await f.holder.execution!.prepareTarget((await f.database.load('job')).job!.plan, f.project, [], 'target', { ...f.basePort, captureEditableSnapshot: async () => callbackOwned }))!;
    const preparation = await reserve(prepared); const saved = await prepared.port.captureEditableSnapshot();
    expect(saved.tileDocumentId).toBe('saved'); expect(Object.isFrozen(saved)).toBe(true);
    await prepared.port.commitHead({ preparation, next: saved });
    expect(f.basePort.commitHead).toHaveBeenCalledWith({ preparation, next: { tileDocumentId: 'saved', estimatedBytes: 4, fidelity: 'editable' } });
    await expect(prepared.port.commitHead({ preparation, next: saved })).rejects.toThrow(CREATIVE_SERIES_RUNTIME_COPY.bindingChanged);
    expect(f.basePort.commitHead).toHaveBeenCalledOnce();
    for (const change of ['direct', 'tile', 'preparation'] as const) {
      const g = await fixture(); await g.core.submit(g.input, signal());
      const ready = (await g.holder.execution!.prepareTarget((await g.database.load('job')).job!.plan, g.project, [], 'target', g.basePort))!;
      const bound = await reserve(ready); const next = change === 'direct' ? { tileDocumentId: 'saved', estimatedBytes: 4, fidelity: 'editable' as const } : await ready.port.captureEditableSnapshot();
      await expect(ready.port.commitHead({ preparation: change === 'preparation' ? { ...bound, documentRefId: 'other' } : bound, next: change === 'tile' ? { ...next, tileDocumentId: 'other' } : next })).rejects.toThrow(CREATIVE_SERIES_RUNTIME_COPY.bindingChanged);
      expect(g.basePort.commitHead).not.toHaveBeenCalled();
    }
  });
  it('does not reconstruct permission on reload, duplicate submit, unmount, expiry or an abort', async () => {
    const f = await fixture(); await f.core.submit(f.input, signal());
    const next = createCreativeSeriesSubmissionCoreV1(f.registry, f.deps);
    expect(await next.submit(f.input, signal())).toEqual({ status: 'refused' });
    f.core.dispose(); expect(f.holder.execution!.hasLiveGrant()).toBe(false);
    const g = await fixture(); const controller = new AbortController(); await g.core.submit(g.input, controller.signal); controller.abort(); expect(g.holder.execution!.hasLiveGrant()).toBe(false);
    const h = await fixture(); let now = 10; const core = createCreativeSeriesSubmissionCoreV1(h.registry, { ...h.deps, now: () => now }); await core.submit(h.input, signal()); now += 30 * 60 * 1000; expect(h.holder.execution!.hasLiveGrant()).toBe(false);
  });
  it('advances only through durable own-success receipts and refuses unrelated project changes', async () => {
    const f = await fixture();
    f.project.documents.push({ ...f.project.documents[1]!, id: 'second', source: { kind: 'snapshot', tileDocumentId: 'second-head' } });
    Object.assign(f.input.intent.groups[0]!, { targetRefIds: ['canary', 'target', 'second'] });
    Object.assign(f.input.manifest, { intentDigest: await digestCreativeSeriesIntentV1(f.input.intent), targets: [...f.input.manifest.targets, { ...f.input.manifest.targets[1]!, documentRefId: 'second', headTileId: 'second-head' }] });
    const original = f.registry.read(f.token)!;
    const secondToken = f.registry.retain({ ...original, request: { ...original.request, head: { ...original.request.head, documentRefId: 'second', headTileId: 'second-head' } } }, () => undefined)!;
    f.input.artifacts.set('second', secondToken);
    f.input.acceptance.selectedTargetIds.push('second'); f.input.acceptance.selectedCount = 2;
    f.input.acceptance.manifestDigest = (await digestCreativeSeriesManifestV1(f.input.manifest, f.input.intent))!;
    expect((await f.core.submit(f.input, signal())).status).toBe('submitted');
    const plan = (await f.database.load('job')).job!.plan;
    const first = await f.holder.execution!.prepareTarget(plan, f.project, [], 'target', f.basePort); expect(first).not.toBeNull();
    first!.finish();
    const claimed = await f.database.claim('job', 'owner', 10000); if (claimed.status !== 'claimed') throw new Error('fixture claim');
    await f.database.beginItem('job', claimed.fence, 0);
    const receipt = { version: 1 as const, state: 'committed' as const, versionId: 'prior', priorTileId: 'target-head', currentTileId: 'saved', alternateVersionId: null, projectUpdatedAt: 4, at: 4 };
    await f.database.recordItemLibraryVersion('job', claimed.fence, 0, { ...receipt, state: 'intent', currentTileId: null, projectUpdatedAt: 2 });
    await f.database.recordItemLibraryVersion('job', claimed.fence, 0, { ...receipt, state: 'prepared', currentTileId: null, projectUpdatedAt: 3 });
    expect((await f.database.finishItem('job', claimed.fence, 0, 0, undefined, receipt)).status).toBe('updated');
    f.project.updatedAt = 4; f.project.documents[1]!.source = { kind: 'snapshot', tileDocumentId: 'saved' }; f.project.documents[1]!.revisionAtAdd = 4;
    const items = (await f.database.listItems('job')).items;
    expect(await f.holder.execution!.prepareTarget(plan, f.project, items, 'second', f.basePort)).not.toBeNull();
    const g = await fixture(); await g.core.submit(g.input, signal()); g.project.updatedAt = 99;
    expect(await g.holder.execution!.prepareTarget((await g.database.load('job')).job!.plan, g.project, [], 'target', g.basePort)).toBeNull();
  });
  it('reports an unknown persistence response without minting execution permission', async () => {
    const f = await fixture(); const core = createCreativeSeriesSubmissionCoreV1(f.registry, { ...f.deps, submit: async input => { await f.deps.submit(input); throw new Error('lost reply'); } });
    expect(await core.submit(f.input, signal())).toEqual({ status: 'uncertain' });
    expect((await f.database.load('job')).job?.status).toBe('queued'); expect(f.holder.execution).toBeUndefined();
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
