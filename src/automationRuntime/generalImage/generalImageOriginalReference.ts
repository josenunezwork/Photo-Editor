/** Intake sharing binds one immutable source to one image recipient; it never selects a repair target. */
import { digestGeneralImagePixels } from '@/lib/automation/generalImage/pixelDigest';
import { parseGeneralImageOriginalReferenceAdmission, parseGeneralImageOriginalReferenceCapability } from '@/lib/automation/generalImage/originalReferenceProtocol';
import type { GeneralImageOriginalReferenceAdmission, GeneralImageOriginalReferenceCapability } from '@/lib/automation/generalImage/originalReferenceTypes';
import type { GeneralImageImageServiceDescriptor, GeneralImageTaskInput, GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';

export const GENERAL_IMAGE_ORIGINAL_REFERENCE_COPY = Object.freeze({
  unavailable: 'The original photo is not available as a reference for this image-service request.',
  using: 'The original photo accompanies this repair as a read-only reference within the existing sharing choice and allowance.',
});
const sameService = (a: GeneralImageImageServiceDescriptor | null | undefined, b: GeneralImageImageServiceDescriptor) => !!a
  && a.provider === b.provider && a.model === b.model && a.executionRevision === b.executionRevision && a.maxCostMicrosPerCall === b.maxCostMicrosPerCall;
function capability(status: GeneralImageWorkerStatus | null, admission: GeneralImageOriginalReferenceAdmission): GeneralImageOriginalReferenceCapability | null {
  const value = parseGeneralImageOriginalReferenceCapability(status?.originalReference);
  return value?.ready && value.recipientDigest === admission.recipientDigest && value.executionRevision === admission.imageService.executionRevision
    && sameService(status?.imageService, admission.imageService) ? value : null;
}
export interface GeneralImageOriginalReferenceSharing {
  readonly admission: GeneralImageOriginalReferenceAdmission;
  readonly current: (input: GeneralImageTaskInput | null, paired: GeneralImageWorkerStatus | null, status: GeneralImageWorkerStatus | null) => GeneralImageOriginalReferenceCapability | null;
}
export async function prepareGeneralImageOriginalReferenceSharing(
  input: GeneralImageTaskInput, paired: GeneralImageWorkerStatus, status: GeneralImageWorkerStatus, isCurrent: () => boolean,
): Promise<GeneralImageOriginalReferenceSharing | null> {
  const admission = parseGeneralImageOriginalReferenceAdmission(input.originalReferenceSharing);
  const source = input.assets.find(asset => asset.role === 'source'), mask = input.assets.find(asset => asset.role === 'mask') ?? null;
  if (!admission || !source || input.intermediateAdmission || input.assets.some(asset => asset.role === 'reference') || input.maxImageCostMicros <= 0
    || source.id !== admission.sourceAssetId || source.width !== admission.width || source.height !== admission.height
    || !capability(paired, admission) || !capability(status, admission)) return null;
  const sourceBytes = source.rgbaBase64, maskBytes = mask?.rgbaBase64, maskWidth = mask?.width, maskHeight = mask?.height;
  const current = (next: GeneralImageTaskInput | null, pairedNow: GeneralImageWorkerStatus | null, statusNow: GeneralImageWorkerStatus | null) => {
    if (!next || next.intermediateAdmission || next.maxImageCostMicros <= 0 || next.assets.some(asset => asset.role === 'reference')
      || next.assets.find(asset => asset.role === 'source') !== source || (next.assets.find(asset => asset.role === 'mask') ?? null) !== mask
      || source.rgbaBase64 !== sourceBytes || source.width !== admission.width || source.height !== admission.height
      || mask?.rgbaBase64 !== maskBytes || mask?.width !== maskWidth || mask?.height !== maskHeight || !capability(pairedNow, admission)) return null;
    return capability(statusNow, admission);
  };
  const digest = await digestGeneralImagePixels(source);
  if (!isCurrent() || digest !== admission.sourceSha256 || !current(input, paired, status)) return null;
  return Object.freeze({ admission, current });
}
