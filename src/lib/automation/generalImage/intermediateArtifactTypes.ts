/** Private intermediate records are inert descriptions; only a live host registry grants execution. */
import { GENERAL_IMAGE_LIMITS } from './types';

export const GENERAL_IMAGE_INTERMEDIATE_SCHEMA = 'general-image-intermediate-v1' as const;
export const GENERAL_IMAGE_INTERMEDIATE_ASSET_ID = 'INTERMEDIATE' as const;
/** SHA-256 input is the domain, one newline, then canonicalStableJson of the parsed record. */
export const GENERAL_IMAGE_INTERMEDIATE_DIGEST_DOMAINS = Object.freeze({
  grant: 'general-image-intermediate-grant-v1', use: 'general-image-intermediate-use-v1',
} as const);
export const GENERAL_IMAGE_INTERMEDIATE_LIMITS = Object.freeze({
  maxArtifacts: 1, maxGenerations: 1, maxReviews: 2, maxConsumptions: 1,
  maxPixels: GENERAL_IMAGE_LIMITS.maxPixels, maxRetainedBytes: GENERAL_IMAGE_LIMITS.maxPixels * 4, maxCostMicros: 100_000_000,
} as const);

/** Pixel and support digests hash decoded straight RGBA; program digests hash exact UTF-8 text. */
/** Explicit initial auxiliary admission never replaces the immutable final mutation support. */
export interface GeneralImageIntermediateGrant {
  readonly version: typeof GENERAL_IMAGE_INTERMEDIATE_SCHEMA;
  readonly purpose: 'private-image-intermediate';
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly sourceSha256: string;
  readonly width: number;
  readonly height: number;
  readonly auxiliaryEnvelopeSha256: string;
  readonly finalSupportSha256: string;
  readonly recipientDigest: string;
  readonly evidenceSharing: true;
  readonly expiresAt: number;
  readonly maxArtifacts: 1;
  readonly maxGenerations: 1;
  readonly maxReviews: 1 | 2;
  readonly maxConsumptions: 1;
  readonly maxImageCostMicros: number;
  readonly maxModelCostMicros: number;
}

export type GeneralImageIntermediateStage = 'generating' | 'ready' | 'reviewing' | 'usable' | 'consuming' | 'consumed' | 'rejected' | 'failed' | 'retired';

/** Artifact IDs resolve only inside their issuing registry and carry no candidate authority. */
export interface GeneralImageIntermediateArtifact {
  readonly version: typeof GENERAL_IMAGE_INTERMEDIATE_SCHEMA;
  readonly artifactId: string;
  readonly grantDigest: string;
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly sourceSha256: string;
  readonly pixelDigest: string;
  readonly synthesisSupportSha256: string;
  readonly finalSupportSha256: string;
  readonly width: number;
  readonly height: number;
  readonly expiresAt: number;
}

/** Review binds the exact intended consumption, including code; a changed use requires fresh review. */
export interface GeneralImageIntermediateUse {
  readonly version: typeof GENERAL_IMAGE_INTERMEDIATE_SCHEMA;
  readonly artifactId: string;
  readonly artifactPixelDigest: string;
  readonly finalSupportSha256: string;
  readonly requirementsDigest: string;
  readonly programDigest: string;
}

export interface GeneralImageIntermediateReview {
  readonly version: typeof GENERAL_IMAGE_INTERMEDIATE_SCHEMA;
  readonly reviewId: string;
  readonly grantDigest: string;
  readonly artifactId: string;
  readonly useDigest: string;
  readonly verdict: 'usable' | 'unusable' | 'uncertain';
}

export interface GeneralImageIntermediateConsumption {
  readonly version: typeof GENERAL_IMAGE_INTERMEDIATE_SCHEMA;
  readonly artifactId: string;
  readonly grantDigest: string;
  readonly reviewId: string;
  readonly useDigest: string;
}

/** Final lineage remains image-derived even when isolated Python produces the final pixels. */
export interface GeneralImageIntermediateFinalReceipt extends GeneralImageIntermediateConsumption {
  readonly lineage: 'image-derived';
  readonly artifactPixelDigest: string;
  readonly finalPixelDigest: string;
  readonly finalSupportSha256: string;
  readonly programDigest: string;
  readonly runtimeDigest: string;
  readonly imageReservationMicros: number;
}
