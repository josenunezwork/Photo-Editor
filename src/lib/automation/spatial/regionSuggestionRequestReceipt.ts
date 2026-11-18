/**
 * A portable, privacy-minimized record of one completed optional region
 * suggestion request. It intentionally carries evidence only: it cannot be
 * used to restore source state, accept a suggestion, create a mask, select a
 * treatment, approve an output, execute work, or create a Job.
 */
import {
  verifyRegionSuggestionArtifactV1,
  type RegionSuggestionArtifactV1,
} from './regionSuggestion';
import { isGeminiAutomationDefaultModel } from '@/lib/automation/provider/providerDefaults';

export const REGION_SUGGESTION_REQUEST_RECEIPT_VERSION = 1 as const;
export const REGION_SUGGESTION_REQUEST_RECEIPT_FILENAME = 'gimpshop-region-suggestion-request-receipt.json' as const;

type RegionSuggestionRequestReceipt = {
  readonly kind: 'region-suggestion-request-receipt';
  readonly version: typeof REGION_SUGGESTION_REQUEST_RECEIPT_VERSION;
  readonly disclosures: Readonly<{
    readonly scope: 'portable-unverified-region-suggestion-request-evidence-only';
    readonly normalUiContractRequiresExplicitPerAttemptConsentAndDisplaysExactPreviewAndQuery: true;
    readonly portableReceiptDoesNotAttestConsent: true;
    readonly portableReceiptDoesNotAttestCompanionRouteOrigin: true;
    readonly portableReceiptDoesNotAttestProviderExecution: true;
    readonly artifactFingerprintIsIntegrityAndCorrelationEvidenceOnly: true;
    readonly previewDigestIsCorrelationEvidenceNotSecret: true;
    readonly queryDigestIsCorrelationEvidenceNotSecret: true;
    readonly providerIdDigestsAreCorrelationEvidenceNotSecrets: true;
    readonly timestampMayCorrelateWithLogs: true;
    readonly timestampNotProviderAttested: true;
    readonly requestedModelIsLocalRouteRequestNotProviderConfirmed: true;
    readonly sourcePixelsIncluded: false;
    readonly previewImageBytesIncluded: false;
    readonly rawQueryIncluded: false;
    readonly suggestionCoordinatesIncluded: false;
    readonly suggestionLabelsIncluded: false;
    readonly suggestionConfidenceIncluded: false;
    readonly requestProjectDocumentSourceIdentifiersIncluded: false;
    readonly localPathFieldsIncluded: false;
    readonly credentialFieldsIncluded: false;
    readonly rawProviderOutputIncluded: false;
    readonly hiddenReasoningIncluded: false;
    readonly treatmentRegionApprovalExecutionOrJobsAuthorityIncluded: false;
  }>;
  readonly preview: Readonly<{
    readonly mimeType: 'image/png';
    readonly sha256: string;
    readonly byteLength: number;
    readonly width: number;
    readonly height: number;
  }>;
  readonly queryDigest: string;
  readonly planningProfile: 'region-suggestion-v1';
  readonly provider: Readonly<{
    /** The default model when the suggestion was requested; earlier defaults stay valid for saved suggestions. */
    readonly requestedModel: string;
    readonly requestedTransport: 'gemini-interactions-v1';
    readonly functionCallIdDigest: string;
    /** Null truthfully records an absent optional provider root response ID. */
    readonly responseIdDigest: string | null;
  }>;
  readonly outcome: Readonly<{
    readonly kind: RegionSuggestionArtifactV1['outcome']['outcome'];
    readonly suggestionCount: number;
  }>;
  readonly createdAt: string;
};

export interface RegionSuggestionRequestReceiptExportV1 {
  readonly kind: 'region-suggestion-request-receipt-export';
  readonly version: typeof REGION_SUGGESTION_REQUEST_RECEIPT_VERSION;
  readonly filename: typeof REGION_SUGGESTION_REQUEST_RECEIPT_FILENAME;
  readonly mimeType: 'application/json';
  readonly text: string;
  readonly receipt: RegionSuggestionRequestReceipt;
}

function freeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value as Record<string, unknown>)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

/** Keep Promise resolution immune to an inherited hostile `then`. */
function frozenAsyncRecord<T extends object>(value: T): T {
  return freeze(Object.assign(Object.create(null), value) as T);
}

