import { useMemo, type MutableRefObject } from 'react';
import type { Compositor } from '@/engine/Compositor';
import { ImageCopyRefusal, imageCopyInProgress, writeImageToClipboard } from '@/lib/clipboard/clipboardImageWrite';
import { CLIPBOARD_COPY_IMAGE_COPY, CLIPBOARD_SELECTION_COPY, type ClipboardCopyScope, type ClipboardImageScale } from '@/lib/clipboard/clipboardImage';
import { EXPORT_FAILED_COPY } from '@/lib/export/exportFailedCopy';
import type { ExportDeliveryOutcome } from '@/lib/export/exportDeliveryOutcome';
import type { NotificationPolicy } from '@/lib/platform/notifications';
import { hasPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { releasedStrokeFinished } from '@/state/releasedStroke';
import type { RecentFileKind } from '@/lib/recent/recentFiles';
import type { Document as EditorDocument } from '@/model/Document';
import type { ExportRequest, InteractiveExportRequest, PreparedReviewedExport, ReviewedExportDownloadResult, ReviewedExportPreparationRequest, ToastAction, ToastTone } from '@/ui/canvas/CanvasActionsContext';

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
  readonly hasInlineTextDraft: (documentId: string) => boolean;
  readonly reviewedExportsRef: MutableRefObject<Map<string, ReviewedExportRecord>>;
  readonly rememberRecentFile: (name: string, kind: RecentFileKind) => void;
  readonly showToast: (message: string, tone?: ToastTone, action?: ToastAction, details?: undefined, policy?: NotificationPolicy) => void;
  readonly compositeSnapshotIdentityMatches: (
    current: EditorDocument | null,
    expectedDocument: EditorDocument,
    expectedDocumentId: string | undefined,
    expectedRevision: number | undefined,
  ) => boolean;
  readonly reviewedExportSourceFitsBound: (width: number, height: number, maxPixels: number) => boolean;
}

export interface ExportPreviewPixelsRequest {
  document: EditorDocument;
  revision: number;
  signal: AbortSignal;
  scope: import('@/ui/canvas/CanvasActionsContext').ExportScope;
  rects?: readonly { x: number; y: number; w: number; h: number }[];
  rect?: { x: number; y: number; w: number; h: number };
  /** With `rect`: the photo before its adjustment layers, for a color that will sit beneath them. */
  hideAdjustmentLayers?: boolean;
}

export interface CompositeExportActions {
  readonly readExportPreviewPixels: (request: ExportPreviewPixelsRequest) => Promise<import('@/lib/export/exportFormats').PixelBuffer | null>;
  readonly runCompositeExport: (request: InteractiveExportRequest) => Promise<void>;
  readonly exportComposite: (request: ExportRequest) => Promise<void>;
  readonly exportCompositeWithMetadata: (request: InteractiveExportRequest) => Promise<ExportDeliveryOutcome>;
  readonly deepColorExportAvailable: () => boolean;
  readonly prepareReviewedExport: (request: ReviewedExportPreparationRequest) => Promise<PreparedReviewedExport | null>;
  readonly downloadPreparedExport: (handle: string, beforeDownload?: () => Promise<void>) => Promise<ReviewedExportDownloadResult>;
  readonly discardPreparedExport: (handle: string) => void;
  readonly quickExportPng: () => Promise<void>;
  readonly copyCompositeToClipboard: (requestedScale?: ClipboardImageScale, scope?: ClipboardCopyScope) => Promise<void>;
}

