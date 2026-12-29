/**
 * Export several chosen projects to their Destinations in one handover: one folder chosen once, one subfolder per
 * project, `deliveryRun` once per project, and one combined report. Projects without destinations are named and left out.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, CircleAlert, Clock, MinusCircle, Send } from 'lucide-react';

import { downloadBlob } from '@/lib/export/exportFormats';
import { batchExportConflictPolicy, type BatchExportConflictPolicy, type BatchExportDestination } from '@/lib/library/batchExportSettings';
import { countOutcome, deliveryReportCsv, deliveryReportText, type ReportOutcome, type ReportSection, type ReportWords } from '@/lib/library/deliverables/deliveryReport';
import { DESTINATION_STARTERS } from '@/lib/library/deliverables/destination';
import { projectDeliveryStore } from '@/lib/library/deliverables/deliveryStore';
import type { LibraryProject } from '@/lib/library/types';
import { exactTimeText } from '@/lib/shell/timeFormat';
import { BUTTON_GHOST, BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import { Dialog } from '@/ui/primitives/Dialog';
import { DIALOG_CANCEL_BUTTON_CLASS, DIALOG_SUBMIT_BUTTON_CLASS, DIALOG_WIDTH_XL } from '@/ui/primitives/dialogLayout';
import { ProgressFill } from '@/ui/primitives/ProgressFill';
import { Select } from '@/ui/primitives/Select';
import { WaitRows } from '@/ui/primitives/Waiting';
import { runConfiguredBatchExport } from '@/ui/projects/batch-export-review-lazy/batchExportDelivery';
import { BATCH_EXPORT_REVIEW_COPY as EXPORT_COPY } from '@/ui/projects/batch-export-review-lazy/batchExportReviewCopy';
import { useReplaceFilesQuestion } from '@/ui/projects/batch-export-review-lazy/ReplaceFilesQuestion';
import { DELIVERABLES_COPY } from '@/ui/projects/destinations/deliverablesCopy';
import { setDeliveryReport } from '@/ui/projects/destinations/deliveryReports';
import { useProjectBatchExportWorkflow } from '@/ui/projects/useProjectBatchExportWorkflow';
import { PROJECTS_DESTINATIONS_COPY as COPY } from './projectsDestinationsCopy';
import {
  buildProjectsReplacePlan,
  combinedDeliveryReportAsDeliveryReport,
  combinedExportedCount,
  loadProjectsDestinationsPlan,
  resolveProjectPhotoFile,
  runProjectsDestinationsExport,
  type CombinedDeliveryReport,
  type ProjectsDestinationsPlan,
  type SkippedProjectDelivery,
} from './projectsDestinationsPlan';

const REPORT_COPY = DELIVERABLES_COPY.report;
const REPORT_WORDS: ReportWords = {
  title: () => COPY.reportTitle,
  when: at => exactTimeText(at),
  where: REPORT_COPY.where,
  outcome: REPORT_COPY.outcome,
  columns: REPORT_COPY.columns,
};
const ICONS = { exported: Check, problem: CircleAlert, 'not-reached': Clock, 'left-out': MinusCircle } satisfies Record<ReportOutcome, unknown>;
const TONES: Record<ReportOutcome, string> = { exported: 'text-success', problem: 'text-warn', 'not-reached': 'text-warn', 'left-out': 'text-muted' };
const OPEN_ROWS = 6;

export interface ProjectsDestinationsDialogProps {
  readonly projects: readonly LibraryProject[];
  readonly busyIds: ReadonlySet<string>;
  readonly onClose: () => void;
  /** Test seam for loading the plan without hitting IndexedDB. */
  readonly loadPlan?: (
    projects: readonly LibraryProject[],
    options: { readonly busyIds: ReadonlySet<string>; readonly includeUpToDate: boolean; readonly signal: AbortSignal },
  ) => Promise<ProjectsDestinationsPlan>;
}