async function sha256(value: string): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error('WebCrypto SHA-256 is unavailable');
  const bytes = new TextEncoder().encode(value);
  const result = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(result), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function identifierDigest(domain: 'function-call-id' | 'response-id', value: string): Promise<string> {
  return sha256(`gimpshop-region-suggestion-request-receipt-v1:${domain}\u0000${value}`);
}

async function createReceipt(artifact: RegionSuggestionArtifactV1): Promise<RegionSuggestionRequestReceipt> {
  if (!isGeminiAutomationDefaultModel(artifact.binding.model)) throw new Error('Invalid region suggestion receipt: requested model');
  const suggestionCount = artifact.outcome.outcome === 'suggestions' ? artifact.outcome.suggestions.length : 0;
  // Do not use Promise.all here: its ordinary Array result would inherit a
  // hostile Object.prototype.then before this function can return its own
  // null-prototype result.
  const functionCallIdDigest = await identifierDigest('function-call-id', artifact.binding.providerFunctionCall.id);
  const responseIdDigest = artifact.binding.providerFunctionCall.responseId === null
    ? null
    : await identifierDigest('response-id', artifact.binding.providerFunctionCall.responseId);
  return frozenAsyncRecord({
    kind: 'region-suggestion-request-receipt' as const,
    version: REGION_SUGGESTION_REQUEST_RECEIPT_VERSION,
    disclosures: frozenAsyncRecord({
      scope: 'portable-unverified-region-suggestion-request-evidence-only' as const,
      normalUiContractRequiresExplicitPerAttemptConsentAndDisplaysExactPreviewAndQuery: true as const,
      portableReceiptDoesNotAttestConsent: true as const,
      portableReceiptDoesNotAttestCompanionRouteOrigin: true as const,
      portableReceiptDoesNotAttestProviderExecution: true as const,
      artifactFingerprintIsIntegrityAndCorrelationEvidenceOnly: true as const,
      previewDigestIsCorrelationEvidenceNotSecret: true as const,
      queryDigestIsCorrelationEvidenceNotSecret: true as const,
      providerIdDigestsAreCorrelationEvidenceNotSecrets: true as const,
      timestampMayCorrelateWithLogs: true as const,
      timestampNotProviderAttested: true as const,
      requestedModelIsLocalRouteRequestNotProviderConfirmed: true as const,
      sourcePixelsIncluded: false as const,
      previewImageBytesIncluded: false as const,
      rawQueryIncluded: false as const,
      suggestionCoordinatesIncluded: false as const,
      suggestionLabelsIncluded: false as const,
      suggestionConfidenceIncluded: false as const,
      requestProjectDocumentSourceIdentifiersIncluded: false as const,
      localPathFieldsIncluded: false as const,
      credentialFieldsIncluded: false as const,
      rawProviderOutputIncluded: false as const,
      hiddenReasoningIncluded: false as const,
      treatmentRegionApprovalExecutionOrJobsAuthorityIncluded: false as const,
    }),
    preview: frozenAsyncRecord({ ...artifact.binding.preview }),
    queryDigest: artifact.binding.queryDigest,
    planningProfile: artifact.binding.planningProfile,
    provider: frozenAsyncRecord({
      requestedModel: artifact.binding.model,
      requestedTransport: artifact.binding.providerFunctionCall.transport,
      functionCallIdDigest,
      responseIdDigest,
    }),
    outcome: frozenAsyncRecord({ kind: artifact.outcome.outcome, suggestionCount }),
    createdAt: artifact.createdAt,
  });
}

/**
 * Verifies the artifact's fixed structure and self-consistent fingerprint
 * before projecting explicit, non-sensitive fields into fixed-key JSON.
 * That verification proves structure and integrity only: it does not prove
 * authenticity, consent, companion-route origin, or provider execution. A
 * malformed, tampered-after-fingerprinting, failed, or cancelled response has
 * no valid RegionSuggestionArtifactV1 and therefore cannot produce a receipt.
 */
export async function createRegionSuggestionRequestReceiptExportV1(value: unknown): Promise<RegionSuggestionRequestReceiptExportV1> {
  const artifact = await verifyRegionSuggestionArtifactV1(value);
  const receipt = await createReceipt(artifact);
  return frozenAsyncRecord({
    kind: 'region-suggestion-request-receipt-export' as const,
    version: REGION_SUGGESTION_REQUEST_RECEIPT_VERSION,
    filename: REGION_SUGGESTION_REQUEST_RECEIPT_FILENAME,
    mimeType: 'application/json' as const,
    text: `${JSON.stringify(receipt)}\n`,
    receipt,
  });
}
