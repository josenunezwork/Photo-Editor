import type { GeneralImagePixels } from './types';

export const GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA = 'general-image-continuation-review-v1' as const;
export const GENERAL_IMAGE_CONTINUATION_PARENT_ID = 'working-parent' as const;
export interface GeneralImageContinuationReviewCapability { readonly version: typeof GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA; readonly ready: boolean }
/** Parent pixels are review context, not original-source or editing authority; Node verifies the registered child lineage. */
export interface GeneralImageContinuationReviewBinding {
  readonly version: typeof GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA;
  readonly parentOutputId: string;
  readonly parent: GeneralImagePixels;
}
