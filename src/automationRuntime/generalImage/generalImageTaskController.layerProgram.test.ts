import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { GeneralImageImageServiceError, GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import type { Doubt, PartAtlas, ReframeSpec, RunSourceFn, Verdict } from '@/lib/automation/generalImage/layerProgramTypes';
import * as framingRaster from '@/lib/automation/generalImage/framingRaster';
import * as productMeasurements from '@/lib/automation/generalImage/productReviewMeasurements';
import * as productRegion from '@/lib/automation/generalImage/productReviewRegion';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as COPY } from '@/lib/automation/generalImage/layerProgramCopy';
import { REFRAME_LAYER_ID } from '@/lib/automation/generalImage/measuredVerification';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageModelRequest } from '@/lib/automation/generalImage/protocol';
import { runSourceWithContext } from '@/lib/automation/generalImage/sources';
import { renderLayerProgramPublication } from '@/lib/automation/generalImage/layerProgramKeep';
import { REVIEW_DIET_OVERVIEW_EDGE } from '@/lib/automation/generalImage/reviewContract';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { aiMadeIn } from '@/lib/layer/aiMade';
import type { GeneralImageAsset, GeneralImageCandidate, GeneralImageCanvasPort, GeneralImageDeliveryGateResult, GeneralImageModelRequest, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { perspectiveRoomFixture } from '@/test/perspectiveRoomFixture';
import { createGeneralImageTaskController } from './generalImageTaskController';
import { stripReviewPreview } from './generalImageProgramTask';
import { attachGeneralImageDeliveryGatePeopleMeta } from './generalImageWorkerDeliveryGate';
import { useEditorStore } from '@/state/editorStore';
import { createLargeDocumentHost } from '@/test/generalImageNativeCanvasFixture';
import { createGeneralImageFollowupController } from './generalImageFollowupController';
import { buildScenePickFixture, sceneOverflowTags } from '@/test/scenePickOverflowFixture';

function makeSourceAsset(width: number, height: number): GeneralImageAsset {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 240; data[i + 1] = 240; data[i + 2] = 240; data[i + 3] = 255;
  }
  // Red corner badge in bottom-right.
  for (let y = 46; y < 60; y += 1) {
    for (let x = 46; x < 60; x += 1) {
      const idx = (y * width + x) * 4;
      data[idx] = 220; data[idx + 1] = 30; data[idx + 2] = 30; data[idx + 3] = 255;
    }
  }
  const encoded = encodeGeneralImagePixels(width, height, data)!;
  return { id: 'source', name: 'Product', role: 'source', ...encoded };
}

function makeBoxMask(width: number, height: number, x0: number, y0: number, x1: number, y1: number): Uint8Array {
  const m = new Uint8Array(width * height);
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) m[y * width + x] = 255;
  return m;
}

it('packs source, previous draft and repair once each at 1:1', async () => {
  const raster = (red: number) => ({ width: 2, height: 1, data: new Uint8Array([red, 30, 40, 255, red, 30, 40, 255]) });
  const preview = stripReviewPreview([raster(15), raster(105), raster(190)], 'repair-region', 1024);
  expect(preview).toMatchObject({ width: 6, height: 1 });
  const pixels = await decodePngPixels(Buffer.from(preview.dataUrl.split(',')[1]!, 'base64'));
  expect(pixels?.data.filter((_value, index) => index % 4 === 0)).toEqual(new Uint8Array([15, 15, 105, 105, 190, 190]));
});

