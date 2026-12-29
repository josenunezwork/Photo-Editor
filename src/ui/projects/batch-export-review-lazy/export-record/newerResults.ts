import { useEffect, useState } from 'react';

import { readProjectPhotoLooks } from '@/lib/automation/project/jobs/projectMethodCoverage';
import type { AutomationJobsDatabase } from '@/lib/automation/project/jobs/database';
import type { LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';

const NONE: ReadonlySet<string> = new Set();

/**
 * Kept photos for which a later run made a result nobody has kept, or held one for a check. The project screens call
 * such a photo Kept, which is true of it as it is, so only this tells that it goes out with its earlier look. A Keep
 * changes the photo and an older run's result no longer matches it, so an open run on a kept photo is always later.
 */
export async function readPhotosWithNewerResult(project: LibraryProject,
  database: Pick<AutomationJobsDatabase, 'list' | 'listItems'>, signal?: AbortSignal): Promise<ReadonlySet<string>> {
  const { states, openRuns } = await readProjectPhotoLooks(project, database, signal);
  return new Set([...openRuns.keys()].filter(id => states.get(id) === 'kept'));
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
