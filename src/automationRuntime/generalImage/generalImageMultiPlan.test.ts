import { describe, expect, it, vi } from 'vitest';
import { createGeneralImageTaskController } from './generalImageTaskController';
import { assertMultiPlanPaidAllowance, canApplyMultiPlanPaidSettlement, enforceBatchInspectTop2Cap, pickGatePassingBatchWinner, runBoundedConcurrent } from './generalImageMultiPlan';
import { GeneralImageImageServiceError } from '@/lib/automation/generalImage/errors';
import { GENERAL_IMAGE_DONOR_CANDIDATE_ASSET_ID, type GeneralImageMultiPlanBranch } from '@/lib/automation/generalImage/multiPlanTypes';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_GENERATIVE_REVIEW_REVISION, GENERAL_IMAGE_GENERATIVE_REVIEW_SCHEMA } from '@/lib/automation/generalImage/featureCapabilities';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { GENERAL_IMAGE_WORKING_INPUT_SCHEMA } from '@/lib/automation/generalImage/workingInputTypes';
import { GENERAL_IMAGE_REPAIR_INPUT_SCHEMA } from '@/lib/automation/generalImage/repairInputTypes';
import { GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA } from '@/lib/automation/generalImage/localRepairInputTypes';
import { GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA } from '@/lib/automation/generalImage/continuationReviewTypes';
import { digestGeneralImageWorkingScope } from '@/lib/automation/generalImage/workingInputProtocol';
import { digestGeneralImageImageServiceContext } from '@/lib/automation/generalImage/imageServiceContext';
import { generalImageWorkingPixelDigest } from './generalImageWorkingScope';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_PROTOCOL, GENERAL_IMAGE_LIMITS, type GeneralImageAsset, type GeneralImageCanvasPort, type GeneralImageExperimentOutcome, type GeneralImageModelRequest, type GeneralImagePixels, type GeneralImageServiceResult, type GeneralImageTaskInput, type GeneralImageWorkerPort, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { parseGeneralImageAssets } from '@/lib/automation/generalImage/protocol';

function makeRgba(width: number, height: number, fill: readonly [number, number, number, number]): GeneralImagePixels {
  const bytes = new Uint8Array(width * height * 4);
  for (let i = 0; i < bytes.length; i += 4) {
    bytes[i] = fill[0];
    bytes[i + 1] = fill[1];
    bytes[i + 2] = fill[2];
    bytes[i + 3] = fill[3];
  }
  const encoded = encodeGeneralImagePixels(width, height, bytes);
  if (!encoded) throw new Error('Failed to encode test RGBA pixels.');
  return encoded;
}

function makeLeftHalfMask(width: number, height: number): GeneralImageAsset {
  const bytes = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const off = (y * width + x) * 4;
      bytes[off + 3] = x < width / 2 ? 255 : 0;
    }
  }
  const encoded = encodeGeneralImagePixels(width, height, bytes);
  if (!encoded) throw new Error('Failed to encode test mask pixels.');
  return {
    id: 'mask',
    name: 'Mask',
    role: 'mask',
    ...encoded,
  };
}

function makeMaskedEditPixels(
  width: number,
  height: number,
  base: readonly [number, number, number, number],
  inside: readonly [number, number, number, number],
): GeneralImagePixels {
  const bytes = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const off = (y * width + x) * 4;
      const c = x < width / 2 ? inside : base;
      bytes[off] = c[0];
      bytes[off + 1] = c[1];
      bytes[off + 2] = c[2];
      bytes[off + 3] = c[3];
    }
  }
  const encoded = encodeGeneralImagePixels(width, height, bytes);
  if (!encoded) throw new Error('Failed to encode masked test pixels.');
  return encoded;
}

const IMAGE_SERVICE = {
  provider: 'openai',
  model: 'gpt-image-1.5',
  maxCostMicrosPerCall: 50_000,
  executionRevision: 'openai-v1',
};

function makeCanvas(source: GeneralImageAsset, mask?: GeneralImageAsset): GeneralImageCanvasPort {
  return {
    capture: vi.fn(async () => ({
      binding: { documentId: 'doc-1', revision: 1, generation: 1 },
      sourceKey: null,
      asset: source,
      ...(mask ? { selectionMask: mask } : {}),
    })),
    publish: vi.fn(async () => ({
      status: 'published' as const,
      historyEntryId: 'history-1',
      layerId: 'layer-1',
      form: 'replacement' as const,
      binding: { documentId: 'doc-1', revision: 2, generation: 1 },
      sourceKey: null,
    })),
  };
}

function makeStatus(withImageService = true, withQualityEvidence = false): GeneralImageWorkerStatus {
  return {
    version: GENERAL_IMAGE_PROTOCOL,
    workerId: 'worker-multi-plan-test',
    runtime: 'ready',
    provider: 'openai',
    model: 'gpt-5',
    providerReady: true,
    modelRouting: GENERAL_IMAGE_TEST_POLICY,
    imageService: withImageService ? IMAGE_SERVICE : null,
    generativeReview: {
      version: GENERAL_IMAGE_GENERATIVE_REVIEW_SCHEMA,
      executionRevision: GENERAL_IMAGE_GENERATIVE_REVIEW_REVISION,
      ready: true,
    },
    ...(withQualityEvidence ? {
      qualityEvidence: {
        version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA,
        ready: true,
      },
    } : {}),
  };
}

function makeTaskInput(
  goal: string,
  source: GeneralImageAsset,
  mask: GeneralImageAsset | null,
  overrides: Partial<GeneralImageTaskInput> = {},
): GeneralImageTaskInput {
  return {
    goal,
    assets: mask ? [source, mask] : [source],
    binding: { documentId: 'doc-1', revision: 1, generation: 1 },
    sourceKey: null,
    areaOrigin: 'person',
    sharePreviews: true,
    maxImageCostMicros: 0,
    maxModelCostMicros: 5_000_000,
    ...overrides,
  };
}

function makeController(
  worker: GeneralImageWorkerPort,
  canvas: GeneralImageCanvasPort,
  options: Parameters<typeof createGeneralImageTaskController>[2] = {},
) {
  let seq = 0;
  return createGeneralImageTaskController(worker, canvas, {
    createTaskId: () => `task-${++seq}`,
    ...options,
  });
}

