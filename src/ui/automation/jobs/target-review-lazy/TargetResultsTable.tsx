import type { AutomationJobTargetResult } from '@/lib/automation/project/jobs/targetResultsSnapshot';
import { automationJobTargetResultNeedsReview } from '@/ui/automation/jobs/automationJobTargetResults';
import { automationJobTargetResultShownReason } from '@/ui/automation/jobs/automationJobTargetResultsCopy';
import { StoredReasonDetails } from '@/ui/automation/jobs/StoredReasonText';

import { TARGET_RESULTS_REVIEW_COPY as COPY, automationJobTargetResultStatus } from './targetResultsLabels';

/**
 * One page of results as rows. It takes the height left in a flex column and scrolls inside it, so the
 * headings, the filters above and the page buttons below all stay put. Every flex ancestor up to the review's
 * body carries `has-[table]:min-h-0` to pass that height down; without it the whole body scrolls instead.
 */
export function TargetResultsTable({ rows }: { readonly rows: readonly AutomationJobTargetResult[] }) {
  return (
    <div aria-label={COPY.title} className="focus-ring min-h-24 overflow-auto rounded-floating border border-hairline" role="region" tabIndex={0}>
      <table className="w-full min-w-[640px] border-collapse text-left text-[11px]">
        {/* The shadow is the divider: a collapsed border scrolls away from a sticky row. */}
        <thead className="sticky top-0 z-10 bg-dialog-footer text-secondary shadow-[0_1px_0_var(--hairline)]">
          <tr>
            {[COPY.ordinal, COPY.name, COPY.status, COPY.downloads, COPY.reason].map((label) => (
              <th className="p-2 font-medium" key={label} scope="col">{label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const needsReview = automationJobTargetResultNeedsReview(row);
            const reason = automationJobTargetResultShownReason(row);
            return (
              <tr className={`border-t border-hairline first:border-t-0 ${needsReview ? 'bg-warn-surface' : ''}`} key={row.ordinal}>
                <th className={`p-2 align-top font-normal tabular-nums ${needsReview ? 'border-l-2 border-warn' : ''}`} scope="row">{(row.ordinal + 1).toLocaleString()}</th>
                <td className="max-w-[220px] break-words p-2 align-top text-primary">{row.name}</td>
                <td className="p-2 align-top text-primary">{automationJobTargetResultStatus(row)}</td>
                <td className="p-2 align-top tabular-nums text-secondary">{row.downloadRequestCount === null ? COPY.unavailable : row.downloadRequestCount.toLocaleString()}</td>
                <td className="max-w-[320px] break-words p-2 align-top text-secondary">{reason.text}{reason.stored === null ? null : <StoredReasonDetails stored={reason.stored} />}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
