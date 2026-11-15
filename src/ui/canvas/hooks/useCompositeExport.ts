/**
 * The composite export and clipboard family: every path that turns the live
 * composite into bytes that leave the editor — the interactive export pipeline,
 * the reviewed-export preparation/consumption ledger, the menu's quick PNG
 * export, and the clipboard copy.
 *
 * Extracted from `CanvasView.tsx` on 2026-09-16 under ADR 0068 §4 (SHAPE2 lane
 * A) with every body unchanged. The four module-scope helpers below came with
 * it because nothing outside the moved code called them. Everything the moved
 * code reads from the coordinator's closure arrives through
 * `CompositeExportPorts`; this module must never import `CanvasView.tsx` — a
 * leaf that imports its coordinator boots into a TDZ (SHAPE1's lesson).
 *
 * The one edit inside a moved body is its `useCallback` dependency array. The
 * coordinator could omit `compositorRef` and the two reviewed-export refs
 * because `react-hooks/exhaustive-deps` knows a `useRef` declared in the same
 * component is stable; a ref that arrives as a port is an ordinary value to the
 * rule, so the arrays here name their ports (the IMP61D deviation pattern).
 * Every port is the same reference the coordinator holds for the life of the
 * mount, so no callback identity changes that did not change before.
 */
import { useCallback, type MutableRefObject } from 'react';

import type { Compositor } from '@/engine/Compositor';
import { sha256Blob } from '@/lib/automation/core/digest';
import {
  checkedClipboardImageTargetDimensions,
  clipboardImageSuccessMessage,
  type ClipboardImageScale,
} from '@/lib/clipboard/clipboardImage';
import { checkedRgba8BufferByteLength } from '@/lib/dimensions';
import { blobMatchesExportFormat, canonicalExportFileName, copyImageBlobToClipboard, downloadBlob, encodeDeepPixelsToBlob, encodePixelsToBlob, type PixelBuffer as ExportPixelBuffer } from '@/lib/export/encode';
import { errorMessage } from '@/lib/platform/errors';
import { ExportSourceChangedError, exportSourceMatches } from '@/lib/export/exportSource';
import { assertExportByteLimit, EXPORT_DELIVERY_COPY, exportDeliveryReason, validateExportMaxBytes, type ExportDeliveryOutcome } from '@/lib/export/exportDeliveryOutcome';
import { readPixelOnlyDocumentOutput } from '@/lib/pixelOutput';
import { sanitizeFileName } from '@/lib/project/projectFileKinds';
import type { RecentFileKind } from '@/lib/recent/recent';
import type { Document as EditorDocument } from '@/model/Document';
import { createId, findLayerById } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { awaitPendingFullResolutionUpgrade } from '@/lib/shell/hubOpenTransition';
import type { ExportRequest, InteractiveExportRequest, PreparedReviewedExport, ReviewedExportDownloadResult, ReviewedExportPreparationRequest, ToastAction, ToastTone, CompositeSnapshot } from '@/ui/canvas/CanvasActionsContext';
import { createExactCompositeSnapshot } from '@/ui/canvas/snapshot/boundedCompositeSnapshot';
import { scopedExportPixels, scopedExportPixelsAsync, scopedExportPixels16 } from '@/ui/canvas/snapshot/exportRegions';

/** One prepared reviewed export, held only until its single download consumes it. */
export interface ReviewedExportRecord {
  blob: Blob;
  digest: string;
  expectedDocument: EditorDocument;
  expectedRevision: number;
  fileName: string;
  previewUrl: string | null;
  consumed: boolean;
}

/**
 * Everything the moved bodies read from `CanvasView`'s closure. The two
 * predicates are module functions that stay in `CanvasView.tsx` because regions
 * that did not move (the cross-document composite copy, the agent capture
 * gateway, the spatial family) read them too; they arrive as ports rather than
 * as an import so this module stays a leaf.
 */
