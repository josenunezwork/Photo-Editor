import { getPlatformHost, type PlatformHost } from '@/lib/platform/host/platformHost';
import { readHostDeviceMemoryBytes } from '@/lib/platform/deviceMemoryBudget';
import { byteSizeAndLimit } from '@/lib/shell/byteFormat';
import type { Document } from '@/model/Document';

import {
  MAX_DOCUMENT_TABS_SESSION_BYTES,
  estimateDocumentRetainedBytes,
  historyBilledLiveSelectionBytes,
} from './documentTabs';

/** The Undo/Redo stacks behind `historyBytes`, used to charge the live selection mask once. */
export interface AdmissionHistoryStacks {
  readonly undoStack: Parameters<typeof historyBilledLiveSelectionBytes>[0]['undoStack'];
  readonly redoStack: Parameters<typeof historyBilledLiveSelectionBytes>[0]['redoStack'];
}

/**
 * Byte admission for geometry and layer-growth gestures before durable GPU allocation.
 * `after <= before` always fits, so shrinking or removing content remains possible under pressure.
 * Ordinary Open and New Document use local tab paging and hardware texture dimensions instead;
 * this legacy edit-growth calibration is not a tab-switch or tab-capture limit.
 */
export const DOCUMENT_BYTE_ADMISSION_CEILING_BYTES = MAX_DOCUMENT_TABS_SESSION_BYTES;

const GIB = 1024 * 1024 * 1024;

/** Share of a desktop host's RAM the edit-growth ceiling may reach. */
export const DESKTOP_ADMISSION_RAM_FRACTION = 1 / 8;

/**
 * The desktop ceiling never exceeds this, whatever the RAM. Of the admitted bytes, the float16
 * layer textures, masks, effect cache and history's GPU snapshots are GPU allocations, not V8 heap;
 * the CPU parts (float32 selection and its history copies, ICC, LUT and embedded-source bytes) are
 * ArrayBuffer backing stores, outside old space but billed to V8 as external memory. None of it is
 * strictly inside the heap, but a selection-heavy history can make most of it CPU-side, so the cap
 * is sized as if every admitted byte were: desk-memlimit measured a ~4 GiB renderer heap (V8's
 * pointer-compression cage) with ~3 GiB usable, and the cap is that usable part.
 */
export const DESKTOP_ADMISSION_CEILING_CAP_BYTES = 3 * GIB;

let desktopCeilingReads = 0;

/** Test seam: how many times the desktop branch of the ceiling has run. */
export function documentByteAdmissionDesktopCeilingReads(): number {
  return desktopCeilingReads;
}

/**
 * The edit-growth ceiling for this host. On the web (`host.memory` is null) it is exactly
 * `DOCUMENT_BYTE_ADMISSION_CEILING_BYTES`. Under a desktop host that has reported its RAM it is
 * `RAM / 8`, never below the web's 1 GiB and never above `DESKTOP_ADMISSION_CEILING_CAP_BYTES`
 * (8 GiB -> 1 GiB, 16 GiB -> 2 GiB, 24 GiB and up -> 3 GiB). Until the host answers, or when its
 * answer failed, it is the web value. Working memory only: never a cap on stored data or exports.
 */
export function documentByteAdmissionCeilingBytes(host: PlatformHost = getPlatformHost()): number {
  if (host.memory === null) return DOCUMENT_BYTE_ADMISSION_CEILING_BYTES;
  desktopCeilingReads += 1;
  const ramBytes = readHostDeviceMemoryBytes();
  if (ramBytes === null || !Number.isSafeInteger(ramBytes) || ramBytes <= 0) return DOCUMENT_BYTE_ADMISSION_CEILING_BYTES;
  const scaled = Math.floor(ramBytes * DESKTOP_ADMISSION_RAM_FRACTION);
  return Math.min(DESKTOP_ADMISSION_CEILING_CAP_BYTES, Math.max(DOCUMENT_BYTE_ADMISSION_CEILING_BYTES, scaled));
}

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
  /** The stacks behind `historyBytes`; when given, the live selection mask both bill is charged once. */
  history?: AdmissionHistoryStacks;
}

