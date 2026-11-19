import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { createCanonicalApprovedRegion } from '@/lib/automation/generalImage/pixelLock';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageRegionResource } from '@/lib/automation/generalImage/regionTypes';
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

async function makeRegion(source: GeneralImageAsset, id: string, alpha: Uint8Array, taskId: string): Promise<GeneralImageRegionResource> {
  let covered = 0;
  for (const v of alpha) if (v > 0) covered += 1;
  return {
    id,
    taskId,
    intentEpoch: 0,
    sourceAssetId: source.id,
    sourceSha256: await sha256Bytes(decodeGeneralImagePixels(source)!),
    maskSha256: await sha256Bytes(alpha),
    width: W,
    height: H,
    provenance: 'model',
    modelId: 'sam3.1-multiplex',
    checkpointSha256: 'c'.repeat(64),
    version: 1,
    bounds: { x: 0, y: 0, width: W, height: H },
    coverage: covered / alpha.length,
    score: 0.94,
    scoreKind: 'detector-confidence',
    parentIds: [],
    overlayPreviewId: null,
    alpha8Base64: Buffer.from(alpha).toString('base64'),
  };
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

    const left = await makeRegion(capture!.asset, 'r-left', makeCountAlpha(50, 0), 'task-r2-ctrl');
    const right = await makeRegion(capture!.asset, 'r-right', makeCountAlpha(50, 50), 'task-r2-ctrl');
    const union = await makeRegion(capture!.asset, 'r-union', makeCountAlpha(100, 0), 'task-r2-ctrl');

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
        regionCapabilities: [{
          modelId: 'sam3.1-multiplex',
          checkpointSha256: 'c'.repeat(64),
          scoreModes: [{ promptKind: 'text' as const, scoreKind: 'detector-confidence' as const }],
        }],
      })),
      region: vi.fn()
        .mockResolvedValueOnce({ regions: [left], outcome: { kind: 'instances', matchedCount: 1, returnedCount: 1, hasMore: false } })
        .mockResolvedValueOnce({ regions: [right], outcome: { kind: 'instances', matchedCount: 1, returnedCount: 1, hasMore: false } })
        .mockResolvedValueOnce({ regions: [union], outcome: { kind: 'derived', matchedCount: 1, returnedCount: 1, hasMore: false } }),
      propose: vi.fn()
        .mockImplementationOnce(async req => generalImageTestTurn(req, {
          kind: 'region',
          operation: { kind: 'segment', sourceAssetId: capture!.asset.id, modelId: 'sam3.1-multiplex', prompt: { kind: 'text', text: 'left', exemplarBox: null } },
          explanation: 'Left half.',
        }))
        .mockImplementationOnce(async req => generalImageTestTurn(req, {
          kind: 'region',
          operation: { kind: 'segment', sourceAssetId: capture!.asset.id, modelId: 'sam3.1-multiplex', prompt: { kind: 'text', text: 'right', exemplarBox: null } },
          explanation: 'Right half.',
        }))
        .mockImplementationOnce(async req => generalImageTestTurn(req, {
          kind: 'region',
          operation: { kind: 'derive', operation: 'union', regionIds: ['r-left', 'r-right'] },
          explanation: 'Union both halves.',
        }))
        .mockImplementationOnce(async req => generalImageTestTurn(req, {
          kind: 'image-edit',
          sourceAssetId: capture!.asset.id,
          maskAssetId: null,
          targetRegionId: 'r-union',
          prompt: 'Re-render everything.',
          explanation: 'Edit union.',
        })),
      experiment: vi.fn(),
      imageEdit,
      authorizeWholePhoto,
      cancel: vi.fn(async () => undefined),
    };

    const controller = createGeneralImageTaskController(worker, port, {
      createTaskId: () => 'task-r2-ctrl',
      createPreview: async (img, assetId, role) => ({ assetId, role, width: img.width, height: img.height, dataUrl: 'data:image/png;base64,AA==' }),
    });

    await controller.start({
      goal: 'Change everything.',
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
    const engineFullKey = await port.registerCanonicalRegion!({ binding: capture!.binding, region: engineFull, origin: 'engine-region' });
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
    const engine89Key = await port.registerCanonicalRegion!({ binding: capture!.binding, region: engine89, origin: 'engine-region' });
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

    const r89 = await makeRegion(capture!.asset, 'r-89', makeCountAlpha(89, 0), 'task-r2-89');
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
        regionCapabilities: [{
          modelId: 'sam3.1-multiplex',
          checkpointSha256: 'c'.repeat(64),
          scoreModes: [{ promptKind: 'text' as const, scoreKind: 'detector-confidence' as const }],
        }],
      })),
      region: vi.fn().mockResolvedValueOnce({
        regions: [r89],
        outcome: { kind: 'instances', matchedCount: 1, returnedCount: 1, hasMore: false },
      }),
      propose: vi.fn()
        .mockImplementationOnce(async req => generalImageTestTurn(req, {
          kind: 'region',
          operation: { kind: 'segment', sourceAssetId: capture!.asset.id, modelId: 'sam3.1-multiplex', prompt: { kind: 'text', text: 'wall', exemplarBox: null } },
          explanation: 'Locate 89% region.',
        }))
        .mockImplementationOnce(async req => generalImageTestTurn(req, {
          kind: 'image-edit',
          sourceAssetId: capture!.asset.id,
          maskAssetId: null,
          targetRegionId: 'r-89',
          prompt: 'Edit 89% region.',
          explanation: 'Edit 89% area.',
        })),
      experiment: vi.fn(),
      imageEdit,
      cancel: vi.fn(async () => undefined),
    };

    const controller = createGeneralImageTaskController(worker, port, {
      createTaskId: () => 'task-r2-89',
      createPreview: async (img, assetId, role) => ({ assetId, role, width: img.width, height: img.height, dataUrl: 'data:image/png;base64,AA==' }),
    });

    await controller.start({
      goal: 'Edit 89% wall.',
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
});
