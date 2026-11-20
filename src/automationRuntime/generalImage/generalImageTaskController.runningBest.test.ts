import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, type GeneralImageQualityBox, type GeneralImageQualityFinding } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import {
  GENERAL_IMAGE_LIMITS,
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageAsset,
  type GeneralImageCandidate,
  type GeneralImageDeliveryGateResult,
  type GeneralImageModelRequest,
  type GeneralImageProposal,
  type GeneralImageWorkerPort,
} from '@/lib/automation/generalImage/types';
import { withSimulatedWholePhotoClick } from '@/test/generalImageWholePhotoTestHelper';
import { createGeneralImageTaskController as createRawGeneralImageTaskController } from './generalImageTaskController';

const createGeneralImageTaskController: typeof createRawGeneralImageTaskController = (...args) => withSimulatedWholePhotoClick(createRawGeneralImageTaskController(...args));

const source: GeneralImageAsset = {
  id: 'source',
  name: 'mailbox-or-lockers.png',
  role: 'source',
  ...encodeGeneralImagePixels(4, 2, new Uint8Array([
    240, 240, 240, 255, 80, 56, 44, 255, 80, 56, 44, 255, 240, 240, 240, 255,
    240, 240, 240, 255, 80, 56, 44, 255, 80, 56, 44, 255, 240, 240, 240, 255,
  ]))!,
};

const PASS: GeneralImageDeliveryGateResult = { pass: true, failures: [], measured: ['product-hue', 'product-lettering'] };
const PASS_WITH_PEOPLE: GeneralImageDeliveryGateResult = { pass: true, failures: [], measured: ['product-hue', 'product-lettering', 'person-identity'] };
const FAIL_PERSON: GeneralImageDeliveryGateResult = { pass: false, failures: ['person-identity'], measured: ['product-hue', 'product-lettering', 'person-identity'] };

function stepPixels(step: number) {
  const bytes = new Uint8Array(4 * 2 * 4);
  for (let i = 0; i < 8; i += 1) {
    bytes.set([Math.min(255, 60 + step * 11 + i), 56, 44, 255], i * 4);
  }
  return encodeGeneralImagePixels(4, 2, bytes)!;
}

function makeFinding(
  views: readonly string[],
  spec: Readonly<{
    bbox: GeneralImageQualityBox;
    category: GeneralImageQualityFinding['category'];
    severity: GeneralImageQualityFinding['severity'];
    origin?: GeneralImageQualityFinding['origin'];
    intervention?: GeneralImageQualityFinding['suggestedIntervention'];
    observation: string;
  }>,
): GeneralImageQualityFinding {
  return {
    requirementId: 'req-1',
    viewIds: views,
    bbox: spec.bbox,
    category: spec.category,
    sourceObservation: 'Source surface.',
    candidateObservation: spec.observation,
    origin: spec.origin ?? 'introduced',
    disposition: 'defect',
    severity: spec.severity,
    confidence: 'high',
    suggestedIntervention: spec.intervention ?? 'local-compositing',
  };
}

function critiqueProposal(
  request: GeneralImageModelRequest,
  verdict: 'accept' | 'revise',
  summary: string,
  specs: readonly Parameters<typeof makeFinding>[1][],
): GeneralImageProposal {
  const views = request.qualityEvidence!.views.filter(v => v.kind === 'individual-full').map(v => v.viewId).slice(0, 2);
  return {
    kind: 'critique',
    verdict,
    summary,
    issues: verdict === 'accept' ? [] : specs.map(s => s.observation),
    metRequirementIds: verdict === 'accept' ? ['req-1'] : [],
    unmetRequirementIds: verdict === 'accept' ? [] : ['req-1'],
    qualityEvidence: {
      version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA,
      viewSetDigest: request.qualityEvidence!.viewSetDigest,
      findings: specs.map(s => makeFinding(views, s)),
    },
  };
}

