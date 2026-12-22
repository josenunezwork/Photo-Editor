import { describe, expect, it, vi } from 'vitest';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY } from '@/lib/automation/generalImage/layerProgramCopy';
import { nextRepair } from '@/lib/automation/generalImage/layerProgramRepair';
import type { Layer, MatteExpr } from '@/lib/automation/generalImage/layerProgramTypes';
import { type GeneralImageModelRequest, GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { createLargeDocumentHost, makeLargeRgba } from '@/test/generalImageNativeCanvasFixture';
import { useEditorStore } from '@/state/editorStore';
import {
  scene,
  startService,
  connect,
  origin,
  token,
  size,
  baseRequest,
  noPeople,
  digest,
} from './service.layerProgram.process.fixture';
import { rankCrops } from '@/lib/automation/generalImage/criticCoverageKernel';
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
import { validateGeneralImageModelProposal } from './modelContract';
import {
  GENERAL_IMAGE_LAYER_PROGRAM_FEATURE,
  GENERAL_IMAGE_LAYER_PROGRAM_HEADER,
  GENERAL_IMAGE_REPAIR_FINDINGS_FEATURE,
  GENERAL_IMAGE_REPAIR_FINDINGS_HEADER,
} from '@/lib/automation/generalImage/layerProgramContract';
import { GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE } from '@/lib/automation/generalImage/approvedReferences';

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
  it('edits an unkept local frame through the worker and continues from its kept dimensions', async () => {
    const { baseUrl, propose } = await startService(async turn => {
      const lp = turn.layerProgram!;
      const pick = lp.scene.parts.find(part => part.kind === 'product')?.pick ?? lp.scene.parts[0]!.pick!;
      const layer = { id: 'tone', kind: 'adjust' as const, where: { pick }, node: { type: 'exposure' as const, params: { exposure: 0.3 } } };
      const intent = [{ id: 'int-tone', say: 'Brighten the product.', layerId: layer.id }];
      expect(turn.imageServicesAllowed).toBe(false);
      if (lp.mode === 'diff') {
        expect(lp.currentProgram?.reframe).toMatchObject({ width: 240, height: 200 });
        return generalImageTestTurn(turn, {
          kind: 'layer-program-diff', intent, queries: [], removeLayerIds: [],
          keepReframe: true, reframe: null, upsertPre: [], upsertPost: [layer], summary: 'Brighten inside the current frame.',
        });
      }
      if (lp.mode === 'review') {
        return generalImageTestTurn(turn, { kind: 'layer-program-review', findings: [], summary: 'Reviewed.' });
      }
      expect(lp.mode).toBe('plan');
      expect(lp.scene.working).toEqual({ width: 240, height: 200 });
      return generalImageTestTurn(turn, {
        kind: 'layer-program-plan', intent, queries: [], pre: [layer], post: [], reframe: null, summary: 'Brighten the kept photo.',
      });
    });
    const size = { width: 260, height: 180 };
    const photo = new Uint8Array(size.width * size.height * 4);
    for (let y = 0; y < size.height; y += 1) {
      for (let x = 0; x < size.width; x += 1) {
        photo.set(x >= 50 && x < 125 && y >= 30 && y < 150 ? [40, 65, 110, 255] : [208, 212, 220, 255], (y * size.width + x) * 4);
      }
    }
    const host = createLargeDocumentHost(size.width, size.height, photo);
    const capture = (await host.port.capture(new AbortController().signal))!;
    let keptCapture: typeof capture | null = null;
    const controller = createGeneralImageTaskController(connect(baseUrl), {
      ...host.port,
      capture: async () => keptCapture,
      publish: async (input, mutation) => {
        const result = await host.port.publish(input, mutation);
        if (result.status === 'published') {
          keptCapture = {
            binding: result.binding, sourceKey: result.sourceKey,
            asset: { id: 'source', name: 'Kept photo', role: 'source', ...input.pixels },
          };
        }
        return result;
      },
    });
    try {
      await controller.start({
        goal: 'Center the product. Resize to 240 × 200 px with 20 px margins.',
        assets: [capture.asset], binding: capture.binding, sourceKey: capture.sourceKey,
        sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: 400_000,
      });
      expect(propose).not.toHaveBeenCalled();
      const initial = controller.getSnapshot().candidates.at(-1)!;
      expect(initial.pixels).toMatchObject({ width: 240, height: 200 });
      await controller.correct('Brighten the product.');
      const steered = controller.getSnapshot();
      expect(steered.phase, steered.summary || steered.error || '').toBe('ready');
      expect(steered.layerProgram?.post.map(layer => layer.id)).toEqual(['tone']);
      expect(steered.candidates.at(-1)?.frame).toEqual(initial.frame);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
      expect((await controller.keep()).status).toBe('published');
      expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
      expect(controller.getSnapshot().canContinue).toBe(true);
      await controller.continueAssignment('Brighten it a little more.');
      expect(controller.getSnapshot()).toMatchObject({ step: 2, phase: 'ready', source: { width: 240, height: 200 } });
      expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    } finally {
      controller.dispose();
      vi.unstubAllGlobals();
      useEditorStore.getState().setDocument(null);
      useEditorStore.setState({ resourceBridge: null });
    }
  });
});

