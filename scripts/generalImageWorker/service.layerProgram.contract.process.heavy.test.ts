import { describe, expect, it, vi } from 'vitest';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY } from '@/lib/automation/generalImage/layerProgramCopy';
import { nextRepair } from '@/lib/automation/generalImage/layerProgramRepair';
import type { Layer, MatteExpr } from '@/lib/automation/generalImage/layerProgramTypes';
import { type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { createLargeDocumentHost, makeLargeRgba } from '@/test/generalImageNativeCanvasFixture';
import { useEditorStore } from '@/state/editorStore';
import { scene, startService, connect, noPeople, digest } from './service.layerProgram.process.fixture';
import { sliceRgbaRect } from '@/lib/automation/generalImage/areaEdit';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import type { GeneralImageWorkerBackend } from './service';
import {
  createGeneralImageFollowupController,
  generalImageFollowups,
} from '@/automationRuntime/generalImage/generalImageFollowupController';
import { GENERAL_IMAGE_FOLLOWUP_COPY } from '@/automationRuntime/generalImage/generalImageFollowupCopy';
import type { GeneralImageLayerProgramPlanReply } from '@/lib/automation/generalImage/layerProgramContract';
import { applyAdjustmentNodeToRaster } from '@/lib/automation/generalImage/layerProgramAdjustments';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { renderRetainedOperationRaster } from '@/lib/automation/generalImage/operationPlanRunner';

describe('worker HTTP LayerProgram contract', () => {
  it.each(['a repeated overlay finding', 'local admission', 'cannot build', 'render fails', 'Stop', 'deadline', 'delivery veto', 'worse advisory repair', 'advisory review error'] as const)(
    'delivers the checked draft when the repair ends with %s', async ending => {
      const size = { width: 64, height: 64 };
      const box = { left: 625, top: 1875, right: 1250, bottom: 3125 };
      const maskAt = (x: number) => Uint8Array.from({ length: 64 * 64 }, (_, i) =>
        i % 64 >= x && i % 64 < x + 4 && i >= 12 * 64 && i < 20 * 64 ? 255 : 0);
      const target = maskAt(4);
      const protectedPart = maskAt(57);
      const layerId = 'recolor-product';
      // The repair stays inside the tone family (a fill is not offered to a recolour since tl8-admitoffered): the same op
      // with another colour, which the runSource stub uses to tell the repair's render from the first one.
      const repairColour = { red: 40, green: 120, blue: 90 };
      const layer: Layer = {
        id: layerId, kind: 'patch', where: { pick: 1 }, protect: { pick: 2 }, detail: 'none',
        source: { op: 'recolor-surface', params: { ...box, red: 86, green: 107, blue: 121 } },
      };
      let reviewLayerId = layerId;
      let reviewCount = 0;
      const advisory = ending === 'worse advisory repair' || ending === 'advisory review error';
      const received: GeneralImageModelRequest[] = [];
      const { baseUrl } = await startService(async (request, signal) => {
        received.push(request);
        const context = request.layerProgram!;
        if (context.mode === 'plan') {
          return generalImageTestTurn(request, {
            kind: 'layer-program-plan', intent: [{ id: 'int-colour', say: 'Recolour the product.', layerId }],
            queries: [], pre: [layer], reframe: null, post: [], summary: 'Recolour the product.',
          });
        }
        if (ending === 'Stop') controller.stop();
        if (ending === 'deadline' && !signal.aborted) {
          await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }));
        }
        return generalImageTestTurn(request, ending === 'render fails' || ending === 'delivery veto' || advisory
          ? { kind: 'layer-program-repair', targetLayerId: layerId, queries: [],
              replacementLayers: [{ ...layer, source: { op: 'recolor-surface', params: { ...box, ...repairColour } } }],
              reframe: null, summary: 'Try a different colour.' }
          : { kind: 'layer-program-cannot-meet', layerId: context.repair!.targetLayerId,
              deliverBestDraft: false, reason: 'The remaining edge cannot be repaired.', summary: 'Edge remains.' });
      });
      const client = connect(baseUrl);
      let admissionError: unknown;
      const worker = {
        ...client,
        propose: async (...[request, signal]: Parameters<typeof client.propose>) => {
          if (ending !== 'local admission' || request.layerProgram?.mode !== 'repair') return client.propose(request, signal);
          let protect: MatteExpr = { pick: 2 };
          for (let depth = 0; depth < 4; depth += 1) protect = { ring: protect, px: 2 };
          const program = request.layerProgram.currentProgram!;
          try {
            return await client.propose({ ...request, layerProgram: { ...request.layerProgram,
              currentProgram: { ...program, pre: [{ ...layer, protect }] } } }, signal);
          } catch (error) {
            admissionError = error;
            throw error;
          }
        },
      };
      const host = createLargeDocumentHost(64, 64, new Uint8Array(64 * 64 * 4).fill(255));
      const capture = (await host.port.capture(new AbortController().signal))!;
      let firstCandidateId: string | null = null;
      // Fired-trigger counters: each ending must reach the step it names, not pass because the repair was refused.
      let renderThrows = 0;
      let vetoedCandidates = 0;
      const controller = createGeneralImageTaskController(worker, host.port, {
        ...(ending === 'deadline' ? { taskTimeoutMs: 10_000 } : {}),
        ...(ending === 'delivery veto' ? { deliveryPolicy: { gate: () => {
          const passes = firstCandidateId === null;
          firstCandidateId ??= controller.getSnapshot().selectedCandidateId;
          if (!passes) vetoedCandidates += 1;
          return { pass: passes, failures: passes ? [] : ['fixture veto'], measured: [] };
        } } } : {}),
        layerProgramHooks: {
          buildSceneAndAtlas: () => ({
            scene: { ...scene, native: size, working: size, corners: [], subject: { x: 4, y: 12, width: 4, height: 8 },
              localSkills: 'qualified', localSkillSegmentation: true, parts: [
                { id: 'product', pick: 1, kind: 'product', label: 'Product', box, reliable: true },
                { id: 'hardware', pick: 2, kind: 'unknown', label: 'Hardware',
                  box: { left: 8906, top: 1875, right: 9531, bottom: 3125 }, reliable: true },
              ] },
            atlas: { workingSize: size, nativeSize: size, listParts: () => [], listPicks: () => [1, 2],
              isReliable: () => true, getMask: ref => 'pick' in ref ? (ref.pick === 1 ? target : protectedPart)
                : maskAt(4 + 5 * Number(ref.part.match(/_touchup_(\d+)$/u)?.[1] ?? 1)) },
          }),
          groundQuery: entry => ({ kind: 'resolved', id: entry.id, reliable: true, box }),
          runSource: (source, crop) => {
            const isRepair = 'op' in source && (source.params as { green?: number } | undefined)?.green === repairColour.green;
            if (isRepair && ending === 'render fails') {
              renderThrows += 1;
              throw new Error('The repair could not be rendered.');
            }
            const data = crop.data.slice();
            const rgb = isRepair ? [repairColour.red, repairColour.green, repairColour.blue, 255] : [86, 107, 121, 255];
            for (let i = 0; i < data.length; i += 4) data.set(rgb, i);
            return { ...crop, data };
          },
          review: async () => {
            if ((ending === 'delivery veto' || advisory) && reviewCount++ > 0) {
              if (ending === 'advisory review error') throw new Error('The second review is unavailable.');
              if (ending === 'worse advisory repair') return { state: 'partial', doubts: [{ layerId, primitive: 'surface', about: 'what',
                box, from: 'review', gating: true, note: 'The repair introduced a blotch.' }] };
              return { state: 'clean', doubts: [] };
            }
            return { state: 'look', doubts: [{ layerId: reviewLayerId, primitive: 'protected-detail', about: 'where',
              box, from: 'review', gating: !advisory, ...(advisory ? { repairable: true as const } : {}),
              note: 'The edge still needs attention.' }] };
          },
          nextRepair: (program, doubt) => {
            if (ending === 'a repeated overlay finding') {
              const target = doubt.layerId;
              const step = nextRepair(program, { ...doubt, layerId: target });
              if (step.kind === 'host-step' && step.action === 'touch-up-over') reviewLayerId = `${target}_over_${program.attempts.length + 1}`;
              return step;
            }
            if (advisory && doubt.gating) return { kind: 'cannot-meet', layerId, reason: 'The repair did not improve the edge.', doubt };
            if (ending === 'cannot build') return { kind: 'host-step', layerId: 'missing', rung: 'host:test', action: 'adjust-matte', patch: {} };
            return { kind: 'model-prompt', mode: 'repair-layer', rung: 'model:repair-layer', layerId, doubt };
          },
        },
      });
      try {
        await controller.start({ goal: 'Recolour the product.', assets: [capture.asset], sourceKey: capture.sourceKey, binding: capture.binding,
          sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: 800_000 });
        const snap = controller.getSnapshot();
        expect(snap.summary, JSON.stringify({ phase: snap.phase, error: snap.error, terminalReason: snap.terminalReason, modes: received.map(turn => turn.layerProgram?.mode), attempts: snap.layerProgram?.attempts })).toBe(ending === 'Stop' ? GENERAL_IMAGE_LAYER_PROGRAM_COPY.stoppedDraftRetained
          : ending === 'deadline' ? GENERAL_IMAGE_LAYER_PROGRAM_COPY.deadlineDraftRetained : GENERAL_IMAGE_LAYER_PROGRAM_COPY.partialDraftDetail);
        expect(snap.phase).toBe(ending === 'Stop' ? 'stopped' : 'partial');
        expect(snap.layerProgramVerdict).toMatchObject({
          state: advisory ? 'look' : 'partial',
          doubts: [{ note: 'The edge still needs attention.', gating: !advisory }],
        });
        expect(snap.delivery).toMatchObject({ candidateId: snap.selectedCandidateId, gate: { pass: true } });
        if (advisory) {
          expect(snap.candidates).toHaveLength(2);
          expect(snap.selectedCandidateId).toBe(snap.candidates[0]!.id);
          expect(snap.delivery?.candidateId).toBe(snap.candidates[0]!.id);
        }
        if (ending === 'a repeated overlay finding') {
          const repairs = received.filter(turn => turn.layerProgram?.mode === 'repair');
          expect(repairs).toHaveLength(1);
          const repair = repairs[0]!.layerProgram!.currentProgram!;
          expect(repair.attempts.filter(attempt => attempt.rung === 'host:touch-up-over')).toHaveLength(1);
          expect(repair.attempts.filter(attempt => attempt.rung === 'host:adjust-matte:protect-ring')).toHaveLength(1);
          expect(repair.attempts.find(attempt => attempt.rung === 'host:adjust-matte:protect-ring')?.outcome).toBe('superseded');
          expect(repairs[0]!.layerProgram!.repair?.targetLayerId).toBe(layerId);
          expect(repair.pre.at(-1)?.protect).toEqual({ pick: 2 });
        } else if (ending === 'worse advisory repair') {
          expect(received.filter(turn => turn.layerProgram?.mode === 'repair')).toHaveLength(1);
          expect(snap.layerProgram?.attempts.some(attempt => attempt.outcome === 'superseded')).toBe(true);
        } else if (ending === 'local admission') {
          expect(received).toHaveLength(1);
          expect(admissionError).toMatchObject({ reason: 'invalid-request', detail: 'pre[0].protect exceeds matte depth 3.' });
          expect(snap.layerProgram?.attempts.at(-1)).toMatchObject({ outcome: 'refused', reason: 'pre[0].protect exceeds matte depth 3.' });
        } else if (ending === 'delivery veto') {
          expect(vetoedCandidates).toBe(1);
          expect(snap.candidates).toHaveLength(2);
          expect(snap.selectedCandidateId).toBe(firstCandidateId);
        } else if (ending === 'render fails') {
          expect(renderThrows).toBe(1);
          expect(received.filter(turn => turn.layerProgram?.mode === 'repair')).toHaveLength(1);
        }
        expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
        expect((await controller.keep('human')).status).toBe('published');
        expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
        useEditorStore.getState().undo();
        expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
        expect(useEditorStore.getState().document).toEqual(host.originalDoc);
      } finally {
        controller.dispose();
        vi.unstubAllGlobals();
        useEditorStore.getState().setDocument(null);
        useEditorStore.setState({ resourceBridge: null });
      }
    },
  );
});