const editStep = (step: number): GeneralImageProposal => ({
  kind: 'experiment',
  program: `def edit(images, context):\n    return images  # step ${step}`,
  explanation: `Local step ${step}`,
  requirementIds: ['req-1'],
});

describe('running best across the task (never worse than the best seen)', () => {
  it('T4 trace replay (basis: null): keeps cand-1 (all red removed, local rim smudges) over cand-2 (hardware damage) and cand-3 (red strip left)', async () => {
    let plannerTurn = 0;
    let criticTurn = 0;
    let expIndex = 0;
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 't4-replay',
        runtime: 'ready' as const,
        provider: 'openai',
        model: 'planner',
        providerReady: true,
        modelRouting: { ...GENERAL_IMAGE_TEST_POLICY, maxRepairCallsPerTask: 10 },
        imageService: null,
        qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, ready: true },
      })),
      propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
        if (request.role === 'planner') {
          plannerTurn += 1;
          // EX1 -> cand-1, EX3 -> cand-2, EX4 -> cand-3, then two repair-turn deadlines stop early with basis: null.
          if (plannerTurn <= 3) return generalImageTestTurn(request, editStep(plannerTurn));
          throw new GeneralImageModelTurnError('provider-refused', null, 'agy-cli:process:deadline', 'turn-deadline');
        }
        criticTurn += 1;
        if (criticTurn === 1) {
          // cand-1: unmix_overlay_text — all red removed, localized stroke-rim smudges along mailbox edge.
          return generalImageTestTurn(request, critiqueProposal(
            request,
            'revise',
            'Removed all red CUSTOM text, leaving localized dark rim smudges along mailbox stroke borders.',
            [
              { bbox: { x: 0.35, y: 0.45, width: 0.04, height: 0.27 }, category: 'matte-edge', severity: 'major', observation: 'Curved rim smudges along the left mailbox edge.' },
              { bbox: { x: 0.60, y: 0.30, width: 0.04, height: 0.16 }, category: 'matte-edge', severity: 'minor', observation: 'Faint rim trace along the right mailbox edge.' },
            ],
          ));
        }
        if (criticTurn === 2) {
          // cand-2: speckled outlines + lock hardware discoloration.
          return generalImageTestTurn(request, critiqueProposal(
            request,
            'revise',
            'Left speckled ghost outlines and discolored lock hardware next to the 1P plate.',
            [
              { bbox: { x: 0.35, y: 0.25, width: 0.30, height: 0.50 }, category: 'texture', severity: 'major', intervention: 'bounded-image-repair', observation: 'Speckled blue-and-red ghost outlines remain across the bronze panels.' },
              { bbox: { x: 0.48, y: 0.48, width: 0.10, height: 0.10 }, category: 'geometry', severity: 'major', intervention: 'bounded-image-repair', observation: 'Discoloration and partial erasure damage the lock hardware next to 1P.' },
            ],
          ));
        }
        // cand-3: bright red right-edge strip + ghost letter outlines across cabinet.
        return generalImageTestTurn(request, critiqueProposal(
          request,
          'revise',
          'Left bright red edge strips and ghost letter outlines across the brown mailbox.',
          [
            { bbox: { x: 0.36, y: 0.28, width: 0.28, height: 0.46 }, category: 'other', severity: 'major', intervention: 'bounded-image-repair', observation: 'Ghost outlines and faint reddish-brown traces remain across the mailbox.' },
            { bbox: { x: 0.60, y: 0.28, width: 0.05, height: 0.20 }, category: 'text-logo', severity: 'major', intervention: 'bounded-image-repair', observation: 'Bright red vertical edge remnants of the O letter remain along the right edge.' },
          ],
        ));
      }),
      experiment: vi.fn(async () => ({
        kind: 'candidate' as const,
        pixels: stepPixels(++expIndex),
        report: { summary: `T4 experiment ${expIndex}`, measurements: {} },
      })),
      imageEdit: vi.fn(async () => { throw new Error('Image service off'); }),
      cancel: vi.fn(async () => undefined),
    };

    const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn() }, {
      now: () => 0,
      createTaskId: () => 't4-replay-task',
      deliveryPolicy: { gateVetoesAccept: true, gate: () => PASS },
    });
    await controller.start({
      goal: 'Remove the red promotional text. Keep the mailbox exactly as it is.',
      assets: [source],
      binding: { documentId: 'doc-t4', revision: 1, generation: 1 },
      sourceKey: null,
      sharePreviews: true,
      maxImageCostMicros: 0,
      maxModelCostMicros: 10_000_000,
    });
    const view = controller.getSnapshot();
    controller.dispose();

    expect(view.phase).toBe('partial');
    expect(view.terminalReason).toBe('stalled-no-progress');
    expect(view.delivery).toBeNull();
    expect(view.selectedCandidateId).toBe('candidate-1');
  });

  it('T4 tie case: never replaces an earlier running best with an equal later candidate', async () => {
    let plannerTurn = 0;
    let expIndex = 0;
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 't4-tie',
        runtime: 'ready' as const,
        provider: 'openai',
        model: 'planner',
        providerReady: true,
        modelRouting: { ...GENERAL_IMAGE_TEST_POLICY, maxRepairCallsPerTask: 10 },
        imageService: null,
        qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, ready: true },
      })),
      propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
        if (request.role === 'planner') {
          plannerTurn += 1;
          if (plannerTurn <= 3) return generalImageTestTurn(request, editStep(plannerTurn));
          return generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Done trying.', unmet: [] });
        }
        return generalImageTestTurn(request, critiqueProposal(
          request,
          'revise',
          'Ghosting remains on the mailbox panels.',
          [{ bbox: { x: 0.35, y: 0.30, width: 0.25, height: 0.30 }, category: 'texture', severity: 'major', intervention: 'bounded-image-repair', observation: 'Ghosting remains.' }],
        ));
      }),
      experiment: vi.fn(async () => ({
        kind: 'candidate' as const,
        pixels: stepPixels(++expIndex),
        report: { summary: `T4 tie step ${expIndex}`, measurements: {} },
      })),
      imageEdit: vi.fn(async () => { throw new Error('off'); }),
      cancel: vi.fn(async () => undefined),
    };

    const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn() }, {
      now: () => 0,
      createTaskId: () => 't4-tie-task',
      deliveryPolicy: { gateVetoesAccept: true, gate: () => PASS },
    });
    await controller.start({
      goal: 'Remove the red promotional text.',
      assets: [source],
      binding: { documentId: 'doc-t4-tie', revision: 1, generation: 1 },
      sourceKey: null,
      sharePreviews: true,
      maxImageCostMicros: 0,
      maxModelCostMicros: 10_000_000,
    });
    const view = controller.getSnapshot();
    controller.dispose();

    expect(view.selectedCandidateId).toBe('candidate-1');
  });

  it('T1__r2 trace replay (10 candidates, > maxCandidates): pins running-best cand-1 across evictions and upgrades only when cand-10 is strictly better (accepted)', async () => {
    const runT1r2Replay = async (acceptCand10: boolean) => {
      let plannerTurn = 0;
      let criticTurn = 0;
      let expIndex = 0;
      const worker: GeneralImageWorkerPort = {
        status: vi.fn(async () => ({
          version: GENERAL_IMAGE_PROTOCOL,
          workerId: 't1r2-replay',
          runtime: 'ready' as const,
          provider: 'openai',
          model: 'planner',
          providerReady: true,
          modelRouting: { ...GENERAL_IMAGE_TEST_POLICY, maxRepairCallsPerTask: 20 },
          imageService: null,
          qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, ready: true },
        })),
        propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
          if (request.role === 'planner') {
            plannerTurn += 1;
            const limit = acceptCand10 ? 10 : 9;
            if (plannerTurn <= limit) return generalImageTestTurn(request, editStep(plannerTurn));
            return generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Stopped at turn 9.', unmet: [] });
          }
          criticTurn += 1;
          if (criticTurn === 1) {
            // cand-1: glass_recess v2 — single localized border-rim finding, gate PASS.
            return generalImageTestTurn(request, critiqueProposal(
              request,
              'revise',
              'Darkened locker interiors, leaving localized inner border rims.',
              [{ bbox: { x: 0.05, y: 0.20, width: 0.25, height: 0.30 }, category: 'matte-edge', severity: 'major', observation: 'Bright border rim along inner window edges.' }],
            ));
          }
          if (criticTurn === 10 && acceptCand10) {
            // cand-10: critic accepted (gate PASS, 0 findings) — strictly better on critic/gate terms.
            return generalImageTestTurn(request, critiqueProposal(
              request,
              'accept',
              'Added recessed interior shading and subtle glass reflections across the locker panes.',
              [],
            ));
          }
          // cand-2..9: broader multi-finding defects (including gate-failed cand-4 & cand-7).
          return generalImageTestTurn(request, critiqueProposal(
            request,
            'revise',
            `Attempt ${criticTurn} left frame bleed and flat hazy interiors.`,
            [
              { bbox: { x: 0.0, y: 0.1, width: 0.65, height: 0.8 }, category: 'lighting', severity: 'major', intervention: 'bounded-image-repair', observation: 'Uniform flat grey veil across panes.' },
              { bbox: { x: 0.45, y: 0.2, width: 0.2, height: 0.4 }, category: 'geometry', severity: 'major', intervention: 'bounded-image-repair', observation: 'Dark border bleed onto metal frames.' },
            ],
          ));
        }),
        experiment: vi.fn(async () => ({
          kind: 'candidate' as const,
          pixels: stepPixels(++expIndex),
          report: { summary: `T1__r2 step ${expIndex}`, measurements: {} },
        })),
        imageEdit: vi.fn(async () => { throw new Error('off'); }),
        cancel: vi.fn(async () => undefined),
      };

      const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn() }, {
        now: () => 0,
        createTaskId: () => `t1r2-${acceptCand10 ? 'full' : 'stop9'}`,
        maxModelCalls: 30,
        maxStalledReviseRounds: null,
        maxFruitlessOnDeviceExperiments: null,
        deliveryPolicy: {
          gateVetoesAccept: true,
          gate: (candidate: GeneralImageCandidate) => (candidate.id === 'candidate-4' || candidate.id === 'candidate-7') ? FAIL_PERSON : PASS_WITH_PEOPLE,
        },
      });
      await controller.start({
        goal: 'Make what you see through the locker glass look real. Don\'t change the people or the room.',
        assets: [source],
        binding: { documentId: 'doc-t1r2', revision: 1, generation: 1 },
        sourceKey: null,
        sharePreviews: true,
        maxImageCostMicros: 0,
        maxModelCostMicros: 10_000_000,
      });
      const view = controller.getSnapshot();
      controller.dispose();
      return view;
    };

    // Sub-test A: stopped after cand-9 (exceeding maxCandidates=6). cand-1 MUST survive eviction and be selected!
    const stop9 = await runT1r2Replay(false);
    expect(stop9.candidates).toHaveLength(GENERAL_IMAGE_LIMITS.maxCandidates);
    expect(stop9.candidates.some(c => c.id === 'candidate-1')).toBe(true);
    expect(stop9.selectedCandidateId).toBe('candidate-1');

    // Sub-test B: full T1__r2 trace where critic accepts cand-10 (gate PASS) — strictly better than cand-1 -> delivers cand-10.
    const full = await runT1r2Replay(true);
    expect(full.phase).toBe('ready');
    expect(full.terminalReason).toBe('accepted');
    expect(full.selectedCandidateId).toBe('candidate-10');
    expect(full.delivery).toMatchObject({ candidateId: 'candidate-10', basis: 'accepted', gate: { pass: true } });
  });
});
