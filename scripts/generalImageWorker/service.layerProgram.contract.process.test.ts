import { describe, expect, it, vi } from 'vitest';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { chooseWholePhotoIfAsked } from '@/test/generalImageWholePhotoHoldTestHelper';
import type { Layer } from '@/lib/automation/generalImage/layerProgramTypes';
import { GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { createLargeDocumentHost, makeLargeRgba } from '@/test/generalImageNativeCanvasFixture';
import { useEditorStore } from '@/state/editorStore';
import { scene, startService, connect, origin, token, size, baseRequest, noPeople } from './service.layerProgram.process.fixture';
import { rankCrops } from '@/lib/automation/generalImage/criticCoverageKernel';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import type { GeneralImageWorkerBackend } from './service';
import type { GeneralImageLayerProgramPlanReply } from '@/lib/automation/generalImage/layerProgramContract';
import { validateGeneralImageModelProposal } from './modelContract';
import {
  GENERAL_IMAGE_LAYER_PROGRAM_FEATURE,
  GENERAL_IMAGE_LAYER_PROGRAM_HEADER,
  GENERAL_IMAGE_REPAIR_FINDINGS_FEATURE,
  GENERAL_IMAGE_REPAIR_FINDINGS_HEADER,
} from '@/lib/automation/generalImage/layerProgramContract';
import { GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE } from '@/lib/automation/generalImage/approvedReferences';

describe('worker HTTP LayerProgram contract', () => {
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
      await chooseWholePhotoIfAsked(controller);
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