describe('generalImageTaskController LayerProgram integration', () => {
  it('reports invalid first proposals as invalid-proposal without publishing', async () => {
    const size = { width: 64, height: 64 };
    const scene: LayerProgramWireScene = { native: size, working: size, backdrop: 'plain', subject: null,
      tilt: null, corners: [], logoReference: false, upscale: false, parts: [] };
    const atlas: PartAtlas = { nativeSize: size, workingSize: size, getMask: () => null,
      isReliable: () => false, listPicks: () => [], listParts: () => [] };
    const propose = vi.fn<GeneralImageWorkerPort['propose']>(async () => { throw new GeneralImageModelTurnError('invalid-proposal'); });
    const publish = vi.fn();
    const controller = createGeneralImageTaskController({
      status: async () => ({ ...candidateFixtureStatus, layerProgram: true }), propose,
      experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(async () => {}),
    }, { capture: vi.fn(), publish }, { layerProgramHooks: { buildSceneAndAtlas: () => ({ scene, atlas }) } });
    onTestFinished(() => controller.dispose());
    await controller.start({ goal: 'Remove the badge and center the product.', requireInitialPlan: true, assets: [makeSourceAsset(64, 64)],
      binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: 'source-key',
      sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: 400_000 });
    expect(propose, JSON.stringify(controller.getSnapshot())).toHaveBeenCalledOnce();
    expect(controller.getSnapshot()).toMatchObject({ phase: 'failed', terminalReason: 'invalid-proposal' });
    expect(publish).not.toHaveBeenCalled();
  });

  it.each([
    { edit: 'global tone', failures: ['person-identity'], measured: [], delivered: true },
    { edit: 'global tone', failures: [], measured: [], delivered: true },
    { edit: 'global tone', failures: ['person-identity'], measured: ['person-identity'], delivered: false },
    { edit: 'global tone', failures: ['person-identity', 'product-lettering'], measured: ['product-lettering'], delivered: false },
    { edit: 'regional tone', failures: ['person-identity'], measured: [], delivered: false },
    { edit: 'tone and patch', failures: ['person-identity'], measured: [], delivered: false },
    { edit: 'tone and frame', failures: ['person-identity'], measured: [], delivered: false },
  ])('handles person-check failures $failures (measured $measured) for $edit', async ({ edit, failures, measured, delivered }) => {
    const size = { width: 64, height: 64 };
    const goal = 'Neutralize the cast and lift shadows.';
    const where = edit === 'regional tone' ? { pick: 2 } : { part: 'whole-photo' };
    const scene: LayerProgramWireScene = {
      native: size, working: size, backdrop: 'plain', subject: null, tilt: null,
      corners: [], logoReference: false, upscale: false,
      parts: [
        { pick: 1, id: 'whole-photo', kind: 'product', label: 'Whole photo', box: { left: 0, top: 0, right: 10000, bottom: 10000 }, reliable: true },
        { pick: 2, id: 'badge', kind: 'mark', label: 'Badge', box: { left: 7187, top: 7187, right: 9375, bottom: 9375 }, reliable: true },
      ],
    };
    const atlas: PartAtlas = {
      workingSize: size, nativeSize: size, isReliable: () => true,
      getMask: ref => 'part' in ref && ref.part === 'whole-photo' ? new Uint8Array(64 * 64).fill(255) : makeBoxMask(64, 64, 46, 46, 60, 60),
      listPicks: () => [1, 2], listParts: () => ['whole-photo', 'badge'],
    };
    const propose = vi.fn<GeneralImageWorkerPort['propose']>(async req => generalImageTestTurn(req, {
      kind: 'layer-program-plan', queries: [], summary: goal,
      intent: [{ id: 'tone-intent', layerId: 'tone', say: goal }],
      pre: [
        { id: 'tone', kind: 'adjust', where, node: { type: 'color-temperature', params: { temperature: -0.3, tint: 0 } } },
        { id: 'clarity', kind: 'adjust', where, node: { type: 'clarity', params: { amount: 0.25, radius: 12 } } },
        ...(edit === 'tone and patch' ? [{ id: 'patch', kind: 'patch', where: { pick: 2 }, source: { fill: [120, 40, 30] }, detail: 'none' } as const] : []),
      ],
      post: [], reframe: edit === 'tone and frame'
        ? { kind: 'frame', width: 80, height: 80, square: true, margin: null, marginPixels: 8, padding: 'auto', subject: { pick: 1 } }
        : null,
    }));
    const publish = vi.fn<GeneralImageCanvasPort['publish']>(async () => ({
      status: 'published', historyEntryId: 'hist-1', layerId: 'layer-1', form: 'replacement',
      binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: 'source-key',
    }));
    const gate = vi.fn(async () => attachGeneralImageDeliveryGatePeopleMeta({
      pass: failures.length === 0, failures, measured,
    }, { sourceDetectedPerson: true, peopleUnchecked: !measured.includes('person-identity') }));
    const controller = createGeneralImageTaskController({
      status: async () => ({ ...candidateFixtureStatus, layerProgram: true }),
      propose, experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(),
    }, { capture: vi.fn(async () => null), publish }, {
      deliveryPolicy: { gate, gateVetoesAccept: true },
      layerProgramHooks: { buildSceneAndAtlas: () => ({ scene, atlas }), review: async () => ({ state: 'clean', doubts: [] }) },
    });
    onTestFinished(() => controller.dispose());
    await controller.start({
      goal, assets: [makeSourceAsset(64, 64)], binding: { documentId: 'doc', revision: 1, generation: 1 },
      sourceKey: 'source-key', sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: 400_000,
    });
    const view = controller.getSnapshot();
    expect(gate, view.summary).toHaveBeenCalledOnce();
    expect(publish).not.toHaveBeenCalled();
    if (delivered) {
      expect(view.delivery).toMatchObject({ gate: { pass: true }, notes: ['people could not be checked'] });
      expect((await controller.keep()).status).toBe('published');
      expect(publish).toHaveBeenCalledOnce();
      expect(publish.mock.calls[0]?.[0].frameKeep?.operationRaster?.programSteps?.map(step => step.kind))
        .toEqual(['adjust', 'adjust']);
    } else {
      expect(view.delivery?.gate.pass ?? false).toBe(false);
      expect((await controller.keep()).status).toBe('invalid');
      if (measured.length > 0) expect((await controller.keep('human')).status).toBe('invalid');
      expect(publish).not.toHaveBeenCalled();
    }
  });

  it('offers and executes the automatic perspective crop through the typed planner wire', async () => {
    const raster = perspectiveRoomFixture();
    const source: GeneralImageAsset = { id: 'source', name: 'Room', role: 'source', ...encodeGeneralImagePixels(raster.width, raster.height, raster.data)! };
    const size = { width: source.width, height: source.height };
    const scene: LayerProgramWireScene = {
      native: size, working: size, backdrop: 'uncertain', subject: null, tilt: null,
      corners: [], logoReference: false, upscale: false, parts: [],
    };
    const atlas: PartAtlas = { nativeSize: size, workingSize: size, getMask: () => null,
      isReliable: () => false, listPicks: () => [], listParts: () => [] };
    const goal = 'Correct the perspective in this room.';
    const propose = vi.fn<GeneralImageWorkerPort['propose']>(async req => {
      if (req.role === 'critic') return generalImageTestTurn(req, { kind: 'layer-program-review', findings: [], summary: 'Verticals are straight.' });
      expect(parseGeneralImageModelRequest(req)?.layerProgram?.scene.perspective).toBe(true);
      return generalImageTestTurn(req, {
        kind: 'layer-program-plan', intent: [{ id: 'goal', layerId: 'reframe', say: goal }],
        queries: [], pre: [], reframe: { kind: 'perspective', width: 0, height: 0 }, post: [], summary: goal,
      });
    });
    const onRetainedFrame = vi.fn();
    const controller = createGeneralImageTaskController({
      status: async () => ({ ...candidateFixtureStatus, layerProgram: true }), propose,
      experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(async () => {}),
    }, { capture: vi.fn(), publish: vi.fn() }, {
      onRetainedFrame, layerProgramHooks: { buildSceneAndAtlas: () => ({ scene, atlas }) },
    });
    onTestFinished(() => controller.dispose());
    await controller.start({
      goal, assets: [source], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null,
      sharePreviews: true, requireInitialPlan: true, maxImageCostMicros: 0, maxModelCostMicros: 400_000,
    });
    expect(propose.mock.calls.filter(([request]) => request.role === 'planner')).toHaveLength(1);
    expect(onRetainedFrame).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      transform: expect.objectContaining({ perspective: expect.any(Array) }),
    }));
    expect(controller.getSnapshot().delivery).not.toBeNull();
  });

  it.each([false, true])('binds the captured reference to the offline tone plan (clarification=%s)', async viaAnswer => {
    const size = { width: 240, height: 240 };
    const asset = (role: 'source' | 'reference', paper: readonly [number, number, number]): GeneralImageAsset => {
      const data = new Uint8Array(size.width * size.height * 4);
      for (let y = 0; y < size.height; y++) for (let x = 0; x < size.width; x++) {
        const paint = x >= 56 && x < 176 && y >= 54 && y < 182;
        data.set(paint ? [40, 58, 83, 255] : [...paper, 255], (y * size.width + x) * 4);
      }
      return { id: role, name: role, role, ...encodeGeneralImagePixels(size.width, size.height, data)! };
    };
    const source = asset('source', [213, 215, 221]);
    const reference = asset('reference', [238, 236, 234]);
    const goal = 'Match the lighting and studio backdrop to this reference.';
    const propose = vi.fn<GeneralImageWorkerPort['propose']>(async request => {
      if (!request.layerProgram?.scene.toneReference) {
        return generalImageTestTurn(request, { kind: 'question', question: 'Which studio photo should I match?', options: [] });
      }
      return generalImageTestTurn(request, request.role === 'critic'
        ? { kind: 'layer-program-review', findings: [], summary: 'Clean.' }
        : {
          kind: 'layer-program-plan', queries: [], intent: [{ id: 'tone', layerId: 'match', say: goal }],
          pre: [{ id: 'match', kind: 'patch', where: { part: 'whole-photo' },
            source: { op: 'match-reference-look', params: {} }, detail: 'none' }],
          post: [], reframe: null, summary: goal,
        });
    });
    const imageEdit = vi.fn();
    const publish = vi.fn<GeneralImageCanvasPort['publish']>(async ({ binding, form }) => ({
      status: 'published', historyEntryId: 'reference-keep', layerId: 'curves', form, binding, sourceKey: null,
    }));
    const controller = createGeneralImageTaskController({
      status: async () => ({ ...candidateFixtureStatus, layerProgram: true }), propose,
      experiment: vi.fn(), imageEdit, cancel: vi.fn(async () => {}),
    }, { capture: vi.fn(), publish });
    onTestFinished(() => controller.dispose());
    await controller.start({
      goal, assets: viaAnswer ? [source] : [source, reference], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null,
      sharePreviews: false, maxImageCostMicros: 0, maxModelCostMicros: 400_000,
    });
    if (viaAnswer) {
      expect(controller.getSnapshot().phase).toBe('needs-input');
      const completion = controller.answer('Use the attached photo.', [reference]);
      Object.assign(reference, { rgbaBase64: source.rgbaBase64 });
      await completion;
    }
    const request = propose.mock.calls.at(-1)?.[0];
    expect(request?.layerProgram?.scene.toneReference).toBe(true);
    expect(request?.previews).toEqual([]);
    expect(parseGeneralImageModelRequest(request)).not.toBeNull();
    expect(imageEdit).not.toHaveBeenCalled();
    const snapshot = controller.getSnapshot();
    expect(snapshot.candidates, snapshot.summary).toHaveLength(1);
    expect(snapshot.candidates[0]?.pixels.rgbaBase64).not.toBe(source.rgbaBase64);
    expect(publish).not.toHaveBeenCalled();
    await controller.keep();
    expect(publish).toHaveBeenCalledOnce();
    expect(publish.mock.calls[0]?.[0].frameKeep).toBeDefined();
  });

  it.each([false, true])('sends review evidence matched to the edit footprint (whole photo=%s)', async wholePhoto => {
    const edge = wholePhoto ? 1024 : 64;
    const source = makeSourceAsset(edge, edge);
    const size = { width: edge, height: edge };
    const badge = wholePhoto ? makeBoxMask(edge, edge, 0, 0, 144, 144) : makeBoxMask(edge, edge, 46, 46, 60, 60);
    const scene: LayerProgramWireScene = {
      native: size, working: size, backdrop: 'plain', subject: null, tilt: null,
      corners: ['bottom-right'], logoReference: false, upscale: false,
      parts: [wholePhoto
        ? { pick: 2, id: 'photo', kind: 'product', label: 'Photo', box: { left: 0, top: 0, right: 10000, bottom: 10000 }, reliable: true }
        : { pick: 2, id: 'badge', kind: 'mark', label: 'Badge', box: { left: 7187, top: 7187, right: 9375, bottom: 9375 }, reliable: true }],
    };
    const atlas: PartAtlas = {
      nativeSize: size, workingSize: size,
      getMask: () => wholePhoto ? badge.map(value => 255 - value) : badge,
      isReliable: () => true, listPicks: () => [2], listParts: () => [wholePhoto ? 'photo' : 'badge'],
    };
    const goal = wholePhoto ? 'Darken the background while preserving the badge.' : 'Remove the badge.';
    const propose = vi.fn<GeneralImageWorkerPort['propose']>(async req => generalImageTestTurn(req, req.role === 'critic'
      ? { kind: 'layer-program-review', findings: [], summary: 'Clean.' }
      : {
          kind: 'layer-program-plan', queries: [], intent: [{ id: 'i-edit', layerId: 'edit', say: goal }],
          pre: [wholePhoto
            ? { id: 'edit', kind: 'adjust', where: { pick: 2 }, node: { type: 'exposure', params: { exposure: -0.3 } } }
            : { id: 'edit', kind: 'patch', where: { pick: 2 }, source: { fill: [240, 240, 240] }, detail: 'none' }],
          post: [], reframe: null, summary: goal,
        }));
    const controller = createGeneralImageTaskController({
      status: async () => ({ ...candidateFixtureStatus, layerProgram: true }), propose,
      experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(async () => {}),
    }, { capture: vi.fn(), publish: vi.fn() }, { layerProgramHooks: { buildSceneAndAtlas: () => ({ scene, atlas }) } });
    onTestFinished(() => controller.dispose());
    await controller.start({
      goal, assets: [source], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null,
      sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: 400_000,
    });
    const review = propose.mock.calls.map(([request]) => request).find(request => request.role === 'critic');
    expect(review, controller.getSnapshot().summary).toBeDefined();
    expect(parseGeneralImageModelRequest(review)).not.toBeNull();
    if (!review) throw new Error('Visual review was not sent.');
    expect(review.layerProgram?.review?.instructions).toContain('Outside the edit matte: 0 changed pixels');
    // Every changed pixel of the whole-photo edit is inside a 1:1 crop, so the preview diet sends a 768 px overview.
    const shown = wholePhoto ? REVIEW_DIET_OVERVIEW_EDGE : edge;
    expect(review.previews.slice(0, 2)).toMatchObject([
      { assetId: 'overview-before', width: shown, height: shown },
      { assetId: 'overview-after', width: shown, height: shown },
    ]);
    if (wholePhoto) {
      const original = await decodePngPixels(Buffer.from(review.previews[0]!.dataUrl.split(',')[1]!, 'base64'));
      const draft = await decodePngPixels(Buffer.from(review.previews[1]!.dataUrl.split(',')[1]!, 'base64'));
      expect(draft).toMatchObject({ width: shown, height: shown });
      const at = (x: number, y: number): number => (Math.round(y * shown / edge) * shown + Math.round(x * shown / edge)) * 4;
      expect(draft.data[at(50, 50)]).toBe(original.data[at(50, 50)]);
      for (const [x, y] of [[256, 256], [900, 900]] as const) {
        expect(draft.data[at(x, y)]).toBeLessThan(original.data[at(x, y)]!);
      }
    }
    expect(review.layerProgram?.review?.instructions).toContain('full draft’s 0..10000 grid');
    const pair = review.previews.slice(2).find(preview => /^crop-\d+$/.test(preview.assetId));
    expect(pair).toBeDefined();
    if (!wholePhoto && pair) {
      const decoded = await decodePngPixels(Buffer.from(pair.dataUrl.split(',')[1]!, 'base64'));
      expect(decoded).toMatchObject({ width: 128, height: 64 });
      expect(decoded.data[(50 * 128 + 50) * 4]).toBe(220);
      expect(decoded.data[(50 * 128 + 64 + 50) * 4]).toBe(240);
    }
  });

  it('selects the cached local draft and uses its source-bound replay for one Keep', async () => {
    const size = { width: 96, height: 80 };
    const alpha = makeBoxMask(size.width, size.height, 36, 28, 56, 48);
    const data = new Uint8Array(alpha.length * 4);
    alpha.forEach((coverage, pixel) => {
      const grey = Math.floor(pixel / size.width) % 10 < 4 ? 195 : 85;
      data.set(coverage ? [225, 24, 30, 255] : [grey, grey, grey, 255], pixel * 4);
    });
    const raster = { ...size, data };
    const asset = { ...encodeGeneralImagePixels(size.width, size.height, data)!, id: 'source', name: 'Striped panel', role: 'source' as const };
    const binding = { documentId: 'doc', revision: 1, generation: 1 };
    const scene: LayerProgramWireScene = {
      native: size, working: size, backdrop: 'plain', subject: null, tilt: null, corners: [], logoReference: false, upscale: false,
      inpaintDonorAvailable: true, parts: [{ pick: 1, id: 'mark', kind: 'mark', label: 'Marked patch',
        box: { left: 3750, top: 3500, right: 5833, bottom: 6000 }, reliable: true }],
    };
    const atlas: PartAtlas = { workingSize: size, nativeSize: size, getMask: () => alpha,
      isReliable: () => true, listPicks: () => [1], listParts: () => ['mark'] };
    const propose = vi.fn<GeneralImageWorkerPort['propose']>(async request => generalImageTestTurn(request, {
      kind: 'layer-program-plan', queries: [],
      intent: [{ id: 'edit-intent', layerId: 'patch', say: 'Remove the red mark.' }],
      pre: [{ id: 'patch', kind: 'patch', where: { pick: 1 }, source: { fill: 'match-ring' }, detail: 'none' }],
      reframe: null, post: [], summary: 'Remove the red mark.',
    }));
    const imageEdit = vi.fn();
    const publish = vi.fn<GeneralImageCanvasPort['publish']>(async () => ({
      status: 'published', historyEntryId: 'keep', layerId: 'patch', form: 'overlay', binding, sourceKey: 'kept',
    }));
    const controller = createGeneralImageTaskController({
      status: async () => ({ ...candidateFixtureStatus, layerProgram: true, imageService: null }), propose,
      experiment: vi.fn(), imageEdit, cancel: vi.fn(),
    }, { capture: vi.fn(), publish }, { includeLocalVariants: true, layerProgramHooks: {
      buildSceneAndAtlas: () => ({ scene, atlas }),
      runSource: (src, crop, matte, band) => runSourceWithContext(src, crop, matte, band, { fullPhoto: raster }),
    } });
    onTestFinished(() => controller.dispose());
    await controller.start({ goal: 'Remove the red mark.', requireInitialPlan: true, assets: [asset], binding, sourceKey: 'striped',
      sharePreviews: false, maxImageCostMicros: 0, maxModelCostMicros: 400_000 });
    const initial = controller.getSnapshot();
    const option = initial.candidates.find(candidate => candidate.localVariant);
    expect(option, initial.summary).toBeDefined();
    expect(option?.localVariant?.winnerId).toBe(initial.selectedCandidateId);
    controller.selectCandidate(option!.id);
    const selected = controller.getSnapshot();
    expect(selected).toMatchObject({ selectedCandidateId: option!.id, delivery: { candidateId: option!.id },
      layerProgram: { pre: [{ source: { fill: 'match-ring' } }] } });
    expect(selected.layerProgramVerdict).not.toBeNull();
    expect(propose).toHaveBeenCalledOnce();
    expect(imageEdit).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
    await expect(controller.keep('human')).resolves.toMatchObject({ status: 'published', historyEntryId: 'keep' });
    expect(publish).toHaveBeenCalledTimes(1);
    const receipt = publish.mock.calls[0]![0];
    expect(receipt.pixels.rgbaBase64).toBe(option!.pixels.rgbaBase64);
    expect(receipt.frameKeep?.operationRaster?.programSteps).toHaveLength(1);
    const kept = renderLayerProgramPublication(raster, receipt.frameKeep!.operationRaster!.programSteps!).after.data;
    expect(kept).toEqual(decodeGeneralImagePixels(option!.pixels));
  });

  it.each(['fixed frame', 'automatic padding', 'delivery veto', 'stale ticket'] as const)(
    'opens only deliverable removal alternatives after %s', async scenario => {
      const size = { width: 96, height: 80 };
      const mark = makeBoxMask(size.width, size.height, 36, 28, 56, 48);
      const protectedNeighbour = makeBoxMask(size.width, size.height, 56, 28, 57, 48);
      const data = new Uint8Array(mark.length * 4);
      for (let i = 0; i < mark.length; i += 1) {
        const grey = Math.floor(i / size.width) % 10 < 4 ? 195 : 85;
        data.set(mark[i] || protectedNeighbour[i] ? [225, 24, 30, 255] : [grey, grey, grey, 255], i * 4);
      }
      const raster = { ...size, data };
      const originalPixels = data.slice();
      const scene: LayerProgramWireScene = {
        native: size, working: size, backdrop: 'plain',
        subject: scenario === 'automatic padding' ? { x: 0, y: 0, ...size } : null,
        tilt: null, corners: [], logoReference: false, upscale: false,
        inpaintDonorAvailable: true, parts: [
          { pick: 1, id: 'mark', kind: 'mark', label: 'Red mark',
            box: { left: 3750, top: 3500, right: 5833, bottom: 6000 }, reliable: true },
          { pick: 2, id: 'neighbour', kind: 'hardware', label: 'Red hardware',
            box: { left: 5833, top: 3500, right: 5938, bottom: 6000 }, reliable: true },
        ],
      };
      const atlas: PartAtlas = { workingSize: size, nativeSize: size, getMask: ref => 'pick' in ref && ref.pick === 2
        || 'part' in ref && ref.part === 'neighbour' ? protectedNeighbour : mark,
        isReliable: () => true, listPicks: () => [1, 2], listParts: () => ['mark', 'neighbour'] };
      const fixedFrame: ReframeSpec = { kind: 'frame', width: 0, height: 0, square: false, margin: null,
        marginPixels: null, padding: [242, 242, 242], expand: { left: 4, top: 0, right: 5, bottom: 0 } };
      const reframe: ReframeSpec = scenario === 'automatic padding'
        ? { kind: 'frame', width: 105, height: 80, square: false, margin: null, marginPixels: 0, padding: 'auto' }
        : fixedFrame;
      const propose = vi.fn<GeneralImageWorkerPort['propose']>(async request => generalImageTestTurn(request, {
        kind: 'layer-program-plan', queries: [],
        intent: [{ id: 'edit-intent', layerId: 'patch', say: 'Remove the red mark.' }],
        pre: [{ id: 'patch', kind: 'patch', where: { pick: 1 }, protect: { pick: 2 }, source: { fill: 'match-ring' }, detail: 'none' }],
        reframe, post: [], summary: 'Remove the red mark and frame the photo.',
      }));
      const { port, installedRasters } = createLargeDocumentHost(size.width, size.height, data);
      const capture = (await port.capture(new AbortController().signal))!;
      const publish = vi.fn(port.publish);
      const runSource = vi.fn<RunSourceFn>(
        (src, crop, matte, band) => runSourceWithContext(src, crop, matte, band, { fullPhoto: raster }));
      const renderFrame = vi.spyOn(framingRaster, 'renderGeneralImageFrameExtension');
      const worker = {
        status: vi.fn<GeneralImageWorkerPort['status']>(async () => ({ ...candidateFixtureStatus, imageService: null })),
        propose, experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(),
      };
      const gatePass = { pass: true, failures: [], measured: [] };
      let releaseGate!: (result: GeneralImageDeliveryGateResult) => void;
      const pendingGate = new Promise<GeneralImageDeliveryGateResult>(resolve => { releaseGate = resolve; });
      const gate = vi.fn((candidate: GeneralImageCandidate) =>
        candidate.localVariant ? pendingGate : gatePass);
      const controller = createGeneralImageTaskController(worker, { ...port, publish }, {
        includeLocalVariants: true, deliveryPolicy: { gate, gateVetoesAccept: true },
        layerProgramHooks: { buildSceneAndAtlas: () => ({ scene, atlas }), runSource },
      });
      onTestFinished(() => {
        controller.dispose();
        renderFrame.mockRestore();
        useEditorStore.getState().setDocument(null);
      });
      await controller.start({
        goal: 'Remove the red mark and frame the photo.', requireInitialPlan: true, assets: [capture.asset],
        binding: capture.binding, sourceKey: capture.sourceKey,
        sharePreviews: false, maxImageCostMicros: 0, maxModelCostMicros: 400_000,
      });
      const first = controller.getSnapshot();
      const winner = first.candidates.find(candidate => candidate.id === first.selectedCandidateId);
      expect(winner?.pixels, first.summary).toMatchObject({ width: 105, height: 80 });
      expect(first.candidates.filter(candidate => candidate.localVariant)).toHaveLength(0);
      expect(publish).not.toHaveBeenCalled();
      const sourceCalls = runSource.mock.calls.length;
      if (scenario === 'automatic padding') {
        expect(sourceCalls).toBeGreaterThan(1);
        expect(first.localAlternatives).toBeUndefined();
        return;
      }
      expect(renderFrame).toHaveBeenCalledTimes(1);
      expect(first.localAlternatives).toEqual({ winnerId: winner!.id, loading: false });
      const open = controller.openLocalAlternatives!(winner!.id);
      try {
        await vi.waitFor(() => expect(gate.mock.calls.filter(([candidate]) => candidate.localVariant)).toHaveLength(1));
        expect(controller.getSnapshot().selectedCandidateId).toBe(winner!.id);
        expect(controller.getSnapshot().localAlternatives?.loading).toBe(true);
        await controller.openLocalAlternatives!(winner!.id);
        expect(renderFrame).toHaveBeenCalledTimes(2);
        expect(runSource).toHaveBeenCalledTimes(sourceCalls);
        expect(propose).toHaveBeenCalledOnce();
        expect(worker.status).toHaveBeenCalledOnce();
        expect(worker.experiment).not.toHaveBeenCalled();
        expect(worker.imageEdit).not.toHaveBeenCalled();
        if (scenario === 'stale ticket') controller.stop();
      } finally {
        releaseGate(scenario === 'delivery veto' ? { pass: false, failures: ['product-identity'], measured: [] } : gatePass);
        await open;
      }
      const opened = controller.getSnapshot();
      const alternative = opened.candidates.find(candidate => candidate.localVariant);
      expect(opened.localAlternatives).toBeUndefined();
      expect(opened.candidates.find(candidate => candidate.id === winner!.id)?.pixels).toBe(winner!.pixels);
      expect(opened.selectedCandidateId).toBe(winner!.id);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
      if (scenario !== 'fixed frame') {
        expect(alternative).toBeUndefined();
        controller.selectCandidate(`${winner!.id}-match-ring`);
        expect(controller.getSnapshot().selectedCandidateId).toBe(winner!.id);
        expect(publish).not.toHaveBeenCalled();
        return;
      }
      expect(alternative?.frame).toEqual(winner!.frame);
      expect(alternative?.pixels.rgbaBase64).not.toBe(winner!.pixels.rgbaBase64);
      const assertOutsideMark = (out: Uint8Array) => {
        let changed = 0;
        for (let y = 0; y < size.height; y += 1) {
          for (let x = 0; x < 105; x += 1) {
            const sourceIndex = y * size.width + x - 4;
            if (x >= 4 && x < 100 && mark[sourceIndex]) continue;
            const expected = x < 4 || x >= 100 ? [242, 242, 242, 255] : data.subarray(sourceIndex * 4, sourceIndex * 4 + 4);
            if (!expected.every((value, channel) => value === out[(y * 105 + x) * 4 + channel])) changed += 1;
          }
        }
        expect(changed).toBe(0);
      };
      assertOutsideMark(decodeGeneralImagePixels(winner!.pixels)!);
      assertOutsideMark(decodeGeneralImagePixels(alternative!.pixels)!);
      controller.selectCandidate(alternative!.id);
      const kept = await controller.keep('human');
      expect(kept.status === 'published' ? kept.status : kept).toBe('published');
      expect(publish).toHaveBeenCalledOnce();
      expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
      expect(useEditorStore.getState().document?.width).toBe(105);
      const published = [...installedRasters.values()].find(image => image.width === 105);
      expect(published).toBeDefined();
      assertOutsideMark(published!.data);
      expect(published!.data).toEqual(decodeGeneralImagePixels(alternative!.pixels));
      useEditorStore.getState().undo();
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
      expect(useEditorStore.getState().document).toMatchObject({ ...size, layers: [{ id: 'base' }] });
      expect([...installedRasters.values()].some(image => image.width === 105)).toBe(false);
      expect(data).toEqual(originalPixels);
    },
  );

  it.each(['stop', 'cannot-meet'] as const)('retains the reviewed draft after %s', async ending => {
    const source = makeSourceAsset(64, 64);
    const size = { width: 64, height: 64 };
    const box = { left: 7187, top: 7187, right: 9375, bottom: 9375 };
    const scene: LayerProgramWireScene = {
      native: size, working: size, backdrop: 'plain', subject: null, tilt: null,
      corners: ['bottom-right'], logoReference: false, upscale: false,
      parts: [{ pick: 2, id: 'badge', kind: 'mark', label: 'Badge', box, reliable: true }],
    };
    const atlas: PartAtlas = {
      nativeSize: size, workingSize: size, isReliable: () => true,
      getMask: () => makeBoxMask(64, 64, 46, 46, 60, 60), listPicks: () => [2], listParts: () => ['badge'],
    };
    const doubt: Doubt = { layerId: 'edit', primitive: 'protected-detail', about: 'what', box, from: 'review', gating: true, note: 'Hardware detail was lost.' };
    const patch = { id: 'edit', kind: 'patch', where: { pick: 2 }, source: { fill: [120, 120, 120] }, detail: 'none' } as const;
    const reason = 'The patch can’t recover a piece of hardware.';
    const propose = vi.fn<GeneralImageWorkerPort['propose']>(async request => generalImageTestTurn(request,
      request.layerProgram?.mode === 'repair'
        ? ending === 'cannot-meet'
          ? { kind: 'layer-program-cannot-meet', layerId: 'edit', reason, deliverBestDraft: true, summary: reason }
          : { kind: 'layer-program-repair', targetLayerId: 'edit', queries: [], reframe: null, summary: 'Repair the finish.',
            replacementLayers: [{ ...patch, source: { fill: [180, 180, 180] } }] }
        : { kind: 'layer-program-plan', intent: [{ id: 'i-edit', layerId: 'edit', say: 'Change the badge finish.' }],
            queries: [], reframe: null, summary: 'Change the finish.', pre: [patch], post: [] }));
    let releaseReview!: (verdict: Verdict) => void;
    const nextReview = new Promise<Verdict>(resolve => { releaseReview = resolve; });
    const review = vi.fn().mockResolvedValueOnce({ state: 'look', doubts: [doubt] }).mockReturnValueOnce(nextReview);
    const binding = { documentId: 'doc', revision: 1, generation: 1 };
    const publish = vi.fn<GeneralImageCanvasPort['publish']>(async () => ({
      status: 'published', historyEntryId: 'partial-keep', layerId: 'layer-1', form: 'replacement', binding, sourceKey: 'photo-key',
    }));
    const controller = createGeneralImageTaskController({
      status: async () => ({ ...candidateFixtureStatus, layerProgram: true }), propose,
      experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(async () => {}),
    }, { capture: vi.fn(), publish }, { layerProgramHooks: {
      buildSceneAndAtlas: () => ({ scene, atlas }), review,
      nextRepair: (_program, finding) => ({ kind: 'model-prompt', layerId: 'edit', mode: 'repair-layer', rung: 'model:repair-layer', doubt: finding }),
    } });
    onTestFinished(() => controller.dispose());
    controller.setPace('until-complete');
    const task = controller.start({
      goal: 'Change the badge finish.', assets: [source], binding,
      sourceKey: null, sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: 400_000,
    });
    if (ending === 'cannot-meet') {
      await task;
      const { candidates: [draft] } = controller.getSnapshot();
      expect(draft).toBeDefined();
      expect(controller.getSnapshot()).toMatchObject({
        phase: 'partial', summary: COPY.partialDraftDetail, selectedCandidateId: draft?.id,
        delivery: { stopReason: 'repair-failed', candidateId: draft?.id },
      });
      expect(publish).not.toHaveBeenCalled();
      await expect(controller.keep('human')).resolves.toMatchObject({ status: 'published', historyEntryId: 'partial-keep' });
      expect(publish).toHaveBeenCalledTimes(1);
      return;
    }
    await vi.waitFor(() => expect(review).toHaveBeenCalledTimes(2));
    const [first, pending] = controller.getSnapshot().candidates;
    expect(pending?.review).toBe('pending');
    controller.stop();
    releaseReview({ state: 'clean', doubts: [] });
    await task;
    expect(controller.getSnapshot()).toMatchObject({
      phase: 'stopped', selectedCandidateId: first?.id, delivery: { candidateId: first?.id },
      layerProgramVerdict: { doubts: [{ note: doubt.note }] },
    });
    expect(controller.getSnapshot().candidates.find(candidate => candidate.id === pending?.id)?.review).toBe('unreviewed');
    expect(publish).not.toHaveBeenCalled();
  });

  it('lets the person keep an accepted draft shown while a later round runs, and refuses unaccepted drafts', async () => {
    const source = makeSourceAsset(64, 64);
    const size = { width: 64, height: 64 };
    const box = { left: 7187, top: 7187, right: 9375, bottom: 9375 };
    const scene: LayerProgramWireScene = {
      native: size, working: size, backdrop: 'plain', subject: null, tilt: null,
      corners: ['bottom-right'], logoReference: false, upscale: false,
      parts: [{ pick: 2, id: 'badge', kind: 'mark', label: 'Badge', box, reliable: true }],
    };
    const atlas: PartAtlas = {
      nativeSize: size, workingSize: size, isReliable: () => true,
      getMask: () => makeBoxMask(64, 64, 46, 46, 60, 60), listPicks: () => [2], listParts: () => ['badge'],
    };
    const doubt: Doubt = { layerId: 'edit', primitive: 'protected-detail', about: 'what', box, from: 'review', gating: true, note: 'Hardware detail was lost.' };
    const patch = { id: 'edit', kind: 'patch', where: { pick: 2 }, source: { fill: [120, 120, 120] }, detail: 'none' } as const;
    const propose = vi.fn<GeneralImageWorkerPort['propose']>(async request => generalImageTestTurn(request,
      request.layerProgram?.mode === 'repair'
        ? { kind: 'layer-program-repair', targetLayerId: 'edit', queries: [], reframe: null, summary: 'Repair the finish.',
          replacementLayers: [{ ...patch, source: { fill: [180, 180, 180] } }] }
        : { kind: 'layer-program-plan', intent: [{ id: 'i-edit', layerId: 'edit', say: 'Change the badge finish.' }],
            queries: [], reframe: null, summary: 'Change the finish.', pre: [patch], post: [] }));
    const waits: Array<(verdict: Verdict) => void> = [];
    const later = () => new Promise<Verdict>(resolve => { waits.push(resolve); });
    const review = vi.fn()
      .mockResolvedValueOnce({ state: 'clean', doubts: [] })
      .mockImplementationOnce(later).mockImplementationOnce(later);
    const binding = { documentId: 'doc', revision: 1, generation: 1 };
    const controller = createGeneralImageTaskController({
      status: async () => ({ ...candidateFixtureStatus, layerProgram: true }), propose,
      experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(async () => {}),
    }, { capture: vi.fn(), publish: vi.fn() }, { layerProgramHooks: {
      buildSceneAndAtlas: () => ({ scene, atlas }), review,
      nextRepair: (_program, finding) => ({ kind: 'model-prompt', layerId: 'edit', mode: 'repair-layer', rung: 'model:repair-layer', doubt: finding }),
    } });
    onTestFinished(() => controller.dispose());
    controller.setPace('until-complete');
    await controller.start({
      goal: 'Change the badge finish.', assets: [source], binding,
      sourceKey: null, sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: 400_000,
    });
    const accepted = controller.getSnapshot().candidates.find(candidate => candidate.review === 'accepted');
    expect(accepted).toBeDefined();
    const round = controller.correct('Make the finish a little lighter.');
    await vi.waitFor(() => expect(waits).toHaveLength(1));
    const arrived = controller.getSnapshot().candidates.find(candidate => candidate.id !== accepted!.id);
    expect(arrived?.review).not.toBe('accepted');
    // The accepted draft can be shown again mid-round; the unfinished one cannot be chosen.
    controller.selectCandidate(accepted!.id);
    expect(controller.getSnapshot().selectedCandidateId).toBe(accepted!.id);
    controller.selectCandidate(arrived!.id);
    expect(controller.getSnapshot().selectedCandidateId).toBe(accepted!.id);
    // A newer draft arriving from the repair does not take the choice back.
    waits[0]!({ state: 'look', doubts: [doubt] });
    await vi.waitFor(() => expect(waits).toHaveLength(2));
    expect(controller.getSnapshot().candidates.length).toBeGreaterThan(2);
    expect(controller.getSnapshot().selectedCandidateId).toBe(accepted!.id);
    controller.stop();
    waits[1]!({ state: 'clean', doubts: [] });
    await round;
  });

  it('opens a local alternative after steering a retained resize into removal and tone', async () => {
    const size = { width: 96, height: 96 };
    const mark = makeBoxMask(96, 96, 32, 32, 56, 56);
    const data = new Uint8Array(mark.length * 4);
    mark.forEach((value, pixel) => data.set(value ? [225, 24, 30, 255] : [180, 180, 180, 255], pixel * 4));
    const asset = { ...encodeGeneralImagePixels(96, 96, data)!, id: 'source', role: 'source' as const, name: 'Marked panel' };
    const binding = { documentId: 'doc', revision: 1, generation: 1 };
    const scene: LayerProgramWireScene = {
      native: size, working: size, backdrop: 'plain', subject: { x: 0, y: 0, ...size }, tilt: null, corners: [], logoReference: false, upscale: false,
      markRemoval: true, inpaintDonorAvailable: true,
      parts: [
        { id: 'mark', pick: 1, kind: 'mark', label: 'Mark', reliable: true,
          box: { left: 3333, top: 3333, right: 5833, bottom: 5833 } },
        { id: 'whole-photo', kind: 'backdrop', label: 'Whole photo', reliable: true,
          box: { left: 0, top: 0, right: 10_000, bottom: 10_000 } },
      ],
    };
    const atlas: PartAtlas = { workingSize: size, nativeSize: size,
      getMask: ref => 'part' in ref && ref.part === 'whole-photo' ? new Uint8Array(mark.length).fill(255) : mark,
      isReliable: () => true, listPicks: () => [1], listParts: () => ['mark', 'whole-photo'] };
    const source = vi.fn<RunSourceFn>((method, crop) => {
      const level = 'op' in method ? 180 : 172;
      return { ...crop, data: crop.data.map((_value, i) => i % 4 === 3 ? 255 : level) };
    });
    const propose = vi.fn<GeneralImageWorkerPort['propose']>(async request => generalImageTestTurn(request, request.role === 'critic'
      ? request.layerProgram?.review?.candidateLabels
        ? { kind: 'layer-program-rank', decision: { winner: 'A', ranking: ['A', 'B'], reason: 'Closer to the surround.', defectBox: null } }
        : { kind: 'layer-program-review', findings: [], summary: 'The mark is gone and the tone is brighter.' }
      : { kind: 'layer-program-diff', keepReframe: true, reframe: null, queries: [], removeLayerIds: [], upsertPre: [],
        upsertPost: [
          { id: 'remove', kind: 'patch', where: { pick: 1 }, source: { op: 'remove-mark',
            params: { left: 3333, top: 3333, right: 5833, bottom: 5833 } }, detail: 'none' },
          { id: 'tone', kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'exposure', params: { exposure: 0.2, blackLevel: 0 } } },
        ],
        intent: [{ id: 'rm', layerId: 'remove', say: 'Remove the printed mark.' }, { id: 'bright', layerId: 'tone', say: 'Brighten the photo.' }],
        summary: 'Remove the mark and brighten.' }));
    const publish = vi.fn<GeneralImageCanvasPort['publish']>(async () => ({
      status: 'published', historyEntryId: 'keep', layerId: 'patch', form: 'overlay', binding, sourceKey: 'kept',
    }));
    const worker = { status: async () => ({ ...candidateFixtureStatus, imageService: null }), propose,
      experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn() };
    const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish },
      { includeLocalVariants: true, layerProgramHooks: { buildSceneAndAtlas: () => ({ scene, atlas }), runSource: source } });
    onTestFinished(() => controller.dispose());
    await controller.start({ goal: 'Resize to 64 × 64', assets: [asset], binding, sourceKey: 'marked',
      sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: 400_000 });
    const resized = controller.getSnapshot().candidates[0];
    expect(resized).toMatchObject({ resize: true, pixels: { width: 64, height: 64 } });
    expect(propose).not.toHaveBeenCalled();
    await controller.correct('Also remove the printed mark and brighten the photo.');
    const before = controller.getSnapshot();
    const winner = before.candidates.find(candidate => candidate.id === before.selectedCandidateId)!;
    expect(winner).toMatchObject({ resize: true, frame: resized?.frame });
    expect(before.localAlternatives, before.summary).toEqual({ winnerId: winner.id, loading: false });
    const sourceCalls = source.mock.calls.length;
    const modelCalls = propose.mock.calls.length;
    await controller.openLocalAlternatives!(winner.id);
    const alternative = controller.getSnapshot().candidates.find(candidate => candidate.localVariant)!;
    expect(alternative).toMatchObject({ resize: true, frame: winner.frame });
    expect(alternative?.pixels.rgbaBase64).not.toBe(winner.pixels.rgbaBase64);
    expect(propose).toHaveBeenCalledTimes(modelCalls);
    expect(source).toHaveBeenCalledTimes(sourceCalls);
    expect(worker.imageEdit).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
    controller.selectCandidate(alternative.id);
    await expect(controller.keep('human')).resolves.toMatchObject({ historyEntryId: 'keep' });
    expect(publish).toHaveBeenCalledOnce();
    const steps = publish.mock.calls[0]![0].frameKeep?.operationRaster?.programSteps;
    expect(steps?.map(step => step.kind)).toEqual(['frame', 'masked-patch', 'adjust']);
    expect(steps?.[0]).toMatchObject({ frame: { resizeSource: size } });
  });

  it('shows the measured margin on a keepable draft when the visible subject is smaller than its matte', async () => {
    const size = { width: 64, height: 64 };
    const mask = makeBoxMask(64, 64, 28, 28, 36, 36);
    const rgba = new Uint8Array(64 * 64 * 4).fill(255);
    mask.forEach((value, index) => { if (value) rgba.fill(40, index * 4, index * 4 + 3); });
    const photo = encodeGeneralImagePixels(64, 64, rgba)!;
    const binding = { documentId: 'doc-1', revision: 1, generation: 1 };
    const publish = vi.fn<GeneralImageCanvasPort['publish']>(async () => ({
      status: 'published', historyEntryId: 'hist-1', layerId: 'layer-1', form: 'replacement', binding, sourceKey: 'photo-key',
    }));
    const propose = vi.fn<GeneralImageWorkerPort['propose']>(async req => generalImageTestTurn(req, {
      kind: 'layer-program-plan',
      intent: [{ id: 'i-frame', say: 'Center the product.', layerId: REFRAME_LAYER_ID }],
      queries: [],
      pre: [],
      reframe: { kind: 'frame', width: 100, height: 100, square: true, margin: 0.08, marginPixels: null, padding: [255, 255, 255], subject: { pick: 1 } },
      post: [],
      summary: 'Center the product.',
    }));
    const scene: LayerProgramWireScene = {
      native: size, working: size, backdrop: 'plain', subject: { x: 16, y: 16, width: 32, height: 32 },
      tilt: null, corners: [], logoReference: false, upscale: false,
      parts: [{ pick: 1, id: 'product', kind: 'product', label: 'Product', box: { left: 2500, top: 2500, right: 7500, bottom: 7500 }, reliable: true }],
    };
    const atlas: PartAtlas = {
      workingSize: size, nativeSize: size, getMask: () => makeBoxMask(64, 64, 16, 16, 48, 48),
      isReliable: () => true, listPicks: () => [1], listParts: () => ['product'],
    };
    const controller = createGeneralImageTaskController({
      status: async () => ({ ...candidateFixtureStatus, layerProgram: true }),
      propose, experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(),
    }, { capture: vi.fn(async () => null), publish }, {
      layerProgramHooks: { buildSceneAndAtlas: () => ({ scene, atlas }) },
    });
    onTestFinished(() => controller.dispose());
    await controller.start({
      goal: 'Prepare the product for the shop.', requireInitialPlan: true,
      assets: [{ ...photo, id: 'source', name: 'Product', role: 'source' }],
      binding, sourceKey: 'photo-key', sharePreviews: false, maxImageCostMicros: 0, maxModelCostMicros: 400_000,
    });
    expect.soft(controller.getSnapshot()).toMatchObject({
      phase: 'partial', summary: COPY.verdictLook, delivery: { basis: 'minor' },
      unmet: [expect.stringContaining('px instead of the requested 8 px')],
      layerProgramVerdict: { state: 'look', doubts: [expect.objectContaining({ from: 'measured', gating: false })] },
    });
    expect(propose).toHaveBeenCalledOnce();
    expect(publish).not.toHaveBeenCalled();
    expect((await controller.keep()).status).toBe('invalid');
    expect((await controller.keep('human')).status).toBe('published');
    expect(publish).toHaveBeenCalledOnce();
  });

  it.each([0, 6])('retains the best draft while its delivery gate is pending across %i host repairs', async repairs => {
    let settle!: (result: GeneralImageDeliveryGateResult) => void;
    const settled = new Promise<GeneralImageDeliveryGateResult>(resolve => { settle = resolve; });
    const publish = vi.fn<GeneralImageCanvasPort['publish']>();
    const propose = vi.fn<GeneralImageWorkerPort['propose']>(async req => {
      if (req.layerProgram?.mode === 'repair') {
        return generalImageTestTurn(req, {
          kind: 'layer-program-cannot-meet', layerId: 'remove',
          reason: 'The original texture is unavailable.', deliverBestDraft: true, summary: 'Removal is incomplete.',
        });
      }
      return generalImageTestTurn(req, {
        kind: 'layer-program-plan',
        intent: [{ id: 'i-remove', say: 'Remove the badge.', layerId: 'remove' }],
        queries: [],
        pre: [{ id: 'remove', kind: 'patch', where: { pick: 2 }, source: { fill: [240, 240, 240] }, detail: 'none' }],
        reframe: null, post: [], summary: 'Remove the badge.',
      });
    });
    const scene: LayerProgramWireScene = {
      native: { width: 64, height: 64 }, working: { width: 64, height: 64 },
      backdrop: 'plain', subject: null, tilt: null, corners: [], logoReference: false, upscale: false,
      parts: [{ pick: 2, id: 'badge', kind: 'mark', label: 'Badge', box: { left: 7187, top: 7187, right: 9375, bottom: 9375 }, reliable: true }],
    };
    const atlas: PartAtlas = {
      workingSize: scene.working, nativeSize: scene.native,
      getMask: () => makeBoxMask(64, 64, 46, 46, 60, 60),
      isReliable: () => true, listPicks: () => [2], listParts: () => ['badge'],
    };
    let reviewed = 0;
    let firstCandidateId: string | null = null;
    const controller = createGeneralImageTaskController({
      status: async () => ({ ...candidateFixtureStatus, layerProgram: true }),
      propose, experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(),
    }, { capture: vi.fn(async () => null), publish }, {
      deliveryPolicy: { gate: () => settled, gateVetoesAccept: true },
      layerProgramHooks: {
        buildSceneAndAtlas: () => ({ scene, atlas }),
        review: async () => {
          reviewed += 1;
          firstCandidateId ??= controller.getSnapshot().selectedCandidateId;
          return { state: 'look', doubts: [{
            layerId: 'remove', primitive: 'intent', about: 'intent', box: null, from: 'review',
            gating: true, note: 'Texture remains incomplete.',
          }] };
        },
        ...(repairs ? { nextRepair: (program, doubt) => program.attempts.length < repairs
          ? { kind: 'host-step' as const, action: 'retry-source' as const, layerId: 'remove',
              rung: `host:fixture:${program.attempts.length}`,
              patch: { source: { fill: [105 + program.attempts.length, 105, 105] as const } } }
          : { kind: 'cannot-meet' as const, layerId: 'remove', reason: 'The texture remains incomplete.', doubt } } : {}),
      },
    });
    try {
      const run = controller.start({
        goal: 'Remove the badge.', assets: [makeSourceAsset(64, 64)],
        binding: { documentId: 'doc-1', revision: 1, generation: 1 }, sourceKey: 'src-key-1',
        sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: 400_000,
      });
      await vi.waitFor(() => {
        expect(reviewed).toBe(repairs + 1);
        expect(controller.getSnapshot().phase).toBe(repairs ? 'reviewing' : 'experimenting');
      });
      expect(controller.getSnapshot().delivery).toBeNull();
      if (repairs) {
        expect(controller.getSnapshot().candidates).toHaveLength(6);
        expect(controller.getSnapshot().candidates.some(candidate => candidate.id === firstCandidateId)).toBe(true);
        settle({ pass: true, failures: [], measured: [] });
        await run;
        expect(controller.getSnapshot()).toMatchObject({
          phase: 'partial', delivery: { candidateId: firstCandidateId }, selectedCandidateId: firstCandidateId,
        });
      } else {
        expect(propose).toHaveBeenCalledTimes(2);
        settle({ pass: false, failures: ['person-identity'], measured: ['person-identity'] });
        await run;
        expect(controller.getSnapshot()).toMatchObject({ phase: 'partial', delivery: null, selectedCandidateId: null });
      }
      expect(publish).not.toHaveBeenCalled();
    } finally {
      controller.dispose();
    }
  });

  it.each([false, true])('keeps the same delivery and supports 0-token steering (device concern: %s)', async withConcern => {
    const source = makeSourceAsset(64, 64);
    const publish = vi.fn<GeneralImageCanvasPort['publish']>(async () => ({
      status: 'published',
      historyEntryId: 'hist-1',
      layerId: 'layer-1',
      form: 'replacement',
      binding: { documentId: 'doc-1', revision: 1, generation: 1 },
      sourceKey: 'src-key-1',
    }));
    const canvas: GeneralImageCanvasPort = {
      capture: vi.fn(async () => null),
      publish,
    };
    const propose = vi.fn<GeneralImageWorkerPort['propose']>(async req => {
      expect(req.layerProgram?.mode).toBe('plan');
      return generalImageTestTurn(req, {
        kind: 'layer-program-plan',
        intent: [
          { id: 'int-1', say: 'Remove the corner badge cleanly.', layerId: 'l-badge' },
          { id: 'int-2', say: 'Brighten the photo slightly.', layerId: 'l-exp' },
        ],
        queries: [],
        pre: [
          { id: 'l-badge', kind: 'patch', where: { pick: 2 }, protect: { pick: 1 }, source: { fill: 'match-ring' }, detail: 'none' },
          { id: 'l-exp', kind: 'adjust', where: { pick: 1 }, node: { type: 'exposure', params: { exposure: 0.3 }, opacity: 1 } },
        ],
        reframe: null,
        post: [],
        summary: 'Remove the corner badge and brighten the photo.',
      });
    });
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({ ...candidateFixtureStatus, layerProgram: true as const })),
      propose,
      experiment: vi.fn(),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => {}),
    };

    const scene: LayerProgramWireScene = {
      native: { width: 64, height: 64 },
      working: { width: 64, height: 64 },
      backdrop: 'plain',
      subject: { x: 8, y: 8, width: 30, height: 36 },
      tilt: null,
      corners: ['bottom-right'],
      logoReference: false,
      upscale: false,
      parts: [
        { pick: 1, id: 'subject', kind: 'product', label: 'Product', box: { left: 1250, top: 1250, right: 5937, bottom: 6875 }, reliable: true },
        { pick: 2, id: 'badge', kind: 'mark', label: 'Corner badge', box: { left: 7187, top: 7187, right: 9375, bottom: 9375 }, reliable: true },
      ],
    };
    const atlas: PartAtlas = {
      workingSize: { width: 64, height: 64 },
      nativeSize: { width: 64, height: 64 },
      getMask: ref => ('pick' in ref && ref.pick === 2) || ('part' in ref && ref.part === 'badge')
        ? makeBoxMask(64, 64, 46, 46, 60, 60)
        : makeBoxMask(64, 64, 8, 8, 38, 44),
      isReliable: () => true,
      listPicks: () => [1, 2],
      listParts: () => ['subject', 'badge'],
    };

    const controller = createGeneralImageTaskController(worker, canvas, {
      layerProgramHooks: {
        buildSceneAndAtlas: () => ({ scene, atlas }),
        review: async () => ({ state: 'clean', doubts: [] }),
      },
    });
    onTestFinished(() => controller.dispose());
    const note = 'Measured hardware tint.';
    if (withConcern) {
      const region = vi.spyOn(productRegion, 'resolveProductReviewRegion').mockImplementation((layer, _atlas, _before, matte) =>
        layer.id === 'l-badge' ? {
          product: null, compareSilhouette: false, landmarks: [], paint: matte,
          hardware: null, target: [0, 0, 0], floor: null, groundedPeers: [],
        } : null);
      const measure = vi.spyOn(productMeasurements, 'measureProductReview').mockReturnValue([{
        measurement: 'hardware', layerId: 'l-badge', primitive: 'protected-detail', about: 'what', box: null,
        concern: true, note,
      }]);
      onTestFinished(() => { region.mockRestore(); measure.mockRestore(); });
    }

    await controller.start({
      goal: 'Remove the corner badge and brighten the product.',
      assets: [source],
      binding: { documentId: 'doc-1', revision: 1, generation: 1 },
      sourceKey: 'src-key-1',
      sharePreviews: true,
      maxImageCostMicros: 0,
      maxModelCostMicros: 400_000,
    });

    const snap = controller.getSnapshot();
    expect.soft(snap).toMatchObject({ phase: 'ready', terminalReason: 'accepted', delivery: { basis: 'accepted' }, unmet: [] });
    expect(snap.layerProgram?.pre).toHaveLength(2);
    expect.soft(snap.layerProgramVerdict?.state).toBe('clean');
    expect(propose).toHaveBeenCalledTimes(1);
    // Nothing published to canvas before Keep!
    expect(publish).not.toHaveBeenCalled();

    // Parametric follow-up ("make it a bit brighter") executes at 0 additional model calls and bumps steerEpoch!
    await controller.correct('make it a bit brighter');
    const steered = controller.getSnapshot();
    expect.soft(steered).toMatchObject({
      phase: 'ready', terminalReason: 'accepted', delivery: { basis: 'accepted' }, unmet: [],
      summary: withConcern ? COPY.verdictLook : COPY.verdictClean,
    });
    expect.soft(steered.layerProgramVerdict?.doubts).toEqual([]);
    expect(steered.steerEpoch).toBe(1);
    expect(propose).toHaveBeenCalledTimes(1);

    // Keep publishes once with a retained frameKeep receipt.
    const pub = await controller.keep();
    expect(pub.status).toBe('published');
    expect(publish).toHaveBeenCalledTimes(1);
    expect(publish.mock.calls[0]?.[0].frameKeep?.operationRaster?.adjustments).toHaveLength(1);
  });

  it('pauses on ambiguous grounding without photo sharing and resumes cleanly when the person answers with a pick', async () => {
    const source = makeSourceAsset(64, 64);
    const canvas: GeneralImageCanvasPort = { capture: vi.fn(async () => null), publish: vi.fn() };
    const propose = vi.fn<GeneralImageWorkerPort['propose']>(async req => generalImageTestTurn(req, {
      kind: 'layer-program-plan',
      intent: [{ id: 'int-1', say: 'Remove the sticker.', layerId: 'l-sticker' }],
      queries: [{ id: 'sticker', query: { kind: 'find', noun: 'sticker', count: 'one' } }],
      pre: [{ id: 'l-sticker', kind: 'patch', where: { part: 'sticker' }, source: { fill: 'match-ring' }, detail: 'none' }],
      reframe: null,
      post: [],
      summary: 'Remove the sticker.',
    }));
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({ ...candidateFixtureStatus, layerProgram: true as const })),
      propose,
      experiment: vi.fn(),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => {}),
    };

    const scene: LayerProgramWireScene = {
      native: { width: 64, height: 64 },
      working: { width: 64, height: 64 },
      backdrop: 'plain',
      subject: null,
      tilt: null,
      corners: ['bottom-right'],
      logoReference: false,
      upscale: false,
      parts: [
        { pick: 1, id: 'm1', kind: 'mark', label: 'Top sticker', box: { left: 1000, top: 1000, right: 2500, bottom: 2500 }, reliable: true },
        { pick: 2, id: 'm2', kind: 'mark', label: 'Corner badge', box: { left: 7187, top: 7187, right: 9375, bottom: 9375 }, reliable: true },
      ],
    };
    const atlas: PartAtlas = {
      workingSize: { width: 64, height: 64 },
      nativeSize: { width: 64, height: 64 },
      getMask: ref => ('pick' in ref && ref.pick === 2) ? makeBoxMask(64, 64, 46, 46, 60, 60) : makeBoxMask(64, 64, 6, 6, 16, 16),
      isReliable: () => true,
      listPicks: () => [1, 2],
      listParts: () => ['m1', 'm2'],
    };

    const controller = createGeneralImageTaskController(worker, canvas, {
      layerProgramHooks: {
        buildSceneAndAtlas: () => ({ scene, atlas }),
        groundQuery: entry => ({
          kind: 'ambiguous',
          id: entry.id,
          query: entry.query,
          noun: 'sticker',
          candidates: [
            { pick: 1, label: 'Top sticker', box: { left: 1000, top: 1000, right: 2500, bottom: 2500 } },
            { pick: 2, label: 'Corner badge', box: { left: 7187, top: 7187, right: 9375, bottom: 9375 } },
          ],
        }),
        review: async () => ({ state: 'clean', doubts: [] }),
      },
    });

    await controller.start({
      goal: 'Remove the sticker.',
      assets: [source],
      binding: { documentId: 'doc-1', revision: 1, generation: 1 },
      sourceKey: 'src-key-1',
      sharePreviews: false,
      maxImageCostMicros: 0,
      maxModelCostMicros: 400_000,
    });

    const paused = controller.getSnapshot();
    expect(paused.phase).toBe('needs-input');
    expect(paused.groundingQuestion?.picks).toHaveLength(2);

    await controller.answer('2. Corner badge');
    const resolved = controller.getSnapshot();
    expect(resolved.phase).toBe('ready');
    expect(resolved.groundingQuestion).toBeNull();
    // Resumed without making a second Plan model call!
    expect(propose).toHaveBeenCalledTimes(1);
    controller.dispose();
  });

  it('binds Ask choices to the scene and intent, preserving preview and native Keep across overflow', async () => {
    const working = { width: 160, height: 160 };
    const native = { width: 321, height: 323 };
    const painted = (size: typeof working) => {
      const data = new Uint8Array(size.width * size.height * 4).fill(240);
      for (let p = 0; p < size.width * size.height; p++) data[p * 4 + 3] = 255;
      for (const [x0, y0, x1, y1] of sceneOverflowTags) {
        for (let y = Math.round(y0 * size.height / 1000); y < Math.round(y1 * size.height / 1000); y++) {
          for (let x = Math.round(x0 * size.width / 1000); x < Math.round(x1 * size.width / 1000); x++) {
            data.set([48, 48, 48], (y * size.width + x) * 4);
          }
        }
      }
      return { ...size, data };
    };
    const raster = painted(working);
    const nativeRaster = painted(native);
    const source = { id: 'source', role: 'source' as const, name: 'Lockers',
      ...encodeGeneralImagePixels(working.width, working.height, raster.data)! };
    const binding = { documentId: 'locker-photo', revision: 1, generation: 1 };
    const start = async (mode: Parameters<typeof buildScenePickFixture>[2], sharePreviews = false) => {
      const built = buildScenePickFixture(source, native, mode);
      const propose = vi.fn<GeneralImageWorkerPort['propose']>(async req => generalImageTestTurn(req, {
        kind: 'layer-program-plan',
        intent: [{ id: 'i-tag', layerId: 'remove-tag', say: 'Remove the number tag.' }],
        queries: [{ id: 'tag', query: { kind: 'find', noun: 'number tag', count: 'one' } }],
        pre: [{ id: 'remove-tag', kind: 'patch', where: { part: 'tag' }, source: { fill: 'match-ring' }, detail: 'none' }],
        reframe: null, post: [], summary: 'Remove the number tag.',
      }));
      const publish = vi.fn<GeneralImageCanvasPort['publish']>(async () => ({
        status: 'published', historyEntryId: 'keep-tag', layerId: 'tag', form: 'overlay', binding, sourceKey: 'kept',
      }));
      const controller = createGeneralImageTaskController({
        status: async () => ({ ...candidateFixtureStatus, imageService: null, layerProgram: true }),
        propose, experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(),
      }, { capture: vi.fn(), publish }, {
        allowSharedGroundingQuestion: true,
        layerProgramHooks: { buildSceneAndAtlas: () => built, review: async () => ({ state: 'clean', doubts: [] }) },
      });
      onTestFinished(() => controller.dispose());
      await controller.start({
        goal: 'Remove the number tag.', nativeSourceSize: native, assets: [source], requireInitialPlan: true,
        binding, sourceKey: 'locker-photo', sharePreviews, maxImageCostMicros: 0, maxModelCostMicros: 400_000,
      });
      expect(controller.getSnapshot()).toMatchObject({ phase: 'needs-input', candidates: [] });
      expect(publish).not.toHaveBeenCalled();
      return { ...built, controller, propose, publish };
    };
    const keep = async (task: Awaited<ReturnType<typeof start>>) => {
      const view = task.controller.getSnapshot();
      expect(view.phase, view.error ?? view.summary).toBe('ready');
      expect(view.groundingQuestion).toBeNull();
      expect(task.propose).toHaveBeenCalledOnce();
      expect(task.publish).not.toHaveBeenCalled();
      await expect(task.controller.keep()).resolves.toMatchObject({ status: 'published' });
      expect(task.publish).toHaveBeenCalledOnce();
      const receipt = task.publish.mock.calls[0]![0];
      const preview = decodeGeneralImagePixels(receipt.pixels)!;
      const kept = renderLayerProgramPublication(nativeRaster, receipt.frameKeep!.operationRaster!.programSteps!).after.data;
      const pixel = (size: typeof working, x: number, y: number) => (Math.floor(y * size.height) * size.width + Math.floor(x * size.width)) * 4;
      for (const [size, bytes] of [[working, preview], [native, kept]] as const) {
        expect(bytes[pixel(size, .36, .279)]).toBe(48);
        expect(bytes[pixel(size, .45, .275)]).toBeGreaterThan(48);
        const original = size === working ? raster.data : nativeRaster.data;
        const bounds = size === working ? task.parts[1]!.bounds.working : task.parts[1]!.bounds.native;
        let changedOutside = 0;
        for (let y = 0; y < size.height; y++) for (let x = 0; x < size.width; x++) {
          if (x >= bounds.x && x < bounds.x + bounds.width && y >= bounds.y && y < bounds.y + bounds.height) continue;
          const offset = (y * size.width + x) * 4;
          if (bytes.subarray(offset, offset + 4).some((value, channel) => value !== original[offset + channel])) changedOutside++;
        }
        expect(changedOutside).toBe(0);
      }
      return { preview, kept };
    };

    const ordinary = await start('ordinary');
    const low = ordinary.controller.getSnapshot().groundingQuestion!;
    const lowPick = ordinary.sceneModel.getPickForPart(ordinary.parts[1]!.name)!;
    expect(low.picks.map(pick => pick.pick)).toEqual(ordinary.parts.map(part => ordinary.sceneModel.getPickForPart(part.name)));
    const lowRevision = ordinary.controller.getSnapshot().intentRevision;
    await ordinary.controller.answer(String(lowPick), [], undefined, { question: { ...low } });
    expect(ordinary.controller.getSnapshot().intentRevision).toBe(lowRevision);
    await ordinary.controller.answer(String(lowPick), [], undefined, { question: low });
    const baseline = await keep(ordinary);
    expect(ordinary.controller.getSnapshot().layerProgram?.pre[0]?.where).toEqual({ pick: lowPick });

    const overflow = await start('overflow');
    const before = overflow.controller.getSnapshot();
    const question = before.groundingQuestion!;
    expect(overflow.sceneModel.getPickForPart(overflow.parts[0]!.name)).toBeGreaterThan(32);
    expect(question.picks.map(pick => [pick.pick, pick.label])).toEqual([[1, 'Number tag'], [2, 'Number tag']]);
    for (const text of ['0', '3', '34', 'Number tag', '2. Other tag']) {
      await overflow.controller.answer(text, [], undefined, { question });
    }
    await overflow.controller.answer('2', [], undefined, { question: { ...question } });
    expect(overflow.controller.getSnapshot()).toEqual(before);

    overflow.sceneModel.registerPart({ ...overflow.parts[0]! });
    await overflow.controller.answer('1', [], undefined, { question });
    const refreshed = overflow.controller.getSnapshot();
    expect(refreshed).toMatchObject({ phase: 'needs-input', intentRevision: before.intentRevision, candidates: [] });
    expect(refreshed.groundingQuestion).not.toBe(question);
    expect(refreshed.groundingQuestion).toMatchObject({ point: true, picks: [] });
    await overflow.controller.answer('2', [], undefined, { question });
    expect(overflow.controller.getSnapshot()).toEqual(refreshed);
    await overflow.controller.answer('', [], undefined, { question: refreshed.groundingQuestion!, point: { x: 4500, y: 2750 } });
    expect(await keep(overflow)).toEqual(baseline);
    expect(overflow.controller.getSnapshot().layerProgram?.pre[0]?.where).toEqual({ part: overflow.parts[1]!.name });

    const numbered = await start('overflow', true);
    await numbered.controller.answer('2. Number tag', [], undefined, { question: numbered.controller.getSnapshot().groundingQuestion! });
    expect(await keep(numbered)).toEqual(baseline);

    const point = await start('point');
    const paused = point.controller.getSnapshot();
    const pointQuestion = paused.groundingQuestion!;
    expect(pointQuestion).toMatchObject({ point: true, picks: [] });
    for (const invalid of [{ x: 10_000, y: 2750 }, { x: 0, y: 0 }]) {
      await point.controller.answer('', [], undefined, { question: pointQuestion, point: invalid });
    }
    expect(point.controller.getSnapshot()).toEqual(paused);
    await point.controller.answer('', [], undefined, { question: pointQuestion, point: { x: 4500, y: 2750 } });
    expect(await keep(point)).toEqual(baseline);
  });

  it.each([
    { goal: 'Use the image model to replace the corner badge.', expectedDispatches: 1 },
    { goal: 'Clean the corner badge.', expectedDispatches: 0 },
    { goal: 'Do not use the image model to clean the corner badge.', expectedDispatches: 0 },
  ])('admits a grounded first-plan generative source with explicit authority only ($goal)', async ({ goal, expectedDispatches }) => {
    const source = makeSourceAsset(64, 64);
    const { port: canvas } = createLargeDocumentHost(64, 64, decodeGeneralImagePixels(source)!);
    const { binding, sourceKey } = (await canvas.capture(new AbortController().signal))!;
    onTestFinished(() => useEditorStore.getState().setDocument(null));
    const imageEdit = vi.fn<GeneralImageWorkerPort['imageEdit']>(async req => {
      // Return a hostile full-crop edit (mutating everything to 235) — device pixel lock must keep outside pixels identical!
      const out = new Uint8Array(req.source.width * req.source.height * 4);
      for (let i = 0; i < out.length; i += 4) {
        out[i] = 235; out[i + 1] = 235; out[i + 2] = 235; out[i + 3] = 255;
      }
      return {
        pixels: encodeGeneralImagePixels(req.source.width, req.source.height, out)!,
        summary: 'Generated replacement.',
        measurements: {},
        chargedMicros: 50_000,
        reservedMicros: req.maxCostMicros,
        costStatus: 'actual' as const,
        usage: { textInputTokens: 10, imageInputTokens: 10, cachedTextInputTokens: 0, cachedImageInputTokens: 0, imageOutputTokens: 10 },
      };
    });
    const propose = vi.fn<GeneralImageWorkerPort['propose']>(async req => {
      if (req.layerProgram?.mode === 'plan') {
        return generalImageTestTurn(req, {
          kind: 'layer-program-plan',
          intent: [{ id: 'int-1', say: 'Replace the corner badge seamlessly.', layerId: 'l-gen' }],
          queries: [],
          pre: [{ id: 'l-gen', kind: 'patch', where: { pick: 2 }, source: { generative: { prompt: 'Clean studio background', refs: [] } }, detail: 'none' }],
          reframe: null,
          post: [],
          summary: 'Replace the corner badge seamlessly.',
        });
      }
      if (req.layerProgram?.mode === 'repair') {
        expect(req.layerProgram.refusedRungs).toContain('source:generative');
        return generalImageTestTurn(req, {
          kind: 'layer-program-repair', targetLayerId: 'l-gen', queries: [], reframe: null,
          replacementLayers: [{ id: 'l-gen', kind: 'patch', where: { pick: 2 }, source: { fill: 'match-ring' }, detail: 'none' }],
          summary: 'Use an on-device fill.',
        });
      }
      expect(req.layerProgram?.mode).toBe('review');
      expect(req.previews.length).toBeGreaterThanOrEqual(2);
      expect(req.previews.length).toBeLessThanOrEqual(10);
      return generalImageTestTurn(req, {
        kind: 'layer-program-review',
        findings: [{
          layerId: 'l-gen',
          primitive: 'surface',
          about: 'what',
          result: 'pass',
          box: null,
          preExisting: false,
          matchesControl: false,
          note: 'Clean seamless replacement.',
        }],
        summary: 'Clean.',
      });
    });
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({
        ...candidateFixtureStatus,
        layerProgram: true as const,
        imageService: {
          provider: 'openai' as const,
          model: 'gpt-image-1',
          executionRevision: 'openai-v1',
          maxCostMicrosPerCall: 500_000,
          recipientLabel: 'OpenAI',
        },
      })),
      propose,
      experiment: vi.fn(),
      imageEdit,
      cancel: vi.fn(async () => {}),
    };
    const scene: LayerProgramWireScene = {
      native: { width: 64, height: 64 },
      working: { width: 64, height: 64 },
      backdrop: 'plain',
      subject: { x: 8, y: 8, width: 24, height: 24 },
      tilt: null,
      corners: ['bottom-right'],
      logoReference: false,
      upscale: false,
      generativeEditAvailable: true,
      parts: [
        { pick: 1, id: 'subject', kind: 'product', label: 'Product', box: { left: 1250, top: 1250, right: 5000, bottom: 5000 }, reliable: true },
        { pick: 2, id: 'badge', kind: 'mark', label: 'Corner badge', box: { left: 7187, top: 7187, right: 9375, bottom: 9375 }, reliable: true },
      ],
    };
    const atlas: PartAtlas = {
      workingSize: { width: 64, height: 64 },
      nativeSize: { width: 64, height: 64 },
      getMask: ref => ('pick' in ref && ref.pick === 2) ? makeBoxMask(64, 64, 46, 46, 60, 60) : makeBoxMask(64, 64, 8, 8, 32, 32),
      isReliable: () => true,
      listPicks: () => [1, 2],
      listParts: () => ['subject', 'badge'],
    };

    const controller = createGeneralImageTaskController(worker, canvas, {
      layerProgramHooks: {
        buildSceneAndAtlas: () => ({ scene, atlas }),
        // Intentionally NO custom runSource or review hooks: exercises real generative Source bridge + real L3 default reviewer!
      },
    });

    await controller.start({
      goal,
      assets: [source],
      binding,
      sourceKey,
      sharePreviews: true,
      maxImageCostMicros: 500_000,
      maxModelCostMicros: 400_000,
    });

    const snap = controller.getSnapshot();
    expect(imageEdit).toHaveBeenCalledTimes(expectedDispatches);
    expect(snap.imageCostMicros).toBe(expectedDispatches * 50_000);
    expect(snap.imageHeldMicros ?? 0).toBe(0);
    if (expectedDispatches) {
      expect(snap.phase).toBe('ready');
      expect(propose).toHaveBeenCalledTimes(2); // 1 Plan + 1 stateless L3 Review
      await expect(controller.keep('human')).resolves.toMatchObject({ status: 'published' });
      expect(aiMadeIn(useEditorStore.getState().document!)).toBe('part');
    } else {
      expect(propose).toHaveBeenCalledOnce();
      expect(propose.mock.calls[0]?.[0]).toMatchObject({
        layerProgram: { mode: 'plan', refusedRungs: ['source:generative'] },
      });
      expect(snap.layerProgram).toBeUndefined();
    }
    controller.dispose();
  });

  it('builds real Tier-0 SceneModel and PartAtlas via L1 when no custom buildSceneAndAtlas hook is supplied', async () => {
    const source = makeSourceAsset(64, 64);
    const canvas: GeneralImageCanvasPort = {
      capture: vi.fn(async () => null),
      publish: vi.fn(),
    };
    const propose = vi.fn<GeneralImageWorkerPort['propose']>(async req => {
      const lp = req.layerProgram!;
      expect(lp.mode).toBe('plan');
      expect(lp.scene.parts.length).toBeGreaterThanOrEqual(1);
      const firstPick = lp.scene.parts[0]!.pick!;
      return generalImageTestTurn(req, {
        kind: 'layer-program-plan',
        intent: [{ id: 'int-1', say: 'Brighten the scene.', layerId: 'l-exp' }],
        queries: [],
        pre: [{ id: 'l-exp', kind: 'adjust', where: { pick: firstPick }, node: { type: 'exposure', params: { exposure: 0.4 }, opacity: 1 } }],
        reframe: null,
        post: [],
        summary: 'Brighten the scene.',
      });
    });
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({ ...candidateFixtureStatus, layerProgram: true as const })),
      propose,
      experiment: vi.fn(),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => {}),
    };

    const controller = createGeneralImageTaskController(worker, canvas, {
    });
    await controller.start({
      goal: 'Brighten the scene.',
      assets: [source],
      binding: { documentId: 'doc-1', revision: 1, generation: 1 },
      sourceKey: 'src-key-1',
      sharePreviews: false,
      maxImageCostMicros: 0,
      maxModelCostMicros: 400_000,
    });
    const snap = controller.getSnapshot();
    expect(snap.phase).toBe('ready');
    expect(snap.layerProgram?.pre[0]?.id).toBe('l-exp');
    expect(propose).toHaveBeenCalledTimes(1);
    controller.dispose();
  });

  it('routes a billing-refused generative Source into a monotonic refused attempt and on-device repair instead of failing', async () => {
    const canvas: GeneralImageCanvasPort = {
      capture: vi.fn(async () => null),
      publish: vi.fn(),
    };
    const source = makeSourceAsset(64, 64);
    let firstPick = 1;
    const propose = vi.fn(async (req: GeneralImageModelRequest) => {
      const lp = req.layerProgram!;
      if (lp.mode === 'plan') {
        expect(req.imageServicesAllowed).toBe(true);
        firstPick = lp.scene.parts[0]!.pick!;
        return generalImageTestTurn(req, {
          kind: 'layer-program-plan',
          intent: [{ id: 'int-1', say: 'Replace background with solid white.', layerId: 'l-bg' }],
          queries: [],
          pre: [{ id: 'l-bg', kind: 'patch', where: { pick: firstPick }, source: { generative: { prompt: 'White studio backdrop', refs: [] } }, detail: 'none' }],
          reframe: null,
          post: [],
          summary: 'Try generative backdrop.',
        });
      }
      expect(lp.mode).toBe('repair');
      expect(req.imageServicesAllowed).toBe(false);
      expect(lp.refusedRungs).toContain('source:generative');
      return generalImageTestTurn(req, {
        kind: 'layer-program-repair',
        targetLayerId: 'l-bg',
        queries: [],
        replacementLayers: [
          { id: 'l-bg', kind: 'patch', where: { pick: firstPick }, source: { fill: [255, 255, 255] }, detail: 'none' },
        ],
        reframe: null,
        summary: 'Switched to on-device solid white fill.',
      });
    });
    const imageEdit = vi.fn(async () => {
      throw new GeneralImageImageServiceError('billing', 'sent', undefined, undefined, {
        chargedMicros: 500_000,
        costStatus: 'upper-bound',
        reservedMicros: 500_000,
      });
    });
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({
        ...candidateFixtureStatus,
        layerProgram: true as const,
        imageService: { provider: 'openai', model: 'gpt-image-2.6-sunburst', maxCostMicrosPerCall: 500_000, executionRevision: 'rev-1' },
      })),
      propose,
      experiment: vi.fn(),
      imageEdit,
      cancel: vi.fn(async () => {}),
    };
    const controller = createGeneralImageTaskController(worker, canvas);
    await controller.start({
      goal: 'Use the image model to replace the background with solid white.',
      assets: [source],
      binding: { documentId: 'doc-1', revision: 1, generation: 1 },
      sourceKey: 'src-key-1',
      sharePreviews: false,
      maxImageCostMicros: 1_000_000,
      maxModelCostMicros: 400_000,
    });
    // Authorize whole-photo scope so the generative Source reaches worker.imageEdit and hits the billing refusal.
    if (controller.getSnapshot().phase === 'needs-input') {
      await controller.authorizeWholePhoto?.();
    }
    const snap = controller.getSnapshot();
    expect(imageEdit).toHaveBeenCalledTimes(1);
    expect(snap.phase).toBe('ready');
    expect(snap.layerProgram?.attempts.some(a => a.outcome === 'refused' && a.sourceKind === 'source:generative')).toBe(true);
    controller.dispose();
  });

  it('ends as unsupported naming the criterion without calling imageEdit when imageService is off', async () => {
    const canvas: GeneralImageCanvasPort = {
      capture: vi.fn(async () => null),
      publish: vi.fn(),
    };
    const source = makeSourceAsset(64, 64);
    const propose = vi.fn(async (req: GeneralImageModelRequest) => {
      expect(req.imageServicesAllowed).toBe(false);
      expect(req.layerProgram?.scene.generativeEditAvailable).toBeUndefined();
      expect(req.layerProgram?.refusedRungs).toContain('source:generative');
      return generalImageTestTurn(req, {
        kind: 'layer-program-cannot-meet',
        layerId: null,
        reason: 'Replacing the background with a sunlit coastal scene requires a generative image service.',
        deliverBestDraft: false,
        summary: 'Requires a generative image service.',
      });
    });
    const imageEdit = vi.fn();
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({ ...candidateFixtureStatus, layerProgram: true as const, imageService: null })),
      propose,
      experiment: vi.fn(),
      imageEdit,
      cancel: vi.fn(async () => {}),
    };
    const controller = createGeneralImageTaskController(worker, canvas);
    await controller.start({
      goal: 'Replace the studio backdrop with a sunlit coastal beach.',
      assets: [source],
      binding: { documentId: 'doc-1', revision: 1, generation: 1 },
      sourceKey: 'src-key-1',
      sharePreviews: false,
      maxImageCostMicros: 0,
      maxModelCostMicros: 400_000,
    });
    const snap = controller.getSnapshot();
    expect(imageEdit).not.toHaveBeenCalled();
    expect(snap.phase).toBe('unsupported');
    expect(snap.summary).toContain('generative image service');
    controller.dispose();
  });

  it('advertises worker recolor-surface/ground-composite without legacy localSkills and pads worker source context crops', async () => {
    const canvas: GeneralImageCanvasPort = {
      capture: vi.fn(async () => null),
      publish: vi.fn(),
    };
    const width = 160;
    const height = 160;
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const idx = (y * width + x) * 4;
        data[idx] = (x * 3) % 256;
        data[idx + 1] = (y * 3) % 256;
        data[idx + 2] = 160;
        data[idx + 3] = 255;
      }
    }
    const source: GeneralImageAsset = {
      id: 'source',
      name: 'Textured',
      role: 'source',
      ...encodeGeneralImagePixels(width, height, data)!,
    };
    const observedCropSizes: { kind: string; width: number; height: number }[] = [];
    let advertisedLocalSkills: string | undefined;
    const runLayerSource = vi.fn(async (req: Parameters<NonNullable<GeneralImageWorkerPort['runLayerSource']>>[0]) => {
      if (req.kind === 'lama') {
        observedCropSizes.push({ kind: req.kind, width: req.crop.width, height: req.crop.height });
        return { kind: 'pixels' as const, pixels: req.crop, summary: 'Inpainted with context.', measurements: {} };
      }
      return { kind: 'refused' as const, sourceKind: `worker:${req.kind}`, reason: 'Unused in test.' };
    });
    const propose = vi.fn(async (req: GeneralImageModelRequest) => {
      const lp = req.layerProgram!;
      if (lp.mode === 'plan') {
        advertisedLocalSkills = lp.scene.localSkills;
        return generalImageTestTurn(req, {
          kind: 'layer-program-plan',
          intent: [{ id: 'int-1', say: 'Inpaint center mark.', layerId: 'l-mark' }],
          queries: [{ id: 'q-mark', query: { kind: 'mark-stroke', near: { left: 4500, top: 4500, right: 5500, bottom: 5500 } } }],
          pre: [{ id: 'l-mark', kind: 'patch', where: { part: 'q-mark' }, source: { inpaint: 'lama' }, detail: 'none' }],
          reframe: null,
          post: [],
          summary: 'Inpaint center mark with LaMa.',
        });
      }
      return generalImageTestTurn(req, {
        kind: 'layer-program-review',
        findings: [],
        summary: 'Clean.',
      });
    });
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({
        ...candidateFixtureStatus,
        layerProgram: true as const,
        imageService: null,
        // Intentionally omit legacy `localSkills`: worker advertises runnable `layerSources` directly.
        layerSources: ['recolor-surface', 'remove-mark', 'donor', 'lama', 'ground-composite'] as const,
      })),
      propose,
      experiment: vi.fn(),
      imageEdit: vi.fn(),
      runLayerSource,
      cancel: vi.fn(async () => {}),
    };
    const controller = createGeneralImageTaskController(worker, canvas);
    await controller.start({
      goal: 'Remove the mark.',
      assets: [source],
      binding: { documentId: 'doc-1', revision: 1, generation: 1 },
      sourceKey: 'src-key-1',
      sharePreviews: false,
      maxImageCostMicros: 0,
      maxModelCostMicros: 400_000,
    });
    expect(advertisedLocalSkills).toBe('qualified');
    // The 16x16 mark box (plus 12 px runner band = 40x40) must receive 48 px worker context padding (> 100x100).
    expect(observedCropSizes.length).toBeGreaterThanOrEqual(1);
    expect(observedCropSizes.length).toBeLessThanOrEqual(2);
    for (const crop of observedCropSizes) {
      expect(crop.width).toBeGreaterThanOrEqual(112);
      expect(crop.height).toBeGreaterThanOrEqual(112);
    }
    controller.dispose();
  });
});

