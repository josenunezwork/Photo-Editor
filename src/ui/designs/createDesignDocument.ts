import { layOutDesign, type DesignCopySpec, type DesignSizePreset, type DesignSpec, type LaidOutDesign } from '@/lib/design/designCatalog';
import type { DesignPalette } from '@/lib/design/designColorSets';
import { newDesignRoleLayerId } from '@/lib/design/designLayerRoles';
import { admitDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { decodeImageInWorker, unpackDecodedImageSurface } from '@/lib/image/decodeWorkerClient';
import { probeImageDimensionsFast } from '@/lib/image/fastHeaderProbe';
import { toBrowserDecodableImageFile } from '@/lib/image/foreignImageFormat';
import { isTiffSignature } from '@/lib/image/openableImageFile';
import { coveringPlacement, newPhotoFrameShapeId } from '@/lib/layer/photoFrame';
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import { planNewPointTextLayerV1 } from '@/lib/text/pointTextSourcePlan';
import { renderTextToPixels } from '@/lib/text/text';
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

import { readDesignSamplePhotoBlob, readPhotoColorSetFromUrl } from './designSamplePhotos';

export interface DesignPhotoReplacement {
  readonly file: Blob;
  readonly name: string;
}

export interface CreateDesignDocumentRequest {
  readonly actions: CanvasActions;
  readonly design: DesignSpec;
  readonly size: DesignSizePreset;
  readonly palette: DesignPalette;
  /** When true, resolves `From Photo` from the uploaded photo's GPU thumbnail so canvas & bar match identically. */
  readonly syncPhotoColorSet?: boolean;
  readonly photos?: Readonly<Record<number, DesignPhotoReplacement | undefined>>;
  readonly copyOverride?: Partial<DesignCopySpec>;
  readonly signal?: AbortSignal;
  readonly onBeforeCreateTab?: () => void;
  readonly onProgress?: (fraction: number, step: string) => void;
}

interface DecodedFramePhoto {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8Array;
  readonly name: string;
}

const STRIP_ROWS = 256;

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
}

/** Yields back to the browser so a paint frame (and progress UI / Cancel input) can flush cleanly. */
function yieldToMain(): Promise<void> {
  if (typeof requestAnimationFrame !== 'function') {
    return new Promise((resolve) => { setTimeout(resolve, 0); });
  }
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    const timer = setTimeout(done, 16);
    requestAnimationFrame(() => {
      clearTimeout(timer);
      done();
    });
  });
}

function clampToMaxEdge(width: number, height: number, maxEdge: number): { readonly w: number; readonly h: number } {
  const safeMax = Math.max(1, maxEdge);
  const scale = Math.min(1, safeMax / Math.max(1, width, height));
  return {
    w: Math.max(1, Math.min(safeMax, Math.round(width * scale))),
    h: Math.max(1, Math.min(safeMax, Math.round(height * scale))),
  };
}

/**
 * Reads straight sRGB RGBA pixels from an already-sized bitmap in 256-row strips with event-loop yields
 * so large images never lock the main thread.
 */
async function extractBitmapPixelsYielding(
  source: TexImageSource,
  width: number,
  height: number,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  throwIfAborted(signal);
  const canvas = typeof OffscreenCanvas !== 'undefined'
    ? new OffscreenCanvas(width, height)
    : Object.assign(document.createElement('canvas'), { width, height });
  const context = canvas.getContext('2d', { colorSpace: 'srgb', alpha: true, willReadFrequently: true }) as
    | CanvasRenderingContext2D
    | OffscreenCanvasRenderingContext2D
    | null;
  if (!context) throw new Error('Could not prepare photo pixels.');

  try {
    context.drawImage(source as CanvasImageSource, 0, 0, width, height);
  } finally {
    if (typeof ImageBitmap !== 'undefined' && source instanceof ImageBitmap) source.close();
  }
  await yieldToMain();
  throwIfAborted(signal);

  const out = new Uint8Array(width * height * 4);
  const rowBytes = width * 4;
  let sliceStart = performance.now();
  for (let y = 0; y < height; y += STRIP_ROWS) {
    throwIfAborted(signal);
    const bandH = Math.min(STRIP_ROWS, height - y);
    const band = context.getImageData(0, y, width, bandH);
    out.set(band.data, y * rowBytes);
    if (y + bandH < height && performance.now() - sliceStart >= 8) {
      await yieldToMain();
      sliceStart = performance.now();
    }
  }
  return out;
}

