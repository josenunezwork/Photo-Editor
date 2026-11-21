import { describe, expect, it, vi } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { digestGeneralImageImageServiceContext } from '@/lib/automation/generalImage/imageServiceContext';
import { digestGeneralImageWorkingScope } from '@/lib/automation/generalImage/workingInputProtocol';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_REPAIR_INPUT_SCHEMA } from '@/lib/automation/generalImage/repairInputTypes';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageAsset,
  type GeneralImageDeliveryGateResult,
  type GeneralImageModelRequest,
  type GeneralImagePixels,
  type GeneralImageWorkerPort,
} from '@/lib/automation/generalImage/types';
import type { GeneralImageWorkingOutputProof } from '@/lib/automation/generalImage/workingInputTypes';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import {
  createGeneralImageTaskController,
  GENERAL_IMAGE_MAX_AUTO_IMAGE_REPAIRS,
  generalImageTargetComponentRects,
} from './generalImageTaskController';

const sourcePixels = encodeGeneralImagePixels(4, 2, new Uint8Array(4 * 2 * 4).fill(120))!;
const sourceAsset: GeneralImageAsset = { id: 'source', name: 'lockers.webp', role: 'source', ...sourcePixels };
const maskBytes = new Uint8Array(4 * 2 * 4);
for (let i = 0; i < 4; i += 1) maskBytes.set([255, 255, 255, 255], i * 4);
const maskAsset: GeneralImageAsset = { id: 'mask', name: 'Marked area', role: 'mask', ...encodeGeneralImagePixels(4, 2, maskBytes)! };

const imageService = {
  provider: 'gemini',
  model: 'gemini-nano-banana-2.1',
  maxCostMicrosPerCall: 1_500_000,
  executionRevision: 'gemini-image-jpeg-v4',
} as const;

function editedPixels(delta: number): GeneralImagePixels {
  const bytes = new Uint8Array(decodeGeneralImagePixels(sourceAsset)!);
  for (let i = 0; i < 4; i += 1) bytes[i * 4] = Math.min(255, bytes[i * 4]! + delta);
  return encodeGeneralImagePixels(4, 2, bytes)!;
}

