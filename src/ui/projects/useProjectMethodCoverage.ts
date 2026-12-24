import { useEffect, useMemo, useState } from 'react';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import {
  KEPT, projectMethodJobs, readProjectMethodCoverage, readProjectMethodStates,
  type ProjectMethodCoverage,
} from '@/lib/automation/project/jobs/projectMethodCoverage';
import { withoutFixedPhotos } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { readLeftAloneByLook, subscribeLeftAlone, withoutLeftAlone } from '@/ui/projects/catalogue-flow/lookScopeCoverage';
import type { SavedProjectMethod } from '@/ui/projects/project-methods-lazy/projectMethodSavedLooks';
import { usePhotoAnswers, useProjectFixedPhotoIds } from '@/ui/projects/useProjectPhotoLookStates';

/** A look's coverage with the photos behind it, so its kept count can follow what the person decided afterwards. */
export interface LookCoverage extends ProjectMethodCoverage {
  readonly keptPhotoIds?: ReadonlySet<string>;
  /** Every photo any run of the look was given. */
  readonly runPhotoIds?: ReadonlySet<string>;
}

type JobReads = Pick<typeof automationJobsDatabase, 'list' | 'listItems'>;

/** The two readers below want the same rows; each is read from the store once. */
function readOnce(database: JobReads): JobReads {
  let list: ReturnType<JobReads['list']> | undefined;
  const items = new Map<string, ReturnType<JobReads['listItems']>>();
  return {
    list: () => list ??= database.list(),
    listItems: id => {
      const read = items.get(id) ?? database.listItems(id);
      items.set(id, read);
      return read;
    },
  };
}

async function readLookPhotos(project: LibraryProject, methodIds: readonly string[], database: JobReads) {
  const [{ states }, { jobs }] = await Promise.all([readProjectMethodStates(project, methodIds, database), database.list()]);
  const runs = projectMethodJobs(jobs, project);
  return new Map(methodIds.map(id => [id, {
    keptPhotoIds: new Set([...states.get(id) ?? []].flatMap(([photo, state]) => state === KEPT ? [photo] : [])),
    runPhotoIds: new Set(runs.flatMap(job => job.plan.recipeId === id ? job.plan.projectMethod!.targets.map(target => target.documentRefId) : [])),
  }] as const));
}

/** Waiting photos leave out photos the person fixed or left alone, so run scopes never put a look over their choice. */
export function useProjectMethodCoverage(project: LibraryProject, methods: readonly SavedProjectMethod[] | null, enabled: boolean): ReadonlyMap<string, LookCoverage> | null {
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
    lookPhotos: Awaited<ReturnType<typeof readLookPhotos>>;
  } | null>(null);
  useEffect(() => {
    if (!enabled || !methods?.length) return;
    let current = true;
    const database = readOnce(automationJobsDatabase);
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
      database,
    ), readLeftAloneByLook(project), readLookPhotos(project, methods.map(method => method.methodId), database)]).then(([coverage, leftAlone, lookPhotos]) => {
      if (current) setSnapshot({ project, methods, jobRevision, coverage: withoutLeftAlone(coverage, leftAlone), lookPhotos });
    }).catch(() => { if (current) setSnapshot(null); });
    return () => { current = false; };
  }, [enabled, jobRevision, leftAloneRevision, methods, project]);
  const read = enabled && snapshot?.project === project && snapshot.methods === methods && snapshot.jobRevision === jobRevision ? snapshot : null;
  return useMemo(() => read && new Map([...withoutFixedPhotos(read.coverage, fixedPhotoIds)]
    .map(([id, entry]) => [id, { ...entry, ...read.lookPhotos.get(id) }])), [read, fixedPhotoIds]);
}
