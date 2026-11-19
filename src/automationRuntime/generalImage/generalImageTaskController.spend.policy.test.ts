import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GeneralImageImageServiceError } from '@/lib/automation/generalImage/errors';
import { generalImageStopSettlementCopy } from '@/lib/automation/generalImage/imageSpend';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageAsset,
  type GeneralImageCanvasPort,
  type GeneralImageModelRequest,
  type GeneralImagePace,
  type GeneralImageServiceResult,
  type GeneralImageWorkerPort,
} from '@/lib/automation/generalImage/types';
import { createGeneralImageTaskController } from './generalImageTaskController';

const sourcePixels = encodeGeneralImagePixels(4, 2, new Uint8Array(4 * 2 * 4).fill(120))!;
const sourceAsset: GeneralImageAsset = { id: 'source', name: 'lockers.webp', role: 'source', ...sourcePixels };
const maskBytes = new Uint8Array(4 * 2 * 4);
for (let i = 0; i < 4; i += 1) maskBytes.set([255, 255, 255, 255], i * 4);
const personMask: GeneralImageAsset = { id: 'mask', name: 'Marked area', role: 'mask', ...encodeGeneralImagePixels(4, 2, maskBytes)! };

const geminiService = {
  provider: 'gemini',
  model: 'gemini-nano-banana-2.1',
  maxCostMicrosPerCall: 1_500_000,
  executionRevision: 'gemini-image-jpeg-v4',
} as const;

function editedPixels(delta: number) {
  const bytes = new Uint8Array(decodeGeneralImagePixels(sourceAsset)!);
  for (let i = 0; i < 4; i += 1) bytes[i * 4] = Math.min(255, bytes[i * 4]! + delta);
  return encodeGeneralImagePixels(4, 2, bytes)!;
}

function makeTaskFixture(options: Readonly<{
  criticVerdict: 'accept' | 'revise' | 'reject' | 'uncertain';
  pace?: GeneralImagePace;
  twoRequirements?: boolean;
  stopSettlementTimeoutMs?: number;
}>) {
  let editIndex = 0;
  let plannerStep = 0;
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => ({
      version: GENERAL_IMAGE_PROTOCOL,
      workerId: 'worker-spend',
      runtime: 'ready' as const,
      provider: 'openai',
      model: 'planner',
      providerReady: true,
      modelRouting: GENERAL_IMAGE_TEST_POLICY,
      imageService: geminiService,
      generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true },
    })),
    propose: vi.fn(async (request: GeneralImageModelRequest) => {
      if (request.role === 'planner') {
        plannerStep += 1;
        if (options.twoRequirements && plannerStep === 1) {
          return generalImageTestTurn(request, { kind: 'plan', requirements: ['Fix locker contents.', 'Refine reflections.'], summary: 'Two requirements.' });
        }
        return generalImageTestTurn(request, {
          kind: 'image-edit',
          sourceAssetId: 'source',
          maskAssetId: 'mask',
          prompt: `Make locker glass contents realistic (attempt ${String(plannerStep)})`,
          explanation: `Paid image edit attempt ${String(plannerStep)}`,
          requirementIds: options.twoRequirements ? ['req-1'] : undefined,
        });
      }
      return generalImageTestTurn(request, {
        kind: 'critique',
        verdict: options.criticVerdict,
        summary: options.criticVerdict === 'accept'
          ? 'Locker contents look real.'
          : 'The white case still looks slightly pasted in; recommend trying again.',
        issues: options.criticVerdict === 'accept' ? [] : ['White case needs deeper shelf shadow.'],
        metRequirementIds: options.criticVerdict === 'accept' ? ['req-1'] : [],
        unmetRequirementIds: options.criticVerdict === 'accept'
          ? (options.twoRequirements ? ['req-2'] : [])
          : request.requirements.map(r => r.id),
      });
    }),
    experiment: vi.fn(),
    imageEdit: vi.fn(async () => {
      editIndex += 1;
      return {
        pixels: editedPixels(20 * editIndex),
        summary: `Gemini draft ${String(editIndex)}`,
        measurements: {},
        chargedMicros: 47_000,
        costStatus: 'actual' as const,
        reservedMicros: 1_500_000,
      };
    }),
    cancel: vi.fn(async () => undefined),
  };
  const canvas: GeneralImageCanvasPort = {
    capture: vi.fn(),
    publish: vi.fn(async () => ({
      status: 'published' as const,
      historyEntryId: 'h-1',
      layerId: 'l-1',
      form: 'overlay' as const,
      binding: { documentId: 'doc-1', revision: 1, generation: 1 },
      sourceKey: 'src-1',
    })),
  };
  let seq = 0;
  const controller = createGeneralImageTaskController(worker, canvas, {
    createTaskId: () => `task-${++seq}`,
    createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
    ...(options.stopSettlementTimeoutMs !== undefined ? { stopSettlementTimeoutMs: options.stopSettlementTimeoutMs } : {}),
  });
  if (options.pace) controller.setPace(options.pace);
  const start = () => controller.start({
    goal: 'Make what you see through the locker glass look real.',
    assets: [sourceAsset, personMask],
    areaEdit: true,
    areaOrigin: 'person',
    binding: { documentId: 'doc-1', revision: 1, generation: 1 },
    sourceKey: 'src-1',
    sharePreviews: true,
    maxImageCostMicros: 10_000_000, // Plenty of budget for 6+ calls if the loop weren't capped!
    maxModelCostMicros: 5_000_000,
  });
  return { controller, worker, canvas, start };
}

