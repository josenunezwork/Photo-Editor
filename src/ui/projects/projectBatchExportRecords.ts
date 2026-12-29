import { recordProjectDeliveryHeads } from '@/lib/library/projectDeliveryLedger';
import { writeMultiPresetExportRecord } from '@/lib/library/exportRecord/multiPresetExportRecord';
import type { SettledExportResult } from '@/lib/library/exportRecord/exportAccount';
import type { ControlledProjectExportResult } from '@/lib/library/batchExport';
import { recordProjectExportReceipt } from '@/lib/library/lastProjectExports';
import { type ProjectExportInFlight, type ProjectExportReceipt, type ProjectExportActivityOutcome } from '@/lib/library/projectExportActivity';
import { type HeldPresetExportSettlement, type ProjectExportRecordHold } from '@/ui/projects/useProjectBatchExportWorkflow';
import { sayIfMarksAreNotSaved } from '@/ui/projects/deliveredMarksNotice';

export function createProjectExportRecordHold(): ProjectExportRecordHold {
  let pending: (() => void)[] = [];
  let receipts: ProjectExportReceipt[] = [];
  let captured: HeldPresetExportSettlement[] = [];
  let running = null as ProjectExportInFlight | null;
  const endRunning = () => { running?.end(); running = null; };
  return {
    hold: (write, receipt) => {
      pending.push(write);
      if (receipt) receipts.push(receipt);
    },
    capture: settlement => {
      captured.push(settlement);
    },
    release: () => {
      const writes = pending;
      pending = [];
      receipts = [];
      captured = [];
      for (const write of writes) write();
      endRunning();
    },
    drop: () => { pending = []; receipts = []; captured = []; endRunning(); },
    inFlight: begin => { running ??= begin(); },
    receipts: () => receipts,
    settlements: () => captured,
  };
}
/**
 * Emits ONE aggregate receipt, ONE delivery-heads update (only photos written by every preset) and ONE
 * `export-finished` record (carrying every preset's written `exported` rows with their folder prefixes) for a
 * multi-preset folder or saved ZIP export. Clears the hold so nothing is written twice.
 */
export function recordAggregatePresetExport(
  recordHold: ProjectExportRecordHold,
  options: {
    readonly outcome: Exclude<ProjectExportActivityOutcome, 'interrupted'>;
    readonly merged: ControlledProjectExportResult | null;
    /** Photos written by every preset; empty when a preset was not run, stopped early, or the ZIP was not saved. */
    readonly delivered: readonly string[];
    readonly filesSaved: boolean;
    /** Given when the presets were asked for different photos: every photo asked, once. */
    readonly askedIds?: readonly string[];
  }
): void {
  const captured = recordHold.settlements?.() ?? [];
  const first = captured[0] ?? null;
  recordHold.drop();
  if (!first) return;
  // The batch's running-export record has this id too, so a stale copy of it can never file a finished batch as interrupted.
  const receiptId = first.receipt.id;
  const at = Date.now();
  const { askedIds } = options;
  const total = askedIds?.length ?? first.receipt.total;
  const deliveredSet = new Set(options.delivered);
  const allFailed = options.merged ? options.merged.summary.failed : [];
  const skippedExistingCount = options.merged ? allFailed.filter(failure => failure.skippedExisting).length : (first.receipt.skippedExisting ?? 0);
  const failedCount = options.merged ? allFailed.length - skippedExistingCount : first.receipt.failed;
  const requestedCount = options.filesSaved ? Math.min(Math.max(0, total - failedCount - skippedExistingCount), deliveredSet.size) : 0;
  const unrequestedCount = Math.max(0, total - requestedCount - skippedExistingCount - failedCount);
  recordProjectExportReceipt({
    id: receiptId,
    projectId: first.receipt.projectId,
    projectCreatedAt: first.receipt.projectCreatedAt,
    at,
    delivery: first.receipt.delivery,
    total,
    requested: requestedCount,
    ...(skippedExistingCount > 0 ? { skippedExisting: skippedExistingCount } : {}),
    failed: failedCount,
    unrequested: unrequestedCount,
    outcome: options.outcome,
  });
  if (options.filesSaved && options.delivered.length > 0) {
    sayIfMarksAreNotSaved(recordProjectDeliveryHeads({
      projectId: first.receipt.projectId,
      projectCreatedAt: first.receipt.projectCreatedAt,
      receiptId,
      at,
      heads: askedIds ? new Map(captured.flatMap(entry => [...entry.deliveryHeads])) : first.deliveryHeads,
      delivered: options.delivered,
    }));
  }
  if (options.filesSaved) {
    const mergedForRecord: SettledExportResult | null = options.merged
      ? {
        ...options.merged,
        delivery: {
          kind: first.receipt.delivery === 'zip' ? 'zip' : 'folder',
          written: [...options.delivered],
          skipped: options.merged.delivery?.skipped ?? [],
        },
      }
      : null;
    void writeMultiPresetExportRecord({
      port: first.port,
      project: first.project,
      receiptId,
      destination: first.receipt.delivery,
      outcome: options.outcome,
      projectPhotoIds: first.projectPhotoIds,
      askedIds: askedIds ?? first.askedIds,
      mergedResult: mergedForRecord,
      deliveredIds: deliveredSet,
      parts: captured.map(entry => ({ tee: entry.tee, result: entry.result, ...(askedIds ? { askedIds: entry.askedIds } : {}) })),
      contentKeys: askedIds
        ? Promise.all(captured.map(entry => entry.contentKeys)).then(all => new Map(all.flatMap(keys => [...keys]))) : first.contentKeys,
    });
  }
}
/**
 * A several-preset ZIP dropped before its archive was saved: the held records are forgotten (nothing was delivered,
 * so no photo is recorded as delivered), and one receipt with nothing requested takes their place, so Activity still
 * shows the export was tried. `outcome` is how it ended: 'stopped' (Stop, or the request was withdrawn) or
 * 'unconfirmed' (a preset gave no outcome), as a one-preset ZIP would record. Records nothing when no export
 * settled into the hold.
 */
export function recordDroppedArchiveReceipt(recordHold: ProjectExportRecordHold, outcome: 'stopped' | 'unconfirmed'): void {
  const first = recordHold.receipts()[0] ?? null;
  recordHold.drop();
  if (!first) return;
  recordProjectExportReceipt({
    ...first, at: Date.now(), outcome,
    requested: 0, failed: 0, unrequested: first.total
  });
}