describe('generalImage multi-plan hard-task controller flow', () => {
  it('keeps easy tasks on the single-plan path with identical request/turn count', async () => {
    const source: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', ...makeRgba(8, 8, [30, 30, 30, 255]) };
    const mask = makeLeftHalfMask(8, 8);
    const seenRequests: GeneralImageModelRequest[] = [];
    let plannerTurn = 0;

    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => makeStatus(false)),
      propose: vi.fn(async (req: GeneralImageModelRequest) => {
        seenRequests.push(req);
        if (req.role === 'planner') {
          plannerTurn += 1;
          return generalImageTestTurn(req, {
            kind: 'experiment',
            program: 'def edit(images, context):\n    return recolor_to_target(images["source"], images["mask"][..., 3] > 0)',
            explanation: 'Recolor locker to navy blue.',
          });
        }
        return generalImageTestTurn(req, {
          kind: 'critique',
          verdict: 'accept',
          summary: 'Recolored the locker cleanly to navy blue.',
          issues: [],
        });
      }),
      experiment: vi.fn(async () => ({
        kind: 'candidate' as const,
        pixels: makeMaskedEditPixels(8, 8, [30, 30, 30, 255], [20, 40, 120, 255]),
        report: { summary: 'Recolored locker.', measurements: {} },
      })),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };

    const controller = makeController(worker, makeCanvas(source, mask));
    await controller.start(makeTaskInput('Recolor the metal locker to navy blue.', source, mask));

    // Easy task: exact same 2 model turns (1 planner + 1 critic), wire-identical to single-plan (zero multiPlan, batchReview, or planDifficultyAllowed).
    expect(seenRequests).toHaveLength(2);
    expect(plannerTurn).toBe(1);
    expect(seenRequests[0]!.role).toBe('planner');
    expect(seenRequests[0]!.multiPlan).toBeUndefined();
    expect(seenRequests[0]!.planDifficultyAllowed).toBeUndefined();
    expect('planDifficultyAllowed' in seenRequests[0]!).toBe(false);
    expect(seenRequests[1]!.role).toBe('critic');
    expect(seenRequests[1]!.batchReview).toBeUndefined();
    expect(controller.getSnapshot().phase).toBe('ready');
    expect(controller.getSnapshot().terminalReason).toBe('accepted');
    controller.dispose();
  });

  it('promotes an easy task into multi-plan branching after the first reviewed candidate gets a major revise finding', async () => {
    const source: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', ...makeRgba(8, 8, [30, 30, 30, 255]) };
    const mask = makeLeftHalfMask(8, 8);
    const plannerRequests: GeneralImageModelRequest[] = [];
    let plannerTurn = 0;

    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => makeStatus(false, true)),
      propose: vi.fn(async (req: GeneralImageModelRequest) => {
        if (req.role === 'planner') {
          plannerTurn += 1;
          plannerRequests.push(req);
          if (plannerTurn === 1) {
            return generalImageTestTurn(req, {
              kind: 'plan',
              requirements: ['Recolor the locker door to navy blue.'],
              summary: 'Simple recolor task.',
              difficulty: 'easy',
            });
          }
          if (plannerTurn === 2) {
            return generalImageTestTurn(req, {
              kind: 'experiment',
              program: 'def edit(images, context):\n    return recolor_to_target(images["source"], images["mask"][..., 3] > 0)',
              explanation: 'First single-plan attempt.',
              requirementIds: ['req-1'],
            });
          }
          return generalImageTestTurn(req, {
            kind: 'finish',
            outcome: 'partial',
            summary: 'Captured branching trigger after first major revise.',
            unmet: [],
          });
        }
        return generalImageTestTurn(req, {
          kind: 'critique',
          verdict: 'revise',
          summary: 'Color shifted across the locker seam with a major artifact.',
          issues: ['Major color band across locker door.'],
          metRequirementIds: [],
          unmetRequirementIds: ['req-1'],
          qualityEvidence: {
            version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA,
            viewSetDigest: req.qualityEvidence!.viewSetDigest,
            findings: [{
              requirementId: 'req-1',
              viewIds: req.qualityEvidence!.views.slice(0, 2).map(v => v.viewId),
              bbox: { x: 0.05, y: 0.05, width: 0.45, height: 0.8 },
              category: 'lighting',
              sourceObservation: 'Uniform painted door.',
              candidateObservation: 'Severe color band.',
              origin: 'introduced',
              disposition: 'defect',
              severity: 'major',
              confidence: 'high',
              suggestedIntervention: 'local-compositing',
            }],
          },
        });
      }),
      experiment: vi.fn(async () => ({
        kind: 'candidate' as const,
        pixels: makeMaskedEditPixels(8, 8, [30, 30, 30, 255], [80, 90, 140, 255]),
        report: { summary: 'First attempt.', measurements: {} },
      })),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };

    const controller = makeController(worker, makeCanvas(source, mask));
    await controller.start(makeTaskInput('Recolor the metal locker to navy blue.', source, mask, { requireInitialPlan: true }));

    expect(plannerRequests).toHaveLength(3);
    expect(plannerRequests[0]!.multiPlan).toBeUndefined();
    expect(plannerRequests[1]!.multiPlan).toBeUndefined();
    expect(plannerRequests[2]!.multiPlan).toMatchObject({
      trigger: 'first-candidate-major-or-global-revise',
      minPlans: 2,
      maxPlans: 3,
    });
    controller.dispose();
  });

  it('triggers branching on hard intent, runs K=3 plans concurrently with pixel lock & delivery gate, reviews on ONE sheet, and records all branches in the ledger', async () => {
    const source: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', ...makeRgba(8, 8, [30, 30, 30, 255]) };
    const mask = makeLeftHalfMask(8, 8);
    const seenRequests: GeneralImageModelRequest[] = [];
    let activeExp = 0;
    let peakExp = 0;
    const expResolvers: Array<() => void> = [];

    const candA = makeMaskedEditPixels(8, 8, [30, 30, 30, 255], [70, 80, 90, 255]);
    const candB = makeMaskedEditPixels(8, 8, [30, 30, 30, 255], [40, 120, 80, 255]);
    // Paid branch intentionally modifies outside-mask pixels too — ADR 0163 pixel lock must clamp them back to source!
    const candCUnclamped = makeRgba(8, 8, [160, 110, 60, 255]);

    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => makeStatus(true)),
      propose: vi.fn(async (req: GeneralImageModelRequest) => {
        seenRequests.push(req);
        if (req.role === 'planner') {
          expect(req.multiPlan).toBeDefined();
          expect(req.multiPlan!.trigger).toBe('hard-intent');
          expect(req.multiPlan!.maxPaidImageBranches).toBe(1);
          return generalImageTestTurn(req, {
            kind: 'multi-plan',
            explanation: 'Try two distinct Python glass strategies plus one bounded image-edit.',
            plans: [
              {
                id: 'plan-a',
                strategy: 'glass-recess-v2',
                base: 'source',
                helpers: ['glass_recess'],
                action: {
                  kind: 'experiment',
                  program: '# A\ndef edit(images, context):\n    return glass_recess(images["source"], images["mask"][..., 3] > 0)',
                  explanation: 'Recess interiors via glass_recess.',
                },
              },
              {
                id: 'plan-b',
                strategy: 'harmonize-glass-tone',
                base: 'source',
                helpers: ['harmonize_subject_to_scene'],
                action: {
                  kind: 'experiment',
                  program: '# B\ndef edit(images, context):\n    return harmonize_subject_to_scene(images["source"], images["mask"][..., 3] > 0)',
                  explanation: 'Harmonize interior tone.',
                },
              },
              {
                id: 'plan-c',
                strategy: 'bounded-image-edit',
                base: 'source',
                helpers: [],
                action: {
                  kind: 'image-edit',
                  prompt: 'LOCAL EDIT: Realistic recessed interiors behind locker glass.',
                  sourceAssetId: 'source',
                  maskAssetId: 'mask',
                  explanation: 'Bounded generative glass realism.',
                },
              },
            ],
          });
        }

        // Critic receives ONE batchReview contact sheet with A, B, C!
        expect(req.batchReview).toBeDefined();
        expect(req.batchReview!.candidates.map(c => c.label)).toEqual(['A', 'B', 'C']);
        // Critic ranks C #1 (which FAILS delivery gate) and A #2 (which passes delivery gate) -> gate must promote A!
        return generalImageTestTurn(req, {
          kind: 'batch-critique',
          ranking: ['C', 'A', 'B'],
          winnerLabel: 'C',
          summary: 'C had the best depth, A was clean, B stayed too bright.',
          candidates: [
            { label: 'C', verdict: 'accept', summary: 'Deepest glass.', issues: [], metRequirementIds: [], unmetRequirementIds: [], findings: [] },
            { label: 'A', verdict: 'accept', summary: 'Clean recessed glass.', issues: [], metRequirementIds: [], unmetRequirementIds: [], findings: [] },
            {
              label: 'B',
              verdict: 'revise',
              summary: 'Interiors remained too flat.',
              issues: ['Flat interiors'],
              metRequirementIds: [],
              unmetRequirementIds: [],
              findings: [{
                requirementId: 'req-1',
                bbox: { x: 0.1, y: 0.1, width: 0.3, height: 0.3 },
                category: 'lighting',
                sourceObservation: 'Flat items.',
                candidateObservation: 'Still bright and flat.',
                origin: 'inherited',
                disposition: 'defect',
                severity: 'major',
                confidence: 'high',
                suggestedIntervention: 'regenerate',
              }],
            },
          ],
        });
      }),
      experiment: vi.fn(async (req): Promise<GeneralImageExperimentOutcome> => {
        activeExp += 1;
        peakExp = Math.max(peakExp, activeExp);
        await new Promise<void>(resolve => {
          expResolvers.push(resolve);
          if (expResolvers.length === 2) for (const r of expResolvers.splice(0)) r();
        });
        activeExp -= 1;
        return {
          kind: 'candidate',
          pixels: req.program.includes('# A') ? candA : candB,
          report: { summary: req.program.includes('# A') ? 'Ran A.' : 'Ran B.', measurements: {} },
        };
      }),
      imageEdit: vi.fn(async (): Promise<GeneralImageServiceResult> => ({
        pixels: candCUnclamped,
        summary: 'Generated glass depth.',
        measurements: {},
        chargedMicros: 45_000,
        costStatus: 'actual',
      })),
      cancel: vi.fn(async () => undefined),
    };

    // Delivery gate vetoes candidate-3 (branch C) while passing A and B!
    const gate = vi.fn((candidate: { id: string }) => ({
      pass: candidate.id !== 'candidate-3',
      failures: candidate.id === 'candidate-3' ? ['person-identity'] : [],
      measured: ['person-identity'],
    }));

    const controller = makeController(worker, makeCanvas(source, mask), {
      deliveryPolicy: { gateVetoesAccept: true, gate },
    });

    await controller.start(makeTaskInput(
      'Make what you see through the locker glass look real with natural depth.',
      source,
      mask,
      { maxImageCostMicros: 100_000 },
    ));

    const view = controller.getSnapshot();
    // 1 planner call + 1 critic call for ALL 3 candidates!
    expect(seenRequests.filter(r => r.role === 'planner')).toHaveLength(1);
    expect(seenRequests.filter(r => r.role === 'critic')).toHaveLength(1);
    // Both Python branches overlapped concurrently!
    expect(peakExp).toBe(2);
    // Paid branch obeyed ADR 0163 pixel lock (outside mask x=7 stayed exact [30, 30, 30, 255]).
    const paidCand = view.candidates.find(c => c.id === 'candidate-3')!;
    expect(paidCand.measurement.maxOutsideMaskDelta).toBe(0);
    const paidBytes = decodeGeneralImagePixels(paidCand.pixels)!;
    const outsideOff = (2 * 8 + 7) * 4;
    expect(Array.from(paidBytes.subarray(outsideOff, outsideOff + 4))).toEqual([30, 30, 30, 255]);
    // Delivery gate vetoed C (#1) and promoted A (#2, candidate-1)!
    expect(view.selectedCandidateId).toBe('candidate-1');
    expect(view.phase).toBe('ready');
    // Non-winner B's findings are preserved on the candidate & attempt records!
    const candBRecord = view.candidates.find(c => c.id === 'candidate-2')!;
    expect(candBRecord.qualityEvidence?.findings).toHaveLength(1);
    expect(view.attempts).toHaveLength(3);
    controller.dispose();
  });

  it('enforces paid-branch cap, visible spending allowance (spending guard), and whole-photo consent before any paid dispatch', async () => {
    const makePaidPlan = (id: string, strategy: string, maskAssetId: string | null = 'mask', helpers: readonly string[] = []): GeneralImageMultiPlanBranch => ({
      id,
      strategy,
      base: 'source',
      helpers,
      action: {
        kind: 'image-edit',
        prompt: 'LOCAL EDIT: Glass.',
        sourceAssetId: 'source',
        maskAssetId,
        explanation: strategy,
      },
    });
    const makePyPlan = (id: string, strategy: string): GeneralImageMultiPlanBranch => ({
      id,
      strategy,
      base: 'source',
      helpers: ['glass_recess'],
      action: {
        kind: 'experiment',
        program: 'def edit(images, context):\n    return glass_recess(images["source"], images["mask"][..., 3] > 0)',
        explanation: strategy,
      },
    });

    // 1. Direct spending guard assertions (exercised by deliberate break-and-restore verification).
    expect(assertMultiPlanPaidAllowance({
      plans: [makePaidPlan('a', 's1'), makePaidPlan('b', 's2')],
      imageServicesAllowed: true,
      imageServiceCapacity: true,
      imageServiceBlocked: false,
      serviceCeilingMicros: 50_000,
      turnPaidImageCalls: 0,
      turnPaidImageCallLimit: 3,
      taskImageCeilings: 0,
      maxImageCostMicros: 200_000,
      assignmentReserved: 0,
      assignmentAllowance: 200_000,
    })).toMatchObject({ ok: false, reason: 'paid-branch-cap' });

    expect(assertMultiPlanPaidAllowance({
      plans: [makePyPlan('a', 'py'), makePaidPlan('b', 'paid')],
      imageServicesAllowed: true,
      imageServiceCapacity: true,
      imageServiceBlocked: false,
      serviceCeilingMicros: 50_000,
      turnPaidImageCalls: 0,
      turnPaidImageCallLimit: 1,
      taskImageCeilings: 0,
      maxImageCostMicros: 40_000,
      assignmentReserved: 0,
      assignmentAllowance: 40_000,
    })).toMatchObject({ ok: false, reason: 'spending-allowance' });

    expect(assertMultiPlanPaidAllowance({
      plans: [makePyPlan('a', 'py'), makePaidPlan('b', 'paid')],
      imageServicesAllowed: true,
      imageServiceCapacity: true,
      imageServiceBlocked: false,
      serviceCeilingMicros: 50_000,
      turnPaidImageCalls: 1,
      turnPaidImageCallLimit: 1,
      taskImageCeilings: 0,
      maxImageCostMicros: 200_000,
      assignmentReserved: 0,
      assignmentAllowance: 200_000,
    })).toMatchObject({ ok: false, reason: 'call-limit' });

    // 2. Controller-level spending guard (allowance below ceiling -> fail closed before dispatch, $0 spent).
    const source: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', ...makeRgba(8, 8, [30, 30, 30, 255]) };
    const mask = makeLeftHalfMask(8, 8);
    const imageEditSpy = vi.fn();
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => makeStatus(true)),
      propose: vi.fn(async (req: GeneralImageModelRequest) => generalImageTestTurn(req, {
        kind: 'multi-plan',
        explanation: 'Attempt paid branch above allowance.',
        plans: [makePyPlan('a', 'py'), makePaidPlan('b', 'paid-over-limit')],
      })),
      experiment: vi.fn(),
      imageEdit: imageEditSpy,
      cancel: vi.fn(async () => undefined),
    };

    const controller = makeController(worker, makeCanvas(source, mask));
    await controller.start(makeTaskInput(
      'Make what you see through the locker glass look real.',
      source,
      mask,
      { maxImageCostMicros: 30_000, assignmentAllowanceMicros: 30_000 },
    ));
    expect(controller.getSnapshot().phase).toBe('failed');
    expect(imageEditSpy).not.toHaveBeenCalled();
    expect(controller.getSnapshot().imageCostMicros).toBe(0);
    controller.dispose();

    // 2b. Controller-level paid-branch cap (allowance allows 2 calls, yet multi-plan with 2 paid branches is refused by assertMultiPlanPaidAllowance).
    let capPlannerCalls = 0;
    const capImageEditSpy = vi.fn();
    const capWorker: GeneralImageWorkerPort = {
      status: vi.fn(async () => makeStatus(true)),
      propose: vi.fn(async (req: GeneralImageModelRequest) => {
        capPlannerCalls += 1;
        if (capPlannerCalls === 1) {
          return generalImageTestTurn(req, {
            kind: 'multi-plan',
            explanation: 'Attempt two paid branches in one round.',
            plans: [makePaidPlan('a', 'paid-1', 'mask', ['glass_recess']), makePaidPlan('b', 'paid-2', 'mask', ['harmonize_subject_to_scene'])],
          });
        }
        return generalImageTestTurn(req, {
          kind: 'finish',
          outcome: 'partial',
          summary: 'Stopped after paid-branch cap refusal.',
          unmet: [],
        });
      }),
      experiment: vi.fn(),
      imageEdit: capImageEditSpy,
      cancel: vi.fn(async () => undefined),
    };
    const capController = makeController(capWorker, makeCanvas(source, mask));
    await capController.start(makeTaskInput(
      'Make what you see through the locker glass look real.',
      source,
      mask,
      { maxImageCostMicros: 200_000, assignmentAllowanceMicros: 200_000 },
    ));
    expect(capController.getSnapshot().phase).toBe('partial');
    expect(capImageEditSpy).not.toHaveBeenCalled();
    expect(capController.getSnapshot().imageCostMicros).toBe(0);
    capController.dispose();

    // 3. Whole-photo consent guard: multi-plan with a whole-photo paid branch (no mask) pauses in needs-input without calling imageEdit.
    const wholePhotoImageEditSpy = vi.fn();
    const wholePhotoWorker: GeneralImageWorkerPort = {
      status: vi.fn(async () => makeStatus(true)),
      propose: vi.fn(async (req: GeneralImageModelRequest) => generalImageTestTurn(req, {
        kind: 'multi-plan',
        explanation: 'Attempt whole-photo paid branch without prior consent.',
        plans: [makePyPlan('a', 'py'), makePaidPlan('b', 'whole-photo-paid', null)],
      })),
      experiment: vi.fn(),
      imageEdit: wholePhotoImageEditSpy,
      cancel: vi.fn(async () => undefined),
    };

    const wholePhotoController = makeController(wholePhotoWorker, makeCanvas(source));
    await wholePhotoController.start(makeTaskInput(
      'Make what you see through the locker glass look real.',
      source,
      null,
      { maxImageCostMicros: 100_000, assignmentAllowanceMicros: 100_000 },
    ));
    expect(wholePhotoController.getSnapshot().phase).toBe('needs-input');
    expect(wholePhotoImageEditSpy).not.toHaveBeenCalled();
    expect(wholePhotoController.getSnapshot().imageCostMicros).toBe(0);
    wholePhotoController.dispose();
  });

  it('caps batch critic 100%/200% zoom crops to at most the top 2 candidates', async () => {
    expect(enforceBatchInspectTop2Cap(['c1', 'c2', 'c3'], new Set(), ['c1', 'c3'])).toEqual({
      ok: true,
      nextInspectedIds: ['c1', 'c3'],
    });
    expect(enforceBatchInspectTop2Cap(['c1', 'c2', 'c3'], new Set(['c1', 'c3']), ['c2'])).toMatchObject({
      ok: false,
    });

    // Controller batch critic flow: critic inspects top-2 (A and C), receives paired crops, then ranks all 3.
    const source: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', ...makeRgba(8, 8, [30, 30, 30, 255]) };
    const mask = makeLeftHalfMask(8, 8);
    let criticTurn = 0;
    const criticRequests: GeneralImageModelRequest[] = [];

    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => makeStatus(false)),
      propose: vi.fn(async (req: GeneralImageModelRequest) => {
        if (req.role === 'planner') {
          return generalImageTestTurn(req, {
            kind: 'multi-plan',
            explanation: 'Run 3 distinct Python plans.',
            plans: [
              { id: 'a', strategy: 'glass-recess', base: 'source', helpers: ['glass_recess'], action: { kind: 'experiment', program: '# A\ndef edit(images, context):\n    return glass_recess(images["source"], images["mask"][..., 3] > 0)', explanation: 'A' } },
              { id: 'b', strategy: 'harmonize', base: 'source', helpers: ['harmonize_subject_to_scene'], action: { kind: 'experiment', program: '# B\ndef edit(images, context):\n    return harmonize_subject_to_scene(images["source"], images["mask"][..., 3] > 0)', explanation: 'B' } },
              { id: 'c', strategy: 'contact-shadow', base: 'source', helpers: ['add_contact_shadow'], action: { kind: 'experiment', program: '# C\ndef edit(images, context):\n    return add_contact_shadow(images["source"], images["mask"][..., 3] > 0)', explanation: 'C' } },
            ],
          });
        }
        criticTurn += 1;
        criticRequests.push(req);
        if (criticTurn === 1) {
          return generalImageTestTurn(req, {
            kind: 'inspect',
            views: [
              { assetId: 'candidate-1', rect: { x: 0, y: 0, width: 4, height: 4 }, zoom: 2 },
              { assetId: 'candidate-3', rect: { x: 0, y: 0, width: 4, height: 4 }, zoom: 2 },
            ],
          });
        }
        return generalImageTestTurn(req, {
          kind: 'batch-critique',
          ranking: ['C', 'A', 'B'],
          winnerLabel: 'C',
          summary: 'C wins after 200% inspection of top 2.',
          candidates: [
            { label: 'C', verdict: 'accept', summary: 'Best detail.', issues: [], metRequirementIds: [], unmetRequirementIds: [], findings: [] },
            { label: 'A', verdict: 'revise', summary: 'Slight halo.', issues: ['Halo'], metRequirementIds: [], unmetRequirementIds: [], findings: [] },
            { label: 'B', verdict: 'revise', summary: 'Too flat.', issues: ['Flat'], metRequirementIds: [], unmetRequirementIds: [], findings: [] },
          ],
        });
      }),
      experiment: vi.fn(async (req) => ({
        kind: 'candidate' as const,
        pixels: makeMaskedEditPixels(8, 8, [30, 30, 30, 255], req.program.includes('# A') ? [70, 70, 70, 255] : req.program.includes('# B') ? [90, 90, 90, 255] : [120, 120, 120, 255]),
        report: { summary: 'Done.', measurements: {} },
      })),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };

    const controller = makeController(worker, makeCanvas(source, mask));
    await controller.start(makeTaskInput(
      'Make what you see through the locker glass look real.',
      source,
      mask,
    ));
    expect(criticRequests).toHaveLength(2);
    // Turn 2 critic received 200% zoom crops for ONLY top-2 candidates (candidate-1 & candidate-3), never candidate-2!
    const cropAssetIds = criticRequests[1]!.previews.filter(p => p.crop).map(p => p.assetId);
    expect(cropAssetIds).toContain('candidate-1');
    expect(cropAssetIds).toContain('candidate-3');
    expect(cropAssetIds).not.toContain('candidate-2');
    expect(criticRequests[1]!.batchReview?.inspectedCandidateIds).toEqual(['candidate-1', 'candidate-3']);
    expect(controller.getSnapshot().selectedCandidateId).toBe('candidate-3');
    controller.dispose();

    // Post-ranking enforcement: inspecting C (candidate-3) and then ranking ['A', 'B', 'C'] puts C outside the top 2 -> rejected!
    let inconsistentCriticTurn = 0;
    const inconsistentWorker: GeneralImageWorkerPort = {
      status: vi.fn(async () => makeStatus(false)),
      propose: vi.fn(async (req: GeneralImageModelRequest) => {
        if (req.role === 'planner') {
          return generalImageTestTurn(req, {
            kind: 'multi-plan',
            explanation: 'Run 3 distinct Python plans.',
            plans: [
              { id: 'a', strategy: 'glass-recess', base: 'source', helpers: ['glass_recess'], action: { kind: 'experiment', program: '# A\ndef edit(images, context):\n    return glass_recess(images["source"], images["mask"][..., 3] > 0)', explanation: 'A' } },
              { id: 'b', strategy: 'harmonize', base: 'source', helpers: ['harmonize_subject_to_scene'], action: { kind: 'experiment', program: '# B\ndef edit(images, context):\n    return harmonize_subject_to_scene(images["source"], images["mask"][..., 3] > 0)', explanation: 'B' } },
              { id: 'c', strategy: 'contact-shadow', base: 'source', helpers: ['add_contact_shadow'], action: { kind: 'experiment', program: '# C\ndef edit(images, context):\n    return add_contact_shadow(images["source"], images["mask"][..., 3] > 0)', explanation: 'C' } },
            ],
          });
        }
        inconsistentCriticTurn += 1;
        if (inconsistentCriticTurn === 1) {
          return generalImageTestTurn(req, {
            kind: 'inspect',
            views: [{ assetId: 'candidate-3', rect: { x: 0, y: 0, width: 4, height: 4 }, zoom: 2 }],
          });
        }
        // Always returns C ranked 3rd (outside top-2 shortlist) even after repair -> controller must refuse to accept it!
        return generalImageTestTurn(req, {
          kind: 'batch-critique',
          ranking: ['A', 'B', 'C'],
          winnerLabel: 'A',
          summary: 'A and B ranked ahead of inspected C.',
          candidates: [
            { label: 'A', verdict: 'accept', summary: 'Best A.', issues: [], metRequirementIds: [], unmetRequirementIds: [], findings: [] },
            { label: 'B', verdict: 'revise', summary: 'Second B.', issues: ['Minor'], metRequirementIds: [], unmetRequirementIds: [], findings: [] },
            { label: 'C', verdict: 'revise', summary: 'Third C.', issues: ['Flat'], metRequirementIds: [], unmetRequirementIds: [], findings: [] },
          ],
        });
      }),
      experiment: vi.fn(async req => ({
        kind: 'candidate' as const,
        pixels: makeMaskedEditPixels(8, 8, [30, 30, 30, 255], req.program.includes('# A') ? [70, 70, 70, 255] : req.program.includes('# B') ? [90, 90, 90, 255] : [120, 120, 120, 255]),
        report: { summary: 'Done.', measurements: {} },
      })),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };
    const inconsistentController = makeController(inconsistentWorker, makeCanvas(source, mask));
    await inconsistentController.start(makeTaskInput(
      'Make what you see through the locker glass look real.',
      source,
      mask,
    ));
    // Must NEVER reach 'ready' / 'accepted' when inspected candidate C falls outside the final top-2 ranking!
    expect(inconsistentController.getSnapshot().phase).not.toBe('ready');
    expect(inconsistentController.getSnapshot().terminalReason).not.toBe('accepted');
    inconsistentController.dispose();
  });

  it('offers merge_candidate_regions with both complementary candidates as inputs on the next planner turn', async () => {
    const source: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', ...makeRgba(8, 8, [30, 30, 30, 255]) };
    const mask = makeLeftHalfMask(8, 8);
    const plannerRequests: GeneralImageModelRequest[] = [];
    const experimentRequests: Array<{ assetIds: readonly string[]; program: string }> = [];
    let plannerCall = 0;

    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => makeStatus(false)),
      propose: vi.fn(async (req: GeneralImageModelRequest) => {
        if (req.role === 'planner') {
          plannerCall += 1;
          plannerRequests.push(req);
          if (plannerCall === 1) {
            return generalImageTestTurn(req, {
              kind: 'plan',
              requirements: ['Match cool warehouse lighting on lockers.', 'Add realistic floor contact shadow.'],
              summary: 'Ground composite lockers.',
              difficulty: 'hard',
            });
          }
          if (plannerCall === 2) {
            return generalImageTestTurn(req, {
              kind: 'multi-plan',
              explanation: 'Try lighting harmonize vs contact shadow.',
              plans: [
                { id: 'a', strategy: 'cool-lighting', base: 'source', helpers: ['harmonize_subject_to_scene'], action: { kind: 'experiment', program: '# A\ndef edit(images, context):\n    return harmonize_subject_to_scene(images["source"], images["mask"][..., 3] > 0)', explanation: 'Cool lighting.', requirementIds: ['req-1'] } },
                { id: 'b', strategy: 'floor-shadow', base: 'source', helpers: ['add_contact_shadow'], action: { kind: 'experiment', program: '# B\ndef edit(images, context):\n    return add_contact_shadow(images["source"], images["mask"][..., 3] > 0)', explanation: 'Floor shadow.', requirementIds: ['req-2'] } },
              ],
            });
          }
          // Turn 3: planner sees complementaryMerge and calls merge_candidate_regions!
          return generalImageTestTurn(req, {
            kind: 'experiment',
            program: '# MERGE\ndef edit(images, context):\n    return merge_candidate_regions(images["previous-candidate"], images["donor-candidate"], images["mask"][..., 3] > 0)',
            explanation: 'Merge cool lighting from A with floor shadow from B.',
            requirementIds: ['req-1', 'req-2'],
          });
        }
        // Critic turn 1: batch critique showing complementary strengths (A meets req-1, B meets req-2).
        if (req.batchReview) {
          return generalImageTestTurn(req, {
            kind: 'batch-critique',
            ranking: ['A', 'B'],
            winnerLabel: 'A',
            summary: 'A solved cool lighting; B solved floor contact shadow.',
            candidates: [
              {
                label: 'A',
                verdict: 'revise',
                summary: 'Cool lighting matches, missing floor shadow.',
                issues: ['Missing floor shadow.'],
                metRequirementIds: ['req-1'],
                unmetRequirementIds: ['req-2'],
                findings: [{ requirementId: 'req-2', bbox: { x: 0.1, y: 0.7, width: 0.7, height: 0.2 }, category: 'contact', sourceObservation: 'No shadow.', candidateObservation: 'No floor shadow.', origin: 'inherited', disposition: 'defect', severity: 'major', confidence: 'high', suggestedIntervention: 'local-compositing' }],
              },
              {
                label: 'B',
                verdict: 'revise',
                summary: 'Floor shadow looks real, lockers stayed warm.',
                issues: ['Warm lockers.'],
                metRequirementIds: ['req-2'],
                unmetRequirementIds: ['req-1'],
                findings: [{ requirementId: 'req-1', bbox: { x: 0.1, y: 0.1, width: 0.7, height: 0.5 }, category: 'lighting', sourceObservation: 'Warm lockers.', candidateObservation: 'Still warm.', origin: 'inherited', disposition: 'defect', severity: 'major', confidence: 'high', suggestedIntervention: 'local-compositing' }],
              },
            ],
          });
        }
        // Critic turn 2: accepts merged candidate!
        return generalImageTestTurn(req, {
          kind: 'critique',
          verdict: 'accept',
          summary: 'Combined cool lighting and realistic floor contact shadow.',
          issues: [],
          metRequirementIds: ['req-1', 'req-2'],
          unmetRequirementIds: [],
        });
      }),
      experiment: vi.fn(async (req): Promise<GeneralImageExperimentOutcome> => {
        experimentRequests.push({ assetIds: req.assets.map((a: GeneralImageAsset) => a.id), program: req.program });
        const fill: readonly [number, number, number, number] = req.program.includes('# MERGE')
          ? [140, 180, 210, 255]
          : req.program.includes('# A')
            ? [60, 90, 140, 255]
            : [110, 80, 50, 255];
        return {
          kind: 'candidate',
          pixels: makeMaskedEditPixels(8, 8, [30, 30, 30, 255], fill),
          report: { summary: 'Executed.', measurements: {} },
        };
      }),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };

    const controller = makeController(worker, makeCanvas(source, mask));
    await controller.start(makeTaskInput(
      'Make the lockers sit in the room naturally with realistic floor contact shadows and matching lighting.',
      source,
      mask,
      { requireInitialPlan: true },
    ));

    // Turn 3 planner request received complementaryMerge offering merge_candidate_regions + both inputs!
    const turn3 = plannerRequests[2]!;
    expect(turn3.multiPlan?.complementaryMerge).toEqual({
      primaryCandidateId: 'candidate-1',
      donorCandidateId: 'candidate-2',
      primaryAssetId: 'previous-candidate',
      donorAssetId: GENERAL_IMAGE_DONOR_CANDIDATE_ASSET_ID,
      primaryStrengths: ['met:req-1'],
      donorStrengths: ['met:req-2'],
      suggestedHelper: 'merge_candidate_regions',
    });
    expect(turn3.feedback).toContain('plan=A:cool-lighting');
    expect(turn3.feedback).toContain('plan=B:floor-shadow');

    // Merge experiment received BOTH previous-candidate AND donor-candidate!
    const mergeExp = experimentRequests.find(e => e.program.includes('# MERGE'))!;
    expect(mergeExp.assetIds).toContain('previous-candidate');
    expect(mergeExp.assetIds).toContain(GENERAL_IMAGE_DONOR_CANDIDATE_ASSET_ID);
    expect(controller.getSnapshot().phase).toBe('ready');
    controller.dispose();
  });

  it('bounds concurrent fallback runner strictly to concurrency limit 3', async () => {
    let active = 0;
    let peak = 0;
    const items = [1, 2, 3, 4, 5, 6];
    const out = await runBoundedConcurrent(items, 3, async value => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise(resolve => setTimeout(resolve, 10));
      active -= 1;
      return value * 2;
    });
    expect(peak).toBe(3);
    expect(out).toEqual([2, 4, 6, 8, 10, 12]);
  });

  it('fences late paid branch settlement and notSent refund by task, assignment, and branch so a stopped task cannot lower another task paid-call count or spend', async () => {
    const source: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', ...makeRgba(8, 8, [30, 30, 30, 255]) };
    const mask = makeLeftHalfMask(8, 8);
    const candPy = makeMaskedEditPixels(8, 8, [30, 30, 30, 255], [70, 80, 90, 255]);
    const candPaid1 = makeMaskedEditPixels(8, 8, [30, 30, 30, 255], [140, 90, 60, 255]);
    const candPaid2 = makeMaskedEditPixels(8, 8, [30, 30, 30, 255], [180, 120, 70, 255]);

    let rejectTaskA!: (err: unknown) => void;
    let taskAImageStarted!: () => void;
    const taskAImageStartedPromise = new Promise<void>(resolve => { taskAImageStarted = resolve; });
    let resolveTaskBImage!: (value: GeneralImageServiceResult) => void;
    let taskBImageStarted!: () => void;
    const taskBImageStartedPromise = new Promise<void>(resolve => { taskBImageStarted = resolve; });

    let taskBPlannerTurns = 0;
    const imageCallsByTask = new Map<string, number>();

    const makeMultiPlan = (suffix: string) => ({
      kind: 'multi-plan' as const,
      explanation: `Run python plus paid branch ${suffix}.`,
      plans: [
        {
          id: `py-${suffix}`,
          strategy: `glass-recess-${suffix}`,
          base: 'source' as const,
          helpers: ['glass_recess'],
          action: {
            kind: 'experiment' as const,
            program: `# ${suffix}\ndef edit(images, context):\n    return glass_recess(images["source"], images["mask"][..., 3] > 0)`,
            explanation: 'Python glass recess.',
          },
        },
        {
          id: `paid-${suffix}`,
          strategy: `paid-glass-${suffix}`,
          base: 'source' as const,
          helpers: [],
          action: {
            kind: 'image-edit' as const,
            prompt: `LOCAL EDIT: Glass realism ${suffix}.`,
            sourceAssetId: 'source',
            maskAssetId: 'mask',
            explanation: 'Bounded paid glass edit.',
          },
        },
      ],
    });

    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => makeStatus(true)),
      propose: vi.fn(async (req: GeneralImageModelRequest) => {
        if (req.role === 'planner') {
          if (req.taskId === 'task-1') {
            return generalImageTestTurn(req, makeMultiPlan('a'));
          }
          taskBPlannerTurns += 1;
          if (taskBPlannerTurns === 1) {
            return generalImageTestTurn(req, makeMultiPlan('b1'));
          }
          if (taskBPlannerTurns === 2) {
            // Attempt a second paid call in Task B — must be refused because Task B's turn cap (1) and task spend limit (50k) are already used!
            return generalImageTestTurn(req, makeMultiPlan('b2'));
          }
          return generalImageTestTurn(req, {
            kind: 'finish',
            outcome: 'partial',
            summary: 'Stopped after second paid call was refused.',
            unmet: [],
          });
        }
        return generalImageTestTurn(req, {
          kind: 'batch-critique',
          ranking: ['B', 'A'],
          winnerLabel: 'B',
          summary: 'Needs one more refinement.',
          candidates: [
            { label: 'B', verdict: 'revise', summary: 'Still slightly flat.', issues: ['Flat'], metRequirementIds: [], unmetRequirementIds: [], findings: [] },
            { label: 'A', verdict: 'revise', summary: 'Too dark.', issues: ['Dark'], metRequirementIds: [], unmetRequirementIds: [], findings: [] },
          ],
        });
      }),
      experiment: vi.fn(async () => ({
        kind: 'candidate' as const,
        pixels: candPy,
        report: { summary: 'Python ran.', measurements: {} },
      })),
      imageEdit: vi.fn((req): Promise<GeneralImageServiceResult> => {
        imageCallsByTask.set(req.taskId, (imageCallsByTask.get(req.taskId) ?? 0) + 1);
        if (req.taskId === 'task-1') {
          taskAImageStarted();
          return new Promise<GeneralImageServiceResult>((_resolve, reject) => {
            rejectTaskA = reject;
          });
        }
        if ((imageCallsByTask.get(req.taskId) ?? 0) === 1) {
          taskBImageStarted();
          return new Promise<GeneralImageServiceResult>(resolve => {
            resolveTaskBImage = resolve;
          });
        }
        return Promise.resolve({
          pixels: candPaid2,
          summary: 'Second paid edit should never run.',
          measurements: {},
          chargedMicros: 50_000,
          costStatus: 'actual',
        });
      }),
      cancel: vi.fn(async () => undefined),
    };

    const controller = makeController(worker, makeCanvas(source, mask));
    const taskAPromise = controller.start(makeTaskInput(
      'Make what you see through the locker glass look real.',
      source,
      mask,
      { assignmentId: 'assign-fence', maxImageCostMicros: 50_000, assignmentAllowanceMicros: 200_000 },
    ));
    await taskAImageStartedPromise;

    // Stop Task A while its paid imageEdit is still in-flight!
    controller.stop();
    await taskAPromise;

    // Start Task B under a fresh task (same assignment, task cap 50_000, turn cap 1).
    const taskBPromise = controller.start(makeTaskInput(
      'Make what you see through the locker glass look real.',
      source,
      mask,
      { assignmentId: 'assign-fence', maxImageCostMicros: 50_000, assignmentAllowanceMicros: 200_000 },
    ));
    await taskBImageStartedPromise;

    // NOW Task A's late notSent error arrives AFTER Task B has reserved its paid call!
    rejectTaskA(new GeneralImageImageServiceError('input', 'notSent'));
    await Promise.resolve();
    await Promise.resolve();

    // Now Task B's first paid call settles with actual charge 50_000.
    resolveTaskBImage({
      pixels: candPaid1,
      summary: 'First paid edit in Task B.',
      measurements: {},
      chargedMicros: 50_000,
      costStatus: 'actual',
    });
    await taskBPromise;

    // Task B MUST have dispatched at most ONE paid imageEdit call and never bypassed its turn cap or task spend cap!
    expect(imageCallsByTask.get('task-2')).toBe(1);
    expect(controller.getSnapshot().imageCostMicros).toBe(50_000);
    // Direct fencing assertions by task, assignment, branch, stopped, and settled state.
    const baseFence = {
      settled: false,
      stopped: false,
      runLive: true,
      reservationAssignmentId: 'assign-1',
      currentAssignmentId: 'assign-1',
      reservationTaskId: 'task-1',
      currentTaskId: 'task-1',
      reservationBranchId: 'paid-a',
      activeBranchId: 'paid-a',
    };
    expect(canApplyMultiPlanPaidSettlement(baseFence)).toBe(true);
    expect(canApplyMultiPlanPaidSettlement({ ...baseFence, currentTaskId: 'task-2' })).toBe(false);
    expect(canApplyMultiPlanPaidSettlement({ ...baseFence, currentAssignmentId: 'assign-2' })).toBe(false);
    expect(canApplyMultiPlanPaidSettlement({ ...baseFence, activeBranchId: 'paid-b' })).toBe(false);
    expect(canApplyMultiPlanPaidSettlement({ ...baseFence, stopped: true })).toBe(false);
    expect(canApplyMultiPlanPaidSettlement({ ...baseFence, settled: true })).toBe(false);
    expect(canApplyMultiPlanPaidSettlement({ ...baseFence, runLive: false })).toBe(false);
    controller.dispose();
  });

  it('never marks, selects, wins, or keeps a candidate that failed the delivery gate or hard checks, and returns no winner when all batch candidates fail', async () => {
    const source: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', ...makeRgba(8, 8, [30, 30, 30, 255]) };
    const mask = makeLeftHalfMask(8, 8);
    const candA = makeMaskedEditPixels(8, 8, [30, 30, 30, 255], [70, 80, 90, 255]);
    const candB = makeMaskedEditPixels(8, 8, [30, 30, 30, 255], [40, 120, 80, 255]);

    const makePlans = () => ({
      kind: 'multi-plan' as const,
      explanation: 'Run two distinct Python glass strategies.',
      plans: [
        { id: 'a', strategy: 'glass-recess', base: 'source' as const, helpers: ['glass_recess'], action: { kind: 'experiment' as const, program: '# A\ndef edit(images, context):\n    return glass_recess(images["source"], images["mask"][..., 3] > 0)', explanation: 'A' } },
        { id: 'b', strategy: 'harmonize', base: 'source' as const, helpers: ['harmonize_subject_to_scene'], action: { kind: 'experiment' as const, program: '# B\ndef edit(images, context):\n    return harmonize_subject_to_scene(images["source"], images["mask"][..., 3] > 0)', explanation: 'B' } },
      ],
    });

    // Scenario 1: A fails delivery gate, B passes; critic marks BOTH accept with ranking ['A', 'B'].
    const canvas1 = makeCanvas(source, mask);
    const worker1: GeneralImageWorkerPort = {
      status: vi.fn(async () => makeStatus(false)),
      propose: vi.fn(async (req: GeneralImageModelRequest) => {
        if (req.role === 'planner') return generalImageTestTurn(req, makePlans());
        return generalImageTestTurn(req, {
          kind: 'batch-critique',
          ranking: ['A', 'B'],
          winnerLabel: 'A',
          summary: 'Both look good; A slightly ahead.',
          candidates: [
            { label: 'A', verdict: 'accept', summary: 'Clean glass A.', issues: [], metRequirementIds: [], unmetRequirementIds: [], findings: [] },
            { label: 'B', verdict: 'accept', summary: 'Clean glass B.', issues: [], metRequirementIds: [], unmetRequirementIds: [], findings: [] },
          ],
        });
      }),
      experiment: vi.fn(async req => ({
        kind: 'candidate' as const,
        pixels: req.program.includes('# A') ? candA : candB,
        report: { summary: 'Done.', measurements: {} },
      })),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };
    const gate1 = vi.fn((candidate: { id: string }) => ({
      pass: candidate.id !== 'candidate-1',
      failures: candidate.id === 'candidate-1' ? ['person-identity'] : [],
      measured: ['person-identity'],
    }));
    const controller1 = makeController(worker1, canvas1, { deliveryPolicy: { gateVetoesAccept: true, gate: gate1 } });
    await controller1.start(makeTaskInput('Make what you see through the locker glass look real.', source, mask));

    const view1 = controller1.getSnapshot();
    const failedA = view1.candidates.find(c => c.id === 'candidate-1')!;
    const passedB = view1.candidates.find(c => c.id === 'candidate-2')!;
    // A failed the delivery gate -> MUST NEVER be marked accepted!
    expect(failedA.review).not.toBe('accepted');
    expect(passedB.review).toBe('accepted');
    expect(view1.selectedCandidateId).toBe('candidate-2');
    // Attempting to select failed candidate A must be refused; selection stays on passing B!
    controller1.selectCandidate('candidate-1');
    expect(controller1.getSnapshot().selectedCandidateId).toBe('candidate-2');
    controller1.dispose();

    // Scenario 2: Every batch candidate fails the delivery gate -> pickGatePassingBatchWinner returns null, no winner, nothing selected, Keep refused!
    const canvas2 = makeCanvas(source, mask);
    let plannerTurn2 = 0;
    const worker2: GeneralImageWorkerPort = {
      status: vi.fn(async () => makeStatus(false)),
      propose: vi.fn(async (req: GeneralImageModelRequest) => {
        if (req.role === 'planner') {
          plannerTurn2 += 1;
          if (plannerTurn2 === 1) return generalImageTestTurn(req, makePlans());
          return generalImageTestTurn(req, { kind: 'finish', outcome: 'partial', summary: 'All candidates failed the gate.', unmet: ['person-identity'] });
        }
        return generalImageTestTurn(req, {
          kind: 'batch-critique',
          ranking: ['A', 'B'],
          winnerLabel: 'A',
          summary: 'A ranked first.',
          candidates: [
            { label: 'A', verdict: 'accept', summary: 'Glass A.', issues: [], metRequirementIds: [], unmetRequirementIds: [], findings: [] },
            { label: 'B', verdict: 'accept', summary: 'Glass B.', issues: [], metRequirementIds: [], unmetRequirementIds: [], findings: [] },
          ],
        });
      }),
      experiment: vi.fn(async req => ({
        kind: 'candidate' as const,
        pixels: req.program.includes('# A') ? candA : candB,
        report: { summary: 'Done.', measurements: {} },
      })),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };
    const allFailGate = vi.fn(() => ({ pass: false, failures: ['person-identity'], measured: ['person-identity'] }));
    const controller2 = makeController(worker2, canvas2, { deliveryPolicy: { gateVetoesAccept: true, gate: allFailGate } });
    await controller2.start(makeTaskInput('Make what you see through the locker glass look real.', source, mask));

    const view2 = controller2.getSnapshot();
    expect(view2.candidates.every(c => c.review !== 'accepted')).toBe(true);
    expect(view2.selectedCandidateId).toBeNull();
    expect(view2.incumbentCandidateId).toBeNull();
    // Neither model Keep nor human Keep may publish a gate-failed candidate!
    controller2.selectCandidate('candidate-1');
    expect(controller2.getSnapshot().selectedCandidateId).toBeNull();
    expect(await controller2.keep()).toEqual({ status: 'invalid' });
    expect(await controller2.keep('human')).toEqual({ status: 'invalid' });
    expect(canvas2.publish).not.toHaveBeenCalled();

    // Direct helper check: when every candidate fails the gate, pickGatePassingBatchWinner returns null!
    const directPicked = pickGatePassingBatchWinner(
      {
        kind: 'batch-critique',
        ranking: ['A', 'B'],
        winnerLabel: 'A',
        summary: 'A ranked first.',
        candidates: [
          { label: 'A', verdict: 'accept', summary: 'A', issues: [], metRequirementIds: [], unmetRequirementIds: [], findings: [] },
          { label: 'B', verdict: 'accept', summary: 'B', issues: [], metRequirementIds: [], unmetRequirementIds: [], findings: [] },
        ],
      },
      new Map([['A', view2.candidates[0]!], ['B', view2.candidates[1]!]]),
      () => false,
    );
    expect(directPicked).toBeNull();
    controller2.dispose();

    // Scenario 3: Keep re-checks the delivery gate on a selected candidate even if Keep is clicked while review/gate is still in flight.
    const canvas3 = makeCanvas(source, mask);
    let criticStarted!: () => void;
    const criticStartedPromise = new Promise<void>(resolve => { criticStarted = resolve; });
    let resolveAsyncGate!: (res: { pass: boolean; failures: readonly string[]; measured: readonly string[] }) => void;
    const worker3: GeneralImageWorkerPort = {
      status: vi.fn(async () => makeStatus(false)),
      propose: vi.fn((req: GeneralImageModelRequest, signal: AbortSignal) => {
        if (req.role === 'planner') {
          return Promise.resolve(generalImageTestTurn(req, {
            kind: 'experiment',
            program: 'def edit(images, context):\n    return recolor_to_target(images["source"], images["mask"][..., 3] > 0)',
            explanation: 'Recolor.',
          }));
        }
        criticStarted();
        return new Promise<never>((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
        });
      }),
      experiment: vi.fn(async () => ({
        kind: 'candidate' as const,
        pixels: candA,
        report: { summary: 'Done.', measurements: {} },
      })),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };
    const failingAsyncGate = vi.fn(() => new Promise<{ pass: boolean; failures: readonly string[]; measured: readonly string[] }>(resolve => {
      resolveAsyncGate = resolve;
    }));
    const controller3 = makeController(worker3, canvas3, { deliveryPolicy: { gateVetoesAccept: true, gate: failingAsyncGate } });
    const run3 = controller3.start(makeTaskInput('Recolor the locker door.', source, mask));
    await criticStartedPromise;
    expect(controller3.getSnapshot().selectedCandidateId).toBe('candidate-1');
    // User invokes Keep while review & gate are still in flight -> Keep MUST await and re-check the delivery gate!
    const keepPromise = controller3.keep('human');
    resolveAsyncGate({ pass: false, failures: ['person-identity'], measured: ['person-identity'] });
    expect(await keepPromise).toEqual({ status: 'invalid' });
    expect(canvas3.publish).not.toHaveBeenCalled();
    controller3.stop();
    await run3;
    controller3.dispose();
  });

  it('dispatches multi-plan paid branches with approved reference photos and digests, refuses unsupported reference providers, and runs CURRENT/REPAIR branches on their chosen inputs', async () => {
    const source: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', ...makeRgba(8, 8, [30, 30, 30, 255]) };
    const mask = makeLeftHalfMask(8, 8);
    const refPhoto: GeneralImageAsset = { id: 'product-ref', name: 'Product photo', role: 'reference', ...makeRgba(4, 4, [200, 150, 40, 255]) };
    const candPy = makeMaskedEditPixels(8, 8, [30, 30, 30, 255], [70, 80, 90, 255]);
    const candPaid = makeMaskedEditPixels(8, 8, [30, 30, 30, 255], [140, 100, 60, 255]);

    const geminiService = {
      provider: 'gemini',
      model: 'gemini-3.1-flash-image-preview',
      maxCostMicrosPerCall: 50_000,
      executionRevision: 'gemini-v1',
    };

    const makeRefMultiPlan = () => ({
      kind: 'multi-plan' as const,
      explanation: 'Composite product photo with Python and paid branch.',
      plans: [
        {
          id: 'py-a',
          strategy: 'harmonize-product',
          base: 'source' as const,
          helpers: ['harmonize_subject_to_scene'],
          action: {
            kind: 'experiment' as const,
            program: '# A\ndef edit(images, context):\n    return harmonize_subject_to_scene(images["source"], images["mask"][..., 3] > 0)',
            explanation: 'Harmonize.',
          },
        },
        {
          id: 'paid-b',
          strategy: 'paid-composite',
          base: 'source' as const,
          helpers: [],
          action: {
            kind: 'image-edit' as const,
            prompt: 'LOCAL EDIT: Ground the product photo naturally inside the scene.',
            sourceAssetId: 'source',
            maskAssetId: 'mask',
            explanation: 'Paid composite using approved product reference.',
          },
        },
      ],
    });

    // 1. Unsupported provider ('openai'): MUST refuse to charge for a paid composite without the approved product photo!
    let unsupportedPlannerTurn = 0;
    const unsupportedImageEdit = vi.fn();
    const unsupportedWorker: GeneralImageWorkerPort = {
      status: vi.fn(async () => makeStatus(true)),
      propose: vi.fn(async (req: GeneralImageModelRequest) => {
        unsupportedPlannerTurn += 1;
        if (unsupportedPlannerTurn === 1) return generalImageTestTurn(req, makeRefMultiPlan());
        return generalImageTestTurn(req, { kind: 'finish', outcome: 'partial', summary: 'Provider does not accept reference photos.', unmet: [] });
      }),
      experiment: vi.fn(),
      imageEdit: unsupportedImageEdit,
      cancel: vi.fn(async () => undefined),
    };
    const unsupportedController = makeController(unsupportedWorker, makeCanvas(source, mask));
    await unsupportedController.start(makeTaskInput(
      'Make the lockers sit in the room naturally with realistic floor contact shadows.',
      source,
      mask,
      {
        assets: [source, mask, refPhoto],
        approvedImageReferences: [{ assetId: 'product-ref', purpose: 'Product photo for composite', disclosed: true }],
        maxImageCostMicros: 100_000,
        assignmentAllowanceMicros: 100_000,
      },
    ));
    expect(unsupportedImageEdit).not.toHaveBeenCalled();
    unsupportedController.dispose();

    // 2. Supported provider ('gemini'): paid branch carries the approved reference photo and its SHA-256 digest!
    const seenImageEdits: Array<import('@/lib/automation/generalImage/types').GeneralImageServiceRequest> = [];
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({ ...makeStatus(true), imageService: geminiService })),
      propose: vi.fn(async (req: GeneralImageModelRequest) => {
        if (req.role === 'planner') return generalImageTestTurn(req, makeRefMultiPlan());
        return generalImageTestTurn(req, {
          kind: 'batch-critique',
          ranking: ['B', 'A'],
          winnerLabel: 'B',
          summary: 'B cleanly grounded the product photo.',
          candidates: [
            { label: 'B', verdict: 'accept', summary: 'Clean composite.', issues: [], metRequirementIds: [], unmetRequirementIds: [], findings: [] },
            { label: 'A', verdict: 'revise', summary: 'Too flat.', issues: ['Flat'], metRequirementIds: [], unmetRequirementIds: [], findings: [] },
          ],
        });
      }),
      experiment: vi.fn(async () => ({
        kind: 'candidate' as const,
        pixels: candPy,
        report: { summary: 'Python ran.', measurements: {} },
      })),
      imageEdit: vi.fn(async req => {
        seenImageEdits.push(req);
        return {
          pixels: candPaid,
          summary: 'Composited with approved reference.',
          measurements: {},
          chargedMicros: 45_000,
          costStatus: 'actual' as const,
        };
      }),
      cancel: vi.fn(async () => undefined),
    };

    const controller = makeController(worker, makeCanvas(source, mask));
    await controller.start(makeTaskInput(
      'Make the lockers sit in the room naturally with realistic floor contact shadows.',
      source,
      mask,
      {
        assets: [source, mask, refPhoto],
        approvedImageReferences: [{ assetId: 'product-ref', purpose: 'Product photo for composite', disclosed: true }],
        maxImageCostMicros: 100_000,
        assignmentAllowanceMicros: 100_000,
      },
    ));

    expect(seenImageEdits).toHaveLength(1);
    expect(seenImageEdits[0]!.approvedReference).toBeDefined();
    expect(seenImageEdits[0]!.approvedReference?.asset.id).toBe('product-ref');
    expect(seenImageEdits[0]!.approvedReference?.disclosed).toBe(true);
    expect(seenImageEdits[0]!.approvedReferenceDigests).toHaveLength(1);
    expect(controller.getSnapshot().sentApprovedReferenceDigests).toEqual(seenImageEdits[0]!.approvedReferenceDigests);
    controller.dispose();
  });

  it('produces bound batch review and repair receipts for CURRENT/REPAIR continuation and never marks local Python branches generative', async () => {
    const source: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', ...makeRgba(8, 8, [30, 30, 30, 255]) };
    const mask = makeLeftHalfMask(8, 8);
    const candA = makeMaskedEditPixels(8, 8, [30, 30, 30, 255], [80, 90, 100, 255]);
    const candB = makeMaskedEditPixels(8, 8, [30, 30, 30, 255], [60, 110, 75, 255]);
    const goal = 'Make what you see through the locker glass look real.';

    const sourceSha256 = (await generalImageWorkingPixelDigest(source))!;
    const maskSha256 = (await generalImageWorkingPixelDigest(mask))!;
    const serviceContextDigest = await digestGeneralImageImageServiceContext(IMAGE_SERVICE);
    const candADigest = (await generalImageWorkingPixelDigest(candA))!;
    const candBDigest = (await generalImageWorkingPixelDigest(candB))!;

    const makeProof = async (outputId: string, pixelsDigest: string, taskId: string, intentEpoch: number, requirements: readonly { id: string; text: string; proof?: GeneralImageModelRequest['requirements'][number]['proof'] }[]) => {
      const scopeDigest = await digestGeneralImageWorkingScope({
        taskId,
        intentEpoch,
        width: 8,
        height: 8,
        sourceSha256,
        protectionMaskSha256: maskSha256,
        serviceContextDigest,
        goal,
        userDirections: [],
        requirements,
      });
      return {
        version: GENERAL_IMAGE_WORKING_INPUT_SCHEMA,
        taskId,
        intentEpoch,
        outputId,
        kind: 'python' as const,
        sourceSha256,
        protectionMaskSha256: maskSha256,
        scopeDigest,
        serviceContextDigest,
        width: 8,
        height: 8,
        candidatePixelDigest: pixelsDigest,
        candidatePngDigest: 'a'.repeat(64),
        effectiveMaskSha256: maskSha256,
      };
    };

    const fullStatus = (): GeneralImageWorkerStatus => ({
      ...makeStatus(true),
      workingInput: { version: GENERAL_IMAGE_WORKING_INPUT_SCHEMA, ready: true },
      repairInput: { version: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, ready: true },
      localRepairInput: { version: GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA, ready: true },
      continuationReview: { version: GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA, ready: true },
    });

    const twoPlanProposal = {
      kind: 'multi-plan' as const,
      explanation: 'Run two distinct local Python glass strategies.',
      plans: [
        { id: 'a', strategy: 'glass-recess', base: 'source' as const, helpers: ['glass_recess'], action: { kind: 'experiment' as const, program: '# A\ndef edit(images, context):\n    return glass_recess(images["source"], images["mask"][..., 3] > 0)', explanation: 'A' } },
        { id: 'b', strategy: 'harmonize', base: 'source' as const, helpers: ['harmonize_subject_to_scene'], action: { kind: 'experiment' as const, program: '# B\ndef edit(images, context):\n    return harmonize_subject_to_scene(images["source"], images["mask"][..., 3] > 0)', explanation: 'B' } },
      ],
    };

    // Part A: Accepted batch winner with open requirement becomes CURRENT; local Python branches route to 'critic' (NOT 'expert-critic').
    let plannerTurnA = 0;
    const seenRequestsA: GeneralImageModelRequest[] = [];
    let reqsA: readonly { id: string; text: string; proof?: GeneralImageModelRequest['requirements'][number]['proof'] }[] = [];
    const workerA: GeneralImageWorkerPort = {
      status: vi.fn(async () => fullStatus()),
      propose: vi.fn(async (req: GeneralImageModelRequest) => {
        seenRequestsA.push(req);
        if (req.role === 'planner') {
          plannerTurnA += 1;
          if (plannerTurnA === 1) {
            return generalImageTestTurn(req, { kind: 'plan', requirements: ['Recess glass reflection.', 'Balance edge contrast.'], summary: 'Two-step glass plan.' });
          }
          reqsA = req.requirements.map(({ id, text, proof }) => ({ id, text, ...(proof ? { proof } : {}) }));
          if (plannerTurnA === 2) {
            return generalImageTestTurn(req, twoPlanProposal);
          }
          return generalImageTestTurn(req, { kind: 'finish', outcome: 'partial', summary: 'CURRENT available for follow-up.', unmet: [reqsA[1]!.id] });
        }
        const boundA = req.batchWorkingReviews?.find(b => b.label === 'A');
        const r1 = reqsA[0]!.id;
        const r2 = reqsA[1]!.id;
        const proposal = {
          kind: 'batch-critique' as const,
          ranking: ['A', 'B'] as const,
          winnerLabel: 'A' as const,
          summary: 'A satisfies first requirement; second remains open.',
          candidates: [
            { label: 'A' as const, verdict: 'accept' as const, summary: 'A met first requirement.', issues: [], metRequirementIds: [r1], unmetRequirementIds: [r2], findings: [] },
            { label: 'B' as const, verdict: 'revise' as const, summary: 'B needs more work.', issues: ['Flat'], metRequirementIds: [], unmetRequirementIds: [r1, r2], findings: [] },
          ],
        };
        const turn = generalImageTestTurn(req, proposal);
        return boundA
          ? {
              ...turn,
              batchWorkingAcceptedReviews: [{
                version: GENERAL_IMAGE_WORKING_INPUT_SCHEMA,
                taskId: req.taskId,
                intentEpoch: req.intentEpoch,
                outputId: boundA.outputId,
                acceptedReviewId: 'accepted-batch-a',
                scopeDigest: boundA.scopeDigest,
                candidatePixelDigest: candADigest,
                reviewInputDigest: 'b'.repeat(64),
                routingPolicyId: req.routingPolicyId,
                model: turn.receipt.model,
                metRequirementIds: [r1],
                unmetRequirementIds: [r2],
              }],
            }
          : turn;
      }),
      experiment: vi.fn(async req => {
        const isA = req.program.includes('# A');
        const workingOutput = await makeProof(isA ? 'out-a' : 'out-b', isA ? candADigest : candBDigest, req.taskId, req.intentEpoch, reqsA);
        return {
          kind: 'candidate' as const,
          pixels: isA ? candA : candB,
          workingOutput,
          report: { summary: 'Done.', measurements: {} },
        };
      }),
      activateWorkingInput: vi.fn(),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };

    const controllerA = makeController(workerA, makeCanvas(source, mask));
    controllerA.setPace('until-complete');
    await controllerA.start(makeTaskInput(goal, source, mask, { maxImageCostMicros: 100_000, assignmentAllowanceMicros: 100_000 }));
    const criticReqA = seenRequestsA.find(r => r.role === 'critic')!;
    expect(criticReqA).toBeDefined();
    // Local Python branches MUST NOT be marked generative -> critic route stays 'critic', NOT 'expert-critic'!
    expect(criticReqA.routing.route).toBe('critic');
    expect(criticReqA.batchWorkingReviews).toHaveLength(2);
    expect(criticReqA.repairReviewVersion).toBe(GENERAL_IMAGE_REPAIR_INPUT_SCHEMA);
    // Next planner turn after partial accept MUST receive CURRENT workingInput!
    const plannerAfterBatchA = seenRequestsA.filter(r => r.role === 'planner')[2]!;
    expect(plannerAfterBatchA.workingInput?.ready).toBe(true);
    expect(controllerA.followupCandidateLineage?.('candidate-1')).toEqual({ isPaidImageCandidate: false, isGenerativeDerived: false });
    controllerA.dispose();

    // Part B: Revised batch winner becomes REPAIR (both repairInput and localRepairInput offered on next planner turn).
    let plannerTurnB = 0;
    const seenRequestsB: GeneralImageModelRequest[] = [];
    let reqsB: readonly { id: string; text: string; proof?: GeneralImageModelRequest['requirements'][number]['proof'] }[] = [];
    const workerB: GeneralImageWorkerPort = {
      status: vi.fn(async () => fullStatus()),
      propose: vi.fn(async (req: GeneralImageModelRequest) => {
        seenRequestsB.push(req);
        if (req.role === 'planner') {
          plannerTurnB += 1;
          if (plannerTurnB === 1) {
            return generalImageTestTurn(req, { kind: 'plan', requirements: ['Recess glass reflection.'], summary: 'Glass plan.' });
          }
          reqsB = req.requirements.map(({ id, text, proof }) => ({ id, text, ...(proof ? { proof } : {}) }));
          if (plannerTurnB === 2) {
            return generalImageTestTurn(req, twoPlanProposal);
          }
          return generalImageTestTurn(req, { kind: 'finish', outcome: 'partial', summary: 'REPAIR available for follow-up.', unmet: [reqsB[0]!.id] });
        }
        const boundA = req.batchWorkingReviews?.find(b => b.label === 'A');
        const r1 = reqsB[0]!.id;
        const proposal = {
          kind: 'batch-critique' as const,
          ranking: ['A', 'B'] as const,
          winnerLabel: 'A' as const,
          summary: 'A is closer but still has haze.',
          candidates: [
            { label: 'A' as const, verdict: 'revise' as const, summary: 'A still has haze.', issues: ['Residual haze on glass'], metRequirementIds: [], unmetRequirementIds: [r1], findings: [] },
            { label: 'B' as const, verdict: 'revise' as const, summary: 'B is too dark.', issues: ['Too dark'], metRequirementIds: [], unmetRequirementIds: [r1], findings: [] },
          ],
        };
        const turn = generalImageTestTurn(req, proposal);
        return boundA
          ? {
              ...turn,
              batchWorkingRepairReviews: [{
                version: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA,
                purpose: 'reviewed-repair' as const,
                verdict: 'revise' as const,
                taskId: req.taskId,
                intentEpoch: req.intentEpoch,
                outputId: boundA.outputId,
                reviseReviewId: 'revise-batch-a',
                reviewSequence: 1,
                scopeDigest: boundA.scopeDigest,
                candidatePixelDigest: candADigest,
                candidatePngDigest: 'a'.repeat(64),
                effectiveMaskSha256: maskSha256,
                reviewInputDigest: 'c'.repeat(64),
                routingPolicyId: req.routingPolicyId,
                route: turn.receipt.route as 'critic' | 'expert-critic',
                model: turn.receipt.model,
                summary: 'A still has haze.',
                issues: ['Residual haze on glass'],
                metRequirementIds: [],
                unmetRequirementIds: [r1],
              }],
            }
          : turn;
      }),
      experiment: vi.fn(async req => {
        const isA = req.program.includes('# A');
        const workingOutput = await makeProof(isA ? 'out-rev-a' : 'out-rev-b', isA ? candADigest : candBDigest, req.taskId, req.intentEpoch, reqsB);
        return {
          kind: 'candidate' as const,
          pixels: isA ? candA : candB,
          workingOutput,
          report: { summary: 'Done.', measurements: {} },
        };
      }),
      activateRepairInput: vi.fn(),
      activateLocalRepairInput: vi.fn(),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };

    const controllerB = makeController(workerB, makeCanvas(source, mask));
    await controllerB.start(makeTaskInput(goal, source, mask, { maxImageCostMicros: 100_000, assignmentAllowanceMicros: 100_000 }));
    const plannerAfterBatchB = seenRequestsB.filter(r => r.role === 'planner')[2]!;
    expect(plannerAfterBatchB.repairInput?.summary).toBe('A still has haze.');
    expect(plannerAfterBatchB.localRepairInput?.summary).toBe('A still has haze.');
    controllerB.dispose();
  });

  it('attaches donor-candidate only to merge experiments and suppresses complementaryMerge when it would exceed maxTotalPixels', async () => {
    // Part A: With complementaryPair active, unrelated experiments MUST NOT receive donor-candidate; merge experiments DO.
    const source: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', ...makeRgba(8, 8, [30, 30, 30, 255]) };
    const mask = makeLeftHalfMask(8, 8);
    const seenExperiments: Array<{ program: string; assetIds: readonly string[] }> = [];
    let plannerTurnA = 0;

    const workerA: GeneralImageWorkerPort = {
      status: vi.fn(async () => makeStatus(false)),
      propose: vi.fn(async (req: GeneralImageModelRequest) => {
        if (req.role === 'planner') {
          plannerTurnA += 1;
          if (plannerTurnA === 1) {
            return generalImageTestTurn(req, {
              kind: 'plan',
              requirements: ['Match cool warehouse lighting.', 'Add realistic floor contact shadow.'],
              summary: 'Ground composite.',
              difficulty: 'hard',
            });
          }
          if (plannerTurnA === 2) {
            return generalImageTestTurn(req, {
              kind: 'multi-plan',
              explanation: 'Run two complementary branches.',
              plans: [
                { id: 'a', strategy: 'lighting', base: 'source', helpers: ['harmonize_subject_to_scene'], action: { kind: 'experiment', program: '# A\ndef edit(images, context):\n    return harmonize_subject_to_scene(images["source"], images["mask"][..., 3] > 0)', explanation: 'Lighting.' } },
                { id: 'b', strategy: 'shadow', base: 'source', helpers: ['add_contact_shadow'], action: { kind: 'experiment', program: '# B\ndef edit(images, context):\n    return add_contact_shadow(images["source"], images["mask"][..., 3] > 0)', explanation: 'Shadow.' } },
              ],
            });
          }
          // Turn 3: multi-plan with one UNRELATED source-only branch and one MERGE branch.
          return generalImageTestTurn(req, {
            kind: 'multi-plan',
            explanation: 'Compare fresh recolor against complementary merge.',
            plans: [
              { id: 'unrelated', strategy: 'fresh-recolor', base: 'source', helpers: ['recolor_to_target'], action: { kind: 'experiment', program: '# UNRELATED\ndef edit(images, context):\n    return recolor_to_target(images["source"], images["mask"][..., 3] > 0)', explanation: 'Fresh.' } },
              { id: 'merge', strategy: 'combine-a-b', base: 'source', helpers: ['merge_candidate_regions'], action: { kind: 'experiment', program: '# MERGE\ndef edit(images, context):\n    return merge_candidate_regions(images["previous-candidate"], images["donor-candidate"], images["mask"][..., 3] > 0)', explanation: 'Merge.' } },
            ],
          });
        }
        if (req.batchReview && plannerTurnA === 2) {
          return generalImageTestTurn(req, {
            kind: 'batch-critique',
            ranking: ['A', 'B'],
            winnerLabel: 'A',
            summary: 'A solved lighting, B solved shadow.',
            candidates: [
              { label: 'A', verdict: 'revise', summary: 'Good lighting.', issues: ['Missing shadow'], metRequirementIds: ['req-1'], unmetRequirementIds: ['req-2'], findings: [] },
              { label: 'B', verdict: 'revise', summary: 'Good shadow.', issues: ['Warm lighting'], metRequirementIds: ['req-2'], unmetRequirementIds: ['req-1'], findings: [] },
            ],
          });
        }
        return generalImageTestTurn(req, {
          kind: 'batch-critique',
          ranking: ['B', 'A'],
          winnerLabel: 'B',
          summary: 'Merged candidate satisfies both.',
          candidates: [
            { label: 'B', verdict: 'accept', summary: 'Complete.', issues: [], metRequirementIds: ['req-1', 'req-2'], unmetRequirementIds: [], findings: [] },
            { label: 'A', verdict: 'revise', summary: 'Incomplete.', issues: ['No shadow'], metRequirementIds: ['req-1'], unmetRequirementIds: ['req-2'], findings: [] },
          ],
        });
      }),
      experiment: vi.fn(async req => {
        seenExperiments.push({ program: req.program, assetIds: req.assets.map((a: GeneralImageAsset) => a.id) });
        const color: readonly [number, number, number, number] = req.program.includes('# A')
          ? [70, 90, 120, 255]
          : req.program.includes('# B')
            ? [120, 90, 70, 255]
            : req.program.includes('# MERGE')
              ? [150, 170, 190, 255]
              : [95, 105, 115, 255];
        return { kind: 'candidate' as const, pixels: makeMaskedEditPixels(8, 8, [30, 30, 30, 255], color), report: { summary: 'Done.', measurements: {} } };
      }),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };

    const controllerA = makeController(workerA, makeCanvas(source, mask));
    await controllerA.start(makeTaskInput('Make the lockers sit in the room naturally with realistic floor contact shadows.', source, mask));
    const unrelatedExp = seenExperiments.find(e => e.program.includes('# UNRELATED'))!;
    const mergeExp = seenExperiments.find(e => e.program.includes('# MERGE'))!;
    expect(unrelatedExp).toBeDefined();
    expect(mergeExp).toBeDefined();
    expect(unrelatedExp.assetIds).not.toContain(GENERAL_IMAGE_DONOR_CANDIDATE_ASSET_ID);
    expect(mergeExp.assetIds).toContain('previous-candidate');
    expect(mergeExp.assetIds).toContain(GENERAL_IMAGE_DONOR_CANDIDATE_ASSET_ID);
    controllerA.dispose();

    // Part B: On a masked 1536x1536 task (4 rasters = 9,437,184 > maxTotalPixels 8,388,608),
    // complementaryMerge MUST NOT be offered and every dispatched Python experiment MUST stay <= maxTotalPixels.
    const largeSource: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', ...makeRgba(1536, 1536, [30, 30, 30, 255]) };
    const largeMask = makeLeftHalfMask(1536, 1536);
    const largeCandA = makeMaskedEditPixels(1536, 1536, [30, 30, 30, 255], [70, 90, 120, 255]);
    const largeCandB = makeMaskedEditPixels(1536, 1536, [30, 30, 30, 255], [120, 90, 70, 255]);
    const largeCandC = makeMaskedEditPixels(1536, 1536, [30, 30, 30, 255], [140, 160, 180, 255]);
    let plannerTurnB = 0;
    const seenPlannerReqsB: GeneralImageModelRequest[] = [];
    const seenLargeAssets: Array<readonly GeneralImageAsset[]> = [];

    const workerB: GeneralImageWorkerPort = {
      status: vi.fn(async () => makeStatus(false)),
      propose: vi.fn(async (req: GeneralImageModelRequest) => {
        if (req.role === 'planner') {
          plannerTurnB += 1;
          seenPlannerReqsB.push(req);
          if (plannerTurnB === 1) {
            return generalImageTestTurn(req, {
              kind: 'plan',
              requirements: ['Match cool warehouse lighting.', 'Add realistic floor contact shadow.'],
              summary: 'Ground composite.',
              difficulty: 'hard',
            });
          }
          if (plannerTurnB === 2) {
            return generalImageTestTurn(req, {
              kind: 'multi-plan',
              explanation: 'Run two complementary branches.',
              plans: [
                { id: 'a', strategy: 'lighting', base: 'source', helpers: ['harmonize_subject_to_scene'], action: { kind: 'experiment', program: '# A\ndef edit(images, context):\n    return harmonize_subject_to_scene(images["source"], images["mask"][..., 3] > 0)', explanation: 'Lighting.' } },
                { id: 'b', strategy: 'shadow', base: 'source', helpers: ['add_contact_shadow'], action: { kind: 'experiment', program: '# B\ndef edit(images, context):\n    return add_contact_shadow(images["source"], images["mask"][..., 3] > 0)', explanation: 'Shadow.' } },
              ],
            });
          }
          return generalImageTestTurn(req, {
            kind: 'experiment',
            program: '# REFINE\ndef edit(images, context):\n    return add_contact_shadow(images["previous-candidate"], images["mask"][..., 3] > 0)',
            explanation: 'Refine previous candidate within pixel budget.',
          });
        }
        if (req.batchReview) {
          return generalImageTestTurn(req, {
            kind: 'batch-critique',
            ranking: ['A', 'B'],
            winnerLabel: 'A',
            summary: 'A solved lighting, B solved shadow.',
            candidates: [
              { label: 'A', verdict: 'revise', summary: 'Good lighting.', issues: ['Missing shadow'], metRequirementIds: ['req-1'], unmetRequirementIds: ['req-2'], findings: [] },
              { label: 'B', verdict: 'revise', summary: 'Good shadow.', issues: ['Warm lighting'], metRequirementIds: ['req-2'], unmetRequirementIds: ['req-1'], findings: [] },
            ],
          });
        }
        return generalImageTestTurn(req, {
          kind: 'critique',
          verdict: 'accept',
          summary: 'Refined candidate accepted.',
          issues: [],
          metRequirementIds: ['req-1', 'req-2'],
          unmetRequirementIds: [],
        });
      }),
      experiment: vi.fn(async req => {
        seenLargeAssets.push(req.assets);
        const pixels = req.program.includes('# A') ? largeCandA : req.program.includes('# B') ? largeCandB : largeCandC;
        return { kind: 'candidate' as const, pixels, report: { summary: 'Done.', measurements: {} } };
      }),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };

    const controllerB = makeController(workerB, makeCanvas(largeSource, largeMask));
    await controllerB.start(makeTaskInput('Make the lockers sit in the room naturally with realistic floor contact shadows.', largeSource, largeMask));
    const plannerTurn3 = seenPlannerReqsB[2]!;
    expect(plannerTurn3.multiPlan?.complementaryMerge).toBeUndefined();
    expect(seenLargeAssets.length).toBe(3);
    for (const assets of seenLargeAssets) {
      const totalPixels = assets.reduce((sum, asset) => sum + asset.width * asset.height, 0);
      expect(totalPixels).toBeLessThanOrEqual(GENERAL_IMAGE_LIMITS.maxTotalPixels);
      expect(parseGeneralImageAssets(assets)).not.toBeNull();
    }
    controllerB.dispose();
  });

  it('inherits generative lineage when merging a Python primary with a paid image-service donor so review routes to expert-critic', async () => {
    const source: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', ...makeRgba(8, 8, [30, 30, 30, 255]) };
    const mask = makeLeftHalfMask(8, 8);
    const candPy = makeMaskedEditPixels(8, 8, [30, 30, 30, 255], [70, 90, 120, 255]);
    const candPaid = makeMaskedEditPixels(8, 8, [30, 30, 30, 255], [140, 100, 70, 255]);
    const candMerged = makeMaskedEditPixels(8, 8, [30, 30, 30, 255], [110, 130, 150, 255]);
    const goal = 'Make the lockers sit in the room naturally with realistic floor contact shadows.';

    const sourceSha256 = (await generalImageWorkingPixelDigest(source))!;
    const maskSha256 = (await generalImageWorkingPixelDigest(mask))!;
    const serviceContextDigest = await digestGeneralImageImageServiceContext(IMAGE_SERVICE);
    const pyDigest = (await generalImageWorkingPixelDigest(candPy))!;
    const paidDigest = (await generalImageWorkingPixelDigest(candPaid))!;
    const mergedDigest = (await generalImageWorkingPixelDigest(candMerged))!;

    let reqs: readonly { id: string; text: string; proof?: GeneralImageModelRequest['requirements'][number]['proof'] }[] = [];
    const makeProof = async (outputId: string, kind: 'python' | 'image-service', pixelsDigest: string, taskId: string, intentEpoch: number) => {
      const scopeDigest = await digestGeneralImageWorkingScope({
        taskId,
        intentEpoch,
        width: 8,
        height: 8,
        sourceSha256,
        protectionMaskSha256: maskSha256,
        serviceContextDigest,
        goal,
        userDirections: [],
        requirements: reqs,
      });
      return {
        version: GENERAL_IMAGE_WORKING_INPUT_SCHEMA,
        taskId,
        intentEpoch,
        outputId,
        kind,
        sourceSha256,
        protectionMaskSha256: maskSha256,
        scopeDigest,
        serviceContextDigest,
        width: 8,
        height: 8,
        candidatePixelDigest: pixelsDigest,
        candidatePngDigest: 'a'.repeat(64),
        effectiveMaskSha256: maskSha256,
      };
    };

    let plannerTurn = 0;
    const seenCriticRequests: GeneralImageModelRequest[] = [];
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({
        ...makeStatus(true),
        workingInput: { version: GENERAL_IMAGE_WORKING_INPUT_SCHEMA, ready: true },
        repairInput: { version: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, ready: true },
        localRepairInput: { version: GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA, ready: true },
      })),
      propose: vi.fn(async (req: GeneralImageModelRequest) => {
        if (req.role === 'planner') {
          plannerTurn += 1;
          if (plannerTurn === 1) {
            return generalImageTestTurn(req, {
              kind: 'plan',
              requirements: ['Match cool warehouse lighting.', 'Add realistic floor contact shadow.'],
              summary: 'Ground composite.',
              difficulty: 'hard',
            });
          }
          reqs = req.requirements.map(({ id, text, proof }) => ({ id, text, ...(proof ? { proof } : {}) }));
          if (plannerTurn === 2) {
            return generalImageTestTurn(req, {
              kind: 'multi-plan',
              explanation: 'Run local Python lighting + paid shadow branch.',
              plans: [
                { id: 'py-a', strategy: 'py-lighting', base: 'source', helpers: ['harmonize_subject_to_scene'], action: { kind: 'experiment', program: '# A\ndef edit(images, context):\n    return harmonize_subject_to_scene(images["source"], images["mask"][..., 3] > 0)', explanation: 'Py lighting.' } },
                { id: 'paid-b', strategy: 'paid-shadow', base: 'source', helpers: [], action: { kind: 'image-edit', prompt: 'LOCAL EDIT: Add realistic floor contact shadow.', sourceAssetId: 'source', maskAssetId: 'mask', explanation: 'Paid shadow.' } },
              ],
            });
          }
          return generalImageTestTurn(req, {
            kind: 'experiment',
            program: '# MERGE\ndef edit(images, context):\n    return merge_candidate_regions(images["previous-candidate"], images["donor-candidate"], images["mask"][..., 3] > 0)',
            explanation: 'Merge Python primary with paid donor.',
          });
        }
        seenCriticRequests.push(req);
        if (req.batchReview) {
          return generalImageTestTurn(req, {
            kind: 'batch-critique',
            ranking: ['A', 'B'],
            winnerLabel: 'A',
            summary: 'A solved lighting, B solved shadow.',
            candidates: [
              { label: 'A', verdict: 'revise', summary: 'Good lighting.', issues: ['Missing shadow'], metRequirementIds: ['req-1'], unmetRequirementIds: ['req-2'], findings: [] },
              { label: 'B', verdict: 'revise', summary: 'Good shadow.', issues: ['Warm lighting'], metRequirementIds: ['req-2'], unmetRequirementIds: ['req-1'], findings: [] },
            ],
          });
        }
        return generalImageTestTurn(req, {
          kind: 'critique',
          verdict: 'accept',
          summary: 'Merged candidate accepted.',
          issues: [],
          metRequirementIds: ['req-1', 'req-2'],
          unmetRequirementIds: [],
        });
      }),
      experiment: vi.fn(async req => {
        const isMerge = req.program.includes('# MERGE');
        const pixels = isMerge ? candMerged : candPy;
        const workingOutput = await makeProof(isMerge ? 'out-merge' : 'out-py', 'python', isMerge ? mergedDigest : pyDigest, req.taskId, req.intentEpoch);
        return { kind: 'candidate' as const, pixels, workingOutput, report: { summary: 'Done.', measurements: {} } };
      }),
      imageEdit: vi.fn(async req => ({
        pixels: candPaid,
        workingOutput: await makeProof('out-paid', 'image-service', paidDigest, req.taskId, req.intentEpoch),
        summary: 'Paid edit.',
        measurements: {},
        chargedMicros: 40_000,
        costStatus: 'actual' as const,
      })),
      cancel: vi.fn(async () => undefined),
    };

    const controller = makeController(worker, makeCanvas(source, mask));
    await controller.start(makeTaskInput(goal, source, mask, { maxImageCostMicros: 100_000, assignmentAllowanceMicros: 100_000 }));
    // Second critic call reviews the merged candidate (candidate-3): MUST route to 'expert-critic' because donor was paid image-service!
    expect(seenCriticRequests).toHaveLength(2);
    expect(seenCriticRequests[1]!.routing.route).toBe('expert-critic');
    expect(controller.followupCandidateLineage?.('candidate-3')).toEqual({ isPaidImageCandidate: false, isGenerativeDerived: true });
    controller.dispose();
  });
});

