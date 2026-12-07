import { describe, expect, it, vi } from 'vitest';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { rankCrops } from '@/lib/automation/generalImage/criticCoverageKernel';
import type { Layer } from '@/lib/automation/generalImage/layerProgramTypes';
import { sliceRgbaRect } from '@/lib/automation/generalImage/areaEdit';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { createLargeDocumentHost, makeLargeRgba } from '@/test/generalImageNativeCanvasFixture';
import { useEditorStore } from '@/state/editorStore';
import { type GeneralImageWorkerBackend } from './service';
import { origin, token, size, scene, baseRequest, noPeople, digest, startService, connect } from './service.layerProgram.process.fixture';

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