interface RunProgress {
  readonly projectIndex: number;
  readonly projectTotal: number;
  readonly projectName: string;
  readonly doneInProject: number;
  readonly totalInProject: number;
  readonly doneOverall: number;
  readonly totalOverall: number;
  readonly stopping: boolean;
  readonly byProject: ReadonlyMap<string, { readonly status: 'waiting' | 'running' | 'done' | 'stopped' | 'failed'; readonly exported?: number }>;
}

function saveCombinedReport(combined: CombinedDeliveryReport, kind: 'csv' | 'txt'): void {
  const flat = combinedDeliveryReportAsDeliveryReport(combined);
  const text = kind === 'csv' ? '\uFEFF' + deliveryReportCsv(flat, REPORT_WORDS) : deliveryReportText(flat, REPORT_WORDS);
  downloadBlob(new Blob([text], { type: kind === 'csv' ? 'text/csv;charset=utf-8' : 'text/plain;charset=utf-8' }), COPY.reportFileName(kind));
}

function SkippedProjectsList({ skipped }: { readonly skipped: readonly SkippedProjectDelivery[] }) {
  if (skipped.length === 0) return null;
  const groups = new Map<string, string[]>();
  for (const item of skipped) {
    const label = item.detail ?? COPY.leftOutReasons[item.reason];
    const names = groups.get(label) ?? [];
    names.push(item.project.name);
    groups.set(label, names);
  }
  return (
    <section className="mt-4 rounded-panel bg-control-fill px-3 py-2" data-projects-destinations-skipped="true">
      <h4 className="text-[12px] font-medium text-primary">{COPY.leftOutHeading}</h4>
      <ul className="mt-1 space-y-1 text-[12px] leading-5 text-secondary">
        {[...groups].map(([reason, names]) => (
          <li key={reason}>
            <span className="font-medium text-primary">{names.join(', ')}</span> — {reason}
          </li>
        ))}
      </ul>
    </section>
  );
}

function ReportOutcomeList({ section, outcome }: { readonly section: ReportSection; readonly outcome: ReportOutcome }) {
  const [all, setAll] = useState(false);
  const rows = section.rows.filter(row => row.outcome === outcome);
  if (rows.length === 0) return null;
  const Icon = ICONS[outcome];
  const visible = all ? rows : rows.slice(0, OPEN_ROWS);
  return (
    <div className="mt-2">
      <p className="flex items-center gap-1.5 text-[12px] font-medium text-primary">
        <Icon aria-hidden="true" className={'h-3.5 w-3.5 ' + TONES[outcome]} />
        {REPORT_COPY.outcome[outcome]} <span className="font-normal tabular-nums text-secondary">{rows.length.toLocaleString('en-US')}</span>
      </p>
      <ul className="mt-1 pl-5 text-[12px] leading-5 text-secondary">
        {visible.map((row, index) => (
          <li key={index} className="flex min-w-0 gap-3">
            <span className="min-w-0 flex-1 truncate" title={row.photo}>{row.photo}</span>
            <span className="min-w-0 flex-1 truncate" title={row.file ?? row.reason}>{[row.file, row.reason].filter(Boolean).join(' · ')}</span>
          </li>
        ))}
      </ul>
      {rows.length > visible.length ? (
        <button type="button" className={BUTTON_GHOST + ' ml-2'} onClick={() => setAll(true)}>
          {DELIVERABLES_COPY.showMore(rows.length - visible.length)}
        </button>
      ) : null}
    </div>
  );
}

