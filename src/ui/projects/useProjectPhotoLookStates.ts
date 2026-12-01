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
export function useProjectPhotoLookStates(
  project: LibraryProject,
  initialStates: ReadonlyMap<string, ProjectPhotoLookState> = EMPTY_LOOK_STATES,
): ReadonlyMap<string, ProjectPhotoLookState> {
  const jobRevision = useAutomationJobsStore(state =>
    JSON.stringify(projectMethodJobs(state.jobs, project).map(job => [job.id, job.status, job.updatedAt])));
  const [snapshot, setSnapshot] = useState<{
    project: LibraryProject;
    jobRevision: string;
    states: ReadonlyMap<string, ProjectPhotoLookState>;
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
      if (!controller.signal.aborted) setSnapshot({ project, jobRevision, states: EMPTY_LOOK_STATES });
    });
    return () => { controller.abort(); };
  }, [jobRevision, project]);
  if (jobRevision === '[]') return EMPTY_LOOK_STATES;
  // Keep settled badges across metadata-only project updates (rating, flag, rename, added photos)
  // while the background ledger read refreshes, so tile pills do not flash empty.
  return snapshot?.project.id === project.id && snapshot.project.createdAt === project.createdAt
    ? snapshot.states
    : initialStates;
}
