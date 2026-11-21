import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, type GeneralImageQualityFinding } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageAsset,
  type GeneralImageCanvasPort,
  type GeneralImageModelRequest,
  type GeneralImageProposal,
  type GeneralImageWorkerPort,
} from '@/lib/automation/generalImage/types';
import { createGeneralImageTaskController } from './generalImageTaskController';

/**
 * Recorded Attempt A replay fixture (from enginetest run-log.json):
 * Prompt: "This was badly photoshopped — make it look like one real photo."
 * The planner looped on narrow 2% locker floor-strip scripts while the critic repeatedly returned
 * `revise` with the exact same unresolved contact/major and matte-edge/minor findings.
 */
const W = 20, H = 20; // 400 px synthetic grid; 8 px changed = 2.0% (matches Attempt A's 2.2%)
const sourceBytes = new Uint8Array(W * H * 4);
for (let i = 0; i < W * H; i++) sourceBytes.set([160, 165, 170, 255], i * 4);
const source: GeneralImageAsset = { id: 'source', name: 'warehouse-lockers-composite.webp', role: 'source', ...encodeGeneralImagePixels(W, H, sourceBytes)! };

function stripCandidatePixels(step: number) {
  const bytes = new Uint8Array(sourceBytes);
  // Genuinely stalled oscillation on an 8-pixel floor strip: unique bytes each round, tiny oscillating jitter around 151.
  const levels = [150, 153, 151, 154, 152, 149, 153];
  const v = levels[(step - 1) % levels.length]!;
  for (let x = 0; x < 8; x++) {
    const p = ((H - 1) * W + x) * 4;
    const px = x === 0 ? Math.max(0, v - (step % 3)) : v;
    bytes.set([px, px, px, 255], p);
  }
  return encodeGeneralImagePixels(W, H, bytes)!;
}

function shadowProgressPixels(step: number) {
  const bytes = new Uint8Array(sourceBytes);
  // Reviewer's improving 20x20 construction: 8 shadow pixels darken by 18 RGB levels per pass monotonically.
  const v = Math.max(0, 160 - step * 18);
  for (let x = 0; x < 8; x++) {
    const p = ((H - 1) * W + x) * 4;
    bytes.set([v, v, v, 255], p);
  }
  return encodeGeneralImagePixels(W, H, bytes)!;
}

const ATTEMPT_A_RECORDED_REVIEWS = [
  {
    summary: 'Cooled the lockers with a local color adjustment and left their edges looking pasted into the warehouse.',
    issues: ['The locker base still meets the floor in a sharp line with little visible contact shading.', 'A pale fringe remains along the upper-right locker cap.'],
  },
  {
    summary: 'The local touch-up left the lockers looking pasted into the warehouse.',
    issues: ['The locker base still reads as a hard cutout against the concrete.', 'A pale fringe remains along the sloped upper-right locker edge.'],
  },
  {
    summary: 'Added a subtle local shadow as a fallback, but the lockers still looked pasted into the warehouse.',
    issues: ['The locker bank still has a hard floor seam despite the slight darkening at its base.', 'The soft gray edge along the upper-right locker roof still looks like a cutout against the warehouse wall.'],
  },
  {
    summary: 'A local touch-up softened the floor shadow, but the lockers still looked pasted in.',
    issues: ['The long locker base still meets the concrete at an abrupt diagonal despite the softer shadow.', 'A pale fringe remains along the upper-right locker roof against the warehouse wall.'],
  },
  {
    summary: 'The local fallback darkened the locker base, leaving a hard band across the panels and a visible seam at the upper corner.',
    issues: ['The added shading has a stepped edge on the locker faces, and the floor contact still looks abrupt.', 'The soft fringe at the upper-right locker edge remains visible against the wall.'],
  },
  {
    summary: 'The local floor-edge touch-up left the lockers looking pasted in.',
    issues: ['The locker base still meets the floor at a hard edge with little visible contact shading.', 'A pale fringe remains along the sloped upper-right locker edge.'],
  },
] as const;

function reviewProposal(request: GeneralImageModelRequest, review: { summary: string; issues: readonly string[] }, verdict: 'revise' | 'accept' = 'revise', severe = true): GeneralImageProposal {
  const views = request.qualityEvidence!.views.filter(v => v.kind === 'individual-full').map(v => v.viewId).slice(0, 2);
  const findings: GeneralImageQualityFinding[] = verdict === 'accept' ? [] : [
    { requirementId: 'req-1', viewIds: views, bbox: { x: 0, y: 0.7, width: 0.6, height: 0.3 }, category: 'contact', sourceObservation: 'Hard floor line.', candidateObservation: review.issues[0]!, origin: 'inherited', disposition: 'defect', severity: severe ? 'major' : 'minor', confidence: 'high', suggestedIntervention: 'local-compositing' },
    { requirementId: 'req-1', viewIds: views, bbox: { x: 0.4, y: 0.1, width: 0.25, height: 0.2 }, category: 'matte-edge', sourceObservation: 'Pale cap rim.', candidateObservation: review.issues[1] ?? review.issues[0]!, origin: 'inherited', disposition: 'defect', severity: 'minor', confidence: 'high', suggestedIntervention: 'local-compositing' },
  ];
  return {
    kind: 'critique',
    verdict,
    summary: review.summary,
    issues: [...review.issues],
    metRequirementIds: verdict === 'accept' ? ['req-1'] : [],
    unmetRequirementIds: verdict === 'accept' ? [] : ['req-1'],
    qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: request.qualityEvidence!.viewSetDigest, findings },
  };
}

