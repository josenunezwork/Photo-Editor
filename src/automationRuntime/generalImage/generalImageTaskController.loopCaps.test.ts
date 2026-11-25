import { describe, expect, it, vi } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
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
        glassRelight: true,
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
    expect(snap.journal.some(entry => entry.summary.includes('Single-pane glass fallback cannot cover a multi-pane'))).toBe(true);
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
        glassRelight: true,
        regionCapabilities: [{ modelId: 'sam3.1-multiplex', checkpointSha256: 'a'.repeat(64), scoreModes: [{ promptKind: 'text', scoreKind: 'detector-confidence' }] }],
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
        regionCapabilities: [{ modelId: 'sam3.1-multiplex', checkpointSha256: 'a'.repeat(64), scoreModes: [{ promptKind: 'text', scoreKind: 'detector-confidence' }] }],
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
});
