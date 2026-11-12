import type { GeneralImageCollectionSampleSheet, GeneralImageCollectionSampleModelRequest } from '@/lib/automation/generalImage/collection/collectionSampleSelectionTypes';
import type { GeneralImageModelReceipt } from '@/lib/automation/generalImage/types';
import type { GeneralImageCollectionParentRequest, GeneralImageCollectionReceipt } from './collectionTypes';
export const GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA = 'general-image-collection-sample-trial-v1' as const;
export const GENERAL_IMAGE_COLLECTION_SELECTION_RECIPE = 'general-image-collection-metadata-strata-v1' as const;
export interface GeneralImageCollectionSamplePolicy {
  readonly kind: 'sample-trial';
  readonly version: typeof GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA;
  readonly recipeVersion: typeof GENERAL_IMAGE_COLLECTION_SELECTION_RECIPE;
  readonly memberIds: readonly string[];
  readonly sheet: GeneralImageCollectionSampleSheet;
  readonly sheetDigest: string;
  readonly routingPolicyId: string;
  readonly model: string;
  readonly modelCeilingMicros: number;
}
export interface GeneralImageCollectionSelectionCapability { readonly version: typeof GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA; readonly ready: boolean }
export interface GeneralImageCollectionSelectionRequest extends GeneralImageCollectionParentRequest {
  readonly selectionPolicyDigest: string;
  readonly sheetDigest: string;
  readonly sheetPngBase64: string;
}
export interface GeneralImageCollectionSelectionSettlement {
  readonly schema: typeof GENERAL_IMAGE_COLLECTION_SELECTION_SCHEMA;
  readonly collectionId: string;
  readonly manifestDigest: string;
  readonly ledgerId: string;
  readonly admissionId: string;
  readonly executionEpoch: number;
  readonly selectionId: string;
  readonly selectionPolicyDigest: string;
  readonly sheetDigest: string;
  readonly inputDigest: string;
  readonly routingPolicyId: string;
  readonly model: string;
  readonly reservedMicros: number;
  readonly retainedMicros: number;
  readonly chosenIndex: number;
  readonly chosenMemberId: string;
  readonly selectionKind: 'model-choice' | 'first-eligible-fallback';
  readonly fallbackReason: 'unsupported' | 'schema-invalid' | null;
  readonly decisionDigest: string | null;
  readonly reason: string;
  readonly modelReceipt: GeneralImageModelReceipt;
}
export interface GeneralImageCollectionSelectionBlocked {
  readonly selectionId: string;
  readonly selectionPolicyDigest: string;
  readonly sheetDigest: string;
  readonly inputDigest: string;
  readonly reservedMicros: number;
  readonly retainedMicros: number;
  readonly dispatch: 'not-dispatched' | 'dispatched' | 'unknown';
  readonly modelReceipt: GeneralImageModelReceipt | null;
  readonly decisionDigest: string | null;
  readonly observedCostMicros?: number;
}
export type GeneralImageCollectionSelectionState =
  | Readonly<{ state: 'pending' }>
  | Readonly<{ state: 'selected'; settlement: GeneralImageCollectionSelectionSettlement }>
  | Readonly<{ state: 'blocked'; reason: 'decision-uncertain' | 'transport-uncertain' | 'accounting-uncertain' | 'stopped' | 'policy-changed' | 'unavailable'; reservation: GeneralImageCollectionSelectionBlocked }>;
export type GeneralImageCollectionSelectionResult = GeneralImageCollectionReceipt;
export type GeneralImageCollectionSelectionModelRequest = GeneralImageCollectionSampleModelRequest & Readonly<{ sampleContext: Readonly<{ kind: 'collection-sample' }> }>;
