import { describe, expect, it } from 'vitest';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import type { GeneralImageCollectionPreparedReference } from '@/lib/automation/generalImage/collection/collectionReferencePrepare';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { createGeneralImageCollectionReferenceBindings } from '@/lib/automation/generalImage/collection/collectionProtocol';
import { collectionReferencePolicy, hasCollectionReferenceCapability, isCollectionReferenceMethod } from './collectionReferenceUi';

const definition: GeneralImageMethodVersion['definition'] = { schema: 'general-image-method-v1', name: 'Match', purpose: 'Match reference', appliesWhen: 'A source is present', excludes: '', guidance: 'Preserve alpha.', parameters: [], referenceSlots: [{ name: 'style', required: true }, { name: 'palette', required: false }], artifact: { kind: 'python', program: 'def edit(images, context): pass' } };
const method: GeneralImageMethodVersion = { methodId: 'method', version: 1, contentDigest: 'a'.repeat(64), parentDigest: null, definition, provenance: { model: 'test', route: 'repair' } };
const status: GeneralImageWorkerStatus = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'routine', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null, collection: { version: 'general-image-collection-v1', ready: true } };

describe('fixed collection reference setup', () => {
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
