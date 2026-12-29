import type { CompositeExportPorts, CompositeExportActions } from './useCompositeExport';
import { imageExportedCopy } from './layeredExportCopy';
import { revealSavedFileAction } from './projectSaveCopy';

import { sha256Blob } from '@/lib/automation/core/digest';
import {
  checkedClipboardImageTargetDimensions,
  CLIPBOARD_COPY_IMAGE_COPY,
  CLIPBOARD_SELECTION_COPY,
  clipboardCopyFailureMessage,
  clipboardImageSuccessMessage,
  hasVisiblePixels,
  type ClipboardCopyScope,
  type ClipboardImageScale,
} from '@/lib/clipboard/clipboardImage';
import { copiedRegionOf } from '@/lib/clipboard/pastePlacement';
import { checkedRgba8BufferByteLength } from '@/lib/dimensions';
import { ImageCopyRefusal, type PreparedImageCopy } from '@/lib/clipboard/clipboardImageWrite';
import { aiMadeInExport, exportAiMark } from '@/lib/layer/aiMark';
import { DownloadNotSavedError, saveToDownloads } from '@/lib/export/saveToDownloads';
import { blobMatchesExportFormat, encodeDeepPixelsToBlob, encodePixelsToBlob, exportExtension, isBrowserDisplayableExportFormat, stripExportExtension, type PixelBuffer as ExportPixelBuffer } from '@/lib/export/exportFormats';
import { exportedNames, exportSizeTag, freeExportName, rememberExportedName } from '@/lib/export/exportedNames';
import { exportOperation, exportReplaceKey } from '@/lib/export/exportOperation';
import { ExportSourceChangedError, exportSourceMatches } from '@/lib/export/exportSource';
import { assertExportByteLimit, EXPORT_DELIVERY_COPY, exportDeliveryReason, ExportRefusal, isWebpRefusal, validateExportMaxBytes, type ExportDeliveryOutcome } from '@/lib/export/exportDeliveryOutcome';
import { operationNotificationPolicy, quietNotificationPolicy, type NotificationAction } from '@/lib/platform/notifications';
import { isQuotaExceededError } from '@/lib/platform/errorLog';
import { OPEN_PROJECTS_FOR_STORAGE, STORAGE_FULL_OPERATION, StorageFullError } from '@/lib/platform/storageFullCopy';
import { openProjectsForStorage } from '@/lib/shell/projectHub';
import { fitExportFileName } from '@/lib/export/fitExportFileName';
import { fitExportSize, type FittedExportSize } from '@/lib/export/exportSizeLimits';
import { exportEncodedSize, exportEncodeOptions } from '@/lib/export/exportEncodeOptions';
import { resolveExportOptions } from '@/lib/export/exportOptions';
import { dimensionText } from '@/lib/shell/copyFormat';
import { MAX_LIBRARY_THUMBNAIL_BYTES, recentAssetId } from '@/lib/library/libraryDb';
import { STORED_PICTURE_EDGE } from '@/lib/library/thumbnailBudget';
import { sanitizeFileName } from '@/lib/project/projectFileKinds';
import type { Document as EditorDocument } from '@/model/Document';
import { createId, findLayerById } from '@/model/Layer';
import { keptForPaste } from '@/state/copiedLayers';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { awaitPendingFullResolutionUpgrade, fullResolutionBlockReason } from '@/lib/image/fullResolution';
import type { ExportRequest, InteractiveExportRequest, PreparedReviewedExport, ReviewedExportDownloadResult, ReviewedExportPreparationRequest, CompositeSnapshot } from '@/ui/canvas/CanvasActionsContext';
import { createExactCompositeSnapshot } from '@/ui/canvas/snapshot/boundedCompositeSnapshot';
import { encodeStoredPicture } from '@/ui/canvas/snapshot/photoThumbnailEncode';
import { snapshotCanvas2dContext } from '@/ui/canvas/snapshot/snapshotEncode';
import { scopedExportPixels, scopedExportPixelsAsync } from '@/ui/canvas/snapshot/exportRegions';
import { clipboardCopyPixels, scopedExportPixels16 } from '@/ui/canvas/snapshot/exportRegions16';

