import type { CreativeAssignmentAttemptV1, CreativeAssignmentOperationValueV1, CreativeAssignmentSourceV1, CreativeAssignmentScopeV1, ProjectContextManifestV1 } from './assignmentTypes';

export const CREATIVE_PARTNER_PROVIDER_LIMITS_V1 = Object.freeze({ requests: 6, modelAttempts: 3, automaticRevisions: 1, activeMilliseconds: 120_000, lifetimeMilliseconds: 1_800_000, imageBytes: 1_048_576, imageEdge: 1024, requestBytes: 3_000_000, responseBytes: 65_536 });
export type CreativePartnerProviderV1 = 'openai' | 'gemini';
export type CreativePartnerProviderPurposeV1 = 'proposal' | 'review' | 'revision';
export type CreativePartnerProviderFailureV1 = 'invalid-request' | 'invalid-response' | 'permission-required' | 'stale-request' | 'stale-context' | 'expired' | 'allowance-exhausted' | 'cancelled' | 'timeout' | 'provider-unavailable' | 'provider-request-failed' | 'busy';
export type CreativePartnerProviderRefusedV1 = Readonly<{ code: 'refused'; reason: CreativePartnerProviderFailureV1 }>;
/** Private host fence. The storage ticket stays in its closure; the action must run synchronously. */
export type CreativePartnerContextDispatchV1 = (manifestDigest: string, action: () => boolean) => Promise<boolean>;
export interface CreativePartnerProviderImageV1 {
  readonly partId: string;
  readonly role: 'original' | 'reference' | 'derived';
  readonly source: CreativeAssignmentSourceV1;
  readonly branchId: string | null;
  readonly frameId: string | null;
  readonly digest: string;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
}
export interface CreativePartnerProviderCaptureV1 { readonly partId: string; readonly dataUrl: string; }
export interface CreativePartnerProviderRequestV1 {
  readonly version: 'creative-partner-provider-request-v1';
  readonly requestId: string;
  readonly purpose: CreativePartnerProviderPurposeV1;
  readonly attempt: CreativeAssignmentAttemptV1;
  readonly provider: CreativePartnerProviderV1;
  readonly model: string;
  readonly scope: CreativeAssignmentScopeV1;
  readonly graphDigest: string;
  readonly frameId: string | null;
  readonly context: ProjectContextManifestV1 | null;
  readonly text: string;
  readonly clauses: readonly Readonly<{ clauseId: string; text: string }>[];
  readonly operations: readonly CreativeAssignmentOperationValueV1['kind'][];
  readonly images: readonly CreativePartnerProviderImageV1[];
}
/** Selected material is exact. Further text or references require another review. */
export interface CreativePartnerSharingScopeV1 {
  readonly version: 'creative-partner-sharing-scope-v1';
  readonly agreementId: string;
  readonly assignmentId: string;
  readonly sessionId: string;
  readonly provider: CreativePartnerProviderV1;
  readonly model: string;
  readonly sources: readonly CreativeAssignmentSourceV1[];
  readonly referenceDigests: readonly string[];
  readonly allowDerived: boolean;
  readonly selectedText: readonly string[];
  readonly context: ProjectContextManifestV1 | null;
  readonly operations: readonly CreativeAssignmentOperationValueV1['kind'][];
  readonly maxImageBytes: number;
  readonly maxImageEdge: number;
}
export interface CreativePartnerProviderLedgerRowV1 {
  readonly requestId: string;
  readonly purpose: CreativePartnerProviderPurposeV1;
  readonly payloadDigest: string;
  readonly reservedAt: number;
  readonly dispatchedAt: number | null;
  readonly settledAt: number | null;
  readonly outcome: 'reserved' | 'dispatched' | 'completed' | 'response-received' | 'not-sent' | CreativePartnerProviderFailureV1;
}
