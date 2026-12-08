import { projectMethodRunIsLive } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';

/**
 * Where one photo stands in the project's live look run: `waiting` for its turn, `working` while it is being
 * made (the recorded active photo, else the next one to commit), `settled` once the run has moved past it, `none`
 * when no run is live (the tile then shows its usual label).
 * A string on purpose: a tile subscribed to it re-renders only when its own state changes.
 */
export type ProjectRunTileState = 'none' | 'waiting' | 'working' | 'settled';

const ordinalsByJob = new WeakMap<AutomationJobRecord['plan'], Map<string, number>>();

function ordinalOf(job: AutomationJobRecord, photoId: string): number | undefined {
  let ordinals = ordinalsByJob.get(job.plan);
  if (!ordinals) {
    ordinals = new Map();
    for (const [ordinal, target] of (job.plan.projectMethod?.targets ?? []).entries()) ordinals.set(target.documentRefId, ordinal);
    ordinalsByJob.set(job.plan, ordinals);
  }
  return ordinals.get(photoId);
}

/** Pure read of the job list; the hook below wraps it as a store selector. */
export function projectRunTileState(jobs: readonly AutomationJobRecord[], projectId: string, photoId: string): ProjectRunTileState {
  for (const job of jobs) {
    if (job.plan.kind !== 'project-method-v1' || job.plan.target.kind !== 'project' || job.plan.target.projectId !== projectId
      || !projectMethodRunIsLive(job)) continue;
    const ordinal = ordinalOf(job, photoId);
    const summary = job.batchSummary;
    if (ordinal === undefined || !summary) continue;
    // The parallel worker path commits results in order and never records an active photo; while its run is
    // running, the next photo to commit is the one being made.
    const working = summary.activeOrdinal ?? (job.status === 'running' ? summary.nextOrdinal : null);
    if (working === ordinal) return 'working';
    return ordinal < summary.nextOrdinal ? 'settled' : 'waiting';
  }
  return 'none';
}

export function useProjectRunTileState(projectId: string, photoId: string): ProjectRunTileState {
  return useAutomationJobsStore(state => projectRunTileState(state.jobs, projectId, photoId));
}
