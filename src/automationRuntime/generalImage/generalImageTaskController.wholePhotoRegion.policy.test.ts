import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { createCanonicalApprovedRegion } from '@/lib/automation/generalImage/pixelLock';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { createDocument, setDocumentSelection, type Document } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { createGeneralImageCanvasPort } from '@/ui/canvas/agent/generalImage/generalImageCanvasHost';

const W = 10;
const H = 10; // 100 pixels -> exact 50%, 89%, 90%, 100%

function makePhoto(): Uint8Array {
  const rgba = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i += 1) {
    rgba[i * 4] = 80 + (i % 50);
    rgba[i * 4 + 1] = 100 + (i % 40);
    rgba[i * 4 + 2] = 120 + (i % 30);
    rgba[i * 4 + 3] = 255;
  }
  return rgba;
}

function makeCountAlpha(count: number, offset = 0): Uint8Array {
  const alpha = new Uint8Array(W * H);
  for (let i = 0; i < count; i += 1) alpha[offset + i] = 255;
  return alpha;
}

function createHost(base: Uint8Array) {
  const baseLayer = createRasterLayer({ id: 'base', name: 'Base', width: W, height: H });
  const doc = createDocument({ id: 'whole-region-doc', name: 'Photo', width: W, height: H, layers: [baseLayer], activeLayerId: baseLayer.id });
  const layerPixels = new Map<string, Uint8Array>([[baseLayer.id, base.slice()]]);
  const witnesses = new Map<string, { id: string }>();

  const composite = (d: Document): Uint8Array => {
    const out = new Uint8Array(W * H * 4);
    for (const layer of d.layers) {
      if (!layer.visible) continue;
      const src = layerPixels.get(layer.id);
      if (!src) continue;
      for (let i = 0; i < src.length; i += 4) {
        if (src[i + 3]! === 0) continue;
        out.set(src.subarray(i, i + 4), i);
      }
    }
    return out;
  };

  const bridge = {
    installLayerPixelsChecked: vi.fn((layer: Layer, _w: number, _h: number, px: Uint8Array) => {
      layerPixels.set(layer.id, px.slice());
      witnesses.set(layer.id, { id: layer.id });
      return true;
    }),
    disposeLayer: vi.fn((id: string) => { layerPixels.delete(id); witnesses.delete(id); }),
  } as unknown as LayerResourceBridge;

  const compositor = {
    readCompositePixelsSrgb: vi.fn((d: Document) => ({ width: W, height: H, data: composite(d) })),
    captureDocumentResourceWitness: vi.fn(() => Object.freeze({ doc: doc.id })),
    documentResourceWitnessMatches: vi.fn(() => true),
    captureLayerResourceWitness: vi.fn((id: string) => witnesses.get(id) ?? null),
    layerResourceWitnessMatches: vi.fn((w: { id: string }) => witnesses.get(w.id) === w),
  };

  useEditorStore.getState().setDocument(doc);
  useEditorStore.setState({ resourceBridge: bridge });
  const port = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 1 });
  return { port };
}

function makeEnginePartHooks(
  width: number,
  height: number,
  parts: Readonly<Record<string, Uint8Array>>,
): Readonly<{ buildSceneAndAtlas: () => Readonly<{ scene: LayerProgramWireScene; atlas: PartAtlas }> }> {
  const partIds = Object.keys(parts);
  return {
    buildSceneAndAtlas: () => ({
      scene: {
        native: { width, height },
        working: { width, height },
        backdrop: 'uncertain' as const,
        subject: null,
        tilt: null,
        corners: [],
        logoReference: false,
        upscale: false,
        generativeEditAvailable: true as const,
        parts: partIds.map(id => ({
          id,
          kind: 'region',
          label: id,
          box: { left: 0, top: 0, right: 10_000, bottom: 10_000 },
          reliable: true,
        })),
      },
      atlas: {
        workingSize: { width, height },
        nativeSize: { width, height },
        getMask: ref => {
          if ('part' in ref && ref.part === 'whole-photo') return new Uint8Array(width * height).fill(255);
          if ('part' in ref && ref.part in parts) return parts[ref.part]!.slice();
          return null;
        },
        isReliable: () => true,
        listPicks: () => [],
        listParts: () => [...partIds, 'whole-photo'],
      },
    }),
  };
}

