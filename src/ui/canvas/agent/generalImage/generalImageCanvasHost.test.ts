import { issueGeneralImageFrameKeep } from '@/lib/automation/generalImage/framing';
import { planGeneralImageFrame, renderGeneralImageFrame } from '@/lib/automation/generalImage/framingRaster';
import { prepareLocalPhotoFrame, renderRetainedLocalPhotoFrame } from '@/lib/automation/generalImage/localFrameRunner';
import { issueGeneralImageUpscaleKeep } from '@/lib/automation/generalImage/upscale';
import { downsampleWholePhotoRgba } from '@/lib/automation/generalImage/wholePhotoScale';
import { planLocalGeometry } from '@/automationRuntime/generalImage/generalImageLocalGeometry';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { automationExecutionGate } from '@/lib/automation/recipe/executionGate';
import type { GeneralImageCompositionPlan } from '@/lib/automation/generalImage/compositionTypes';
import { createDocument, setDocumentSelection } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { historyCommandTitle, historyIconForCommand } from '@/state/history';
import { perspectiveRoomFixture } from '@/test/perspectiveRoomFixture';
import * as textRenderer from '@/lib/text/text';

import {
  GENERAL_IMAGE_COMPOSITION_KEEP_HISTORY_LABEL,
  GENERAL_IMAGE_KEEP_HISTORY_LABEL,
  createGeneralImageCanvasPort,
} from './generalImageCanvasHost';

function encodeAlpha8(values: readonly number[]): string {
  return btoa(String.fromCharCode(...values));
}

function regionResource(width: number, height: number, alpha: readonly number[], overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: 'subject', taskId: 'task-1', intentEpoch: 4, sourceAssetId: 'source', sourceSha256: 'a'.repeat(64), maskSha256: 'b'.repeat(64),
    width, height, provenance: 'model' as const, modelId: 'sam2.1', checkpointSha256: 'c'.repeat(64), version: 1,
    bounds: { x: 0, y: 0, width, height }, coverage: 1, score: 0.9, scoreKind: 'predicted-iou' as const, parentIds: [], overlayPreviewId: null,
    alpha8Base64: encodeAlpha8(alpha), ...overrides,
  };
}

async function sourceBoundRegion(asset: { readonly width: number; readonly height: number; readonly rgbaBase64: string }, alpha: readonly number[], overrides: Partial<Record<string, unknown>> = {}) {
  const pixels = decodeGeneralImagePixels(asset);
  if (!pixels) throw new Error('Expected source pixels.');
  return regionResource(asset.width, asset.height, alpha, { sourceSha256: await sha256Bytes(pixels), ...overrides });
}

function compositorWithPixels(width: number, height: number, data = new Uint8Array(width * height * 4)): {
  readCompositePixelsSrgb: () => { width: number; height: number; data: Uint8Array };
  captureDocumentResourceWitness: ReturnType<typeof vi.fn>;
  documentResourceWitnessMatches: ReturnType<typeof vi.fn>;
  captureLayerResourceWitness: ReturnType<typeof vi.fn>;
  layerResourceWitnessMatches: ReturnType<typeof vi.fn>;
} {
  const witness = Object.freeze(Object.create(null));
  return {
    readCompositePixelsSrgb: () => ({ width, height, data }),
    captureDocumentResourceWitness: vi.fn(() => witness),
    documentResourceWitnessMatches: vi.fn(() => true),
    captureLayerResourceWitness: vi.fn(() => Object.freeze(Object.create(null))),
    layerResourceWitnessMatches: vi.fn(() => true),
  };
}

beforeEach(() => {
  useEditorStore.getState().setDocument(null);
  useEditorStore.setState({ resourceBridge: null });
});

