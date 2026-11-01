import { describe, expect, it } from 'vitest';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import type { GeneralImageCollectionPreparedReference } from '@/lib/automation/generalImage/collection/collectionReferencePrepare';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { createGeneralImageCollectionReferenceBindings } from '@/lib/automation/generalImage/collection/collectionProtocol';
import { collectionReferencePolicy, hasCollectionReferenceCapability, isCollectionReferenceMethod, canPrepareCollectionReferenceMethod } from './collectionReferenceUi';

const definition: GeneralImageMethodVersion['definition'] = { schema: 'general-image-method-v1', name: 'Match', purpose: 'Match reference', appliesWhen: 'A source is present', excludes: '', guidance: 'Preserve alpha.', parameters: [], referenceSlots: [{ name: 'style', required: true }, { name: 'palette', required: false }], artifact: { kind: 'python', program: 'def edit(images, context): pass' } };
const method: GeneralImageMethodVersion = { methodId: 'method', version: 1, contentDigest: 'a'.repeat(64), parentDigest: null, definition, provenance: { model: 'test', route: 'repair' } };
const status: GeneralImageWorkerStatus = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'routine', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null, collection: { version: 'general-image-collection-v1', ready: true } };

const preparation = { kind: 'sam-text' as const, model: { modelId: 'sam', checkpointSha256: 'b'.repeat(64), executionRevision: 'sam-text-region-preparation-v1' }, queryParts: [{ kind: 'literal' as const, text: 'the logo' }], matches: 'exactly-one' as const, target: 'inside' as const };
const preparedMethod = { ...method, definition: { ...definition, schema: 'general-image-method-v4', referenceSlots: [{ name: 'guide', required: true }], regionPreparation: preparation } } as GeneralImageMethodVersion;
const fixedReference = { version: 'general-image-collection-reference-v1' as const, executionRevision: 'fixed-png-reference-v1' as const, ready: true };
const preparedCapability = { version: 'general-image-method-prepared-reference-v1' as const, executionRevision: 'sam-source-reference-preparation-v1' as const, ready: true, models: [preparation.model] };

describe('fixed collection reference setup', () => {
  it('requires dedicated prepared-reference readiness and the exact pinned model for V4', () => {
    const fixed = { ...status, collectionReference: fixedReference };
    expect(canPrepareCollectionReferenceMethod(preparedMethod, fixed)).toBe(false);
    expect(canPrepareCollectionReferenceMethod(preparedMethod, { ...fixed, methodRegionPreparation: { version: 'general-image-method-region-preparation-v2', executionRevision: 'sam-text-region-preparation-v2', ready: true, models: [preparation.model] } })).toBe(false);
    expect(canPrepareCollectionReferenceMethod(preparedMethod, { ...fixed, methodPreparedReference: preparedCapability })).toBe(true);
    expect(canPrepareCollectionReferenceMethod(preparedMethod, { ...fixed, methodPreparedReference: { ...preparedCapability, ready: false } })).toBe(false);
    expect(canPrepareCollectionReferenceMethod(preparedMethod, { ...fixed, methodPreparedReference: { ...preparedCapability, models: [{ ...preparation.model, checkpointSha256: 'c'.repeat(64) }] } })).toBe(false);
    expect(canPrepareCollectionReferenceMethod(preparedMethod, { ...status, methodPreparedReference: preparedCapability })).toBe(false);
    expect(canPrepareCollectionReferenceMethod(method, fixed)).toBe(true);
    expect(createGeneralImageCollectionReferenceBindings(preparedMethod.definition)).toEqual([{ name: 'guide', assetId: 'collection-reference' }]);
    expect(createGeneralImageCollectionReferenceBindings({ ...preparedMethod.definition, referenceSlots: definition.referenceSlots } as GeneralImageMethodVersion['definition'])).toBeNull();
  });

  it('binds every declared slot in declaration order to one neutral reference asset', () => {
    expect(isCollectionReferenceMethod(method)).toBe(true);
    expect(createGeneralImageCollectionReferenceBindings(definition)).toEqual([{ name: 'style', assetId: 'collection-reference' }, { name: 'palette', assetId: 'collection-reference' }]);
    expect(isCollectionReferenceMethod({ ...method, definition: { ...definition, referenceSlots: [] } })).toBe(false);
  });
  it('requires the exact dedicated ready capability independently of ordinary collection readiness', () => {
    expect(hasCollectionReferenceCapability(status)).toBe(false);
    const reference = { version: 'general-image-collection-reference-v1' as const, executionRevision: 'fixed-png-reference-v1' as const, ready: true };
    expect(hasCollectionReferenceCapability({ ...status, collectionReference: reference })).toBe(true);
    expect(hasCollectionReferenceCapability({ ...status, collectionReference: { ...reference, ready: false } })).toBe(false);
    expect(hasCollectionReferenceCapability({ ...status, providerReady: false, collectionReference: reference })).toBe(false);
  });
  it('refuses a metadata-shaped token rather than treating it as prepared bytes', () => {
    expect(collectionReferencePolicy(method, { identity: { assetId: 'collection-reference' } } as GeneralImageCollectionPreparedReference)).toBeNull();
  });
});