function makeGenerativePlanPropose(where: import('@/lib/automation/generalImage/layerProgramTypes').MatteExpr, prompt: string) {
  return vi.fn(async (req: import('@/lib/automation/generalImage/types').GeneralImageModelRequest) => {
    if (req.layerProgram?.mode === 'review') {
      return generalImageTestTurn(req, { kind: 'layer-program-review', findings: [], summary: 'Ready.' });
    }
    return generalImageTestTurn(req, {
      kind: 'layer-program-plan',
      intent: [{ id: 'int-1', say: prompt, layerId: 'l-1' }],
      queries: [],
      pre: [{
        id: 'l-1',
        kind: 'patch',
        where,
        source: { generative: { prompt, refs: [] } },
        detail: 'none',
      }],
      reframe: null,
      post: [],
      summary: prompt,
    });
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  useEditorStore.getState().setDocument(null);
  useEditorStore.setState({ resourceBridge: null });
});

describe('App controller + Canvas host whole-photo region scope (>= 90% engine region)', () => {
  it('reviewer reproduction (R2) through real app controller: union of two 50% engine regions pauses for click (0 sends, 0 reservation, 0 History)', async () => {
    const base = makePhoto();
    const { port } = createHost(base);
    const signal = new AbortController().signal;
    const capture = await port.capture(signal, { selection: 'ignore' });
    expect(capture).not.toBeNull();

    const imageEdit = vi.fn();
    const authorizeWholePhoto = vi.fn();
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'w-r2',
        runtime: 'ready' as const,
        provider: 'openai',
        model: 'routine',
        providerReady: true,
        modelRouting: GENERAL_IMAGE_TEST_POLICY,
        imageService: { provider: 'fixture', model: 'fixture', maxCostMicrosPerCall: 100, executionRevision: 'fixture-v1' },
      })),
      propose: makeGenerativePlanPropose({ union: [{ part: 'r-left' }, { part: 'r-right' }] }, 'Re-render everything.'),
      experiment: vi.fn(),
      imageEdit,
      authorizeWholePhoto,
      cancel: vi.fn(async () => undefined),
    };

    const controller = createGeneralImageTaskController(worker, port, {
      createTaskId: () => 'task-r2-ctrl',
      createPreview: async (img, assetId, role) => ({ assetId, role, width: img.width, height: img.height, dataUrl: 'data:image/png;base64,AA==' }),
      layerProgramHooks: makeEnginePartHooks(W, H, {
        'r-left': makeCountAlpha(50, 0),
        'r-right': makeCountAlpha(50, 50),
      }),
    });

    await controller.start({
      goal: 'Use the image model to change everything.',
      assets: [capture!.asset],
      binding: capture!.binding,
      sourceKey: capture!.sourceKey,
      sharePreviews: false,
      maxImageCostMicros: 500,
      maxModelCostMicros: 5_000_000,
    });

    const snap = controller.getSnapshot();
    expect(snap.phase).toBe('needs-input');
    expect(snap.question?.canAuthorizeWholePhoto).toBe(true);
    expect(imageEdit).not.toHaveBeenCalled();
    expect(authorizeWholePhoto).not.toHaveBeenCalled();
    expect(snap.imageCostMicros).toBe(0);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    controller.dispose();
  });

  it('Keep refuses an engine-derived >= 90% region candidate without a recorded whole-photo grant, while 89% engine region and 100% user-drawn mask Keep cleanly', async () => {
    const base = makePhoto();
    const { port } = createHost(base);
    const signal = new AbortController().signal;
    const capture = await port.capture(signal, { selection: 'ignore' });
    expect(capture).not.toBeNull();

    const edited = base.slice();
    for (let i = 0; i < 89; i += 1) edited[i * 4] = Math.min(255, edited[i * 4]! + 25);
    const editedPixels = encodeGeneralImagePixels(W, H, edited)!;

    // 1) Engine-derived 100% region registered on host -> Keep refused without recorded whole-photo grant!
    const engineFull = await createCanonicalApprovedRegion(makeCountAlpha(100, 0), W, H);
    const engineFullKey = await port.registerCanonicalRegion!({ binding: capture!.binding, region: engineFull, origin: 'engine' });
    expect(typeof engineFullKey).toBe('string');
    const refusedEngineFull = await port.publish({
      binding: capture!.binding,
      pixels: editedPixels,
      name: 'Unapproved 100% engine region',
      form: 'replacement',
      areaEdit: true,
      canonicalRegionKey: engineFullKey,
      signal,
    });
    expect(refusedEngineFull).toEqual({
      status: 'invalid',
      reason: PIXEL_LOCK_COPY.wholePhotoGrantRequired,
    });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

    // 2) Engine-derived 89% region -> passes as an area and Keeps without a whole-photo grant!
    const engine89 = await createCanonicalApprovedRegion(makeCountAlpha(89, 0), W, H);
    const engine89Key = await port.registerCanonicalRegion!({ binding: capture!.binding, region: engine89, origin: 'engine' });
    expect(typeof engine89Key).toBe('string');
    const kept89 = await port.publish({
      binding: capture!.binding,
      pixels: editedPixels,
      name: 'Allowed 89% engine area',
      form: 'replacement',
      areaEdit: true,
      canonicalRegionKey: engine89Key,
      signal,
    });
    expect(kept89.status).toBe('published');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);

    // Undo and verify user-drawn 100% mask passes as the person's own explicit area!
    useEditorStore.getState().undo();
    const userFullMask = new Float32Array(W * H).fill(1);
    const currentDoc = useEditorStore.getState().document!;
    useEditorStore.getState().setDocument(setDocumentSelection(currentDoc, createSelectionFromMask(W, H, userFullMask)));
    const userCapture = await port.capture(signal, { selection: 'editable' });
    expect(userCapture).not.toBeNull();
    expect(typeof userCapture!.canonicalRegionKey).toBe('string');
    const keptUserFull = await port.publish({
      binding: userCapture!.binding,
      pixels: editedPixels,
      name: 'User-drawn 100% mask',
      form: 'replacement',
      areaEdit: true,
      canonicalRegionKey: userCapture!.canonicalRegionKey,
      signal,
    });
    expect(keptUserFull.status).toBe('published');
  });

  it('89% engine region passes through the real app controller as an area without requiring a whole-photo click', async () => {
    const base = makePhoto();
    const { port } = createHost(base);
    const signal = new AbortController().signal;
    const capture = await port.capture(signal, { selection: 'ignore' });
    expect(capture).not.toBeNull();

    const edited = base.slice();
    for (let i = 0; i < 89; i += 1) edited[i * 4] = Math.min(255, edited[i * 4]! + 25);
    const editedPixels = encodeGeneralImagePixels(W, H, edited)!;

    const imageEdit = vi.fn(async () => ({
      pixels: editedPixels,
      summary: 'Edited 89% area.',
      measurements: {},
      chargedMicros: 100,
      costStatus: 'upper-bound' as const,
    }));
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'w-r2-89',
        runtime: 'ready' as const,
        provider: 'openai',
        model: 'routine',
        providerReady: true,
        modelRouting: GENERAL_IMAGE_TEST_POLICY,
        imageService: { provider: 'fixture', model: 'fixture', maxCostMicrosPerCall: 100, executionRevision: 'fixture-v1' },
      })),
      propose: makeGenerativePlanPropose({ part: 'r-89' }, 'Edit 89% region.'),
      experiment: vi.fn(),
      imageEdit,
      cancel: vi.fn(async () => undefined),
    };

    const controller = createGeneralImageTaskController(worker, port, {
      createTaskId: () => 'task-r2-89',
      createPreview: async (img, assetId, role) => ({ assetId, role, width: img.width, height: img.height, dataUrl: 'data:image/png;base64,AA==' }),
      layerProgramHooks: makeEnginePartHooks(W, H, { 'r-89': makeCountAlpha(89, 0) }),
    });

    await controller.start({
      goal: 'Use the image model to edit 89% of the wall.',
      assets: [capture!.asset],
      binding: capture!.binding,
      sourceKey: capture!.sourceKey,
      sharePreviews: false,
      maxImageCostMicros: 500,
      maxModelCostMicros: 5_000_000,
    });

    expect(imageEdit).toHaveBeenCalledTimes(1);
    expect(controller.getSnapshot().phase).toBe('ready');
    const kept = await controller.keep('human');
    expect(kept.status).toBe('published');
    controller.dispose();
  });

  it('5th-review reproduction: a >= 90% engine-derived area kept with a whole-photo click never carries into the next turn without a fresh click, and re-registering on top of an engine key never upgrades it to person', async () => {
    // 64x64 photo (4,096 px); 3,900 px = 95.21% engine-derived area.
    const W64 = 64;
    const H64 = 64;
    const base64 = new Uint8Array(W64 * H64 * 4);
    for (let i = 0; i < W64 * H64; i += 1) {
      base64[i * 4] = 80 + (i % 50);
      base64[i * 4 + 1] = 100 + (i % 40);
      base64[i * 4 + 2] = 120 + (i % 30);
      base64[i * 4 + 3] = 255;
    }
    const baseLayer = createRasterLayer({ id: 'base64', name: 'Base', width: W64, height: H64 });
    const doc = createDocument({ id: 'doc-review5', name: 'Photo', width: W64, height: H64, layers: [baseLayer], activeLayerId: baseLayer.id });
    const layerPixels = new Map<string, Uint8Array>([[baseLayer.id, base64.slice()]]);
    const witnesses = new Map<string, { id: string }>();
    const composite64 = (d: Document): Uint8Array => {
      const out = new Uint8Array(W64 * H64 * 4);
      for (const layer of d.layers) {
        if (!layer.visible) continue;
        const src = layerPixels.get(layer.id);
        if (!src) continue;
        for (let i = 0; i < src.length; i += 4) {
          if (src[i + 3]! === 0) continue;
          out.set(src.subarray(i, i + 4), i);
        }
      }
      return out;
    };
    const bridge = {
      installLayerPixelsChecked: vi.fn((layer: Layer, _w: number, _h: number, px: Uint8Array) => {
        layerPixels.set(layer.id, px.slice());
        witnesses.set(layer.id, { id: layer.id });
        return true;
      }),
      disposeLayer: vi.fn((id: string) => { layerPixels.delete(id); witnesses.delete(id); }),
    } as unknown as LayerResourceBridge;
    const compositor = {
      readCompositePixelsSrgb: vi.fn((d: Document) => ({ width: W64, height: H64, data: composite64(d) })),
      captureDocumentResourceWitness: vi.fn(() => Object.freeze({ doc: doc.id })),
      documentResourceWitnessMatches: vi.fn(() => true),
      captureLayerResourceWitness: vi.fn((id: string) => witnesses.get(id) ?? null),
      layerResourceWitnessMatches: vi.fn((w: { id: string }) => witnesses.get(w.id) === w),
    };
    useEditorStore.getState().setDocument(doc);
    useEditorStore.setState({ resourceBridge: bridge });
    const port = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 1 });
    const signal = new AbortController().signal;

    // Turn 1: capture with no selection, engine derives 3,900/4,096 px (95.2%), pauses, user clicks whole-photo, edits, and Keeps.
    const cap1 = await port.capture(signal, { selection: 'ignore' });
    expect(cap1).not.toBeNull();
    const alpha3900 = new Uint8Array(W64 * H64);
    for (let i = 0; i < 3900; i += 1) alpha3900[i] = 255;
    const edited1 = base64.slice();
    for (let i = 0; i < 3900; i += 1) edited1[i * 4] = Math.min(255, edited1[i * 4]! + 20);
    const edited1Pixels = encodeGeneralImagePixels(W64, H64, edited1)!;

    const imageEdit1 = vi.fn(async () => ({
      pixels: edited1Pixels,
      summary: 'Turn 1 edit.',
      measurements: {},
      chargedMicros: 100,
      costStatus: 'upper-bound' as const,
    }));
    const authorizeWholePhoto1 = vi.fn(async (req: { taskId: string; turnId: number }) => ({
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: req.taskId,
      turnId: req.turnId,
      grantedBy: 'user-click' as const,
      expiresAt: Date.now() + 60_000,
    }));
    const worker1: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'w-rev5',
        runtime: 'ready' as const,
        provider: 'openai',
        model: 'routine',
        providerReady: true,
        modelRouting: GENERAL_IMAGE_TEST_POLICY,
        imageService: { provider: 'fixture', model: 'fixture', maxCostMicrosPerCall: 100, executionRevision: 'fixture-v1' },
      })),
      propose: makeGenerativePlanPropose({ part: 'r-3900' }, 'Edit scene.'),
      experiment: vi.fn(),
      imageEdit: imageEdit1,
      authorizeWholePhoto: authorizeWholePhoto1,
      cancel: vi.fn(async () => undefined),
    };

    const ctrl1 = createGeneralImageTaskController(worker1, port, {
      createTaskId: () => 'task-turn-1',
      createPreview: async (img, assetId, role) => ({ assetId, role, width: img.width, height: img.height, dataUrl: 'data:image/png;base64,AA==' }),
      layerProgramHooks: makeEnginePartHooks(W64, H64, { 'r-3900': alpha3900 }),
    });
    await ctrl1.start({
      goal: 'Use the image model to warm the whole scene.',
      assets: [cap1!.asset],
      binding: cap1!.binding,
      sourceKey: cap1!.sourceKey,
      sharePreviews: false,
      maxImageCostMicros: 500,
      maxModelCostMicros: 5_000_000,
    });
    expect(ctrl1.getSnapshot().phase).toBe('needs-input');
    expect(imageEdit1).not.toHaveBeenCalled();

    // Person explicitly clicks the whole-photo button for Turn 1 and Keeps.
    await ctrl1.authorizeWholePhoto!();
    expect(imageEdit1).toHaveBeenCalledTimes(1);
    const turn1CandidateKey = ctrl1.getSnapshot().candidates[0]!.canonicalRegionKey!;
    expect(typeof turn1CandidateKey).toBe('string');
    const kept1 = await ctrl1.keep('human');
    expect(kept1.status).toBe('published');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    ctrl1.dispose();

    // Turn 2: ordinary capture (no area chosen, not an area edit) MUST NOT inherit the 95.2% area at all!
    const cap2 = await port.capture(signal, { selection: 'ignore', areaEdit: false });
    expect(cap2).not.toBeNull();
    expect(cap2!.selectionMask).toBeUndefined();
    expect(cap2!.canonicalRegionKey).toBeUndefined();
    expect(cap2!.canonicalRegion).toBeUndefined();

    // Start Turn 2 through the real controller -> 0 imageEdit calls, 0 reservation, whole-photo question shown!
    const imageEdit2 = vi.fn();
    const authorizeWholePhoto2 = vi.fn();
    const worker2: GeneralImageWorkerPort = {
      status: worker1.status,
      propose: makeGenerativePlanPropose({ part: 'whole-photo' }, 'Re-render next turn.'),
      experiment: vi.fn(),
      imageEdit: imageEdit2,
      authorizeWholePhoto: authorizeWholePhoto2,
      cancel: vi.fn(async () => undefined),
    };
    const ctrl2 = createGeneralImageTaskController(worker2, port, {
      createTaskId: () => 'task-turn-2',
      createPreview: async (img, assetId, role) => ({ assetId, role, width: img.width, height: img.height, dataUrl: 'data:image/png;base64,AA==' }),
    });
    const turn2Assets = cap2!.selectionMask ? [cap2!.asset, cap2!.selectionMask] : [cap2!.asset];
    await ctrl2.start({
      goal: 'Use the image model to change the look again.',
      assets: turn2Assets,
      binding: cap2!.binding,
      sourceKey: cap2!.sourceKey,
      ...(cap2!.canonicalRegionKey ? { canonicalRegionKey: cap2!.canonicalRegionKey, areaEdit: true } : {}),
      sharePreviews: false,
      maxImageCostMicros: 500,
      maxModelCostMicros: 5_000_000,
    });
    const snap2 = ctrl2.getSnapshot();
    expect(snap2.phase).toBe('needs-input');
    expect(snap2.question?.canAuthorizeWholePhoto).toBe(true);
    expect(imageEdit2).not.toHaveBeenCalled();
    expect(authorizeWholePhoto2).not.toHaveBeenCalled();
    expect(snap2.imageCostMicros).toBe(0);
    ctrl2.dispose();

    // Defense in depth: re-registering a new region on top of Turn 1's 3,900px engine key MUST stay engine-origin
    // EVEN IF caller claims origin: 'person', and Keep MUST refuse it with PIXEL_LOCK_COPY.wholePhotoGrantRequired.
    const reregRegion = await createCanonicalApprovedRegion(alpha3900, W64, H64);
    const reregKey = await port.registerCanonicalRegion!({
      binding: cap2!.binding,
      region: reregRegion,
      baseRegionKey: turn1CandidateKey,
      origin: 'person',
    });
    expect(typeof reregKey).toBe('string');
    const edited2 = edited1.slice();
    for (let i = 0; i < 3900; i += 1) edited2[i * 4 + 1] = Math.min(255, edited2[i * 4 + 1]! + 20);
    const refusedKeep2 = await port.publish({
      binding: cap2!.binding,
      pixels: encodeGeneralImagePixels(W64, H64, edited2)!,
      name: 'Attempted bypass via reregistration',
      form: 'replacement',
      areaEdit: true,
      canonicalRegionKey: reregKey,
      signal,
    });
    expect(refusedKeep2).toEqual({
      status: 'invalid',
      reason: PIXEL_LOCK_COPY.wholePhotoGrantRequired,
    });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);

    // Defense in depth: even if a 95.2% engine mask (explicit 'engine' or missing origin) is passed directly
    // into the controller as a mask, the controller's 90% check pauses (0 sends, 0 reservation).
    const mask3900Rgba = new Uint8Array(W64 * H64 * 4);
    for (let i = 0; i < 3900; i += 1) {
      mask3900Rgba[i * 4] = 255;
      mask3900Rgba[i * 4 + 1] = 255;
      mask3900Rgba[i * 4 + 2] = 255;
      mask3900Rgba[i * 4 + 3] = 255;
    }
    const mask3900Asset: GeneralImageAsset = {
      id: 'selection',
      name: 'Carried engine mask',
      role: 'mask',
      ...encodeGeneralImagePixels(W64, H64, mask3900Rgba)!,
    };
    for (const suppliedOrigin of ['engine', undefined] as const) {
      const directImageEdit = vi.fn();
      const directWorker: GeneralImageWorkerPort = {
        status: worker1.status,
        propose: makeGenerativePlanPropose({ part: 'whole-photo' }, 'Edit carried engine mask.'),
        experiment: vi.fn(),
        imageEdit: directImageEdit,
        cancel: vi.fn(async () => undefined),
      };
      const directCtrl = createGeneralImageTaskController(directWorker, port, {
        createTaskId: () => `task-direct-${suppliedOrigin ?? 'missing'}`,
        createPreview: async (img, assetId, role) => ({ assetId, role, width: img.width, height: img.height, dataUrl: 'data:image/png;base64,AA==' }),
      });
      await directCtrl.start({
        goal: 'Use the image model to edit the carried area.',
        assets: [cap2!.asset, mask3900Asset],
        binding: cap2!.binding,
        sourceKey: cap2!.sourceKey,
        areaEdit: true,
        ...(suppliedOrigin !== undefined ? { areaOrigin: suppliedOrigin } : {}),
        sharePreviews: false,
        maxImageCostMicros: 500,
        maxModelCostMicros: 5_000_000,
      });
      expect(directCtrl.getSnapshot().phase).toBe('needs-input');
      expect(directCtrl.getSnapshot().question?.canAuthorizeWholePhoto).toBe(true);
      expect(directCtrl.getSnapshot().imageCostMicros).toBe(0);
      expect(directImageEdit).not.toHaveBeenCalled();
      directCtrl.dispose();
    }
  });

  it('person-drawn 100% mask in THIS turn passes through capture, controller (maskOrigin: person), and Keep, asked once before the whole photo leaves', async () => {
    const base = makePhoto();
    const { port } = createHost(base);
    const signal = new AbortController().signal;
    const fullSel = new Float32Array(W * H).fill(1);
    const doc = useEditorStore.getState().document!;
    useEditorStore.getState().setDocument(setDocumentSelection(doc, createSelectionFromMask(W, H, fullSel)));

    const capture = await port.capture(signal, { selection: 'editable', areaEdit: false });
    expect(capture).not.toBeNull();
    expect(capture!.areaOrigin).toBe('person');
    expect(capture!.selectionMask).toBeDefined();

    const edited = base.slice();
    for (let i = 0; i < W * H; i += 1) edited[i * 4] = Math.min(255, edited[i * 4]! + 20);
    const imageEdit = vi.fn<GeneralImageWorkerPort['imageEdit']>(async () => ({
      pixels: encodeGeneralImagePixels(W, H, edited)!,
      summary: 'Edited person 100% mask.',
      measurements: {},
      chargedMicros: 100,
      costStatus: 'upper-bound' as const,
    }));
    const authorizeWholePhoto = vi.fn();
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'w-person-100',
        runtime: 'ready' as const,
        provider: 'openai',
        model: 'routine',
        providerReady: true,
        modelRouting: GENERAL_IMAGE_TEST_POLICY,
        imageService: { provider: 'fixture', model: 'fixture', maxCostMicrosPerCall: 100, executionRevision: 'fixture-v1' },
      })),
      propose: makeGenerativePlanPropose({ part: 'whole-photo' }, 'Edit person mask.'),
      experiment: vi.fn(),
      imageEdit,
      authorizeWholePhoto,
      cancel: vi.fn(async () => undefined),
    };
    const ctrl = createGeneralImageTaskController(worker, port, {
      createTaskId: () => 'task-person-100',
      createPreview: async (img, assetId, role) => ({ assetId, role, width: img.width, height: img.height, dataUrl: 'data:image/png;base64,AA==' }),
    });
    await ctrl.start({
      goal: 'Use the image model to warm my full selection.',
      assets: [capture!.asset, capture!.selectionMask!],
      binding: capture!.binding,
      sourceKey: capture!.sourceKey,
      canonicalRegionKey: capture!.canonicalRegionKey,
      canonicalRegion: capture!.canonicalRegion,
      areaEdit: true,
      areaOrigin: capture!.areaOrigin,
      sharePreviews: false,
      maxImageCostMicros: 500,
      maxModelCostMicros: 5_000_000,
    });
    // A mark over the whole photo is still a mark: nothing leaves before the click. No whole-photo scope grant is involved.
    expect(imageEdit).not.toHaveBeenCalled();
    expect(ctrl.getSnapshot().question?.text).toBe(PIXEL_LOCK_COPY.wholePhotoHoldHeadline);
    await ctrl.answer(PIXEL_LOCK_COPY.wholePhotoHoldOption);
    expect(imageEdit).toHaveBeenCalledTimes(1);
    expect(imageEdit.mock.calls[0]![0]).toMatchObject({ maskOrigin: 'person' });
    expect(authorizeWholePhoto).not.toHaveBeenCalled();
    expect(ctrl.getSnapshot().candidates[0]!.areaOrigin).toBe('person');
    const kept = await ctrl.keep('human');
    expect(kept.status).toBe('published');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    ctrl.dispose();
  });

  it('carried 40% engine area is carried across Keep and recapture, and stays engine-origin through capture, controller, worker request, and re-registration', async () => {
    const base = makePhoto();
    const { port } = createHost(base);
    const signal = new AbortController().signal;
    const cap1 = await port.capture(signal, { selection: 'ignore' });
    expect(cap1).not.toBeNull();

    const edited1 = base.slice();
    for (let i = 0; i < 40; i += 1) edited1[i * 4] = Math.min(255, edited1[i * 4]! + 20);
    const worker1: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'w-carry-40',
        runtime: 'ready' as const,
        provider: 'openai',
        model: 'routine',
        providerReady: true,
        modelRouting: GENERAL_IMAGE_TEST_POLICY,
        imageService: { provider: 'fixture', model: 'fixture', maxCostMicrosPerCall: 100, executionRevision: 'fixture-v1' },
      })),
      propose: makeGenerativePlanPropose({ part: 'r-40' }, 'Warm wall.'),
      experiment: vi.fn(),
      imageEdit: vi.fn(async () => ({
        pixels: encodeGeneralImagePixels(W, H, edited1)!,
        summary: 'Edited 40% wall.',
        measurements: {},
        chargedMicros: 100,
        costStatus: 'upper-bound' as const,
      })),
      cancel: vi.fn(async () => undefined),
    };
    const ctrl1 = createGeneralImageTaskController(worker1, port, {
      createTaskId: () => 'task-carry-40-1',
      createPreview: async (img, assetId, role) => ({ assetId, role, width: img.width, height: img.height, dataUrl: 'data:image/png;base64,AA==' }),
      layerProgramHooks: makeEnginePartHooks(W, H, { 'r-40': makeCountAlpha(40, 0) }),
    });
    await ctrl1.start({
      goal: 'Use the image model to warm the wall.',
      assets: [cap1!.asset],
      binding: cap1!.binding,
      sourceKey: cap1!.sourceKey,
      sharePreviews: false,
      maxImageCostMicros: 500,
      maxModelCostMicros: 5_000_000,
    });
    expect(ctrl1.getSnapshot().candidates[0]!.areaOrigin).toBe('engine');
    expect((await ctrl1.keep('human')).status).toBe('published');
    ctrl1.dispose();

    // Recapture after Keep: 40% engine area IS carried and keeps areaOrigin === 'engine'.
    const cap2 = await port.capture(signal, { selection: 'ignore', areaEdit: false });
    expect(cap2).not.toBeNull();
    expect(cap2!.selectionMask).toBeDefined();
    expect(cap2!.canonicalRegionKey).toBeDefined();
    expect(cap2!.canonicalRegion?.editablePixels).toBe(40);
    expect(cap2!.areaOrigin).toBe('engine');

    // Next turn passes maskOrigin: 'engine' to worker and candidate remains 'engine'.
    const edited2 = edited1.slice();
    for (let i = 0; i < 40; i += 1) edited2[i * 4 + 1] = Math.min(255, edited2[i * 4 + 1]! + 15);
    const imageEdit2 = vi.fn<GeneralImageWorkerPort['imageEdit']>(async () => ({
      pixels: encodeGeneralImagePixels(W, H, edited2)!,
      summary: 'Refined 40% wall.',
      measurements: {},
      chargedMicros: 100,
      costStatus: 'upper-bound' as const,
    }));
    const worker2: GeneralImageWorkerPort = {
      status: worker1.status,
      propose: makeGenerativePlanPropose({ part: 'whole-photo' }, 'Adjust carried 40% wall.'),
      experiment: vi.fn(),
      imageEdit: imageEdit2,
      cancel: vi.fn(async () => undefined),
    };
    const ctrl2 = createGeneralImageTaskController(worker2, port, {
      createTaskId: () => 'task-carry-40-2',
      createPreview: async (img, assetId, role) => ({ assetId, role, width: img.width, height: img.height, dataUrl: 'data:image/png;base64,AA==' }),
    });
    await ctrl2.start({
      goal: 'Use the image model to warm the wall slightly.',
      assets: [cap2!.asset, cap2!.selectionMask!],
      binding: cap2!.binding,
      sourceKey: cap2!.sourceKey,
      canonicalRegionKey: cap2!.canonicalRegionKey,
      canonicalRegion: cap2!.canonicalRegion,
      areaEdit: true,
      areaOrigin: cap2!.areaOrigin,
      sharePreviews: false,
      maxImageCostMicros: 500,
      maxModelCostMicros: 5_000_000,
    });
    expect(imageEdit2).not.toHaveBeenCalled();
    await ctrl2.answer(PIXEL_LOCK_COPY.wholePhotoHoldOption);
    expect(imageEdit2).toHaveBeenCalledTimes(1);
    expect(imageEdit2.mock.calls[0]![0]).toMatchObject({ maskOrigin: 'engine' });
    expect(ctrl2.getSnapshot().candidates[0]!.areaOrigin).toBe('engine');
    expect((await ctrl2.keep('human')).status).toBe('published');
    ctrl2.dispose();
  });
});
