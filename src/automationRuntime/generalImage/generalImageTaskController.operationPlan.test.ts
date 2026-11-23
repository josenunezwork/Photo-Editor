import { expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_OPERATION_COPY } from '@/lib/automation/generalImage/operationPlanCopy';
import { operationTestPhoto } from '@/lib/automation/generalImage/operationTestFixtures';
import { encodeGeneralImagePixels, decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_REMOVAL_PROGRAM_ID, generalImageRemovalWindow } from '@/lib/automation/generalImage/operationRemoval';
import { parseGeneralImageModelRequest } from '@/lib/automation/generalImage/protocol';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest, type GeneralImagePixels, type GeneralImageProposal, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestImplementation } from '@/test/generalImageModelFixture';
import { SAM31_CHECKPOINT_SHA256, SAM31_MODEL_ID } from '@/lib/segmentation/sam31Protocol';
import { createGeneralImageFollowupController, generalImageFollowups } from './generalImageFollowupController';
import { createGeneralImageTaskController } from './generalImageTaskController';

const compoundGoal = 'Remove the bottom-right badge and frame the product square.';
const operations = [
  { kind: 'remove-corner-mark', parameters: { corner: 'bottom-right' } },
  { kind: 'frame', parameters: { width: 0, height: 0, square: true, margin: 0.1, marginPixels: 0 } },
] as const;
const compound = { kind: 'operation-plan', operations } as const;
const oldRoute = { kind: 'finish', outcome: 'unsupported', summary: 'Legacy route.', unmet: [] } as const;
const mark = { kind: 'remove-mark', parameters: { left: 3850, top: 3900, right: 4850, bottom: 4900 } } as const;
const markPlan = { kind: 'operation-plan', operations: [mark] } as const;
const markGoal = 'Remove the price sticker on the panel and leave the rest alone.';

function fixture(reply: (request: GeneralImageModelRequest) => GeneralImageProposal | Promise<GeneralImageProposal>, followup = false, removal = false,
  glassPaneCount?: NonNullable<GeneralImageWorkerPort['glassPaneCount']>) {
  const propose = vi.fn(generalImageTestImplementation(async request => request.operationScene ? reply(request) : oldRoute));
  const worker: GeneralImageWorkerPort = {
    status: vi.fn<GeneralImageWorkerPort['status']>(async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', operationPlan: true,
      ...(removal ? { markRemoval: true as const } : {}),
      ...(glassPaneCount ? { regionCapabilities: [{ modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256,
        scoreModes: [{ promptKind: 'text' as const, scoreKind: 'detector-confidence' as const }] }] } : {}),
      provider: 'openai', model: GENERAL_IMAGE_TEST_POLICY.routine.model, providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null })),
    propose, imageEdit: vi.fn(), experiment: vi.fn(), cancel: vi.fn(async () => {}), ...(glassPaneCount ? { glassPaneCount } : {}),
  };
  const publish = vi.fn<import('@/lib/automation/generalImage/types').GeneralImageCanvasPort['publish']>(async () => ({ status: 'cancelled' }));
  const readOperationCrop = vi.fn(async (_binding, crop: { width: number; height: number }) => new Uint8Array(crop.width * crop.height * 4).fill(255));
  const canvas = { capture: vi.fn(), publish, readOperationCrop };
  const onRetainedFrame = vi.fn();
  const upscale = vi.fn(async (source: GeneralImagePixels, target: { width: number; height: number }) => {
    const rgba = decodeGeneralImagePixels(source)!;
    const output = new Uint8Array(target.width * target.height * 4);
    for (let y = 0; y < target.height; y++) for (let x = 0; x < target.width; x++) {
      const i = (Math.floor(y * source.height / target.height) * source.width + Math.floor(x * source.width / target.width)) * 4;
      output.set(rgba.subarray(i, i + 4), (y * target.width + x) * 4);
    }
    return encodeGeneralImagePixels(target.width, target.height, output)!;
  });
  const create = () => createGeneralImageTaskController(worker, canvas, { onRetainedFrame, upscale });
  const controller = followup ? createGeneralImageFollowupController(create, canvas) : create();
  const start = (goal: string, restrictions = {}) => controller.start({ goal, assets: [operationTestPhoto(true)], sourceKey: null,
    binding: { documentId: 'photo', revision: 1, generation: 1 }, sharePreviews: true, maxImageCostMicros: 0,
    maxModelCostMicros: 100_000, ...restrictions });
  return { controller, worker, propose, publish, onRetainedFrame, upscale, start, readOperationCrop };
}

const glassBankGoal = 'Make the objects in all the display case windows look like they are behind real glass.';

it('stops on a measured multi-pane glass request and leaves nothing for Keep to publish', async () => {
  const measure = vi.fn(async () => 8);
  const run = fixture(() => compound, false, false, measure);
  await run.start(glassBankGoal);
  expect(measure).toHaveBeenCalledOnce();
  expect(run.controller.getSnapshot()).toMatchObject({ phase: 'unsupported', modelCalls: 0, candidates: [],
    selectedCandidateId: null, summary: GENERAL_IMAGE_OPERATION_COPY.multipleGlassPanes });
  await run.controller.keep('human');
  expect(run.publish).not.toHaveBeenCalled();
  expect(run.propose).not.toHaveBeenCalled();
  expect(run.worker.experiment).not.toHaveBeenCalled();
  expect(run.worker.imageEdit).not.toHaveBeenCalled();
  expect(run.onRetainedFrame).not.toHaveBeenCalled();
  run.controller.dispose();
});

