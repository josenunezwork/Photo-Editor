import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { measureMaskEditableFraction } from '@/lib/automation/generalImage/editScope';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageCanvasPort, type GeneralImageTaskInput, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import type { PartRef } from '@/lib/automation/generalImage/layerProgramTypes';
import { useEditorStore } from '@/state/editorStore';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { createLargeDocumentHost, makeLargeRgba } from '@/test/generalImageNativeCanvasFixture';
import { withSimulatedWholePhotoHoldYes } from '@/test/generalImageWholePhotoHoldTestHelper';
import { createGeneralImageFollowupController, generalImageFollowups } from './generalImageFollowupController';
import { createGeneralImageTaskController } from './generalImageTaskController';

type Edit = 'adjustment' | 'patch';
type Route = 'marked area' | 'marked top half' | 'whole photo';
type BoundaryCoverage = 'under-90' | 'at-90' | 'over-90';
const EXPOSURES = [1, 0.6, 0.4];

function boundaryRect(width: number, height: number, coverage: BoundaryCoverage) {
  const ninetyRows = Math.round(height * 0.9);
  if (coverage === 'under-90') return { left: 0, top: 0, right: width - 1, bottom: ninetyRows };
  if (coverage === 'at-90') return { left: 0, top: 0, right: width, bottom: ninetyRows };
  return { left: 0, top: 0, right: width, bottom: ninetyRows + 1 };
}

/** The real follow-up, task and canvas controllers over a drawn photo; only the planner and the GPU are stand-ins. */
async function session(width: number, height: number, edit: Edit, route: Route | BoundaryCoverage) {
  const photo = makeLargeRgba(width, height);
  const host = createLargeDocumentHost(width, height, photo);
  const region = route === 'marked top half'
    ? { left: 0, top: 0, right: width, bottom: Math.round(height / 2) }
    : route === 'under-90' || route === 'at-90' || route === 'over-90'
      ? boundaryRect(width, height, route)
      : { left: Math.round(width * 0.2), top: Math.round(height * 0.2), right: Math.round(width * 0.55), bottom: Math.round(height * 0.6) };
  const inside = (x: number, y: number) => route === 'whole photo' || (x >= region.left && x < region.right && y >= region.top && y < region.bottom);
  const areaMask = new Float32Array(width * height);
  for (let y = region.top; y < region.bottom; y += 1) areaMask.fill(1, y * width + region.left, y * width + region.right);
  // The real loader refuses a raster whose bytes do not fill its layer; the fixture's must too.
  const install = host.port && vi.mocked(useEditorStore.getState().resourceBridge!.installLayerPixelsCheckedAsync!);
  const accept = install.getMockImplementation()!;
  install.mockImplementation(async (layer, w, h, data, options) => data.byteLength === w * h * 4 && accept(layer, w, h, data, options));

  let turn = 0;
  const seenNativeSizes: Array<{ width: number; height: number }> = [];
  const status = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'fixture', runtime: 'ready' as const, provider: 'openai' as const,
    model: 'fixture', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null };
  const worker: GeneralImageWorkerPort = {
    status: vi.fn().mockResolvedValue(status),
    propose: vi.fn(async request => {
      if (request.layerProgram?.mode === 'review') return generalImageTestTurn(request, { kind: 'layer-program-review', findings: [], summary: 'Done.' });
      const exposure = EXPOSURES[turn++ % EXPOSURES.length]!;
      return generalImageTestTurn(request, {
        kind: 'layer-program-plan', intent: [{ id: 'int-1', say: 'Edit it.', layerId: 'l-1' }], queries: [],
        pre: [edit === 'adjustment'
          ? { id: 'l-1', kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'exposure', params: { exposure }, opacity: 1 } }
          : { id: 'l-1', kind: 'patch', where: { part: 'whole-photo' }, detail: 'none', source: { op: 'ground-composite', params: {
              left: 5000, top: 0, right: 10000, bottom: 10000, floorLeft: 0, floorTop: 0, floorRight: 5000, floorBottom: 10000 } } }],
        reframe: null, post: [], summary: 'Edit it.',
      });
    }),
    experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn().mockResolvedValue(undefined),
  };
  const canvas = host.port as GeneralImageCanvasPort;
  const capture = (await canvas.capture(new AbortController().signal, route !== 'whole photo' ? { selection: 'ignore', areaMask } : undefined))!;
  const input: GeneralImageTaskInput = {
    goal: 'Turn this into a sunset', assets: [capture.asset, ...(capture.selectionMask ? [capture.selectionMask] : [])],
    binding: capture.binding, sourceKey: capture.sourceKey, sharePreviews: false, maxImageCostMicros: 0, maxModelCostMicros: 20_000_000,
    ...(capture.scaledPhoto ? { nativeSourceSize: { width: capture.scaledPhoto.documentWidth, height: capture.scaledPhoto.documentHeight } } : {}),
    ...(capture.areaEdit ? { areaEdit: true, areaOrigin: 'person', canonicalRegion: capture.canonicalRegion, canonicalRegionKey: capture.canonicalRegionKey } : {}),
  };
  let task = 0;
  const controller = createGeneralImageFollowupController(() => withSimulatedWholePhotoHoldYes(createGeneralImageTaskController(worker, canvas, {
    createTaskId: () => `task-${String(++task)}`,
    createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
    layerProgramHooks: {
      buildSceneAndAtlas: async (src, nativeSize) => {
        seenNativeSizes.push({ ...nativeSize });
        const working = { width: src.width, height: src.height };
        return {
          scene: { native: nativeSize, working, backdrop: 'plain' as const, subject: null, tilt: null, corners: [], logoReference: false, upscale: false,
            parts: [{ id: 'whole-photo', kind: 'custom', label: 'Whole photo', reliable: true, box: { left: 0, top: 0, right: 10000, bottom: 10000 } }],
            localSkills: 'evaluation' as const, localSkillSegmentation: true as const },
          atlas: { workingSize: working, nativeSize,
            getMask: (ref: PartRef, grid?: 'working' | 'native', roi?: { width: number; height: number }) => {
              const size = roi ?? (grid === 'native' ? nativeSize : working);
              return new Uint8Array(size.width * size.height).fill('part' in ref && ref.part === 'product' ? 0 : 255);
            },
            isReliable: () => true, listPicks: () => [], listParts: () => ['product', 'whole-photo'] },
        };
      },
      ...(edit === 'patch' ? { runSource: (_source: unknown, crop: { width: number; height: number; data: Uint8Array }) => ({ ...crop, data: Uint8Array.from(crop.data, (value, i) => i % 4 === 3 ? value : 40 + turn * 20) }) } : {}),
    },
  } as Parameters<typeof createGeneralImageTaskController>[2])), canvas, GENERAL_IMAGE_TEST_POLICY.routine.maxCostMicrosPerCall);
  await controller.start(input);
  return { ...host, capture, controller, followups: generalImageFollowups(controller)!, input, inside, width, height, photo, seenNativeSizes };
}

