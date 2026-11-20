import { useEffect, useState } from 'react';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import {
  projectMethodJobs, readProjectMethodCoverage,
  type ProjectMethodCoverage,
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
    void readProjectMethodCoverage(
      project,
      methods.map(method => ({
        methodId: method.methodId,
        contentDigest: method.versions.at(-1)?.version.contentDigest,
      })),
      automationJobsDatabase,
    ).then(coverage => {
      if (current) setSnapshot({ project, methods, jobRevision, coverage });
    }).catch(() => { if (current) setSnapshot(null); });
    return () => { current = false; };
  }, [enabled, jobRevision, methods, project]);
  return enabled && snapshot?.project === project && snapshot.methods === methods && snapshot.jobRevision === jobRevision ? snapshot.coverage : null;
}
