import type { AutomationJobItem, AutomationJobPlan } from '@/lib/automation/project/jobs/index';

const MAX_REASON_LENGTH = 1_000;

export interface AutomationJobTargetResultsCsv {
  csv: string;
  rowCount: number;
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
