import { describe, expect, it } from 'vitest';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import { GENERAL_IMAGE_COLLECTION_EXECUTION_SCHEMA as SCHEMA, GENERAL_IMAGE_COLLECTION_EXECUTION_REVISION as REVISION } from './collectionExecuteTypes';
import { parseGeneralImageCollectionExecuteRequest, parseGeneralImageCollectionExecutionCapability, supportsGeneralImageCollectionCompactExecution } from './collectionExecuteProtocol';

const hash = 'a'.repeat(64);
const binding = { collectionId: 'collection', manifestDigest: hash, admissionId: 'admission', executionEpoch: 1, memberId: 'member', attemptId: 'attempt' };
const request = { version: 'general-image-v13', taskId: 'task', collectionBinding: binding };
const capability = { version: SCHEMA, executionRevision: REVISION, ready: true, supportedSchemas: ['general-image-method-v1'] };
const method: GeneralImageMethodDefinition = { schema: 'general-image-method-v1', name: 'Tint', purpose: 'Tint image', appliesWhen: 'Image present', excludes: '', guidance: '', parameters: [], referenceSlots: [], artifact: { kind: 'python', program: 'def edit(images, context): pass' } };

describe('compact original collection execution', () => {
  it('accepts only task and exact binding, preserving optional fixed-reference identity', () => {
    expect(parseGeneralImageCollectionExecuteRequest(request)).toEqual(request);
    expect(parseGeneralImageCollectionExecuteRequest({ ...request, collectionBinding: { ...binding, referenceSetDigest: hash } })?.collectionBinding.referenceSetDigest).toBe(hash);
    for (const field of ['program', 'assets', 'source', 'invocation', 'mask', 'preparationId', 'options', 'intentEpoch']) {
      expect(parseGeneralImageCollectionExecuteRequest({ ...request, [field]: null })).toBeNull();
    }
    expect(parseGeneralImageCollectionExecuteRequest({ ...request, version: 'general-image-v12' })).toBeNull();
    expect(parseGeneralImageCollectionExecuteRequest({ ...request, taskId: '' })).toBeNull();
    expect(parseGeneralImageCollectionExecuteRequest({ ...request, collectionBinding: { ...binding, executionEpoch: 0 } })).toBeNull();
    expect(parseGeneralImageCollectionExecuteRequest({ ...request, collectionBinding: { ...binding, referenceSetDigest: 'wrong' } })).toBeNull();
    expect(parseGeneralImageCollectionExecuteRequest({ ...request, collectionBinding: { ...binding, cohortId: 'cohort' } })).toBeNull();
  });
  it('requires an explicit revision and canonical V1-only or V1-plus-V3 support', () => {
    expect(parseGeneralImageCollectionExecutionCapability(capability)).toEqual(capability);
    expect(parseGeneralImageCollectionExecutionCapability({ ...capability, supportedSchemas: ['general-image-method-v1', 'general-image-method-v3'] })).not.toBeNull();
    for (const supportedSchemas of [[], ['general-image-method-v3'], ['general-image-method-v2'], ['general-image-method-v1', 'general-image-method-v1'], ['general-image-method-v3', 'general-image-method-v1']]) {
      expect(parseGeneralImageCollectionExecutionCapability({ ...capability, supportedSchemas })).toBeNull();
    }
    expect(parseGeneralImageCollectionExecutionCapability({ ...capability, executionRevision: 'future' })).toBeNull();
    expect(parseGeneralImageCollectionExecutionCapability({ ...capability, genericExecution: true })).toBeNull();
    expect(supportsGeneralImageCollectionCompactExecution(capability, method)).toBe(true);
    expect(supportsGeneralImageCollectionCompactExecution(undefined, method)).toBe(false);
    expect(supportsGeneralImageCollectionCompactExecution({ ...capability, ready: false }, method)).toBe(false);
  });
});
