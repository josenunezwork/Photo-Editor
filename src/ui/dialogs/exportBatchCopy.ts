/**
 * Copy and the control contract for a multi-file Export for Web run.
 *
 * A responsive size queue can hold eight targets, and each one is a full
 * composite render followed by a main-thread encode, so the run is long enough
 * that a flat "Encoding…" with no exit and no count is not an option.
 *
 * Two rules are encoded here and must stay encoded here:
 *
 *  1. **Stopping is honest at the file boundary, never at the pixel.** A single
 *     encode cannot be interrupted, so the abort signal is checked between
 *     targets and is never handed to the encoder. A Stop request waits for the
 *     current file to finish before preventing another file from starting.
 *  2. **A run that ends early reports its count.** A stopped or part-way-failed
 *     batch leads with the number of download requests made. The browser may
 *     block or cancel a download after the app clicks its link, so that count
 *     cannot claim which files reached disk; a failure appends the reason.
 *
 * Sentences live here and are interpolated at the render site so tests import
 * the constant or the template rather than quoting the string.
 */

import { countNoun } from '@/lib/shell/copyFormat';
import type { ExportDeliveryOutcome } from '@/lib/export/exportDeliveryOutcome';

/** Handed to `onSubmit` so the queue can report where it is and be stopped between files. */
export interface ExportBatchControls {
  /** Observed request count and subset-local active index; null marks a file boundary. */
  onProgress: (completed: number, total: number, currentIndex: number | null) => void;
  /** Publish the native handoff evidence before advancing to another target. */
  onDelivery: (index: number, delivery: ExportDeliveryOutcome) => void;
  /** Aborted by Stop. Checked at the file boundary only — an encode in flight always finishes. */
  signal: AbortSignal;
}

/** A single-file export keeps the flat label it has always had. */
export const EXPORT_BATCH_ENCODING_LABEL = 'Encoding…';

/** Ends the queue between files. Title Case, like every other action in this footer. */
export const EXPORT_BATCH_STOP_LABEL = 'Stop';
export const EXPORT_BATCH_STOPPING_LABEL = 'Stopping…';
export const EXPORT_BATCH_STOP_WAIT_REASON = 'Waiting for the current file to finish';
export const EXPORT_BATCH_STOP_REQUESTED_STATUS = 'Stop requested. Waiting for the current file to finish.';

/**
 * Sentence case, no terminal period: single-sentence tooltips. The Stop text
 * names the boundary out loud, because a user who stops a queue and then sees
 * one more file appear has been told something untrue by the button alone.
 */
export const EXPORT_BATCH_STOP_TOOLTIP = 'Stop after the file being encoded now';
export const EXPORT_BATCH_CANCEL_TOOLTIP = 'Close without exporting';

/**
 * Why the footer's exit is refused mid-run. Rule 1 above is the reason: a single
 * file is one uninterruptible encode, so there is no boundary to stop at and no
 * honest exit to offer until it finishes. The control is `disabled`, which kills
 * every route into its tooltip, so this sentence rides the accessible name.
 */
export const EXPORT_BATCH_SINGLE_FILE_REFUSAL = 'A single file cannot be stopped once it is encoding';

/**
 * The submit button while a run is in flight. A queue names the file it is on,
 * counting from one; a single file keeps `Encoding…`.
 */
export function exportBatchEncodingLabel(currentIndex: number, total: number): string {
  if (total <= 1) {
    return EXPORT_BATCH_ENCODING_LABEL;
  }

  // Original queue position stays independent of request counts when a file is omitted.
  const current = Math.min(Math.max(currentIndex, 0) + 1, total);

  return 'Encoding ' + current.toString() + ' of ' + total.toString() + '…';
}

/** The count a stopped or failed batch leads with. A standalone sentence, so it takes a period. */
export function exportBatchSavedSummary(saved: number, total: number): string {
  return 'Requested downloads for ' + saved.toString() + ' of ' + countNoun(total, 'file') + '.';
}

/**
 * What the footer's alert strip says when a run ends before the queue does.
 * A deliberate stop says only the count; a failure names the reason after it.
 */
export function exportBatchOutcomeMessage(saved: number, total: number, reason?: string): string {
  const summary = exportBatchSavedSummary(saved, total);

  return reason ? summary + ' ' + reason : summary;
}

/**
 * The export footer's left action, derived once for its tooltip AND its name.
 *
 * Stop is offered during a multi-file run, then disabled as Stopping… while the
 * current file finishes. Cancel closes at rest and is refused during a single
 * file's uninterruptible encode. Disabled actions carry their tooltip reason in
 * the accessible name because a disabled native button cannot open its tooltip.
 */
export function exportFooterActionMeta(
  exporting: boolean,
  canStopExportBatch: boolean,
  stopRequested = false,
): { ariaLabel: string; disabled: boolean; label: string; tooltip: string } {
  if (canStopExportBatch) {
    if (stopRequested) {
      return { ariaLabel: EXPORT_BATCH_STOPPING_LABEL + ' — ' + EXPORT_BATCH_STOP_WAIT_REASON, disabled: true, label: EXPORT_BATCH_STOPPING_LABEL, tooltip: EXPORT_BATCH_STOP_WAIT_REASON };
    }

    return { ariaLabel: EXPORT_BATCH_STOP_LABEL, disabled: false, label: EXPORT_BATCH_STOP_LABEL, tooltip: EXPORT_BATCH_STOP_TOOLTIP };
  }

  if (exporting) {
    return { ariaLabel: 'Cancel — ' + EXPORT_BATCH_SINGLE_FILE_REFUSAL, disabled: true, label: 'Cancel', tooltip: EXPORT_BATCH_SINGLE_FILE_REFUSAL };
  }

  return { ariaLabel: 'Cancel', disabled: false, label: 'Cancel', tooltip: EXPORT_BATCH_CANCEL_TOOLTIP };
}
