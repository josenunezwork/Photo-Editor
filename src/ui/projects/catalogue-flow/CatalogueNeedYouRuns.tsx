import { useEffect, useMemo, useState } from 'react';

import { projectMethodJobs } from '@/lib/automation/project/jobs/projectMethodCoverage';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useSetAside } from '@/ui/projects/first-row/useSetAside';
import { CatalogueNeedYou, type CatalogueNeedYouProps } from './CatalogueCheckStrip';
import { projectRunOrdinal } from './useProjectRunTileState';

/** The pinned photos by the run that made their result: the grid's newest run, then each earlier run, newest first. */
export function needYouByRun<T extends { readonly id: string }>(jobs: readonly AutomationJobRecord[], newestJobId: string, held: readonly T[]): {
  readonly newest: readonly T[];
  readonly earlier: readonly { readonly job: AutomationJobRecord; readonly held: readonly T[] }[];
} {
  const older = jobs.filter(job => job.id !== newestJobId).sort((a, b) => b.createdAt - a.createdAt);
  const current = jobs.find(job => job.id === newestJobId);
  const byJob = new Map<AutomationJobRecord, T[]>();
  const newest: T[] = [];
  for (const ref of held) {
    const job = current && projectRunOrdinal(current, ref.id) !== undefined ? undefined
      : older.find(candidate => projectRunOrdinal(candidate, ref.id) !== undefined);
    if (job) byJob.set(job, [...byJob.get(job) ?? [], ref]);
    else newest.push(ref);
  }
  return { newest, earlier: older.flatMap(job => { const refs = byJob.get(job); return refs ? [{ job, held: refs }] : []; }) };
}

export interface CatalogueNeedYouRunsProps extends Omit<CatalogueNeedYouProps, 'onOpenFullReview' | 'earlier'> {
  readonly onOpenFullReview: (jobId: string, documentRefId: string, opener: HTMLButtonElement) => void;
  /** The page's look states, with and without the person's Holds, to tell a set-aside result from an open check. */
  readonly states: ReadonlyMap<string, string>;
  readonly ownStates: ReadonlyMap<string, string>;
}

const NO_EVIDENCE: readonly never[] = [];

function EarlierRun({ job, held, states, ownStates, onOpenFullReview, ...row }: CatalogueNeedYouRunsProps & { readonly job: AutomationJobRecord }) {
  const { project } = row;
  const targetIds = useMemo(() => (job.plan.projectMethod?.targets ?? []).map(target => target.documentRefId), [job.plan]);
  const byId = useMemo(() => new Map(held.map(ref => [ref.id, ref])), [held]);
  // Only photos still pinned under this run: one a later run took over is that run's to put back.
  const aside = useSetAside<LibraryDocumentRef>({ project, jobId: job.id, targetIds, photoOf: id => byId.get(id), states, ownStates, evidence: NO_EVIDENCE });
  return <CatalogueNeedYou {...row} jobId={job.id} held={held} runOrdinal={id => projectRunOrdinal(job, id)} earlier
    setAside={aside.refs} onPutBack={aside.putBack} onOpenFullReview={(id, opener) => onOpenFullReview(job.id, id, opener)} />;
}

/**
 * The pinned "need you" photos, one block per look run. A photo's reason and its decisions are stored with the run
 * that made its result, so after a run over new photos only, the photos of the run before it must still ask that run.
 */
export function CatalogueNeedYouRuns(props: CatalogueNeedYouRunsProps) {
  const { states: _states, ownStates: _ownStates, onOpenFullReview, ...row } = props;
  const { project, jobId, held } = props;
  const allJobs = useAutomationJobsStore(state => state.jobs);
  const jobs = useMemo(() => projectMethodJobs(allJobs, project), [allJobs, project]);
  const { newest, earlier } = useMemo(() => needYouByRun(jobs, jobId, held), [jobs, jobId, held]);
  // A block that has shown stays: its sentence and Undo for the last press must outlive the photos that press settled.
  const [shown, setShown] = useState<ReadonlySet<string>>(new Set());
  const earlierKey = earlier.map(run => run.job.id).join('\n');
  useEffect(() => {
    if (earlierKey) setShown(ids => new Set([...ids, ...earlierKey.split('\n')]));
  }, [earlierKey]);
  const blocks = [...earlier, ...jobs.filter(job => job.id !== jobId && shown.has(job.id) && !earlier.some(run => run.job.id === job.id))
    .map(job => ({ job, held: [] as readonly LibraryDocumentRef[] }))].sort((a, b) => b.job.createdAt - a.job.createdAt);
  return <>
    <CatalogueNeedYou {...row} held={newest} onOpenFullReview={(id, opener) => onOpenFullReview(jobId, id, opener)} />
    {blocks.map(run => <EarlierRun key={run.job.id} {...props} job={run.job} held={run.held} />)}
  </>;
}
