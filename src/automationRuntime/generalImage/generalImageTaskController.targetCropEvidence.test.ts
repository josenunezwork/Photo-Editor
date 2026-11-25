import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGeneralImageTaskController } from './generalImageTaskController';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { digestGeneralImageImageServiceContext } from '@/lib/automation/generalImage/imageServiceContext';
import { digestGeneralImageWorkingScope } from '@/lib/automation/generalImage/workingInputProtocol';
import { GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA } from '@/lib/automation/generalImage/continuationReviewTypes';
import { GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, type GeneralImageRepairActivationRequest } from '@/lib/automation/generalImage/repairInputTypes';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageRegionResource } from '@/lib/automation/generalImage/regionTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCanvasPort, type GeneralImageInspectionRect, type GeneralImageModelRequest, type GeneralImagePixels, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import type { GeneralImageWorkingOutputProof } from '@/lib/automation/generalImage/workingInputTypes';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { withSimulatedWholePhotoClick } from '@/test/generalImageWholePhotoTestHelper';

// Wide downsampled frame (> 512 px) so full-frame previews downsample while keeping test buffers fast.
const W = 1200;
const H = 64;

const controllers: Array<{ dispose(): void }> = [];
afterEach(() => {
  while (controllers.length > 0) controllers.pop()!.dispose();
  vi.restoreAllMocks();
});

function makeFrame(paint?: (bytes: Uint8Array) => void): GeneralImagePixels {
  const bytes = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i += 1) {
    bytes[i * 4] = 100;
    bytes[i * 4 + 1] = 100;
    bytes[i * 4 + 2] = 100;
    bytes[i * 4 + 3] = 255;
  }
  paint?.(bytes);
  return encodeGeneralImagePixels(W, H, bytes)!;
}

function paintRect(bytes: Uint8Array, rect: GeneralImageInspectionRect, delta: number) {
  for (let y = rect.y; y < rect.y + rect.height; y += 1) {
    for (let x = rect.x; x < rect.x + rect.width; x += 1) {
      const off = (y * W + x) * 4;
      bytes[off] = Math.min(255, Math.max(0, 100 + delta));
      bytes[off + 1] = Math.min(255, Math.max(0, 100 + delta));
      bytes[off + 2] = Math.min(255, Math.max(0, 100 + delta));
      bytes[off + 3] = 255;
    }
  }
}

