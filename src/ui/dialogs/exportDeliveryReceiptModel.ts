import type { ExportFormat } from '@/lib/export/exportFormats';
import type { ExportBackground } from '@/lib/export/summary';
import type { ExportScope } from '@/ui/canvas/CanvasActionsContext';
import type { ExportRunRecord } from './exportWorkspaceModel';

export const EXPORT_DELIVERY_RECEIPT_MAX_FILES = 8;
export const EXPORT_DELIVERY_RECEIPT_MAX_STRING_UNITS = 65_536;

export interface ExportDeliveryReceiptCounts {
  readonly total: number;
  readonly requested: number;
  readonly unconfirmed: number;
  readonly notRequested: number;
  readonly omitted: number;
  readonly earlierUnconfirmed: number;
}

export interface ExportDeliveryReceiptFile {
  readonly fileName: string;
  readonly plannedFileName: string;
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly suffix: string;
  readonly format: ExportFormat;
  readonly background: ExportBackground;
  readonly bitDepth: 8 | 16;
  readonly quality: number | undefined;
  readonly maxBytes: number | undefined;
  readonly metadata: Readonly<{ author?: string; copyright?: string; description?: string }> | null;
  readonly status: 'not-requested' | 'download-requested' | 'request-unconfirmed';
  readonly omitted: boolean;
  readonly earlierUnconfirmed: boolean;
  readonly reason: string | null;
  readonly sourceChanged: boolean;
}

/** Detached history has no source expectation, recovery decisions, targets or execution callbacks. */
export interface ExportDeliveryReceipt {
  readonly outcome: 'stopped' | 'failed' | 'source-changed' | 'finished';
  readonly counts: Readonly<ExportDeliveryReceiptCounts>;
  readonly detailsUnavailable: 'oversized' | 'unavailable' | null;
  readonly details: Readonly<{
    source: Readonly<{
      documentId: string;
      documentName: string;
      documentRevision: number;
      documentWidth: number;
      documentHeight: number;
      documentDpi: number;
      activeLayerId: string | null;
      activeLayerName: string | null;
      hasSelection: boolean;
    }>;
    scope: ExportScope;
    queuedCount: number;
    files: readonly Readonly<ExportDeliveryReceiptFile>[];
  }> | null;
}

function receiptCounts(run: ExportRunRecord): Readonly<ExportDeliveryReceiptCounts> {
  let requested = 0;
  let unconfirmed = 0;
  let notRequested = 0;
  let omitted = 0;
  let earlierUnconfirmed = 0;
  for (const file of run.files) {
    if (file.status === 'download-requested') requested += 1;
    else if (file.status === 'request-unconfirmed') unconfirmed += 1;
    else notRequested += 1;
    if (file.decision === 'omit') omitted += 1;
    if (file.hadUnconfirmedRequest) earlierUnconfirmed += 1;
  }
  return Object.freeze({ total: run.total, requested, unconfirmed, notRequested, omitted, earlierUnconfirmed });
}

/** Check every copied string before allocating rows; fallback replaces older history with current counts. */
export function projectExportDeliveryReceipt(run: ExportRunRecord): ExportDeliveryReceipt | null {
  if (run.outcome === 'running') return null;
  const outcome = run.outcome;
  const counts = receiptCounts(run);
  const fallback = (detailsUnavailable: 'oversized' | 'unavailable'): ExportDeliveryReceipt => Object.freeze({
    outcome, counts, details: null, detailsUnavailable,
  });
  try {
    if (run.files.length !== run.targets.length || run.files.length !== run.total) return fallback('unavailable');
    if (run.files.length > EXPORT_DELIVERY_RECEIPT_MAX_FILES) return fallback('oversized');
    const source = run.source;
    let units = outcome.length + source.documentId.length + source.documentName.length
      + (source.activeLayerId?.length ?? 0) + (source.activeLayerName?.length ?? 0) + run.scope.length;
    for (let index = 0; index < run.files.length; index += 1) {
      const file = run.files[index]!;
      const target = run.targets[index]!;
      units += file.fileName.length + (file.reason?.length ?? 0) + file.status.length
        + target.fileName.length + target.suffix.length + target.format.length + target.background.length
        + (target.metadata?.author?.length ?? 0) + (target.metadata?.copyright?.length ?? 0)
        + (target.metadata?.description?.length ?? 0);
      if (units > EXPORT_DELIVERY_RECEIPT_MAX_STRING_UNITS) return fallback('oversized');
    }
    if (units > EXPORT_DELIVERY_RECEIPT_MAX_STRING_UNITS) return fallback('oversized');
    const files = run.files.map((file, index): Readonly<ExportDeliveryReceiptFile> => {
      const target = run.targets[index]!;
      return Object.freeze({
        fileName: file.fileName, plannedFileName: target.fileName,
        width: target.width, height: target.height, scale: target.scale, suffix: target.suffix,
        format: target.format, background: target.background, bitDepth: target.bitDepth,
        quality: target.quality, maxBytes: target.maxBytes,
        metadata: target.metadata ? Object.freeze({
          author: target.metadata.author, copyright: target.metadata.copyright, description: target.metadata.description,
        }) : null,
        status: file.status, omitted: file.decision === 'omit', earlierUnconfirmed: file.hadUnconfirmedRequest,
        reason: file.reason ?? null, sourceChanged: file.sourceChanged === true,
      });
    });
    return Object.freeze({
      outcome, counts, detailsUnavailable: null,
      details: Object.freeze({
        source: Object.freeze({
          documentId: source.documentId, documentName: source.documentName, documentRevision: source.documentRevision,
          documentWidth: source.documentWidth, documentHeight: source.documentHeight, documentDpi: source.documentDpi,
          activeLayerId: source.activeLayerId, activeLayerName: source.activeLayerName, hasSelection: source.hasSelection,
        }), scope: run.scope, queuedCount: run.queuedCount, files: Object.freeze(files),
      }),
    });
  } catch {
    return fallback('unavailable');
  }
}