/** Best-effort Recents thumbnail decoded from the encoded blob, so transferred pixels or 48 MP photos never block export. */
function rememberExportThumbnail(fileName: string, blob: Blob, width: number, height: number): void {
  if (typeof createImageBitmap !== 'function' || width < 1 || height < 1) return;
  const id = recentAssetId(fileName, 'export');
  const scale = Math.min(1, STORED_PICTURE_EDGE / Math.max(width, height));
  const resizeWidth = Math.max(1, Math.round(width * scale));
  const resizeHeight = Math.max(1, Math.round(height * scale));
  void (async () => {
    let bitmap: ImageBitmap | null = null;
    try {
      bitmap = await createImageBitmap(blob, { resizeWidth, resizeHeight, resizeQuality: 'high' });
      const canvas: HTMLCanvasElement | OffscreenCanvas = typeof OffscreenCanvas !== 'undefined'
        ? new OffscreenCanvas(bitmap.width, bitmap.height)
        : (() => { const element = document.createElement('canvas'); element.width = bitmap.width; element.height = bitmap.height; return element; })();
      const context = snapshotCanvas2dContext(canvas, { alpha: true });
      if (!context) return;
      context.drawImage(bitmap, 0, 0);
      const thumbnail = await encodeStoredPicture({ canvas, width: bitmap.width, height: bitmap.height });
      if (!thumbnail || new TextEncoder().encode(thumbnail).byteLength > MAX_LIBRARY_THUMBNAIL_BYTES) return;
      await useLibraryStore.getState().putRecentAsset(id, { id, thumbnail, updatedAt: Date.now() });
    } catch {
      /* best-effort — never surfaces to the export flow */
    } finally {
      bitmap?.close();
    }
  })();
}

/** Keep final export review tied to the byte-identical encoded artifact. */
function reviewedPreviewSnapshot(blob: Blob, sourceWidth: number, sourceHeight: number, width: number, height: number): CompositeSnapshot | null {
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return null;
  const base = createExactCompositeSnapshot(blob, '', height, sourceHeight, sourceWidth, width);
  return Object.freeze(Object.assign(Object.create(null), base, { objectUrl: URL.createObjectURL(blob) })) as CompositeSnapshot;
}

function canvasPngBlob(canvas: HTMLCanvasElement | OffscreenCanvas): Promise<Blob | null> {
  if (typeof OffscreenCanvas !== 'undefined' && canvas instanceof OffscreenCanvas) return canvas.convertToBlob({ type: 'image/png' }).catch(() => null);
  return new Promise((resolve) => (canvas as HTMLCanvasElement).toBlob((blob) => resolve(blob), 'image/png'));
}

/**
 * Returns a small, revocable visual review asset. Raster formats are decoded
 * from the exact encoded Blob; TIFF deliberately uses the same local source
 * pixels because image elements generally cannot decode TIFF. The caller binds
 * either preview to the exact TIFF/blob digest in the prepared record.
 */
async function createBoundedReviewedExportPreview(
  artifact: Blob,
  sourcePixels: ExportPixelBuffer,
  format: ExportRequest['format'],
  outputScale: number,
  matte: readonly [number, number, number],
  flattenAlpha: boolean,
  maxBytes: number,
  maxEdge: number,
): Promise<CompositeSnapshot | null> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 16_384 || !Number.isSafeInteger(maxEdge) || maxEdge < 32 || maxEdge > 1280) return null;
  const outputWidth = Math.max(1, Math.round(sourcePixels.width * outputScale));
  const outputHeight = Math.max(1, Math.round(sourcePixels.height * outputScale));
  const edgeScale = Math.min(1, maxEdge / Math.max(outputWidth, outputHeight));
  const width = Math.max(1, Math.round(outputWidth * edgeScale));
  const height = Math.max(1, Math.round(outputHeight * edgeScale));
  let previewBlob: Blob | null = null;
  if (format === 'tiff') {
    // TIFF does not have a portable browser decoder. This PNG thumbnail is
    // local-only and explicitly paired with the exact TIFF digest by the
    // PreparedReviewedExport record; it is not passed off as TIFF bytes.
    let scale = outputScale * edgeScale;
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const candidate = await encodePixelsToBlob(sourcePixels, { format: 'png', scale, matte, flattenAlpha });
      if (candidate.size <= maxBytes) { previewBlob = candidate; break; }
      scale *= 0.72;
    }
  } else if (typeof createImageBitmap === 'function') {
    let bitmap: ImageBitmap | null = null;
    try {
      bitmap = await createImageBitmap(artifact, { resizeWidth: width, resizeHeight: height, resizeQuality: 'high' });
      const canvas: HTMLCanvasElement | OffscreenCanvas = typeof OffscreenCanvas !== 'undefined'
        ? new OffscreenCanvas(width, height)
        : (() => { const element = document.createElement('canvas'); element.width = width; element.height = height; return element; })();
      const context = canvas.getContext('2d');
      if (!context || !('drawImage' in context)) return null;
      context.drawImage(bitmap, 0, 0, width, height);
      previewBlob = await canvasPngBlob(canvas);
    } catch {
      return null;
    } finally {
      bitmap?.close();
    }
  }
  if (!previewBlob || previewBlob.size > maxBytes) return null;
  return reviewedPreviewSnapshot(previewBlob, sourcePixels.width, sourcePixels.height, width, height);
}

