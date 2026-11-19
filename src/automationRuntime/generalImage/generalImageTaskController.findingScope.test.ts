import { describe, expect, it, vi } from 'vitest';
import { parseGeneralImageServiceRequest } from '@/lib/automation/generalImage/protocol';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { digestGeneralImageImageServiceContext } from '@/lib/automation/generalImage/imageServiceContext';
import { digestGeneralImageWorkingScope } from '@/lib/automation/generalImage/workingInputProtocol';
import { GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, type GeneralImageRepairActivationRequest } from '@/lib/automation/generalImage/repairInputTypes';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageInspectionRect, type GeneralImageModelRequest, type GeneralImagePixels, type GeneralImageProposal, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, type GeneralImageQualityBox, type GeneralImageQualityFinding } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import type { GeneralImageRegionResource } from '@/lib/automation/generalImage/regionTypes';
import type { GeneralImageWorkingOutputProof } from '@/lib/automation/generalImage/workingInputTypes';
import { generalImageRectContains } from './generalImageCriticEvidence';
import { withSimulatedWholePhotoClick } from '@/test/generalImageWholePhotoTestHelper';
import { createGeneralImageTaskController as createRawGeneralImageTaskController } from './generalImageTaskController';
const createGeneralImageTaskController: typeof createRawGeneralImageTaskController = (...args) => withSimulatedWholePhotoClick(createRawGeneralImageTaskController(...args));

// The finding-scoped footprint (lane L2) arrives on the repair activation; this lane reads it defensively, so the test attaches it here.
const scoped = vi.hoisted(() => ({ scope: null as null | Readonly<{ citedBoxes: readonly GeneralImageInspectionRect[]; unreachable: readonly number[]; bounds: GeneralImageInspectionRect | null }> }));
vi.mock('./generalImageRepairInput', async importOriginal => {
  const actual = await importOriginal<typeof import('./generalImageRepairInput')>();
  return { ...actual, activateGeneralImageRepairSelection: async (input: Parameters<typeof actual.activateGeneralImageRepairSelection>[0]) => {
    const selection = await actual.activateGeneralImageRepairSelection(input);
    return selection && scoped.scope ? Object.freeze({ ...selection, findingScope: scoped.scope }) : selection;
  } };
});

const px = (values: readonly number[]) => encodeGeneralImagePixels(3, 1, new Uint8Array(values))!;
const source: GeneralImageAsset = { id: 'source', name: 'Original', role: 'source', ...px([1,2,3,255, 4,5,6,255, 7,8,9,255]) };
const mask: GeneralImageAsset = { id: 'mask', name: 'Permission', role: 'mask', ...px([0,0,0,0, 0,0,0,255, 0,0,0,255]) };
const first = px([1,2,3,255, 40,50,60,255, 7,8,9,255]);
const second = px([1,2,3,255, 45,50,60,255, 7,8,9,255]);
const narrow = px([0,0,0,0, 0,0,0,255, 0,0,0,0]);
const service = { provider: 'image-test', model: 'image-model', maxCostMicrosPerCall: 10, executionRevision: 'fixed' };
const NO_CHANGE = 'The image edit returned no visible change inside its target; change the prompt, the target or the tool.';