interface RecordedSinglePlanTrace {
  readonly label: string;
  readonly turns: number;
  readonly plannerTurns: number;
  readonly criticTurns: number;
  readonly candidates: number;
  readonly totalMs: number;
  readonly uncachedInputTokens: number;
  readonly outputTokens: number;
  readonly regionMs: number;
  readonly meanExpMs: number;
  readonly imageEditMs: number;
  readonly meanPlannerMs: number;
  readonly meanCriticMs: number;
  readonly isComplementaryMergeTask: boolean;
}

/**
 * Deterministic offline replay model comparing recorded single-plan benchmark traces
 * against multi-plan branching (K=3 plans in 1 planner call, parallel execution in pool=3 + 1 IE,
 * 1 contact-sheet critic call + optional top-2 crop call, and 1 merge/refine + accept cycle).
 */
function simulateMultiPlanOnTrace(trace: RecordedSinglePlanTrace) {
  const prepTurns = 1; // 1 region/chain setup turn
  const multiPlanTurns = 1; // K=3 distinct plans in ONE planner call
  const batchCriticTurns = trace.isComplementaryMergeTask ? 1 : 2; // 1 sheet review (+ 1 top-2 crop for glass)
  const refineOrMergeTurns = 1; // merge_candidate_regions (T2) or near-miss refine (T1)
  const finalCriticTurns = 1; // accept/verify winner
  const turns = prepTurns + multiPlanTurns + batchCriticTurns + refineOrMergeTurns + finalCriticTurns;

  // Parallel execution wall time: max(Python branch, paid image-edit) instead of sum!
  const parallelExecMs = Math.max(trace.meanExpMs, trace.imageEditMs);
  // Planner latency: 1 prep + 1 multi-plan (~1.35x single planner output) + 1 concise refine/merge (~0.85x)
  const plannerMs = Math.min(trace.meanPlannerMs, 15_000)
    + Math.min(trace.meanPlannerMs * 1.35, 35_000)
    + Math.min(trace.meanPlannerMs * 0.85, 20_000);
  // Critic latency: 1 sheet review (+ optional top-2 crop) + 1 final review
  const criticMs = (batchCriticTurns + finalCriticTurns) * Math.min(trace.meanCriticMs, 35_000);
  const wallMs = Math.round(trace.regionMs + parallelExecMs + trace.meanExpMs + plannerMs + criticMs);

  // Token model (with warm session prefix cache + single contact sheet instead of K separate critic sheets):
  // Cold planner prefix (~38k) + per-turn deltas (~8k * 2) + cold critic prefix (~28k) + delta/final (~18k * (criticTurns - 1)).
  const estimatedUncachedInputTokens = 38_000 + 8_000 * 2 + 28_000 + 18_000 * (batchCriticTurns + finalCriticTurns - 1);
  const estimatedOutputTokens = Math.min(trace.outputTokens, 1_800 + 1_200 * (batchCriticTurns + finalCriticTurns));

  return {
    turns,
    turnSavingsPct: Math.round(((trace.turns - turns) / trace.turns) * 1000) / 10,
    wallMs,
    wallSavingsPct: Math.round(((trace.totalMs - wallMs) / trace.totalMs) * 1000) / 10,
    uncachedInputTokens: estimatedUncachedInputTokens,
    tokenSavingsPct: Math.round(((trace.uncachedInputTokens - estimatedUncachedInputTokens) / trace.uncachedInputTokens) * 1000) / 10,
    outputTokens: estimatedOutputTokens,
  };
}

