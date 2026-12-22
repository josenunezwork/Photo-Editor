import type {
  AutomationJobTargetResult,
  AutomationJobTargetResultsSnapshot,
} from '@/lib/automation/project/jobs/targetResultsSnapshot';
import {
  automationJobTargetResultNeedsReview,
  automationJobTargetResultsMatchingPage,
  serializeAutomationJobTargetResultsSnapshotCsv,
} from '@/ui/automation/jobs/automationJobTargetResults';
import { automationJobTargetResultShownReason } from '@/ui/automation/jobs/automationJobTargetResultsCopy';

export type TargetReviewFilter = 'all' | 'needs-review' | 'pending' | 'running' | 'succeeded'
  | 'skipped' | 'uncertain' | 'unavailable';

export interface TargetReviewCriteria {
  readonly query: string;
  readonly filter: TargetReviewFilter;
}

export const TARGET_REVIEW_QUERY_LIMIT = 1_000;
export const TARGET_REVIEW_FILTERS: readonly TargetReviewFilter[] = Object.freeze([
  'all', 'needs-review', 'pending', 'running', 'succeeded', 'skipped', 'uncertain', 'unavailable',
]);

/** Search sees only the captured fields; unavailable evidence never acquires a ledger outcome. */
export function createTargetReviewPredicate(criteria: TargetReviewCriteria): (row: AutomationJobTargetResult) => boolean {
  const filter = criteria.filter;
  const query = criteria.query.slice(0, TARGET_REVIEW_QUERY_LIMIT).trim().toLocaleLowerCase();
  return (row) => {
    const filterMatches = filter === 'all'
      || (filter === 'needs-review' ? automationJobTargetResultNeedsReview(row)
        : filter === 'unavailable' ? row.evidence !== 'matched'
          : row.evidence === 'matched' && row.status === filter);
    if (!filterMatches) return false;
    return query.length === 0 || row.name.toLocaleLowerCase().includes(query)
      || (row.reason !== null && (row.reason.toLocaleLowerCase().includes(query)
        || automationJobTargetResultShownReason(row).text.toLocaleLowerCase().includes(query)));
  };
}

export function targetReviewPage(
  snapshot: AutomationJobTargetResultsSnapshot,
  criteria: TargetReviewCriteria,
  requestedPage: number,
  anchorOrdinal?: number,
) {
  return automationJobTargetResultsMatchingPage(snapshot.rows,
    createTargetReviewPredicate(criteria), requestedPage, anchorOrdinal);
}

export function targetReviewOrdinalPage(
  snapshot: AutomationJobTargetResultsSnapshot,
  criteria: TargetReviewCriteria,
  input: string,
): number | null {
  if (!/^\d{1,5}$/.test(input)) return null;
  const ordinal = Number(input) - 1;
  if (!Number.isSafeInteger(ordinal) || ordinal < 0) return null;
  const page = targetReviewPage(snapshot, criteria, 0, ordinal);
  return page.anchorMatched ? page.page : null;
}

export function serializeMatchingTargetReviewCsv(
  snapshot: AutomationJobTargetResultsSnapshot,
  criteria: TargetReviewCriteria,
) {
  return serializeAutomationJobTargetResultsSnapshotCsv(snapshot, createTargetReviewPredicate(criteria));
}
