import { useCallback, useSyncExternalStore } from 'react';
import {
  projectMethodInFlight, projectMethodRunIsLive, subscribeProjectMethodInFlight, type ProjectMethodInFlight,
} from '@/lib/automation/project/jobs/projectMethodTypes';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useSameContents } from '@/ui/projects/useSameContents';

/**
 * Where one photo stands in the project's live look run: `waiting` for its turn, `working` while it is being
 * made, `settled` once the run has moved past it, `none` when no run is live (the tile then shows its usual label).
 * Being made means one of the photos the run in this tab published as in flight (several at once on the parallel
 * path); without that (the run is in another tab) it is the recorded active photo, else the next one to commit.
 * A string on purpose: a tile subscribed to it re-renders only when its own state changes.
 */
export type ProjectRunTileState = 'none' | 'waiting' | 'working' | 'settled';

/** What a tile shows: the run's own state or, once the run is over, `measuring` while its draft waits for its full-size check. */
export type ProjectTileProgressState = ProjectRunTileState | 'measuring';

const ordinalsByJob = new WeakMap<AutomationJobRecord['plan'], Map<string, number>>();

const NO_ORDINALS: ReadonlyMap<string, number> = new Map();

/** Each photo's place in the run's target list, cached per plan so a grid of tiles does not rebuild the map. */
function projectRunOrdinals(job: AutomationJobRecord): ReadonlyMap<string, number> {
  let ordinals = ordinalsByJob.get(job.plan);
  if (!ordinals) {
    ordinals = new Map();
    for (const [ordinal, target] of (job.plan.projectMethod?.targets ?? []).entries()) ordinals.set(target.documentRefId, ordinal);
    ordinalsByJob.set(job.plan, ordinals);
  }
  return ordinals;
}

export function projectRunOrdinal(job: AutomationJobRecord, photoId: string): number | undefined {
  return projectRunOrdinals(job).get(photoId);
}

/** Pure read of the job list and the in-flight photos; the hook below subscribes to both. */
export function projectRunTileState(jobs: readonly AutomationJobRecord[], projectId: string, photoId: string,
  inFlightOf: (jobId: string) => ProjectMethodInFlight | undefined = projectMethodInFlight): ProjectRunTileState {
  for (const job of jobs) {
    if (job.plan.kind !== 'project-method-v1' || job.plan.target.kind !== 'project' || job.plan.target.projectId !== projectId
      || !projectMethodRunIsLive(job)) continue;
    const ordinal = projectRunOrdinal(job, photoId);
    const summary = job.batchSummary;
    if (ordinal === undefined || !summary) continue;
    const inFlight = inFlightOf(job.id);
    // The in-memory commit point can be ahead of the stored record, which refreshes a moment later.
    const nextOrdinal = Math.max(summary.nextOrdinal, inFlight?.nextOrdinal ?? 0);
    if (ordinal < nextOrdinal) return 'settled';
    if (inFlight) return inFlight.ordinals.includes(ordinal) ? 'working' : 'waiting';
    // The parallel worker path commits results in order and never records an active photo; while its run is
    // running, the next photo to commit is the one being made.
    const working = summary.activeOrdinal ?? (job.status === 'running' ? summary.nextOrdinal : null);
    return working === ordinal ? 'working' : 'waiting';
  }
  return 'none';
}

function subscribeRunTiles(listener: () => void): () => void {
  const unsubscribeJobs = useAutomationJobsStore.subscribe(listener);
  const unsubscribeInFlight = subscribeProjectMethodInFlight(listener);
  return () => { unsubscribeJobs(); unsubscribeInFlight(); };
}

export function useProjectRunTileState(projectId: string, photoId: string): ProjectRunTileState {
  const read = useCallback(() => projectRunTileState(useAutomationJobsStore.getState().jobs, projectId, photoId), [projectId, photoId]);
  return useSyncExternalStore(subscribeRunTiles, read, read);
}

/**
 * The live run's completed count from the same in-flight commit point tiles read (`projectRunTileState`), so the
 * status strip's "Preparing X of Y photos" and the tiles' Working/settled states never drift apart.
 */
export function useProjectRunDone(jobId: string | null, storedCompleted: number | undefined): number | undefined {
  const read = useCallback(() => {
    if (!jobId) return storedCompleted;
    const inFlight = projectMethodInFlight(jobId);
    if (!inFlight) return storedCompleted;
    return Math.max(storedCompleted ?? 0, inFlight.nextOrdinal);
  }, [jobId, storedCompleted]);
  return useSyncExternalStore(subscribeProjectMethodInFlight, read, read);
}

/** The newest Look run on this project, live or finished: the run whose results the grid shows. */
export function projectResultRun(jobs: readonly AutomationJobRecord[], projectId: string): AutomationJobRecord | null {
  let newest = null as AutomationJobRecord | null;
  for (const job of jobs) {
    if (job.plan.kind !== 'project-method-v1' || job.plan.target.kind !== 'project' || job.plan.target.projectId !== projectId) continue;
    if (!newest || job.createdAt > newest.createdAt) newest = job;
  }
  return newest;
}

/** Each photo's place in the newest run's target list, for the result grid's run order; the same function until that list changes. */
export function useProjectResultRunOrdinal(projectId: string): (photoId: string) => number | undefined {
  const job = useSyncExternalStore(useAutomationJobsStore.subscribe,
    () => projectResultRun(useAutomationJobsStore.getState().jobs, projectId),
    () => projectResultRun(useAutomationJobsStore.getState().jobs, projectId));
  // A run's record, plan included, is a new object on every step; its target list is not a new list.
  const ordinals = useSameContents(job ? projectRunOrdinals(job) : NO_ORDINALS);
  return useCallback((photoId: string) => ordinals.get(photoId), [ordinals]);
}
