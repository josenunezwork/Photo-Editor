/** Ordinary task descriptions never issue private artifact authority or working-output proof. */
import type { GENERAL_IMAGE_COMPOSITE_OUTPUT_SCHEMA } from './compositeOutputTypes';
import type { GeneralImageWorkingOutputProof } from './workingInputTypes';
import type { GeneralImageAsset, GeneralImageModelReceipt, GeneralImagePixels, GeneralImagePreview } from './types';
import type { GeneralImageIntermediateArtifact, GeneralImageIntermediateFinalReceipt, GeneralImageIntermediateStage } from './intermediateArtifactTypes';

export const GENERAL_IMAGE_INTERMEDIATE_TASK_SCHEMA = 'general-image-intermediate-task-v1' as const;
export const GENERAL_IMAGE_INTERMEDIATE_TASK_REVISION = 'ordinary-intermediate-v1' as const;
export const GENERAL_IMAGE_INTERMEDIATE_TASK_MAX_PIXELS = 932_067;
export interface GeneralImageIntermediateTaskCapability {
  readonly version: typeof GENERAL_IMAGE_INTERMEDIATE_TASK_SCHEMA;
  readonly executionRevision: typeof GENERAL_IMAGE_INTERMEDIATE_TASK_REVISION;
  readonly ready: boolean;
  readonly maxSourcePixels: typeof GENERAL_IMAGE_INTERMEDIATE_TASK_MAX_PIXELS;
  readonly reviewerModel: string;
  readonly reviewCeilingMicros: number;
}
/** Initial Start grants auxiliary computation over this source extent, never broader final mutation. */
export interface GeneralImageIntermediateTaskAdmission {
  readonly version: typeof GENERAL_IMAGE_INTERMEDIATE_TASK_SCHEMA;
  readonly auxiliaryScope: 'source-extent';
  readonly sourceSha256: string;
  readonly auxiliaryEnvelopeSha256: string;
  readonly finalSupportSha256: string;
}
export interface GeneralImageIntermediateTaskSummary {
  readonly version: typeof GENERAL_IMAGE_INTERMEDIATE_TASK_SCHEMA;
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly stage: 'available' | GeneralImageIntermediateStage;
  readonly artifactId: string | null;
  readonly useId: string | null;
  readonly width: number;
  readonly height: number;
  readonly remainingGenerations: 0 | 1;
  readonly remainingReviews: 0 | 1;
  readonly remainingConsumptions: 0 | 1;
  readonly detail: string;
}
export type GeneralImageIntermediateTaskProposal =
  | Readonly<{ kind: 'intermediate-generate'; sourceAssetId: string; synthesisRegionId: string; prompt: string; explanation: string; requirementIds: readonly string[] }>
  | Readonly<{ kind: 'intermediate-review'; artifactId: string; intendedUse: string; requirements: readonly string[]; program: string }>
  | Readonly<{ kind: 'intermediate-compose'; artifactId: string; useId: string }>;

interface TaskBinding { readonly version: typeof GENERAL_IMAGE_INTERMEDIATE_TASK_SCHEMA; readonly taskId: string; readonly intentEpoch: number }
export interface GeneralImageIntermediateGenerateRequest extends TaskBinding {
  readonly source: GeneralImageAsset;
  readonly mask: GeneralImageAsset | null;
  readonly synthesisRegionId: string;
  readonly prompt: string;
}
export interface GeneralImageIntermediateReviewRequest extends TaskBinding {
  readonly artifactId: string;
  readonly intendedUse: string;
  readonly requirements: readonly string[];
  readonly program: string;
}
export interface GeneralImageIntermediateComposeRequest extends TaskBinding { readonly artifactId: string; readonly useId: string; readonly compositeOutputVersion?: typeof GENERAL_IMAGE_COMPOSITE_OUTPUT_SCHEMA }
/** Cumulative lifecycle reservations are distinct from holds for callbacks not yet invoked. */
export interface GeneralImageIntermediateTaskAccounting {
  readonly imageReservedMicros: number;
  readonly modelReservedMicros: number;
  readonly imageCalls: 0 | 1;
  readonly modelCalls: 0 | 1;
  readonly experiments: 0 | 1;
  readonly heldModelMicros: number;
  readonly heldModelCalls: 0 | 1 | 2;
}
interface TaskResult extends TaskBinding {
  readonly state: GeneralImageIntermediateTaskSummary;
  readonly accounting: GeneralImageIntermediateTaskAccounting;
}
export interface GeneralImageIntermediateGenerateResult extends TaskResult {
  readonly artifact: GeneralImageIntermediateArtifact;
  readonly preview: Readonly<Pick<GeneralImagePreview, 'assetId' | 'dataUrl' | 'width' | 'height'> & { role: 'reference' }>;
  readonly chargedMicros: number;
  readonly costStatus: 'upper-bound' | 'reported';
}
export interface GeneralImageIntermediateReviewResult extends TaskResult {
  readonly artifactId: string;
  readonly useId: string | null;
  readonly verdict: 'usable' | 'unusable' | 'uncertain';
  readonly summary: string;
  readonly receipt: GeneralImageModelReceipt;
}
export interface GeneralImageIntermediateComposeResult extends TaskResult {
  readonly workingOutput?: GeneralImageWorkingOutputProof;
  readonly kind: 'intermediate-final';
  readonly pixels: GeneralImagePixels;
  readonly summary: string;
  readonly measurements: Readonly<Record<string, number>>;
  readonly lineage: GeneralImageIntermediateFinalReceipt;
  readonly requiresIndependentFinalReview: true;
}
export interface GeneralImageIntermediateTaskWorkerPort {
  generateIntermediate(request: GeneralImageIntermediateGenerateRequest, signal: AbortSignal): Promise<GeneralImageIntermediateGenerateResult>;
  reviewIntermediate(request: GeneralImageIntermediateReviewRequest, signal: AbortSignal): Promise<GeneralImageIntermediateReviewResult>;
  composeIntermediate(request: GeneralImageIntermediateComposeRequest, signal: AbortSignal): Promise<GeneralImageIntermediateComposeResult>;
}