async function makeRetryFixture(options: Readonly<{
  maxAutoImageRepairs?: number;
  gateResult?: GeneralImageDeliveryGateResult;
  criticVerdict?: 'accept' | 'revise';
}>) {
  const sourceSha256 = await sha256Bytes(decodeGeneralImagePixels(sourceAsset)!);
  const protectionMaskSha256 = await sha256Bytes(decodeGeneralImagePixels(maskAsset)!);
  const serviceContextDigest = await digestGeneralImageImageServiceContext(imageService);
  const outputs = new Map<string, GeneralImageWorkingOutputProof>();
  let editCalls = 0;
  let seq = 0;
  let lastPlannerRequest: GeneralImageModelRequest | null = null;
  const plannerRequests: GeneralImageModelRequest[] = [];
  const criticRequests: GeneralImageModelRequest[] = [];

  async function makeOutput(pixels: GeneralImagePixels): Promise<GeneralImageWorkingOutputProof> {
    const planner = lastPlannerRequest!;
    const proof: GeneralImageWorkingOutputProof = {
      version: 'general-image-working-input-v1',
      taskId: planner.taskId,
      intentEpoch: planner.intentEpoch,
      outputId: `output-${++seq}`,
      kind: 'image-service',
      sourceSha256,
      protectionMaskSha256,
      scopeDigest: await digestGeneralImageWorkingScope({
        taskId: planner.taskId,
        intentEpoch: planner.intentEpoch,
        width: sourceAsset.width,
        height: sourceAsset.height,
        sourceSha256,
        protectionMaskSha256,
        serviceContextDigest,
        goal: planner.goal,
        userDirections: planner.userDirections,
        requirements: planner.requirements.map(({ id, text, proof: p }) => ({ id, text, ...(p ? { proof: p } : {}) })),
      }),
      serviceContextDigest,
      width: sourceAsset.width,
      height: sourceAsset.height,
      candidatePixelDigest: await sha256Bytes(decodeGeneralImagePixels(pixels)!),
      candidatePngDigest: 'b'.repeat(64),
      effectiveMaskSha256: protectionMaskSha256,
    };
    outputs.set(proof.outputId, proof);
    return proof;
  }

  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => ({
      version: GENERAL_IMAGE_PROTOCOL,
      workerId: 'worker-fast-loop',
      runtime: 'ready' as const,
      provider: 'openai',
      model: 'planner',
      providerReady: true,
      modelRouting: GENERAL_IMAGE_TEST_POLICY,
      imageService,
      repairInput: { version: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, ready: true },
      generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true },
    })),
    propose: vi.fn(async (request: GeneralImageModelRequest) => {
      if (request.role === 'planner') {
        lastPlannerRequest = request;
        plannerRequests.push(request);
        return generalImageTestTurn(request, {
          kind: 'image-edit',
          sourceAssetId: 'source',
          maskAssetId: 'mask',
          prompt: `Edit attempt ${String(plannerRequests.length)}`,
          explanation: `Attempt ${String(plannerRequests.length)}`,
        });
      }
      criticRequests.push(request);
      const verdict = options.criticVerdict ?? 'revise';
      const proof = request.workingReview ? outputs.get(request.workingReview.outputId) : undefined;
      const turn = generalImageTestTurn(request, {
        kind: 'critique',
        verdict,
        summary: verdict === 'accept' ? 'Looks clean.' : 'Still needs deeper contrast.',
        issues: verdict === 'accept' ? [] : ['Needs stronger depth inside the glass.'],
        metRequirementIds: verdict === 'accept' ? ['req-1'] : [],
        unmetRequirementIds: verdict === 'accept' ? [] : ['req-1'],
      });
      if (verdict === 'revise' && proof) {
        return {
          ...turn,
          workingRepairReview: {
            version: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA,
            purpose: 'reviewed-repair' as const,
            verdict: 'revise' as const,
            taskId: request.taskId,
            intentEpoch: request.intentEpoch,
            outputId: proof.outputId,
            reviseReviewId: `revise-${String(criticRequests.length)}`,
            reviewSequence: criticRequests.length,
            scopeDigest: proof.scopeDigest,
            candidatePixelDigest: proof.candidatePixelDigest,
            candidatePngDigest: proof.candidatePngDigest,
            effectiveMaskSha256: proof.effectiveMaskSha256,
            reviewInputDigest: 'd'.repeat(64),
            routingPolicyId: request.routingPolicyId,
            route: turn.receipt.route === 'expert-critic' ? 'expert-critic' as const : 'critic' as const,
            model: turn.receipt.model,
            summary: 'Still needs deeper contrast.',
            issues: ['Needs stronger depth inside the glass.'],
            metRequirementIds: [],
            unmetRequirementIds: ['req-1'],
          },
        };
      }
      return turn;
    }),
    experiment: vi.fn(),
    activateRepairInput: vi.fn(),
    imageEdit: vi.fn(async () => {
      editCalls += 1;
      const pixels = editedPixels(20 * editCalls);
      return {
        pixels,
        workingOutput: await makeOutput(pixels),
        summary: `Gemini pass ${String(editCalls)}`,
        measurements: {},
        chargedMicros: 50_000,
        costStatus: 'actual' as const,
        reservedMicros: 1_500_000,
      };
    }),
    cancel: vi.fn(async () => undefined),
  };

  const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn() }, {
    createTaskId: () => 'task-fast',
    createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
    ...(options.maxAutoImageRepairs !== undefined ? { maxAutoImageRepairs: options.maxAutoImageRepairs } : {}),
    ...(options.gateResult ? { deliveryPolicy: { gate: () => options.gateResult!, gateVetoesAccept: true } } : {}),
  });

  const run = () => controller.start({
    goal: 'Make what you see through the locker glass look real.',
    assets: [sourceAsset, maskAsset],
    areaEdit: true,
    areaOrigin: 'person',
    binding: { documentId: 'doc-1', revision: 1, generation: 1 },
    sourceKey: 'src-1',
    sharePreviews: true,
    maxImageCostMicros: 10_000_000,
    maxModelCostMicros: 5_000_000,
  });

  return { worker, controller, run, plannerRequests, criticRequests };
}

