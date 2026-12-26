import { admitPredictedDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { estimateDocumentRetainedBytes } from '@/lib/document/documentTabs';
import { downloadBlob } from '@/lib/export/exportFormats';
import { exportMetadataXmp, fileMetadata } from '@/lib/export/metadata';
import { encodePdfPages, type PdfImage, type PdfSheet } from '@/lib/export/pdf';
import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { aiMadeIn } from '@/lib/layer/aiMade';
import { exportAiMark } from '@/lib/layer/aiMark';
import type { RgbaImage } from '@/lib/pixelOps/rgbaImage';
import { readPixelOnlyDocumentOutput } from '@/lib/pixelOutput';
import { sanitizeFileName } from '@/lib/project/projectFileKinds';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import { addLayer, type Document as EditorDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { hasPendingRasterCommit, useEditorStore } from '@/state/editorStore';

import { CLEAN_PAGE_COPY as COPY } from './cleanPageCopy';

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
  const taken = new Set(doc.layers.map((layer) => layer.name));
  let name: string = COPY.layerBaseName;
  for (let count = 2; taken.has(name); count += 1) name = `${COPY.layerBaseName} ${String(count)}`;
  return name;
}

/** The page in the middle of the canvas at its own size, or as large as fits. Its pixels stay as they are. */
export function fitCleanedLayerOnCanvas(
  pageWidth: number,
  pageHeight: number,
  canvasWidth: number,
  canvasHeight: number,
): { readonly width: number; readonly height: number; readonly offset: { readonly x: number; readonly y: number } } {
  const scale = Math.min(1, canvasWidth / Math.max(1, pageWidth), canvasHeight / Math.max(1, pageHeight));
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
  | { readonly status: 'memory'; readonly message: string }
  | { readonly status: 'stale' | 'busy' | 'unavailable' | 'failed' };

/**
 * Keeps the cleaned page as one new layer and one step of History. The room in memory is asked for before anything is
 * uploaded, and whatever stops it on the way leaves no pixels behind.
 */
export async function commitCleanedPageAsLayer(
  expectedDocument: EditorDocument,
  image: RgbaImage,
  signal?: AbortSignal,
): Promise<CommitCleanedPageResult> {
  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
  if (isCleanPageCommitBlocked()) return { status: 'busy' };

  const { commitCompletedDocumentResourceCommand, document: target, history, resourceBridge: bridge } = useEditorStore.getState();
  if (!target || target.id !== expectedDocument.id || target.revision !== expectedDocument.revision) {
    return { status: 'stale' };
  }
  if (!bridge?.installLayerPixelsCheckedAsync) return { status: 'unavailable' };

  const layer = createRasterLayer({
    name: uniqueCleanedLayerName(target),
    ...fitCleanedLayerOnCanvas(image.width, image.height, target.width, target.height),
    sourceSize: { w: image.width, h: image.height },
    aiMade: aiMadeIn(target),
  });
  const bytes = new Uint8Array(image.data.buffer, image.data.byteOffset, image.data.byteLength);
  const draft = addLayer(target, layer);

  const admission = admitPredictedDocumentByteGrowth({
    beforeDocument: target,
    predictedAfterRetainedBytes: estimateDocumentRetainedBytes(draft),
    historyBytes: history.estimatedMemoryBytes,
    additionalCommandHistoryBytes: bytes.byteLength,
    history,
    afterKeepsLiveSelection:
      target.selection?.data.buffer !== undefined
      && draft.selection?.data.buffer === target.selection.data.buffer,
  });
  if (!admission.admitted) return { status: 'memory', message: admission.refusal.message };

  const drop = () => { useEditorStore.getState().resourceBridge?.disposeLayer(layer.id); };
  const installAgain = () => {
    if (!useEditorStore.getState().resourceBridge?.installLayerPixelsChecked?.(layer, image.width, image.height, bytes)) {
      throw new Error(COPY.installFailed);
    }
  };

  const installed = await bridge
    .installLayerPixelsCheckedAsync(layer, image.width, image.height, bytes, { signal, stripRows: 256 })
    .catch(() => false);
  if (!installed || signal?.aborted) {
    drop();
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    return { status: 'failed' };
  }

  const live = useEditorStore.getState();
  const refusal = isCleanPageCommitBlocked() ? 'busy' : live.document !== target || live.resourceBridge !== bridge ? 'stale' : null;
  if (refusal) {
    drop();
    return { status: refusal };
  }

  try {
    if (commitCompletedDocumentResourceCommand(
      COPY.historyLabel, target, { ...draft, revision: target.revision }, installAgain, drop, undefined, bytes.byteLength,
    )) return { status: 'kept', layerId: layer.id };
  } catch {
    // The pixels go below.
  }
  drop();
  return { status: 'failed' };
}

/** Saves the pages in their order as one PDF, each on its sheet of paper. */
export async function savePagesAsPdf(pages: readonly PdfImage[], sheet: PdfSheet, source: EditorDocument): Promise<void> {
  const aiMade = exportAiMark(source);
  const says = aiMade ? fileMetadata(undefined, aiMade) : null;
  const bytes = await encodePdfPages(pages, { sheet, xmp: says ? new TextEncoder().encode(exportMetadataXmp(says)) : null });
  const name = sanitizeFileName(source.name.replace(/\.[a-z0-9]{2,8}$/i, '').trim() || COPY.layerBaseName);
  downloadBlob(new Blob([bytes as BlobPart], { type: 'application/pdf' }), `${name}.pdf`);
}