function normalizeExportFileName(name: string, format: ExportRequest['format']): string {
  // Matches exportFileNamePreview without pulling summary.ts -> gimpshop.ts into composite-export.
  return fitExportFileName(sanitizeFileName(stripExportExtension(name)), '', `.${exportExtension(format)}`);
}

/** A name that was asked for is kept; the photo's own makes room when a file was already exported under it. */
function exportNameFor(requested: string | undefined, documentName: string, format: ExportRequest['format'], { width, height }: { width: number; height: number }): string {
  return requested ? normalizeExportFileName(requested, format)
    : freeExportName(normalizeExportFileName(documentName, format), (fileName) => [{ fileName, width, height }], exportedNames());
}

/**
 * Output size of a document or selection export, known without reading pixels
 * (same clipping as `scopedExportPixels16`); null for the active layer, whose
 * size comes from its alpha after readback.
 */
function nativeScopeSize(document: { width: number; height: number; selection: { bounds?: { x: number; y: number; w: number; h: number } | null } | null }, scope: ExportRequest['scope']): { width: number; height: number } | null {
  if (scope === undefined || scope === 'document') return { width: document.width, height: document.height };
  if (scope !== 'selection') return null;
  const rect = document.selection?.bounds;
  if (!rect) return null;
  const x = Math.max(0, Math.min(document.width - 1, Math.floor(rect.x)));
  const y = Math.max(0, Math.min(document.height - 1, Math.floor(rect.y)));
  const right = Math.max(x + 1, Math.min(document.width, Math.ceil(rect.x + rect.w)));
  const bottom = Math.max(y + 1, Math.min(document.height, Math.ceil(rect.y + rect.h)));
  return { width: right - x, height: bottom - y };
}

function samePixels(current: EditorDocument | null, captured: EditorDocument): boolean {
  return current !== null && current.id === captured.id && current.revision === captured.revision && current.layers === captured.layers
    && current.lutAssets === captured.lutAssets && current.width === captured.width && current.height === captured.height;
}

type LoadedCompositeExportActions = Omit<CompositeExportActions, 'copyCompositeToClipboard' | 'deepColorExportAvailable' | 'discardPreparedExport' | 'readExportPreviewPixels' | 'exportComposite' | 'quickExportPng'> & {
  /** `holdLayers` keeps the chosen layers for a paste in this app; only Copy passes it. */
  readonly prepareClipboardCopy: (openedId: string, requestedScale?: ClipboardImageScale, requestedScope?: ClipboardCopyScope,
    holdLayers?: typeof import('./pasteCopiedLayers').holdChosenLayers) => Promise<PreparedImageCopy & { readonly message: string }>;
  readonly clipboardCopyFailure: (openedId: string, error: unknown) => string;
};