describe('general image canvas host', () => {
  it('keeps masked exposure as an editable adjustment with a native mask and one undo', async () => {
    const nativeSize = { width: 6, height: 4 };
    const base = createRasterLayer({ id: 'base', name: 'Source', ...nativeSize });
    const original = createDocument({ id: 'masked-exposure', name: 'Source', ...nativeSize, layers: [base], activeLayerId: base.id });
    useEditorStore.getState().setDocument(original);
    const createMask = vi.fn();
    const masks: number[][] = [];
    const uploadMask = vi.fn((_id: string, _width: number, _height: number, mask: Float32Array) => masks.push(Array.from(mask)));
    const captureDrawableTiles = vi.fn((_id: string, _kind: string, _owner: string,
      rects: readonly { x: number; y: number; width: number; height: number }[]) => rects.map(rect => {
      const glY = nativeSize.height - rect.y - rect.height;
      const data = new Uint8Array(rect.width * rect.height * 4);
      for (let y = 0; y < rect.height; y++) for (let x = 0; x < rect.width; x++) {
        const value = Math.round(masks.at(-1)![(glY + y) * nativeSize.width + rect.x + x]! * 255);
        data.set([value, value, value, 255], (y * rect.width + x) * 4);
      }
      return { ...rect, glY, storage: 'rgba8', role: 'resource-mask', data };
    }));
    const dispose = vi.fn();
    useEditorStore.setState({ resourceBridge: { createMask, uploadMask, captureDrawableTiles, disposeLayer: dispose } as unknown as LayerResourceBridge });
    const native = new Uint8Array(nativeSize.width * nativeSize.height * 4).fill(128);
    const compositor = { ...compositorWithPixels(nativeSize.width, nativeSize.height, native), caps: { maxTextureSize: 4096 } };
    const port = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 1 });
    const signal = new AbortController().signal;
    const { asset, binding } = (await port.capture(signal))!;
    const transform = planGeneralImageFrame(nativeSize, nativeSize, { kind: 'crop', centerX: 0.5, centerY: 0.5, zoom: 1, rotation: 0 }, null)!;
    const pixels = Object.freeze(encodeGeneralImagePixels(nativeSize.width, nativeSize.height, new Uint8Array(native.length).fill(150))!);
    const alpha = new Uint8Array(nativeSize.width * nativeSize.height);
    alpha[1 * nativeSize.width + 2] = 255;
    alpha[1 * nativeSize.width + 3] = 128;
    const frameKeep = issueGeneralImageFrameKeep({ binding, source: asset, pixels, transform, requestedSize: nativeSize, subjectMask: null,
      operationRaster: { steps: [], tone: [], maskedTone: { mask: alpha, size: nativeSize, exposureMilliEv: 500 } } });
    const request = { binding, pixels, name: 'Brighten subject', form: 'replacement' as const, signal, frameKeep };
    await expect(port.publish({ ...request, frameKeep: { ...frameKeep } })).resolves.toMatchObject({ status: 'invalid' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    captureDrawableTiles.mockImplementationOnce(() => []);
    await expect(port.publish(request)).resolves.toMatchObject({ status: 'failed' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    await expect(port.publish(request)).resolves.toMatchObject({ status: 'published' });
    const document = useEditorStore.getState().document!;
    expect(document.layers[0]).toMatchObject({ id: 'base', visible: true });
    expect(document.layers[1]).toMatchObject({ type: 'adjustment', hasMask: true, effects: [{ type: 'exposure', params: { exposure: 0.5 } }] });
    expect(masks[0]![2 * nativeSize.width + 2]).toBe(1);
    expect(masks[0]![2 * nativeSize.width + 3]).toBeCloseTo(128 / 255);
    expect(masks[0]!.filter(value => value !== 0)).toHaveLength(2);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toEqual(original);
    expect(dispose).toHaveBeenCalledTimes(2);
    useEditorStore.getState().redo();
    expect(masks).toHaveLength(3);
    expect(masks[2]).toEqual(masks[1]);
  });

  it('enlarges only the captured full photo with an issued receipt and undoes the canvas and original layers together', async () => {
    const base = createRasterLayer({ id: 'base', name: 'Source', width: 5, height: 4 });
    useEditorStore.getState().setDocument(createDocument({
      id: 'upscale', name: 'Source', width: 5, height: 4, layers: [base], activeLayerId: base.id,
    }));
    const install = vi.fn(() => true);
    const dispose = vi.fn();
    useEditorStore.setState({ resourceBridge: { installLayerPixelsChecked: install, disposeLayer: dispose } as unknown as LayerResourceBridge });
    const compositor = { ...compositorWithPixels(5, 4, new Uint8Array(80).fill(255)), caps: { maxTextureSize: 4096 } };
    const port = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 1 });
    const signal = new AbortController().signal;
    const capture = (await port.capture(signal))!;
    const pixels = Object.freeze(encodeGeneralImagePixels(10, 8, new Uint8Array(320).fill(255))!);
    const upscaleKeep = issueGeneralImageUpscaleKeep(capture.binding, capture.asset, pixels);
    const request = { binding: capture.binding, pixels, name: 'Upscaled Photo', form: 'replacement' as const, signal };
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    await expect(port.publish({ ...request, upscaleKeep: { ...upscaleKeep } })).resolves.toMatchObject({ status: 'invalid' });
    const otherSource = encodeGeneralImagePixels(5, 4, new Uint8Array(80))!;
    await expect(port.publish({ ...request, upscaleKeep: issueGeneralImageUpscaleKeep(capture.binding, otherSource, pixels) })).resolves.toMatchObject({ status: 'invalid' });
    await expect(port.publish({ ...request, upscaleKeep, pixels: { ...pixels } })).resolves.toMatchObject({ status: 'invalid' });
    await expect(port.publish({ ...request, upscaleKeep, areaEdit: true })).resolves.toMatchObject({ status: 'invalid' });
    expect(install).not.toHaveBeenCalled();

    const published = await port.publish({ ...request, upscaleKeep });
    expect(published.status).toBe('published');
    expect(useEditorStore.getState().document).toMatchObject({
      width: 10, height: 8, layers: [{ id: 'base', visible: false }, { visible: true, sourceSize: { w: 10, h: 8 } }],
    });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    await expect(port.publish({ ...request, upscaleKeep })).resolves.toMatchObject({ status: 'stale' });

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toMatchObject({ width: 5, height: 4, layers: [base] });
    expect(dispose).toHaveBeenCalledOnce();
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document).toMatchObject({ width: 10, height: 8 });
    expect(install).toHaveBeenCalledTimes(2);
  });

  it('replays a captured frame, refuses forged publication receipts and undoes in one command', async () => {
    const nativeSize = { width: 6, height: 4 };
    const output = { width: 4, height: 3 };
    const layer = createRasterLayer({ id: 'base', name: 'Source', ...nativeSize });
    const document = createDocument({ id: 'frame', name: 'Source', ...nativeSize, layers: [layer], activeLayerId: layer.id });
    useEditorStore.getState().setDocument(document);
    const install = vi.fn(() => true);
    useEditorStore.setState({ resourceBridge: { installLayerPixelsChecked: install, disposeLayer: vi.fn() } as unknown as LayerResourceBridge });
    const native = new Uint8Array(6 * 4 * 4);
    for (let i = 0; i < 24; i++) native.set([i * 10, 30, 100, 255], i * 4);
    const compositor = { ...compositorWithPixels(6, 4, native), caps: { maxTextureSize: 4096 } };
    const port = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 1 });
    const signal = new AbortController().signal;
    const { asset, binding } = (await port.capture(signal))!;
    const transform = planGeneralImageFrame(nativeSize, output, { kind: 'crop', centerX: 0.5, centerY: 0.5, zoom: 1, rotation: 0 }, null)!;
    const previewBytes = new Uint8Array(4 * 3 * 4).fill(120);
    const pixels = Object.freeze(encodeGeneralImagePixels(4, 3, previewBytes)!);
    const frameKeep = issueGeneralImageFrameKeep({ binding, source: asset, pixels, transform, requestedSize: output, subjectMask: null });
    const request = { binding, pixels, name: 'Frame', form: 'replacement' as const, signal };
    await expect(port.publish({ ...request, frameKeep: { ...frameKeep } })).resolves.toMatchObject({ status: 'invalid' });
    await expect(port.publish({ ...request, frameKeep, areaEdit: true })).resolves.toMatchObject({ status: 'invalid' });
    expect(install).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(await port.publish({ ...request, frameKeep })).toMatchObject({ status: 'published' });
    const expected = renderGeneralImageFrame({ ...nativeSize, data: native }, output, transform, null);
    expect(install.mock.calls[0]).toContainEqual(expected);
    expect(expected).not.toEqual(previewBytes);
    expect(useEditorStore.getState().document).toMatchObject(output);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toMatchObject({ ...nativeSize, layers: [layer] });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('keeps a local shop frame on the native source and restores the exact original resources on Undo', async () => {
    const nativeSize = { width: 200, height: 160 };
    const output = { width: 120, height: 120 };
    const base = createRasterLayer({ id: 'base', name: 'Source', ...nativeSize });
    const document = createDocument({ id: 'local-frame', name: 'Source', ...nativeSize, layers: [base], activeLayerId: base.id });
    useEditorStore.getState().setDocument(document);
    const install = vi.fn(() => true);
    const dispose = vi.fn();
    useEditorStore.setState({ resourceBridge: { installLayerPixelsChecked: install, disposeLayer: dispose } as unknown as LayerResourceBridge });
    const native = new Uint8Array(nativeSize.width * nativeSize.height * 4);
    for (let y = 0; y < nativeSize.height; y++) {
      for (let x = 0; x < nativeSize.width; x++) {
        const subject = x >= 60 && x < 120 && y >= 25 && y < 115;
        native.set(subject ? [x, 45, 65, 255] : [210, 220, 228, 255], (y * nativeSize.width + x) * 4);
      }
    }
    const compositor = { ...compositorWithPixels(nativeSize.width, nativeSize.height, native), caps: { maxTextureSize: 4096 } };
    const port = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 1 });
    const signal = new AbortController().signal;
    const { asset, binding } = (await port.capture(signal))!;
    const draft = prepareLocalPhotoFrame('Resize to 120 × 120 px with 10% margins. Replace the background with white.', asset)!;
    const request = { binding, pixels: draft.pixels, name: 'Frame', form: 'replacement' as const, signal };
    const frameKeep = issueGeneralImageFrameKeep({ ...draft.frame, binding, source: asset, pixels: draft.pixels });
    await expect(port.publish({ ...request, frameKeep: { ...frameKeep } })).resolves.toMatchObject({ status: 'invalid' });
    await expect(port.publish({ ...request, frameKeep, canonicalRegionKey: 'marked-area' })).resolves.toMatchObject({ status: 'invalid' });
    expect(install).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    const before = useEditorStore.getState().document;
    await expect(port.publish({ ...request, frameKeep })).resolves.toMatchObject({ status: 'published' });
    expect(useEditorStore.getState().document).toMatchObject(output);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    const expected = renderRetainedLocalPhotoFrame({ ...nativeSize, data: native }, output, draft.frame);
    expect(install.mock.calls[0]).toContainEqual(expected);
    expect(Array.from(expected.slice(0, 4))).toEqual([255, 255, 255, 255]);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toMatchObject({ ...nativeSize, layers: before?.layers, activeLayerId: base.id });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(dispose).toHaveBeenCalledOnce();
    expect(decodeGeneralImagePixels(asset)).toEqual(native);
  });

  it.each([false, true])('publishes the native Ask resize only without a selection (selected=%s)', async selected => {
    const native = { width: 401, height: 399 };
    const output = { width: 200, height: 199 };
    const base = createRasterLayer({ id: 'base', name: 'Source', ...native });
    const source = createDocument({ id: 'local-resize', name: 'Source', ...native, layers: [base], activeLayerId: base.id });
    const data = new Uint8Array(native.width * native.height * 4);
    for (let y = 0; y < native.height; y++) for (let x = 0; x < native.width; x++) {
      const pixel = x < 7 ? [240, 20, 30, 255] : x < 45 || x >= 140 || y < 74 || y >= 234
        ? [210, 220, 228, x === native.width - 1 ? 0 : 255]
        : [40, 65, 110, 255];
      data.set(pixel, (y * native.width + x) * 4);
    }
    const mask = new Float32Array(native.width * native.height);
    mask.fill(1, 10, 50);
    const before = selected ? setDocumentSelection(source, createSelectionFromMask(native.width, native.height, mask)) : source;
    useEditorStore.getState().setDocument(before);
    const install = vi.fn(() => true);
    const dispose = vi.fn();
    useEditorStore.setState({ resourceBridge: { installLayerPixelsChecked: install, disposeLayer: dispose } as unknown as LayerResourceBridge });
    const compositor = { ...compositorWithPixels(native.width, native.height, data), caps: { maxTextureSize: 4096 } };
    const port = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 1 });
    const signal = new AbortController().signal;
    const { asset, binding } = (await port.capture(signal, { selection: 'ignore', providerTarget: null }))!;
    const goal = 'Resize to 200 × 199';
    const plan = await planLocalGeometry({ binding, goal, assets: [asset], sourceKey: null,
      sharePreviews: false, maxModelCostMicros: 0, maxImageCostMicros: 0 }, asset, signal);
    if (plan?.kind !== 'frame') throw new Error('Expected a local resize draft.');
    const { pixels, frame } = plan.draft;
    expect(frame.resizeSource).toEqual(native);
    const frameKeep = issueGeneralImageFrameKeep({ ...frame, binding, source: asset, pixels });
    const request = { binding, pixels, name: 'Resize', form: 'replacement' as const, signal };
    expect(install).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    await expect(port.publish({ ...request, frameKeep: { ...frameKeep } })).resolves.toMatchObject({ status: 'invalid' });
    if (selected) {
      await expect(port.publish({ ...request, frameKeep })).resolves.toMatchObject({ status: 'invalid' });
      expect(install).not.toHaveBeenCalled();
      expect(useEditorStore.getState().document).toMatchObject(before);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
      return;
    }
    await expect(port.publish({ ...request, frameKeep })).resolves.toMatchObject({ status: 'published' });
    expect(install.mock.calls[0]).toContainEqual(downsampleWholePhotoRgba(data, native.width, native.height, output.width, output.height));
    expect(useEditorStore.getState().document).toMatchObject(output);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toMatchObject({ ...native, layers: before.layers, activeLayerId: base.id });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(dispose).toHaveBeenCalledOnce();
    expect(decodeGeneralImagePixels((await port.capture(signal))!.asset)).toEqual(data);
  });

  it.each([false, true])('keeps the full perspective view in one undoable native command (selected=%s)', async selected => {
    const native = perspectiveRoomFixture(2);
    const size = { width: native.width, height: native.height };
    const base = createRasterLayer({ id: 'base', name: 'Room', ...size });
    const original = createDocument({ id: 'full-view', name: 'Room', ...size, layers: [base], activeLayerId: base.id });
    const mask = new Float32Array(size.width * size.height);
    mask.fill(1, 10, 50);
    const before = selected ? setDocumentSelection(original, createSelectionFromMask(size.width, size.height, mask)) : original;
    useEditorStore.getState().setDocument(before);
    const install = vi.fn(() => true);
    const dispose = vi.fn();
    useEditorStore.setState({ resourceBridge: { installLayerPixelsChecked: install, disposeLayer: dispose } as unknown as LayerResourceBridge });
    const compositor = { ...compositorWithPixels(native.width, native.height, native.data.slice()), caps: { maxTextureSize: 4096 } };
    const port = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 1 });
    const signal = new AbortController().signal;
    const { asset, binding } = (await port.capture(signal, { selection: 'ignore', providerTarget: null }))!;
    const goal = 'Straighten the verticals without cropping. Allow transparent padding.';
    const plan = await planLocalGeometry({ binding, goal, assets: [asset], sourceKey: null, nativeSourceSize: size,
      sharePreviews: false, maxModelCostMicros: 0, maxImageCostMicros: 0 }, asset, signal);
    if (plan?.kind !== 'frame' || !plan.draft.frame.requestedSize) throw new Error('Expected a capture-bound full-view draft.');
    const { frame, pixels } = plan.draft;
    const output = frame.requestedSize!;
    expect(pixels.width).toBeLessThan(output.width);
    expect(output.width).toBeGreaterThan(size.width);
    const frameKeep = issueGeneralImageFrameKeep({ ...frame, binding, source: asset, pixels });
    const request = { binding, pixels, name: 'Straighten verticals', form: 'replacement' as const, signal };
    expect(install).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    await expect(port.publish({ ...request, frameKeep: { ...frameKeep } })).resolves.toMatchObject({ status: 'invalid' });
    const { perspectiveFullView: _fullView, ...stripped } = frameKeep;
    await expect(port.publish({ ...request, frameKeep: issueGeneralImageFrameKeep(stripped) })).resolves.toMatchObject({ status: 'invalid' });
    if (selected) {
      await expect(port.publish({ ...request, frameKeep })).resolves.toMatchObject({ status: 'invalid' });
      expect(install).not.toHaveBeenCalled();
      expect(useEditorStore.getState().document).toMatchObject(before);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
      return;
    }
    await expect(port.publish({ ...request, frameKeep })).resolves.toMatchObject({ status: 'published' });
    const expected = renderGeneralImageFrame(native, output, frame.transform, null);
    expect(install.mock.calls[0]).toContainEqual(expected);
    expect(useEditorStore.getState().document).toMatchObject(output);
    expect(useEditorStore.getState().document?.layers.find(layer => layer.id === base.id)?.visible).toBe(false);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toMatchObject({ ...size, layers: before.layers, activeLayerId: base.id });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(dispose).toHaveBeenCalledOnce();
    expect(decodeGeneralImagePixels((await port.capture(signal))!.asset)).toEqual(native.data);
  });

  it('captures the current selection as an immutable editable mask with the source witness', async () => {
    const source = setDocumentSelection(createDocument({
      id: 'selection-intake', name: 'Source', width: 2, height: 1,
      layers: [createRasterLayer({ id: 'base', name: 'Base', width: 2, height: 1 })], activeLayerId: 'base',
    }), createSelectionFromMask(2, 1, new Float32Array([1, 0.25])));
    useEditorStore.getState().setDocument(source);
    useEditorStore.setState({ resourceBridge: { installLayerPixelsChecked: vi.fn(() => true), disposeLayer: vi.fn() } as unknown as LayerResourceBridge });
    const compositor = compositorWithPixels(2, 1, new Uint8Array(8).fill(255));
    const port = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 2 });
    const capture = await port.capture(new AbortController().signal, { selection: 'editable' });
    expect(capture?.selectionMask?.role).toBe('mask');
    expect(decodeGeneralImagePixels(capture!.selectionMask!)).toEqual(new Uint8Array([255, 255, 255, 255, 255, 255, 255, 64]));
    expect(source.selection?.data).toEqual(new Float32Array([1, 0.25]));
  });

  it('captures the selected pixels as protected space when requested', async () => {
    const source = setDocumentSelection(createDocument({
      id: 'selection-protection', name: 'Source', width: 2, height: 1,
      layers: [createRasterLayer({ id: 'base', name: 'Base', width: 2, height: 1 })], activeLayerId: 'base',
    }), createSelectionFromMask(2, 1, new Float32Array([1, 0])));
    useEditorStore.getState().setDocument(source);
    useEditorStore.setState({ resourceBridge: { installLayerPixelsChecked: vi.fn(() => true), disposeLayer: vi.fn() } as unknown as LayerResourceBridge });
    const compositor = compositorWithPixels(2, 1, new Uint8Array(8).fill(255));
    const port = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 2 });
    const capture = await port.capture(new AbortController().signal, { selection: 'protected' });
    expect(decodeGeneralImagePixels(capture!.selectionMask!)).toEqual(new Uint8Array([255, 255, 255, 0, 255, 255, 255, 255]));
    expect(capture?.areaOrigin).toBe('person');
  });

  it('requires whole-photo origin when protected-area selection leaves 90% or more editable (full-res and area crop)', async () => {
    // 20x20 = 400 px; protecting 16 px (4%) leaves 96% editable -> must NOT count as person-drawn whole-photo area.
    const smallProtected = new Float32Array(20 * 20);
    for (let i = 0; i < 16; i += 1) smallProtected[i] = 1;
    const doc = setDocumentSelection(createDocument({
      id: 'protected-complement-96', name: 'Source', width: 20, height: 20,
      layers: [createRasterLayer({ id: 'base', name: 'Base', width: 20, height: 20 })], activeLayerId: 'base',
    }), createSelectionFromMask(20, 20, smallProtected));
    useEditorStore.getState().setDocument(doc);
    useEditorStore.setState({ resourceBridge: { installLayerPixelsChecked: vi.fn(() => true), disposeLayer: vi.fn() } as unknown as LayerResourceBridge });
    const compositor = compositorWithPixels(20, 20, new Uint8Array(20 * 20 * 4).fill(255));
    const port = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 2 });

    const protectedCapture = await port.capture(new AbortController().signal, { selection: 'protected' });
    expect(protectedCapture?.areaOrigin).toBe('engine');

    const protectedAreaCrop = await port.capture(new AbortController().signal, { selection: 'protected', areaEdit: true });
    expect(protectedAreaCrop?.areaOrigin).toBe('engine');

    // Contrast: when the person explicitly marks 96% as editable, areaOrigin stays 'person'.
    const editable96 = new Float32Array(20 * 20).fill(1);
    for (let i = 0; i < 16; i += 1) editable96[i] = 0;
    useEditorStore.getState().setDocument(setDocumentSelection(createDocument({
      id: 'editable-96', name: 'Source', width: 20, height: 20,
      layers: [createRasterLayer({ id: 'base', name: 'Base', width: 20, height: 20 })], activeLayerId: 'base',
    }), createSelectionFromMask(20, 20, editable96)));
    const editableCapture = await port.capture(new AbortController().signal, { selection: 'editable' });
    expect(editableCapture?.areaOrigin).toBe('person');
  });

  it.each<readonly [GeneralImageCompositionPlan, boolean]>([
    [{ kind: 'source-cutout', regionId: 'subject', name: 'Cutout' }, true],
    [{ kind: 'masked-adjustment', regionId: 'subject', adjustment: 'brightness-contrast', values: { brightness: 0.1, contrast: 0 }, name: 'Tone' }, true],
    [{ kind: 'masked-adjustment', regionId: 'subject', adjustment: 'color-balance', values: { cyanRed: [0, 0.5, 0], magentaGreen: [0, 0, 0], yellowBlue: [0, -0.5, 0], preserveLuminosity: true }, name: 'Color' }, true],
    [{ kind: 'text-behind-subject', regionId: 'subject', text: 'A', color: '#ffffff', fontSize: 12, x: 0, y: 0, name: 'Text' }, false],
    [{ kind: 'layer-transform', regionId: 'subject', x: 0, y: 0, scale: 1, rotation: 0, name: 'Frame' }, false],
  ])('maps source alpha into native mask rows for $kind', async (plan, restrictToProtection) => {
    const source = createDocument({ id: 'mask-orientation', name: 'Source', width: 2, height: 3, layers: [createRasterLayer({ id: 'base', name: 'Base', width: 2, height: 3 })], activeLayerId: 'base' });
    useEditorStore.getState().setDocument(source);
    const uploadMask = vi.fn();
    useEditorStore.setState({ resourceBridge: { installLayerPixelsChecked: vi.fn(() => true), disposeLayer: vi.fn(), createMask: vi.fn(), uploadMask } as unknown as LayerResourceBridge });
    const compositor = compositorWithPixels(2, 3, new Uint8Array(24).fill(255));
    const glyphs = new Uint8Array(24);
    glyphs[7] = 255;
    const text = vi.spyOn(textRenderer, 'renderTextToPixels').mockReturnValue(glyphs);
    try {
      const port = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 5 });
      const signal = new AbortController().signal;
      const capture = await port.capture(signal);
      if (!capture || !port.stageComposition || !port.releaseComposition) throw new Error('Expected composition-capable capture.');
      const protection = encodeGeneralImagePixels(2, 3, Uint8Array.from([0, 255, 255, 255, 255, 128].flatMap(alpha => [255, 255, 255, alpha])));
      if (!protection) throw new Error('Expected protection pixels.');
      const staged = await port.stageComposition({ binding: capture.binding, source: capture.asset, plan, regions: [await sourceBoundRegion(capture.asset, [255, 0, 0, 255, 0, 255])], protectionMask: { id: 'protection', name: 'Protected', role: 'mask', ...protection }, signal });
      expect(staged).not.toBeNull();
      if (!staged || !('stagedId' in staged)) throw new Error('Expected staged composition.');
      expect(uploadMask).toHaveBeenCalledOnce();
      expect(uploadMask.mock.calls[0]?.[3]).toEqual(new Float32Array(restrictToProtection ? [0, 128 / 255, 0, 1, 0, 0] : [0, 1, 0, 1, 1, 0]));
      await port.releaseComposition(staged.stagedId);
    } finally { text.mockRestore(); }
  });

  it('stages and keeps an editable cutout as one native history command', async () => {
    const source = createDocument({
      id: 'native-composition', name: 'Source', width: 2, height: 1,
      layers: [createRasterLayer({ id: 'base', name: 'Base', width: 2, height: 1 })], activeLayerId: 'base',
    });
    useEditorStore.getState().setDocument(source);
    const install = vi.fn(() => true);
    const dispose = vi.fn();
    useEditorStore.setState({ resourceBridge: {
      installLayerPixelsChecked: install, disposeLayer: dispose, createMask: vi.fn(), uploadMask: vi.fn(),
    } as unknown as LayerResourceBridge });
    const pixels = new Uint8Array([20, 30, 40, 255, 60, 70, 80, 255]);
    const compositor = compositorWithPixels(2, 1, pixels);
    const port = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 12 });
    const controller = new AbortController();
    const capture = await port.capture(controller.signal);
    if (!capture || !port.stageComposition || !port.publishComposition) throw new Error('Expected composition-capable capture.');
    const staged = await port.stageComposition({
      binding: capture.binding,
      source: capture.asset,
      plan: { kind: 'source-cutout', regionId: 'subject', name: 'Subject cutout' },
      regions: [await sourceBoundRegion(capture.asset, [255, 255])],
      protectionMask: null,
      wholePhotoScope: { taskId: 'task-cutout', turnId: 0, grantedBy: 'user-click' },
      signal: controller.signal,
    });
    if (!staged || !('stagedId' in staged)) throw new Error('Expected staged composition.');
    expect(staged.pixels).toMatchObject({ width: capture.asset.width, height: capture.asset.height, rgbaBase64: capture.asset.rgbaBase64 });
    expect(useEditorStore.getState().document?.layers).toHaveLength(1);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    const published = await port.publishComposition({ stagedId: staged.stagedId, signal: controller.signal });
    expect(published).toMatchObject({ status: 'published', form: 'overlay' });
    expect(useEditorStore.getState().document?.layers).toHaveLength(2);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document?.layers).toHaveLength(1);
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document?.layers).toHaveLength(2);
    expect(install).toHaveBeenCalledTimes(2);
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it('stages editable text beneath its native foreground subject layer', async () => {
    const source = createDocument({ id: 'native-text', name: 'Source', width: 2, height: 1, layers: [createRasterLayer({ id: 'base', name: 'Base', width: 2, height: 1 })], activeLayerId: 'base' });
    useEditorStore.getState().setDocument(source);
    useEditorStore.setState({ resourceBridge: { installLayerPixelsChecked: vi.fn(() => true), disposeLayer: vi.fn(), createMask: vi.fn(), uploadMask: vi.fn() } as unknown as LayerResourceBridge });
    const compositor = compositorWithPixels(2, 1, new Uint8Array([20, 30, 40, 255, 60, 70, 80, 255]));
    const render = vi.spyOn(textRenderer, 'renderTextToPixels').mockReturnValue(new Uint8Array([0, 0, 0, 0, 255, 255, 255, 255]));
    const port = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 13 });
    const signal = new AbortController().signal;
    const capture = await port.capture(signal);
    if (!capture || !port.stageComposition || !port.publishComposition) throw new Error('Expected composition-capable capture.');
    const staged = await port.stageComposition({ binding: capture.binding, source: capture.asset, plan: { kind: 'text-behind-subject', regionId: 'subject', text: 'SAM', color: '#ffffff', fontSize: 12, x: 0, y: 0, name: 'Behind subject' }, regions: [await sourceBoundRegion(capture.asset, [255, 0])], protectionMask: null, signal });
    expect(staged).not.toBeNull();
    if (!staged || !('stagedId' in staged)) throw new Error('Expected staged text.');
    const published = await port.publishComposition({ stagedId: staged.stagedId, signal });
    expect(published.status).toBe('published');
    const layers = useEditorStore.getState().document?.layers ?? [];
    expect(layers).toHaveLength(3);
    expect(layers[1]?.text?.content).toBe('SAM');
    expect(layers[2]?.hasMask).toBe(true);
    render.mockRestore();
  });

  it.each([
    { name: 'fully covered', sourceAlpha: [255, 255], regionAlpha: [255, 255], glyphAlpha: [255, 255], allowedAlpha: null, glyphSum: 2 },
    { name: 'clipped or empty', sourceAlpha: [255, 255], regionAlpha: [0, 0], glyphAlpha: [0, 0], allowedAlpha: null, glyphSum: 0 },
    { name: 'entirely protected', sourceAlpha: [255, 255], regionAlpha: [0, 0], glyphAlpha: [255, 255], allowedAlpha: [0, 0], glyphSum: 2 },
  ])('refuses $name text before installing resources', async ({ sourceAlpha, regionAlpha, glyphAlpha, allowedAlpha, glyphSum }) => {
    const source = createDocument({ id: 'invisible-text', name: 'Source', width: 2, height: 1, layers: [createRasterLayer({ id: 'base', name: 'Base', width: 2, height: 1 })], activeLayerId: 'base' });
    useEditorStore.getState().setDocument(source);
    const install = vi.fn(() => true);
    const createMask = vi.fn();
    useEditorStore.setState({ resourceBridge: { installLayerPixelsChecked: install, disposeLayer: vi.fn(), createMask, uploadMask: vi.fn() } as unknown as LayerResourceBridge });
    const pixels = Uint8Array.from(sourceAlpha.flatMap(alpha => [20, 30, 40, alpha]));
    const compositor = compositorWithPixels(2, 1, pixels);
    const render = vi.spyOn(textRenderer, 'renderTextToPixels').mockReturnValue(Uint8Array.from(glyphAlpha.flatMap(alpha => [255, 255, 255, alpha])));
    try {
      const port = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 24 });
      const signal = new AbortController().signal;
      const capture = await port.capture(signal);
      if (!capture || !port.stageComposition) throw new Error('Expected composition-capable capture.');
      const encodedAllowed = allowedAlpha && encodeGeneralImagePixels(2, 1, Uint8Array.from(allowedAlpha.flatMap(alpha => [255, 255, 255, alpha])));
      const protectionMask = encodedAllowed ? { id: 'protection', name: 'Protected', role: 'mask' as const, ...encodedAllowed } : null;
      const result = await port.stageComposition({ binding: capture.binding, source: capture.asset, plan: { kind: 'text-behind-subject', regionId: 'subject', text: 'SAM', color: '#ffffff', fontSize: 12, x: 0, y: 0, name: 'Text' }, regions: [await sourceBoundRegion(capture.asset, regionAlpha)], protectionMask, signal });
      expect(result).toEqual({ kind: 'refused', reason: 'text-not-visible', textVisibility: { glyphAlphaSum: glyphSum, visibleAlphaSum: 0, visibleFraction: 0 } });
      expect(install).not.toHaveBeenCalled();
      expect(createMask).not.toHaveBeenCalled();
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    } finally { render.mockRestore(); }
  });

  it.each([
    { name: 'transparent foreground', sourceAlpha: [0, 255], regionAlpha: [255, 255], glyphAlpha: [255, 0], allowedAlpha: [255, 255] },
    { name: 'partly visible glyphs', sourceAlpha: [255, 255], regionAlpha: [255, 0], glyphAlpha: [255, 255], allowedAlpha: [255, 255] },
    { name: 'partly allowed glyphs', sourceAlpha: [255, 255], regionAlpha: [0, 0], glyphAlpha: [255, 255], allowedAlpha: [0, 255] },
    { name: 'soft foreground', sourceAlpha: [255, 255], regionAlpha: [254, 255], glyphAlpha: [255, 0], allowedAlpha: [255, 255] },
  ])('stages $name for further visual review', async ({ sourceAlpha, regionAlpha, glyphAlpha, allowedAlpha }) => {
    const source = createDocument({ id: 'visible-text', name: 'Source', width: 2, height: 1, layers: [createRasterLayer({ id: 'base', name: 'Base', width: 2, height: 1 })], activeLayerId: 'base' });
    useEditorStore.getState().setDocument(source);
    const install = vi.fn(() => true);
    useEditorStore.setState({ resourceBridge: { installLayerPixelsChecked: install, disposeLayer: vi.fn(), createMask: vi.fn(), uploadMask: vi.fn() } as unknown as LayerResourceBridge });
    const compositor = compositorWithPixels(2, 1, Uint8Array.from(sourceAlpha.flatMap(alpha => [20, 30, 40, alpha])));
    const render = vi.spyOn(textRenderer, 'renderTextToPixels').mockReturnValue(Uint8Array.from(glyphAlpha.flatMap(alpha => [255, 255, 255, alpha])));
    try {
      const port = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 25 });
      const signal = new AbortController().signal;
      const capture = await port.capture(signal);
      const encodedAllowed = encodeGeneralImagePixels(2, 1, Uint8Array.from(allowedAlpha.flatMap(alpha => [255, 255, 255, alpha])));
      if (!capture || !encodedAllowed || !port.stageComposition || !port.releaseComposition) throw new Error('Expected composition-capable capture.');
      const result = await port.stageComposition({ binding: capture.binding, source: capture.asset, plan: { kind: 'text-behind-subject', regionId: 'subject', text: 'SAM', color: '#ffffff', fontSize: 12, x: 0, y: 0, name: 'Text' }, regions: [await sourceBoundRegion(capture.asset, regionAlpha)], protectionMask: { id: 'protection', name: 'Protected', role: 'mask', ...encodedAllowed }, signal });
      if (!result || !('stagedId' in result)) throw new Error('Expected visible staged text.');
      expect(install).toHaveBeenCalledTimes(2);
      await port.releaseComposition(result.stagedId);
    } finally { render.mockRestore(); }
  });

  it.each<readonly [string, Extract<GeneralImageCompositionPlan, { kind: 'masked-adjustment' }>]>([
    ['hue arrays', { kind: 'masked-adjustment', regionId: 'subject', adjustment: 'hue-saturation', values: { hue: [0, 0.1, 0, 0, 0, 0, 0], saturation: [0, 0.2, 0, 0, 0, 0, 0], lightness: [0, 0, -0.1, 0, 0, 0, 0], overlap: 0.25 }, name: 'Hue range' }],
    ['color balance channels', { kind: 'masked-adjustment', regionId: 'subject', adjustment: 'color-balance', values: { cyanRed: [-1, 0.2, 1], magentaGreen: [0.3, -0.4, 0.5], yellowBlue: [-0.6, 0.7, -0.8], preserveLuminosity: true }, name: 'Balanced subject' }],
    ['gaussian axes', { kind: 'masked-adjustment', regionId: 'subject', adjustment: 'gaussian-blur', values: { stdDevX: 2.5, stdDevY: 1.25 }, name: 'Soft subject' }],
  ])('stages native %s adjustment params without rasterizing them', async (_label, plan) => {
    const source = createDocument({ id: `native-${plan.adjustment}`, name: 'Source', width: 1, height: 1, layers: [createRasterLayer({ id: 'base', name: 'Base', width: 1, height: 1 })], activeLayerId: 'base' });
    useEditorStore.getState().setDocument(source);
    useEditorStore.setState({ resourceBridge: { installLayerPixelsChecked: vi.fn(() => true), disposeLayer: vi.fn(), createMask: vi.fn(), uploadMask: vi.fn() } as unknown as LayerResourceBridge });
    const compositor = compositorWithPixels(1, 1, new Uint8Array([20, 30, 40, 255]));
    const port = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => plan.adjustment === 'gaussian-blur' ? 20 : 21 });
    const signal = new AbortController().signal;
    const capture = await port.capture(signal);
    if (!capture || !port.stageComposition || !port.publishComposition) throw new Error('Expected composition-capable capture.');
    const staged = await port.stageComposition({ binding: capture.binding, source: capture.asset, plan, regions: [await sourceBoundRegion(capture.asset, [255])], protectionMask: null, wholePhotoScope: { taskId: 'task-adj', turnId: 0, grantedBy: 'user-click' }, signal });
    if (!staged || !('stagedId' in staged)) throw new Error('Expected staged adjustment.');
    await expect(port.publishComposition({ stagedId: staged.stagedId, signal })).resolves.toMatchObject({ status: 'published' });
    expect(useEditorStore.getState().document?.layers[1]?.effects[0]?.params).toMatchObject(plan.values);
    expect(useEditorStore.getState().document?.layers[1]?.adjustmentSelection).toBe('ignore');
  });


  it('detaches Color Balance before waiting for staging and keeps editable channels through Undo and Redo', async () => {
    const source = createDocument({ id: 'native-color-balance', name: 'Source', width: 1, height: 1, layers: [createRasterLayer({ id: 'base', name: 'Base', width: 1, height: 1 })], activeLayerId: 'base' });
    useEditorStore.getState().setDocument(source);
    const dispose = vi.fn(); const uploadMask = vi.fn();
    useEditorStore.setState({ resourceBridge: { installLayerPixelsChecked: vi.fn(() => true), disposeLayer: dispose, createMask: vi.fn(), uploadMask } as unknown as LayerResourceBridge });
    const compositor = compositorWithPixels(1, 1, new Uint8Array([20, 30, 40, 128]));
    const port = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 30 });
    const signal = new AbortController().signal;
    const capture = await port.capture(signal);
    if (!capture || !port.stageComposition || !port.publishComposition) throw new Error('Expected composition-capable capture.');
    const cyanRed: [number, number, number] = [-1, 0.2, 1];
    const magentaGreen: [number, number, number] = [0.3, -0.4, 0.5];
    const yellowBlue: [number, number, number] = [-0.6, 0.7, -0.8];
    const plan: GeneralImageCompositionPlan = { kind: 'masked-adjustment', regionId: 'subject', adjustment: 'color-balance', values: { cyanRed, magentaGreen, yellowBlue, preserveLuminosity: true }, name: 'Balanced subject' };
    const regions = [await sourceBoundRegion(capture.asset, [255])];
    let release!: () => void; let entered!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const started = new Promise<void>(resolve => { entered = resolve; });
    const blocker = automationExecutionGate.runExclusive(async () => { entered(); await held; });
    await started;
    const pending = port.stageComposition({ binding: capture.binding, source: capture.asset, plan, regions, protectionMask: null, wholePhotoScope: { taskId: 'task-cb', turnId: 0, grantedBy: 'user-click' }, signal });
    cyanRed[1] = 0.9; magentaGreen[0] = 0.9; yellowBlue[2] = 0.9;
    release(); await blocker;
    const staged = await pending;
    if (!staged || !('stagedId' in staged) || staged.plan.kind !== 'masked-adjustment' || staged.plan.adjustment !== 'color-balance') throw new Error('Expected staged Color Balance.');
    expect(staged.plan.values.cyanRed).toEqual([-1, 0.2, 1]);
    expect(staged.plan.values.magentaGreen).toEqual([0.3, -0.4, 0.5]);
    expect(staged.plan.values.yellowBlue).toEqual([-0.6, 0.7, -0.8]);
    expect(staged.plan.values.cyanRed).not.toBe(cyanRed);
    expect(Object.isFrozen(staged.plan.values.cyanRed)).toBe(true);
    expect(staged.pixels.rgbaBase64).toBe(capture.asset.rgbaBase64);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    await expect(port.publishComposition({ stagedId: staged.stagedId, signal })).resolves.toMatchObject({ status: 'published', form: 'overlay' });
    const adjustment = useEditorStore.getState().document?.layers[1];
    expect(adjustment).toMatchObject({ type: 'adjustment', hasMask: true, adjustmentSelection: 'ignore', effects: [{ type: 'color-balance', params: { cyanRed: [-1, 0.2, 1], magentaGreen: [0.3, -0.4, 0.5], yellowBlue: [-0.6, 0.7, -0.8], preserveLuminosity: true } }] });
    expect(adjustment?.effects[0]?.params.cyanRed).not.toBe(staged.plan.values.cyanRed);
    expect(uploadMask.mock.calls[0]?.[3]).toEqual(new Float32Array([1]));
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document?.layers).toHaveLength(1);
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document?.layers[1]?.effects[0]?.params).toMatchObject(staged.plan.values);
    expect(dispose).toHaveBeenCalledOnce();
  });

  it.each([
    { cyanRed: [0, 0, 1.001] }, { magentaGreen: [-1.001, 0, 0] }, { yellowBlue: [0, NaN, 0] },
    { cyanRed: [0, Infinity, 0] }, { cyanRed: [0, 0] }, { cyanRed: [0, 0, 0, 0] },
    { cyanRed: Object.assign(new Array<number>(3), { 1: 0, 2: 0 }) }, { yellowBlue: Object.assign([0, 0, 0], { extra: true }) }, { preserveLuminosity: false },
  ])('refuses malformed or unsupported Color Balance values before allocating native resources', async override => {
    const source = createDocument({ id: 'native-color-refusal', name: 'Source', width: 1, height: 1, layers: [createRasterLayer({ id: 'base', name: 'Base', width: 1, height: 1 })], activeLayerId: 'base' });
    useEditorStore.getState().setDocument(source);
    const createMask = vi.fn(); const install = vi.fn(() => true);
    useEditorStore.setState({ resourceBridge: { installLayerPixelsChecked: install, disposeLayer: vi.fn(), createMask, uploadMask: vi.fn() } as unknown as LayerResourceBridge });
    const compositor = compositorWithPixels(1, 1, new Uint8Array([20, 30, 40, 255]));
    const port = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 31 });
    const signal = new AbortController().signal; const capture = await port.capture(signal);
    if (!capture || !port.stageComposition) throw new Error('Expected composition-capable capture.');
    const plan = { kind: 'masked-adjustment', regionId: 'subject', adjustment: 'color-balance', values: { cyanRed: [0, 0, 0], magentaGreen: [0, 0, 0], yellowBlue: [0, 0, 0], preserveLuminosity: true, ...override }, name: 'Invalid color' } as unknown as GeneralImageCompositionPlan;
    await expect(port.stageComposition({ binding: capture.binding, source: capture.asset, plan, regions: [await sourceBoundRegion(capture.asset, [255])], protectionMask: null, signal })).resolves.toBeNull();
    expect(createMask).not.toHaveBeenCalled(); expect(install).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('publishes an isolated transformed subject while preserving hidden source layers for Undo', async () => {
    const source = createDocument({ id: 'native-transform', name: 'Source', width: 1, height: 1, layers: [createRasterLayer({ id: 'base', name: 'Base', width: 1, height: 1 })], activeLayerId: 'base' });
    useEditorStore.getState().setDocument(source);
    const bridge = { installLayerPixelsChecked: vi.fn(() => true), disposeLayer: vi.fn(), createMask: vi.fn(), uploadMask: vi.fn() } as unknown as LayerResourceBridge;
    useEditorStore.setState({ resourceBridge: bridge });
    const compositor = compositorWithPixels(1, 1, new Uint8Array([20, 30, 40, 255]));
    const port = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 14 });
    const signal = new AbortController().signal;
    const capture = await port.capture(signal);
    if (!capture || !port.stageComposition || !port.publishComposition) throw new Error('Expected composition-capable capture.');
    const staged = await port.stageComposition({ binding: capture.binding, source: capture.asset, plan: { kind: 'layer-transform', regionId: 'subject', x: 3, y: 2, scale: 2, rotation: 15, name: 'Framed subject' }, regions: [await sourceBoundRegion(capture.asset, [255])], protectionMask: null, wholePhotoScope: { taskId: 'task-xform', turnId: 0, grantedBy: 'user-click' }, signal });
    expect(staged).not.toBeNull();
    if (!staged || !('stagedId' in staged)) throw new Error('Expected staged composition.');
    await expect(port.publishComposition({ stagedId: staged.stagedId, signal })).resolves.toMatchObject({ status: 'published', form: 'replacement' });
    const layers = useEditorStore.getState().document?.layers ?? [];
    expect(layers[0]?.visible).toBe(false);
    expect(layers[1]).toMatchObject({ name: 'Framed subject', offset: { x: 3, y: 2 }, rotation: 15, size: { w: 2, h: 2 }, hasMask: true });
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document?.layers[0]?.visible).toBe(true);
  });

  it('refuses isolated transform output that changes protected destination pixels', async () => {
    const source = createDocument({ id: 'native-transform-protected', name: 'Source', width: 1, height: 1, layers: [createRasterLayer({ id: 'base', name: 'Base', width: 1, height: 1 })], activeLayerId: 'base' });
    useEditorStore.getState().setDocument(source);
    const dispose = vi.fn();
    useEditorStore.setState({ resourceBridge: { installLayerPixelsChecked: vi.fn(() => true), disposeLayer: dispose, createMask: vi.fn(), uploadMask: vi.fn() } as unknown as LayerResourceBridge });
    const base = new Uint8Array([20, 30, 40, 255]);
    const compositor = { ...compositorWithPixels(1, 1, base), readCompositePixelsSrgb: (document: { layers: readonly unknown[] }) => ({ width: 1, height: 1, data: document.layers.length > 1 ? new Uint8Array([0, 0, 0, 0]) : base }) };
    const port = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 18 });
    const signal = new AbortController().signal;
    const capture = await port.capture(signal);
    const protectedPixels = encodeGeneralImagePixels(1, 1, new Uint8Array([255, 255, 255, 0]));
    if (!capture || !protectedPixels || !port.stageComposition) throw new Error('Expected composition-capable capture.');
    await expect(port.stageComposition({ binding: capture.binding, source: capture.asset, plan: { kind: 'layer-transform', regionId: 'subject', x: 1, y: 0, scale: 1, rotation: 0, name: 'Framed' }, regions: [await sourceBoundRegion(capture.asset, [255])], protectionMask: { id: 'protection', name: 'Protected', role: 'mask', ...protectedPixels }, signal })).resolves.toBeNull();
    expect(dispose).toHaveBeenCalledOnce();
  });

  it('releases a partial native allocation when mask upload cannot complete', async () => {
    const source = createDocument({ id: 'native-partial', name: 'Source', width: 1, height: 1, layers: [createRasterLayer({ id: 'base', name: 'Base', width: 1, height: 1 })], activeLayerId: 'base' });
    useEditorStore.getState().setDocument(source);
    const dispose = vi.fn();
    useEditorStore.setState({ resourceBridge: { installLayerPixelsChecked: vi.fn(() => true), disposeLayer: dispose, createMask: vi.fn(() => { throw new Error('mask-allocation-failed'); }), uploadMask: vi.fn() } as unknown as LayerResourceBridge });
    const compositor = compositorWithPixels(1, 1, new Uint8Array([20, 30, 40, 255]));
    const port = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 15 });
    const signal = new AbortController().signal;
    const capture = await port.capture(signal);
    if (!capture || !port.stageComposition) throw new Error('Expected composition-capable capture.');
    await expect(port.stageComposition({ binding: capture.binding, source: capture.asset, plan: { kind: 'source-cutout', regionId: 'subject', name: 'Subject' }, regions: [await sourceBoundRegion(capture.asset, [255])], protectionMask: null, signal })).resolves.toBeNull();
    expect(dispose).toHaveBeenCalledOnce();
  });

  it('refuses a region whose raw source digest does not bind to the captured pixels', async () => {
    const source = createDocument({ id: 'native-region-digest', name: 'Source', width: 1, height: 1, layers: [createRasterLayer({ id: 'base', name: 'Base', width: 1, height: 1 })], activeLayerId: 'base' });
    useEditorStore.getState().setDocument(source);
    const install = vi.fn(() => true);
    useEditorStore.setState({ resourceBridge: { installLayerPixelsChecked: install, disposeLayer: vi.fn(), createMask: vi.fn(), uploadMask: vi.fn() } as unknown as LayerResourceBridge });
    const compositor = compositorWithPixels(1, 1, new Uint8Array([20, 30, 40, 255]));
    const port = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 17 });
    const signal = new AbortController().signal;
    const capture = await port.capture(signal);
    if (!capture || !port.stageComposition) throw new Error('Expected composition-capable capture.');
    await expect(port.stageComposition({ binding: capture.binding, source: capture.asset, plan: { kind: 'source-cutout', regionId: 'subject', name: 'Subject' }, regions: [await sourceBoundRegion(capture.asset, [255], { sourceSha256: '0'.repeat(64) })], protectionMask: null, signal })).resolves.toBeNull();
    expect(install).not.toHaveBeenCalled();
  });

  it('refuses empty effective support for cutouts and masked adjustments', async () => {
    const source = createDocument({ id: 'native-empty-support', name: 'Source', width: 1, height: 1, layers: [createRasterLayer({ id: 'base', name: 'Base', width: 1, height: 1 })], activeLayerId: 'base' });
    useEditorStore.getState().setDocument(source);
    const install = vi.fn(() => true);
    useEditorStore.setState({ resourceBridge: { installLayerPixelsChecked: install, disposeLayer: vi.fn(), createMask: vi.fn(), uploadMask: vi.fn() } as unknown as LayerResourceBridge });
    const compositor = compositorWithPixels(1, 1, new Uint8Array([20, 30, 40, 255]));
    const port = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 22 });
    const signal = new AbortController().signal;
    const capture = await port.capture(signal);
    const protectionPixels = encodeGeneralImagePixels(1, 1, new Uint8Array([255, 255, 255, 0]));
    if (!capture || !protectionPixels || !port.stageComposition) throw new Error('Expected composition-capable capture.');
    const protectionMask = { id: 'protection', name: 'Protected', role: 'mask' as const, ...protectionPixels };
    const region = await sourceBoundRegion(capture.asset, [255]);
    await expect(port.stageComposition({ binding: capture.binding, source: capture.asset, plan: { kind: 'source-cutout', regionId: 'subject', name: 'Empty' }, regions: [region], protectionMask, signal })).resolves.toBeNull();
    await expect(port.stageComposition({ binding: capture.binding, source: capture.asset, plan: { kind: 'masked-adjustment', regionId: 'subject', adjustment: 'gaussian-blur', values: { stdDevX: 1, stdDevY: 1 }, name: 'Empty blur' }, regions: [region], protectionMask, signal })).resolves.toBeNull();
    await expect(port.stageComposition({ binding: capture.binding, source: capture.asset, plan: { kind: 'masked-adjustment', regionId: 'subject', adjustment: 'color-balance', values: { cyanRed: [0, 0.5, 0], magentaGreen: [0, 0, 0], yellowBlue: [0, 0, 0], preserveLuminosity: true }, name: 'Empty color' }, regions: [region], protectionMask, signal })).resolves.toBeNull();
    expect(install).not.toHaveBeenCalled();
  });

  it.each(['stop', 'source-change', 'release'] as const)('refuses Color Balance Keep after %s and releases staged resources', async boundary => {
    const source = createDocument({ id: 'native-color-stale', name: 'Source', width: 1, height: 1, layers: [createRasterLayer({ id: 'base', name: 'Base', width: 1, height: 1 })], activeLayerId: 'base' });
    useEditorStore.getState().setDocument(source);
    const dispose = vi.fn();
    useEditorStore.setState({ resourceBridge: { installLayerPixelsChecked: vi.fn(() => true), disposeLayer: dispose, createMask: vi.fn(), uploadMask: vi.fn() } as unknown as LayerResourceBridge });
    const compositor = compositorWithPixels(1, 1, new Uint8Array([20, 30, 40, 255]));
    const port = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 32 });
    const controller = new AbortController(); const capture = await port.capture(controller.signal);
    if (!capture || !port.stageComposition || !port.publishComposition || !port.releaseComposition) throw new Error('Expected composition-capable capture.');
    const staged = await port.stageComposition({ binding: capture.binding, source: capture.asset, plan: { kind: 'masked-adjustment', regionId: 'subject', adjustment: 'color-balance', values: { cyanRed: [0, 0.5, 0], magentaGreen: [0, 0, 0], yellowBlue: [0, 0, 0], preserveLuminosity: true }, name: 'Balanced subject' }, regions: [await sourceBoundRegion(capture.asset, [255])], protectionMask: null, signal: controller.signal });
    if (!staged || !('stagedId' in staged)) throw new Error('Expected staged adjustment.');
    if (boundary === 'stop') controller.abort();
    else if (boundary === 'source-change') useEditorStore.setState({ document: { ...source } });
    else await port.releaseComposition(staged.stagedId);
    const result = await port.publishComposition({ stagedId: staged.stagedId, signal: controller.signal });
    expect(result.status).toBe(boundary === 'stop' ? 'cancelled' : 'stale');
    await port.releaseComposition(staged.stagedId);
    expect(dispose).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().document?.layers).toHaveLength(1);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('never publishes a released or source-stale staged composition', async () => {
    const source = createDocument({ id: 'native-release', name: 'Source', width: 1, height: 1, layers: [createRasterLayer({ id: 'base', name: 'Base', width: 1, height: 1 })], activeLayerId: 'base' });
    useEditorStore.getState().setDocument(source);
    const dispose = vi.fn();
    useEditorStore.setState({ resourceBridge: { installLayerPixelsChecked: vi.fn(() => true), disposeLayer: dispose, createMask: vi.fn(), uploadMask: vi.fn() } as unknown as LayerResourceBridge });
    const compositor = compositorWithPixels(1, 1, new Uint8Array([20, 30, 40, 255]));
    const port = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 16 });
    const signal = new AbortController().signal;
    const capture = await port.capture(signal);
    if (!capture || !port.stageComposition || !port.releaseComposition || !port.publishComposition) throw new Error('Expected composition-capable capture.');
    const staged = await port.stageComposition({ binding: capture.binding, source: capture.asset, plan: { kind: 'source-cutout', regionId: 'subject', name: 'Subject' }, regions: [await sourceBoundRegion(capture.asset, [255])], protectionMask: null, signal });
    if (!staged || !('stagedId' in staged)) throw new Error('Expected staged composition.');
    await port.releaseComposition(staged.stagedId);
    await expect(port.publishComposition({ stagedId: staged.stagedId, signal })).resolves.toEqual({ status: 'stale' });
    expect(dispose).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    const restaged = await port.stageComposition({ binding: capture.binding, source: capture.asset, plan: { kind: 'source-cutout', regionId: 'subject', name: 'Subject' }, regions: [await sourceBoundRegion(capture.asset, [255])], protectionMask: null, signal });
    if (!restaged || !('stagedId' in restaged)) throw new Error('Expected second staged composition.');
    useEditorStore.setState({ document: { ...source } });
    await expect(port.publishComposition({ stagedId: restaged.stagedId, signal })).resolves.toEqual({ status: 'stale' });
    expect(dispose).toHaveBeenCalledTimes(2);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('reports a release gate rejection and retains the stage for retry', async () => {
    const source = createDocument({ id: 'release-gate', name: 'Source', width: 1, height: 1, layers: [createRasterLayer({ id: 'base', name: 'Base', width: 1, height: 1 })], activeLayerId: 'base' });
    useEditorStore.getState().setDocument(source);
    const dispose = vi.fn();
    useEditorStore.setState({ resourceBridge: { installLayerPixelsChecked: vi.fn(() => true), disposeLayer: dispose, createMask: vi.fn(), uploadMask: vi.fn() } as unknown as LayerResourceBridge });
    const compositor = compositorWithPixels(1, 1, new Uint8Array([20, 30, 40, 255]));
    const port = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 26 });
    const signal = new AbortController().signal;
    const capture = await port.capture(signal);
    if (!capture || !port.stageComposition || !port.releaseComposition || !port.publishComposition) throw new Error('Expected composition-capable capture.');
    const staged = await port.stageComposition({ binding: capture.binding, source: capture.asset, plan: { kind: 'source-cutout', regionId: 'subject', name: 'Subject' }, regions: [await sourceBoundRegion(capture.asset, [255])], protectionMask: null, signal });
    if (!staged || !('stagedId' in staged)) throw new Error('Expected staged composition.');
    const gate = vi.spyOn(automationExecutionGate, 'runExclusive').mockRejectedValueOnce(new Error('gate unavailable'));
    try {
      await expect(port.releaseComposition(staged.stagedId)).rejects.toThrow('gate unavailable');
      expect(dispose).not.toHaveBeenCalled();
      await expect(port.releaseComposition(staged.stagedId)).resolves.toBeUndefined();
      expect(dispose).toHaveBeenCalledOnce();
      await expect(port.publishComposition({ stagedId: staged.stagedId, signal })).resolves.toEqual({ status: 'stale' });
    } finally { gate.mockRestore(); }
  });

  it('attempts every staged layer release and retains failed resources without permitting publication', async () => {
    const source = createDocument({ id: 'release-dispose', name: 'Source', width: 2, height: 1, layers: [createRasterLayer({ id: 'base', name: 'Base', width: 2, height: 1 })], activeLayerId: 'base' });
    useEditorStore.getState().setDocument(source);
    const dispose = vi.fn().mockImplementationOnce(() => { throw new Error('dispose failed'); });
    useEditorStore.setState({ resourceBridge: { installLayerPixelsChecked: vi.fn(() => true), disposeLayer: dispose, createMask: vi.fn(), uploadMask: vi.fn() } as unknown as LayerResourceBridge });
    const compositor = compositorWithPixels(2, 1, new Uint8Array([20, 30, 40, 255, 60, 70, 80, 255]));
    const render = vi.spyOn(textRenderer, 'renderTextToPixels').mockReturnValue(new Uint8Array([0, 0, 0, 0, 255, 255, 255, 255]));
    try {
      const port = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 27 });
      const signal = new AbortController().signal;
      const capture = await port.capture(signal);
      if (!capture || !port.stageComposition || !port.releaseComposition || !port.publishComposition) throw new Error('Expected composition-capable capture.');
      const staged = await port.stageComposition({ binding: capture.binding, source: capture.asset, plan: { kind: 'text-behind-subject', regionId: 'subject', text: 'SAM', color: '#ffffff', fontSize: 12, x: 0, y: 0, name: 'Text' }, regions: [await sourceBoundRegion(capture.asset, [255, 0])], protectionMask: null, signal });
      if (!staged || !('stagedId' in staged)) throw new Error('Expected staged composition.');
      await expect(port.releaseComposition(staged.stagedId)).rejects.toThrow('could not be released');
      expect(dispose).toHaveBeenCalledTimes(2);
      const failedId = dispose.mock.calls[0]?.[0];
      const releasedId = dispose.mock.calls[1]?.[0];
      expect(failedId).not.toBe(releasedId);
      await expect(port.publishComposition({ stagedId: staged.stagedId, signal })).resolves.toEqual({ status: 'stale' });
      await expect(port.releaseComposition(staged.stagedId)).resolves.toBeUndefined();
      expect(dispose).toHaveBeenCalledTimes(3);
      expect(dispose.mock.calls[2]?.[0]).toBe(failedId);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    } finally { render.mockRestore(); }
  });

  it('cancels a queued Keep after Stop and releases its staged resources without history publication', async () => {
    const source = createDocument({ id: 'native-queued-stop', name: 'Source', width: 1, height: 1, layers: [createRasterLayer({ id: 'base', name: 'Base', width: 1, height: 1 })], activeLayerId: 'base' });
    useEditorStore.getState().setDocument(source);
    const dispose = vi.fn();
    useEditorStore.setState({ resourceBridge: { installLayerPixelsChecked: vi.fn(() => true), disposeLayer: dispose, createMask: vi.fn(), uploadMask: vi.fn() } as unknown as LayerResourceBridge });
    const compositor = compositorWithPixels(1, 1, new Uint8Array([20, 30, 40, 255]));
    const port = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 19 });
    const captureSignal = new AbortController();
    const capture = await port.capture(captureSignal.signal);
    if (!capture || !port.stageComposition || !port.publishComposition) throw new Error('Expected composition-capable capture.');
    const staged = await port.stageComposition({ binding: capture.binding, source: capture.asset, plan: { kind: 'source-cutout', regionId: 'subject', name: 'Subject' }, regions: [await sourceBoundRegion(capture.asset, [255])], protectionMask: null, signal: captureSignal.signal });
    if (!staged || !('stagedId' in staged)) throw new Error('Expected staged composition.');
    let release!: () => void;
    let acquired!: () => void;
    const acquiredLock = new Promise<void>(resolve => { acquired = resolve; });
    const held = automationExecutionGate.runExclusive(() => new Promise<void>(resolve => { release = resolve; acquired(); }));
    await acquiredLock;
    const stop = new AbortController();
    const pending = port.publishComposition({ stagedId: staged.stagedId, signal: stop.signal });
    stop.abort();
    await expect(pending).resolves.toEqual({ status: 'cancelled' });
    release();
    await held;
    await automationExecutionGate.runExclusive(() => undefined);
    expect(dispose).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(useEditorStore.getState().document?.layers).toHaveLength(1);
  });

  it.each([false, true])('keeps native Undo and Redo after task disposal with history trimming %s', async (trimHistory) => {
    const source = createDocument({
      id: 'general-image-source', name: 'Source', width: 2, height: 2,
      layers: [createRasterLayer({ id: 'base', name: 'Base', width: 2, height: 2 })], activeLayerId: 'base',
    });
    useEditorStore.getState().setDocument(source);
    if (trimHistory) useEditorStore.setState({ history: { ...useEditorStore.getState().history, maxDepth: 1, undoStack: [{ label: 'Prior edit', do: () => {}, undo: () => {} }] } });
    const install = vi.fn(() => true);
    const dispose = vi.fn();
    useEditorStore.setState({ resourceBridge: { installLayerPixelsChecked: install, disposeLayer: dispose } as unknown as LayerResourceBridge });
    const compositor = compositorWithPixels(2, 2, new Uint8Array(16).fill(255));
    const port = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 9 });
    const controller = new AbortController();
    const capture = await port.capture(controller.signal);
    expect(capture).not.toBeNull();
    if (!capture) throw new Error('Expected source capture.');
    const candidate = encodeGeneralImagePixels(2, 2, new Uint8Array(16).fill(128));
    if (!candidate) throw new Error('Expected candidate pixels.');
    const wholePhotoScope = { taskId: 'canvas-host-test', turnId: 0, grantedBy: 'user-click' as const };
    const published = await port.publish({ binding: capture.binding, pixels: candidate, name: 'Candidate', form: 'replacement', wholePhotoScope, signal: controller.signal });
    expect(published).toMatchObject({ status: 'published', form: 'replacement' });
    if (published.status !== 'published') throw new Error('Expected a published candidate.');
    expect(published.sourceKey).toMatch(/^general-image-source-\d+$/u);
    expect(published.historyEntryId).toBe(`general-image-${published.layerId}`);
    expect(useEditorStore.getState().document?.layers).toHaveLength(2);
    expect(useEditorStore.getState().document?.layers.find(layer => layer.id === 'base')?.visible).toBe(false);
    controller.abort();
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document?.layers).toHaveLength(1);
    expect(useEditorStore.getState().document?.layers[0]?.visible).toBe(true);
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document?.layers).toHaveLength(2);
    expect(install).toHaveBeenCalledTimes(2);
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it('refuses an ABA document replacement even when its visible binding fields match', async () => {
    const source = createDocument({
      id: 'general-image-aba', name: 'Source', width: 1, height: 1,
      layers: [createRasterLayer({ id: 'base', name: 'Base', width: 1, height: 1 })], activeLayerId: 'base',
    });
    useEditorStore.getState().setDocument(source);
    useEditorStore.setState({ resourceBridge: { installLayerPixelsChecked: vi.fn(() => true), disposeLayer: vi.fn() } as unknown as LayerResourceBridge });
    const compositor = compositorWithPixels(1, 1);
    const port = createGeneralImageCanvasPort({
      compositor: () => compositor as never,
      generation: () => 3,
    });
    const controller = new AbortController();
    const capture = await port.capture(controller.signal);
    if (!capture) throw new Error('Expected source capture.');
    useEditorStore.setState({ document: { ...source } });
    const pixels = encodeGeneralImagePixels(1, 1, new Uint8Array(4));
    if (!pixels) throw new Error('Expected candidate pixels.');
    expect(await port.publish({ binding: capture.binding, pixels, name: 'Candidate', form: 'replacement', signal: controller.signal })).toEqual({ status: 'stale' });
  });

  it('disposes a provisional resource when checked installation reports failure', async () => {
    const source = createDocument({
      id: 'general-image-install-failure', name: 'Source', width: 1, height: 1,
      layers: [createRasterLayer({ id: 'base', name: 'Base', width: 1, height: 1 })], activeLayerId: 'base',
    });
    useEditorStore.getState().setDocument(source);
    const dispose = vi.fn();
    useEditorStore.setState({ resourceBridge: { installLayerPixelsChecked: vi.fn(() => false), disposeLayer: dispose } as unknown as LayerResourceBridge });
    const compositor = compositorWithPixels(1, 1);
    const port = createGeneralImageCanvasPort({
      compositor: () => compositor as never,
      generation: () => 1,
    });
    const controller = new AbortController();
    const capture = await port.capture(controller.signal);
    if (!capture) throw new Error('Expected source capture.');
    const pixels = encodeGeneralImagePixels(1, 1, new Uint8Array(4));
    if (!pixels) throw new Error('Expected candidate pixels.');
    expect(await port.publish({ binding: capture.binding, pixels, name: 'Candidate', form: 'replacement', wholePhotoScope: { taskId: 'canvas-host-test', turnId: 0, grantedBy: 'user-click' }, signal: controller.signal })).toEqual({ status: 'failed' });
    expect(dispose).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('keeps every existing visibility flag for an opaque sparse overlay', async () => {
    const source = createDocument({
      id: 'general-image-overlay', name: 'Source', width: 2, height: 1,
      layers: [
        createRasterLayer({ id: 'visible-base', name: 'Visible', width: 2, height: 1 }),
        { ...createRasterLayer({ id: 'hidden-base', name: 'Hidden', width: 2, height: 1 }), visible: false },
      ], activeLayerId: 'visible-base',
    });
    useEditorStore.getState().setDocument(source);
    useEditorStore.setState({ resourceBridge: { installLayerPixelsChecked: vi.fn(() => true), disposeLayer: vi.fn() } as unknown as LayerResourceBridge });
    const compositor = compositorWithPixels(2, 1, new Uint8Array([10, 20, 30, 255, 40, 50, 60, 255]));
    const port = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 4 });
    const controller = new AbortController();
    const capture = await port.capture(controller.signal);
    if (!capture) throw new Error('Expected source capture.');
    const overlay = encodeGeneralImagePixels(2, 1, new Uint8Array([90, 80, 70, 255, 40, 50, 60, 255]));
    if (!overlay) throw new Error('Expected candidate pixels.');
    expect(await port.publish({ binding: capture.binding, pixels: overlay, name: 'Overlay', form: 'overlay', wholePhotoScope: { taskId: 'canvas-host-test', turnId: 0, grantedBy: 'user-click' }, signal: controller.signal })).toMatchObject({ status: 'published', form: 'overlay' });
    const layers = useEditorStore.getState().document?.layers ?? [];
    expect(layers.find(layer => layer.id === 'visible-base')?.visible).toBe(true);
    expect(layers.find(layer => layer.id === 'hidden-base')?.visible).toBe(false);
  });

  it('refuses a transparent replacement masquerading as an overlay', async () => {
    const source = createDocument({
      id: 'general-image-overlay-alpha', name: 'Source', width: 1, height: 1,
      layers: [createRasterLayer({ id: 'base', name: 'Base', width: 1, height: 1 })], activeLayerId: 'base',
    });
    useEditorStore.getState().setDocument(source);
    const install = vi.fn(() => true);
    useEditorStore.setState({ resourceBridge: { installLayerPixelsChecked: install, disposeLayer: vi.fn() } as unknown as LayerResourceBridge });
    const compositor = compositorWithPixels(1, 1, new Uint8Array([10, 20, 30, 255]));
    const port = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 5 });
    const controller = new AbortController();
    const capture = await port.capture(controller.signal);
    if (!capture) throw new Error('Expected source capture.');
    const candidate = encodeGeneralImagePixels(1, 1, new Uint8Array([10, 20, 30, 128]));
    if (!candidate) throw new Error('Expected candidate pixels.');
    expect(await port.publish({ binding: capture.binding, pixels: candidate, name: 'Invalid overlay', form: 'overlay', signal: controller.signal })).toEqual({ status: 'invalid' });
    expect(install).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('quarantines a committed layer when a synchronous subscriber swaps the bridge', async () => {
    const source = createDocument({
      id: 'general-image-subscriber-drift', name: 'Source', width: 1, height: 1,
      layers: [createRasterLayer({ id: 'base', name: 'Base', width: 1, height: 1 })], activeLayerId: 'base',
    });
    useEditorStore.getState().setDocument(source);
    const dispose = vi.fn();
    const bridge = { installLayerPixelsChecked: vi.fn(() => true), disposeLayer: dispose } as unknown as LayerResourceBridge;
    useEditorStore.setState({ resourceBridge: bridge });
    const compositor = compositorWithPixels(1, 1, new Uint8Array([20, 30, 40, 255]));
    const port = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 6 });
    const controller = new AbortController();
    const capture = await port.capture(controller.signal);
    if (!capture) throw new Error('Expected source capture.');
    let swapped = false;
    const stop = useEditorStore.subscribe((state) => {
      if (!swapped && state.document?.layers.length === 2) {
        swapped = true;
        useEditorStore.setState({ resourceBridge: { installLayerPixelsChecked: vi.fn(() => true), disposeLayer: vi.fn() } as unknown as LayerResourceBridge });
      }
    });
    const candidate = encodeGeneralImagePixels(1, 1, new Uint8Array([80, 90, 100, 255]));
    if (!candidate) throw new Error('Expected candidate pixels.');
    expect(await port.publish({ binding: capture.binding, pixels: candidate, name: 'Drift', form: 'replacement', wholePhotoScope: { taskId: 'canvas-host-test', turnId: 0, grantedBy: 'user-click' }, signal: controller.signal })).toEqual({ status: 'uncertain' });
    stop();
    expect(dispose).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document?.layers).toHaveLength(2);
  });

  it('quarantines a committed layer when subscriber-visible resource witnesses change', async () => {
    const source = createDocument({
      id: 'general-image-resource-drift', name: 'Source', width: 1, height: 1,
      layers: [createRasterLayer({ id: 'base', name: 'Base', width: 1, height: 1 })], activeLayerId: 'base',
    });
    useEditorStore.getState().setDocument(source);
    const dispose = vi.fn();
    useEditorStore.setState({ resourceBridge: { installLayerPixelsChecked: vi.fn(() => true), disposeLayer: dispose } as unknown as LayerResourceBridge });
    let sourceWitnessCurrent = true;
    let layerWitnessCurrent = true;
    const sourceWitness = Object.freeze(Object.create(null));
    const layerWitness = Object.freeze(Object.create(null));
    const compositor = {
      readCompositePixelsSrgb: () => ({ width: 1, height: 1, data: new Uint8Array([20, 30, 40, 255]) }),
      captureDocumentResourceWitness: vi.fn(() => sourceWitness),
      documentResourceWitnessMatches: vi.fn(() => sourceWitnessCurrent),
      captureLayerResourceWitness: vi.fn(() => layerWitness),
      layerResourceWitnessMatches: vi.fn(() => layerWitnessCurrent),
    };
    const port = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 10 });
    const controller = new AbortController();
    const capture = await port.capture(controller.signal);
    if (!capture) throw new Error('Expected source capture.');
    let mutated = false;
    const stop = useEditorStore.subscribe((state) => {
      if (!mutated && state.document?.layers.length === 2) {
        mutated = true;
        sourceWitnessCurrent = false;
        layerWitnessCurrent = false;
      }
    });
    const candidate = encodeGeneralImagePixels(1, 1, new Uint8Array([80, 90, 100, 255]));
    if (!candidate) throw new Error('Expected candidate pixels.');
    expect(await port.publish({ binding: capture.binding, pixels: candidate, name: 'Witness drift', form: 'replacement', wholePhotoScope: { taskId: 'canvas-host-test', turnId: 0, grantedBy: 'user-click' }, signal: controller.signal })).toEqual({ status: 'uncertain' });
    stop();
    expect(dispose).not.toHaveBeenCalled();
    expect(compositor.documentResourceWitnessMatches).toHaveBeenCalled();
    expect(compositor.layerResourceWitnessMatches).toHaveBeenCalled();
  });

  it('refuses byte growth before the checked installer can allocate a layer', async () => {
    const source = createDocument({
      id: 'general-image-admission', name: 'Source', width: 1, height: 1,
      layers: [createRasterLayer({ id: 'base', name: 'Base', width: 1, height: 1 })], activeLayerId: 'base',
    });
    useEditorStore.getState().setDocument(source);
    const install = vi.fn(() => true);
    useEditorStore.setState({
      resourceBridge: { installLayerPixelsChecked: install, disposeLayer: vi.fn() } as unknown as LayerResourceBridge,
      history: { ...useEditorStore.getState().history, estimatedMemoryBytes: Number.MAX_SAFE_INTEGER },
    });
    const compositor = compositorWithPixels(1, 1, new Uint8Array([1, 2, 3, 255]));
    const port = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 7 });
    const controller = new AbortController();
    const capture = await port.capture(controller.signal);
    if (!capture) throw new Error('Expected source capture.');
    const candidate = encodeGeneralImagePixels(1, 1, new Uint8Array([4, 5, 6, 255]));
    if (!candidate) throw new Error('Expected candidate pixels.');
    expect(await port.publish({ binding: capture.binding, pixels: candidate, name: 'Admission', form: 'replacement', wholePhotoScope: { taskId: 'canvas-host-test', turnId: 0, grantedBy: 'user-click' }, signal: controller.signal })).toEqual({ status: 'failed' });
    expect(install).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('rejects an installer that replaces the same-id source before commit', async () => {
    const source = createDocument({
      id: 'general-image-install-aba', name: 'Source', width: 1, height: 1,
      layers: [createRasterLayer({ id: 'base', name: 'Base', width: 1, height: 1 })], activeLayerId: 'base',
    });
    useEditorStore.getState().setDocument(source);
    const dispose = vi.fn();
    const install = vi.fn(() => { useEditorStore.setState({ document: { ...source } }); return true; });
    useEditorStore.setState({ resourceBridge: { installLayerPixelsChecked: install, disposeLayer: dispose } as unknown as LayerResourceBridge });
    const compositor = compositorWithPixels(1, 1, new Uint8Array([1, 2, 3, 255]));
    const port = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 8 });
    const controller = new AbortController();
    const capture = await port.capture(controller.signal);
    if (!capture) throw new Error('Expected source capture.');
    const candidate = encodeGeneralImagePixels(1, 1, new Uint8Array([4, 5, 6, 255]));
    if (!candidate) throw new Error('Expected candidate pixels.');
    expect(await port.publish({ binding: capture.binding, pixels: candidate, name: 'ABA', form: 'replacement', wholePhotoScope: { taskId: 'canvas-host-test', turnId: 0, grantedBy: 'user-click' }, signal: controller.signal })).toEqual({ status: 'stale' });
    expect(dispose).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('rejects a compositor read that replaces the same-id source before capture returns', async () => {
    const source = createDocument({
      id: 'general-image-read-aba', name: 'Source', width: 1, height: 1,
      layers: [createRasterLayer({ id: 'base', name: 'Base', width: 1, height: 1 })], activeLayerId: 'base',
    });
    useEditorStore.getState().setDocument(source);
    useEditorStore.setState({ resourceBridge: { installLayerPixelsChecked: vi.fn(() => true), disposeLayer: vi.fn() } as unknown as LayerResourceBridge });
    const compositor = compositorWithPixels(1, 1, new Uint8Array([1, 2, 3, 255]));
    compositor.readCompositePixelsSrgb = () => {
      useEditorStore.setState({ document: { ...source } });
      return { width: 1, height: 1, data: new Uint8Array([1, 2, 3, 255]) };
    };
    const port = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 11 });
    expect(await port.capture(new AbortController().signal)).toBeNull();
  });

  it('rejects a compositor replacement during readback even when source fields stay unchanged', async () => {
    const source = createDocument({
      id: 'general-image-compositor-swap', name: 'Source', width: 1, height: 1,
      layers: [createRasterLayer({ id: 'base', name: 'Base', width: 1, height: 1 })], activeLayerId: 'base',
    });
    useEditorStore.getState().setDocument(source);
    useEditorStore.setState({ resourceBridge: { installLayerPixelsChecked: vi.fn(() => true), disposeLayer: vi.fn() } as unknown as LayerResourceBridge });
    const original = compositorWithPixels(1, 1, new Uint8Array([1, 2, 3, 255]));
    const replacement = compositorWithPixels(1, 1, new Uint8Array([1, 2, 3, 255]));
    let current = original;
    original.readCompositePixelsSrgb = () => {
      current = replacement;
      return { width: 1, height: 1, data: new Uint8Array([1, 2, 3, 255]) };
    };
    const port = createGeneralImageCanvasPort({ compositor: () => current as never, generation: () => 12 });
    expect(await port.capture(new AbortController().signal)).toBeNull();
  });

  it('retains a command that commits before a subscriber replaces the live document and throws', async () => {
    const source = createDocument({
      id: 'general-image-throw-after-commit', name: 'Source', width: 1, height: 1,
      layers: [createRasterLayer({ id: 'base', name: 'Base', width: 1, height: 1 })], activeLayerId: 'base',
    });
    useEditorStore.getState().setDocument(source);
    const dispose = vi.fn();
    useEditorStore.setState({ resourceBridge: { installLayerPixelsChecked: vi.fn(() => true), disposeLayer: dispose } as unknown as LayerResourceBridge });
    const compositor = compositorWithPixels(1, 1, new Uint8Array([1, 2, 3, 255]));
    const port = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 13 });
    const controller = new AbortController();
    const capture = await port.capture(controller.signal);
    if (!capture) throw new Error('Expected source capture.');
    let thrown = false;
    const stop = useEditorStore.subscribe((state) => {
      if (!thrown && state.document?.layers.length === 2) {
        thrown = true;
        useEditorStore.setState({ document: source });
        throw new Error('Subscriber failure after command publication.');
      }
    });
    const candidate = encodeGeneralImagePixels(1, 1, new Uint8Array([4, 5, 6, 255]));
    if (!candidate) throw new Error('Expected candidate pixels.');
    expect(await port.publish({ binding: capture.binding, pixels: candidate, name: 'Throw', form: 'replacement', wholePhotoScope: { taskId: 'canvas-host-test', turnId: 0, grantedBy: 'user-click' }, signal: controller.signal })).toEqual({ status: 'uncertain' });
    stop();
    expect(dispose).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  });

  it('issues fresh source keys across sequential native keeps and restores both commands', async () => {
    const source = createDocument({
      id: 'general-image-sequential', name: 'Source', width: 1, height: 1,
      layers: [createRasterLayer({ id: 'base', name: 'Base', width: 1, height: 1 })], activeLayerId: 'base',
    });
    useEditorStore.getState().setDocument(source);
    const install = vi.fn(() => true);
    useEditorStore.setState({ resourceBridge: { installLayerPixelsChecked: install, disposeLayer: vi.fn() } as unknown as LayerResourceBridge });
    const compositor = compositorWithPixels(1, 1, new Uint8Array([1, 2, 3, 255]));
    const port = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 9 });
    const controller = new AbortController();
    const first = await port.capture(controller.signal);
    if (!first) throw new Error('Expected first capture.');
    const firstPixels = encodeGeneralImagePixels(1, 1, new Uint8Array([10, 20, 30, 255]));
    if (!firstPixels) throw new Error('Expected first candidate.');
    const wholePhotoScope = { taskId: 'canvas-host-test', turnId: 0, grantedBy: 'user-click' as const };
    const firstPublication = await port.publish({ binding: first.binding, pixels: firstPixels, name: 'First', form: 'replacement', wholePhotoScope, signal: controller.signal });
    if (firstPublication.status !== 'published') throw new Error('Expected first publication.');
    const second = await port.capture(controller.signal);
    if (!second) throw new Error('Expected second capture.');
    expect(second.sourceKey).toBe(firstPublication.sourceKey);
    expect(second.sourceKey).not.toBe(first.sourceKey);
    const secondPixels = encodeGeneralImagePixels(1, 1, new Uint8Array([40, 50, 60, 255]));
    if (!secondPixels) throw new Error('Expected second candidate.');
    expect(await port.publish({ binding: second.binding, pixels: secondPixels, name: 'Second', form: 'replacement', wholePhotoScope, signal: controller.signal })).toMatchObject({ status: 'published' });
    useEditorStore.getState().undo(); useEditorStore.getState().undo();
    expect(useEditorStore.getState().document?.layers).toHaveLength(1);
    useEditorStore.getState().redo(); useEditorStore.getState().redo();
    expect(useEditorStore.getState().document?.layers).toHaveLength(3);
  });

  it('records plain Ask history labels, adjustment icons, and user-facing tooltip titles on Keep', async () => {
    const source = createDocument({
      id: 'general-image-history-labels', name: 'Source', width: 1, height: 1,
      layers: [createRasterLayer({ id: 'base', name: 'Base', width: 1, height: 1 })], activeLayerId: 'base',
    });
    useEditorStore.getState().setDocument(source);
    useEditorStore.setState({
      resourceBridge: {
        installLayerPixelsChecked: vi.fn(() => true),
        disposeLayer: vi.fn(),
        createMask: vi.fn(),
        uploadMask: vi.fn(),
      } as unknown as LayerResourceBridge,
    });
    const compositor = compositorWithPixels(1, 1, new Uint8Array([10, 20, 30, 255]));
    const port = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 41 });
    const signal = new AbortController().signal;
    const wholePhotoScope = { taskId: 'history-label-test', turnId: 0, grantedBy: 'user-click' as const };

    const firstCapture = await port.capture(signal);
    if (!firstCapture) throw new Error('Expected first capture.');
    const firstPixels = encodeGeneralImagePixels(1, 1, new Uint8Array([40, 50, 60, 255]))!;
    await expect(port.publish({
      binding: firstCapture.binding,
      pixels: firstPixels,
      name: 'Remove the power cord',
      form: 'replacement',
      wholePhotoScope,
      signal,
    })).resolves.toMatchObject({ status: 'published' });

    const firstCmd = useEditorStore.getState().history.undoStack.at(-1)!;
    expect(firstCmd.label).toBe(GENERAL_IMAGE_KEEP_HISTORY_LABEL);
    expect(historyIconForCommand(firstCmd)).toBe('adjustment');
    expect(historyCommandTitle(firstCmd)).toBe('Ask: Remove the power cord');

    const secondCapture = await port.capture(signal);
    if (!secondCapture) throw new Error('Expected second capture.');
    const secondPixels = encodeGeneralImagePixels(1, 1, new Uint8Array([70, 80, 90, 255]))!;
    await expect(port.publish({
      binding: secondCapture.binding,
      pixels: secondPixels,
      name: 'General image step 1',
      form: 'replacement',
      wholePhotoScope,
      signal,
    })).resolves.toMatchObject({ status: 'published' });

    const secondCmd = useEditorStore.getState().history.undoStack.at(-1)!;
    expect(secondCmd.label).toBe(GENERAL_IMAGE_KEEP_HISTORY_LABEL);
    expect(historyCommandTitle(secondCmd)).toBeUndefined();

    const thirdCapture = await port.capture(signal);
    if (!thirdCapture || !port.stageComposition || !port.publishComposition) {
      throw new Error('Expected composition-capable capture.');
    }
    const plan: GeneralImageCompositionPlan = {
      kind: 'masked-adjustment',
      regionId: 'subject',
      adjustment: 'brightness-contrast',
      values: { brightness: 0.1, contrast: 0.05 },
      name: 'Balanced subject',
    };
    const staged = await port.stageComposition({
      binding: thirdCapture.binding,
      source: thirdCapture.asset,
      plan,
      regions: [await sourceBoundRegion(thirdCapture.asset, [255])],
      protectionMask: null,
      wholePhotoScope,
      signal,
    });
    if (!staged || !('stagedId' in staged)) throw new Error('Expected staged composition.');
    await expect(port.publishComposition({ stagedId: staged.stagedId, signal })).resolves.toMatchObject({ status: 'published' });

    const thirdCmd = useEditorStore.getState().history.undoStack.at(-1)!;
    expect(thirdCmd.label).toBe(GENERAL_IMAGE_COMPOSITION_KEEP_HISTORY_LABEL);
    expect(historyIconForCommand(thirdCmd)).toBe('adjustment');
    expect(historyCommandTitle(thirdCmd)).toBe('Ask: Balanced subject');
  });
});
