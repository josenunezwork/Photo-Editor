/**
 * Where every photo of a project went in one export (ADR draft-ps-m8-record), so the `export-finished` row adds up
 * exactly. Pure.
 */
import type { ControlledProjectExportResult } from '@/lib/library/batchExport';

export type SettledExportResult = Pick<ControlledProjectExportResult, 'termination' | 'unrequested' | 'summary' | 'delivery'>;

export interface ExportAccount {
  /** Photos in the project when the export started, plus any asked photo the project no longer listed. */
  readonly inProject: number;
  readonly asked: number;
  readonly written: readonly string[];
  readonly failed: readonly string[];
  readonly notReached: readonly string[];
  readonly leftOut: readonly string[];
}

/**
 * `written ∪ failed ∪ notReached` is exactly the asked photos; with `leftOut` it is exactly the project's photos;
 * the four lists are disjoint. Throws nothing: a photo it cannot place goes to `notReached`.
 *
 * Written means handed off and, when the export reports what its folder or archive holds, listed there: a ZIP that
 * did not finish wrote nothing, whatever reached its writer. A reported failure wins over a hand-off. With no result
 * (`unconfirmed`), the hand-offs are all that is known, so they count as written.
 */
export function exportAccount(
  projectPhotoIds: readonly string[], askedIds: readonly string[], handedOff: ReadonlySet<string>, result: SettledExportResult | null,
): ExportAccount {
  const asked = [...new Set(askedIds)];
  const askedSet = new Set(asked);
  const leftOut = [...new Set(projectPhotoIds)].filter(id => !askedSet.has(id));
  let failedIds: ReadonlySet<string> = new Set();
  let delivered: ReadonlySet<string> | null = null;
  try {
    failedIds = new Set((result?.summary.failed ?? []).map(failure => failure.id));
    delivered = result?.delivery ? new Set(result.delivery.written) : null;
  } catch {
    // A result of the wrong shape places nothing; every asked photo not handed off stays not reached.
  }
  const written: string[] = [];
  const failed: string[] = [];
  const notReached: string[] = [];
  for (const id of asked) {
    if (failedIds.has(id)) failed.push(id);
    else if (handedOff.has(id) && (delivered === null || delivered.has(id))) written.push(id);
    else notReached.push(id);
  }
  return { inProject: asked.length + leftOut.length, asked: asked.length, written, failed, notReached, leftOut };
}
