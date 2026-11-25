import { describe, expect, it, vi } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { generalImageVerificationRubric } from '@/lib/automation/generalImage/boundedVerification';
import { GeneralImageImageServiceError } from '@/lib/automation/generalImage/errors';
import { digestGeneralImageImageServiceContext } from '@/lib/automation/generalImage/imageServiceContext';
import { digestGeneralImageWorkingScope } from '@/lib/automation/generalImage/workingInputProtocol';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, type GeneralImageRepairActivationRequest } from '@/lib/automation/generalImage/repairInputTypes';
import type { GeneralImageRegionResource } from '@/lib/automation/generalImage/regionTypes';
import type { GeneralImageWorkingOutputProof } from '@/lib/automation/generalImage/workingInputTypes';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageAsset,
  type GeneralImageCanvasPort,
  type GeneralImageModelRequest,
  type GeneralImagePixels,
  type GeneralImageWorkerPort,
} from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { createGeneralImageTaskController, GENERAL_IMAGE_MAX_CONSECUTIVE_REGION_TURNS } from './generalImageTaskController';

const W = 20;
const H = 20;

function solidPixels(r: number, g: number, b: number, a = 255): GeneralImagePixels {
  const bytes = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i += 1) bytes.set([r, g, b, a], i * 4);
  return encodeGeneralImagePixels(W, H, bytes)!;
}

function rectMaskAlpha(rects: readonly Readonly<{ x: number; y: number; w: number; h: number }>[]): Uint8Array {
  const alpha = new Uint8Array(W * H);
  for (const rect of rects) {
    for (let y = rect.y; y < rect.y + rect.h; y += 1) {
      for (let x = rect.x; x < rect.x + rect.w; x += 1) {
        alpha[y * W + x] = 255;
      }
    }
  }
  return alpha;
}

function alphaMaskAsset(id: string, alpha: Uint8Array): GeneralImageAsset {
  const rgba = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i += 1) rgba[i * 4 + 3] = alpha[i]!;
  return { id, name: id, role: 'mask', ...encodeGeneralImagePixels(W, H, rgba)! };
}

