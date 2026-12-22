import { projectExportReceiptStatus, type ProjectExportReceipt } from '@/lib/library/projectExportActivity';
import type { LibraryProject } from '@/lib/library/types';
import { PROJECT_EXPORT_ACTIVITY_COPY } from '@/ui/hub/projectExportActivityCopy';
import type { RunningProjectExport } from '@/ui/projects/runningProjectExports';
import { ACTIVITY_COPY } from './automationJobsCopy';

/** Activity lists exports from the last day; Recents keeps the full receipt list. */
export const ACTIVITY_EXPORT_WINDOW_MS = 24 * 60 * 60 * 1000;

interface ActivityExportRowBase {
  readonly key: string;
  /** Null when the project was deleted, or a new project reused its id: the row then has no Open Project. */
  readonly project: Pick<LibraryProject, 'id' | 'name'> | null;
  readonly line: string;
}
export type ActivityExportRow =
  | (ActivityExportRowBase & { readonly kind: 'running'; readonly done: number; readonly total: number;
    readonly stopping: boolean; readonly stop: () => void })
  | (ActivityExportRowBase & { readonly kind: 'finished'; readonly at: number;
    /** Photos to check or not exported; empty for a complete export. */
    readonly detail: string;
    /** The export did not come out as asked, and nobody stopped it: the row carries a dot. */
    readonly attention: boolean });
export type RunningActivityExportRow = Extract<ActivityExportRow, { kind: 'running' }>;
export type FinishedActivityExportRow = Extract<ActivityExportRow, { kind: 'finished' }>;

function exportedProject(projects: readonly LibraryProject[], projectId: string, createdAt: number) {
  return projects.find(entry => entry.id === projectId && entry.createdAt === createdAt && entry.deletedAt === undefined) ?? null;
}

/**
 * Running exports first (oldest started first), then receipts from the last day, newest first. `projectScope`
 * narrows to one project when Activity is showing one project's history. Read-only over both sources.
 */
export function activityExportRows(
  receipts: readonly ProjectExportReceipt[],
  running: readonly RunningProjectExport[],
  projects: readonly LibraryProject[],
  now: number,
  projectScope: string | null,
): ActivityExportRow[] {
  const inScope = (projectId: string) => projectScope === null || projectId === projectScope;
  const runningIds = new Set(running.map(entry => entry.id));
  const runningRows: ActivityExportRow[] = running.filter(entry => inScope(entry.projectId)).map(entry => ({
    kind: 'running', key: entry.id, project: exportedProject(projects, entry.projectId, entry.projectCreatedAt),
    line: ACTIVITY_COPY.exporting(entry.processed, entry.total), done: entry.processed, total: entry.total, stopping: entry.stopping, stop: entry.stop,
  }));
  const finishedRows: ActivityExportRow[] = receipts
    .filter(receipt => inScope(receipt.projectId) && !runningIds.has(receipt.id)
      && now - receipt.at < ACTIVITY_EXPORT_WINDOW_MS)
    .sort((a, b) => b.at - a.at)
    .map(receipt => {
      const status = projectExportReceiptStatus(receipt);
      return {
        kind: 'finished', key: receipt.id, at: receipt.at,
        project: exportedProject(projects, receipt.projectId, receipt.projectCreatedAt),
        line: PROJECT_EXPORT_ACTIVITY_COPY.summary(receipt, status),
        detail: PROJECT_EXPORT_ACTIVITY_COPY.detail(receipt, status),
        attention: status !== 'complete' && status !== 'stopped',
      };
    });
  return [...runningRows, ...finishedRows];
}
