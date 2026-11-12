import type { GeneralImageMethodParameter } from './methodTypes';
import type { GeneralImageModelReceipt } from './types';

export const GENERAL_IMAGE_COHORT_SELECTION_SCHEMA = 'general-image-cohort-selection-v1' as const;
export const GENERAL_IMAGE_COHORT_SELECTION_SHEET_SCHEMA = 'general-image-cohort-contact-sheet-v1' as const;
export const GENERAL_IMAGE_COHORT_SELECTION_SHEET_LIMITS = Object.freeze({ columns: 3, cellWidth: 384, cellHeight: 320, padding: 8, labelBand: 24, maxPngBytes: 6_000_000 });
export const GENERAL_IMAGE_COHORT_SELECTION_LIMITS = Object.freeze({ members: 12, groups: 3, reason: 400, groupLabel: 80, hintReason: 160 });
export interface GeneralImageCohortSelectionCell {
  readonly index: number;
  readonly sourcePixelDigest: string;
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}
export interface GeneralImageCohortSelectionSheet {
  readonly version: typeof GENERAL_IMAGE_COHORT_SELECTION_SHEET_SCHEMA;
  readonly width: number;
  readonly height: number;
  readonly pngSha256: string;
  readonly cells: readonly GeneralImageCohortSelectionCell[];
}
export type GeneralImageCohortCanarySelectionPolicy =
  | Readonly<{ kind: 'first-photo' }>
  | Readonly<{ kind: 'representative'; version: typeof GENERAL_IMAGE_COHORT_SELECTION_SCHEMA; sheet: GeneralImageCohortSelectionSheet; sheetDigest: string; routingPolicyId: string; model: string; modelCeilingMicros: number }>;
export interface GeneralImageCohortSelectionCapability {
  readonly version: typeof GENERAL_IMAGE_COHORT_SELECTION_SCHEMA;
  readonly ready: boolean;
}
export interface GeneralImageCohortSelectionRequest {
  readonly version: 'general-image-v14';
  readonly cohortId: string;
  readonly manifestDigest: string;
  readonly admissionId: string;
  readonly selectionPolicyDigest: string;
  readonly sheetDigest: string;
  readonly sheetPngBase64: string;
}
export interface GeneralImageCohortSelectionGroup { readonly label: string; readonly indexes: readonly number[] }
export interface GeneralImageCohortSelectionHint { readonly index: number; readonly suitability: 'suitable' | 'uncertain' | 'unsuitable'; readonly reason: string }
interface SelectionDecisionBase { readonly reason: string; readonly groups?: readonly GeneralImageCohortSelectionGroup[]; readonly hints?: readonly GeneralImageCohortSelectionHint[] }
export type GeneralImageCohortSelectionDecision = SelectionDecisionBase & (
  | Readonly<{ kind: 'chosen'; chosenIndex: number }>
  | Readonly<{ kind: 'unsupported' | 'uncertain'; chosenIndex: null }>
);
/** Local accounting and issued broker state remain separate from this inert receipt data. */
export interface GeneralImageCohortSelectionReservation {
  readonly cohortId: string;
  readonly manifestDigest: string;
  readonly admissionId: string;
  readonly selectionPolicyDigest: string;
  readonly sheetDigest: string;
  readonly inputDigest: string;
  readonly routingPolicyId: string;
  readonly model: string;
  readonly reservedMicros: number;
  readonly retainedMicros: number;
}
export interface GeneralImageCohortSelectionReceipt extends GeneralImageCohortSelectionReservation {
  readonly schema: typeof GENERAL_IMAGE_COHORT_SELECTION_SCHEMA;
  readonly selectionId: string;
  readonly chosenIndex: number;
  readonly chosenItemId: string;
  readonly selectionKind: 'model-choice' | 'first-photo-fallback';
  readonly fallbackReason: 'unsupported' | 'uncertain' | 'schema-invalid' | null;
  readonly decisionDigest: string | null;
  readonly modelReceipt: GeneralImageModelReceipt;
}
export type GeneralImageCohortSelectionResult =
  | Readonly<{ status: 'selected'; receipt: GeneralImageCohortSelectionReceipt; decision: GeneralImageCohortSelectionDecision | null }>
  | Readonly<{ status: 'blocked'; reason: 'transport-uncertain' | 'accounting-uncertain' | 'stopped' | 'policy-changed' | 'budget-exhausted' | 'provider-unavailable'; dispatch: 'not-dispatched' | 'dispatched' | 'unknown'; reservation: GeneralImageCohortSelectionReservation }>;
/** This is the complete provider allowlist; source identities and executable method artifacts stay local. */
export interface GeneralImageCohortSelectionModelRequest {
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
export interface GeneralImageCohortSelectionModelResult { readonly decision: GeneralImageCohortSelectionDecision | null; readonly receipt: GeneralImageModelReceipt }
export interface GeneralImageCohortSelectionBackend {
  selectRepresentative(request: GeneralImageCohortSelectionModelRequest, signal: AbortSignal): Promise<GeneralImageCohortSelectionModelResult>;
}
