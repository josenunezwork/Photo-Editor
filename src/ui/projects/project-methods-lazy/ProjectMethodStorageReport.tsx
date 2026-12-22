/**
 * Read-only storage report: what prepared results hold on this device, what is held back and why, and what could
 * be freed with what a person would lose. It only reads (projectMethodStorageReclaimReport opens read-only
 * transactions) and offers no delete control. Loaded behind its own lazy() boundary, and only when opened.
 */
import { WaitRows } from '@/ui/primitives/Waiting';
import { useEffect, useState } from 'react';
import type { ProjectMethodStorageReclaimReport } from '@/lib/automation/project/jobs/projectMethodStorageReclaim';
import { PROJECT_METHOD_STORAGE_REPORT_COPY as COPY, projectMethodStorageReportView } from './projectMethodStorageReportModel';

async function loadStorageReport(): Promise<ProjectMethodStorageReclaimReport> {
  const { projectMethodStorageReclaimReport } = await import('@/lib/automation/project/jobs/projectMethodStorageReclaim');
  return projectMethodStorageReclaimReport();
}

export function ProjectMethodStorageReport({ load = loadStorageReport, refreshKey }: {
  readonly load?: () => Promise<ProjectMethodStorageReclaimReport>;
  readonly refreshKey?: string | number;
}) {
  const [state, setState] = useState<{ kind: 'loading' } | { kind: 'failed' } | { kind: 'ready'; report: ProjectMethodStorageReclaimReport }>({ kind: 'loading' });
  useEffect(() => {
    let live = true;
    load().then(
      report => { if (live) setState({ kind: 'ready', report }); },
      () => { if (live) setState({ kind: 'failed' }); },
    );
    return () => { live = false; };
  }, [load, refreshKey]);

  if (state.kind === 'loading') return <WaitRows local className="" name="the storage report" rows={3} status={COPY.loading} />;
  if (state.kind === 'failed') return <p className="text-[12px] text-primary" role="alert">{COPY.failed}</p>;
  const view = projectMethodStorageReportView(state.report);
  return (
    <div className="grid min-w-0 gap-2 text-[12px] text-secondary" data-project-method-storage-report="true">
      <p className="text-primary">{view.total}</p>
      {view.held ? (
        <div className="grid min-w-0 gap-1">
          <p>{view.held.line}</p>
          <ul className="grid min-w-0 gap-0.5 pl-3">
            {view.held.parts.map(part => (
              <li className="flex justify-between gap-3" data-project-method-storage-held={part.key} key={part.key}>
                <span>{part.label}</span><span className="numeric">{part.size}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {view.freeable ? (
        <div className="grid min-w-0 gap-1">
          <p>{view.freeable.line}</p>
          <ul className="grid min-w-0 gap-1.5 pl-3">
            {view.freeable.reasons.map(reason => (
              <li className="grid min-w-0 gap-0.5" data-project-method-storage-reason={reason.key} key={reason.key}>
                <span className="flex justify-between gap-3 text-primary"><span>{reason.label}</span><span className="numeric">{reason.size}</span></span>
                {reason.consequences.map(line => <span key={line}>{line}</span>)}
                <ul className="grid min-w-0 gap-0.5 pl-3">
                  {reason.rows.map((row, index) => <li className="min-w-0 break-words numeric" key={index}>{row}</li>)}
                </ul>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {view.nothingToFree ? <p>{view.nothingToFree}</p> : null}
      {view.unreadable ? <p>{view.unreadable}</p> : null}
    </div>
  );
}

export default ProjectMethodStorageReport;