describe('one paid draft per Start policy (no automatic paid repair loop)', () => {
  it.each(['accept', 'revise', 'reject', 'uncertain'] as const)(
    'makes at most one paid image call per Start under critic verdict "%s" (even with $10.00 allowance and until-accepted pace)',
    async verdict => {
      const f = makeTaskFixture({ criticVerdict: verdict, pace: 'until-accepted' });
      try {
        await f.start();
        expect(f.worker.imageEdit).toHaveBeenCalledTimes(1);
        const view = f.controller.getSnapshot();
        expect(view.candidates).toHaveLength(1);
        expect(view.selectedCandidateId).toBe('candidate-1');
        expect(view.imageCostMicros).toBe(47_000);
        if (verdict === 'accept') {
          expect(view.phase).toBe('ready');
          expect(view.candidates[0]?.review).toBe('accepted');
        } else {
          expect(['partial', 'ready']).toContain(view.phase);
          expect(view.candidates[0]?.reviewSummary).toContain('recommend trying again');
          expect(view.candidates[0]?.review).toBe(verdict === 'revise' ? 'revise' : verdict === 'reject' ? 'rejected' : 'unreviewed');
        }
      } finally {
        f.controller.dispose();
      }
    },
  );

  it('prevents until-complete from automatically making a second paid call even when requirements remain open', async () => {
    const f = makeTaskFixture({ criticVerdict: 'accept', pace: 'until-complete', twoRequirements: true });
    try {
      await f.start();
      expect(f.worker.imageEdit).toHaveBeenCalledTimes(1);
      expect(f.controller.getSnapshot().phase).toBe('ready');
    } finally {
      f.controller.dispose();
    }
  });

  it('never automatically retries a second paid image call after a dispatched paid call fails', async () => {
    const f = makeTaskFixture({ criticVerdict: 'accept', pace: 'until-accepted' });
    vi.mocked(f.worker.imageEdit).mockRejectedValue(new Error('provider returned 500 after dispatch'));
    vi.mocked(f.worker.propose).mockImplementation(async (request: GeneralImageModelRequest) => {
      if (request.role === 'planner' && request.imageServicesAllowed) {
        return generalImageTestTurn(request, {
          kind: 'image-edit',
          sourceAssetId: 'source',
          maskAssetId: 'mask',
          prompt: 'Make locker glass contents realistic',
          explanation: 'Attempt paid image edit',
        });
      }
      return generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Stopped after paid failure.', unmet: ['Locker glass'] });
    });
    try {
      await f.start();
      expect(f.worker.imageEdit).toHaveBeenCalledTimes(1);
    } finally {
      f.controller.dispose();
    }
  });

  it('allows unpaid on-device experiments to keep iterating when the critic requests revision', async () => {
    let experimentCount = 0;
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'worker-local',
        runtime: 'ready' as const,
        provider: 'openai',
        model: 'planner',
        providerReady: true,
        modelRouting: GENERAL_IMAGE_TEST_POLICY,
        imageService: null,
      })),
      propose: vi.fn(async request => {
        if (request.role === 'planner') {
          return generalImageTestTurn(request, {
            kind: 'experiment',
            program: `def edit(images, context): return images['source'] # step ${String(experimentCount + 1)}`,
            explanation: `On-device attempt ${String(experimentCount + 1)}`,
          });
        }
        return generalImageTestTurn(request, experimentCount < 2
          ? { kind: 'critique', verdict: 'revise', summary: 'Try a bit stronger.', issues: ['Too subtle'], metRequirementIds: [], unmetRequirementIds: ['req-1'] }
          : { kind: 'critique', verdict: 'accept', summary: 'Looks right.', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: [] });
      }),
      experiment: vi.fn(async () => {
        experimentCount += 1;
        return { kind: 'candidate' as const, pixels: editedPixels(15 * experimentCount), report: { summary: `Local ${String(experimentCount)}`, measurements: {} } };
      }),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };
    const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn() }, {
      createTaskId: () => 'task-local',
      createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
    });
    try {
      await controller.start({
        goal: 'Adjust exposure locally.',
        assets: [sourceAsset, personMask],
        areaEdit: true,
        areaOrigin: 'person',
        binding: { documentId: 'doc-1', revision: 1, generation: 1 },
        sourceKey: 'src-1',
        sharePreviews: true,
        maxImageCostMicros: 0,
        maxModelCostMicros: 5_000_000,
      });
      expect(worker.experiment).toHaveBeenCalledTimes(2);
      expect(controller.getSnapshot().phase).toBe('ready');
    } finally {
      controller.dispose();
    }
  });
});

