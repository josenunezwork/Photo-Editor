import { issueGeneralImageMethodRegionPreparationSummary } from '@/lib/automation/generalImage/methodRegionPreparationProtocol';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRoutingPolicy } from '@/lib/automation/generalImage/types';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { digestGeneralImagePixelBytes } from '@/lib/automation/generalImage/pixelDigest';
import { digestGeneralImageMethodDefinition, digestGeneralImageMethodInvocation } from '@/lib/automation/generalImage/methodProtocol';
import { digestGeneralImageCohortManifest, digestGeneralImageCohortVisualRequirements } from '@/lib/automation/generalImage/cohortProtocol';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import type { GeneralImageCohortStorePort, GeneralImageCohortSnapshot } from '@/lib/automation/generalImage/cohortStoreTypes';
import type { GeneralImageCohortWorkerPort } from '@/lib/automation/generalImage/cohortTypes';
import { runGeneralImageMethodItem } from './generalImageMethodItemRunner';
import { createGeneralImageCohortController } from './generalImageCohortController';
vi.mock('./generalImageMethodItemRunner', async importOriginal => ({ ...(await importOriginal<typeof import('./generalImageMethodItemRunner')>()), runGeneralImageMethodItem: vi.fn() }));

async function fixture(count = 3, allowance = 100_000_000, policy: GeneralImageModelRoutingPolicy = GENERAL_IMAGE_TEST_POLICY, prepared = false) {
  const sourceRows = await Promise.all(Array.from({ length: count }, async (_value, index) => {
    const data = new Uint8Array([20 + index, 30, 40, 1]);
    const png = new Blob([new Uint8Array(encodeRgba8Png({ width: 1, height: 1, data }))]);
    return { itemId: `item-${index + 1}`, png, sourcePixelDigest: await digestGeneralImagePixelBytes(data),
      sourcePngDigest: await sha256Bytes(new Uint8Array(await png.arrayBuffer())) };
  }));
  const items = sourceRows.map(source => ({ itemId: source.itemId, sourcePixelDigest: source.sourcePixelDigest, width: 1, height: 1,
    invocation: { parameters: [], referenceBindings: [] }, invocationDigest: 'a'.repeat(64) }));
  const definition: GeneralImageMethodDefinition = prepared ? { schema: 'general-image-method-v3', name: 'Tint', purpose: 'Tint', appliesWhen: 'Photo', excludes: '', guidance: '', parameters: [], referenceSlots: [], artifact: { kind: 'python', program: 'pass' }, regionPreparation: { kind: 'sam-text', model: { modelId: 'sam', checkpointSha256: 'e'.repeat(64), executionRevision: 'sam-revision' }, queryParts: [{ kind: 'literal', text: 'chair' }], matches: 'exactly-one', target: 'inside' } } : { schema: 'general-image-method-v1', name: 'Tint', purpose: 'Tint', appliesWhen: 'Photo', excludes: '', guidance: '', parameters: [], referenceSlots: [], artifact: { kind: 'python', program: 'pass' } };
  const manifest = { cohortId: 'cohort-1', items, method: { methodId: 'method-1', version: 1, contentDigest: 'b'.repeat(64), parentDigest: null, definition, provenance: { model: 'sol', route: 'repair' as const } }, goal: 'Tint', visualRequirements: [{ id: 'req-1', text: 'Tint' }], sharePreviews: true, shareImageService: false, imageService: null, serviceContextDigest: null, routingPolicy: policy, budgets: { modelMicros: allowance, imageMicros: 0, totalMicros: allowance } };
  manifest.method.contentDigest = await digestGeneralImageMethodDefinition(manifest.method.definition);
  for (const item of items) item.invocationDigest = await digestGeneralImageMethodInvocation(item.invocation);
  const manifestDigest = await digestGeneralImageCohortManifest(manifest);
  const fence = { projectId: 'project', cohortId: 'cohort-1', cohortEpoch: 'epoch', projectIncarnation: 'incarnation', forgetEpoch: null, eraseEpoch: null, generation: 1 };
  let snapshot: GeneralImageCohortSnapshot = { fence, manifest, manifestDigest, createdAt: 1, stopped: false, committedBytes: 0, reservedBytes: 0, reservedBudget: { modelMicros: 0, imageMicros: 0, totalMicros: 0 }, items: sourceRows.map(item => ({ itemId: item.itemId, revision: 0, state: 'queued', sourcePixelDigest: item.sourcePixelDigest, sourcePngDigest: item.sourcePngDigest, width: 1, height: 1, name: 'Photo', thumbnail: null, resultThumbnail: null, identity: null, reviewReceiptId: null, reservedBytes: 0, reservedBudget: { modelMicros: 0, imageMicros: 0, totalMicros: 0 }, dispatched: false, opened: false, reason: null })) };
  const change = (itemId: string, state: 'working' | 'ready' | 'needs-repair' | 'unresolved') => { snapshot = { ...snapshot, items: snapshot.items.map(item => item.itemId === itemId ? { ...item, revision: item.revision + 1, state } : item) }; return snapshot; };
  const store: GeneralImageCohortStorePort = { captureProjectTicket: vi.fn(), withLease: async (_id, cb) => cb({} as never), quarantineInflight: vi.fn(), create: vi.fn().mockImplementation(async () => snapshot), read: vi.fn().mockImplementation(async () => snapshot), list: vi.fn(), readSubsetOriginals: vi.fn(), isSubsetOriginalsCurrent: vi.fn(), readPreparation: vi.fn(), isPreparationCurrent: vi.fn(), readRepairSource: vi.fn(), isRepairSourceCurrent: vi.fn(), readSource: vi.fn().mockImplementation(async (_fence, itemId) => sourceRows.find(source => source.itemId === itemId)!.png), reserveItem: vi.fn().mockImplementation(async ({ itemId }) => change(itemId, 'working')), markDispatched: vi.fn().mockImplementation(async ({ itemId }) => change(itemId, 'working')), commitItem: vi.fn().mockImplementation(async ({ itemId, state }) => change(itemId, state)), stop: vi.fn().mockImplementation(async () => { snapshot = { ...snapshot, stopped: true }; return snapshot; }), readReadyResult: vi.fn(), isReadyResultCurrent: vi.fn(), markOpened: vi.fn(), delete: vi.fn() };
  const worker: GeneralImageCohortWorkerPort = { status: vi.fn().mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, runtime: 'ready', providerReady: true, cohortCapabilities: { version: 'general-image-cohort-v1', ready: true }, modelRouting: policy }), admitCohort: vi.fn().mockResolvedValue({ cohortId: manifest.cohortId, manifestDigest, admissionId: 'admission' }), admitItem: vi.fn(), continueCohort: vi.fn().mockResolvedValue(undefined), stopCohort: vi.fn().mockResolvedValue(undefined), propose: vi.fn(), experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn().mockResolvedValue(undefined) };
  const input = { projectId: 'project', projectTicket: {} as never, manifest, manifestDigest, sources: sourceRows.map(item => ({ itemId: item.itemId, name: 'Photo', sourcePng: item.png, thumbnail: null })) };
  const ready = { status: 'ready' as const, taskId: 'task', pixels: encodeGeneralImagePixels(1, 1, new Uint8Array([50, 40, 30, 2]))!, candidateDigest: 'c'.repeat(64), measurement: { changedPixels: 1, totalPixels: 1, meanAbsoluteDelta: 1, maxOutsideMaskDelta: null, opaquePixels: 0 }, summary: 'Accepted', reviewReceiptId: 'd'.repeat(64) };
  const controller = createGeneralImageCohortController(worker, store, (() => { let n = 0; return () => `task-${++n}`; })());
  return { controller, worker, store, input, ready };
}
describe('cohort canary and stop', () => {
  beforeEach(() => { vi.mocked(runGeneralImageMethodItem).mockReset(); });
  it('retains a prepared local failure under current cancellation authority without releasing budget holds', async () => {
    const f = await fixture(2, 100_000_000, GENERAL_IMAGE_TEST_POLICY, true);
    const item = f.input.manifest.items[0]!;
    const preparation = issueGeneralImageMethodRegionPreparationSummary({ methodContentDigest: f.input.manifest.method.contentDigest, originalInvocationDigest: item.invocationDigest, resolvedInvocationDigest: 'c'.repeat(64), sourceDigest: item.sourcePixelDigest, sourceSha256: item.sourcePixelDigest, protectionDigest: null, effectiveMaskSha256: 'd'.repeat(64), model: { modelId: 'sam', checkpointSha256: 'e'.repeat(64), executionRevision: 'sam-revision' }, completedOperations: 1 })!;
    vi.mocked(runGeneralImageMethodItem).mockResolvedValue({ status: 'needs-repair', taskId: 'task-1', reason: 'The result did not pass local image checks.', preparation });
    await f.controller.start(f.input);
    await vi.waitFor(() => expect(f.store.commitItem).toHaveBeenCalled());
    const commit = vi.mocked(f.store.commitItem).mock.calls[0]![0];
    expect(commit).toMatchObject({ state: 'needs-repair', reason: 'The result did not pass local image checks.', preparation });
    expect(commit.stillAuthorized?.()).toBe(true);
    expect(commit).not.toHaveProperty('retainedBudget');
    await f.controller.stop();
    expect(commit.stillAuthorized?.()).toBe(false);
  });
  it('holds a V3 canary without a fresh checked support token', async () => {
    const f = await fixture(2, 100_000_000, GENERAL_IMAGE_TEST_POLICY, true);
    vi.mocked(runGeneralImageMethodItem).mockResolvedValue(f.ready);
    await f.controller.start(f.input);
    await vi.waitFor(() => expect(f.controller.getSnapshot().phase).toBe('held'));
    expect(await f.controller.continue()).toBe(false);
    expect(f.worker.continueCohort).not.toHaveBeenCalled();
    expect(vi.mocked(f.store.reserveItem).mock.calls[0]![0].reservedBytes).toBeGreaterThan(2 * 272 * 1024);
    await f.controller.stop();
  });
  it('does not admit a historical policy as a live set even when its policy id and digest match', async () => {
    const { controller, worker, store, input } = await fixture(1);
    const { plannerProvider: _provider, plannerAdapterRevision: _revision, ...oldPolicy } = input.manifest.routingPolicy;
    const historical = { ...input.manifest, routingPolicy: oldPolicy };
    const attempted = { ...input, manifest: historical, manifestDigest: await digestGeneralImageCohortManifest(historical) };
    expect(await controller.start(attempted as typeof input)).toBe(false);
    expect(worker.status).not.toHaveBeenCalled(); expect(worker.admitCohort).not.toHaveBeenCalled();
    expect(store.create).not.toHaveBeenCalled(); expect(store.reserveItem).not.toHaveBeenCalled();
    expect(runGeneralImageMethodItem).not.toHaveBeenCalled();
  });
  it('explains a storage quota refusal without exposing the raw error', async () => {
    const { controller, store, input } = await fixture();
    const failure = Object.assign(new Error('private database detail'), { name: 'GeneralImageCohortStoreError', reason: 'quota' });
    vi.mocked(store.create).mockRejectedValue(failure);
    expect(await controller.start(input)).toBe(false);
    expect(controller.getSnapshot().error).toContain('two saved sets');
    expect(controller.getSnapshot().error).not.toContain('private');
  });
  it('holds the queue until explicit Continue and then permits two items', async () => {
    const { controller, worker, input, ready } = await fixture();
    vi.mocked(runGeneralImageMethodItem).mockResolvedValue(ready);
    expect(await controller.start(input)).toBe(true);
    await vi.waitFor(() => expect(controller.getSnapshot().phase).toBe('held'));
    expect(runGeneralImageMethodItem).toHaveBeenCalledTimes(1);
    expect(await controller.continue()).toBe(true);
    await vi.waitFor(() => expect(controller.getSnapshot().phase).toBe('complete'));
    expect(worker.continueCohort).toHaveBeenCalledOnce();
    expect(runGeneralImageMethodItem).toHaveBeenCalledTimes(3);
  });
  it('fits an expert canary and eleven Luna reviews within a five dollar set allowance', async () => {
    const policy = { ...GENERAL_IMAGE_TEST_POLICY, 'expert-critic': { model: 'expert', maxCostMicrosPerCall: 410_000 } };
    const { controller, store, worker, input, ready } = await fixture(12, 5_000_000, policy);
    const reserve = vi.mocked(store.reserveItem).getMockImplementation()!;
    const commit = vi.mocked(store.commitItem).getMockImplementation()!;
    const held = new Map<string, number>();
    let peak = 0;
    vi.mocked(store.reserveItem).mockImplementation(async (entry, lease) => {
      const proposed = [...held.values()].reduce((sum, value) => sum + value, 0) + entry.budget.totalMicros;
      if (proposed > 5_000_000) throw new Error('Allowance exceeded.');
      held.set(entry.itemId, entry.budget.totalMicros);
      peak = Math.max(peak, proposed);
      return reserve(entry, lease);
    });
    vi.mocked(store.commitItem).mockImplementation(async (entry, lease) => {
      if (entry.state === 'ready') {
        expect(entry.stillAuthorized?.()).toBe(true);
        held.set(entry.itemId, entry.retainedBudget!.totalMicros);
      }
      return commit(entry, lease);
    });
    const actual = await vi.importActual<typeof import('./generalImageMethodItemRunner')>('./generalImageMethodItemRunner');
    const requirementsDigest = await digestGeneralImageCohortVisualRequirements(input.manifest.visualRequirements);
    vi.mocked(worker.admitItem).mockImplementation(async request => {
      const item = input.manifest.items.find(value => value.itemId === request.itemId)!;
      return { cohortId: request.cohortId, manifestDigest: request.manifestDigest, admissionId: request.admissionId, itemId: item.itemId, taskId: request.taskId, sourcePixelDigest: item.sourcePixelDigest, methodContentDigest: input.manifest.method.contentDigest, invocationDigest: item.invocationDigest, visualRequirementsDigest: requirementsDigest, budgets: input.manifest.budgets };
    });
    vi.mocked(worker.experiment).mockResolvedValue({ kind: 'candidate', pixels: ready.pixels, report: { summary: 'Changed', measurements: {} } });
    let canaryTurn = 0;
    vi.mocked(worker.propose).mockImplementation(async request => {
      const firstCanary = request.cohortBinding!.itemId === 'item-1' && canaryTurn++ === 0;
      const proposal = firstCanary ? { kind: 'inspect' as const, views: [{ assetId: 'candidate', rect: { x: 0, y: 0, width: 1, height: 1 } }] } : { kind: 'critique' as const, verdict: 'accept' as const, summary: 'Accepted.', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: [] };
      return { proposal, receipt: { taskId: request.taskId, intentEpoch: request.intentEpoch, policyId: request.routingPolicyId, route: request.routing.route, model: policy[request.routing.route].model, reservedMicros: policy[request.routing.route].maxCostMicrosPerCall, usage: null } };
    });
    vi.mocked(runGeneralImageMethodItem).mockImplementation(async (port, item) => actual.runGeneralImageMethodItem(port, { ...item,
      preview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
      previewCrop: async (pixels, assetId, role, rect) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==', crop: { ...rect, sourceWidth: pixels.width, sourceHeight: pixels.height } }),
    }));
    expect(await controller.start(input)).toBe(true);
    await vi.waitFor(() => expect(controller.getSnapshot().phase).toBe('held'));
    expect(await controller.continue()).toBe(true);
    await vi.waitFor(() => expect(controller.getSnapshot().phase).toBe('complete'));
    expect(held.size).toBe(12);
    expect([...held.values()].reduce((sum, value) => sum + value, 0)).toBe(1_051_000);
    expect(peak).toBeLessThanOrEqual(5_000_000);
    expect(controller.getSnapshot().snapshot?.items.every(item => item.state === 'ready')).toBe(true);
    expect(worker.propose).toHaveBeenCalledTimes(13);
    expect(vi.mocked(worker.propose).mock.calls.filter(call => call[0].routing.route === 'expert-critic')).toHaveLength(2);
  });
  it.each([
    { critic: 21_000, expert: 410_000, amounts: [21_000, 21_000, 21_000, 21_000, 410_000, 410_000], expected: 904_000 },
    { critic: 410_000, expert: 21_000, amounts: [410_000, 410_000, 410_000, 410_000, 410_000, 21_000], expected: 2_071_000 },
  ])('reserves the complete worst-case non-canary call sequence', async ({ critic, expert, amounts, expected }) => {
    const policy = { ...GENERAL_IMAGE_TEST_POLICY, critic: { model: 'routine', maxCostMicrosPerCall: critic }, 'expert-critic': { model: 'expert', maxCostMicrosPerCall: expert } };
    const { controller, store, input, ready } = await fixture(2, 20_000_000, policy);
    vi.mocked(runGeneralImageMethodItem).mockImplementation(async (_worker, item) => {
      for (const amount of item.item.itemId === 'item-1' ? [expert, expert] : amounts) {
        const call = await item.budget.reserve('model', amount);
        expect(call).not.toBeNull();
        await call!.dispatched();
      }
      return ready;
    });
    expect(await controller.start(input)).toBe(true);
    await vi.waitFor(() => expect(controller.getSnapshot().phase).toBe('held'));
    expect(await controller.continue()).toBe(true);
    await vi.waitFor(() => expect(controller.getSnapshot().phase).toBe('complete'));
    expect(vi.mocked(store.reserveItem).mock.calls[0]![0].budget.modelMicros).toBe(2 * expert);
    expect(vi.mocked(store.reserveItem).mock.calls[1]![0].budget.modelMicros).toBe(expected);
  });
  it('retains a failed dispatched call ceiling at terminal settlement', async () => {
    const { controller, store, input } = await fixture();
    vi.mocked(runGeneralImageMethodItem).mockImplementation(async (_worker, item) => {
      const call = await item.budget.reserve('model', 21_000);
      await call!.dispatched();
      return { status: 'needs-repair', taskId: item.taskId, reason: 'Rejected.', settlementEligible: true };
    });
    expect(await controller.start(input)).toBe(true);
    await vi.waitFor(() => expect(controller.getSnapshot().phase).toBe('failed'));
    expect(vi.mocked(store.commitItem).mock.calls[0]![0]).toMatchObject({ state: 'needs-repair', retainedBudget: { modelMicros: 21_000, imageMicros: 0, totalMicros: 21_000 } });
  });
  it('leaves the full reservation for an unresolved dispatched call', async () => {
    const { controller, store, input } = await fixture();
    vi.mocked(runGeneralImageMethodItem).mockImplementation(async (_worker, item) => {
      const call = await item.budget.reserve('model', 21_000);
      await call!.dispatched();
      return { status: 'unresolved', taskId: item.taskId, reason: 'Unknown outcome.' };
    });
    expect(await controller.start(input)).toBe(true);
    await vi.waitFor(() => expect(controller.getSnapshot().phase).toBe('failed'));
    const entry = vi.mocked(store.commitItem).mock.calls[0]![0];
    expect(entry.state).toBe('unresolved');
    expect(entry).not.toHaveProperty('retainedBudget');
  });
  it('retains exact candidate RGBA and a bounded result thumbnail', async () => {
    const { controller, store, input, ready } = await fixture();
    vi.mocked(runGeneralImageMethodItem).mockResolvedValue(ready);
    expect(await controller.start(input)).toBe(true);
    await vi.waitFor(() => expect(controller.getSnapshot().phase).toBe('held'));
    const committed = vi.mocked(store.commitItem).mock.calls[0]![0];
    const result = await decodeRgba8Png(new Uint8Array(await committed.resultPng!.arrayBuffer()));
    expect([...result.data]).toEqual([50, 40, 30, 2]);
    expect(committed.resultThumbnail?.type).toBe('image/png');
    await controller.stop();
  });
  it('does not dispatch the queue when the canary fails', async () => {
    const { controller, input } = await fixture();
    vi.mocked(runGeneralImageMethodItem).mockResolvedValue({ status: 'needs-repair', taskId: 'task-1', reason: 'No match.' });
    expect(await controller.start(input)).toBe(true);
    await vi.waitFor(() => expect(controller.getSnapshot().phase).toBe('failed'));
    expect(runGeneralImageMethodItem).toHaveBeenCalledTimes(1);
    expect(await controller.continue()).toBe(false);
  });
  it('revokes the final ready-commit authority while storage verification is pending', async () => {
    const { controller, store, input, ready } = await fixture();
    vi.mocked(runGeneralImageMethodItem).mockResolvedValue(ready);
    let permit: (() => boolean) | undefined;
    let release!: () => void;
    const original = vi.mocked(store.commitItem).getMockImplementation()!;
    vi.mocked(store.commitItem).mockImplementation(async (commit, lease) => {
      if (commit.state === 'ready') {
        permit = commit.stillAuthorized;
        await new Promise<void>(resolve => { release = resolve; });
        if (!permit?.()) throw new Error('Stale.');
      }
      return original(commit, lease);
    });
    expect(await controller.start(input)).toBe(true);
    await vi.waitFor(() => expect(permit).toBeDefined());
    expect(permit!()).toBe(true);
    await controller.stop();
    expect(permit!()).toBe(false);
    release();
    await vi.waitFor(() => expect(controller.getSnapshot().phase).toBe('stopped'));
  });
  it('does not let a slower old refresh hide a later accepted result', async () => {
    const { controller, store, input, ready } = await fixture();
    vi.mocked(runGeneralImageMethodItem).mockResolvedValue(ready);
    expect(await controller.start(input)).toBe(true);
    await vi.waitFor(() => expect(controller.getSnapshot().phase).toBe('held'));
    const read = vi.mocked(store.read);
    const original = read.getMockImplementation()!;
    let release!: () => void;
    let reads = 0;
    read.mockImplementation(async (...args) => {
      const captured = await original(...args);
      reads += 1;
      if (reads === 1) await new Promise<void>(resolve => { release = resolve; });
      return captured;
    });
    expect(await controller.continue()).toBe(true);
    await vi.waitFor(() => expect(reads).toBeGreaterThanOrEqual(2));
    release();
    await vi.waitFor(() => expect(controller.getSnapshot().phase).toBe('complete'));
    expect(controller.getSnapshot().snapshot?.items.map(item => item.state)).toEqual(['ready', 'ready', 'ready']);
  });
  it('runs two queued items concurrently and ignores results after Stop', async () => {
    const { controller, store, input, ready } = await fixture();
    const releases: ((value: typeof ready) => void)[] = [];
    let leaseReleased = false;
    store.withLease = async (_id, callback) => { try { return await callback({} as never); } finally { leaseReleased = true; } };
    vi.mocked(runGeneralImageMethodItem).mockResolvedValueOnce(ready).mockImplementation(() => new Promise(resolve => releases.push(resolve)));
    expect(await controller.start(input)).toBe(true);
    await vi.waitFor(() => expect(controller.getSnapshot().phase).toBe('held'));
    expect(await controller.continue()).toBe(true);
    await vi.waitFor(() => expect(releases).toHaveLength(2));
    await controller.stop();
    await vi.waitFor(() => expect(leaseReleased).toBe(true));
    releases.forEach(release => release(ready));
    await vi.waitFor(() => expect(controller.getSnapshot().phase).toBe('stopped'));
    expect(store.commitItem).toHaveBeenCalledTimes(1);
  });
  it('releases its lease on Stop even if source storage never responds', async () => {
    const { controller, store, input } = await fixture();
    let leaseReleased = false;
    store.withLease = async (_id, callback) => { try { return await callback({} as never); } finally { leaseReleased = true; } };
    let releaseSource!: (value: Blob) => void;
    vi.mocked(store.readSource).mockImplementation(() => new Promise(resolve => { releaseSource = resolve; }));
    expect(await controller.start(input)).toBe(true);
    await vi.waitFor(() => expect(store.readSource).toHaveBeenCalledOnce());
    await controller.stop();
    await vi.waitFor(() => expect(leaseReleased).toBe(true));
    expect(runGeneralImageMethodItem).not.toHaveBeenCalled();
    releaseSource(input.sources[0]!.sourcePng);
  });
  it('stops a held set without admitting the queued items', async () => {
    const { controller, worker, store, input, ready } = await fixture();
    vi.mocked(runGeneralImageMethodItem).mockResolvedValue(ready);
    expect(await controller.start(input)).toBe(true);
    await vi.waitFor(() => expect(controller.getSnapshot().phase).toBe('held'));
    await controller.stop();
    expect(controller.getSnapshot().phase).toBe('stopped');
    expect(worker.stopCohort).toHaveBeenCalledOnce();
    expect(store.stop).toHaveBeenCalledOnce();
    expect(runGeneralImageMethodItem).toHaveBeenCalledTimes(1);
  });
});