export interface PredictedDocumentByteGrowthInput {
  beforeDocument: Document | null;
  /** Canonical planner estimate, computed before destination resource allocation. */
  predictedAfterRetainedBytes: number;
  historyBytes: number;
  /** New command-owned snapshots, excluding buffers already billed in the document. */
  additionalCommandHistoryBytes: number;
  /** The stacks behind `historyBytes`; when given, the live selection mask both bill is charged once. */
  history?: AdmissionHistoryStacks;
  /**
   * True when the after-document still holds the before-document's selection
   * backing. Only then does the after-state's document estimate re-bill the
   * mask history already holds; when the gesture drops the selection, its
   * command retains the mask in history and no credit is taken.
   */
  afterKeepsLiveSelection?: boolean;
}

/**
 * Exhaustive refusal copy — one complete sentence per code. A new code fails
 * compilation here before it can ship silent.
 */
const REFUSAL_COPY: Record<DocumentByteAdmissionRefusalCode, (predictedBytes: number, ceilingBytes: number) => string> = {
  'document-bytes-over-ceiling': (predictedBytes, ceilingBytes) => {
    const [predicted, ceiling] = byteSizeAndLimit(predictedBytes, ceilingBytes);
    return `This change would take the photo to about ${predicted} of memory, above the ${ceiling} in-session safety limit, so nothing was changed. Merge or delete layers you no longer need, or work at a smaller size, then try again.`;
  },
  'document-bytes-not-estimable': () =>
    'The editor could not tell whether this change fits in memory, so nothing was changed.',
};

function refuse(code: DocumentByteAdmissionRefusalCode, predictedBytes: number, ceilingBytes: number): DocumentByteAdmissionVerdict {
  return {
    admitted: false,
    refusal: {
      code,
      message: REFUSAL_COPY[code](predictedBytes, ceilingBytes),
      predictedBytes,
      ceilingBytes,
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
  const { beforeDocument, afterDocument, historyBytes, history } = input;
  const beforeBuffer = beforeDocument?.selection?.data.buffer;
  return admitPredictedDocumentByteGrowth({
    beforeDocument,
    predictedAfterRetainedBytes: estimateDocumentRetainedBytes(afterDocument),
    historyBytes,
    additionalCommandHistoryBytes: 0,
    history,
    afterKeepsLiveSelection: beforeBuffer !== undefined && afterDocument.selection?.data.buffer === beforeBuffer,
  });
}

/** Uses the same growth policy before a geometry plan allocates its selection or snapshots. */
export function admitPredictedDocumentByteGrowth(input: PredictedDocumentByteGrowthInput): DocumentByteAdmissionVerdict {
  const { beforeDocument, predictedAfterRetainedBytes: afterRetained, historyBytes, additionalCommandHistoryBytes } = input;
  const ceilingBytes = documentByteAdmissionCeilingBytes();

  if ([historyBytes, additionalCommandHistoryBytes, afterRetained].some((bytes) => !Number.isSafeInteger(bytes) || bytes < 0)) {
    return refuse('document-bytes-not-estimable', 0, ceilingBytes);
  }

  const beforeRetained = beforeDocument ? estimateDocumentRetainedBytes(beforeDocument) : 0;

  // The estimator clamps overflow to MAX_SAFE_INTEGER; treat the clamp itself
  // as not estimable rather than comparing fictions.
  if (beforeRetained >= Number.MAX_SAFE_INTEGER || afterRetained >= Number.MAX_SAFE_INTEGER) {
    return refuse('document-bytes-not-estimable', 0, ceilingBytes);
  }

  // History's Redo endpoint and the live document share one selection mask.
  const sharedSelectionBytes = input.history && beforeDocument
    ? Math.min(historyBytes, historyBilledLiveSelectionBytes(input.history, beforeDocument))
    : 0;
  const beforeBytes = historyBytes + beforeRetained - sharedSelectionBytes;
  const afterBytes = historyBytes + afterRetained + additionalCommandHistoryBytes
    - (input.afterKeepsLiveSelection ? sharedSelectionBytes : 0);

  if (!Number.isSafeInteger(beforeBytes) || !Number.isSafeInteger(afterBytes)) {
    return refuse('document-bytes-not-estimable', 0, ceilingBytes);
  }

  if (afterBytes <= beforeBytes) {
    return { admitted: true };
  }

  if (afterBytes <= ceilingBytes) {
    return { admitted: true };
  }

  return refuse('document-bytes-over-ceiling', afterBytes, ceilingBytes);
}
