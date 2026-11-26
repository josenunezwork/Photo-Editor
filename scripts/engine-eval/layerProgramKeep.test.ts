import { access, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import * as taskController from '@/automationRuntime/generalImage/generalImageTaskController';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageTaskController, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { EvalBudgetTracker } from './budget';
import { readImageRgba, writePngRgba } from './imageIo';
import { runSingleTask } from './run';

it.each(['published', 'invalid'] as const)('requires the native Keep outcome before exporting a patch-only generative draft (%s)', async expected => {
  const out = await mkdtemp(join(tmpdir(), 'engine-eval-layer-keep-'));
  const createController = taskController.createGeneralImageTaskController;
  const keep = vi.fn<GeneralImageTaskController['keep']>();
  const create = vi.spyOn(taskController, 'createGeneralImageTaskController').mockImplementation((...args) => {
    const controller = createController(...args);
    keep.mockImplementation(expected === 'published' ? controller.keep : async () => ({ status: 'invalid' }));
    return { ...controller, keep };
  });
  try {
    const width = 768, height = 2240;
    const data = new Uint8Array(width * height * 4).fill(255);
    for (let index = 0; index < data.length; index += 4) data[index] = 36;
    await writePngRgba(join(out, 'source.png'), { width, height, data });
    const status = { ...candidateFixtureStatus, imageService: {
      provider: 'openai', model: 'gpt-image-2.6-sunburst', maxCostMicrosPerCall: 500_000, executionRevision: 'fixture-v1',
    } };
    const baseWorker: GeneralImageWorkerPort = {
      async status() { return status; },
      async propose(request) {
        if (request.layerProgram?.mode === 'review') {
          return generalImageTestTurn(request, { kind: 'layer-program-review', findings: [], summary: 'Color checked.' });
        }
        return generalImageTestTurn(request, {
          kind: 'layer-program-plan',
          intent: [{ id: 'intent', say: 'Make the background neutral gray.', layerId: 'gray' }],
          queries: [],
          pre: [{ id: 'gray', kind: 'patch', where: { part: 'whole-photo' },
            source: { generative: { prompt: 'Make the background neutral gray.', refs: [] } }, detail: 'none' }],
          reframe: null, post: [], summary: 'Make the background neutral gray.',
        });
      },
      experiment: vi.fn(),
      async imageEdit(request) {
        const data = decodeGeneralImagePixels(request.source)!;
        for (let index = 0; index < data.length; index += 4) {
          data[index] = 97; data[index + 1] = 97; data[index + 2] = 97;
        }
        return {
          pixels: encodeGeneralImagePixels(request.source.width, request.source.height, data)!,
          summary: 'Generated neutral gray.', measurements: {}, chargedMicros: 32_000, costStatus: 'actual',
        };
      },
      cancel: vi.fn(),
    };
    const retireTask = vi.fn(async () => {});
    const receipt = await runSingleTask({
      task: {
        id: 'native-keep', status: 'frontier', category: 'background', photoPaths: ['source.png'],
        prompt: 'Make the background neutral gray.', approvedArea: 'engine-finds-it', cropBoxes: [],
        rubric: [{ id: 'neutral', check: 'The background is gray.' }], paidCallCap: 1,
      },
      photoRoot: out, nearMissRoot: null, photoIndex: 0, runKey: 'native-keep', runTag: null,
      outRoot: out, baseWorker, status, deliveryGateReady: false, retireTask,
      budget: new EvalBudgetTracker({ budgetMicros: 500_000 }), dryRun: false, skipJudge: true, judgeProvider: 'agy-cli',
      imageCostMicros: 500_000, taskTimeoutSec: 30, plannerTurnTimeoutSec: null,
      modelServiceTier: null, budgetScope: null,
    });
    expect(receipt).toMatchObject({ finalPhase: 'ready', settledImageMicros: 32_000, paidImageCalls: 1 });
    expect(receipt.workingHeight).toBeLessThan(height);
    expect(receipt.wholePhotoPauses).toHaveLength(1);
    expect(keep).toHaveBeenCalledTimes(1);
    expect(keep.mock.invocationCallOrder[0]!).toBeLessThan(retireTask.mock.invocationCallOrder[0]!);
    expect(receipt.layerProgramKeep).toBe(expected);
    if (expected === 'published') {
      const result = await readImageRgba(join(out, receipt.resultFile!));
      expect([result.width, result.height]).toEqual([width, height]);
      expect(Array.from(result.data.subarray(0, 4))).toEqual([97, 97, 97, 255]);
    } else {
      expect(receipt.resultFile).toBeNull();
      expect(receipt.error).toContain('Keep');
      await expect(access(join(out, 'runs/native-keep/result.png'))).rejects.toMatchObject({ code: 'ENOENT' });
    }
  } finally {
    create.mockRestore();
    await rm(out, { recursive: true, force: true });
  }
}, 30_000);
