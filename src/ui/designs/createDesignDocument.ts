import { layOutDesign, type DesignCopySpec, type DesignSizePreset, type DesignSpec, type LaidOutDesign } from '@/lib/design/designCatalog';
import { recolorDesignLayers, type DesignPalette } from '@/lib/design/designColorSets';
import { newDesignRoleLayerId } from '@/lib/design/designLayerRoles';
import { admitDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { decodeImageInWorker } from '@/lib/image/decodeWorkerClient';
import { probeImageDimensionsFast } from '@/lib/image/fastHeaderProbe';
import { coveringPlacement, newPhotoFrameShapeId } from '@/lib/layer/photoFrame';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { planNewPointTextLayerV1 } from '@/lib/text/pointTextSourcePlan';
import { drawnOnPhoto, planNewShapeLayer } from '@/lib/vector/shapeSourcePlan';
import { renderVectorToPixels } from '@/lib/vector/vector';
import { createDocument } from '@/model/Document';
import { createId, createRasterLayer, layerSourceSize, type Layer } from '@/model/Layer';
import type { RectShape } from '@/model/Selection';
import { createVectorFill, createVectorStroke, validateVectorContent } from '@/model/VectorContent';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { createSourceLayerPixels } from '@/state/sourceLayerPixels';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { collagePhotoSize } from '@/ui/dialogs/collagePhotoFit';
import { preparePhotoFile } from '@/ui/dialogs/multiPhotoDocument';
import { readDesignSamplePhotoBlob, readPhotoColorSet } from './designSamplePhotos';

export interface CreateDesignDocumentRequest {
  readonly actions: CanvasActions; readonly design: DesignSpec; readonly size: DesignSizePreset; readonly palette: DesignPalette;
  readonly syncPhotoColorSet?: boolean; readonly photos?: Readonly<Record<number, { readonly file: Blob; readonly name: string } | undefined>>;
  readonly copyOverride?: Partial<DesignCopySpec>; readonly signal?: AbortSignal;
  readonly onBeforeCreateTab?: () => void; readonly onProgress?: (fraction: number, step: string) => void;
}
interface DecodedPhoto { readonly width: number; readonly height: number; readonly pixels: Uint8Array; readonly layer: Layer }

const STRIP_ROWS = 128;
const checkAbort = (s?: AbortSignal) => { if (s?.aborted) throw new DOMException('Aborted', 'AbortError'); };
const yieldToMain = () => new Promise<void>((r) => { setTimeout(r, 0); });

async function readBitmapPixels(source: CanvasImageSource, width: number, height: number, signal?: AbortSignal): Promise<Uint8Array> {
  const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(width, height) : Object.assign(document.createElement('canvas'), { width, height });
  const ctx = canvas.getContext('2d', { colorSpace: 'srgb', alpha: true, willReadFrequently: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!ctx) throw new Error('Could not prepare photo pixels.');
  ctx.drawImage(source, 0, 0, width, height);
  await yieldToMain();
  const pixels = new Uint8Array(width * height * 4);
  for (let y = 0, t0 = performance.now(); y < height; y += STRIP_ROWS) {
    checkAbort(signal);
    const bandH = Math.min(STRIP_ROWS, height - y);
    pixels.set(ctx.getImageData(0, y, width, bandH).data, y * width * 4);
    if (y + bandH < height && performance.now() - t0 >= 6) { await yieldToMain(); t0 = performance.now(); }
  }
  return pixels;
}

function fitPhotoDimensions(naturalW: number, naturalH: number, frameBox: RectShape, maxEdge: number) {
  const fit = collagePhotoSize({ w: naturalW, h: naturalH }, { w: frameBox.w, h: frameBox.h });
  const scale = Math.min(1, Math.max(1, maxEdge) / Math.max(1, fit.w, fit.h));
  return { width: Math.max(1, Math.round(fit.w * scale)), height: Math.max(1, Math.round(fit.h * scale)) };
}

async function decodePhotoForFrame(blob: Blob, name: string, frameBox: RectShape, maxEdge: number, signal?: AbortSignal): Promise<DecodedPhoto> {
  checkAbort(signal);
  const { file: ready } = await preparePhotoFile(blob instanceof File ? blob : new File([blob], name, { type: blob.type || 'image/jpeg' }), signal ?? new AbortController().signal);
  checkAbort(signal);

  const probed = await probeImageDimensionsFast(ready);
  checkAbort(signal);
  if (probed && probed.width > 0 && probed.height > 0) {
    const { width, height } = fitPhotoDimensions(probed.width, probed.height, frameBox, maxEdge);
    const workerSurface = await decodeImageInWorker({ file: ready, width, height, resized: width !== probed.width || height !== probed.height, preview: false }).catch(() => null);
    checkAbort(signal);
    if (workerSurface) {
      const bitmap = 'close' in workerSurface.bitmap && typeof workerSurface.bitmap.close === 'function' ? workerSurface.bitmap : null;
      try {
        const pixels = workerSurface.pixels?.data ?? await readBitmapPixels(workerSurface.bitmap as CanvasImageSource, width, height, signal);
        const p = coveringPlacement({ w: width, h: height }, frameBox);
        return { width, height, pixels, layer: { ...createRasterLayer({ name: name.replace(/\.[^.]+$/u, ''), width, height }), clipToBelow: true, offset: p.offset, size: p.size, sourceSize: { w: width, h: height } } };
      } finally { bitmap?.close(); }
    }
  }

  const decoded = await createImageBitmap(ready, { imageOrientation: 'from-image' });
  let sized: ImageBitmap = decoded;
  try {
    checkAbort(signal);
    const { width, height } = fitPhotoDimensions(decoded.width, decoded.height, frameBox, maxEdge);
    if (width !== decoded.width || height !== decoded.height) sized = await createImageBitmap(decoded, { resizeWidth: width, resizeHeight: height, resizeQuality: 'high' });
    checkAbort(signal);
    const pixels = await readBitmapPixels(sized, width, height, signal);
    const p = coveringPlacement({ w: width, h: height }, frameBox);
    return { width, height, pixels, layer: { ...createRasterLayer({ name: name.replace(/\.[^.]+$/u, ''), width, height }), clipToBelow: true, offset: p.offset, size: p.size, sourceSize: { w: width, h: height } } };
  } finally { if (sized !== decoded) sized.close(); decoded.close(); }
}

function assembleDesignLayers(laid: LaidOutDesign, palette: DesignPalette, photoLayers: readonly Layer[], maxEdge: number) {
  const layers: Layer[] = [], textLayers: Layer[] = [];
  for (const e of laid.shapes) {
    const v = validateVectorContent({ shapes: [{ ...e.shape, id: createId('design-shape') }] });
    if (v) layers.push(planNewShapeLayer(createRasterLayer({ id: newDesignRoleLayerId(e.role), name: e.name, width: laid.width, height: laid.height }), v, maxEdge));
  }
  laid.frames.forEach((f, i) => {
    const v = validateVectorContent({ shapes: [{ id: newPhotoFrameShapeId(), path: f.path, fill: createVectorFill({ color: palette.frame, enabled: true }), stroke: createVectorStroke({ enabled: false }) }] });
    if (v) layers.push(planNewShapeLayer(createRasterLayer({ id: newDesignRoleLayerId('frame'), name: f.name, width: laid.width, height: laid.height }), v, maxEdge));
    if (photoLayers[i]) layers.push(photoLayers[i]!);
  });
  for (const e of laid.texts) {
    const p = planNewPointTextLayerV1({ ...createRasterLayer({ id: newDesignRoleLayerId(e.role), name: e.name, width: laid.width, height: laid.height }), text: e.text });
    layers.push(p); textLayers.push(p);
  }
  return { layers, activeLayer: textLayers.find((l) => l.name === 'Title') ?? textLayers[0] ?? layers.at(-1) };
}

/** Creates a live-layered Document from a design spec and opens it in a fresh tab with full rollback on error/cancel. */
export async function createDesignDocument({ actions, copyOverride, design, onBeforeCreateTab, onProgress, palette, photos, signal, size, syncPhotoColorSet = false }: CreateDesignDocumentRequest): Promise<boolean> {
  if (signal?.aborted) return false;
  onProgress?.(0.05, 'Preparing design…');
  await actions.ensureRendererReady?.();
  if (signal?.aborted) return false;

  const laid = layOutDesign(design, size, palette, copyOverride), maxEdge = useEditorStore.getState().resourceBridge?.maxTextureSize ?? 8192;
  const decodedPhotos: DecodedPhoto[] = [];
  for (let i = 0; i < laid.frames.length; i += 1) {
    const f = laid.frames[i]!;
    if (signal?.aborted) return false;
    onProgress?.(0.08 + (i / laid.frames.length) * 0.44, laid.frames.length > 1 ? `Preparing photo ${(i + 1).toString()} of ${laid.frames.length.toString()}…` : 'Preparing photo…');
    const custom = photos?.[f.index], src = custom ? { blob: custom.file, name: custom.name } : await readDesignSamplePhotoBlob(f.sampleKey);
    decodedPhotos.push(await decodePhotoForFrame(src.blob, src.name, f.box, maxEdge, signal));
  }
  if (signal?.aborted) return false;

  const photoLayers = decodedPhotos.map((e) => e.layer), built = assembleDesignLayers(laid, palette, photoLayers, maxEdge);
  const predictedDoc = createDocument({ name: design.name, width: laid.width, height: laid.height, dpi: laid.dpi, layers: built.layers, activeLayerId: built.activeLayer?.id ?? null });
  const admission = admitDocumentByteGrowth({ beforeDocument: null, afterDocument: predictedDoc, historyBytes: 0 });
  if (!admission.admitted) throw new Error(admission.refusal.message);

  onProgress?.(0.54, 'Opening canvas…');
  const hubWasOpen = useEditorStore.getState().hubOpen, beforeDocId = useEditorStore.getState().document?.id ?? null, beforeTabId = useDocumentTabsStore.getState().activeTabId;
  onBeforeCreateTab?.();
  await actions.createNewDocument({ width: 1, height: 1, dpi: 72, fill: 'transparent' });
  const placeholderDoc = useEditorStore.getState().document, createdTabId = useDocumentTabsStore.getState().activeTabId;
  if (!placeholderDoc || placeholderDoc.id === beforeDocId) return false;
  const createdFreshTab = createdTabId !== null && createdTabId !== beforeTabId, placeholderIds = placeholderDoc.layers.map((l) => l.id), allocatedIds: string[] = [];

  try {
    const bridge = useEditorStore.getState().resourceBridge;
    if (!bridge) throw new Error('The renderer is not ready yet.');
    checkAbort(signal);
    for (let i = 0; i < decodedPhotos.length; i += 1) {
      checkAbort(signal);
      const { height, layer, pixels, width } = decodedPhotos[i]!, base = 0.56 + (i / decodedPhotos.length) * 0.28, span = 0.28 / decodedPhotos.length;
      const step = decodedPhotos.length > 1 ? `Adding photo ${(i + 1).toString()} of ${decodedPhotos.length.toString()}…` : 'Adding photo…';
      onProgress?.(base, step);
      const ok = bridge.installLayerPixelsCheckedAsync ? await bridge.installLayerPixelsCheckedAsync(layer, width, height, pixels, { signal, stripRows: STRIP_ROWS, onProgress: (f) => onProgress?.(base + f * span, step) }) : bridge.installLayerPixelsChecked?.(layer, width, height, pixels) === true;
      checkAbort(signal);
      if (!ok) throw new Error('Could not upload photo pixels.');
      allocatedIds.push(layer.id);
    }
    let layers = built.layers;
    if (syncPhotoColorSet && photoLayers[0] && actions.photoLayouts?.readPicture) {
      const thumbUrl = await actions.photoLayouts.readPicture(photoLayers[0], 128); checkAbort(signal);
      if (thumbUrl) { const recolored = recolorDesignLayers(predictedDoc, (await readPhotoColorSet(thumbUrl)).palette); checkAbort(signal); layers = layers.map((l) => recolored.get(l.id) ?? l); }
    }
    onProgress?.(0.84, 'Drawing shapes and type…');
    const sourcePixels = createSourceLayerPixels(() => useEditorStore.getState().resourceBridge), drawLayers = layers.filter((l) => l.vector || l.text);
    for (let i = 0; i < drawLayers.length; i += 1) {
      checkAbort(signal);
      const layer = drawLayers[i]!;
      if (layer.vector && bridge.installLayerPixelsCheckedAsync) {
        const { h, w } = layerSourceSize(layer);
        const rendered = drawnOnPhoto(renderVectorToPixels, layer)(layer.vector, w, h);
        await yieldToMain();
        checkAbort(signal);
        const ok = await bridge.installLayerPixelsCheckedAsync(layer, w, h, new Uint8Array(rendered.buffer, rendered.byteOffset, rendered.byteLength), { signal, stripRows: STRIP_ROWS });
        checkAbort(signal);
        if (!ok) throw new Error('Could not draw design shape.');
        allocatedIds.push(layer.id);
      } else {
        bridge.createLayer(layer); allocatedIds.push(layer.id);
        if (layer.vector) sourcePixels.renderVectorLayerPixels(layer);
        else if (layer.text) sourcePixels.renderTextLayerPixels(layer);
      }
      onProgress?.(0.84 + ((i + 1) / Math.max(1, drawLayers.length)) * 0.14, 'Drawing shapes and type…');
      if (i + 1 < drawLayers.length) await yieldToMain();
    }
    checkAbort(signal);
    useEditorStore.getState().setDocument({ ...placeholderDoc, name: design.name, width: laid.width, height: laid.height, dpi: laid.dpi, layers, activeLayerId: built.activeLayer?.id ?? null, revision: placeholderDoc.revision + 1 }, { dirty: false });
    for (const oldId of placeholderIds) try { bridge.disposeLayer(oldId); } catch { /* gone */ }
    const tabs = useDocumentTabsStore.getState();
    if (tabs.activeTabId) tabs.publish(tabs.tabs.map((t) => (t.id === tabs.activeTabId ? { ...t, title: design.name, displayTitle: design.name } : t)), tabs.activeTabId);
    const ask = useAgentWorkspaceStore.getState();
    if (ask.open && ask.surface === 'ask' && !ask.liveRunGuard && !ask.editorPanelsVisible) useAgentWorkspaceStore.setState({ editorPanelsVisible: true });
    actions.fitToWindow(); useEditorStore.getState().setActiveTool('move'); onProgress?.(1, 'Ready');
    return true;
  } catch (error) {
    const live = useEditorStore.getState().resourceBridge;
    for (const id of allocatedIds) try { live?.disposeLayer(id); } catch { /* cleanup */ }
    if (createdFreshTab && createdTabId) { try { await actions.closeDocumentTab(createdTabId); } catch { /* cleanup */ } }
    else { for (const id of placeholderIds) try { live?.disposeLayer(id); } catch { /* cleanup */ } try { useEditorStore.getState().setDocument(null); } catch { /* cleanup */ } }
    if (hubWasOpen) try { useEditorStore.getState().setHubOpen(true); } catch { /* cleanup */ }
    if (error instanceof DOMException && error.name === 'AbortError') return false;
    throw error;
  }
}
