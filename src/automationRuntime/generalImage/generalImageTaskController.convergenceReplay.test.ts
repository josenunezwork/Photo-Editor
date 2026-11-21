import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, type GeneralImageQualityFinding } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageAsset,
  type GeneralImageCanvasPort,
  type GeneralImageExperimentRequest,
  type GeneralImageModelRequest,
  type GeneralImageWorkerPort,
} from '@/lib/automation/generalImage/types';
import { createGeneralImageTaskController } from './generalImageTaskController';

const POST_CANDIDATE_TURN_TIMEOUT_MS = 90_000;

const W = 100;
const H = 100;

function makeAsset(id: string, role: 'source' | 'mask', fill: (x: number, y: number) => readonly [number, number, number, number]): GeneralImageAsset {
  const bytes = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      bytes.set(fill(x, y), (y * W + x) * 4);
    }
  }
  return { id, name: id, role, ...encodeGeneralImagePixels(W, H, bytes)! };
}

const mailboxSource = makeAsset('source', 'source', (x, y) => (x >= 20 && x < 80 && y >= 15 && y < 85 ? [190, 60, 50, 255] : [240, 240, 240, 255]));
const mailboxMask = makeAsset('mask', 'mask', (x, y) => (x >= 20 && x < 80 && y >= 15 && y < 85 ? [255, 255, 255, 255] : [0, 0, 0, 0]));
const cleanMailboxCandidate = makeAsset('cand', 'source', (x, y) => (x >= 20 && x < 80 && y >= 15 && y < 85 ? [118, 120, 122, 255] : [240, 240, 240, 255]));

function makeFinding(
  request: GeneralImageModelRequest,
  bbox: { x: number; y: number; width: number; height: number },
  patch: Partial<GeneralImageQualityFinding> = {},
): GeneralImageQualityFinding {
  const views = request.qualityEvidence!.views.filter(v => v.kind === 'individual-full').map(v => v.viewId).slice(0, 2);
  return {
    requirementId: request.requirements[0]!.id,
    viewIds: views,
    bbox,
    category: 'other',
    sourceObservation: 'Clean metal panel under promotional text.',
    candidateObservation: 'Faint seam residue remains inside cited box.',
    origin: 'inherited',
    disposition: 'defect',
    severity: 'major',
    confidence: 'high',
    suggestedIntervention: 'local-compositing',
    ...patch,
  };
}

