import { useCallback, useMemo, useSyncExternalStore } from 'react';
import {
  projectMethodInFlight, projectMethodRunIsLive, subscribeProjectMethodInFlight, type ProjectMethodInFlight,
} from '@/lib/automation/project/jobs/projectMethodTypes';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';

/** The left group of the live run strip holds at most this many photos being made. */
export const RUN_NOW_MAKING_LIMIT = 3;

/**
 * The photos one live Look run is making now, in target order, read exactly as `projectRunTileState` reads a tile:
 * the in-flight ordinals this tab published, else the recorded active photo, else (a running parallel run in
 * another tab) the next one to commit. Read only: it writes no job, lease or in-flight entry.
 */
export function projectRunNowPhotoIds(jobs: readonly AutomationJobRecord[], projectId: string, jobId: string,
  inFlightOf: (jobId: string) => ProjectMethodInFlight | undefined = projectMethodInFlight): string[] {
  const job = jobs.find(item => item.id === jobId);
  if (!job || job.plan.kind !== 'project-method-v1' || job.plan.target.kind !== 'project' || job.plan.target.projectId !== projectId
    || !projectMethodRunIsLive(job) || !job.batchSummary) return [];
  const targets = job.plan.projectMethod?.targets ?? [];
  const summary = job.batchSummary;
  const inFlight = inFlightOf(job.id);
  const nextOrdinal = Math.max(summary.nextOrdinal, inFlight?.nextOrdinal ?? 0);
  const ordinals = inFlight ? inFlight.ordinals.filter(ordinal => ordinal >= nextOrdinal)
    : [summary.activeOrdinal ?? (job.status === 'running' ? summary.nextOrdinal : null)].filter((ordinal): ordinal is number => ordinal !== null);
  return [...ordinals].sort((left, right) => left - right).flatMap(ordinal => targets[ordinal] ? [targets[ordinal].documentRefId] : []);
}

function subscribeRunNow(listener: () => void): () => void {
  const unsubscribeJobs = useAutomationJobsStore.subscribe(listener);
  const unsubscribeInFlight = subscribeProjectMethodInFlight(listener);
  return () => { unsubscribeJobs(); unsubscribeInFlight(); };
}

/** Ids of the photos being made, stable between renders while the set does not change. Empty without a job. */
export function useProjectRunNowPhotos(projectId: string | undefined, jobId: string | undefined): readonly string[] {
  // A joined string keeps the snapshot equal across store ticks that do not change the set.
  const read = useCallback(() => projectId && jobId
    ? projectRunNowPhotoIds(useAutomationJobsStore.getState().jobs, projectId, jobId).join('\n') : '', [projectId, jobId]);
  const key = useSyncExternalStore(subscribeRunNow, read, read);
  return useMemo(() => key ? key.split('\n') : [], [key]);
}
