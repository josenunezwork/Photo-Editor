import { useMemo, useSyncExternalStore } from 'react';
import { readProjectExportActivity, subscribeProjectExportActivity } from '@/lib/library/projectExportActivity';
import { formatRecentRelativeTime } from '@/lib/library/recentAssetView';
import { useLibraryStore } from '@/state/libraryStore';
import { PROJECT_EXPORT_ACTIVITY_COPY } from '@/ui/hub/projectExportActivityCopy';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { readRunningProjectExports, subscribeRunningProjectExports } from '@/ui/projects/runningProjectExports';
import { activityExportRows, type ActivityExportRow } from './activityExports';
import { ACTIVITY_COPY } from './automationJobsCopy';

const BUTTON = 'btn focus-ring mo-press inline-flex min-h-7 items-center rounded px-3 text-[12px] font-medium [@media(pointer:coarse)]:min-h-11';

function ExportRow({ row, onOpenProject }: { row: ActivityExportRow; onOpenProject?: (projectId: string) => void }) {
  const { project } = row;
  return (
    <li className="rounded-floating bg-control-fill p-3" data-activity-export={row.kind}>
      <div className="flex min-w-0 items-baseline gap-2">
        <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-primary">
          {project ? project.name : PROJECT_EXPORT_ACTIVITY_COPY.unavailableProject}
        </span>
        {row.kind === 'finished' ? <span className="numeric shrink-0 text-[11px] text-muted">{formatRecentRelativeTime(row.at)}</span> : null}
      </div>
      <p className="mt-0.5 break-words text-[11px] text-secondary numeric">{row.line}</p>
      {(row.kind === 'finished' && project && onOpenProject) || row.kind === 'running' ? (
        <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label={ACTIVITY_COPY.exportsHeading}>
          {/* Not on a running row: leaving the editor or Ask for the hub ends a dock or Ask export there. */}
          {row.kind === 'finished' && project && onOpenProject ? (
            <button
              className={`${BUTTON} btn-solid border border-action-border bg-action text-on-action hover:bg-action-hover`}
              onClick={() => onOpenProject(project.id)}
              type="button"
            >
              {ACTIVITY_COPY.openProject}
            </button>
          ) : null}
          {row.kind === 'running' ? (
            <button
              aria-disabled={row.stopping || undefined}
              className={`${BUTTON} btn-quiet bg-button-fill text-primary hover:bg-button-fill-hover`}
              onClick={() => { if (!row.stopping) row.stop(); }}
              type="button"
            >
              {row.stopping ? ACTIVITY_COPY.stoppingExport : ACTIVITY_COPY.stopExport}
            </button>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

/** Rows for the Exports section: running exports in this tab, then receipts from the last day. Read-only. */
export function useActivityExportRows(projectScope: string | null): readonly ActivityExportRow[] {
  const receipts = useSyncExternalStore(subscribeProjectExportActivity, readProjectExportActivity);
  const running = useSyncExternalStore(subscribeRunningProjectExports, readRunningProjectExports);
  const projects = useLibraryStore(state => state.projects);
  return useMemo(() => activityExportRows(receipts, running, projects, Date.now(), projectScope),
    [receipts, running, projects, projectScope]);
}

/** Project exports from the last day and any running now; renders nothing when there are none. */
export function ActivityExportsSection({ rows, onOpenProject }: {
  rows: readonly ActivityExportRow[];
  onOpenProject?: (projectId: string) => void;
}) {
  if (rows.length === 0) return null;
  return (
    <section data-automation-jobs-section="exports" aria-labelledby="automation-jobs-exports">
      <div className="mb-2 flex items-baseline justify-between">
        <h2 className={DIALOG_SECTION_LABEL_CLASS} id="automation-jobs-exports" tabIndex={-1}>{ACTIVITY_COPY.exportsHeading}</h2>
        <span className="rounded-full bg-control-fill px-2 text-[11px] tabular-nums text-muted">{rows.length}</span>
      </div>
      <ul className="space-y-3">
        {rows.map(row => <ExportRow key={row.key} onOpenProject={onOpenProject} row={row} />)}
      </ul>
    </section>
  );
}
