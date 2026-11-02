import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageModelRequest, type GeneralImagePixels, type GeneralImageProposal, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageExperimentRequest, parseGeneralImageModelRequest, parseGeneralImageRegionRequest } from '@/lib/automation/generalImage/protocol';
import type { GeneralImageRegionResource } from '@/lib/automation/generalImage/regionTypes';
import { WorkingInputRegistry } from './workingInputRegistry';
import { GeneralImageTaskRegionRegistry } from './taskRegionRegistry';
const px = (values: number[]) => encodeGeneralImagePixels(4, 1, new Uint8Array(values))!;
const source: GeneralImageAsset = { id: 'source', name: 'Original', role: 'source', ...px([10,20,30,255,40,50,60,255,0,0,0,255,70,80,90,0]) };
const mask: GeneralImageAsset = { id: 'mask', name: 'Permission', role: 'mask', ...px([0,0,0,0,0,0,0,255,0,0,0,255,0,0,0,0]) };
const current = px([10,20,30,255,110,50,60,255,20,150,30,255,70,80,90,0]);
const final = px([10,20,30,255,110,50,60,255,180,30,30,255,70,80,90,0]);
const service = { provider: 'image-test', model: 'image', executionRevision: 'fixed', maxCostMicrosPerCall: 10 };
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
async function fixture(options: Readonly<{ localParent?: boolean; retry?: boolean; missingProof?: boolean; capability?: boolean; leaveOpen?: boolean; invalidPixels?: GeneralImagePixels; actions?: readonly GeneralImageProposal[] }> = {}) {
  let live = true, planned = false, generated = false, stage = 0, executions = 0;
  const critics: GeneralImageModelRequest[] = [], samInputs: GeneralImageAsset[] = [];
  const working = new WorkingInputRegistry({ taskId: 'task', source, mask, imageService: options.localParent ? null : service, policy: GENERAL_IMAGE_TEST_POLICY, expiresAt: Date.now() + 600_000, isCurrent: epoch => live && epoch === 0 });
  const regions = new GeneralImageTaskRegionRegistry('task', [source, mask]); regions.useIntentEpoch(0);
  const regionModel = { modelId: 'sam2.1-hiera-small', checkpointSha256: 'a'.repeat(64), scoreModes: [{ promptKind: 'geometric' as const, scoreKind: 'predicted-iou' as const }] };
  const geometric = { kind: 'geometric' as const, foreground: [[0.625,0.5] as const], background: [], box: null };
  const actions: readonly GeneralImageProposal[] = options.actions ?? [
    { kind: 'region', operation: { kind: 'segment', sourceAssetId: 'CURRENT', modelId: regionModel.modelId, prompt: geometric }, explanation: 'Find the generated planter' },
    { kind: 'experiment', input: 'CURRENT', targetRegionId: 'planter', program: 'regional', explanation: 'Recolor the generated planter', requirementIds: ['req-1','req-2','req-3'] },
    ...(options.retry ? [{ kind: 'region' as const, operation: { kind: 'refine' as const, regionId: 'planter', prompt: geometric }, explanation: 'Refine the same accepted planter' }, { kind: 'experiment' as const, input: 'CURRENT' as const, targetRegionId: 'refined', program: 'regional-retry', explanation: 'Try a different recolor', requirementIds: ['req-1','req-2','req-3'] }] : []),
  ];
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const, provider: 'openai', model: 'planner', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: options.localParent ? null : service, workingInput: { version: 'general-image-working-input-v1' as const, ready: true }, currentRegionInput: { version: 'general-image-current-region-input-v1' as const, ready: options.capability !== false }, continuationReview: { version: 'general-image-continuation-review-v1' as const, ready: true }, nativeAdjustmentStep: { version: 'general-image-native-adjustment-step-v1' as const, executionRevision: 'native-adjustment-continuation-v1' as const, ready: true }, generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true }, regionCapabilities: [regionModel] })),
    propose: vi.fn<GeneralImageWorkerPort['propose']>(async (request, signal) => {
      expect(parseGeneralImageModelRequest(request)).not.toBeNull();
      if (request.role === 'planner') {
        if (request.intentEpoch > 0) return generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Direction changed', unmet: ['Planter'] });
        expect(await working.useContext(request)).not.toBeNull();
        if (!planned) { planned = true; return generalImageTestTurn(request, { kind: 'plan', requirements: ['Keep the accepted wall', 'Recolor the new planter', 'Preserve the chair', ...(options.leaveOpen ? ['Finish the path'] : [])], summary: 'Generate then recolor' }); }
        if (!generated) { generated = true; return generalImageTestTurn(request, options.localParent ? { kind: 'experiment', program: 'seed', explanation: 'Create a working result', requirementIds: ['req-1','req-3'] } : { kind: 'image-edit', sourceAssetId: 'source', maskAssetId: 'mask', prompt: 'Add wall and planter', explanation: 'Generate a working scene', requirementIds: ['req-1','req-3'] }); }
        if (options.capability !== false) { expect(request.currentRegionInput?.ready).toBe(true); expect(request.previews.some(preview => preview.assetId === 'CURRENT' && preview.role === 'candidate')).toBe(true); }
        return generalImageTestTurn(request, actions[stage++] ?? { kind: 'finish', outcome: 'partial', summary: 'No more work', unmet: ['Planter'] });
      }
      critics.push(request); const prepared = await working.prepareReview(request, signal); expect(prepared).not.toBeNull();
      const initial = critics.length === 1, revise = !initial && options.retry && executions === 1;
      const turn = generalImageTestTurn(request, { kind: 'critique', verdict: revise ? 'revise' : 'accept', summary: revise ? 'Try another red' : 'Checked', issues: revise ? ['Planter tone needs repair'] : [], metRequirementIds: initial || revise ? ['req-1','req-3'] : ['req-1','req-2','req-3'], unmetRequirementIds: [...(initial || revise ? ['req-2'] : []), ...(options.leaveOpen ? ['req-4'] : [])] });
      const settled = working.settleReviewOutcome(prepared!.token, turn, signal);
      return { ...turn, ...(settled.workingAcceptedReview ? { workingAcceptedReview: settled.workingAcceptedReview } : {}) };
    }),
    imageEdit: vi.fn<GeneralImageWorkerPort['imageEdit']>(async (_request, signal) => ({ pixels: current, workingOutput: (await working.registerOutput({ kind: 'image-service', pixels: current, input: source, effectiveMask: mask }, signal))!, summary: 'Generated wall and planter', measurements: {}, chargedMicros: 10, costStatus: 'reported' })),
    region: vi.fn<NonNullable<GeneralImageWorkerPort['region']>>(async (request, signal) => {
      expect(parseGeneralImageRegionRequest(request)).not.toBeNull();
      const resolved = request.currentRegionInput ? await working.resolveCurrentRegionInput(request.currentRegionInput, request.taskId, request.intentEpoch, signal) : null;
      if (request.currentRegionInput) expect(resolved).not.toBeNull(); const selected = resolved?.source ?? source; samInputs.push(selected);
      let result: GeneralImageRegionResource;
      if (request.operation.kind === 'derive') result = regions.derive(request.operation, undefined, resolved?.witness);
      else {
        if (request.operation.kind === 'refine') expect(regions.reserveRefine(request.operation.regionId, resolved?.witness)).toBe(true);
        const alpha = new Uint8Array([255,0,255,0]);
        const resource: GeneralImageRegionResource = { id: request.operation.kind === 'refine' ? 'refined' : selected.id === 'CURRENT' ? 'planter' : 'original-region', taskId: 'task', intentEpoch: 0, sourceAssetId: selected.id, sourceSha256: sha(decodeGeneralImagePixels(selected)!), maskSha256: sha(alpha), width: 4, height: 1, provenance: 'model', modelId: regionModel.modelId, checkpointSha256: regionModel.checkpointSha256, version: 1, bounds: { x: 0, y: 0, width: 3, height: 1 }, coverage: 0.5, parentIds: request.operation.kind === 'refine' ? [request.operation.regionId] : [], overlayPreviewId: null, score: 1, scoreKind: 'predicted-iou', alpha8Base64: Buffer.from(alpha).toString('base64') };
        result = regions.admitNative([resource], undefined, 4, resolved?.witness)[0]!;
      }
      return { regions: [result], outcome: { kind: request.operation.kind === 'derive' ? 'derived' : 'alternatives', matchedCount: 1, returnedCount: 1, hasMore: false } };
    }),
    experiment: vi.fn<GeneralImageWorkerPort['experiment']>(async (request, signal) => {
      expect(parseGeneralImageExperimentRequest(request)).not.toBeNull();
      if (!request.currentRegionInput) return { kind: 'candidate', pixels: current, workingOutput: (await working.registerOutput({ kind: 'python', pixels: current, input: source, effectiveMask: mask }, signal))!, report: { summary: 'Working scene', measurements: {} } };
      const consumed = await working.consumeCurrentRegion(request, regions, signal); expect(consumed).not.toBeNull(); expect(consumed!.pixels).toEqual(current);
      expect(request.assets).toEqual([source, mask]); expect(decodeGeneralImagePixels(consumed!.effectiveMask!)!).toEqual(new Uint8Array([0,0,0,0,0,0,0,0,0,0,0,255,0,0,0,0]));
      executions += 1; const pixels = executions === 1 ? final : px([10,20,30,255,110,50,60,255,181,30,30,255,70,80,90,0]);
      const workingOutput = await working.registerOutput({ kind: 'python', pixels, input: consumed!.pixels, effectiveMask: consumed!.effectiveMask, inputToken: consumed!.token }, signal); expect(workingOutput).not.toBeNull();
      return { kind: 'candidate', pixels: options.invalidPixels ?? pixels, ...(options.missingProof ? {} : { workingOutput: workingOutput! }), report: { summary: 'Planter recolored', measurements: {} } };
    }),
    cancel: vi.fn(async () => { live = false; working.revoke(); }),
  };
  const canvas = { capture: vi.fn(), publish: vi.fn(), stageComposition: vi.fn(), stageNativeAdjustmentStep: vi.fn() };
  const controller = createGeneralImageTaskController(worker, canvas, { createTaskId: () => 'task' });
  const start = () => controller.start({ goal: 'Create a nook then recolor its planter', assets: [source, mask], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: options.localParent ? 0 : 10, maxModelCostMicros: 8_000_000 });
  return { worker, working, regions, controller, critics, samInputs, canvas, start };
}
describe('actual accepted CURRENT region controller and private registries', () => {
  it.each([false, true])('segments the generated object and edits CURRENT with local parent=%s', async localParent => {
    const f = await fixture({ localParent }); await f.start(); await f.controller.proceed();
    expect(f.samInputs.map(input => input.rgbaBase64)).toEqual([current.rgbaBase64]); expect(f.samInputs[0]!.rgbaBase64).not.toBe(source.rgbaBase64);
    expect(f.controller.getSnapshot().candidates.at(-1)).toMatchObject({ review: 'accepted', pixels: final });
    expect(f.critics.at(-1)?.continuationReview?.parent).toEqual(current); expect(f.critics.at(-1)?.routing.route).toBe(localParent ? 'critic' : 'expert-critic');
    expect(f.controller.getSnapshot().imageCostMicros).toBe(localParent ? 0 : 10); f.controller.dispose();
  });
  it('reuses and refines the same accepted CURRENT handle after a rejected regional operation renews selection', async () => {
    const f = await fixture({ retry: true }); await f.start(); await f.controller.proceed();
    expect(f.worker.region).toHaveBeenCalledTimes(2); expect(f.worker.experiment).toHaveBeenCalledTimes(2);
    const inputs = vi.mocked(f.worker.experiment).mock.calls.map(([request]) => request.currentRegionInput!); expect(inputs[1]!.selectionRevision).toBeGreaterThan(inputs[0]!.selectionRevision); expect(inputs[1]!.outputId).toBe(inputs[0]!.outputId);
    expect(f.controller.getSnapshot().candidates.at(-1)?.review).toBe('accepted'); f.controller.dispose();
  });
  it('holds a result with missing required parent registration unreviewed without original-only fallback', async () => {
    const f = await fixture({ missingProof: true }); await f.start(); await f.controller.proceed(); expect(f.critics).toHaveLength(1);
    expect(f.controller.getSnapshot().phase).toBe('partial'); expect(f.controller.getSnapshot().candidates.at(-1)?.review).toBe('unreviewed'); f.controller.dispose();
  });
  it('does not dispatch CURRENT segmentation to an unsupported peer', async () => {
    const f = await fixture({ capability: false }); await f.start(); await f.controller.proceed(); expect(f.worker.region).not.toHaveBeenCalled(); expect(f.worker.experiment).not.toHaveBeenCalled(); f.controller.dispose();
  });
  it('refuses mixed source algebra and a CURRENT experiment on an ORIGINAL region before dispatch', async () => {
    const segment = (sourceAssetId: string): GeneralImageProposal => ({ kind: 'region', operation: { kind: 'segment', sourceAssetId, modelId: 'sam2.1-hiera-small', prompt: { kind: 'geometric', foreground: [[0.625,0.5]], background: [], box: null } }, explanation: 'Find a region' });
    const f = await fixture({ actions: [segment('source'), segment('CURRENT'), { kind: 'region', operation: { kind: 'derive', operation: 'union', regionIds: ['original-region','planter'] }, explanation: 'Try mixed operands' }, { kind: 'experiment', input: 'CURRENT', targetRegionId: 'original-region', program: 'wrong-base', explanation: 'Try wrong provenance' }, { kind: 'experiment', input: 'CURRENT', targetRegionId: 'planter', program: 'regional', explanation: 'Use the actual current region' }] });
    await f.start(); await f.controller.proceed(); expect(f.worker.region).toHaveBeenCalledTimes(2); expect(f.worker.experiment).toHaveBeenCalledOnce(); expect(f.controller.getSnapshot().candidates.at(-1)?.review).toBe('accepted'); f.controller.dispose();
  });
  it.each(['ordinary', 'image', 'compose', 'native'] as const)('keeps CURRENT handles out of the %s ORIGINAL consumer', async mode => {
    const segment: GeneralImageProposal = { kind: 'region', operation: { kind: 'segment', sourceAssetId: 'CURRENT', modelId: 'sam2.1-hiera-small', prompt: { kind: 'geometric', foreground: [[0.625,0.5]], background: [], box: null } }, explanation: 'Locate the planter' };
    const adjustment = { kind: 'masked-adjustment' as const, regionId: 'planter', adjustment: 'brightness-contrast' as const, values: { brightness: 0.1, contrast: 0 }, name: 'Brightness' };
    const action: GeneralImageProposal = mode === 'ordinary' ? { kind: 'experiment', targetRegionId: 'planter', program: 'wrong', explanation: 'Original default' } : mode === 'image' ? { kind: 'image-edit', targetRegionId: 'planter', sourceAssetId: 'source', maskAssetId: 'mask', prompt: 'Wrong source', explanation: 'Original image edit' } : mode === 'compose' ? { kind: 'compose', plan: adjustment, explanation: 'Original native composition' } : { kind: 'native-adjustment-step', base: 'ORIGINAL', operations: [adjustment], explanation: 'Original native adjustment' };
    const f = await fixture({ actions: [segment, action] }); await f.start(); await f.controller.proceed();
    expect(f.worker.experiment).not.toHaveBeenCalled(); expect(f.worker.imageEdit).toHaveBeenCalledOnce(); expect(f.canvas.stageComposition).not.toHaveBeenCalled(); expect(f.canvas.stageNativeAdjustmentStep).not.toHaveBeenCalled(); f.controller.dispose();
  });
  it('uses an existing CURRENT handle after the shared region-operation allowance is exhausted', async () => {
    const segment: GeneralImageProposal = { kind: 'region', operation: { kind: 'segment', sourceAssetId: 'CURRENT', modelId: 'sam2.1-hiera-small', prompt: { kind: 'geometric', foreground: [[0.625,0.5]], background: [], box: null } }, explanation: 'Locate the planter' };
    const derives: GeneralImageProposal[] = Array.from({ length: 7 }, () => ({ kind: 'region', operation: { kind: 'derive', operation: 'invert', regionIds: ['planter'] }, explanation: 'Derive a current mask' }));
    const f = await fixture({ actions: [segment, ...derives, { kind: 'experiment', input: 'CURRENT', targetRegionId: 'planter', program: 'regional', explanation: 'Use the retained handle' }] }); await f.start(); await f.controller.proceed();
    expect(f.worker.region).toHaveBeenCalledTimes(8); expect(f.worker.experiment).toHaveBeenCalledOnce(); const last = vi.mocked(f.worker.propose).mock.calls.filter(([request]) => request.role === 'planner').at(-1)![0]; expect(last.remainingRegionOperations).toBe(0); expect(last.currentRegionInput?.ready).toBe(true); expect(f.controller.getSnapshot().candidates.at(-1)?.review).toBe('accepted'); f.controller.dispose();
  });
  it('does not admit CURRENT regions returned after the task direction changes', async () => {
    const f = await fixture(); await f.start(); let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; }); const actual = vi.mocked(f.worker.region!).getMockImplementation()!;
    vi.mocked(f.worker.region!).mockImplementation(async (...args) => { const result = await actual(...args); await gate; return result; }); const work = f.controller.proceed(); await vi.waitFor(() => expect(f.samInputs).toHaveLength(1)); expect(f.controller.steer('Use another color')).toBe('queued'); release(); await work;
    expect(f.worker.experiment).not.toHaveBeenCalled(); expect(f.controller.getSnapshot().regions ?? []).toHaveLength(0); f.controller.dispose();
  });
  it('retires stale CURRENT handles when a new accepted incumbent is selected', async () => {
    const segment: GeneralImageProposal = { kind: 'region', operation: { kind: 'segment', sourceAssetId: 'CURRENT', modelId: 'sam2.1-hiera-small', prompt: { kind: 'geometric', foreground: [[0.625,0.5]], background: [], box: null } }, explanation: 'Locate the planter' };
    const edit: GeneralImageProposal = { kind: 'experiment', input: 'CURRENT', targetRegionId: 'planter', program: 'regional', explanation: 'Recolor' };
    const f = await fixture({ leaveOpen: true, actions: [segment, edit, edit] }); await f.start(); await f.controller.proceed(); expect(f.controller.getSnapshot().incumbentCandidateId).toBe('candidate-2'); await f.controller.proceed();
    expect(f.worker.experiment).toHaveBeenCalledOnce(); expect(f.controller.getSnapshot().regions).toEqual([]); f.controller.dispose();
  });
  it.each([px([10,20,30,255,40,50,60,255,180,30,30,255,70,80,90,0]), px([11,20,30,255,110,50,60,255,180,30,30,255,70,80,90,0]), px([10,20,30,255,110,50,60,255,180,30,30,254,70,80,90,0])])('independently refuses lost accepted context, protected color or original alpha changes', async invalidPixels => {
    const f = await fixture({ invalidPixels }); await f.start(); await f.controller.proceed(); expect(f.worker.experiment).toHaveBeenCalledOnce(); expect(f.critics).toHaveLength(1); expect(f.controller.getSnapshot().candidates).toHaveLength(1); f.controller.dispose();
  });
  it.each(['SAM', 'Python'] as const)('ignores a late %s result after Stop', async point => {
    const f = await fixture(); await f.start(); let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
    if (point === 'SAM') { const actual = vi.mocked(f.worker.region!).getMockImplementation()!; vi.mocked(f.worker.region!).mockImplementation(async (...args) => { const result = await actual(...args); await gate; return result; }); }
    else { const actual = vi.mocked(f.worker.experiment).getMockImplementation()!; vi.mocked(f.worker.experiment).mockImplementation(async (...args) => { const result = await actual(...args); await gate; return result; }); }
    const work = f.controller.proceed(); await vi.waitFor(() => expect(point === 'SAM' ? f.worker.region : f.worker.experiment).toHaveBeenCalledOnce()); f.controller.stop(); release(); await work;
    expect(f.controller.getSnapshot().phase).toBe('stopped'); expect(f.controller.getSnapshot().candidates).toHaveLength(1); if (point === 'SAM') expect(f.worker.experiment).not.toHaveBeenCalled(); f.controller.dispose();
  });
});
