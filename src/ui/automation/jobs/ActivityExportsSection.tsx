import { useMemo, useSyncExternalStore } from 'react';
import { readProjectExportActivity, subscribeProjectExportActivity } from '@/lib/library/projectExportActivity';
import { exactTimeTitle, whenText } from '@/lib/shell/timeFormat';
import { useLibraryStore } from '@/state/libraryStore';
import { PROJECT_EXPORT_ACTIVITY_COPY } from '@/ui/hub/projectExportActivityCopy';
import { ProgressFill } from '@/ui/primitives/ProgressFill';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';
import { readRunningProjectExports, subscribeRunningProjectExports } from '@/ui/projects/runningProjectExports';
import { activityExportRows, type ActivityExportRow, type FinishedActivityExportRow, type RunningActivityExportRow } from './activityExports';
import { ACTIVITY_COPY } from './automationJobsCopy';

const BUTTON = 'btn btn-quiet focus-ring mo-press inline-flex min-h-7 shrink-0 items-center rounded border border-transparent bg-button-fill px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11';

function ExportRow({ row, onOpenProject }: { row: ActivityExportRow; onOpenProject?: (projectId: string) => void }) {
  const { project } = row;
  return (
    <li className="rounded-floating bg-control-fill px-3 py-1.5 ring-1 ring-inset ring-hairline" data-activity-export={row.kind}>
      <div className="flex min-w-0 items-baseline justify-between gap-3">
        <span className="min-w-0 truncate text-[13px] font-medium leading-5 text-primary">
          {project ? project.name : PROJECT_EXPORT_ACTIVITY_COPY.unavailableProject}
        </span>
        {row.kind === 'finished' ? <span className="shrink-0 text-[11px] leading-4 text-secondary tabular-nums" title={exactTimeTitle(row.at)}>{whenText(row.at)}</span> : null}
      </div>
      <div className="mt-0.5 flex min-h-7 flex-wrap items-center gap-x-2 gap-y-1">
        <p className="min-w-0 flex-1 break-words text-[12px] leading-4 text-secondary tabular-nums">
          {row.kind === 'finished' && row.attention
            ? <span aria-hidden="true" className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-warn align-middle" data-activity-export-attention /> : null}
          <span>{row.line}</span>
          {row.kind === 'finished' && row.detail ? <span className="block text-[11px]">{row.detail}</span> : null}
        </p>
        {/* Not on a running row: leaving the editor or Ask for the hub ends a dock or Ask export there. */}
        {row.kind === 'finished' && project && onOpenProject ? (
          <button className={BUTTON} onClick={() => onOpenProject(project.id)} type="button">
            {ACTIVITY_COPY.openProject}
          </button>
        ) : null}
        {row.kind === 'running' ? (
          <button
            aria-disabled={row.stopping || undefined}
            className={BUTTON}
            onClick={() => { if (!row.stopping) row.stop(); }}
            type="button"
          >
            <SteadyLabel busy={row.stopping} rest={ACTIVITY_COPY.stopExport} working={ACTIVITY_COPY.stoppingExport} />
          </button>
        ) : null}
      </div>
      {row.kind === 'running' ? (
        <div
          aria-label={row.line}
          aria-valuemax={Math.max(row.total, 1)}
          aria-valuemin={0}
          aria-valuenow={row.done}
          className="mb-0.5 mt-1.5 h-1 overflow-hidden rounded-full bg-control-track"
          role="progressbar"
        >
          <ProgressFill percent={row.total === 0 ? 0 : (row.done / row.total) * 100} />
        </div>
      ) : null}
    </li>
  );
}

/** Running exports in this tab, for Running, then receipts from the last day, for Exports. Read-only. */
export function useActivityExportRows(projectScope: string | null): readonly ActivityExportRow[] {
  const receipts = useSyncExternalStore(subscribeProjectExportActivity, readProjectExportActivity);
  const running = useSyncExternalStore(subscribeRunningProjectExports, readRunningProjectExports);
  const projects = useLibraryStore(state => state.projects);
  return useMemo(() => activityExportRows(receipts, running, projects, Date.now(), projectScope),
    [receipts, running, projects, projectScope]);
}

/** The exports running in this tab, for the end of the Running section. */
export function ActivityRunningExports({ rows }: { rows: readonly RunningActivityExportRow[] }) {
  return rows.length === 0 ? null : <ul className="space-y-2">{rows.map(row => <ExportRow key={row.key} row={row} />)}</ul>;
}

/** Project exports that ended in the last day; renders nothing when there are none. */
export function ActivityExportsSection({ rows, onOpenProject }: {
  rows: readonly FinishedActivityExportRow[];
  onOpenProject?: (projectId: string) => void;
}) {
  if (rows.length === 0) return null;
  return (
    <section data-automation-jobs-section="exports" aria-labelledby="automation-jobs-exports">
      <div className="mb-2 flex items-baseline justify-between">
        <h2 className={DIALOG_SECTION_LABEL_CLASS} id="automation-jobs-exports" tabIndex={-1}>{ACTIVITY_COPY.exportsHeading}</h2>
        <span className="flex items-baseline gap-2 text-[11px] text-muted">
          {ACTIVITY_COPY.exportsWindow}
          <span className="rounded-full bg-control-fill px-2 tabular-nums">{rows.length}</span>
        </span>
      </div>
      <ul className="space-y-2">
        {rows.map(row => <ExportRow key={row.key} onOpenProject={onOpenProject} row={row} />)}
      </ul>
    </section>
  );
}