async function makeRegion(id: string, taskId: string, source: GeneralImageAsset, alpha: Uint8Array): Promise<GeneralImageRegionResource> {
  const sourceSha256 = await sha256Bytes(decodeGeneralImagePixels(source)!);
  const maskSha256 = await sha256Bytes(alpha);
  let minX = W;
  let minY = H;
  let maxX = -1;
  let maxY = -1;
  let count = 0;
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      if (alpha[y * W + x]! > 0) {
        count += 1;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  return {
    id,
    taskId,
    intentEpoch: 0,
    sourceAssetId: source.id,
    sourceSha256,
    maskSha256,
    width: W,
    height: H,
    provenance: 'model',
    modelId: 'sam3.1-multiplex',
    checkpointSha256: 'a'.repeat(64),
    version: 1,
    bounds: count > 0 ? { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 } : { x: 0, y: 0, width: 1, height: 1 },
    coverage: count / (W * H),
    score: 0.9,
    scoreKind: 'detector-confidence',
    parentIds: [],
    overlayPreviewId: null,
    alpha8Base64: Buffer.from(alpha).toString('base64'),
  };
}

describe('glass single-pane refusal and REPAIR advertisement guard', () => {
  it('hides image-edit immediately after a singlePaneCrop multi-pane refusal and never advertises REPAIR image-edit on glass-contents tasks', async () => {
    const source: GeneralImageAsset = { id: 'source', name: 'lockers.png', role: 'source', ...solidPixels(100, 110, 120) };
    // Two disjoint panes (multi-pane mask) -> prepareGeneralImageSinglePanePixels returns null.
    const multiPaneAlpha = rectMaskAlpha([
      { x: 2, y: 2, w: 5, h: 5 },
      { x: 12, y: 12, w: 5, h: 5 },
    ]);
    const multiPaneMask = alphaMaskAsset('mask', multiPaneAlpha);
    const service = { provider: 'openai' as const, model: 'gpt-image-2.6-sunburst', maxCostMicrosPerCall: 500_000, executionRevision: 'fixed' };
    const sourceSha256 = await sha256Bytes(decodeGeneralImagePixels(source)!);
    const maskSha256 = await sha256Bytes(decodeGeneralImagePixels(multiPaneMask)!);
    const serviceContextDigest = await digestGeneralImageImageServiceContext(service);

    const plannerRequests: GeneralImageModelRequest[] = [];
    const outputs = new Map<string, GeneralImageWorkingOutputProof>();
    let expSeq = 0;
    let lastPlanner!: GeneralImageModelRequest;

    async function makeProof(pixels: GeneralImagePixels): Promise<GeneralImageWorkingOutputProof> {
      const proof: GeneralImageWorkingOutputProof = {
        version: 'general-image-working-input-v1',
        taskId: lastPlanner.taskId,
        intentEpoch: lastPlanner.intentEpoch,
        outputId: `out-${++expSeq}`,
        kind: 'python',
        sourceSha256,
        protectionMaskSha256: maskSha256,
        scopeDigest: await digestGeneralImageWorkingScope({
          taskId: lastPlanner.taskId,
          intentEpoch: lastPlanner.intentEpoch,
          width: W,
          height: H,
          sourceSha256,
          protectionMaskSha256: maskSha256,
          serviceContextDigest,
          goal: lastPlanner.goal,
          userDirections: lastPlanner.userDirections,
          requirements: lastPlanner.requirements.map(({ id, text, proof: reqProof }) => ({ id, text, ...(reqProof ? { proof: reqProof } : {}) })),
        }),
        serviceContextDigest,
        width: W,
        height: H,
        candidatePixelDigest: await sha256Bytes(decodeGeneralImagePixels(pixels)!),
        candidatePngDigest: 'b'.repeat(64),
        effectiveMaskSha256: maskSha256,
      };
      outputs.set(proof.outputId, proof);
      return proof;
    }

    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'worker-glass',
        runtime: 'ready' as const,
        provider: 'openai',
        model: 'test-model',
        providerReady: true,
        modelRouting: GENERAL_IMAGE_TEST_POLICY,
        imageService: service,
        glassRelight: true as const,
        repairInput: { version: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, ready: true },
        generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true },
      })),
      propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
        if (request.role === 'planner') {
          lastPlanner = request;
          plannerRequests.push(request);
          const turn = plannerRequests.length;
          if (turn <= 2) {
            return generalImageTestTurn(request, {
              kind: 'experiment',
              program: `def edit(images, context):\n    return images  # glass ${turn}`,
              explanation: `Local glass attempt ${turn}.`,
            });
          }
          if (turn === 3 && request.imageServicesAllowed) {
            // After 2 failed local attempts, planner tries multi-pane source image-edit -> singlePaneCrop refuses and hides image-edit.
            return generalImageTestTurn(request, {
              kind: 'image-edit',
              sourceAssetId: 'source',
              maskAssetId: 'mask',
              prompt: 'Relight all locker panes.',
              explanation: 'Multi-pane glass image-edit.',
            });
          }
          return generalImageTestTurn(request, {
            kind: 'finish',
            outcome: 'partial',
            summary: 'Multi-pane glass fallback is unavailable; stopped after on-device attempts.',
            unmet: ['Multi-pane interior lighting'],
          });
        }
        const proof = outputs.get(request.workingReview!.outputId)!;
        const critique = generalImageTestTurn(request, {
          kind: 'critique',
          verdict: 'revise',
          summary: 'Items behind glass still look pasted in.',
          issues: ['Items behind glass still look pasted in.'],
          metRequirementIds: [],
          unmetRequirementIds: ['req-1'],
        });
        return {
          ...critique,
          workingRepairReview: {
            version: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA,
            purpose: 'reviewed-repair',
            verdict: 'revise',
            taskId: request.taskId,
            intentEpoch: request.intentEpoch,
            outputId: proof.outputId,
            reviseReviewId: `rev-${proof.outputId}`,
            reviewSequence: expSeq,
            scopeDigest: proof.scopeDigest,
            candidatePixelDigest: proof.candidatePixelDigest,
            candidatePngDigest: proof.candidatePngDigest,
            effectiveMaskSha256: proof.effectiveMaskSha256,
            reviewInputDigest: 'c'.repeat(64),
            routingPolicyId: request.routingPolicyId,
            route: 'critic',
            model: critique.receipt.model,
            summary: 'Items behind glass still look pasted in.',
            issues: ['Items behind glass still look pasted in.'],
            metRequirementIds: [],
            unmetRequirementIds: ['req-1'],
          },
        };
      }),
      experiment: vi.fn(async () => {
        const bytes = decodeGeneralImagePixels(source)!;
        const delta = expSeq === 0 ? 12 : 24;
        for (let y = 2; y < 7; y += 1) {
          for (let x = 2; x < 7; x += 1) {
            const p = (y * W + x) * 4;
            bytes[p] = Math.max(0, bytes[p]! - delta);
          }
        }
        const pixels = encodeGeneralImagePixels(W, H, bytes)!;
        return { kind: 'candidate' as const, pixels, workingOutput: await makeProof(pixels), report: { summary: `Glass local ${expSeq}`, measurements: {} } };
      }),
      activateRepairInput: vi.fn(async (req: GeneralImageRepairActivationRequest) => ({
        ...req,
        activationId: `act-${req.outputId}`,
        candidatePixelDigest: outputs.get(req.outputId)!.candidatePixelDigest,
        candidatePngDigest: outputs.get(req.outputId)!.candidatePngDigest,
        expiresAt: Date.now() + 60_000,
      })),
      imageEdit: vi.fn(async () => { throw new Error('Must never dispatch multi-pane glass image-edit.'); }),
      cancel: vi.fn(async () => undefined),
    };
    const canvas: GeneralImageCanvasPort = { capture: vi.fn(), publish: vi.fn() };
    const controller = createGeneralImageTaskController(worker, canvas, {
      now: () => 0,
      createTaskId: () => 'task-glass-loop',
    });

    await controller.start({
      goal: 'The things inside the lockers look pasted in. Make what you see through the locker glass look real.',
      assets: [source, multiPaneMask],
      areaOrigin: 'person',
      binding: { documentId: 'doc-glass', revision: 1, generation: 1 },
      sourceKey: null,
      sharePreviews: true,
      maxImageCostMicros: 2_000_000,
      maxModelCostMicros: 5_000_000,
    });

    const snap = controller.getSnapshot();
    controller.dispose();

    expect(worker.imageEdit).not.toHaveBeenCalled();
    // Never advertises REPAIR image-edit on any glass-contents turn (eliminates the 30-turn T1-glass REPAIR loop).
    expect(plannerRequests.every(req => req.repairInput === undefined)).toBe(true);
    // Turn 3 had imageServicesAllowed: true before singlePaneCrop refused the multi-pane mask.
    expect(plannerRequests[2]!.imageServicesAllowed).toBe(true);
    // Turn 4 hides image-edit immediately after the singlePaneCrop refusal and names the reason.
    expect(plannerRequests[3]!.imageServicesAllowed).toBe(false);
    expect(plannerRequests[3]!.feedback).toContain('single-pane fallback limit');
    expect(snap.journal.some(entry => entry.summary.includes('exceeds the single-pane fallback limit'))).toBe(true);
    expect(snap).toMatchObject({ phase: 'partial', terminalReason: 'planner-complete' });
  });

  it('still allows a valid single-pane glass image-edit after two failed local attempts', async () => {
    const source: GeneralImageAsset = { id: 'source', name: 'single-cubby.png', role: 'source', ...solidPixels(100, 110, 120) };
    // Single 5x5 pane (25 / 400 = 6.25% <= 25% with a 3x3 interior).
    const singlePaneAlpha = rectMaskAlpha([{ x: 4, y: 4, w: 5, h: 5 }]);
    const singlePaneRegion = await makeRegion('region-1', 'task-glass-single', source, singlePaneAlpha);
    const service = { provider: 'openai' as const, model: 'gpt-image-2.6-sunburst', maxCostMicrosPerCall: 500_000, executionRevision: 'fixed' };

    let turn = 0;
    let exp = 0;
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'worker-glass-single',
        runtime: 'ready' as const,
        provider: 'openai',
        model: 'test-model',
        providerReady: true,
        modelRouting: GENERAL_IMAGE_TEST_POLICY,
        imageService: service,
        glassRelight: true as const,
        regionCapabilities: [{ modelId: 'sam3.1-multiplex', checkpointSha256: 'a'.repeat(64), scoreModes: [{ promptKind: 'text' as const, scoreKind: 'detector-confidence' as const }] }],
        generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true },
      })),
      propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
        if (request.role === 'planner') {
          turn += 1;
          if (turn === 1) {
            return generalImageTestTurn(request, {
              kind: 'region',
              operation: { kind: 'segment', sourceAssetId: 'source', modelId: 'sam3.1-multiplex', prompt: { kind: 'text', text: 'cubby', exemplarBox: null } },
              explanation: 'Locate the single cubby.',
            });
          }
          if (turn <= 3) {
            return generalImageTestTurn(request, {
              kind: 'experiment',
              targetRegionId: 'region-1',
              program: `def edit(images, context):\n    return images  # try ${turn}`,
              explanation: `Local attempt ${turn - 1}.`,
            });
          }
          return generalImageTestTurn(request, {
            kind: 'image-edit',
            sourceAssetId: 'source',
            maskAssetId: null,
            targetRegionId: 'region-1',
            prompt: 'Relight the single cubby behind glass.',
            explanation: 'Single-pane fallback.',
          });
        }
        return generalImageTestTurn(request, {
          kind: 'critique',
          verdict: turn >= 4 ? 'accept' : 'revise',
          summary: turn >= 4 ? 'Single cubby looks natural behind glass.' : 'Still flat.',
          issues: turn >= 4 ? [] : ['Still flat.'],
          metRequirementIds: turn >= 4 ? ['req-1'] : [],
          unmetRequirementIds: turn >= 4 ? [] : ['req-1'],
        });
      }),
      region: vi.fn(async () => ({
        regions: [singlePaneRegion],
        outcome: { kind: 'instances' as const, matchedCount: 1, returnedCount: 1, hasMore: false },
      })),
      experiment: vi.fn(async () => {
        exp += 1;
        const bytes = decodeGeneralImagePixels(source)!;
        for (let y = 4; y < 9; y += 1) {
          for (let x = 4; x < 9; x += 1) bytes[(y * W + x) * 4] = Math.max(0, 100 - exp * 15);
        }
        return { kind: 'candidate' as const, pixels: encodeGeneralImagePixels(W, H, bytes)!, report: { summary: `Local ${exp}`, measurements: {} } };
      }),
      imageEdit: vi.fn(async () => {
        const bytes = decodeGeneralImagePixels(source)!;
        for (let y = 4; y < 9; y += 1) {
          for (let x = 4; x < 9; x += 1) bytes[(y * W + x) * 4] = 55;
        }
        return {
          pixels: encodeGeneralImagePixels(W, H, bytes)!,
          summary: 'Single pane relit.',
          measurements: {},
          chargedMicros: 50_000,
          reservedMicros: 500_000,
          costStatus: 'actual' as const,
        };
      }),
      cancel: vi.fn(async () => undefined),
    };
    const canvas: GeneralImageCanvasPort = { capture: vi.fn(), publish: vi.fn() };
    const controller = createGeneralImageTaskController(worker, canvas, {
      now: () => 0,
      createTaskId: () => 'task-glass-single',
    });

    await controller.start({
      goal: 'Make only the single red case look like it is behind real locker glass.',
      assets: [source],
      binding: { documentId: 'doc-glass-single', revision: 1, generation: 1 },
      sourceKey: null,
      sharePreviews: true,
      maxImageCostMicros: 2_000_000,
      maxModelCostMicros: 5_000_000,
    });

    expect(worker.imageEdit).toHaveBeenCalledTimes(1);
    expect(vi.mocked(worker.imageEdit).mock.calls[0]![0].singlePaneCrop).toBe(true);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'ready', terminalReason: 'accepted' });
    controller.dispose();
  });
});

