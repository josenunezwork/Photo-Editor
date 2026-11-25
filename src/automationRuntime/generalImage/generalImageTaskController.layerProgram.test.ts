import { describe, expect, it, vi } from 'vitest';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import type { PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageAsset, GeneralImageCanvasPort, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { createGeneralImageTaskController } from './generalImageTaskController';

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

describe('generalImageTaskController LayerProgram integration', () => {
  it('runs Plan -> Ground -> Render -> Keepable on arrival -> Review -> Keep and supports 0-token parametric follow-up', async () => {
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
      layerProgramFlow: true,
      layerProgramHooks: {
        buildSceneAndAtlas: () => ({ scene, atlas }),
        review: async () => ({ state: 'clean', doubts: [] }),
      },
    });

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
    expect(snap.phase).toBe('ready');
    expect(snap.layerProgram?.pre).toHaveLength(2);
    expect(snap.layerProgramVerdict?.state).toBe('clean');
    expect(propose).toHaveBeenCalledTimes(1);
    // Nothing published to canvas before Keep!
    expect(publish).not.toHaveBeenCalled();

    // Parametric follow-up ("make it a bit brighter") executes at 0 additional model calls and bumps steerEpoch!
    await controller.correct('make it a bit brighter');
    const steered = controller.getSnapshot();
    expect(steered.phase).toBe('ready');
    expect(steered.steerEpoch).toBe(1);
    expect(propose).toHaveBeenCalledTimes(1);

    // Keep publishes once with a retained frameKeep receipt.
    const pub = await controller.keep();
    expect(pub.status).toBe('published');
    expect(publish).toHaveBeenCalledTimes(1);
    expect(publish.mock.calls[0]?.[0].frameKeep?.operationRaster?.adjustments).toHaveLength(1);
    controller.dispose();
  });

  it('pauses on ambiguous grounding and resumes cleanly when the person answers with a pick', async () => {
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
      layerProgramFlow: true,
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
      sharePreviews: true,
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
});
