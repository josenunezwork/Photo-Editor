import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCanvasPort, type GeneralImageWorkerPort, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { createGeneralImageTaskController } from './generalImageTaskController';
import { createGeneralImageFollowupController, generalImageFollowups } from './generalImageFollowupController';
import { REGIONAL_1K_RESERVATION_MICROS } from './imageRouteAvailability';
import * as flowModule from './layerProgramFlow';
import * as workerSources from './generalImageProgramWorkerSources';

// The paired `npm run engine` image service: Gemini at its $0.50 configured per-call ceiling.
const gemini = { provider: 'gemini', model: 'gemini-nano-banana-2.1', executionRevision: 'gemini-image-jpeg-full-frame-auto-v4', maxCostMicrosPerCall: 500_000 };
const SIZE = 32;

type Dispatch = Parameters<typeof workerSources.createGeneralImageProgramWorkerSources>[1]['dispatchGenerativeSource'];

/** The editor's task shape (GeneralImageTaskHost): the follow-up controller around a task controller with local variants. */
function editorTask(maxImageCostMicros: number) {
  const source: GeneralImageAsset = { id: 'source', name: 'photo', role: 'source', ...encodeGeneralImagePixels(SIZE, SIZE, new Uint8Array(SIZE * SIZE * 4).fill(120))! };
  const status: GeneralImageWorkerStatus = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'engine', runtime: 'ready', provider: 'openai', model: 'fixture',
    providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: gemini, layerProgram: true, layerSources: ['remove-mark', 'donor', 'lama'] };
  const imageEdit = vi.fn<GeneralImageWorkerPort['imageEdit']>(async () => ({
    pixels: encodeGeneralImagePixels(SIZE, SIZE, new Uint8Array(SIZE * SIZE * 4).fill(110))!,
    summary: 'Removed.', measurements: {}, chargedMicros: 45_000, costStatus: 'reported',
  }) as unknown as Awaited<ReturnType<GeneralImageWorkerPort['imageEdit']>>);
  const worker: GeneralImageWorkerPort = {
    status: vi.fn().mockResolvedValue(status),
    propose: vi.fn(async request => request.layerProgram?.mode === 'review'
      ? generalImageTestTurn(request, { kind: 'layer-program-review', findings: [], summary: 'Done.' })
      : request.layerProgram?.mode === 'diff'
        ? generalImageTestTurn(request, { kind: 'layer-program-cannot-meet', layerId: 'l-1', reason: 'No diff.', deliverBestDraft: true, summary: 'No diff.' })
        : generalImageTestTurn(request, { kind: 'layer-program-plan', intent: [{ id: 'int-1', say: 'Brighten.', layerId: 'l-1' }], queries: [],
          pre: [{ id: 'l-1', kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'exposure', params: { exposure: 1 }, opacity: 1 } }],
          reframe: null, post: [], summary: 'Brighten.' })),
    experiment: vi.fn(), imageEdit, cancel: vi.fn().mockResolvedValue(undefined),
  };
  const binding = { documentId: 'doc', revision: 1, generation: 1 };
  const canvas: GeneralImageCanvasPort = { capture: vi.fn(async () => ({ asset: source, binding, sourceKey: 'k' })), publish: vi.fn() };
  let task = 0;
  const controller = createGeneralImageFollowupController(() => createGeneralImageTaskController(worker, canvas, {
    createTaskId: () => `task-${++task}`,
    includeLocalVariants: true,
    allowSharedGroundingQuestion: true,
    createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
  }), canvas, GENERAL_IMAGE_TEST_POLICY.routine.maxCostMicrosPerCall);
  onTestFinished(() => controller.dispose());
  const start = () => controller.start({ goal: 'Remove the white charging cable', assets: [source], binding, sourceKey: 'k',
    candidateCount: 1, sharePreviews: true, maxImageCostMicros, maxModelCostMicros: 1_500_000 });
  return { controller, session: () => generalImageFollowups(controller)!, start, imageEdit };
}

/** One crop-only removal patch over a 6×6 matte, as the regional repair route sends it. */
async function regionalRemoval(dispatch: Dispatch) {
  const side = 6;
  const alpha = new Uint8Array(side * side).fill(255);
  const rgbCrop = { width: side, height: side, data: new Uint8Array(side * side * 4).fill(120), roi: { x: 12, y: 12, width: side, height: side } };
  try {
    await dispatch({ prompt: 'Remove the cable.', refs: [], cropOnly: true, patchKind: 'remove', rgbCrop, alpha, ring: new Uint8Array(side * side) }, null, null);
    return 'sent';
  } catch {
    return 'refused-or-failed';
  }
}

describe('editor removal: the paid regional route after a turn that used its one paid call', () => {
  it('stays offered for the next turn while the finished turn could not make a second call, with caps unchanged', async () => {
    let dispatch: Dispatch | null = null;
    const realSources = workerSources.createGeneralImageProgramWorkerSources;
    const sourcesSpy = vi.spyOn(workerSources, 'createGeneralImageProgramWorkerSources').mockImplementation((worker, ports) => {
      dispatch = ports.dispatchGenerativeSource;
      return realSources(worker, ports);
    });
    const f = editorTask(2_000_000);
    const inTurn: { routeAfterPaidCall?: boolean; secondCall?: string } = {};
    const instructions: (string | null | undefined)[] = [];
    const run = flowModule.runLayerProgramFlow;
    const flowSpy = vi.spyOn(flowModule, 'runLayerProgramFlow').mockImplementation(async input => {
      if (input.steerDirection) instructions.push(input.regionalRepairInstruction);
      else if (dispatch && f.imageEdit.mock.calls.length === 0) {
        await regionalRemoval(dispatch);
        inTurn.routeAfterPaidCall = f.session().snapshot().imageRouteAvailable;
        inTurn.secondCall = await regionalRemoval(dispatch);
      }
      return run(input);
    });
    onTestFinished(() => { sourcesSpy.mockRestore(); flowSpy.mockRestore(); });

    await f.start();
    // Turn 1: exactly one regional call at the regional reservation, and no second call inside the same turn.
    expect(f.imageEdit).toHaveBeenCalledTimes(1);
    expect(f.imageEdit.mock.calls[0]![0]).toMatchObject({ maxCostMicros: REGIONAL_1K_RESERVATION_MICROS, mask: expect.objectContaining({ role: 'mask' }) });
    expect(inTurn).toEqual({ routeAfterPaidCall: false, secondCall: 'refused-or-failed' });
    // $1.955 of $2.00 is left: the next turn's regional call fits, so the follow-up offer shows.
    expect(f.controller.getSnapshot().imageCostMicros).toBe(45_000);
    expect(f.session().snapshot().imageRouteAvailable).toBe(true);
    await f.session().send('Preserve surrounding texture');
    expect(instructions).toEqual(['Preserve surrounding texture']);
  });

  it.each([
    ['consent off', 0],
    ['less than one regional call left', REGIONAL_1K_RESERVATION_MICROS - 1],
  ] as const)('stays closed with %s', async (_name, allowance) => {
    const f = editorTask(allowance);
    await f.start();
    expect(f.session().snapshot().imageRouteAvailable).toBe(false);
    expect(f.imageEdit).not.toHaveBeenCalled();
  });
});
