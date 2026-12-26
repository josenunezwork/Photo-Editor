import { admitPredictedDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { estimateDocumentRetainedBytes } from '@/lib/document/documentTabs';
import { downloadBlob } from '@/lib/export/exportFormats';
import {
  encodePdfPages,
  PDF_SHEET_A4_PT,
  PDF_SHEET_LETTER_PT,
  type PdfImage,
} from '@/lib/export/pdf';
import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import type { RgbaImage } from '@/lib/pixelOps/rgbaImage';
import { readPixelOnlyDocumentOutput } from '@/lib/pixelOutput';
import { pickSaveFile, supportsSaveFilePicker, writeFileHandle } from '@/lib/platform/fsAccess';
import { sanitizeFileName } from '@/lib/project/projectFileKinds';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import { addLayer, type Document as EditorDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { hasPendingRasterCommit, useEditorStore } from '@/state/editorStore';

import { CLEAN_PAGE_COPY as COPY } from './cleanPageCopy';

export type CleanPagePdfPaper = 'a4' | 'letter';

/** True when another canvas edit, pending raster commit, or automation isolation blocks adding a layer. */
export function isCleanPageCommitBlocked(): boolean {
  const { automationDocumentIsolationActive, automationIsolationQuarantine } = useEditorStore.getState();
  return Boolean(
    shopReadyPort()?.editIsActive()
    || hasPendingRasterCommit()
    || automationDocumentIsolationActive
    || automationIsolationQuarantine,
  );
}

/** Reads the open document's full-resolution composite pixels, waiting for any deferred full-res upgrade first. */
export async function readOpenDocumentRgba(
  expectedDocumentId: string,
  signal?: AbortSignal,
): Promise<{ readonly document: EditorDocument; readonly image: RgbaImage } | null> {
  await awaitPendingFullResolutionUpgrade(expectedDocumentId);
  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
  const live = useEditorStore.getState().document;
  const compositor = shopReadyPort()?.renderer();
  if (!live || live.id !== expectedDocumentId || !compositor) return null;
  const pixels = readPixelOnlyDocumentOutput(
    'editor-composite-readback',
    live,
    (target) => compositor.readCompositePixelsSrgb(target),
  );
  return {
    document: live,
    image: {
      width: pixels.width,
      height: pixels.height,
      data: new Uint8ClampedArray(pixels.data.buffer, pixels.data.byteOffset, pixels.data.byteLength),
    },
  };
}

function uniqueCleanedLayerName(doc: EditorDocument): string {
  const existing = new Set(doc.layers.map((layer) => layer.name));
  if (!existing.has(COPY.layerBaseName)) return COPY.layerBaseName;
  for (let n = 2; n < 1000; n += 1) {
    const candidate = `${COPY.layerBaseName} ${n.toString()}`;
    if (!existing.has(candidate)) return candidate;
  }
  return COPY.layerBaseName;
}

/**
 * Computes layer display bounds on the document canvas while preserving full native `sourceSize` pixels.
 * Fits proportionally only when the cleaned page exceeds the canvas, otherwise keeps 1:1 native size centered.
 */
export function fitCleanedLayerOnCanvas(
  pageWidth: number,
  pageHeight: number,
  canvasWidth: number,
  canvasHeight: number,
): { readonly width: number; readonly height: number; readonly offset: { readonly x: number; readonly y: number } } {
  const scale = pageWidth > canvasWidth || pageHeight > canvasHeight
    ? Math.min(canvasWidth / Math.max(1, pageWidth), canvasHeight / Math.max(1, pageHeight))
    : 1;
  const width = Math.max(1, Math.round(pageWidth * scale));
  const height = Math.max(1, Math.round(pageHeight * scale));
  return {
    width,
    height,
    offset: {
      x: Math.round((canvasWidth - width) * 0.5),
      y: Math.round((canvasHeight - height) * 0.5),
    },
  };
}

export type CommitCleanedPageResult =
  | { readonly status: 'kept'; readonly layerId: string }
  | { readonly status: 'stale' }
  | { readonly status: 'busy' }
  | { readonly status: 'memory'; readonly message: string }
  | { readonly status: 'unavailable' }
  | { readonly status: 'failed' };

/**
 * Installs a cleaned full-resolution page as one new raster layer in the open document with a single History step.
 * Checks memory admission and live edit/isolation guards before allocating GPU textures. One Undo removes the layer
 * and disposes its GPU texture. Cancellation or failure leaves nothing behind.
 */
export async function commitCleanedPageAsLayer(
  expectedDocument: EditorDocument,
  image: RgbaImage,
  signal?: AbortSignal,
): Promise<CommitCleanedPageResult> {
  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
  if (isCleanPageCommitBlocked()) return { status: 'busy' };

  const store = useEditorStore.getState();
  const target = store.document;
  const bridge = store.resourceBridge;
  if (!target || target.id !== expectedDocument.id || target.revision !== expectedDocument.revision) {
    return { status: 'stale' };
  }
  if (!bridge || (!bridge.installLayerPixelsChecked && !bridge.installLayerPixelsCheckedAsync)) {
    return { status: 'unavailable' };
  }

  const placed = fitCleanedLayerOnCanvas(image.width, image.height, target.width, target.height);
  const layer = createRasterLayer({
    name: uniqueCleanedLayerName(target),
    width: placed.width,
    height: placed.height,
    offset: placed.offset,
    sourceSize: { w: image.width, h: image.height },
  });
  const bytes = new Uint8Array(image.data.buffer, image.data.byteOffset, image.data.byteLength);
  const draft = addLayer(target, layer);

  // Admit both the new raster layer's GPU footprint and its History snapshot bytes before uploading anything to GPU.
  const admission = admitPredictedDocumentByteGrowth({
    beforeDocument: target,
    predictedAfterRetainedBytes: estimateDocumentRetainedBytes(draft),
    historyBytes: store.history.estimatedMemoryBytes,
    additionalCommandHistoryBytes: bytes.byteLength,
    history: store.history,
    afterKeepsLiveSelection:
      target.selection?.data.buffer !== undefined
      && draft.selection?.data.buffer === target.selection.data.buffer,
  });
  if (!admission.admitted) {
    return { status: 'memory', message: admission.refusal.message };
  }

  const installSync = () => {
    const liveBridge = useEditorStore.getState().resourceBridge;
    if (!liveBridge || liveBridge.installLayerPixelsChecked?.(layer, image.width, image.height, bytes) !== true) {
      throw new Error(COPY.installFailed);
    }
  };
  const undo = () => {
    useEditorStore.getState().resourceBridge?.disposeLayer(layer.id);
  };

  let installed = false;
  try {
    if (bridge.installLayerPixelsCheckedAsync) {
      installed = await bridge.installLayerPixelsCheckedAsync(layer, image.width, image.height, bytes, {
        signal,
        stripRows: 256,
      });
    } else {
      installed = bridge.installLayerPixelsChecked?.(layer, image.width, image.height, bytes) === true;
    }
  } catch (error) {
    try { useEditorStore.getState().resourceBridge?.disposeLayer(layer.id); } catch { /* Best-effort cleanup. */ }
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    return { status: 'failed' };
  }

  if (signal?.aborted) {
    if (installed) {
      try { useEditorStore.getState().resourceBridge?.disposeLayer(layer.id); } catch { /* Best-effort cleanup. */ }
    }
    throw new DOMException('Cancelled', 'AbortError');
  }
  if (!installed) {
    return { status: 'failed' };
  }

  // Re-check document revision and live edit/isolation guards right before synchronous publication.
  const liveAfter = useEditorStore.getState();
  if (isCleanPageCommitBlocked()) {
    try { bridge.disposeLayer(layer.id); } catch { /* Best-effort cleanup. */ }
    return { status: 'busy' };
  }
  if (
    liveAfter.resourceBridge !== bridge
    || !liveAfter.document
    || liveAfter.document.id !== expectedDocument.id
    || liveAfter.document.revision !== expectedDocument.revision
  ) {
    try { bridge.disposeLayer(layer.id); } catch { /* Best-effort cleanup. */ }
    return { status: 'stale' };
  }

  const after: EditorDocument = { ...draft, revision: target.revision };
  try {
    const witness = liveAfter.commitCompletedDocumentResourceCommand(
      COPY.historyLabel,
      target,
      after,
      installSync,
      undo,
      undefined,
      bytes.byteLength,
    );
    if (witness?.documentId === target.id && witness.revision === target.revision + 1) {
      return { status: 'kept', layerId: layer.id };
    }
  } catch {
    // Fall through to rollback cleanup below.
  }

  try { bridge.disposeLayer(layer.id); } catch { /* Best-effort cleanup. */ }
  return { status: 'failed' };
}

function isPdfImage(item: RgbaImage | PdfImage): item is PdfImage {
  return 'kind' in item && (item.kind === 'jpeg' || item.kind === 'rgba');
}

/** Encodes a fallback RGBA image as high-quality JPEG bytes when pages did not arrive pre-encoded from the worker. */
async function rgbaToPdfImage(image: RgbaImage): Promise<PdfImage> {
  try {
    if (typeof OffscreenCanvas !== 'undefined') {
      const canvas = new OffscreenCanvas(image.width, image.height);
      const ctx = canvas.getContext('2d', { colorSpace: 'srgb' });
      if (ctx) {
        ctx.putImageData(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height), 0, 0);
        const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.92 });
        const bytes = new Uint8Array(await blob.arrayBuffer());
        if (bytes.byteLength > 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
          return { kind: 'jpeg', data: bytes, width: image.width, height: image.height };
        }
      }
    } else if (typeof globalThis.document !== 'undefined') {
      const canvas = globalThis.document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const ctx = canvas.getContext('2d', { colorSpace: 'srgb' });
      if (ctx) {
        ctx.putImageData(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height), 0, 0);
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
        if (blob) {
          const bytes = new Uint8Array(await blob.arrayBuffer());
          if (bytes.byteLength > 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
            return { kind: 'jpeg', data: bytes, width: image.width, height: image.height };
          }
        }
      }
    }
  } catch {
    // Fall through to lossless RGBA embedding.
  }
  return {
    kind: 'rgba',
    pixels: {
      width: image.width,
      height: image.height,
      data: new Uint8Array(image.data.buffer, image.data.byteOffset, image.data.byteLength),
    },
  };
}