it.each([
  ['Make the left window look like real glass. Leave the other panes alone.', 8, true, false],
  ['Make only the contents inside the lockers’ upper-left aperture look real behind glass.', 8, true, false],
  [glassBankGoal, 1, true, true],
  [glassBankGoal, null, true, true],
  [glassBankGoal, 8, false, false],
] as const)('keeps the ordinary route for %s with count %s and sharing %s', async (goal, count, sharePreviews, measures) => {
  const measure = vi.fn(async () => count);
  const run = fixture(() => ({ kind: 'operation-cannot' }), false, false, measure);
  await run.start(goal, { sharePreviews });
  expect(measure).toHaveBeenCalledTimes(Number(measures));
  expect(run.propose).toHaveBeenCalled();
  expect(run.controller.getSnapshot().summary).toBe(oldRoute.summary);
  run.controller.dispose();
});

it('discards a pane count that returns after Stop', async () => {
  let finish!: (count: number) => void;
  const measure = vi.fn(() => new Promise<number>(resolve => { finish = resolve; }));
  const run = fixture(() => compound, false, false, measure);
  const started = run.start(glassBankGoal);
  await vi.waitFor(() => expect(measure).toHaveBeenCalledOnce());
  run.controller.stop();
  finish(8);
  await started;
  expect(run.controller.getSnapshot()).toMatchObject({ phase: 'stopped', candidates: [] });
  expect(run.publish).not.toHaveBeenCalled();
  expect(run.propose).not.toHaveBeenCalled();
  run.controller.dispose();
});

it('delivers a compound draft after one planner call without running a critic or publishing', async () => {
  const run = fixture(() => compound);
  await run.start(compoundGoal);
  expect(run.propose).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    operationScene: expect.objectContaining({ corners: ['bottom-right'] }), role: 'planner', shareEvidence: true,
    previews: [expect.objectContaining({ role: 'source' })],
  }), expect.any(AbortSignal));
  const [request] = run.propose.mock.calls[0]!;
  expect(parseGeneralImageModelRequest(JSON.parse(JSON.stringify(request)))?.operationScene).toEqual(request.operationScene);
  expect(run.controller.getSnapshot()).toMatchObject({ modelCalls: 1, phase: 'ready', candidates: [
    { hardChecks: 'passed', review: 'unreviewed', reviewSummary: GENERAL_IMAGE_OPERATION_COPY.removal({ method: 'clean-sample-fill', reason: 'uniform-surround' }),
      pixels: { width: 300, height: 300 } },
  ] });
  expect(run.publish).not.toHaveBeenCalled();
  expect(run.worker.imageEdit).not.toHaveBeenCalled();
  expect(run.worker.experiment).not.toHaveBeenCalled();
  expect(run.onRetainedFrame).toHaveBeenCalledOnce();
  run.controller.dispose();
});

it.each(['valid', 'outside', 'alpha', 'unsupported'] as const)('checks a %s local mark result before retaining a native patch', async variant => {
  const native = { width: 640, height: 600 };
  const window = generalImageRemovalWindow(mark.parameters, native)!;
  const run = fixture(() => markPlan, false, true);
  vi.mocked(run.worker.experiment).mockImplementation(async ({ assets }) => {
    const crop = assets[0]!, after = decodeGeneralImagePixels(crop)!;
    const inside = (window.mask.y * crop.width + window.mask.x) * 4;
    after.fill(200, inside, inside + 3);
    after[inside + 4] = 200;
    after[inside + crop.width * 4] = 200;
    after[inside + (crop.width + 1) * 4] = 200;
    if (variant === 'outside') after[0] = 200;
    if (variant === 'alpha') after[inside + 3] = 200;
    return { kind: 'candidate', pixels: encodeGeneralImagePixels(crop.width, crop.height, after)!,
      report: { summary: 'Removed mark.', measurements: { removalMethod: variant === 'unsupported' ? 0 : 3 } } };
  });
  await run.start(markGoal, { nativeSourceSize: native });
  expect(run.readOperationCrop).toHaveBeenCalledExactlyOnceWith(expect.any(Object), window.crop, expect.any(AbortSignal));
  expect(run.worker.experiment).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    program: GENERAL_IMAGE_REMOVAL_PROGRAM_ID, assets: [expect.objectContaining({
      role: 'source', width: window.crop.width, height: window.crop.height,
    })],
  }), expect.any(AbortSignal));
  expect(run.publish).not.toHaveBeenCalled();
  expect(run.worker.imageEdit).not.toHaveBeenCalled();
  if (variant === 'valid') {
    expect(run.propose).toHaveBeenCalledOnce();
    expect(run.controller.getSnapshot()).toMatchObject({ phase: 'ready', candidates: [{ removal: { method: 'lama', reason: 'occluded-texture' } }] });
    await run.controller.keep('human');
    expect(run.publish).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      frameKeep: expect.objectContaining({ operationRaster: expect.objectContaining({ steps: [expect.objectContaining({ kind: 'mark' })] }) }),
    }));
  } else {
    expect(run.propose.mock.calls.map(([request]) => !!request.operationScene)).toEqual([true, false]);
    expect(run.controller.getSnapshot()).toMatchObject({ phase: 'unsupported', candidates: [] });
    expect(run.onRetainedFrame).not.toHaveBeenCalled();
  }
  run.controller.dispose();
});

