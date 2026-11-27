import type { GeneralImageMethodRegionPreparation, GeneralImageMethodRegionPreparationReceipt, GeneralImageMethodRegionPreparationSummary } from './methodRegionPreparationTypes';
import type { GeneralImageMethodSupportSetPreparation } from './methodSupportSetPreparationTypes';
import type { GeneralImageMethodLearningObservation } from './methodLearning';
import type { MethodSampleProof } from './methodSampleProof';
import type { GeneralImageMethodQualification } from './methodQualification';
import type { GeneralImageMethodRecipeArtifact } from './methodRecipeTypes';
import type { GeneralImageCompositionPlan } from './compositionTypes';
import type { SavedCapability } from './capability/capabilityProof';

export const GENERAL_IMAGE_METHOD_SCHEMA = 'general-image-method-v1' as const;
export const GENERAL_IMAGE_METHOD_SCHEMA_V2 = 'general-image-method-v2' as const;
export const GENERAL_IMAGE_METHOD_SCHEMA_V6 = 'general-image-method-v6' as const;
export const GENERAL_IMAGE_METHOD_SCHEMA_V5 = 'general-image-method-v5' as const;
export const GENERAL_IMAGE_METHOD_SCHEMA_V4 = 'general-image-method-v4' as const;
export const GENERAL_IMAGE_METHOD_SCHEMA_V3 = 'general-image-method-v3' as const;
export const GENERAL_IMAGE_METHOD_LIMITS = /*#__PURE__*/ Object.freeze({ methods: 8, createdVersions: 8, catalogMethods: 16, trials: 16, parameters: 8, referenceSlots: 4, guidance: 1200, program: 32768, projectMethods: 20, projectVersions: 3 });
export type GeneralImageMethodScalar = number | boolean | string;
export type GeneralImageMethodParameter =
  | Readonly<{ name: string; type: 'number'; min: number; max: number; default: number }>
  | Readonly<{ name: string; type: 'boolean'; default: boolean }>
  | Readonly<{ name: string; type: 'text'; maxLength: number; default: string }>;
export interface GeneralImageMethodReferenceSlot { readonly name: string; readonly required: boolean }
export type GeneralImageMethodCompositionField = 'brightness' | 'contrast' | 'stdDevX' | 'stdDevY' | 'overlap' | 'text' | 'color' | 'fontSize' | 'x' | 'y' | 'scale' | 'rotation' | 'name';
export type GeneralImageMethodArtifact =
  | GeneralImageMethodRecipeArtifact
  | Readonly<{ kind: 'python'; program: string }>
  | Readonly<{ kind: 'composition'; plan: GeneralImageCompositionPlan; bindings: readonly Readonly<{ field: GeneralImageMethodCompositionField; parameter: string }>[] }>
  | Readonly<{ kind: 'image-service'; target: 'task-allowed-area' | 'region-required'; promptParts: readonly GeneralImageMethodPromptPart[] }>;
