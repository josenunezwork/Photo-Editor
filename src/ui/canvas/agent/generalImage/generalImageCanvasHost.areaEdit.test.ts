import { renderGeneralImageAreaPreviewPatch } from './generalImageLivePreview';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as areaEditModule from '@/lib/automation/generalImage/areaEdit';
import {
  ensureFeatheredAreaMask,
  measureOutsideFeatherMaxDelta,
  sliceRgbaRect,
} from '@/lib/automation/generalImage/areaEdit';
import { capturedPhotoShare } from '@/lib/automation/generalImage/capturedPhotoShare';
import { generalImageInspectionCapture } from '@/lib/automation/generalImage/nativeInspection';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { createDocument } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { createGeneralImageCanvasPort, } from './generalImageCanvasHost';

function createStatefulRasterTestHost(width: number, height: number, basePixels: Uint8Array) {
  const layerBuffers = new Map<string, { width: number; height: number; data: Uint8Array }>();
  layerBuffers.set('base', { width, height, data: basePixels.slice() });

  const renderComposite = (doc: { width: number; height: number; layers: readonly Layer[] }) => {
    const out = new Uint8Array(doc.width * doc.height * 4);
    for (const layer of doc.layers) {
      if (!layer.visible || layer.type !== 'raster') continue;
      const buf = layerBuffers.get(layer.id);
      if (!buf) continue;
      const ox = Math.round(layer.offset.x);
      const oy = Math.round(layer.offset.y);
      for (let ly = 0; ly < buf.height; ly += 1) {
        const dy = oy + ly;
        if (dy < 0 || dy >= doc.height) continue;
        for (let lx = 0; lx < buf.width; lx += 1) {
          const dx = ox + lx;
          if (dx < 0 || dx >= doc.width) continue;
          const srcIdx = (ly * buf.width + lx) * 4;
          const srcA = buf.data[srcIdx + 3]!;
          if (srcA === 0) continue;
          const dstIdx = (dy * doc.width + dx) * 4;
          if (srcA === 255) {
            out[dstIdx] = buf.data[srcIdx]!;
            out[dstIdx + 1] = buf.data[srcIdx + 1]!;
            out[dstIdx + 2] = buf.data[srcIdx + 2]!;
            out[dstIdx + 3] = 255;
          }
        }
      }
    }
    return { width: doc.width, height: doc.height, data: out };
  };

  const docWitness = Object.freeze(Object.create(null));
  const compositor = {
    readCompositePixelsSrgb: vi.fn((doc) => renderComposite(doc)),
    readCompositeRegionPixelsSrgb: vi.fn((doc, rect: { x: number; y: number; w: number; h: number }) => {
      const full = renderComposite(doc);
      return {
        width: rect.w,
        height: rect.h,
        data: sliceRgbaRect(full.data, doc.width, { x: rect.x, y: rect.y, width: rect.w, height: rect.h }),
      };
    }),
    captureDocumentResourceWitness: vi.fn(() => docWitness),
    documentResourceWitnessMatches: vi.fn(() => true),
    captureLayerResourceWitness: vi.fn((layerId: string) =>
      layerBuffers.has(layerId) ? Object.freeze({ layerId }) : null,
    ),
    layerResourceWitnessMatches: vi.fn((witness: { layerId: string }) => layerBuffers.has(witness.layerId)),
  };

  const bridge = {
    installLayerPixelsChecked: vi.fn((layer: Layer, w: number, h: number, data: Uint8Array) => {
      layerBuffers.set(layer.id, { width: w, height: h, data: data.slice() });
      return true;
    }),
    disposeLayer: vi.fn((layerId: string) => {
      layerBuffers.delete(layerId);
    }),
  } as unknown as LayerResourceBridge;

  return { compositor, bridge, layerBuffers, renderComposite };
}

beforeEach(() => {
  useEditorStore.getState().setDocument(null);
  useEditorStore.setState({ resourceBridge: null });
});

