import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { describe, expect, it, vi } from 'vitest';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_REPAIR_INPUT_SCHEMA } from '@/lib/automation/generalImage/repairInputTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageModelRequest, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import type { GeneralImageRegionResource } from '@/lib/automation/generalImage/regionTypes';
import { WorkingInputRegistry } from './workingInputRegistry';
import { reconstructWorkingInputReview } from './workingInputReview';

const px = (values: number[]) => encodeGeneralImagePixels(3, 1, new Uint8Array(values))!;
const source: GeneralImageAsset = { id: 'source', name: 'Original', role: 'source', ...px([10,20,30,255, 40,50,60,255, 70,80,90,255]) };
const mask: GeneralImageAsset = { id: 'mask', name: 'Permission', role: 'mask', ...px([0,0,0,255, 0,0,0,255, 0,0,0,0]) };
const candidate = px([10,20,30,255, 80,50,60,255, 70,80,90,255]);
const footprint = px([0,0,0,0, 0,0,0,255, 0,0,0,0]);
const imageService = { provider: 'image-test', model: 'image-model', maxCostMicrosPerCall: 10, executionRevision: 'fixed' };

async function run(verdict: 'accept' | 'revise', canonical = true, quality = false) {
  const registry = new WorkingInputRegistry({ taskId: 'task', source, mask, imageService, policy: GENERAL_IMAGE_TEST_POLICY, expiresAt: Date.now() + 600_000, isCurrent: epoch => epoch === 0 });
  const region: GeneralImageRegionResource = { id: 'region', taskId: 'task', intentEpoch: 0, sourceAssetId: 'source', sourceSha256: await sha256Bytes(decodeGeneralImagePixels(source)!), maskSha256: await sha256Bytes(new Uint8Array([0,255,0])), width: 3, height: 1, provenance: 'model', modelId: 'sam2.1-hiera-small', checkpointSha256: 'c'.repeat(64), version: 1, bounds: { x: 1, y: 0, width: 1, height: 1 }, coverage: 1 / 3, score: 0.9, scoreKind: 'predicted-iou', parentIds: [], overlayPreviewId: null, alpha8Base64: btoa(String.fromCharCode(0,255,0)) };
  let planning = 0; let actual: GeneralImageModelRequest | null = null; let emittedRepair = false; let plannerFeedback = '';
  let issuedAccepted = false; let issuedRevise = false; let sawPlannerOverlay = false;
  const worker: GeneralImageWorkerPort = {
    status: vi.fn<GeneralImageWorkerPort['status']>(async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'planner', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService, ...(quality ? { qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, ready: true } } : {}), repairInput: { version: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, ready: true }, workingInput: { version: 'general-image-working-input-v1', ready: true }, regionCapabilities: [{ modelId: region.modelId, checkpointSha256: region.checkpointSha256, scoreModes: [{ promptKind: 'geometric', scoreKind: 'predicted-iou' }] }] })),
    propose: vi.fn<GeneralImageWorkerPort['propose']>(async (request, signal) => {
      if (request.role === 'planner') {
        expect(await registry.useContext(request)).not.toBeNull();
        planning += 1;
        if (planning === 1) return generalImageTestTurn(request, { kind: 'region', operation: { kind: 'segment', sourceAssetId: 'source', modelId: region.modelId, prompt: { kind: 'geometric', foreground: [[1.5,0.5]], background: [], box: null } }, explanation: 'Find the object' });
        sawPlannerOverlay ||= request.previews.some(preview => preview.role === 'region');
        if (planning === 2) return generalImageTestTurn(request, { kind: 'experiment', program: 'change_middle_object', targetRegionId: region.id, explanation: 'Adjust the object', requirementIds: ['req-1'] });
        emittedRepair = request.repairInput?.sourceAssetId === 'REPAIR'; plannerFeedback = request.feedback;
        return generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Retain the reviewed result', unmet: ['Appearance'] });
      }
      actual = request;
      const turn = generalImageTestTurn(request, { kind: 'critique', verdict, summary: verdict === 'revise' ? 'Revise the object appearance' : 'Object accepted', issues: verdict === 'revise' ? ['Preserve its edge'] : [], metRequirementIds: verdict === 'accept' ? ['req-1'] : [], unmetRequirementIds: verdict === 'revise' ? ['req-1'] : [], ...(request.qualityEvidence ? { qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: request.qualityEvidence.viewSetDigest, findings: [{ requirementId: 'req-1', viewIds: request.qualityEvidence.views.map(view => view.viewId), bbox: { x: 0, y: 0, width: 1, height: 1 }, category: 'contact' as const, sourceObservation: 'The source contact is visible', candidateObservation: 'The same contact is preserved', origin: 'inherited' as const, disposition: 'nonissue' as const, severity: 'none' as const, confidence: 'high' as const, suggestedIntervention: 'none' as const }] } } : {}) });
      if (!canonical) return turn;
      // This is the same real reconstruction and registry admission that precede service model dispatch.
      expect(await reconstructWorkingInputReview(request, source, mask, candidate, () => true)).not.toBeNull();
      const pending = await registry.prepareReview(request, signal);
      expect(pending).not.toBeNull();
      const settled = registry.settleReviewOutcome(pending!.token, turn, signal);
      issuedAccepted = settled.workingAcceptedReview !== null; issuedRevise = settled.workingRepairReview !== null;
      return { ...turn, ...(settled.workingAcceptedReview ? { workingAcceptedReview: settled.workingAcceptedReview } : {}), ...(settled.workingRepairReview ? { workingRepairReview: settled.workingRepairReview } : {}) };
    }),
    region: vi.fn<NonNullable<GeneralImageWorkerPort['region']>>(async () => ({ regions: [region], outcome: { kind: 'alternatives', matchedCount: 1, returnedCount: 1, hasMore: false } })),
    experiment: vi.fn<GeneralImageWorkerPort['experiment']>(async (_request, signal) => {
      const output = canonical ? await registry.registerOutput({ kind: 'python', pixels: candidate, input: source, effectiveMask: footprint }, signal) : null;
      if (canonical) expect(output).not.toBeNull();
      return { kind: 'candidate', pixels: candidate, report: { summary: 'Adjusted object', measurements: {} }, ...(output ? { workingOutput: output } : {}) };
    }),
    imageEdit: vi.fn(), activateRepairInput: vi.fn(), cancel: vi.fn(async () => undefined),
  };
  const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn() }, { createTaskId: () => 'task' });
  await controller.start({ goal: 'Adjust the object appearance', assets: [source, mask], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: 20, maxModelCostMicros: 5_000_000 });
  const snapshot = controller.getSnapshot(); controller.dispose(); registry.revoke();
  return { request: actual!, issuedAccepted, issuedRevise, emittedRepair, plannerFeedback, sawPlannerOverlay, snapshot };
}