it('admits one default review for a safe draft and its unresolved target', async () => {
  const source = makeSourceAsset(64, 64);
  const parts: LayerProgramWireScene['parts'] = [
    { pick: 1, id: 'left', kind: 'mark', label: 'Left sticker', box: { left: 1250, top: 1250, right: 2500, bottom: 2500 }, reliable: true },
    { pick: 2, id: 'right', kind: 'mark', label: 'Right sticker', box: { left: 3750, top: 1250, right: 5000, bottom: 2500 }, reliable: true },
    { pick: 3, id: 'safe', kind: 'mark', label: 'Corner badge', box: { left: 7187, top: 7187, right: 9375, bottom: 9375 }, reliable: true },
  ];
  const scene: LayerProgramWireScene = {
    native: { width: 64, height: 64 }, working: { width: 64, height: 64 }, backdrop: 'plain', subject: null, tilt: null, corners: [], logoReference: false, upscale: false, parts,
  };
  const masks = [makeBoxMask(64, 64, 8, 8, 16, 16), makeBoxMask(64, 64, 24, 8, 32, 16), makeBoxMask(64, 64, 46, 46, 60, 60)];
  const atlas: PartAtlas = {
    workingSize: source, nativeSize: source,
    getMask: ref => masks[('pick' in ref ? ref.pick : 0) - 1] ?? null,
    isReliable: ref => 'pick' in ref && ref.pick >= 1 && ref.pick <= 3,
    listPicks: () => [1, 2, 3], listParts: () => parts.map(part => part.id),
  };
  const propose = vi.fn<GeneralImageWorkerPort['propose']>(async request => {
    if (request.layerProgram?.mode === 'plan') return generalImageTestTurn(request, {
      kind: 'layer-program-plan',
      queries: [{ id: 'which', query: { kind: 'find', noun: 'sticker', count: 'one' } }],
      intent: [{ id: 'i-safe', layerId: 'safe', say: 'Remove the badge.' }, { id: 'i-paint', layerId: 'paint', say: 'Paint the sticker blue.' }],
      pre: [
        { id: 'safe', kind: 'patch', where: { pick: 3 }, source: { fill: [240, 240, 240] }, detail: 'none' },
        { id: 'paint', kind: 'patch', where: { part: 'which' }, source: { fill: [15, 88, 225] }, detail: 'none' },
      ],
      post: [], reframe: null, summary: 'Remove the badge and paint the sticker.',
    });
    return generalImageTestTurn(request, {
      kind: 'layer-program-review', findings: [], summary: 'The safe edit is clean.',
      ...(request.layerProgram?.review?.groundingQuestions ? { groundingPicks: [{ queryId: 'which', selectedPick: 2 }] } : {}),
    });
  });
  const controller = createGeneralImageTaskController({
    status: async () => ({ ...candidateFixtureStatus, layerProgram: true, imageService: null }),
    propose, imageEdit: vi.fn(), experiment: vi.fn(), cancel: vi.fn(),
  }, { capture: vi.fn(async () => null), publish: vi.fn() }, {
    layerProgramHooks: {
      buildSceneAndAtlas: () => ({ scene, atlas }),
      groundQuery: entry => ({
        kind: 'ambiguous', id: entry.id, query: entry.query, noun: 'sticker',
        candidates: parts.slice(0, 2).flatMap(part => part.pick ? [{ pick: part.pick, label: part.label, box: part.box }] : []),
      }),
    },
  });
  try {
    await controller.start({
      goal: 'Remove the badge and paint the sticker blue.', assets: [source],
      binding: { documentId: 'doc-batch', revision: 1, generation: 1 }, sourceKey: 'batch-fixture',
      sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: 400_000,
    });
    const reviews = propose.mock.calls.map(([request]) => request).filter(request => request.layerProgram?.mode === 'review');
    expect(parseGeneralImageModelRequest(reviews[0])).not.toBeNull();
    expect(reviews).toHaveLength(1);
    expect(reviews[0]?.layerProgram?.review?.groundingQuestions).toHaveLength(1);
    const view = controller.getSnapshot();
    expect(view.layerProgram?.pre.find(layer => layer.id === 'paint')?.where).toEqual({ pick: 2 });
    const keptDraft = decodeGeneralImagePixels(view.candidates.at(-1)!.pixels)!;
    expect([...keptDraft.subarray((10 * 64 + 27) * 4, (10 * 64 + 27) * 4 + 3)]).toEqual([15, 88, 225]);
    expect([...keptDraft.subarray((10 * 64 + 10) * 4, (10 * 64 + 10) * 4 + 3)]).toEqual([240, 240, 240]);
    expect(view.layerProgramVerdict?.state).toBe('look');
  } finally {
    controller.dispose();
  }
});

