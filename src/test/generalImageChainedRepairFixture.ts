import { generalImageMaskBounds } from '@/automationRuntime/generalImage/generalImageBestEffortDelivery';
import { effectiveRegionMaskAsset } from '@/automationRuntime/generalImage/generalImageNativeAdjustmentFootprint';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA } from '@/lib/automation/generalImage/continuationReviewTypes';
import { deriveGeneralImageFindingScopedMask } from '@/lib/automation/generalImage/findingScopedFootprint';
import { digestGeneralImageImageServiceContext } from '@/lib/automation/generalImage/imageServiceContext';
import { GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA } from '@/lib/automation/generalImage/localRepairInputTypes';
import { bytesToBase64, decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { GENERAL_IMAGE_REPAIR_INPUT_SCHEMA } from '@/lib/automation/generalImage/repairInputTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageModelRequest, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { digestGeneralImageWorkingScope } from '@/lib/automation/generalImage/workingInputProtocol';
import type { GeneralImageWorkingOutputProof } from '@/lib/automation/generalImage/workingInputTypes';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from './generalImageModelFixture';

export const CHAINED_REPAIR_IMAGE_SERVICE = { provider: 'openai', model: 'fixture-image', maxCostMicrosPerCall: 10, executionRevision: 'fixed' };

export async function createChainedRepairFixture(source: GeneralImageAsset, permission: GeneralImageAsset, taskId: string, patchSize = 4) {
  const { width, height } = source;
  const original = decodeGeneralImagePixels(source)!;
  const selection = generalImageMaskBounds(permission)!;
  const bounds = {
    x: selection.x - 4, y: selection.y + 12,
    width: selection.width - 18, height: selection.height - 24,
  };
  const left = { x: selection.x + 17, y: bounds.y + 20 };
  const right = { x: bounds.x + bounds.width - patchSize - 8, y: left.y };
  const untouched = { x: selection.x + selection.width - 8, y: left.y };
  const outsideTask = { x: selection.x - 2, y: left.y };
  const alpha = new Uint8Array(width * height);
  for (let y = bounds.y; y < bounds.y + bounds.height; y += 1) {
    const rowStart = y * width + bounds.x;
    alpha.fill(255, rowStart, rowStart + bounds.width);
  }
  const sourceSha256 = await sha256Bytes(original);
  const protectionMaskSha256 = await sha256Bytes(decodeGeneralImagePixels(permission)!);
  const serviceContextDigest = await digestGeneralImageImageServiceContext(CHAINED_REPAIR_IMAGE_SERVICE);
  const region = {
    id: 'region-panels', taskId, intentEpoch: 0, sourceAssetId: source.id, sourceSha256,
    maskSha256: await sha256Bytes(alpha), width, height, bounds, version: 1,
    coverage: bounds.width * bounds.height / (width * height), parentIds: [],
    provenance: 'model' as const, modelId: 'sam3.1-multiplex', checkpointSha256: 'c'.repeat(64),
    score: 0.9, scoreKind: 'predicted-iou' as const, overlayPreviewId: null,
    alpha8Base64: bytesToBase64(alpha),
  };
  const firstMask = effectiveRegionMaskAsset(region, permission)!;
  const footprints: NonNullable<Parameters<GeneralImageWorkerPort['experiment']>[0]['localRepairInput']>['footprint'][] = [];
  const outputs = new Map<string, GeneralImageWorkingOutputProof>();
  let planner!: GeneralImageModelRequest;
  let step = 0;
  let experiments = 0;
  const worker: GeneralImageWorkerPort = {
    status: async () => ({
      version: GENERAL_IMAGE_PROTOCOL, workerId: 'fixture-worker', runtime: 'ready', provider: 'openai', model: 'planner',
      providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: CHAINED_REPAIR_IMAGE_SERVICE,
      repairInput: { version: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, ready: true },
      localRepairInput: { version: GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA, ready: true },
      continuationReview: { version: GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA, ready: true },
      qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, ready: true },
      generativeReview: { version: 'general-image-generative-review-v1', executionRevision: 'direct-expert-generative-review-v1', ready: true },
      regionCapabilities: [{ modelId: region.modelId, checkpointSha256: region.checkpointSha256, scoreModes: [{ promptKind: 'geometric', scoreKind: 'predicted-iou' }] }],
    }),
    region: async () => ({ regions: [region], outcome: { kind: 'alternatives', matchedCount: 1, returnedCount: 1, hasMore: false } }),
    propose: async request => {
      if (request.role === 'planner') {
        planner = request;
        switch (++step) {
          case 1:
            return generalImageTestTurn(request, { kind: 'region', operation: {
              kind: 'segment', sourceAssetId: source.id, modelId: region.modelId,
              prompt: { kind: 'geometric', foreground: [[left.x, left.y]], background: [], box: null },
            }, explanation: 'Locate the two panels.' });
          case 2:
            return generalImageTestTurn(request, { kind: 'experiment', targetRegionId: region.id, program: 'first_edit', explanation: 'Recolor both panels.', requirementIds: ['req-1'] });
          case 3:
          case 4:
            return generalImageTestTurn(request, { kind: 'experiment', input: 'repair-integration', repairScope: 'finding-boxes', program: 'repair_left_panel', explanation: 'Refine the left panel.', requirementIds: ['req-1'] });
          default:
            return generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Repairs complete.', unmet: [] });
        }
      }
      const proof = outputs.get(request.workingReview!.outputId)!;
      if (proof.outputId === 'output-3') {
        return generalImageTestTurn(request, {
          kind: 'critique', verdict: 'accept', summary: 'Both panels are ready.', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: [],
          qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: request.qualityEvidence!.viewSetDigest, findings: [] },
        });
      }
      const box = proof.outputId === 'output-1' ? { ...left, width: patchSize, height: patchSize } : bounds;
      const summary = 'The left panel needs another pass.';
      const issues = ['Refine the left panel.'];
      const turn = generalImageTestTurn(request, {
        kind: 'critique', verdict: 'revise', summary, issues, metRequirementIds: [], unmetRequirementIds: ['req-1'],
        qualityEvidence: {
          version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: request.qualityEvidence!.viewSetDigest,
          findings: [{
            requirementId: 'req-1', viewIds: request.qualityEvidence!.views.filter(view => view.kind === 'individual-full').slice(0, 2).map(view => view.viewId),
            bbox: { x: box.x / width, y: box.y / height, width: box.width / width, height: box.height / height },
            category: 'matte-edge', sourceObservation: 'The original edge is rough.', candidateObservation: 'The edge needs refinement.',
            origin: 'inherited', disposition: 'defect', severity: 'major', confidence: 'high', suggestedIntervention: 'bounded-image-repair',
          }],
        },
      });
      return { ...turn, workingRepairReview: {
        version: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, purpose: 'reviewed-repair', verdict: 'revise',
        taskId, intentEpoch: request.intentEpoch, outputId: proof.outputId, reviseReviewId: `review-${proof.outputId}`, reviewSequence: experiments,
        scopeDigest: proof.scopeDigest, candidatePixelDigest: proof.candidatePixelDigest, candidatePngDigest: proof.candidatePngDigest,
        effectiveMaskSha256: proof.effectiveMaskSha256, reviewInputDigest: 'd'.repeat(64), routingPolicyId: request.routingPolicyId,
        route: request.routing.route === 'expert-critic' ? 'expert-critic' : 'critic', model: turn.receipt.model,
        summary, issues, metRequirementIds: [], unmetRequirementIds: ['req-1'],
      } };
    },
    activateLocalRepairInput: async request => {
      const proof = outputs.get(request.outputId)!;
      return { ...request, activationId: `activation-${proof.outputId}`, candidatePixelDigest: proof.candidatePixelDigest, candidatePngDigest: proof.candidatePngDigest, expiresAt: Date.now() + 60_000 };
    },
    experiment: async request => {
      experiments += 1;
      const repair = request.localRepairInput;
      const bytes = repair ? decodeGeneralImagePixels(repair.pixels)!.slice() : original.slice();
      const paint = (point: typeof left, color: readonly number[]) => {
        for (let y = point.y; y < point.y + patchSize; y += 1) {
          for (let x = point.x; x < point.x + patchSize; x += 1) bytes.set(color, (y * width + x) * 4);
        }
      };
      if (!repair) paint(right, [60, 100, 210, 255]);
      paint(left, [120 + experiments * 30, 55, 40, 255]);
      const pixels = encodeGeneralImagePixels(width, height, bytes)!;
      let footprint = firstMask;
      if (repair) {
        footprints.push(repair.footprint);
        const selected = repair.footprint;
        if (selected.kind === 'finding-scoped') {
          footprint = { ...firstMask, ...deriveGeneralImageFindingScopedMask({
            base: selected.base.kind === 'retained-mask' ? selected.base.pixels : null,
            permission, citedBoxes: selected.boxes, outwardPx: selected.outwardPx, width, height,
          })! };
        } else if (selected.kind === 'retained-mask') {
          footprint = { ...firstMask, ...selected.pixels };
        }
      }
      const scopeDigest = await digestGeneralImageWorkingScope({
        taskId, intentEpoch: request.intentEpoch, width, height, sourceSha256, protectionMaskSha256, serviceContextDigest,
        goal: planner.goal, userDirections: planner.userDirections, requirements: planner.requirements,
      });
      const proof: GeneralImageWorkingOutputProof = {
        version: 'general-image-working-input-v1', taskId, intentEpoch: request.intentEpoch, kind: 'python', outputId: `output-${experiments}`,
        width, height, sourceSha256, protectionMaskSha256, serviceContextDigest, scopeDigest,
        candidatePixelDigest: await sha256Bytes(bytes), candidatePngDigest: 'b'.repeat(64),
        effectiveMaskSha256: await sha256Bytes(decodeGeneralImagePixels(footprint)!),
      };
      outputs.set(proof.outputId, proof);
      return { kind: 'candidate', pixels, workingOutput: proof, report: { summary: 'Panel edit.', measurements: {} } };
    },
    imageEdit: async () => { throw new Error('The fixture only runs local repairs.'); },
    cancel: async () => undefined,
  };
  return { worker, footprints, firstMask, left, right, untouched, outsideTask };
}
