import { useMemo, type MutableRefObject } from 'react';
import type { Compositor } from '@/engine/Compositor';
import type { ClipboardImageScale } from '@/lib/clipboard/clipboardImage';
import { exportDeliveryReason, type ExportDeliveryOutcome } from '@/lib/export/exportDeliveryOutcome';
import { useEditorStore } from '@/state/editorStore';
import { ExportSourceChangedError } from '@/lib/export/exportSource';
import type { RecentFileKind } from '@/lib/recent/recent';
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

/** Export work loads on an export or clipboard action; capability checks and release stay synchronous. */
export function useCompositeExport(ports: CompositeExportPorts): CompositeExportActions {
  const { compositeSnapshotIdentityMatches, compositorRef, consumedReviewedExportsRef, rememberRecentFile,
    reviewedExportSourceFitsBound, reviewedExportsRef, showToast } = ports;
  return useMemo(() => {
    const captured = { compositeSnapshotIdentityMatches, compositorRef, consumedReviewedExportsRef, rememberRecentFile,
      reviewedExportSourceFitsBound, reviewedExportsRef, showToast };
    let pending: Promise<ReturnType<typeof import('./compositeExportActions').createCompositeExportActions>> | null = null;
    const load = () => {
      pending ??= import('./compositeExportActions').then(module => module.createCompositeExportActions(captured)).catch((error: unknown) => {
        pending = null;
        showToast(exportDeliveryReason(error), 'error');
        throw error;
      });
      return pending;
    };
    const captureRequest = (request: InteractiveExportRequest): InteractiveExportRequest => {
      const { document, documentReplacementEpoch } = useEditorStore.getState();
      return request.sourceExpectation || !document ? request : {
        ...request,
        sourceExpectation: { document: new WeakRef(document), replacementEpoch: documentReplacementEpoch, retired: false },
      };
    };
    const exportComposite = async (request: ExportRequest) => {
      const capturedRequest = captureRequest({ ...request, metadata: undefined });
      return (await load()).runCompositeExport(capturedRequest);
    };
    return {
      runCompositeExport: async request => {
        const capturedRequest = captureRequest(request);
        return (await load()).runCompositeExport(capturedRequest);
      },
      exportComposite,
      exportCompositeWithMetadata: async request => {
        const capturedRequest = captureRequest(request);
        return (await load()).exportCompositeWithMetadata(capturedRequest);
      },
      prepareReviewedExport: async request => (await load()).prepareReviewedExport(request),
      downloadPreparedExport: async (handle, beforeDownload) => (await load()).downloadPreparedExport(handle, beforeDownload),
      quickExportPng: async () => {
        try { await exportComposite({ format: 'png', quality: 1 }); } catch { /* The export action reports failure. */ }
      },
      copyCompositeToClipboard: async scale => {
        const { document, documentReplacementEpoch } = useEditorStore.getState();
        const actions = await load();
        const current = useEditorStore.getState();
        if (current.document !== document || current.documentReplacementEpoch !== documentReplacementEpoch) throw new ExportSourceChangedError();
        return actions.copyCompositeToClipboard(scale);
      },
      deepColorExportAvailable: () => compositorRef.current?.deepColorReadbackSupported() ?? false,
      discardPreparedExport: handle => {
        const prepared = reviewedExportsRef.current.get(handle);
        if (prepared?.previewUrl) URL.revokeObjectURL(prepared.previewUrl);
        reviewedExportsRef.current.delete(handle);
      },
    };
  }, [compositeSnapshotIdentityMatches, compositorRef, consumedReviewedExportsRef, rememberRecentFile,
    reviewedExportSourceFitsBound, reviewedExportsRef, showToast]);
}
