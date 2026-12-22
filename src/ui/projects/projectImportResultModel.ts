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

