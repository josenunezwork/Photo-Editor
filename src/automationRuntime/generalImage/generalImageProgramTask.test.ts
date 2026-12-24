import { expect, it, onTestFinished, vi } from 'vitest';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import type { PartAtlas, RgbCrop, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { GeneralImageImageServiceError, GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { GENERAL_IMAGE_FEASIBILITY_COPY } from '@/lib/automation/generalImage/feasibilityCopy';
import { encodeGeneralImagePixels, decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { analyzePartSurface, buildScenePartBounds, buildTier0SceneModel } from '@/lib/automation/generalImage/sceneModel';
import { createScenePartMaskHandle } from '@/lib/automation/generalImage/sceneModelBuilder';
import { resolveMatte } from '@/lib/automation/generalImage/matteExpr';
import { parseGeneralImageServiceRequest, parseGeneralImageModelRequest } from '@/lib/automation/generalImage/protocol';
import * as paidPatchCompetition from '@/lib/automation/generalImage/sources/paidPatchCompetition';
import type { GeneralImageModelRequest, GeneralImageTaskInput, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { generalImageFollowupGoal } from './generalImageFollowup';
import * as workerSources from './generalImageProgramWorkerSources';
import * as spendLedger from './generalImageSpendLedger';
import * as flowModule from './layerProgramFlow';
import { createGeneralImageTaskController } from './generalImageTaskController';
import {
  PASTE_ZONE_MAX_RUNS,
  PASTE_ZONE_TOO_COMPLEX,
  pasteZoneLabels,
  type GeneralImagePasteZone,
} from '@/lib/automation/generalImage/pasteZone';
import {
  encodeCropPasteZone,
  followedWriteArea,
  pasteBackLockMask,
  REGIONAL_1K_NATIVE_LONG_EDGE,
  regionalCallStepsUpTo2K,
  runDeltaReview,
} from './generalImageProgramTask';
import { describe } from 'vitest';
import type { GeneralImageAsset } from '@/lib/automation/generalImage/types';
import { createHash } from 'node:crypto';
import { AGY_CLI_MAX_IMAGES, projectAgyRequest } from '@/../scripts/generalImageWorker/agyCliProtocol';
import { GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE } from '@/lib/automation/generalImage/approvedReferences';
import { parseGeneralImageModelReceipt } from '@/lib/automation/generalImage/modelRouting';
import {
  GENERAL_IMAGE_PREVIEW_EDGE,
  type GeneralImageProposal,
  type GeneralImageCanvasPort,
  type GeneralImageDeliveryGateResult,
} from '@/lib/automation/generalImage/types';
import { describeGeneralImageSendRecipients } from '@/ui/automation/agentRun/generalImage/generalImageSendCardCopy';
import { REGIONAL_2K_RESERVATION_MICROS } from './imageRouteAvailability';
import type { DeltaReviewRequest, Raster, TrackedFinding } from '@/lib/automation/generalImage/layerProgramTypes';
import { GENERAL_IMAGE_MODEL_ROUTING_COPY as MODEL_COPY } from './generalImageModelRoutingCopy';
import * as repairModule from '@/lib/automation/generalImage/layerProgramRepair';
import { steeredAssetBoxOf } from '@/lib/automation/generalImage/layerProgramSteering';
import type { LayerProgram, PixelRect, RunSourceFn } from '@/lib/automation/generalImage/layerProgramTypes';
import { createGeneralImageProgramWorkerSources } from './generalImageProgramWorkerSources';

const size = { width: 48, height: 48 };
const roi = { x: 12, y: 12, width: 24, height: 24 };
const photo = new Uint8Array(size.width * size.height * 4);
const brush = new Uint8Array(photo.length);
const region = new Uint8Array(size.width * size.height);
for (let y = 0; y < size.height; y++) {
  for (let x = 0; x < size.width; x++) {
    const index = y * size.width + x;
    const inside = x >= roi.x && x < roi.x + roi.width && y >= roi.y && y < roi.y + roi.height;
    photo.set(inside ? [170, 38, 22, 255] : [115, 117, 120, 255], index * 4);
    if (!inside) continue;
    region[index] = 255;
    brush.fill(255, index * 4, index * 4 + 4);
  }
}
const pixels = encodeGeneralImagePixels(size.width, size.height, photo)!;
const original = { id: 'source', name: 'Panel', role: 'source' as const, ...pixels };
const mask = { id: 'mask', name: 'Brushed panel', role: 'mask' as const,
  ...encodeGeneralImagePixels(size.width, size.height, brush)! };
const atlas: PartAtlas = {
  workingSize: size, nativeSize: size, getMask: () => region,
  isReliable: () => true, listPicks: () => [1], listParts: () => ['panel'],
};
const scene: LayerProgramWireScene = {
  native: size, working: size, backdrop: 'plain', subject: null, tilt: null, corners: [],
  logoReference: false, upscale: false, generativeEditAvailable: true,
  parts: [{ id: 'panel', pick: 1, label: 'Panel', kind: 'product', reliable: true,
    box: { left: 2500, top: 2500, right: 7500, bottom: 7500 } }],
};
const gemini = { provider: 'gemini', model: 'gemini-nano-banana-2.1',
  executionRevision: 'gemini-image-jpeg-full-frame-auto-v4', maxCostMicrosPerCall: 1_500_000 };
const openai = { provider: 'openai', model: 'gpt-image-1',
  executionRevision: 'openai-image-png-v5', maxCostMicrosPerCall: 1_500_000 };
const gemini2K = { ...gemini, executionRevision: 'gemini-image-jpeg-full-frame-2k-v4' };

it.each([
  { protectedPart: false, laterWords: false },
  { protectedPart: true, laterWords: false },
  { protectedPart: false, laterWords: true },
])('retains the local draft and offers a priced override only for eligible scope and the last typed request ($protectedPart, $laterWords)', async ({ protectedPart, laterWords }) => {
  const priced = !protectedPart && !laterWords;
  const needsPaidPatch = vi.spyOn(paidPatchCompetition, 'measuredRemovalNeedsPaidPatch').mockReturnValue(true);
  onTestFinished(() => needsPaidPatch.mockRestore());
  const runFlow = flowModule.runLayerProgramFlow;
  const flowSpy = vi.spyOn(flowModule, 'runLayerProgramFlow').mockImplementation(input =>
    runFlow({ ...input, competitionConfig: { enabledKinds: { removal: false } } }));
  onTestFinished(() => flowSpy.mockRestore());
  const marked = photo.slice();
  const plate = new Uint8Array(region.length);
  for (let y = 0; y < size.height; y++) for (let x = 0; x < size.width; x++) {
    const at = y * size.width + x;
    const tone = 145 + Math.round(30 * Math.sin(y / 4));
    marked.set(region[at] ? [16, 28, 29, 255] : [tone, tone, tone, 255], at * 4);
    if (x >= 16 && x < 29 && y >= 15 && y < 32) plate[at] = 255;
  }
  const source = { ...original, ...encodeGeneralImagePixels(size.width, size.height, marked)! };
  const sceneModel = buildTier0SceneModel({ pixels: source, nativeSize: size, documentRevision: 'clean-source-test',
    tools: { segmentText: async () => [] } })!;
  const plateBox = protectedPart ? { x: 16, y: 15, width: 13, height: 17 } : { x: 10, y: 10, width: 28, height: 28 };
  if (!protectedPart) {
    for (let y = plateBox.y; y < plateBox.y + plateBox.height; y++) {
      plate.fill(255, y * size.width + plateBox.x, y * size.width + plateBox.x + plateBox.width);
    }
  }
  const surface = analyzePartSurface({ ...size, data: marked }, plate, plateBox);
  sceneModel.registerPart({ name: 'covered-part', kind: protectedPart ? 'label' : 'product',
    label: protectedPart ? 'Serial plate' : 'Product', tier: 1,
    confidence: 0.95, scoreKind: 'predicted-iou', provenance: 'tier1-sam',
    coverage: plateBox.width * plateBox.height / plate.length, bounds: buildScenePartBounds(plateBox, size, size),
    surface: protectedPart ? surface : { ...surface, kind: 'textured',
      periodicity: { score: 0, axis: 'none', periodPx: null, isPeriodic: false } },
    mask: createScenePartMaskHandle({ working: size, native: size, workingAlpha: plate }) });
  sceneModel.registerPart({ name: 'overlay', kind: 'mark', label: 'Sticker', tier: 1,
    confidence: 0.95, scoreKind: 'predicted-iou', provenance: 'tier1-mark-stroke',
    coverage: roi.width * roi.height / region.length, bounds: buildScenePartBounds(roi, size, size),
    surface: analyzePartSurface({ ...size, data: marked }, region, roi), markCore: region,
    mask: createScenePartMaskHandle({ working: size, native: size, workingAlpha: region }) });
  const sourceFactory = vi.spyOn(workerSources, 'createGeneralImageProgramWorkerSources').mockImplementation((_worker, ports) =>
    (src, crop, alpha, ring) => {
      if ('generative' in src) return ports.dispatchGenerativeSource({
        prompt: src.generative.prompt, refs: [], rgbCrop: crop, alpha, ring, cropOnly: true, patchKind: 'remove',
      }, null);
      const data = crop.data.slice();
      for (let i = 0; i < alpha.length; i++) {
        if (alpha[i] && marked[((crop.roi.y + Math.floor(i / crop.width)) * size.width + crop.roi.x + i % crop.width) * 4] === 16) {
          data.set([64, 64, 64, 255], i * 4);
        }
      }
      return { ...crop, data };
    });
  onTestFinished(() => sourceFactory.mockRestore());
  const goal = 'Remove the sticker.';
  const propose = vi.fn<GeneralImageWorkerPort['propose']>(async request => request.layerProgram?.mode === 'plan'
    ? generalImageTestTurn(request, {
        kind: 'layer-program-plan', intent: [{ id: 'edit', layerId: 'mark', say: goal }], queries: [], reframe: null,
        pre: [{ id: 'mark', kind: 'patch', where: { part: 'overlay' }, detail: 'none',
          source: { op: 'remove-mark', params: { left: 2500, top: 2500, right: 7500, bottom: 7500 } } }],
        post: [], summary: goal,
      })
    : generalImageTestTurn(request, { kind: 'layer-program-review', findings: [], summary: 'Reviewed local draft.' }));
  const publish = vi.fn();
  const imageEdit = vi.fn<GeneralImageWorkerPort['imageEdit']>(async () => {
    throw new GeneralImageImageServiceError('billing', 'notSent', undefined, 'allowance-insufficient');
  });
  const controller = createGeneralImageTaskController({
    status: async () => ({ ...candidateFixtureStatus, imageService: gemini, layerCandidateRanking: true }),
    propose, imageEdit, experiment: vi.fn(), cancel: vi.fn(),
  }, { capture: vi.fn(), publish }, {
    layerProgramHooks: {
      buildSceneAndAtlas: () => ({ scene: { ...scene, markRemoval: true, parts: [...scene.parts,
        { id: 'overlay', label: 'Sticker', pick: 2, kind: 'mark', reliable: true,
          box: { left: 2500, top: 2500, right: 7500, bottom: 7500 } }],
      }, atlas: sceneModel.toPartAtlas(), sceneModel }),
      resolveMatte: (where, protect, atlas, grid, context) =>
        resolveMatte(where, protect, atlas, grid, { ...context, confirmedQuery: true }),
      review: async () => ({ state: 'clean', doubts: [] }),
    },
  });
  onTestFinished(() => controller.dispose());
  await controller.start({ goal, assets: [source], binding: { documentId: 'doc', revision: 1, generation: 1 },
    sourceKey: 'photo', sharePreviews: true, requireInitialPlan: true, maxImageCostMicros: 2_000_000, maxModelCostMicros: 5_000_000,
    ...(laterWords ? { lastTyped: () => 'Make it brighter' } : {}) });
  const held = controller.getSnapshot();
  expect(imageEdit).not.toHaveBeenCalled();
  expect(held.notice, JSON.stringify({ phase: held.phase, summary: held.summary, error: held.error, journal: held.journal.map(row => row.summary) }))
    .toMatchObject({ kind: 'needs-clean-source', imageBoundMicros: priced ? 150_000 : 0 });
  expect(held.selectedCandidateId).not.toBeNull();
  expect(held.journal.some(row => row.summary.includes('reached=1 classP=0 classE=0 classH=1'))).toBe(true);
  expect(held.imageReceipts ?? []).toHaveLength(0);
  expect(held.imageHeldMicros).toBe(0);
  expect(held.imageCostMicros).toBe(0);
  expect(held.modelCalls).toBe(1);
  expect(publish).not.toHaveBeenCalled();
  if (!priced) {
    await controller.correct(GENERAL_IMAGE_FEASIBILITY_COPY.override);
    expect(imageEdit).not.toHaveBeenCalled();
    return;
  }

  imageEdit.mockImplementationOnce(async request => {
    expect(request).toMatchObject({ cropOnly: true, maxCostMicros: 150_000 });
    expect(controller.getSnapshot().imageHeldMicros).toBe(150_000);
    throw new GeneralImageImageServiceError('billing', 'notSent', undefined, 'allowance-insufficient');
  });
  await controller.correct(GENERAL_IMAGE_FEASIBILITY_COPY.override);
  expect(imageEdit).toHaveBeenCalledOnce();
  expect(publish).not.toHaveBeenCalled();
  await controller.correct(GENERAL_IMAGE_FEASIBILITY_COPY.override);
  expect(imageEdit).toHaveBeenCalledOnce();
});

function plan(request: GeneralImageModelRequest, source: Source = { fill: [16, 36, 75] }) {
  return generalImageTestTurn(request, {
    kind: 'layer-program-plan', intent: [{ id: 'edit', layerId: 'panel', say: request.goal }],
    queries: [], pre: [{ id: 'panel', kind: 'patch', where: { pick: 1 }, source, detail: 'none' }],
    reframe: null, post: [], summary: request.goal,
  });
}

function fixture(imageService = gemini) {
  const propose = vi.fn<GeneralImageWorkerPort['propose']>(async request => request.layerProgram?.mode === 'review'
    ? generalImageTestTurn(request, { kind: 'layer-program-review', findings: [], summary: 'Done.' })
    : plan(request));
  const imageEdit = vi.fn<GeneralImageWorkerPort['imageEdit']>();
  const publish = vi.fn();
  const controller = createGeneralImageTaskController({
    status: async () => ({ ...candidateFixtureStatus, imageService }),
    propose, imageEdit, experiment: vi.fn(), cancel: vi.fn(),
  }, { capture: vi.fn(), publish }, {
    layerProgramHooks: { buildSceneAndAtlas: () => ({ atlas, scene }) },
  });
  onTestFinished(() => controller.dispose());
  const start = (input: Partial<GeneralImageTaskInput> = {}) => controller.start({
    goal: 'Recolor the panel navy.', assets: [original],
    binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: 'photo',
    sharePreviews: true, requireInitialPlan: true, maxImageCostMicros: 2_000_000, maxModelCostMicros: 5_000_000,
    ...input,
  });
  return { controller, propose, imageEdit, publish, start };
}

it.each([
  { goal: 'Remove this sticker', scope: 'brush' },
  { goal: 'Recolor locker navy', scope: 'none' },
  { goal: 'Recolor the selected panel navy', scope: 'canonical' },
  { goal: 'Add a little contrast to the panel', scope: 'brush' },
  { goal: 'Add 2.5% saturation across the panel', scope: 'none' },
] as const)('delivers the same first local draft with image services on or off ($goal)', async ({ goal, scope }) => {
  const assetScope = scope === 'brush' ? { assets: [original, mask], areaEdit: true, areaOrigin: 'person' as const }
    : scope === 'canonical' ? { canonicalRegionKey: 'panel' } : {};
  async function firstDraft(maxImageCostMicros: number) {
    const { controller, start, propose, imageEdit, publish } = fixture();
    propose.mockImplementationOnce(async request => plan(request, !request.layerProgram?.refusedRungs.includes('source:generative')
      ? { generative: { prompt: goal, refs: [] } } : undefined));
    const started = performance.now();
    let firstDraftMs: number | undefined;
    const unsubscribe = controller.subscribe(() => {
      if (controller.getSnapshot().selectedCandidateId) firstDraftMs ??= performance.now() - started;
    });
    try {
      await start({ goal, ...assetScope, maxImageCostMicros });
    } finally {
      unsubscribe();
    }
    const view = controller.getSnapshot();
    const request = propose.mock.calls[0]![0];
    expect(request.layerProgram).toMatchObject({ mode: 'plan', refusedRungs: ['source:generative'] });
    expect(request.imageServicesAllowed).toBe(maxImageCostMicros > 0);
    expect(imageEdit).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
    expect(view.imageHeldMicros).toBe(0);
    expect(view.layerProgram?.attempts.filter(attempt => attempt.sourceKind === 'source:generative')).toEqual([]);
    const draft = view.candidates.find(candidate => candidate.id === view.selectedCandidateId);
    expect(draft?.pixels, view.summary).toBeDefined();
    expect(firstDraftMs).toBeLessThan(3000);
    return { pixels: draft!.pixels.rgbaBase64, firstDraftMs: Math.round(firstDraftMs!) };
  }
  const enabled = await firstDraft(2_000_000);
  const disabled = await firstDraft(0);
  expect(enabled.pixels).toBe(disabled.pixels);
  console.info(`Turn 1 ${scope}: reached=2 triggered=2 adversarialRejected=1 paidCalls=0 sourceUnavailable=0 firstDraftMs=${enabled.firstDraftMs}/${disabled.firstDraftMs} (on/off)`);
});

it.each(['Add brass numbers 42', 'Insert two ceramic handles on the panel'])('admits explicit synthesis on the first plan (%s)', async goal => {
  const { controller, start, propose, imageEdit, publish } = fixture();
  propose.mockImplementationOnce(async request => {
    expect(request.layerProgram?.refusedRungs).not.toContain('source:generative');
    expect(request.imageServicesAllowed).toBe(true);
    return plan(request, { generative: { prompt: goal, refs: [] } });
  });
  imageEdit.mockResolvedValue({
    pixels: encodeGeneralImagePixels(size.width, size.height, new Uint8Array(photo.length).fill(255))!,
    chargedMicros: 50_000, costStatus: 'actual', measurements: {}, summary: 'Generated the requested object.',
  });
  await start({ goal });
  expect(imageEdit).toHaveBeenCalledOnce();
  expect(imageEdit.mock.calls[0]![0]).toMatchObject({ imageService: gemini, maxCostMicros: 1_500_000 });
  expect(controller.getSnapshot().layerProgram?.attempts.filter(attempt => attempt.outcome === 'refused')).toEqual([]);
  expect(publish).not.toHaveBeenCalled();
});

it.each([
  { request: 'Recolor the panel navy.', reply: 'Use the image model to add brass numbers', admitted: true },
  { request: 'Use the image model to recolor the panel navy.', reply: 'make it slightly brighter', admitted: false },
])('reads only the latest reply of a post-Keep follow-up for synthesis admission ($reply)', async ({ request: previous, reply, admitted }) => {
  const { start, propose, imageEdit } = fixture();
  let refusedRungs: readonly string[] | undefined;
  propose.mockImplementationOnce(async request => {
    refusedRungs = request.layerProgram?.refusedRungs;
    // The follow-up goal spans several lines; the planner answers with the reply as its one-line intent.
    return plan({ ...request, goal: reply }, admitted ? { generative: { prompt: reply, refs: [] } } : undefined);
  });
  imageEdit.mockResolvedValue({
    pixels: encodeGeneralImagePixels(size.width, size.height, new Uint8Array(photo.length).fill(255))!,
    chargedMicros: 50_000, costStatus: 'actual', measurements: {}, summary: 'Generated the requested object.',
  });
  await start({ goal: generalImageFollowupGoal(previous, reply, false), lastTyped: () => reply });
  if (admitted) {
    expect(refusedRungs).not.toContain('source:generative');
    expect(imageEdit).toHaveBeenCalledOnce();
  } else {
    expect(refusedRungs).toContain('source:generative');
    expect(imageEdit).not.toHaveBeenCalled();
  }
});

it.each([
  { service: gemini, ceiling: 150_000, admitted: 13 },
  { service: openai, ceiling: 150_000, admitted: 13 },
  { service: gemini2K, ceiling: 200_000, admitted: 10 },
])('holds only the regional bound through dispatchGenerativeSource ($service.executionRevision)', async ({ service, ceiling, admitted }) => {
  const ledgerFactory = vi.spyOn(spendLedger, 'createGeneralImageSpendLedger');
  const sourceFactory = vi.spyOn(workerSources, 'createGeneralImageProgramWorkerSources');
  onTestFinished(() => {
    ledgerFactory.mockRestore();
    sourceFactory.mockRestore();
  });
  const { controller, propose, imageEdit, start } = fixture(service);
  let completed = false;
  propose.mockImplementationOnce(async request => {
    const ledger = ledgerFactory.mock.results[0]!.value as ReturnType<typeof spendLedger.createGeneralImageSpendLedger>;
    const { dispatchGenerativeSource } = sourceFactory.mock.calls[0]![1];
    const rgbCrop: RgbCrop = { width: roi.width, height: roi.height, roi, data: new Uint8Array(roi.width * roi.height * 4) };
    const alpha = new Uint8Array(roi.width * roi.height).fill(255);
    const edit = { prompt: 'Continue the surface through the mark.', refs: [], rgbCrop, alpha, ring: new Uint8Array(alpha.length) };
    const crop = { ...edit, cropOnly: true as const };
    imageEdit.mockImplementation(async input => {
      expect(parseGeneralImageServiceRequest(input)).toEqual(input);
      expect(controller.getSnapshot().imageHeldMicros).toBe(input.maxCostMicros);
      expect(input.imageService).toEqual(service);
      if (input.maxCostMicros < 100_000) {
        throw new GeneralImageImageServiceError('billing', 'notSent', undefined, 'allowance-insufficient');
      }
      return { pixels, chargedMicros: input.maxCostMicros, costStatus: 'upper-bound', measurements: {}, summary: 'Offline crop.' };
    });
    for (let index = 0; index < admitted; index++) {
      // Exercise the task budget across turns while preserving the one-call per-turn limit.
      ledger.startTurn(1);
      await expect(dispatchGenerativeSource(crop, null)).resolves.toMatchObject({ width: roi.width, height: roi.height });
      expect(imageEdit.mock.lastCall?.[0].maxCostMicros).toBe(ceiling);
    }
    ledger.startTurn(1);
    await expect(dispatchGenerativeSource(crop, null)).rejects.toMatchObject({ sourceKind: 'source:generative' });
    ledger.startTurn(1);
    const calls = imageEdit.mock.calls.length;
    await expect(dispatchGenerativeSource(edit, null)).rejects.toMatchObject({ sourceKind: 'source:generative' });
    expect(imageEdit).toHaveBeenCalledTimes(calls);
    const receipts = controller.getSnapshot().imageReceipts;
    expect(receipts?.map(receipt => receipt.reservedMicros)).toEqual(Array.from({ length: admitted }, () => ceiling));
    expect(controller.getSnapshot().imageCostMicros).toBe(admitted * ceiling);
    expect(imageEdit.mock.calls.every(([input]) => input.cropOnly && input.quality === (service === gemini2K ? undefined : 'low'))).toBe(true);
    console.info(`dispatchGenerativeSource ${service.provider}/${ceiling}: reached=${admitted + 2} triggered=${admitted} adversarialRejected=2`);
    completed = true;
    return plan(request);
  });
  await start();
  expect(completed, controller.getSnapshot().error ?? controller.getSnapshot().summary).toBe(true);
  expect(imageEdit.mock.calls.length).toBe(admitted + Number(ceiling === 150_000));
});

it('sends surgicalCheckpoint for crop-only surgical-repair while keeping source pinned to workingSource', async () => {
  const sourceFactory = vi.spyOn(workerSources, 'createGeneralImageProgramWorkerSources');
  onTestFinished(() => { sourceFactory.mockRestore(); });
  const { controller, propose, imageEdit, start } = fixture(gemini);
  let verified = false;
  propose.mockImplementationOnce(async request => {
    const { dispatchGenerativeSource } = sourceFactory.mock.calls[0]![1];
    const checkpointData = new Uint8Array(photo.length);
    for (let i = 0; i < checkpointData.length; i += 4) checkpointData.set([120, 125, 130, 255], i);
    const checkpointRaster = { width: size.width, height: size.height, data: checkpointData };
    const rgbCrop: RgbCrop = { width: roi.width, height: roi.height, roi, data: new Uint8Array(roi.width * roi.height * 4) };
    const alpha = new Uint8Array(roi.width * roi.height);
    alpha[0] = 255;
    imageEdit.mockImplementationOnce(async input => {
      expect(parseGeneralImageServiceRequest(input)).toEqual(input);
      expect(input.source.rgbaBase64).toBe(pixels.rgbaBase64);
      expect(input.patchKind).toBe('surgical-repair');
      expect(input.cropOnly).toBe(true);
      expect(input.surgicalCheckpoint).toBeDefined();
      const expectedCheckpoint = encodeGeneralImagePixels(size.width, size.height, checkpointData)!;
      expect(input.surgicalCheckpoint).toEqual(expectedCheckpoint);
      // Return edited pixel inside alpha and unchanged checkpoint outside; pixel lock must preserve checkpoint surround.
      const returned = checkpointData.slice();
      returned.set([40, 42, 44, 255], (roi.y * size.width + roi.x) * 4);
      return {
        pixels: encodeGeneralImagePixels(size.width, size.height, returned)!,
        chargedMicros: 40_000, costStatus: 'actual', measurements: {}, summary: 'Surgical crop.',
      };
    });
    const out = await dispatchGenerativeSource({
      prompt: 'Repair the measured damage.',
      refs: [],
      cropOnly: true,
      patchKind: 'surgical-repair',
      rgbCrop,
      alpha,
      ring: new Uint8Array(alpha.length),
    }, null, checkpointRaster);
    expect(Array.from(out.data.subarray(0, 4))).toEqual([40, 42, 44, 255]);
    // Pixel (1,0) outside alpha must keep checkpoint RGB [120,125,130], not raw workingSource [180,180,180].
    expect(Array.from(out.data.subarray(4, 8))).toEqual([120, 125, 130, 255]);
    verified = true;
    return plan(request);
  });
  await start();
  expect(verified, controller.getSnapshot().error ?? controller.getSnapshot().summary).toBe(true);
  expect(imageEdit).toHaveBeenCalledOnce();
});

it('gives the screen a turn to paint a staged draft before its checks run, and runs straight through without one', async () => {
  const run = async (yieldAfterDraft?: () => Promise<unknown>) => {
    const events: string[] = [];
    const propose = vi.fn<GeneralImageWorkerPort['propose']>(async request => request.layerProgram?.mode === 'review'
      ? generalImageTestTurn(request, { kind: 'layer-program-review', findings: [], summary: 'Done.' })
      : plan(request));
    const controller = createGeneralImageTaskController({
      status: async () => ({ ...candidateFixtureStatus, imageService: null }),
      propose, imageEdit: vi.fn(), experiment: vi.fn(), cancel: vi.fn(),
    }, { capture: vi.fn(), publish: vi.fn() }, {
      layerProgramHooks: {
        buildSceneAndAtlas: () => ({ atlas, scene }),
        review: async () => { events.push('review'); return { state: 'clean', doubts: [] }; },
      },
      ...(yieldAfterDraft ? { yieldAfterDraft: async () => {
        events.push(controller.getSnapshot().selectedCandidateId ? 'yield with draft on the photo' : 'yield without a draft');
        await yieldAfterDraft();
      } } : {}),
    });
    onTestFinished(() => controller.dispose());
    await controller.start({ goal: 'Recolor the panel navy.', assets: [original], binding: { documentId: 'doc', revision: 1, generation: 1 },
      sourceKey: 'photo', sharePreviews: true, requireInitialPlan: true, maxImageCostMicros: 0, maxModelCostMicros: 5_000_000 });
    const view = controller.getSnapshot();
    return { events, pixels: view.candidates.find(candidate => candidate.id === view.selectedCandidateId)?.pixels.rgbaBase64 };
  };
  const turn = vi.fn(() => new Promise<void>(resolve => setTimeout(resolve, 0)));
  const screen = await run(turn);
  expect(turn).toHaveBeenCalledOnce();
  expect(screen.events[0]).toBe('yield with draft on the photo');
  expect(screen.events.indexOf('yield with draft on the photo')).toBeLessThan(screen.events.indexOf('review'));
  // The turn only reorders when the page may paint: the draft is the same bytes as a run without it.
  const batch = await run();
  expect(batch.events).not.toContain('yield with draft on the photo');
  expect(screen.pixels).toBeDefined();
  expect(screen.pixels).toBe(batch.pixels);
});

it('keeps the early draft during deferred pairwise ranking with one publish and no second arrival', async () => {
  const width = 120;
  const height = 96;
  const truth = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const v = (y % 10) < 4 ? 195 : 85;
    for (let x = 0; x < width; x += 1) {
      const o = (y * width + x) * 4;
      truth[o] = v; truth[o + 1] = v; truth[o + 2] = v; truth[o + 3] = 255;
    }
  }
  const sourceData = truth.slice();
  const markMask = new Uint8Array(width * height);
  const brokenFull = truth.slice();
  const continuedFull = truth.slice();
  for (let y = 34; y < 58; y += 1) {
    for (let x = 44; x < 68; x += 1) {
      markMask[y * width + x] = 255;
      const offset = (y * width + x) * 4;
      sourceData.set([225, 28, 32, 255], offset);
      const shifted = ((y + 2) * width + x) * 4;
      brokenFull.set(truth.subarray(shifted, shifted + 3), offset);
      if (x >= 52 && x < 60) {
        continuedFull.fill(truth[offset]! + ((x + y) % 2 ? 12 : -12), offset, offset + 3);
      }
    }
  }
  const sourceAsset = {
    id: 'source', name: 'Striped', role: 'source' as const,
    ...encodeGeneralImagePixels(width, height, sourceData)!,
  };
  const stripedAtlas: PartAtlas = {
    workingSize: { width, height }, nativeSize: { width, height },
    getMask: () => markMask, isReliable: () => true, listPicks: () => [1], listParts: () => ['mark'],
  };
  const stripedScene: LayerProgramWireScene = {
    native: { width, height }, working: { width, height }, backdrop: 'plain', subject: null, tilt: null, corners: [],
    logoReference: false, upscale: false, inpaintDonorAvailable: true, markRemoval: true,
    parts: [{ id: 'mark', pick: 1, label: 'Red mark', kind: 'mark', reliable: true,
      box: { left: 3667, top: 3542, right: 5667, bottom: 6042 } }],
  };
  let rankEntered!: () => void;
  let releaseRank!: () => void;
  const rankStarted = new Promise<void>(resolve => { rankEntered = resolve; });
  const rankGate = new Promise<void>(resolve => { releaseRank = resolve; });
  const propose = vi.fn<GeneralImageWorkerPort['propose']>(async request => {
    if (request.layerProgram?.mode === 'plan') {
      return generalImageTestTurn(request, {
        kind: 'layer-program-plan', intent: [{ id: 'edit', layerId: 'mark', say: 'Remove the red mark.' }],
        queries: [], pre: [{ id: 'mark', kind: 'patch', where: { pick: 1 },
          source: { op: 'remove-mark', params: { left: 3667, top: 3542, right: 5667, bottom: 6042 } }, detail: 'none' }],
        reframe: null, post: [], summary: 'Remove the red mark.',
      });
    }
    if (request.layerProgram?.mode === 'review' && request.layerProgram.review?.candidateLabels) {
      rankEntered();
      await rankGate;
      return generalImageTestTurn(request, {
        kind: 'layer-program-rank',
        decision: { winner: 'B', ranking: ['B', 'A'], reason: 'Swap to challenger.', defectBox: null },
      });
    }
    return generalImageTestTurn(request, { kind: 'layer-program-review', findings: [], summary: 'Clean.' });
  });
  const publish = vi.fn<import('@/lib/automation/generalImage/types').GeneralImageCanvasPort['publish']>(async input => ({
    status: 'published' as const,
    historyEntryId: 'hist-1',
    layerId: 'layer-1',
    form: input.form,
    binding: { ...input.binding, revision: input.binding.revision + 1 },
    sourceKey: 'photo-2',
  }));
  const sliceFull = (full: Uint8Array, crop: RgbCrop): RgbCrop => {
    const out = new Uint8Array(crop.width * crop.height * 4);
    for (let ry = 0; ry < crop.height; ry += 1) {
      const srcOff = ((crop.roi.y + ry) * width + crop.roi.x) * 4;
      out.set(full.subarray(srcOff, srcOff + crop.width * 4), ry * crop.width * 4);
    }
    return { ...crop, data: out };
  };
  const controller = createGeneralImageTaskController({
    status: async () => ({ ...candidateFixtureStatus, imageService: null, layerCandidateRanking: true }),
    propose, imageEdit: vi.fn(), experiment: vi.fn(), cancel: vi.fn(),
  }, { capture: vi.fn(), publish }, {
    layerProgramHooks: {
      buildSceneAndAtlas: () => ({ atlas: stripedAtlas, scene: stripedScene }),
      runSource: (src, crop) => sliceFull('inpaint' in src && src.inpaint === 'donor' ? continuedFull : brokenFull, crop),
    },
  });
  onTestFinished(() => controller.dispose());
  const runPromise = controller.start({
    goal: 'Remove the red mark.', assets: [sourceAsset],
    binding: { documentId: 'doc', revision: 1, generation: 1 },
    sourceKey: 'photo', sharePreviews: true, requireInitialPlan: true,
    maxImageCostMicros: 0, maxModelCostMicros: 5_000_000,
  });

  await rankStarted;
  const earlySnap = controller.getSnapshot();
  expect(earlySnap.candidates).toHaveLength(1);
  expect(earlySnap.selectedCandidateId).toBe(earlySnap.candidates[0]!.id);
  const earlyPixels = earlySnap.candidates[0]!.pixels.rgbaBase64;

  const keepResult = await controller.keep('human');
  releaseRank();
  await runPromise;

  expect(keepResult.status).toBe('published');
  expect(publish).toHaveBeenCalledTimes(1);
  const finalSnap = controller.getSnapshot();
  expect(finalSnap.phase).toBe('published');
  expect(finalSnap.candidates).toHaveLength(1);
  expect(finalSnap.candidates[0]!.pixels.rgbaBase64).toBe(earlyPixels);
});

describe('generalImageProgramTask.followLock', () => {
  // A 6 x 1 crop at (1, 1) of an 8 x 2 photo: written | may follow, changed | may follow, unchanged | protected | neither, changed | idle
  const crop = { width: 6, height: 1, roi: { x: 1, y: 1, width: 6, height: 1 } }, stage = { width: 8, height: 2 };
  const write = Uint8Array.from([255, 0, 0, 0, 0, 0]), follow = Uint8Array.from([0, 255, 255, 0, 0, 0]);
  const photo = (tones: readonly number[]) => { const data = new Uint8Array(64).fill(90); tones.forEach((tone, i) => data.fill(tone, (9 + i) * 4, (9 + i) * 4 + 3)); return data; };
  const before = photo([90, 90, 90, 90, 90, 90]), pixels = (tones: readonly number[]) => encodeGeneralImagePixels(8, 2, photo(tones))!;

  it('the lock opens only for an allowed pixel the composition really changed', () => {
    expect([...followedWriteArea(write, follow, crop, before, pixels([140, 140, 90, 140, 140, 90]))!]).toEqual([255, 255, 0, 0, 0, 0]);
    expect([...write], 'the write area itself is not edited').toEqual([255, 0, 0, 0, 0, 0]);
  });

  it('the write area stays as it was when nothing may be or was followed, or the grids differ', () => {
    expect(followedWriteArea(write, undefined, crop, before, pixels([140, 140, 90, 140, 140, 90]))).toBeUndefined();
    expect(followedWriteArea(write, follow, crop, before, pixels([140, 90, 90, 90, 90, 90]))).toBeUndefined();
    expect(followedWriteArea(write, follow, crop, before, encodeGeneralImagePixels(3, 2, new Uint8Array(24))!)).toBeUndefined();
  });

  it('labels the crop on the photo, with protection over everything and the paste area over the sent mask', () => {
    const zone = { core: write, protect: Uint8Array.from([0, 0, 0, 255, 0, 0]), follow: Uint8Array.from([0, 255, 255, 255, 0, 0]) };
    const of = (value: ReturnType<typeof encodeCropPasteZone>) => [...pasteZoneLabels(value as GeneralImagePasteZone)].slice(8);
    expect(of(encodeCropPasteZone(zone, write, crop, stage, { pasteZone: true }))).toEqual([0, 5, 8, 8, 2, 0, 0, 0]);
    expect(of(encodeCropPasteZone({ ...zone, paste: Uint8Array.from([255, 255, 0, 255, 0, 0]) }, write, crop, stage, { pasteZone: true }))).toEqual([0, 5, 4, 8, 2, 0, 0, 0]);
    // A measured shadow is written like the rest of the area and marked as such; protection and the write area still rule.
    const shadow = Uint8Array.from([0, 255, 255, 255, 0, 0]);
    expect(of(encodeCropPasteZone({ ...zone, shadow, paste: Uint8Array.from([255, 255, 0, 255, 0, 0]) }, write, crop, stage, { pasteZone: true }))).toEqual([0, 5, 12, 8, 2, 0, 0, 0]);
  });

  it('says so when the zone is over the cap, instead of sending half of it', () => {
    const width = 2 * PASTE_ZONE_MAX_RUNS + 2, every = Uint8Array.from({ length: width }, (_, i) => i % 2 ? 255 : 0), none = new Uint8Array(width);
    expect(encodeCropPasteZone({ core: none, protect: none }, every, { width, height: 1, roi: { x: 0, y: 0, width, height: 1 } }, { width, height: 1 }, { pasteZone: true })).toBe(PASTE_ZONE_TOO_COMPLEX);
  });

  it('is not sent to a worker that does not announce it, which would refuse the whole request', () => {
    const zone = { core: write, protect: new Uint8Array(6) };
    for (const worker of [{}, null]) expect(encodeCropPasteZone(zone, write, crop, stage, worker)).toBeNull();
    expect(encodeCropPasteZone(undefined, write, crop, stage, { pasteZone: true })).toBeNull();
  });
});

describe('generalImageProgramTask.pasteZone', () => {
  const rgba = new Uint8Array(6 * 4 * 4);
  for (const i of [7, 8]) rgba.fill(255, i * 4, i * 4 + 4);
  const mask: GeneralImageAsset = { id: 'mask', name: 'Mask', role: 'mask', ...encodeGeneralImagePixels(6, 4, rgba)! };
  const crop = { width: 4, roi: { x: 1, y: 1, width: 4, height: 2 } };
  const open = (asset: GeneralImageAsset) => {
    const data = decodeGeneralImagePixels(asset)!;
    return Array.from({ length: 24 }, (_, i) => i).filter(i => data[i * 4 + 3]);
  };

  it('locks a delivered reply to its paste-back area: wider than the sent mask, and without a left-out part', () => {
    const paste = Uint8Array.from([0, 255, 255, 0, 0, 255, 0, 0]);
    const lock = pasteBackLockMask(mask, rgba, paste, crop, true);
    expect(open(lock.asset)).toEqual([8, 9, 14]);
    expect(lock.rgba).toEqual(decodeGeneralImagePixels(lock.asset));
    // The soft zone did not travel with the request, so the worker wrote the sent mask: a wider lock would admit bytes nobody composed.
    expect(open(pasteBackLockMask(mask, rgba, paste, crop, false).asset)).toEqual([8]);
  });

  it('keeps the sent mask itself when there is no separate paste-back area', () => {
    expect(pasteBackLockMask(mask, rgba, undefined, crop, true)).toEqual({ asset: mask, rgba });
  });
});

describe('generalImageProgramTask.referencePreview', () => {
// ag-refplanner (live0430 R06): "Make this mailbox the same bronze colour as the post in the reference photo." The planner
// said the reference was not available to it. Plan and repair turns now carry the attached, approved reference photo.
// Synthetic pixels only: a grey box on a light ground, and a flat bronze square as the reference.
const size = { width: 64, height: 64 };
const photo = new Uint8Array(size.width * size.height * 4);
const boxMask = new Uint8Array(size.width * size.height);
for (let y = 0; y < size.height; y++) for (let x = 0; x < size.width; x++) {
  const inBox = x >= 16 && x < 48 && y >= 16 && y < 48;
  photo.set(inBox ? [120, 120, 120, 255] : [235, 235, 235, 255], (y * size.width + x) * 4);
  if (inBox) boxMask[y * size.width + x] = 255;
}
const boxBox = { left: 2500, top: 2500, right: 7500, bottom: 7500 };
const bronze = new Uint8Array(40 * 40 * 4);
for (let i = 0; i < bronze.length; i += 4) bronze.set([140, 100, 55, 255], i);
const source: GeneralImageAsset = { id: 'source', name: 'Product', role: 'source', ...encodeGeneralImagePixels(size.width, size.height, photo)! };
const reference: GeneralImageAsset = { id: 'reference-1', name: 'Post', role: 'reference', ...encodeGeneralImagePixels(40, 40, bronze)! };
const scene: LayerProgramWireScene = {
  native: size, working: size, backdrop: 'plain', subject: null, tilt: null, corners: [], logoReference: false, upscale: false,
  parts: [{ pick: 2, id: 'box', kind: 'object', label: 'Mailbox', box: boxBox, reliable: true }],
};
const atlas: PartAtlas = {
  workingSize: size, nativeSize: size, getMask: () => boxMask,
  isReliable: () => true, listPicks: () => [2], listParts: () => ['box'],
};
const goal = 'Make this mailbox the same bronze colour as the post in the reference photo.';

type Cell = Readonly<{ withReference: boolean; approved?: boolean; sharePreviews?: boolean }>;

/** One task: plan, a review doubt that opens one repair turn, then cannot-meet. Returns the planner requests by mode. */
async function run(cell: Cell) {
  const propose = vi.fn<GeneralImageWorkerPort['propose']>(async request => generalImageTestTurn(request,
    request.layerProgram?.mode === 'repair'
      ? { kind: 'layer-program-cannot-meet', layerId: 'tint', reason: 'Colour match is unavailable.', deliverBestDraft: true, summary: 'Incomplete.' }
      : {
          kind: 'layer-program-plan', intent: [{ id: 'i-tint', say: 'Paint the mailbox bronze.', layerId: 'tint' }], queries: [],
          pre: [{ id: 'tint', kind: 'patch', where: { pick: 2 }, source: { fill: [140, 100, 55] }, detail: 'none' }],
          reframe: null, post: [], summary: 'Paint the mailbox bronze.',
        }));
  let ids = 0;
  const controller = createGeneralImageTaskController({
    status: async () => ({ ...candidateFixtureStatus, layerProgram: true }),
    propose, experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(async () => {}),
  }, { capture: vi.fn(async () => null), publish: vi.fn() }, {
    now: () => 1_000_000, createTaskId: () => `task-ref-${++ids}`,
    layerProgramHooks: {
      buildSceneAndAtlas: () => ({ scene, atlas }),
      review: async () => ({ state: 'look', doubts: [{
        layerId: 'tint', primitive: 'intent', about: 'intent', box: null, from: 'review', gating: true, note: 'The colour is too yellow.',
      }] }),
    },
  });
  onTestFinished(() => controller.dispose());
  await controller.start({
    goal, assets: cell.withReference ? [source, reference] : [source],
    ...(cell.withReference && cell.approved !== false
      ? { approvedImageReferences: [{ assetId: reference.id, purpose: GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE, disclosed: true as const }] }
      : {}),
    binding: { documentId: 'doc-1', revision: 1, generation: 1 }, sourceKey: 'src-key-1',
    sharePreviews: cell.sharePreviews ?? true, maxImageCostMicros: 0, maxModelCostMicros: 400_000,
  });
  const requests = propose.mock.calls.map(call => structuredClone(call[0]));
  const of = (mode: string) => requests.filter(request => request.layerProgram?.mode === mode);
  const snapshot = controller.getSnapshot();
  return { plans: of('plan'), repairs: of('repair'), summary: snapshot.summary, receipts: snapshot.modelReceipts };
}

const digest = (request: GeneralImageModelRequest | undefined) =>
  request === undefined ? 'absent' : createHash('sha256').update(JSON.stringify(request)).digest('hex').slice(0, 16);
const previewIds = (request: GeneralImageModelRequest) => request.previews.map(preview => `${preview.role}:${preview.assetId}`);

describe('planner reference preview', () => {
  it('shows the planner the attached, approved reference on plan and repair turns, right after the source', async () => {
    const { plans, repairs, summary } = await run({ withReference: true });
    expect(plans, summary).toHaveLength(1);
    expect(repairs, summary).toHaveLength(1);
    for (const request of [plans[0]!, repairs[0]!]) {
      const ids = previewIds(request);
      console.info(`refplanner ${request.layerProgram!.mode}: previews=${JSON.stringify(ids)}`);
      expect(ids[0]).toBe('source:source');
      expect(ids[1]).toBe('reference:reference-1');
      expect(ids.filter(id => id.startsWith('reference:'))).toEqual(['reference:reference-1']);
      const preview = request.previews[1]!;
      expect(Math.max(preview.width, preview.height)).toBeLessThanOrEqual(GENERAL_IMAGE_PREVIEW_EDGE);
      expect(parseGeneralImageModelRequest(request)).not.toBeNull();
      const projected = projectAgyRequest(request);
      const images = projected.promptBlocks.filter(block => block.type === 'image').length;
      const bytes = projected.promptBlocks.reduce((sum, block) => sum + Buffer.byteLength(block.type === 'image' ? block.data : block.text), Buffer.byteLength(projected.systemAppend));
      console.info(`refplanner ${request.layerProgram!.mode} agy projection: images=${images}/${AGY_CLI_MAX_IMAGES} bytes=${bytes}/${12 * 1024 * 1024} refPreviewChars=${preview.dataUrl.length}`);
      expect(images).toBeLessThanOrEqual(AGY_CLI_MAX_IMAGES);
      expect(bytes).toBeLessThan(12 * 1024 * 1024);
    }
    // The same bytes on both turns, so the prompt-cache prefix past the source stays shared.
    expect(repairs[0]!.previews[1]!.dataUrl).toBe(plans[0]!.previews[1]!.dataUrl);
  });

  it('leaves requests byte-identical to main without a reference, without approval, or with previews not shared', async () => {
    const none = await run({ withReference: false });
    const unapproved = await run({ withReference: true, approved: false });
    const unshared = await run({ withReference: true, sharePreviews: false });
    const lines = { none, unapproved, unshared };
    for (const [name, cell] of Object.entries(lines)) {
      console.info(`refplanner identity ${name}: plan=${digest(cell.plans[0])} repair=${digest(cell.repairs[0])} plans=${cell.plans.length} repairs=${cell.repairs.length}`);
      for (const request of [...cell.plans, ...cell.repairs]) expect(request.previews.some(preview => preview.role === 'reference')).toBe(false);
    }
    for (const cell of [none, unapproved, unshared]) {
      expect(cell.receipts.length).toBeGreaterThan(0);
      for (const receipt of cell.receipts) expect('referenceAssetIds' in receipt).toBe(false);
    }
    // Pinned on main at 182993e1e5 (before the change), by running this test there.
    expect(digest(none.plans[0])).toBe(MAIN_NONE_PLAN);
    expect(digest(none.repairs[0])).toBe(MAIN_NONE_REPAIR);
    expect(digest(unapproved.plans[0])).toBe(MAIN_UNAPPROVED_PLAN);
    expect(digest(unapproved.repairs[0])).toBe(MAIN_UNAPPROVED_REPAIR);
    expect(digest(unshared.plans[0])).toBe(MAIN_UNSHARED_PLAN);
    expect(digest(unshared.repairs[0])).toBe(MAIN_UNSHARED_REPAIR);
  });
});

describe('planner reference send is disclosed and recorded (review round 1)', () => {
  it('records the reference sent to the planner in the plan and repair model receipts', async () => {
    const { plans, repairs, receipts, summary } = await run({ withReference: true });
    expect(plans.length + repairs.length, summary).toBe(2);
    const routes = receipts.filter(receipt => receipt.referenceAssetIds !== undefined).map(receipt => `${receipt.route}:${receipt.referenceAssetIds!.join(',')}`);
    console.info(`refplanner receipts: ${JSON.stringify(routes)} of ${receipts.length}`);
    expect(routes).toEqual(['routine:reference-1', 'repair:reference-1']);
    // A stored receipt (e.g. inside a method qualification) round-trips through the exact parser.
    for (const receipt of receipts) expect(parseGeneralImageModelReceipt(JSON.parse(JSON.stringify(receipt)))).toEqual(receipt);
  });

  it('names the approved reference photos on the planner row, not only on the image-service row', () => {
    const base = { plannerLabel: 'Planner model', plannerPaidLimit: null, imageServiceActive: true, serviceLabel: 'Image model' } as const;
    const withRef = describeGeneralImageSendRecipients({ ...base, approvedReferenceNames: ['Post'] });
    const without = describeGeneralImageSendRecipients(base);
    console.info(`refplanner copy: "${withRef.plannerSentence}" / "${without.plannerSentence}"`);
    expect(withRef.plannerSentence).toMatch(/1 reference photo/);
    expect(without.plannerSentence).not.toMatch(/reference/);
    // Words only: the planner sees no photo and no reference.
    expect(withRef.plannerWordsOnlySentence).not.toMatch(/reference/);
    // Off image service: no approval exists, so no reference goes to the planner either.
    expect(describeGeneralImageSendRecipients({ ...base, imageServiceActive: false, approvedReferenceNames: ['Post'] }).plannerSentence).not.toMatch(/reference/);
  });
});

const MAIN_NONE_PLAN = 'a8115fc332fa0d77';
const MAIN_NONE_REPAIR = '9eef6d35014ab317';
const MAIN_UNAPPROVED_PLAN = '4d017906f65bf0da';
const MAIN_UNAPPROVED_REPAIR = '8981918082e48864';
const MAIN_UNSHARED_PLAN = '88226a628a7ccbea';
const MAIN_UNSHARED_REPAIR = 'absent';
});

describe('generalImageProgramTask.regional2k', () => {
  const auto = { provider: 'gemini', executionRevision: 'gemini-image-jpeg-full-frame-auto-v4' };
  function matte(width: number, height: number, box: Readonly<{ x: number; y: number; w: number; h: number }>): Uint8Array {
    const alpha = new Uint8Array(width * height);
    for (let y = box.y; y < box.y + box.h; y++) alpha.fill(255, y * width + box.x, y * width + box.x + box.w);
    return alpha;
  }

  describe('regional 2K step-up for an automatic-size Gemini recipient', () => {
    const large = matte(1300, 1300, { x: 100, y: 100, w: 1100, h: 1100 });
    const small = matte(1300, 1300, { x: 500, y: 500, w: 300, h: 300 });

    it('asks for 2K only when the matte is too large for a native 1K crop and the full 2K reservation fits', () => {
      expect(regionalCallStepsUpTo2K({ imageService: auto, matte: large, width: 1300, height: 1300, ceiling2KMicros: REGIONAL_2K_RESERVATION_MICROS })).toBe(true);
      expect(regionalCallStepsUpTo2K({ imageService: auto, matte: small, width: 1300, height: 1300, ceiling2KMicros: REGIONAL_2K_RESERVATION_MICROS })).toBe(false);
      const edge = (long: number) => regionalCallStepsUpTo2K({ imageService: auto, matte: matte(1300, 1300, { x: 0, y: 0, w: long, h: 40 }), width: 1300, height: 1300, ceiling2KMicros: REGIONAL_2K_RESERVATION_MICROS });
      expect([edge(REGIONAL_1K_NATIVE_LONG_EDGE), edge(REGIONAL_1K_NATIVE_LONG_EDGE + 1)]).toEqual([false, true]);
    });

    it('keeps the 1K call when less than the 2K reservation remains (e.g. 160,000 left), never a partial 2K reservation', () => {
      expect(regionalCallStepsUpTo2K({ imageService: auto, matte: large, width: 1300, height: 1300, ceiling2KMicros: 160_000 })).toBe(false);
      expect(regionalCallStepsUpTo2K({ imageService: auto, matte: large, width: 1300, height: 1300, ceiling2KMicros: REGIONAL_2K_RESERVATION_MICROS - 1 })).toBe(false);
    });

    it('steps up the Nano Banana 3 automatic recipient, whose revision carries the -nb3-v1 model suffix', () => {
      const nb3 = { provider: 'gemini', executionRevision: 'gemini-image-jpeg-full-frame-auto-v4-nb3-v1' };
      expect(regionalCallStepsUpTo2K({ imageService: nb3, matte: large, width: 1300, height: 1300, ceiling2KMicros: REGIONAL_2K_RESERVATION_MICROS })).toBe(true);
      expect(regionalCallStepsUpTo2K({ imageService: nb3, matte: small, width: 1300, height: 1300, ceiling2KMicros: REGIONAL_2K_RESERVATION_MICROS })).toBe(false);
    });

    it('never steps up a fixed-size, Lite-style or non-Gemini recipient', () => {
      for (const imageService of [
        { provider: 'gemini', executionRevision: 'gemini-image-jpeg-full-frame-v4' },
        { provider: 'gemini', executionRevision: 'gemini-image-jpeg-full-frame-2k-v4' },
        { provider: 'gemini', executionRevision: 'gemini-image-jpeg-full-frame-2k-v4-nb3-v1' },
        { provider: 'gemini', executionRevision: 'gemini-image-jpeg-full-frame-auto-v4-lite-v1' },
        { provider: 'openai', executionRevision: 'openai-image-png-v5' },
        null,
      ]) expect(regionalCallStepsUpTo2K({ imageService, matte: large, width: 1300, height: 1300, ceiling2KMicros: REGIONAL_2K_RESERVATION_MICROS })).toBe(false);
    });
  });
});

describe('generalImageProgramTask.reviewFail', () => {
// tl8-reviewfail, through the task's own review function: pass 1 paints a red badge grey and the real critic names one
// repairable finding; the repair paints it again and the second critic call fails.
const size = { width: 64, height: 64 };
const photo = new Uint8Array(size.width * size.height * 4);
const badgeMask = new Uint8Array(size.width * size.height);
for (let y = 0; y < size.height; y++) for (let x = 0; x < size.width; x++) {
  const inBadge = x >= 40 && x < 52 && y >= 40 && y < 52;
  photo.set(inBadge ? [220, 30, 30, 255] : [235, 235, 235, 255], (y * size.width + x) * 4);
  if (inBadge) badgeMask[y * size.width + x] = 255;
}
const badgeBox = { left: 6250, top: 6250, right: 8125, bottom: 8125 };
const scene: LayerProgramWireScene = {
  native: size, working: size, backdrop: 'plain', subject: null, tilt: null, corners: [], logoReference: false, upscale: false,
  parts: [{ pick: 2, id: 'badge', kind: 'mark', label: 'Badge', box: badgeBox, reliable: true }],
};
const atlas: PartAtlas = {
  workingSize: size, nativeSize: size, getMask: () => badgeMask,
  isReliable: () => true, listPicks: () => [2], listParts: () => ['badge'],
};
const plan: GeneralImageProposal = {
  kind: 'layer-program-plan', intent: [{ id: 'i-remove', say: 'Remove the badge.', layerId: 'remove' }], queries: [],
  pre: [{ id: 'remove', kind: 'patch', where: { pick: 2 }, source: { fill: [230, 230, 230] }, detail: 'none' }],
  reframe: null, post: [], summary: 'Remove the badge.',
};

async function run(propose: GeneralImageWorkerPort['propose']) {
  const controller = createGeneralImageTaskController({
    status: async () => ({ ...candidateFixtureStatus, layerProgram: true }),
    propose, experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(async () => {}),
  }, { capture: vi.fn(async () => null), publish: vi.fn() }, {
    layerProgramHooks: { buildSceneAndAtlas: () => ({ scene, atlas }) },
  });
  onTestFinished(() => controller.dispose());
  await controller.start({
    goal: 'Remove the badge.', assets: [{ id: 'source', name: 'Product', role: 'source', ...encodeGeneralImagePixels(size.width, size.height, photo)! }],
    binding: { documentId: 'doc-1', revision: 1, generation: 1 }, sourceKey: 'src-key-1',
    sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: 400_000,
  });
  return controller.getSnapshot();
}

describe('a repair whose review could not finish, through the task review function', () => {
  it.each(['unparseable', 'rejects'] as const)('keeps the reviewed draft and says the review could not finish when the critic %s', async second => {
    const calls: string[] = [];
    let criticCalls = 0;
    const snapshot = await run(async (request: GeneralImageModelRequest) => {
      const mode = request.layerProgram?.mode ?? 'other';
      calls.push(mode);
      if (mode === 'review') {
        criticCalls += 1;
        if (criticCalls === 1) {
          return generalImageTestTurn(request, { kind: 'layer-program-review', summary: 'A pale rim remains.', findings: [{
            layerId: 'remove', primitive: 'surface', about: 'what', result: 'fail', box: badgeBox,
            preExisting: false, matchesControl: false, note: 'A pale rim remains.',
          }] });
        }
        // The worker refuses unparseable critic text as invalid-json; a timed-out call rejects.
        if (second === 'unparseable') throw new GeneralImageModelTurnError('invalid-json');
        throw new Error('The critic timed out.');
      }
      if (mode === 'repair') {
        return generalImageTestTurn(request, {
          kind: 'layer-program-repair', targetLayerId: 'remove', reframe: null, queries: [], summary: 'Repaint the badge.',
          replacementLayers: [{ id: 'remove', kind: 'patch', where: { pick: 2 }, source: { fill: [236, 236, 236] }, detail: 'none' }],
        });
      }
      return generalImageTestTurn(request, plan);
    });
    const attempts = snapshot.layerProgram?.attempts ?? [];
    console.info(`task review-fail ${second}: calls=${calls.join(',')} phase=${snapshot.phase} summary=${snapshot.summary} `
      + `attempts=${attempts.map(attempt => `${attempt.outcome}:${attempt.reason ?? ''}`).join('|')}`);
    expect(calls).toEqual(['plan', 'review', 'repair', 'review']);
    expect(attempts.some(attempt => attempt.reason === 'The repair did not improve the reviewed draft.')).toBe(false);
    expect(snapshot.phase).toBe('partial');
    expect(snapshot.summary).toMatch(/^The review of the repair could not finish, so the last reviewed draft is kept\./);
    expect(snapshot.layerProgramVerdict?.state).not.toBe('clean');
  });

  it.each(['invalid-json', 'output-incomplete'] as const)('reports a final %s reply as a malformed reply, not an outage', async reason => {
    const snapshot = await run(async () => { throw new GeneralImageModelTurnError(reason); });
    console.info(`task final ${reason}: phase=${snapshot.phase} terminalReason=${snapshot.terminalReason} error=${snapshot.error}`);
    expect(snapshot.terminalReason).toBe('invalid-proposal');
    expect(snapshot.error).toBe(MODEL_COPY.invalidProposal);
  });
});

describe('delta repair review', () => {
  it('lets an abort through instead of returning an incomplete review', async () => {
    const before: Raster = { width: 64, height: 64, data: new Uint8Array(64 * 64 * 4).fill(90) };
    const after: Raster = { ...before, data: before.data.slice() };
    after.data[(40 * 64 + 40) * 4] = 200;
    const targeted: TrackedFinding = { findingId: 'f1', layerId: 'patch', from: 'review', primitive: 'seam', about: 'where',
      box: { left: 5000, top: 5000, right: 7000, bottom: 7000 }, gating: false, repairable: true, note: 'Edge halo.' };
    const delta: DeltaReviewRequest = { targeted, affected: [targeted], previous: before, expectedBox: targeted.box,
      changedBox: { left: 6000, top: 6000, right: 6500, bottom: 6500 } };
    const abort = new DOMException('Cancelled.', 'AbortError');
    await expect(runDeltaReview({ overview: { before, after, maxEdge: 1024, aligned: true }, delta, paired: true, layerKinds: {},
      proposeReview: async () => { throw abort; } })).rejects.toBe(abort);
    await expect(runDeltaReview({ overview: { before, after, maxEdge: 1024, aligned: true }, delta, paired: true, layerKinds: {},
      proposeReview: async () => { throw new Error('The critic timed out.'); } })).resolves.toMatchObject({ reviewIncomplete: true });
  });
});
});

describe('generalImageProgramTask.steerAbort', () => {
// A flat panel with a dark vent cut out of its matte; a logo is placed on the panel and steered.
const W = 200, H = 150;
const PANEL = { left: 0.1, top: 0.15, right: 0.9, bottom: 0.85 } as const;
const VENT = { left: 0.55, top: 0.25, right: 0.8, bottom: 0.75 } as const;

function panelScene(): { raster: Raster; panel: Uint8Array } {
  const panel = new Uint8Array(W * H);
  const data = new Uint8Array(W * H * 4);
  const inside = (x: number, y: number, r: typeof PANEL | typeof VENT) =>
    x >= Math.floor(r.left * W) && x < Math.floor(r.right * W) && y >= Math.floor(r.top * H) && y < Math.floor(r.bottom * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    const onPanel = inside(x, y, PANEL), onVent = inside(x, y, VENT);
    if (onPanel && !onVent) panel[i] = 255;
    const tone = onVent ? 38 : onPanel ? 196 + Math.round(10 * (x / W - 0.5)) : 72;
    data.set([tone, tone - 2, tone - 6, 255], i * 4);
  }
  return { raster: { width: W, height: H, data }, panel };
}

function cropMask(mask: Uint8Array, width: number, roi?: PixelRect): Uint8Array {
  if (!roi) return mask;
  const out = new Uint8Array(roi.width * roi.height);
  for (let y = 0; y < roi.height; y++) out.set(mask.subarray((roi.y + y) * width + roi.x, (roi.y + y) * width + roi.x + roi.width), y * roi.width);
  return out;
}

function makeLogo(): GeneralImageAsset {
  const width = 48, height = 24;
  const data = new Uint8Array(width * height * 4);
  for (let y = 2; y < height - 2; y++) for (let x = 2; x < width - 2; x++) {
    if (x < 10 || y < 7 || y >= height - 7 || (x >= 26 && x < 32)) data.set([28, 80, 170, 255], (y * width + x) * 4);
  }
  return { id: 'logo', name: 'logo.png', role: 'reference', ...encodeGeneralImagePixels(width, height, data)! };
}

const noopWorker: GeneralImageWorkerPort = {
  status: async () => { throw new Error('No worker call expected.'); },
  propose: async () => { throw new Error('No planner call expected.'); },
  imageEdit: async () => { throw new Error('No image call expected.'); },
  experiment: async () => { throw new Error('No worker call expected.'); },
  cancel: async () => {},
};

/** Pauses a steer after its render: in the witness repair, the staging region registration, the delivery gate or Keep. */
interface PauseControl {
  steering: boolean;
  repairHold: Promise<void> | null;
  stageHold: Promise<void> | null;
  gateHold: Promise<void> | null;
  publishHold: Promise<void> | null;
  repairs: number;
  repairEpochs: number[];
  stages: number;
  gates: number;
}

/** An Ask task that placed a logo on the panel; each steer's Source calls go through `control`. */
async function placedLogoTask(options: Readonly<{ gate?: boolean; areaMask?: boolean }> = {}) {
  const scene = panelScene();
  const atlas: PartAtlas = {
    workingSize: scene.raster, nativeSize: scene.raster, listParts: () => ['panel'], listPicks: () => [],
    isReliable: ref => 'part' in ref && ref.part === 'panel',
    getPartMeta: ref => 'part' in ref && ref.part === 'panel'
      ? { id: 'panel', kind: 'surface', label: 'Panel', box: { left: 1000, top: 1500, right: 9000, bottom: 8500 }, coverage: 0.5, dominantRgb: [196, 194, 190], reliable: true }
      : null,
    getMask: (ref, _grid, roi) => 'part' in ref && ref.part === 'panel' ? cropMask(scene.panel, W, roi) : null,
  };
  const logo = makeLogo();
  const source: GeneralImageAsset = { id: 'source', name: 'Photo', role: 'source', ...encodeGeneralImagePixels(W, H, scene.raster.data)! };
  const control = {
    steering: false,
    hold: null as Promise<void> | null,
    fail: null as Error | null,
    signals: [] as AbortSignal[],
  };
  const pause: PauseControl = { steering: false, repairHold: null, stageHold: null, gateHold: null, publishHold: null, repairs: 0, repairEpochs: [], stages: 0, gates: 0 };
  const realRepair = repairModule.repairLayerProgramDraft;
  const repairSpy = vi.spyOn(repairModule, 'repairLayerProgramDraft').mockImplementation(async (...args) => {
    if (pause.steering) {
      pause.repairs += 1;
      pause.repairEpochs.push(args[0].steerEpoch);
      if (pause.repairHold) await pause.repairHold;
    }
    return realRepair(...args);
  });
  onTestFinished(() => repairSpy.mockRestore());
  const real = createGeneralImageProgramWorkerSources(noopWorker, {
    source, workingBytes: scene.raster.data, nativeSize: scene.raster, assets: [source, logo], layerSources: [], sceneModel: null,
    taskId: 'steer-abort', signal: AbortSignal.timeout(60_000), allowMarkReplaceCleanPlate: () => false,
    dispatchGenerativeSource: async () => { throw new Error('No paid call expected.'); },
  });
  const runSource: RunSourceFn = Object.assign(
    async (...args: Parameters<RunSourceFn>) => {
      if (control.steering) {
        control.signals.push(args[5]!);
        if (control.fail) throw control.fail;
        if (control.hold) await control.hold;
      }
      return real(...args);
    },
    { cacheKey: real.cacheKey, workerDonorAvailable: real.workerDonorAvailable },
  );
  const part = { pick: 1, id: 'panel', kind: 'surface', label: 'Panel', box: { left: 1000, top: 1500, right: 9000, bottom: 8500 }, reliable: true } as const;
  const wire: LayerProgramWireScene = {
    native: { width: W, height: H }, working: { width: W, height: H }, backdrop: 'plain',
    subject: { x: 20, y: 22, width: 160, height: 105 }, tilt: null, corners: [], logoReference: true, upscale: false, parts: [part],
  };
  const pre = [{ id: 'place-logo', kind: 'patch' as const, where: { part: 'panel' }, source: { asset: 'logo', fit: 'mark' as const }, detail: 'none' as const }];
  const intent = [{ id: 'i-logo', layerId: 'place-logo', say: 'Put the logo on the panel.' }];
  const propose = vi.fn<GeneralImageWorkerPort['propose']>(async req => generalImageTestTurn(req, {
    kind: 'layer-program-plan', queries: [], pre, reframe: null, post: [], intent, summary: 'Place the logo.',
  }));
  const binding = { documentId: 'doc', revision: 1, generation: 1 };
  const canvas = {
    publish: vi.fn(async () => {
      if (pause.publishHold) await pause.publishHold;
      return { status: 'published' as const, layerId: 'layer', historyEntryId: 'history', form: 'replacement' as const, binding, sourceKey: 'kept' };
    }),
    capture: async () => ({ binding: { ...binding, revision: 2 }, asset: source, sourceKey: 'kept' }),
    ...(options.areaMask ? {
      registerCanonicalRegion: vi.fn(async () => {
        if (pause.steering) {
          pause.stages += 1;
          if (pause.stageHold) await pause.stageHold;
        }
        return 'fixture-canonical';
      }),
    } : {}),
  } as unknown as GeneralImageCanvasPort;
  const gate = async (): Promise<GeneralImageDeliveryGateResult> => {
    if (pause.steering) {
      pause.gates += 1;
      if (pause.gateHold) await pause.gateHold;
    }
    return { pass: true, failures: [], measured: [] };
  };
  const worker: GeneralImageWorkerPort = {
    status: async () => ({ ...candidateFixtureStatus, layerProgram: true }),
    propose, experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(async () => {}),
  };
  const flowPrograms: (LayerProgram | null | undefined)[] = [];
  const runFlow = flowModule.runLayerProgramFlow;
  const flowSpy = vi.spyOn(flowModule, 'runLayerProgramFlow').mockImplementation(input => {
    flowPrograms.push(input.existingProgram);
    return runFlow(input);
  });
  onTestFinished(() => flowSpy.mockRestore());
  const controller = createGeneralImageTaskController(worker, canvas, {
    ...(options.gate ? { deliveryPolicy: { gate, gateVetoesAccept: true } } : {}),
    layerProgramHooks: {
      buildSceneAndAtlas: () => ({ scene: wire, atlas }),
      groundQuery: async entry => ({ kind: 'resolved', id: entry.id, reliable: true, box: part.box }),
      review: async () => ({ state: 'clean', doubts: [] }),
      runSource,
    },
  });
  onTestFinished(() => controller.dispose());
  const mask: GeneralImageAsset | null = options.areaMask
    ? { id: 'area', name: 'Area', role: 'mask', ...encodeGeneralImagePixels(W, H, panelAlpha(scene.panel))! }
    : null;
  const input: GeneralImageTaskInput = {
    goal: 'Put the logo on the panel', assets: mask ? [source, logo, mask] : [source, logo], binding, sharePreviews: false, requireInitialPlan: true,
    sourceKey: 'source', maxImageCostMicros: 0, maxModelCostMicros: 1_200_000,
  };
  await controller.start(input);
  const ready = controller.getSnapshot();
  expect(ready.phase, ready.error ?? ready.summary ?? undefined).toBe('ready');
  control.steering = true;
  pause.steering = true;
  return { controller, control, pause, ready, flowPrograms };
}

function panelAlpha(panel: Uint8Array): Uint8Array {
  const out = new Uint8Array(panel.length * 4);
  for (let i = 0; i < panel.length; i++) out[i * 4 + 3] = panel[i]!;
  return out;
}

function deferred() {
  let release!: () => void;
  const promise = new Promise<void>(resolve => { release = resolve; });
  return { promise, release };
}

const placedBox = (program: LayerProgram | null | undefined) => program ? steeredAssetBoxOf(program, 'place-logo') : null;
const centerYOf = (program: LayerProgram | null | undefined) => {
  const box = placedBox(program);
  return box ? (box.top + box.bottom) / 20_000 : null;
};

describe('Fine-tune steering keeps one live render and never leaves an undrawn program behind', () => {
  it('a second steer aborts the first steer render signal', async () => {
    const { controller, control } = await placedLogoTask();
    const gate = deferred();
    control.hold = gate.promise;
    const first = controller.steerLayerProgram!({ kind: 'asset-offset-y', layerId: 'place-logo', centerY: 0.6 });
    await vi.waitFor(() => expect(control.signals.length).toBeGreaterThan(0));
    const firstSignal = control.signals[0]!;
    expect(firstSignal?.aborted).toBe(false);
    control.hold = null;
    const second = controller.steerLayerProgram!({ kind: 'asset-offset-y', layerId: 'place-logo', centerY: 0.55 });
    expect(firstSignal.aborted).toBe(true);
    gate.release();
    expect(await first).toBe(false);
    expect(await second).toBe(true);
    console.log(`steer abort: first signal aborted=${firstSignal.aborted} signals=${control.signals.length}`);
  });

  it('a follow-up sent while a steer renders aborts it and builds on the drawn program, not the undrawn one', async () => {
    const { controller, control, ready, flowPrograms } = await placedLogoTask();
    const gate = deferred();
    control.hold = gate.promise;
    const steer = controller.steerLayerProgram!({ kind: 'asset-offset-y', layerId: 'place-logo', centerY: 0.6 });
    await vi.waitFor(() => expect(control.signals.length).toBeGreaterThan(0));
    const steerSignal = control.signals[0]!;
    control.hold = null;
    control.steering = false;
    const flowsBefore = flowPrograms.length;
    const followUp = controller.correct('Make the logo a little smaller.');
    await vi.waitFor(() => expect(flowPrograms.length).toBe(flowsBefore + 1));
    const followUpBase = flowPrograms[flowsBefore];
    console.log(`follow-up base box=${JSON.stringify(placedBox(followUpBase))} drawn box=${JSON.stringify(placedBox(ready.layerProgram))}`);
    expect(followUpBase?.pre).toEqual(ready.layerProgram!.pre);
    expect(steerSignal?.aborted).toBe(true);
    gate.release();
    expect(await steer).toBe(false);
    await followUp;
  });

  it('a worker failure during a steer resolves false, keeps the previous draft and its program', async () => {
    const { controller, control, ready, flowPrograms } = await placedLogoTask();
    control.fail = new Error('Worker process exited.');
    const outcome = await controller.steerLayerProgram!({ kind: 'asset-offset-y', layerId: 'place-logo', centerY: 0.6 })
      .catch((error: unknown) => `rejected: ${(error as Error).message}`);
    expect(outcome).toBe(false);
    const after = controller.getSnapshot();
    expect(after.selectedCandidateId).toBe(ready.selectedCandidateId);
    expect(after.layerProgram).toBe(ready.layerProgram);
    control.fail = null;
    control.steering = false;
    const flowsBefore = flowPrograms.length;
    await controller.correct('Make the logo a little smaller.');
    expect(flowPrograms[flowsBefore]?.pre).toEqual(ready.layerProgram!.pre);
  });

  it('a normal steer stages the same candidate and verdict as before', async () => {
    const { controller, ready } = await placedLogoTask();
    expect(await controller.steerLayerProgram!({ kind: 'asset-offset-y', layerId: 'place-logo', centerY: 0.6 })).toBe(true);
    const moved = controller.getSnapshot();
    expect(moved.selectedCandidateId).not.toBe(ready.selectedCandidateId);
    const selected = moved.candidates.find(candidate => candidate.id === moved.selectedCandidateId)!;
    const digest = createHash('sha256')
      .update(selected.pixels.rgbaBase64)
      .update(JSON.stringify({ verdict: moved.layerProgramVerdict, program: { ...moved.layerProgram, programId: '' }, phase: moved.phase, summary: moved.summary }))
      .digest('hex');
    console.log(`normal steer digest=${digest}`);
    expect(digest).toBe(NORMAL_STEER_DIGEST);
  });
});

type PlacedLogoTask = Awaited<ReturnType<typeof placedLogoTask>>;
type PausePoint = 'repairHold' | 'stageHold' | 'gateHold';
const pauseCount = { repairHold: 'repairs', stageHold: 'stages', gateHold: 'gates' } as const;

/** Steer 1 pauses at `point` after its render; steer 2 with another value runs to completion; then steer 1 is released. */
async function overlapAt(task: PlacedLogoTask, point: PausePoint) {
  const { controller, pause } = task;
  const hold = deferred();
  pause[point] = hold.promise;
  const first = controller.steerLayerProgram!({ kind: 'asset-offset-y', layerId: 'place-logo', centerY: 0.6 });
  await vi.waitFor(() => expect(pause[pauseCount[point]]).toBe(1));
  const firstEpoch = controller.getSnapshot().steerEpoch;
  pause[point] = null;
  const second = await controller.steerLayerProgram!({ kind: 'asset-offset-y', layerId: 'place-logo', centerY: 0.5 });
  const afterSecond = controller.getSnapshot();
  hold.release();
  const firstOutcome = await first;
  const after = controller.getSnapshot();
  console.log(`overlap at ${point}: first=${firstOutcome} second=${second} epochs=${firstEpoch}/${afterSecond.steerEpoch}/${after.steerEpoch} `
    + `box=${JSON.stringify(placedBox(after.layerProgram))}`);
  return { firstOutcome, second, afterSecond, after };
}

describe('an abandoned steer that waits after its render never publishes over the newer one', () => {
  for (const [point, options] of [
    ['repairHold', {}],
    ['stageHold', { areaMask: true }],
    ['gateHold', { gate: true }],
  ] as const) {
    it(`paused in ${point}`, async () => {
      const task = await placedLogoTask(options);
      const { firstOutcome, second, afterSecond, after } = await overlapAt(task, point);
      expect(second).toBe(true);
      expect(firstOutcome).toBe(false);
      expect(after.selectedCandidateId).toBe(afterSecond.selectedCandidateId);
      expect(after.layerProgram).toBe(afterSecond.layerProgram);
      expect(after.steerEpoch).toBe(afterSecond.steerEpoch);
      expect(centerYOf(after.layerProgram)).toBeCloseTo(0.5, 5);
    });
  }

  it('Keep starting while a steer waits in the delivery gate stops the steer from publishing', async () => {
    const task = await placedLogoTask({ gate: true });
    const { controller, pause, ready } = task;
    const gateHold = deferred();
    const publishHold = deferred();
    pause.gateHold = gateHold.promise;
    const steer = controller.steerLayerProgram!({ kind: 'asset-offset-y', layerId: 'place-logo', centerY: 0.6 });
    await vi.waitFor(() => expect(pause.gates).toBe(1));
    controller.selectCandidate(ready.selectedCandidateId!);
    pause.publishHold = publishHold.promise;
    const keep = controller.keep();
    await vi.waitFor(() => expect(controller.getSnapshot().phase).toBe('publishing'));
    gateHold.release();
    const outcome = await steer;
    const during = controller.getSnapshot();
    console.log(`keep during gate: steer=${outcome} phase=${during.phase} delivery=${during.delivery?.candidateId ?? null}`);
    expect(outcome).toBe(false);
    expect(during.phase).toBe('publishing');
    publishHold.release();
    await keep;
  });

  it('two sequential steers give the same snapshots as one steer after another on main', async () => {
    const { controller, ready } = await placedLogoTask();
    expect(await controller.steerLayerProgram!({ kind: 'asset-offset-y', layerId: 'place-logo', centerY: 0.6 })).toBe(true);
    const one = controller.getSnapshot();
    expect(await controller.steerLayerProgram!({ kind: 'asset-offset-y', layerId: 'place-logo', centerY: 0.5 })).toBe(true);
    const two = controller.getSnapshot();
    const digest = createHash('sha256');
    for (const snap of [one, two]) {
      const selected = snap.candidates.find(candidate => candidate.id === snap.selectedCandidateId)!;
      digest.update(selected.pixels.rgbaBase64).update(JSON.stringify({
        verdict: snap.layerProgramVerdict, program: { ...snap.layerProgram, programId: '' }, phase: snap.phase,
        summary: snap.summary, steerEpoch: snap.steerEpoch, selected: snap.selectedCandidateId,
      }));
    }
    const hex = digest.digest('hex');
    console.log(`sequential steers: epochs=${ready.steerEpoch}/${one.steerEpoch}/${two.steerEpoch} digest=${hex}`);
    expect([one.steerEpoch, two.steerEpoch]).toEqual([(ready.steerEpoch ?? 0) + 1, (ready.steerEpoch ?? 0) + 2]);
    expect(hex).toBe(SEQUENTIAL_STEERS_DIGEST);
  });

  it('the epoch never repeats across three overlapping steers', async () => {
    const { controller, pause } = await placedLogoTask();
    const hold = deferred();
    pause.repairHold = hold.promise;
    const steers: Promise<boolean>[] = [];
    for (const [index, centerY] of [0.6, 0.55, 0.5].entries()) {
      steers.push(controller.steerLayerProgram!({ kind: 'asset-offset-y', layerId: 'place-logo', centerY }));
      await vi.waitFor(() => expect(pause.repairEpochs.length).toBe(index + 1));
    }
    hold.release();
    const outcomes = await Promise.all(steers);
    const after = controller.getSnapshot();
    console.log(`three overlapping steers: run epochs=${pause.repairEpochs.join(',')} outcomes=${outcomes.join(',')} final=${after.steerEpoch}`);
    expect(new Set(pause.repairEpochs).size).toBe(3);
    expect(outcomes).toEqual([false, false, true]);
    expect(after.steerEpoch).toBe(pause.repairEpochs[2]);
    expect(centerYOf(after.layerProgram)).toBeCloseTo(0.5, 5);
  });
});

/** A JPEG-repair layer on the right of a photo whose native grid is 2.5x the working preview; a tint on the left. */
async function compressionRepairTask(options: { readonly holdReview?: Promise<void> }) {
  const ww = 64, wh = 48, nw = 160, nh = 120;
  const tone = (x: number, y: number) => 90 + Math.round(60 * x / nw) + ((x & 7) === 0 || (y & 7) === 0 ? 14 : 0);
  const native = new Uint8Array(nw * nh * 4);
  for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) native.set([tone(x, y), tone(x, y) - 4, tone(x, y) - 8, 255], (y * nw + x) * 4);
  const working = new Uint8Array(ww * wh * 4);
  for (let y = 0; y < wh; y++) for (let x = 0; x < ww; x++) {
    const sx = Math.floor((x + 0.5) * nw / ww), sy = Math.floor((y + 0.5) * nh / wh);
    working.set(native.subarray((sy * nw + sx) * 4, (sy * nw + sx) * 4 + 4), (y * ww + x) * 4);
  }
  const side = (part: string, width: number, height: number, roi?: PixelRect) => {
    const r = roi ?? { x: 0, y: 0, width, height };
    const out = new Uint8Array(r.width * r.height);
    for (let y = 0; y < r.height; y++) for (let x = 0; x < r.width; x++) {
      const u = (r.x + x) / width;
      if (part === 'left' ? u < 0.3 : u >= 0.6) out[y * r.width + x] = 255;
    }
    return out;
  };
  const meta = (id: string) => ({ id, kind: 'surface', label: id, box: id === 'left'
    ? { left: 0, top: 0, right: 3000, bottom: 10000 } : { left: 6000, top: 0, right: 10000, bottom: 10000 },
  coverage: 0.35, dominantRgb: [120, 116, 112] as const, reliable: true });
  const atlas: PartAtlas = {
    workingSize: { width: ww, height: wh }, nativeSize: { width: nw, height: nh },
    listParts: () => ['left', 'right'], listPicks: () => [],
    isReliable: ref => 'part' in ref && (ref.part === 'left' || ref.part === 'right'),
    getPartMeta: ref => 'part' in ref && (ref.part === 'left' || ref.part === 'right') ? meta(ref.part) : null,
    getMask: (ref, grid, roi) => 'part' in ref && (ref.part === 'left' || ref.part === 'right')
      ? side(ref.part, grid === 'working' ? ww : nw, grid === 'working' ? wh : nh, roi) : null,
  };
  const source: GeneralImageAsset = { id: 'source', name: 'Photo', role: 'source', ...encodeGeneralImagePixels(ww, wh, working)! };
  const parts = (['left', 'right'] as const).map((id, index) => ({ pick: index + 1, id, kind: 'surface', label: id, box: meta(id).box, reliable: true }));
  const wire: LayerProgramWireScene = {
    native: { width: nw, height: nh }, working: { width: ww, height: wh }, backdrop: 'plain',
    subject: null, tilt: null, corners: [], logoReference: false, upscale: false, parts,
  };
  const pre = [
    { id: 'tint', kind: 'adjust' as const, where: { part: 'left' }, node: { type: 'exposure' as const, params: { exposure: 0.5 }, opacity: 1 } },
    { id: 'jpeg', kind: 'patch' as const, where: { part: 'right' }, source: { op: 'repair-compression' as const, params: {} }, detail: 'none' as const },
  ];
  const intent = [{ id: 'i-tint', layerId: 'tint', say: 'Brighten the left.' }, { id: 'i-jpeg', layerId: 'jpeg', say: 'Remove the JPEG blocking.' }];
  const propose = vi.fn<GeneralImageWorkerPort['propose']>(async req => generalImageTestTurn(req, {
    kind: 'layer-program-plan', queries: [], pre, reframe: null, post: [], intent, summary: 'Brighten and repair.',
  }));
  const binding = { documentId: 'doc', revision: 1, generation: 1 };
  const reads = { calls: 0, served: 0 };
  const canvas = {
    publish: vi.fn(),
    capture: async () => ({ binding, asset: source, sourceKey: 'source' }),
    readOperationCrop: async (_binding: unknown, roi: PixelRect) => {
      reads.calls += 1;
      const out = new Uint8Array(roi.width * roi.height * 4);
      for (let y = 0; y < roi.height; y++) out.set(native.subarray(((roi.y + y) * nw + roi.x) * 4, ((roi.y + y) * nw + roi.x + roi.width) * 4), y * roi.width * 4);
      reads.served += 1;
      return out;
    },
  } as unknown as GeneralImageCanvasPort;
  const worker: GeneralImageWorkerPort = {
    status: async () => ({ ...candidateFixtureStatus, layerProgram: true }),
    propose, experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(async () => {}),
  };
  let clock = 1_000;
  let reviewing = false;
  const controller = createGeneralImageTaskController(worker, canvas, {
    now: () => clock,
    layerProgramHooks: {
      buildSceneAndAtlas: () => ({ scene: wire, atlas }),
      groundQuery: async entry => ({ kind: 'resolved', id: entry.id, reliable: true, box: meta(entry.id).box }),
      review: async () => {
        reviewing = true;
        if (options.holdReview) await options.holdReview;
        return { state: 'clean', doubts: [] };
      },
    },
  });
  onTestFinished(() => controller.dispose());
  const start = controller.start({
    goal: 'Brighten the left and remove the JPEG blocking', assets: [source], binding, sharePreviews: Boolean(options.holdReview), requireInitialPlan: true,
    sourceKey: 'source', maxImageCostMicros: 0, maxModelCostMicros: 1_200_000, nativeSourceSize: { width: nw, height: nh },
  });
  return { controller, reads, start, reviewing: () => reviewing, advance: (ms: number) => { clock += ms; } };
}

describe('a steered compression repair reads native pixels for its own render', () => {
  it('after the task deadline has passed', async () => {
    const task = await compressionRepairTask({});
    await task.start;
    const ready = task.controller.getSnapshot();
    expect(ready.phase, ready.error ?? ready.summary ?? undefined).toMatch(/ready|partial/);
    expect(task.reads.served).toBeGreaterThan(0);
    task.advance(2 * 1_200_000);
    const before = task.reads.served;
    expect(await task.controller.steerLayerProgram!({ kind: 'adjust-opacity', layerId: 'tint', opacity: 0.5 })).toBe(true);
    console.log(`native reads during steer after deadline: ${task.reads.served - before}`);
    expect(task.reads.served - before).toBeGreaterThan(0);
  });

  // Holds on main as well: a steer during review stops the review's worker, not the task signal the reader uses.
  it('during a running review', async () => {
    const review = deferred();
    const task = await compressionRepairTask({ holdReview: review.promise });
    await vi.waitFor(() => expect(task.reviewing()).toBe(true));
    expect(task.controller.getSnapshot().phase).toBe('reviewing');
    const before = task.reads.served;
    const steered = await task.controller.steerLayerProgram!({ kind: 'adjust-opacity', layerId: 'tint', opacity: 0.5 });
    console.log(`steer during review: outcome=${steered} native reads=${task.reads.served - before}`);
    review.release();
    await task.start;
    expect(steered).toBe(true);
    expect(task.reads.served - before).toBeGreaterThan(0);
  });
});

// Recorded on main at 7cd5ee3c1: the staged pixels, verdict, program, phase and summary of the normal steer.
const NORMAL_STEER_DIGEST = '5f29fa58a190f658428ae369b45efb9556228518c07ead451737235a0428c11d';

// Recorded on main at e31fa417: two steers, the second started after the first finished.
const SEQUENTIAL_STEERS_DIGEST = '688034145158f02ec9c53d5cdd44372944901a82195b227cbb5f42ed08b5644e';
});
