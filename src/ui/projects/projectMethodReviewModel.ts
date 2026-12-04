import type { AutomationJobItem, AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { projectMethodRunIsLive as projectMethodReviewIsLive } from '@/lib/automation/project/jobs/projectMethodTypes';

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

export function projectMethodReviewStopped(job: AutomationJobRecord, done: number, total: number): boolean {
  return !projectMethodReviewIsLive(job) && !projectMethodReviewPaused(job) && job.status !== 'succeeded' && (job.status !== 'cancelled' || done < total);
}