describe('service.layerProgram.framed.process', () => {
describe('worker HTTP LayerProgram contract', () => {

  it.each([
    { width: 64, height: 48, left: 16, right: 0, bottom: 8 },
    { width: 4000, height: 3000, left: 0, right: 305, bottom: 0 },
    { width: 4000, height: 3000, left: 0, right: 30, bottom: 0 },
    { width: 3000, height: 4000, left: 0, right: 300, bottom: 0 },
  ])('dispatches a framed extension at $width × $height ($left left, $right right, $bottom below) with exact native Keep and Undo', async ({
    width, height, left, right, bottom,
  }) => {
    const sourceSize = { width, height };
    const outputSize = { width: width + left + right, height: height + bottom };
    const input = makeLargeRgba(sourceSize.width, sourceSize.height);
    const host = createLargeDocumentHost(sourceSize.width, sourceSize.height, input);
    const capture = (await host.port.capture(new AbortController().signal))!;
    const working = { width: capture.asset.width, height: capture.asset.height };
    const workingLeft = Math.round(left * working.width / width);
    const previewSize = {
      width: working.width + workingLeft + Math.round(right * working.width / width),
      height: working.height + Math.round(bottom * working.height / height),
    };
    const imageEdit = vi.fn<GeneralImageWorkerBackend['imageEdit']>(async request => {
      expect(request.framedInput).toBeUndefined();
      expect(request.source).toMatchObject(previewSize);
      expect(request.mask).toMatchObject(previewSize);
      const pixels = decodeGeneralImagePixels(request.source)!;
      const mask = decodeGeneralImagePixels(request.mask!)!;
      if (left) {
        expect(pixels.slice(14 * 4, 16 * 4)).toEqual(new Uint8Array([...input.slice(0, 4), ...input.slice(0, 4)]));
        expect(pixels.slice(13 * 4, 14 * 4)).toEqual(new Uint8Array([128, 128, 128, 255]));
      }
      let exactMask = true;
      for (let y = 0; y < previewSize.height; y += 1) {
        for (let x = 0; x < previewSize.width; x += 1) {
          const offset = (y * previewSize.width + x) * 4;
          const added = x < workingLeft || x >= workingLeft + working.width || y >= working.height;
          if (mask[offset + 3] !== (added ? 255 : 0)) exactMask = false;
          if (added) pixels.set([30, 80, 110, 255], offset);
        }
      }
      expect(exactMask).toBe(true);
      return {
        pixels: encodeGeneralImagePixels(previewSize.width, previewSize.height, pixels)!,
        summary: 'Extended the room.', measurements: {},
        chargedMicros: request.maxCostMicros, costStatus: 'upper-bound',
      };
    });
    const { baseUrl, propose } = await startService(async turn => generalImageTestTurn(turn, turn.layerProgram?.mode === 'plan' ? {
      kind: 'layer-program-plan',
      intent: [{ id: 'extension', layerId: 'outpaint', say: 'Continue the room.' }],
      queries: [], pre: [],
      reframe: { kind: 'frame', width: 0, height: 0, square: false, margin: null, marginPixels: null, padding: 'auto',
        expand: { left, top: 0, right, bottom } },
      post: [{ id: 'outpaint', kind: 'patch', where: { part: 'frame-extension' },
        source: { generative: { prompt: 'Continue the room into the extended canvas.', refs: [] } }, detail: 'none' }],
      summary: 'Continue the room.',
    } : { kind: 'layer-program-review', findings: [], summary: 'Reviewed.' }), {
      imageEdit,
      status: async () => ({
        ...candidateFixtureStatus,
        imageService: { provider: 'openai', model: 'gpt-image-1', executionRevision: 'fixture', maxCostMicrosPerCall: 500_000 },
      }),
    }, noPeople);
    const controller = createGeneralImageTaskController(connect(baseUrl), host.port);
    try {
      await controller.start({
        goal: 'Extend the requested edges and continue the room into the added canvas.',
        assets: [capture.asset], binding: capture.binding, sourceKey: capture.sourceKey,
        nativeSourceSize: sourceSize, sharePreviews: true, maxImageCostMicros: 500_000, maxModelCostMicros: 400_000,
      });
      const snapshot = controller.getSnapshot();
      expect(snapshot.phase, JSON.stringify({
        error: snapshot.error, summary: snapshot.summary, verdict: snapshot.layerProgramVerdict,
        turns: propose.mock.calls.map(([turn]) => ({ mode: turn.layerProgram?.mode, repair: turn.layerProgram?.repair })),
      })).toBe('ready');
      expect(imageEdit).toHaveBeenCalledOnce();
      const preview = decodeGeneralImagePixels(snapshot.candidates.at(-1)!.pixels)!;
      expect(digest(sliceRgbaRect(preview, previewSize.width, { x: workingLeft, y: 0, ...working })))
        .toBe(digest(decodeGeneralImagePixels(capture.asset)!));
      const previewSeam = left ? workingLeft - 1 : working.width;
      expect(preview.slice(previewSeam * 4, (previewSeam + 1) * 4)).toEqual(new Uint8Array([30, 80, 110, 255]));
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
      expect(await controller.keep()).toMatchObject({ status: 'published' });
      expect(useEditorStore.getState().document).toMatchObject(outputSize);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
      const kept = [...host.installedRasters.values()].find(raster => raster.width === outputSize.width && raster.height === outputSize.height)!;
      expect(digest(sliceRgbaRect(kept.data, outputSize.width, { x: left, y: 0, ...sourceSize }))).toBe(digest(input));
      const seam = left ? left - 1 : width;
      let exactSeam = true;
      for (let row = 0; row < height; row++) {
        const p = (row * outputSize.width + seam) * 4;
        if (kept.data[p] !== 30 || kept.data[p + 1] !== 80 || kept.data[p + 2] !== 110 || kept.data[p + 3] !== 255) exactSeam = false;
      }
      expect(exactSeam).toBe(true);
      useEditorStore.getState().undo();
      expect(useEditorStore.getState().document).toEqual(host.originalDoc);
    } finally {
      controller.dispose();
      vi.unstubAllGlobals();
      useEditorStore.getState().setDocument(null);
      useEditorStore.setState({ resourceBridge: null });
    }
  });

});
});

describe('service.layerProgram.native.process', () => {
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
});
