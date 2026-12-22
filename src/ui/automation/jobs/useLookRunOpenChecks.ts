import { useEffect, useState } from 'react';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';

const NONE: ReadonlyMap<string, number> = new Map();

/**
 * Photos each finished Look run still leaves to the person, by run id; a run absent from the map has not been read.
 * A run records its count once, as it ends, so without this Activity went on asking about photos already resolved.
 * The reader loads only when some run in `jobs` recorded one. `jobs` must keep its identity between renders.
 */
export function useLookRunOpenChecks(
  jobs: readonly AutomationJobRecord[],
  projects: readonly LibraryProject[],
): ReadonlyMap<string, number> {
  const [counts, setCounts] = useState(NONE);
  const needed = jobs.some(job => job.outcome !== null && job.plan.kind === 'project-method-v1' && (job.batchSummary?.needsCheck ?? 0) > 0);
  useEffect(() => {
    if (!needed) return;
    let current = true;
    let stop: (() => void) | undefined;
    void import('./lookRunOpenChecks').then(({ watchLookRunOpenChecks }) => {
      if (current) stop = watchLookRunOpenChecks(jobs, projects, setCounts);
    }).catch(() => undefined);
    return () => { current = false; stop?.(); };
  }, [jobs, needed, projects]);
  return needed ? counts : NONE;
}
