import { expect, vi } from 'vitest';
import { createGeneralImageFollowupController, generalImageFollowups } from '@/automationRuntime/generalImage/generalImageFollowupController';
// Loaded with the file, not by the first task: its modules would otherwise load inside a test's time limit.
import '@/automationRuntime/generalImage/generalImageProgramTask';
import { createGeneralImageTaskController as createTaskControllerUnderTest } from '@/automationRuntime/generalImage/generalImageTaskController';
import { withSimulatedWholePhotoHoldYes } from '@/test/generalImageWholePhotoHoldTestHelper';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { compositeWithInwardMaskLock, generalImageResultScopeSentence } from '@/lib/automation/generalImage/pixelLock';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageTaskInput, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { createDocument } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { createGeneralImageCanvasPort } from '@/ui/canvas/agent/generalImage/generalImageCanvasHost';

/** Marked-area fixtures that plan a whole-photo call answer the whole-photo hold re-ask (ADR draft-paidturns3). */
const createGeneralImageTaskController: typeof createTaskControllerUnderTest = (...args) => withSimulatedWholePhotoHoldYes(createTaskControllerUnderTest(...args));

export function createTestHost(docWidth: number, docHeight: number, baseRgba: Uint8Array) {
  const layerBuffers = new Map<string, { width: number; height: number; offset: { x: number; y: number }; data: Uint8Array }>();
  const maskBuffers = new Map<string, { width: number; height: number; alpha: Float32Array }>();
  const docWitness = Object.freeze(Object.create(null));
  const hasLayerResource = (id: string) => id === 'base' || layerBuffers.has(id) || maskBuffers.has(id);

  const readRect = (
    doc: { width: number; height: number; layers: readonly Layer[] },
    rect: { x: number; y: number; w: number; h: number },
  ): Uint8Array => {
    const out = new Uint8Array(rect.w * rect.h * 4);
    if (doc.layers.some(layer => layer.id === 'base' && layer.visible)) {
      for (let ry = 0; ry < rect.h; ry += 1) {
        const srcStart = ((rect.y + ry) * docWidth + rect.x) * 4;
        out.set(baseRgba.subarray(srcStart, srcStart + rect.w * 4), ry * rect.w * 4);
      }
    }
    for (const layer of doc.layers) {
      if (!layer.visible || layer.id === 'base' || layer.type !== 'raster') continue;
      const buf = layerBuffers.get(layer.id);
      if (!buf) continue;
      const ox = Math.round(layer.offset.x);
      const oy = Math.round(layer.offset.y);
      const ix0 = Math.max(rect.x, ox);
      const iy0 = Math.max(rect.y, oy);
      const ix1 = Math.min(rect.x + rect.w, ox + buf.width);
      const iy1 = Math.min(rect.y + rect.h, oy + buf.height);
      for (let y = iy0; y < iy1; y += 1) {
        for (let x = ix0; x < ix1; x += 1) {
          const sIdx = ((y - oy) * buf.width + (x - ox)) * 4;
          const sA = buf.data[sIdx + 3]!;
          if (sA === 0) continue;
          const dIdx = ((y - rect.y) * rect.w + (x - rect.x)) * 4;
          out[dIdx] = buf.data[sIdx]!;
          out[dIdx + 1] = buf.data[sIdx + 1]!;
          out[dIdx + 2] = buf.data[sIdx + 2]!;
          out[dIdx + 3] = sA;
        }
      }
    }
    return out;
  };

  const compositor = {
    readCompositePixelsSrgb: vi.fn((doc: { width: number; height: number; layers: readonly Layer[] }) => ({
      width: docWidth,
      height: docHeight,
      data: readRect(doc, { x: 0, y: 0, w: docWidth, h: docHeight }),
    })),
    readCompositeRegionPixelsSrgb: vi.fn((doc: { width: number; height: number; layers: readonly Layer[] }, rect: { x: number; y: number; w: number; h: number }) => ({
      width: rect.w,
      height: rect.h,
      data: readRect(doc, rect),
    })),
    captureDocumentResourceWitness: vi.fn(() => docWitness),
    documentResourceWitnessMatches: vi.fn(() => true),
    captureLayerResourceWitness: vi.fn((layerId: string) =>
      hasLayerResource(layerId) ? Object.freeze({ layerId }) : null,
    ),
    layerResourceWitnessMatches: vi.fn((witness: { layerId: string }) => hasLayerResource(witness.layerId)),
    layerResourceAbsent: vi.fn((layerId: string) => !hasLayerResource(layerId)),
  };

  const bridge: LayerResourceBridge = {
    installLayerPixelsChecked: vi.fn((layer, width, height, data) => {
      layerBuffers.set(layer.id, { width, height, offset: { ...layer.offset }, data: data.slice() });
      return true;
    }),
    createMask: vi.fn(),
    uploadMask: vi.fn((layerId: string, width: number, height: number, alpha: Float32Array) => {
      maskBuffers.set(layerId, { width, height, alpha: alpha.slice() });
    }),
    captureDrawableTiles: vi.fn((layerId: string, _kind: string, _owner: string,
      rects: readonly { x: number; y: number; width: number; height: number }[]) => {
      const mask = maskBuffers.get(layerId);
      if (!mask) return [];
      return rects.map(rect => {
        const glY = mask.height - rect.y - rect.height;
        const data = new Uint8Array(rect.width * rect.height * 4);
        for (let y = 0; y < rect.height; y += 1) {
          for (let x = 0; x < rect.width; x += 1) {
            const value = Math.round(mask.alpha[(glY + y) * mask.width + rect.x + x]! * 255);
            const offset = (y * rect.width + x) * 4;
            data[offset] = data[offset + 1] = data[offset + 2] = value;
            data[offset + 3] = 255;
          }
        }
        return { ...rect, glY, storage: 'rgba8', role: 'resource-mask', data };
      });
    }),
    disposeLayer: vi.fn((layerId) => {
      layerBuffers.delete(layerId);
      maskBuffers.delete(layerId);
    }),
  } as unknown as LayerResourceBridge;

  const baseLayer = createRasterLayer({ id: 'base', name: 'Background', width: docWidth, height: docHeight });
  const doc = createDocument({
    id: 'doc-canonical-key',
    name: 'Lockers',
    width: docWidth,
    height: docHeight,
    layers: [baseLayer],
    activeLayerId: 'base',
  });
  useEditorStore.getState().setDocument(doc);
  useEditorStore.setState({ resourceBridge: bridge });

  const port = createGeneralImageCanvasPort({
    compositor: () => compositor as unknown as import('@/engine/Compositor').Compositor,
    generation: () => 1,
  });

  return { port, layerBuffers, readRect, doc };
}

