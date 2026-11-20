import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { describe, expect, it, vi } from 'vitest';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { GeneralImageContinuationReviews } from '@/automationRuntime/generalImage/generalImageContinuationReview';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageModelRequest, type GeneralImageModelTurnResult, type GeneralImagePixels, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA } from '@/lib/automation/generalImage/localRepairInputTypes';
import { GENERAL_IMAGE_REPAIR_INPUT_SCHEMA } from '@/lib/automation/generalImage/repairInputTypes';
import { GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA } from '@/lib/automation/generalImage/continuationReviewTypes';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageExperimentRequest, parseGeneralImageModelRequest } from '@/lib/automation/generalImage/protocol';
import { sha256Bytes } from '@/lib/automation/core/digest';
import type { GeneralImageRegionResource } from '@/lib/automation/generalImage/regionTypes';
import { WorkingInputRegistry } from './workingInputRegistry';
const px = (values: number[]) => encodeGeneralImagePixels(3, 1, new Uint8Array(values))!;
const originalPixels = px([1,2,3,255,4,5,6,255,7,8,9,255]);
const source: GeneralImageAsset = { id: 'source', name: 'Original', role: 'source', ...originalPixels };
const mask: GeneralImageAsset = { id: 'mask', name: 'Permission', role: 'mask', ...px([0,0,0,0,0,0,0,255,0,0,0,255]) };
const footprint = px([0,0,0,0,0,0,0,255,0,0,0,0]);
const parentPixels = px([1,2,3,255,20,5,6,255,7,8,9,255]);
const proposalPixels = px([1,2,3,255,40,5,6,255,7,8,9,255]);
const finalPixels = px([1,2,3,255,60,5,6,255,7,8,9,255]);
const service = { provider: 'image-test', model: 'image-model', maxCostMicrosPerCall: 10, executionRevision: 'fixed' };
const smallInputs = { source, mask, footprint, proposalPixels };
async function fixture(registered: boolean, options: Readonly<{ generic?: boolean; missingProof?: boolean; invalidPixels?: GeneralImagePixels; expertReady?: boolean; allowance?: number; inspect?: boolean; descendant?: boolean; fillerCount?: number; refreshWithoutImageService?: boolean; observationFirst?: boolean; evidenceOnly?: boolean; parentEvidenceCapacity?: boolean; passingGate?: boolean; throw409OnSecondCritic?: boolean }> = {}) {
  const evidenceBytes = Uint8Array.from({ length: 4096 }, (_, index) => [1, 2, 3, 255][index % 4]!);
  const evidenceProposal = evidenceBytes.slice(); evidenceProposal[4] = 40;
  const evidenceMask = Uint8Array.from({ length: 4096 }, (_, index) => index === 7 ? 255 : 0);
  const source = options.evidenceOnly ? { ...smallInputs.source, ...encodeGeneralImagePixels(1024, 1, evidenceBytes)! } : smallInputs.source;
  const mask = options.evidenceOnly ? { ...smallInputs.mask, ...encodeGeneralImagePixels(1024, 1, evidenceMask)! } : smallInputs.mask;
  const footprint = options.evidenceOnly ? encodeGeneralImagePixels(1024, 1, evidenceMask)! : smallInputs.footprint;
  const proposalPixels = options.evidenceOnly ? encodeGeneralImagePixels(1024, 1, evidenceProposal)! : smallInputs.proposalPixels;
  let live = true; let planned = false; let segmented = false; let ordinary = false; let generated = false; let integrated = false; let integrations = 0; let fillers = 0; let fillerReview = false; let inspected = false; let statusReads = 0; let observed = false; let reviewInspections = 0;
  const registry = new WorkingInputRegistry({ taskId: 'task', source, mask, imageService: service, policy: GENERAL_IMAGE_TEST_POLICY, expiresAt: Date.now() + 600_000, isCurrent: epoch => live && epoch === 0 });
  const critics: GeneralImageModelRequest[] = [];
  const alpha = new Uint8Array(source.width); alpha[1] = 255;
  const region: GeneralImageRegionResource = { id: 'region', taskId: 'task', intentEpoch: 0, sourceAssetId: 'source', sourceSha256: await sha256Bytes(decodeGeneralImagePixels(source)!), maskSha256: await sha256Bytes(alpha), width: source.width, height: 1, provenance: 'model', modelId: 'sam3.1-multiplex', checkpointSha256: 'c'.repeat(64), version: 1, bounds: { x: 1, y: 0, width: 1, height: 1 }, coverage: 1 / source.width, score: 0.9, scoreKind: 'predicted-iou', parentIds: [], overlayPreviewId: null, alpha8Base64: btoa(String.fromCharCode(...alpha)) };
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => { statusReads += 1; return ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const, provider: 'openai', model: 'planner', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, ...(options.evidenceOnly ? { qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, ready: true } } : {}), imageService: options.refreshWithoutImageService && statusReads >= 3 ? null : service, workingInput: { version: 'general-image-working-input-v1' as const, ready: true }, repairInput: { version: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, ready: !(options.refreshWithoutImageService && statusReads >= 3) }, localRepairInput: { version: GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA, ready: true }, continuationReview: { version: GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA, ready: true }, generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: options.expertReady !== false }, regionCapabilities: [{ modelId: region.modelId, checkpointSha256: region.checkpointSha256, scoreModes: [{ promptKind: 'geometric' as const, scoreKind: 'predicted-iou' as const }] }] }); }),
    propose: vi.fn<GeneralImageWorkerPort['propose']>(async (request, signal) => {
      expect(parseGeneralImageModelRequest(request)).not.toBeNull();
      if (request.role === 'planner') {
        if (request.intentEpoch > 0) return generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Direction changed', unmet: ['Appearance'] });
        expect(await registry.useContext(request)).not.toBeNull();
        if (!planned) { planned = true; return generalImageTestTurn(request, { kind: 'plan', requirements: ['Improve appearance', 'Preserve the scene'], summary: 'Repair locally' }); }
        if (!segmented) { segmented = true; return generalImageTestTurn(request, { kind: 'region', operation: { kind: 'segment', sourceAssetId: 'source', modelId: region.modelId, prompt: { kind: 'geometric', foreground: [[1.5,0.5]], background: [], box: null } }, explanation: 'Locate the edit' }); }
        if ((registered || options.generic) && !ordinary) { ordinary = true; return generalImageTestTurn(request, { kind: 'experiment', program: 'ordinary', targetRegionId: 'region', explanation: 'Initial local edit', requirementIds: ['req-1','req-2'] }); }
        if (options.generic) {
          expect(request.localRepairInput).toMatchObject({ sourceAssetId: 'REPAIR', parentAssetId: 'source', verdict: 'revise' });
          return generalImageTestTurn(request, { kind: 'experiment', input: 'repair-integration', maskRegionIds: ['region'], program: 'integrate-python', explanation: 'Refine the reviewed Python candidate with SAM mask', requirementIds: ['req-1','req-2'] });
        }
        if (!generated) { generated = true; return generalImageTestTurn(request, { kind: 'image-edit', sourceAssetId: registered ? options.refreshWithoutImageService ? 'CURRENT' : 'REPAIR' : 'source', maskAssetId: 'mask', ...(registered ? {} : { targetRegionId: 'region' }), prompt: 'Improve appearance', explanation: 'Generate a proposal', requirementIds: ['req-1','req-2'] }); }
        if (options.refreshWithoutImageService && statusReads < 3 && !integrated) return generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Retain the proposal for later repair', unmet: ['Appearance'] });
        if (options.evidenceOnly) return generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Retain the reviewed proposal', unmet: ['Appearance'] });
        if (fillers < (options.fillerCount ?? 0)) { fillers += 1; return generalImageTestTurn(request, { kind: 'experiment', program: `filler-${fillers}`, explanation: 'Try another local result', requirementIds: ['req-1','req-2'] }); }
        if (integrated && (!options.descendant || integrations >= 2) || !request.localRepairInput) return generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'No more work', unmet: ['Appearance'] });
        expect(request.imageServicesAllowed).toBe(false);
        expect(request.localRepairInput.parentAssetId).toBe(registered ? 'REPAIR_PARENT' : 'source');
        if (registered) expect(request.previews.some(preview => preview.assetId === 'REPAIR_PARENT' && preview.role === 'reference')).toBe(true);
        if (options.inspect && registered && !inspected) { inspected = true; return generalImageTestTurn(request, { kind: 'inspect', views: [{ assetId: 'REPAIR_PARENT', rect: { x: 1, y: 0, width: 1, height: 1 } }] }); }
        return generalImageTestTurn(request, { kind: 'experiment', input: 'repair-integration', program: 'integrate', explanation: 'Integrate the reviewed proposal', requirementIds: ['req-1','req-2'] });
      }
      critics.push(request);
      if (options.throw409OnSecondCritic && critics.length === 2) {
        throw new Error('The local image worker refused the request (409 working-input-unavailable).');
      }
      const prepared = await registry.prepareReview(request, signal);
      if (!prepared) {
        throw new Error('The local image worker refused the request (409 working-input-unavailable).');
      }
      if (options.evidenceOnly && reviewInspections < 2) {
        const index = reviewInspections++; const x = [320, 640][index]!; const views = index === 1 ? [{ assetId: 'candidate-1', rect: { x, y: 0, width: 1, height: 1 } }] : ['source', 'candidate-1'].map(assetId => ({ assetId, rect: { x, y: 0, width: 1, height: 1 } }));
        const inspected = generalImageTestTurn(request, { kind: 'inspect', views }); registry.settleReviewOutcome(prepared!.token, inspected, signal); return inspected;
      }
      if (options.parentEvidenceCapacity && integrated && request.remainingInspections > 0) {
        const rects = reviewInspections++ === 0 ? [{ x: 0, y: 0, width: 1, height: 1 }, { x: 1, y: 0, width: 1, height: 1 }] : [{ x: 2, y: 0, width: 1, height: 1 }, { x: 0, y: 0, width: 2, height: 1 }];
        const inspected = generalImageTestTurn(request, { kind: 'inspect', views: rects.map(rect => ({ assetId: 'candidate-2', rect })) }); registry.settleReviewOutcome(prepared!.token, inspected, signal); return inspected;
      }
      const accepted = options.refreshWithoutImageService && !generated || integrated && (!options.descendant || integrations >= 2);
      const rejected = fillerReview; fillerReview = false;
      let turn: GeneralImageModelTurnResult = generalImageTestTurn(request, { kind: 'critique', verdict: rejected ? 'reject' : accepted ? 'accept' : 'revise', summary: accepted ? 'Improved' : 'Improve appearance', issues: accepted ? [] : ['The middle object needs repair'], metRequirementIds: accepted ? options.refreshWithoutImageService && !generated ? ['req-2'] : ['req-1','req-2'] : rejected ? [] : ['req-2'], unmetRequirementIds: accepted ? options.refreshWithoutImageService && !generated ? ['req-1'] : [] : rejected ? ['req-1','req-2'] : ['req-1'] });
      if (options.evidenceOnly && turn.proposal.kind === 'critique') {
        const quality = request.qualityEvidence!;
        const first = quality.views.filter(view => view.kind === 'native-detail' && view.sourceRect?.x === 0); const second = quality.views.filter(view => view.kind === 'native-detail' && view.sourceRect?.x === 320);
        expect(first.map(view => view.role)).toEqual(['source', 'candidate']); expect(second.map(view => view.role)).toEqual(['source', 'candidate']);
        turn = { ...turn, proposal: { ...turn.proposal, qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: quality.viewSetDigest, findings: [
          { requirementId: 'req-1', viewIds: first.map(view => view.viewId), bbox: { x: 1 / 1024, y: 0, width: 1 / 1024, height: 1 }, category: 'texture', sourceObservation: 'The edited pixel has a muted red value', candidateObservation: 'The edited pixel has a different red value', origin: 'introduced', disposition: 'defect', severity: 'minor', confidence: 'high', suggestedIntervention: 'local-compositing' },
          { requirementId: 'req-2', viewIds: second.map(view => view.viewId), bbox: { x: 320 / 1024, y: 0, width: 1 / 1024, height: 1 }, category: 'texture', sourceObservation: 'The inspected pixel has the original color', candidateObservation: 'The inspected pixel retains that color', origin: 'inherited', disposition: 'nonissue', severity: 'none', confidence: 'high', suggestedIntervention: 'none' },
        ] } } };
      }
      const settled = registry.settleReviewOutcome(prepared!.token, turn, signal);
      return { ...turn, ...(settled.workingAcceptedReview ? { workingAcceptedReview: settled.workingAcceptedReview } : {}), ...(request.repairReviewVersion === GENERAL_IMAGE_REPAIR_INPUT_SCHEMA && settled.workingRepairReview ? { workingRepairReview: settled.workingRepairReview } : {}) };
    }),
    region: vi.fn(async () => ({ regions: [region], outcome: { kind: 'alternatives' as const, matchedCount: 1, returnedCount: 1, hasMore: false } })),
    activateWorkingInput: vi.fn<NonNullable<GeneralImageWorkerPort['activateWorkingInput']>>(async (request, signal) => { const value = await registry.activate(request, signal); expect(value).not.toBeNull(); return value!; }),
    activateRepairInput: vi.fn<NonNullable<GeneralImageWorkerPort['activateRepairInput']>>(async (request, signal) => { const value = await registry.activateRepair(request, signal); expect(value).not.toBeNull(); return value!; }),
    activateLocalRepairInput: vi.fn<NonNullable<GeneralImageWorkerPort['activateLocalRepairInput']>>(async (request, signal) => { const value = await registry.activateLocalRepair(request, signal); expect(value).not.toBeNull(); return value!; }),
    imageEdit: vi.fn<GeneralImageWorkerPort['imageEdit']>(async (request, signal) => {
      const consumed = request.repairInput ? await registry.consumeRepair(request, signal) : request.workingInput ? await registry.consume(request, signal) : null;
      if (registered) expect(consumed).not.toBeNull();
      const workingOutput = await registry.registerOutput({ kind: 'image-service', pixels: proposalPixels, input: consumed?.pixels ?? source, effectiveMask: options.refreshWithoutImageService ? mask : footprint, ...(consumed ? { inputToken: consumed.token } : {}) }, signal); expect(workingOutput).not.toBeNull();
      return { pixels: proposalPixels, workingOutput: workingOutput!, summary: 'Proposal', measurements: {}, chargedMicros: 10, costStatus: 'reported' as const };
    }),
    experiment: vi.fn<GeneralImageWorkerPort['experiment']>(async (request, signal) => {
      expect(parseGeneralImageExperimentRequest(request)).not.toBeNull();
      if (!request.localRepairInput) { fillerReview = request.program.startsWith('filler-'); const pixels = fillerReview ? px([1,2,3,255,20+fillers,5,6,255,7,8,9,255]) : parentPixels; const workingOutput = await registry.registerOutput({ kind: 'python', pixels, input: source, effectiveMask: footprint }, signal); return { kind: 'candidate' as const, pixels, workingOutput: workingOutput!, report: { summary: 'Initial result', measurements: {} } }; }
      const observing = options.observationFirst && !observed;
      if (!observing) { integrated = true; integrations += 1; }
      expect(request.assets).toEqual([source, mask]); expect(request.assets.some(asset => asset.id === 'previous-candidate')).toBe(false);
      expect(request.localRepairInput.parent).toEqual(registered ? { kind: 'registered-parent', outputId: critics[0]!.workingReview!.outputId, pixels: parentPixels } : { kind: 'original' });
      const consumed = await registry.consumeLocalRepair(request, signal); expect(consumed).not.toBeNull();
      expect(consumed!.proposal).toEqual(options.generic ? parentPixels : integrations <= 1 ? proposalPixels : finalPixels); expect(consumed!.pixels).toEqual(registered ? parentPixels : originalPixels);
      if (observing) { observed = true; registry.discardInput(consumed!.token); expect(await registry.consumeLocalRepair(request, signal)).toBeNull(); return { kind: 'observation' as const, report: { summary: 'Measured the reviewed pair without rendering', measurements: {} } }; }
      const pixels = integrations === 1 ? finalPixels : px([1,2,3,255,80,5,6,255,7,8,9,255]);
      const workingOutput = await registry.registerOutput({ kind: 'python', pixels, input: consumed!.pixels, effectiveMask: consumed!.effectiveMask, inputToken: consumed!.token }, signal); expect(workingOutput).not.toBeNull();
      return { kind: 'candidate' as const, pixels: options.invalidPixels ?? pixels, ...(options.missingProof ? {} : { workingOutput: workingOutput! }), report: { summary: 'Integrated result', measurements: {} } };
    }),
    cancel: vi.fn(async () => { live = false; registry.revoke(); }),
  };
  const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn() }, {
    createTaskId: () => 'task',
    ...(options.passingGate ? { deliveryPolicy: { gate: () => ({ pass: true, failures: [], measured: ['product-hue'] }), gateVetoesAccept: true } } : {}),
  });
  const start = () => controller.start({ goal: 'Improve appearance while preserving the scene', assets: [source, mask], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: 10, maxModelCostMicros: options.allowance ?? 8_000_000 });
  return { worker, registry, controller, start, critics };
}
describe('actual host and private registry local repair integration', () => {
  it.each([false, true])('runs the reviewed pair with registered parent=%s through private issuance and expert final review', async registered => {
    const f = await fixture(registered, { inspect: registered }); await f.start();
    expect(f.worker.activateLocalRepairInput).toHaveBeenCalledOnce(); expect(f.worker.imageEdit).toHaveBeenCalledOnce();
    expect(f.critics.at(-1)?.routing).toEqual({ route: 'expert-critic', reason: 'generative-review' });
    expect(f.critics.at(-1)?.continuationReview?.parent).toEqual(registered ? parentPixels : originalPixels);
    expect(f.critics.at(-1)?.continuationReview?.parentOutputId).toBe(registered ? f.critics[0]!.workingReview!.outputId : 'source');
    expect(f.controller.getSnapshot()).toMatchObject({ phase: 'ready', imageCostMicros: 10 });
    expect(f.controller.getSnapshot().candidates.at(-1)).toMatchObject({ review: 'accepted', pixels: finalPixels });
    if (registered) expect(f.controller.getSnapshot().inspections).toBe(1);
    f.controller.dispose();
  });
  it('retains actual earlier matched pairs when a later critic request names only the candidate', async () => {
    const f = await fixture(false, { evidenceOnly: true }); await f.start();
    const final = f.critics.at(-1)!; expect(f.critics).toHaveLength(3);
    expect(final.previews.filter(preview => preview.crop).map(preview => [preview.assetId, preview.crop!.x])).toEqual([['source', 0], ['candidate-1', 0], ['source', 320], ['candidate-1', 320], ['candidate-1', 640], ['source', 640]]);
    expect(final.previews).toHaveLength(8); expect(f.controller.getSnapshot().inspections).toBe(2);
    expect(f.controller.getSnapshot().candidates[0]?.qualityEvidence?.findings.map(finding => finding.viewIds)).toEqual([['quality-view-2', 'quality-view-3'], ['quality-view-4', 'quality-view-5']]);
    expect(f.controller.getSnapshot().candidates[0]?.review).toBe('revise'); expect(f.worker.experiment).not.toHaveBeenCalled(); f.controller.dispose();
  });
  it('finishes canonical continuation review before candidate-only details exceed parent context headroom', async () => {
    const f = await fixture(false, { parentEvidenceCapacity: true }); await f.start();
    const reviews = f.critics.slice(1); expect(reviews.map(request => request.remainingInspections)).toEqual([2, 1, 0]);
    const final = reviews.at(-1)!; expect(final.previews.filter(preview => preview.crop)).toHaveLength(4); expect(final.previews).toHaveLength(6);
    expect(final.continuationReview?.parentOutputId).toBe('source'); expect(f.controller.getSnapshot().inspections).toBe(2);
    expect(f.controller.getSnapshot().candidates.at(-1)?.review).toBe('accepted'); f.controller.dispose();
  });
  it('issues a fresh one-use activation for the same reviewed pair after a local observation', async () => {
    const f = await fixture(false, { observationFirst: true }); await f.start();
    const calls = vi.mocked(f.worker.experiment).mock.calls.map(([request]) => request);
    expect(calls).toHaveLength(2); expect(f.worker.activateLocalRepairInput).toHaveBeenCalledTimes(2);
    const first = calls[0]!.localRepairInput!; const second = calls[1]!.localRepairInput!;
    expect(second.pixels).toEqual(first.pixels); expect(second.parent).toEqual(first.parent);
    expect(second.selectionRevision).toBeGreaterThan(first.selectionRevision); expect(second.activationId).not.toBe(first.activationId);
    expect(await f.registry.consumeLocalRepair(calls[0]!, new AbortController().signal)).toBeNull();
    expect(f.controller.getSnapshot().candidates.at(-1)).toMatchObject({ review: 'accepted', pixels: finalPixels });
    expect(f.worker.imageEdit).toHaveBeenCalledOnce(); f.controller.dispose();
  });
  it('retains issued integration ancestry across a fresh canonical REVISE without admitting ordinary Python', async () => {
    const f = await fixture(false, { descendant: true }); await f.start();
    expect(f.worker.activateLocalRepairInput).toHaveBeenCalledTimes(2); expect(f.worker.experiment).toHaveBeenCalledTimes(2);
    expect(f.critics).toHaveLength(3); expect(f.critics.slice(1).every(request => request.routing.reason === 'generative-review' && request.continuationReview?.parentOutputId === 'source')).toBe(true);
    expect(f.controller.getSnapshot().candidates.at(-1)?.review).toBe('accepted'); f.controller.dispose();
  });
  it('negotiates canonical REVISE receipts for issued descendants after a same-task status refresh loses the fresh image recipient', async () => {
    const f = await fixture(true, { descendant: true, refreshWithoutImageService: true });
    await f.start(); expect(f.controller.getSnapshot().incumbentCandidateId).toBe('candidate-1');
    await f.controller.proceed(); expect(f.worker.imageEdit).toHaveBeenCalledOnce(); expect(f.controller.getSnapshot()).toMatchObject({ phase: 'partial', incumbentCandidateId: 'candidate-1' });
    await f.controller.proceed();
    expect(f.worker.status).toHaveBeenCalledTimes(3); expect(f.worker.activateLocalRepairInput).toHaveBeenCalledTimes(2);
    const issuedReviews = f.critics.slice(2); expect(issuedReviews).toHaveLength(2); expect(issuedReviews.every(request => request.repairReviewVersion === GENERAL_IMAGE_REPAIR_INPUT_SCHEMA && request.routing.reason === 'generative-review')).toBe(true);
    expect(f.controller.getSnapshot().candidates.at(-1)?.review).toBe('accepted'); expect(f.worker.imageEdit).toHaveBeenCalledOnce(); f.controller.dispose();
  });
  it('releases a disposable candidate before local dispatch while borrowing the exact parent and proposal inside six slots', async () => {
    const f = await fixture(true, { fillerCount: 4 }); const actual = vi.mocked(f.worker.experiment).getMockImplementation()!;
    vi.mocked(f.worker.experiment).mockImplementation(async (...args) => { if (args[0].localRepairInput) { const entries = f.controller.getSnapshot().candidates; expect(entries).toHaveLength(5); expect(entries.some(candidate => candidate.pixels.rgbaBase64 === parentPixels.rgbaBase64)).toBe(true); expect(entries.some(candidate => candidate.pixels.rgbaBase64 === proposalPixels.rgbaBase64)).toBe(true); } return actual(...args); });
    await f.start(); expect(f.worker.activateLocalRepairInput).toHaveBeenCalledOnce(); expect(f.controller.getSnapshot().candidates).toHaveLength(6); expect(f.controller.getSnapshot().candidates.at(-1)?.review).toBe('accepted'); f.controller.dispose();
  });
  it('admits source-rooted Python candidates as local repair parents and forwards maskRegionIds alongside repair-integration', async () => {
    const f = await fixture(false, { generic: true }); await f.start();
    expect(f.worker.activateLocalRepairInput).toHaveBeenCalledOnce();
    expect(f.worker.experiment).toHaveBeenCalledTimes(2);
    const repairCall = vi.mocked(f.worker.experiment).mock.calls[1]![0];
    expect(repairCall.localRepairInput?.parent).toEqual({ kind: 'original' });
    expect(repairCall.maskRegionIds).toEqual(['region']);
    expect(f.worker.imageEdit).not.toHaveBeenCalled();
    expect(f.controller.getSnapshot()).toMatchObject({ phase: 'ready', imageCostMicros: 0 });
    expect(f.controller.getSnapshot().candidates.at(-1)).toMatchObject({ review: 'accepted', pixels: finalPixels });
    f.controller.dispose();
  });
  it('leaves a returned integration without a required registered proof unreviewed and partial', async () => {
    const f = await fixture(true, { missingProof: true }); await f.start(); expect(f.critics).toHaveLength(2); expect(f.controller.getSnapshot().phase).toBe('partial'); expect(f.controller.getSnapshot().candidates.at(-1)?.review).toBe('unreviewed'); f.controller.dispose();
  });
  it.each([px([1,2,3,255,60,5,6,255,70,8,9,255]), px([1,2,3,255,60,5,6,254,7,8,9,255])])('rejects parent-exterior or alpha changes before candidate admission', async invalidPixels => {
    const f = await fixture(true, { invalidPixels }); await f.start(); expect(f.critics).toHaveLength(2); expect(f.controller.getSnapshot().candidates).toHaveLength(2); f.controller.dispose();
  });
  it('refuses final-review capacity before local activation or dispatch', async () => {
    const f = await fixture(false, { allowance: 214_000 });
    await f.start(); expect(f.worker.imageEdit).toHaveBeenCalledOnce(); expect(f.critics).toHaveLength(1); expect(f.worker.activateLocalRepairInput).not.toHaveBeenCalled(); expect(f.worker.experiment).not.toHaveBeenCalled(); f.controller.dispose();
  });
  it('refuses exhausted review pixel/candidate capacity before activation', async () => {
    const f = await fixture(false); const spy = vi.spyOn(GeneralImageContinuationReviews.prototype, 'canCapture').mockReturnValue(false);
    try { await f.start(); expect(f.worker.activateLocalRepairInput).not.toHaveBeenCalled(); expect(f.worker.experiment).not.toHaveBeenCalled(); } finally { spy.mockRestore(); f.controller.dispose(); }
  });
  it('refuses a local activation whose task intent changes while awaiting the worker', async () => {
    const f = await fixture(true); let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
    const actual = vi.mocked(f.worker.activateLocalRepairInput!).getMockImplementation()!;
    vi.mocked(f.worker.activateLocalRepairInput!).mockImplementation(async (...args) => { const value = await actual(...args); await gate; return value; });
    const work = f.start(); await vi.waitFor(() => expect(f.worker.activateLocalRepairInput).toHaveBeenCalledOnce()); expect(f.controller.steer('Change the direction')).toBe('queued'); release(); await work;
    expect(vi.mocked(f.worker.experiment).mock.calls.every(([request]) => request.localRepairInput === undefined)).toBe(true); expect(f.controller.getSnapshot().candidates).toHaveLength(2); f.controller.dispose();
  });
  it.each(['activation', 'experiment'] as const)('does not admit a late result after Stop during %s', async point => {
    const f = await fixture(false); let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
    if (point === 'activation') { const actual = vi.mocked(f.worker.activateLocalRepairInput!).getMockImplementation()!; vi.mocked(f.worker.activateLocalRepairInput!).mockImplementation(async (...args) => { const result = await actual(...args); await gate; return result; }); }
    else { const actual = vi.mocked(f.worker.experiment).getMockImplementation()!; vi.mocked(f.worker.experiment).mockImplementation(async (...args) => { const result = await actual(...args); await gate; return result; }); }
    const work = f.start(); await vi.waitFor(() => expect(point === 'activation' ? f.worker.activateLocalRepairInput : f.worker.experiment).toHaveBeenCalledOnce()); const stopped = f.controller.stop(); release(); await Promise.all([work, stopped]);
    expect(f.controller.getSnapshot()).toMatchObject({ phase: 'stopped', candidates: [expect.objectContaining({ pixels: proposalPixels })] }); expect(f.critics).toHaveLength(1); if (point === 'activation') expect(f.worker.experiment).not.toHaveBeenCalled(); f.controller.dispose();
  });
  it('routes a local-repair-input review to expert-critic even when deliveryGate passes cleanly (no 409 working-input-unavailable)', async () => {
    const f = await fixture(false, { passingGate: true });
    await f.start();
    expect(f.worker.activateLocalRepairInput).toHaveBeenCalledOnce();
    expect(f.worker.imageEdit).toHaveBeenCalledOnce();
    // IE1 passed the clean gate so its initial review may use routine critic, while the local-repair-input child
    // requires expert-critic under the worker's reviewed-local-integration lineage contract.
    expect(f.critics[0]?.routing).toEqual({ route: 'critic', reason: 'critic' });
    expect(f.critics.at(-1)?.routing).toEqual({ route: 'expert-critic', reason: 'generative-review' });
    expect(f.controller.getSnapshot()).toMatchObject({ phase: 'ready', terminalReason: 'accepted' });
    expect(f.controller.getSnapshot().candidates.at(-1)).toMatchObject({ review: 'accepted', pixels: finalPixels });
    f.controller.dispose();
  });
  it('never delivers an unreviewed candidate when the worker refuses a critic review with 409 working-input-unavailable', async () => {
    const f = await fixture(false, { passingGate: true, throw409OnSecondCritic: true });
    await f.start();
    const snap = f.controller.getSnapshot();
    expect(snap.phase).toBe('partial');
    expect(snap.candidates.at(-1)?.review).toBe('unreviewed');
    expect(snap.selectedCandidateId).not.toBe(snap.candidates.at(-1)?.id);
    expect(snap.delivery).toBeNull();
    f.controller.dispose();
  });

  it('refuses unmix_overlay_text(mode="auto") repair experiments after a successful image edit on overlay-text tasks and allows mode="plates" with base_rgba', async () => {
    const f = await fixture(false);
    const originalPropose = vi.mocked(f.worker.propose).getMockImplementation()!;
    let repairProposals = 0;
    const repairFeedbacks: string[] = [];
    vi.mocked(f.worker.propose).mockImplementation(async (request, signal) => {
      if (request.role === 'planner' && request.localRepairInput) {
        repairProposals += 1;
        repairFeedbacks.push(request.feedback);
        if (repairProposals === 1) {
          return generalImageTestTurn(request, {
            kind: 'experiment',
            input: 'repair-integration',
            program: "def edit(images, context):\n    r = unmix_overlay_text(images['source'], images['mask'][..., 3] > 0, mode='auto')\n    return {'pixels': r['pixels'], 'summary': 'bad', 'measurements': {}}",
            explanation: 'Attempt auto unmix over edited result.',
            requirementIds: ['req-1'],
          });
        }
        return generalImageTestTurn(request, {
          kind: 'experiment',
          input: 'repair-integration',
          program: "def edit(images, context):\n    r = unmix_overlay_text(images['source'], images['mask'][..., 3] > 0, mode='plates', base_rgba=images['REPAIR'])\n    return {'pixels': r['pixels'], 'summary': 'plates ok', 'measurements': {}}",
          explanation: 'Composite recovered plates onto edited result.',
          requirementIds: ['req-1'],
        });
      }
      return originalPropose(request, signal);
    });
    await f.controller.start({
      goal: 'Remove the red promotional text. Keep the mailbox unchanged.',
      assets: [source, mask],
      binding: { documentId: 'doc', revision: 1, generation: 1 },
      sourceKey: null,
      sharePreviews: true,
      maxImageCostMicros: 10,
      maxModelCostMicros: 8_000_000,
    });
    expect(repairProposals).toBe(2);
    expect(repairFeedbacks[1]).toContain('mode="plates"');
    expect(f.worker.experiment).toHaveBeenCalledOnce();
    expect(vi.mocked(f.worker.experiment).mock.calls[0]![0].program).toContain("mode='plates'");
    expect(f.controller.getSnapshot()).toMatchObject({ phase: 'ready', terminalReason: 'accepted' });
    f.controller.dispose();
  });
});
