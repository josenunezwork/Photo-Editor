import { describe, expect, it, vi, onTestFinished } from 'vitest';
import { encodeGeneralImagePixels, decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageAsset, GeneralImageCanvasPort, GeneralImagePixels, GeneralImageTaskInput, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { LOCAL_FRAME_COPY, LOCAL_FRAME_ENLARGEMENT_LIMIT } from '@/lib/automation/generalImage/localFrameCopy';
import { GENERAL_IMAGE_UPSCALE_COPY, verifyGeneralImageUpscaleKeep } from '@/lib/automation/generalImage/upscale';
import type { GeneralImageUpscaler } from '@/lib/automation/generalImage/upscaleRaster';
import { createGeneralImageTaskController, type GeneralImageTaskControllerOptions } from './generalImageTaskController';
import { modelStartError } from '@/lib/segmentation/modelStart';
import { MODEL_START_COPY } from '@/lib/segmentation/modelStartCopy';
import * as flowModule from './layerProgramFlow';
import * as workerSources from './generalImageProgramWorkerSources';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageWorkerStatus,
  type GeneralImageCandidate,
} from '@/lib/automation/generalImage/types';
import { createGeneralImageFollowupController, generalImageFollowups } from './generalImageFollowupController';
import { REGIONAL_1K_RESERVATION_MICROS } from './imageRouteAvailability';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as COPY } from '@/lib/automation/generalImage/layerProgramCopy';
import { renderLayerProgramPublication } from '@/lib/automation/generalImage/layerProgramKeep';
import type { PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
import { useEditorStore } from '@/state/editorStore';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { createLargeDocumentHost } from '@/test/generalImageNativeCanvasFixture';
import {
  generalImageServiceAvailability,
  generalImageServiceAvailabilityFeedback,
  type GeneralImageServiceAvailabilityInput,
} from './generalImageServiceAvailability';
import { parseGeneralImageDeliveryGateEvaluateRequest } from '@/lib/automation/generalImage/deliveryGateProtocol';
import {
  GENERAL_IMAGE_DELIVERY_GATE_SCHEMA as version,
  GENERAL_IMAGE_DELIVERY_GATE_SCHEMA_V2 as version2,
  type GeneralImageDeliveryGateEvaluateResult,
} from '@/lib/automation/generalImage/deliveryGateTypes';
import {
  checkedGeneralImageDeliveryGateResult,
  createGeneralImageWorkerDeliveryGate,
  isGeneralImagePersonSegmentationClass,
  readGeneralImageDeliveryGateNotes,
  readGeneralImageDeliveryGatePeopleMeta,
  type GeneralImageDeliveryGateContext,
} from './generalImageWorkerDeliveryGate';

const pixels = (width: number, height: number, value = 255) => encodeGeneralImagePixels(width, height, new Uint8Array(width * height * 4).fill(value))!;
const source: GeneralImageAsset = { id: 'source', role: 'source', name: 'Locker.jpg', ...pixels(8, 8) };

function setup(options: GeneralImageTaskControllerOptions = {}) {
  const binding = { documentId: 'doc', revision: 1, generation: 1 };
  const remote = vi.fn(async (): Promise<never> => { throw new Error('Unexpected worker call'); });
  const worker: GeneralImageWorkerPort = { status: remote, propose: remote, experiment: remote, imageEdit: remote, spendLedger: remote, cancel: remote };
  const publish = vi.fn<GeneralImageCanvasPort['publish']>(async ({ binding, form }) => ({ status: 'published', binding, form, historyEntryId: 'keep', layerId: 'upscale', sourceKey: null }));
  const upscale = vi.fn<GeneralImageUpscaler>(async (_source, target) => pixels(target.width, target.height));
  const controller = createGeneralImageTaskController(worker, { capture: async () => null, publish }, { upscale, ...options });
  const start = (overrides: Partial<GeneralImageTaskInput> = {}) => controller.start({
    goal: 'Make this a sharp 25 × 25 product photo without changing the product.',
    assets: [source], binding, sourceKey: null, sharePreviews: false,
    maxModelCostMicros: 50_000, maxImageCostMicros: 50_000, ...overrides,
  });
  return { controller, binding, publish, remote, upscale, start };
}

describe('on-device upscale delivery', () => {
  it('drafts the requested dimensions locally and publishes the exact admitted raster only on Keep', async () => {
    const fixture = setup({ deliveryPolicy: { gate: async () => { throw new Error('Previews were not shared'); }, gateVetoesAccept: true } });
    try {
      await fixture.start();
      const view = fixture.controller.getSnapshot();
      expect(view).toMatchObject({ phase: 'partial', imageCostMicros: 0, modelCostMicros: 0, modelCalls: 0, steps: [],
        unmet: [GENERAL_IMAGE_UPSCALE_COPY.sharpnessUnverified], delivery: { basis: 'best-effort' } });
      expect(view.delivery?.gate.measured).toEqual(['upscale-source-fidelity']);
      const candidate = view.candidates[0]!;
      expect(candidate).toMatchObject({ upscale: true, pixels: { width: 25, height: 25 } });
      expect(fixture.publish).not.toHaveBeenCalled();
      expect(await fixture.controller.keep()).toEqual({ status: 'invalid' });
      expect((await fixture.controller.keep('human')).status).toBe('published');
      expect(await fixture.controller.keep('human')).toEqual({ status: 'already-kept' });
      expect(fixture.publish).toHaveBeenCalledOnce();
      expect(fixture.remote).not.toHaveBeenCalled();
      const args = fixture.publish.mock.calls[0]![0];
      expect(args.pixels).toBe(candidate.pixels);
      expect(verifyGeneralImageUpscaleKeep(args.upscaleKeep!, fixture.binding, source, args.pixels)).toBe(true);
    } finally { fixture.controller.dispose(); }
  });

  it('gives the configured identity gate a source-size projection and respects its veto', async () => {
    const gate = vi.fn<NonNullable<NonNullable<GeneralImageTaskControllerOptions['deliveryPolicy']>['gate']>>(() => ({ pass: false, failures: ['product-identity'], measured: ['product-identity'] }));
    const fixture = setup({ deliveryPolicy: { gate, gateVetoesAccept: true } });
    try {
      await fixture.start({ sharePreviews: true });
      expect(gate).toHaveBeenCalledWith(expect.objectContaining({ pixels: expect.objectContaining({ width: 8, height: 8 }) }), expect.objectContaining({ target: null }));
      expect(fixture.controller.getSnapshot()).toMatchObject({ phase: 'unsupported', selectedCandidateId: null, candidates: [] });
      expect(await fixture.controller.keep('human')).toEqual({ status: 'invalid' });
      expect(fixture.publish).not.toHaveBeenCalled();
    } finally { fixture.controller.dispose(); }
  });

  it.each([
    { goal: 'Upscale to 40 × 40', summary: GENERAL_IMAGE_UPSCALE_COPY.size },
    { goal: 'Upscale to 20 × 30', summary: GENERAL_IMAGE_UPSCALE_COPY.ratio },
    { goal: 'Upscale 2×', areaEdit: true, summary: GENERAL_IMAGE_UPSCALE_COPY.scope },
  ])('discloses the limit for $goal without inferring or trying a paid fallback', async ({ summary, ...overrides }) => {
    const fixture = setup();
    try {
      await fixture.start(overrides);
      expect(fixture.controller.getSnapshot()).toMatchObject({ phase: 'unsupported', summary });
      expect(fixture.upscale).not.toHaveBeenCalled();
      expect(fixture.remote).not.toHaveBeenCalled();
    } finally { fixture.controller.dispose(); }
  });

  it('says the upscaler needs a connection once when its files could not be fetched offline', async () => {
    const fixture = setup({ upscale: async () => { throw modelStartError('offline', 'Failed to fetch dynamically imported module'); } });
    try {
      await fixture.start();
      expect(fixture.controller.getSnapshot()).toMatchObject({ phase: 'unsupported', summary: MODEL_START_COPY.message, candidates: [] });
      expect(fixture.publish).not.toHaveBeenCalled();
    } finally { fixture.controller.dispose(); }
  });

  it('gives its usual unavailable message, not the connection one, for a missing or damaged file or a start that timed out', async () => {
    for (const end of ['failed', 'timed-out'] as const) {
      const fixture = setup({ upscale: async () => { throw modelStartError(end, 'litert_wasm_internal.wasm: HTTP 404'); } });
      try {
        await fixture.start();
        expect(fixture.controller.getSnapshot()).toMatchObject({ phase: 'unsupported', summary: GENERAL_IMAGE_UPSCALE_COPY.unavailable, candidates: [] });
      } finally { fixture.controller.dispose(); }
    }
  });

  it('checks the actual output against the original before making it keepable', async () => {
    const fixture = setup({ upscale: async () => pixels(25, 25, 0) });
    try {
      await fixture.start();
      expect(fixture.controller.getSnapshot()).toMatchObject({ phase: 'unsupported', summary: GENERAL_IMAGE_UPSCALE_COPY.fidelity, candidates: [] });
      expect(fixture.publish).not.toHaveBeenCalled();
    } finally { fixture.controller.dispose(); }
  });

  it('honors Stop from the initial task notification before starting inference', async () => {
    const fixture = setup();
    const unsubscribe = fixture.controller.subscribe(() => {
      const { taskId, phase } = fixture.controller.getSnapshot();
      if (taskId && phase === 'idle') fixture.controller.stop();
    });
    try {
      await fixture.start();
      expect(fixture.controller.getSnapshot().phase).toBe('stopped');
      expect(fixture.upscale).not.toHaveBeenCalled();
      expect(fixture.remote).not.toHaveBeenCalled();
    } finally { unsubscribe(); fixture.controller.dispose(); }
  });

  it('discards inference that returns after Stop', async () => {
    let finish!: (pixels: GeneralImagePixels) => void;
    const upscale = vi.fn<GeneralImageUpscaler>(() => new Promise(resolve => { finish = resolve; }));
    const fixture = setup({ upscale });
    try {
      const run = fixture.start();
      await vi.waitFor(() => expect(upscale).toHaveBeenCalledOnce());
      fixture.controller.stop();
      expect(upscale.mock.calls[0]![2].aborted).toBe(true);
      finish(pixels(25, 25));
      await run;
      expect(fixture.controller.getSnapshot()).toMatchObject({ phase: 'stopped', candidates: [] });
      expect(fixture.publish).not.toHaveBeenCalled();
      expect(fixture.remote).not.toHaveBeenCalled();
    } finally { fixture.controller.dispose(); }
  });

  it('holds the enlargement before delivery and resumes without a worker turn', async () => {
    let finish!: (pixels: GeneralImagePixels) => void;
    const upscale = vi.fn<GeneralImageUpscaler>(() => new Promise(resolve => { finish = resolve; }));
    const fixture = setup({ upscale });
    try {
      const run = fixture.start();
      await vi.waitFor(() => expect(upscale).toHaveBeenCalledOnce());
      expect(fixture.controller.hold()).toBe(true);
      finish(pixels(25, 25));
      await vi.waitFor(() => expect(fixture.controller.getSnapshot().phase).toBe('held'));
      expect(fixture.controller.getSnapshot().candidates).toEqual([]);
      await fixture.controller.resume();
      await run;
      expect(fixture.controller.getSnapshot().phase).toBe('partial');
      expect(fixture.remote).not.toHaveBeenCalled();
    } finally { fixture.controller.dispose(); }
  });

  it('can replace the draft with a new scale while retaining the captured original', async () => {
    const fixture = setup();
    try {
      await fixture.start();
      const original = fixture.controller.getSnapshot();
      await fixture.controller.correct('Upscale 2×');
      expect(fixture.controller.getSnapshot()).toMatchObject({
        taskId: original.taskId,
        layerProgram: {
          programId: original.layerProgram?.programId,
          sourceSha256: original.layerProgram?.sourceSha256,
          steerEpoch: 1,
          reframe: { kind: 'upscale', scale: 2, width: 16, height: 16 },
        },
      });
      expect(fixture.controller.getSnapshot()).toMatchObject({ phase: 'ready', candidates: [{ pixels: { width: 16, height: 16 } }] });
      expect(fixture.upscale.mock.calls.map(([input]) => input.rgbaBase64)).toEqual([source.rgbaBase64, source.rgbaBase64]);
      expect(fixture.publish).not.toHaveBeenCalled();
      expect(fixture.remote).not.toHaveBeenCalled();
    } finally { fixture.controller.dispose(); }
  });
});

describe('generalImageTaskController.editorRemoval', () => {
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
});

describe('generalImageTaskController.emptyMatte', () => {
  it.each([false, true])('an empty protected draft reaches repair without becoming keepable (repaired: %s)', async repaired => {
    const size = { width: 64, height: 64 };
    const data = new Uint8Array(size.width * size.height * 4);
    const protectedMask = new Uint8Array(size.width * size.height);
    for (let i = 0; i < protectedMask.length; i++) {
      data.set([80 + i % 31, 90, 100, 255], i * 4);
      protectedMask[i] = i % size.width < 32 ? 255 : 0;
    }
    const original = data.slice();
    const full = new Uint8Array(protectedMask.length).fill(255);
    const scene: LayerProgramWireScene = { native: size, working: size, backdrop: 'plain', subject: null,
      tilt: null, corners: [], logoReference: false, upscale: false,
      parts: [
        { pick: 1, id: 'photo', kind: 'product', label: 'Product', reliable: true, box: { left: 0, top: 0, right: 10000, bottom: 10000 } },
        { pick: 2, id: 'protected', kind: 'product-subpart', label: 'Protected panel', reliable: true, box: { left: 0, top: 0, right: 5000, bottom: 10000 } },
      ] };
    const atlas: PartAtlas = { workingSize: size, nativeSize: size, isReliable: () => true,
      listPicks: () => [1, 2], listParts: () => ['photo', 'protected'],
      getMask: ref => ('pick' in ref ? ref.pick === 1 : ref.part === 'photo') ? full : protectedMask };
    const adjustment = { id: 'lighten', kind: 'adjust', where: { pick: 2 }, protect: { pick: 2 },
      node: { type: 'exposure', params: { exposure: 0.5 } } } as const;
    const propose = vi.fn<GeneralImageWorkerPort['propose']>(async request => {
      if (request.layerProgram?.mode === 'plan') return generalImageTestTurn(request, {
        kind: 'layer-program-plan', queries: [], pre: [adjustment], reframe: null, post: [],
        intent: [{ id: 'lighten-intent', layerId: 'lighten', say: 'Lighten the photo while preserving the left panel.' }],
        summary: 'Lighten the photo.',
      });
      expect(request.layerProgram?.mode).toBe('repair');
      expect(request.layerProgram?.repair?.doubt).toMatchObject({ about: 'what', note: COPY.emptyEditArea });
      return generalImageTestTurn(request, repaired ? {
        kind: 'layer-program-repair', targetLayerId: 'lighten', queries: [], reframe: null,
        replacementLayers: [{ ...adjustment, where: { pick: 1 } }], summary: 'Edit the unprotected portion.',
      } : {
        kind: 'layer-program-cannot-meet', layerId: 'lighten', reason: COPY.emptyEditArea,
        deliverBestDraft: true, summary: COPY.emptyEditArea,
      });
    });
    const worker: GeneralImageWorkerPort = { status: async () => ({ ...candidateFixtureStatus, imageService: null }),
      propose, experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(async () => {}) };
    const { port } = createLargeDocumentHost(size.width, size.height, data);
    const capture = (await port.capture(new AbortController().signal))!;
    const publish = vi.fn(port.publish);
    const controller = createGeneralImageTaskController(worker, { ...port, publish }, {
      layerProgramHooks: { buildSceneAndAtlas: () => ({ scene, atlas }) },
    });
    onTestFinished(() => { controller.dispose(); useEditorStore.getState().setDocument(null); });
    let progressive = null as Uint8Array | null;
    const unsubscribe = controller.subscribe(() => {
      const partial = controller.getSnapshot().partialPreview;
      if (partial) progressive = decodeGeneralImagePixels(partial.pixels);
    });
    onTestFinished(unsubscribe);
    await controller.start({ goal: 'Lighten the photo while preserving the left panel.', requireInitialPlan: true,
      assets: [capture.asset], binding: capture.binding, sourceKey: capture.sourceKey,
      sharePreviews: false, maxImageCostMicros: 0, maxModelCostMicros: 400_000 });
    expect(propose, JSON.stringify({ phase: controller.getSnapshot().phase, summary: controller.getSnapshot().summary, reason: controller.getSnapshot().terminalReason, program: controller.getSnapshot().layerProgram, verdict: controller.getSnapshot().layerProgramVerdict })).toHaveBeenCalledTimes(2);
    expect(worker.imageEdit).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(publish).not.toHaveBeenCalled();
    const snapshot = controller.getSnapshot();
    if (!repaired) {
      expect(snapshot.candidates).toHaveLength(0);
      expect(await controller.keep('human')).toMatchObject({ status: 'invalid' });
      expect(publish).not.toHaveBeenCalled();
    } else {
      expect(snapshot.candidates).toHaveLength(1);
      const candidate = snapshot.candidates[0]!;
      expect(decodeGeneralImagePixels(candidate.pixels)).toEqual(progressive);
      expect(await controller.keep('human')).toMatchObject({ status: 'published' });
      expect(publish).toHaveBeenCalledOnce();
      const steps = publish.mock.calls[0]![0].frameKeep!.operationRaster!.programSteps!;
      const native = renderLayerProgramPublication({ ...size, data }, steps).after.data;
      expect(native).toEqual(progressive);
      for (let i = 0; i < protectedMask.length; i++) if (protectedMask[i]) {
        expect(native.subarray(i * 4, i * 4 + 4)).toEqual(original.subarray(i * 4, i * 4 + 4));
      }
      expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
      useEditorStore.getState().undo();
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
      expect(useEditorStore.getState().document?.layers).toHaveLength(1);
      expect(data).toEqual(original);
    }
    console.info('EMPTY_MATTE_FLOW', JSON.stringify({ repaired, repairCalls: 1, publications: publish.mock.calls.length }));
  }, 30_000);
});

describe('generalImageTaskController.retryKeepsDraft', () => {
// Live run (photo 03): the first run removed the corner logo and one caption line and stopped there; "Try: Remove the
// text…" then ended with nothing of its own, and the person was left with the original photo and every step "Not
// checked". A try that ends with no draft keeps the best draft the task already made, with that draft's own steps.
it('a try that ends with no draft keeps the earlier draft and its steps', async () => {
  const size = { width: 64, height: 64 };
  const data = new Uint8Array(size.width * size.height * 4);
  const protectedMask = new Uint8Array(size.width * size.height);
  for (let i = 0; i < protectedMask.length; i++) {
    data.set([80 + i % 31, 90, 100, 255], i * 4);
    protectedMask[i] = i % size.width < 32 ? 255 : 0;
  }
  const full = new Uint8Array(protectedMask.length).fill(255);
  const scene: LayerProgramWireScene = { native: size, working: size, backdrop: 'plain', subject: null,
    tilt: null, corners: [], logoReference: false, upscale: false,
    parts: [
      { pick: 1, id: 'photo', kind: 'product', label: 'Product', reliable: true, box: { left: 0, top: 0, right: 10000, bottom: 10000 } },
      { pick: 2, id: 'protected', kind: 'product-subpart', label: 'Protected panel', reliable: true, box: { left: 0, top: 0, right: 5000, bottom: 10000 } },
    ] };
  const atlas: PartAtlas = { workingSize: size, nativeSize: size, isReliable: () => true,
    listPicks: () => [1, 2], listParts: () => ['photo', 'protected'],
    getMask: ref => ('pick' in ref ? ref.pick === 1 : ref.part === 'photo') ? full : protectedMask };
  const lighten = { id: 'lighten', kind: 'adjust', where: { pick: 1 }, node: { type: 'exposure', params: { exposure: 0.5 } } } as const;
  // Written only where it is also protected: an empty edit area, so this step never renders.
  const panel = { id: 'panel', kind: 'adjust', where: { pick: 2 }, protect: { pick: 2 },
    node: { type: 'exposure', params: { exposure: -0.5 } } } as const;
  let plans = 0, diffs = 0;
  const propose = vi.fn<GeneralImageWorkerPort['propose']>(async request => {
    if (request.layerProgram?.mode === 'plan') {
      plans++;
      return generalImageTestTurn(request, plans === 1 ? {
        kind: 'layer-program-plan', queries: [], pre: [lighten, panel], reframe: null, post: [],
        intent: [{ id: 'lighten-intent', layerId: 'lighten', say: 'Lighten the photo.' },
          { id: 'panel-intent', layerId: 'panel', say: 'Darken the left panel.' }],
        summary: 'Lighten the photo and darken the left panel.',
      } : {
        kind: 'layer-program-plan', queries: [], pre: [panel], reframe: null, post: [],
        intent: [{ id: 'panel-intent', layerId: 'panel', say: 'Darken the left panel.' }],
        summary: 'Darken the left panel.',
      });
    }
    // The follow-up's own planner turn (a diff of the current program) ends with nothing to show.
    if (request.layerProgram?.mode === 'diff') diffs++;
    return generalImageTestTurn(request, {
      kind: 'layer-program-cannot-meet', layerId: 'panel', reason: COPY.emptyEditArea,
      deliverBestDraft: diffs === 0, summary: COPY.emptyEditArea,
    });
  });
  const worker: GeneralImageWorkerPort = { status: async () => ({ ...candidateFixtureStatus, imageService: null }),
    propose, experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(async () => {}) };
  const { port } = createLargeDocumentHost(size.width, size.height, data);
  const capture = (await port.capture(new AbortController().signal))!;
  const controller = createGeneralImageTaskController(worker, port, {
    layerProgramHooks: { buildSceneAndAtlas: () => ({ scene, atlas }) },
  });
  onTestFinished(() => { controller.dispose(); useEditorStore.getState().setDocument(null); });
  await controller.start({ goal: 'Lighten the photo and darken the left panel.', requireInitialPlan: true,
    assets: [capture.asset], binding: capture.binding, sourceKey: capture.sourceKey,
    sharePreviews: false, maxImageCostMicros: 0, maxModelCostMicros: 800_000 });
  const first = controller.getSnapshot();
  const describe = (view: typeof first) => JSON.stringify({ phase: view.phase, summary: view.summary, selected: view.selectedCandidateId,
    candidates: view.candidates.map(candidate => candidate.id), requirements: view.requirements.map(item => `${item.id}:${item.status}`),
    intent: view.layerProgram?.intent.map(item => item.layerId) });
  console.info('[retryKeepsDraft] first', describe(first));
  expect(['ready', 'partial']).toContain(first.phase);
  expect(first.selectedCandidateId).not.toBeNull();
  const earlier = first.selectedCandidateId!;

  // "Try: Darken the left panel" sends that step's words; this run ends with nothing of its own.
  expect(controller.steer('Darken the left panel.')).toBe('started');
  await vi.waitFor(() => expect(controller.getSnapshot().phase).not.toMatch(/planning|experimenting|reviewing/), { timeout: 20_000 });
  await vi.waitFor(() => expect(diffs).toBeGreaterThan(0));
  await vi.waitFor(() => expect(controller.getSnapshot().summary.startsWith(COPY.retryKeptEarlierDraft(''))).toBe(true), { timeout: 20_000 });
  const after = controller.getSnapshot();
  console.info('[retryKeepsDraft] after', describe(after));
  // The draft the person was on comes back as it was delivered, and the failed request stays open.
  expect(after.phase).toBe(first.phase);
  expect(after.selectedCandidateId).toBe(earlier);
  expect(after.unmet).toContain(COPY.retryUnmetRequest('Darken the left panel.'));
  // The earlier draft's own program and steps are back: both of its layers, not the failed try's one.
  expect(after.layerProgram?.intent.map(item => item.layerId)).toEqual(['lighten', 'panel']);
  expect(after.requirements.map(item => item.id)).toEqual(first.requirements.map(item => item.id));
}, 60_000);

// Review 2 (finding 2): the note went only with the first draft in review order. When that draft failed delivery and
// an older one was delivered instead, the summary fell back to the partial-draft note, and the old draft read as this
// request's result. The note now goes with whichever draft is delivered, and `unmet` names the request that failed.
// The first draft is a partial one (its review found a fault), so the draft the person was on cannot simply come back
// as accepted (`restoreFollowupBase`), and the best-draft path decides.
it('the kept-draft note goes with the draft actually delivered, and unmet names the failed request', async () => {
  const size = { width: 64, height: 64 };
  const data = new Uint8Array(size.width * size.height * 4);
  for (let i = 0; i < size.width * size.height; i++) data.set([80 + i % 31, 90, 100, 255], i * 4);
  const full = new Uint8Array(size.width * size.height).fill(255);
  const scene: LayerProgramWireScene = { native: size, working: size, backdrop: 'plain', subject: null,
    tilt: null, corners: [], logoReference: false, upscale: false,
    parts: [{ pick: 1, id: 'photo', kind: 'product', label: 'Product', reliable: true, box: { left: 0, top: 0, right: 10000, bottom: 10000 } }] };
  const atlas: PartAtlas = { workingSize: size, nativeSize: size, isReliable: () => true,
    listPicks: () => [1], listParts: () => ['photo'], getMask: () => full };
  let diffs = 0;
  const propose = vi.fn<GeneralImageWorkerPort['propose']>(async request => {
    if (request.layerProgram?.mode === 'review') {
      return generalImageTestTurn(request, { kind: 'layer-program-review', summary: diffs ? 'Done.' : 'Too dark at the top.',
        findings: diffs ? [] : [{ layerId: 'lighten', primitive: 'surface', about: 'what', result: 'fail', box: null,
          preExisting: false, matchesControl: false, note: 'The top is still too dark.' }] });
    }
    if (request.layerProgram?.mode === 'repair') {
      return generalImageTestTurn(request, {
        kind: 'layer-program-cannot-meet', layerId: 'lighten', reason: 'Nothing else to try.', deliverBestDraft: true, summary: 'Nothing else to try.',
      });
    }
    if (request.layerProgram?.mode === 'plan') {
      return generalImageTestTurn(request, {
        kind: 'layer-program-plan', queries: [], reframe: null, post: [],
        pre: [{ id: 'lighten', kind: 'adjust', where: { pick: 1 }, node: { type: 'exposure', params: { exposure: 0.5 } } }],
        intent: [{ id: 'lighten-intent', layerId: 'lighten', say: 'Lighten the photo.' }],
        summary: 'Lighten the photo.',
      });
    }
    if (request.layerProgram?.mode === 'diff' && ++diffs === 1) {
      return generalImageTestTurn(request, {
        kind: 'layer-program-diff', queries: [], removeLayerIds: [], reframe: null, keepReframe: true, upsertPost: [],
        upsertPre: [{ id: 'warm', kind: 'adjust', where: { pick: 1 }, node: { type: 'exposure', params: { exposure: -0.3 } } }],
        intent: [...request.layerProgram.currentProgram?.intent ?? [], { id: 'warm-intent', layerId: 'warm', say: 'Tone it down.' }],
        summary: 'Tone it down.',
      });
    }
    return generalImageTestTurn(request, {
      kind: 'layer-program-cannot-meet', layerId: 'lighten', reason: COPY.emptyEditArea, deliverBestDraft: false, summary: COPY.emptyEditArea,
    });
  });
  const worker: GeneralImageWorkerPort = { status: async () => ({ ...candidateFixtureStatus, imageService: null }),
    propose, experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(async () => {}) };
  const { port } = createLargeDocumentHost(size.width, size.height, data);
  const capture = (await port.capture(new AbortController().signal))!;
  // The delivery gate passes only the first draft: the second run's draft is newer (first in order) but never delivers.
  let firstDraft: string | null = null;
  const controller = createGeneralImageTaskController(worker, port, {
    layerProgramHooks: { buildSceneAndAtlas: () => ({ scene, atlas }) },
    deliveryPolicy: { gate: candidate => {
      firstDraft ??= candidate.id;
      return candidate.id === firstDraft ? { pass: true, failures: [], measured: [] } : { pass: false, failures: ['drift'], measured: ['drift'] };
    } },
  });
  onTestFinished(() => { controller.dispose(); useEditorStore.getState().setDocument(null); });
  await controller.start({ goal: 'Lighten the photo.', requireInitialPlan: true,
    assets: [capture.asset], binding: capture.binding, sourceKey: capture.sourceKey,
    sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: 800_000 });
  const describe = (view: ReturnType<typeof controller.getSnapshot>) => JSON.stringify({ phase: view.phase, summary: view.summary,
    selected: view.selectedCandidateId, candidates: view.candidates.map(candidate => candidate.id), unmet: view.unmet });
  console.info('[retryKeepsDraft:gate] first', describe(controller.getSnapshot()));
  const settle = async () => {
    await vi.waitFor(() => expect(controller.getSnapshot().phase).not.toMatch(/planning|experimenting|reviewing/), { timeout: 20_000 });
  };
  expect(controller.steer('Tone it down.')).toBe('started');
  await vi.waitFor(() => expect(diffs).toBe(1));
  await settle();
  const second = controller.getSnapshot();
  console.info('[retryKeepsDraft:gate] second', describe(second));
  expect(second.candidates.length).toBeGreaterThanOrEqual(2);

  expect(controller.steer('Remove the sticker on the left.')).toBe('started');
  await vi.waitFor(() => expect(diffs).toBe(2));
  await settle();
  await vi.waitFor(() => expect(['partial', 'unsupported', 'failed']).toContain(controller.getSnapshot().phase), { timeout: 20_000 });
  const after = controller.getSnapshot();
  console.info('[retryKeepsDraft:gate] after', describe(after));
  expect(after.phase).toBe('partial');
  expect(after.selectedCandidateId).toBe(firstDraft);
  expect(after.summary.startsWith(COPY.retryKeptEarlierDraft(''))).toBe(true);
  expect(after.unmet).toContain(COPY.retryUnmetRequest('Remove the sticker on the left.'));
}, 60_000);
});

describe('generalImageServiceAvailability', () => {
  const available: GeneralImageServiceAvailabilityInput = {
    runtimeReady: true, priceCeiling: 10, providerBlocked: false,
    assignmentAllowance: 30, assignmentReserved: 0, taskAllowance: 30,
    taskImageCeilings: 0, taskImageCalls: 0, callLimit: 4,
  };

  describe('generalImageServiceAvailability', () => {
    it('distinguishes original opt-out from exhausted continuation consent', () => {
      expect(generalImageServiceAvailability({ ...available, assignmentAllowance: 0, taskAllowance: 0 })).toBe('not-opted-in');
      expect(generalImageServiceAvailability({ ...available, assignmentReserved: 30, taskAllowance: 0 })).toBe('allowance-exhausted');
    });

    it('requires both assignment remainder and task ceiling room', () => {
      expect(generalImageServiceAvailability({ ...available, assignmentReserved: 21 })).toBe('allowance-exhausted');
      expect(generalImageServiceAvailability({ ...available, taskImageCeilings: 21 })).toBe('allowance-exhausted');
      expect(generalImageServiceAvailability({ ...available, assignmentReserved: 20, taskImageCeilings: 20 })).toBe('available');
    });

    it('admits a second paid call in a two-call turn only while the ceiling still covers its own hold', () => {
      const turn = { ...available, turnPaidImageCallLimit: 2 };
      // First call: nothing reserved yet.
      expect(generalImageServiceAvailability({ ...turn, turnPaidImageCalls: 0 })).toBe('available');
      // Second call after the first reserved its own hold of 10: room for another full hold remains.
      expect(generalImageServiceAvailability({ ...turn, turnPaidImageCalls: 1, taskImageCalls: 1, taskImageCeilings: 10, assignmentReserved: 10 })).toBe('available');
      // The same second call when the task ceiling cannot cover a second hold is refused before sending.
      expect(generalImageServiceAvailability({ ...turn, taskAllowance: 15, turnPaidImageCalls: 1, taskImageCalls: 1, taskImageCeilings: 10, assignmentReserved: 10 })).toBe('allowance-exhausted');
      expect(generalImageServiceAvailability({ ...turn, assignmentAllowance: 15, turnPaidImageCalls: 1, taskImageCalls: 1, taskImageCeilings: 10, assignmentReserved: 10 })).toBe('allowance-exhausted');
      // A third is never offered, and a one-call turn still stops at one.
      expect(generalImageServiceAvailability({ ...turn, turnPaidImageCalls: 2, taskImageCalls: 2 })).toBe('call-limit');
      expect(generalImageServiceAvailability({ ...turn, turnPaidImageCallLimit: 1, turnPaidImageCalls: 1, taskImageCalls: 1 })).toBe('call-limit');
    });

    it('distinguishes runtime, descriptor, provider block and call limit', () => {
      expect(generalImageServiceAvailability({ ...available, runtimeReady: false })).toBe('runtime-unavailable');
      for (const priceCeiling of [null, 0, -1, 1.5, Number.NaN]) {
        expect(generalImageServiceAvailability({ ...available, priceCeiling })).toBe('service-unavailable');
      }
      expect(generalImageServiceAvailability({ ...available, providerBlocked: true })).toBe('provider-blocked');
      expect(generalImageServiceAvailability({ ...available, taskImageCalls: 4 })).toBe('call-limit');
    });

    it('preserves the original capacity predicate across guard combinations', () => {
      for (const runtimeReady of [false, true]) for (const priceCeiling of [null, 0, 10, 1.5])
        for (const providerBlocked of [false, true]) for (const assignmentAllowance of [0, 10, 30])
          for (const assignmentReserved of [0, 10, 30]) for (const taskAllowance of [null, 0, 10, 30])
            for (const taskImageCeilings of [0, 10, 30]) for (const taskImageCalls of [0, 4]) {
              const input = { ...available, runtimeReady, priceCeiling, providerBlocked, assignmentAllowance, assignmentReserved, taskAllowance, taskImageCeilings, taskImageCalls };
              const ceiling = runtimeReady ? priceCeiling ?? 0 : 0;
              const original = !providerBlocked && Number.isSafeInteger(ceiling) && ceiling > 0 && taskAllowance !== null
                && taskImageCalls < input.callLimit && assignmentAllowance - assignmentReserved >= ceiling
                && taskAllowance - taskImageCeilings >= ceiling;
              expect(generalImageServiceAvailability(input) === 'available').toBe(original);
            }
    });

    it('explains exhausted consent without requesting renewed authority', () => {
      const feedback = generalImageServiceAvailabilityFeedback('allowance-exhausted');
      expect(feedback).toContain('remains enabled');
      expect(feedback).toContain('cannot cover another call');
      expect(feedback).toContain('Do not ask to enable it again');
      expect(feedback).toContain('admitted local repair');
      expect(feedback).toContain('honestly report unmet requirements');
    });

    it('names a tool preference only when the service is unavailable or a repair input is offered', () => {
      const preference = 'Prefer admitted local repair of an existing candidate where useful';
      expect(generalImageServiceAvailabilityFeedback('available')).not.toContain(preference);
      expect(generalImageServiceAvailabilityFeedback('available')).toBe('Image-service availability: available. The image service is enabled and the existing allowance can cover another call. Do not infer unsupported geometry from an unavailable service.');
      expect(generalImageServiceAvailabilityFeedback('available', true)).toContain(preference);
      for (const availability of ['not-opted-in', 'runtime-unavailable', 'service-unavailable', 'provider-blocked', 'call-limit', 'allowance-exhausted'] as const) {
        expect(generalImageServiceAvailabilityFeedback(availability)).toContain(preference);
      }
    });
  });
});

describe('generalImageWorkerDeliveryGate', () => {
  const source: GeneralImageAsset = { id: 'source', name: 'Original', role: 'source', ...encodeGeneralImagePixels(2, 1, new Uint8Array([10, 20, 30, 255, 40, 50, 60, 255]))! };
  const candidate = { id: 'candidate-1', pixels: { width: source.width, height: source.height, rgbaBase64: source.rgbaBase64 } } as GeneralImageCandidate;
  const preparation = { version, sourceSha256: 'a'.repeat(64), promptsSha256: 'b'.repeat(64), instances: [] };
  const result: GeneralImageDeliveryGateEvaluateResult = { version, gateVersion: 1, pass: true, failures: [], measured: [], unmeasured: {}, targetInstanceIds: [], products: null, people: null };
  const context = (): GeneralImageDeliveryGateContext => ({ taskId: 'task', intentEpoch: 0, source, target: null, signal: new AbortController().signal });
  function fixture() {
    const worker = { prepareDeliveryGate: vi.fn<NonNullable<GeneralImageWorkerPort['prepareDeliveryGate']>>(async () => preparation), evaluateDeliveryGate: vi.fn<NonNullable<GeneralImageWorkerPort['evaluateDeliveryGate']>>(async () => result) };
    return { worker, gate: createGeneralImageWorkerDeliveryGate(worker) };
  }

  describe('browser worker delivery gate', () => {
    it('caches preparation per source object and returns exactly three frozen keys', async () => {
      const f = fixture(), ctx = context(), first = await f.gate(candidate, ctx);
      expect(Object.keys(first).sort()).toEqual(['failures', 'measured', 'pass']);
      expect([first, first.failures, first.measured].every(Object.isFrozen)).toBe(true);
      await f.gate(candidate, ctx); expect(f.worker.prepareDeliveryGate).toHaveBeenCalledTimes(1);
      await f.gate(candidate, { ...ctx, source: { ...source } }); expect(f.worker.prepareDeliveryGate).toHaveBeenCalledTimes(2);
      expect(f.worker.prepareDeliveryGate.mock.calls[0]![0].source).toEqual(candidate.pixels);
    });
    it('removes rejected preparation so the next candidate retries', async () => {
      const f = fixture(); f.worker.prepareDeliveryGate.mockRejectedValueOnce(new Error('SAM unavailable'));
      expect((await f.gate(candidate, context())).pass).toBe(false);
      expect((await f.gate(candidate, context())).pass).toBe(true);
      expect(f.worker.prepareDeliveryGate).toHaveBeenCalledTimes(2);
    });
    it('reprepares and retries exactly once for an evicted worker entry', async () => {
      const f = fixture(); f.worker.evaluateDeliveryGate.mockRejectedValueOnce(new Error('refused (409 delivery-gate-unprepared).'));
      expect((await f.gate(candidate, context())).pass).toBe(true);
      expect(f.worker.prepareDeliveryGate).toHaveBeenCalledTimes(2); expect(f.worker.evaluateDeliveryGate).toHaveBeenCalledTimes(2);
      const g = fixture(); g.worker.evaluateDeliveryGate.mockRejectedValue(new Error('(409 delivery-gate-unprepared)'));
      expect((await g.gate(candidate, context())).pass).toBe(false);
      expect(g.worker.prepareDeliveryGate).toHaveBeenCalledTimes(2); expect(g.worker.evaluateDeliveryGate).toHaveBeenCalledTimes(2);
    });
    it('fails closed on transport errors and invalid responses', async () => {
      const f = fixture(); f.worker.evaluateDeliveryGate.mockRejectedValue(new Error('connection reset'));
      expect(await f.gate(candidate, context())).toMatchObject({ pass: false, failures: ['gate-error: connection reset'] });
      const g = fixture(); g.worker.evaluateDeliveryGate.mockResolvedValue({ ...result, unexpected: true } as GeneralImageDeliveryGateEvaluateResult);
      expect((await g.gate(candidate, context())).pass).toBe(false);
      const h = fixture(); h.worker.prepareDeliveryGate.mockResolvedValue({ ...preparation, sourceSha256: 'bad' });
      expect((await h.gate(candidate, context())).pass).toBe(false); expect(h.worker.evaluateDeliveryGate).not.toHaveBeenCalled();
    });
    it.each(['prepareDeliveryGate', 'evaluateDeliveryGate'] as const)('fails on the real timeout while awaiting %s', async method => {
      const f = fixture();
      const hang = (_input: unknown, signal: AbortSignal) => new Promise<never>((_resolve, reject) => { signal.addEventListener('abort', () => reject(signal.reason), { once: true }); if (signal.aborted) reject(signal.reason); });
      f.worker[method].mockImplementation(hang);
      const gate = createGeneralImageWorkerDeliveryGate(f.worker, { timeoutMs: 20 });
      expect((await gate(candidate, context())).pass).toBe(false);
      expect(f.worker[method].mock.calls[0]![1].aborted).toBe(true);
    });
    it('extracts the target alpha channel and protects all instances on target-grid mismatch', async () => {
      const f = fixture(), target: GeneralImageAsset = { ...source, id: 'mask', role: 'mask', ...encodeGeneralImagePixels(2, 1, new Uint8Array([255, 255, 255, 0, 0, 0, 0, 7]))! };
      await f.gate(candidate, { ...context(), target });
      expect(f.worker.evaluateDeliveryGate.mock.calls[0]![0].targetAlpha8Base64).toBe('AAc=');
      await f.gate(candidate, { ...context(), target: { ...target, width: 1, height: 2 } });
      expect(f.worker.evaluateDeliveryGate.mock.calls[1]![0].targetAlpha8Base64).toBeNull();
    });
    it('rejects missing context or worker methods and fails closed on dispose cancellation', async () => {
      await expect(fixture().gate(candidate)).rejects.toThrow('unavailable');
      await expect(createGeneralImageWorkerDeliveryGate({})(candidate, context())).rejects.toThrow('unavailable');
      const f = fixture(), abort = new AbortController(); abort.abort();
      expect((await f.gate(candidate, { ...context(), signal: abort.signal })).pass).toBe(false);
      expect(f.worker.prepareDeliveryGate).not.toHaveBeenCalled();
    });
    it.each([{ pass: true }, { pass: true, failures: ['drift'], measured: [] }, { pass: true, failures: [], measured: [], extra: true }, { pass: true, failures: [], measured: new Array(1) }])('rejects malformed injected gate result %j', value => {
      expect(checkedGeneralImageDeliveryGateResult(value).pass).toBe(false);
    });
    it('propagates plain failureReasons on v2 into failures while preserving the three frozen keys and falls back cleanly to v1 on 400', async () => {
      const f = fixture();
      f.worker.evaluateDeliveryGate.mockResolvedValueOnce({ ...result, version: version2, pass: false, failures: ['person-identity'], measured: ['person-identity'], failureReasons: ['person colour tone shifted', 'edges smeared into the subject'] });
      const out = await f.gate(candidate, context());
      expect(Object.keys(out).sort()).toEqual(['failures', 'measured', 'pass']);
      expect(out).toMatchObject({ pass: false, failures: ['person-identity', 'person colour tone shifted', 'edges smeared into the subject'] });

      const legacy = fixture();
      legacy.worker.evaluateDeliveryGate.mockRejectedValueOnce(new Error('refused (400 invalid-request).'));
      const fallback = await legacy.gate(candidate, context());
      expect(fallback.pass).toBe(true);
      expect(legacy.worker.evaluateDeliveryGate.mock.calls.map(([req]) => req.version)).toEqual([version2, version]);
    });

    it('attaches source-person metadata when source preparation detected a person and flags peopleUnchecked if person-identity was not measured', async () => {
      const f = fixture();
      f.worker.prepareDeliveryGate.mockResolvedValueOnce({
        ...preparation,
        instances: [{ id: 'person-0', kind: 'person', areaFraction: 0.2, score: 0.95 }],
      });
      f.worker.evaluateDeliveryGate.mockResolvedValueOnce({
        ...result,
        version: version2,
        pass: true,
        failures: [],
        measured: [],
        unmeasured: { 'person-identity': 'people could not be checked' },
      });
      const out = await f.gate(candidate, context());
      expect(Object.keys(out).sort()).toEqual(['failures', 'measured', 'pass']);
      expect(readGeneralImageDeliveryGatePeopleMeta(out)).toEqual({ sourceDetectedPerson: true, peopleUnchecked: true });
      expect(readGeneralImageDeliveryGatePeopleMeta(checkedGeneralImageDeliveryGateResult(out))).toEqual({ sourceDetectedPerson: true, peopleUnchecked: true });

      expect(isGeneralImagePersonSegmentationClass('person')).toBe(true);
      expect(isGeneralImagePersonSegmentationClass('the workers')).toBe(true);
      expect(isGeneralImagePersonSegmentationClass('Brighten this model train')).toBe(false);
      expect(isGeneralImagePersonSegmentationClass('Sharpen the watch face')).toBe(false);
    });

    it('carries v2 informational notes through the delivery gate while keeping the persisted three-key result shape', async () => {
      const f = fixture();
      f.worker.evaluateDeliveryGate.mockResolvedValueOnce({
        ...result,
        version: version2,
        pass: true,
        failures: [],
        notes: ['people in the edited area were changed with it'],
        measured: ['person-identity'],
        unmeasured: {},
      });
      const out = await f.gate(candidate, context());
      expect(Object.keys(out).sort()).toEqual(['failures', 'measured', 'pass']);
      expect(readGeneralImageDeliveryGateNotes(out)).toEqual(['people in the edited area were changed with it']);
      expect(readGeneralImageDeliveryGateNotes(checkedGeneralImageDeliveryGateResult(out))).toEqual(['people in the edited area were changed with it']);
    });

    it('omits targetAlpha8Base64 for framed candidates even when reframed output matches source dimensions', async () => {
      const f = fixture();
      const target: GeneralImageAsset = { ...source, id: 'lp-target', role: 'mask', ...encodeGeneralImagePixels(2, 1, new Uint8Array([255, 255, 255, 255, 0, 0, 0, 255]))! };
      const framedCandidate = {
        ...candidate,
        frame: {
          source: { width: 2, height: 1 },
          output: { width: 2, height: 1 },
          centerX: 1,
          centerY: 0.5,
          scale: 1,
          rotation: 0,
        },
      } as GeneralImageCandidate;
      f.worker.evaluateDeliveryGate.mockResolvedValueOnce({ ...result, version: version2 });
      const out = await f.gate(framedCandidate, { ...context(), target });
      expect(out.pass).toBe(true);
      const sent = f.worker.evaluateDeliveryGate.mock.calls[0]![0];
      expect(sent.targetAlpha8Base64).toBeNull();
      expect(sent.frame).toEqual(framedCandidate.frame);
      expect(parseGeneralImageDeliveryGateEvaluateRequest(sent)).not.toBeNull();
    });
  });
});

describe('a frame drawn on device is done only when it met the margins asked for', () => {
  /** A dark product on a pale backdrop, with a hard shadow to its left when asked for. */
  const product = (shadow = false): GeneralImageAsset => {
    const width = 220, height = 200, rgba = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const inside = (dx: number, dy: number) => x >= 67 + dx && x < 137 + dx && y >= 54 + dy && y < 144 + dy;
      rgba.set(inside(0, 0) ? [70, 32, 155, 255] : shadow && inside(-60, 8) ? [72, 52, 39, 255] : [240, 239, 238, 255], (y * width + x) * 4);
    }
    return { id: 'source', role: 'source', name: 'Product', ...encodeGeneralImagePixels(width, height, rgba)! };
  };
  const { enlargement, shadow } = LOCAL_FRAME_COPY.marginsMissed;
  it.each([
    ['make the background white and center the product', false, false, null],
    ['Center the product. Resize to 240 × 200 px with 20 px margins.', false, false, null],
    ['Center the product. Resize to 900 × 900 with 1 px margins. Replace the background with pure white.', false, false, enlargement],
    // A connected engine would only accept the frame measured here, so it is not asked.
    ['Center the product. Resize to 900 × 900 with 1 px margins. Replace the background with pure white.', false, true, enlargement],
    ['Center the product. Resize to 260 × 260 with 10 px margins. Replace the background with pure white.', true, false, shadow],
  ])('%s (shadow=%s, sharing=%s)', async (goal, cast, sharePreviews, missed) => {
    const { controller, start, publish, remote } = setup();
    await start({ goal, assets: [product(cast)], sharePreviews });
    const view = controller.getSnapshot(), candidate = view.candidates[0]!;
    expect(view.phase).toBe('partial');
    expect(candidate.metRequirementIds.length > 0).toBe(missed === null);
    expect(candidate.verificationNotes ?? []).toEqual(missed === null ? [] : [missed]);
    expect(remote).not.toHaveBeenCalled();
    await controller.keep('human');
    expect(publish).toHaveBeenCalledOnce();
    controller.dispose();
  });

  it('keeps the enlargement limit, copy wording, and runner cap aligned', async () => {
    const capped = setup();
    await capped.start({
      goal: 'Center the product. Resize to 900 × 900 with 1 px margins. Replace the background with pure white.',
      assets: [product(false)],
      sharePreviews: false,
    });
    const capFrame = capped.controller.getSnapshot().candidates[0]!.frame!;
    const runnerLimit = Math.round((capFrame.scale / Math.min(capFrame.output.width / 900, capFrame.output.height / 900)) * 1000) / 1000;
    expect(runnerLimit).toBe(LOCAL_FRAME_ENLARGEMENT_LIMIT);
    expect(enlargement).toContain(`enlarged ${runnerLimit} times at most`);
    capped.controller.dispose();

    // A shadowed product stopped between (limit - 1) and limit still reports the shadow reason, not enlargement.
    const shadowed = setup();
    await shadowed.start({
      goal: 'Center the product. Resize to 700 × 700 with 10 px margins. Replace the background with pure white.',
      assets: [product(true)],
      sharePreviews: false,
    });
    const shadowCandidate = shadowed.controller.getSnapshot().candidates[0]!;
    const shadowScale = shadowCandidate.frame!.scale / Math.min(shadowCandidate.frame!.output.width / 700, shadowCandidate.frame!.output.height / 700);
    expect(shadowScale).toBeGreaterThan(LOCAL_FRAME_ENLARGEMENT_LIMIT - 1);
    expect(shadowScale).toBeLessThan(LOCAL_FRAME_ENLARGEMENT_LIMIT - 1e-2);
    expect(shadowCandidate.verificationNotes).toEqual([shadow]);
    shadowed.controller.dispose();
  });
});