describe('fast-loop retry cap, clean-source retries, routine critic, and target-component evidence', () => {
  it('hard-caps automatic paid image retries to at most 1 after the first call (max 2 paid calls even if caller asks for more)', async () => {
    expect(GENERAL_IMAGE_MAX_AUTO_IMAGE_REPAIRS).toBe(1);
    const f = await makeRetryFixture({ maxAutoImageRepairs: 5, criticVerdict: 'revise' });
    try {
      await f.run();
      expect(f.worker.imageEdit).toHaveBeenCalledTimes(2);
      expect(f.controller.getSnapshot().candidates).toHaveLength(2);
      expect(f.controller.getSnapshot().phase).toBe('partial');
      // Intermediate candidate runs routine critic; only the final candidate before Keep runs expert-critic.
      expect(f.criticRequests.map(request => request.routing.route)).toEqual(['critic', 'expert-critic']);
    } finally {
      f.controller.dispose();
    }
  });

  it('starts the automatic paid retry from clean source and never feeds a previous generated JPEG via REPAIR', async () => {
    const f = await makeRetryFixture({ maxAutoImageRepairs: 1, criticVerdict: 'revise' });
    try {
      await f.run();
      expect(f.worker.imageEdit).toHaveBeenCalledTimes(2);
      // Planner turn 2 never gets repairInput or a REPAIR preview for the previous generated JPEG.
      expect(f.plannerRequests).toHaveLength(2);
      expect(f.plannerRequests[1]!.repairInput).toBeUndefined();
      expect(f.plannerRequests[1]!.previews.some(preview => preview.assetId === 'REPAIR')).toBe(false);
      // activateRepairInput is never called for a generated JPEG, and the retry sends clean original source.
      expect(f.worker.activateRepairInput).not.toHaveBeenCalled();
      const secondCall = vi.mocked(f.worker.imageEdit).mock.calls[1]![0];
      expect(secondCall.source).toEqual(sourceAsset);
      expect(secondCall.repairInput).toBeUndefined();
    } finally {
      f.controller.dispose();
    }
  });

  it('routes generative candidates to routine critic when deliveryGate passes cleanly, and escalates to expert-critic when gate fails', async () => {
    const passing = await makeRetryFixture({
      criticVerdict: 'accept',
      gateResult: { pass: true, failures: [], measured: ['product-hue'] },
    });
    try {
      await passing.run();
      expect(passing.criticRequests).toHaveLength(1);
      expect(passing.criticRequests[0]!.routing).toEqual({ route: 'critic', reason: 'critic' });
      expect(passing.controller.getSnapshot().phase).toBe('ready');
    } finally {
      passing.controller.dispose();
    }

    const failing = await makeRetryFixture({
      criticVerdict: 'accept',
      gateResult: { pass: false, failures: ['product-hue'], measured: ['product-hue'] },
    });
    try {
      await failing.run();
      expect(failing.criticRequests).toHaveLength(1);
      expect(failing.criticRequests[0]!.routing).toEqual({ route: 'expert-critic', reason: 'generative-review' });
    } finally {
      failing.controller.dispose();
    }
  });

  it('selects 100% native target-component crops covering both the highest-area and lowest-delta (missed) instances', () => {
    const W = 800;
    const H = 600;
    const srcBytes = new Uint8Array(W * H * 4);
    const candBytes = new Uint8Array(W * H * 4);
    const maskRgba = new Uint8Array(W * H * 4);
    for (let i = 0; i < W * H; i += 1) {
      srcBytes.set([100, 100, 100, 255], i * 4);
      candBytes.set([100, 100, 100, 255], i * 4);
    }
    const paintRect = (x0: number, y0: number, w: number, h: number, delta: number) => {
      for (let y = y0; y < y0 + h; y += 1) {
        for (let x = x0; x < x0 + w; x += 1) {
          const off = (y * W + x) * 4;
          maskRgba.set([255, 255, 255, 255], off);
          candBytes.set([100 + delta, 100 + delta, 100 + delta, 255], off);
        }
      }
    };
    // Component 1 (top-left): largest area (100x80), strongly edited (+60).
    paintRect(20, 20, 100, 80, 60);
    // Component 2 (center): medium area (60x60), strongly edited (+55).
    paintRect(360, 260, 60, 60, 55);
    // Component 3 (bottom-right): missed instance (50x50), zero change (0).
    paintRect(700, 500, 50, 50, 0);

    const rects = generalImageTargetComponentRects(
      encodeGeneralImagePixels(W, H, srcBytes)!,
      encodeGeneralImagePixels(W, H, candBytes)!,
      encodeGeneralImagePixels(W, H, maskRgba)!,
      2,
    );
    expect(rects).toHaveLength(2);
    const contains = (outer: { x: number; y: number; width: number; height: number }, x: number, y: number) =>
      x >= outer.x && x < outer.x + outer.width && y >= outer.y && y < outer.y + outer.height;
    // Crop 1 covers largest target component (top-left); Crop 2 covers lowest-delta missed component (bottom-right).
    expect(rects.some(rect => contains(rect, 70, 60))).toBe(true);
    expect(rects.some(rect => contains(rect, 725, 525))).toBe(true);
  });

  it('skips the critic on a child candidate when deterministic gates pass and its parent lineage was accepted, but still critiques when a gate fails', async () => {
    async function runLineage(secondGate: GeneralImageDeliveryGateResult) {
      const sourceSha256 = await sha256Bytes(decodeGeneralImagePixels(sourceAsset)!);
      const protectionMaskSha256 = await sha256Bytes(decodeGeneralImagePixels(maskAsset)!);
      const serviceContextDigest = await digestGeneralImageImageServiceContext(imageService);
      const outputs = new Map<string, GeneralImageWorkingOutputProof>();
      let seq = 0;
      let lastPlanner: GeneralImageModelRequest | null = null;
      const criticRequests: GeneralImageModelRequest[] = [];
      let gateCalls = 0;

      const makeOutput = async (pixels: GeneralImagePixels, kind: 'python' | 'image-service'): Promise<GeneralImageWorkingOutputProof> => {
        const planner = lastPlanner!;
        const proof: GeneralImageWorkingOutputProof = {
          version: 'general-image-working-input-v1',
          taskId: planner.taskId,
          intentEpoch: planner.intentEpoch,
          outputId: `lineage-out-${++seq}`,
          kind,
          sourceSha256,
          protectionMaskSha256,
          scopeDigest: await digestGeneralImageWorkingScope({
            taskId: planner.taskId,
            intentEpoch: planner.intentEpoch,
            width: sourceAsset.width,
            height: sourceAsset.height,
            sourceSha256,
            protectionMaskSha256,
            serviceContextDigest,
            goal: planner.goal,
            userDirections: planner.userDirections,
            requirements: planner.requirements.map(({ id, text, proof: p }) => ({ id, text, ...(p ? { proof: p } : {}) })),
          }),
          serviceContextDigest,
          width: sourceAsset.width,
          height: sourceAsset.height,
          candidatePixelDigest: await sha256Bytes(decodeGeneralImagePixels(pixels)!),
          candidatePngDigest: 'e'.repeat(64),
          effectiveMaskSha256: protectionMaskSha256,
        };
        outputs.set(proof.outputId, proof);
        return proof;
      };

      const worker: GeneralImageWorkerPort = {
        status: vi.fn(async () => ({
          version: GENERAL_IMAGE_PROTOCOL,
          workerId: 'worker-lineage',
          runtime: 'ready' as const,
          provider: 'openai',
          model: 'planner',
          providerReady: true,
          modelRouting: GENERAL_IMAGE_TEST_POLICY,
          imageService,
          workingInput: { version: 'general-image-working-input-v1' as const, ready: true },
          continuationReview: { version: 'general-image-continuation-review-v1' as const, ready: true },
          generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true },
        })),
        propose: vi.fn(async (request: GeneralImageModelRequest) => {
          if (request.role === 'planner') {
            lastPlanner = request;
            if (request.requirements.length === 1) {
              return generalImageTestTurn(request, {
                kind: 'plan',
                requirements: ['Clean the edge.', 'Polish the tone.'],
                summary: 'Two-step refinement.',
              });
            }
            if (seq === 0) {
              return generalImageTestTurn(request, {
                kind: 'experiment',
                program: 'pass-1',
                explanation: 'First clean step.',
                requirementIds: ['req-1'],
              });
            }
            if (seq === 1) {
              return generalImageTestTurn(request, {
                kind: 'image-edit',
                sourceAssetId: 'CURRENT',
                maskAssetId: 'mask',
                prompt: 'Polish the tone on the accepted parent.',
                explanation: 'Second step on accepted lineage.',
                requirementIds: ['req-2'],
              });
            }
            return generalImageTestTurn(request, {
              kind: 'finish',
              outcome: 'partial',
              summary: 'Stopped.',
              unmet: ['req-2'],
            });
          }
          criticRequests.push(request);
          const proof = request.workingReview ? outputs.get(request.workingReview.outputId) : undefined;
          const isFirst = criticRequests.length === 1;
          const met = isFirst ? ['req-1'] : ['req-1', 'req-2'];
          const unmet = isFirst ? ['req-2'] : [];
          const turn = generalImageTestTurn(request, {
            kind: 'critique',
            verdict: 'accept',
            summary: isFirst ? 'First step accepted.' : 'Second step accepted.',
            issues: [],
            metRequirementIds: met,
            unmetRequirementIds: unmet,
          });
          return proof
            ? {
                ...turn,
                workingAcceptedReview: {
                  version: 'general-image-working-input-v1' as const,
                  taskId: request.taskId,
                  intentEpoch: request.intentEpoch,
                  outputId: proof.outputId,
                  acceptedReviewId: `accepted-${String(criticRequests.length)}`,
                  scopeDigest: proof.scopeDigest,
                  candidatePixelDigest: proof.candidatePixelDigest,
                  reviewInputDigest: 'c'.repeat(64),
                  routingPolicyId: request.routingPolicyId,
                  model: turn.receipt.model,
                  metRequirementIds: met,
                  unmetRequirementIds: unmet,
                },
              }
            : turn;
        }),
        experiment: vi.fn(async () => {
          const pixels = editedPixels(25);
          return {
            kind: 'candidate' as const,
            pixels,
            workingOutput: await makeOutput(pixels, 'python'),
            report: { summary: 'Local pass 1', measurements: {} },
          };
        }),
        activateWorkingInput: vi.fn(async (req) => ({
          ...req,
          activationId: 'current',
          candidatePixelDigest: outputs.get(req.outputId)!.candidatePixelDigest,
          width: sourceAsset.width,
          height: sourceAsset.height,
          expiresAt: Date.now() + 60_000,
        })),
        imageEdit: vi.fn(async () => {
          const pixels = editedPixels(45);
          return {
            pixels,
            workingOutput: await makeOutput(pixels, 'image-service'),
            summary: 'Refined pass 2',
            measurements: {},
            chargedMicros: 50_000,
            costStatus: 'actual' as const,
            reservedMicros: 1_500_000,
          };
        }),
        cancel: vi.fn(async () => undefined),
      };

      const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn() }, {
        createTaskId: () => 'task-lineage',
        createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
        deliveryPolicy: {
          gate: () => (++gateCalls === 1 ? { pass: true, failures: [], measured: ['product-hue'] } : secondGate),
          gateVetoesAccept: true,
        },
      });
      controller.setPace('until-complete');
      try {
        await controller.start({
          goal: 'Clean the edge and polish the tone.',
          assets: [sourceAsset, maskAsset],
          areaEdit: true,
          areaOrigin: 'person',
          binding: { documentId: 'doc-lineage', revision: 1, generation: 1 },
          sourceKey: 'src-lineage',
          sharePreviews: true,
          maxImageCostMicros: 10_000_000,
          maxModelCostMicros: 5_000_000,
        });
        return { snapshot: controller.getSnapshot(), criticRequests };
      } finally {
        controller.dispose();
      }
    }

    const skipped = await runLineage({ pass: true, failures: [], measured: ['product-hue'] });
    expect(skipped.snapshot.phase).toBe('ready');
    expect(skipped.snapshot.candidates).toHaveLength(2);
    expect(skipped.snapshot.candidates[1]!.review).toBe('accepted');
    // Critic ran once for candidate 1 and was skipped for candidate 2 (1 instead of 2).
    expect(skipped.criticRequests).toHaveLength(1);
    expect(skipped.criticRequests[0]!.routing.route).toBe('critic');

    const gateFailed = await runLineage({ pass: false, failures: ['product-hue'], measured: ['product-hue'] });
    // When a deterministic gate fails on the child candidate, critic is NOT skipped.
    expect(gateFailed.criticRequests).toHaveLength(2);
    expect(gateFailed.criticRequests.map(request => request.routing.route)).toEqual(['critic', 'expert-critic']);
  });

  it.each(['image service', 'sandbox', 'private source'] as const)('respects scope in the region-chain path with a %s', async (route) => {
    const useSandbox = route === 'sandbox';
    const sharePreviews = route !== 'private source';
    const program = 'def edit(images, context): return images["source"]';
    const sourceSha256 = await sha256Bytes(decodeGeneralImagePixels(sourceAsset)!);
    const regionAlpha = new Uint8Array(sourceAsset.width * sourceAsset.height);
    regionAlpha.fill(255, 0, 4);
    const regionAlphaBase64 = btoa(String.fromCharCode(...regionAlpha));
    const regionMaskSha256 = await sha256Bytes(regionAlpha);
    const regionCapabilities = [{
      modelId: 'sam3.1-multiplex',
      checkpointSha256: 'a'.repeat(64),
      scoreModes: [{ promptKind: 'text' as const, scoreKind: 'detector-confidence' as const }],
    }] as const;
    const plannerRequests: GeneralImageModelRequest[] = [];
    const criticRequests: GeneralImageModelRequest[] = [];
    let gateCalls = 0;

    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'worker-chain',
        runtime: 'ready' as const,
        provider: 'openai',
        model: 'planner',
        providerReady: true,
        modelRouting: GENERAL_IMAGE_TEST_POLICY,
        imageService,
        regionCapabilities,
        generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true },
      })),
      prewarmPhoto: vi.fn(() => new Promise<never>(() => {})),
      propose: vi.fn(async (request: GeneralImageModelRequest) => {
        if (request.role === 'planner') {
          plannerRequests.push(request);
          if (!sharePreviews) return generalImageTestTurn(request, { kind: 'finish', outcome: 'unsupported', summary: 'Photo sharing is off.', unmet: [] });
          return generalImageTestTurn(request, {
            kind: 'plan',
            requirements: ['Remove the red promotional text.'],
            summary: 'Segment text and erase it in one chained step.',
            initialAction: {
              kind: 'chain',
              steps: [{
                id: '$1',
                operation: { kind: 'segment', sourceAssetId: 'source', modelId: 'sam3.1-multiplex', prompt: { kind: 'text', text: 'red promotional text', exemplarBox: null } },
                minCoverage: 0.05,
                maxCoverage: 0.9,
                minScore: 0.5,
                scoreKind: 'detector-confidence',
              }],
              edit: useSandbox ? { stepId: '$1', program } : { stepId: '$1', prompt: 'LOCAL EDIT: remove the red promotional text cleanly.' },
              explanation: 'Segment and remove the red text in one turn.',
            },
          });
        }
        criticRequests.push(request);
        return generalImageTestTurn(request, {
          kind: 'critique',
          verdict: 'accept',
          summary: 'Removed the red text cleanly.',
          issues: [],
          metRequirementIds: ['req-1'],
          unmetRequirementIds: [],
        });
      }),
      region: vi.fn(),
      regionChain: vi.fn(async (req) => ({
        attemptedSteps: 1,
        regions: [{
          id: 'region_1_1',
          taskId: req.taskId,
          intentEpoch: req.intentEpoch,
          sourceAssetId: 'source',
          sourceSha256,
          maskSha256: regionMaskSha256,
          width: sourceAsset.width,
          height: sourceAsset.height,
          provenance: 'model' as const,
          modelId: 'sam3.1-multiplex',
          checkpointSha256: 'a'.repeat(64),
          version: 1,
          bounds: { x: 0, y: 0, width: 4, height: 1 },
          coverage: 0.5,
          parentIds: [],
          overlayPreviewId: null,
          score: 0.92,
          scoreKind: 'detector-confidence' as const,
          alpha8Base64: regionAlphaBase64,
        }],
        evictedRegionIds: [],
        targetRegionId: 'region_1_1',
        feedback: 'Region chain completed.',
      })),
      experiment: vi.fn(async () => ({
        kind: 'candidate' as const,
        pixels: editedPixels(30),
        report: { summary: 'Removed the red text.', measurements: {} },
      })),
      imageEdit: vi.fn(async () => ({
        pixels: editedPixels(30),
        summary: 'Removed the red text.',
        measurements: {},
        chargedMicros: 50_000,
        costStatus: 'actual' as const,
        reservedMicros: 1_500_000,
      })),
      cancel: vi.fn(async () => undefined),
    };

    const publish = vi.fn();
    const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish }, {
      createTaskId: () => 'task-chain',
      createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
      deliveryPolicy: {
        gate: () => {
          gateCalls += 1;
          return { pass: true, failures: [], measured: ['product-hue'] };
        },
        gateVetoesAccept: true,
      },
    });
    try {
      await controller.start({
        goal: 'Remove the red promotional text. Keep the mailbox exactly as it is.',
        assets: [sourceAsset],
        binding: { documentId: 'doc-chain', revision: 1, generation: 1 },
        sourceKey: 'src-chain',
        sharePreviews,
        maxImageCostMicros: route === 'image service' ? 10_000_000 : 0,
        maxModelCostMicros: 5_000_000,
      });
      if (!sharePreviews) {
        expect(worker.prewarmPhoto).not.toHaveBeenCalled();
        expect(worker.experiment).not.toHaveBeenCalled();
        expect(worker.imageEdit).not.toHaveBeenCalled();
        return;
      }
      expect(controller.getSnapshot().phase).toBe('ready');
      expect(plannerRequests).toHaveLength(1);
      expect(worker.regionChain).toHaveBeenCalledTimes(1);
      expect(worker.prewarmPhoto).toHaveBeenCalledOnce();
      expect(vi.mocked(worker.prewarmPhoto!).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(worker.propose).mock.invocationCallOrder[0]!);
      expect(plannerRequests[0]?.regionChainExperiment).toBe(true);
      expect(publish).not.toHaveBeenCalled();
      if (useSandbox) {
        expect(worker.imageEdit).not.toHaveBeenCalled();
        expect(worker.experiment).toHaveBeenCalledOnce();
        expect(worker.experiment).toHaveBeenCalledWith(expect.objectContaining({ program, targetRegionId: 'region_1_1' }), expect.any(AbortSignal));
      } else {
        expect(worker.imageEdit).toHaveBeenCalledOnce();
        expect(vi.mocked(worker.imageEdit).mock.calls[0]![0].targetRegionId).toBe('region_1_1');
      }
      expect(gateCalls).toBe(1);
      expect(criticRequests).toHaveLength(1);
      expect(criticRequests[0]!.routing.route).toBe('critic');
    } finally {
      controller.dispose();
    }
  });

  it('uses routine critic on intermediate retries and clean-gate finals, and expert-critic only on a final candidate whose gates did not pass cleanly', async () => {
    let runSeq = 0;

    async function runTwoCallGateSequence(gates: readonly GeneralImageDeliveryGateResult[]) {
      let gateIndex = 0;
      const sourceSha256 = await sha256Bytes(decodeGeneralImagePixels(sourceAsset)!);
      const protectionMaskSha256 = await sha256Bytes(decodeGeneralImagePixels(maskAsset)!);
      const serviceContextDigest = await digestGeneralImageImageServiceContext(imageService);
      let editCalls = 0;
      const criticRequests: GeneralImageModelRequest[] = [];
      let lastPlanner: GeneralImageModelRequest | null = null;
      const worker: GeneralImageWorkerPort = {
        status: vi.fn(async () => ({
          version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker-routing', runtime: 'ready' as const,
          provider: 'openai', model: 'planner', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY,
          imageService,
          generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true },
        })),
        propose: vi.fn(async (request: GeneralImageModelRequest) => {
          if (request.role === 'planner') {
            lastPlanner = request;
            return generalImageTestTurn(request, { kind: 'image-edit', sourceAssetId: 'source', maskAssetId: 'mask', prompt: 'Refine glass', explanation: 'Refine glass' });
          }
          criticRequests.push(request);
          const isFinal = criticRequests.length >= 2;
          return generalImageTestTurn(request, {
            kind: 'critique',
            verdict: isFinal ? 'accept' : 'revise',
            summary: isFinal ? 'Clean.' : 'Needs another pass.',
            issues: isFinal ? [] : ['Still faint.'],
            metRequirementIds: isFinal ? ['req-1'] : [],
            unmetRequirementIds: isFinal ? [] : ['req-1'],
          });
        }),
        experiment: vi.fn(),
        imageEdit: vi.fn(async () => {
          editCalls += 1;
          const pixels = editedPixels(15 * editCalls);
          const planner = lastPlanner!;
          return {
            pixels,
            workingOutput: {
              version: 'general-image-working-input-v1' as const,
              taskId: planner.taskId,
              intentEpoch: planner.intentEpoch,
              outputId: `out-${String(editCalls)}`,
              kind: 'image-service' as const,
              sourceSha256,
              protectionMaskSha256,
              scopeDigest: await digestGeneralImageWorkingScope({ taskId: planner.taskId, intentEpoch: planner.intentEpoch, width: sourceAsset.width, height: sourceAsset.height, sourceSha256, protectionMaskSha256, serviceContextDigest, goal: planner.goal, userDirections: planner.userDirections, requirements: planner.requirements.map(({ id, text, proof: p }) => ({ id, text, ...(p ? { proof: p } : {}) })) }),
              serviceContextDigest,
              width: sourceAsset.width,
              height: sourceAsset.height,
              candidatePixelDigest: await sha256Bytes(decodeGeneralImagePixels(pixels)!),
              candidatePngDigest: 'b'.repeat(64),
              effectiveMaskSha256: protectionMaskSha256,
            },
            summary: `Pass ${String(editCalls)}`,
            measurements: {},
            chargedMicros: 50_000,
            costStatus: 'actual' as const,
            reservedMicros: 1_500_000,
          };
        }),
        cancel: vi.fn(async () => undefined),
      };
      const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn() }, {
        createTaskId: () => `task-route-${++runSeq}`,
        createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
        maxAutoImageRepairs: 1,
        deliveryPolicy: { gate: () => gates[Math.min(gateIndex++, gates.length - 1)]!, gateVetoesAccept: true },
      });
      try {
        await controller.start({ goal: 'Refine glass', assets: [sourceAsset, maskAsset], areaEdit: true, areaOrigin: 'person', binding: { documentId: 'doc-r', revision: 1, generation: 1 }, sourceKey: 'src-r', sharePreviews: true, maxImageCostMicros: 10_000_000, maxModelCostMicros: 5_000_000 });
        return criticRequests.map(r => r.routing.route);
      } finally {
        controller.dispose();
      }
    }

    const passGate: GeneralImageDeliveryGateResult = { pass: true, failures: [], measured: ['product-hue'] };
    const failGate: GeneralImageDeliveryGateResult = { pass: false, failures: ['product-hue'], measured: ['product-hue'] };
    // Intermediate failing gate -> routine critic; final passing gate -> routine critic.
    expect(await runTwoCallGateSequence([failGate, passGate])).toEqual(['critic', 'critic']);
    // Intermediate failing gate -> routine critic; final failing gate -> expert-critic.
    expect(await runTwoCallGateSequence([failGate, failGate])).toEqual(['critic', 'expert-critic']);
  });
});
