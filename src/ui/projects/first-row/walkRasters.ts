import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { ProjectMethodReviewRasters } from '@/lib/automation/project/jobs/projectMethodReviewRasters';
import type { WalkViews } from './walkViews';

/**
 * The full-size rasters the Looks dialog's inspector draws from, for one run: its plan and its look's target size,
 * both read from the run itself. Null when the run made no drafts (its results are already full size, and the
 * inspector draws them through its draft reader) or this browser cannot prepare them. The caller disposes it.
 */
export async function loadWalkRasters(job: Pick<AutomationJobRecord, 'id' | 'plan'>): Promise<ProjectMethodReviewRasters | null> {
  const pixels = await reviewedPixels(job);
  if (!pixels) return null;
  const [{ ProjectMethodReviewRasters }, { automationJobsDatabase }] = await Promise.all([
    import('@/lib/automation/project/jobs/projectMethodReviewRasters'),
    import('@/lib/automation/project/jobs/database'),
  ]);
  return new ProjectMethodReviewRasters(job.plan, job.id, automationJobsDatabase, pixels);
}

/** The look-through's own pictures: lighter, so that the photos around the one on screen are ready too. */
export async function loadWalkViews(job: Pick<AutomationJobRecord, 'id' | 'plan'>): Promise<WalkViews | null> {
  const pixels = await reviewedPixels(job);
  if (!pixels) return null;
  const [{ WalkViews, createWalkViewWorker }, { automationJobsDatabase }, { browserProjectBatchPoolLimits }] = await Promise.all([
    import('./walkViews'),
    import('@/lib/automation/project/jobs/database'),
    import('@/lib/automation/project/jobs/projectMethodBatchPool'),
  ]);
  return new WalkViews(job.plan, job.id, pixels, {
    byteLimit: browserProjectBatchPoolLimits(pixels, 1).maxInFlightCandidateBytes,
    makeWorker: createWalkViewWorker,
    readGlance: async ordinal => {
      const glance = await automationJobsDatabase.readMethodCandidateGlance(job.id, ordinal);
      return glance && { ...glance, source: { ...glance.source, rgba: NO_PIXELS } };
    },
  });
}

const NO_PIXELS = new Uint8Array(0);

/** How many pixels a result of this run has at its full size; null when there is nothing to prepare. */
async function reviewedPixels(job: Pick<AutomationJobRecord, 'id' | 'plan'>): Promise<number | null> {
  const scope = job.plan.projectMethod;
  if (!scope?.reviewDrafts || !scope.versionJson || typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') return null;
  const [{ parseStoredGeneralImageMethodVersion }, { LOCAL_METHOD_REVIEW_EDGE }] = await Promise.all([
    import('@/lib/automation/generalImage/methodProtocol'),
    import('@/lib/automation/generalImage/methodLocalRunner'),
  ]);
  let definition;
  try { definition = parseStoredGeneralImageMethodVersion(JSON.parse(scope.versionJson))?.definition; } catch { return null; }
  const profile = definition?.schema === 'general-image-method-v6' ? definition.artifact.targetProfile : null;
  if (!profile || Math.max(profile.width, profile.height) <= LOCAL_METHOD_REVIEW_EDGE) return null;
  return profile.width * profile.height;
}
