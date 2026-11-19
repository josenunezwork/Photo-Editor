import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_LIMITS, GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageModelRequest, type GeneralImageProposal, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, type GeneralImageQualityFinding } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageModelRequest } from '@/lib/automation/generalImage/protocol';
import { createGeneralImageTaskController } from './generalImageTaskController';

/**
 * A per-task model-call cap (controller option maxModelCalls) lets an experiment run more than the product default of
 * GENERAL_IMAGE_LIMITS.maxModelCalls calls; without the option the default cap holds and requests keep their wire shape.
 */

const source: GeneralImageAsset = { id: 'source', name: 'Original', role: 'source', ...encodeGeneralImagePixels(2, 1, new Uint8Array([10, 20, 30, 255, 40, 50, 60, 255]))! };
const experiment = (index: number): GeneralImageProposal => ({ kind: 'experiment', program: `def edit(images, context):\n    return images  # attempt ${index}`, explanation: `Attempt ${index}`, requirementIds: [] });
const views = (request: GeneralImageModelRequest) => request.qualityEvidence!.views.filter(view => view.kind === 'individual-full').map(view => view.viewId).slice(0, 2);
const finding = (request: GeneralImageModelRequest): GeneralImageQualityFinding => ({ requirementId: 'req-1', viewIds: views(request), bbox: { x: 0, y: 0, width: 0.25, height: 1 }, category: 'matte-edge', sourceObservation: 'Clean edge.', candidateObservation: 'Soft edge.', origin: 'introduced', disposition: 'defect', severity: 'major', confidence: 'high', suggestedIntervention: 'local-compositing' });
const revise = (request: GeneralImageModelRequest): GeneralImageProposal => ({ kind: 'critique', verdict: 'revise', summary: 'Edge remains', issues: ['Edge remains'], qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: request.qualityEvidence!.viewSetDigest, findings: [finding(request)] } });

function setup(maxModelCalls?: number) {
  const requests: GeneralImageModelRequest[] = []; let experiments = 0;
  const pixels = (value: number) => encodeGeneralImagePixels(2, 1, new Uint8Array([value % 256, 20, 30, 255, 40, 50, 60, 255]))!;
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const, provider: 'openai', model: 'planner', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null, modelCallCapacity: { version: GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, ready: true }, qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, ready: true } })),
    propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
      requests.push(request);
      return generalImageTestTurn(request, request.role === 'planner' ? experiment(requests.length) : revise(request));
    }),
    experiment: vi.fn(async () => ({ kind: 'candidate' as const, pixels: pixels(100 + ++experiments), report: { summary: 'Local result', measurements: {} } })),
    cancel: vi.fn(async () => undefined),
    imageEdit: vi.fn(async () => { throw new Error('No image service.'); }),
  };
  const canvas = { capture: vi.fn(), publish: vi.fn(async () => ({ status: 'published' as const, historyEntryId: 'history-1', layerId: 'layer-1', form: 'replacement' as const, binding: { documentId: 'doc', revision: 2, generation: 1 }, sourceKey: null })) };
  // Disable stall early-stop here because this test deliberately repeats +1 RGB revise rounds to reach the model-call cap.
  const controller = createGeneralImageTaskController(worker, canvas, { now: () => 0, maxStalledReviseRounds: null, ...(maxModelCalls === undefined ? {} : { maxModelCalls }) });
  controller.setPace('until-complete');
  const start = () => controller.start({ goal: 'Improve appearance', assets: [source], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: 100_000_000 });
  return { controller, requests, start };
}

const firstPlanner = (requests: readonly GeneralImageModelRequest[]) => requests.find(request => request.role === 'planner')!;

describe('the per-task model-call cap', () => {
  it('keeps the product default of 24 calls and the default wire shape without the option', async () => {
    const f = setup(); await f.start();
    expect(GENERAL_IMAGE_LIMITS.maxModelCalls).toBe(24);
    expect(f.controller.getSnapshot()).toMatchObject({ modelCalls: 24, terminalReason: 'model-call-limit' });
    expect(f.requests).toHaveLength(24);
    expect(f.requests.every(request => !Object.hasOwn(request, 'maxModelCalls'))).toBe(true);
    expect(firstPlanner(f.requests)).toMatchObject({ remainingModelCalls: 24, modelCallCapacity: { remainingGlobalCalls: 24 } });
    expect(f.requests.every(request => parseGeneralImageModelRequest(request) !== null)).toBe(true);
    f.controller.dispose();
  });

  it('lets a task capped at 32 make more than 24 model calls, carrying the cap on every request', async () => {
    const f = setup(32); await f.start();
    expect(f.controller.getSnapshot()).toMatchObject({ modelCalls: 32, terminalReason: 'model-call-limit' });
    expect(f.requests).toHaveLength(32);
    expect(f.requests.every(request => request.maxModelCalls === 32)).toBe(true);
    expect(firstPlanner(f.requests)).toMatchObject({ remainingModelCalls: 32, modelCallCapacity: { remainingGlobalCalls: 32 } });
    // The widened wire bounds admit every request the capped task sends, including remaining-call fields above 24.
    expect(f.requests.every(request => parseGeneralImageModelRequest(request) !== null)).toBe(true);
    f.controller.dispose();
  });

  it('enforces a cap below the default', async () => {
    const f = setup(12); await f.start();
    expect(f.controller.getSnapshot()).toMatchObject({ modelCalls: 12, terminalReason: 'model-call-limit' });
    expect(f.requests).toHaveLength(12);
    f.controller.dispose();
  });

  it.each([7, 49, 24.5, Number.NaN])('refuses an out-of-range cap %s at construction', value => {
    expect(() => setup(value)).toThrow(RangeError);
  });
});
