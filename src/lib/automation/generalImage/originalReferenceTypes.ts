import type { GeneralImageImageServiceDescriptor } from './types';

export const GENERAL_IMAGE_ORIGINAL_REFERENCE_SCHEMA = 'original-reference-v1' as const;
export const GENERAL_IMAGE_ORIGINAL_REFERENCE_LIMITS = /*#__PURE__*/ Object.freeze({ maxReferenceEdge: 2048, maxReferencePixels: 2_000_000, maxReferencePngBytes: 12 * 1024 * 1024 } as const);
/** The selector requests host resolution of immutable ORIGINAL; it carries no pixels or authority. */
export interface GeneralImageOriginalReferenceSelection { readonly source: 'ORIGINAL' }
export interface GeneralImageOriginalReferenceCapability {
  readonly version: typeof GENERAL_IMAGE_ORIGINAL_REFERENCE_SCHEMA;
  readonly ready: boolean;
  readonly executionRevision: string;
  readonly recipientDigest: string;
  readonly maxReferenceEdge: typeof GENERAL_IMAGE_ORIGINAL_REFERENCE_LIMITS.maxReferenceEdge;
  readonly maxReferencePixels: typeof GENERAL_IMAGE_ORIGINAL_REFERENCE_LIMITS.maxReferencePixels;
  readonly maxReferencePngBytes: typeof GENERAL_IMAGE_ORIGINAL_REFERENCE_LIMITS.maxReferencePngBytes;
}

/** Trusted intake records exact source and image-recipient sharing; the broker pins and rechecks it. */
export interface GeneralImageOriginalReferenceAdmission {
  readonly version: typeof GENERAL_IMAGE_ORIGINAL_REFERENCE_SCHEMA;
  readonly sourceAssetId: string;
  readonly sourceSha256: string;
  readonly width: number;
  readonly height: number;
  readonly imageService: GeneralImageImageServiceDescriptor;
  readonly recipientDigest: string;
}
