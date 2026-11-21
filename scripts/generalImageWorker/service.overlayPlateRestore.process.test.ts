import { createServer } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_RESPONSE_DIAGNOSTIC_REVISION as revision } from '@/lib/automation/generalImage/errors';
import { GENERAL_IMAGE_LOCAL_CRITIC_FEATURE as feature } from '@/lib/automation/generalImage/localCriticTypes';
import { createGeneralImagePreview, decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageExperimentRequest, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, type GeneralImageRepairReviewReceipt } from '@/lib/automation/generalImage/repairInputTypes';
import type { GeneralImageWorkingOutputProof } from '@/lib/automation/generalImage/workingInputTypes';
import { createGeneralImageHostQualityReview } from '@/automationRuntime/generalImage/generalImageQualityReview';
import { createGeneralImageWorkerService, GENERAL_IMAGE_POST_CANDIDATE_TURN_TIMEOUT_MS, type GeneralImageComputeRunner, type GeneralImageWorkerBackend, type GeneralImageWorkerService, type Sam31WorkerRunner } from './service';
import { SAM31_CHECKPOINT_SHA256, SAM31_MODEL_ID, SAM31_VERSION } from '@/lib/segmentation/sam31Protocol';
import { getVerifiedOverlayPlateReview } from './workingInputReview';
import { ImageServiceFailure } from './imageServiceFailure';
import { attachAdapterSettlementEvidence } from './paidImageCall';

const W = 40;
const H = 40;
const origin = 'http://127.0.0.1:38482';
const token = 'b'.repeat(64);
const policy = {
  policyId: 'c'.repeat(64),
  plannerProvider: 'openai' as const,
  plannerAdapterRevision: 'openai-responses-v1' as const,
  routine: { model: 'routine', maxCostMicrosPerCall: 10 },
  repair: { model: 'repair', maxCostMicrosPerCall: 20 },
  critic: { model: 'critic', maxCostMicrosPerCall: 10 },
  'expert-critic': { model: 'expert', maxCostMicrosPerCall: 20 },
  maxRepairCallsPerTask: 8,
  maxConcurrentModelCalls: 4,
  maxInputTokens: 64000,
  maxOutputTokens: 8192,
};
const descriptor = { provider: 'fixture', model: 'fixture', maxCostMicrosPerCall: 100, executionRevision: 'fixture-v1' };

function makeBytes(fill: (x: number, y: number) => readonly [number, number, number, number]): Uint8Array {
  const bytes = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      bytes.set(fill(x, y), (y * W + x) * 4);
    }
  }
  return bytes;
}

const sourceBytes = makeBytes((x, y) => {
  const stroke = x >= 16 && x < 22 && y >= 11 && y < 28;
  return stroke ? [190, 75, 55, 255] : [80, 60, 45, 255];
});
const maskBytes = makeBytes((x, y) => (x >= 8 && x < 32 && y >= 8 && y < 32 ? [255, 255, 255, 255] : [0, 0, 0, 0]));
const editBytes = makeBytes((x, y) => (x >= 8 && x < 32 && y >= 8 && y < 32 ? [120, 118, 116, 255] : [80, 60, 45, 255]));
// Plate restore writes crisp white inside [14..24, 14..24] and also tries to touch outside the mask at (0,0) to test pixel-lock enforcement.
const plateRestoredBytes = makeBytes((x, y) => {
  if (x === 0 && y === 0) return [1, 2, 3, 255];
  if (x >= 14 && x < 24 && y >= 14 && y < 24) return [245, 245, 245, 255];
  return x >= 8 && x < 32 && y >= 8 && y < 32 ? [120, 118, 116, 255] : [80, 60, 45, 255];
});

const source = { id: 'source', name: 'Source', role: 'source' as const, ...encodeGeneralImagePixels(W, H, sourceBytes)! };
const mask = { id: 'mask', name: 'Mask', role: 'mask' as const, ...encodeGeneralImagePixels(W, H, maskBytes)! };
const editPixels = encodeGeneralImagePixels(W, H, editBytes)!;
const plateRestoredPixels = encodeGeneralImagePixels(W, H, plateRestoredBytes)!;

let service: GeneralImageWorkerService | null = null;
afterEach(async () => {
  await service?.close();
  service = null;
});