export type GeneralImageMethodPromptPart = Readonly<{ kind: 'literal'; text: string }> | Readonly<{ kind: 'parameter'; name: string }>;
export interface GeneralImageMethodDefinitionBase {
  readonly name: string;
  readonly purpose: string;
  readonly appliesWhen: string;
  readonly excludes: string;
  readonly guidance: string;
  readonly parameters: readonly GeneralImageMethodParameter[];
  readonly referenceSlots: readonly GeneralImageMethodReferenceSlot[];
  readonly artifact: GeneralImageMethodArtifact;
}
export type GeneralImageMethodDefinition = GeneralImageMethodDefinitionBase & (
  | Readonly<{ schema: typeof GENERAL_IMAGE_METHOD_SCHEMA | typeof GENERAL_IMAGE_METHOD_SCHEMA_V2; regionPreparation?: never; artifact: Exclude<GeneralImageMethodArtifact, GeneralImageMethodRecipeArtifact> }>
  | Readonly<{ schema: typeof GENERAL_IMAGE_METHOD_SCHEMA_V6; regionPreparation?: never; referenceSlots: readonly []; artifact: GeneralImageMethodRecipeArtifact }>
  | Readonly<{ schema: typeof GENERAL_IMAGE_METHOD_SCHEMA_V3; regionPreparation: GeneralImageMethodRegionPreparation; referenceSlots: readonly []; artifact: Extract<GeneralImageMethodArtifact, { kind: 'python' }> | (Extract<GeneralImageMethodArtifact, { kind: 'image-service' }> & Readonly<{ target: 'region-required' }>) }>
  | Readonly<{ schema: typeof GENERAL_IMAGE_METHOD_SCHEMA_V5; regionPreparation: GeneralImageMethodSupportSetPreparation; referenceSlots: readonly []; artifact: Extract<GeneralImageMethodArtifact, { kind: 'python' }> | (Extract<GeneralImageMethodArtifact, { kind: 'image-service' }> & Readonly<{ target: 'region-required' }>) }>
  | Readonly<{ schema: typeof GENERAL_IMAGE_METHOD_SCHEMA_V4; regionPreparation: GeneralImageMethodRegionPreparation; referenceSlots: readonly [Readonly<{ name: string; required: true }>]; artifact: Extract<GeneralImageMethodArtifact, { kind: 'python' }> }>
);
export interface GeneralImageMethodInvocation {
  readonly parameters: readonly Readonly<{ name: string; value: GeneralImageMethodScalar }>[];
  readonly referenceBindings: readonly Readonly<{ name: string; assetId: string }>[];
  readonly targetRegionId?: string;
}
export interface GeneralImageMethodVersion {
  readonly methodId: string;
  readonly version: number;
  readonly contentDigest: string;
  readonly parentDigest: string | null;
  readonly definition: GeneralImageMethodDefinition;
  readonly provenance: Readonly<{ model: string; route: 'routine' | 'repair' }>;
}
export interface GeneralImageMethodMetadata {
  readonly schema?: typeof GENERAL_IMAGE_METHOD_SCHEMA_V6 | typeof GENERAL_IMAGE_METHOD_SCHEMA_V4 | typeof GENERAL_IMAGE_METHOD_SCHEMA_V5;
  readonly methodId: string;
  readonly version: number;
  readonly contentDigest: string;
  readonly name: string;
  readonly purpose: string;
  readonly appliesWhen: string;
  readonly excludes: string;
  readonly parameters: readonly GeneralImageMethodParameter[];
  readonly referenceSlots: readonly GeneralImageMethodReferenceSlot[];
  readonly artifactKind: GeneralImageMethodArtifact['kind'];
  readonly regionPreparation?: GeneralImageMethodRegionPreparation | GeneralImageMethodSupportSetPreparation;
}
export type GeneralImageMethodTrialOutcome = 'testing' | 'tested-here' | 'failed-here' | 'unreviewed';
export interface GeneralImageMethodTrial {
  readonly invocationId: string;
  readonly methodDigest: string;
  readonly invocationDigest: string;
  readonly serviceContextDigest?: string;
  readonly taskId: string;
  readonly intentEpoch: number;
  readonly sourceDigest: string;
  readonly referenceDigests: readonly Readonly<{ name: string; digest: string }>[];
  readonly protectionDigest: string | null;
  readonly effectiveRegionDigest: string | null;
  readonly preparation?: GeneralImageMethodRegionPreparationSummary;
  readonly candidateId: string | null;
  readonly candidateDigest: string | null;
  readonly outcome: GeneralImageMethodTrialOutcome;
  readonly review: Readonly<{ basis: 'model' | 'human'; requirementIds: readonly string[] }> | null;
}
export interface GeneralImageMethodExecution {
  readonly definition: GeneralImageMethodDefinition;
  readonly contentDigest: string;
  readonly invocation: GeneralImageMethodInvocation;
  readonly invocationDigest: string;
  readonly serviceContextDigest?: string;
  readonly preparation?: GeneralImageMethodRegionPreparationReceipt;
}

export interface GeneralImageMethodView {
  readonly methodId: string;
  readonly version: number;
  readonly contentDigest: string;
  readonly name: string;
  readonly status: GeneralImageMethodTrialOutcome;
  readonly trials: number;
  readonly qualification?: GeneralImageMethodQualification | null;
  readonly saved?: boolean;
  readonly retired?: boolean;
  readonly origin?: 'created' | 'reused';
  readonly learningObservations?: readonly GeneralImageMethodLearningObservation[];
  readonly latestTrial?: Readonly<{ outcome: GeneralImageMethodTrialOutcome; requirementIds: readonly string[]; summary: string | null }> | null;
}

/** Local source proof is never included in a model request. */
export interface GeneralImageSelectedMethodEvidence {
  readonly methodId: string;
  readonly contentDigest: string;
  readonly sourceDigest: string;
  readonly sampleProven?: true;
  readonly serviceContextDigest?: string;
  readonly qualification?: GeneralImageMethodQualification;
  readonly preparation?: GeneralImageMethodRegionPreparationSummary;
}
export interface GeneralImageMethodEvidence {
  readonly sampleProof?: MethodSampleProof;
  readonly capabilityProofs?: Readonly<Record<string, SavedCapability>>;
  readonly basis: 'model' | 'human';
  readonly requirementCount: number;
  readonly sourceDigest?: string;
  readonly serviceContextDigest?: string;
  readonly qualification?: GeneralImageMethodQualification;
  readonly preparation?: GeneralImageMethodRegionPreparationSummary;
}

export interface GeneralImageSelectedMethodLearning {
  readonly methodId: string;
  readonly contentDigest: string;
  readonly observations: readonly GeneralImageMethodLearningObservation[];
}