export function createCompositeExportActions(ports: CompositeExportPorts): LoadedCompositeExportActions {
  const {
    compositeSnapshotIdentityMatches,
    compositorRef,
    consumedReviewedExportsRef,
    hasInlineTextDraft,
    rememberRecentFile,
    reviewedExportSourceFitsBound,
    reviewedExportsRef,
    showToast,
  } = ports;

  const assertTextEditSettled = (documentId: string) => {
    if (hasInlineTextDraft(documentId)) throw new ExportRefusal(EXPORT_DELIVERY_COPY.activeTextEdit);
  };

  const LOWEST_FITTED_QUALITY = 10;

  /** A file the Mac app knows did not arrive may be exported again without a doubt about a second copy. */
  const handOver = async (blob: Blob, fileName: string, delivery: { current: ExportDeliveryOutcome } | undefined) => {
    try {
      await saveToDownloads(blob, fileName);
    } catch (error) {
      if (delivery && error instanceof DownloadNotSavedError && error.shortfall !== 'unknown') delivery.current = { status: 'not-requested', fileName };
      throw error;
    }
  };

  const runCompositeExport = async ({ fileName: requestedFileName, format, metadata, metadataPolicy, preset, resize, squareSize, signal, quality, scale, background, scope = 'document', beforeDownload, bitDepth, sourceExpectation, maxBytes, fitQualityToLimit, ppi, reduceToFit, outcomeShown, takeFile, layerId }: InteractiveExportRequest, delivery?: { current: ExportDeliveryOutcome }) => {
      const compositor = compositorRef.current;
      const { document: currentDocument, documentReplacementEpoch } = useEditorStore.getState();

      if (sourceExpectation && !exportSourceMatches(sourceExpectation, currentDocument, documentReplacementEpoch)) {
        throw new ExportSourceChangedError();
      }

      if (!compositor || compositor.isContextLost?.() || !currentDocument) {
        const failure = new ExportRefusal(EXPORT_DELIVERY_COPY.unavailable);
        if (!delivery) showToast(failure.message, 'error');
        throw failure;
      }

      await awaitPendingFullResolutionUpgrade(currentDocument.id);

      const operation = exportOperation(currentDocument.id, { bitDepth, fileName: requestedFileName, format, scope });
      const finishNotice = (message: string, action?: NotificationAction) => showToast(message, 'success', action, undefined,
        outcomeShown ? quietNotificationPolicy(currentDocument.id, operation) : { ...operationNotificationPolicy(currentDocument.id, 'success', operation), replaceKey: exportReplaceKey(currentDocument.id) });
      let captureStarted = false;
      let encodedBytes: number | undefined;
      let handoffCompleted = false;
      try {
        if (signal?.aborted) throw new ExportRefusal(EXPORT_DELIVERY_COPY.canceled);
        // Inline text is shown in the overlay, so committed pixel readback cannot include the draft.
        assertTextEditSettled(currentDocument.id);
        validateExportMaxBytes(maxBytes);
        if (format === 'tiff' && bitDepth === 16) {
          // Deep-color path (ADR 0017): float readback, quantize, lazy 16-bit
          // codec. Never touches canvas2d or an 8-bit intermediate, so there
          // is no resampling — the dialog locks the size queue to 1x and this
          // branch fails closed rather than silently degrade.
          if (!compositor.deepColorReadbackSupported()) {
            throw new ExportRefusal(EXPORT_DELIVERY_COPY.deepUnavailable);
          }

          if (scale !== undefined && Math.abs(scale - 1) > 0.0001) {
            throw new ExportRefusal(EXPORT_DELIVERY_COPY.deepNative);
          }

          // The 8-bit rules decide here too: the preset's metadata policy, and
          // a resize or square size that would change the native scope size
          // is refused in words rather than silently written at native size.
          const sizeOptions16 = { format, metadata, metadataPolicy, preset, resize, scale, squareSize };
          const assertNativeSize16 = (native: { width: number; height: number }) => {
            const resolved = resolveExportOptions(native, sizeOptions16);
            const size = exportEncodedSize(native.width, native.height, resolved);
            if (size.width !== native.width || size.height !== native.height) {
              throw new ExportRefusal(EXPORT_DELIVERY_COPY.deepNative);
            }
            return resolved;
          };
          // Document and selection sizes are known before the float readback,
          // so a size change is refused without paying for it; the active
          // layer's size comes from its pixels and is checked after.
          const knownNative16 = nativeScopeSize(currentDocument, scope);
          if (knownNative16) assertNativeSize16(knownNative16);

          if (sourceExpectation) {
            const current = useEditorStore.getState();
            if (!exportSourceMatches(sourceExpectation, current.document, current.documentReplacementEpoch)) throw new ExportSourceChangedError();
          }
          captureStarted = true;
          const pixels16 = scopedExportPixels16(compositor, currentDocument, scope);
          const resolved16 = assertNativeSize16(pixels16);
          const flattenAlpha16 = background === 'white' || background === 'black';
          const matte16: [number, number, number] = background === 'black' ? [0, 0, 0] : [65_535, 65_535, 65_535];
          const metadata16 = resolved16.metadata;
          const deepBlob = await encodeDeepPixelsToBlob(pixels16, {
            flattenAlpha: flattenAlpha16,
            matte16,
            ...(metadata16 ? { metadata: metadata16 } : {}),
            aiMade: exportAiMark(currentDocument, scope),
            resolution: ppi ?? currentDocument.dpi,
          }, signal);
          encodedBytes = deepBlob.size;
          if (signal?.aborted) throw new ExportRefusal(EXPORT_DELIVERY_COPY.canceled);
          assertExportByteLimit(deepBlob.size, maxBytes);
          if (takeFile) {
            assertTextEditSettled(currentDocument.id);
            takeFile({ blob: deepBlob, fileName: normalizeExportFileName(requestedFileName || currentDocument.name, format), width: pixels16.width, height: pixels16.height });
            return;
          }
          const deepFileName = exportNameFor(requestedFileName, currentDocument.name, format, pixels16);
          await beforeDownload?.();
          if (signal?.aborted) throw new ExportRefusal(EXPORT_DELIVERY_COPY.canceled);
          assertTextEditSettled(currentDocument.id);
          if (delivery) delivery.current = { status: 'request-unconfirmed', fileName: deepFileName };
          await handOver(deepBlob, deepFileName, delivery);
          rememberExportedName(deepFileName, exportSizeTag(pixels16.width, pixels16.height));
          handoffCompleted = true;
          if (delivery) delivery.current = { status: 'download-requested', fileName: deepFileName, byteSize: deepBlob.size };
          rememberRecentFile(deepFileName, 'export');
          const revealAction = revealSavedFileAction(deepFileName);
          finishNotice(imageExportedCopy(deepFileName), revealAction);
          return;
        }

        if (sourceExpectation) {
          const current = useEditorStore.getState();
          if (!exportSourceMatches(sourceExpectation, current.document, current.documentReplacementEpoch)) throw new ExportSourceChangedError();
        }
        captureStarted = true;
        const capturedRevision = currentDocument.revision;
        const written = layerId ? { ...currentDocument, activeLayerId: layerId } : currentDocument;
        const pixels = await scopedExportPixelsAsync(compositor, written, scope, () => {
          const current = useEditorStore.getState();
          // A file made ahead of a drag outlives the choice of a layer, which replaces the document and changes no pixel.
          return !signal?.aborted && (current.document === currentDocument || (takeFile !== undefined && samePixels(current.document, currentDocument)))
            && currentDocument.revision === capturedRevision;
        });
        checkedRgba8BufferByteLength(pixels.width, pixels.height, 'Export image');
        const size: FittedExportSize = reduceToFit
          ? fitExportSize(pixels.width, pixels.height, { scale, squareSize }, [format]) : { scale, squareSize };
        // The document's authoring density reaches the flat writers here: PDF
        // page geometry, TIFF 282/283/296, BMP pels-per-meter, PNG pHYs, JFIF.
        const options = exportEncodeOptions({ aiMade: exportAiMark(written, scope), background, format, metadata, metadataPolicy, preset, quality, resize,
          scale: size.scale, squareSize: size.squareSize }, ppi ?? currentDocument.dpi);
        const usesQuality = format === 'jpeg' || format === 'webp' || format === 'avif' || (format === 'pdf' && background !== 'transparent');
        let blob: Blob;
        let fittedQuality: number | undefined;
        if (fitQualityToLimit && maxBytes !== undefined && usesQuality) {
          const top = Math.max(1, Math.min(100, Math.round((options.quality ?? 0.92) * 100)));
          const encodeAt = (percent: number) => encodePixelsToBlob(pixels, { ...options, quality: percent / 100 }, false, signal);
          blob = await encodeAt(top);
          if (!signal?.aborted && blob.size > maxBytes && top > LOWEST_FITTED_QUALITY) {
            const lowest = await encodeAt(LOWEST_FITTED_QUALITY);
            if (!signal?.aborted && lowest.size <= maxBytes) {
              let low = LOWEST_FITTED_QUALITY, high = top;
              blob = lowest;
              while (high - low > 1 && !signal?.aborted) {
                const mid = Math.floor((low + high) / 2);
                const candidate = await encodeAt(mid);
                if (signal?.aborted) break;
                if (candidate.size <= maxBytes) { low = mid; blob = candidate; }
                else high = mid;
              }
              fittedQuality = low / 100;
            } else {
              blob = lowest;
            }
          }
        } else {
          blob = await encodePixelsToBlob(pixels, options, true, signal);
        }
        encodedBytes = blob.size;
        if (signal?.aborted) throw new ExportRefusal(EXPORT_DELIVERY_COPY.canceled);
        assertExportByteLimit(blob.size, maxBytes);
        const encoded = exportEncodedSize(pixels.width, pixels.height, options);
        if (takeFile) {
          assertTextEditSettled(currentDocument.id);
          takeFile({ blob, fileName: normalizeExportFileName(requestedFileName || currentDocument.name, format), ...encoded });
          return;
        }
        const fileName = exportNameFor(requestedFileName, currentDocument.name, format, encoded);
        // A long encode can outlive an automation lease. Re-establish its durable
        // fence before the browser download, recent entry and completion notice.
        await beforeDownload?.();
        if (signal?.aborted) throw new ExportRefusal(EXPORT_DELIVERY_COPY.canceled);
        assertTextEditSettled(currentDocument.id);
        if (delivery) delivery.current = { status: 'request-unconfirmed', fileName };
        await handOver(blob, fileName, delivery);
        rememberExportedName(fileName, exportSizeTag(encoded.width, encoded.height));
        handoffCompleted = true;
        if (delivery) delivery.current = {
          status: 'download-requested', fileName, byteSize: blob.size,
          ...(fittedQuality !== undefined ? { fittedQuality } : {}),
        };
        rememberRecentFile(fileName, 'export');
        if (isBrowserDisplayableExportFormat(format)) rememberExportThumbnail(fileName, blob, encoded.width, encoded.height);
        const smaller = Math.max(encoded.width, encoded.height) < Math.max(pixels.width, pixels.height);
        // The desktop app saved it to Downloads: offer Finder instead of a preview tab.
        const finished = size.reducedTo
          ? EXPORT_DELIVERY_COPY.reducedToFit(imageExportedCopy(fileName), dimensionText(size.reducedTo.width, size.reducedTo.height))
          : smaller ? EXPORT_DELIVERY_COPY.smaller(imageExportedCopy(fileName), dimensionText(encoded.width, encoded.height, ''),
            scope === 'document' ? 'photo' : scope === 'selection' ? 'selection' : 'layer')
            : imageExportedCopy(fileName);
        const revealAction = revealSavedFileAction(fileName);
        if (revealAction) finishNotice(finished, revealAction);
        else if (!outcomeShown && (isBrowserDisplayableExportFormat(format) || format === 'pdf') && typeof URL.createObjectURL === 'function') {
          const previewUrl = URL.createObjectURL(blob);
          window.setTimeout(() => URL.revokeObjectURL(previewUrl), 60_000);
          finishNotice(finished, { label: 'Show', run: () => { window.open(previewUrl, '_blank', 'noopener'); } });
        } else finishNotice(finished);
      } catch (error) {
        const quota = !signal?.aborted && !handoffCompleted && isQuotaExceededError(error);
        const refusal = quota ? new StorageFullError(STORAGE_FULL_OPERATION.exportFile, encodedBytes) : error;
        // The human adapter publishes its classified receipt in the dialog.
        if (delivery) throw signal?.aborted ? new ExportRefusal(EXPORT_DELIVERY_COPY.canceled) : refusal;
        if (sourceExpectation && !captureStarted && error instanceof ExportSourceChangedError) throw error;
        const failure = refusal instanceof Error && !(refusal instanceof ExportSourceChangedError) ? refusal : new Error(EXPORT_DELIVERY_COPY.failed);
        const message = exportDeliveryReason(failure);
        showToast(message, 'error', quota ? { label: OPEN_PROJECTS_FOR_STORAGE, run: openProjectsForStorage } : undefined, undefined,
          operationNotificationPolicy(currentDocument.id, 'error', operation));
        throw failure;
      }
    };

  const exportCompositeWithMetadata = async (request: InteractiveExportRequest): Promise<ExportDeliveryOutcome> => {
      const delivery: { current: ExportDeliveryOutcome } = {
        current: {
          status: 'not-requested',
          fileName: normalizeExportFileName(request.fileName || useEditorStore.getState().document?.name || '', request.format),
        },
      };
      try {
        await runCompositeExport(request, delivery);
        return delivery.current;
      } catch (error) {
        return {
          ...delivery.current,
          reason: exportDeliveryReason(error, delivery.current.status),
          ...(error instanceof StorageFullError ? { storageFull: true as const } : {}),
          ...(delivery.current.status === 'not-requested' && error instanceof ExportSourceChangedError ? { sourceChanged: true as const } : {}),
        };
      }
    };

  const prepareReviewedExport = async ({
      expectedDocument,
      expectedRevision,
      maxBytes,
      maxPixels,
      previewMaxBytes = 256 * 1024,
      previewMaxEdge = 256,
      fileName: requestedFileName,
      format,
      quality,
      scale,
      background,
      scope = 'document',
    }: ReviewedExportPreparationRequest): Promise<PreparedReviewedExport | null> => {
      const compositor = compositorRef.current;
      const currentDocument = useEditorStore.getState().document;
      if (!compositor || compositor.isContextLost?.() || !currentDocument || !compositeSnapshotIdentityMatches(currentDocument, expectedDocument, expectedDocument.id, expectedRevision)) return null;
      if (!Number.isSafeInteger(maxPixels) || maxPixels < 1 || !Number.isSafeInteger(maxBytes) || maxBytes < 1
        || !Number.isSafeInteger(previewMaxBytes) || previewMaxBytes < 16_384 || previewMaxBytes > 1_500_000
        || !Number.isSafeInteger(previewMaxEdge) || previewMaxEdge < 32 || previewMaxEdge > 1280) return null;

      let unpublishedPreviewUrl: string | null = null;
      try {
        // Drop prior entries whose document identity was replaced. Retaining a
        // Blob after an ABA/tab replacement serves no valid review and keeps a
        // needless document reference alive until unmount.
        for (const [handle, entry] of reviewedExportsRef.current) {
          if (!compositeSnapshotIdentityMatches(currentDocument, entry.expectedDocument, entry.expectedDocument.id, entry.expectedRevision)) {
            if (entry.previewUrl) URL.revokeObjectURL(entry.previewUrl);
            reviewedExportsRef.current.delete(handle);
          }
        }
        // Bound before any full-resolution CPU/GPU readback. Downscaling an
        // encoded output does not make an unbounded source readback safe.
        const sourcePixels = scope === 'selection' && currentDocument.selection?.bounds
          ? Math.ceil(currentDocument.selection.bounds.w) * Math.ceil(currentDocument.selection.bounds.h)
          : scope === 'active-layer'
            ? (() => { const layer = findLayerById(currentDocument.layers, currentDocument.activeLayerId); return layer ? layer.size.w * layer.size.h : 0; })()
            : currentDocument.width * currentDocument.height;
        if (!Number.isSafeInteger(sourcePixels) || sourcePixels < 1 || sourcePixels > maxPixels) return null;

        const pixels = scopedExportPixels(compositor, currentDocument, scope);
        if (!reviewedExportSourceFitsBound(pixels.width, pixels.height, maxPixels)) return null;
        checkedRgba8BufferByteLength(pixels.width, pixels.height, 'Reviewed export image');
        if (!compositeSnapshotIdentityMatches(useEditorStore.getState().document, expectedDocument, expectedDocument.id, expectedRevision)) return null;
        const outputScale = Number.isFinite(scale) && (scale ?? 0) > 0 ? scale! : 1;
        const outputWidth = Math.max(1, Math.round(pixels.width * outputScale));
        const outputHeight = Math.max(1, Math.round(pixels.height * outputScale));
        if (!Number.isSafeInteger(outputWidth) || !Number.isSafeInteger(outputHeight) || outputWidth * outputHeight > maxPixels || outputWidth * outputHeight > 268_435_456) return null;
        const matte: [number, number, number] = background === 'black' ? [0, 0, 0] : [255, 255, 255];
        const flattenAlpha = background === 'white' || background === 'black';
        const blob = await encodePixelsToBlob(pixels, { format, quality, matte, resolution: currentDocument.dpi, scale, flattenAlpha,
          aiMade: exportAiMark(currentDocument, scope) });
        if (blob.size > maxBytes || !await blobMatchesExportFormat(blob, format) || !compositeSnapshotIdentityMatches(useEditorStore.getState().document, expectedDocument, expectedDocument.id, expectedRevision)) return null;
        const digest = await sha256Blob(blob, { domain: 'gimpshop-reviewed-export-v1' });
        if (!compositeSnapshotIdentityMatches(useEditorStore.getState().document, expectedDocument, expectedDocument.id, expectedRevision)) return null;

        // The final review must render the exact artifact that will cross the
        // browser download boundary—not a separate PNG sample. The encoded
        // Blob is already within the approved output budget; no second full
        // resolution image allocation is permitted here.
        const preview = await createBoundedReviewedExportPreview(blob, pixels, format, outputScale, matte, flattenAlpha, previewMaxBytes, previewMaxEdge);
        if (!preview) return null;
        unpublishedPreviewUrl = preview.objectUrl ?? null;
        if (!compositeSnapshotIdentityMatches(useEditorStore.getState().document, expectedDocument, expectedDocument.id, expectedRevision)) {
          if (unpublishedPreviewUrl) URL.revokeObjectURL(unpublishedPreviewUrl);
          return null;
        }

        const handle = createId('reviewed-export');
        const normalizedName = requestedFileName
          ? normalizeExportFileName(requestedFileName, format)
          : normalizeExportFileName(currentDocument.name, format);
        reviewedExportsRef.current.set(handle, { blob, consumed: false, digest, expectedDocument, expectedRevision, fileName: normalizedName, previewUrl: preview.objectUrl ?? null });
        unpublishedPreviewUrl = null;
        return Object.freeze({
          byteLength: blob.size,
          digest,
          fileName: normalizedName,
          format,
          handle,
          height: outputHeight,
          preview,
          previewArtifactDigest: digest,
          previewKind: format === 'tiff' ? 'tiff-source-thumbnail' : 'exact-artifact',
          receiptStatus: 'prepared' as const,
          width: outputWidth,
        });
      } catch (error) {
        if (unpublishedPreviewUrl) URL.revokeObjectURL(unpublishedPreviewUrl);
        // The caller can act on this one, so it gets the reason instead of a bare "could not be prepared".
        if (isWebpRefusal(error)) throw error;
        return null;
      }
    };

  const downloadPreparedExport = async (handle: string, beforeDownload?: () => Promise<void>): Promise<ReviewedExportDownloadResult> => {
    const prepared = reviewedExportsRef.current.get(handle);
    if (!prepared) return Object.freeze({ status: consumedReviewedExportsRef.current.has(handle) ? 'consumed' as const : 'unavailable' as const });
    // Consume before awaiting the final external-effect fence. A retry after a
    // browser click is fundamentally ambiguous, so no handle can be replayed.
    prepared.consumed = true;
    reviewedExportsRef.current.delete(handle);
    consumedReviewedExportsRef.current.add(handle);
    if (prepared.previewUrl) URL.revokeObjectURL(prepared.previewUrl);
    if (!compositeSnapshotIdentityMatches(useEditorStore.getState().document, prepared.expectedDocument, prepared.expectedDocument.id, prepared.expectedRevision)) return Object.freeze({ status: 'stale' as const });
    try {
      await beforeDownload?.();
      if (!compositeSnapshotIdentityMatches(useEditorStore.getState().document, prepared.expectedDocument, prepared.expectedDocument.id, prepared.expectedRevision)) return Object.freeze({ status: 'stale' as const });
      await saveToDownloads(prepared.blob, prepared.fileName);
      return Object.freeze({ status: 'download-requested' as const, fileName: prepared.fileName, digest: prepared.digest });
    } catch {
      // It stays consumed: an exception from the browser layer cannot prove a
      // save did not start, and callers must report this as an uncertain I/O.
      return Object.freeze({ status: 'consumed' as const });
    }
  };

  /** The PNG for a copy whose clipboard write has already begun; `message` announces it once the clipboard has it. */
  const prepareClipboardCopy: LoadedCompositeExportActions['prepareClipboardCopy'] = async (openedId, requestedScale, requestedScope, holdLayers) => {
      // Until the full photo has loaded, the canvas holds a smaller stand-in for it.
      await awaitPendingFullResolutionUpgrade(openedId);
      const compositor = compositorRef.current;
      const currentDocument = useEditorStore.getState().document;
      if (currentDocument?.id !== openedId) throw new ImageCopyRefusal(CLIPBOARD_COPY_IMAGE_COPY.changed);
      if (!compositor || compositor.isContextLost?.()) throw new Error('No renderer.');
      const selected = Boolean(currentDocument.selection?.bounds);
      const scope = requestedScope && requestedScope !== 'layers' ? requestedScope : selected ? 'selection' : 'document';
      if (scope === 'selection' && !selected) throw new ImageCopyRefusal(CLIPBOARD_SELECTION_COPY.empty);
      // Held before the first wait: a layer deleted right after the copy is still pasted.
      const held = scope === 'document' ? holdLayers?.(compositor, currentDocument) : null;
      try {
        const copied = await clipboardCopyPixels(compositor, currentDocument, scope);
        if (!copied || (scope !== 'document' && !hasVisiblePixels(copied.pixels.data))) {
          throw new ImageCopyRefusal(scope === 'selection' ? CLIPBOARD_SELECTION_COPY.transparent : CLIPBOARD_COPY_IMAGE_COPY.layerTransparent);
        }
        const { scale } = checkedClipboardImageTargetDimensions(copied.region.w, copied.region.h, requestedScale);
        const aiMade = exportAiMark(currentDocument, scope);
        const blob = await encodePixelsToBlob(copied.pixels, { format: 'png', quickPng: true, scale, ...(aiMade ? { aiMade } : {}) }, true);
        return {
          blob,
          region: scale === 1 ? copiedRegionOf(currentDocument, copied.region, aiMadeInExport(currentDocument, scope)) : null,
          kept: held && keptForPaste({ ...held, picture: blob }),
          message: held ? CLIPBOARD_COPY_IMAGE_COPY.layersCopied(held.what) : scope === 'active-layer' ? CLIPBOARD_COPY_IMAGE_COPY.layerCopied
            : clipboardImageSuccessMessage(scope === 'selection' ? 'copy-selection' : 'copy-image', scale),
        };
      } catch (error) {
        held?.release();
        throw error;
      }
  };

  const clipboardCopyFailure = (openedId: string, error: unknown): string => fullResolutionBlockReason(openedId) ?? clipboardCopyFailureMessage(error);

  return {
    clipboardCopyFailure,
    downloadPreparedExport,
    exportCompositeWithMetadata,
    prepareClipboardCopy,
    prepareReviewedExport,
    runCompositeExport,
  };
}
