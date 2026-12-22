import type { IngestSource, IngestSummary } from '@/lib/library/bulkIngest';

export const PROJECT_IMPORT_RESULT_LIMITS = { reports: 4, rows: 100, page: 50, name: 256, reason: 512 } as const;
export type ProjectImportRoute = 'files' | 'folder' | 'detail-drop' | 'card-drop';
export interface ImportResultText { text: string; truncated: boolean; }
export interface ProjectImportResultTicket {
  visit: object;
  projectId: string;
  projectCreatedAt: number;
  projectName: ImportResultText;
  route: ProjectImportRoute;
  priorDocumentIds?: ReadonlySet<string>;
  consumed: boolean;
}
export interface PreSkippedImportFile {
  readonly name: string;
  readonly reason: string;
}

export function mergePreSkippedSummary(
  summary: IngestSummary,
  preSkipped: readonly PreSkippedImportFile[],
): IngestSummary {
  if (preSkipped.length === 0) return summary;
  return {
    ...summary,
    skipped: [...summary.skipped, ...preSkipped],
    total: summary.total + preSkipped.length,
  };
}

export type ProjectImportSettlement = {
  kind: 'returned';
  summary: IngestSummary;
  sources: readonly IngestSource[];
  /** Skipped items recorded before `ingestFilesToProject` (e.g. unreadable or unsupported folder entries). */
  preSkippedCount?: number;
  scanLimitReached: boolean;
  written?: readonly { readonly id: string; readonly fileName?: string }[];
  /** What the folder scan left out (too deep, unreadable, over the limit), said with the result and not as toasts of their own. */
  folderNotes?: readonly string[];
} | {
  kind: 'incomplete'; resolvedTotal: number | null; stopped: boolean; reason: string; scanLimitReached: boolean;
  folderNotes?: readonly string[];
};
export type ProjectImportUpgradeState =
  | {
      readonly phase: 'available';
      readonly pairs: readonly import('@/lib/library/organization-lazy/projectImportUpgradeMatch').ImportUpgradeMatchPair[];
      readonly noticeText: string;
      readonly actionLabel: string;
    }
  | {
      readonly phase: 'replacing';
      readonly pairs: readonly import('@/lib/library/organization-lazy/projectImportUpgradeMatch').ImportUpgradeMatchPair[];
      readonly selectedIds: ReadonlySet<string>;
      readonly done: number;
      readonly total: number;
      readonly stopping: boolean;
    }
  | {
      readonly phase: 'replaced';
      readonly replacedCount: number;
      readonly allLarger?: boolean;
      readonly skipped: readonly import('@/lib/library/organization-lazy/projectImportUpgradeActions').ImportUpgradeSkippedPair[];
      readonly retryPairs?: readonly import('@/lib/library/organization-lazy/projectImportUpgradeMatch').ImportUpgradeMatchPair[];
      readonly summaryText: string;
      readonly undoReceipt: import('@/lib/library/organization-lazy/projectImportUpgradeActions').ProjectImportUpgradeUndoReceipt | null;
      readonly undoing: boolean;
      readonly undoError: string | null;
    }
  | {
      readonly phase: 'undone';
      readonly summaryText: string;
    };
export interface ProjectImportResultRow {
  kind: 'skipped' | 'unattempted'; name: ImportResultText; reason: ImportResultText | null;
}
export interface ProjectImportSkipReason { reason: string; count: number; /** The file's name when it is the only one. */ name?: string; }
export interface ProjectImportResult {
  id: number;
  projectId: string;
  projectCreatedAt: number;
  projectName: ImportResultText;
  route: ProjectImportRoute;
  kind: 'returned' | 'incomplete';
  stopped: boolean;
  stopReason?: ImportResultText;
  resolvedTotal: number | null;
  reportedAdded: number | null;
  alreadyInProject?: number;
  skipped: number | null;
  unattempted: number | null;
  rows: readonly ProjectImportResultRow[];
  /** Why files were skipped, most common reason first, counted over every skip and not only the retained rows. */
  skipReasons?: readonly ProjectImportSkipReason[];
  folderNotes?: readonly string[];
  /** Ids of the photos this import wrote, so the page can lead to them. */
  addedIds?: readonly string[];
  omittedSkipped: number;
  omittedUnattempted: number;
  truncatedFields: number;
  scanLimitReached: boolean;
  failure: ImportResultText | null;
  upgrade?: ProjectImportUpgradeState;
}

export function importResultText(value: string, limit: number): ImportResultText {
  if (value.length <= limit) return { text: value, truncated: false };
  let end = limit - 1;
  const code = value.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  return { text: value.slice(0, end) + '…', truncated: true };
}