async function startFixture(goal: string, runnerExperiment: GeneralImageComputeRunner['experiment']) {
  const port = await new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') return reject(new Error('Port unavailable.'));
      server.close(() => resolve(address.port));
    });
  });
  const backend: GeneralImageWorkerBackend = {
    status: async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'routine', providerReady: true, modelRouting: policy, imageService: descriptor }),
    propose: vi.fn<GeneralImageWorkerBackend['propose']>(async request => ({
      proposal: { kind: 'question' as const, question: 'Confirm?', options: [] },
      receipt: { taskId: request.taskId, intentEpoch: request.intentEpoch, policyId: policy.policyId, route: request.routing.route, model: policy[request.routing.route].model, reservedMicros: 10, usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 1 } },
    })),
    imageEdit: vi.fn(async () => ({
      pixels: editPixels,
      summary: 'External image-edit candidate received.',
      measurements: { sourceWidth: W, sourceHeight: H },
      chargedMicros: 100,
      costStatus: 'upper-bound' as const,
    })),
  };
  const runner: GeneralImageComputeRunner = {
    available: async () => true,
    experiment: vi.fn(runnerExperiment),
    cancel: async () => {},
  };
  service = createGeneralImageWorkerService({ backend, runner, origin, token, port });
  await service.listen();
  const call = (path: string, body: unknown = null) => fetch(`http://127.0.0.1:${port}/v1/${path}`, {
    method: body === null ? 'GET' : 'POST',
    headers: { Origin: origin, Authorization: `Bearer ${token}`, ...(body === null ? {} : { 'Content-Type': 'application/json' }) },
    body: body === null ? null : JSON.stringify(body),
  });
  const plannerTurn: GeneralImageModelRequest = {
    version: GENERAL_IMAGE_PROTOCOL,
    taskId: 'overlay-task',
    intentEpoch: 0,
    role: 'planner',
    routingPolicyId: policy.policyId,
    routing: { route: 'routine', reason: 'routine' },
    maxModelCostMicros: 1000,
    planAllowed: true,
    goal,
    assets: [
      { id: source.id, name: source.name, role: source.role, width: W, height: H },
      { id: mask.id, name: mask.name, role: mask.role, width: W, height: H },
    ],
    journal: [],
    previews: [],
    feedback: '',
    previousProgram: null,
    shareEvidence: true,
    remainingExperiments: 8,
    remainingInspections: 4,
    observations: [],
    userDirections: [],
    imageServicesAllowed: true,
    imageService: descriptor,
    maxImageCostMicros: 1000,
    requirements: [{ id: 'req-1', text: goal, status: 'open' }],
    step: 1,
  };
  expect((await call('turn', plannerTurn)).status).toBe(200);
  return { backend, runner, call };
}