/**
 * Decodes and resizes any supported photo format (JPEG, PNG, WebP, AVIF, TIFF, CMYK TIFF, HEIC/HEIF/HIF,
 * EXIF-oriented photos) off the main thread through the app's worker decoder and `collagePhotoSize`.
 */
async function decodePhotoForFrame(
  blob: Blob,
  name: string,
  frameBox: RectShape,
  maxTextureSize: number,
  signal?: AbortSignal,
): Promise<DecodedFramePhoto> {
  throwIfAborted(signal);
  const rawFile = blob instanceof File ? blob : new File([blob], name, { type: blob.type || 'image/jpeg' });
  const browserFile = await toBrowserDecodableImageFile(rawFile, { systemImage: getPlatformHost().image });
  throwIfAborted(signal);

  const head = browserFile.size >= 4 ? new Uint8Array(await browserFile.slice(0, 4).arrayBuffer()) : new Uint8Array();
  throwIfAborted(signal);
  const tiff = isTiffSignature(head);
  let bytes: Uint8Array | undefined;
  let natural = await probeImageDimensionsFast(browserFile);
  throwIfAborted(signal);

  if (!natural && tiff) {
    bytes = new Uint8Array(await browserFile.arrayBuffer());
    throwIfAborted(signal);
    const { readTiffDimensions } = await import('@/lib/image/tiffDecoder');
    natural = readTiffDimensions(bytes);
  }
  if (!natural && typeof createImageBitmap === 'function') {
    const probeBitmap = await createImageBitmap(browserFile, { imageOrientation: 'from-image' });
    natural = { width: probeBitmap.width, height: probeBitmap.height };
    probeBitmap.close();
  }
  if (!natural || natural.width <= 0 || natural.height <= 0) {
    throw new Error(`Could not read “${name}”.`);
  }

  const fitted = collagePhotoSize({ w: natural.width, h: natural.height }, { w: frameBox.w, h: frameBox.h });
  const target = clampToMaxEdge(fitted.w, fitted.h, maxTextureSize);
  const resized = target.w !== natural.width || target.h !== natural.height;
  const request = {
    file: browserFile,
    width: target.w,
    height: target.h,
    resized,
    preview: false,
    ...(bytes ? { bytes } : {}),
  };

  let surface = await decodeImageInWorker(request);
  throwIfAborted(signal);
  if (!surface) {
    const { decodeImageSurface } = await import('@/lib/image/decodeImageSurface');
    surface = unpackDecodedImageSurface(await decodeImageSurface(request, bytes));
    throwIfAborted(signal);
  }

  if (surface.pixels) {
    return {
      width: surface.pixels.width,
      height: surface.pixels.height,
      pixels: surface.pixels.data,
      name,
    };
  }
  const pixels = await extractBitmapPixelsYielding(surface.bitmap, target.w, target.h, signal);
  return { width: target.w, height: target.h, pixels, name };
}

function buildPhotoLayers(
  laid: LaidOutDesign,
  decodedPhotos: readonly DecodedFramePhoto[],
): readonly { readonly frameIndex: number; readonly layer: Layer; readonly photo: DecodedFramePhoto }[] {
  const uploads: Array<{ readonly frameIndex: number; readonly layer: Layer; readonly photo: DecodedFramePhoto }> = [];
  laid.frames.forEach((frame, index) => {
    const decoded = decodedPhotos[index];
    if (!decoded) return;
    const placement = coveringPlacement({ w: decoded.width, h: decoded.height }, frame.box);
    const photoLayer: Layer = {
      ...createRasterLayer({
        name: decoded.name.replace(/\.[^.]+$/u, ''),
        width: decoded.width,
        height: decoded.height,
      }),
      clipToBelow: true,
      offset: placement.offset,
      size: placement.size,
      sourceSize: { w: decoded.width, h: decoded.height },
    };
    uploads.push({ frameIndex: index, layer: photoLayer, photo: decoded });
  });
  return uploads;
}