export function ProjectsDestinationsDialog({ projects, busyIds, onClose, loadPlan = loadProjectsDestinationsPlan }: ProjectsDestinationsDialogProps) {
  const [includeUpToDate, setIncludeUpToDate] = useState(false);
  const [plan, setPlan] = useState<ProjectsDestinationsPlan | null>(null);
  const [toChoice, setToChoice] = useState<'folder' | 'zip' | null>(null);
  const [conflict, setConflict] = useState<BatchExportConflictPolicy>('keep-both');
  const [picking, setPicking] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [progress, setProgress] = useState<RunProgress | null>(null);
  const [report, setReport] = useState<CombinedDeliveryReport | null>(null);

  const batchExport = useProjectBatchExportWorkflow('hub');
  const replaceFiles = useReplaceFilesQuestion();
  const mountedRef = useRef(true);
  const stoppedRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stoppedRef.current = true;
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setPlan(null);
    void loadPlan(projects, { busyIds, includeUpToDate, signal: controller.signal }).then(loaded => {
      if (!controller.signal.aborted && mountedRef.current) setPlan(loaded);
    });
    return () => controller.abort();
  }, [busyIds, includeUpToDate, loadPlan, projects]);

  const canPickFolder = typeof window.showDirectoryPicker === 'function';
  const to: 'folder' | 'zip' = toChoice ?? (canPickFolder ? 'folder' : 'zip');
  const goingProjects = useMemo(() => plan?.ready.filter(entry => entry.files > 0) ?? [], [plan]);
  const totalFiles = plan?.totalFiles ?? 0;

  const unionChecks = useMemo(() => {
    if (!plan) return [];
    const union = new Map<string, Set<string>>();
    for (const entry of plan.ready) {
      for (const part of entry.planned) {
        for (const check of part.preflight.checks) {
          if (check.id === 'padded') continue;
          const ids = union.get(check.id) ?? new Set<string>();
          for (const id of check.photoIds) ids.add(`${entry.project.id}:${id}`);
          union.set(check.id, ids);
        }
      }
    }
    return [...union].map(([id, ids]) => ({
      key: id,
      text: id === 'small'
        ? DELIVERABLES_COPY.checks.smallAny(ids.size)
        : DELIVERABLES_COPY.checks.line(id as 'draft', ids.size, DESTINATION_STARTERS.full),
    }));
  }, [plan]);

  const stopExport = () => {
    if (stoppedRef.current) return;
    stoppedRef.current = true;
    batchExport.stop();
    setProgress(current => current ? { ...current, stopping: true } : current);
  };

  const start = async () => {
    if (!plan || picking || progress !== null || totalFiles === 0) return;
    setRunError(null);
    let destination: BatchExportDestination = { kind: 'zip' };
    let agreed: ReadonlyMap<string, string> | undefined;
    if (to === 'folder') {
      if (!window.showDirectoryPicker) return;
      setPicking(true);
      try {
        destination = { kind: 'folder', directory: await window.showDirectoryPicker({ mode: 'readwrite' }) };
      } catch (error) {
        if (mountedRef.current && !(error instanceof DOMException && error.name === 'AbortError')) setRunError(EXPORT_COPY.folderError);
        return;
      } finally {
        if (mountedRef.current) setPicking(false);
      }
      if (!mountedRef.current) return;
      const replacePlan = buildProjectsReplacePlan(goingProjects, { conflictPolicy: conflict, now: new Date() });
      if (replacePlan) {
        setPicking(true);
        const answer = await replaceFiles.ask(destination.directory, replacePlan);
        if (!mountedRef.current) return;
        setPicking(false);
        if (!answer) return;
        if (answer.size > 0) agreed = answer;
      }
    }

    stoppedRef.current = false;
    const initialByProject = new Map(goingProjects.map(entry => [entry.project.id, { status: 'waiting' as const }]));
    let completedBeforeCurrent = 0;
    setProgress({
      projectIndex: 1,
      projectTotal: goingProjects.length,
      projectName: goingProjects[0]?.project.name ?? '',
      doneInProject: 0,
      totalInProject: goingProjects[0]?.files ?? 0,
      doneOverall: 0,
      totalOverall: totalFiles,
      stopping: false,
      byProject: initialByProject,
    });

    const combined = await runProjectsDestinationsExport({
      plan,
      to: destination,
      conflictPolicy: to === 'folder' ? conflict : 'keep-both',
      agreed,
      store: projectDeliveryStore(),
      isStopped: () => stoppedRef.current || !mountedRef.current,
      onProjectStart: (index, total, entry) => {
        if (!mountedRef.current) return;
        setProgress(current => {
          const nextMap = new Map(current?.byProject);
          nextMap.set(entry.project.id, { status: 'running' });
          return {
            projectIndex: index + 1,
            projectTotal: total,
            projectName: entry.project.name,
            doneInProject: 0,
            totalInProject: entry.files,
            doneOverall: completedBeforeCurrent,
            totalOverall: totalFiles,
            stopping: stoppedRef.current,
            byProject: nextMap,
          };
        });
      },
      onProjectReport: (project, projectReport) => setDeliveryReport(project, projectReport),
      onProjectSettled: (projectId, exported, status) => {
        const entry = goingProjects.find(item => item.project.id === projectId);
        completedBeforeCurrent += entry?.files ?? 0;
        if (!mountedRef.current) return;
        setProgress(current => {
          if (!current) return current;
          const nextMap = new Map(current.byProject);
          nextMap.set(projectId, { status, exported });
          return { ...current, doneOverall: completedBeforeCurrent, byProject: nextMap };
        });
      },
      runExport: async exportInput => {
        await runConfiguredBatchExport({
          ...exportInput,
          resolveDocumentFile: resolveProjectPhotoFile,
          runBatch: batchExport.run,
          request: { current: () => mountedRef.current && !stoppedRef.current },
          progress: done => {
            if (!mountedRef.current) return;
            setProgress(current => current ? { ...current, doneInProject: done, doneOverall: Math.min(totalFiles, completedBeforeCurrent + done) } : current);
          },
        });
      },
    });

    if (!mountedRef.current) return;
    setProgress(null);
    setReport(combined);
  };

  const running = progress !== null;
  const view: 'loading' | 'plan' | 'running' | 'report' = report ? 'report' : running ? 'running' : plan === null ? 'loading' : 'plan';

  const footer = view === 'running' && progress ? (
    <div className="flex w-full items-center justify-end gap-2">
      <button type="button" className={DIALOG_CANCEL_BUTTON_CLASS} disabled={progress.stopping} onClick={stopExport}>{COPY.stop}</button>
    </div>
  ) : view === 'report' ? (
    <div className="flex justify-end">
      <button type="button" className={DIALOG_CANCEL_BUTTON_CLASS} onClick={onClose}>{EXPORT_COPY.close}</button>
    </div>
  ) : (
    <div className="flex w-full flex-wrap items-center gap-2" data-projects-destinations-run="true">
      <Select
        className="w-[210px]"
        label={DELIVERABLES_COPY.run.where}
        value={to}
        onChange={value => { setToChoice(value as 'folder' | 'zip'); setRunError(null); }}
        options={[
          { value: 'folder', label: canPickFolder ? EXPORT_COPY.whereOptions.folder : EXPORT_COPY.whereFolderRefused, disabled: !canPickFolder },
          { value: 'zip', label: EXPORT_COPY.whereOptions.zip },
        ]}
      />
      {to === 'folder' ? (
        <Select
          className="w-[210px]"
          label={EXPORT_COPY.conflictLabel}
          value={conflict}
          onChange={value => setConflict(batchExportConflictPolicy({ conflictPolicy: value }))}
          options={(Object.keys(EXPORT_COPY.conflictPolicies) as BatchExportConflictPolicy[]).map(value => ({
            value, label: EXPORT_COPY.conflictPolicies[value],
          }))}
        />
      ) : null}
      <p role={runError ? 'alert' : undefined} className={'min-w-0 flex-1 text-[11px] leading-4 ' + (runError ? 'text-primary' : 'text-muted')}>
        {runError ?? (to === 'folder' && conflict === 'replace' ? EXPORT_COPY.conflictReplaceWarning : to === 'folder' ? COPY.folderEach : COPY.zipEach)}
      </p>
      <button type="button" className={DIALOG_CANCEL_BUTTON_CLASS} onClick={onClose}>{EXPORT_COPY.close}</button>
      <button
        type="button"
        className={DIALOG_SUBMIT_BUTTON_CLASS}
        data-projects-destinations-start="true"
        aria-disabled={plan === null || totalFiles === 0 || picking || undefined}
        onClick={() => void start()}
      >
        {totalFiles === 0 ? COPY.nothing : COPY.exportAction(totalFiles, goingProjects.length)}
      </button>
    </div>
  );

  return (
    <Dialog
      open
      dismissable={!running}
      title={view === 'report' ? COPY.reportTitle : COPY.title}
      subtitle={COPY.subtitle(projects.length)}
      icon={Send}
      surfaceWidthClass={DIALOG_WIDTH_XL}
      onOpenChange={open => { if (!open && !running) onClose(); }}
      footer={footer}
    >
      <div className="h-[min(520px,calc(100vh-216px))] overflow-y-auto pr-1" data-projects-destinations-dialog={view}>
        {view === 'loading' ? (
          <WaitRows local className="mt-2" name={COPY.title} rows={4} status={COPY.loading} />
        ) : view === 'running' && progress ? (
          <div className="mt-2 space-y-4">
            <div className="space-y-2">
              <p className="text-[13px] font-medium text-primary" role="status">
                {progress.stopping
                  ? COPY.stopping
                  : COPY.running(progress.projectIndex, progress.projectTotal, progress.projectName, progress.doneInProject, progress.totalInProject)}
              </p>
              <div className="relative h-[4px] w-full overflow-hidden rounded-full bg-control-track">
                <ProgressFill percent={progress.totalOverall > 0 ? Math.min(100, (progress.doneOverall / progress.totalOverall) * 100) : 0} />
              </div>
            </div>
            <ul className="divide-y divide-hairline border-y border-hairline text-[12px]">
              {goingProjects.map(entry => {
                const state = progress.byProject.get(entry.project.id);
                const statusText = state?.status === 'done' ? COPY.projectStatus.done(state.exported ?? 0)
                  : state?.status === 'running' ? COPY.projectStatus.running
                    : state?.status === 'stopped' ? COPY.projectStatus.stopped
                      : state?.status === 'failed' ? COPY.projectStatus.failed
                        : COPY.projectStatus.waiting;
                return (
                  <li key={entry.project.id} className="flex items-center justify-between gap-3 py-2">
                    <span className="min-w-0 truncate font-medium text-primary">{entry.project.name}</span>
                    <span className="shrink-0 tabular-nums text-secondary">{statusText}</span>
                  </li>
                );
              })}
            </ul>
          </div>
        ) : view === 'report' && report ? (
          <div data-projects-destinations-report="true">
            <div className="flex items-start gap-3">
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="text-[13px] font-medium text-primary">
                  {COPY.reportSummary(combinedExportedCount(report), report.projectReports.length, report.via, report.folderName)}
                </p>
                <p className="text-[12px] leading-5 text-secondary">
                  {exactTimeText(report.at)}. {REPORT_COPY.memory}
                </p>
              </div>
              <button type="button" className={BUTTON_SECONDARY} onClick={() => saveCombinedReport(report, 'csv')}>{REPORT_COPY.saveCsv}</button>
              <button type="button" className={BUTTON_SECONDARY} onClick={() => saveCombinedReport(report, 'txt')}>{REPORT_COPY.saveText}</button>
            </div>
            {report.stopped ? (
              <p role="status" className="mt-2 rounded-panel bg-control-fill px-3 py-2 text-[12px] text-primary">{COPY.reportStoppedNotice}</p>
            ) : null}
            {report.unnoted ? (
              <p role="alert" className="mt-2 rounded-panel bg-warn-surface px-3 py-2 text-[12px] text-primary">{REPORT_COPY.unnoted}</p>
            ) : null}
            <SkippedProjectsList skipped={report.skipped} />
            {report.projectReports.map(({ project, folderName, report: projectReport }) => (
              <div key={project.id} className="mt-4 border-t border-hairline pt-3" data-report-project={project.id}>
                <div className="flex items-baseline justify-between gap-3">
                  <h3 className="truncate text-[13px] font-semibold text-primary">{project.name}</h3>
                  {folderName ? <span className="shrink-0 text-[11px] text-muted">{COPY.reportProjectFolder(folderName)}</span> : null}
                </div>
                {projectReport.sections.map(section => (
                  <section key={section.destinationId} className="mt-2 pl-2">
                    <h4 className="text-[12px] font-medium text-primary">{section.name}</h4>
                    <p className="text-[12px] leading-5 text-secondary">
                      {REPORT_COPY.where(countOutcome(section, 'exported'), projectReport.via, projectReport.folderName)}
                      {section.note ? ` ${section.note}` : ''}
                    </p>
                    {(['problem', 'not-reached', 'exported', 'left-out'] as const).map(outcome => (
                      <ReportOutcomeList key={outcome} section={section} outcome={outcome} />
                    ))}
                  </section>
                ))}
              </div>
            ))}
          </div>
        ) : plan ? (
          <div>
            {plan.ready.length === 0 ? (
              <p className="mt-2 text-[13px] leading-5 text-secondary">{COPY.noneWithDestinations}</p>
            ) : (
              <>
                <table className="w-full text-left text-[12px]">
                  <thead>
                    <tr className="text-[11px] text-muted">
                      <th scope="col" className="pb-1.5 font-medium">{COPY.table.project}</th>
                      {[COPY.table.waiting, COPY.table.current, COPY.table.leftOut].map(label => (
                        <th key={label} scope="col" className="w-[92px] pb-1.5 text-right font-medium">{label}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {plan.ready.map(entry => (
                      <tr key={entry.project.id} className="border-t border-hairline" data-projects-destinations-row={entry.project.id}>
                        <th scope="row" className="py-2 pr-3 font-normal">
                          <span className="block truncate text-[13px] font-medium text-primary">{entry.project.name}</span>
                          <p className="truncate text-[11px] leading-4 text-muted">{entry.destinationNames.join(' · ')}</p>
                        </th>
                        <td className="py-2 text-right align-top tabular-nums">
                          <span className={entry.files > 0 ? 'font-semibold text-primary' : 'text-muted'}>{entry.files.toLocaleString('en-US')}</span>
                        </td>
                        <td className="py-2 text-right align-top tabular-nums text-secondary">{entry.upToDate.toLocaleString('en-US')}</td>
                        <td className="py-2 text-right align-top tabular-nums text-secondary">{entry.leftOut.toLocaleString('en-US')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {plan.totalUpToDate > 0 ? (
                  <label className="mt-3 flex cursor-pointer items-center gap-2 text-[12px] text-secondary">
                    <input
                      type="checkbox"
                      className="h-3.5 w-3.5 accent-accent"
                      checked={includeUpToDate}
                      onChange={event => setIncludeUpToDate(event.currentTarget.checked)}
                    />
                    <span>{COPY.again(plan.totalUpToDate)}</span>
                  </label>
                ) : null}
                {unionChecks.length > 0 ? (
                  <section className="mt-4 rounded-panel bg-control-fill px-3 py-2" data-projects-destinations-checks="true">
                    <h4 className="text-[12px] font-medium text-primary">{DELIVERABLES_COPY.checks.heading}</h4>
                    <ul className="mt-1 space-y-1 text-[12px] leading-5 text-secondary">
                      {unionChecks.map(line => <li key={line.key}>{line.text}</li>)}
                    </ul>
                  </section>
                ) : null}
              </>
            )}
            <SkippedProjectsList skipped={plan.skipped} />
          </div>
        ) : null}
      </div>
      {replaceFiles.question}
    </Dialog>
  );
}