/** Groups skips by reason. The reason storage gave for stopping is left out: the result already leads with it. */
function groupSkipReasons(skipped: IngestSummary['skipped'], storageFull: string | undefined): ProjectImportSkipReason[] {
  const groups = new Map<string, { count: number; name: string }>();
  const plain = (reason: string) => reason.replace(/^Stopped\. /u, '');
  for (const entry of skipped) {
    if (storageFull !== undefined && plain(entry.reason) === plain(storageFull)) continue;
    const group = groups.get(entry.reason);
    if (group) group.count += 1;
    else groups.set(entry.reason, { count: 1, name: entry.name });
  }
  return [...groups].sort((a, b) => b[1].count - a[1].count).map(([reason, { count, name }]) => ({
    reason: importResultText(reason, PROJECT_IMPORT_RESULT_LIMITS.reason).text,
    count,
    ...(count === 1 ? { name: importResultText(name, PROJECT_IMPORT_RESULT_LIMITS.name).text } : {}),
  }));
}

/** Only a returned sequential summary establishes an unattempted tail; no source owners escape. */
export function projectImportResult(
  id: number, ticket: ProjectImportResultTicket, settlement: ProjectImportSettlement,
): ProjectImportResult {
  const rows: ProjectImportResultRow[] = [];
  let truncatedFields = Number(ticket.projectName.truncated);
  const common = { id, projectId: ticket.projectId, projectCreatedAt: ticket.projectCreatedAt, projectName: ticket.projectName, route: ticket.route, kind: settlement.kind,
    stopped: settlement.kind === 'returned' ? settlement.summary.stopped : settlement.stopped,
    scanLimitReached: settlement.scanLimitReached,
    ...(settlement.folderNotes?.length ? { folderNotes: settlement.folderNotes } : {}) };
  if (settlement.kind === 'incomplete') {
    const failure = importResultText(settlement.reason, PROJECT_IMPORT_RESULT_LIMITS.reason);
    return { ...common, resolvedTotal: settlement.resolvedTotal, reportedAdded: null, skipped: null,
      unattempted: null, rows, omittedSkipped: 0, omittedUnattempted: 0,
      truncatedFields: truncatedFields + Number(failure.truncated), failure };
  }
  const { summary, sources } = settlement;
  const stopReason = summary.storageFull ? importResultText(summary.storageFull.replace(/^Stopped\. /u, ''), PROJECT_IMPORT_RESULT_LIMITS.reason) : undefined;
  truncatedFields += Number(stopReason?.truncated ?? false);
  const skipReasons = groupSkipReasons(summary.skipped, summary.storageFull);
  const alreadyInProject = summary.alreadyInProject ?? 0;
  const preSkippedCount = settlement.preSkippedCount ?? 0;
  const ingestSkippedCount = Math.max(0, summary.skipped.length - preSkippedCount);
  const tailStart = summary.added + alreadyInProject + ingestSkippedCount;
  const unattempted = Math.max(0, sources.length - tailStart);
  const retainedSkipped = Math.min(summary.skipped.length, PROJECT_IMPORT_RESULT_LIMITS.rows);
  for (let index = 0; index < retainedSkipped; index += 1) {
    const skipped = summary.skipped[index];
    const name = importResultText(skipped.name, PROJECT_IMPORT_RESULT_LIMITS.name);
    const reason = importResultText(skipped.reason, PROJECT_IMPORT_RESULT_LIMITS.reason);
    truncatedFields += Number(name.truncated) + Number(reason.truncated);
    rows.push({ kind: 'skipped', name, reason });
  }
  const retainedTail = Math.min(unattempted, PROJECT_IMPORT_RESULT_LIMITS.rows - rows.length);
  for (let index = 0; index < retainedTail; index += 1) {
    const name = importResultText(sources[tailStart + index].file.name, PROJECT_IMPORT_RESULT_LIMITS.name);
    truncatedFields += Number(name.truncated);
    rows.push({ kind: 'unattempted', name, reason: null });
  }
  return {
    ...common,
    resolvedTotal: summary.total,
    ...(stopReason ? { stopReason } : {}),
    reportedAdded: summary.added,
    ...(alreadyInProject > 0 ? { alreadyInProject } : {}),
    skipped: summary.skipped.length,
    unattempted,
    rows,
    ...(skipReasons.length > 0 ? { skipReasons } : {}),
    ...(settlement.written?.length ? { addedIds: settlement.written.map(entry => entry.id) } : {}),
    omittedSkipped: summary.skipped.length - retainedSkipped,
    omittedUnattempted: unattempted - retainedTail,
    truncatedFields,
    failure: null,
  };
}

/** Optional feedback cannot change native settlement or prevent owner release. */
export function projectImportFeedback(notify: () => void): void {
  try { notify(); } catch { /* Report presentation and native import ownership remain independent. */ }
}
