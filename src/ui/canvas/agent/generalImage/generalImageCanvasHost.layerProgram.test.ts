import { beforeEach, describe, expect, it, vi } from 'vitest';
import { measureOutsideMatteMaxDelta } from '@/lib/automation/generalImage/detailTransfer';
import { issueLayerProgramFrameKeep } from '@/lib/automation/generalImage/layerProgramKeep';
import { createLayerRenderCache, executeLayerProgram } from '@/lib/automation/generalImage/layerProgramRunner';
import { steerProgramParam } from '@/lib/automation/generalImage/layerProgramSteering';
import type { LayerProgram, PartAtlas, ResolveMatteFn, RunSourceFn } from '@/lib/automation/generalImage/layerProgramTypes';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { createGeneralImageCanvasPort } from './generalImageCanvasHost';

function createLargeDocumentHost(docWidth: number, docHeight: number, baseRgba: Uint8Array) {
  const installedRasters = new Map<string, { width: number; height: number; data: Uint8Array }>();
  const uploadedMasks = new Map<string, Float32Array>();
  const disposedLayers: string[] = [];
  const docWitness = Object.freeze(Object.create(null));

  const readRect = (rect: { x: number; y: number; w: number; h: number }): Uint8Array => {
    const out = new Uint8Array(rect.w * rect.h * 4);
    const rowBytes = rect.w * 4;
    for (let ry = 0; ry < rect.h; ry += 1) {
      const srcOff = ((rect.y + ry) * docWidth + rect.x) * 4;
      out.set(baseRgba.subarray(srcOff, srcOff + rowBytes), ry * rowBytes);
    }
    return out;
  };

  const compositor = {
    caps: { maxTextureSize: 16_384 },
    readCompositePixelsSrgb: vi.fn(() => ({ width: docWidth, height: docHeight, data: baseRgba })),
    readCompositeRegionPixelsSrgb: vi.fn((_doc: unknown, rect: { x: number; y: number; w: number; h: number }) => ({
      width: rect.w,
      height: rect.h,
      data: readRect(rect),
    })),
    readCompositeRegionPixelsSrgbAsync: vi.fn(async (_doc: unknown, rect: { x: number; y: number; w: number; h: number }) => ({
      width: rect.w,
      height: rect.h,
      data: readRect(rect),
    })),
    captureDocumentResourceWitness: vi.fn(() => docWitness),
    documentResourceWitnessMatches: vi.fn(() => true),
    captureLayerResourceWitness: vi.fn((layerId: string) =>
      layerId === 'base' || installedRasters.has(layerId) || uploadedMasks.has(layerId)
        ? Object.freeze({ layerId })
        : null,
    ),
    layerResourceWitnessMatches: vi.fn((witness: { layerId: string }) =>
      witness.layerId === 'base' || installedRasters.has(witness.layerId) || uploadedMasks.has(witness.layerId),
    ),
    layerResourceAbsent: vi.fn((id: string) => !installedRasters.has(id) && !uploadedMasks.has(id)),
  };

  const bridge: LayerResourceBridge = {
    installLayerPixelsChecked: vi.fn((layer, width, height, data) => {
      installedRasters.set(layer.id, { width, height, data: data.slice() });
      return true;
    }),
    installLayerPixelsCheckedAsync: vi.fn(async (layer, width, height, data) => {
      installedRasters.set(layer.id, { width, height, data: data.slice() });
      return true;
    }),
    createMask: vi.fn(),
    uploadMask: vi.fn((layerId: string, _width: number, _height: number, mask: Float32Array) => {
      uploadedMasks.set(layerId, mask.slice());
    }),
    captureDrawableTiles: vi.fn((layerId: string, _kind: string, _owner: string,
      rects: readonly { x: number; y: number; width: number; height: number }[]) => {
      const mask = uploadedMasks.get(layerId);
      if (!mask) return [];
      return rects.map(rect => {
        const glY = docHeight - rect.y - rect.height;
        const data = new Uint8Array(rect.width * rect.height * 4);
        for (let y = 0; y < rect.height; y += 1) {
          const srcRow = (glY + y) * docWidth + rect.x;
          const dstRow = y * rect.width;
          for (let x = 0; x < rect.width; x += 1) {
            const v = Math.round(mask[srcRow + x]! * 255);
            const p = (dstRow + x) * 4;
            data[p] = v;
            data[p + 1] = v;
            data[p + 2] = v;
            data[p + 3] = 255;
          }
        }
        return { ...rect, glY, storage: 'rgba8', role: 'resource-mask', data };
      });
    }),
    disposeLayer: vi.fn((layerId: string) => {
      disposedLayers.push(layerId);
      installedRasters.delete(layerId);
      uploadedMasks.delete(layerId);
    }),
  } as unknown as LayerResourceBridge;

  const baseLayer = createRasterLayer({ id: 'base', name: 'Source', width: docWidth, height: docHeight });
  const originalDoc = createDocument({
    id: `doc-${docWidth}x${docHeight}`,
    name: 'HighMP',
    width: docWidth,
    height: docHeight,
    layers: [baseLayer],
    activeLayerId: 'base',
  });
  useEditorStore.getState().setDocument(originalDoc);
  useEditorStore.setState({ resourceBridge: bridge });

  const port = createGeneralImageCanvasPort({
    compositor: () => compositor as unknown as import('@/engine/Compositor').Compositor,
    generation: () => 1,
  });

  return { port, originalDoc, installedRasters, uploadedMasks, disposedLayers };
}

