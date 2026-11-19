import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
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

    // Stopped after baseline + 4 genuinely stalled revise rounds (5 experiments, 10 model calls — not 17+ calls).
    expect(view.terminalReason).toBe('stalled-no-progress');
    expect(view.phase).toBe('partial');
    expect(view.experiments).toBe(5);
    expect(view.modelCalls).toBe(10);
    expect(view.summary).toContain('no measurable progress');
    expect(view.summary).toContain('floor contact');
  });

  it('continues past 4 rounds when localized shadow pixels measurably improve each pass (8 px darkened by 18 RGB/pass) even with identical critic finding wording', async () => {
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
});
