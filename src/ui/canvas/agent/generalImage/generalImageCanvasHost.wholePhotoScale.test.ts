import { Buffer } from 'node:buffer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  decodeGeneralImagePixels,
  deriveGeneralImageOverlay,
  encodeGeneralImagePixels,
} from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_LIMITS } from '@/lib/automation/generalImage/types';
import { compositeWholePhotoFullBuffer } from '@/lib/automation/generalImage/wholePhotoScale';
import { createDocument } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import {
  createGeneralImageCanvasPort,
  renderGeneralImageScaledPreview,
  subscribeGeneralImageKeepProgress,
} from './generalImageCanvasHost';
import { generalImagePixelsAreAdmissible } from './generalImageCanvasSafety';

function proceduralBasePixel(x: number, y: number): readonly [number, number, number, number] {
  const fine = ((x + y) & 1) === 0 ? 20 : -20;
  const r = Math.min(255, Math.max(0, ((x * 5 + y * 3) & 191) + 32 + fine));
  const g = Math.min(255, Math.max(0, ((x * 7 + y * 11) & 191) + 32 - fine));
  const b = Math.min(255, Math.max(0, ((x * 13 + y * 2) & 191) + 32 + fine));
  return [r, g, b, 255];
}

function createProceduralLargePhotoHost(docWidth: number, docHeight: number) {
  const layerBuffers = new Map<string, { width: number; height: number; offset: { x: number; y: number }; data: Uint8Array }>();
  const docWitness = Object.freeze(Object.create(null));

  const renderRect = (
    doc: { width: number; height: number; layers: readonly Layer[] },
    rect: { x: number; y: number; w: number; h: number },
  ): Uint8Array => {
    const out = new Uint8Array(rect.w * rect.h * 4);
    const baseVisible = doc.layers.some(layer => layer.id === 'base' && layer.visible);
    if (baseVisible) {
      for (let ry = 0; ry < rect.h; ry += 1) {
        const y = rect.y + ry;
        for (let rx = 0; rx < rect.w; rx += 1) {
          const x = rect.x + rx;
          const [r, g, b, a] = proceduralBasePixel(x, y);
          const idx = (ry * rect.w + rx) * 4;
          out[idx] = r;
          out[idx + 1] = g;
          out[idx + 2] = b;
          out[idx + 3] = a;
        }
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

  const readFull = vi.fn(() => {
    throw new Error('Large whole-photo capture and publish must stream strips rather than allocating a monolithic full-frame readback.');
  });

  const readRegion = vi.fn((doc: { width: number; height: number; layers: readonly Layer[] }, rect: { x: number; y: number; w: number; h: number }) => {
    expect(rect.x).toBeGreaterThanOrEqual(0);
    expect(rect.y).toBeGreaterThanOrEqual(0);
    expect(rect.w).toBeGreaterThan(0);
    expect(rect.h).toBeGreaterThan(0);
    expect(rect.x + rect.w).toBeLessThanOrEqual(docWidth);
    expect(rect.y + rect.h).toBeLessThanOrEqual(docHeight);
    return {
      width: rect.w,
      height: rect.h,
      data: renderRect(doc, rect),
    };
  });

  const compositor = {
    readCompositePixelsSrgb: readFull,
    readCompositeRegionPixelsSrgb: readRegion,
    captureDocumentResourceWitness: vi.fn(() => docWitness),
    documentResourceWitnessMatches: vi.fn(() => true),
    captureLayerResourceWitness: vi.fn((layerId: string) =>
      layerId === 'base' || layerBuffers.has(layerId) ? Object.freeze({ layerId }) : null,
    ),
    layerResourceWitnessMatches: vi.fn((witness: { layerId: string }) =>
      witness.layerId === 'base' || layerBuffers.has(witness.layerId),
    ),
  };

  const bridge = {
    installLayerPixelsChecked: vi.fn((layer: Layer, w: number, h: number, data: Uint8Array) => {
      layerBuffers.set(layer.id, { width: w, height: h, offset: { ...layer.offset }, data: data.slice() });
      return true;
    }),
    disposeLayer: vi.fn((layerId: string) => {
      layerBuffers.delete(layerId);
    }),
  } as unknown as LayerResourceBridge;

  return { compositor, bridge, layerBuffers, renderRect, readFull, readRegion };
}

beforeEach(() => {
  useEditorStore.getState().setDocument(null);
  useEditorStore.setState({ resourceBridge: null });
});

describe('generalImageCanvasHost whole-photo scaling on 24 MP and 48 MP photos', () => {
  it('captures a 24 MP photo within outbound limits, previews without History, Keeps at full size with exact untouched detail, and Undoes', async () => {
    const docWidth = 6000;
    const docHeight = 4000; // 24 MP
    const doc = createDocument({
      id: 'photo-24mp',
      name: 'Mountain Lake 24MP',
      width: docWidth,
      height: docHeight,
      layers: [createRasterLayer({ id: 'base', name: 'Background', width: docWidth, height: docHeight })],
      activeLayerId: 'base',
    });
    const host = createProceduralLargePhotoHost(docWidth, docHeight);
    useEditorStore.getState().setDocument(doc);
    useEditorStore.setState({ resourceBridge: host.bridge });

    const port = createGeneralImageCanvasPort({
      compositor: () => host.compositor as never,
      generation: () => 1,
    });
    const signal = new AbortController().signal;
    const capture = await port.capture(signal, {
      selection: 'ignore',
      providerTarget: { provider: 'openai', candidateCount: 1 },
      areaEdit: false,
    });

    expect(capture).not.toBeNull();
    expect(capture!.scaledPhoto?.downscaled).toBe(true);
    expect(capture!.asset.width * capture!.asset.height).toBeLessThanOrEqual(GENERAL_IMAGE_LIMITS.maxPixels);
    expect(capture!.asset.width * capture!.asset.height * 3).toBeLessThanOrEqual(GENERAL_IMAGE_LIMITS.maxTotalPixels);
    expect(host.readFull).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

    // Edit a localized [300..520, 200..380] region on the working copy, then pass sparse overlay bytes as taskController does.
    const reqW = capture!.asset.width;
    const reqH = capture!.asset.height;
    const workingSourceBytes = decodeGeneralImagePixels(capture!.asset)!;
    const workingEditedBytes = workingSourceBytes.slice();
    for (let wy = 200; wy < 380; wy += 1) {
      for (let wx = 300; wx < 520; wx += 1) {
        const idx = (wy * reqW + wx) * 4;
        workingEditedBytes[idx] = 240;
        workingEditedBytes[idx + 1] = 95;
        workingEditedBytes[idx + 2] = 55;
        workingEditedBytes[idx + 3] = 255;
      }
    }
    const candidateFull = encodeGeneralImagePixels(reqW, reqH, workingEditedBytes)!;
    const sparseOverlay = deriveGeneralImageOverlay(capture!.asset, candidateFull)!;
    expect(sparseOverlay).not.toBeNull();

    // Live screen-stage preview renders before Keep without writing History.
    const preview = renderGeneralImageScaledPreview(capture!.binding, candidateFull, 'replacement');
    expect(preview).not.toBeNull();
    expect(Math.max(preview!.width, preview!.height)).toBeLessThanOrEqual(1600);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

    const published = await port.publish({
      binding: capture!.binding,
      pixels: sparseOverlay,
      name: 'General image step 1',
      form: 'overlay',
      signal,
    });
    expect(published).toMatchObject({ status: 'published', form: 'overlay' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    expect(host.readFull).not.toHaveBeenCalled();

    const afterDoc = useEditorStore.getState().document!;
    // Check an untouched 200x200 tile far from the edit: exact 0 byte delta!
    const untouchedBefore = host.renderRect(doc, { x: 4800, y: 3200, w: 200, h: 200 });
    const untouchedAfter = host.renderRect(afterDoc, { x: 4800, y: 3200, w: 200, h: 200 });
    expect(untouchedAfter).toEqual(untouchedBefore);

    // Check inside the edited region in full-document coordinates: warm coral colour applied!
    const editCenterX = Math.round((410 / reqW) * docWidth);
    const editCenterY = Math.round((290 / reqH) * docHeight);
    const editedSample = host.renderRect(afterDoc, { x: editCenterX, y: editCenterY, w: 2, h: 2 });
    expect(editedSample[0]).toBeGreaterThan(225);
    expect(editedSample[1]).toBeGreaterThan(80);
    expect(editedSample[2]).toBeLessThan(70);

    // Post-Keep follow-up capture without explicit providerTarget inherits the exact working dimensions and sourceKey.
    const followupCapture = await port.capture(signal, { selection: 'ignore' });
    expect(followupCapture).not.toBeNull();
    expect(followupCapture!.sourceKey).toBe(published.status === 'published' ? published.sourceKey : null);
    expect(followupCapture!.asset.width).toBe(reqW);
    expect(followupCapture!.asset.height).toBe(reqH);

    // One Undo removes the Keep and restores the exact original pixels everywhere, including the edited center!
    useEditorStore.getState().undo();
    const restoredSample = host.renderRect(useEditorStore.getState().document!, { x: editCenterX, y: editCenterY, w: 8, h: 8 });
    const originalSample = host.renderRect(doc, { x: editCenterX, y: editCenterY, w: 8, h: 8 });
    expect(restoredSample).toEqual(originalSample);
  });

  it('scales 48 MP 3-candidate captures within maxTotalPixels and keeps outbound protocol pixel guards fail-closed', async () => {
    const docWidth = 8000;
    const docHeight = 6000; // 48 MP
    const doc = createDocument({
      id: 'photo-48mp',
      name: 'Landscape 48MP',
      width: docWidth,
      height: docHeight,
      layers: [createRasterLayer({ id: 'base', name: 'Background', width: docWidth, height: docHeight })],
      activeLayerId: 'base',
    });
    const host = createProceduralLargePhotoHost(docWidth, docHeight);
    useEditorStore.getState().setDocument(doc);
    useEditorStore.setState({ resourceBridge: host.bridge });

    const port = createGeneralImageCanvasPort({
      compositor: () => host.compositor as never,
      generation: () => 2,
    });
    const signal = new AbortController().signal;
    const capture = await port.capture(signal, {
      selection: 'ignore',
      providerTarget: { provider: 'openai', candidateCount: 3 },
      areaEdit: false,
    });

    expect(capture).not.toBeNull();
    const sentPixels = capture!.asset.width * capture!.asset.height;
    expect(sentPixels).toBeLessThanOrEqual(GENERAL_IMAGE_LIMITS.maxPixels);
    expect(sentPixels * 4).toBeLessThanOrEqual(GENERAL_IMAGE_LIMITS.maxTotalPixels);

    // Protocol & canvas safety guard on oversized frames remains fail-closed even when base64 length matches width*height*4.
    const overW = 2049;
    const overH = 2048; // 4,196,352 > 4,194,304, and 2049*2048*4 = 16,785,408 is divisible by 3.
    const oversizedFrame = {
      width: overW,
      height: overH,
      rgbaBase64: 'A'.repeat(((overW * overH * 4) / 3) * 4),
    };
    expect(generalImagePixelsAreAdmissible(oversizedFrame)).toBe(false);
    const rejected = await port.publish({
      binding: capture!.binding,
      pixels: oversizedFrame,
      name: 'Oversized frame',
      form: 'replacement',
      signal,
    });
    expect(rejected).toEqual({ status: 'invalid' });
  });

  it('keeps non-blockingly via async strip readbacks and async checked layer install, emits progress, and matches synchronous reference pixels byte-for-byte', async () => {
    const docWidth = 1800;
    const docHeight = 1200; // 2.16 MP (> 1.57 MP single-candidate working budget -> downscaled whole-photo path)
    const doc = createDocument({
      id: 'photo-async-guard',
      name: 'Async Guard Photo',
      width: docWidth,
      height: docHeight,
      layers: [createRasterLayer({ id: 'base', name: 'Background', width: docWidth, height: docHeight })],
      activeLayerId: 'base',
    });
    const host = createProceduralLargePhotoHost(docWidth, docHeight);
    let forbidSyncCalls = false;
    const asyncReadRegion = vi.fn(async (
      targetDoc: { width: number; height: number; layers: readonly Layer[] },
      rect: { x: number; y: number; w: number; h: number },
    ) => {
      expect(rect.h).toBeLessThanOrEqual(256);
      await new Promise<void>(resolve => setTimeout(resolve, 0));
      return {
        width: rect.w,
        height: rect.h,
        data: host.renderRect(targetDoc, rect),
      };
    });
    const syncReadRegion = vi.fn((
      targetDoc: { width: number; height: number; layers: readonly Layer[] },
      rect: { x: number; y: number; w: number; h: number },
    ) => {
      if (forbidSyncCalls) {
        throw new Error('Keep regressed to blocking synchronous readCompositeRegionPixelsSrgb.');
      }
      return host.readRegion(targetDoc, rect);
    });
    const syncInstall = vi.fn((layer: Layer, w: number, h: number, data: Uint8Array) => {
      if (forbidSyncCalls) {
        throw new Error('Keep regressed to blocking synchronous installLayerPixelsChecked.');
      }
      host.layerBuffers.set(layer.id, { width: w, height: h, offset: { ...layer.offset }, data: data.slice() });
      return true;
    });
    const asyncInstall = vi.fn(async (
      layer: Layer,
      w: number,
      h: number,
      data: Uint8Array,
      options?: Readonly<{ signal?: AbortSignal; onProgress?: (fraction: number) => void }>,
    ) => {
      options?.onProgress?.(0.5);
      await new Promise<void>(resolve => setTimeout(resolve, 0));
      host.layerBuffers.set(layer.id, { width: w, height: h, offset: { ...layer.offset }, data: data.slice() });
      options?.onProgress?.(1);
      return true;
    });

    const asyncCompositor = {
      ...host.compositor,
      readCompositeRegionPixelsSrgb: syncReadRegion,
      readCompositeRegionPixelsSrgbAsync: asyncReadRegion,
    };
    const asyncBridge = {
      ...host.bridge,
      installLayerPixelsChecked: syncInstall,
      installLayerPixelsCheckedAsync: asyncInstall,
    } as unknown as LayerResourceBridge;

    useEditorStore.getState().setDocument(doc);
    useEditorStore.setState({ resourceBridge: asyncBridge });

    const port = createGeneralImageCanvasPort({
      compositor: () => asyncCompositor as never,
      generation: () => 3,
    });
    const signal = new AbortController().signal;
    const capture = await port.capture(signal, {
      selection: 'ignore',
      providerTarget: { provider: 'openai', candidateCount: 3 },
      areaEdit: false,
    });
    expect(capture).not.toBeNull();
    expect(capture!.scaledPhoto?.downscaled).toBe(true);

    const reqW = capture!.asset.width;
    const reqH = capture!.asset.height;
    const workingSourceBytes = decodeGeneralImagePixels(capture!.asset)!;
    const workingEditedBytes = workingSourceBytes.slice();
    for (let wy = Math.floor(reqH * 0.2); wy < Math.floor(reqH * 0.78); wy += 1) {
      for (let wx = Math.floor(reqW * 0.18); wx < Math.floor(reqW * 0.82); wx += 1) {
        const idx = (wy * reqW + wx) * 4;
        workingEditedBytes[idx] = Math.min(255, workingSourceBytes[idx]! + 42);
        workingEditedBytes[idx + 1] = Math.max(0, workingSourceBytes[idx + 1]! - 18);
        workingEditedBytes[idx + 2] = Math.min(255, workingSourceBytes[idx + 2]! + 27);
        workingEditedBytes[idx + 3] = 255;
      }
    }
    const candidateFull = encodeGeneralImagePixels(reqW, reqH, workingEditedBytes)!;
    const sparseOverlay = deriveGeneralImageOverlay(capture!.asset, candidateFull)!;
    // Populate the live screen-stage preview plan cache just as viewing the draft on canvas does.
    expect(renderGeneralImageScaledPreview(capture!.binding, candidateFull, 'replacement')).not.toBeNull();

    forbidSyncCalls = true;
    const progressEvents: Array<number | null> = [];
    const unsubscribe = subscribeGeneralImageKeepProgress(value => {
      progressEvents.push(value);
    });
    let interleavedTicks = 0;
    let publishing = true;
    const tick = () => {
      if (!publishing) return;
      interleavedTicks += 1;
      setTimeout(tick, 0);
    };
    setTimeout(tick, 0);

    const published = await port.publish({
      binding: capture!.binding,
      pixels: sparseOverlay,
      name: 'General image async step',
      form: 'overlay',
      signal,
    });
    publishing = false;
    unsubscribe();

    expect(published).toMatchObject({ status: 'published', form: 'overlay' });
    expect(asyncReadRegion).toHaveBeenCalled();
    expect(asyncInstall).toHaveBeenCalledTimes(1);
    expect(interleavedTicks).toBeGreaterThanOrEqual(2);
    const numericProgress = progressEvents.filter((value): value is number => value !== null);
    expect(numericProgress.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < numericProgress.length; i += 1) {
      expect(numericProgress[i]!).toBeGreaterThanOrEqual(numericProgress[i - 1]!);
    }
    expect(progressEvents[progressEvents.length - 1]).toBeNull();

    // Compare the full-resolution kept layer and document byte-for-byte against the synchronous reference compositor.
    const fullOriginal = host.renderRect(doc, { x: 0, y: 0, w: docWidth, h: docHeight });
    const expectedComposite = compositeWholePhotoFullBuffer(
      fullOriginal,
      workingSourceBytes,
      workingEditedBytes,
      docWidth,
      docHeight,
      reqW,
      reqH,
    );
    expect(expectedComposite).not.toBeNull();
    if (published.status !== 'published') throw new Error('Expected published status');
    const installedLayer = host.layerBuffers.get(published.layerId);
    expect(installedLayer).toBeDefined();
    expect(installedLayer!.width).toBe(expectedComposite!.bounds.width);
    expect(installedLayer!.height).toBe(expectedComposite!.bounds.height);
    expect(installedLayer!.offset).toEqual({ x: expectedComposite!.bounds.x, y: expectedComposite!.bounds.y });
    // Native byte comparison covers the entire full-size oracle without walking millions of values in the matcher.
    expect(Buffer.compare(installedLayer!.data, expectedComposite!.rgba)).toBe(0);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);

    // Undo restores every pixel of the original document with zero byte delta.
    forbidSyncCalls = false;
    useEditorStore.getState().undo();
    const afterUndo = host.renderRect(useEditorStore.getState().document!, { x: 0, y: 0, w: docWidth, h: docHeight });
    expect(Buffer.compare(afterUndo, fullOriginal)).toBe(0);
  });
});
