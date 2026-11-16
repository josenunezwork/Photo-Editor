import type { Document } from '@/model/Document';

import {
  MAX_DOCUMENT_TABS_SESSION_BYTES,
  estimateDocumentRetainedBytes,
  formatBytes,
} from './documentTabs';

/**
 * Byte admission for geometry and layer-growth gestures before durable GPU allocation.
 * `after <= before` always fits, so shrinking or removing content remains possible under pressure.
 * Ordinary Open and New Document use local tab paging and hardware texture dimensions instead;
 * this legacy edit-growth calibration is not a tab-switch or tab-capture limit.
 */
export const DOCUMENT_BYTE_ADMISSION_CEILING_BYTES = MAX_DOCUMENT_TABS_SESSION_BYTES;

export type DocumentByteAdmissionRefusalCode =
  | 'document-bytes-over-ceiling'
  | 'document-bytes-not-estimable';

export interface DocumentByteAdmissionRefusal {
  code: DocumentByteAdmissionRefusalCode;
  /** Complete toast-ready sentence built from the exhaustive copy map. */
  message: string;
  /** After-state estimate the verdict was computed from (0 when not estimable). */
  predictedBytes: number;
  ceilingBytes: number;
}

export type DocumentByteAdmissionVerdict =
  | { admitted: true }
  | { admitted: false; refusal: DocumentByteAdmissionRefusal };

export interface DocumentByteGrowthInput {
  /** `null` means the gesture creates a document from blank (New Document). */
  beforeDocument: Document | null;
  afterDocument: Document;
  /** The live `history.estimatedMemoryBytes` at the gesture (0 when the gesture resets history). */
  historyBytes: number;
}

export interface PredictedDocumentByteGrowthInput {
  beforeDocument: Document | null;
  /** Canonical planner estimate, computed before destination resource allocation. */
  predictedAfterRetainedBytes: number;
  historyBytes: number;
  /** New command-owned snapshots, excluding buffers already billed in the document. */
  additionalCommandHistoryBytes: number;
}

/**
 * Exhaustive refusal copy — one complete sentence per code, rendered with the
 * same `formatBytes` the tab-capture gate uses. A new code fails compilation
 * here before it can ship silent.
 */
const REFUSAL_COPY: Record<DocumentByteAdmissionRefusalCode, (predictedBytes: number, ceilingBytes: number) => string> = {
  'document-bytes-over-ceiling': (predictedBytes, ceilingBytes) =>
    `This change would grow the document to about ${formatBytes(predictedBytes)}, above the ${formatBytes(ceilingBytes)} in-session safety limit. Reduce the target size, or remove layers, masks, or history first.`,
  'document-bytes-not-estimable': () =>
    'The memory this change would retain could not be estimated safely, so nothing was changed.',
};

function refuse(code: DocumentByteAdmissionRefusalCode, predictedBytes: number): DocumentByteAdmissionVerdict {
  return {
    admitted: false,
    refusal: {
      code,
      message: REFUSAL_COPY[code](predictedBytes, DOCUMENT_BYTE_ADMISSION_CEILING_BYTES),
      predictedBytes,
      ceilingBytes: DOCUMENT_BYTE_ADMISSION_CEILING_BYTES,
    },
  };
}

/**
 * Pure verdict on whether a gesture's after-state fits the session byte
 * policy. Shares `estimateDocumentRetainedBytes` with the tab memory label —
 * never a parallel formula. Fail-closed: anything that cannot be estimated as
 * a safe non-negative integer refuses rather than admitting unbounded growth.
 */
export function admitDocumentByteGrowth(input: DocumentByteGrowthInput): DocumentByteAdmissionVerdict {
  const { beforeDocument, afterDocument, historyBytes } = input;
  return admitPredictedDocumentByteGrowth({
    beforeDocument,
    predictedAfterRetainedBytes: estimateDocumentRetainedBytes(afterDocument),
    historyBytes,
    additionalCommandHistoryBytes: 0,
  });
}

/** Uses the same growth policy before a geometry plan allocates its selection or snapshots. */
export function admitPredictedDocumentByteGrowth(input: PredictedDocumentByteGrowthInput): DocumentByteAdmissionVerdict {
  const { beforeDocument, predictedAfterRetainedBytes: afterRetained, historyBytes, additionalCommandHistoryBytes } = input;

  if ([historyBytes, additionalCommandHistoryBytes, afterRetained].some((bytes) => !Number.isSafeInteger(bytes) || bytes < 0)) {
    return refuse('document-bytes-not-estimable', 0);
  }

  const beforeRetained = beforeDocument ? estimateDocumentRetainedBytes(beforeDocument) : 0;

  // The estimator clamps overflow to MAX_SAFE_INTEGER; treat the clamp itself
  // as not estimable rather than comparing fictions.
  if (beforeRetained >= Number.MAX_SAFE_INTEGER || afterRetained >= Number.MAX_SAFE_INTEGER) {
    return refuse('document-bytes-not-estimable', 0);
  }

  const beforeBytes = historyBytes + beforeRetained;
  const afterBytes = historyBytes + afterRetained + additionalCommandHistoryBytes;

  if (!Number.isSafeInteger(beforeBytes) || !Number.isSafeInteger(afterBytes)) {
    return refuse('document-bytes-not-estimable', 0);
  }

  if (afterBytes <= beforeBytes) {
    return { admitted: true };
  }

  if (afterBytes <= DOCUMENT_BYTE_ADMISSION_CEILING_BYTES) {
    return { admitted: true };
  }

  return refuse('document-bytes-over-ceiling', afterBytes);
}
