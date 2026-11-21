import type { GeneralImageInspectionRect, GeneralImagePixels, GENERAL_IMAGE_PROTOCOL } from './types';
import type { GeneralImageWorkingScope } from './workingInputTypes';

export const GENERAL_IMAGE_REPAIR_INPUT_SCHEMA = 'general-image-repair-input-v1' as const;
export const GENERAL_IMAGE_REPAIR_ASSET_ID = 'REPAIR' as const;
export const GENERAL_IMAGE_REPAIR_INPUT_PURPOSE = 'reviewed-repair' as const;
export interface GeneralImageRepairInputCapability { readonly version: typeof GENERAL_IMAGE_REPAIR_INPUT_SCHEMA; readonly ready: boolean }
export interface GeneralImageRepairFinding {
  readonly category: string;
  readonly severity: 'minor' | 'major' | 'critical';
  readonly bbox: readonly [number, number, number, number];
  readonly pixelBox: readonly [number, number, number, number];
  readonly observation: string;
}
export interface GeneralImageRepairInputPlanningContext {
  readonly version: typeof GENERAL_IMAGE_REPAIR_INPUT_SCHEMA;
  readonly sourceAssetId: typeof GENERAL_IMAGE_REPAIR_ASSET_ID;
  readonly verdict: 'revise';
  readonly summary: string;
  readonly issues: readonly string[];
  readonly findings?: readonly GeneralImageRepairFinding[];
}
/** Actual canonical REVISE is separate from acceptance and confers no incumbent or native authority. */
export interface GeneralImageRepairReviewReceipt {
  readonly version: typeof GENERAL_IMAGE_REPAIR_INPUT_SCHEMA;
  readonly purpose: typeof GENERAL_IMAGE_REPAIR_INPUT_PURPOSE;
  readonly verdict: 'revise';
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly outputId: string;
  readonly reviseReviewId: string;
  readonly reviewSequence: number;
  readonly scopeDigest: string;
  readonly candidatePixelDigest: string;
  readonly candidatePngDigest: string;
  readonly effectiveMaskSha256: string | null;
  readonly reviewInputDigest: string;
  readonly routingPolicyId: string;
  readonly route: 'critic' | 'expert-critic';
  readonly model: string;
  readonly summary: string;
  readonly issues: readonly string[];
  readonly metRequirementIds: readonly string[];
  readonly unmetRequirementIds: readonly string[];
}
export interface GeneralImageRepairActivationRequest extends GeneralImageWorkingScope {
  readonly version: typeof GENERAL_IMAGE_PROTOCOL;
  readonly purpose: typeof GENERAL_IMAGE_REPAIR_INPUT_PURPOSE;
  readonly outputId: string;
  readonly reviseReviewId: string;
  readonly reviewSequence: number;
  readonly selectionRevision: number;
  readonly scopeDigest: string;
  readonly serviceContextDigest: string;
  readonly effectiveMaskSha256: string | null;
}
export interface GeneralImageRepairActivation extends GeneralImageRepairActivationRequest {
  readonly activationId: string;
  readonly candidatePixelDigest: string;
  readonly candidatePngDigest: string;
  readonly expiresAt: number;
}
export type GeneralImageRepairFootprintBase = Readonly<{ kind: 'task-permission' }> | Readonly<{ kind: 'retained-mask'; pixels: GeneralImagePixels }>;
/**
 * `finding-scoped` names the parent's base footprint and 1-4 in-frame source-pixel finding boxes; the
 * worker recomputes the narrowed mask itself (see findingScopedFootprint.ts) and never trusts client pixels for it.
 */
export type GeneralImageRepairFootprintPayload =
  | GeneralImageRepairFootprintBase
  | Readonly<{ kind: 'finding-scoped'; base: GeneralImageRepairFootprintBase; boxes: readonly GeneralImageInspectionRect[]; outwardPx: number; verifiedCleanBoxes?: readonly GeneralImageInspectionRect[] }>;
/** The task's source/mask stay immutable; these host-resolved pixels retain the exact parent footprint. */
export interface GeneralImageRepairServiceInput {
  readonly purpose: typeof GENERAL_IMAGE_REPAIR_INPUT_PURPOSE;
  readonly activationId: string;
  readonly selectionRevision: number;
  readonly scopeDigest: string;
  readonly pixels: GeneralImagePixels;
  readonly footprint: GeneralImageRepairFootprintPayload;
}
