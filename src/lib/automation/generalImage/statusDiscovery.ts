import { isExactDataRecord } from '@/lib/automation/guards';
import { GeneralImageWorkerUpdateRequiredError } from './errors';
import { parseGeneralImageWorkerStatus } from './protocol';
import { GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, type GeneralImageWorkerStatus } from './types';
import type { createGeneralImageStatusRequest } from './statusRequest';
import { GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA } from './imageVariantTypes';
import { GENERAL_IMAGE_ORIGINAL_REFERENCE_SCHEMA } from './originalReferenceTypes';
import { GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_SCHEMA } from './diagnosticCandidateTypes';
import { GENERAL_IMAGE_DIAGNOSTIC_RASTER_SCHEMA } from './diagnosticRasterTypes';
import { GENERAL_IMAGE_CURRENT_REGION_INPUT_SCHEMA } from './currentRegionInputTypes';
import { GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA } from './localRepairInputTypes';
import { GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA } from './continuationReviewTypes';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA } from './qualityEvidenceTypes';
import { GENERAL_IMAGE_REPAIR_INPUT_SCHEMA } from './repairInputTypes';
import { GENERAL_IMAGE_LOCAL_CRITIC_FEATURE } from './localCriticTypes';

/** The connection probe and task client negotiate exactly the same paired capabilities. */
export async function readGeneralImageWorkerStatus(session: ReturnType<typeof createGeneralImageStatusRequest>, signal: AbortSignal): Promise<GeneralImageWorkerStatus> {
  try {
    const readStatus = async (path: string, requireModelCapacity = true) => {
      const prefix = 'status?features=';
      if (!path.startsWith(prefix)) throw new TypeError('Invalid status query.');
      const { value, glassRelight, preservationReview, namedContinuation, operationPlan, layerProgram, markRemoval, localSkills, enabledTypedFamilies } = await session.read(`${path.slice(prefix.length)},${GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA}`);
      if (isExactDataRecord(value) && (value.version === 'general-image-v1' || value.version === 'general-image-v2' || value.version === 'general-image-v3' || value.version === 'general-image-v4' || value.version === 'general-image-v5' || value.version === 'general-image-v6' || value.version === 'general-image-v7' || value.version === 'general-image-v8' || value.version === 'general-image-v9' || value.version === 'general-image-v10' || value.version === 'general-image-v11' || value.version === 'general-image-v12')) throw new GeneralImageWorkerUpdateRequiredError();
      const parsed = parseGeneralImageWorkerStatus(value);
      if (!parsed && isExactDataRecord(value) && ['localCritic', 'imageVariants', 'modelCallCapacity', 'originalReference', 'diagnosticCandidate', 'diagnosticRaster', 'workingInput', 'methodSupportSet', 'generativeReview', 'nativeAdjustmentStep', 'repairInput', 'qualityEvidence', 'continuationReview', 'localRepairInput', 'currentRegionInput'].some(key => Object.hasOwn(value, key))) throw new GeneralImageWorkerUpdateRequiredError();
      if (!parsed) throw new Error('The image worker returned an invalid response.');
      const status = parsed;
      if ((requireModelCapacity || Object.hasOwn(status, 'imageVariants')) && status.modelCallCapacity?.ready !== true) throw new GeneralImageWorkerUpdateRequiredError();
      session.assertActive();
      return { ...status, ...(namedContinuation ? { namedContinuation: true as const } : {}), ...(localSkills ? { localSkills } : {}), ...(enabledTypedFamilies?.length ? { enabledTypedFamilies } : {}), ...(operationPlan ? { operationPlan: true as const } : {}), ...(layerProgram ? { layerProgram: true as const } : {}), ...(markRemoval ? { markRemoval: true as const } : {}), ...(glassRelight ? { glassRelight: true as const } : {}), ...(preservationReview ? { preservationReview: true as const } : {}) };
    };
    // The local critic rung comes first; a worker without it refuses the whole list and the next rung asks without it.
    const critic = await readStatus(`status?features=${GENERAL_IMAGE_REPAIR_INPUT_SCHEMA},${GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA},${GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA},${GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA},${GENERAL_IMAGE_CURRENT_REGION_INPUT_SCHEMA},${GENERAL_IMAGE_DIAGNOSTIC_RASTER_SCHEMA},${GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_SCHEMA},${GENERAL_IMAGE_ORIGINAL_REFERENCE_SCHEMA},${GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA},${GENERAL_IMAGE_LOCAL_CRITIC_FEATURE}`, false);
    if (Object.hasOwn(critic, 'localCritic') || Object.hasOwn(critic, 'imageVariants')) return critic;
    signal.throwIfAborted();
    const variants = await readStatus(`status?features=${GENERAL_IMAGE_REPAIR_INPUT_SCHEMA},${GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA},${GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA},${GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA},${GENERAL_IMAGE_CURRENT_REGION_INPUT_SCHEMA},${GENERAL_IMAGE_DIAGNOSTIC_RASTER_SCHEMA},${GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_SCHEMA},${GENERAL_IMAGE_ORIGINAL_REFERENCE_SCHEMA},${GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA}`, false);
    if (Object.hasOwn(variants, 'imageVariants')) return variants;
    signal.throwIfAborted();
    const reference = await readStatus(`status?features=${GENERAL_IMAGE_REPAIR_INPUT_SCHEMA},${GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA},${GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA},${GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA},${GENERAL_IMAGE_CURRENT_REGION_INPUT_SCHEMA},${GENERAL_IMAGE_DIAGNOSTIC_RASTER_SCHEMA},${GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_SCHEMA},${GENERAL_IMAGE_ORIGINAL_REFERENCE_SCHEMA}`);
    if (Object.hasOwn(reference, 'originalReference')) return reference;
    signal.throwIfAborted();
    const candidate = await readStatus(`status?features=${GENERAL_IMAGE_REPAIR_INPUT_SCHEMA},${GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA},${GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA},${GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA},${GENERAL_IMAGE_CURRENT_REGION_INPUT_SCHEMA},${GENERAL_IMAGE_DIAGNOSTIC_RASTER_SCHEMA},${GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_SCHEMA}`);
    if (Object.hasOwn(candidate, 'diagnosticCandidate')) return candidate;
    signal.throwIfAborted();
    const diagnostic = await readStatus(`status?features=${GENERAL_IMAGE_REPAIR_INPUT_SCHEMA},${GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA},${GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA},${GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA},${GENERAL_IMAGE_CURRENT_REGION_INPUT_SCHEMA},${GENERAL_IMAGE_DIAGNOSTIC_RASTER_SCHEMA}`);
    if (Object.hasOwn(diagnostic, 'diagnosticRaster')) return diagnostic;
    signal.throwIfAborted();
    const current = await readStatus(`status?features=${GENERAL_IMAGE_REPAIR_INPUT_SCHEMA},${GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA},${GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA},${GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA},${GENERAL_IMAGE_CURRENT_REGION_INPUT_SCHEMA}`);
    if (['repairInput', 'qualityEvidence', 'continuationReview', 'localRepairInput', 'currentRegionInput'].some(key => Object.hasOwn(current, key))) return current;
    signal.throwIfAborted();
    const local = await readStatus(`status?features=${GENERAL_IMAGE_REPAIR_INPUT_SCHEMA},${GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA},${GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA},${GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA}`);
    if (['repairInput', 'qualityEvidence', 'continuationReview', 'localRepairInput'].some(key => Object.hasOwn(local, key))) return local;
    signal.throwIfAborted();
    const newest = await readStatus(`status?features=${GENERAL_IMAGE_REPAIR_INPUT_SCHEMA},${GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA},${GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA}`);
    if (['repairInput', 'qualityEvidence', 'continuationReview'].some(key => Object.hasOwn(newest, key))) return newest;
    signal.throwIfAborted();
    const status = await readStatus(`status?features=${GENERAL_IMAGE_REPAIR_INPUT_SCHEMA},${GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA}`);
    if (!Object.hasOwn(status, 'repairInput') && !Object.hasOwn(status, 'qualityEvidence')) { signal.throwIfAborted(); return await readStatus(`status?features=${GENERAL_IMAGE_REPAIR_INPUT_SCHEMA}`); }
    return status;
  } finally { session.close(); }
}
