import { installPrototypePoison } from '@/test/prototypePoison';
import { describe, expect, it } from 'vitest';
import { createRegionSuggestionArtifactV1 } from './regionSuggestion';
import { GEMINI_AUTOMATION_DEFAULT_MODEL } from '@/lib/automation/provider/providerDefaults';
import {
  createRegionSuggestionRequestReceiptExportV1,
  REGION_SUGGESTION_REQUEST_RECEIPT_FILENAME,
} from './regionSuggestionRequestReceipt';

const hash = (letter: string): string => letter.repeat(64);
async function sha256(value: string): Promise<string> {
  const result = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(result), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
const identifierDigest = (domain: 'function-call-id' | 'response-id', value: string) => sha256(`gimpshop-region-suggestion-request-receipt-v1:${domain}\u0000${value}`);
function input(model: string = GEMINI_AUTOMATION_DEFAULT_MODEL) {
  return {
    requestId: 'request-1', projectId: 'project-1', projectUpdatedAt: '2026-07-28T00:00:00.000Z', documentRefId: 'document-1',
    source: { kind: 'handle' as const, sha256: hash('a') }, sourceDimensions: { width: 1200, height: 800, orientation: 'decoded-upright-v1' as const },
    preview: { mimeType: 'image/png' as const, sha256: hash('b'), byteLength: 400, width: 500, height: 400 }, queryDigest: hash('c'),
    model, providerFunctionCall: { id: 'provider-call-1', responseId: 'provider-response-1', transport: 'gemini-interactions-v1' as const, idOrigin: 'provider' as const },
    providerOutcome: { outcome: 'suggestions' as const, suggestions: [{ label: 'Logo', confidenceBps: 9500, leftBp: 100, topBp: 200, rightBp: 1100, bottomBp: 1200 }] },
    createdAt: '2026-07-28T00:01:00.000Z',
  };
}

describe('region suggestion request receipt', () => {
  it('exports a suggestion saved under the earlier default model and refuses an unrecognised one', async () => {
    const earlier = await createRegionSuggestionRequestReceiptExportV1(await createRegionSuggestionArtifactV1(input('gemini-3.5-flash-lite')));
    expect((JSON.parse(earlier.text) as { provider: { requestedModel: string } }).provider.requestedModel).toBe('gemini-3.5-flash-lite');
    await expect(createRegionSuggestionRequestReceiptExportV1(await createRegionSuggestionArtifactV1(input('gemini-0-unknown')))).rejects.toThrow('requested model');
  });
  it('exports a fixed deterministic projection that is explicitly unverified evidence, not consent, origin, or provider attestation', async () => {
    const artifact = await createRegionSuggestionArtifactV1(input());
    const exported = await createRegionSuggestionRequestReceiptExportV1(artifact);
    const decoded = JSON.parse(exported.text) as Record<string, unknown>;
    expect(exported).toMatchObject({ kind: 'region-suggestion-request-receipt-export', version: 1, filename: REGION_SUGGESTION_REQUEST_RECEIPT_FILENAME, mimeType: 'application/json' });
    expect(exported.text).toBe(`${JSON.stringify(exported.receipt)}\n`);
    expect(JSON.parse(exported.text)).toEqual(exported.receipt);
    expect(Object.keys(decoded)).toEqual(['kind', 'version', 'disclosures', 'preview', 'queryDigest', 'planningProfile', 'provider', 'outcome', 'createdAt']);
    expect(decoded.preview).toEqual(artifact.binding.preview);
    expect(decoded.queryDigest).toBe(hash('c'));
    expect(decoded.planningProfile).toBe('region-suggestion-v1');
    expect(Object.keys(decoded.disclosures as Record<string, unknown>)).toEqual([
      'scope', 'normalUiContractRequiresExplicitPerAttemptConsentAndDisplaysExactPreviewAndQuery', 'portableReceiptDoesNotAttestConsent',
      'portableReceiptDoesNotAttestCompanionRouteOrigin', 'portableReceiptDoesNotAttestProviderExecution', 'artifactFingerprintIsIntegrityAndCorrelationEvidenceOnly',
      'previewDigestIsCorrelationEvidenceNotSecret', 'queryDigestIsCorrelationEvidenceNotSecret', 'providerIdDigestsAreCorrelationEvidenceNotSecrets',
      'timestampMayCorrelateWithLogs', 'timestampNotProviderAttested', 'requestedModelIsLocalRouteRequestNotProviderConfirmed',
      'sourcePixelsIncluded', 'previewImageBytesIncluded', 'rawQueryIncluded', 'suggestionCoordinatesIncluded', 'suggestionLabelsIncluded',
      'suggestionConfidenceIncluded', 'requestProjectDocumentSourceIdentifiersIncluded', 'localPathFieldsIncluded', 'credentialFieldsIncluded',
      'rawProviderOutputIncluded', 'hiddenReasoningIncluded', 'treatmentRegionApprovalExecutionOrJobsAuthorityIncluded',
    ]);
    expect(Object.keys(decoded.provider as Record<string, unknown>)).toEqual(['requestedModel', 'requestedTransport', 'functionCallIdDigest', 'responseIdDigest']);
    expect(decoded.provider).toEqual({ requestedModel: GEMINI_AUTOMATION_DEFAULT_MODEL, requestedTransport: 'gemini-interactions-v1', functionCallIdDigest: await identifierDigest('function-call-id', 'provider-call-1'), responseIdDigest: await identifierDigest('response-id', 'provider-response-1') });
    expect(decoded.outcome).toEqual({ kind: 'suggestions', suggestionCount: 1 });
    expect(decoded.disclosures).toMatchObject({ normalUiContractRequiresExplicitPerAttemptConsentAndDisplaysExactPreviewAndQuery: true, portableReceiptDoesNotAttestConsent: true, portableReceiptDoesNotAttestCompanionRouteOrigin: true, portableReceiptDoesNotAttestProviderExecution: true, artifactFingerprintIsIntegrityAndCorrelationEvidenceOnly: true, previewDigestIsCorrelationEvidenceNotSecret: true, queryDigestIsCorrelationEvidenceNotSecret: true, providerIdDigestsAreCorrelationEvidenceNotSecrets: true, timestampMayCorrelateWithLogs: true, timestampNotProviderAttested: true, requestedModelIsLocalRouteRequestNotProviderConfirmed: true, sourcePixelsIncluded: false, previewImageBytesIncluded: false, rawQueryIncluded: false, suggestionCoordinatesIncluded: false, treatmentRegionApprovalExecutionOrJobsAuthorityIncluded: false });
  });

  it.each(['no-match', 'ambiguous'] as const)('records a completed %s request without leaking or inventing suggestions', async (outcome) => {
    const artifact = await createRegionSuggestionArtifactV1({ ...input(), providerOutcome: { outcome } });
    const exported = await createRegionSuggestionRequestReceiptExportV1(artifact);
    expect(exported.receipt.outcome).toEqual({ kind: outcome, suggestionCount: 0 });
    expect(exported.text).not.toContain('Logo');
  });

  it('preserves an absent optional provider response ID as null instead of synthesizing a digest', async () => {
    const artifact = await createRegionSuggestionArtifactV1({ ...input(), providerFunctionCall: { ...input().providerFunctionCall, responseId: null } });
    const exported = await createRegionSuggestionRequestReceiptExportV1(artifact);
    expect(exported.receipt.provider.responseIdDigest).toBeNull();
  });

  it('rejects malformed, tampered-after-fingerprinting, and non-completed outcomes instead of fabricating a receipt', async () => {
    const artifact = await createRegionSuggestionArtifactV1(input());
    await expect(createRegionSuggestionRequestReceiptExportV1({ ...artifact, outcome: { outcome: 'no-match' } })).rejects.toThrow('fingerprint');
    await expect(createRegionSuggestionRequestReceiptExportV1({ ...artifact, outcome: { outcome: 'cancelled' } })).rejects.toThrow();
    await expect(createRegionSuggestionRequestReceiptExportV1({ ...artifact, extra: true })).rejects.toThrow('key extra');
    const mismatchedModel = await createRegionSuggestionArtifactV1({ ...input(), model: 'attacker-model-sentinel' });
    await expect(createRegionSuggestionRequestReceiptExportV1(mismatchedModel)).rejects.toThrow('requested model');
  });

  it('is frozen, null-prototype, thenable-safe, and rejects hostile getters or prototype pollution', async () => {
    const artifact = await createRegionSuggestionArtifactV1(input());
    // FLAKE1 follow-up: the twentieth alias-based async then hook, migrated to
    // the shared recorder so the poisoned window cannot make plain objects
    // thenable for vitest's own internals (same hazard class as the 19).
    const poison = installPrototypePoison();
    try {
      const exported = await createRegionSuggestionRequestReceiptExportV1(artifact);
      expect(Object.getPrototypeOf(exported)).toBeNull();
      expect(Object.getPrototypeOf(exported.receipt)).toBeNull();
      expect(Object.isFrozen(exported)).toBe(true);
      expect(Object.isFrozen(exported.receipt)).toBe(true);
      expect(Object.isFrozen(exported.receipt.preview)).toBe(true);
      expect(poison.productThenReads()).toEqual([]);
    } finally {
      poison.restore();
    }
    const hostile = { ...artifact } as Record<string, unknown>;
    Object.defineProperty(hostile, 'createdAt', { enumerable: true, get: () => { throw new Error('must not run'); } });
    await expect(createRegionSuggestionRequestReceiptExportV1(hostile)).rejects.toThrow('key createdAt');
    const polluted = Object.assign(Object.create({ then: () => undefined }), artifact);
    await expect(createRegionSuggestionRequestReceiptExportV1(polluted)).rejects.toThrow('object shape');
  });

  it('omits every disallowed identifier, content, coordinate, and authority field', async () => {
    const functionCallId = '/Users/private/function-id raw-query provider-output sentinel';
    const responseId = '/Users/private/response-id raw-query provider-output sentinel';
    const artifact = await createRegionSuggestionArtifactV1({ ...input(), providerFunctionCall: { ...input().providerFunctionCall, id: functionCallId, responseId } });
    const exported = await createRegionSuggestionRequestReceiptExportV1(artifact);
    const functionCallIdDigest = await identifierDigest('function-call-id', functionCallId);
    const responseIdDigest = await identifierDigest('response-id', responseId);
    expect(exported.text).toContain(functionCallIdDigest);
    expect(exported.text).toContain(responseIdDigest);
    const forbidden = [
      '"requestId"', '"projectId"', '"projectUpdatedAt"', '"documentRefId"', '"source"', '"sourceDimensions"', '"artifactFingerprint"',
      'Logo', '"confidenceBps"', '"leftBp"', '"topBp"', '"rightBp"', '"bottomBp"', '"suggestions":[', 'data:image',
      'raw-query', '/Users/', 'provider-output', 'hidden-chain-of-thought', 'attacker-model-sentinel', '"functionCallId"', '"responseId"', '"approval"', '"execution"', '"jobs"',
    ];
    for (const value of forbidden) expect(exported.text).not.toContain(value);
    const receipt = exported.receipt as unknown as Record<string, unknown>;
    for (const key of ['requestId', 'projectId', 'documentRefId', 'source', 'artifactFingerprint', 'suggestions', 'functionCallId', 'responseId', 'approval', 'execution', 'jobs']) expect(receipt[key]).toBeUndefined();
  });
});
