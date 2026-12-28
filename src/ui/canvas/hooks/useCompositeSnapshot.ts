import { useCallback, type MutableRefObject } from 'react';
import type { Compositor } from '@/engine/Compositor';
import { parseAgentDocumentPixelRectV2 } from '@/lib/automation/agent/agentObservationContractV2';
import { checkedRgba8BufferByteLength } from '@/lib/dimensions';
import { encodePixelsToBlob } from '@/lib/export/exportFormats';
import { HISTORY_THUMBNAIL_MAX_EDGE } from '@/lib/history/historyVisuals';
import { STORED_PICTURE_EDGE } from '@/lib/library/thumbnailBudget';
import { readPixelOnlyDocumentOutput, type PixelOutputPurpose } from '@/lib/pixelOutput';
import type { Document } from '@/model/Document';
import { hasPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { currentHistoryIndex } from '@/state/history';
import type { CompositeSnapshot, CompositeSnapshotRequest } from '@/ui/canvas/CanvasActionsContext';
import { attachSourceRawDigest, compositeSnapshotIdentityMatches } from '@/ui/canvas/compositeSnapshotIdentity';
import { digestPlacedDocumentCompositePixels, placeDocumentCompositeCopyFitsReadbackBound } from '@/ui/canvas/placeDocumentCompositeCopy';
import { createExactCompositeSnapshot, encodeBoundedCompositeSnapshot } from '@/ui/canvas/snapshot/boundedCompositeSnapshot';
import { scopedExportPixelsAsync, scopedExportPixels } from '@/ui/canvas/lazyCanvasEditing';
import { encodePhotoThumbnail } from '@/ui/canvas/snapshot/photoThumbnailEncode';
import { blobToDataUrl, encodePreparedBoundedPng, prepareBoundedPngSource } from '@/ui/canvas/snapshot/snapshotEncode';
import type { DocumentIOPorts } from './documentIoContracts';
import { graphicsCaughtUp } from './graphicsCaughtUp';

interface CompositeSnapshotPorts extends Pick<DocumentIOPorts, 'documentTabsRef'> {
  readonly compositorRef: MutableRefObject<Compositor | null>;
  readonly sourceDocumentEditIsActive: () => boolean;
}

/** The pixels of every layer as they are now. A stroke writes them long before the document says so. */
function layerPixelsStamp(compositor: Compositor | null, document: Document): string {
  return document.layers.map(({ id }) => [compositor?.getSourceRevision?.(id), compositor?.resources?.getTexture(id)?.storageMutationGeneration,
    compositor?.resources?.getMask(id)?.storageMutationGeneration].join()).join(';');
}

/** A picture of the photo as it looks now, checked to be of the same document and revision; History's small pictures use it. */
export function useCompositeSnapshot({ compositorRef, documentTabsRef, sourceDocumentEditIsActive }: CompositeSnapshotPorts) {
  const snapshotComposite = useCallback(
    async (
      { background, documentId, expectedDocument, expectedRevision, includeDataUrl = true, includeSourceRawDigest = false, maxBytes, maxEdge, minEdge, rect, scope = 'document' }: CompositeSnapshotRequest = {},
      pixelOutputPurpose: PixelOutputPurpose = 'bounded-composite-snapshot',
      options?: Readonly<{ asyncReadback?: boolean; photoThumbnail?: boolean }>,
    ): Promise<CompositeSnapshot | null> => {
      const compositor = compositorRef.current;
      const currentDocument = useEditorStore.getState().document;
      const capturedDocument = expectedDocument ?? currentDocument;
      const capturedDocumentId = documentId ?? capturedDocument?.id;
      const capturedRevision = expectedRevision ?? capturedDocument?.revision;
      const documentIsCurrent = () => !!capturedDocument && (
        compositeSnapshotIdentityMatches(useEditorStore.getState().document, capturedDocument, capturedDocumentId, capturedRevision)
        || documentTabsRef.current.some((tab) => tab.session?.document === capturedDocument && capturedDocument.revision === capturedRevision)
      );
      if (!compositor || compositor.isContextLost?.() || !capturedDocument || !documentIsCurrent()) return null;
      // ADR 0033 close-up crop: the trusted-rect idiom — the request rect is
      // re-parsed against this exact captured document's bounds, and anything
      // out of bounds, unbounded, or off the document composite fails closed.
      const trustedCropRect = rect && parseAgentDocumentPixelRectV2({ ...rect }, { width: capturedDocument.width, height: capturedDocument.height });
      if (rect && (!trustedCropRect || scope !== 'document' || includeSourceRawDigest || maxBytes === undefined)) return null;
      try {
        const matte: [number, number, number] = background === 'black' ? [0, 0, 0] : [255, 255, 255];
        const flattenAlpha = background === 'white' || background === 'black';
        let sourceRawDigest: string | undefined;
        if (includeSourceRawDigest) {
          if (scope !== 'document' || !placeDocumentCompositeCopyFitsReadbackBound(capturedDocument.width, capturedDocument.height)) return null;
          const raw = readPixelOnlyDocumentOutput(
            pixelOutputPurpose,
            capturedDocument,
            (target) => compositor.readCompositePixelsSrgb(target),
          );
          if (raw.width !== capturedDocument.width || raw.height !== capturedDocument.height || !placeDocumentCompositeCopyFitsReadbackBound(raw.width, raw.height) || !documentIsCurrent()) return null;
          sourceRawDigest = await digestPlacedDocumentCompositePixels(raw.data);
          if (!documentIsCurrent()) return null;
        }
        if (maxBytes !== undefined) {
          const boundedEdge = Math.max(64, Math.floor(maxEdge ?? 768));
          const averaged = options?.photoThumbnail === true || pixelOutputPurpose === 'history-thumbnail';
          const useAsyncCrop = scope === 'document'
            && trustedCropRect != null
            && Math.max(trustedCropRect.width, trustedCropRect.height) <= boundedEdge
            && typeof compositor.readCompositeRegionPixelsSrgbAsync === 'function';
          const useAsyncDocumentSample = options?.asyncReadback === true
            && scope === 'document'
            && !trustedCropRect
            && typeof compositor.captureCompositeSampleAsync === 'function';
          if (useAsyncCrop || useAsyncDocumentSample) {
            await graphicsCaughtUp(compositor);
            if (!documentIsCurrent()) return null;
          }
          const asyncPixels = useAsyncCrop
            ? await readPixelOnlyDocumentOutput(
                pixelOutputPurpose,
                capturedDocument,
                (target) => compositor.readCompositeRegionPixelsSrgbAsync(target, { x: trustedCropRect.x, y: trustedCropRect.y, w: trustedCropRect.width, h: trustedCropRect.height }),
              )
            : useAsyncDocumentSample
              ? await readPixelOnlyDocumentOutput(
                  pixelOutputPurpose,
                  capturedDocument,
                  (target) => compositor.captureCompositeSampleAsync(target, boundedEdge, undefined, undefined, averaged),
                )
              : null;
          if ((useAsyncCrop || useAsyncDocumentSample) && (!asyncPixels || !documentIsCurrent())) {
            return null;
          }
          const snapshot = await encodeBoundedCompositeSnapshot({
            includeDataUrl,
            isCurrent: documentIsCurrent,
            maxBytes,
            maxEdge: boundedEdge,
            minEdge: Math.max(1, Math.floor(minEdge ?? 128)),
            readPixels: () => {
              if (scope === 'document') {
                // A crop reads 1:1 through the bounded rect-sample path with a
                // pixel budget that keeps BOTH edges within `maxEdge` after the
                // sampler's uniform scale (the budget is the post-scale area).
                const cropScale = trustedCropRect ? Math.min(1, boundedEdge / Math.max(trustedCropRect.width, trustedCropRect.height)) : 1;
                const pixels = asyncPixels ?? readPixelOnlyDocumentOutput(
                  pixelOutputPurpose,
                  capturedDocument,
                  (target) => trustedCropRect
                    ? compositor.captureCompositeRectSample(target, trustedCropRect, Math.max(1, Math.floor(trustedCropRect.width * cropScale) * Math.floor(trustedCropRect.height * cropScale)))
                    : compositor.captureCompositeSample(target, boundedEdge, averaged),
                );
                if (!documentIsCurrent()) throw new Error('Document changed during bounded preview readback.');
                checkedRgba8BufferByteLength(pixels.width, pixels.height, 'Snapshot image');
                return pixels;
              }
              const pixels = scopedExportPixels(compositor, capturedDocument, scope);
              checkedRgba8BufferByteLength(pixels.width, pixels.height, 'Snapshot image');
              return pixels;
            },
            prepareSource: prepareBoundedPngSource,
            encode: (source, candidateScale) => options?.photoThumbnail
              ? encodePhotoThumbnail(source, candidateScale, maxBytes)
              : encodePreparedBoundedPng(source, candidateScale, matte, flattenAlpha),
            toDataUrl: blobToDataUrl,
          });
          return snapshot ? attachSourceRawDigest(snapshot, sourceRawDigest) : null;
        }
        const boundedEdge = Math.max(64, Math.floor(maxEdge ?? 768));
        const useDirectSample = scope === 'document'
          && !trustedCropRect
          && Math.max(capturedDocument.width, capturedDocument.height) > boundedEdge;
        const useDirectAsyncSample = useDirectSample && typeof compositor.captureCompositeSampleAsync === 'function';
        if (useDirectAsyncSample) {
          await graphicsCaughtUp(compositor);
          if (!documentIsCurrent()) return null;
        }
        const pixels = useDirectAsyncSample
          ? await readPixelOnlyDocumentOutput(
              pixelOutputPurpose,
              capturedDocument,
              (target) => compositor.captureCompositeSampleAsync(target, boundedEdge, undefined, documentIsCurrent, boundedEdge <= STORED_PICTURE_EDGE),
            )
          : useDirectSample
            ? readPixelOnlyDocumentOutput(
                pixelOutputPurpose,
                capturedDocument,
                // A picture no larger than a stored one is only looked at, so it is averaged down rather than sampled.
                (target) => compositor.captureCompositeSample(target, boundedEdge, boundedEdge <= STORED_PICTURE_EDGE),
              )
            : await scopedExportPixelsAsync(compositor, capturedDocument, scope, documentIsCurrent);
        if (!pixels || !documentIsCurrent()) return null;
        checkedRgba8BufferByteLength(pixels.width, pixels.height, 'Snapshot image');
        const scale = Math.min(1, boundedEdge / Math.max(pixels.width, pixels.height));
        const width = Math.max(1, Math.round(pixels.width * scale));
        const height = Math.max(1, Math.round(pixels.height * scale));
        const originalWidth = useDirectSample ? capturedDocument.width : pixels.width;
        const originalHeight = useDirectSample ? capturedDocument.height : pixels.height;
        const blob = await encodePixelsToBlob(pixels, { format: 'png', scale, matte, flattenAlpha, resolution: capturedDocument.dpi });
        const dataUrl = includeDataUrl ? await blobToDataUrl(blob) : '';
        return documentIsCurrent() ? attachSourceRawDigest(createExactCompositeSnapshot(blob, dataUrl, height, originalHeight, originalWidth, width), sourceRawDigest) : null;
      } catch { return null; }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- The refs and setters among the ports are CanvasView's own, the same for the whole mount; this is the list as it stood there.
    [documentTabsRef],
  );

  const captureHistoryThumbnail = useCallback(async (
    request: { entryIndex: number; signal: AbortSignal },
  ): Promise<{ dataUrl: string } | null> => {
    const { signal } = request;
    for (;;) {
      while (!signal.aborted && (sourceDocumentEditIsActive() || hasPendingRasterCommit())) {
        await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
      }
      if (signal.aborted) return null;
      const state = useEditorStore.getState();
      const documentAtRequest = state.document;
      // History stores reversible commands rather than independent raster
      // snapshots. Capture only when this exact state is installed; replaying a
      // command here would mutate document/history and violate scrub semantics.
      if (!documentAtRequest || currentHistoryIndex(state.history) !== request.entryIndex) return null;

      const pixelsAtRequest = layerPixelsStamp(compositorRef.current, documentAtRequest);
      const snapshot = await snapshotComposite({
        expectedDocument: documentAtRequest,
        expectedRevision: documentAtRequest.revision,
        includeDataUrl: true,
        maxBytes: 48 * 1024,
        maxEdge: HISTORY_THUMBNAIL_MAX_EDGE,
        minEdge: 64,
        scope: 'document',
      }, 'history-thumbnail', { asyncReadback: true });
      if (signal.aborted) return null;
      const latest = useEditorStore.getState();
      if (!snapshot || latest.document !== documentAtRequest || currentHistoryIndex(latest.history) !== request.entryIndex) return null;
      // A stroke begun meanwhile may be half in the picture, even one that Escape has since taken back: read it again.
      if (layerPixelsStamp(compositorRef.current, documentAtRequest) === pixelsAtRequest) return { dataUrl: snapshot.dataUrl };
    }
  }, [compositorRef, snapshotComposite, sourceDocumentEditIsActive]);

  return { snapshotComposite, captureHistoryThumbnail };
}