function assembleDesignLayers(
  laid: LaidOutDesign,
  palette: DesignPalette,
  photoUploads: readonly { readonly frameIndex: number; readonly layer: Layer; readonly photo: DecodedFramePhoto }[],
  maxTextureSize: number,
): {
  readonly layers: Layer[];
  readonly vectorLayers: Layer[];
  readonly textLayers: Layer[];
  readonly activeLayer: Layer | undefined;
} {
  const layers: Layer[] = [];
  const vectorLayers: Layer[] = [];
  const textLayers: Layer[] = [];
  const uploadByFrame = new Map(photoUploads.map((entry) => [entry.frameIndex, entry.layer] as const));

  for (const entry of laid.shapes) {
    const vector = validateVectorContent({ shapes: [{ ...entry.shape, id: createId('design-shape') }] });
    if (!vector) continue;
    const base = createRasterLayer({ id: newDesignRoleLayerId(entry.role), name: entry.name, width: laid.width, height: laid.height });
    const planned = planNewShapeLayer(base, vector, maxTextureSize);
    layers.push(planned);
    vectorLayers.push(planned);
  }

  laid.frames.forEach((frame, index) => {
    const vector = validateVectorContent({
      shapes: [{
        id: newPhotoFrameShapeId(),
        path: frame.path,
        fill: createVectorFill({ color: palette.frame, enabled: true }),
        stroke: createVectorStroke({ enabled: false }),
      }],
    });
    if (!vector) return;
    const frameLayer = planNewShapeLayer(
      createRasterLayer({ id: newDesignRoleLayerId('frame'), name: frame.name, width: laid.width, height: laid.height }),
      vector,
      maxTextureSize,
    );
    layers.push(frameLayer);
    vectorLayers.push(frameLayer);

    const photoLayer = uploadByFrame.get(index);
    if (photoLayer) layers.push(photoLayer);
  });

  for (const entry of laid.texts) {
    const base: Layer = {
      ...createRasterLayer({ id: newDesignRoleLayerId(entry.role), name: entry.name, width: laid.width, height: laid.height }),
      text: entry.text,
    };
    const planned = planNewPointTextLayerV1(base);
    layers.push(planned);
    textLayers.push(planned);
  }

  // Always select `Title` first (not `Eyebrow`) so typing or nudging starts on the main headline.
  const activeLayer = textLayers.find((layer) => layer.name === 'Title') ?? textLayers[0] ?? layers[layers.length - 1];
  return { layers, vectorLayers, textLayers, activeLayer };
}

/**
 * Creates a real live-layered Document from a design spec and opens it in a fresh tab.
 * Every element stays live: paper and accent vector shapes, photo frames with clipped photos, and auto-fit text layers.
 */