/** Export work loads on an export or clipboard action; capability checks and release stay synchronous. */
export function useCompositeExport(ports: CompositeExportPorts): CompositeExportActions {
  const { compositeSnapshotIdentityMatches, compositorRef, consumedReviewedExportsRef, hasInlineTextDraft, rememberRecentFile,
    reviewedExportSourceFitsBound, reviewedExportsRef, showToast } = ports;
  return useMemo(() => {
    const captured = { compositeSnapshotIdentityMatches, compositorRef, consumedReviewedExportsRef, hasInlineTextDraft, rememberRecentFile,
      reviewedExportSourceFitsBound, reviewedExportsRef, showToast };
    let pending: Promise<ReturnType<typeof import('./compositeExportActions').createCompositeExportActions>> | null = null;
    const load = () => {
      pending ??= import('./compositeExportActions').then(module => module.createCompositeExportActions(captured)).catch((error: unknown) => {
        pending = null;
        // Only the module load can fail here, so no refusal the export code authored can reach this toast; reading
        // `exportDeliveryReason` for it put the encoder pool in start-up.
        showToast(EXPORT_FAILED_COPY, 'error');
        throw error;
      });
      return pending;
    };
    let runningCopy = null as { document: EditorDocument; epoch: number; scale: ClipboardImageScale | undefined; scope: ClipboardCopyScope | undefined; done: Promise<void> } | null;
    /** The photo asked for, with the stroke just let go in it. Another photo that came to the front meanwhile is not it. */
    const finishStroke = async (asked: EditorDocument): Promise<EditorDocument> => {
      await releasedStrokeFinished();
      const { document } = useEditorStore.getState();
      return document?.id === asked.id ? document : asked;
    };
    const captureRequest = async (request: InteractiveExportRequest): Promise<InteractiveExportRequest> => {
      const { document, documentReplacementEpoch } = useEditorStore.getState();
      if (document && hasPendingRasterCommit()) {
        const finished = await finishStroke(document);
        const { sourceExpectation: expected } = request;
        if (expected && expected.document.deref() !== document) return request;
        return { ...request, sourceExpectation: { replacementEpoch: documentReplacementEpoch, retired: false, ...expected, document: new WeakRef(finished) } };
      }
      return request.sourceExpectation || !document ? request : {
        ...request,
        sourceExpectation: { document: new WeakRef(document), replacementEpoch: documentReplacementEpoch, retired: false },
      };
    };
    const exportComposite = async (request: ExportRequest) => {
      const capturedRequest = await captureRequest({ ...request, metadata: undefined });
      return (await load()).runCompositeExport(capturedRequest);
    };
    return {
      runCompositeExport: async request => {
        const capturedRequest = await captureRequest(request);
        return (await load()).runCompositeExport(capturedRequest);
      },
      readExportPreviewPixels: async ({ document, revision, signal, scope, rect, rects, hideAdjustmentLayers }) => {
        const isCurrent = () => !signal.aborted && useEditorStore.getState().document === document && document.revision === revision;
        const compositor = compositorRef.current;
        if (!compositor || compositor.isContextLost?.() || !isCurrent()) return null;
        const { awaitPendingFullResolutionUpgrade } = await import('@/lib/shell/hubOpenTransition');
        await awaitPendingFullResolutionUpgrade(document.id);
        if (!isCurrent()) return null;
        if (rects) {
          if (scope !== 'document' || rects.length < 1 || rects.length > 64) return null;
          const columns = Math.ceil(Math.sqrt(rects.length));
          const bounds = { x: 0, y: 0, w: columns * rects[0]!.w, h: Math.ceil(rects.length / columns) * rects[0]!.h };
          const { readPixelOnlyDocumentOutput } = await import('@/lib/pixelOutput');
          const pixels = await readPixelOnlyDocumentOutput('export', document, target => compositor.readCompositeRegionPixelsSrgbAsync(target, bounds, signal, rects));
          return isCurrent() ? pixels : null;
        }
        if (rect) {
          if (scope !== 'document' || ![rect.x, rect.y, rect.w, rect.h].every(Number.isSafeInteger)
            || rect.x < 0 || rect.y < 0 || rect.w < 1 || rect.h < 1
            || rect.x + rect.w > document.width || rect.y + rect.h > document.height) return null;
          const { readPixelOnlyDocumentOutput } = await import('@/lib/pixelOutput');
          const source = hideAdjustmentLayers && document.layers.some(layer => layer.type === 'adjustment' && layer.visible)
            ? { ...document, layers: document.layers.map(layer => layer.type === 'adjustment' ? { ...layer, visible: false } : layer) } : document;
          const pixels = await readPixelOnlyDocumentOutput('export', source, target => compositor.readCompositeRegionPixelsSrgbAsync(target, rect, signal));
          return isCurrent() ? pixels : null;
        }
        const { scopedExportPixelsAsync } = await import('@/ui/canvas/snapshot/exportRegions');
        const pixels = await scopedExportPixelsAsync(compositor, document, scope, isCurrent);
        return isCurrent() ? pixels : null;
      },
      exportComposite,
      exportCompositeWithMetadata: async request => {
        const capturedRequest = await captureRequest(request);
        return (await load()).exportCompositeWithMetadata(capturedRequest);
      },
      prepareReviewedExport: async request => (await load()).prepareReviewedExport(request),
      downloadPreparedExport: async (handle, beforeDownload) => (await load()).downloadPreparedExport(handle, beforeDownload),
      quickExportPng: async () => {
        try { await exportComposite({ format: 'png', quality: 1 }); } catch { /* The export action reports failure. */ }
      },
      copyCompositeToClipboard: (scale, scope) => {
        const { document, documentReplacementEpoch } = useEditorStore.getState();
        if (!document) return Promise.resolve();
        // Holding the keys down repeats the press; a second read of the same picture would add nothing.
        const running = runningCopy;
        if (running && imageCopyInProgress() && running.document === document && running.epoch === documentReplacementEpoch
          && running.scale === scale && running.scope === scope) return running.done;
        // The reader loads before the check below: from there to the submitted read nothing waits for a task, so no
        // edit, Undo or tab switch can come between.
        const stroke = hasPendingRasterCommit() ? finishStroke(document) : document;
        const prepared = Promise.all([
          stroke, load().catch(() => { throw new ImageCopyRefusal(''); }), compositorRef.current?.loadAsyncReadback(),
          // Without it the picture still goes out, as before there were layers to hold.
          scope === 'layers' ? import('./pasteCopiedLayers').catch(() => null) : null,
        ]).then(([photo, actions, reader, layers]) => {
          const current = useEditorStore.getState();
          if (current.document !== photo || current.documentReplacementEpoch !== documentReplacementEpoch) {
            throw new ImageCopyRefusal(scope === 'selection' ? CLIPBOARD_SELECTION_COPY.changed : CLIPBOARD_COPY_IMAGE_COPY.changed);
          }
          if (reader === false) throw new Error('The pixel reader did not load.');
          return actions.prepareClipboardCopy(document.id, scale, scope, layers?.holdChosenLayers);
        });
        const written = writeImageToClipboard(prepared);
        const done = (async () => {
          try {
            await written;
            showToast((await prepared).message, 'success');
          } catch (error) {
            if (error instanceof ImageCopyRefusal) {
              if (error.message) showToast(error.message, 'info');
              return;
            }
            const actions = await load().catch(() => null);
            if (actions) showToast(actions.clipboardCopyFailure(document.id, error), 'error');
          }
        })().finally(() => { if (runningCopy === copy) runningCopy = null; });
        const copy = { document, epoch: documentReplacementEpoch, scale, scope, done };
        runningCopy = copy;
        return done;
      },
      deepColorExportAvailable: () => compositorRef.current?.deepColorReadbackSupported() ?? false,
      discardPreparedExport: handle => {
        const prepared = reviewedExportsRef.current.get(handle);
        if (prepared?.previewUrl) URL.revokeObjectURL(prepared.previewUrl);
        reviewedExportsRef.current.delete(handle);
      },
    };
  }, [compositeSnapshotIdentityMatches, compositorRef, consumedReviewedExportsRef, hasInlineTextDraft, rememberRecentFile,
    reviewedExportSourceFitsBound, reviewedExportsRef, showToast]);
}