const editor = () => useEditorStore.getState();

describe('Keep, again and again, on the same request', () => {
  let open = null as Awaited<ReturnType<typeof session>> | null;
  beforeEach(() => { editor().setDocument(null); useEditorStore.setState({ resourceBridge: null }); });
  afterEach(() => { open?.controller.dispose(); open = null; });

  it.each([
    { route: 'marked area', edit: 'adjustment', width: 320, height: 240 },
    { route: 'marked area', edit: 'adjustment', width: 2400, height: 1800 },
    { route: 'marked area', edit: 'patch', width: 320, height: 240 },
    { route: 'marked top half', edit: 'adjustment', width: 320, height: 240 },
    { route: 'whole photo', edit: 'adjustment', width: 320, height: 240 },
    { route: 'whole photo', edit: 'adjustment', width: 2400, height: 1800 },
  ] as const)('keeps a first, second and third result ($route, $edit, $width x $height) with exact Undo and Redo', async ({ route, edit, width, height }) => {
    const s = open = await session(width, height, edit, route);
    const states = [editor().document!];
    for (const n of [1, 2, 3]) {
      if (n > 1) await s.followups.send('Now turn the sky orange');
      expect(s.controller.getSnapshot(), `result ${String(n)}`).toMatchObject({ phase: 'ready' });
      const kept = await s.controller.keep('human');
      expect(kept, `Keep ${String(n)}`).toMatchObject({ status: 'published' });
      expect(editor().history.undoStack).toHaveLength(n);
      states.push(editor().document!);
      if (kept.status !== 'published') return;
      const before = states[n - 1]!.layers.map(layer => layer.id);
      for (const layer of editor().document!.layers.filter(entry => !before.includes(entry.id))) {
        // Every new layer lies on the photo's own grid, and changes nothing outside the mark.
        const raster = s.installedRasters.get(layer.id), mask = s.uploadedMasks.get(layer.id);
        if (layer.type === 'adjustment') expect(layer.sourceSize).toEqual({ w: width, h: height });
        let outside = 0;
        for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
          if (s.inside(x, y)) continue;
          if (mask && mask[(height - y - 1) * width + x] !== 0) outside += 1;
          const rx = x - layer.offset.x, ry = y - layer.offset.y;
          if (!raster || rx < 0 || ry < 0 || rx >= raster.width || ry >= raster.height) continue;
          const at = (ry * raster.width + rx) * 4, from = (y * width + x) * 4;
          if (raster.data[at + 3] !== 0 && [0, 1, 2].some(c => raster.data[at + c] !== s.photo[from + c])) outside += 1;
        }
        expect(outside, `pixels changed outside by Keep ${String(n)}`).toBe(0);
      }
    }
    for (const n of [2, 1, 0]) { editor().undo(); expect(editor().document!.layers).toEqual(states[n]!.layers); }
    for (const n of [1, 2, 3]) { editor().redo(); expect(editor().document!.layers).toEqual(states[n]!.layers); }
  }, 60_000);

  it.each([
    { width: 1200, height: 900, coverage: 'under-90' as const },
    { width: 1200, height: 900, coverage: 'at-90' as const },
    { width: 1200, height: 900, coverage: 'over-90' as const },
    { width: 2400, height: 1800, coverage: 'under-90' as const },
    { width: 2400, height: 1800, coverage: 'at-90' as const },
    { width: 2400, height: 1800, coverage: 'over-90' as const },
    { width: 4000, height: 3000, coverage: 'under-90' as const },
    { width: 4000, height: 3000, coverage: 'at-90' as const },
    { width: 4000, height: 3000, coverage: 'over-90' as const },
  ])('keeps Keep 1, 2 and 3 at full native size across the 90% mask boundary ($coverage, $width x $height)', async ({ width, height, coverage }) => {
    const s = open = await session(width, height, 'adjustment', coverage);
    const region = s.capture.canonicalRegion!;
    const canonicalFraction = region.editablePixels / (region.width * region.height);
    const maskBytes = decodeGeneralImagePixels(s.capture.selectionMask!)!;
    const workingMaskFraction = measureMaskEditableFraction(maskBytes, s.capture.selectionMask!.width * s.capture.selectionMask!.height);
    if (coverage === 'under-90') {
      expect(canonicalFraction).toBeLessThan(0.9);
      expect(workingMaskFraction).toBeGreaterThanOrEqual(0.9);
    } else if (coverage === 'at-90') {
      expect(canonicalFraction).toBe(0.9);
    } else {
      expect(canonicalFraction).toBeGreaterThan(0.9);
    }
    const states = [editor().document!];
    for (const n of [1, 2, 3]) {
      if (n > 1) await s.followups.send('Pass again warmer');
      expect(s.controller.getSnapshot(), `result ${String(n)}`).toMatchObject({ phase: 'ready' });
      const kept = await s.controller.keep('human');
      expect(kept, `Keep ${String(n)}`).toMatchObject({ status: 'published' });
      expect(editor().history.undoStack).toHaveLength(n);
      states.push(editor().document!);
      const before = states[n - 1]!.layers.map(layer => layer.id);
      for (const layer of editor().document!.layers.filter(entry => !before.includes(entry.id))) {
        if (layer.type === 'adjustment') expect(layer.sourceSize).toEqual({ w: width, h: height });
      }
    }
    expect(s.seenNativeSizes).toEqual([{ width, height }, { width, height }, { width, height }]);
    for (const n of [2, 1, 0]) { editor().undo(); expect(editor().document!.layers).toEqual(states[n]!.layers); }
    for (const n of [1, 2, 3]) { editor().redo(); expect(editor().document!.layers).toEqual(states[n]!.layers); }
  }, 120_000);
});
