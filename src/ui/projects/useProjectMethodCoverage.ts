import { useEffect, useState } from 'react';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import {
  projectMethodJobs, readProjectMethodCoverage, readProjectPhotoLookStates,
  type ProjectMethodCoverage, type ProjectPhotoLookState,
} from '@/lib/automation/project/jobs/projectMethodCoverage';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import type { SavedProjectMethod } from '@/ui/projects/project-methods-lazy/projectMethodSavedLooks';

export function useProjectMethodCoverage(project: LibraryProject, methods: readonly SavedProjectMethod[] | null, enabled: boolean) {
  const jobRevision = useAutomationJobsStore(state => enabled && methods?.length
    ? JSON.stringify(projectMethodJobs(state.jobs, project).map(job => [job.id, job.updatedAt])) : '');
  const [snapshot, setSnapshot] = useState<{
    project: LibraryProject;
    methods: readonly SavedProjectMethod[];
    jobRevision: typeof jobRevision;
    coverage: ReadonlyMap<string, ProjectMethodCoverage>;
  } | null>(null);
  useEffect(() => {
    if (!enabled || !methods?.length) return;
    let current = true;
    void readProjectMethodCoverage(project, methods.map(method => method.methodId), automationJobsDatabase).then(coverage => {
      if (current) setSnapshot({ project, methods, jobRevision, coverage });
    }).catch(() => { if (current) setSnapshot(null); });
    return () => { current = false; };
  }, [enabled, jobRevision, methods, project]);
  return enabled && snapshot?.project === project && snapshot.methods === methods && snapshot.jobRevision === jobRevision ? snapshot.coverage : null;
}

const EMPTY_LOOK_STATES: ReadonlyMap<string, ProjectPhotoLookState> = new Map();

/** Tracks each photo's highest-settled look state from saved job ledgers without reading pixel bytes. */
export function useProjectPhotoLookStates(project: LibraryProject): ReadonlyMap<string, ProjectPhotoLookState> {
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
      if (!controller.signal.aborted) setSnapshot(null);
    });
    return () => { controller.abort(); };
  }, [jobRevision, project]);
  if (jobRevision === '[]') return EMPTY_LOOK_STATES;
  return snapshot?.project === project && snapshot.jobRevision === jobRevision ? snapshot.states : EMPTY_LOOK_STATES;
}