it('ignores a late removal result after Stop', async () => {
  const run = fixture(() => markPlan, false, true);
  let finish!: (result: Awaited<ReturnType<GeneralImageWorkerPort['experiment']>>) => void;
  vi.mocked(run.worker.experiment).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const started = run.start(markGoal, { nativeSourceSize: { width: 640, height: 600 } });
  await vi.waitFor(() => expect(run.worker.experiment).toHaveBeenCalled());
  run.controller.stop();
  finish({ kind: 'refused', diagnostic: { stage: 'execute', code: 'deadline', exceptionClass: null, programLine: null } });
  await started;
  expect(run.controller.getSnapshot()).toMatchObject({ phase: 'stopped', candidates: [] });
  expect(run.propose).toHaveBeenCalledOnce();
  expect(run.onRetainedFrame).not.toHaveBeenCalled();
  expect(run.publish).not.toHaveBeenCalled();
  run.controller.dispose();
});

it.each([{ kind: 'operation-cannot' } as const, { kind: 'operation-plan', operations: [operations[1]] } as const])(
  'falls back whole when the plan cannot cover the request or omits a recognized edit', async reply => {
    const run = fixture(() => reply);
    await run.start(compoundGoal);
    expect(run.propose.mock.calls.map(([request]) => [!!request.operationScene, request.goal, request.shareEvidence])).toEqual([
      [true, compoundGoal, true], [false, compoundGoal, true],
    ]);
    expect(run.controller.getSnapshot()).toMatchObject({ phase: 'unsupported', summary: oldRoute.summary });
    expect(run.onRetainedFrame).not.toHaveBeenCalled();
    run.controller.dispose();
  });

it.each([{ sharePreviews: false }, { areaEdit: true }, { maxModelCostMicros: 0 }])(
  'honors the original sharing, area and model allowance limits with %j', async restriction => {
    const run = fixture(() => compound);
    await run.start(compoundGoal, restriction);
    expect(run.propose.mock.calls.every(([request]) => request.operationScene === undefined)).toBe(true);
    expect(run.onRetainedFrame).not.toHaveBeenCalled();
    run.controller.dispose();
  });

it('does not retain a draft if Stop wins a race against the typed planner reply', async () => {
  let complete!: (proposal: GeneralImageProposal) => void;
  const run = fixture(() => new Promise(resolve => { complete = resolve; }));
  const started = run.start(compoundGoal);
  await vi.waitFor(() => expect(run.propose).toHaveBeenCalled());
  run.controller.stop();
  complete(compound);
  await started;
  expect(run.controller.getSnapshot()).toMatchObject({ phase: 'stopped', candidates: [] });
  expect(run.publish).not.toHaveBeenCalled();
  expect(run.onRetainedFrame).not.toHaveBeenCalled();
  run.controller.dispose();
});

it('keeps a different-grid draft through the Ask wrapper and replans a direction against the bound original', async () => {
  const run = fixture(() => compound, true);
  await run.start(compoundGoal);
  const first = run.controller.getSnapshot();
  expect(first.candidates[0]?.measurement.changedPixels).toBeGreaterThan(0);
  expect(first.selectedKeepCheck).toBeUndefined();
  const session = generalImageFollowups(run.controller)!;
  session.strength(0.5);
  expect(session.snapshot().strength).toBe(1);
  await session.send('Use a little more padding.');
  expect(run.propose.mock.calls[1]?.[0]).toMatchObject({
    goal: expect.stringContaining('The input is the original photo.'),
    operationScene: expect.objectContaining({ working: { width: 320, height: 300 } }),
  });
  expect(run.publish).not.toHaveBeenCalled();
  await run.controller.keep('human');
  expect(run.publish).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    frameKeep: expect.objectContaining({ operationRaster: expect.any(Object) }), form: 'replacement',
  }));
  run.controller.dispose();
});

it('uses the existing source-grid fidelity gate for an enlargement returned by the planner', async () => {
  const run = fixture(() => ({ kind: 'operation-plan', operations: [{ kind: 'upscale', parameters: { scale: 2, width: 0, height: 0 } }] }));
  await run.start('Give me twice as many pixels while preserving the aspect ratio.');
  expect(run.propose).toHaveBeenCalledOnce();
  expect(run.upscale).toHaveBeenCalledOnce();
  expect(run.controller.getSnapshot()).toMatchObject({ phase: 'ready', candidates: [{ upscale: true, pixels: { width: 640, height: 600 } }] });
  run.controller.dispose();
});