describe('regional controller output through canonical Node review', () => {
  it.each(['accept','revise'] as const)('admits the actual region candidate for %s with exact source/candidate previews only', async verdict => {
    const result = await run(verdict);
    expect(result.sawPlannerOverlay).toBe(true);
    expect(result.request.workingReview).toBeDefined();
    expect(result.request.previews.map(preview => preview.role)).toEqual(['source','candidate']);
    expect(result.request.regions).toBeUndefined(); expect(result.request.regionCapabilities).toBeUndefined(); expect(result.request.browserRegionMeasurement).toBeUndefined();
    expect(result.issuedAccepted).toBe(verdict === 'accept'); expect(result.issuedRevise).toBe(verdict === 'revise');
    expect(result.emittedRepair).toBe(verdict === 'revise');
    if (verdict === 'accept') expect(result.snapshot.incumbentCandidateId).toBe('candidate-1');
  });
  it('retains negotiated findings and exact context on the ordinary canonical candidate through the real Node seam', async () => {
    const result = await run('accept', true, true);
    expect(result.request.qualityEvidence?.views.map(view => view.role)).toEqual(['source','candidate']);
    expect(result.snapshot.candidates[0]?.qualityEvidence?.findings[0]).toMatchObject({ origin: 'inherited', disposition: 'nonissue' });
    expect(result.snapshot.candidates[0]?.qualityReviewContext?.viewSetDigest).toBe(result.request.qualityEvidence?.viewSetDigest);
    expect(result.issuedAccepted).toBe(true);
  });
  it('forwards retained diagnostics only for the actual shared repair preview within the existing feedback limit', async () => {
    const result = await run('revise', true, true);
    expect(result.plannerFeedback).toContain('nonissue'); expect(result.plannerFeedback).toContain('origin=inherited');
    expect(result.plannerFeedback).toContain('REPAIR candidate=candidate-1'); expect(result.plannerFeedback.length).toBeLessThanOrEqual(16_000);
    const legacy = await run('revise'); expect(legacy.plannerFeedback).not.toContain('source=');
  });
  it('retains actual regional evidence for a critic without canonical working-output lineage', async () => {
    const result = await run('revise', false);
    expect(result.request.workingReview).toBeUndefined(); expect(result.request.regions).toHaveLength(1);
    expect(result.request.browserRegionMeasurement).toBeDefined(); expect(result.request.previews.some(preview => preview.role === 'region')).toBe(true);
    expect(result.emittedRepair).toBe(false);
  });
});