async function makeRegion(source: GeneralImageAsset, id: string, taskId: string, rects: readonly GeneralImageInspectionRect[]): Promise<{ region: GeneralImageRegionResource; effectiveMaskSha256: string }> {
  const alpha = new Uint8Array(W * H);
  const rgba = new Uint8Array(W * H * 4);
  let covered = 0;
  let minX = W, minY = H, maxX = -1, maxY = -1;
  for (const rect of rects) {
    for (let y = rect.y; y < rect.y + rect.height; y += 1) {
      for (let x = rect.x; x < rect.x + rect.width; x += 1) {
        const idx = y * W + x;
        if (alpha[idx] === 0) covered += 1;
        alpha[idx] = 255;
        rgba[idx * 4 + 3] = 255;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  const sourceSha256 = await sha256Bytes(decodeGeneralImagePixels(source)!);
  const region: GeneralImageRegionResource = {
    id,
    taskId,
    intentEpoch: 0,
    sourceAssetId: source.id,
    sourceSha256,
    maskSha256: await sha256Bytes(alpha),
    width: W,
    height: H,
    provenance: 'model',
    modelId: 'sam3.1-multiplex',
    checkpointSha256: 'a'.repeat(64),
    version: 1,
    bounds: maxX >= minX ? { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 } : { x: 0, y: 0, width: 1, height: 1 },
    coverage: covered / (W * H),
    score: 0.95,
    scoreKind: 'detector-confidence',
    parentIds: [],
    overlayPreviewId: null,
    alpha8Base64: Buffer.from(alpha).toString('base64'),
  };
  return { region, effectiveMaskSha256: await sha256Bytes(rgba) };
}

function pairedCropRects(request: GeneralImageModelRequest, candidateId: string): GeneralImageInspectionRect[] {
  const crops = request.previews.filter(preview => preview.crop !== undefined);
  const pairs: GeneralImageInspectionRect[] = [];
  for (let i = 0; i + 1 < crops.length; i += 2) {
    const first = crops[i]!;
    const second = crops[i + 1]!;
    if (first.role === 'source' && second.role === 'candidate' && second.assetId === candidateId) {
      expect(second.crop).toEqual(first.crop);
      expect(first.width).toBe(first.crop!.width);
      expect(first.height).toBe(first.crop!.height);
      pairs.push(first.crop!);
    }
  }
  return pairs;
}

describe('live critic target crop evidence', () => {
  it('starts glass review with native preservation pairs and still permits a closer inspection', async () => {
    const source: GeneralImageAsset = { id: 'source', name: 'panes.png', role: 'source', ...makeFrame() };
    const leftBox: GeneralImageInspectionRect = { x: 10, y: 8, width: 50, height: 48 };
    const centerBox: GeneralImageInspectionRect = { x: 580, y: 8, width: 40, height: 40 };
    const rightBox: GeneralImageInspectionRect = { x: 1140, y: 8, width: 40, height: 40 };
    const candidatePixels = makeFrame(bytes => {
      paintRect(bytes, leftBox, 6);    // largest component, subtle edit (< changeRects DELTA=12)
      paintRect(bytes, centerBox, 0);  // lowest-delta (missed) component
      paintRect(bytes, rightBox, 10);  // highest-delta component (< changeRects DELTA=12)
    });
    const { region } = await makeRegion(source, 'region-panes', 'task-3-crops', [leftBox, centerBox, rightBox]);
    const criticRequests: GeneralImageModelRequest[] = [];
    let plannerTurn = 0;
    let criticTurn = 0;

    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const,
        provider: 'openai', model: 'planner', providerReady: true,
        modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null, preservationReview: true as const, namedContinuation: true as const,
        regionCapabilities: [{ modelId: 'sam3.1-multiplex', checkpointSha256: 'a'.repeat(64), scoreModes: [{ promptKind: 'text' as const, scoreKind: 'detector-confidence' as const }] }],
      })),
      propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
        if (request.role === 'planner') {
          plannerTurn += 1;
          if (plannerTurn === 1) {
            return generalImageTestTurn(request, { kind: 'region', operation: { kind: 'segment', sourceAssetId: 'source', modelId: 'sam3.1-multiplex', prompt: { kind: 'text', text: 'panes', exemplarBox: null } }, explanation: 'Find panes.' });
          }
          return generalImageTestTurn(request, { kind: 'experiment', program: 'def edit(images, context): return images', targetRegionId: 'region-panes', explanation: 'Tint panes.' });
        }
        criticRequests.push(request);
        criticTurn += 1;
        if (criticTurn === 1) {
          return generalImageTestTurn(request, { kind: 'inspect', views: [{ assetId: 'candidate-1', rect: centerBox, zoom: 2 }] });
        }
        return generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'Checked panes after 200% inspect.', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: [] });
      }),
      region: vi.fn(async () => ({ regions: [region], outcome: { kind: 'instances' as const, matchedCount: 1, returnedCount: 1, hasMore: false } })),
      experiment: vi.fn(async () => ({ kind: 'candidate' as const, pixels: candidatePixels, report: { summary: 'Tinted panes.', measurements: {} } })),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };

    const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn() }, { createTaskId: () => 'task-3-crops' });
    controllers.push(controller);
    await controller.start({ goal: 'Add depth behind glass panes.', assets: [source], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: 10_000_000 });

    expect(criticRequests).toHaveLength(2);
    const initialPairs = pairedCropRects(criticRequests[0]!, 'candidate-1');
    expect(initialPairs).toHaveLength(4);
    expect(criticRequests[0]!.previews.filter(preview => !preview.crop).map(preview => preview.width)).toEqual([1024, 1024]);
    expect(criticRequests[0]!.feedback).toContain('Largest visible change');
    expect(criticRequests[0]!.feedback).toContain('Mask boundary');
    expect(criticRequests[0]!.feedback).toContain('Little change inside the requested area');
    for (const box of [leftBox, centerBox, rightBox]) {
      expect(initialPairs.some(rect => rect.x <= box.x && rect.y <= box.y && rect.x + rect.width >= box.x + box.width && rect.y + rect.height >= box.y + box.height)).toBe(true);
    }
    expect(criticRequests[0]!.feedback).toContain('Target change measurement: targetPixels=5600');
    expect(criticRequests[0]!.feedback).toContain('Target crop [');
    const zoomedCrops = criticRequests[1]!.previews.filter(preview => preview.crop?.zoom === 2);
    expect(zoomedCrops).toHaveLength(2);
    expect(zoomedCrops.map(preview => [preview.role, preview.crop!.x, preview.crop!.width, preview.crop!.zoom, preview.width, preview.height])).toEqual([
      ['candidate', centerBox.x, centerBox.width, 2, centerBox.width * 2, centerBox.height * 2],
      ['source', centerBox.x, centerBox.width, 2, centerBox.width * 2, centerBox.height * 2],
    ]);
    expect(controller.getSnapshot().inspections).toBe(1);
  });

  it.each(['masked', 'unmasked'] as const)('keeps continuation/repair critic overview-first with target measurements and coordinates (%s parent)', async mode => {
    const source: GeneralImageAsset = { id: 'source', name: 'room.png', role: 'source', ...makeFrame() };
    const leftBox: GeneralImageInspectionRect = { x: 20, y: 12, width: 60, height: 40 };
    const rightBox: GeneralImageInspectionRect = { x: 1120, y: 12, width: 60, height: 40 };
    const firstPixels = makeFrame(bytes => {
      paintRect(bytes, leftBox, 50);
    });
    const repairPixels = makeFrame(bytes => {
      paintRect(bytes, leftBox, 55);
      paintRect(bytes, rightBox, mode === 'masked' ? 0 : 12);
    });
    const service = { provider: 'image', model: 'generation', maxCostMicrosPerCall: 10, executionRevision: 'fixed' };
    const serviceContextDigest = await digestGeneralImageImageServiceContext(service);
    const sourceSha256 = await sha256Bytes(decodeGeneralImagePixels(source)!);
    const { region, effectiveMaskSha256 } = await makeRegion(source, 'region-composite', `task-repair-${mode}`, [leftBox, rightBox]);
    const outputs = new Map<string, GeneralImageWorkingOutputProof>();
    const criticRequests: GeneralImageModelRequest[] = [];
    let plannerTurn = 0;
    let criticTurn = 0;
    let lastPlanner!: GeneralImageModelRequest;

    const makeProof = async (outputId: string, kind: 'python' | 'image-service', pixels: GeneralImagePixels, maskSha: string | null) => {
      const scopeDigest = await digestGeneralImageWorkingScope({
        taskId: lastPlanner.taskId, intentEpoch: lastPlanner.intentEpoch, width: W, height: H, sourceSha256,
        protectionMaskSha256: null, serviceContextDigest, goal: lastPlanner.goal, userDirections: lastPlanner.userDirections,
        requirements: lastPlanner.requirements.map(({ id, text, proof }) => ({ id, text, ...(proof ? { proof } : {}) })),
      });
      const proof: GeneralImageWorkingOutputProof = {
        version: 'general-image-working-input-v1', taskId: lastPlanner.taskId, intentEpoch: lastPlanner.intentEpoch,
        outputId, kind, sourceSha256, protectionMaskSha256: null, scopeDigest, serviceContextDigest, width: W, height: H,
        candidatePixelDigest: await sha256Bytes(decodeGeneralImagePixels(pixels)!), candidatePngDigest: 'b'.repeat(64),
        effectiveMaskSha256: maskSha,
      };
      outputs.set(outputId, proof);
      return proof;
    };

    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const,
        provider: 'openai', model: 'planner', providerReady: true,
        modelRouting: { ...GENERAL_IMAGE_TEST_POLICY, maxRepairCallsPerTask: 4 },
        imageService: service,
        continuationReview: { version: GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA, ready: true },
        workingInput: { version: 'general-image-working-input-v1' as const, ready: true },
        repairInput: { version: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, ready: true },
        generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true },
        qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, ready: true },
        regionCapabilities: [{ modelId: 'sam3.1-multiplex', checkpointSha256: 'a'.repeat(64), scoreModes: [{ promptKind: 'text' as const, scoreKind: 'detector-confidence' as const }] }],
      })),
      propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
        if (request.role === 'planner') {
          lastPlanner = request;
          plannerTurn += 1;
          if (mode === 'masked' && plannerTurn === 1) {
            return generalImageTestTurn(request, { kind: 'region', operation: { kind: 'segment', sourceAssetId: 'source', modelId: 'sam3.1-multiplex', prompt: { kind: 'text', text: 'lockers and floor', exemplarBox: null } }, explanation: 'Segment target.' });
          }
          if ((mode === 'masked' && plannerTurn === 2) || (mode === 'unmasked' && plannerTurn === 1)) {
            return generalImageTestTurn(request, {
              kind: 'experiment',
              program: 'def edit(images, context): return images',
              ...(mode === 'masked' ? { targetRegionId: 'region-composite' } : {}),
              explanation: 'First draft.',
            });
          }
          return generalImageTestTurn(request, { kind: 'image-edit', sourceAssetId: 'REPAIR', maskAssetId: null, prompt: 'Refine grounding shadow.', explanation: 'Repair draft.' });
        }
        criticRequests.push(request);
        criticTurn += 1;
        if (criticTurn === 1) {
          const proof = outputs.get(request.workingReview!.outputId)!;
          const turn = generalImageTestTurn(request, {
            kind: 'critique', verdict: 'revise', summary: 'Shadow too faint.', issues: ['Add real floor shadow.'],
            qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: request.qualityEvidence!.viewSetDigest, findings: [] },
          });
          return {
            ...turn,
            workingRepairReview: {
              version: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, purpose: 'reviewed-repair' as const, verdict: 'revise' as const,
              taskId: request.taskId, intentEpoch: request.intentEpoch, outputId: proof.outputId, reviseReviewId: 'rev-1', reviewSequence: 1,
              scopeDigest: proof.scopeDigest, candidatePixelDigest: proof.candidatePixelDigest, candidatePngDigest: proof.candidatePngDigest,
              effectiveMaskSha256: proof.effectiveMaskSha256, reviewInputDigest: 'c'.repeat(64), routingPolicyId: request.routingPolicyId,
              route: 'critic' as const, model: turn.receipt.model, summary: 'Shadow too faint.', issues: ['Add real floor shadow.'], metRequirementIds: [], unmetRequirementIds: [],
            },
          };
        }
        return generalImageTestTurn(request, {
          kind: 'critique', verdict: 'accept', summary: 'Looks grounded.', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: [],
          qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: request.qualityEvidence!.viewSetDigest, findings: [] },
        });
      }),
      region: vi.fn(async () => ({ regions: [region], outcome: { kind: 'instances' as const, matchedCount: 1, returnedCount: 1, hasMore: false } })),
      experiment: vi.fn(async () => ({
        kind: 'candidate' as const, pixels: firstPixels,
        workingOutput: await makeProof('output-1', 'python', firstPixels, mode === 'masked' ? effectiveMaskSha256 : null),
        report: { summary: 'Draft.', measurements: {} },
      })),
      activateRepairInput: vi.fn(async (request: GeneralImageRepairActivationRequest) => ({
        ...request, activationId: 'repair-act-1',
        candidatePixelDigest: outputs.get(request.outputId)!.candidatePixelDigest,
        candidatePngDigest: outputs.get(request.outputId)!.candidatePngDigest,
        expiresAt: Date.now() + 60_000,
      })),
      imageEdit: vi.fn(async () => ({
        pixels: repairPixels,
        workingOutput: await makeProof('output-2', 'image-service', repairPixels, mode === 'masked' ? effectiveMaskSha256 : null),
        summary: 'Repaired draft.', measurements: {}, chargedMicros: 10, costStatus: 'reported' as const,
      })),
      cancel: vi.fn(async () => undefined),
    };

    const rawController = createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn() }, { createTaskId: () => `task-repair-${mode}` });
    const controller = mode === 'unmasked' ? withSimulatedWholePhotoClick(rawController) : rawController;
    controllers.push(controller);
    await controller.start({ goal: 'Ground the lockers naturally in the room.', assets: [source], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: 100, maxModelCostMicros: 10_000_000 });

    expect(criticRequests).toHaveLength(2);
    const repairCritic = criticRequests[1]!;
    expect(repairCritic.continuationReview?.parentOutputId).toBe('output-1');
    expect(pairedCropRects(repairCritic, 'candidate-2')).toEqual([]);
    expect(repairCritic.feedback).toContain('Target change measurement:');
    expect(repairCritic.feedback).toContain('Target crop [');
    expect(controller.getSnapshot().inspections).toBe(0);
  });

  it('uses the union of maskRegionIds as the effective evidence mask on a Python experiment while keeping ADR 0163 local-program Keep intact', async () => {
    const source: GeneralImageAsset = { id: 'source', name: 'warehouse.png', role: 'source', ...makeFrame() };
    const lockerBox: GeneralImageInspectionRect = { x: 20, y: 12, width: 60, height: 40 };
    const floorBox: GeneralImageInspectionRect = { x: 1120, y: 12, width: 60, height: 40 };
    // Edit only the locker and leave the floor completely untouched; only the union mask can catch the untouched floor component.
    const candidatePixels = makeFrame(bytes => {
      paintRect(bytes, lockerBox, 50);
    });
    const { region: lockerRegion } = await makeRegion(source, 'region-locker', 'task-mask-union', [lockerBox]);
    const { region: floorRegion } = await makeRegion(source, 'region-floor', 'task-mask-union', [floorBox]);
    const criticRequests: GeneralImageModelRequest[] = [];
    const publishCalls: Parameters<GeneralImageCanvasPort['publish']>[0][] = [];
    let plannerTurn = 0;

    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const,
        provider: 'openai', model: 'planner', providerReady: true,
        modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null,
        regionCapabilities: [{ modelId: 'sam3.1-multiplex', checkpointSha256: 'a'.repeat(64), scoreModes: [{ promptKind: 'text' as const, scoreKind: 'detector-confidence' as const }] }],
      })),
      propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
        if (request.role === 'planner') {
          plannerTurn += 1;
          if (plannerTurn === 1) {
            return generalImageTestTurn(request, { kind: 'region', operation: { kind: 'segment', sourceAssetId: 'source', modelId: 'sam3.1-multiplex', prompt: { kind: 'text', text: 'locker and floor', exemplarBox: null } }, explanation: 'Segment locker and floor.' });
          }
          return generalImageTestTurn(request, {
            kind: 'experiment',
            program: 'def edit(images, context): return images',
            maskRegionIds: ['region-locker', 'region-floor'],
            explanation: 'Harmonize locker and ground on floor.',
          });
        }
        criticRequests.push(request);
        return generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'Checked locker and floor.', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: [] });
      }),
      region: vi.fn(async () => ({ regions: [lockerRegion, floorRegion], outcome: { kind: 'instances' as const, matchedCount: 2, returnedCount: 2, hasMore: false } })),
      experiment: vi.fn(async () => ({ kind: 'candidate' as const, pixels: candidatePixels, report: { summary: 'Adjusted locker.', measurements: {} } })),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };

    const canvas: GeneralImageCanvasPort = {
      capture: vi.fn(),
      publish: vi.fn(async request => {
        publishCalls.push(request);
        return { status: 'published' as const, historyEntryId: 'h1', layerId: 'l1', form: 'replacement' as const, binding: request.binding, sourceKey: null };
      }),
    };
    const controller = createGeneralImageTaskController(worker, canvas, { createTaskId: () => 'task-mask-union' });
    controllers.push(controller);
    await controller.start({ goal: 'Ground the lockers on the warehouse floor.', assets: [source], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: 10_000_000 });

    expect(criticRequests).toHaveLength(1);
    expect(pairedCropRects(criticRequests[0]!, 'candidate-1')).toEqual([]);
    expect(criticRequests[0]!.feedback).toContain('Target change measurement: targetPixels=4800');
    expect(criticRequests[0]!.feedback).toContain('Target crop [');
    expect(controller.getSnapshot().inspections).toBe(0);

    // Unmasked maskRegionIds Python experiment still keeps via local-program Keep without tripping areaEdit pixel lock.
    const keepResult = await controller.keep('human');
    expect(keepResult).toMatchObject({ status: 'published' });
    expect(publishCalls).toHaveLength(1);
    expect(publishCalls[0]!.areaEdit).toBeUndefined();
    expect(publishCalls[0]!.wholePhotoScope).toMatchObject({ grantedBy: 'keep-local-program' });
  });

  it('inherits a maskRegionIds parent union mask for critic target crops on a REPAIR candidate with targetRegionId null', async () => {
    const source: GeneralImageAsset = { id: 'source', name: 'warehouse-repair.png', role: 'source', ...makeFrame() };
    const lockerBox: GeneralImageInspectionRect = { x: 20, y: 12, width: 60, height: 40 };
    const floorBox: GeneralImageInspectionRect = { x: 1120, y: 12, width: 60, height: 40 };
    const firstPixels = makeFrame(bytes => {
      paintRect(bytes, lockerBox, 45);
    });
    const repairPixels = makeFrame(bytes => {
      paintRect(bytes, lockerBox, 55);
      // Floor stays untouched (delta=0) to prove REPAIR critic still inspects the full inherited union mask.
    });
    const service = { provider: 'image', model: 'generation', maxCostMicrosPerCall: 10, executionRevision: 'fixed' };
    const serviceContextDigest = await digestGeneralImageImageServiceContext(service);
    const sourceSha256 = await sha256Bytes(decodeGeneralImagePixels(source)!);
    const { region: lockerRegion } = await makeRegion(source, 'region-locker', 'task-repair-mask-union', [lockerBox]);
    const { region: floorRegion } = await makeRegion(source, 'region-floor', 'task-repair-mask-union', [floorBox]);
    const outputs = new Map<string, GeneralImageWorkingOutputProof>();
    const criticRequests: GeneralImageModelRequest[] = [];
    let plannerTurn = 0;
    let criticTurn = 0;
    let lastPlanner!: GeneralImageModelRequest;

    const makeProof = async (outputId: string, kind: 'python' | 'image-service', pixels: GeneralImagePixels) => {
      const scopeDigest = await digestGeneralImageWorkingScope({
        taskId: lastPlanner.taskId, intentEpoch: lastPlanner.intentEpoch, width: W, height: H, sourceSha256,
        protectionMaskSha256: null, serviceContextDigest, goal: lastPlanner.goal, userDirections: lastPlanner.userDirections,
        requirements: lastPlanner.requirements.map(({ id, text, proof }) => ({ id, text, ...(proof ? { proof } : {}) })),
      });
      const proof: GeneralImageWorkingOutputProof = {
        version: 'general-image-working-input-v1', taskId: lastPlanner.taskId, intentEpoch: lastPlanner.intentEpoch,
        outputId, kind, sourceSha256, protectionMaskSha256: null, scopeDigest, serviceContextDigest, width: W, height: H,
        candidatePixelDigest: await sha256Bytes(decodeGeneralImagePixels(pixels)!), candidatePngDigest: 'b'.repeat(64),
        effectiveMaskSha256: null,
      };
      outputs.set(outputId, proof);
      return proof;
    };

    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const,
        provider: 'openai', model: 'planner', providerReady: true,
        modelRouting: { ...GENERAL_IMAGE_TEST_POLICY, maxRepairCallsPerTask: 4 },
        imageService: service,
        continuationReview: { version: GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA, ready: true },
        workingInput: { version: 'general-image-working-input-v1' as const, ready: true },
        repairInput: { version: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, ready: true },
        generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true },
        qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, ready: true },
        regionCapabilities: [{ modelId: 'sam3.1-multiplex', checkpointSha256: 'a'.repeat(64), scoreModes: [{ promptKind: 'text' as const, scoreKind: 'detector-confidence' as const }] }],
      })),
      propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
        if (request.role === 'planner') {
          lastPlanner = request;
          plannerTurn += 1;
          if (plannerTurn === 1) {
            return generalImageTestTurn(request, { kind: 'region', operation: { kind: 'segment', sourceAssetId: 'source', modelId: 'sam3.1-multiplex', prompt: { kind: 'text', text: 'locker and floor', exemplarBox: null } }, explanation: 'Segment locker and floor.' });
          }
          if (plannerTurn === 2) {
            return generalImageTestTurn(request, { kind: 'experiment', program: 'def edit(images, context): return images', maskRegionIds: ['region-locker', 'region-floor'], explanation: 'First composite pass.' });
          }
          return generalImageTestTurn(request, { kind: 'image-edit', sourceAssetId: 'REPAIR', maskAssetId: null, prompt: 'Ground locker shadow onto floor.', explanation: 'Repair grounding.' });
        }
        criticRequests.push(request);
        criticTurn += 1;
        if (criticTurn === 1) {
          const proof = outputs.get(request.workingReview!.outputId)!;
          const turn = generalImageTestTurn(request, {
            kind: 'critique', verdict: 'revise', summary: 'Floor shadow missing.', issues: ['Floor still untouched.'],
            qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: request.qualityEvidence!.viewSetDigest, findings: [] },
          });
          return {
            ...turn,
            workingRepairReview: {
              version: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, purpose: 'reviewed-repair' as const, verdict: 'revise' as const,
              taskId: request.taskId, intentEpoch: request.intentEpoch, outputId: proof.outputId, reviseReviewId: 'rev-1', reviewSequence: 1,
              scopeDigest: proof.scopeDigest, candidatePixelDigest: proof.candidatePixelDigest, candidatePngDigest: proof.candidatePngDigest,
              effectiveMaskSha256: null, reviewInputDigest: 'c'.repeat(64), routingPolicyId: request.routingPolicyId,
              route: 'critic' as const, model: turn.receipt.model, summary: 'Floor shadow missing.', issues: ['Floor still untouched.'], metRequirementIds: [], unmetRequirementIds: [],
            },
          };
        }
        return generalImageTestTurn(request, {
          kind: 'critique', verdict: 'accept', summary: 'Checked.', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: [],
          qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: request.qualityEvidence!.viewSetDigest, findings: [] },
        });
      }),
      region: vi.fn(async () => ({ regions: [lockerRegion, floorRegion], outcome: { kind: 'instances' as const, matchedCount: 2, returnedCount: 2, hasMore: false } })),
      experiment: vi.fn(async () => ({
        kind: 'candidate' as const, pixels: firstPixels,
        workingOutput: await makeProof('output-1', 'python', firstPixels),
        report: { summary: 'Draft.', measurements: {} },
      })),
      activateRepairInput: vi.fn(async (request: GeneralImageRepairActivationRequest) => ({
        ...request, activationId: 'repair-act-1',
        candidatePixelDigest: outputs.get(request.outputId)!.candidatePixelDigest,
        candidatePngDigest: outputs.get(request.outputId)!.candidatePngDigest,
        expiresAt: Date.now() + 60_000,
      })),
      imageEdit: vi.fn(async () => ({
        pixels: repairPixels,
        workingOutput: await makeProof('output-2', 'image-service', repairPixels),
        summary: 'Repair.', measurements: {}, chargedMicros: 10, costStatus: 'reported' as const,
      })),
      cancel: vi.fn(async () => undefined),
    };

    const controller = withSimulatedWholePhotoClick(createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn() }, { createTaskId: () => 'task-repair-mask-union' }));
    controllers.push(controller);
    await controller.start({ goal: 'Ground the lockers on the warehouse floor.', assets: [source], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: 100, maxModelCostMicros: 10_000_000 });

    expect(criticRequests).toHaveLength(2);
    const repairCritic = criticRequests[1]!;
    expect(repairCritic.continuationReview?.parentOutputId).toBe('output-1');
    expect(pairedCropRects(repairCritic, 'candidate-2')).toEqual([]);
    expect(repairCritic.feedback).toContain('Target change measurement: targetPixels=4800');
    expect(repairCritic.feedback).toContain('Target crop [');
    expect(controller.getSnapshot().inspections).toBe(0);
  });
});