describe('Stop always settles in-flight paid reservations', () => {
  it('settles reported $0.05 usage late after Stop, discards pixels, and leaves $0 held', async () => {
    const f = makeTaskFixture({ criticVerdict: 'accept', pace: 'until-accepted', stopSettlementTimeoutMs: 5_000 });
    let resolveEdit!: (result: GeneralImageServiceResult) => void;
    let imageSignal!: AbortSignal;
    vi.mocked(f.worker.imageEdit).mockImplementationOnce((_req, signal) => {
      imageSignal = signal;
      return new Promise(resolve => { resolveEdit = resolve; });
    });
    try {
      const pending = f.start();
      await vi.waitFor(() => expect(f.worker.imageEdit).toHaveBeenCalledTimes(1));
      expect(f.controller.getSnapshot().imageHeldMicros).toBe(1_500_000);

      f.controller.stop();
      expect(f.worker.cancel).toHaveBeenCalledWith('task-1');
      // Stop must not abort the settlement channel before the provider's usage arrives.
      expect(imageSignal.aborted).toBe(false);
      expect(f.controller.getSnapshot().phase).toBe('stopped');
      expect(f.controller.getSnapshot().stopSettlement).toEqual({
        status: 'settling',
        heldMicros: 1_500_000,
        timeoutMs: 5_000,
      });

      // Provider finishes in the background and reports $0.05 usage late.
      resolveEdit({
        pixels: editedPixels(30),
        summary: 'Late Gemini draft',
        measurements: {},
        chargedMicros: 50_000,
        costStatus: 'actual',
        reservedMicros: 1_500_000,
      });
      await pending;

      const settled = f.controller.getSnapshot();
      expect(settled.phase).toBe('stopped');
      expect(settled.imageHeldMicros).toBe(0);
      expect(settled.imageCostMicros).toBe(50_000);
      expect(settled.candidates).toEqual([]);
      expect(settled.imageReceipts).toEqual([
        expect.objectContaining({ chargedMicros: 50_000, costStatus: 'actual', reservedMicros: 1_500_000 }),
      ]);
      expect(settled.stopSettlement).toEqual({
        status: 'settled',
        spentMicros: 50_000,
        totalSpentMicros: 50_000,
      });
      expect(generalImageStopSettlementCopy(settled.stopSettlement!)).toBe(
        'Stopped. $0.05 spent on the image that was in progress; nothing else is held.',
      );
      expect(settled.journal.some(entry => entry.summary === 'Stopped. $0.05 spent on the image that was in progress; nothing else is held.')).toBe(true);
    } finally {
      f.controller.dispose();
    }
  });

  it('settles via worker 422 receipt error after Stop and charges held cap when provider reports no usage', async () => {
    const f = makeTaskFixture({ criticVerdict: 'accept', pace: 'until-accepted', stopSettlementTimeoutMs: 5_000 });
    let rejectEdit!: (error: Error) => void;
    vi.mocked(f.worker.imageEdit).mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectEdit = reject; }));
    try {
      const pending = f.start();
      await vi.waitFor(() => expect(f.worker.imageEdit).toHaveBeenCalledTimes(1));

      f.controller.stop();
      rejectEdit(new GeneralImageImageServiceError('unknown', 'sent', undefined, undefined, {
        chargedMicros: 1_500_000,
        costStatus: 'upper-bound',
        reservedMicros: 1_500_000,
      }));
      await pending;

      const settled = f.controller.getSnapshot();
      expect(settled.imageHeldMicros).toBe(0);
      expect(settled.imageCostMicros).toBe(1_500_000);
      expect(settled.stopSettlement).toEqual({
        status: 'settled-cap',
        spentMicros: 1_500_000,
        totalSpentMicros: 1_500_000,
      });
      expect(generalImageStopSettlementCopy(settled.stopSettlement!)).toContain('$1.50 charged');
      expect(generalImageStopSettlementCopy(settled.stopSettlement!)).toContain('did not report usage');
      expect(generalImageStopSettlementCopy(settled.stopSettlement!)).toContain('nothing else is held.');
    } finally {
      f.controller.dispose();
    }
  });

  it('releases the hold after the stated timeout when the stub never returns after Stop and says so', async () => {
    const f = makeTaskFixture({ criticVerdict: 'accept', pace: 'until-accepted', stopSettlementTimeoutMs: 40 });
    let resolveLate!: (result: GeneralImageServiceResult) => void;
    let imageSignal!: AbortSignal;
    vi.mocked(f.worker.imageEdit).mockImplementationOnce((_req, signal) => {
      imageSignal = signal;
      return new Promise(resolve => { resolveLate = resolve; });
    });
    try {
      const pending = f.start();
      await vi.waitFor(() => expect(f.worker.imageEdit).toHaveBeenCalledTimes(1));

      f.controller.stop();
      expect(f.controller.getSnapshot().imageHeldMicros).toBe(1_500_000);

      await vi.waitFor(() => {
        expect(f.controller.getSnapshot().stopSettlement?.status).toBe('released-timeout');
      }, { timeout: 1_000 });

      expect(imageSignal.aborted).toBe(true);
      const released = f.controller.getSnapshot();
      expect(released.imageHeldMicros).toBe(0);
      expect(released.imageCostMicros).toBe(0);
      expect(released.stopSettlement).toEqual({
        status: 'released-timeout',
        releasedMicros: 1_500_000,
        timeoutMs: 40,
        totalSpentMicros: 0,
      });
      const line = generalImageStopSettlementCopy(released.stopSettlement!);
      expect(line).toContain('40ms');
      expect(line).toContain('$1.50 hold was released');
      expect(line).toContain('nothing else is held.');
      expect(released.journal.some(entry => entry.summary === line)).toBe(true);

      // A late arrival after timeout is ignored and never resurrects spend or candidates.
      resolveLate({
        pixels: editedPixels(40),
        summary: 'Too late',
        measurements: {},
        chargedMicros: 50_000,
        costStatus: 'actual',
      });
      await pending;
      expect(f.controller.getSnapshot().imageHeldMicros).toBe(0);
      expect(f.controller.getSnapshot().imageCostMicros).toBe(0);
      expect(f.controller.getSnapshot().candidates).toEqual([]);
    } finally {
      f.controller.dispose();
    }
  });

  it('aborts and cancels cleanly when disposed while a paid call is in flight', async () => {
    const f = makeTaskFixture({ criticVerdict: 'accept', pace: 'until-accepted', stopSettlementTimeoutMs: 5_000 });
    let imageSignal!: AbortSignal;
    let rejectEdit!: (error: Error) => void;
    vi.mocked(f.worker.imageEdit).mockImplementationOnce((_req, signal) => {
      imageSignal = signal;
      return new Promise((_resolve, reject) => { rejectEdit = reject; });
    });
    const pending = f.start();
    await vi.waitFor(() => expect(f.worker.imageEdit).toHaveBeenCalledTimes(1));

    f.controller.dispose();
    expect(f.worker.cancel).toHaveBeenCalledWith('task-1');
    expect(imageSignal.aborted).toBe(true);
    rejectEdit(new Error('aborted'));
    await pending;
  });
});
