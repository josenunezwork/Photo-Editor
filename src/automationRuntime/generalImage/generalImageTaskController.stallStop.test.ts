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
  // Modify only 8 pixels (2.0% of frame) along a thin bottom strip, slightly shifting darkness each round.
  for (let x = 0; x < 8; x++) {
    const p = ((H - 1) * W + x) * 4;
    const v = Math.max(0, 150 - step * 3);
    bytes.set([v, v, v, 255], p);
  }
  return encodeGeneralImagePixels(W, H, bytes)!;
}

function broadCandidatePixels(delta: number) {
  const bytes = new Uint8Array(sourceBytes);
  // Modify 30% of pixels visibly (120 pixels) to represent real multi-element progress.
  for (let i = 0; i < 120; i++) {
    const p = i * 4;
    bytes.set([Math.max(0, 160 - delta), Math.max(0, 165 - delta), Math.min(255, 170 + Math.round(delta / 2)), 255], p);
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

    // Stopped after baseline + 3 stalled revise rounds (4 experiments, 8 model calls — not 17 calls!).
    expect(view.terminalReason).toBe('stalled-no-progress');
    expect(view.phase).toBe('partial');
    expect(view.experiments).toBe(4);
    expect(view.modelCalls).toBe(8);
    expect(view.summary).toContain('no measurable progress');
    expect(view.summary).toContain('locker base');
  });

  it('continues past 4 rounds when candidates make measurable progress and reaches acceptance', async () => {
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
            explanation: `Multi-element harmonization step ${expIndex + 1}.`,
            requirementIds: ['req-1'],
          });
        }
        criticIndex += 1;
        if (criticIndex === 5) {
          return generalImageTestTurn(request, reviewProposal(request, { summary: 'Matched both men and the lockers to the warehouse.', issues: [] }, 'accept', false));
        }
        return generalImageTestTurn(request, reviewProposal(request, { summary: `Progress pass ${criticIndex}.`, issues: ['Shadow still slightly light.'] }, 'revise', criticIndex < 3));
      }),
      experiment: vi.fn(async () => ({
        kind: 'candidate' as const,
        pixels: broadCandidatePixels(++expIndex * 18),
        report: { summary: `Harmonized pass ${expIndex}.`, measurements: {} },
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
});
