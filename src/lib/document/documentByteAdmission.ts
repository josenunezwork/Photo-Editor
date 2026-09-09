import type { Document } from '@/model/Document';

import {
  MAX_DOCUMENT_TABS_SESSION_BYTES,
  estimateDocumentRetainedBytes,
  formatBytes,
} from './documentTabs';

/**
 * Byte admission for the human geometry/creation gestures that grow a
 * document's durable GPU footprint (IMP19 lane C).
 *
 * The session byte policy in `documentTabs.ts` used to be enforced at exactly
 * one seam — the tab-capture gate — which refuses *after* the bytes already
 * exist in VRAM, at a gesture unrelated to the one that grew the document.
 * This module moves the same policy forward to the admission seam: each
 * guarded entry point (Scale Image, Content-Aware Scale, Canvas Size, New
 * Document, Add Layer, Duplicate Layer, Add Layer Mask, and placing an image
 * into an open document) builds its pure after-model, asks
 * {@link admitDocumentByteGrowth} whether the growth fits, and refuses —
 * coded and user-visible — before its first GPU allocation.
 *
 * **Ceiling.** The admission ceiling is the existing
 * `MAX_DOCUMENT_TABS_SESSION_BYTES` session constant by alias — never a new
 * policy number. The per-tab constant (512 MiB) is exactly one 8,192×8,192
 * RGBA16F layer with zero history; making it the edit-time ceiling would
 * refuse single-layer 10k-photo work that functions today. The session
 * constant is the outer envelope the whole live session has sworn to: a
 * document that cannot fit inside it can never legally coexist with another
 * tab and already breaks the sworn bound at its next capture. One 11,585²
 * single-layer document (≈1 GiB) is the largest admissible square; a 16,384²
 * one (2 GiB in a single layer texture) refuses. The per-tab gate keeps its
 * existing job at the tab boundary, unchanged. This calibration is flagged to
 * the owner; the mechanism is invariant to the chosen constant.
 *
 * **Growth-only monotonicity.** `after <= before` is always admitted, so an
 * over-ceiling document (imported, or created before this gate existed) can
 * always shrink, flatten, delete, and close. History traversal, session
 * recovery, and close/dispose paths are never routed through this module.
 *
 * **Unguarded by design.** Add Group allocates no source texture (masked
 * non-raster owners acquire their backing entry through Add Layer Mask, which
 * is guarded). Gesture-transient GPU backups (liquify/gradient full-layer
 * copies) are freed at gesture end and stay out of scope. Opening existing
 * content (image `'open'` mode and project/PSD/ORA open) stays admitted and
 * trapped at the tab-switch gate — refusing a user's own files is an owner
 * decision this round does not take. Text/vector rasterize is bounded by the
 * layer's existing source footprint; merge/flatten/crop have non-positive
 * durable deltas.
 *
 * This module refuses; it never degrades. It ships no reduced-working-
 * resolution disclosure in either direction (that IMP17-D owner call stays
 * open).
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
 * policy. Shares `estimateDocumentRetainedBytes` with the tab-capture gate —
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
