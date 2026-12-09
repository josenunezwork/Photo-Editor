import { describe, expect, it, vi } from 'vitest';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY } from '@/lib/automation/generalImage/layerProgramCopy';
import { nextRepair } from '@/lib/automation/generalImage/layerProgramRepair';
import type { Layer, MatteExpr } from '@/lib/automation/generalImage/layerProgramTypes';
import { type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { createLargeDocumentHost } from '@/test/generalImageNativeCanvasFixture';
import { useEditorStore } from '@/state/editorStore';
import { scene, startService, connect } from './service.layerProgram.process.fixture';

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
