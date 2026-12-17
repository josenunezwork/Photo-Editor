import { createRealPythonRunner, makeStudioProductPhoto, startLoopbackWorker } from './service.layerSource.process.harness';
import { describe, expect, it, vi } from 'vitest';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { type GeneralImageCanvasPort } from '@/lib/automation/generalImage/types';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';


describe('worker /v1/layer-source real loopback execution & refusal routing (recolour)', () => {
  it.each([
    { reframed: false, named: false },
    { reframed: true, named: false },
    { reframed: false, named: true },
    { reframed: true, named: true },
  ])('preserves outside pixels during recolour (reframed=$reframed, named=$named)', async ({ reframed, named }) => {
    const source = makeStudioProductPhoto(128, 128);
    const outputEdge = reframed ? 384 : 128;
    const patch = {
      id: 'l-recolor', kind: 'patch' as const, where: { pick: 1 }, detail: 'none' as const,
      source: { op: 'recolor-surface' as const, params: { left: 2187, top: 1562, right: 7812, bottom: 8437, red: 28, green: 52, blue: 96 } },
    };
    const runner = createRealPythonRunner({ qualified: true });
    const experiment = vi.spyOn(runner, 'experiment');
    const { worker } = await startLoopbackWorker({
      runner,
      propose: async req => {
        const labels = req.layerProgram?.review?.candidateLabels;
        if (labels) return generalImageTestTurn(req, {
          kind: 'layer-program-rank',
          decision: { winner: labels[0]!, ranking: labels, reason: 'Closest navy colour.', defectBox: null },
        });
        if (req.layerProgram?.mode === 'review') {
          return generalImageTestTurn(req, { kind: 'layer-program-review', findings: [], summary: 'Clean navy recolour.' });
        }
        return generalImageTestTurn(req, {
          kind: 'layer-program-plan',
          intent: [{ id: 'i-1', say: 'Recolour the tan cabinet to deep navy.', layerId: 'l-recolor' }],
          queries: [],
          pre: reframed ? [] : [patch],
          reframe: reframed ? { kind: 'frame', width: outputEdge, height: outputEdge, square: true, margin: 0, marginPixels: null, padding: 'auto' } : null,
          post: reframed ? [patch] : [],
          summary: 'Recolour cabinet to navy.',
        });
      },
    });

    const prodMask = new Uint8Array(128 * 128);
    for (let y = 20; y < 108; y += 1) for (let x = 28; x < 100; x += 1) prodMask[y * 128 + x] = 255;
    const userMask = new Uint8Array(128 * 128 * 4);
    for (let y = 0; y < 128; y += 1) userMask.fill(255, y * 128 * 4, (y * 128 + 72) * 4);

    const canvas: GeneralImageCanvasPort = { capture: vi.fn(async () => null), publish: vi.fn() };
    const controller = createGeneralImageTaskController(worker, canvas, {
      layerProgramHooks: {
        buildSceneAndAtlas: () => ({
          scene: {
            native: { width: 128, height: 128 },
            working: { width: 128, height: 128 },
            backdrop: 'plain',
            subject: { x: 28, y: 20, width: 72, height: 88 },
            tilt: null,
            corners: [],
            logoReference: false,
            upscale: false,
            localSkills: 'evaluation',
            localSkillSegmentation: true,
            parts: [{ pick: 1, id: 'product', kind: 'product', label: 'Cabinet', box: { left: 2187, top: 1562, right: 7812, bottom: 8437 }, reliable: true }],
          },
          atlas: {
            workingSize: { width: 128, height: 128 },
            nativeSize: { width: 128, height: 128 },
            getMask: () => prodMask,
            isReliable: () => true,
            listPicks: () => [1],
            listParts: () => ['product'],
          },
        }),
      },
    });

    await controller.start({
      goal: named ? 'Recolour the tan cabinet to navy blue.' : 'Recolour the tan cabinet to the reference swatch.',
      assets: [source, ...(reframed ? [{
        id: 'mask', name: 'Left side', role: 'mask' as const, ...encodeGeneralImagePixels(128, 128, userMask)!,
      }] : [])],
      areaOrigin: 'person',
      binding: { documentId: 'doc-recolor', revision: 1, generation: 1 },
      sourceKey: 'k-recolor',
      sharePreviews: true,
      maxImageCostMicros: 0,
      maxModelCostMicros: 400_000,
    });

    const snap = controller.getSnapshot();
    expect(snap.phase, snap.error ?? snap.summary).toBe('ready');
    expect(snap.candidates[0]!.pixels).toMatchObject({ width: outputEdge, height: outputEdge });
    expect(experiment.mock.calls.length).toBeGreaterThan(reframed ? 1 : 0);
    expect(experiment.mock.calls.length).toBeLessThanOrEqual(5);
    for (const [request] of experiment.mock.calls) {
      expect(request.program).toContain(named ? 'recolor_to_target(source, mask, (32, 48, 86)' : 'recolor_to_target');
      if (reframed) {
        const crop = request.assets.find(asset => asset.role === 'source');
        expect(crop?.height).toBeGreaterThan(source.height);
      }
    }
    const out = decodeGeneralImagePixels(snap.candidates[0]!.pixels)!;
    // Center of cabinet moved from tan (187,153,105) to navy (blue > red + 30).
    const centerOff = (outputEdge / 2 * outputEdge + outputEdge / 2) * 4;
    expect(out[centerOff + 2]!).toBeGreaterThan(out[centerOff]! + 30);
    // Backdrop outside product mask stayed exact white (252,252,252,255).
    expect(Array.from(out.slice(0, 4))).toEqual([252, 252, 252, 255]);
    if (reframed) {
      const unselected = out.subarray(4 * (192 * outputEdge + 270));
      expect(unselected[0]!).toBeGreaterThan(unselected[2]! + 30);
    }
    controller.dispose();
  });

});
