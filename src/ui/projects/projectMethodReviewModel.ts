import { DEFAULT_AUTOMATION_JOBS_POLICY, type AutomationJobItem, type AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { PROJECT_METHOD_JOB_KIND, projectMethodRunIsLive as projectMethodReviewIsLive } from '@/lib/automation/project/jobs/projectMethodTypes';

export { projectMethodReviewIsLive };

export function projectMethodReviewItemMissing(item: AutomationJobItem | undefined, documentRefId: string, finished: boolean): boolean {
  return !item || item.documentRefId !== documentRefId || finished && item.status === 'succeeded' && !item.methodResult;
}

export function projectMethodReviewItemState(item: AutomationJobItem, keep = item.methodKeep?.state ?? null) {
  return keep === 'kept' ? 'kept' : keep === 'undone' ? 'undone' : keep ? 'uncertain'
    : item.status === 'succeeded' ? 'changed' : item.status === 'skipped' ? 'needs-check'
      : item.status === 'running' ? 'running' : item.status === 'uncertain' ? 'uncertain' : 'pending';
}

export function projectMethodReviewItemUnfinished(state: string): boolean {
  return state === 'pending' || state === 'running';
}

export function projectMethodReviewPaused(job: Pick<AutomationJobRecord, 'status' | 'lease'>): boolean {
  return job.status === 'paused' && !job.lease;
}

type ResumableJob = Pick<AutomationJobRecord, 'status' | 'lease' | 'attempts' | 'batchSummary'> & { readonly plan: Pick<AutomationJobRecord['plan'], 'kind'> };

/** A run a closed tab or crash stopped between photos. The jobs database accepts Resume for exactly this state. */
export function projectMethodReviewInterruptedResumable(job: ResumableJob): boolean {
  return job.status === 'interrupted' && !job.lease && job.plan.kind === PROJECT_METHOD_JOB_KIND
    && job.batchSummary?.resumeSafety === 'safe' && job.batchSummary.activeOrdinal === null
    && job.attempts.length < DEFAULT_AUTOMATION_JOBS_POLICY.maxAttemptsPerJob;
}

export function projectMethodReviewResumable(job: ResumableJob): boolean {
  return projectMethodReviewPaused(job) || projectMethodReviewInterruptedResumable(job);
}

export function projectMethodReviewStopped(job: AutomationJobRecord, done: number, total: number): boolean {
  return !projectMethodReviewIsLive(job) && !projectMethodReviewPaused(job) && job.status !== 'succeeded' && (job.status !== 'cancelled' || done < total);
}
