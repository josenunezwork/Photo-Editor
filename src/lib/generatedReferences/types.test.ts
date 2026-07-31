import { describe, expect, it } from 'vitest';

import {
  GENERATED_REFERENCE_CANONICALIZATION,
  assertGeneratedReferenceCandidateDraft,
  assertGenerationReceiptPreparation,
  decodeGeneratedReferenceCandidate,
  decodeGeneratedReferenceObject,
  decodeGeneratedReferenceProvenance,
  decodeGeneratedReferenceRequestBinding,
  decodeGenerationReceipt,
  type GeneratedReferenceCandidateDraft,
  type GeneratedReferenceRequestBinding,
  type GenerationReceiptRecordV1,
  type GenerationReceiptRecordV2,
} from './types';

const SHA_A = 'a'.repeat(64);
const SHA_B = 'b'.repeat(64);
const ATTEMPT_TOKEN = 'A'.repeat(43);

function provenance() {
  return {
    schemaVersion: 1 as const,
    receiptId: 'receipt-1',
    requestFingerprint: SHA_B,
    providerRequestId: null,
    binding: binding(),
    generatedAt: 1_000,
    canonicalization: GENERATED_REFERENCE_CANONICALIZATION,
  };
}

function binding(
  overrides: Partial<GeneratedReferenceRequestBinding> = {},
): GeneratedReferenceRequestBinding {
  return {
    schemaVersion: 1,
    capability: 'image-edit',
    provider: 'openai',
    model: 'gpt-image-1',
    promptSha256: SHA_A,
    sources: [{ role: 'source-image', sha256: SHA_B, mime: 'image/png', byteLength: 10 }],
    output: {
      schemaVersion: 1,
      mime: 'image/png',
      width: 2,
      height: 2,
      quality: 'auto',
      style: 'auto',
      background: 'auto',
      colorSpace: 'srgb',
      seed: null,
    },
    ...overrides,
  };
}

function receipt(
  overrides: Partial<GenerationReceiptRecordV1> = {},
): GenerationReceiptRecordV1 {
  return {
    schemaVersion: 1,
    id: 'receipt-1',
    idempotencyKey: 'action-1',
    candidateId: 'candidate-1',
    binding: binding(),
    requestFingerprint: SHA_B,
    state: 'prepared',
    createdAt: 1_000,
    updatedAt: 1_000,
    dispatchedAt: null,
    uncertainAfter: null,
    attemptToken: null,
    providerRequestId: null,
    failureCode: null,
    assetSha256: null,
    ...overrides,
  };
}

function receiptV2(
  overrides: Partial<GenerationReceiptRecordV2> = {},
): GenerationReceiptRecordV2 {
  return {
    schemaVersion: 2,
    id: 'receipt-v2',
    idempotencyKey: 'action-v2',
    candidateId: 'candidate-v2',
    projectId: 'project-1',
    predecessorReceiptId: null,
    binding: binding(),
    requestFingerprint: SHA_B,
    state: 'prepared',
    createdAt: 1_000,
    updatedAt: 1_000,
    dispatchedAt: null,
    uncertainAfter: null,
    attemptToken: null,
    providerRequestId: null,
    failureCode: null,
    assetSha256: null,
    ...overrides,
  };
}