describe('convergence replays of recorded benchmark loops (T3__r2 and T5)', () => {
  it('replays T3-mailbox-text-02__r2: delivers 4/4 candidate-1 promptly on the first 90s post-candidate repair deadline instead of burning 8+ minutes', async () => {
    let clockMs = 0;
    let firstResultMs: number | null = null;
    let plannerTurn = 0;
    const plannerRequests: GeneralImageModelRequest[] = [];

    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'replay-t3-r2',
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
        imageService: { provider: 'gemini', model: 'gemini-nano-banana-2.1', maxCostMicrosPerCall: 1_500_000, executionRevision: 'gemini-image-jpeg-v4' },
        generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true },
        qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, ready: true },
      })),
      propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
        if (request.role === 'planner') {
          plannerTurn += 1;
          plannerRequests.push(request);
          if (plannerTurn === 1) {
            clockMs += 4_000;
            return generalImageTestTurn(request, {
              kind: 'image-edit',
              sourceAssetId: 'source',
              maskAssetId: 'mask',
              prompt: 'LOCAL EDIT: Remove the red promotional text on the mailbox.',
              explanation: 'Initial image-edit removal.',
              requirementIds: [request.requirements[0]!.id],
            });
          }
          // Post-candidate repair turn hits the 90s post-candidate turn deadline (was 2x 236s in the recorded 578s run).
          expect(request.routing.route).toBe('repair');
          clockMs += POST_CANDIDATE_TURN_TIMEOUT_MS;
          throw new GeneralImageModelTurnError('provider-refused', null, 'agy-cli:process:deadline', 'turn-deadline');
        }
        // Critic review at +25s cites the grey left side panel (x=31..40, y=22..59 on 100x100) plus a mandatory nonissue plate check.
        clockMs += 25_000;
        const findings: GeneralImageQualityFinding[] = [
          makeFinding(request, { x: 0.405, y: 0.215, width: 0.12, height: 0.08 }, { disposition: 'nonissue', severity: 'none', suggestedIntervention: 'none', candidateObservation: 'Upper-left bezel is crisp and clean.' }),
          makeFinding(request, { x: 0.312, y: 0.224, width: 0.088, height: 0.369 }, { candidateObservation: 'Slight haze on grey left side panel.' }),
        ];
        return generalImageTestTurn(request, {
          kind: 'critique',
          verdict: 'revise',
          summary: 'Promotional text removed; slight haze on grey left side panel.',
          issues: ['Slight haze on grey left side panel.'],
          metRequirementIds: [],
          unmetRequirementIds: [request.requirements[0]!.id],
          qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: request.qualityEvidence!.viewSetDigest, findings },
        });
      }),
      experiment: vi.fn(async () => { throw new Error('Should not run after immediate deadline stop.'); }),
      imageEdit: vi.fn(async () => {
        clockMs += 18_000; // First result arrives at 22s (matches recorded 22s).
        firstResultMs = clockMs;
        return {
          pixels: { width: W, height: H, rgbaBase64: cleanMailboxCandidate.rgbaBase64 },
          summary: 'External image-edit candidate received.',
          measurements: {},
          chargedMicros: 49_000,
          reservedMicros: 1_500_000,
          costStatus: 'actual' as const,
        };
      }),
      cancel: vi.fn(async () => undefined),
    };
    const gate = vi.fn(async () => ({ pass: true, failures: [], measured: ['product-identity', 'lettering-drift'] }));
    const canvas: GeneralImageCanvasPort = { capture: vi.fn(), publish: vi.fn() };
    const controller = createGeneralImageTaskController(worker, canvas, {
      now: () => clockMs,
      createTaskId: () => 't3-r2-replay',
      maxAutoImageRepairs: 1,
      deliveryPolicy: { gate },
    });

    await controller.start({
      goal: 'Remove the red promotional text. Keep the mailbox exactly as it is.',
      assets: [mailboxSource, mailboxMask],
      areaOrigin: 'person',
      binding: { documentId: 'doc-t3', revision: 1, generation: 1 },
      sourceKey: null,
      sharePreviews: true,
      maxImageCostMicros: 3_000_000,
      maxModelCostMicros: 5_000_000,
    });

    const view = controller.getSnapshot();
    controller.dispose();

    // Planner turn 2 saw the open defect box (not displaced by the nonissue check) and the structured ledger.
    expect(plannerTurn).toBe(2);
    expect(plannerRequests[1]!.feedback).toContain('px=[31:40,22:60]');
    expect(plannerRequests[1]!.feedback).toContain('Verified clean — keep untouched');
    expect(plannerRequests[1]!.feedback).toContain('candidate-1 [BEST #1]');
    expect(plannerRequests[1]!.feedback).toContain('gate=PASS');
    expect(plannerRequests[1]!.journal.some(entry => entry.candidateId === 'candidate-1' && entry.summary.includes('candidate-1 [BEST #1]'))).toBe(true);

    // Task delivered 4/4 gate-passing candidate-1 shortly after arrival (137s total, 115s after candidate-1 vs 578s / 556s before).
    expect(firstResultMs).toBe(22_000);
    expect(clockMs).toBe(137_000);
    expect(clockMs - firstResultMs!).toBeLessThan(120_000);
    expect(view.phase).toBe('partial');
    expect(view.terminalReason).toBe('stalled-no-progress');
    expect(view.selectedCandidateId).toBe('candidate-1');
    expect(view.delivery).toMatchObject({ candidateId: 'candidate-1', basis: 'best-effort', gate: { pass: true } });
  });

  it('replays T5-mailbox-text-39: forwards all 3 localized defect boxes to planner & Python, and stops immediately on repeated sandbox refusals delivering candidate-1', async () => {
    let clockMs = 0;
    let firstResultMs: number | null = null;
    let plannerTurn = 0;
    const plannerRequests: GeneralImageModelRequest[] = [];
    const observedExperiments: GeneralImageExperimentRequest[] = [];

    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'replay-t5',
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
        imageService: { provider: 'gemini', model: 'gemini-nano-banana-2.1', maxCostMicrosPerCall: 1_500_000, executionRevision: 'gemini-image-jpeg-v4' },
        generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true },
        qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, ready: true },
      })),
      propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
        if (request.role === 'planner') {
          plannerTurn += 1;
          plannerRequests.push(request);
          if (plannerTurn === 1) {
            clockMs += 4_000;
            return generalImageTestTurn(request, {
              kind: 'image-edit',
              sourceAssetId: 'source',
              maskAssetId: 'mask',
              prompt: 'LOCAL EDIT: Remove the promotional text on the white mailbox.',
              explanation: 'Initial image-edit removal.',
              requirementIds: [request.requirements[0]!.id],
            });
          }
          // Turns 2 and 3 attempt local scripts that both hit compile:resource-limit.
          clockMs += 8_000;
          return generalImageTestTurn(request, {
            kind: 'experiment',
            program: `def edit(images, context):\n    return refine_overlay_residue(images["source"], images["finding_mask"])  # try ${plannerTurn}`,
            explanation: `Localized residue cleanup attempt ${plannerTurn - 1}.`,
            requirementIds: [request.requirements[0]!.id],
          });
        }
        // Critic review at +26s cites all 3 localized seam/residue boxes from T5 (previously truncated at 2!).
        clockMs += 26_000;
        const findings: GeneralImageQualityFinding[] = [
          makeFinding(request, { x: 0.343, y: 0.67, width: 0.014, height: 0.031 }, { severity: 'major', candidateObservation: 'Seam tick at lower-left door.' }),
          makeFinding(request, { x: 0.521, y: 0.364, width: 0.023, height: 0.033 }, { severity: 'major', candidateObservation: 'Residue speck near lock.' }),
          makeFinding(request, { x: 0.264, y: 0.512, width: 0.068, height: 0.274 }, { severity: 'minor', candidateObservation: 'Faint band along left door panel.' }),
        ];
        return generalImageTestTurn(request, {
          kind: 'critique',
          verdict: 'revise',
          summary: 'Text removed cleanly; 3 small seam spots remain.',
          issues: ['Seam tick at lower-left door.', 'Residue speck near lock.', 'Faint band along left door panel.'],
          metRequirementIds: [],
          unmetRequirementIds: [request.requirements[0]!.id],
          qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: request.qualityEvidence!.viewSetDigest, findings },
        });
      }),
      experiment: vi.fn(async (req: GeneralImageExperimentRequest) => {
        observedExperiments.push(req);
        clockMs += 2_000;
        return {
          kind: 'refused' as const,
          diagnostic: { stage: 'compile' as const, code: 'resource-limit' as const, exceptionClass: null, programLine: null },
        };
      }),
      imageEdit: vi.fn(async () => {
        clockMs += 20_000; // First result arrives at 24s (matches recorded 24s).
        firstResultMs = clockMs;
        return {
          pixels: { width: W, height: H, rgbaBase64: cleanMailboxCandidate.rgbaBase64 },
          summary: 'External image-edit candidate received.',
          measurements: {},
          chargedMicros: 49_000,
          reservedMicros: 1_500_000,
          costStatus: 'actual' as const,
        };
      }),
      cancel: vi.fn(async () => undefined),
    };
    const gate = vi.fn(async () => ({ pass: true, failures: [], measured: ['product-identity', 'lettering-drift'] }));
    const canvas: GeneralImageCanvasPort = { capture: vi.fn(), publish: vi.fn() };
    const controller = createGeneralImageTaskController(worker, canvas, {
      now: () => clockMs,
      createTaskId: () => 't5-replay',
      maxAutoImageRepairs: 1,
      deliveryPolicy: { gate },
    });

    await controller.start({
      goal: 'Remove the promotional text. Keep the mailbox exactly as it is.',
      assets: [mailboxSource, mailboxMask],
      areaOrigin: 'person',
      binding: { documentId: 'doc-t5', revision: 1, generation: 1 },
      sourceKey: null,
      sharePreviews: true,
      maxImageCostMicros: 3_000_000,
      maxModelCostMicros: 5_000_000,
    });

    const view = controller.getSnapshot();
    controller.dispose();

    // All 3 open finding boxes reached both the planner (no 2-box cap!) AND Python openFindingBoxes!
    expect(plannerRequests[1]!.feedback).toContain('px=[34:36,67:71]');
    expect(plannerRequests[1]!.feedback).toContain('px=[52:55,36:40]');
    expect(plannerRequests[1]!.feedback).toContain('px=[26:34,51:79]');
    expect(observedExperiments).toHaveLength(2);
    expect(observedExperiments[0]!.openFindingBoxes).toHaveLength(3);
    // Refused compile:resource-limit script did NOT clobber previousProgram.
    expect(plannerRequests[2]!.previousProgram).toBeNull();
    expect(plannerRequests[2]!.feedback).toContain('reason=compile:resource-limit');

    // Stopped immediately on 2nd identical sandbox refusal (70s total, 46s after candidate-1 vs 590s / 566s before!).
    expect(firstResultMs).toBe(24_000);
    expect(clockMs).toBe(70_000);
    expect(clockMs - firstResultMs!).toBeLessThan(60_000);
    expect(view.phase).toBe('partial');
    expect(view.terminalReason).toBe('stalled-no-progress');
    expect(view.selectedCandidateId).toBe('candidate-1');
    expect(view.delivery).toMatchObject({ candidateId: 'candidate-1', basis: 'best-effort', gate: { pass: true } });
  });
});