function makeLargeRgba(width: number, height: number): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const row = y * width * 4;
    const g = 90 + (y & 63);
    for (let x = 0; x < width; x += 1) {
      const p = row + x * 4;
      data[p] = 110 + (x & 63);
      data[p + 1] = g;
      data[p + 2] = 130;
      data[p + 3] = 255;
    }
  }
  return data;
}

describe('LayerProgram to CanvasHost Keep at 12 MP and 16 MP', () => {
  beforeEach(() => {
    useEditorStore.getState().setDocument(null);
    useEditorStore.setState({ resourceBridge: null });
  });

  it.each([
    { label: '12 MP (4000x3000)', docW: 4000, docH: 3000 },
    { label: '16 MP (4608x3456)', docW: 4608, docH: 3456 },
  ])('keeps a combined patch + live masked adjustment LayerProgram at $label with 0 History before Keep, 1 at Keep, and exact Undo', async ({ docW, docH }) => {
    const nativeRgba = makeLargeRgba(docW, docH);
    const { port, originalDoc, installedRasters, uploadedMasks, disposedLayers } = createLargeDocumentHost(docW, docH, nativeRgba);
    const signal = new AbortController().signal;

    // 1. Capture downscaled working copy for preview (must write 0 History).
    const capture = (await port.capture(signal))!;
    expect(capture).not.toBeNull();
    expect(capture.scaledPhoto?.downscaled).toBe(true);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

    const workW = capture.asset.width;
    const workH = capture.asset.height;
    const workingData = decodeGeneralImagePixels(capture.asset)!;
    const workingSource = { width: workW, height: workH, data: workingData };

    // Define a compact patch ROI and a separate adjustment ROI on the working grid.
    const patchRoi = {
      x: Math.floor(workW * 0.72),
      y: Math.floor(workH * 0.72),
      width: Math.max(32, Math.floor(workW * 0.12)),
      height: Math.max(32, Math.floor(workH * 0.12)),
    };
    const adjRoi = {
      x: Math.floor(workW * 0.2),
      y: Math.floor(workH * 0.2),
      width: Math.max(48, Math.floor(workW * 0.25)),
      height: Math.max(48, Math.floor(workH * 0.25)),
    };

    const atlas: PartAtlas = {
      workingSize: { width: workW, height: workH },
      nativeSize: { width: docW, height: docH },
      getMask: () => null,
      isReliable: () => true,
      listPicks: () => [1, 2],
      listParts: () => ['badge', 'subject'],
    };

    const resolveMatte: ResolveMatteFn = (where) => {
      const box = 'part' in where && where.part === 'badge' ? patchRoi : adjRoi;
      const alpha = new Uint8Array(box.width * box.height).fill(255);
      return { roi: box, alpha, band: new Uint8Array(box.width * box.height), reliable: true };
    };

    const runSource: RunSourceFn = (_src, crop) => {
      const out = new Uint8Array(crop.data.length);
      for (let i = 0; i < out.length; i += 4) {
        out[i] = 235;
        out[i + 1] = 232;
        out[i + 2] = 228;
        out[i + 3] = 255;
      }
      return { ...crop, data: out };
    };

    const program: LayerProgram = {
      programId: `lp-${docW}x${docH}`,
      sourceSha256: 'b'.repeat(64),
      steerEpoch: 0,
      intent: [
        { id: 'i1', say: 'Clean corner mark', layerId: 'patch-badge' },
        { id: 'i2', say: 'Lift subject exposure', layerId: 'adjust-subject' },
      ],
      queries: [],
      pre: [
        {
          id: 'patch-badge',
          kind: 'patch',
          where: { part: 'badge' },
          source: { fill: [235, 232, 228] },
          detail: 'preserve-hf',
        },
        {
          id: 'adjust-subject',
          kind: 'adjust',
          where: { part: 'subject' },
          node: { type: 'exposure', params: { blackLevel: 0, exposure: 0.45 }, opacity: 0.9 },
        },
      ],
      reframe: null,
      post: [],
      attempts: [],
    };

    // 2. Render preview and steer slider before Keep -> still 0 History entries!
    const cache = createLayerRenderCache();
    await executeLayerProgram({ program, atlas, cache, target: 'preview', workingSource, resolveMatte, runSource });
    const steered = steerProgramParam(program, {
      kind: 'adjust-param',
      layerId: 'adjust-subject',
      paramName: 'exposure',
      value: 0.75,
    })!;
    const steeredExecution = await executeLayerProgram({
      program: steered,
      atlas,
      cache,
      target: 'preview',
      workingSource,
      resolveMatte,
      runSource,
    });
    expect(steeredExecution.cacheHits).toBe(1);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

    // 3. Issue Keep receipt and publish -> exactly 1 History entry, native raster + live masked adjustment layer!
    const issued = issueLayerProgramFrameKeep({
      binding: capture.binding,
      sourcePixels: capture.asset,
      execution: steeredExecution,
      nativeSize: { width: docW, height: docH },
    })!;
    expect(issued).not.toBeNull();
    expect(issued.operationRaster.steps).toHaveLength(1);
    expect(issued.operationRaster.adjustments).toHaveLength(1);

    // Forged receipt copy is rejected with 0 History entries.
    const forged = await port.publish({
      binding: capture.binding,
      pixels: issued.pixels,
      name: 'Forged keep',
      form: 'replacement',
      frameKeep: { ...issued.frameKeep },
      signal,
    });
    expect(forged).toMatchObject({ status: 'invalid' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

    const kept = await port.publish({
      binding: capture.binding,
      pixels: issued.pixels,
      name: 'Clean mark & brighten subject',
      form: 'replacement',
      frameKeep: issued.frameKeep,
      signal,
    });
    expect(kept.status).toBe('published');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);

    const publishedDoc = useEditorStore.getState().document!;
    expect(publishedDoc.width).toBe(docW);
    expect(publishedDoc.height).toBe(docH);
    expect(publishedDoc.layers).toHaveLength(3);
    expect(publishedDoc.layers[0]).toMatchObject({ id: 'base', visible: false });
    expect(publishedDoc.layers[1]).toMatchObject({ type: 'raster', visible: true, sourceSize: { w: docW, h: docH } });
    expect(publishedDoc.layers[2]).toMatchObject({
      type: 'adjustment',
      hasMask: true,
      effects: [{ type: 'exposure', params: { exposure: 0.75 }, opacity: 0.9 }],
    });

    // Verify native raster preserved every byte outside the projected badge ROI!
    const nativeRaster = installedRasters.get(publishedDoc.layers[1]!.id)!;
    expect(nativeRaster.width).toBe(docW);
    expect(nativeRaster.height).toBe(docH);
    const nativeBadgeRoi = {
      x: Math.floor((patchRoi.x * docW) / workW),
      y: Math.floor((patchRoi.y * docH) / workH),
      width: Math.ceil(((patchRoi.x + patchRoi.width) * docW) / workW) - Math.floor((patchRoi.x * docW) / workW),
      height: Math.ceil(((patchRoi.y + patchRoi.height) * docH) / workH) - Math.floor((patchRoi.y * docH) / workH),
    };
    expect(measureOutsideMatteMaxDelta(
      { width: docW, height: docH, data: nativeRgba },
      { width: docW, height: docH, data: nativeRaster.data },
      nativeBadgeRoi,
      null,
    )).toBe(0);

    // Live adjustment layer has a native-resolution uploaded GPU mask.
    const adjMask = uploadedMasks.get(publishedDoc.layers[2]!.id)!;
    expect(adjMask).toBeDefined();
    expect(adjMask.length).toBe(docW * docH);

    // 4. Exact single Undo restores original document, visibility, and disposes both added layers.
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toEqual(originalDoc);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(disposedLayers).toEqual([publishedDoc.layers[2]!.id, publishedDoc.layers[1]!.id]);

    // 5. Redo restores both raster and masked adjustment layer identically.
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document?.layers).toHaveLength(3);
    expect(installedRasters.has(publishedDoc.layers[1]!.id)).toBe(true);
    expect(uploadedMasks.has(publishedDoc.layers[2]!.id)).toBe(true);
  }, 30_000);

  it('commits adjustments-only LayerProgram without duplicating the native base raster', async () => {
    const docW = 320;
    const docH = 240;
    const nativeRgba = makeLargeRgba(docW, docH);
    const { port, originalDoc, installedRasters, uploadedMasks } = createLargeDocumentHost(docW, docH, nativeRgba);
    const signal = new AbortController().signal;
    const capture = (await port.capture(signal))!;
    const workingSource = { width: docW, height: docH, data: decodeGeneralImagePixels(capture.asset)! };

    const atlas: PartAtlas = {
      workingSize: { width: docW, height: docH },
      nativeSize: { width: docW, height: docH },
      getMask: () => null,
      isReliable: () => true,
      listPicks: () => [1],
      listParts: () => ['subject'],
    };
    const resolveMatte: ResolveMatteFn = () => ({
      roi: { x: 40, y: 40, width: 120, height: 100 },
      alpha: new Uint8Array(120 * 100).fill(255),
      band: new Uint8Array(120 * 100),
      reliable: true,
    });
    const program: LayerProgram = {
      programId: 'lp-adjust-only',
      sourceSha256: 'c'.repeat(64),
      steerEpoch: 0,
      intent: [{ id: 'i1', say: 'Warm subject', layerId: 'warm-subject' }],
      queries: [],
      pre: [{
        id: 'warm-subject',
        kind: 'adjust',
        where: { part: 'subject' },
        node: { type: 'color-temperature', params: { temperature: 0.35, tint: 0.05 }, opacity: 1 },
      }],
      reframe: null,
      post: [],
      attempts: [],
    };
    const exec = await executeLayerProgram({
      program,
      atlas,
      cache: createLayerRenderCache(),
      target: 'preview',
      workingSource,
      resolveMatte,
      runSource: (_s, crop) => crop,
    });
    const issued = issueLayerProgramFrameKeep({
      binding: capture.binding,
      sourcePixels: capture.asset,
      execution: exec,
      nativeSize: { width: docW, height: docH },
    })!;
    const kept = await port.publish({
      binding: capture.binding,
      pixels: issued.pixels,
      name: 'Warm subject',
      form: 'replacement',
      frameKeep: issued.frameKeep,
      signal,
    });
    expect(kept.status).toBe('published');
    expect(installedRasters.size).toBe(0);
    expect(uploadedMasks.size).toBe(1);
    const doc = useEditorStore.getState().document!;
    expect(doc.layers).toHaveLength(2);
    expect(doc.layers[0]).toMatchObject({ id: 'base', visible: true });
    expect(doc.layers[1]).toMatchObject({
      type: 'adjustment',
      hasMask: true,
      effects: [{ type: 'color-temperature', params: { temperature: 0.35, tint: 0.05 } }],
    });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toEqual(originalDoc);
  });

  it('allows maskedTone alongside raster steps and fails closed on invalid adjustment ops or empty masks', async () => {
    const docW = 64;
    const docH = 48;
    const nativeRgba = makeLargeRgba(docW, docH);
    const { port, originalDoc, installedRasters, uploadedMasks } = createLargeDocumentHost(docW, docH, nativeRgba);
    const signal = new AbortController().signal;
    const capture = (await port.capture(signal))!;
    const workingSource = { width: docW, height: docH, data: decodeGeneralImagePixels(capture.asset)! };
    const atlas: PartAtlas = {
      workingSize: { width: docW, height: docH },
      nativeSize: { width: docW, height: docH },
      getMask: () => null,
      isReliable: () => true,
      listPicks: () => [1],
      listParts: () => ['patch'],
    };
    const resolveMatte: ResolveMatteFn = () => ({
      roi: { x: 8, y: 8, width: 16, height: 16 },
      alpha: new Uint8Array(16 * 16).fill(255),
      band: new Uint8Array(16 * 16),
      reliable: true,
    });
    const program: LayerProgram = {
      programId: 'lp-combined-masked-tone',
      sourceSha256: 'd'.repeat(64),
      steerEpoch: 0,
      intent: [{ id: 'i1', say: 'Patch mark', layerId: 'patch-1' }],
      queries: [],
      pre: [{
        id: 'patch-1',
        kind: 'patch',
        where: { part: 'patch' },
        source: { fill: [210, 210, 210] },
        detail: 'none',
      }],
      reframe: null,
      post: [],
      attempts: [],
    };
    const exec = await executeLayerProgram({
      program,
      atlas,
      cache: createLayerRenderCache(),
      target: 'preview',
      workingSource,
      resolveMatte,
      runSource: (_s, crop) => ({ ...crop, data: new Uint8Array(crop.data.length).fill(210) }),
    });
    const issued = issueLayerProgramFrameKeep({
      binding: capture.binding,
      sourcePixels: capture.asset,
      execution: exec,
      nativeSize: { width: docW, height: docH },
    })!;
    const { issueGeneralImageFrameKeep } = await import('@/lib/automation/generalImage/framing');

    // Empty adjustment mask must be refused fail-closed with 0 History entries.
    const badMaskKeep = issueGeneralImageFrameKeep({
      binding: capture.binding,
      source: capture.asset,
      pixels: issued.pixels,
      transform: issued.frameKeep.transform,
      requestedSize: { width: docW, height: docH },
      subjectMask: null,
      operationRaster: {
        steps: issued.operationRaster.steps,
        tone: [],
        adjustments: [{
          id: 'bad-mask',
          name: 'Bad mask',
          node: { type: 'exposure', params: { exposure: 0.4 } },
          mask: new Uint8Array(docW * docH),
          maskSize: { width: docW, height: docH },
        }],
      },
    });
    const badMaskRes = await port.publish({
      binding: capture.binding,
      pixels: issued.pixels,
      name: 'Bad mask keep',
      form: 'replacement',
      frameKeep: badMaskKeep,
      signal,
    });
    expect(badMaskRes).toMatchObject({ status: 'invalid' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

    // Unknown adjustment op type must be refused fail-closed with 0 History entries.
    const badOpKeep = issueGeneralImageFrameKeep({
      binding: capture.binding,
      source: capture.asset,
      pixels: issued.pixels,
      transform: issued.frameKeep.transform,
      requestedSize: { width: docW, height: docH },
      subjectMask: null,
      operationRaster: {
        steps: [],
        tone: [],
        adjustments: [{
          id: 'bad-op',
          name: 'Unknown op',
          node: { type: 'not-a-real-op' as never, params: {} },
          mask: null,
          maskSize: { width: docW, height: docH },
        }],
      },
    });
    const badOpRes = await port.publish({
      binding: capture.binding,
      pixels: issued.pixels,
      name: 'Bad op keep',
      form: 'replacement',
      frameKeep: badOpKeep,
      signal,
    });
    expect(badOpRes).toMatchObject({ status: 'invalid' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

    // Combined raster step + maskedTone succeeds in one History command (exclusivity lifted per design §1.9).
    const toneMask = new Uint8Array(docW * docH);
    for (let y = 24; y < 40; y += 1) for (let x = 24; x < 44; x += 1) toneMask[y * docW + x] = 255;
    const combinedKeep = issueGeneralImageFrameKeep({
      binding: capture.binding,
      source: capture.asset,
      pixels: issued.pixels,
      transform: issued.frameKeep.transform,
      requestedSize: { width: docW, height: docH },
      subjectMask: null,
      operationRaster: {
        steps: issued.operationRaster.steps,
        tone: [{ kind: 'vibrance', saturationPermille: 120, vibrancePermille: 0 }],
        maskedTone: { mask: toneMask, size: { width: docW, height: docH }, exposureMilliEv: 350 },
      },
    });
    const combinedRes = await port.publish({
      binding: capture.binding,
      pixels: issued.pixels,
      name: 'Combined patch and masked tone',
      form: 'replacement',
      frameKeep: combinedKeep,
      signal,
    });
    expect(combinedRes.status).toBe('published');
    expect(installedRasters.size).toBe(1);
    expect(uploadedMasks.size).toBe(1);
    expect(useEditorStore.getState().document?.layers).toHaveLength(3);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toEqual(originalDoc);
  });
});
