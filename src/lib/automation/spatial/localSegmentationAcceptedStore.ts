import type {
  AcceptedLocalSegmentationMask,
  LocalSegmentationCandidate,
  LocalSegmentationSourceBinding,
} from './localSegmentation';

interface AcceptedRecord {
  readonly source: LocalSegmentationSourceBinding;
  readonly candidate: LocalSegmentationCandidate;
  readonly alpha8: Uint8Array;
  previewAuthorityMinted: boolean;
  commitAuthorityMinted: boolean;
}

const acceptedMasks = new WeakMap<AcceptedLocalSegmentationMask, AcceptedRecord>();

/** Internal registration from the candidate runtime; handles remain opaque. */
export function registerAcceptedLocalSegmentationMask(
  accepted: AcceptedLocalSegmentationMask,
  record: AcceptedRecord,
): void {
  acceptedMasks.set(accepted, record);
}

/** Defensive preview/staging read only. It cannot mint an authority lane. */
export function readAcceptedLocalSegmentationAlpha8(accepted: AcceptedLocalSegmentationMask): Uint8Array | null {
  const record = acceptedMasks.get(accepted);
  return record ? new Uint8Array(record.alpha8) : null;
}

/** Consumes one exact opaque background lane before yielding to async work. */
export async function consumeAcceptedLocalSegmentationBackgroundAuthority(input: {
  readonly accepted: object;
  readonly phase: 'preview' | 'commit';
  readonly source: object;
  readonly document: object;
  readonly documentId: string;
  readonly sourceDigest: string;
  readonly candidateRevision: number;
  readonly candidateGeneration: number;
  readonly width: number;
  readonly height: number;
  readonly acceptedProvenanceDigest: string;
  readonly alpha8: Uint8Array;
}): Promise<boolean> {
  const accepted = input.accepted as AcceptedLocalSegmentationMask;
  const record = acceptedMasks.get(accepted);
  if (!record || record.candidate.descriptor.candidate !== 'background' || !record.candidate.descriptor.invertStoredSubject) return false;
  if (input.phase === 'preview') {
    if (record.previewAuthorityMinted) return false;
    record.previewAuthorityMinted = true;
  } else {
    if (record.commitAuthorityMinted) return false;
    record.commitAuthorityMinted = true;
  }
  const descriptor = record.candidate.descriptor;
  if (record.source.source !== input.source || record.source.document !== input.document
    || descriptor.documentId !== input.documentId || descriptor.sourceDigest !== input.sourceDigest
    || descriptor.revision !== input.candidateRevision || descriptor.generation !== input.candidateGeneration
    || descriptor.width !== input.width || descriptor.height !== input.height
    || descriptor.alpha8Digest !== input.acceptedProvenanceDigest
    || input.alpha8.length !== record.alpha8.length || !equalAlpha8(input.alpha8, record.alpha8)) return false;
  return true;
}

function equalAlpha8(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) if (left[index] !== right[index]) return false;
  return true;
}