it('rejects a selected marked-area alternate after its request revision changes', async () => {
  const width = 96, height = 80;
  const source = new Uint8Array(width * height * 4);
  const permitted = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const grey = y % 10 < 4 ? 195 : 85;
      source.set(x >= 36 && x < 56 && y >= 28 && y < 48 ? [225, 24, 30, 255] : [grey, grey, grey, 255], i * 4);
      permitted[i] = x >= 20 && x < 73 && y >= 13 && y < 65 ? 1 : 0;
    }
  }
  const { port } = createLargeDocumentHost(width, height, source);
  const capture = (await port.capture(new AbortController().signal, {
    selection: 'editable', areaEdit: true, areaMask: permitted, providerTarget: { provider: 'python', candidateCount: 1 },
  }))!;
  expect(capture?.canonicalRegionKey).toBeTruthy();
  const size = { width: capture.asset.width, height: capture.asset.height };
  const roi = capture.areaEdit!.cropRect;
  const target = { x0: 36 - roi.x, y0: 28 - roi.y, x1: 56 - roi.x, y1: 48 - roi.y };
  const alpha = makeBoxMask(size.width, size.height, target.x0, target.y0, target.x1, target.y1);
  const raster = { ...size, data: decodeGeneralImagePixels(capture.asset)! };
  const scene: LayerProgramWireScene = {
    native: size, working: size, backdrop: 'plain', subject: null, tilt: null, corners: [],
    logoReference: false, upscale: false, inpaintDonorAvailable: true, parts: [{ pick: 1, id: 'mark', kind: 'mark', label: 'Marked patch',
      box: { left: Math.round(target.x0 / size.width * 10000), top: Math.round(target.y0 / size.height * 10000),
        right: Math.round(target.x1 / size.width * 10000), bottom: Math.round(target.y1 / size.height * 10000) }, reliable: true }],
  };
  const atlas: PartAtlas = { workingSize: size, nativeSize: size, getMask: () => alpha, isReliable: () => true,
    listPicks: () => [1], listParts: () => ['mark'] };
  const status = { ...candidateFixtureStatus, layerProgram: true as const, imageService: null };
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  let delayingStatus = false;
  const worker: GeneralImageWorkerPort = {
    async status() { if (delayingStatus) await hold; return status; },
    async propose(request) { return generalImageTestTurn(request, {
      kind: 'layer-program-plan', queries: [],
      intent: [{ id: 'edit-intent', layerId: 'patch', say: 'Remove the red mark.' }],
      pre: [{ id: 'patch', kind: 'patch', where: { pick: 1 }, source: { fill: 'match-ring' }, detail: 'none' }],
      reframe: null, post: [], summary: 'Remove the red mark.',
    }); },
    experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(),
  };
  const publish = vi.fn(port.publish);
  const canvas = { ...port, publish };
  const createOwner = () => createGeneralImageTaskController(worker, canvas, {
    includeLocalVariants: true, layerProgramHooks: {
      buildSceneAndAtlas: () => ({ scene, atlas }),
      runSource: (src, crop, matte, band) => runSourceWithContext(src, crop, matte, band, { fullPhoto: raster }),
    },
  });
  let owner = createOwner();
  const controller = createGeneralImageFollowupController(() => { owner = createOwner(); return owner; }, canvas);
  try {
    await controller.start({
      goal: 'Remove the red mark.', requireInitialPlan: true, assets: [capture.asset, capture.selectionMask!],
      binding: capture.binding, sourceKey: capture.sourceKey, areaEdit: true, areaOrigin: capture.areaOrigin,
      canonicalRegion: capture.canonicalRegion, canonicalRegionKey: capture.canonicalRegionKey,
      sharePreviews: false, maxImageCostMicros: 0, maxModelCostMicros: 400_000,
    });
    const old = controller.getSnapshot();
    const alternate = old.candidates.find(entry => entry.localVariant);
    expect(alternate, old.summary).toBeDefined();
    controller.selectCandidate(alternate!.id);
    expect(controller.getSnapshot().selectedCandidateId).toBe(alternate!.id);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    delayingStatus = true;
    const correction = controller.correct('Remove the mark and keep the original texture.');
    try {
      expect(controller.getSnapshot()).toMatchObject({ selectedCandidateId: alternate!.id, intentRevision: 1, selectedKeepCheck: 'failed' });
      const result = await controller.keep('human');
      const directResult = await owner.keep('human');
      expect({
        wrapper: result.status, owner: directResult.status,
        history: useEditorStore.getState().history.undoStack.length, publications: publish.mock.calls.length,
      }).toEqual({ wrapper: 'invalid', owner: 'invalid', history: 0, publications: 0 });
    } finally { release(); await correction; }
  } finally { controller.dispose(); useEditorStore.getState().setDocument(null); }
});
