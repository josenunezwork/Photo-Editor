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
import * as localUpscale from './localUpscale';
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
        // Request the image model explicitly so turn-1 generative admission stays aligned with local-first defaults.
        prompt: 'Use the image model to make the background neutral gray.', approvedArea: 'engine-finds-it', cropBoxes: [],
        rubric: [{ id: 'neutral', check: 'The background is gray.' }], paidCallCap: 1,
      },
      photoRoot: out, nearMissRoot: null, photoIndex: 0, runKey: 'native-keep', runTag: null,
      outRoot: out, baseWorker, status, deliveryGateReady: false, retireTask,
      budget: new EvalBudgetTracker({ budgetMicros: 500_000 }), dryRun: false, skipJudge: true, judgeProvider: 'agy-cli',
      imageCostMicros: 500_000, taskTimeoutSec: 30, plannerTurnTimeoutSec: null,
      modelServiceTier: null, budgetScope: null,
    });
    expect(receipt).toMatchObject({ settledImageMicros: 32_000, paidImageCalls: 1 });
    expect(receipt.workingHeight).toBeLessThan(height);
    expect(receipt.wholePhotoPauses).toHaveLength(1);
    expect(keep).toHaveBeenCalledTimes(1);
    expect(keep.mock.invocationCallOrder[0]!).toBeLessThan(retireTask.mock.invocationCallOrder[0]!);
    expect(receipt.layerProgramKeep).toBe(expected);
    if (expected === 'published') {
      expect(receipt).toMatchObject({ finalPhase: 'ready', terminalReason: 'accepted' });
      const result = await readImageRgba(join(out, receipt.resultFile!));
      expect([result.width, result.height]).toEqual([width, height]);
      expect(Array.from(result.data.subarray(0, 4))).toEqual([97, 97, 97, 255]);
    } else {
      expect(receipt).toMatchObject({
        finalPhase: 'failed', terminalReason: 'result-not-saved', deliveryBasis: null, resultFile: null,
        selectedCandidateId: expect.any(String),
      });
      expect(receipt.error).toContain('Keep');
      await expect(access(join(out, 'runs/native-keep/result.png'))).rejects.toMatchObject({ code: 'ENOENT' });
    }
  } finally {
    create.mockRestore();
    await rm(out, { recursive: true, force: true });
  }
}, 30_000);

it.each([
  { goal: 'Make it 2400 × 2000 on white.', width: 2400, height: 2000, operation: 'frame', route: 'device-framing', phase: 'ready' },
  { goal: 'Change the background to light gray.', width: 260, height: 180, operation: 'replace-background', route: 'device-background', phase: 'ready' },
  { goal: 'Upscale this photo to 520 × 360 and sharpen it.', width: 520, height: 360, operation: 'upscale', route: undefined, phase: 'partial' },
] as const)('saves the checked native $operation while the engine is $phase', async ({ goal, width, height, operation, route, phase }) => {
  const out = await mkdtemp(join(tmpdir(), 'engine-eval-local-keep-'));
  const sourceWidth = 260, sourceHeight = 180;
  const data = new Uint8Array(sourceWidth * sourceHeight * 4);
  for (let y = 0; y < sourceHeight; y++) {
    for (let x = 0; x < sourceWidth; x++) {
      const subject = x >= 50 && x < 125 && y >= 30 && y < 150;
      data.set(subject ? [40, 65, 110, 255] : [240, 240, 240, 255], (y * sourceWidth + x) * 4);
    }
  }
  const upscale = vi.spyOn(localUpscale, 'upscaleGeneralImageForEval').mockImplementation(async (_source, target) => {
    const doubled = new Uint8Array(target.width * target.height * 4);
    for (let y = 0; y < target.height; y++) {
      for (let x = 0; x < target.width; x++) {
        const index = (Math.floor(y / 2) * sourceWidth + Math.floor(x / 2)) * 4;
        doubled.set(data.subarray(index, index + 4), (y * target.width + x) * 4);
      }
    }
    return encodeGeneralImagePixels(target.width, target.height, doubled)!;
  });
  try {
    await writePngRgba(join(out, 'source.png'), { width: sourceWidth, height: sourceHeight, data });
    const status = { ...candidateFixtureStatus, imageService: null };
    const baseWorker: GeneralImageWorkerPort = {
      async status() { return status; },
      propose: vi.fn(), experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(),
    };
    const receipt = await runSingleTask({
      task: {
        id: 'local-keep', status: 'frontier', category: operation === 'upscale' ? 'upscale'
          : operation === 'frame' ? 'framing' : 'background',
        photoPaths: ['source.png'], prompt: goal, approvedArea: 'engine-finds-it', cropBoxes: [],
        rubric: [{ id: 'edit', check: goal }], paidCallCap: 1,
      },
      photoRoot: out, nearMissRoot: null, photoIndex: 0, runKey: 'local-keep', runTag: null,
      outRoot: out, baseWorker, status, deliveryGateReady: false,
      budget: new EvalBudgetTracker({ budgetMicros: 0 }), dryRun: false, skipJudge: true, judgeProvider: 'agy-cli',
      imageCostMicros: 500_000, taskTimeoutSec: 30, plannerTurnTimeoutSec: null,
      modelServiceTier: null, budgetScope: null,
    });
    expect(receipt).toMatchObject({
      finalPhase: phase, layerProgramKeep: 'published', selectedCandidateId: expect.any(String),
      operationRoute: { route: 'device', operations: [operation] }, modelCalls: 0, paidImageCalls: 0,
      resultWidth: width, resultHeight: height,
    });
    const selected = receipt.candidates.find(candidate => candidate.id === receipt.selectedCandidateId)!;
    expect(selected.measuredRoute).toBe(route);
    const result = await readImageRgba(join(out, receipt.resultFile!));
    expect([result.width, result.height]).toEqual([width, height]);
    if (operation === 'frame') expect(selected.width).toBeLessThan(width);
    if (operation === 'replace-background') {
      const productPixelIndex = (90 * width + 90) * 4;
      expect(result.data.subarray(productPixelIndex, productPixelIndex + 4))
        .toEqual(data.subarray(productPixelIndex, productPixelIndex + 4));
      expect(result.data[0]).not.toBe(data[0]);
    }
    expect(baseWorker.propose).not.toHaveBeenCalled();
    expect(baseWorker.imageEdit).not.toHaveBeenCalled();
  } finally {
    upscale.mockRestore();
    await rm(out, { recursive: true, force: true });
  }
}, 30_000);