/** One local result reviewed revise with a repair receipt, then one REPAIR image edit; the planner finishes after any image call or refusal. */
async function repairFixture(options: Readonly<{ noOp?: boolean }> = {}) {
  let planner: GeneralImageModelRequest; let sequence = 0; let plannerStep = 0;
  const outputs = new Map<string, GeneralImageWorkingOutputProof>();
  const sourceSha256 = await sha256Bytes(decodeGeneralImagePixels(source)!); const protectionMaskSha256 = await sha256Bytes(decodeGeneralImagePixels(mask)!); const effectiveMaskSha256 = await sha256Bytes(decodeGeneralImagePixels(narrow)!); const serviceContextDigest = await digestGeneralImageImageServiceContext(service);
  const region: GeneralImageRegionResource = { id: 'region', taskId: 'task', intentEpoch: 0, sourceAssetId: 'source', sourceSha256, maskSha256: await sha256Bytes(new Uint8Array([0,255,0])), width: 3, height: 1, provenance: 'model', modelId: 'sam3.1-multiplex', checkpointSha256: 'c'.repeat(64), version: 1, bounds: { x: 1, y: 0, width: 1, height: 1 }, coverage: 1 / 3, score: 0.9, scoreKind: 'predicted-iou', parentIds: [], overlayPreviewId: null, alpha8Base64: btoa(String.fromCharCode(0,255,0)) };
  async function output(pixels: GeneralImagePixels, kind: 'python' | 'image-service', regional = true) {
    const proof: GeneralImageWorkingOutputProof = { version: 'general-image-working-input-v1', taskId: planner.taskId, intentEpoch: planner.intentEpoch, outputId: `output-${++sequence}`, kind, sourceSha256, protectionMaskSha256, scopeDigest: await digestGeneralImageWorkingScope({ taskId: planner.taskId, intentEpoch: planner.intentEpoch, width: 3, height: 1, sourceSha256, protectionMaskSha256, serviceContextDigest, goal: planner.goal, userDirections: planner.userDirections, requirements: planner.requirements.map(({ id, text, proof }) => ({ id, text, ...(proof ? { proof } : {}) })) }), serviceContextDigest, width: 3, height: 1, candidatePixelDigest: await sha256Bytes(decodeGeneralImagePixels(pixels)!), candidatePngDigest: 'b'.repeat(64), effectiveMaskSha256: regional ? effectiveMaskSha256 : protectionMaskSha256 };
    outputs.set(proof.outputId, proof); return proof;
  }
  const planners: GeneralImageModelRequest[] = [], critics: GeneralImageModelRequest[] = [];
  const worker: GeneralImageWorkerPort = {
    status: vi.fn<GeneralImageWorkerPort['status']>(async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'planner', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: service, repairInput: { version: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, ready: true }, generativeReview: { version: 'general-image-generative-review-v1', executionRevision: 'direct-expert-generative-review-v1', ready: true }, regionCapabilities: [{ modelId: region.modelId, checkpointSha256: region.checkpointSha256, scoreModes: [{ promptKind: 'geometric', scoreKind: 'predicted-iou' }] }] })),
    propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
      if (request.role === 'planner') {
        planner = request; planners.push(request);
        if (plannerStep++ === 0) return generalImageTestTurn(request, { kind: 'plan', requirements: ['Preserve identity', 'Fix appearance'], summary: 'A bounded repair' });
        if (plannerStep === 2) return generalImageTestTurn(request, { kind: 'region', operation: { kind: 'segment', sourceAssetId: 'source', modelId: region.modelId, prompt: { kind: 'geometric', foreground: [[1.5,0.5]], background: [], box: null } }, explanation: 'Find the object' });
        if (plannerStep === 3) return generalImageTestTurn(request, { kind: 'experiment', program: 'first', targetRegionId: region.id, explanation: 'First edit', requirementIds: ['req-1','req-2'] });
        if (plannerStep > 4) return generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'No accepted improvement', unmet: ['Appearance'] });
        return generalImageTestTurn(request, { kind: 'image-edit', prompt: 'Fix the cited rim', sourceAssetId: 'REPAIR', maskAssetId: 'mask', explanation: 'Bounded repair', requirementIds: ['req-1','req-2'] });
      }
      critics.push(request);
      const proof = outputs.get(request.workingReview!.outputId)!;
      if (proof.kind === 'python') {
        const turn = generalImageTestTurn(request, { kind: 'critique', verdict: 'revise', summary: 'Preserve the shape; fix appearance', issues: ['The middle object looks wrong'], metRequirementIds: ['req-1'], unmetRequirementIds: ['req-2'] });
        return { ...turn, workingRepairReview: { version: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, purpose: 'reviewed-repair', verdict: 'revise', taskId: request.taskId, intentEpoch: request.intentEpoch, outputId: proof.outputId, reviseReviewId: 'revise', reviewSequence: 1, scopeDigest: proof.scopeDigest, candidatePixelDigest: proof.candidatePixelDigest, candidatePngDigest: proof.candidatePngDigest, effectiveMaskSha256: proof.effectiveMaskSha256, reviewInputDigest: 'd'.repeat(64), routingPolicyId: request.routingPolicyId, route: turn.receipt.route === 'expert-critic' ? 'expert-critic' : 'critic', model: turn.receipt.model, summary: turn.proposal.kind === 'critique' ? turn.proposal.summary : '', issues: ['The middle object looks wrong'], metRequirementIds: ['req-1'], unmetRequirementIds: ['req-2'] } };
      }
      return generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'Repaired', issues: [], metRequirementIds: ['req-1','req-2'], unmetRequirementIds: [] });
    }),
    region: vi.fn<NonNullable<GeneralImageWorkerPort['region']>>(async () => ({ regions: [region], outcome: { kind: 'alternatives', matchedCount: 1, returnedCount: 1, hasMore: false } })),
    experiment: vi.fn<GeneralImageWorkerPort['experiment']>(async request => ({ kind: 'candidate', pixels: first, workingOutput: await output(first, 'python', request.targetRegionId !== undefined), report: { summary: 'First edit', measurements: {} } })),
    activateRepairInput: vi.fn(async (request: GeneralImageRepairActivationRequest) => ({ ...request, activationId: 'repair-activation', candidatePixelDigest: outputs.get(request.outputId)!.candidatePixelDigest, candidatePngDigest: outputs.get(request.outputId)!.candidatePngDigest, expiresAt: Date.now() + 60_000 })),
    imageEdit: vi.fn<GeneralImageWorkerPort['imageEdit']>(async () => { const pixels = options.noOp ? first : second; return { pixels, workingOutput: await output(pixels, 'image-service'), summary: 'Repair', measurements: {}, chargedMicros: 10, costStatus: 'reported' }; }), cancel: vi.fn(async () => undefined),
  };
  const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn() }, { createTaskId: () => 'task', createPreview: async (image, assetId, role) => ({ assetId, role, width: image.width, height: image.height, dataUrl: 'data:image/png;base64,AA==' }) });
  const start = () => controller.start({ goal: 'Repair appearance', assets: [source, mask], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: 20, maxModelCostMicros: 5_000_000 });
  return { worker, controller, start, planners, critics };
}

