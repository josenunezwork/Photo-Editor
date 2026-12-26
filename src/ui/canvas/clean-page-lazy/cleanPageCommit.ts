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
import {
  commitWithPixels, dropPixels, freeLayerName, installPixels, noRoomFor, type KeptPixels,
} from '@/ui/canvas/restore-old-photo-lazy/keptPixels';

import { CLEAN_PAGE_COPY as COPY } from './cleanPageCopy';

/** True while another edit is under way on the canvas. */
export function isCleanPageCommitBlocked(): boolean {
  const { automationDocumentIsolationActive, automationIsolationQuarantine } = useEditorStore.getState();
  return Boolean(
    shopReadyPort()?.editIsActive()
    || hasPendingRasterCommit()
    || automationDocumentIsolationActive
    || automationIsolationQuarantine,
  );
}

/** The open photo as it is seen, in full size. Null when it was closed or cannot be read. */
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
  return { width, height, offset: { x: Math.round((canvasWidth - width) / 2), y: Math.round((canvasHeight - height) / 2) } };
}

/**
 * Keeps the cleaned page of `before` as one new layer and one step of History. Returns why it did not, in words, or null.
 * Whatever stops it on the way leaves no pixels behind.
 */
export async function keepCleanedPage(before: EditorDocument, image: RgbaImage, signal: AbortSignal): Promise<string | null> {
  const { document, resourceBridge: bridge } = useEditorStore.getState();
  const refusalNow = () => isCleanPageCommitBlocked() ? COPY.busyEdit : useEditorStore.getState().document !== before ? COPY.documentChanged : null;
  const refusal = refusalNow();
  if (refusal || !document || !bridge) return refusal ?? COPY.installFailed;

  const bytes = new Uint8Array(image.data.buffer, image.data.byteOffset, image.data.byteLength);
  const page: KeptPixels = {
    layer: createRasterLayer({
      name: freeLayerName(document, COPY.layerBaseName),
      ...fitCleanedLayerOnCanvas(image.width, image.height, document.width, document.height),
      sourceSize: { w: image.width, h: image.height },
      aiMade: aiMadeIn(document),
    }),
    columns: image.width, rows: image.height, bytes: bytes.byteLength, lay: () => bytes,
  };
  const after = addLayer(document, page.layer);
  const noRoom = noRoomFor(document, after, [page]);
  if (noRoom) return noRoom;

  const isInstalled = await installPixels(page, bridge, signal);
  const late = !isInstalled ? COPY.installFailed : signal.aborted ? null : refusalNow();
  if (isInstalled && !signal.aborted && !late && commitWithPixels(COPY.title, document, after, [page], undefined)) {
    shopReadyPort()?.markDirty();
    return null;
  }
  if (isInstalled) dropPixels([page], bridge);
  return signal.aborted ? null : late ?? COPY.documentChanged;
}

/** Saves the pages in their order as one PDF, each on its sheet of paper. */
export async function savePagesAsPdf(pages: readonly PdfImage[], sheet: PdfSheet, source: EditorDocument): Promise<void> {
  const aiMade = exportAiMark(source);
  const says = aiMade ? fileMetadata(undefined, aiMade) : null;
  const bytes = await encodePdfPages(pages, { sheet, xmp: says ? new TextEncoder().encode(exportMetadataXmp(says)) : null });
  const name = sanitizeFileName(source.name.replace(/\.[a-z0-9]{2,8}$/i, '').trim() || COPY.layerBaseName);
  downloadBlob(new Blob([bytes as BlobPart], { type: 'application/pdf' }), `${name}.pdf`);
}
