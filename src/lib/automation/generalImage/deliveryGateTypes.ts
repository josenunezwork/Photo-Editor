import type { GeneralImagePixels } from './types';

export const GENERAL_IMAGE_DELIVERY_GATE_SCHEMA = 'general-image-delivery-gate-v1' as const;
/** v2 evaluate schema adds optional plain `failureReasons` and `notes` without breaking strict exact-key v1 readers. */
export const GENERAL_IMAGE_DELIVERY_GATE_SCHEMA_V2 = 'general-image-delivery-gate-v2' as const;
export type GeneralImageDeliveryGateEvaluateVersion =
  | typeof GENERAL_IMAGE_DELIVERY_GATE_SCHEMA
  | typeof GENERAL_IMAGE_DELIVERY_GATE_SCHEMA_V2;
/** Legacy identity check coverage for callers that do not provide LayerProgram context. */
export const GENERAL_IMAGE_DELIVERY_GATE_DEFAULT_PRODUCT_PROMPTS = /*#__PURE__*/ Object.freeze(['mailbox', 'mailboxes', 'mailbox units', 'locker', 'storage lockers', 'wall of lockers', 'wall-mounted mailboxes', 'computer monitor'] as const);
export const GENERAL_IMAGE_LAYER_PROGRAM_PROTECTED_PROMPTS = Object.freeze(['person', 'human face', 'human hand'] as const);
export const GENERAL_IMAGE_LAYER_PROGRAM_PRODUCT_PROMPT_LIMIT = 4;
export const GENERAL_IMAGE_DELIVERY_GATE_LIMITS = /*#__PURE__*/ Object.freeze({ maxProductPrompts: 12, maxPromptCharacters: 120, maxInstances: 16, maxUnmeasuredCharacters: 200, maxFailureReasons: 16, maxFailureReasonCharacters: 200, maxNotes: 16, maxNoteCharacters: 200 });

export interface GeneralImageDeliveryGateStatus {
  readonly version: typeof GENERAL_IMAGE_DELIVERY_GATE_SCHEMA;
  readonly ready: boolean;
  readonly segmentation: 'sam3.1-multiplex' | null;
  readonly gateVersion: number;
}
export interface GeneralImageDeliveryGatePrepareRequest {
  readonly version: typeof GENERAL_IMAGE_DELIVERY_GATE_SCHEMA;
  readonly taskId: string;
  readonly source: GeneralImagePixels;
  readonly productPrompts: readonly string[];
  readonly layerProgram?: true;
}
export interface GeneralImageDeliveryGateInstance {
  readonly id: string;
  readonly kind: 'product' | 'person';
  readonly areaFraction: number;
  readonly score: number;
}
export interface GeneralImageDeliveryGatePrepareResult {
  readonly version: typeof GENERAL_IMAGE_DELIVERY_GATE_SCHEMA;
  readonly sourceSha256: string;
  readonly promptsSha256: string;
  readonly instances: readonly GeneralImageDeliveryGateInstance[];
}
export interface GeneralImageDeliveryGateEvaluateRequest {
  readonly version: GeneralImageDeliveryGateEvaluateVersion;
  readonly taskId: string;
  readonly sourceSha256: string;
  readonly promptsSha256: string;
  readonly candidate: GeneralImagePixels;
  readonly targetAlpha8Base64: string | null;
  readonly frame?: import('./framing').GeneralImageFrameTransform;
}
export type GeneralImageDeliveryGateFailure = 'product-hue' | 'product-lettering' | 'person-identity' | 'dimensions';
export type GeneralImageDeliveryGateCheck = 'product-hue' | 'product-lettering' | 'person-identity';
export interface GeneralImageDeliveryGateEvaluateResult {
  readonly version: GeneralImageDeliveryGateEvaluateVersion;
  readonly gateVersion: number;
  readonly pass: boolean;
  readonly failures: readonly GeneralImageDeliveryGateFailure[];
  /** Present only on v2 (`general-image-delivery-gate-v2`) when pass is false. */
  readonly failureReasons?: readonly string[];
  /** Present only on v2 (`general-image-delivery-gate-v2`) when plain informational notes were produced. */
  readonly notes?: readonly string[];
  readonly measured: readonly GeneralImageDeliveryGateCheck[];
  readonly unmeasured: Readonly<Partial<Record<GeneralImageDeliveryGateCheck, string>>>;
  readonly targetInstanceIds: readonly string[];
  readonly products: Readonly<{ dePixelP95: number; ssim: number; edgeF1: number | null }> | null;
  readonly people: Readonly<{ dePixelP95: number; ssim: number }> | null;
}