describe('generated-reference strict codecs', () => {
  it('accepts exact v1 object, candidate, provenance, and receipt records', () => {
    expect(decodeGeneratedReferenceProvenance(provenance())).toEqual(provenance());
    expect(decodeGeneratedReferenceObject({
      schemaVersion: 1,
      sha256: SHA_A,
      blob: new Blob([new Uint8Array([1])], { type: 'image/png' }),
      byteLength: 1,
      mime: 'image/png',
      width: 1,
      height: 1,
      createdAt: 1_000,
    }, { maxByteLength: 10, maxDimension: 10, maxPixels: 100 })).not.toBeNull();
    expect(decodeGeneratedReferenceCandidate({
      schemaVersion: 1,
      id: 'candidate-1',
      assetSha256: SHA_A,
      projectId: 'project-1',
      displayName: 'Warm portrait study',
      createdAt: 1_000,
      lastAccessedAt: 1_001,
      expiresAt: 2_000,
      provenance: provenance(),
    })).not.toBeNull();
    expect(decodeGenerationReceipt(receipt())).not.toBeNull();
    expect(decodeGeneratedReferenceRequestBinding(binding())).toEqual(binding());
  });

  it('round-trips exact v2 receipt lineage and rejects unknown or unsafe lineage', () => {
    const linked = receiptV2({
      id: 'receipt-v2-retry',
      predecessorReceiptId: 'receipt-v2',
    });
    expect(decodeGenerationReceipt(linked)).toEqual(linked);
    expect(decodeGenerationReceipt({
      ...linked,
      predecessorReceiptId: linked.id,
    })).toBeNull();
    expect(decodeGenerationReceipt({
      ...linked,
      projectId: 'https://project.example',
    })).toBeNull();
    expect(decodeGenerationReceipt({
      ...linked,
      rawResponse: 'private provider response',
    })).toBeNull();
  });

  it('rejects unknown keys, legacy absence, uppercase hashes, and arbitrary metadata', () => {
    expect(decodeGeneratedReferenceProvenance({
      ...provenance(),
      prompt: 'raw private prompt',
    })).toBeNull();
    expect(decodeGeneratedReferenceProvenance({
      ...provenance(),
      requestFingerprint: SHA_A.toUpperCase(),
    })).toBeNull();
    const candidate = {
      id: 'candidate-1',
      assetSha256: SHA_A,
      projectId: null,
      displayName: 'Reference',
      createdAt: 1_000,
      lastAccessedAt: 1_000,
      expiresAt: null,
      provenance: provenance(),
    };
    expect(decodeGeneratedReferenceCandidate(candidate)).toBeNull();
    expect(decodeGeneratedReferenceCandidate({
      schemaVersion: 1,
      ...candidate,
      metadata: { arbitrary: true },
    })).toBeNull();
    expect(decodeGenerationReceipt({
      ...receipt(),
      responseBody: { output: 'provider body' },
    })).toBeNull();
    expect(decodeGeneratedReferenceRequestBinding({
      ...binding(),
      rawPrompt: 'private prompt',
    })).toBeNull();
  });

  it('preserves ordered source descriptors and permits the same bytes in different roles', () => {
    const duplicated = binding({
      sources: [
        { role: 'source-image', sha256: SHA_B, mime: 'image/png', byteLength: 10 },
        { role: 'mask', sha256: SHA_B, mime: 'image/png', byteLength: 10 },
      ],
    });
    expect(decodeGeneratedReferenceRequestBinding(duplicated)?.sources).toEqual(
      duplicated.sources,
    );
  });

  it('rejects data URLs, endpoint-shaped ids, credential labels, and raw draft fields', () => {
    expect(() => assertGenerationReceiptPreparation({
      id: 'receipt-1',
      idempotencyKey: 'action-1',
      candidateId: 'candidate-1',
      projectId: 'project-1',
      binding: binding({ provider: 'https://provider.example' }),
    })).toThrow('invalid');
    expect(() => assertGenerationReceiptPreparation({
      id: 'receipt-1',
      idempotencyKey: 'action-1',
      candidateId: 'candidate-1',
      projectId: 'project-1',
      binding: binding({ provider: 'api-key' }),
    })).toThrow('invalid');
    expect(() => assertGeneratedReferenceCandidateDraft({
      id: 'candidate-1',
      projectId: null,
      displayName: 'data:image/png;base64,AAAA',
      expiresAt: null,
      provenance: provenance(),
    })).toThrow('invalid');
    expect(() => assertGeneratedReferenceCandidateDraft({
      id: 'candidate-1',
      projectId: null,
      displayName: 'Reference',
      expiresAt: null,
      provenance: provenance(),
      rawGoal: 'make it cinematic',
    } as GeneratedReferenceCandidateDraft)).toThrow('unknown');
  });

  it('enforces receipt state-specific fields and never accepts raw failures', () => {
    expect(decodeGenerationReceipt(receipt({
      state: 'dispatching',
      updatedAt: 1_001,
      dispatchedAt: 1_001,
      uncertainAfter: 2_000,
      attemptToken: ATTEMPT_TOKEN,
    }))).not.toBeNull();
    expect(decodeGenerationReceipt(receipt({
      state: 'succeeded',
      updatedAt: 1_001,
      dispatchedAt: 1_001,
      attemptToken: ATTEMPT_TOKEN,
      assetSha256: SHA_A,
    }))).not.toBeNull();
    expect(decodeGenerationReceipt(receipt({
      state: 'failed-response',
      updatedAt: 1_001,
      dispatchedAt: 1_001,
      attemptToken: ATTEMPT_TOKEN,
      failureCode: 'provider-rejected',
    }))).not.toBeNull();
    expect(decodeGenerationReceipt({
      ...receipt(),
      state: 'failed-response',
      updatedAt: 1_001,
      dispatchedAt: 1_001,
      attemptToken: ATTEMPT_TOKEN,
      failureCode: 'provider-rejected',
      rawError: 'full provider response',
    })).toBeNull();
    expect(decodeGenerationReceipt(receipt({
      state: 'succeeded',
      updatedAt: 1_001,
      dispatchedAt: 1_001,
      attemptToken: ATTEMPT_TOKEN,
      assetSha256: null,
    }))).toBeNull();
    expect(decodeGenerationReceipt(receiptV2({
      state: 'failed-before-provider',
      updatedAt: 1_001,
      dispatchedAt: 1_001,
      attemptToken: ATTEMPT_TOKEN,
      failureCode: 'dispatch-unavailable',
    }))).not.toBeNull();
    expect(decodeGenerationReceipt(receiptV2({
      state: 'failed-before-provider',
      updatedAt: 1_001,
      dispatchedAt: 1_001,
      attemptToken: ATTEMPT_TOKEN,
      providerRequestId: 'provider-request-1',
      failureCode: 'dispatch-unavailable',
    }))).toBeNull();
  });
});
