import type { CreativeRegionBindingRefV1, CreativeSourceStampV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';

export function creativeSourceStampEqualsV1(left: CreativeSourceStampV1, right: CreativeSourceStampV1): boolean {
  return left.documentId === right.documentId && left.revision === right.revision && left.generation === right.generation
    && left.resourceGeneration === right.resourceGeneration && left.snapshotId === right.snapshotId;
}

export function creativeSourceStampIsValidV1(source: CreativeSourceStampV1): boolean {
  return Boolean(source) && typeof source.documentId === 'string' && source.documentId.length > 0
    && typeof source.snapshotId === 'string' && source.snapshotId.length > 0
    && [source.revision, source.generation, source.resourceGeneration].every(value => Number.isSafeInteger(value) && value >= 0);
}

export function creativeRegionBindingEqualsV1(left: CreativeRegionBindingRefV1, right: CreativeRegionBindingRefV1): boolean {
  return left.acceptanceId === right.acceptanceId && left.referenceCandidateId === right.referenceCandidateId
    && left.width === right.width && left.height === right.height && left.maskDigest === right.maskDigest
    && left.sourceGridMapping === right.sourceGridMapping && creativeSourceStampEqualsV1(left.source, right.source);
}

export function copyCreativeRegionBindingV1(binding: CreativeRegionBindingRefV1): CreativeRegionBindingRefV1 {
  return Object.freeze({ ...binding, source: Object.freeze({ ...binding.source }) });
}
