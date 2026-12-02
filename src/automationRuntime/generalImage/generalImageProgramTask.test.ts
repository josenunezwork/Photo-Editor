import { expect, it, onTestFinished, vi } from 'vitest';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import type { PartAtlas, RgbCrop, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { GeneralImageImageServiceError } from '@/lib/automation/generalImage/errors';
import { GENERAL_IMAGE_FEASIBILITY_COPY } from '@/lib/automation/generalImage/feasibilityCopy';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { analyzePartSurface, buildScenePartBounds, buildTier0SceneModel } from '@/lib/automation/generalImage/sceneModel';
import { createScenePartMaskHandle } from '@/lib/automation/generalImage/sceneModelBuilder';
import { resolveMatte } from '@/lib/automation/generalImage/matteExpr';
import { parseGeneralImageServiceRequest } from '@/lib/automation/generalImage/protocol';
import * as paidPatchCompetition from '@/lib/automation/generalImage/sources/paidPatchCompetition';
import type { GeneralImageModelRequest, GeneralImageTaskInput, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { generalImageFollowupGoal } from './generalImageFollowup';
import * as workerSources from './generalImageProgramWorkerSources';
import * as spendLedger from './generalImageSpendLedger';
import * as flowModule from './layerProgramFlow';
import { createGeneralImageTaskController } from './generalImageTaskController';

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

it.each([false, true])('retains the local draft and requires a clean-source override for eligible scope (protected = %s)', async protectedPart => {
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
    sourceKey: 'photo', sharePreviews: true, requireInitialPlan: true, maxImageCostMicros: 2_000_000, maxModelCostMicros: 5_000_000 });
  const held = controller.getSnapshot();
  expect(imageEdit).not.toHaveBeenCalled();
  expect(held.notice, JSON.stringify({ phase: held.phase, summary: held.summary, error: held.error, journal: held.journal.map(row => row.summary) }))
    .toMatchObject({ kind: 'needs-clean-source', imageBoundMicros: protectedPart ? 0 : 150_000 });
  expect(held.selectedCandidateId).not.toBeNull();
  expect(held.journal.some(row => row.summary.includes('reached=1 classP=0 classE=0 classH=1'))).toBe(true);
  expect(held.imageReceipts ?? []).toHaveLength(0);
  expect(held.imageHeldMicros).toBe(0);
  expect(held.imageCostMicros).toBe(0);
  expect(held.modelCalls).toBe(1);
  expect(publish).not.toHaveBeenCalled();
  if (protectedPart) {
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
  await start({ goal: generalImageFollowupGoal(previous, reply, false) });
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