describe('finding-scoped REPAIR dispatch', () => {
  it('refuses a REPAIR whose footprint cannot reach a cited box before any reservation or image call (s04 leg)', async () => {
    scoped.scope = { citedBoxes: [{ x: 1, y: 0, width: 1, height: 1 }, { x: 2, y: 0, width: 1, height: 1 }], unreachable: [1], bounds: { x: 1, y: 0, width: 1, height: 1 } };
    try {
      const f = await repairFixture(); await f.start();
      expect(f.worker.activateRepairInput).toHaveBeenCalledOnce();
      expect(f.worker.imageEdit).not.toHaveBeenCalled();
      expect(f.controller.getSnapshot().imageCostMicros).toBe(0);
      const feedback = f.planners.at(-1)!.feedback;
      expect(feedback).toContain('the cited box at x 2, y 0, 1×1 px'); expect(feedback).not.toContain('the cited box at x 1');
      expect(feedback).toContain('footprint bounds x 1, y 0, 1×1 px'); expect(feedback).toContain('targetRegionId');
      f.controller.dispose();
    } finally { scoped.scope = null; }
  });
  it('sends the cited boxes as target rects when every box is reachable', async () => {
    const citedBoxes = [{ x: 1, y: 0, width: 1, height: 1 }];
    scoped.scope = { citedBoxes, unreachable: [], bounds: { x: 1, y: 0, width: 1, height: 1 } };
    try {
      const f = await repairFixture(); await f.start();
      expect(f.worker.imageEdit).toHaveBeenCalledOnce();
      const request = vi.mocked(f.worker.imageEdit).mock.calls[0]![0];
      expect(request.targetRects).toEqual(citedBoxes); expect(parseGeneralImageServiceRequest(request)?.targetRects).toEqual(citedBoxes);
      f.controller.dispose();
    } finally { scoped.scope = null; }
  });
  it('omits target rects from a REPAIR without a finding scope', async () => {
    const f = await repairFixture(); await f.start();
    expect(vi.mocked(f.worker.imageEdit).mock.calls[0]![0]).not.toHaveProperty('targetRects');
    f.controller.dispose();
  });
  it('rejects a REPAIR result identical to its input locally, with no critic call and planner feedback', async () => {
    const f = await repairFixture({ noOp: true }); await f.start();
    expect(f.worker.imageEdit).toHaveBeenCalledOnce();
    expect(f.critics).toHaveLength(1);
    expect(f.planners.at(-1)!.feedback).toContain(NO_CHANGE);
    f.controller.dispose();
  });
});

