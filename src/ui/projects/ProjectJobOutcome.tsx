import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { automationJobHasSkippedPhotos, automationJobOutcomeLabel, JOB_OUTCOME_COPY, openAutomationJobSkippedPhotos } from '@/lib/automation/project/jobs/jobOutcomeCopy';
import { useAutomationJobsStore } from '@/state/automationJobsStore';

export function activeProjectMethodRun(jobs: readonly AutomationJobRecord[], projectId: string): AutomationJobRecord | undefined {
  return jobs.find(job => job.plan.kind === 'project-method-v1' && job.plan.target.kind === 'project' && job.plan.target.projectId === projectId
    && (job.status === 'queued' || job.status === 'running' || !!job.lease));
}

export function projectJobOutcome(jobs: readonly AutomationJobRecord[], projectId: string): AutomationJobRecord | null {
  return jobs.filter(job => job.plan.target.kind === 'project' && job.plan.target.projectId === projectId
    && (job.status === 'succeeded' || job.status === 'failed' || job.status === 'cancelled'))
    .sort((left, right) => right.createdAt - left.createdAt)[0] ?? null;
}

/** Project exports stay beside the latest recorded recipe outcome, including after a reload. */
export function ProjectJobOutcome({ projectId, onReviewMethod }: { readonly projectId: string; readonly onReviewMethod?: (jobId: string) => void }) {
  const jobs = useAutomationJobsStore(state => state.jobs);
  const job = projectJobOutcome(jobs, projectId);
  if (!job) return null;
  return <div className="mb-3 flex flex-wrap items-center gap-3 rounded border border-border bg-panel-raised p-3" data-project-job-outcome>
    <p className="min-w-0 flex-1 break-words text-[12px] text-primary">{job.plan.recipeSnapshot.name} · {automationJobOutcomeLabel(job)}</p>
    {job.plan.kind === 'project-method-v1' && onReviewMethod ? <button type="button" data-project-method-review-open="true"
      className="focus-ring min-h-11 rounded border border-border bg-input px-3 text-[12px] text-primary hover:bg-hover"
      onClick={() => onReviewMethod(job.id)}>{JOB_OUTCOME_COPY.reviewMethodResults}</button> : automationJobHasSkippedPhotos(job) ? <button type="button"
      className="focus-ring min-h-11 rounded border border-border bg-input px-3 text-[12px] text-primary hover:bg-hover"
      onClick={() => openAutomationJobSkippedPhotos(job.id)}>{JOB_OUTCOME_COPY.reviewSkipped}</button> : null}
  </div>;
}