describe('service.layerProgram.framed.process', () => {
describe('worker HTTP LayerProgram contract', () => {
  it.each(['local backdrop', 'second generative patch'] as const)('checks only the generative union before spending with a %s', async second => {
    const size = { width: 96, height: 64 };
    const wideGenerative = second === 'second generative patch';
    const split = wideGenerative ? 48 : 8;
    const patch: Layer = {
      id: 'repair', kind: 'patch', where: { part: 'paint' },
      source: { generative: { prompt: 'Repair the blue paint.', refs: [] } }, detail: 'none',
    };
    const backdrop: Layer = {
      ...patch, id: 'backdrop', where: { not: { part: 'paint' } },
      source: wideGenerative ? { generative: { prompt: 'Replace the backdrop.', refs: [] } } : { fill: [105, 140, 175] },
    };
    const imageEdit = vi.fn<GeneralImageWorkerBackend['imageEdit']>(async req => {
      const output = decodeGeneralImagePixels(req.source)!;
      for (let y = 0; y < size.height; y += 1) {
        for (let x = 0; x < split; x += 1) output.set([70, 155, 85, 255], (y * size.width + x) * 4);
      }
      return {
        pixels: encodeGeneralImagePixels(size.width, size.height, output)!,
        summary: 'Fixture image reply.', measurements: {}, chargedMicros: req.maxCostMicros, costStatus: 'upper-bound',
      };
    });
    const { baseUrl } = await startService(async turn => generalImageTestTurn(turn, turn.layerProgram?.mode === 'plan' ? {
      kind: 'layer-program-plan',
      intent: [
        { id: 'paint', layerId: patch.id, say: 'Repair the paint.' },
        { id: 'wall', layerId: backdrop.id, say: 'Replace the backdrop.' },
        { id: 'frame', layerId: 'reframe', say: 'Retain the original framing.' },
      ],
      queries: [], pre: [patch], post: [backdrop],
      reframe: { kind: 'frame', width: size.width, height: size.height, square: false, margin: 0, marginPixels: null, padding: 'auto' },
      summary: 'Repair paint and replace the backdrop.',
    } : { kind: 'layer-program-review', findings: [], summary: 'Reviewed.' }), {
      imageEdit,
      status: async () => ({
        ...candidateFixtureStatus,
        imageService: { provider: 'openai', model: 'gpt-image-1', executionRevision: 'fixture', maxCostMicrosPerCall: 500_000 },
      }),
    }, noPeople);
    const host = createLargeDocumentHost(size.width, size.height, makeLargeRgba(size.width, size.height));
    const capture = (await host.port.capture(new AbortController().signal))!;
    const paint = new Uint8Array(size.width * size.height);
    for (let y = 0; y < size.height; y += 1) paint.fill(255, y * size.width, y * size.width + split);
    const controller = createGeneralImageTaskController(connect(baseUrl), host.port, {
      layerProgramHooks: {
        buildSceneAndAtlas: () => ({
          scene: {
            ...scene, native: size, working: size, subject: { x: 0, y: 0, ...size }, corners: [],
            parts: [{ id: 'paint', pick: 1, kind: 'product', label: 'Paint', reliable: true,
              box: { left: 0, right: Math.round(split / size.width * 10000), top: 0, bottom: 10000 } }],
          },
          atlas: {
            workingSize: size, nativeSize: size, listPicks: () => [1], listParts: () => ['paint'],
            isReliable: () => true, getMask: () => paint,
          },
        }),
      },
    });
    try {
      await controller.start({
        goal: 'Use the image model to repair the paint and replace the backdrop.',
        assets: [capture.asset], binding: capture.binding, sourceKey: capture.sourceKey,
        nativeSourceSize: size, sharePreviews: true, maxImageCostMicros: 1_000_000, maxModelCostMicros: 400_000,
      });
      const snapshot = controller.getSnapshot();
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
      if (wideGenerative) {
        expect(snapshot).toMatchObject({ phase: 'needs-input', question: { canAuthorizeWholePhoto: true }, imageCostMicros: 0, candidates: [] });
        expect(imageEdit).not.toHaveBeenCalled();
      } else {
        expect(snapshot.phase, snapshot.error ?? snapshot.summary).toBe('ready');
        expect(imageEdit).toHaveBeenCalledOnce();
        expect(snapshot.imageCostMicros).toBe(500_000);
        const preview = decodeGeneralImagePixels(snapshot.candidates.at(-1)!.pixels)!;
        expect([...preview.subarray((size.width - 1) * 4, size.width * 4)]).toEqual([105, 140, 175, 255]);
        expect(await controller.keep()).toMatchObject({ status: 'published', pixelLockVerdict: { ok: true, outsideMaxDelta: 0 } });
        expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
        useEditorStore.getState().undo();
        expect(useEditorStore.getState().document).toEqual(host.originalDoc);
      }
    } finally {
      controller.dispose();
      vi.unstubAllGlobals();
      useEditorStore.getState().setDocument(null);
      useEditorStore.setState({ resourceBridge: null });
    }
  });

  it.each([false, true])('checks framed post layers in the output grid (protected person: %s)', async protectPerson => {
    const { baseUrl } = await startService(async turn => {
      if (turn.layerProgram?.mode === 'review') {
        return generalImageTestTurn(turn, { kind: 'layer-program-review', findings: [], summary: 'Reviewed.' });
      }
      if (turn.layerProgram?.mode === 'repair') {
        return generalImageTestTurn(turn, {
          kind: 'layer-program-cannot-meet', layerId: null, reason: 'The person must stay unchanged.',
          deliverBestDraft: false, summary: 'Could not protect the person.',
        });
      }
      return generalImageTestTurn(turn, {
        kind: 'layer-program-plan',
        intent: [
          { id: 'int-1', say: 'Darken the selected part.', layerId: 'tone' },
          { id: 'int-2', say: 'Frame the photograph.', layerId: 'reframe' },
          { id: 'int-3', say: 'Colour the selected part.', layerId: 'colour' },
        ],
        queries: [],
        pre: [{ id: 'tone', kind: 'adjust', where: { pick: 1 }, node: { type: 'exposure', params: { exposure: -0.3 } } }],
        reframe: { kind: 'frame', width: 96, height: 64, square: false, margin: 0, marginPixels: null, padding: 'auto' },
        post: [{ id: 'colour', kind: 'patch', where: { pick: 2 }, source: { fill: [80, 170, 90] }, detail: 'none' }],
        summary: 'Adjust and frame the photo.',
      });
    });
    const size = { width: 64, height: 64 };
    const box = (x: number, width: number) => {
      const mask = new Uint8Array(64 * 64);
      for (let y = 16; y < 40; y += 1) mask.fill(255, y * 64 + x, y * 64 + x + width);
      return mask;
    };
    const pre = box(4, 8), post = box(20, 22), person = box(25, 3);
    const permission = box(0, 32);
    const rank = vi.fn(rankCrops);
    const controller = createGeneralImageTaskController(connect(baseUrl), { capture: vi.fn(), publish: vi.fn() }, {
      layerProgramHooks: {
        buildSceneAndAtlas: () => ({
          scene: {
            ...scene, native: size, working: size, subject: { x: 4, y: 16, width: 38, height: 24 }, corners: [], backdrop: 'uncertain',
            parts: [
              { pick: 1, id: 'left', kind: 'product', label: 'Left', box: { left: 625, right: 1875, top: 2500, bottom: 6250 }, reliable: true },
              { pick: 2, id: 'centre', kind: 'product', label: 'Centre', box: { left: 3125, right: 6563, top: 2500, bottom: 6250 }, reliable: true },
            ],
          },
          atlas: {
            workingSize: size, nativeSize: size, listPicks: () => [1, 2], listParts: () => ['left', 'centre'],
            isReliable: () => true, getMask: ref => ('pick' in ref ? ref.pick === 1 : ref.part === 'left') ? pre : post,
          },
        }),
        rankCrops: rank,
        ...(protectPerson ? { personMask: person } : {}),
      },
    });
    try {
      const source = encodeGeneralImagePixels(64, 64, new Uint8Array(64 * 64 * 4).fill(255))!;
      const rgba = Uint8Array.from({ length: 64 * 64 * 4 }, (_, i) => permission[i >>> 2]!);
      await controller.start({
        goal: 'Darken the left area, widen the frame, and colour the centre.',
        assets: [{ id: 'source', name: 'Source', role: 'source', ...source },
          { id: 'mask', name: 'Selection', role: 'mask', ...encodeGeneralImagePixels(64, 64, rgba)! }],
        binding: { documentId: 'doc', revision: 1, generation: 1 }, areaOrigin: 'person',
        sourceKey: 'source-key', sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: 400_000,
      });
      const snapshot = controller.getSnapshot();
      if (protectPerson) {
        expect(snapshot.candidates).toHaveLength(0);
        expect(snapshot.layerProgramVerdict?.doubts).toEqual(expect.arrayContaining([
          expect.objectContaining({ layerId: 'colour', primitive: 'protected-detail', gating: true }),
        ]));
      } else {
        expect(snapshot.phase, snapshot.summary || snapshot.error || '').toBe('ready');
        const after = decodeGeneralImagePixels(snapshot.candidates.at(-1)!.pixels)!;
        const pixel = (x: number) => [...after.subarray((22 * 96 + x) * 4, (22 * 96 + x) * 4 + 4)];
        expect(pixel(24)).not.toEqual([255, 255, 255, 255]);
        expect(pixel(40)).toEqual([80, 170, 90, 255]);
        expect(pixel(50)).toEqual([255, 255, 255, 255]);
        expect(rank.mock.calls.map(([before, after, mattes]) =>
          [before.width, after.width, mattes.map(m => m.layerId)])).toEqual([[64, 64, ['tone']], [96, 96, ['colour']]]);
      }
    } finally {
      controller.dispose();
      vi.unstubAllGlobals();
    }
  });
  it.each([false, true])('refuses a framed dispatch before provider spend (transparent extension: %s)', async transparent => {
    const maskSize = { width: 1280, height: size.height };
    const sourcePixels = encodeGeneralImagePixels(size.width, size.height,
      new Uint8Array(size.width * size.height * 4).fill(255))!;
    const source = { ...baseRequest.assets[0]!, ...sourcePixels };
    const rgba = new Uint8Array(maskSize.width * maskSize.height * 4);
    for (let y = 0; y < size.height; y += 1) {
      const start = y * maskSize.width + (transparent ? size.width : 0);
      const end = y * maskSize.width + (transparent ? maskSize.width : size.width);
      rgba.fill(255, start * 4, end * 4);
    }
    const descriptor = { provider: 'openai', model: 'gpt-image-1', executionRevision: 'fixture', maxCostMicrosPerCall: 500_000 };
    const imageEdit = vi.fn<GeneralImageWorkerBackend['imageEdit']>();
    const { baseUrl } = await startService({ kind: 'question', question: 'Where should the edit go?', options: [] }, {
      imageEdit, status: async () => ({ ...candidateFixtureStatus, imageService: descriptor }),
    }, noPeople);
    const post = (path: string, body: unknown) => fetch(`${baseUrl}/v1/${path}`, {
      method: 'POST', headers: { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const request = { ...baseRequest, imageService: descriptor, imageServicesAllowed: true, maxImageCostMicros: 500_000 };
    expect((await post('turn', request)).status).toBe(200);
    const response = await post('image-edit', {
      version: GENERAL_IMAGE_PROTOCOL, taskId: request.taskId, intentEpoch: 0, prompt: 'Change the original photo.',
      source, mask: { id: 'mask', name: 'Mask', role: 'mask', ...encodeGeneralImagePixels(maskSize.width, maskSize.height, rgba)! },
      framedInput: {
        transform: { source: size, output: maskSize, centerX: maskSize.width / 2, centerY: size.height / 2, scale: 1, rotation: 0 },
        padding: transparent ? null : [128, 128, 128], expandsCanvas: true, permission: null,
      },
      maxCostMicros: descriptor.maxCostMicrosPerCall, imageService: descriptor,
    });
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ dispatch: 'notSent', reason: 'local-mask-required' });
    expect(imageEdit).not.toHaveBeenCalled();
  });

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

describe('service.layerProgram.paid.process', () => {
describe('worker HTTP LayerProgram contract', () => {
  it('makes a local repair after the only paid image slot has settled', async () => {
    let pick = 1;
    const imageEdit = vi.fn<GeneralImageWorkerBackend['imageEdit']>(async req => {
      const pixels = decodeGeneralImagePixels(req.source)!;
      for (let y = 20; y < 44; y += 1) {
        for (let x = 20; x < 44; x += 1) pixels.set([180, 170, 160, 255], (y * 64 + x) * 4);
      }
      return {
        pixels: encodeGeneralImagePixels(req.source.width, req.source.height, pixels)!,
        summary: 'Recorded image reply.',
        measurements: {},
        chargedMicros: req.maxCostMicros,
        reservedMicros: req.maxCostMicros,
        costStatus: 'upper-bound',
      };
    });
    const { baseUrl, propose } = await startService(async turn => {
      const context = turn.layerProgram!;
      if (context.mode === 'plan') {
        expect(turn.imageServicesAllowed).toBe(true);
        pick = context.scene.parts[0]!.pick!;
        return generalImageTestTurn(turn, {
          kind: 'layer-program-plan',
          intent: [{ id: 'int-1', say: 'Replace the mark cleanly.', layerId: 'paint' }],
          queries: [],
          pre: [{ id: 'paint', kind: 'patch', where: { pick }, source: { generative: { prompt: 'Remove the mark', refs: [] } }, detail: 'none' }],
          reframe: null, post: [], summary: 'Remove the mark.',
        });
      }
      if (context.mode === 'repair') {
        expect(turn.imageServicesAllowed).toBe(false);
        expect(context.refusedRungs).toContain('source:generative');
        return generalImageTestTurn(turn, {
          kind: 'layer-program-repair', targetLayerId: 'paint', queries: [],
          replacementLayers: [{ id: 'paint', kind: 'adjust', where: { pick }, node: { type: 'exposure', params: { exposure: -0.25 } } }],
          reframe: null, summary: 'Use a local adjustment.',
        });
      }
      const generated = imageEdit.mock.calls.length === 1 && !propose.mock.calls.some(([r]) => r.layerProgram?.mode === 'repair');
      return generalImageTestTurn(turn, {
        kind: 'layer-program-review',
        findings: generated ? [{
          layerId: 'paint', primitive: 'surface', about: 'what', result: 'fail', box: null,
          preExisting: false, matchesControl: false, note: 'The generated texture has a visible artefact.',
        }] : [], summary: 'Reviewed.',
        ...(context.review?.deltaReview ? {
          resolutions: context.review.deltaReview.openFindings.map(finding => ({ findingId: finding.findingId, status: 'resolved' as const })),
        } : {}),
      });
    }, {
      imageEdit,
      status: async () => ({
        ...candidateFixtureStatus,
        imageService: { provider: 'openai', model: 'gpt-image-1', executionRevision: 'fixture', maxCostMicrosPerCall: 500_000 },
      }),
    });
    const controller = createGeneralImageTaskController(connect(baseUrl), { capture: vi.fn(), publish: vi.fn() });
    try {
      const source = encodeGeneralImagePixels(64, 64, new Uint8Array(64 * 64 * 4).fill(255))!;
      const mask = new Uint8Array(64 * 64 * 4);
      for (let y = 12; y < 52; y += 1) mask.fill(255, (y * 64 + 12) * 4, (y * 64 + 52) * 4);
      await controller.start({
        goal: 'Use the image model to replace the mark cleanly.',
        assets: [{ id: 'source', name: 'Source', role: 'source', ...source },
          { id: 'mask', name: 'Selection', role: 'mask', ...encodeGeneralImagePixels(64, 64, mask)! }],
        binding: { documentId: 'doc', revision: 1, generation: 1 }, areaOrigin: 'person',
        sourceKey: 'source-key', sharePreviews: true, maxImageCostMicros: 1_000_000, maxModelCostMicros: 400_000,
      });
      expect(imageEdit).toHaveBeenCalledTimes(1);
      expect(propose.mock.calls.map(([turn]) => turn.layerProgram?.mode)).toContain('repair');
      const { phase, imageCostMicros, error, summary } = controller.getSnapshot();
      expect({ phase, imageCostMicros }, JSON.stringify({
        error, summary,
        turns: propose.mock.calls.map(([turn]) => ({
          mode: turn.layerProgram?.mode, repair: turn.layerProgram?.repair, refused: turn.layerProgram?.refusedRungs,
        })),
      })).toEqual({ phase: 'ready', imageCostMicros: 500_000 });
    } finally {
      controller.dispose();
      vi.unstubAllGlobals();
    }
  });
  it.each(['hold', 'each-candidate'] as const)('leaves a draft keepable while paused before review via %s', async pace => {
    const { baseUrl, propose } = await startService(async turn => {
      if (turn.layerProgram?.mode === 'plan') {
        if (pace === 'hold') expect(request?.hold()).toBe(true);
        return generalImageTestTurn(turn, {
          kind: 'layer-program-plan',
          intent: [{ id: 'int-1', say: 'Fill the corner.', layerId: 'paint' }],
          queries: [],
          pre: [{ id: 'paint', kind: 'patch', where: { pick: turn.layerProgram.scene.parts[0]!.pick! }, source: { fill: [0, 120, 100] }, detail: 'none' }],
          reframe: null,
          post: [],
          summary: 'Fill the corner.',
        });
      }
      return generalImageTestTurn(turn, { kind: 'layer-program-review', findings: [], summary: 'Done.' });
    });
    const publish = vi.fn();
    const request = createGeneralImageTaskController(connect(baseUrl), { capture: vi.fn(), publish });
    try {
      if (pace === 'each-candidate') request.setPace(pace);
      const pixels = encodeGeneralImagePixels(64, 64, new Uint8Array(64 * 64 * 4).fill(255))!;
      const running = request.start({
        goal: 'Fill the corner.',
        assets: [{ id: 'source', name: 'Source', role: 'source', ...pixels }],
        binding: { documentId: 'doc', revision: 1, generation: 1 },
        sourceKey: 'source-key', sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: 400_000,
      });
      await vi.waitFor(() => expect(request?.getSnapshot()).toMatchObject({ phase: 'held', holdPoint: 'before-critic' }));
      expect(request.getSnapshot().candidates).toHaveLength(1);
      expect(propose).toHaveBeenCalledTimes(1);
      expect(publish).not.toHaveBeenCalled();
      await request.resume();
      await running;
      expect(propose).toHaveBeenCalledTimes(2);
      expect(request.getSnapshot().phase).toBe('ready');
    } finally {
      request.dispose();
      vi.unstubAllGlobals();
    }
  });

  it('starts a correction with one paid image slot even when Start declared an extra call slot', async () => {
    const { baseUrl } = await startService(async turn => {
      const lp = turn.layerProgram!;
      const layer: Layer = {
        id: 'tone', kind: 'adjust', where: { pick: lp.scene.parts[0]!.pick! },
        node: { type: 'exposure', params: { exposure: lp.mode === 'diff' ? -0.4 : -0.2 } },
      };
      const intent = [{ id: 'int-tone', say: 'Darken the photo.', layerId: layer.id }];
      return generalImageTestTurn(turn, lp.mode === 'diff'
        ? { kind: 'layer-program-diff', intent, queries: [], removeLayerIds: [], keepReframe: true,
            reframe: null, upsertPre: [layer], upsertPost: [], summary: 'Adjusted.' }
        : { kind: 'layer-program-plan', intent, queries: [], pre: [layer], reframe: null, post: [], summary: 'Adjusted.' });
    });
    // A default controller: the turn declares the graphic print's retry because it carries a graphic approved for sending.
    const controller = createGeneralImageTaskController(connect(baseUrl), { capture: vi.fn(), publish: vi.fn() });
    try {
      const pixels = encodeGeneralImagePixels(64, 64, new Uint8Array(64 * 64 * 4).fill(255))!;
      const graphic = encodeGeneralImagePixels(8, 8, new Uint8Array(8 * 8 * 4).fill(200))!;
      await controller.start({
        goal: 'Darken the photo.',
        assets: [{ id: 'source', name: 'Source', role: 'source', ...pixels }, { id: 'graphic-1', name: 'logo.png', role: 'reference', ...graphic }],
        approvedImageReferences: [{ assetId: 'graphic-1', purpose: GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE, disclosed: true }],
        binding: { documentId: 'doc', revision: 1, generation: 1 },
        // The extra slot is planned only when the allowance covers the $0.50 first call and the $0.20 regional slot.
        sourceKey: 'source-key', sharePreviews: false, maxImageCostMicros: 1_000_000, maxModelCostMicros: 400_000,
      });
      expect(controller.getSnapshot()).toMatchObject({ phase: 'ready', pendingPaidTurn: { remainingImages: 2 } });
      await controller.correct('Use a more subdued exposure.');
      expect(controller.getSnapshot()).toMatchObject({ phase: 'ready', intentRevision: 1, pendingPaidTurn: { remainingImages: 1 } });
    } finally {
      controller.dispose();
      vi.unstubAllGlobals();
    }
  });
  it('advertises the LayerProgram feature header on /v1/status and admits valid layer-program-plan replies', async () => {
    const validPlan: GeneralImageLayerProgramPlanReply = {
      kind: 'layer-program-plan',
      intent: [
        { id: 'int-1', say: 'Remove the corner badge cleanly.', layerId: 'l-badge' },
        { id: 'int-2', say: 'Center the locker in a square frame.', layerId: 'reframe' },
      ],
      queries: [],
      pre: [{ id: 'l-badge', kind: 'patch', where: { pick: 3 }, protect: { pick: 1 }, source: { fill: 'match-ring' }, detail: 'none' }],
      reframe: { kind: 'frame', width: 1000, height: 1000, square: true, margin: 0.08, marginPixels: null, subject: { pick: 1 }, padding: [255, 255, 255] },
      post: [],
      summary: 'Remove the corner badge and center the locker.',
    };
    const { baseUrl } = await startService(validPlan);

    const statusRes = await fetch(`${baseUrl}/v1/status`, {
      headers: { Authorization: `Bearer ${token}`, Origin: origin },
    });
    expect(statusRes.status).toBe(200);
    expect(statusRes.headers.get(GENERAL_IMAGE_LAYER_PROGRAM_HEADER)).toBe(GENERAL_IMAGE_LAYER_PROGRAM_FEATURE);
    expect(statusRes.headers.get('Access-Control-Expose-Headers')).toContain(GENERAL_IMAGE_LAYER_PROGRAM_HEADER);
    expect(statusRes.headers.get(GENERAL_IMAGE_REPAIR_FINDINGS_HEADER)).toBe(GENERAL_IMAGE_REPAIR_FINDINGS_FEATURE);
    expect(statusRes.headers.get('Access-Control-Expose-Headers')).toContain(GENERAL_IMAGE_REPAIR_FINDINGS_HEADER);

    const turnRes = await fetch(`${baseUrl}/v1/turn`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify(baseRequest),
    });
    expect(turnRes.status).toBe(200);
    const body = await turnRes.json() as { proposal: GeneralImageLayerProgramPlanReply };
    expect(body.proposal.kind).toBe('layer-program-plan');
    expect(body.proposal.pre).toHaveLength(1);
    expect(body.proposal.reframe?.kind).toBe('frame');
  });

  it('declines retired continuation routes before reading a body or contacting a model', async () => {
    const { baseUrl, propose } = await startService({ kind: 'finish', outcome: 'unsupported', summary: 'Unused.', unmet: [] });
    for (const endpoint of [
      'native-adjustment/attest-base', 'native-adjustment/consume-base',
      'repair-input/activate', 'repair-input/local-activate', 'working-input/activate',
      'region', 'region-chain', 'image-variants', 'image-variants/select', 'image-variants/finish', 'image-variants/revoke',
    ]) {
      const response = await fetch(`${baseUrl}/v1/${endpoint}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, Origin: origin, 'Content-Type': 'application/json' },
        body: 'deliberately-invalid-json',
      });
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ code: 'not-found' });
    }
    expect(propose).not.toHaveBeenCalled();
  });

  it('refuses the retired operation-scene planner input before model dispatch', async () => {
    const { baseUrl, propose } = await startService({ kind: 'finish', outcome: 'unsupported', summary: 'Unused.', unmet: [] });
    const { native, working, subject, tilt, corners, logoReference, upscale } = scene;
    const response = await fetch(`${baseUrl}/v1/turn`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...baseRequest, layerProgram: undefined,
        operationScene: { native, working, subject, tilt, corners, logoReference, upscale, backdrop: 'plain' },
      }),
    });
    expect(response.status).toBe(410);
    expect(await response.json()).toEqual({ code: 'operation-plan-retired' });
    expect(propose).not.toHaveBeenCalled();
  });

  it('retains recovered proposal diagnostics in a successful HTTP receipt', async () => {
    const diagnostic = { path: 'proposal.reframe.expand', reason: 'invalid-value' } as const;
    const { baseUrl, propose } = await startService(async request => {
      const result = generalImageTestTurn(request, { kind: 'layer-program-plan', queries: [], pre: [], post: [],
        intent: [{ id: 'frame', layerId: 'reframe', say: 'Frame the product.' }], summary: 'Frame the product.',
        reframe: { kind: 'frame', width: 800, height: 800, square: true, margin: 0.1, marginPixels: null, padding: 'auto' } });
      return { ...result, receipt: { ...result.receipt, proposalDiagnostics: [diagnostic] } };
    });
    const response = await fetch(`${baseUrl}/v1/turn`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify(baseRequest),
    });
    expect(propose).toHaveBeenCalledOnce();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ receipt: { proposalDiagnostics: [diagnostic] } });
  });

  it('returns a field-only diagnostic when the planner rejects a malformed frame', async () => {
    const { baseUrl, propose } = await startService(async request => {
      validateGeneralImageModelProposal({ proposal: {
        kind: 'layer-program-plan', queries: [], pre: [], post: [], summary: 'Frame.',
        intent: [{ id: 'frame', layerId: 'reframe', say: 'Frame.' }],
        reframe: { kind: 'frame', width: 0, height: 0, square: true,
          margin: 'PRIVATE', marginPixels: null, padding: 'auto' },
      } }, request);
      throw new Error('Invalid proposal was accepted.');
    });
    const response = await fetch(`${baseUrl}/v1/turn`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify(baseRequest),
    });
    expect(propose).toHaveBeenCalledOnce();
    expect(response.status).toBe(422);
    const body = await response.json();
    expect(body).toMatchObject({ reason: 'invalid-proposal', diagnostic: { path: 'proposal.reframe.margin', reason: 'invalid-value' } });
    expect(JSON.stringify(body)).not.toContain('PRIVATE');
  });

  it('rejects a generative Source over HTTP when imageServicesAllowed is false', async () => {
    const genPlan: GeneralImageLayerProgramPlanReply = {
      kind: 'layer-program-plan',
      intent: [{ id: 'int-1', say: 'Paint over the badge.', layerId: 'l-gen' }],
      queries: [],
      pre: [{ id: 'l-gen', kind: 'patch', where: { pick: 3 }, source: { generative: { prompt: 'White corner', refs: [] } }, detail: 'none' }],
      reframe: null,
      post: [],
      summary: 'Generative edit.',
    };
    const { baseUrl } = await startService(genPlan);

    const turnRes = await fetch(`${baseUrl}/v1/turn`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify(baseRequest),
    });
    expect(turnRes.status).toBe(422);
    const errBody = await turnRes.json() as { code?: string; reason?: string };
    expect(errBody.code).toBe('model-turn-refused');
    expect(errBody.reason).toBe('invalid-proposal');
  });

});
});
