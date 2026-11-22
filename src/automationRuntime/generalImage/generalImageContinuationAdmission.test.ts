import { describe, expect, it, vi } from 'vitest';
import { createGeneralImageTaskController } from './generalImageTaskController';
import { GeneralImageContinuationAdmissionLedger } from './generalImageContinuationAdmission';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageModelRequest, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';

const pixels = (red: number, alpha = 255) => encodeGeneralImagePixels(1, 1, Uint8Array.of(red, 50, 50, alpha))!;
const experiment = { kind: 'experiment', program: 'def edit(images, context): return images["source"]', explanation: 'Smooth the seam.' } as const;

describe('named repair admission', () => {
  it('withdraws a refused action on that base and restores it when mask bytes change', () => {
    const ledger = new GeneralImageContinuationAdmissionLedger();
    const permission: GeneralImageAsset = { ...pixels(0), id: 'mask', role: 'mask', name: 'Permission' };
    const scope = { permission, regions: '', bases: { ORIGINAL: 'source' } };
    ledger.refuse(scope, experiment, 'The current permission cannot reach the visible seam.');
    expect(ledger.snapshot({ ...scope, permission: { ...permission } }).refusals).toEqual([
      { base: 'ORIGINAL', action: 'experiment', reason: 'The current permission cannot reach the visible seam.' },
    ]);
    expect(ledger.snapshot({ ...scope, permission: { ...permission, ...pixels(0, 1) } }).refusals).toEqual([]);
  });

  it('refuses an identical repair before execution, withdraws it on the next turn, and delivers when the planner stops', async () => {
    const plannerRequests: GeneralImageModelRequest[] = [];
    const worker: GeneralImageWorkerPort = {
      status: async () => ({
        version: GENERAL_IMAGE_PROTOCOL, workerId: 'test-worker', runtime: 'ready',
        provider: 'openai', model: 'planner', providerReady: true,
        modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null, namedContinuation: true,
      }),
      propose: async request => {
        if (request.role === 'critic') return generalImageTestTurn(request, {
          kind: 'critique', verdict: 'revise', summary: 'The seam remains.', issues: ['The seam remains.'],
          metRequirementIds: [], unmetRequirementIds: ['req-1'],
        });
        plannerRequests.push(request);
        if (plannerRequests.length === 1) return generalImageTestTurn(request, experiment);
        if (plannerRequests.length === 2) return generalImageTestTurn(request, {
          kind: 'round-forecast', decision: 'continue', base: 'ORIGINAL', reason: 'Smooth the remaining seam.',
          findingIds: ['req-1'], additionalRounds: 1, action: { ...experiment, explanation: 'A different label.' },
        });
        return generalImageTestTurn(request, {
          kind: 'round-forecast', decision: 'stop', reason: 'I cannot repair the seam with the available operations.',
        });
      },
      experiment: vi.fn(async () => ({
        kind: 'candidate' as const, pixels: pixels(105), report: { summary: 'Smoothed locally.', measurements: {} },
      })),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };
    const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn() }, {
      now: () => 0,
      createTaskId: () => 'named-repair',
    });
    try {
      await controller.start({
        goal: 'Repair the seam.', sharePreviews: true, sourceKey: null, maxModelCostMicros: 1_000_000, maxImageCostMicros: 0,
        assets: [{ ...pixels(0), role: 'source', id: 'source', name: 'Source' }],
        binding: { documentId: 'doc', revision: 1, generation: 1 },
      });
      expect(plannerRequests).toHaveLength(3);
      expect(plannerRequests[1]!.roundForecast?.admission?.refusals).toEqual([]);
      expect(plannerRequests[2]!.roundForecast?.admission?.refusals).toMatchObject([{ base: 'ORIGINAL', action: 'experiment' }]);
      expect(worker.experiment).toHaveBeenCalledTimes(1);
      expect(controller.getSnapshot()).toMatchObject({ phase: 'partial', terminalReason: 'planner-complete', selectedCandidateId: 'candidate-1' });
    } finally { controller.dispose(); }
  });
});
