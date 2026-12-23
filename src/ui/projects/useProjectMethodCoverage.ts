import { useEffect, useMemo, useState } from 'react';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import {
  projectMethodJobs, readProjectMethodCoverage,
  type ProjectMethodCoverage,
} from '@/lib/automation/project/jobs/projectMethodCoverage';
import { withoutFixedPhotos } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { readLeftAloneByLook, subscribeLeftAlone, withoutLeftAlone } from '@/ui/projects/catalogue-flow/lookScopeCoverage';
import type { SavedProjectMethod } from '@/ui/projects/project-methods-lazy/projectMethodSavedLooks';
import { usePhotoAnswers, useProjectFixedPhotoIds } from '@/ui/projects/useProjectPhotoLookStates';

/** Waiting photos leave out photos the person fixed or left alone, so run scopes never put a look over their choice. */
export function useProjectMethodCoverage(project: LibraryProject, methods: readonly SavedProjectMethod[] | null, enabled: boolean) {
  const fixedPhotoIds = useProjectFixedPhotoIds(usePhotoAnswers(project));
  const jobRevision = useAutomationJobsStore(state => enabled && methods?.length
    ? JSON.stringify(projectMethodJobs(state.jobs, project).map(job => [job.id, job.updatedAt])) : '');
  const [leftAloneRevision, setLeftAloneRevision] = useState(0);
  useEffect(() => subscribeLeftAlone(id => { if (id === project.id) setLeftAloneRevision(value => value + 1); }), [project.id]);
  const [snapshot, setSnapshot] = useState<{
    project: LibraryProject;
    methods: readonly SavedProjectMethod[];
    jobRevision: typeof jobRevision;
    coverage: ReadonlyMap<string, ProjectMethodCoverage>;
  } | null>(null);
  useEffect(() => {
    if (!enabled || !methods?.length) return;
    let current = true;
    void Promise.all([readProjectMethodCoverage(
      project,
      methods.map(method => {
        const latestVersion = method.versions.at(-1)?.version;
        return {
          methodId: method.methodId,
          contentDigest: latestVersion?.contentDigest,
          ...(latestVersion ? { currentVersion: latestVersion } : {}),
        };
      }),
      automationJobsDatabase,
    ), readLeftAloneByLook(project)]).then(([coverage, leftAlone]) => {
      if (current) setSnapshot({ project, methods, jobRevision, coverage: withoutLeftAlone(coverage, leftAlone) });
    }).catch(() => { if (current) setSnapshot(null); });
    return () => { current = false; };
  }, [enabled, jobRevision, leftAloneRevision, methods, project]);
  const coverage = enabled && snapshot?.project === project && snapshot.methods === methods && snapshot.jobRevision === jobRevision ? snapshot.coverage : null;
  return useMemo(() => coverage && withoutFixedPhotos(coverage, fixedPhotoIds), [coverage, fixedPhotoIds]);
}