describe('worker post-edit deterministic overlay-text plate restoration', () => {
  it('automatically composites unmixed plates after image-edit on shadow-free overlay-text removals, records measurements, and keeps outside-mask pixels locked', async () => {
    const { backend, runner, call } = await startFixture(
      'Remove the red promotional text. Keep the mailbox exactly as it is.',
      async (req: GeneralImageExperimentRequest) => {
        expect(req.program).toContain("unmix_overlay_text(src, mask, mode='plates', base_rgba=base, edit_mask=mask, clean_white_backdrop=True)");
        return {
          kind: 'candidate',
          pixels: plateRestoredPixels,
          report: {
            summary: 'Restored overlay-text plates on device.',
            measurements: {
              overlayPlateRestoreApplied: 1,
              overlayPlateIsTranslucent: 1,
              overlayPlateHasDropShadow: 0,
              overlayPlateCount: 1,
              overlayPlatePixels: 100,
              overlayPlateWhiteCleanedPx: 25,
              overlayPlateChangedPixels: 125,
              overlayPlate1X0: 14,
              overlayPlate1Y0: 14,
              overlayPlate1X1: 24,
              overlayPlate1Y1: 24,
              flatPanelLeveled: 1,
              flatPanelCount: 1,
              flatPanelPixels: 80,
              flatPanelShiftBefore: 3.4,
              flatPanelShiftAfter: 1.1,
              flatPanel1X0: 8,
              flatPanel1Y0: 8,
              flatPanel1X1: 30,
              flatPanel1Y1: 30,
            },
          },
        };
      },
    );

    const response = await call(`image-edit?features=${revision},${feature}`, {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'overlay-task',
      intentEpoch: 0,
      prompt: 'LOCAL EDIT: Erase the red promotional text across the mailbox.',
      source,
      mask,
      maskOrigin: 'person',
      imageService: descriptor,
      maxCostMicros: 100,
    });
    expect(response.status).toBe(200);
    const body = await response.json() as { pixels: { width: number; height: number; rgbaBase64: string }; summary: string; measurements: Record<string, number> };
    expect(runner.experiment).toHaveBeenCalledTimes(1);
    expect(body.measurements).toMatchObject({
      overlayPlateRestoreApplied: 1,
      overlayPlateCount: 1,
      overlayPlatePixels: 100,
      overlayPlateWhiteCleanedPx: 25,
      overlayPlateHasDropShadow: 0,
      overlayPlateChangedPixels: 125,
      flatPanelLeveled: 1,
      flatPanelCount: 1,
      flatPanelPixels: 80,
      flatPanelShiftBefore: 3.4,
      flatPanelShiftAfter: 1.1,
    });
    expect(body.summary).toContain('overlay-plate restore');
    const out = decodeGeneralImagePixels(body.pixels)!;
    // Plate pixel inside [14..24, 14..24] came from plate restore.
    const plateOff = (18 * W + 18) * 4;
    expect([out[plateOff], out[plateOff + 1], out[plateOff + 2]]).toEqual([245, 245, 245]);
    const sent = vi.mocked(backend.imageEdit).mock.calls[0]![0];
    const sentMask = decodeGeneralImagePixels(sent.mask!)!;
    expect(sentMask[plateOff + 3]).toBe(255);
    const protectedInsideApproval = (12 * W + 10) * 4;
    expect(maskBytes[protectedInsideApproval + 3]).toBe(255);
    expect(sentMask[protectedInsideApproval + 3]).toBe(0);
    expect(Array.from(out.subarray(protectedInsideApproval, protectedInsideApproval + 4))).toEqual([80, 60, 45, 255]);
    // The source bytes outside the approved area survive the simulated plate helper's stray write.
    expect([out[0], out[1], out[2], out[3]]).toEqual([80, 60, 45, 255]);
  });

  it('binds recovered plateRects onto the subsequent critic turn so the critic contract sees them', async () => {
    let observedPlates: ReturnType<typeof getVerifiedOverlayPlateReview> = null;
    const { backend, call } = await startFixture(
      'Remove the red promotional text. Keep the mailbox exactly as it is.',
      async () => ({
        kind: 'candidate',
        pixels: plateRestoredPixels,
        report: {
          summary: 'Restored overlay-text plates on device.',
          measurements: {
            overlayPlateRestoreApplied: 1,
            overlayPlateIsTranslucent: 1,
            overlayPlateHasDropShadow: 0,
            overlayPlateCount: 1,
            overlayPlatePixels: 100,
            overlayPlateWhiteCleanedPx: 25,
            overlayPlateChangedPixels: 125,
            overlayPlate1X0: 14,
            overlayPlate1Y0: 14,
            overlayPlate1X1: 24,
            overlayPlate1Y1: 24,
            flatPanelLeveled: 1,
            flatPanelCount: 1,
            flatPanelPixels: 80,
            flatPanelShiftBefore: 3.4,
            flatPanelShiftAfter: 1.1,
            flatPanel1X0: 8,
            flatPanel1Y0: 8,
            flatPanel1X1: 30,
            flatPanel1Y1: 30,
          },
        },
      }),
    );

    const editResp = await call(`image-edit?features=${revision},${feature}`, {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'overlay-task',
      intentEpoch: 0,
      prompt: 'LOCAL EDIT: Erase the red promotional text across the mailbox.',
      source,
      mask,
      maskOrigin: 'person',
      imageService: descriptor,
      maxCostMicros: 100,
    });
    expect(editResp.status).toBe(200);
    const editBody = await editResp.json() as { pixels: { width: number; height: number; rgbaBase64: string } };

    vi.mocked(backend.propose).mockImplementationOnce(async request => {
      observedPlates = getVerifiedOverlayPlateReview(request);
      return {
        proposal: { kind: 'inspect' as const, views: [{ assetId: 'candidate-1', rect: { x: 10, y: 10, width: 20, height: 20 } }] },
        receipt: { taskId: request.taskId, intentEpoch: request.intentEpoch, policyId: policy.policyId, route: request.routing.route, model: policy[request.routing.route].model, reservedMicros: policy[request.routing.route].maxCostMicrosPerCall, usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 1 } },
      };
    });

    const sourcePreview = await createGeneralImagePreview(source, 'source', 'source');
    const candidatePreview = await createGeneralImagePreview(editBody.pixels, 'candidate-1', 'candidate');
    const qualityEvidence = await createGeneralImageHostQualityReview({
      capability: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, ready: true },
      taskId: 'overlay-task',
      intentEpoch: 0,
      reviewUnitId: 'candidate-1',
      source,
      candidate: editBody.pixels,
      previews: [sourcePreview, candidatePreview],
      isCurrent: () => true,
    });
    expect(qualityEvidence).not.toBeNull();
    expect(qualityEvidence!.version).toBe(GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA);

    const criticTurn: GeneralImageModelRequest = {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'overlay-task',
      intentEpoch: 0,
      role: 'critic',
      routingPolicyId: policy.policyId,
      routing: { route: 'critic', reason: 'critic' },
      maxModelCostMicros: 1000,
      planAllowed: false,
      goal: 'Remove the red promotional text. Keep the mailbox exactly as it is.',
      assets: [
        { id: source.id, name: source.name, role: source.role, width: W, height: H },
        { id: mask.id, name: mask.name, role: mask.role, width: W, height: H },
      ],
      journal: [],
      previews: [sourcePreview, candidatePreview],
      feedback: '',
      previousProgram: null,
      shareEvidence: true,
      remainingExperiments: 8,
      remainingInspections: 2,
      observations: [],
      userDirections: [],
      imageServicesAllowed: false,
      imageService: descriptor,
      maxImageCostMicros: 1000,
      requirements: [{ id: 'req-1', text: 'Remove the red promotional text. Keep the mailbox exactly as it is.' }],
      step: 2,
      qualityEvidence: qualityEvidence!,
    };
    const criticResp = await call('turn', criticTurn);
    expect(criticResp.status).toBe(200);
    expect(observedPlates).toMatchObject({
      schema: 'overlay-plate-review-v1',
      platesRecovered: 1,
      restoreApplied: true,
      hasDropShadow: false,
      plateRects: [{ x: 14, y: 14, width: 10, height: 10 }],
      flatPanelRects: [{ x: 8, y: 8, width: 22, height: 22 }],
    });
  });

  it('refuses a broad approval without stroke evidence before calling the image backend', async () => {
    const { call, backend } = await startFixture('Remove the red promotional text.', async () => {
      throw new Error('there is no overlay to restore');
    });
    const response = await call('image-edit', {
      version: GENERAL_IMAGE_PROTOCOL, taskId: 'overlay-task', intentEpoch: 0,
      prompt: 'Remove red promotional text.', source: { ...source, ...editPixels },
      mask, maskOrigin: 'person', imageService: descriptor, maxCostMicros: 100,
    });
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ dispatch: 'notSent', reason: 'overlay-strokes-unavailable' });
    expect(backend.imageEdit).not.toHaveBeenCalled();
  });

  it('skips post-edit plate compositing on non-overlay-text tasks without invoking the runner', async () => {
    const { runner, call } = await startFixture(
      'Make this locker dark blue. Keep everything else the same.',
      async () => {
        throw new Error('runner should not be called for non-overlay-text edits');
      },
    );
    const response = await call(`image-edit?features=${revision},${feature}`, {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'overlay-task',
      intentEpoch: 0,
      prompt: 'TONE EDIT: Recolor the locker dark blue.',
      source,
      mask,
      maskOrigin: 'person',
      imageService: descriptor,
      maxCostMicros: 100,
    });
    expect(response.status).toBe(200);
    expect(runner.experiment).not.toHaveBeenCalled();
    const body = await response.json() as { measurements: Record<string, number> };
    expect(body.measurements).not.toHaveProperty('overlayPlateRestoreApplied');
  });

  it('allows unmix_overlay_text(mode="auto") after two failed not-billed image calls and refuses it with a named reason after one successful image call', async () => {
    const { backend, runner, call } = await startFixture(
      'Remove the red promotional text. Keep the mailbox exactly as it is.',
      async () => ({
        kind: 'candidate',
        pixels: plateRestoredPixels,
        report: { summary: 'Unmixed overlay text on device.', measurements: {} },
      }),
    );

    const notBilledFailure = () => {
      const receipt = {
        chargedMicros: 0,
        costStatus: 'reported' as const,
        reservedMicros: 100,
        usageStatus: 'not-billed-provider-docs' as const,
      };
      return attachAdapterSettlementEvidence(
        new ImageServiceFailure('input', 'sent', 'The image service could not complete the request.', undefined, undefined, receipt),
        { quoteMicros: 100, failedWithoutImage: true, failedNoImageEstimateMicros: 50, notBilledPerProviderDocs: true, invalidUsageFlag: false },
      );
    };

    vi.mocked(backend.imageEdit)
      .mockRejectedValueOnce(notBilledFailure())
      .mockRejectedValueOnce(notBilledFailure());

    const editBody = {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'overlay-task',
      intentEpoch: 0,
      prompt: 'LOCAL EDIT: Erase the red promotional text across the mailbox.',
      source,
      mask,
      maskOrigin: 'person' as const,
      imageService: descriptor,
      maxCostMicros: 100,
    };

    // Two failed not-billed image calls leave successfulImageCalls at 0.
    expect((await call(`image-edit?features=${revision},${feature}`, editBody)).status).toBe(422);
    expect((await call(`image-edit?features=${revision},${feature}`, editBody)).status).toBe(422);

    const autoUnmixProgram = [
      'def edit(images, context):',
      "    r = unmix_overlay_text(images['source'], images['mask'][..., 3] > 0, mode='auto')",
      "    return {'pixels': r['pixels'], 'summary': 'auto unmix', 'measurements': {}}",
    ].join('\n');

    // On-device unmix_overlay_text(mode='auto') is allowed when no image-edit candidate was delivered.
    const allowedResp = await call('experiment', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'overlay-task',
      intentEpoch: 0,
      program: autoUnmixProgram,
      assets: [source, mask],
    });
    expect(allowedResp.status).toBe(200);
    expect(await allowedResp.json()).toMatchObject({ kind: 'candidate' });
    expect(runner.experiment).toHaveBeenCalledTimes(1);

    // One successful delivered image-edit call activates the post-edit unmix guard.
    const okEditResp = await call(`image-edit?features=${revision},${feature}`, editBody);
    expect(okEditResp.status).toBe(200);
    const runnerCallsAfterEdit = vi.mocked(runner.experiment).mock.calls.length;

    // Subsequent unmix_overlay_text(mode='auto') is refused with the plain named code and never ValueError.
    const refusedResp = await call('experiment', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'overlay-task',
      intentEpoch: 0,
      program: autoUnmixProgram,
      assets: [source, mask],
    });
    expect(refusedResp.status).toBe(200);
    expect(await refusedResp.json()).toEqual({
      kind: 'refused',
      diagnostic: {
        stage: 'compile',
        code: 'post-edit-unmix-requires-plates',
        exceptionClass: null,
        programLine: 2,
      },
    });
    expect(vi.mocked(runner.experiment).mock.calls.length).toBe(runnerCallsAfterEdit);
  });

  it('keeps finding-scoped repair-integration locked to finding_mask, forwards openFindingBoxes/finding_mask/verified_clean_mask, and clamps out-of-finding writes bit-exact to REPAIR', async () => {
    // 60x60 frame: wide edit mask [6..54, 6..54], defect only in [10..16, 10..16], verified-clean bezel at [38..52, 38..52].
    const FW = 60, FH = 60;
    const frameBytes = (fill: (x: number, y: number) => readonly [number, number, number, number]) => {
      const buf = new Uint8Array(FW * FH * 4);
      for (let y = 0; y < FH; y += 1) for (let x = 0; x < FW; x += 1) buf.set(fill(x, y), (y * FW + x) * 4);
      return buf;
    };
    const fSourceBytes = frameBytes((x, y) => {
      const stroke = x >= 10 && x < 17 && y >= 9 && y < 22 || x >= 40 && x < 48 && y >= 40 && y < 52;
      return stroke ? [190, 75, 55, 255] : [80, 60, 45, 255];
    });
    const fMaskBytes = frameBytes((x, y) => (x >= 6 && x < 54 && y >= 6 && y < 54 ? [255, 255, 255, 255] : [0, 0, 0, 0]));
    const fEditBytes = frameBytes((x, y) => (x >= 6 && x < 54 && y >= 6 && y < 54 ? [120, 118, 116, 255] : [80, 60, 45, 255]));
    const fSource = { id: 'source', name: 'Source', role: 'source' as const, ...encodeGeneralImagePixels(FW, FH, fSourceBytes)! };
    const fMask = { id: 'mask', name: 'Mask', role: 'mask' as const, ...encodeGeneralImagePixels(FW, FH, fMaskBytes)! };
    const fEditPixels = encodeGeneralImagePixels(FW, FH, fEditBytes)!;
    // The repair script fixes (12, 12) inside finding_mask AND accidentally paints bright white specks at (44, 44) outside finding_mask.
    const buggyRepairBytes = fEditBytes.slice();
    buggyRepairBytes.set([135, 133, 131, 255], (12 * FW + 12) * 4);
    buggyRepairBytes.set([255, 255, 255, 255], (44 * FW + 44) * 4);
    const buggyRepairPixels = encodeGeneralImagePixels(FW, FH, buggyRepairBytes)!;

    const port = await new Promise<number>((resolve, reject) => {
      const server = createServer();
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        const address = server.address();
        if (!address || typeof address === 'string') return reject(new Error('Port unavailable.'));
        server.close(() => resolve(address.port));
      });
    });
    let observedRepairRequest: GeneralImageExperimentRequest | null = null;
    const backend: GeneralImageWorkerBackend = {
      status: async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'routine', providerReady: true, modelRouting: policy, imageService: descriptor }),
      propose: vi.fn<GeneralImageWorkerBackend['propose']>(async request => ({
        proposal: request.role === 'critic'
          ? { kind: 'critique' as const, verdict: 'revise' as const, summary: 'Residual smudge at top-left panel.', issues: ['Smudge at x=10..16, y=10..16'], metRequirementIds: [], unmetRequirementIds: ['req-1'] }
          : { kind: 'question' as const, question: 'Confirm?', options: [] },
        receipt: { taskId: request.taskId, intentEpoch: request.intentEpoch, policyId: policy.policyId, route: request.routing.route, model: policy[request.routing.route].model, reservedMicros: policy[request.routing.route].maxCostMicrosPerCall, usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 1 } },
      })),
      imageEdit: vi.fn(async () => ({
        pixels: fEditPixels,
        summary: 'External image-edit candidate received.',
        measurements: { sourceWidth: FW, sourceHeight: FH },
        chargedMicros: 100,
        costStatus: 'upper-bound' as const,
      })),
    };
    const runner: GeneralImageComputeRunner = {
      available: async () => true,
      experiment: vi.fn<GeneralImageComputeRunner['experiment']>(async req => {
        if (req.assets.some(asset => asset.id === 'REPAIR')) {
          observedRepairRequest = req;
          return { kind: 'candidate' as const, pixels: buggyRepairPixels, report: { summary: 'Attempted local repair.', measurements: {} as Readonly<Record<string, number>> } };
        }
        return { kind: 'candidate' as const, pixels: fEditPixels, report: { summary: 'No plate restore needed.', measurements: { overlayPlateRestoreApplied: 0 } } };
      }),
      cancel: async () => {},
    };
    const samAlpha = new Uint8Array(FW * FH);
    for (let y = 6; y < 54; y += 1) for (let x = 6; x < 54; x += 1) samAlpha[y * FW + x] = 255;
    const sam31: Sam31WorkerRunner = {
      status: vi.fn<Sam31WorkerRunner['status']>(async () => ({
        version: SAM31_VERSION,
        state: 'ready',
        modelId: SAM31_MODEL_ID,
        checkpointSha256: SAM31_CHECKPOINT_SHA256,
        backend: 'mps',
        capabilities: ['interactive', 'text'],
      })),
      segment: vi.fn<Sam31WorkerRunner['segment']>(async req => ({
        version: SAM31_VERSION,
        requestId: req.requestId,
        sourceSha256: req.source.sha256,
        width: FW,
        height: FH,
        modelId: SAM31_MODEL_ID,
        checkpointSha256: SAM31_CHECKPOINT_SHA256,
        backend: 'mps',
        mode: req.mode,
        masks: req.mode === 'text' && req.text === 'person'
          ? []
          : [{ alpha8Base64: Buffer.from(samAlpha).toString('base64'), score: 0.95, scoreKind: 'predicted-iou' }],
        detectedCount: req.mode === 'text' && req.text === 'person' ? 0 : 1,
        hasMore: false,
        elapsedMs: { encode: 1, decode: 1 },
      })),
      close: vi.fn(async () => {}),
    };
    service = createGeneralImageWorkerService({ backend, runner, sam31, origin, token, port });
    await service.listen();
    const call = (path: string, body: unknown = null) => fetch(`http://127.0.0.1:${port}/v1/${path}`, {
      method: body === null ? 'GET' : 'POST',
      headers: { Origin: origin, Authorization: `Bearer ${token}`, ...(body === null ? {} : { 'Content-Type': 'application/json' }) },
      body: body === null ? null : JSON.stringify(body),
    });

    const goal = 'Remove the red promotional text. Keep the mailbox exactly as it is.';
    const plannerTurn: GeneralImageModelRequest = {
      version: GENERAL_IMAGE_PROTOCOL, taskId: 'scoped-local-task', intentEpoch: 0, role: 'planner',
      routingPolicyId: policy.policyId, routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 1000,
      planAllowed: true, goal, assets: [{ id: fSource.id, name: fSource.name, role: fSource.role, width: FW, height: FH }, { id: fMask.id, name: fMask.name, role: fMask.role, width: FW, height: FH }],
      journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: true, remainingExperiments: 8, remainingInspections: 4,
      observations: [], userDirections: [], imageServicesAllowed: true, imageService: descriptor, maxImageCostMicros: 1000,
      requirements: [{ id: 'req-1', text: goal, status: 'open' }], step: 1,
    };
    expect((await call('turn', plannerTurn)).status).toBe(200);
    const editResp = await call(`image-edit?features=${revision},${feature}`, {
      version: GENERAL_IMAGE_PROTOCOL, taskId: 'scoped-local-task', intentEpoch: 0,
      prompt: 'LOCAL EDIT: Remove red text.', source: fSource, mask: fMask, maskOrigin: 'person', imageService: descriptor, maxCostMicros: 100,
    });
    expect(editResp.status).toBe(200);
    const editResult = await editResp.json() as { pixels: { width: number; height: number; rgbaBase64: string }; workingOutput: GeneralImageWorkingOutputProof };
    expect(editResult.workingOutput).toBeTruthy();

    const criticResp = await call('turn', {
      ...plannerTurn, role: 'critic', planAllowed: false,
      routing: { route: 'expert-critic', reason: 'generative-review' }, step: 2,
      previews: [await createGeneralImagePreview(fSource, 'source', 'source'), await createGeneralImagePreview(editResult.pixels, 'candidate-1', 'candidate')],
      requirements: [{ id: 'req-1', text: goal }],
      workingReview: { outputId: editResult.workingOutput.outputId, scopeDigest: editResult.workingOutput.scopeDigest, candidate: editResult.pixels },
      repairReviewVersion: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA,
    });
    expect(criticResp.status).toBe(200);
    const criticBody = await criticResp.json() as { workingRepairReview: GeneralImageRepairReviewReceipt };
    expect(criticBody.workingRepairReview).toBeTruthy();

    const activateResp = await call('repair-input/local-activate', {
      version: GENERAL_IMAGE_PROTOCOL, purpose: 'reviewed-local-integration', taskId: 'scoped-local-task', intentEpoch: 0,
      width: FW, height: FH, sourceSha256: editResult.workingOutput.sourceSha256, protectionMaskSha256: editResult.workingOutput.protectionMaskSha256,
      serviceContextDigest: editResult.workingOutput.serviceContextDigest, goal, userDirections: [], requirements: [{ id: 'req-1', text: goal }],
      outputId: criticBody.workingRepairReview.outputId, reviseReviewId: criticBody.workingRepairReview.reviseReviewId,
      reviewSequence: criticBody.workingRepairReview.reviewSequence, selectionRevision: 1,
      scopeDigest: criticBody.workingRepairReview.scopeDigest, effectiveMaskSha256: criticBody.workingRepairReview.effectiveMaskSha256,
    });
    expect(activateResp.status).toBe(200);
    const activation = await activateResp.json() as { activationId: string; selectionRevision: number; scopeDigest: string };

    const regionResp = await call('region', {
      version: GENERAL_IMAGE_PROTOCOL, taskId: 'scoped-local-task', intentEpoch: 0,
      assets: [fSource, fMask],
      operation: { kind: 'segment', sourceAssetId: 'source', modelId: SAM31_MODEL_ID, prompt: { kind: 'geometric', foreground: [[0.5, 0.5]], background: [], box: null } },
    });
    expect(regionResp.status).toBe(200);
    const samRegionId = ((await regionResp.json()) as { regions: Array<{ id: string }> }).regions[0]!.id;

    const defectBox = { x: 10, y: 10, width: 6, height: 6 };
    const cleanBox = { x: 38, y: 38, width: 14, height: 14 };
    const expResp = await call('experiment', {
      version: GENERAL_IMAGE_PROTOCOL, taskId: 'scoped-local-task', intentEpoch: 0,
      program: 'def edit(images, context): return images["REPAIR"].copy()',
      assets: [fSource, fMask],
      maskRegionIds: [samRegionId],
      repairScope: 'finding-boxes',
      openFindingBoxes: [{ ...defectBox, severity: 'major', category: 'other', origin: 'inherited' }],
      verifiedCleanBoxes: [cleanBox],
      localRepairInput: {
        purpose: 'reviewed-local-integration', activationId: activation.activationId,
        selectionRevision: activation.selectionRevision, scopeDigest: activation.scopeDigest,
        pixels: editResult.pixels,
        footprint: { kind: 'finding-scoped', base: { kind: 'task-permission' }, boxes: [defectBox], verifiedCleanBoxes: [cleanBox], outwardPx: 6 },
        parent: { kind: 'original' },
      },
    });
    expect(expResp.status).toBe(200);
    const expBody = await expResp.json() as { kind: string; pixels: { width: number; height: number; rgbaBase64: string }; workingOutput?: GeneralImageWorkingOutputProof };
    expect(expBody.kind).toBe('candidate');
    expect(expBody.workingOutput).toBeTruthy();

    // Runner received the read-only SAM region mask alongside finding_mask, verified_clean_mask, and openFindingBoxes.
    expect(observedRepairRequest).not.toBeNull();
    expect(observedRepairRequest!.assets.map(asset => asset.id)).toEqual(expect.arrayContaining(['source', 'mask', 'REPAIR', samRegionId, 'finding_mask', 'verified_clean_mask']));
    expect(observedRepairRequest!.assets.find(asset => asset.id === samRegionId)?.role).toBe('reference');
    expect(observedRepairRequest!.openFindingBoxes).toHaveLength(1);

    const out = decodeGeneralImagePixels(expBody.pixels)!;
    // Pixel (12, 12) inside finding_mask keeps the repair script's edit.
    expect(Array.from(out.subarray((12 * FW + 12) * 4, (12 * FW + 12) * 4 + 4))).toEqual([135, 133, 131, 255]);
    // Pixel (44, 44) outside finding_mask (inside the wider edit mask) was clamped bit-exact to REPAIR ([120,118,116,255]), not [255,255,255,255].
    expect(Array.from(out.subarray((44 * FW + 44) * 4, (44 * FW + 44) * 4 + 4))).toEqual([120, 118, 116, 255]);

    // A subsequent post-candidate planner repair turn is capped at GENERAL_IMAGE_POST_CANDIDATE_TURN_TIMEOUT_MS (150 s).
    expect(GENERAL_IMAGE_POST_CANDIDATE_TURN_TIMEOUT_MS).toBe(150_000);
    let observedDeadlineAt: number | undefined;
    const beforeCall = Date.now();
    vi.mocked(backend.propose).mockImplementationOnce(async (request, _signal, deadlineAt) => {
      observedDeadlineAt = deadlineAt;
      return {
        proposal: { kind: 'finish' as const, outcome: 'partial' as const, summary: 'Done.', unmet: [] },
        receipt: { taskId: request.taskId, intentEpoch: request.intentEpoch, policyId: policy.policyId, route: request.routing.route, model: policy[request.routing.route].model, reservedMicros: policy[request.routing.route].maxCostMicrosPerCall, usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 1 } },
      };
    });
    const repairTurnResp = await call('turn', {
      ...plannerTurn,
      routing: { route: 'repair', reason: 'candidate-revision' },
      step: 3,
    });
    expect(repairTurnResp.status).toBe(200);
    expect(observedDeadlineAt).toBeDefined();
    expect(observedDeadlineAt! - beforeCall).toBeLessThanOrEqual(GENERAL_IMAGE_POST_CANDIDATE_TURN_TIMEOUT_MS + 2_000);
  });
});
