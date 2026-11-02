import type { GeneralImagePixels } from './types';

export const GENERAL_IMAGE_CURRENT_REGION_INPUT_SCHEMA = 'general-image-current-region-input-v1' as const;
export const GENERAL_IMAGE_CURRENT_REGION_INPUT_PURPOSE = 'accepted-current-region' as const;
export interface GeneralImageCurrentRegionInputCapability { readonly version: typeof GENERAL_IMAGE_CURRENT_REGION_INPUT_SCHEMA; readonly ready: boolean }
/** Private acceptance and current host selection, never these parsed fields, establish input authority. */
export interface GeneralImageCurrentRegionInput {
  readonly purpose: typeof GENERAL_IMAGE_CURRENT_REGION_INPUT_PURPOSE;
  readonly outputId: string;
  readonly acceptedReviewId: string;
  readonly selectionRevision: number;
  readonly scopeDigest: string;
  readonly pixels: GeneralImagePixels;
}
