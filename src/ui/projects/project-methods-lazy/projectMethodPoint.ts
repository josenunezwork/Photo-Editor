import { sha256Bytes } from '@/lib/automation/core/digest';
import { runLocalMethod } from '@/lib/automation/generalImage/methodLocalRunner';
import { admittedMatteConfidence, assessSubjectMatte, consolidateSubjectMatte, localMethodWorkingSource } from '@/lib/automation/generalImage/methodLocalSubject';
import { methodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { createMethodCandidateRecord } from '@/lib/automation/project/jobs/projectMethodCandidate';
import { methodJobJson, projectMethodTargetCurrent, readProjectMethodPlan } from '@/lib/automation/project/jobs/projectMethodPlan';
import { methodProductPointDigest, projectMethodSource } from '@/lib/automation/project/jobs/projectMethodTypes';
import { readProjectMethodSource } from '@/lib/automation/project/jobs/projectMethodSourceReader';
import { loadProjectStrict } from '@/lib/library/libraryDb';
import { ensureReadPermission } from '@/lib/platform/fsAccess';
import { upsampleAlpha8Bilinear } from '@/lib/selection/subjectMattePreparation';
import { downscaleRgba } from './RgbaView';

interface ReviewPointTarget {
  readonly jobId: string;
  readonly projectId: string;
  readonly ordinal: number;
  readonly documentRefId: string;
}

async function readPointTarget({ jobId, projectId, ordinal, documentRefId }: ReviewPointTarget, signal: AbortSignal) {
  const job = (await automationJobsDatabase.load(jobId)).job;
  if (!job || job.status !== 'succeeded' || job.lease) return null;
  const plan = await readProjectMethodPlan(job.plan);
  if (plan.projectId !== projectId) return null;
  const target = plan.scope.targets[ordinal];
  const item = (await automationJobsDatabase.listItems(jobId)).items.find(item => item.ordinal === ordinal);
  const reviewFailure = item?.methodFailureJson;
  if (target?.documentRefId !== documentRefId || item?.documentRefId !== documentRefId
    || !reviewFailure || item.status !== 'skipped' || !item.needsCheck
    || methodProductPointDigest(reviewFailure) !== projectMethodSource(target).pixelDigest) return null;
  const project = await loadProjectStrict(projectId);
  if (!project || !projectMethodTargetCurrent(project, plan.scope, target)) return null;
  signal.throwIfAborted();
  const source = await readProjectMethodSource(project, documentRefId, { ensureReadPermission });
  const witness = await methodSampleWitness(projectMethodSource(target).id, source);
  signal.throwIfAborted();
  if (!witness || methodJobJson(witness) !== methodJobJson(projectMethodSource(target))) return null;
  return { plan, target, reviewFailure, source };
}

/** Use a display copy of the exact witnessed photo so a point cannot target a stale or cropped thumbnail. */
export async function readProjectMethodPointSource(target: ReviewPointTarget, signal: AbortSignal) {
  const admitted = await readPointTarget(target, signal);
  return admitted ? downscaleRgba(admitted.source, 720) : null;
}

/** The click runs on the frozen method and can stage one result. Keep remains the only publication path. */
export async function stageProjectMethodPoint(target: ReviewPointTarget, point: { readonly x: number; readonly y: number }, signal: AbortSignal): Promise<boolean> {
  const admission = await readPointTarget(target, signal);
  if (!admission) return false;
  const { source, plan, reviewFailure } = admission;
  const { isolatePointedProductMask } = await import('@/ui/projects/marketplace-batch-lazy/pointObjectCutout');
  signal.throwIfAborted();
  const working = localMethodWorkingSource(source);
  const alpha = isolatePointedProductMask(working, point);
  if (!alpha) return false;
  const { width, height } = working;
  const { pieces } = consolidateSubjectMatte(alpha, width, height);
  const { measures, reason } = assessSubjectMatte(working, alpha, { pieces });
  if (reason) return false;
  const result = await runLocalMethod(plan.version.definition, { ...source, evidence: {
    width: source.width, height: source.height, pixelDigest: await sha256Bytes(source.rgba),
    alpha: upsampleAlpha8Bilinear(alpha, width, height, source.width, source.height),
    confidence: admittedMatteConfidence(measures), route: 'product-click',
  } }, plan.proof.parameters);
  if (result.status !== 'checks-passed') return false;
  const candidate = await createMethodCandidateRecord(target.jobId, target.ordinal, result);
  if (!projectMethodTargetCurrent(await loadProjectStrict(target.projectId), plan.scope, admission.target)) return false;
  signal.throwIfAborted();
  return (await automationJobsDatabase.stageReviewedMethodCandidate(target.jobId, reviewFailure, candidate)).status === 'updated';
}
