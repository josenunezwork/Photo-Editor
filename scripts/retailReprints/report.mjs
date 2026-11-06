/** Operator scope and copy; literal records and hold reasons remain private. */
import { physicalDelta } from './delta.mjs';
export const scopeCopy = {
  noChange: 'No ticket changes. No PDF produced. Reordering alone does not change physical tickets. Existing held rows remain visible as unchanged holds. Review any unresolved groups separately.',
  manualReview: 'Manual review required. No ticket PDF produced and no old-label removals proposed. Newly changed held or ambiguous SKU groups have automatic print and removal actions withheld. Review the literal previous and current records and preserved reasons in the private work report before any floor action.',
  floorActions: 'Review the demanded cards and separate old-label removal proposals before approval. Held and ambiguous goods have no automatic floor action.',
};
const minimal = row => ({ row: row.row, fields: row.fields, holds: row.holds });

export function scopeReport(old, current, catalog) {
  const delta = physicalDelta(old.report.rows, current.report.rows);
  const noFloorActions = delta.demanded.length === 0 && delta.removals.length === 0;
  const summary = {
    version: 1, catalog, sameCatalogConfirmed: true,
    previousReady: old.report.admitted, currentReady: current.report.admitted, previousHeld: old.report.held, currentHeld: current.report.held,
    ...delta.counts, printCopies: delta.demanded.length, updatePages: Math.ceil(delta.demanded.length / 15), fullCurrentPages: current.report.pages,
    message: noFloorActions ? (delta.counts.newManualReviewGroups > 0 ? scopeCopy.manualReview : scopeCopy.noChange) : scopeCopy.floorActions,
    previousApproval: old.approval, currentApproval: current.approval,
  };
  return { summary, demanded: delta.demanded.map(minimal), removals: delta.removals, reviews: delta.reviews.map(r => ({ ...r, previous: r.previous.map(minimal), current: r.current.map(minimal) })), previous: old.report.rows.map(minimal), current: current.report.rows.map(minimal) };
}