describe('repeated consecutive region turn cap', () => {
  it('caps consecutive region turns at two once usable regions are retained, redirects a third region attempt, and unlocks region budget after an edit', async () => {
    expect(GENERAL_IMAGE_MAX_CONSECUTIVE_REGION_TURNS).toBe(2);
    const source: GeneralImageAsset = { id: 'source', name: 'warehouse-composite.png', role: 'source', ...solidPixels(140, 145, 150) };
    const regionLockers = await makeRegion('region-lockers', 'task-reg-cap', source, rectMaskAlpha([{ x: 0, y: 2, w: 10, h: 12 }]));
    const regionFloor = await makeRegion('region-floor', 'task-reg-cap', source, rectMaskAlpha([{ x: 0, y: 14, w: 20, h: 6 }]));
    const regionPeople = await makeRegion('region-people', 'task-reg-cap', source, rectMaskAlpha([{ x: 12, y: 2, w: 6, h: 12 }]));

    const plannerRequests: GeneralImageModelRequest[] = [];
    let regionCalls = 0;
    let expCalls = 0;
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'worker-reg-cap',
        runtime: 'ready' as const,
        provider: 'openai',
        model: 'test-model',
        providerReady: true,
        modelRouting: GENERAL_IMAGE_TEST_POLICY,
        imageService: null,
        regionCapabilities: [{ modelId: 'sam3.1-multiplex', checkpointSha256: 'a'.repeat(64), scoreModes: [{ promptKind: 'text' as const, scoreKind: 'detector-confidence' as const }] }],
      })),
      propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
        if (request.role === 'planner') {
          plannerRequests.push(request);
          const turn = plannerRequests.length;
          // Turns 1 & 2: two consecutive region turns (lockers, floor).
          if (turn === 1) {
            return generalImageTestTurn(request, {
              kind: 'region',
              operation: { kind: 'segment', sourceAssetId: 'source', modelId: 'sam3.1-multiplex', prompt: { kind: 'text', text: 'lockers', exemplarBox: null } },
              explanation: 'Segment lockers.',
            });
          }
          if (turn === 2) {
            return generalImageTestTurn(request, {
              kind: 'region',
              operation: { kind: 'segment', sourceAssetId: 'source', modelId: 'sam3.1-multiplex', prompt: { kind: 'text', text: 'floor', exemplarBox: null } },
              explanation: 'Segment floor.',
            });
          }
          // Turn 3: even if a stubborn planner tries a 3rd consecutive region turn, controller redirects without calling worker.region.
          if (turn === 3) {
            return generalImageTestTurn(request, {
              kind: 'region',
              operation: { kind: 'segment', sourceAssetId: 'source', modelId: 'sam3.1-multiplex', prompt: { kind: 'text', text: 'people', exemplarBox: null } },
              explanation: 'Try 3rd consecutive region.',
            });
          }
          // Turn 4: run an edit -> resets consecutive region turn counter.
          if (turn === 4) {
            return generalImageTestTurn(request, {
              kind: 'experiment',
              targetRegionId: 'region-lockers',
              program: 'def edit(images, context):\n    return images  # ground pass 1',
              explanation: 'Apply grounding edit.',
            });
          }
          // Turn 5 (after revise): remaining region budget is unlocked again!
          if (turn === 5) {
            return generalImageTestTurn(request, {
              kind: 'region',
              operation: { kind: 'segment', sourceAssetId: 'source', modelId: 'sam3.1-multiplex', prompt: { kind: 'text', text: 'people', exemplarBox: null } },
              explanation: 'Now segment people for repair.',
            });
          }
          return generalImageTestTurn(request, {
            kind: 'experiment',
            targetRegionId: 'region-floor',
            program: 'def edit(images, context):\n    return images  # ground pass 2',
            explanation: 'Apply refined grounding edit.',
          });
        }
        const accept = expCalls >= 2;
        return generalImageTestTurn(request, {
          kind: 'critique',
          verdict: accept ? 'accept' : 'revise',
          summary: accept ? 'Grounded cleanly.' : 'Needs people protection.',
          issues: accept ? [] : ['Needs people protection.'],
          metRequirementIds: accept ? ['req-1'] : [],
          unmetRequirementIds: accept ? [] : ['req-1'],
        });
      }),
      region: vi.fn(async () => {
        regionCalls += 1;
        const picked = regionCalls === 1 ? regionLockers : regionCalls === 2 ? regionFloor : regionPeople;
        return { regions: [picked], outcome: { kind: 'instances' as const, matchedCount: 1, returnedCount: 1, hasMore: false } };
      }),
      experiment: vi.fn(async () => {
        expCalls += 1;
        const bytes = decodeGeneralImagePixels(source)!;
        const yStart = expCalls === 1 ? 2 : 14;
        for (let y = yStart; y < yStart + 4; y += 1) {
          for (let x = 0; x < 6; x += 1) bytes[(y * W + x) * 4] = 80;
        }
        return { kind: 'candidate' as const, pixels: encodeGeneralImagePixels(W, H, bytes)!, report: { summary: `Pass ${expCalls}`, measurements: {} } };
      }),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };
    const canvas: GeneralImageCanvasPort = { capture: vi.fn(), publish: vi.fn() };
    const controller = createGeneralImageTaskController(worker, canvas, {
      now: () => 0,
      createTaskId: () => 'task-reg-cap',
      capConsecutiveRegionTurns: true,
    });

    await controller.start({
      goal: 'Make the composite lockers look grounded on the warehouse floor.',
      assets: [source],
      binding: { documentId: 'doc-reg', revision: 1, generation: 1 },
      sourceKey: null,
      sharePreviews: true,
      maxImageCostMicros: 0,
      maxModelCostMicros: 5_000_000,
    });

    const snap = controller.getSnapshot();
    controller.dispose();

    // Turn 1 & 2 saw remainingRegionOperations 8, 7; Turn 3 saw 0 (capped at 2 consecutive region turns)!
    expect(plannerRequests[0]!.remainingRegionOperations).toBe(8);
    expect(plannerRequests[1]!.remainingRegionOperations).toBe(7);
    expect(plannerRequests[2]!.remainingRegionOperations).toBe(0);
    expect(plannerRequests[2]!.feedback).toContain('Two consecutive region turns already retained usable regions');
    // Turn 3's stubborn region attempt was redirected without calling worker.region (so Turn 4 still sees 0 until edit runs).
    expect(plannerRequests[3]!.remainingRegionOperations).toBe(0);
    // After Turn 4's edit, Turn 5 sees remaining budget unlocked (6 remaining)!
    expect(plannerRequests[4]!.remainingRegionOperations).toBe(6);
    expect(worker.region).toHaveBeenCalledTimes(3);
    expect(snap).toMatchObject({ phase: 'ready', terminalReason: 'accepted' });
  });

  it('leaves consecutive region turns uncapped by default until capConsecutiveRegionTurns is opted in', async () => {
    const source: GeneralImageAsset = { id: 'source', name: 'warehouse-default.png', role: 'source', ...solidPixels(140, 145, 150) };
    const regionA = await makeRegion('region-a', 'task-reg-default', source, rectMaskAlpha([{ x: 0, y: 2, w: 8, h: 8 }]));
    const regionB = await makeRegion('region-b', 'task-reg-default', source, rectMaskAlpha([{ x: 10, y: 2, w: 8, h: 8 }]));
    const regionC = await makeRegion('region-c', 'task-reg-default', source, rectMaskAlpha([{ x: 0, y: 12, w: 8, h: 6 }]));
    const plannerRequests: GeneralImageModelRequest[] = [];
    let regionCalls = 0;
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'worker-reg-default',
        runtime: 'ready' as const,
        provider: 'openai',
        model: 'test-model',
        providerReady: true,
        modelRouting: GENERAL_IMAGE_TEST_POLICY,
        imageService: null,
        regionCapabilities: [{ modelId: 'sam3.1-multiplex', checkpointSha256: 'a'.repeat(64), scoreModes: [{ promptKind: 'text' as const, scoreKind: 'detector-confidence' as const }] }],
      })),
      propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
        plannerRequests.push(request);
        const turn = plannerRequests.length;
        if (turn <= 3) {
          return generalImageTestTurn(request, {
            kind: 'region',
            operation: { kind: 'segment', sourceAssetId: 'source', modelId: 'sam3.1-multiplex', prompt: { kind: 'text', text: `item-${turn}`, exemplarBox: null } },
            explanation: `Segment ${turn}.`,
          });
        }
        return generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Done.', unmet: ['edit'] });
      }),
      region: vi.fn(async () => {
        regionCalls += 1;
        return { regions: [regionCalls === 1 ? regionA : regionCalls === 2 ? regionB : regionC], outcome: { kind: 'instances' as const, matchedCount: 1, returnedCount: 1, hasMore: false } };
      }),
      experiment: vi.fn(),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };
    const canvas: GeneralImageCanvasPort = { capture: vi.fn(), publish: vi.fn() };
    const controller = createGeneralImageTaskController(worker, canvas, { now: () => 0, createTaskId: () => 'task-reg-default' });
    await controller.start({
      goal: 'Ground the lockers on the floor.',
      assets: [source],
      binding: { documentId: 'doc-reg-default', revision: 1, generation: 1 },
      sourceKey: null,
      sharePreviews: true,
      maxImageCostMicros: 0,
      maxModelCostMicros: 5_000_000,
    });
    controller.dispose();
    expect(plannerRequests[2]!.remainingRegionOperations).toBe(6);
    expect(worker.region).toHaveBeenCalledTimes(3);
  });
});

