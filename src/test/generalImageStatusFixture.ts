import { GENERAL_IMAGE_REPAIR_INPUT_SCHEMA } from '@/lib/automation/generalImage/repairInputTypes';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA } from '@/lib/automation/generalImage/continuationReviewTypes';
import { GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA } from '@/lib/automation/generalImage/localRepairInputTypes';
import { GENERAL_IMAGE_CURRENT_REGION_INPUT_SCHEMA } from '@/lib/automation/generalImage/currentRegionInputTypes';
import { GENERAL_IMAGE_DIAGNOSTIC_RASTER_SCHEMA } from '@/lib/automation/generalImage/diagnosticRasterTypes';
import { GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_SCHEMA } from '@/lib/automation/generalImage/diagnosticCandidateTypes';
import { GENERAL_IMAGE_ORIGINAL_REFERENCE_SCHEMA } from '@/lib/automation/generalImage/originalReferenceTypes';
import { GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA } from '@/lib/automation/generalImage/imageVariantTypes';
import { GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_LOCAL_CRITIC_FEATURE } from '@/lib/automation/generalImage/localCriticTypes';

export const READY_MODEL_CALL_CAPACITY = Object.freeze({ version: GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, ready: true });

/** Expected status probes are independent of the client's query builder. */
export function expectedGeneralImageStatusUrls(origin: string): string[] {
  const features = [
    GENERAL_IMAGE_REPAIR_INPUT_SCHEMA,
    GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA,
    GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA,
    GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA,
    GENERAL_IMAGE_CURRENT_REGION_INPUT_SCHEMA,
    GENERAL_IMAGE_DIAGNOSTIC_RASTER_SCHEMA,
    GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_SCHEMA,
    GENERAL_IMAGE_ORIGINAL_REFERENCE_SCHEMA,
    GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA,
  ];
  // The first probe also asks for the local critic; a worker that does not know it refuses the list and the ladder continues.
  return [
    `${origin}/v1/status?features=${[...features, GENERAL_IMAGE_LOCAL_CRITIC_FEATURE, GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA].join(',')}`,
    ...Array.from({ length: features.length }, (_, index) =>
      `${origin}/v1/status?features=${[...features.slice(0, features.length - index), GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA].join(',')}`),
  ];
}