export interface CompositeExportPorts {
  readonly compositorRef: MutableRefObject<Compositor | null>;
  readonly consumedReviewedExportsRef: MutableRefObject<Set<string>>;
  readonly reviewedExportsRef: MutableRefObject<Map<string, ReviewedExportRecord>>;
  readonly rememberRecentFile: (name: string, kind: RecentFileKind) => void;
  readonly showToast: (message: string, tone?: ToastTone, action?: ToastAction) => void;
  readonly compositeSnapshotIdentityMatches: (
    current: EditorDocument | null,
    expectedDocument: EditorDocument,
    expectedDocumentId: string | undefined,
    expectedRevision: number | undefined,
  ) => boolean;
  readonly reviewedExportSourceFitsBound: (width: number, height: number, maxPixels: number) => boolean;
}

export interface CompositeExportActions {
  readonly runCompositeExport: (request: InteractiveExportRequest) => Promise<void>;
  readonly exportComposite: (request: ExportRequest) => Promise<void>;
  readonly exportCompositeWithMetadata: (request: InteractiveExportRequest) => Promise<ExportDeliveryOutcome>;
  readonly deepColorExportAvailable: () => boolean;
  readonly prepareReviewedExport: (request: ReviewedExportPreparationRequest) => Promise<PreparedReviewedExport | null>;
  readonly downloadPreparedExport: (handle: string, beforeDownload?: () => Promise<void>) => Promise<ReviewedExportDownloadResult>;
  readonly discardPreparedExport: (handle: string) => void;
  readonly quickExportPng: () => Promise<void>;
  readonly copyCompositeToClipboard: (requestedScale?: ClipboardImageScale) => Promise<void>;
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
  return canonicalExportFileName(sanitizeFileName(name.trim().replace(/\.(?:png|jpe?g|webp|avif|tiff?)$/i, '')), format);
}

