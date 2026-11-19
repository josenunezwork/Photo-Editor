import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageAsset,
  type GeneralImageCanvasPort,
  type GeneralImageModelRequest,
  type GeneralImagePace,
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
