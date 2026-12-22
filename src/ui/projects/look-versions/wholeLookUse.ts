import { automationJobsDatabase, type AutomationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { projectMethodJobs, readProjectMethodCoverage } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { isTerminalAutomationJob } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import type { LookVersionUse } from './lookVersionUse';

/**
 * What every version of a look made in this project, versions deleted earlier included; null when the runs cannot be
 * read. Counted by the same coverage as the look's row, so a photo since removed or replaced is not counted, and
 * neither is a draft Keep would refuse because its photo changed or the editor was updated. Reads only.
 */
export async function readWholeLookUse(project: LibraryProject, methodId: string,
  database: Pick<AutomationJobsDatabase, 'list' | 'listItems'> = automationJobsDatabase): Promise<LookVersionUse | null> {
  try {
    const listed = await database.list();
    if (projectMethodJobs(listed.jobs, project).some(job => job.plan.recipeId === methodId && !isTerminalAutomationJob(job.status))) {
      return { kept: 0, drafts: 0, running: true };
    }
    // A damaged run record may be a run of this look; say so rather than count around it.
    if (listed.corruptCount > 0) return null;
    const made = (await readProjectMethodCoverage(project, [methodId], database)).get(methodId);
    return { kept: made?.kept ?? 0, drafts: made?.prepared ?? 0, running: false };
  } catch { return null; }
}
