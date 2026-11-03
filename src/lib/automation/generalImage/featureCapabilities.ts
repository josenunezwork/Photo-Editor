import { parseGeneralImageImageVariantsCapability } from './imageVariantProtocol';
import { parseGeneralImageOriginalReferenceCapability } from './originalReferenceProtocol';
import { parseGeneralImageCompositeOutputCapability } from './compositeOutputProtocol';
import { parseGeneralImageIntermediateTaskCapability } from './intermediateTaskProtocol';
import { parseGeneralImageCurrentRegionInputCapability } from './currentRegionInputProtocol';
import { parseGeneralImageLocalRepairInputCapability } from './localRepairInputProtocol';
import { parseGeneralImageQualityEvidenceCapability } from './qualityEvidenceProtocol';
import { parseGeneralImageRepairInputCapability } from './repairInputProtocol';
import { parseGeneralImageNativeAdjustmentStepCapability } from './nativeAdjustmentStepProtocol';
import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { parseGeneralImageMethodSupportSetCapability } from './methodSupportSetPreparationProtocol';
import { parseGeneralImageWorkingInputCapability } from './workingInputProtocol';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageWorkerStatus } from './types';

export const GENERAL_IMAGE_GENERATIVE_REVIEW_SCHEMA = 'general-image-generative-review-v1' as const;
export const GENERAL_IMAGE_GENERATIVE_REVIEW_REVISION = 'direct-expert-generative-review-v1' as const;
export interface GeneralImageGenerativeReviewCapability {
  readonly version: typeof GENERAL_IMAGE_GENERATIVE_REVIEW_SCHEMA;
  readonly executionRevision: typeof GENERAL_IMAGE_GENERATIVE_REVIEW_REVISION;
  readonly ready: boolean;
}
export type GeneralImageWorkerFeature = 'image-variants' | 'original-reference' | 'composite-output' | 'intermediate-task' | 'current' | 'support-set' | 'generative-review' | 'native-adjustment' | 'repair-input' | 'quality-evidence' | 'local-repair-input' | 'current-region-input';
export interface GeneralImageWorkerFeatureReadiness {
  readonly status: 'ready' | 'update-required' | 'unavailable';
  readonly feature: GeneralImageWorkerFeature;
}
export function parseGeneralImageGenerativeReviewCapability(value: unknown): GeneralImageGenerativeReviewCapability | null {
  const v = readExactDataRecord(value, { required: ['version', 'executionRevision', 'ready'] });
  return v?.version === GENERAL_IMAGE_GENERATIVE_REVIEW_SCHEMA && v.executionRevision === GENERAL_IMAGE_GENERATIVE_REVIEW_REVISION && typeof v.ready === 'boolean'
    ? Object.freeze({ version: GENERAL_IMAGE_GENERATIVE_REVIEW_SCHEMA, executionRevision: GENERAL_IMAGE_GENERATIVE_REVIEW_REVISION, ready: v.ready }) : null;
}

/** A V13 peer version alone never implies support for a separately admitted live feature. */
export function generalImageWorkerFeatureReadiness(status: GeneralImageWorkerStatus | null, feature: GeneralImageWorkerFeature): GeneralImageWorkerFeatureReadiness {
  if (!status) return { status: 'unavailable', feature };
  if (status.version !== GENERAL_IMAGE_PROTOCOL) return { status: 'update-required', feature };
  if (feature === 'image-variants') {
    const capability = parseGeneralImageImageVariantsCapability(status.imageVariants);
    if (!capability) return { status: 'update-required', feature };
    return { status: capability.ready && status.runtime === 'ready' && status.providerReady && status.imageService !== null ? 'ready' : 'unavailable', feature };
  }
  if (feature === 'original-reference') {
    const capability = parseGeneralImageOriginalReferenceCapability(status.originalReference);
    if (!capability) return { status: 'update-required', feature };
    return { status: capability.ready && status.runtime === 'ready' && status.providerReady && status.imageService?.executionRevision === capability.executionRevision ? 'ready' : 'unavailable', feature };
  }
  if (feature === 'composite-output') {
    const capability = parseGeneralImageCompositeOutputCapability(status.compositeOutput);
    if (!capability) return { status: 'update-required', feature };
    return { status: capability.ready && status.runtime === 'ready' && status.providerReady ? 'ready' : 'unavailable', feature };
  }
  if (feature === 'intermediate-task') {
    const capability = parseGeneralImageIntermediateTaskCapability(status.intermediateTask);
    if (!capability) return { status: 'update-required', feature };
    return { status: capability.ready && status.runtime === 'ready' && status.providerReady && status.imageService !== null ? 'ready' : 'unavailable', feature };
  }
  const capability = feature === 'current-region-input' ? parseGeneralImageCurrentRegionInputCapability(status.currentRegionInput)
    : feature === 'local-repair-input' ? parseGeneralImageLocalRepairInputCapability(status.localRepairInput)
    : feature === 'quality-evidence' ? parseGeneralImageQualityEvidenceCapability(status.qualityEvidence)
    : feature === 'repair-input' ? parseGeneralImageRepairInputCapability(status.repairInput)
    : feature === 'native-adjustment' ? parseGeneralImageNativeAdjustmentStepCapability(status.nativeAdjustmentStep)
    : feature === 'current' ? parseGeneralImageWorkingInputCapability(status.workingInput)
    : feature === 'support-set' ? parseGeneralImageMethodSupportSetCapability(status.methodSupportSet)
      : parseGeneralImageGenerativeReviewCapability(status.generativeReview);
  if (!capability) return { status: 'update-required', feature };
  if (feature === 'native-adjustment') return { status: capability.ready ? 'ready' : 'unavailable', feature };
  if (!capability.ready || status.runtime !== 'ready' || !status.providerReady || feature !== 'support-set' && feature !== 'quality-evidence' && feature !== 'local-repair-input' && feature !== 'current-region-input' && status.imageService === null) return { status: 'unavailable', feature };
  return { status: 'ready', feature };
}
export function isGeneralImageWorkerFeatureReady(status: GeneralImageWorkerStatus | null, feature: GeneralImageWorkerFeature): boolean {
  return generalImageWorkerFeatureReadiness(status, feature).status === 'ready';
}