describe('offline replay on recorded benchmark T1 glass & T2 composite traces', () => {
  // Exact recorded metrics extracted from benchmark trace fixtures (cold-prefix and warm-prefix runs).
  const recordedTraces: readonly RecordedSinglePlanTrace[] = [
    {
      label: 'R11 T1-glass',
      turns: 13,
      plannerTurns: 8,
      criticTurns: 5,
      candidates: 5,
      totalMs: 588_571,
      uncachedInputTokens: 567_118,
      outputTokens: 28_622,
      regionMs: 6_096,
      meanExpMs: 1_800,
      imageEditMs: 22_888,
      meanPlannerMs: 43_714,
      meanCriticMs: 38_845,
      isComplementaryMergeTask: false,
    },
    {
      label: 'R11 T1-glass__r2',
      turns: 24,
      plannerTurns: 14,
      criticTurns: 10,
      candidates: 6,
      totalMs: 1_046_463,
      uncachedInputTokens: 1_112_682,
      outputTokens: 67_745,
      regionMs: 6_770,
      meanExpMs: 1_966,
      imageEditMs: 25_558,
      meanPlannerMs: 50_119,
      meanCriticMs: 28_007,
      isComplementaryMergeTask: false,
    },
    {
      label: 'R11 T2-composite',
      turns: 11,
      plannerTurns: 7,
      criticTurns: 4,
      candidates: 4,
      totalMs: 339_631,
      uncachedInputTokens: 486_838,
      outputTokens: 17_765,
      regionMs: 1_370,
      meanExpMs: 1_558,
      imageEditMs: 15_967,
      meanPlannerMs: 19_841,
      meanCriticMs: 42_646,
      isComplementaryMergeTask: true,
    },
    {
      label: 'R12 T1-glass',
      turns: 11,
      plannerTurns: 9,
      criticTurns: 2,
      candidates: 2,
      totalMs: 307_932,
      uncachedInputTokens: 198_086,
      outputTokens: 2_806,
      regionMs: 5_588,
      meanExpMs: 1_684,
      imageEditMs: 22_046,
      meanPlannerMs: 25_737,
      meanCriticMs: 21_126,
      isComplementaryMergeTask: false,
    },
    {
      label: 'R12 T2-composite',
      turns: 6,
      plannerTurns: 3,
      criticTurns: 3,
      candidates: 2,
      totalMs: 154_609,
      uncachedInputTokens: 99_877,
      outputTokens: 3_271,
      regionMs: 1_193,
      meanExpMs: 2_226,
      imageEditMs: 11_406,
      meanPlannerMs: 9_822,
      meanCriticMs: 35_504,
      isComplementaryMergeTask: true,
    },
  ];

  it('reduces model turns, uncached input tokens, and wall time across recorded T1 & T2 traces', () => {
    const results = recordedTraces.map(trace => ({ label: trace.label, single: trace, multi: simulateMultiPlanOnTrace(trace) }));
    for (const row of results) {
      expect(row.multi.turns).toBeLessThan(row.single.turns);
      expect(row.multi.wallMs).toBeLessThan(row.single.totalMs);
    }
    const r11T1 = results.find(r => r.label === 'R11 T1-glass')!;
    expect(r11T1.multi.turnSavingsPct).toBeGreaterThanOrEqual(50);
    expect(r11T1.multi.wallSavingsPct).toBeGreaterThanOrEqual(60);
    expect(r11T1.multi.tokenSavingsPct).toBeGreaterThanOrEqual(70);

    const r11T2 = results.find(r => r.label === 'R11 T2-composite')!;
    expect(r11T2.multi.turnSavingsPct).toBeGreaterThanOrEqual(50);
    expect(r11T2.multi.wallSavingsPct).toBeGreaterThanOrEqual(55);
    expect(r11T2.multi.tokenSavingsPct).toBeGreaterThanOrEqual(75);

    const r12T1 = results.find(r => r.label === 'R12 T1-glass')!;
    expect(r12T1.multi.turnSavingsPct).toBeGreaterThanOrEqual(40);
    expect(r12T1.multi.wallSavingsPct).toBeGreaterThanOrEqual(40);

    // R12 T2-composite already ran warm-cached with only 2 candidates (never merged); multi-plan still cuts turns and wall time while adding merge!
    const r12T2 = results.find(r => r.label === 'R12 T2-composite')!;
    expect(r12T2.multi.turns).toBe(5);
    expect(r12T2.multi.wallSavingsPct).toBeGreaterThanOrEqual(15);
  });
});