export function makeRichPhoto(width: number, height: number): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const off = (row + x) * 4;
      rgba[off] = (40 + ((x * 7 + y * 3) % 150)) & 255;
      rgba[off + 1] = (50 + ((x * 5 + y * 11) % 140)) & 255;
      rgba[off + 2] = (60 + ((x * 13 + y * 2) % 130)) & 255;
      rgba[off + 3] = 255;
    }
  }
  return rgba;
}

/**
 * An image-model edit of a marked area on a photo the model sees smaller: Keep, a follow-up and both Undos change no
 * native pixel outside the marks. The landing test runs it at 5.9 MP and the heavy tier at 12 MP, whose buffers outlast
 * a test's limit on a busy machine. At 4.3 MP and below the result is no layer program, so a smaller photo would test
 * another path.
 */
export async function keepsScaledEditInsideNativeRegion(docW: number, docH: number): Promise<void> {
  const base = makeRichPhoto(docW, docH);
  const originalDocMaskAlpha8 = new Uint8Array(docW * docH);
  const selectionData = new Float32Array(docW * docH);
  for (let y = 413; y < 987; y += 1) {
    const row = y * docW;
    for (let x = 517; x < 1423; x += 1) {
      if ((x - 517) % 137 < 83 && (y - 413) % 179 < 111) {
        originalDocMaskAlpha8[row + x] = 255;
        selectionData[row + x] = 1;
      }
    }
  }

  const { port, readRect } = createTestHost(docW, docH, base);
  const currentDoc = useEditorStore.getState().document!;
  useEditorStore.getState().setDocument({
    ...currentDoc,
    selection: { id: 'sel-strength-12mp', width: docW, height: docH, data: selectionData, feather: 0, bounds: { x: 517, y: 413, w: 906, h: 574 } },
  });

  const signal = new AbortController().signal;
  const captured = await port.capture(signal, {
    selection: 'editable',
    areaEdit: false,
    providerTarget: { provider: 'gemini', model: 'gemini-nano-banana-2.1', executionRevision: 'gemini-image-jpeg-v4' },
  });
  expect(captured).not.toBeNull();
  expect(captured!.scaledPhoto?.downscaled).toBe(true);
  expect((captured as { canonicalRegionKey?: string }).canonicalRegionKey).toBeTruthy();

  const reqW = captured!.asset.width;
  const reqH = captured!.asset.height;
  expect([reqW, reqH]).toEqual([1194, 896]);
  const workingSource = decodeGeneralImagePixels(captured!.asset)!;
  const workingMaskRgba = decodeGeneralImagePixels(captured!.selectionMask!)!;

  const makeLockedCandidate = (delta: number) => {
    const raw = new Uint8Array(workingSource);
    for (let i = 0; i < reqW * reqH; i += 1) {
      if (workingMaskRgba[i * 4 + 3]! > 0) {
        raw[i * 4] = Math.min(255, workingSource[i * 4]! + delta);
        raw[i * 4 + 1] = Math.max(0, workingSource[i * 4 + 1]! - Math.floor(delta / 2));
      }
    }
    const locked = compositeWithInwardMaskLock(workingSource, raw, workingMaskRgba, reqW, reqH);
    return encodeGeneralImagePixels(reqW, reqH, locked.pixels)!;
  };

  const firstCandPixels = makeLockedCandidate(70);
  const secondCandPixels = makeLockedCandidate(110);
  let runIndex = 0;

  const makeWorker = (): GeneralImageWorkerPort => ({
    status: vi.fn().mockResolvedValue({
      version: GENERAL_IMAGE_PROTOCOL,
      workerId: 'worker-followup',
      runtime: 'ready',
      provider: 'openai',
      model: 'test-model',
      providerReady: true,
      modelRouting: GENERAL_IMAGE_TEST_POLICY,
      generativeReview: { version: 'general-image-generative-review-v1', executionRevision: 'direct-expert-generative-review-v1', ready: true },
      imageService: { provider: 'gemini', model: 'gemini-nano-banana-2.1', maxCostMicrosPerCall: 1_500_000 },
    }),
    propose: vi.fn(async request => {
      if (request.layerProgram?.mode === 'review') {
        return generalImageTestTurn(request, {
          kind: 'layer-program-review',
          findings: [],
          summary: 'Clean edit.',
        });
      }
      return generalImageTestTurn(request, {
        kind: 'layer-program-plan',
        intent: [{ id: 'int-1', say: 'Edit marked panes.', layerId: 'l-1' }],
        queries: [],
        pre: [{
          id: 'l-1',
          kind: 'patch',
          where: { part: 'whole-photo' },
          source: { generative: { prompt: 'Edit marked panes.', refs: [] } },
          detail: 'none',
        }],
        reframe: null,
        post: [],
        summary: 'Edit panes.',
      });
    }),
    experiment: vi.fn(),
    imageEdit: vi.fn().mockImplementation(async () => ({
      pixels: runIndex++ === 0 ? firstCandPixels : secondCandPixels,
      summary: 'Edited panes.',
      measurements: {},
      chargedMicros: 10,
      costStatus: 'actual' as const,
    })),
    cancel: vi.fn().mockResolvedValue(undefined),
  });

  const followupController = createGeneralImageFollowupController(
    () => createGeneralImageTaskController(makeWorker(), port, {
      createTaskId: () => `task-fu-${runIndex}`,
      createPreview: async (image, assetId, role) => ({ assetId, role, width: image.width, height: image.height, dataUrl: 'data:image/png;base64,AA==' }),
    }),
    port,
  );

  const taskInput: GeneralImageTaskInput = {
    goal: 'Use the image model to warm up the lockers.',
    assets: [captured!.asset, captured!.selectionMask!],
    binding: captured!.binding,
    sourceKey: captured!.sourceKey,
    canonicalRegionKey: (captured as { canonicalRegionKey?: string }).canonicalRegionKey,
    canonicalRegion: captured!.canonicalRegion,
    areaEdit: true,
    sharePreviews: false,
    maxImageCostMicros: 5_000_000,
    maxModelCostMicros: 5_000_000,
  } as GeneralImageTaskInput;

  await followupController.start(taskInput);
  const fu = generalImageFollowups(followupController)!;
  expect(fu).not.toBeNull();
  expect(fu.snapshot().strengthAvailable).toBe(false);

  // Preview sentence before Keep on a downscaled photo MUST be null (not computed at document resolution).
  const beforeKeepCand = followupController.getSnapshot().candidates[0]!;
  expect(generalImageResultScopeSentence(beforeKeepCand, {
    documentDimensions: { width: docW, height: docH },
    canonicalRegion: captured!.canonicalRegion ?? null,
  })).toBeNull();
  const preview = decodeGeneralImagePixels(beforeKeepCand.pixels)!;
  expect(preview).toHaveLength(workingSource.length);
  let previewOutsideChanged = 0;
  for (let offset = 0; offset < preview.length; offset += 4) {
    if (workingMaskRgba[offset + 3] === 0 && (
      preview[offset] !== workingSource[offset] || preview[offset + 1] !== workingSource[offset + 1]
      || preview[offset + 2] !== workingSource[offset + 2] || preview[offset + 3] !== workingSource[offset + 3]
    )) previewOutsideChanged += 1;
  }
  expect(previewOutsideChanged).toBe(0);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

  const readNative = () => readRect(useEditorStore.getState().document!, { x: 0, y: 0, w: docW, h: docH });
  const keepAndCheck = async (before: Uint8Array, historyLength: number, review?: 'human') => {
    const published = await followupController.keep(review);
    expect(published).toMatchObject({
      status: 'published',
      pixelLockVerdict: { ok: true, outsideChangedPixels: 0, canonicalRegionSha256: captured!.canonicalRegion!.sha256 },
    });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyLength);
    const after = readNative();
    let outsideChanged = 0;
    let insideChanged = 0;
    for (let i = 0; i < originalDocMaskAlpha8.length; i += 1) {
      const offset = i * 4;
      if (after[offset] === before[offset] && after[offset + 1] === before[offset + 1]
        && after[offset + 2] === before[offset + 2] && after[offset + 3] === before[offset + 3]) continue;
      if (originalDocMaskAlpha8[i] === 0) outsideChanged += 1;
      else insideChanged += 1;
    }
    expect(outsideChanged).toBe(0);
    expect(insideChanged).toBeGreaterThan(1000);
    return after;
  };

  const afterFirstKeep = await keepAndCheck(base, 1);
  await fu.send('Use the image model to make it slightly brighter');
  expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  await keepAndCheck(afterFirstKeep, 2, 'human');
  useEditorStore.getState().undo();
  expect(Buffer.compare(readNative(), afterFirstKeep)).toBe(0);
  useEditorStore.getState().undo();
  expect(Buffer.compare(readNative(), base)).toBe(0);
  followupController.dispose();
}
