import { useEffect, useState } from 'react';

import { LOOK_STATE_RANK, visitProjectItemRanks } from '@/lib/automation/project/jobs/projectMethodCoverage';
import type { AutomationJobsDatabase } from '@/lib/automation/project/jobs/database';
import type { LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';

const NONE: ReadonlySet<string> = new Set();

/**
 * Kept photos for which a later run made a result nobody has kept, or held one for a check. The project screens call
 * such a photo Kept, which is true of it as it is, so only this tells that it goes out with its earlier look. A Keep
 * changes the photo and an older run's result no longer matches it, so an open run on a kept photo is always later.
 * A run whose every Keep was undone is one the person went back from: nothing of it waits.
 */
export async function readPhotosWithNewerResult(project: LibraryProject,
  database: Pick<AutomationJobsDatabase, 'list' | 'listItems'>, signal?: AbortSignal): Promise<ReadonlySet<string>> {
  const kept = new Set<string>();
  const runs = new Map<string, { readonly open: string[]; kept: boolean; undone: boolean }>();
  await visitProjectItemRanks(project, database, signal, (job, item, _target, rank) => {
    const run = runs.get(job.id) ?? { open: [], kept: false, undone: false };
    runs.set(job.id, run);
    if (rank === LOOK_STATE_RANK.kept) { kept.add(item.documentRefId); run.kept = true; }
    if (rank === LOOK_STATE_RANK.ready || rank === LOOK_STATE_RANK['needs-check']) run.open.push(item.documentRefId);
    if (item.methodKeep?.state === 'undone') run.undone = true;
  });
  return new Set([...runs.values()].flatMap(run => run.undone && !run.kept ? [] : run.open.filter(id => kept.has(id))));
}

/** Read each time the export window opens; empty until known, and when the runs cannot be read. */
export function usePhotosWithNewerResult(projectId: string | undefined, open: boolean): ReadonlySet<string> {
  const project = useLibraryStore(state => open && projectId ? state.projects.find(({ id }) => id === projectId) : undefined);
  const [ids, setIds] = useState(NONE);
  useEffect(() => {
    setIds(NONE);
    if (!project) return undefined;
    const controller = new AbortController();
    void import('@/lib/automation/project/jobs/database')
      .then(({ automationJobsDatabase }) => readPhotosWithNewerResult(project, automationJobsDatabase, controller.signal))
      .then(found => { if (!controller.signal.aborted) setIds(found); }, () => undefined);
    return () => { controller.abort(); };
  }, [project]);
  return ids;
}