describe('generalImageCanvasHost area edits', () => {
  it.each([[true, 'the photo'], [false, 'an unknown photo, so all of it']])('measures the crop against the photo on a wider canvas (sample available: %s): %s', async known => {
    // The photo is the left half of the canvas, so a crop shows twice the share of the photo that it is of the canvas.
    const width = 1600, height = 600;
    const basePixels = Uint8Array.from({ length: width * height * 4 }, (_, at) => Math.floor(at / 4) % width < width / 2 ? 255 : 0);
    const host = createStatefulRasterTestHost(width, height, basePixels);
    const captureCompositeSample = vi.fn((doc: { width: number; height: number; layers: readonly Layer[] }) => host.renderComposite(doc));
    useEditorStore.getState().setDocument(createDocument({
      id: 'half-empty', name: 'Half empty', width, height, layers: [createRasterLayer({ id: 'base', name: 'Background', width, height })], activeLayerId: 'base',
    }));
    useEditorStore.setState({ resourceBridge: host.bridge });
    const mask = Float32Array.from({ length: width * height }, (_, at) => at % width >= 40 && at % width < 100 && at >= 40 * width && at < 100 * width ? 1 : 0);
    const compositor = { ...host.compositor, ...(known ? { captureCompositeSample } : {}) };
    const port = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 1 });
    const capture = await port.capture(new AbortController().signal, {
      selection: 'editable', areaMask: ensureFeatheredAreaMask(mask, width, height, { featherRadiusPx: 4 }), providerTarget: { provider: 'openai' }, areaEdit: true,
    });
    const { cropRect } = capture!.areaEdit!;
    expect(cropRect.x + cropRect.width).toBeLessThanOrEqual(width / 2);
    expect(capturedPhotoShare(capture!.asset)).toBeCloseTo(known ? 2 * cropRect.width * cropRect.height / (width * height) : 1, 5);
  });

  it('preserves bit-identity outside the feathered mask after Keep and restores the exact original on Undo', async () => {
    const width = 320;
    const height = 240;
    const basePixels = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const idx = (y * width + x) * 4;
        basePixels[idx] = (x * 11 + y * 5 + 17) & 255;
        basePixels[idx + 1] = (x * 7 + y * 13 + 61) & 255;
        basePixels[idx + 2] = (x * 19 + y * 3 + 103) & 255;
        basePixels[idx + 3] = 255;
      }
    }

    const rawMask = new Float32Array(width * height);
    for (let y = 60; y < 100; y += 1) {
      for (let x = 70; x < 130; x += 1) {
        rawMask[y * width + x] = 1;
      }
    }
    const feathered = ensureFeatheredAreaMask(rawMask, width, height, { featherRadiusPx: 6 });

    const doc = createDocument({
      id: 'area-synthetic',
      name: 'Synthetic Photo',
      width,
      height,
      layers: [createRasterLayer({ id: 'base', name: 'Background', width, height })],
      activeLayerId: 'base',
    });
    const host = createStatefulRasterTestHost(width, height, basePixels);
    useEditorStore.getState().setDocument(doc);
    useEditorStore.setState({ resourceBridge: host.bridge });

    const port = createGeneralImageCanvasPort({
      compositor: () => host.compositor as never,
      generation: () => 1,
    });
    const signal = new AbortController().signal;
    const capture = await port.capture(signal, {
      selection: 'editable',
      areaMask: feathered,
      providerTarget: { provider: 'openai' },
      areaEdit: true,
    });

    expect(capture).not.toBeNull();
    expect(capture!.areaEdit).toBeDefined();
    expect(capture!.areaEdit!.cropRect.width).toBeLessThan(width);
    expect(capture!.selectionMask?.role).toBe('mask');
    expect(generalImageInspectionCapture(capture!.asset)).toBe(capture);
    const { cropRect } = capture!.areaEdit!;
    const local = { x: 5, y: 7, width: 9, height: 11 };
    const docRect = { ...local, x: cropRect.x + local.x, y: cropRect.y + local.y };
    expect(await port.readOperationCrop?.(capture!.binding, local, signal))
      .toEqual(sliceRgbaRect(basePixels, width, docRect));
    expect(await port.readOperationCrop?.(capture!.binding, { ...local, x: cropRect.width - 1 }, signal)).toBeNull();
    expect(await port.readOperationCrop?.(capture!.binding, local, AbortSignal.abort())).toBeNull();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

    // Simulate a provider returning a solid magenta frame across the entire request crop (even outside the mask!).
    const reqW = capture!.asset.width;
    const reqH = capture!.asset.height;
    const unmaskedProviderBytes = new Uint8Array(reqW * reqH * 4);
    for (let i = 0; i < unmaskedProviderBytes.length; i += 4) {
      unmaskedProviderBytes[i] = 230;
      unmaskedProviderBytes[i + 1] = 40;
      unmaskedProviderBytes[i + 2] = 190;
      unmaskedProviderBytes[i + 3] = 255;
    }
    const candidatePixels = encodeGeneralImagePixels(reqW, reqH, unmaskedProviderBytes)!;

    // Preview before Keep is bit-identical outside the feather and writes zero History.
    const previewPatch = renderGeneralImageAreaPreviewPatch(capture!.binding, candidatePixels, 'replacement');
    expect(previewPatch).not.toBeNull();
    const overlayPreview = renderGeneralImageAreaPreviewPatch(capture!.binding, candidatePixels, 'replacement', true)!;
    expect(overlayPreview.compositedCropRgba[3]).toBe(0);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

    const published = await port.publish({
      binding: capture!.binding,
      pixels: candidatePixels,
      name: 'Area edit step 1',
      form: 'replacement',
      signal,
    });
    expect(published).toMatchObject({ status: 'published', form: 'overlay' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);

    const afterKeep = host.renderComposite(useEditorStore.getState().document!).data;
    // Bit-identity guarantee: every single pixel where feathered[i] === 0 has 0 byte delta!
    expect(measureOutsideFeatherMaxDelta(basePixels, afterKeep, feathered)).toBe(0);
    // Inside the center of the marked area, pixels changed to the provider's magenta!
    const centerIdx = (80 * width + 100) * 4;
    expect(Array.from(afterKeep.slice(centerIdx, centerIdx + 4))).toEqual([230, 40, 190, 255]);

    // Exact Undo restores every byte of the original document!
    useEditorStore.getState().undo();
    const afterUndo = host.renderComposite(useEditorStore.getState().document!).data;
    expect(afterUndo).toEqual(basePixels);
  });

  it('captures, crops, publishes and undoes an area edit on a 48 MP (8000x6000) photo without full-frame readback', async () => {
    const docWidth = 8000;
    const docHeight = 6000;
    const mask = new Float32Array(docWidth * docHeight);
    const rowOnes = new Float32Array(600).fill(1);
    for (let y = 2600; y < 3100; y += 1) {
      mask.set(rowOnes, y * docWidth + 3600);
    }

    const doc = createDocument({
      id: 'photo-48mp',
      name: 'Studio Portrait 48MP',
      width: docWidth,
      height: docHeight,
      layers: [createRasterLayer({ id: 'base', name: 'Original 48MP', width: docWidth, height: docHeight })],
      activeLayerId: 'base',
    });

    const layerBuffers = new Map<string, { width: number; height: number; data: Uint8Array }>();
    const docWitness = Object.freeze(Object.create(null));
    const readFull = vi.fn(() => {
      throw new Error('48 MP area capture should read only the padded crop region.');
    });
    const readRegion = vi.fn((_doc: unknown, rect: { x: number; y: number; w: number; h: number }) => {
      const data = new Uint8Array(rect.w * rect.h * 4);
      for (let y = 0; y < rect.h; y += 1) {
        for (let x = 0; x < rect.w; x += 1) {
          const offset = (y * rect.w + x) * 4;
          data[offset] = (rect.x + x) & 255;
          data[offset + 1] = (rect.y + y) & 255;
          data[offset + 2] = 120;
          data[offset + 3] = 255;
        }
      }
      return { width: rect.w, height: rect.h, data };
    });

    const compositor = {
      readCompositePixelsSrgb: readFull,
      readCompositeRegionPixelsSrgb: readRegion,
      captureDocumentResourceWitness: vi.fn(() => docWitness),
      documentResourceWitnessMatches: vi.fn(() => true),
      captureLayerResourceWitness: vi.fn((layerId: string) =>
        layerBuffers.has(layerId) ? Object.freeze({ layerId }) : null,
      ),
      layerResourceWitnessMatches: vi.fn((witness: { layerId: string }) => layerBuffers.has(witness.layerId)),
    };
    const bridge = {
      installLayerPixelsChecked: vi.fn((layer: Layer, w: number, h: number, data: Uint8Array) => {
        layerBuffers.set(layer.id, { width: w, height: h, data: data.slice() });
        return true;
      }),
      disposeLayer: vi.fn((layerId: string) => {
        layerBuffers.delete(layerId);
      }),
    } as unknown as LayerResourceBridge;

    useEditorStore.getState().setDocument(doc);
    useEditorStore.setState({ resourceBridge: bridge });

    const port = createGeneralImageCanvasPort({
      compositor: () => compositor as never,
      generation: () => 7,
    });
    const signal = new AbortController().signal;
    const capture = await port.capture(signal, {
      selection: 'editable',
      areaMask: mask,
      providerTarget: { provider: 'gemini', executionRevision: 'gemini-image-jpeg-v4' },
      areaEdit: true,
    });

    expect(capture).not.toBeNull();
    expect(readFull).not.toHaveBeenCalled();
    expect(readRegion).toHaveBeenCalledOnce();
    expect(capture!.areaEdit!.documentWidth).toBe(8000);
    expect(capture!.areaEdit!.documentHeight).toBe(6000);
    expect(capture!.asset.width).toBe(900);
    expect(capture!.asset.height).toBe(800);
    // 900x800 fits inside Gemini 1K 1152x928 at 100% 1:1 native 48 MP pixel resolution!
    expect(capture!.areaEdit!.pixelRetention).toBe(1);

    const scope = await port.readAreaWriteScope?.(capture!.binding, signal);
    const { cropRect } = capture!.areaEdit!;
    expect(scope?.size).toEqual({ width: cropRect.width, height: cropRect.height });
    const index = (2600 - cropRect.y) * cropRect.width + 3600 - cropRect.x;
    expect(scope?.alpha[index - 1]).toBe(0);
    expect(scope?.alpha[index]).toBe(255);

    const reqSource = decodeGeneralImagePixels(capture!.asset)!;
    const edited = reqSource.slice();
    for (let i = 0; i < edited.length; i += 4) {
      edited[i] = 200;
      edited[i + 1] = 180;
      edited[i + 2] = 90;
    }

    const published = await port.publish({
      binding: capture!.binding,
      pixels: encodeGeneralImagePixels(capture!.asset.width, capture!.asset.height, edited)!,
      name: 'Area edit 48MP',
      form: 'replacement',
      signal,
    });
    expect(published).toMatchObject({ status: 'published', form: 'overlay' });
    const addedLayer = useEditorStore.getState().document!.layers[1]!;
    expect(addedLayer.offset).toEqual({ x: capture!.areaEdit!.cropRect.x, y: capture!.areaEdit!.cropRect.y });
    expect(addedLayer.size).toEqual({ w: capture!.areaEdit!.cropRect.width, h: capture!.areaEdit!.cropRect.height });

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document!.layers).toHaveLength(1);
    expect(layerBuffers.size).toBe(0);
  });

  it('fails closed without publishing or writing history if outside-feather pixels ever drift', async () => {
    const width = 64;
    const height = 64;
    const basePixels = new Uint8Array(width * height * 4).fill(180);
    for (let i = 3; i < basePixels.length; i += 4) basePixels[i] = 255;
    const mask = new Float32Array(width * height);
    for (let y = 20; y < 36; y += 1) {
      for (let x = 20; x < 36; x += 1) {
        mask[y * width + x] = 1;
      }
    }

    const doc = createDocument({
      id: 'area-guard',
      name: 'Guard Photo',
      width,
      height,
      layers: [createRasterLayer({ id: 'base', name: 'Base', width, height })],
      activeLayerId: 'base',
    });
    const host = createStatefulRasterTestHost(width, height, basePixels);
    useEditorStore.getState().setDocument(doc);
    useEditorStore.setState({ resourceBridge: host.bridge });

    const port = createGeneralImageCanvasPort({
      compositor: () => host.compositor as never,
      generation: () => 3,
    });
    const signal = new AbortController().signal;
    const capture = await port.capture(signal, {
      selection: 'editable',
      areaMask: ensureFeatheredAreaMask(mask, width, height, { featherRadiusPx: 4 }),
      providerTarget: { provider: 'openai' },
      areaEdit: true,
    });
    expect(capture).not.toBeNull();

    // Corrupt one outside-feather pixel in the composite output to verify the publication guard fails closed.
    const realComposite = areaEditModule.compositeAreaEditPatch;
    const spy = vi.spyOn(areaEditModule, 'compositeAreaEditPatch').mockImplementationOnce((...args) => {
      const result = realComposite(...args);
      const corrupted = result.compositedCropRgba.slice();
      corrupted[0] = (corrupted[0]! + 5) & 255;
      return {
        ...result,
        compositedCropRgba: corrupted,
        outsideFeatherMaxDelta: 5,
      };
    });

    try {
      const edited = new Uint8Array(capture!.asset.width * capture!.asset.height * 4).fill(220);
      for (let i = 3; i < edited.length; i += 4) edited[i] = 255;
      const result = await port.publish({
        binding: capture!.binding,
        pixels: encodeGeneralImagePixels(capture!.asset.width, capture!.asset.height, edited)!,
        name: 'Corrupted area edit',
        form: 'replacement',
        signal,
      });
      expect(result).toEqual({ status: 'invalid' });
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
      expect(useEditorStore.getState().document!.layers).toHaveLength(1);
    } finally {
      spy.mockRestore();
    }
  });

  it('inherits area continuity on post-Keep follow-up captures while honouring explicit whole-photo captures', async () => {
    const width = 320;
    const height = 240;
    const basePixels = new Uint8Array(width * height * 4).fill(180);
    for (let i = 3; i < basePixels.length; i += 4) basePixels[i] = 255;
    const mask = new Float32Array(width * height);
    for (let y = 60; y < 110; y += 1) {
      for (let x = 80; x < 150; x += 1) mask[y * width + x] = 1;
    }

    const doc = createDocument({
      id: 'area-followup',
      name: 'Followup Area',
      width,
      height,
      layers: [createRasterLayer({ id: 'base', name: 'Base', width, height })],
      activeLayerId: 'base',
    });
    const host = createStatefulRasterTestHost(width, height, basePixels);
    useEditorStore.getState().setDocument(doc);
    useEditorStore.setState({ resourceBridge: host.bridge });

    const port = createGeneralImageCanvasPort({
      compositor: () => host.compositor as never,
      generation: () => 1,
    });
    const signal = new AbortController().signal;
    const initial = await port.capture(signal, {
      selection: 'editable',
      areaMask: ensureFeatheredAreaMask(mask, width, height, { featherRadiusPx: 4 }),
      providerTarget: { provider: 'openai', candidateCount: 3 },
      areaEdit: true,
    });
    expect(initial?.areaEdit).toBeDefined();

    const edited = new Uint8Array(initial!.asset.width * initial!.asset.height * 4).fill(90);
    for (let i = 3; i < edited.length; i += 4) edited[i] = 255;
    const published = await port.publish({
      binding: initial!.binding,
      pixels: encodeGeneralImagePixels(initial!.asset.width, initial!.asset.height, edited)!,
      name: 'Area edit 1',
      form: 'replacement',
      signal,
    });
    expect(published.status).toBe('published');

    const followupCapture = await port.capture(signal, { selection: 'ignore' });
    expect(followupCapture?.areaEdit).toBeDefined();
    expect(followupCapture?.areaEdit?.cropRect).toEqual(initial!.areaEdit!.cropRect);

    const wholePhotoCapture = await port.capture(signal, { selection: 'ignore', areaEdit: false });
    expect(wholePhotoCapture?.areaEdit).toBeUndefined();
    expect(wholePhotoCapture?.asset.width).toBe(width);
    expect(wholePhotoCapture?.asset.height).toBe(height);
  });
});
