import { useEffect, useState } from 'react';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import {
  projectMethodJobs,
  readProjectPhotoLookStates,
  type ProjectPhotoLookState,
} from '@/lib/automation/project/jobs/projectMethodCoverage';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';

const EMPTY_LOOK_STATES: ReadonlyMap<string, ProjectPhotoLookState> = new Map();

/** Tracks each photo's highest-settled look state from saved job ledgers without reading pixel bytes. */
export function useProjectPhotoLookStates(project: LibraryProject): ReadonlyMap<string, ProjectPhotoLookState> {
  return useProjectPhotoLookSnapshot(project).states;
}

export type ProjectPhotoLookStatus = 'loading' | 'unavailable' | 'ready';

export function useProjectPhotoLookSnapshot(project: LibraryProject): {
  readonly states: ReadonlyMap<string, ProjectPhotoLookState>;
  readonly status: ProjectPhotoLookStatus;
} {
  const hydration = useAutomationJobsStore(state => state.hydrationState);
  const jobRevision = useAutomationJobsStore(state =>
    JSON.stringify(projectMethodJobs(state.jobs, project).map(job => [job.id, job.status, job.updatedAt])));
  const [snapshot, setSnapshot] = useState<{
    project: LibraryProject;
    jobRevision: string;
    states: ReadonlyMap<string, ProjectPhotoLookState> | null;
  } | null>(null);
  useEffect(() => {
    if (jobRevision === '[]') return;
    const controller = new AbortController();
    void readProjectPhotoLookStates(project, {
      list: async () => ({ jobs: [...useAutomationJobsStore.getState().jobs], corruptCount: 0 }),
      listItems: id => automationJobsDatabase.listItems(id),
    }, controller.signal).then(states => {
      if (!controller.signal.aborted) setSnapshot({ project, jobRevision, states });
    }).catch(() => {
      if (!controller.signal.aborted) setSnapshot({ project, jobRevision, states: null });
    });
    return () => { controller.abort(); };
  }, [jobRevision, project]);
  // Keep settled badges across metadata-only project updates (rating, flag, rename, added photos)
  // while the background ledger read refreshes, so tile pills do not flash empty.
  const sameProject = snapshot?.project.id === project.id && snapshot.project.createdAt === project.createdAt;
  const states = jobRevision !== '[]' && sameProject ? snapshot.states ?? EMPTY_LOOK_STATES : EMPTY_LOOK_STATES;
  const current = snapshot?.project === project && snapshot.jobRevision === jobRevision;
  const status = hydration === 'error' ? 'unavailable'
    : hydration !== 'ready' || (jobRevision !== '[]' && !current) ? 'loading'
      : jobRevision !== '[]' && snapshot?.states === null ? 'unavailable' : 'ready';
  return { states, status };
}
