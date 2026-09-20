import type {
  AutomationJobArtifact,
  AutomationJobItem,
  AutomationJobPlan,
} from '@/lib/automation/project/jobs/index';

const MAX_REASON_LENGTH = 1_000;
export const AUTOMATION_JOB_ARTIFACT_PAGE_SIZE = 50;

export interface AutomationJobTargetResultsCsv {
  csv: string;
  rowCount: number;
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
