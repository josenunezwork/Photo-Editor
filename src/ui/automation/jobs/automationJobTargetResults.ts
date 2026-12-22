import type {
  AutomationJobArtifact,
  AutomationJobItem,
  AutomationJobPlan,
} from '@/lib/automation/project/jobs/index';
import type {
  AutomationJobTargetResult,
  AutomationJobTargetResultsSnapshot,
} from '@/lib/automation/project/jobs/targetResultsSnapshot';

import { AUTOMATION_JOB_TARGET_RESULTS_COPY, automationJobTargetResultReason } from './automationJobTargetResultsCopy';

const MAX_REASON_LENGTH = 1_000;
export const AUTOMATION_JOB_ARTIFACT_PAGE_SIZE = 50;

export interface AutomationJobTargetResultsCsv {
  csv: string;
  rowCount: number;
}

export function automationJobTargetResultNeedsReview(row: AutomationJobTargetResult): boolean {
  return row.evidence !== 'matched' || row.status === 'uncertain' || row.status === 'skipped';
}

/** Filters and paginates compact metadata without retaining a second full target array. */
export function automationJobTargetResultsPage(
  rows: readonly AutomationJobTargetResult[],
  needsReview: boolean,
  requestedPage: number,
  anchorOrdinal?: number,
) {
  return automationJobTargetResultsMatchingPage(rows,
    (row) => !needsReview || automationJobTargetResultNeedsReview(row), requestedPage, anchorOrdinal);
}

export function automationJobTargetResultsMatchingPage(
  rows: readonly AutomationJobTargetResult[],
  matches: (row: AutomationJobTargetResult) => boolean,
  requestedPage: number,
  anchorOrdinal?: number,
): {
  readonly rows: readonly AutomationJobTargetResult[];
  readonly page: number;
  readonly pageCount: number;
  readonly rowCount: number;
  readonly anchorMatched: boolean;
} {
  let rowCount = 0;
  let anchorIndex: number | null = null;
  let anchorMatched = false;
  for (const row of rows) {
    if (!matches(row)) continue;
    if (anchorOrdinal !== undefined && anchorIndex === null && row.ordinal >= anchorOrdinal) {
      anchorIndex = rowCount;
      anchorMatched = row.ordinal === anchorOrdinal;
    }
    rowCount += 1;
  }
  const pageCount = Math.max(1, Math.ceil(rowCount / AUTOMATION_JOB_ARTIFACT_PAGE_SIZE));
  const anchoredPage = anchorOrdinal === undefined ? requestedPage
    : Math.floor((anchorIndex ?? Math.max(0, rowCount - 1)) / AUTOMATION_JOB_ARTIFACT_PAGE_SIZE);
  const page = Math.max(0, Math.min(anchoredPage, pageCount - 1));
  const start = page * AUTOMATION_JOB_ARTIFACT_PAGE_SIZE;
  const selected: AutomationJobTargetResult[] = [];
  let ordinal = 0;
  for (const row of rows) {
    if (!matches(row)) continue;
    if (ordinal >= start && selected.length < AUTOMATION_JOB_ARTIFACT_PAGE_SIZE) selected.push(row);
    ordinal += 1;
    if (selected.length === AUTOMATION_JOB_ARTIFACT_PAGE_SIZE) break;
  }
  return { rows: selected, page, pageCount, rowCount, anchorMatched };
}

/**
 * Selects one bounded view of retained artifact metadata. Artifact bytes are
 * never retained or resolved by the Jobs surface.
 */
export function automationJobArtifactMetadataPage(
  artifacts: readonly AutomationJobArtifact[],
  requestedPage: number,
): {
  readonly artifacts: readonly AutomationJobArtifact[];
  readonly page: number;
  readonly pageCount: number;
} {
  const pageCount = Math.max(1, Math.ceil(artifacts.length / AUTOMATION_JOB_ARTIFACT_PAGE_SIZE));
  const page = Math.min(Math.max(0, requestedPage), pageCount - 1);
  const start = page * AUTOMATION_JOB_ARTIFACT_PAGE_SIZE;
  return Object.freeze({
    artifacts: artifacts.slice(start, start + AUTOMATION_JOB_ARTIFACT_PAGE_SIZE),
    page,
    pageCount,
  });
}

function boundedReason(reason: string | null): string {
  if (reason === null) return '';
  return reason.length <= MAX_REASON_LENGTH ? reason : `${reason.slice(0, MAX_REASON_LENGTH - 1)}…`;
}

/** Prevent spreadsheet applications from treating a metadata cell as a formula. */
export function neutralizeCsvFormula(value: string): string {
  return /^\s*[=+\-@]/.test(value) ? `'${value}` : value;
}

function quoteCsvText(value: string): string {
  return `"${neutralizeCsvFormula(value).replace(/"/g, '""')}"`;
}

/** Serializes the exact captured metadata shown by Target Results, including unavailable evidence. */
export function serializeAutomationJobTargetResultsSnapshotCsv(
  snapshot: AutomationJobTargetResultsSnapshot,
  matches?: (row: AutomationJobTargetResult) => boolean,
): AutomationJobTargetResultsCsv {
  const copy = AUTOMATION_JOB_TARGET_RESULTS_COPY;
  const rows: string[] = [];
  for (const row of snapshot.rows) {
    if (matches && !matches(row)) continue;
    rows.push([
      String(row.ordinal + 1), quoteCsvText(row.name),
      quoteCsvText(row.status ?? copy.unavailable),
      row.downloadRequestCount === null ? '' : String(row.downloadRequestCount),
      quoteCsvText(row.evidence === 'matched' ? boundedReason(row.reason) : automationJobTargetResultReason(row)),
      quoteCsvText(row.evidence),
    ].join(','));
  }
  const headers = [copy.ordinal, copy.exportedName, copy.status, copy.downloads, copy.reason, copy.evidence];
  return { csv: [headers.map(quoteCsvText).join(','), ...rows].join('\r\n') + '\r\n', rowCount: rows.length };
}

function targetNameByAttachment(plan: AutomationJobPlan): ReadonlyMap<string, string> {
  return new Map(plan.attachments.flatMap((attachment) => (
    attachment.kind === 'project-document' ? [[attachment.id, attachment.name] as const] : []
  )));
}

/**
 * Produces a compact, local-only operator handoff from the durable target
 * ledger. It intentionally never resolves source documents or reads pixels.
 */
export function serializeAutomationJobTargetResultsCsv(
  plan: AutomationJobPlan,
  items: readonly AutomationJobItem[],
): AutomationJobTargetResultsCsv {
  const names = targetNameByAttachment(plan);
  const rows = [...items]
    .sort((left, right) => left.ordinal - right.ordinal)
    .map((item) => [
      String(item.ordinal + 1),
      quoteCsvText(names.get(item.attachmentId) ?? 'Target name unavailable'),
      quoteCsvText(item.status),
      String(item.exportCount),
      quoteCsvText(boundedReason(item.skipReason)),
    ].join(','));

  return {
    csv: ['"Ordinal","Target Name","Status","Export Count","Reason"', ...rows].join('\r\n') + '\r\n',
    rowCount: rows.length,
  };
}