// ── Host-attached crops of earlier findings ──
const W = 600, H = 400;
const image = (value: number) => { const bytes = new Uint8Array(W * H * 4).fill(255); for (let i = 0; i < bytes.length; i += 4) bytes[i] = (i / 4) % W < 300 ? 40 : value; return encodeGeneralImagePixels(W, H, bytes)!; };
const bigSource: GeneralImageAsset = { id: 'source', name: 'Original', role: 'source', ...image(200) };
// Five open findings for four automatic slots: the nearby ones share union rects of at most 512 px, so every box is covered.
const boxes: readonly GeneralImageQualityBox[] = [{ x: 0.02, y: 0.05, width: 0.05, height: 0.05 }, { x: 0.85, y: 0.1, width: 0.1, height: 0.1 }, { x: 0.3, y: 0.1, width: 0.05, height: 0.05 }, { x: 0.45, y: 0.85, width: 0.08, height: 0.1 }, { x: 0.7, y: 0.4, width: 0.05, height: 0.05 }];
const severities = ['minor', 'major', 'minor', 'minor', 'minor'] as const;
const priorFinding = (bbox: GeneralImageQualityBox, viewIds: readonly string[], severity: GeneralImageQualityFinding['severity']): GeneralImageQualityFinding => ({ requirementId: 'req-1', viewIds, bbox, category: 'matte-edge', sourceObservation: 'Clean edge.', candidateObservation: 'Pale rim.', origin: 'introduced', disposition: 'defect', severity, confidence: 'high', suggestedIntervention: 'bounded-image-repair' });
describe('first critic turn evidence', () => {
  it('attaches native source and candidate crops containing every open prior finding, and lists the findings', async () => {
    const critics: GeneralImageModelRequest[] = []; let edits = 0;
    const edit: GeneralImageProposal = { kind: 'image-edit', prompt: 'Improve appearance', sourceAssetId: 'source', maskAssetId: null, explanation: 'One image result' };
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const, provider: 'openai', model: 'planner', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: { provider: 'image', model: 'generation', maxCostMicrosPerCall: 10, executionRevision: 'fixed' }, generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true }, qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, ready: true } })),
      propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
        if (request.role === 'planner') return generalImageTestTurn(request, edits < 2 ? edit : { kind: 'finish', outcome: 'partial', summary: 'Done.', unmet: [] });
        critics.push(request);
        const viewIds = request.qualityEvidence!.views.filter(view => view.kind === 'individual-full').map(view => view.viewId).slice(0, 2);
        return generalImageTestTurn(request, { kind: 'critique', verdict: 'revise', summary: 'Rims remain', issues: ['Rims remain'], qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: request.qualityEvidence!.viewSetDigest, findings: critics.length === 1 ? boxes.map((box, index) => priorFinding(box, viewIds, severities[index]!)) : [] } });
      }),
      experiment: vi.fn(), cancel: vi.fn(async () => undefined),
      imageEdit: vi.fn(async () => ({ pixels: image(200 - 20 * ++edits), summary: 'Edited', measurements: {}, chargedMicros: 10, costStatus: 'reported' as const })),
    };
    const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn() });
    await controller.start({ goal: 'Improve appearance', assets: [bigSource], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: 100, maxModelCostMicros: 10_000_000 });
    expect(critics.length).toBeGreaterThanOrEqual(2);
    expect(critics[0]).not.toHaveProperty('priorOpenFindings');
    const second = critics[1]!;
    expect(second.priorOpenFindings).toEqual(boxes.map((bbox, index) => ({ bbox, severity: severities[index], category: 'matte-edge' })));
    const crops = second.previews.filter(preview => preview.crop && preview.width === preview.crop.width && preview.height === preview.crop.height);
    for (const bbox of boxes) {
      const box = { x: Math.floor(bbox.x * W), y: Math.floor(bbox.y * H), width: Math.ceil(bbox.width * W), height: Math.ceil(bbox.height * H) };
      for (const role of ['source', 'candidate'] as const) expect(crops.some(preview => preview.role === role && generalImageRectContains(preview.crop!, box))).toBe(true);
    }
    expect(controller.getSnapshot().inspections).toBe(0);
    controller.dispose();
  });
});