export async function createDesignDocument({
  actions,
  copyOverride,
  design,
  onBeforeCreateTab,
  onProgress,
  palette,
  photos,
  signal,
  size,
  syncPhotoColorSet = false,
}: CreateDesignDocumentRequest): Promise<boolean> {
  if (signal?.aborted) return false;

  onProgress?.(0.05, 'Preparing design…');
  await actions.ensureRendererReady?.();
  if (signal?.aborted) return false;

  const initialLaid = layOutDesign(design, size, palette, copyOverride);
  const preliminaryMaxEdge = useEditorStore.getState().resourceBridge?.maxTextureSize ?? 8192;

  // Decode photos off-GPU before touching tabs so Cancel or decode failure leaves existing tabs undisturbed.
  const decodedPhotos: DecodedFramePhoto[] = [];
  const totalFrames = initialLaid.frames.length;
  for (let i = 0; i < totalFrames; i += 1) {
    const frame = initialLaid.frames[i]!;
    if (signal?.aborted) return false;
    onProgress?.(0.08 + (i / Math.max(1, totalFrames)) * 0.44, totalFrames > 1 ? `Preparing photo ${(i + 1).toString()} of ${totalFrames.toString()}…` : 'Preparing photo…');
    const custom = photos?.[frame.index];
    const source = custom ? { blob: custom.file, name: custom.name } : await readDesignSamplePhotoBlob(frame.sampleKey);
    const decoded = await decodePhotoForFrame(source.blob, source.name, frame.box, preliminaryMaxEdge, signal);
    decodedPhotos.push(decoded);
  }
  if (signal?.aborted) return false;

  // Check byte admission against the predicted full document before touching tabs or GPU allocations.
  const photoUploads = buildPhotoLayers(initialLaid, decodedPhotos);
  const preliminaryBuilt = assembleDesignLayers(initialLaid, palette, photoUploads, preliminaryMaxEdge);
  const predictedDocument = createDocument({
    name: design.name,
    width: initialLaid.width,
    height: initialLaid.height,
    dpi: initialLaid.dpi,
    layers: preliminaryBuilt.layers,
    activeLayerId: preliminaryBuilt.activeLayer?.id ?? null,
  });
  const admission = admitDocumentByteGrowth({
    beforeDocument: null,
    afterDocument: predictedDocument,
    historyBytes: 0,
  });
  if (!admission.admitted) throw new Error(admission.refusal.message);

  onProgress?.(0.54, 'Opening canvas…');
  // Open a tiny 1x1 placeholder tab first so any outgoing tab pages out before new GPU textures allocate.
  const hubWasOpen = useEditorStore.getState().hubOpen;
  const beforeDocId = useEditorStore.getState().document?.id ?? null;
  const beforeTabId = useDocumentTabsStore.getState().activeTabId;
  onBeforeCreateTab?.();
  await actions.createNewDocument({ width: 1, height: 1, dpi: 72, fill: 'transparent' });
  const placeholderDoc = useEditorStore.getState().document;
  const createdTabId = useDocumentTabsStore.getState().activeTabId;
  const createdFreshTab = createdTabId !== null && createdTabId !== beforeTabId;
  // When the editor refused (tab limit, active canvas edit, or another open in progress), it already toasted why.
  if (!placeholderDoc || placeholderDoc.id === beforeDocId) return false;
  const placeholderLayerIds = placeholderDoc.layers.map((layer) => layer.id);

  const allocatedIds: string[] = [];
  const rollback = async () => {
    const liveBridge = useEditorStore.getState().resourceBridge;
    if (liveBridge) {
      for (const id of allocatedIds) {
        try { liveBridge.disposeLayer(id); } catch { /* Best-effort cleanup after failure or cancel. */ }
      }
    }
    if (createdFreshTab && createdTabId) {
      try { await actions.closeDocumentTab(createdTabId); } catch { /* Best-effort rollback of placeholder tab. */ }
    } else {
      // Reused an empty initial tab (e.g. opened from Start / Project Hub): clear the 1x1 placeholder cleanly.
      if (liveBridge) {
        for (const id of placeholderLayerIds) {
          try { liveBridge.disposeLayer(id); } catch { /* Best-effort cleanup of placeholder layer. */ }
        }
      }
      try { useEditorStore.getState().setDocument(null); } catch { /* Best-effort reset of empty tab. */ }
    }
    if (hubWasOpen) {
      try { useEditorStore.getState().setHubOpen(true); } catch { /* Best-effort restore of Start / Project Hub. */ }
    }
  };

  try {
    const bridge = useEditorStore.getState().resourceBridge;
    if (!bridge) throw new Error('The renderer is not ready yet.');
    throwIfAborted(signal);

    // 1. Upload frame photos in non-blocking 256-row strips first.
    for (let i = 0; i < photoUploads.length; i += 1) {
      throwIfAborted(signal);
      const { layer, photo } = photoUploads[i]!;
      const baseFraction = 0.56 + (i / Math.max(1, photoUploads.length)) * 0.28;
      const span = 0.28 / Math.max(1, photoUploads.length);
      const step = photoUploads.length > 1 ? `Adding photo ${(i + 1).toString()} of ${photoUploads.length.toString()}…` : 'Adding photo…';
      onProgress?.(baseFraction, step);
      const ok = bridge.installLayerPixelsCheckedAsync
        ? await bridge.installLayerPixelsCheckedAsync(layer, photo.width, photo.height, photo.pixels, {
          signal,
          stripRows: STRIP_ROWS,
          onProgress: (fraction) => onProgress?.(baseFraction + fraction * span, step),
        })
        : bridge.installLayerPixelsChecked?.(layer, photo.width, photo.height, photo.pixels) === true;
      throwIfAborted(signal);
      if (!ok) throw new Error('Could not upload photo pixels.');
      allocatedIds.push(layer.id);
    }

    // 2. When `From Photo` was chosen, derive from the exact GPU layer thumbnail so the live strip & Color panel match identically.
    let activePalette = palette;
    if (syncPhotoColorSet && photoUploads[0] && actions.photoLayouts?.readPicture) {
      const thumbUrl = await actions.photoLayouts.readPicture(photoUploads[0].layer, 128);
      throwIfAborted(signal);
      if (thumbUrl) {
        const synced = await readPhotoColorSetFromUrl(thumbUrl);
        throwIfAborted(signal);
        activePalette = synced.palette;
      }
    }

    const maxTextureSize = bridge.maxTextureSize ?? 8192;
    const finalLaid = activePalette === palette ? initialLaid : layOutDesign(design, size, activePalette, copyOverride);
    const built = activePalette === palette && maxTextureSize === preliminaryMaxEdge
      ? preliminaryBuilt
      : assembleDesignLayers(finalLaid, activePalette, photoUploads, maxTextureSize);

    // 3. Render vector shapes and text layers and upload asynchronously so large layers never stall on sync readPixels.
    onProgress?.(0.84, 'Drawing shapes and type…');
    const sourcePixels = createSourceLayerPixels(() => useEditorStore.getState().resourceBridge);
    const drawLayers = [...built.vectorLayers, ...built.textLayers];
    for (let i = 0; i < drawLayers.length; i += 1) {
      throwIfAborted(signal);
      const layer = drawLayers[i]!;
      if (bridge.installLayerPixelsCheckedAsync && (layer.vector || layer.text)) {
        const { h: lh, w: lw } = layerSourceSize(layer);
        const raw = layer.vector
          ? drawnOnPhoto(renderVectorToPixels, layer)(layer.vector, lw, lh)
          : renderTextToPixels(layer.text!, lw, lh);
        const pixels = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
        await yieldToMain();
        throwIfAborted(signal);
        const ok = await bridge.installLayerPixelsCheckedAsync(layer, lw, lh, pixels, {
          signal,
          stripRows: STRIP_ROWS,
        });
        throwIfAborted(signal);
        if (!ok) throw new Error('Could not draw design layer.');
        allocatedIds.push(layer.id);
      } else {
        bridge.createLayer(layer);
        allocatedIds.push(layer.id);
        if (layer.vector) sourcePixels.renderVectorLayerPixels(layer);
        else if (layer.text) sourcePixels.renderTextLayerPixels(layer);
      }
      onProgress?.(0.84 + ((i + 1) / Math.max(1, drawLayers.length)) * 0.14, 'Drawing shapes and type…');
      if (i + 1 < drawLayers.length) await yieldToMain();
    }

    throwIfAborted(signal);
    const nextDocument = {
      ...placeholderDoc,
      name: design.name,
      width: finalLaid.width,
      height: finalLaid.height,
      dpi: finalLaid.dpi,
      layers: built.layers,
      activeLayerId: built.activeLayer?.id ?? null,
      revision: placeholderDoc.revision + 1,
    };

    useEditorStore.getState().setDocument(nextDocument, { dirty: false });
    for (const oldId of placeholderLayerIds) {
      try { bridge.disposeLayer(oldId); } catch { /* Placeholder background layer already gone. */ }
    }

    // Update the tab strip label immediately and fit the full design in the viewport.
    const tabsState = useDocumentTabsStore.getState();
    if (tabsState.activeTabId) {
      const updatedTabs = tabsState.tabs.map((tab) => (
        tab.id === tabsState.activeTabId ? { ...tab, title: design.name, displayTitle: design.name } : tab
      ));
      tabsState.publish(updatedTabs, tabsState.activeTabId);
    }
    actions.fitToWindow();
    useEditorStore.getState().setActiveTool('move');
    onProgress?.(1, 'Ready');
    return true;
  } catch (error) {
    await rollback();
    if (isAbortError(error)) return false;
    throw error;
  }
}
