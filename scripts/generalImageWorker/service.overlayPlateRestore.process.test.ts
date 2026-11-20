import { createServer } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_RESPONSE_DIAGNOSTIC_REVISION as revision } from '@/lib/automation/generalImage/errors';
import { GENERAL_IMAGE_LOCAL_CRITIC_FEATURE as feature } from '@/lib/automation/generalImage/localCriticTypes';
import { createGeneralImagePreview, decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageExperimentRequest, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { createGeneralImageHostQualityReview } from '@/automationRuntime/generalImage/generalImageQualityReview';
import { createGeneralImageWorkerService, type GeneralImageComputeRunner, type GeneralImageWorkerBackend, type GeneralImageWorkerService } from './service';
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

const sourceBytes = makeBytes((x, y) => (x >= 8 && x < 32 && y >= 8 && y < 32 ? [190, 75, 55, 255] : [80, 60, 45, 255]));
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
    const { runner, call } = await startFixture(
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
    // Pixel (0, 0) outside mask remained locked to original source bytes (never [1, 2, 3]).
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
        receipt: { taskId: request.taskId, intentEpoch: request.intentEpoch, policyId: policy.policyId, route: request.routing.route, model: policy[request.routing.route].model, reservedMicros: 10, usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 1 } },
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
});