describe('early stop on stalled revise loops (Attempt A replay fixture)', () => {
  it('stops early with a plain explanation instead of burning 17 calls when revise rounds make no measurable progress', async () => {
    let criticIndex = 0;
    let expIndex = 0;
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'replay-attempt-a',
        runtime: 'ready' as const,
        provider: 'openai',
        model: 'replay-planner',
        providerReady: true,
        modelRouting: { ...GENERAL_IMAGE_TEST_POLICY, maxRepairCallsPerTask: 10 },
        imageService: null,
        qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, ready: true },
      })),
      propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
        if (request.role === 'planner') {
          return generalImageTestTurn(request, {
            kind: 'experiment',
            program: `def edit(images, context):\n    return images  # attempt-a strip ${expIndex + 1}`,
            explanation: `Local locker floor-strip touch-up ${expIndex + 1}.`,
            requirementIds: ['req-1'],
          });
        }
        const review = ATTEMPT_A_RECORDED_REVIEWS[Math.min(criticIndex++, ATTEMPT_A_RECORDED_REVIEWS.length - 1)]!;
        return generalImageTestTurn(request, reviewProposal(request, review, 'revise', true));
      }),
      experiment: vi.fn(async () => ({
        kind: 'candidate' as const,
        pixels: stripCandidatePixels(++expIndex),
        report: { summary: `Floor strip pass ${expIndex}.`, measurements: {} },
      })),
      imageEdit: vi.fn(async () => { throw new Error('Image service is off.'); }),
      cancel: vi.fn(async () => undefined),
    };
    const canvas: GeneralImageCanvasPort = { capture: vi.fn(), publish: vi.fn() };
    const controller = createGeneralImageTaskController(worker, canvas, {
      now: () => 0,
      createTaskId: () => 'attempt-a-replay',
    });

    await controller.start({
      goal: 'This was badly photoshopped — make it look like one real photo.',
      assets: [source],
      binding: { documentId: 'doc-1', revision: 1, generation: 1 },
      sourceKey: null,
      sharePreviews: true,
      maxImageCostMicros: 0,
      maxModelCostMicros: 1_500_000,
    });

    const view = controller.getSnapshot();
    controller.dispose();

    // Stopped after baseline + 2 consecutive fruitless on-device experiments on the same target (3 experiments, 6 model calls).
    expect(view.terminalReason).toBe('stalled-no-progress');
    expect(view.phase).toBe('partial');
    expect(view.experiments).toBe(3);
    expect(view.modelCalls).toBe(6);
    expect(view.selectedCandidateId).not.toBeNull();
    expect(view.summary).toContain('no measurable progress');
    expect(view.summary).toContain('hard floor seam');
  });

  it('caps fruitless on-device experiments at 2 even when pixels shift strongly each pass without raising the critic assessment (T1__r2 pattern)', async () => {
    let expIndex = 0;
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'replay-t1-r2',
        runtime: 'ready' as const,
        provider: 'openai',
        model: 'replay-planner',
        providerReady: true,
        modelRouting: { ...GENERAL_IMAGE_TEST_POLICY, maxRepairCallsPerTask: 10 },
        imageService: null,
        qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, ready: true },
      })),
      propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
        if (request.role === 'planner') {
          return generalImageTestTurn(request, {
            kind: 'experiment',
            program: `def edit(images, context):\n    return images  # glass fallback ${expIndex + 1}`,
            explanation: `Local glass dimming fallback ${expIndex + 1}.`,
            requirementIds: ['req-1'],
          });
        }
        return generalImageTestTurn(request, reviewProposal(request, {
          summary: 'Darkened locker panes locally, but several items still looked pasted in.',
          issues: ['The yellow hard hat still looks pasted in.', 'Gray haze flattens the upper pouch.'],
        }, 'revise', true));
      }),
      experiment: vi.fn(async () => ({
        kind: 'candidate' as const,
        // Strong pixel change each pass (>= 18 RGB/pass) that previously fooled visualImproved into resetting stall count.
        pixels: shadowProgressPixels(++expIndex),
        report: { summary: `Glass fallback pass ${expIndex}.`, measurements: {} },
      })),
      imageEdit: vi.fn(async () => { throw new Error('Image service is off.'); }),
      cancel: vi.fn(async () => undefined),
    };
    const canvas: GeneralImageCanvasPort = { capture: vi.fn(), publish: vi.fn() };
    const controller = createGeneralImageTaskController(worker, canvas, {
      now: () => 0,
      createTaskId: () => 't1-r2-cap',
    });

    await controller.start({
      goal: 'Make what you see through the locker glass look real.',
      assets: [source],
      binding: { documentId: 'doc-1', revision: 1, generation: 1 },
      sourceKey: null,
      sharePreviews: true,
      maxImageCostMicros: 0,
      maxModelCostMicros: 1_500_000,
    });

    const view = controller.getSnapshot();
    controller.dispose();
    // Baseline EX1 + 2 consecutive fruitless on-device experiments (EX2, EX3) -> stop and deliver best candidate.
    expect(view.terminalReason).toBe('stalled-no-progress');
    expect(view.phase).toBe('partial');
    expect(view.experiments).toBe(3);
    expect(view.selectedCandidateId).not.toBeNull();
    expect(view.delivery?.basis).toBe('best-effort');
  });

  it('stops after 2 consecutive fruitless on-device experiments following a paid image-edit on the same target', async () => {
    let planTurn = 0;
    let expIndex = 0;
    const maskBytes = new Uint8Array(W * H * 4);
    for (let y = 4; y < 16; y++) for (let x = 4; x < 16; x++) maskBytes[(y * W + x) * 4 + 3] = 255;
    const mask: GeneralImageAsset = { id: 'mask', name: 'panes', role: 'mask', ...encodeGeneralImagePixels(W, H, maskBytes)! };
    const maskedPixels = (step: number) => {
      const bytes = new Uint8Array(sourceBytes);
      const v = Math.max(0, 150 - step * 20);
      for (let y = 6; y < 14; y++) for (let x = 6; x < 14; x++) bytes.set([v, v, v, 255], (y * W + x) * 4);
      return encodeGeneralImagePixels(W, H, bytes)!;
    };
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'replay-paid-then-local',
        runtime: 'ready' as const,
        provider: 'openai',
        model: 'replay-planner',
        providerReady: true,
        modelRouting: { ...GENERAL_IMAGE_TEST_POLICY, maxRepairCallsPerTask: 10 },
        imageService: { provider: 'gemini', model: 'gemini-nano-banana-2.1', maxCostMicrosPerCall: 1_500_000, executionRevision: 'gemini-image-jpeg-v4' },
        generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true },
        qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, ready: true },
      })),
      propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
        if (request.role === 'planner') {
          planTurn += 1;
          if (planTurn === 1) {
            return generalImageTestTurn(request, {
              kind: 'image-edit',
              sourceAssetId: 'source',
              maskAssetId: 'mask',
              prompt: 'LOCAL EDIT: Make the locker glass contents look real.',
              explanation: 'Use the image service on the masked panes.',
              requirementIds: ['req-1'],
            });
          }
          return generalImageTestTurn(request, {
            kind: 'experiment',
            program: `def edit(images, context):\n    return images  # local fallback ${expIndex + 1}`,
            explanation: `On-device fallback ${expIndex + 1}.`,
            requirementIds: ['req-1'],
          });
        }
        return generalImageTestTurn(request, reviewProposal(request, {
          summary: 'Several locker items still look pasted in.',
          issues: ['Items still look pasted in.', 'Haze remains over panes.'],
        }, 'revise', true));
      }),
      experiment: vi.fn(async () => ({
        kind: 'candidate' as const,
        pixels: maskedPixels(++expIndex + 1),
        report: { summary: `On-device fallback ${expIndex}.`, measurements: {} },
      })),
      imageEdit: vi.fn(async () => ({
        pixels: maskedPixels(1),
        summary: 'External image-edit candidate received.',
        measurements: {},
        chargedMicros: 50_000,
        reservedMicros: 1_500_000,
        costStatus: 'actual' as const,
      })),
      cancel: vi.fn(async () => undefined),
    };
    const canvas: GeneralImageCanvasPort = { capture: vi.fn(), publish: vi.fn() };
    const controller = createGeneralImageTaskController(worker, canvas, {
      now: () => 0,
      createTaskId: () => 'paid-then-local-cap',
      maxAutoImageRepairs: 1,
    });

    await controller.start({
      goal: 'Make what you see through the locker glass look real.',
      assets: [source, mask],
      areaOrigin: 'person',
      binding: { documentId: 'doc-1', revision: 1, generation: 1 },
      sourceKey: null,
      sharePreviews: true,
      maxImageCostMicros: 3_000_000,
      maxModelCostMicros: 1_500_000,
    });

    const view = controller.getSnapshot();
    controller.dispose();
    // 1 paid IE1 (establishes baseline for this target) + 2 fruitless on-device experiments (EX1, EX2) -> stop!
    expect(view.terminalReason).toBe('stalled-no-progress');
    expect(view.phase).toBe('partial');
    expect(view.experiments).toBe(2);
    expect(view.candidates).toHaveLength(3);
    expect(view.selectedCandidateId).not.toBeNull();
  });

  it('resets the fruitless on-device counter when the critic assessment improves and continues to accept (T2/T4 pattern)', async () => {
    let criticIndex = 0;
    let expIndex = 0;
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'replay-critic-improves',
        runtime: 'ready' as const,
        provider: 'openai',
        model: 'replay-planner',
        providerReady: true,
        modelRouting: { ...GENERAL_IMAGE_TEST_POLICY, maxRepairCallsPerTask: 10 },
        imageService: null,
        qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, ready: true },
      })),
      propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
        if (request.role === 'planner') {
          return generalImageTestTurn(request, {
            kind: 'experiment',
            program: `def edit(images, context):\n    return images  # improve ${expIndex + 1}`,
            explanation: `Refinement pass ${expIndex + 1}.`,
            requirementIds: ['req-1'],
          });
        }
        criticIndex += 1;
        // EX1: baseline (major+minor); EX2: fruitless #1 (major+minor); EX3: raises critic assessment (minor only -> resets to 0);
        // EX4: fruitless #1 (minor only); EX5: accept!
        if (criticIndex === 5) {
          return generalImageTestTurn(request, reviewProposal(request, { summary: 'Accepted.', issues: [] }, 'accept', false));
        }
        const severe = criticIndex <= 2;
        return generalImageTestTurn(request, reviewProposal(request, {
          summary: severe ? 'Major issue remains.' : 'Only minor edge polish remains.',
          issues: severe ? ['Major defect.', 'Minor rim.'] : ['Minor rim.'],
        }, 'revise', severe));
      }),
      experiment: vi.fn(async () => ({
        kind: 'candidate' as const,
        pixels: shadowProgressPixels(++expIndex),
        report: { summary: `Pass ${expIndex}.`, measurements: {} },
      })),
      imageEdit: vi.fn(async () => { throw new Error('Image service is off.'); }),
      cancel: vi.fn(async () => undefined),
    };
    const canvas: GeneralImageCanvasPort = { capture: vi.fn(), publish: vi.fn() };
    const controller = createGeneralImageTaskController(worker, canvas, {
      now: () => 0,
      createTaskId: () => 'critic-improves-replay',
    });

    await controller.start({
      goal: 'Make the lockers sit in the room.',
      assets: [source],
      binding: { documentId: 'doc-1', revision: 1, generation: 1 },
      sourceKey: null,
      sharePreviews: true,
      maxImageCostMicros: 0,
      maxModelCostMicros: 1_500_000,
    });

    const view = controller.getSnapshot();
    controller.dispose();
    expect(view.terminalReason).toBe('accepted');
    expect(view.phase).toBe('ready');
    expect(view.experiments).toBe(5);
  });

  it('continues past 4 rounds when maxFruitlessOnDeviceExperiments is disabled and localized shadow pixels measurably improve each pass', async () => {
    let criticIndex = 0;
    let expIndex = 0;
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'replay-progress',
        runtime: 'ready' as const,
        provider: 'openai',
        model: 'replay-planner',
        providerReady: true,
        modelRouting: { ...GENERAL_IMAGE_TEST_POLICY, maxRepairCallsPerTask: 10 },
        imageService: null,
        qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, ready: true },
      })),
      propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
        if (request.role === 'planner') {
          return generalImageTestTurn(request, {
            kind: 'experiment',
            program: `def edit(images, context):\n    return images  # progress ${expIndex + 1}`,
            explanation: `Darken contact shadow pass ${expIndex + 1}.`,
            requirementIds: ['req-1'],
          });
        }
        criticIndex += 1;
        if (criticIndex === 5) {
          return generalImageTestTurn(request, reviewProposal(request, { summary: 'Contact shadow now grounds the lockers cleanly.', issues: [] }, 'accept', false));
        }
        // Same finding wording every pass while the pixels measurably improve by 18 RGB/pass.
        return generalImageTestTurn(request, reviewProposal(request, { summary: 'Shadow improving, still slightly light.', issues: ['The locker base still needs darker contact shading.'] }, 'revise', true));
      }),
      experiment: vi.fn(async () => ({
        kind: 'candidate' as const,
        pixels: shadowProgressPixels(++expIndex),
        report: { summary: `Shadow pass ${expIndex}.`, measurements: {} },
      })),
      imageEdit: vi.fn(async () => { throw new Error('Image service is off.'); }),
      cancel: vi.fn(async () => undefined),
    };
    const canvas: GeneralImageCanvasPort = { capture: vi.fn(), publish: vi.fn() };
    const controller = createGeneralImageTaskController(worker, canvas, {
      now: () => 0,
      createTaskId: () => 'progress-replay',
      maxFruitlessOnDeviceExperiments: null,
    });

    await controller.start({
      goal: 'This was badly photoshopped — make it look like one real photo.',
      assets: [source],
      binding: { documentId: 'doc-1', revision: 1, generation: 1 },
      sourceKey: null,
      sharePreviews: true,
      maxImageCostMicros: 0,
      maxModelCostMicros: 1_500_000,
    });

    const view = controller.getSnapshot();
    controller.dispose();
    expect(view.terminalReason).toBe('accepted');
    expect(view.phase).toBe('ready');
    expect(view.experiments).toBe(5);
  });

  it('treats improving delivery-gate numbers as measurable progress even when critic wording repeats', async () => {
    let criticIndex = 0;
    let expIndex = 0;
    let gateCalls = 0;
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'replay-gate-progress',
        runtime: 'ready' as const,
        provider: 'openai',
        model: 'replay-planner',
        providerReady: true,
        modelRouting: { ...GENERAL_IMAGE_TEST_POLICY, maxRepairCallsPerTask: 10 },
        imageService: null,
        qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, ready: true },
      })),
      propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
        if (request.role === 'planner') {
          return generalImageTestTurn(request, {
            kind: 'experiment',
            program: `def edit(images, context):\n    return images  # gate-progress ${expIndex + 1}`,
            explanation: `Fix identity drift pass ${expIndex + 1}.`,
            requirementIds: ['req-1'],
          });
        }
        criticIndex += 1;
        if (criticIndex === 5) {
          return generalImageTestTurn(request, reviewProposal(request, { summary: 'All checks passed.', issues: [] }, 'accept', false));
        }
        return generalImageTestTurn(request, reviewProposal(request, { summary: 'Still needs refinement.', issues: ['The locker base still meets the floor in a sharp line.'] }, 'revise', true));
      }),
      experiment: vi.fn(async () => ({
        kind: 'candidate' as const,
        // Small pixel oscillation on the floor strip, while the delivery gate itself drops failures each round until pass.
        pixels: stripCandidatePixels(++expIndex),
        report: { summary: `Gate repair pass ${expIndex}.`, measurements: {} },
      })),
      imageEdit: vi.fn(async () => { throw new Error('Image service is off.'); }),
      cancel: vi.fn(async () => undefined),
    };
    const canvas: GeneralImageCanvasPort = { capture: vi.fn(), publish: vi.fn() };
    const gate = vi.fn(() => {
      gateCalls += 1;
      if (gateCalls === 1) return { pass: false, failures: ['person-identity', 'person colour tone shifted', 'person lost colour and turned grey', 'edges smeared into the subject'], measured: ['person-identity'] };
      if (gateCalls === 2) return { pass: false, failures: ['person-identity', 'person colour tone shifted', 'edges smeared into the subject'], measured: ['person-identity'] };
      if (gateCalls === 3) return { pass: false, failures: ['person-identity', 'edges smeared into the subject'], measured: ['person-identity'] };
      if (gateCalls === 4) return { pass: false, failures: ['person-identity'], measured: ['person-identity'] };
      return { pass: true, failures: [], measured: ['person-identity'] };
    });
    const controller = createGeneralImageTaskController(worker, canvas, {
      now: () => 0,
      createTaskId: () => 'gate-progress-replay',
      deliveryPolicy: { gate, gateVetoesAccept: true },
    });

    await controller.start({
      goal: 'This was badly photoshopped — make it look like one real photo.',
      assets: [source],
      binding: { documentId: 'doc-1', revision: 1, generation: 1 },
      sourceKey: null,
      sharePreviews: true,
      maxImageCostMicros: 0,
      maxModelCostMicros: 1_500_000,
    });

    const view = controller.getSnapshot();
    controller.dispose();
    expect(view.terminalReason).toBe('accepted');
    expect(view.phase).toBe('ready');
    expect(view.experiments).toBe(5);
  });

  it('resets the fruitless on-device counter when switching to a different target region', async () => {
    const sha256 = async (bytes: Uint8Array) => {
      const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes));
      return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
    };
    const sourceSha256 = await sha256(sourceBytes);
    const alphaA = new Uint8Array(W * H);
    const alphaB = new Uint8Array(W * H);
    for (let y = 0; y < 10; y++) for (let x = 0; x < 10; x++) alphaA[y * W + x] = 255;
    for (let y = 10; y < 20; y++) for (let x = 10; x < 20; x++) alphaB[y * W + x] = 255;
    const regionA = {
      id: 'region-a', taskId: 'target-switch-replay', intentEpoch: 0, sourceAssetId: 'source', sourceSha256,
      maskSha256: await sha256(alphaA), width: W, height: H, provenance: 'model' as const,
      bounds: { x: 0, y: 0, width: 10, height: 10 }, coverage: 0.25, version: 1, parentIds: [] as string[],
      overlayPreviewId: null, modelId: 'sam3.1-multiplex', checkpointSha256: 'a'.repeat(64),
      score: 0.95, scoreKind: 'detector-confidence' as const, alpha8Base64: Buffer.from(alphaA).toString('base64'),
    };
    const regionB = {
      id: 'region-b', taskId: 'target-switch-replay', intentEpoch: 0, sourceAssetId: 'source', sourceSha256,
      maskSha256: await sha256(alphaB), width: W, height: H, provenance: 'model' as const,
      bounds: { x: 10, y: 10, width: 10, height: 10 }, coverage: 0.25, version: 1, parentIds: [] as string[],
      overlayPreviewId: null, modelId: 'sam3.1-multiplex', checkpointSha256: 'a'.repeat(64),
      score: 0.94, scoreKind: 'detector-confidence' as const, alpha8Base64: Buffer.from(alphaB).toString('base64'),
    };
    const regionPixels = (region: 'a' | 'b', step: number) => {
      const bytes = new Uint8Array(sourceBytes);
      const v = Math.max(0, 145 - step * 15);
      const y0 = region === 'a' ? 2 : 12, x0 = region === 'a' ? 2 : 12;
      for (let y = y0; y < y0 + 6; y++) for (let x = x0; x < x0 + 6; x++) bytes.set([v, v, v, 255], (y * W + x) * 4);
      return encodeGeneralImagePixels(W, H, bytes)!;
    };
    let expIndex = 0;
    let criticIndex = 0;
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'replay-target-switch',
        runtime: 'ready' as const,
        provider: 'openai',
        model: 'replay-planner',
        providerReady: true,
        modelRouting: { ...GENERAL_IMAGE_TEST_POLICY, maxRepairCallsPerTask: 10 },
        imageService: null,
        qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, ready: true },
        regionCapabilities: [{ modelId: 'sam3.1-multiplex', checkpointSha256: 'a'.repeat(64), scoreModes: [{ promptKind: 'text' as const, scoreKind: 'detector-confidence' as const }] }],
      })),
      propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
        if (request.role === 'planner') {
          if (!request.regions?.length) {
            return generalImageTestTurn(request, {
              kind: 'region',
              operation: { kind: 'segment', sourceAssetId: 'source', modelId: 'sam3.1-multiplex', prompt: { kind: 'text', text: 'regions', exemplarBox: null } },
              explanation: 'Locate target regions.',
            });
          }
          // EX1 & EX2 on region-a (baseline + fruitless #1), then switch to region-b for EX3 (resets!) and EX4 (accept!).
          const targetRegionId = expIndex < 2 ? 'region-a' : 'region-b';
          return generalImageTestTurn(request, {
            kind: 'experiment',
            targetRegionId,
            program: `def edit(images, context):\n    return images  # ${targetRegionId}-${expIndex + 1}`,
            explanation: `Target ${targetRegionId} pass ${expIndex + 1}.`,
            requirementIds: ['req-1'],
          });
        }
        criticIndex += 1;
        if (criticIndex === 4) {
          return generalImageTestTurn(request, reviewProposal(request, { summary: 'Accepted on new target.', issues: [] }, 'accept', false));
        }
        return generalImageTestTurn(request, reviewProposal(request, { summary: 'Still needs revision.', issues: ['Defect remains.', 'Minor edge.'] }, 'revise', true));
      }),
      region: vi.fn(async () => ({ regions: [regionA, regionB], outcome: { kind: 'instances' as const, matchedCount: 2, returnedCount: 2, hasMore: false } })),
      experiment: vi.fn(async () => {
        const next = ++expIndex;
        return {
          kind: 'candidate' as const,
          pixels: regionPixels(next <= 2 ? 'a' : 'b', next),
          report: { summary: `Pass ${next}.`, measurements: {} },
        };
      }),
      imageEdit: vi.fn(async () => { throw new Error('Image service is off.'); }),
      cancel: vi.fn(async () => undefined),
    };
    const canvas: GeneralImageCanvasPort = { capture: vi.fn(), publish: vi.fn() };
    const controller = createGeneralImageTaskController(worker, canvas, {
      now: () => 0,
      createTaskId: () => 'target-switch-replay',
    });

    await controller.start({
      goal: 'Fix the target regions.',
      assets: [source],
      binding: { documentId: 'doc-1', revision: 1, generation: 1 },
      sourceKey: null,
      sharePreviews: true,
      maxImageCostMicros: 0,
      maxModelCostMicros: 1_500_000,
    });

    const view = controller.getSnapshot();
    controller.dispose();
    expect(view.terminalReason).toBe('accepted');
    expect(view.phase).toBe('ready');
    // 1 region call + 4 experiment calls (EX1/EX2 on region-a, EX3/EX4 on region-b).
    expect(view.experiments).toBe(5);
    expect(view.candidates).toHaveLength(4);
  });

  it('retries once on the first repair-turn deadline when no repair has completed yet, and stops immediately once a repair has completed with a gate-passing candidate', async () => {
    // Case A: candidate-1 passes the gate, critic revises, 0 repairs completed -> Turn 2 hits turn-deadline, retries once on Turn 3, and stops on 2nd deadline.
    let plannerTurn = 0;
    let expIndex = 0;
    const makeWorker = (mode: 'no-completed-repair' | 'after-completed-repair'): GeneralImageWorkerPort => ({
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: `replay-repair-deadlines-${mode}`,
        runtime: 'ready' as const,
        provider: 'agy-cli',
        model: 'gemini-4-carbon-low',
        providerReady: true,
        modelRouting: {
          ...GENERAL_IMAGE_TEST_POLICY,
          plannerProvider: 'agy-cli' as const,
          plannerAdapterRevision: 'agy-cli-acp-v1' as const,
          maxRepairCallsPerTask: 10,
        },
        imageService: null,
        qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, ready: true },
      })),
      propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
        if (request.role === 'planner') {
          plannerTurn += 1;
          if (plannerTurn === 1) {
            return generalImageTestTurn(request, {
              kind: 'experiment',
              program: 'def edit(images, context):\n    return images  # pass 1',
              explanation: 'Initial local pass.',
              requirementIds: ['req-1'],
            });
          }
          if (mode === 'after-completed-repair' && plannerTurn === 2) {
            expect(request.routing.route).toBe('repair');
            return generalImageTestTurn(request, {
              kind: 'experiment',
              program: 'def edit(images, context):\n    return images  # repair 1',
              explanation: 'Completed first repair attempt.',
              requirementIds: ['req-1'],
            });
          }
          if (
            (mode === 'no-completed-repair' && (plannerTurn === 2 || plannerTurn === 3))
            || (mode === 'after-completed-repair' && plannerTurn === 3)
          ) {
            expect(request.routing.route).toBe('repair');
            throw new GeneralImageModelTurnError('provider-refused', null, 'agy-cli:process:deadline', 'turn-deadline');
          }
          throw new Error(`unexpected planner turn ${String(plannerTurn)}`);
        }
        return generalImageTestTurn(request, reviewProposal(request, {
          summary: 'Needs further revision.',
          issues: ['Contact shading incomplete.', 'Minor rim remains.'],
        }, 'revise', true));
      }),
      experiment: vi.fn(async () => ({
        kind: 'candidate' as const,
        pixels: shadowProgressPixels(++expIndex),
        report: { summary: `Pass ${expIndex}.`, measurements: {} },
      })),
      imageEdit: vi.fn(async () => { throw new Error('Image service is off.'); }),
      cancel: vi.fn(async () => undefined),
    });

    const gate = vi.fn(async () => ({ pass: true, failures: [], measured: ['de_p95'] }));
    const canvas: GeneralImageCanvasPort = { capture: vi.fn(), publish: vi.fn() };

    const controllerA = createGeneralImageTaskController(makeWorker('no-completed-repair'), canvas, {
      now: () => 0,
      createTaskId: () => 'repair-deadlines-first-retry',
      deliveryPolicy: { gate },
    });
    await controllerA.start({
      goal: 'Make the edited photo look realistic.',
      assets: [source],
      binding: { documentId: 'doc-1', revision: 1, generation: 1 },
      sourceKey: null,
      sharePreviews: true,
      maxImageCostMicros: 0,
      maxModelCostMicros: 1_500_000,
    });
    const viewA = controllerA.getSnapshot();
    controllerA.dispose();
    // Retried once after Turn 2 deadline before stopping on Turn 3 (2nd deadline).
    expect(plannerTurn).toBe(3);
    expect(viewA.phase).toBe('partial');
    expect(viewA.terminalReason).toBe('stalled-no-progress');
    expect(viewA.selectedCandidateId).toBe('candidate-1');
    expect(viewA.delivery).toMatchObject({
      candidateId: 'candidate-1',
      basis: 'best-effort',
      stopReason: 'stalled-no-progress',
      gate: { pass: true },
    });

    // Case B: once repair #1 completes (candidate-2), the first subsequent deadline (Turn 3) stops immediately.
    plannerTurn = 0;
    expIndex = 0;
    const controllerB = createGeneralImageTaskController(makeWorker('after-completed-repair'), canvas, {
      now: () => 0,
      createTaskId: () => 'repair-deadlines-stop-after-repair',
      deliveryPolicy: { gate },
    });
    await controllerB.start({
      goal: 'Make the edited photo look realistic.',
      assets: [source],
      binding: { documentId: 'doc-1', revision: 1, generation: 1 },
      sourceKey: null,
      sharePreviews: true,
      maxImageCostMicros: 0,
      maxModelCostMicros: 1_500_000,
    });
    const viewB = controllerB.getSnapshot();
    controllerB.dispose();
    expect(plannerTurn).toBe(3);
    expect(viewB.phase).toBe('partial');
    expect(viewB.terminalReason).toBe('stalled-no-progress');
    expect(viewB.delivery).toMatchObject({
      basis: 'best-effort',
      stopReason: 'stalled-no-progress',
      gate: { pass: true },
    });
  });

  it('retries once on a repair-turn deadline when no gate-passing candidate is in hand yet, then stops on the second deadline', async () => {
    let plannerTurn = 0;
    let expIndex = 0;
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'replay-repair-deadlines-no-pass',
        runtime: 'ready' as const,
        provider: 'agy-cli',
        model: 'gemini-4-carbon-low',
        providerReady: true,
        modelRouting: {
          ...GENERAL_IMAGE_TEST_POLICY,
          plannerProvider: 'agy-cli' as const,
          plannerAdapterRevision: 'agy-cli-acp-v1' as const,
          maxRepairCallsPerTask: 10,
        },
        imageService: null,
        qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, ready: true },
      })),
      propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
        if (request.role === 'planner') {
          plannerTurn += 1;
          if (plannerTurn === 1 || plannerTurn === 3) {
            return generalImageTestTurn(request, {
              kind: 'experiment',
              program: `def edit(images, context):\n    return images  # pass ${plannerTurn}`,
              explanation: `Local pass ${plannerTurn}.`,
              requirementIds: ['req-1'],
            });
          }
          if (plannerTurn === 2 || plannerTurn === 4) {
            expect(request.routing.route).toBe('repair');
            throw new GeneralImageModelTurnError('provider-refused', null, 'agy-cli:process:deadline', 'turn-deadline');
          }
          throw new Error(`unexpected planner turn ${String(plannerTurn)}`);
        }
        return generalImageTestTurn(request, reviewProposal(request, {
          summary: 'Needs further revision.',
          issues: ['Contact shading incomplete.'],
        }, 'revise', true));
      }),
      experiment: vi.fn(async () => ({
        kind: 'candidate' as const,
        pixels: shadowProgressPixels(++expIndex),
        report: { summary: `Pass ${expIndex}.`, measurements: {} },
      })),
      imageEdit: vi.fn(async () => { throw new Error('Image service is off.'); }),
      cancel: vi.fn(async () => undefined),
    };
    const gate = vi.fn(async () => ({ pass: false, failures: ['product-drift'], measured: ['de_p95'] }));
    const canvas: GeneralImageCanvasPort = { capture: vi.fn(), publish: vi.fn() };
    const controller = createGeneralImageTaskController(worker, canvas, {
      now: () => 0,
      createTaskId: () => 'repair-deadlines-no-pass',
      deliveryPolicy: { gate },
    });

    await controller.start({
      goal: 'Make the edited photo look realistic.',
      assets: [source],
      binding: { documentId: 'doc-1', revision: 1, generation: 1 },
      sourceKey: null,
      sharePreviews: true,
      maxImageCostMicros: 0,
      maxModelCostMicros: 1_500_000,
    });

    const view = controller.getSnapshot();
    controller.dispose();
    expect(plannerTurn).toBe(4);
    expect(view.phase).toBe('partial');
    expect(view.terminalReason).toBe('stalled-no-progress');
  });

  it('does not reset reviseStall on a regression or a restart from source after a paid image-edit', async () => {
    let planTurn = 0;
    let expIndex = 0;
    const maskBytes = new Uint8Array(W * H * 4);
    for (let y = 4; y < 16; y++) for (let x = 4; x < 16; x++) maskBytes[(y * W + x) * 4 + 3] = 255;
    const mask: GeneralImageAsset = { id: 'mask', name: 'panes', role: 'mask', ...encodeGeneralImagePixels(W, H, maskBytes)! };
    const overlayBytes = sourceBytes.slice();
    for (let y = 6; y < 14; y++) for (let x = 6; x < 14; x++) overlayBytes.set([190, 65, 45, 255], (y * W + x) * 4);
    const overlaySource = { ...source, ...encodeGeneralImagePixels(W, H, overlayBytes)! };
    const maskedPixels = (step: number) => {
      const bytes = overlayBytes.slice();
      // Large pixel shifts on each pass that previously tricked visualImproved into resetting reviseStall.
      const v = Math.max(0, 150 - step * 35);
      for (let y = 6; y < 14; y++) for (let x = 6; x < 14; x++) bytes.set([v, v, v, 255], (y * W + x) * 4);
      return encodeGeneralImagePixels(W, H, bytes)!;
    };
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'replay-revise-stall-no-reset',
        runtime: 'ready' as const,
        provider: 'openai',
        model: 'replay-planner',
        providerReady: true,
        modelRouting: { ...GENERAL_IMAGE_TEST_POLICY, maxRepairCallsPerTask: 10 },
        imageService: { provider: 'gemini', model: 'gemini-nano-banana-2.1', maxCostMicrosPerCall: 1_500_000, executionRevision: 'gemini-image-jpeg-v4' },
        generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true },
        qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, ready: true },
      })),
      propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
        if (request.role === 'planner') {
          planTurn += 1;
          if (planTurn === 1) {
            return generalImageTestTurn(request, {
              kind: 'image-edit',
              sourceAssetId: 'source',
              maskAssetId: 'mask',
              prompt: 'LOCAL EDIT: Clean panel.',
              explanation: 'Initial paid edit.',
              requirementIds: ['req-1'],
            });
          }
          // Subsequent turns restart from source instead of refining REPAIR.
          return generalImageTestTurn(request, {
            kind: 'experiment',
            program: `def edit(images, context):\n    return images  # restart ${planTurn}`,
            explanation: `Restart from source ${planTurn}.`,
            requirementIds: ['req-1'],
          });
        }
        // Critic reports equal or worse findings while pixels shift strongly.
        return generalImageTestTurn(request, reviewProposal(request, {
          summary: 'Panel still defective.',
          issues: ['Defect persists.', 'Added speck on bezel.'],
        }, 'revise', true));
      }),
      experiment: vi.fn(async () => ({
        kind: 'candidate' as const,
        pixels: maskedPixels(++expIndex + 1),
        report: { summary: `Restart pass ${expIndex}.`, measurements: {} },
      })),
      imageEdit: vi.fn(async () => ({
        pixels: maskedPixels(1),
        summary: 'Initial image-edit candidate.',
        measurements: {},
        chargedMicros: 50_000,
        reservedMicros: 1_500_000,
        costStatus: 'actual' as const,
      })),
      cancel: vi.fn(async () => undefined),
    };
    const gate = vi.fn(async (cand: { id: string }) => cand.id === 'candidate-1'
      ? { pass: true, failures: [], measured: ['de_p95'] }
      : { pass: false, failures: ['product-drift'], measured: ['de_p95'] });
    const canvas: GeneralImageCanvasPort = { capture: vi.fn(), publish: vi.fn() };
    const controller = createGeneralImageTaskController(worker, canvas, {
      now: () => 0,
      createTaskId: () => 'revise-stall-no-reset',
      maxAutoImageRepairs: 1,
      maxFruitlessOnDeviceExperiments: null,
      maxStalledReviseRounds: 2,
      deliveryPolicy: { gate },
    });

    await controller.start({
      goal: 'Remove the red promotional text.',
      assets: [overlaySource, mask],
      areaOrigin: 'person',
      binding: { documentId: 'doc-1', revision: 1, generation: 1 },
      sourceKey: null,
      sharePreviews: true,
      maxImageCostMicros: 3_000_000,
      maxModelCostMicros: 1_500_000,
    });

    const view = controller.getSnapshot();
    controller.dispose();
    // Baseline candidate-1 + 2 stalled source-restart regressions -> stop at 3 candidates and deliver candidate-1.
    expect(view.terminalReason).toBe('stalled-no-progress');
    expect(view.candidates).toHaveLength(3);
    expect(view.selectedCandidateId).toBe('candidate-1');
    expect(view.delivery).toMatchObject({ candidateId: 'candidate-1', basis: 'best-effort', gate: { pass: true } });
  });

  it('stops on repeated sandbox refusals of the same kind and delivers the best gate-passing candidate', async () => {
    let plannerTurn = 0;
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'replay-repeated-refusals',
        runtime: 'ready' as const,
        provider: 'openai',
        model: 'replay-planner',
        providerReady: true,
        modelRouting: { ...GENERAL_IMAGE_TEST_POLICY, maxRepairCallsPerTask: 10 },
        imageService: null,
        qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, ready: true },
      })),
      propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
        if (request.role === 'planner') {
          plannerTurn += 1;
          return generalImageTestTurn(request, {
            kind: 'experiment',
            program: `def edit(images, context):\n    return images  # turn ${plannerTurn}`,
            explanation: `Attempt ${plannerTurn}.`,
            requirementIds: ['req-1'],
          });
        }
        return generalImageTestTurn(request, reviewProposal(request, {
          summary: 'Needs minor repair.',
          issues: ['Faint haze remains.'],
        }, 'revise', true));
      }),
      experiment: vi.fn()
        .mockResolvedValueOnce({
          kind: 'candidate' as const,
          pixels: shadowProgressPixels(1),
          report: { summary: 'Initial clean candidate.', measurements: {} },
        })
        .mockResolvedValue({
          kind: 'refused' as const,
          diagnostic: { stage: 'compile' as const, code: 'resource-limit' as const, exceptionClass: null, programLine: null },
        }),
      imageEdit: vi.fn(async () => { throw new Error('Image service is off.'); }),
      cancel: vi.fn(async () => undefined),
    };
    const gate = vi.fn(async () => ({ pass: true, failures: [], measured: ['de_p95'] }));
    const canvas: GeneralImageCanvasPort = { capture: vi.fn(), publish: vi.fn() };
    const controller = createGeneralImageTaskController(worker, canvas, {
      now: () => 0,
      createTaskId: () => 'repeated-sandbox-refusal',
      deliveryPolicy: { gate },
    });

    await controller.start({
      goal: 'Remove the red promotional text.',
      assets: [source],
      binding: { documentId: 'doc-1', revision: 1, generation: 1 },
      sourceKey: null,
      sharePreviews: true,
      maxImageCostMicros: 0,
      maxModelCostMicros: 1_500_000,
    });

    const view = controller.getSnapshot();
    controller.dispose();
    // Turn 1 -> candidate-1 (gate PASS); Turn 2 -> compile:resource-limit (#1); Turn 3 -> compile:resource-limit (#2) -> stop!
    expect(plannerTurn).toBe(3);
    expect(view.phase).toBe('partial');
    expect(view.terminalReason).toBe('stalled-no-progress');
    expect(view.summary).toContain('compile:resource-limit');
    expect(view.selectedCandidateId).toBe('candidate-1');
    expect(view.delivery).toMatchObject({ candidateId: 'candidate-1', basis: 'best-effort', gate: { pass: true } });
  });
});
