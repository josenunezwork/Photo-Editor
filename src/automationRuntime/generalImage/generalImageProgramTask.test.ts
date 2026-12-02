import { expect, it, onTestFinished, vi } from 'vitest';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import type { PartAtlas, RgbCrop, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { GeneralImageImageServiceError } from '@/lib/automation/generalImage/errors';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageServiceRequest } from '@/lib/automation/generalImage/protocol';
import type { GeneralImageModelRequest, GeneralImageTaskInput, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import * as workerSources from './generalImageProgramWorkerSources';
import * as spendLedger from './generalImageSpendLedger';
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