describe('namedContinuation strategy-repeat guard, refusalGuard, and deferred repeat bounded verification', () => {
  it('enforces roundLedger strategy-repeat blocking under namedContinuation and surfaces missed-streak guidance so the engine stops with a named reason', async () => {
    const source: GeneralImageAsset = { id: 'source', name: 'grounding.png', role: 'source', ...solidPixels(140, 145, 150) };
    const plannerRequests: GeneralImageModelRequest[] = [];
    let expCount = 0;

    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'worker-named-strat',
        runtime: 'ready' as const,
        provider: 'openai',
        model: 'test-model',
        providerReady: true,
        modelRouting: GENERAL_IMAGE_TEST_POLICY,
        imageService: null,
        namedContinuation: true as const,
      })),
      propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
        if (request.role === 'planner') {
          plannerRequests.push(request);
          const turn = plannerRequests.length;
          if (turn === 1) {
            return generalImageTestTurn(request, {
              kind: 'experiment',
              program: 'def edit(images, context):\n    return add_contact_shadow(images["source"], strength=0.35)',
              explanation: 'Initial contact shadow.',
            });
          }
          if (turn === 2) {
            // Forecast 1: tweak constant in same helper -> executes and misses without improving bestScore.
            return generalImageTestTurn(request, {
              kind: 'round-forecast',
              decision: 'continue',
              base: 'ORIGINAL',
              findingIds: ['req-1'],
              additionalRounds: 1,
              reason: 'Try stronger contact shadow.',
              action: {
                kind: 'experiment',
                program: 'def edit(images, context):\n    return add_contact_shadow(images["source"], strength=0.45)',
                explanation: 'Stronger contact shadow.',
              },
            });
          }
          if (turn === 3) {
            // Forecast 2: tries same helper strategy AGAIN with a tweaked constant (0.55) -> previously bypassed strategyRepeats under namedContinuation!
            return generalImageTestTurn(request, {
              kind: 'round-forecast',
              decision: 'continue',
              base: 'ORIGINAL',
              findingIds: ['req-1'],
              additionalRounds: 1,
              reason: 'Try slightly stronger contact shadow again.',
              action: {
                kind: 'experiment',
                program: 'def edit(images, context):\n    return add_contact_shadow(images["source"], strength=0.55)',
                explanation: 'Third contact shadow tweak.',
              },
            });
          }
          // Turn 4: after repeated strategy was blocked, planner stops cleanly with its own named reason.
          return generalImageTestTurn(request, {
            kind: 'round-forecast',
            decision: 'stop',
            reason: 'Further add_contact_shadow tweaks cannot eliminate the hard cutout seam without a new modality.',
          });
        }
        return generalImageTestTurn(request, {
          kind: 'critique',
          verdict: 'revise',
          summary: 'Contact shadow still reads as a cutout.',
          issues: ['Hard floor seam remains.'],
          metRequirementIds: [],
          unmetRequirementIds: ['req-1'],
        });
      }),
      experiment: vi.fn(async () => {
        expCount += 1;
        const bytes = decodeGeneralImagePixels(source)!;
        for (let x = 0; x < 6; x += 1) bytes[((H - 1) * W + x) * 4] = 100 - expCount * 5;
        return { kind: 'candidate' as const, pixels: encodeGeneralImagePixels(W, H, bytes)!, report: { summary: `Shadow ${expCount}`, measurements: {} } };
      }),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };
    const canvas: GeneralImageCanvasPort = { capture: vi.fn(), publish: vi.fn() };
    const controller = createGeneralImageTaskController(worker, canvas, {
      now: () => 0,
      createTaskId: () => 'task-named-strat',
      enforceStrategyRepeatsUnderNamedContinuation: true,
    });

    await controller.start({
      goal: 'Ground the lockers onto the warehouse floor.',
      assets: [source],
      binding: { documentId: 'doc-strat', revision: 1, generation: 1 },
      sourceKey: null,
      sharePreviews: true,
      maxImageCostMicros: 0,
      maxModelCostMicros: 5_000_000,
    });

    const snap = controller.getSnapshot();
    controller.dispose();

    // Turn 3's repeated add_contact_shadow tweak was blocked before executing a 3rd wasted experiment!
    expect(worker.experiment).toHaveBeenCalledTimes(2);
    expect(plannerRequests[3]!.feedback).toContain('repeats earlier work');
    expect(snap).toMatchObject({
      phase: 'partial',
      terminalReason: 'planner-complete',
      selectedCandidateId: 'candidate-1',
    });
    expect(snap.summary).toContain('Further add_contact_shadow tweaks cannot eliminate');
  });

  it('keeps refusalGuard active under namedContinuation so repeated pre-dispatch refusals across changing scopes disable image-edit', async () => {
    const source: GeneralImageAsset = { id: 'source', name: 'caption.png', role: 'source', ...solidPixels(235, 235, 235) };
    const mask = alphaMaskAsset('mask', rectMaskAlpha([{ x: 2, y: 2, w: 6, h: 4 }]));
    const regionA = await makeRegion('region-a', 'task-named-refusal', source, rectMaskAlpha([{ x: 2, y: 2, w: 4, h: 4 }]));
    const regionB = await makeRegion('region-b', 'task-named-refusal', source, rectMaskAlpha([{ x: 4, y: 2, w: 4, h: 4 }]));
    const plannerRequests: GeneralImageModelRequest[] = [];
    let regionSeq = 0;
    const service = { provider: 'openai' as const, model: 'gpt-image-2.6-sunburst', maxCostMicrosPerCall: 500_000, executionRevision: 'fixed' };

    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'worker-named-refusal',
        runtime: 'ready' as const,
        provider: 'openai',
        model: 'test-model',
        providerReady: true,
        modelRouting: GENERAL_IMAGE_TEST_POLICY,
        imageService: service,
        namedContinuation: true as const,
        regionCapabilities: [{ modelId: 'sam3.1-multiplex', checkpointSha256: 'a'.repeat(64), scoreModes: [{ promptKind: 'text' as const, scoreKind: 'detector-confidence' as const }] }],
        generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true },
      })),
      propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
        if (request.role === 'planner') {
          plannerRequests.push(request);
          const turn = plannerRequests.length;
          // Alternate image-edit refusal -> new region (changes continuationScope!) -> image-edit refusal -> new region -> 3rd refusal.
          if (turn === 1 || turn === 3 || turn === 5) {
            return generalImageTestTurn(request, {
              kind: 'image-edit',
              sourceAssetId: 'source',
              maskAssetId: 'mask',
              prompt: `Remove caption attempt ${turn}.`,
              explanation: `Try image-edit ${turn}.`,
            });
          }
          if (turn === 2 || turn === 4) {
            return generalImageTestTurn(request, {
              kind: 'region',
              operation: { kind: 'segment', sourceAssetId: 'source', modelId: 'sam3.1-multiplex', prompt: { kind: 'text', text: `caption-${turn}`, exemplarBox: null } },
              explanation: `Segment caption ${turn}.`,
            });
          }
          return generalImageTestTurn(request, {
            kind: 'finish',
            outcome: 'partial',
            summary: 'Image editing disabled after repeated pre-dispatch refusals.',
            unmet: ['Caption removal'],
          });
        }
        return generalImageTestTurn(request, {
          kind: 'critique',
          verdict: 'revise',
          summary: 'Still open.',
          issues: ['Still open.'],
          metRequirementIds: [],
          unmetRequirementIds: ['req-1'],
        });
      }),
      region: vi.fn(async () => ({
        regions: [regionSeq++ === 0 ? regionA : regionB],
        outcome: { kind: 'instances' as const, matchedCount: 1, returnedCount: 1, hasMore: false },
      })),
      experiment: vi.fn(),
      imageEdit: vi.fn(async () => {
        throw new GeneralImageImageServiceError('unknown', 'notSent', undefined, 'overlay-strokes-unavailable');
      }),
      cancel: vi.fn(async () => undefined),
    };
    const canvas: GeneralImageCanvasPort = { capture: vi.fn(), publish: vi.fn() };
    const controller = createGeneralImageTaskController(worker, canvas, {
      now: () => 0,
      createTaskId: () => 'task-named-refusal',
    });

    await controller.start({
      goal: 'Remove the margin caption.',
      assets: [source, mask],
      areaOrigin: 'person',
      binding: { documentId: 'doc-refusal', revision: 1, generation: 1 },
      sourceKey: null,
      sharePreviews: true,
      maxImageCostMicros: 2_000_000,
      maxModelCostMicros: 5_000_000,
    });

    controller.dispose();
    // Refusal guard tracks consecutive pre-dispatch refusals across changing continuation scopes and disables image-edit at 3.
    expect(worker.imageEdit).toHaveBeenCalledTimes(3);
    expect(plannerRequests.at(-1)!.imageServicesAllowed).toBe(false);
  });

  it('skips repeat bounded verification on subsequent revise candidates while still gating accept verdicts', async () => {
    const source: GeneralImageAsset = { id: 'source', name: 'mailbox.png', role: 'source', ...solidPixels(150, 150, 150) };
    let expCount = 0;
    let bvCalls = 0;
    let criticCalls = 0;

    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'worker-bv-skip',
        runtime: 'ready' as const,
        provider: 'openai',
        model: 'test-model',
        providerReady: true,
        modelRouting: GENERAL_IMAGE_TEST_POLICY,
        imageService: null,
      })),
      propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
        if (request.role === 'planner') {
          return generalImageTestTurn(request, {
            kind: 'experiment',
            program: `def edit(images, context):\n    return images  # mailbox pass ${expCount + 1}`,
            explanation: `Remove red text pass ${expCount + 1}.`,
          });
        }
        if (request.verification) {
          bvCalls += 1;
          return generalImageTestTurn(request, {
            kind: 'verification',
            checks: generalImageVerificationRubric(request).map(({ id }) => ({
              id,
              result: 'pass' as const,
              observation: 'Verified.',
              defect: null,
              alternateOperation: null,
            })),
          });
        }
        criticCalls += 1;
        // Candidate 1 & 2 -> revise (unchanged residue); Candidate 3 -> accept (must trigger deferred BV!).
        const accept = criticCalls === 3;
        return generalImageTestTurn(request, {
          kind: 'critique',
          verdict: accept ? 'accept' : 'revise',
          summary: accept ? 'Mailbox text cleanly removed.' : 'Faint grey shadow smudge remains on left side panel.',
          issues: accept ? [] : ['Faint grey shadow smudge remains on left side panel.'],
          metRequirementIds: accept ? ['req-1'] : [],
          unmetRequirementIds: accept ? [] : ['req-1'],
        });
      }),
      experiment: vi.fn(async () => {
        expCount += 1;
        const bytes = decodeGeneralImagePixels(source)!;
        for (let y = 4; y < 10; y += 1) {
          for (let x = 4; x < 10; x += 1) bytes[(y * W + x) * 4] = 150 - expCount * 20;
        }
        return { kind: 'candidate' as const, pixels: encodeGeneralImagePixels(W, H, bytes)!, report: { summary: `Pass ${expCount}`, measurements: {} } };
      }),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };
    const canvas: GeneralImageCanvasPort = { capture: vi.fn(), publish: vi.fn() };
    const controller = createGeneralImageTaskController(worker, canvas, {
      now: () => 0,
      createTaskId: () => 'task-bv-skip',
      boundedVerifier: true,
    });

    await controller.start({
      goal: 'Remove the red promotional text on the mailbox.',
      assets: [source],
      binding: { documentId: 'doc-bv', revision: 1, generation: 1 },
      sourceKey: null,
      sharePreviews: true,
      maxImageCostMicros: 0,
      maxModelCostMicros: 5_000_000,
    });

    const snap = controller.getSnapshot();
    controller.dispose();

    // 3 candidates reviewed by critic: Candidate 1 ran BV (1), Candidate 2 revise SKIPPED BV (0), Candidate 3 accept ran deferred BV (1) => 2 total BV calls instead of 3!
    expect(criticCalls).toBe(3);
    expect(bvCalls).toBe(2);
    expect(snap).toMatchObject({ phase: 'ready', terminalReason: 'accepted' });
  });

  it('still vetoes a false accept on a subsequent candidate via deferred bounded verification when a gating check fails', async () => {
    const source: GeneralImageAsset = { id: 'source', name: 'mailbox-gate.png', role: 'source', ...solidPixels(150, 150, 150) };
    const calibratedPolicy = {
      ...GENERAL_IMAGE_TEST_POLICY,
      plannerProvider: 'codex-cli' as const,
      plannerAdapterRevision: 'codex-cli-exec-json-v1' as const,
      routine: { model: 'gpt-6.2-sol', maxCostMicrosPerCall: 1_000 },
      repair: { model: 'gpt-6.2-sol', maxCostMicrosPerCall: 1_000 },
      critic: { model: 'gpt-6.2-sol', maxCostMicrosPerCall: 1_000 },
      'expert-critic': { model: 'gpt-6.2-sol', maxCostMicrosPerCall: 1_000 },
    };
    const reply = (request: GeneralImageModelRequest, proposal: import('@/lib/automation/generalImage/types').GeneralImageProposal) => ({
      proposal,
      receipt: {
        taskId: request.taskId,
        intentEpoch: request.intentEpoch,
        policyId: request.routingPolicyId,
        provider: 'codex-cli' as const,
        route: request.routing.route,
        model: calibratedPolicy[request.routing.route].model,
        reservedMicros: 1_000,
        usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 0 },
      },
    });
    let expCount = 0;
    let bvCalls = 0;
    let criticCalls = 0;

    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'worker-bv-veto',
        runtime: 'ready' as const,
        provider: 'codex-cli',
        model: 'gpt-6.2-sol',
        providerReady: true,
        modelRouting: calibratedPolicy,
        imageService: null,
      })),
      propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
        if (request.role === 'planner') {
          if (expCount >= 2) {
            return reply(request, { kind: 'finish', outcome: 'partial', summary: 'Stopped after deferred BV veto.', unmet: ['Product fidelity'] });
          }
          return reply(request, {
            kind: 'experiment',
            program: `def edit(images, context):\n    return images  # pass ${expCount + 1}`,
            explanation: `Overlay pass ${expCount + 1}.`,
          });
        }
        if (request.verification) {
          bvCalls += 1;
          // Candidate 1 passes BV; Candidate 2 fails calibrated overlay/product-faithful check on deferred BV!
          const fail = bvCalls === 2;
          return reply(request, {
            kind: 'verification',
            checks: generalImageVerificationRubric(request).map(({ id }) => ({
              id,
              result: fail && id === 'product-faithful' ? 'fail' as const : 'pass' as const,
              observation: fail && id === 'product-faithful' ? 'Mailbox door border was smeared.' : 'Verified.',
              defect: null,
              alternateOperation: null,
            })),
          });
        }
        criticCalls += 1;
        // Candidate 1 -> revise; Candidate 2 -> critic falsely says accept, deferred BV must veto it back to revise!
        const accept = criticCalls === 2;
        return reply(request, {
          kind: 'critique',
          verdict: accept ? 'accept' : 'revise',
          summary: accept ? 'Looks clean.' : 'Still faint text.',
          issues: accept ? [] : ['Still faint text.'],
          metRequirementIds: accept ? ['req-1'] : [],
          unmetRequirementIds: accept ? [] : ['req-1'],
        });
      }),
      experiment: vi.fn(async () => {
        expCount += 1;
        const bytes = decodeGeneralImagePixels(source)!;
        for (let y = 4; y < 10; y += 1) {
          for (let x = 4; x < 10; x += 1) bytes[(y * W + x) * 4] = 150 - expCount * 20;
        }
        return { kind: 'candidate' as const, pixels: encodeGeneralImagePixels(W, H, bytes)!, report: { summary: `Pass ${expCount}`, measurements: {} } };
      }),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };
    const canvas: GeneralImageCanvasPort = { capture: vi.fn(), publish: vi.fn() };
    const controller = createGeneralImageTaskController(worker, canvas, {
      now: () => 0,
      createTaskId: () => 'task-bv-veto',
      boundedVerifier: true,
    });

    await controller.start({
      goal: 'Remove the red promotional text on the mailbox. Keep the mailbox unchanged.',
      assets: [source],
      binding: { documentId: 'doc-bv-veto', revision: 1, generation: 1 },
      sourceKey: null,
      sharePreviews: true,
      maxImageCostMicros: 0,
      maxModelCostMicros: 5_000_000,
    });

    const snap = controller.getSnapshot();
    controller.dispose();

    expect(criticCalls).toBe(2);
    expect(bvCalls).toBe(2);
    expect(snap).toMatchObject({ phase: 'partial', terminalReason: 'planner-complete' });
    expect(snap.candidates[1]).toMatchObject({ review: 'revise', reviewSummary: 'Mailbox door border was smeared.' });
  });
});
