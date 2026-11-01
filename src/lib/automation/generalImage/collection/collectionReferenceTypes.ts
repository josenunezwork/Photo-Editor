import type { GeneralImageCollectionParentRequest, GeneralImageCollectionSourceIdentity } from './collectionTypes';

export const GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA = 'general-image-collection-reference-v1' as const;
export const GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION = 'fixed-png-reference-v1' as const;
export const GENERAL_IMAGE_COLLECTION_REFERENCE_REGISTRATION_SCHEMA = 'general-image-collection-reference-registration-v1' as const;
export const GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID = 'collection-reference' as const;
export const GENERAL_IMAGE_COLLECTION_REFERENCE_NAME = 'Reference' as const;
export const GENERAL_IMAGE_COLLECTION_REFERENCE_LIMITS = Object.freeze({ assets: 1, bindings: 4, pixels: 2_000_000, pngBytes: 8 * 1024 * 1024 });

/** Identity metadata contains no original filename, file handle, path or image bytes. */
export interface GeneralImageCollectionReferenceIdentity {
  readonly assetId: typeof GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID;
  readonly source: GeneralImageCollectionSourceIdentity;
  readonly canonicalPngDigest: string;
  readonly canonicalPngBytes: number;
}
export interface GeneralImageCollectionReferenceBinding {
  readonly name: string;
  readonly assetId: typeof GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID;
}
export interface GeneralImageCollectionReferencePolicy extends GeneralImageCollectionReferenceIdentity {
  readonly version: typeof GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA;
  readonly executionRevision: typeof GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION;
  readonly bindings: readonly GeneralImageCollectionReferenceBinding[];
}
export interface GeneralImageCollectionReferenceCapability {
  readonly version: typeof GENERAL_IMAGE_COLLECTION_REFERENCE_SCHEMA;
  readonly executionRevision: typeof GENERAL_IMAGE_COLLECTION_REFERENCE_REVISION;
  readonly ready: boolean;
}
export interface GeneralImageCollectionReferenceRegistrationRequest extends GeneralImageCollectionParentRequest {
  readonly referencePolicy: GeneralImageCollectionReferencePolicy;
  readonly referenceSetDigest: string;
  readonly referencePngBase64: string;
}
/** Parsing serialized receipts supplies identity only; the worker retains current registration authority. */
export interface GeneralImageCollectionReferenceRegistrationReceipt extends GeneralImageCollectionParentRequest {
  readonly schema: typeof GENERAL_IMAGE_COLLECTION_REFERENCE_REGISTRATION_SCHEMA;
  readonly referenceSetDigest: string;
  readonly registrationId: string;
}
/** Transient decoded buffers belong to the caller and never enter a manifest or journal. */
export interface CheckedGeneralImageCollectionReferenceRegistration {
  readonly request: GeneralImageCollectionReferenceRegistrationRequest;
  readonly png: Uint8Array;
  readonly pixels: Readonly<{ width: number; height: number; data: Uint8Array }>;
}
