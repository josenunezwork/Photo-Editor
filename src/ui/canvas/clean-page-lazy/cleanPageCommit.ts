import { planDocumentGeometryResources } from '@/engine/documentGeometryResources';
import { publishPointMove } from '@/lib/document/canvasPointMoves';
import { materializeDocumentGeometryPlan, planDocumentGeometry } from '@/lib/document/documentGeometry';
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
import { createId, createRasterLayer } from '@/model/Layer';
import { hasPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import {
  commitWithPixels, dropPixels, freeLayerName, installPixels, noRoomFor, type KeptPixels,
} from '@/ui/canvas/restore-old-photo-lazy/keptPixels';
import { readCompositeStrips, STRIP_READ_PIXEL_THRESHOLD } from '@/ui/canvas/readCompositeStrips';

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

/** A fast small copy of the open photo so the window shows the picture at once while full-size pixels read in strips. */
export async function readOpenDocumentPreview(
  expectedDocumentId: string,
  maxEdge: number,
  signal?: AbortSignal,
): Promise<RgbaImage | null> {
  if (signal?.aborted) return null;
  const live = useEditorStore.getState().document;
  const compositor = shopReadyPort()?.renderer();
  if (
    !live
    || live.id !== expectedDocumentId
    || live.width * live.height <= STRIP_READ_PIXEL_THRESHOLD
    || !compositor
    || typeof compositor.captureCompositeSampleAsync !== 'function'
  ) return null;
  const sample = await readPixelOnlyDocumentOutput(
    'editor-composite-readback',
    live,
    (target) => compositor.captureCompositeSampleAsync(target, maxEdge, signal, undefined, true),
  ).catch(() => null);
  if (!sample || signal?.aborted || useEditorStore.getState().document !== live) return null;
  return {
    width: sample.width,
    height: sample.height,
    data: new Uint8ClampedArray(sample.data.buffer, sample.data.byteOffset, sample.data.byteLength),
  };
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
  const pixels = await readPixelOnlyDocumentOutput(
    'editor-composite-readback',
    live,
    (target) => readCompositeStrips(compositor, target, signal, () => useEditorStore.getState().document === live),
  );
  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
  if (!pixels || useEditorStore.getState().document !== live) return null;
  return {
    document: live,
    image: {
      width: pixels.width,
      height: pixels.height,
      data: new Uint8ClampedArray(pixels.data.buffer, pixels.data.byteOffset, pixels.data.byteLength),
    },
  };
}

/**
 * The document with the page on top and the canvas cut to it: what a person keeps is the page, not the table round it.
 * Where a mask of the whole canvas would have to be cut as well, the page lies over the photo instead.
 */
function withPage(document: EditorDocument, { width, height }: RgbaImage) {
  const offset = { x: Math.round((document.width - width) / 2), y: Math.round((document.height - height) / 2) };
  const layer = createRasterLayer({ id: createId('cleaned-page'), name: freeLayerName(document, COPY.layerBaseName), width, height, offset, aiMade: aiMadeIn(document) });
  // Hide the raw tilted layers underneath so moving the cleaned page does not reveal the desk photo and destructive redaction can identify them.
  const hidden = { ...document, layers: document.layers.map((existing) => (existing.visible ? { ...existing, visible: false } : existing)) };
  const laid = addLayer(hidden, layer);
  const crop = planDocumentGeometry(laid, { kind: 'crop', ...offset, width, height, pastEdges: true });
  const plan = crop.kind === 'planned' && planDocumentGeometryResources(crop).beforePlan.length === 0 ? crop : null;
  const cropped = plan && materializeDocumentGeometryPlan(plan, laid);
  const after = cropped ?? laid;
  return { after, layer: after.layers.find(({ id }) => id === layer.id) ?? layer, plan: cropped ? plan : null };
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

  const { after, layer, plan } = withPage(document, image);
  const bytes = new Uint8Array(image.data.buffer, image.data.byteOffset, image.data.byteLength);
  const page: KeptPixels = { layer, columns: image.width, rows: image.height, bytes: bytes.byteLength, lay: () => bytes };
  const noRoom = noRoomFor(document, after, [page]);
  if (noRoom) return noRoom;

  const isInstalled = await installPixels(page, bridge, signal);
  const late = !isInstalled ? COPY.installFailed : signal.aborted ? null : refusalNow();
  const publish = () => commitWithPixels(COPY.title, document, after, [page], { fitViewportOnAspectChange: true, fitViewportOnSizeChange: true });
  if (isInstalled && !signal.aborted && !late && (plan ? publishPointMove(plan, publish) : publish())) {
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
