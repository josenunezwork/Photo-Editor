/** Export progress counts browser download requests, which the browser may still cancel. */

import { countNoun } from '@/lib/shell/copyFormat';
import { EXPORT_DELIVERY_COPY, WEBP_REFUSALS } from '@/lib/export/exportDeliveryCopy';
import type { ExportDeliveryOutcome } from '@/lib/export/exportDeliveryOutcome';
import { savesGoStraightToDownloads } from '@/ui/canvas/hooks/projectSaveCopy';

/** Progress and cancellation for the current encoder and its remaining queue. */
export interface ExportBatchControls {
  /** Observed request count and subset-local active index; null marks a file boundary. */
  onProgress: (completed: number, total: number, currentIndex: number | null) => void;
  /** Publish the native handoff evidence before advancing to another target. */
  onDelivery: (index: number, delivery: ExportDeliveryOutcome) => void;
  /** Aborted by Stop; the current worker terminates before requesting its download. */
  signal: AbortSignal;
}

/** A single-file export keeps the flat label it has always had. */
export const EXPORT_BATCH_ENCODING_LABEL = 'Exporting…';

/** Stops encoding before the next download request. */
export const EXPORT_BATCH_STOP_LABEL = 'Stop';
export const EXPORT_BATCH_STOPPING_LABEL = 'Stopping…';
export const EXPORT_BATCH_STOP_WAIT_REASON = 'Stopping the export';
export const EXPORT_BATCH_STOP_REQUESTED_STATUS = 'Stopping export. Already requested downloads are kept.';

export const EXPORT_BATCH_STOP_TOOLTIP = 'Stop before the next download';
export const EXPORT_BATCH_CANCEL_TOOLTIP = 'Close without exporting';

/**
 * The submit button while a run is in flight. A queue names the file it is on,
 * counting from one; a single file keeps `Exporting…`.
 */
export function exportBatchEncodingLabel(currentIndex: number, total: number): string {
  if (total <= 1) {
    return EXPORT_BATCH_ENCODING_LABEL;
  }

  // Original queue position stays independent of request counts when a file is omitted.
  const current = Math.min(Math.max(currentIndex, 0) + 1, total);

  return 'Exporting ' + current.toString() + ' of ' + total.toString() + '…';
}

/** The count a stopped or failed batch leads with. A standalone sentence, so it takes a period. */
export function exportBatchSavedSummary(saved: number, total: number): string {
  return 'Sent ' + (saved === total ? '' : saved.toString() + ' of ') + countNoun(total, 'file')
    + (savesGoStraightToDownloads() ? ' to Downloads.' : ' to your browser’s downloads.');
}

/**
 * What the footer's alert strip says when a run ends before the queue does.
 * A deliberate stop says only the count; a failure names the reason after it.
 */
export function exportBatchOutcomeMessage(saved: number, total: number, reason?: string): string {
  const summary = exportBatchSavedSummary(saved, total);

  return reason ? summary + ' ' + reason : summary;
}

const REFUSALS: readonly string[] = [EXPORT_DELIVERY_COPY.activeTextEdit, EXPORT_DELIVERY_COPY.deepUnavailable,
  EXPORT_DELIVERY_COPY.deepNative, ...WEBP_REFUSALS];
/** The sentence says what to change; any other reason only says that it failed. */
export const isExportRefusalReason = (reason: string | undefined): boolean => reason !== undefined
  && (REFUSALS.includes(reason) || /^This file is .+, over the .+ limit/u.test(reason));

/**
 * What the alert strip says when files did not export: what happened, what is safe, one action.
 * One file is named; several are counted. `stalled` says the encoder stopped responding. `refusal`: the export's own
 * check turned a file down, and its sentence says why and what to change; `fileName` is that file.
 */
export function exportBatchFailureMessage(
  failed: number,
  total: number,
  saved: number,
  fileName: string | null,
  stalled: boolean,
  refusal?: string,
): string {
  if (total <= 1 && refusal) return refusal;
  const what = stalled ? 'stopped responding while exporting.' : 'could not be exported.';
  if (total <= 1) return (fileName ?? 'The photo') + ' ' + what + ' Your photo is unchanged. Try again.';
  const others = saved > 0 ? ' The other ' + saved.toString() + ' ' + (saved === 1 ? 'was' : 'were') + ' sent to Downloads.' : '';
  if (refusal) return (failed > 1 ? failed.toString() + ' of ' + countNoun(total, 'file') + ' could not be exported. ' : '') + (fileName ?? 'One file') + ': ' + refusal + others;
  return failed.toString() + ' of ' + countNoun(total, 'photo') + ' ' + what + others + ' Your photos are unchanged. Try again.';
}

/** Shared tooltip and accessible name for the footer's exit or Stop control. */
export function exportFooterActionMeta(
  exporting: boolean,
  stopRequested = false,
): { ariaLabel: string; disabled: boolean; label: string; tooltip: string } {
  if (exporting) {
    if (stopRequested) {
      return { ariaLabel: EXPORT_BATCH_STOPPING_LABEL + ' — ' + EXPORT_BATCH_STOP_WAIT_REASON, disabled: true, label: EXPORT_BATCH_STOPPING_LABEL, tooltip: EXPORT_BATCH_STOP_WAIT_REASON };
    }

    return { ariaLabel: EXPORT_BATCH_STOP_LABEL, disabled: false, label: EXPORT_BATCH_STOP_LABEL, tooltip: EXPORT_BATCH_STOP_TOOLTIP };
  }

  return { ariaLabel: 'Cancel', disabled: false, label: 'Cancel', tooltip: EXPORT_BATCH_CANCEL_TOOLTIP };
}