/**
 * Builds a single A4 or Letter PDF containing all cleaned pages in their current order.
 * Pre-encoded `PdfImage` items (from `cleanPage.worker.ts`) pass straight through without main-thread canvas work.
 */
export async function buildCleanedPagesPdf(
  pages: readonly (RgbaImage | PdfImage)[],
  paper: CleanPagePdfPaper,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  const pdfImages: PdfImage[] = [];
  for (const page of pages) {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    pdfImages.push(isPdfImage(page) ? page : await rgbaToPdfImage(page));
  }
  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
  const sheet = paper === 'a4' ? PDF_SHEET_A4_PT : PDF_SHEET_LETTER_PT;
  return encodePdfPages(pdfImages, {
    sheetSizePt: { ...sheet, autoOrient: true },
  });
}

/** Saves the generated PDF bytes via the native save dialog when available, or browser download otherwise. */
export async function savePdfFile(bytes: Uint8Array, baseName: string): Promise<boolean> {
  const cleanStem = sanitizeFileName(baseName.replace(/\.[a-z0-9]{2,8}$/i, '').trim() || 'Cleaned Pages');
  const fileName = `${cleanStem}.pdf`;
  const pdfBlob = new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], {
    type: 'application/pdf',
  });

  if (supportsSaveFilePicker()) {
    const handle = await pickSaveFile(fileName, [
      { description: 'PDF Document', accept: { 'application/pdf': ['.pdf'] } },
    ]);
    if (!handle) return false;
    await writeFileHandle(handle, bytes);
    return true;
  }

  downloadBlob(pdfBlob, fileName);
  return true;
}
