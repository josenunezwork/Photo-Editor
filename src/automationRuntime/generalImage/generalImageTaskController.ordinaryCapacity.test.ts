import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageModelRequest, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { withSimulatedWholePhotoClick } from '@/test/generalImageWholePhotoTestHelper';
import { createGeneralImageTaskController as createRawGeneralImageTaskController } from './generalImageTaskController';
const createGeneralImageTaskController: typeof createRawGeneralImageTaskController = (...args) => withSimulatedWholePhotoClick(createRawGeneralImageTaskController(...args));
import { GENERAL_IMAGE_ORDINARY_TASK_INSPECTION_LIMIT } from '@/lib/automation/generalImage/ordinaryTaskPolicy';
import { generalImageCriticInspectionCapacity } from './generalImageCriticEvidence';
const row = (red: number) => encodeGeneralImagePixels(32, 1, Uint8Array.from({ length: 128 }, (_, index) => [red, 20, 30, 255][index % 4]!))!;
const source: GeneralImageAsset = { id: 'source', name: 'Original', role: 'source', ...row(10) };
const inspect = (index: number) => ({ kind: 'inspect' as const, views: [{ assetId: 'source', rect: { x: index * 2 + 1, y: 0, width: 1, height: 1 } }] });
function fixture(options: Readonly<{ observations?: number; globalBoundary?: boolean; finalRevise?: boolean; ninthInspection?: boolean; pauseBetweenCandidates?: boolean; repairOverrun?: boolean; keepPrior?: boolean }>) {
  let observations = 0, images = 0, inspections = 0, malformed = false, paused = false, repairFailed = false;
  const critics: GeneralImageModelRequest[] = [];
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const, provider: 'openai', model: 'planner', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: { provider: 'image', model: 'generation', maxCostMicrosPerCall: 10, executionRevision: 'fixed' }, generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true } })),
    propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
      if (request.role === 'planner') {
        if (options.pauseBetweenCandidates && images === 1 && !paused) { paused = true; return generalImageTestTurn(request, { kind: 'question', question: 'Continue the same task?', options: ['Continue'] }); }
        if (observations++ < (options.observations ?? 0)) return generalImageTestTurn(request, { kind: 'experiment', program: 'def edit(images, context): return {"summary": "Measured"}', explanation: 'Measure source' });
        // Candidate 1 is an unpaid local experiment; candidate 2 uses the turn's single allowed paid image edit.
        if (images === 0) return generalImageTestTurn(request, { kind: 'experiment', program: 'def edit(images, context): return images # 1', explanation: 'One local result' });
        return generalImageTestTurn(request, { kind: 'image-edit', prompt: `Improve appearance ${images + 1}`, sourceAssetId: 'source', maskAssetId: null, explanation: 'One image result' });
      }
      critics.push(request);
      if (options.repairOverrun && images === 2 && inspections === 2) {
        if (!repairFailed) { repairFailed = true; throw new GeneralImageModelTurnError('invalid-json', generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'Checked', issues: [] }).receipt); }
        return generalImageTestTurn(request, inspect(inspections));
      }
      const wanted = 2;
      if (inspections < wanted) { const view = inspect(inspections); inspections += 1; return generalImageTestTurn(request, view); }
      if (options.globalBoundary && images === 2 && !malformed) { malformed = true; throw new GeneralImageModelTurnError('invalid-json', generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'Checked', issues: [] }).receipt); }
      if (options.ninthInspection && images === 2) return generalImageTestTurn(request, inspect(inspections));
      return generalImageTestTurn(request, { kind: 'critique', verdict: images === 1 && !options.keepPrior || options.finalRevise ? 'revise' : 'accept', summary: 'Checked', issues: [], metRequirementIds: images === 2 && !options.finalRevise ? ['req-1'] : [], unmetRequirementIds: images === 1 || options.finalRevise ? ['req-1'] : [] });
    }),
    experiment: vi.fn(async request => {
      if (request.program.includes('"Measured"')) return { kind: 'observation' as const, report: { summary: 'Measured', measurements: {} } };
      images += 1; inspections = 0; return { kind: 'candidate' as const, pixels: row(20 + images), report: { summary: 'Edited', measurements: {} } };
    }),
    imageEdit: vi.fn(async () => { images += 1; inspections = 0; return { pixels: row(20 + images), summary: 'Edited', measurements: {}, chargedMicros: 10, costStatus: 'reported' as const }; }),
    cancel: vi.fn(async () => undefined),
  };
  const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn() }, { createPreview: async (_pixels, assetId, role) => ({ assetId, role, width: 1, height: 1, dataUrl: 'data:image/png;base64,AA==' }) });
  controller.setPace(options.pauseBetweenCandidates ? 'until-accepted' : 'until-complete');
  const start = () => controller.start({ goal: 'Improve appearance', assets: [source], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: 30, maxModelCostMicros: 10_000_000 });
  return { worker, controller, critics, start };
}
describe('ordinary task capacity captured at admission', () => {
  it('retains two usable task inspections for a later candidate after two on the first', async () => {
    const f = fixture({}); await f.start();
    expect(f.controller.getSnapshot()).toMatchObject({ phase: 'ready', inspectionLimit: GENERAL_IMAGE_ORDINARY_TASK_INSPECTION_LIMIT, inspections: 4, modelCalls: 8 });
    expect(f.critics[3]!.remainingInspections).toBe(2);
    expect(f.critics.every(request => request.remainingInspections >= 0 && request.remainingInspections <= 2)).toBe(true);
    expect(f.critics.at(-1)!.previews.filter(preview => preview.crop)).toHaveLength(4);
    f.controller.dispose();
  });
  it('preserves the captured limit and used inspections across an answer in the existing task', async () => {
    const f = fixture({ pauseBetweenCandidates: true }); await f.start();
    const before = f.controller.getSnapshot(); expect(before).toMatchObject({ phase: 'needs-input', inspections: 2, inspectionLimit: GENERAL_IMAGE_ORDINARY_TASK_INSPECTION_LIMIT, modelCalls: 5 });
    await f.controller.answer('Continue');
    expect(f.controller.getSnapshot()).toMatchObject({ taskId: before.taskId, phase: 'ready', inspections: 4, inspectionLimit: GENERAL_IMAGE_ORDINARY_TASK_INSPECTION_LIMIT, modelCalls: 9, intentRevision: 1 });
    expect(f.critics[3]!.remainingInspections).toBe(2); f.controller.dispose();
  });
  it('refuses an inspection after the critic allowance is exhausted without resetting the task', async () => {
    const f = fixture({ ninthInspection: true }); await f.start();
    expect(f.controller.getSnapshot()).toMatchObject({ phase: 'partial', inspectionLimit: GENERAL_IMAGE_ORDINARY_TASK_INSPECTION_LIMIT, inspections: 4, modelCalls: 8 });
    expect(f.critics.at(-1)!.remainingInspections).toBe(0); expect(f.worker.imageEdit).toHaveBeenCalledTimes(1);
    f.controller.dispose();
  });
  it.each([false, true])('allows the final expert as the 24th total call, final revise=%s', async finalRevise => {
    const f = fixture({ globalBoundary: true, observations: 15, finalRevise }); await f.start();
    expect(f.worker.propose).toHaveBeenCalledTimes(24); expect(f.critics).toHaveLength(7);
    expect(f.critics.at(-1)!.routing.route).toBe('expert-critic');
    expect(f.critics.at(-1)!.remainingInspections).toBe(0);
    expect(f.controller.getSnapshot()).toMatchObject({ phase: finalRevise ? 'partial' : 'ready', modelCalls: 24, modelCostMicros: 24_000, inspectionLimit: GENERAL_IMAGE_ORDINARY_TASK_INSPECTION_LIMIT, inspections: 4 });
    expect(f.worker.imageEdit).toHaveBeenCalledTimes(1); expect(f.worker.experiment).toHaveBeenCalledTimes(16);
    f.controller.dispose();
  });
  it('reserves no seventeenth task inspection even when calls and budget remain', () => {
    const available = { modelCalls: 0, ceiling: 1000, correctionAvailable: false, assignmentReserved: 0, assignmentAllowance: 100_000, taskReserved: 0, taskAllowance: 100_000 };
    const current = { ...available, inspectionLimit: GENERAL_IMAGE_ORDINARY_TASK_INSPECTION_LIMIT };
    expect(generalImageCriticInspectionCapacity({ ...current, inspections: GENERAL_IMAGE_ORDINARY_TASK_INSPECTION_LIMIT - 1 })).toBe(1);
    expect(generalImageCriticInspectionCapacity({ ...current, inspections: GENERAL_IMAGE_ORDINARY_TASK_INSPECTION_LIMIT })).toBe(0);
    expect(generalImageCriticInspectionCapacity({ ...available, inspections: 3 })).toBe(1);
    expect(generalImageCriticInspectionCapacity({ ...available, inspections: 4 })).toBe(0);
  });
  it('enforces the actual format-repair request allowance and retains the prior candidate', async () => {
    const f = fixture({ observations: 15, repairOverrun: true, keepPrior: true }); await f.start();
    const [original, repaired] = f.critics.slice(-2);
    expect(original!.remainingInspections).toBe(0);
    expect(repaired!.remainingInspections).toBe(0);
    expect(f.worker.propose).toHaveBeenCalledTimes(24);
    expect(f.controller.getSnapshot()).toMatchObject({ phase: 'partial', terminalReason: 'inspection-limit', inspections: 4, incumbentCandidateId: 'candidate-1', selectedCandidateId: 'candidate-1' });
    expect(f.controller.getSnapshot().candidates[1]).toMatchObject({ id: 'candidate-2', review: 'unreviewed' });
    f.controller.dispose();
  });
});
