import type { GeneralImageMethodParameter } from '@/lib/automation/generalImage/methodTypes';
import type { GeneralImageModelReceipt } from '@/lib/automation/generalImage/types';

/**
 * The contact sheet, model decision and backend call behind a collection's sample trial. The sheet schema literal is
 * persisted in saved collection manifests and is the digest domain of every stored sheet digest, so it keeps the
 * spelling it was first written with; renaming it would stop saved collections from verifying.
 */
export const GENERAL_IMAGE_COLLECTION_SAMPLE_SHEET_SCHEMA = 'general-image-cohort-contact-sheet-v1' as const;
export const GENERAL_IMAGE_COLLECTION_SAMPLE_SHEET_LIMITS = Object.freeze({ columns: 3, cellWidth: 384, cellHeight: 320, padding: 8, labelBand: 24, maxPngBytes: 6_000_000 });
export const GENERAL_IMAGE_COLLECTION_SAMPLE_DECISION_LIMITS = Object.freeze({ members: 12, groups: 3, reason: 400, groupLabel: 80, hintReason: 160 });
export interface GeneralImageCollectionSampleSheetCell {
  readonly index: number;
  readonly sourcePixelDigest: string;
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}
export interface GeneralImageCollectionSampleSheet {
  readonly version: typeof GENERAL_IMAGE_COLLECTION_SAMPLE_SHEET_SCHEMA;
  readonly width: number;
  readonly height: number;
  readonly pngSha256: string;
  readonly cells: readonly GeneralImageCollectionSampleSheetCell[];
}
export interface GeneralImageCollectionSampleGroup { readonly label: string; readonly indexes: readonly number[] }
export interface GeneralImageCollectionSampleHint { readonly index: number; readonly suitability: 'suitable' | 'uncertain' | 'unsuitable'; readonly reason: string }
interface SampleDecisionBase { readonly reason: string; readonly groups?: readonly GeneralImageCollectionSampleGroup[]; readonly hints?: readonly GeneralImageCollectionSampleHint[] }
export type GeneralImageCollectionSampleDecision = SampleDecisionBase & (
  | Readonly<{ kind: 'chosen'; chosenIndex: number }>
  | Readonly<{ kind: 'unsupported' | 'uncertain'; chosenIndex: null }>
);
/** This is the complete provider allowlist; source identities and executable method artifacts stay local. */
export interface GeneralImageCollectionSampleModelRequest {
  readonly sampleContext?: Readonly<{ kind: 'collection-sample' }>;
  readonly selectionId: string;
  readonly routingPolicyId: string;
  readonly model: string;
  readonly modelCeilingMicros: number;
  readonly goal: string;
  readonly visualRequirements: readonly Readonly<{ id: string; text: string }>[];
  readonly method: Readonly<{ name: string; purpose: string; appliesWhen: string; excludes: string; parameters: readonly GeneralImageMethodParameter[] }>;
  readonly sheet: Readonly<{ dataUrl: string; width: number; height: number; cells: readonly Readonly<{ index: number; x: number; y: number; width: number; height: number }>[] }>;
}
/** A null decision denotes conclusive schema failure only when receipt accounting is valid. */
export interface GeneralImageCollectionSampleModelResult { readonly decision: GeneralImageCollectionSampleDecision | null; readonly receipt: GeneralImageModelReceipt }
export interface GeneralImageCollectionSampleBackend {
  selectRepresentative(request: GeneralImageCollectionSampleModelRequest, signal: AbortSignal): Promise<GeneralImageCollectionSampleModelResult>;
}
