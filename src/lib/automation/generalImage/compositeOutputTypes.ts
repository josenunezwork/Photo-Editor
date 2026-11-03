import type { GeneralImageIntermediateFinalReceipt } from './intermediateArtifactTypes';

export const GENERAL_IMAGE_COMPOSITE_OUTPUT_SCHEMA = 'general-image-composite-output-v1' as const;
export const GENERAL_IMAGE_COMPOSITE_ORIGIN_DIGEST_DOMAIN = 'general-image-composite-origin-v1' as const;
export interface GeneralImageCompositeOutputCapability { readonly version: typeof GENERAL_IMAGE_COMPOSITE_OUTPUT_SCHEMA; readonly ready: boolean }
/** This descriptor names a host-retained origin; parsing it never admits an output. */
export interface GeneralImageCompositeOutputBinding {
  readonly version: typeof GENERAL_IMAGE_COMPOSITE_OUTPUT_SCHEMA;
  readonly originId: string;
  readonly originDigest: string;
}
/** Descendants retain this root record while their own output proof binds their exact pixels. */
export interface GeneralImageCompositeOutputOrigin {
  readonly version: typeof GENERAL_IMAGE_COMPOSITE_OUTPUT_SCHEMA;
  readonly originId: string;
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly width: number;
  readonly height: number;
  readonly sourceSha256: string;
  readonly protectionMaskSha256: string | null;
  readonly scopeDigest: string;
  readonly serviceContextDigest: string;
  readonly generationReceiptDigest: string;
  readonly useReviewReceiptDigest: string;
  readonly finalPngDigest: string;
  readonly final: GeneralImageIntermediateFinalReceipt;
}
