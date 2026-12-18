import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { ProjectMethodReviewRasters } from '@/lib/automation/project/jobs/projectMethodReviewRasters';

/**
 * The full-size rasters the Looks dialog's inspector draws from, for one run: its plan and its look's target size,
 * both read from the run itself. Null when the run made no drafts (its results are already full size, and the
 * inspector draws them through its draft reader) or this browser cannot prepare them. The caller disposes it.
 */
export async function loadWalkRasters(job: Pick<AutomationJobRecord, 'id' | 'plan'>): Promise<ProjectMethodReviewRasters | null> {
  const scope = job.plan.projectMethod;
  if (!scope?.reviewDrafts || !scope.versionJson || typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') return null;
  const [{ parseStoredGeneralImageMethodVersion }, { LOCAL_METHOD_REVIEW_EDGE }, { ProjectMethodReviewRasters }, { automationJobsDatabase }] = await Promise.all([
    import('@/lib/automation/generalImage/methodProtocol'),
    import('@/lib/automation/generalImage/methodLocalRunner'),
    import('@/lib/automation/project/jobs/projectMethodReviewRasters'),
    import('@/lib/automation/project/jobs/database'),
  ]);
  let definition;
  try { definition = parseStoredGeneralImageMethodVersion(JSON.parse(scope.versionJson))?.definition; } catch { return null; }
  const profile = definition?.schema === 'general-image-method-v6' ? definition.artifact.targetProfile : null;
  if (!profile || Math.max(profile.width, profile.height) <= LOCAL_METHOD_REVIEW_EDGE) return null;
  return new ProjectMethodReviewRasters(job.plan, job.id, automationJobsDatabase, profile.width * profile.height);
}
