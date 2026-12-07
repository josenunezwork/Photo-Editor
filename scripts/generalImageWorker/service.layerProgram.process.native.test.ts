import { describe, expect, it, vi } from 'vitest';
import { createGeneralImageFollowupController, generalImageFollowups } from '@/automationRuntime/generalImage/generalImageFollowupController';
import { GENERAL_IMAGE_FOLLOWUP_COPY } from '@/automationRuntime/generalImage/generalImageFollowupCopy';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { type GeneralImageLayerProgramPlanReply } from '@/lib/automation/generalImage/layerProgramContract';
import { applyAdjustmentNodeToRaster } from '@/lib/automation/generalImage/layerProgramAdjustments';
import type { Layer, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { renderRetainedOperationRaster } from '@/lib/automation/generalImage/operationPlanRunner';
import { sliceRgbaRect } from '@/lib/automation/generalImage/areaEdit';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { createLargeDocumentHost, makeLargeRgba } from '@/test/generalImageNativeCanvasFixture';
import { useEditorStore } from '@/state/editorStore';
import { type GeneralImageWorkerBackend } from './service';
import { size, scene, noPeople, digest, startService, connect } from './service.layerProgram.process.fixture';

describe('worker HTTP LayerProgram contract', () => {
  it.each([
    { shape: 'patch-only', width: 4000, height: 3000 },
    { shape: 'whole-photo adjust then generative patch', width: 4608, height: 3456 },
    { shape: 'patch then adjust', width: 4000, height: 3000 },
    { shape: 'reframe and post patch', width: 4608, height: 3456 },
    { shape: 'user-masked reframe', width: 4608, height: 3456 },
  ])('keeps and undoes $shape at native size through the worker and canvas host', async ({ shape, width, height }) => {
    const image = { width, height, data: makeLargeRgba(width, height) };
    const originalDigest = digest(image.data);
    const host = createLargeDocumentHost(width, height, image.data);
    const masked = shape === 'user-masked reframe';
    const reframed = masked || shape === 'reframe and post patch';
    const generative = shape === 'whole-photo adjust then generative patch';
    const requestedSize = { width: 4000, height: 3000 };
    const selection = masked ? new Float32Array(width * height) : null;
    if (selection) {
      for (let y = 400; y < height - 400; y += 1) selection.fill(1, y * width + 400, (y + 1) * width - 400);
    }
    const capture = (await host.port.capture(new AbortController().signal, {
      selection: 'ignore', areaMask: selection, areaEdit: masked,
    }))!;
    expect(capture).not.toBeNull();
    const working = { width: capture.asset.width, height: capture.asset.height };
    expect(working.width).toBeLessThan(width);
    const masks = [new Uint8Array(working.width * working.height), new Uint8Array(working.width * working.height)];
    for (let y = Math.floor(working.height * 0.3); y < Math.floor(working.height * 0.6); y += 1) {
      masks[0]!.fill(255, y * working.width + Math.floor(working.width * 0.2), y * working.width + Math.floor(working.width * 0.4));
      masks[1]!.fill(255, y * working.width + Math.floor(working.width * 0.3), y * working.width + Math.floor(working.width * 0.55));
    }
    const tone: Layer = {
      id: 'tone', kind: 'adjust', where: generative ? { part: 'whole-photo' } : { pick: 2 },
      node: { type: 'exposure', params: { exposure: -0.35 } },
    };
    const patch: Layer = { id: 'paint', kind: 'patch', where: { pick: 1 }, detail: 'none',
      source: generative ? { generative: { prompt: 'Repair a worn patch of paint', refs: [] } } : { fill: [95, 155, 130] } };
    const pre = generative ? [tone, patch] : shape === 'patch then adjust' ? [patch, tone] : reframed ? [] : [patch];
    const post = reframed ? [patch] : [];
    const reply: GeneralImageLayerProgramPlanReply = {
      kind: 'layer-program-plan',
      intent: [
        ...[...pre, ...post].map(layer => ({ id: `int-${layer.id}`, say: layer.id === 'tone' ? 'Darken part of the photo.' : 'Repair the paint.', layerId: layer.id })),
        ...(reframed ? [{ id: 'int-frame', say: 'Frame the photo.', layerId: 'reframe' }] : []),
      ],
      queries: [],
      pre, post,
      reframe: reframed ? { kind: 'frame', ...requestedSize, square: false, margin: 0, marginPixels: null, padding: 'auto' } : null,
      summary: 'Apply the requested changes.',
    };
    const imageEdit = vi.fn<GeneralImageWorkerBackend['imageEdit']>(async req => {
      const bytes = decodeGeneralImagePixels(req.source)!;
      const alpha = decodeGeneralImagePixels(req.mask!)!;
      for (let i = 0; i < bytes.length; i += 4) {
        if (alpha[i + 3] === 0) continue;
        bytes[i + 1] = Math.min(255, bytes[i + 1]! + 20);
      }
      return {
        pixels: encodeGeneralImagePixels(req.source.width, req.source.height, bytes)!, summary: 'Recorded provider reply.',
        measurements: {}, chargedMicros: req.maxCostMicros, costStatus: 'upper-bound',
      };
    });
    const { baseUrl, propose } = await startService(
      async turn => generalImageTestTurn(turn, turn.layerProgram?.mode === 'plan' ? reply :
        { kind: 'layer-program-review', findings: [], summary: 'Reviewed.' }),
      {
        imageEdit,
        status: async () => ({ ...candidateFixtureStatus,
          imageService: generative ? { provider: 'openai', model: 'gpt-image-1', executionRevision: 'fixture', maxCostMicrosPerCall: 500_000 } : null }),
      },
      generative ? noPeople : undefined,
    );
    const publish = vi.fn<typeof host.port.publish>(async (request, mutation) => {
      if (masked) {
        const refused = await host.port.publish({ ...request, canonicalRegionKey: 'unknown-key' });
        expect(refused.status).toBe('invalid');
        expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
      }
      return host.port.publish(request, mutation);
    });
    const register = vi.fn(host.port.registerCanonicalRegion!);
    const worker = connect(baseUrl);
    const canvas = { ...host.port, publish, registerCanonicalRegion: register };
    const createController = () => createGeneralImageTaskController(worker, canvas, {
      layerProgramHooks: {
        buildSceneAndAtlas: () => ({
          scene: {
            ...scene, native: { width, height }, working, backdrop: 'uncertain',
            subject: { x: 0, y: 0, ...working }, corners: [],
            parts: [
              { pick: 1, id: 'paint', kind: 'product', label: 'Paint', box: { left: 2000, right: 4000, top: 3000, bottom: 6000 }, reliable: true },
              { pick: 2, id: 'tone', kind: 'product', label: 'Tone', box: { left: 3000, right: 5500, top: 3000, bottom: 6000 }, reliable: true },
              { id: 'whole-photo', kind: 'backdrop', label: 'Whole photo', box: { left: 0, top: 0, right: 10000, bottom: 10000 }, reliable: true },
            ],
          },
          atlas: {
            workingSize: working, nativeSize: { width, height }, listPicks: () => [1, 2], listParts: () => ['paint', 'tone', 'whole-photo'],
            isReliable: () => true,
            getMask: ref => 'part' in ref && ref.part === 'whole-photo' ? new Uint8Array(working.width * working.height).fill(255)
              : masks[('pick' in ref ? ref.pick === 1 : ref.part === 'paint') ? 0 : 1]!,
          },
        }),
      },
    });
    const controller = masked
      ? createGeneralImageFollowupController(createController, canvas, 0)
      : createController();
    try {
      await controller.start({
        goal: generative ? 'Use the image model for the retouch after the whole-photo adjustment.' : 'Retouch this photo with the specified changes in order.',
        assets: [capture.asset, ...(capture.selectionMask ? [capture.selectionMask] : [])],
        binding: capture.binding, sourceKey: capture.sourceKey,
        ...(shape === 'patch-only' ? {} : { nativeSourceSize: { width, height } }),
        canonicalRegion: capture.canonicalRegion, canonicalRegionKey: capture.canonicalRegionKey,
        areaEdit: masked, areaOrigin: capture.areaOrigin, sharePreviews: true,
        maxImageCostMicros: generative ? 500_000 : 0, maxModelCostMicros: 400_000,
      });
      const snapshot = controller.getSnapshot();
      expect(snapshot.phase, JSON.stringify({
        summary: snapshot.summary, error: snapshot.error, imageCalls: imageEdit.mock.calls.length,
        turns: propose.mock.calls.map(([turn]) => turn.layerProgram?.mode),
      })).toBe('ready');
      expect(imageEdit).toHaveBeenCalledTimes(generative ? 1 : 0);
      expect(publish).not.toHaveBeenCalled();
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
      if (generative) {
        expect(snapshot.imageCostMicros).toBe(500_000);
        expect(snapshot.question?.canAuthorizeWholePhoto).toBeUndefined();
        const paidMask = decodeGeneralImagePixels(imageEdit.mock.calls[0]![0].mask!)!;
        expect(paidMask[3]).toBe(0);
        expect(register).toHaveBeenCalledTimes(1);
        const [{ region, workingCoordinates }] = register.mock.calls[0]!;
        expect(workingCoordinates).toBe(true);
        expect(region.editablePixels).toBe(working.width * working.height);
      }
      const kept = await controller.keep();
      expect(kept).toMatchObject({ status: 'published' });
      if (generative || masked) expect(kept).toMatchObject({ pixelLockVerdict: { ok: true, outsideMaxDelta: 0 } });
      const doc = useEditorStore.getState().document!;
      expect(doc).toMatchObject(reframed ? requestedSize : { width, height });
      expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
      if (masked) {
        expect(controller.getSnapshot().canContinue).toBe(false);
        const beforeContinuation = propose.mock.calls.length;
        await controller.continueAssignment('Adjust it again.');
        await generalImageFollowups(controller)!.send('Adjust it again.');
        expect(propose).toHaveBeenCalledTimes(beforeContinuation);
        expect(controller.getSnapshot().summary).toBe(GENERAL_IMAGE_FOLLOWUP_COPY.frameAreaMoved);
      }
      const steps = publish.mock.calls[0]?.[0].frameKeep?.operationRaster;
      expect(steps?.programSteps?.map(step => step.kind)).toEqual([
        ...pre.map(layer => layer.kind === 'adjust' ? 'adjust' : 'masked-patch'),
        ...(reframed ? ['frame', 'masked-patch'] : []),
      ]);
      const rect = capture.areaEdit?.cropRect;
      const nativeSource = rect ? { width: rect.width, height: rect.height, data: sliceRgbaRect(image.data, width, rect) } : image;
      const expected = renderRetainedOperationRaster(nativeSource, steps!);
      if (generative) {
        expect(expected.data.subarray(0, 4)).not.toEqual(image.data.subarray(0, 4));
      }
      const rasterLayers = doc.layers.slice(1);
      if (generative) expect(rasterLayers.map(layer => layer.type)).toEqual(['raster', 'adjustment', 'raster']);
      let composite: Raster | null = null;
      let nonOpaquePatchPixels = 0;
      for (const layer of rasterLayers) {
        const raster = host.installedRasters.get(layer.id);
        if (raster) {
          if (!composite) composite = { ...raster, data: raster.data.slice() };
          else {
            for (let y = 0; y < raster.height; y += 1) {
              for (let x = 0; x < raster.width; x += 1) {
                const from = (y * raster.width + x) * 4;
                if (raster.data[from + 3] === 0) continue;
                if (raster.data[from + 3] !== 255) nonOpaquePatchPixels += 1;
                composite.data.set(raster.data.subarray(from, from + 4),
                  ((layer.offset.y + y) * composite.width + layer.offset.x + x) * 4);
              }
            }
          }
        } else if (composite && layer.type === 'adjustment') {
          const mask = host.uploadedMasks.get(layer.id)!;
          const { width: w, height: h } = composite;
          const alpha = new Uint8Array(mask.length);
          for (let y = 0; y < h; y += 1) {
            for (let x = 0; x < w; x += 1) alpha[y * w + x] = Math.round(mask[(h - y - 1) * w + x]! * 255);
          }
          const effect = layer.effects[0]!;
          composite = applyAdjustmentNodeToRaster(composite, { x: 0, y: 0, width: w, height: h }, alpha, effect);
        }
      }
      expect(nonOpaquePatchPixels).toBe(0);
      expect(digest(composite!.data)).toBe(digest(expected.data));
      useEditorStore.getState().undo();
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
      expect(useEditorStore.getState().document).toEqual(host.originalDoc);
      expect(host.installedRasters.size).toBe(0);
      expect(host.uploadedMasks.size).toBe(0);
      expect(digest(image.data)).toBe(originalDigest);
    } finally {
      controller.dispose();
      vi.unstubAllGlobals();
      useEditorStore.getState().setDocument(null);
      useEditorStore.setState({ resourceBridge: null });
    }
  });
});
