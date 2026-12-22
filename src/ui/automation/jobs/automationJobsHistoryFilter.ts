import type { AutomationJobRecord } from '@/lib/automation/project/jobs/index';
import type { LibraryProject } from '@/lib/library/types';
import {
  automationJobDisplayName,
} from './automationJobsViewModel';
import { automationJobProjectIdentity } from './automationJobsDialogModel';

/** Search only the names already presented by Jobs, without reading job ledgers. */
export function filterAutomationJobsHistory(
  jobs: readonly AutomationJobRecord[],
  query: string,
  projects: readonly Pick<LibraryProject, 'id' | 'name'>[],
): readonly AutomationJobRecord[] {
  const term = query.trim().toLocaleLowerCase();
  if (!term) return jobs;
  return jobs.filter((job) => {
    const name = automationJobDisplayName(job).toLocaleLowerCase();
    const project = automationJobProjectIdentity(job, projects)?.name.toLocaleLowerCase();
    return name.includes(term) || (project?.includes(term) ?? false);
  });
}