export function useCompositeExport(ports: CompositeExportPorts): CompositeExportActions {
  const {
    compositeSnapshotIdentityMatches,
    compositorRef,
    consumedReviewedExportsRef,
    rememberRecentFile,
    reviewedExportSourceFitsBound,
    reviewedExportsRef,
    showToast,
  } = ports;

  const runCompositeExport = useCallback(
    async ({ fileName: requestedFileName, format, metadata, metadataPolicy, preset, resize, quality, scale, background, scope = 'document', beforeDownload, bitDepth, sourceExpectation, maxBytes }: InteractiveExportRequest, delivery?: { current: ExportDeliveryOutcome }) => {
      const compositor = compositorRef.current;
      const { document: currentDocument, documentReplacementEpoch } = useEditorStore.getState();

      if (sourceExpectation && !exportSourceMatches(sourceExpectation, currentDocument, documentReplacementEpoch)) {
        throw new ExportSourceChangedError();
      }

      if (!compositor || !currentDocument) {
        const failure = new Error('The canvas export engine is still starting. Try again in a moment.');
        if (!delivery) showToast(failure.message, 'error');
        throw failure;
      }

      await awaitPendingFullResolutionUpgrade(currentDocument.id);

      let captureStarted = false;
      try {
        validateExportMaxBytes(maxBytes);
        if (format === 'tiff' && bitDepth === 16) {
          // Deep-color path (ADR 0017): float readback, quantize, lazy 16-bit
          // codec. Never touches canvas2d or an 8-bit intermediate, so there
          // is no resampling — the dialog locks the size queue to 1x and this
          // branch fails closed rather than silently degrade.
          if (!compositor.deepColorReadbackSupported()) {
            throw new Error("16-bit export needs the float compositing pipeline, which this device's WebGL2 lacks.");
          }

          if (scale !== undefined && Math.abs(scale - 1) > 0.0001) {
            throw new Error('16-bit TIFF exports at the native document size only.');
          }

          if (sourceExpectation) {
            const current = useEditorStore.getState();
            if (!exportSourceMatches(sourceExpectation, current.document, current.documentReplacementEpoch)) throw new ExportSourceChangedError();
          }
          captureStarted = true;
          const pixels16 = scopedExportPixels16(compositor, currentDocument, scope);
          const flattenAlpha16 = background === 'white' || background === 'black';
          const matte16: [number, number, number] = background === 'black' ? [0, 0, 0] : [65_535, 65_535, 65_535];
          const deepBlob = await encodeDeepPixelsToBlob(pixels16, {
            flattenAlpha: flattenAlpha16,
            matte16,
            ...(metadata ? { metadata } : {}),
            resolution: currentDocument.dpi,
          });
          assertExportByteLimit(deepBlob.size, maxBytes);
          const deepFileName = requestedFileName
            ? normalizeExportFileName(requestedFileName, format)
            : normalizeExportFileName(currentDocument.name, format);
          await beforeDownload?.();
          if (delivery) delivery.current = { status: 'request-unconfirmed', fileName: deepFileName };
          downloadBlob(deepBlob, deepFileName);
          if (delivery) delivery.current = { status: 'download-requested', fileName: deepFileName, byteSize: deepBlob.size };
          rememberRecentFile(deepFileName, 'export');
          showToast(`Exported ${deepFileName}`, 'success');
          return;
        }

        if (sourceExpectation) {
          const current = useEditorStore.getState();
          if (!exportSourceMatches(sourceExpectation, current.document, current.documentReplacementEpoch)) throw new ExportSourceChangedError();
        }
        captureStarted = true;
        const capturedRevision = currentDocument.revision;
        const pixels = await scopedExportPixelsAsync(compositor, currentDocument, scope, () => {
          const current = useEditorStore.getState();
          return current.document === currentDocument && currentDocument.revision === capturedRevision;
        });
        checkedRgba8BufferByteLength(pixels.width, pixels.height, 'Export image');
        const matte: [number, number, number] = background === 'black' ? [0, 0, 0] : [255, 255, 255];
        const flattenAlpha = background === 'white' || background === 'black';
        // The document's authoring density reaches the flat writers here: PDF
        // page geometry, TIFF 282/283/296, BMP pels-per-meter, PNG pHYs, JFIF.
        const blob = await encodePixelsToBlob(pixels, { format, metadata, metadataPolicy, preset, resize, quality, matte, resolution: currentDocument.dpi, scale, flattenAlpha }, true);
        assertExportByteLimit(blob.size, maxBytes);
        const fileName = requestedFileName
          ? normalizeExportFileName(requestedFileName, format)
          : normalizeExportFileName(currentDocument.name, format);
        // Encoding can monopolize the main thread long enough for an
        // automation lease to expire. Re-establish its durable fence before
        // the irrevocable browser download/recent/toast side effects.
        await beforeDownload?.();
        if (delivery) delivery.current = { status: 'request-unconfirmed', fileName };
        downloadBlob(blob, fileName);
        if (delivery) delivery.current = { status: 'download-requested', fileName, byteSize: blob.size };
        rememberRecentFile(fileName, 'export');
        showToast(`Exported ${fileName}`, 'success');
      } catch (error) {
        // The human adapter publishes its classified receipt in the dialog.
        if (delivery) throw error;
        if (sourceExpectation && !captureStarted && error instanceof ExportSourceChangedError) throw error;
        const failure = error instanceof Error && !(error instanceof ExportSourceChangedError) ? error : new Error('Export failed.');
        showToast(failure.message, 'error');
        throw failure;
      }
    },
    [compositorRef, rememberRecentFile, showToast],
  );

  const exportComposite = useCallback(
    (request: ExportRequest) => runCompositeExport({ ...request, metadata: undefined }),
    [runCompositeExport],
  );

  const exportCompositeWithMetadata = useCallback(
    async (request: InteractiveExportRequest): Promise<ExportDeliveryOutcome> => {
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
          reason: delivery.current.status === 'download-requested'
            ? EXPORT_DELIVERY_COPY.publicationWarning : exportDeliveryReason(error),
          ...(delivery.current.status === 'not-requested' && error instanceof ExportSourceChangedError ? { sourceChanged: true as const } : {}),
        };
      }
    },
    [runCompositeExport],
  );

  /** Engine capability probe for the Export dialog's 16-bit option (ADR 0017). */
  const deepColorExportAvailable = useCallback(
    () => compositorRef.current?.deepColorReadbackSupported() ?? false,
    [compositorRef],
  );

  const prepareReviewedExport = useCallback(
    async ({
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
      if (!compositor || !currentDocument || !compositeSnapshotIdentityMatches(currentDocument, expectedDocument, expectedDocument.id, expectedRevision)) return null;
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
        const blob = await encodePixelsToBlob(pixels, { format, quality, matte, resolution: currentDocument.dpi, scale, flattenAlpha });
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
      } catch {
        if (unpublishedPreviewUrl) URL.revokeObjectURL(unpublishedPreviewUrl);
        return null;
      }
    },
    [compositeSnapshotIdentityMatches, compositorRef, reviewedExportSourceFitsBound, reviewedExportsRef],
  );

  const downloadPreparedExport = useCallback(async (handle: string, beforeDownload?: () => Promise<void>): Promise<ReviewedExportDownloadResult> => {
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
      downloadBlob(prepared.blob, prepared.fileName);
      return Object.freeze({ status: 'download-requested' as const, fileName: prepared.fileName, digest: prepared.digest });
    } catch {
      // It stays consumed: an exception from the browser layer cannot prove a
      // save did not start, and callers must report this as an uncertain I/O.
      return Object.freeze({ status: 'consumed' as const });
    }
  }, [compositeSnapshotIdentityMatches, consumedReviewedExportsRef, reviewedExportsRef]);

  const discardPreparedExport = useCallback((handle: string): void => {
    // This is a release only. Unlike consumption it has no browser-I/O side
    // effect, so failed batch preparation can reliably release every blob.
    const prepared = reviewedExportsRef.current.get(handle);
    if (prepared?.previewUrl) URL.revokeObjectURL(prepared.previewUrl);
    reviewedExportsRef.current.delete(handle);
  }, [reviewedExportsRef]);

  const quickExportPng = useCallback(async () => {
    try {
      await exportComposite({ format: 'png', quality: 1 });
    } catch {
      // exportComposite already reports the failure. Menu-triggered quick
      // export has no dialog that needs a rejection to remain open.
    }
  }, [exportComposite]);

  const copyCompositeToClipboard = useCallback(async (requestedScale?: ClipboardImageScale) => {
    const compositor = compositorRef.current;
    const currentDocument = useEditorStore.getState().document;

    if (!compositor || !currentDocument) {
      return;
    }

    try {
      const { scale } = checkedClipboardImageTargetDimensions(
        currentDocument.width,
        currentDocument.height,
        requestedScale,
      );
      const pixels = readPixelOnlyDocumentOutput(
        'clipboard-copy',
        currentDocument,
        (target) => compositor.readCompositePixelsSrgb(target),
      );
      const blob = await encodePixelsToBlob(pixels, { format: 'png', scale });
      await copyImageBlobToClipboard(blob);
      showToast(clipboardImageSuccessMessage('copy-image', scale), 'success');
    } catch (error) {
      showToast(errorMessage(error, 'Copy to clipboard failed.'), 'error');
    }
  }, [compositorRef, showToast]);

  return {
    copyCompositeToClipboard,
    deepColorExportAvailable,
    discardPreparedExport,
    downloadPreparedExport,
    exportComposite,
    exportCompositeWithMetadata,
    prepareReviewedExport,
    quickExportPng,
    runCompositeExport,
  };
}
